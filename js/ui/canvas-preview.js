import { mapMachineToPage, resolveEffectiveLandscapeRotation } from '../grbl/gcode.js';

/**
 * 高分屏交互式画布预览器。
 * 支持：
 * - 缩放、平移、毫米标尺、参考线、空驶虚线、动画回放、实时机头跟踪
 * - 页面背景底图渲染（用于扫描收据/表单套打对齐，不输出 G-code）
 * - PPT 式自由文本框选中、拖拽移动、E/S/SE 手柄缩放、双击编辑、图片拖放导入
 */
export class CanvasPreview {
  constructor(canvas, callbacks = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    if (typeof callbacks === 'function') {
      this.callbacks = { onPlaybackUpdate: callbacks };
    } else {
      this.callbacks = callbacks || {};
    }

    this.page = null;
    this.deviceConfig = null;
    this.showTravel = true;

    // 背景模板图
    this.bgImage = null;
    this.bgConfig = { visible: true, opacity: 0.55, fitMode: 'stretch', offsetXMm: 0, offsetYMm: 0, scale: 1.0 };

    // 自由文本框交互状态
    this.selectedBoxId = null;
    this.showBoxFrames = true;

    // 视图变换（1mm 对应的 CSS 像素数 & 平移偏移）
    this.scale = 2.6;
    this.panX = 48;
    this.panY = 42;
    this._needsInitialFit = true;

    // 回放状态
    this.playbackProgress = 1;
    this.playing = false;
    this.playbackSpeed = 4;
    this._rafId = null;
    this._lastFrameTs = 0;

    this._segments = [];
    this._totalDrawLen = 0;
    this.machineHead = null;

    // 指针拖拽状态（兼容桌面鼠标 + iPhone/iPad/Android 双指捏合缩放 & 平移）
    this._interaction = null; // { mode: 'pan'|'move-box'|'resize-e'|'resize-s'|'resize-se', ... }
    this._activePointers = new Map();
    this._pinch = null;
    this._lastTap = { ts: 0, x: 0, y: 0, boxId: null };
    this._spaceDown = false;
    this._snapLines = [];
    this._dropGhost = null;

    this._bindEvents();
    this._observeResize();
  }

  _bindEvents() {
    window.addEventListener('keydown', (e) => {
      if (e.code === 'Space') this._spaceDown = true;
    });
    window.addEventListener('keyup', (e) => {
      if (e.code === 'Space') this._spaceDown = false;
    });

    this.canvas.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        const rect = this.canvas.getBoundingClientRect();
        const cx = e.clientX - rect.left;
        const cy = e.clientY - rect.top;
        const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
        this.zoomAt(cx, cy, factor);
      },
      { passive: false }
    );

    this.canvas.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse' && e.button !== 0 && e.button !== 1) return;

      this._activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY, type: e.pointerType });
      try {
        this.canvas.setPointerCapture(e.pointerId);
      } catch {
        // ignore
      }

      // 触屏双指捏合缩放 + 平移
      if (this._activePointers.size === 2) {
        const pts = Array.from(this._activePointers.values());
        this._interaction = null;
        this._snapLines = [];
        this._pinch = {
          dist: Math.max(10, Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y)),
          midX: (pts[0].x + pts[1].x) * 0.5,
          midY: (pts[0].y + pts[1].y) * 0.5,
        };
        return;
      }

      const rect = this.canvas.getBoundingClientRect();
      const cx = e.clientX - rect.left;
      const cy = e.clientY - rect.top;
      const mmX = (cx - this.panX) / this.scale;
      const mmY = (cy - this.panY) / this.scale;

      // 中键或按住 Space 强制平移画布
      if (e.button !== 1 && !this._spaceDown && this._isFreeformActive()) {
        // 1. 先命中当前选中框的缩放手柄（触屏扩大热区至 18px）
        const hitRadius = e.pointerType === 'touch' ? 18 : 9;
        const handleHit = this._hitTestHandles(cx, cy, hitRadius);
        if (handleHit) {
          const box = this._findBox(this.selectedBoxId);
          if (box && !box.locked) {
            this._interaction = {
              mode: handleHit,
              boxId: box.id,
              startMmX: mmX,
              startMmY: mmY,
              origW: box.widthMm,
              origH: box.heightMm,
              curW: box.widthMm,
              curH: box.heightMm,
            };
            return;
          }
        }

        // 2. 再命中文本框本身（逆序命中顶层）
        const hitBox = this._hitTestBoxes(mmX, mmY);
        if (hitBox) {
          const now = Date.now();
          if (
            e.pointerType === 'touch' &&
            this._lastTap.boxId === hitBox.id &&
            now - this._lastTap.ts < 340 &&
            Math.hypot(cx - this._lastTap.x, cy - this._lastTap.y) < 26
          ) {
            this._lastTap = { ts: 0, x: 0, y: 0, boxId: null };
            this._interaction = null;
            this.selectedBoxId = hitBox.id;
            this.callbacks.onEditBox?.(hitBox.id);
            this.render();
            return;
          }
          if (e.pointerType === 'touch') {
            this._lastTap = { ts: now, x: cx, y: cy, boxId: hitBox.id };
          }

          this.selectedBoxId = hitBox.id;
          this.callbacks.onSelectBox?.(hitBox.id);
          if (!hitBox.locked) {
            this._interaction = {
              mode: 'move-box',
              boxId: hitBox.id,
              startMmX: mmX,
              startMmY: mmY,
              origX: hitBox.xMm,
              origY: hitBox.yMm,
              lastDeltaX: 0,
              lastDeltaY: 0,
              curX: hitBox.xMm,
              curY: hitBox.yMm,
            };
            this.canvas.style.cursor = 'move';
          }
          this.render();
          return;
        }

        // 点击空白处取消选中并平移
        if (this.selectedBoxId) {
          this.selectedBoxId = null;
          this.callbacks.onSelectBox?.(null);
        }
      }

      this._interaction = {
        mode: 'pan',
        startX: e.clientX,
        startY: e.clientY,
        panX: this.panX,
        panY: this.panY,
      };
      this.canvas.style.cursor = 'grabbing';
      this.render();
    });

    this.canvas.addEventListener('pointermove', (e) => {
      if (this._activePointers.has(e.pointerId)) {
        this._activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY, type: e.pointerType });
      }
      if (this._activePointers.size === 2 && this._pinch) {
        const pts = Array.from(this._activePointers.values());
        const dist = Math.max(10, Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y));
        const midX = (pts[0].x + pts[1].x) * 0.5;
        const midY = (pts[0].y + pts[1].y) * 0.5;
        const rect = this.canvas.getBoundingClientRect();
        this.panX += midX - this._pinch.midX;
        this.panY += midY - this._pinch.midY;
        const ratio = dist / this._pinch.dist;
        if (Math.abs(ratio - 1) > 0.005) {
          this.zoomAt(midX - rect.left, midY - rect.top, ratio);
        } else {
          this.render();
        }
        this._pinch = { dist, midX, midY };
        return;
      }

      const rect = this.canvas.getBoundingClientRect();
      const cx = e.clientX - rect.left;
      const cy = e.clientY - rect.top;

      if (!this._interaction) {
        this._updateHoverCursor(cx, cy);
        return;
      }

      const it = this._interaction;
      if (it.mode === 'pan') {
        this.panX = it.panX + (e.clientX - it.startX);
        this.panY = it.panY + (e.clientY - it.startY);
        this.render();
        return;
      }

      const mmX = (cx - this.panX) / this.scale;
      const mmY = (cy - this.panY) / this.scale;
      const box = this._findBox(it.boxId);
      if (!box) return;

      if (it.mode === 'move-box') {
        let targetX = Math.round((it.origX + (mmX - it.startMmX)) * 10) / 10;
        let targetY = Math.round((it.origY + (mmY - it.startMmY)) * 10) / 10;

        const snap = !e.altKey ? this._computeSnap(box.id, targetX, targetY, box.widthMm, box.heightMm) : { x: targetX, y: targetY, lines: [] };
        targetX = snap.x;
        targetY = snap.y;
        this._snapLines = snap.lines;

        const stepDx = targetX - it.curX;
        const stepDy = targetY - it.curY;
        box.xMm = targetX;
        box.yMm = targetY;
        it.curX = targetX;
        it.curY = targetY;

        // 实时平移同 boxId 笔画实现 60fps 跟手拖动
        if ((stepDx !== 0 || stepDy !== 0) && this.page?.strokes) {
          for (const s of this.page.strokes) {
            if (s.boxId === box.id) {
              for (const p of s.points) {
                p.x += stepDx;
                p.y += stepDy;
              }
            }
          }
          this._rebuildSegments();
        }
        this.callbacks.onBoxTransform?.(box.id, { xMm: box.xMm, yMm: box.yMm }, false);
        this.render();
      } else if (it.mode === 'resize-e' || it.mode === 'resize-s' || it.mode === 'resize-se') {
        const dx = mmX - it.startMmX;
        const dy = mmY - it.startMmY;
        if (it.mode !== 'resize-s') {
          box.widthMm = Math.max(8, Math.round((it.origW + dx) * 10) / 10);
        }
        if (it.mode !== 'resize-e') {
          box.heightMm = Math.max(5, Math.round((it.origH + dy) * 10) / 10);
        }
        it.curW = box.widthMm;
        it.curH = box.heightMm;
        this.callbacks.onBoxTransform?.(
          box.id,
          { widthMm: box.widthMm, heightMm: box.heightMm },
          false
        );
        this.render();
      }
    });

    const endDrag = (e) => {
      this._activePointers.delete(e.pointerId);
      if (this._activePointers.size < 2) {
        this._pinch = null;
      }
      if (!this._interaction) return;
      const it = this._interaction;
      this._interaction = null;
      this._snapLines = [];
      this.canvas.style.cursor = 'grab';
      try {
        this.canvas.releasePointerCapture(e.pointerId);
      } catch {
        // ignore
      }

      if (it.mode === 'move-box') {
        this.callbacks.onBoxTransform?.(it.boxId, { xMm: it.curX, yMm: it.curY }, true);
      } else if (it.mode === 'resize-e' || it.mode === 'resize-s' || it.mode === 'resize-se') {
        this.callbacks.onBoxTransform?.(it.boxId, { widthMm: it.curW, heightMm: it.curH }, true);
      }
      this.render();
    };
    this.canvas.addEventListener('pointerup', endDrag);
    this.canvas.addEventListener('pointercancel', endDrag);

    this.canvas.addEventListener('dblclick', (e) => {
      if (!this._isFreeformActive()) return;
      const rect = this.canvas.getBoundingClientRect();
      const mmX = (e.clientX - rect.left - this.panX) / this.scale;
      const mmY = (e.clientY - rect.top - this.panY) / this.scale;
      const hitBox = this._hitTestBoxes(mmX, mmY);
      if (hitBox) {
        this.selectedBoxId = hitBox.id;
        this.callbacks.onEditBox?.(hitBox.id);
      }
    });

    // 支持组件拖放到画布 + SVG / 底图拖放到画布
    this.canvas.addEventListener('dragover', (e) => {
      const types = Array.from(e.dataTransfer?.types || []);
      if (types.includes('application/x-grbl-component') || types.includes('Files')) {
        e.preventDefault();
        if (types.includes('application/x-grbl-component')) {
          const rect = this.canvas.getBoundingClientRect();
          const mmX = (e.clientX - rect.left - this.panX) / this.scale;
          const mmY = (e.clientY - rect.top - this.panY) / this.scale;
          this._dropGhost = { xMm: mmX, yMm: mmY };
          this.render();
        }
      }
    });
    this.canvas.addEventListener('dragleave', () => {
      if (this._dropGhost) {
        this._dropGhost = null;
        this.render();
      }
    });
    this.canvas.addEventListener('drop', (e) => {
      this._dropGhost = null;
      const rect = this.canvas.getBoundingClientRect();
      const mmX = (e.clientX - rect.left - this.panX) / this.scale;
      const mmY = (e.clientY - rect.top - this.panY) / this.scale;

      const compKind = e.dataTransfer?.getData('application/x-grbl-component');
      if (compKind) {
        e.preventDefault();
        this.callbacks.onDropComponent?.(compKind, mmX, mmY);
        this.render();
        return;
      }

      const files = Array.from(e.dataTransfer?.files || []);
      const file = files[0];
      if (!file) {
        this.render();
        return;
      }
      const pdfFile = files.find((f) => /\.pdf$/i.test(f.name) || f.type === 'application/pdf');
      const gfontFiles = files.filter((f) => /\.gfont$/i.test(f.name));
      if (pdfFile) {
        e.preventDefault();
        this.callbacks.onDropPdfFile?.(pdfFile);
      } else if (gfontFiles.length > 0) {
        e.preventDefault();
        this.callbacks.onDropGfontFiles?.(gfontFiles);
      } else if (/\.svg$/i.test(file.name) || file.type === 'image/svg+xml') {
        e.preventDefault();
        this.callbacks.onDropSvgFile?.(file, mmX, mmY);
      } else if (file.type.startsWith('image/')) {
        e.preventDefault();
        this.callbacks.onDropImage?.(file);
      }
      this.render();
    });
  }

  _computeSnap(dragBoxId, xMm, yMm, wMm, hMm) {
    const TH = 1.8;
    let bestDx = null;
    let bestDy = null;
    let snapXLine = null;
    let snapYLine = null;

    const xTargets = [];
    const yTargets = [];
    if (this.page) {
      xTargets.push(this.page.widthMm / 2, 18, this.page.widthMm - 18);
      yTargets.push(this.page.heightMm / 2, 24, this.page.heightMm - 24);
    }
    for (const b of this.page?.textBoxes || []) {
      if (b.id === dragBoxId || b.visible === false) continue;
      xTargets.push(b.xMm, b.xMm + b.widthMm / 2, b.xMm + b.widthMm);
      yTargets.push(b.yMm, b.yMm + b.heightMm / 2, b.yMm + b.heightMm);
    }

    const myXs = [xMm, xMm + wMm / 2, xMm + wMm];
    for (const tx of xTargets) {
      for (const mx of myXs) {
        const d = tx - mx;
        if (Math.abs(d) <= TH && (bestDx === null || Math.abs(d) < Math.abs(bestDx))) {
          bestDx = d;
          snapXLine = { type: 'v', mm: tx };
        }
      }
    }

    const myYs = [yMm, yMm + hMm / 2, yMm + hMm];
    for (const ty of yTargets) {
      for (const my of myYs) {
        const d = ty - my;
        if (Math.abs(d) <= TH && (bestDy === null || Math.abs(d) < Math.abs(bestDy))) {
          bestDy = d;
          snapYLine = { type: 'h', mm: ty };
        }
      }
    }

    const lines = [];
    if (snapXLine) lines.push(snapXLine);
    if (snapYLine) lines.push(snapYLine);
    return {
      x: Math.round((xMm + (bestDx ?? 0)) * 10) / 10,
      y: Math.round((yMm + (bestDy ?? 0)) * 10) / 10,
      lines,
    };
  }

  _isFreeformActive() {
    return Array.isArray(this.page?.textBoxes);
  }

  setShowBoxFrames(flag) {
    this.showBoxFrames = Boolean(flag);
    this.render();
  }

  getBoxScreenRect(boxId) {
    const box = this._findBox(boxId);
    if (!box) return { visible: false, left: 0, top: 0, width: 0, height: 0 };
    return {
      visible: true,
      left: this.panX + box.xMm * this.scale,
      top: this.panY + box.yMm * this.scale,
      width: box.widthMm * this.scale,
      height: box.heightMm * this.scale,
    };
  }

  _findBox(id) {
    if (!id || !this.page?.textBoxes) return null;
    return this.page.textBoxes.find((b) => b.id === id) || null;
  }

  _hitTestBoxes(mmX, mmY) {
    const boxes = this.page?.textBoxes || [];
    for (let i = boxes.length - 1; i >= 0; i--) {
      const b = boxes[i];
      if (b.visible === false) continue;
      if (mmX >= b.xMm && mmX <= b.xMm + b.widthMm && mmY >= b.yMm && mmY <= b.yMm + b.heightMm) {
        return b;
      }
    }
    return null;
  }

  _hitTestHandles(cx, cy, radius = 9) {
    const box = this._findBox(this.selectedBoxId);
    if (!box || box.locked || box.visible === false) return null;
    const x2 = this.panX + (box.xMm + box.widthMm) * this.scale;
    const y2 = this.panY + (box.yMm + box.heightMm) * this.scale;
    const midX = this.panX + (box.xMm + box.widthMm / 2) * this.scale;
    const midY = this.panY + (box.yMm + box.heightMm / 2) * this.scale;
    const R = radius;

    if (Math.abs(cx - x2) <= R && Math.abs(cy - y2) <= R) return 'resize-se';
    if (Math.abs(cx - x2) <= R && Math.abs(cy - midY) <= R) return 'resize-e';
    if (Math.abs(cx - midX) <= R && Math.abs(cy - y2) <= R) return 'resize-s';
    return null;
  }

  _updateHoverCursor(cx, cy) {
    if (!this._isFreeformActive() || this._spaceDown) {
      this.canvas.style.cursor = 'grab';
      return;
    }
    const h = this._hitTestHandles(cx, cy);
    if (h === 'resize-se') {
      this.canvas.style.cursor = 'nwse-resize';
      return;
    }
    if (h === 'resize-e') {
      this.canvas.style.cursor = 'ew-resize';
      return;
    }
    if (h === 'resize-s') {
      this.canvas.style.cursor = 'ns-resize';
      return;
    }
    const mmX = (cx - this.panX) / this.scale;
    const mmY = (cy - this.panY) / this.scale;
    const hit = this._hitTestBoxes(mmX, mmY);
    this.canvas.style.cursor = hit ? (hit.locked ? 'pointer' : 'move') : 'grab';
  }

  _observeResize() {
    let lastW = 0;
    const syncSize = () => {
      const parent = this.canvas.parentElement;
      const curW = parent ? Math.floor(parent.getBoundingClientRect().width) : 0;
      const widthChangedSignificantly = lastW > 0 && curW > 0 && Math.abs(curW - lastW) > 120;
      if (curW > 0) lastW = curW;
      this._resizeCanvas();
      if ((this._needsInitialFit || widthChangedSignificantly) && this.page && curW > 0) {
        this.fitToView();
        this._needsInitialFit = false;
      } else {
        this.render();
      }
    };
    this._resize = syncSize;
    this._ro = new ResizeObserver(syncSize);
    this._ro.observe(this.canvas.parentElement || this.canvas);
  }

  _resizeCanvas() {
    const parent = this.canvas.parentElement;
    if (!parent) return;
    const rect = parent.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    const w = Math.max(100, Math.floor(rect.width));
    const h = Math.max(100, Math.floor(rect.height));
    if (this.canvas.width !== Math.floor(w * dpr) || this.canvas.height !== Math.floor(h * dpr)) {
      this.canvas.width = Math.floor(w * dpr);
      this.canvas.height = Math.floor(h * dpr);
      this.canvas.style.width = `${w}px`;
      this.canvas.style.height = `${h}px`;
    }
  }

  setPage(page, deviceConfig, { resetPlayback = false } = {}) {
    this.page = page;
    this.deviceConfig = deviceConfig;
    this._rebuildSegments();
    if (resetPlayback) {
      this.stopPlayback();
      this.playbackProgress = 1;
    }
    this._resizeCanvas();
    if (this._needsInitialFit && this.canvas.clientWidth > 0) {
      this.fitToView();
      this._needsInitialFit = false;
    } else {
      this.render();
    }
  }

  setBackgroundImage(imgEl, bgConfig) {
    this.bgImage = imgEl;
    if (bgConfig) this.bgConfig = bgConfig;
    this.render();
  }

  setSelectedBoxId(id) {
    this.selectedBoxId = id;
    this.render();
  }

  setShowTravel(flag) {
    this.showTravel = Boolean(flag);
    this.render();
  }

  setMachineHeadFromStatus(status, deviceConfig) {
    if (!status || status.state === 'Disconnected' || !this.page) {
      this.machineHead = null;
      this.render();
      return;
    }
    const cfg = deviceConfig || this.deviceConfig || {};
    const wpos = status.wpos || { x: 0, y: 0, z: 0 };
    const mapped = mapMachineToPage(wpos.x, wpos.y, this.page.widthMm, this.page.heightMm, cfg);
    const penDown =
      cfg.penType === 'servo' || cfg.penType === 'electromagnet'
        ? status.spindle > 0 && status.spindle !== Number(cfg.penUp ?? 0)
        : wpos.z < -0.05;

    this.machineHead = { x: mapped.x, y: mapped.y, penDown };
    this.render();
  }

  _rebuildSegments() {
    this._segments = [];
    this._totalDrawLen = 0;
    if (!this.page || !this.page.strokes) return;
    let acc = 0;
    for (const s of this.page.strokes) {
      const pts = s.points || [];
      for (let i = 1; i < pts.length; i++) {
        const len = Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
        if (len > 0) {
          this._segments.push({
            x1: pts[i - 1].x,
            y1: pts[i - 1].y,
            x2: pts[i].x,
            y2: pts[i].y,
            startAcc: acc,
            endAcc: acc + len,
            len,
          });
          acc += len;
        }
      }
    }
    this._totalDrawLen = acc;
  }

  fitToView() {
    if (!this.page) return;
    this._resizeCanvas();
    const w = this.canvas.clientWidth || 600;
    const h = this.canvas.clientHeight || 500;
    const padLeft = 44;
    const padTop = 38;
    const padRight = 28;
    const padBottom = 28;
    const availW = Math.max(80, w - padLeft - padRight);
    const availH = Math.max(80, h - padTop - padBottom);
    const scale = Math.min(availW / this.page.widthMm, availH / this.page.heightMm);
    this.scale = Math.max(0.4, Math.min(12, scale));
    this.panX = padLeft + (availW - this.page.widthMm * this.scale) / 2;
    this.panY = padTop + (availH - this.page.heightMm * this.scale) / 2;
    this.render();
  }

  zoomAt(cx, cy, factor) {
    const nextScale = Math.max(0.35, Math.min(16, this.scale * factor));
    const actualFactor = nextScale / this.scale;
    this.panX = cx - (cx - this.panX) * actualFactor;
    this.panY = cy - (cy - this.panY) * actualFactor;
    this.scale = nextScale;
    this.render();
  }

  zoomCenter(factor) {
    const w = this.canvas.clientWidth || 600;
    const h = this.canvas.clientHeight || 500;
    this.zoomAt(w / 2, h / 2, factor);
  }

  playPlayback() {
    if (this._totalDrawLen <= 0) return;
    if (this.playbackProgress >= 0.999) {
      this.playbackProgress = 0;
    }
    this.playing = true;
    this._lastFrameTs = performance.now();
    const step = (now) => {
      if (!this.playing) return;
      const dt = Math.min(0.08, (now - this._lastFrameTs) / 1000);
      this._lastFrameTs = now;
      const deltaLen = dt * (60 * this.playbackSpeed);
      this.playbackProgress = Math.min(
        1,
        this.playbackProgress + deltaLen / Math.max(1, this._totalDrawLen)
      );
      this.callbacks.onPlaybackUpdate?.({ playing: this.playing, progress: this.playbackProgress });
      this.render();
      if (this.playbackProgress >= 1) {
        this.playing = false;
        this.callbacks.onPlaybackUpdate?.({ playing: false, progress: 1 });
        return;
      }
      this._rafId = requestAnimationFrame(step);
    };
    this._rafId = requestAnimationFrame(step);
    this.callbacks.onPlaybackUpdate?.({ playing: true, progress: this.playbackProgress });
  }

  pausePlayback() {
    this.playing = false;
    if (this._rafId) {
      cancelAnimationFrame(this._rafId);
      this._rafId = null;
    }
    this.callbacks.onPlaybackUpdate?.({ playing: false, progress: this.playbackProgress });
  }

  stopPlayback() {
    this.pausePlayback();
    this.playbackProgress = 1;
    this.callbacks.onPlaybackUpdate?.({ playing: false, progress: 1 });
    this.render();
  }

  setPlaybackProgress(val) {
    this.playbackProgress = Math.max(0, Math.min(1, Number(val)));
    this.render();
  }

  setPlaybackSpeed(speed) {
    this.playbackSpeed = Math.max(1, Math.min(20, Number(speed || 4)));
  }

  render() {
    const ctx = this.ctx;
    if (!ctx) return;
    const dpr = window.devicePixelRatio || 1;
    const cssW = this.canvas.width / dpr;
    const cssH = this.canvas.height / dpr;
    const isDark = document.documentElement.dataset.theme === 'dark';

    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    ctx.fillStyle = isDark ? '#0f141c' : '#e8edf3';
    ctx.fillRect(0, 0, cssW, cssH);

    this._drawWorkbenchGrid(ctx, cssW, cssH, isDark);

    if (this.page) {
      const p = this.page;
      const sx = this.panX;
      const sy = this.panY;
      const pw = p.widthMm * this.scale;
      const ph = p.heightMm * this.scale;

      // 纸张投影与白底
      ctx.save();
      ctx.shadowColor = isDark ? 'rgba(0,0,0,0.55)' : 'rgba(15, 23, 42, 0.16)';
      ctx.shadowBlur = 22;
      ctx.shadowOffsetY = 6;
      ctx.fillStyle = isDark ? '#18202c' : '#ffffff';
      ctx.fillRect(sx, sy, pw, ph);
      ctx.restore();

      // 页面背景模板图（仅渲染对齐用，绝不输出 G-code）
      if (this.bgImage && this.bgConfig?.visible !== false) {
        this._drawBackgroundImage(ctx, sx, sy, pw, ph);
      }

      ctx.strokeStyle = isDark ? '#2d3a4d' : '#cbd5e1';
      ctx.lineWidth = 1;
      ctx.strokeRect(sx, sy, pw, ph);

      this._drawGuides(ctx, p, sx, sy, isDark);

      if (this._isFreeformActive()) {
        this._drawFreeformBoxes(ctx, p.textBoxes, sx, sy, isDark);
      }

      if (this._snapLines.length > 0) {
        ctx.save();
        ctx.strokeStyle = '#ec4899';
        ctx.lineWidth = 1;
        ctx.setLineDash([4, 3]);
        ctx.beginPath();
        for (const ln of this._snapLines) {
          if (ln.type === 'v') {
            const x = sx + ln.mm * this.scale;
            ctx.moveTo(x, sy - 14);
            ctx.lineTo(x, sy + ph + 14);
          } else {
            const y = sy + ln.mm * this.scale;
            ctx.moveTo(sx - 14, y);
            ctx.lineTo(sx + pw + 14, y);
          }
        }
        ctx.stroke();
        ctx.restore();
      }

      if (this._dropGhost) {
        const gx = sx + (this._dropGhost.xMm - 28) * this.scale;
        const gy = sy + (this._dropGhost.yMm - 8) * this.scale;
        ctx.save();
        ctx.strokeStyle = '#2563eb';
        ctx.fillStyle = 'rgba(37, 99, 235, 0.12)';
        ctx.setLineDash([5, 4]);
        ctx.lineWidth = 1.6;
        ctx.fillRect(gx, gy, 56 * this.scale, 16 * this.scale);
        ctx.strokeRect(gx, gy, 56 * this.scale, 16 * this.scale);
        ctx.restore();
      }

      if (this.showTravel && p.strokes.length > 0) {
        this._drawTravelPaths(ctx, p.strokes, sx, sy, isDark);
      }

      this._drawInkStrokes(ctx, p.strokes, sx, sy, isDark);
      this._drawOriginMarker(ctx, p, sx, sy);

      if (this.machineHead) {
        this._drawMachineHead(ctx, this.machineHead, sx, sy);
      }
    }

    this._drawRulers(ctx, cssW, cssH, isDark);
    ctx.restore();
    this.callbacks.onViewportChange?.();
  }

  _drawBackgroundImage(ctx, sx, sy, pw, ph) {
    const img = this.bgImage;
    const cfg = this.bgConfig;
    const s = this.scale;
    const imgScale = Math.max(0.2, Number(cfg.scale || 1));
    const offX = Number(cfg.offsetXMm || 0) * s;
    const offY = Number(cfg.offsetYMm || 0) * s;

    let drawW = pw * imgScale;
    let drawH = ph * imgScale;
    let dx = sx + offX + (pw - drawW) / 2;
    let dy = sy + offY + (ph - drawH) / 2;

    if (cfg.fitMode === 'contain' && img.naturalWidth > 0 && img.naturalHeight > 0) {
      const ratio = Math.min(pw / img.naturalWidth, ph / img.naturalHeight) * imgScale;
      drawW = img.naturalWidth * ratio;
      drawH = img.naturalHeight * ratio;
      dx = sx + offX + (pw - drawW) / 2;
      dy = sy + offY + (ph - drawH) / 2;
    }

    ctx.save();
    ctx.beginPath();
    ctx.rect(sx, sy, pw, ph);
    ctx.clip();
    ctx.globalAlpha = Math.max(0.05, Math.min(1, Number(cfg.opacity ?? 0.55)));
    ctx.drawImage(img, dx, dy, drawW, drawH);
    ctx.restore();
  }

  _drawFreeformBoxes(ctx, boxes, sx, sy, isDark) {
    const s = this.scale;

    for (const box of boxes) {
      if (box.visible === false) continue;
      const isSelected = box.id === this.selectedBoxId;
      if (!this.showBoxFrames && !isSelected) continue;

      const isSig = box.kind === 'signature';
      const isMultiSig = box.kind === 'multisign';
      const isSvg = box.kind === 'svg';
      const accent = isSig ? '#059669' : isMultiSig ? '#0891b2' : isSvg ? '#7c3aed' : '#2563eb';
      const softFill = isSig
        ? isDark ? 'rgba(16, 185, 129, 0.14)' : 'rgba(16, 185, 129, 0.08)'
        : isMultiSig
          ? isDark ? 'rgba(8, 145, 178, 0.14)' : 'rgba(8, 145, 178, 0.08)'
          : isSvg
            ? isDark ? 'rgba(139, 92, 246, 0.14)' : 'rgba(124, 58, 237, 0.08)'
            : isDark ? 'rgba(59, 130, 246, 0.12)' : 'rgba(37, 99, 235, 0.07)';
      const dashCol = isSig
        ? isDark ? 'rgba(52, 211, 153, 0.5)' : 'rgba(5, 150, 105, 0.45)'
        : isMultiSig
          ? isDark ? 'rgba(34, 211, 238, 0.55)' : 'rgba(8, 145, 178, 0.48)'
          : isSvg
            ? isDark ? 'rgba(167, 139, 250, 0.5)' : 'rgba(124, 58, 237, 0.42)'
            : isDark ? 'rgba(96, 165, 250, 0.4)' : 'rgba(37, 99, 235, 0.34)';

      const bx = sx + box.xMm * s;
      const by = sy + box.yMm * s;
      const bw = box.widthMm * s;
      const bh = box.heightMm * s;

      ctx.save();
      if (isSelected) {
        ctx.fillStyle = softFill;
        ctx.fillRect(bx, by, bw, bh);
        ctx.strokeStyle = accent;
        ctx.lineWidth = 1.8;
        ctx.strokeRect(bx, by, bw, bh);

        const iconPrefix = isSig ? '✍️ ' : isMultiSig ? '👥 ' : isSvg ? '🖼️ ' : '';
        const tag = `${box.locked ? '🔒 ' : ''}${iconPrefix}${box.name || '组件'}${box.resolvedFontLabel ? ' · ' + box.resolvedFontLabel : ''}`;
        ctx.font = '600 10.5px sans-serif';
        const tw = ctx.measureText(tag).width + 10;
        ctx.fillStyle = accent;
        ctx.fillRect(bx, Math.max(24, by - 17), tw, 16);
        ctx.fillStyle = '#ffffff';
        ctx.fillText(tag, bx + 5, Math.max(35, by - 5));

        if (this._interaction && this._interaction.boxId === box.id) {
          const info = `X:${box.xMm.toFixed(1)}  Y:${box.yMm.toFixed(1)}  W:${box.widthMm.toFixed(1)}  H:${box.heightMm.toFixed(1)} mm`;
          ctx.font = '600 10px ui-monospace, monospace';
          const iw = ctx.measureText(info).width + 10;
          ctx.fillStyle = '#0f172a';
          ctx.fillRect(bx, by + bh + 4, iw, 16);
          ctx.fillStyle = '#f8fafc';
          ctx.fillText(info, bx + 5, by + bh + 15);
        }

        if (!box.locked) {
          const handles = [
            [bx + bw, by + bh / 2],
            [bx + bw / 2, by + bh],
            [bx + bw, by + bh],
          ];
          for (const [hx, hy] of handles) {
            ctx.fillStyle = '#ffffff';
            ctx.strokeStyle = accent;
            ctx.lineWidth = 1.6;
            ctx.fillRect(hx - 4, hy - 4, 8, 8);
            ctx.strokeRect(hx - 4, hy - 4, 8, 8);
          }
        }
      } else {
        const isEmptyCell = Boolean(box.isEmptyCell && !String(box.text || '').trim());
        ctx.strokeStyle = isEmptyCell
          ? isDark
            ? 'rgba(148, 163, 184, 0.28)'
            : 'rgba(100, 116, 139, 0.25)'
          : dashCol;
        ctx.lineWidth = isEmptyCell ? 0.8 : 1;
        ctx.setLineDash(isEmptyCell ? [2.5, 2.5] : [4, 3]);
        ctx.strokeRect(bx, by, bw, bh);
        ctx.setLineDash([]);
        if (!isEmptyCell && boxes.length <= 30 && bw >= 46) {
          ctx.fillStyle = isDark ? 'rgba(148, 163, 184, 0.72)' : 'rgba(71, 85, 105, 0.72)';
          ctx.font = '10px sans-serif';
          const iconPrefix = isSig ? '✍️' : isMultiSig ? '👥' : isSvg ? '🖼️' : '';
          const subTag =
            box.resolvedFontLabel && bw > 105
              ? `${iconPrefix}${box.name || ''} · ${box.resolvedFontLabel}`
              : `${iconPrefix}${box.name || ''}`;
          ctx.fillText(subTag, bx + 2, Math.max(32, by - 3));
        }
      }
      ctx.restore();
    }
  }

  _drawWorkbenchGrid(ctx, w, h, isDark) {
    const stepMm = this.scale < 1.2 ? 50 : this.scale < 3 ? 20 : 10;
    const stepPx = stepMm * this.scale;
    if (stepPx < 12) return;
    ctx.strokeStyle = isDark ? 'rgba(255,255,255,0.035)' : 'rgba(15,23,42,0.04)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    const startX = ((this.panX % stepPx) + stepPx) % stepPx;
    const startY = ((this.panY % stepPx) + stepPx) % stepPx;
    for (let x = startX; x < w; x += stepPx) {
      ctx.moveTo(x, 22);
      ctx.lineTo(x, h);
    }
    for (let y = startY; y < h; y += stepPx) {
      ctx.moveTo(22, y);
      ctx.lineTo(w, y);
    }
    ctx.stroke();
  }

  _drawGuides(ctx, page, sx, sy, isDark) {
    const g = page.guides;
    if (!g || g.type === 'freeform' || g.type === 'none' || !g.showGuides) return;
    const s = this.scale;

    if (g.type === 'composition') {
      if (!g.showGuides) return;
      ctx.strokeStyle = isDark ? 'rgba(52, 211, 153, 0.35)' : 'rgba(16, 185, 129, 0.45)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let r = 0; r < g.rows; r++) {
        for (let c = 0; c < g.cols; c++) {
          const cx = sx + (g.marginLeft + c * (g.cellW + g.colGap)) * s;
          const cy = sy + (g.marginTop + r * (g.cellH + g.rowGap)) * s;
          ctx.rect(cx, cy, g.cellW * s, g.cellH * s);
        }
      }
      ctx.stroke();
      return;
    }

    if (g.showGuides) {
      ctx.save();
      ctx.strokeStyle = isDark ? 'rgba(148,163,184,0.22)' : 'rgba(100,116,139,0.22)';
      ctx.setLineDash([4, 4]);
      ctx.lineWidth = 1;
      ctx.strokeRect(
        sx + g.marginLeft * s,
        sy + g.marginTop * s,
        (page.widthMm - g.marginLeft - g.marginRight) * s,
        (page.heightMm - g.marginTop - g.marginBottom) * s
      );
      ctx.restore();

      if (g.ruledLinesY && g.ruledLinesY.length > 0) {
        ctx.strokeStyle = isDark ? 'rgba(96, 165, 250, 0.24)' : 'rgba(59, 130, 246, 0.26)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        const x1 = sx + g.marginLeft * s;
        const x2 = sx + (page.widthMm - g.marginRight) * s;
        for (const ly of g.ruledLinesY) {
          const y = sy + ly * s;
          ctx.moveTo(x1, y);
          ctx.lineTo(x2, y);
        }
        ctx.stroke();
      }
    }
  }

  _drawTravelPaths(ctx, strokes, sx, sy, isDark) {
    const s = this.scale;
    ctx.save();
    ctx.strokeStyle = isDark ? 'rgba(251, 146, 60, 0.28)' : 'rgba(234, 88, 12, 0.26)';
    ctx.lineWidth = 1;
    ctx.setLineDash([3, 3]);
    ctx.beginPath();

    let prev = { x: 0, y: 0 };
    for (const stroke of strokes) {
      const pts = stroke.points;
      if (!pts || pts.length < 2) continue;
      ctx.moveTo(sx + prev.x * s, sy + prev.y * s);
      ctx.lineTo(sx + pts[0].x * s, sy + pts[0].y * s);
      prev = pts[pts.length - 1];
    }
    ctx.stroke();
    ctx.restore();
  }

  _drawInkStrokes(ctx, strokes, sx, sy, isDark) {
    if (!strokes || strokes.length === 0) return;
    const s = this.scale;
    const strokeWidth = Math.max(1.1, Math.min(3.2, s * 0.42));

    if (this.playbackProgress >= 0.999) {
      ctx.strokeStyle = isDark ? '#e2e8f0' : '#0f172a';
      ctx.lineWidth = strokeWidth;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      for (const stroke of strokes) {
        const pts = stroke.points;
        if (!pts || pts.length < 2) continue;
        ctx.moveTo(sx + pts[0].x * s, sy + pts[0].y * s);
        for (let i = 1; i < pts.length; i++) {
          ctx.lineTo(sx + pts[i].x * s, sy + pts[i].y * s);
        }
      }
      ctx.stroke();
      return;
    }

    ctx.strokeStyle = isDark ? 'rgba(226,232,240,0.16)' : 'rgba(15,23,42,0.14)';
    ctx.lineWidth = strokeWidth;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    for (const seg of this._segments) {
      ctx.moveTo(sx + seg.x1 * s, sy + seg.y1 * s);
      ctx.lineTo(sx + seg.x2 * s, sy + seg.y2 * s);
    }
    ctx.stroke();

    const targetLen = this.playbackProgress * this._totalDrawLen;
    let tip = null;

    ctx.strokeStyle = isDark ? '#38bdf8' : '#0284c7';
    ctx.beginPath();
    for (const seg of this._segments) {
      if (seg.startAcc >= targetLen) break;
      ctx.moveTo(sx + seg.x1 * s, sy + seg.y1 * s);
      if (seg.endAcc <= targetLen) {
        ctx.lineTo(sx + seg.x2 * s, sy + seg.y2 * s);
        tip = { x: seg.x2, y: seg.y2 };
      } else {
        const t = (targetLen - seg.startAcc) / seg.len;
        const px = seg.x1 + (seg.x2 - seg.x1) * t;
        const py = seg.y1 + (seg.y2 - seg.y1) * t;
        ctx.lineTo(sx + px * s, sy + py * s);
        tip = { x: px, y: py };
        break;
      }
    }
    ctx.stroke();

    if (tip) {
      ctx.fillStyle = '#f43f5e';
      ctx.beginPath();
      ctx.arc(sx + tip.x * s, sy + tip.y * s, 4.5, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  _drawOriginMarker(ctx, page, sx, sy) {
    const cfg = this.deviceConfig || {};
    const rot = resolveEffectiveLandscapeRotation(page.widthMm, page.heightMm, cfg);
    const originPos = mapMachineToPage(0, 0, page.widthMm, page.heightMm, {
      ...cfg,
      offsetX: 0,
      offsetY: 0,
    });
    const ox = sx + originPos.x * this.scale;
    const oy = sy + originPos.y * this.scale;

    ctx.save();
    ctx.strokeStyle = '#2563eb';
    ctx.fillStyle = '#2563eb';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.arc(ox, oy, 4.5, 0, Math.PI * 2);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(ox - 9, oy);
    ctx.lineTo(ox + 9, oy);
    ctx.moveTo(ox, oy - 9);
    ctx.lineTo(ox, oy + 9);
    ctx.stroke();

    ctx.font = '600 10px ui-monospace, SFMono-Regular, Menlo, monospace';
    const label = rot === 'cw90' ? '(0,0) ↻90°' : rot === 'ccw90' ? '(0,0) ↺90°' : '(0,0)';
    ctx.fillText(label, ox + 7, oy - 6);
    ctx.restore();
  }

  _drawMachineHead(ctx, head, sx, sy) {
    const hx = sx + head.x * this.scale;
    const hy = sy + head.y * this.scale;
    ctx.save();
    ctx.strokeStyle = head.penDown ? '#ef4444' : '#10b981';
    ctx.fillStyle = head.penDown ? '#ef4444' : 'rgba(16, 185, 129, 0.25)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(hx, hy, 6, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(hx - 11, hy);
    ctx.lineTo(hx + 11, hy);
    ctx.moveTo(hx, hy - 11);
    ctx.lineTo(hx, hy + 11);
    ctx.stroke();
    ctx.restore();
  }

  _drawRulers(ctx, w, h, isDark) {
    const RULER_SIZE = 22;
    const bg = isDark ? '#141b24' : '#f1f5f9';
    const border = isDark ? '#273242' : '#cbd5e1';
    const textCol = isDark ? '#94a3b8' : '#475569';

    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, RULER_SIZE);
    ctx.fillRect(0, 0, RULER_SIZE, h);

    ctx.strokeStyle = border;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(RULER_SIZE, RULER_SIZE);
    ctx.lineTo(w, RULER_SIZE);
    ctx.moveTo(RULER_SIZE, RULER_SIZE);
    ctx.lineTo(RULER_SIZE, h);
    ctx.stroke();

    const candidates = [5, 10, 20, 50, 100];
    const majorMm = candidates.find((c) => c * this.scale >= 44) || 100;
    const minorMm = majorMm / 5;

    ctx.font = '10px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.fillStyle = textCol;
    ctx.strokeStyle = textCol;

    const startMmX = Math.floor((RULER_SIZE - this.panX) / this.scale / minorMm) * minorMm;
    const endMmX = Math.ceil((w - this.panX) / this.scale);
    ctx.beginPath();
    for (let mm = startMmX; mm <= endMmX; mm += minorMm) {
      const px = this.panX + mm * this.scale;
      if (px < RULER_SIZE) continue;
      const isMajor = Math.abs(mm % majorMm) < 0.001;
      ctx.moveTo(px, isMajor ? 8 : 15);
      ctx.lineTo(px, RULER_SIZE);
      if (isMajor) {
        ctx.fillText(String(Math.round(mm)), px + 2, 11);
      }
    }
    ctx.stroke();

    const startMmY = Math.floor((RULER_SIZE - this.panY) / this.scale / minorMm) * minorMm;
    const endMmY = Math.ceil((h - this.panY) / this.scale);
    ctx.beginPath();
    for (let mm = startMmY; mm <= endMmY; mm += minorMm) {
      const py = this.panY + mm * this.scale;
      if (py < RULER_SIZE) continue;
      const isMajor = Math.abs(mm % majorMm) < 0.001;
      ctx.moveTo(isMajor ? 8 : 15, py);
      ctx.lineTo(RULER_SIZE, py);
      if (isMajor) {
        ctx.save();
        ctx.translate(10, py + 2);
        ctx.rotate(-Math.PI / 2);
        ctx.fillText(String(Math.round(mm)), -16, 0);
        ctx.restore();
      }
    }
    ctx.stroke();

    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, RULER_SIZE, RULER_SIZE);
    ctx.strokeStyle = border;
    ctx.strokeRect(0.5, 0.5, RULER_SIZE - 1, RULER_SIZE - 1);
    ctx.fillStyle = textCol;
    ctx.fillText('mm', 2, 14);
  }
}
