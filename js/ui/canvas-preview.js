/**
 * 高分屏交互式画布预览器（支持缩放、平移、毫米标尺、参考线、空驶路径、动画回放、实时机头跟踪）。
 */
export class CanvasPreview {
  constructor(canvas, onPlaybackUpdate) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.onPlaybackUpdate = onPlaybackUpdate;

    this.page = null;
    this.deviceConfig = null;
    this.showTravel = true;

    // 视图变换（1mm 对应的 CSS 像素数 & 平移偏移）
    this.scale = 2.6;
    this.panX = 48;
    this.panY = 42;
    this._needsInitialFit = true;

    // 回放状态
    this.playbackProgress = 1; // 0..1，1 表示显示全量
    this.playing = false;
    this.playbackSpeed = 4; // 1..20
    this._rafId = null;
    this._lastFrameTs = 0;

    // 预计算的线段累计长度（用于平滑距离回放）
    this._segments = [];
    this._totalDrawLen = 0;

    // 机器实时位置（页面坐标系下的 mm）
    this.machineHead = null; // { x, y, penDown }

    this._dragging = false;
    this._dragStart = { x: 0, y: 0, panX: 0, panY: 0 };

    this._bindEvents();
    this._observeResize();
  }

  _bindEvents() {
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
      if (e.button !== 0 && e.button !== 1) return;
      this._dragging = true;
      this._dragStart = { x: e.clientX, y: e.clientY, panX: this.panX, panY: this.panY };
      this.canvas.setPointerCapture(e.pointerId);
      this.canvas.style.cursor = 'grabbing';
    });

    this.canvas.addEventListener('pointermove', (e) => {
      if (!this._dragging) return;
      this.panX = this._dragStart.panX + (e.clientX - this._dragStart.x);
      this.panY = this._dragStart.panY + (e.clientY - this._dragStart.y);
      this.render();
    });

    const endDrag = (e) => {
      if (!this._dragging) return;
      this._dragging = false;
      this.canvas.style.cursor = 'grab';
      try {
        this.canvas.releasePointerCapture(e.pointerId);
      } catch {
        // ignore
      }
    };
    this.canvas.addEventListener('pointerup', endDrag);
    this.canvas.addEventListener('pointercancel', endDrag);
  }

  _observeResize() {
    this._ro = new ResizeObserver(() => {
      this._resizeCanvas();
      if (this._needsInitialFit && this.page) {
        this.fitToView();
        this._needsInitialFit = false;
      } else {
        this.render();
      }
    });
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
    const xAxis = (cfg.pageXAxis || 'X').toLowerCase();
    const yAxis = (cfg.pageYAxis || 'Y').toLowerCase();
    const xSign = Number(cfg.pageXSign ?? 1);
    const ySign = Number(cfg.pageYSign ?? -1);

    let px = (wpos[xAxis] || 0) * xSign - Number(cfg.offsetX || 0);
    let py = (wpos[yAxis] || 0) * ySign - Number(cfg.offsetY || 0);
    if (cfg.originCorner === 'bottom-left') {
      py += this.page.heightMm;
    }
    if (cfg.flip180) {
      px = this.page.widthMm - px;
      py = this.page.heightMm - py;
    }
    const penDown =
      cfg.penType === 'servo' || cfg.penType === 'electromagnet'
        ? status.spindle > 0 && status.spindle !== Number(cfg.penUp ?? 0)
        : wpos.z < -0.05;

    this.machineHead = { x: px, y: py, penDown };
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

  // ---- 回放控制 ----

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
      // 回放速率：每倍速 60mm/s
      const deltaLen = dt * (60 * this.playbackSpeed);
      this.playbackProgress = Math.min(1, this.playbackProgress + deltaLen / Math.max(1, this._totalDrawLen));
      this.onPlaybackUpdate?.({ playing: this.playing, progress: this.playbackProgress });
      this.render();
      if (this.playbackProgress >= 1) {
        this.playing = false;
        this.onPlaybackUpdate?.({ playing: false, progress: 1 });
        return;
      }
      this._rafId = requestAnimationFrame(step);
    };
    this._rafId = requestAnimationFrame(step);
    this.onPlaybackUpdate?.({ playing: true, progress: this.playbackProgress });
  }

  pausePlayback() {
    this.playing = false;
    if (this._rafId) {
      cancelAnimationFrame(this._rafId);
      this._rafId = null;
    }
    this.onPlaybackUpdate?.({ playing: false, progress: this.playbackProgress });
  }

  stopPlayback() {
    this.pausePlayback();
    this.playbackProgress = 1;
    this.onPlaybackUpdate?.({ playing: false, progress: 1 });
    this.render();
  }

  setPlaybackProgress(val) {
    this.playbackProgress = Math.max(0, Math.min(1, Number(val)));
    this.render();
  }

  setPlaybackSpeed(speed) {
    this.playbackSpeed = Math.max(1, Math.min(20, Number(speed || 4)));
  }

  // ---- 渲染 ----

  render() {
    const ctx = this.ctx;
    if (!ctx) return;
    const dpr = window.devicePixelRatio || 1;
    const cssW = this.canvas.width / dpr;
    const cssH = this.canvas.height / dpr;
    const isDark = document.documentElement.dataset.theme === 'dark';

    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // 1. 背景工作台
    ctx.fillStyle = isDark ? '#0f141c' : '#e8edf3';
    ctx.fillRect(0, 0, cssW, cssH);

    // 细腻工作台网格点
    this._drawWorkbenchGrid(ctx, cssW, cssH, isDark);

    if (this.page) {
      const p = this.page;
      const sx = this.panX;
      const sy = this.panY;
      const pw = p.widthMm * this.scale;
      const ph = p.heightMm * this.scale;

      // 2. 纸张阴影与纸面
      ctx.save();
      ctx.shadowColor = isDark ? 'rgba(0,0,0,0.55)' : 'rgba(15, 23, 42, 0.16)';
      ctx.shadowBlur = 22;
      ctx.shadowOffsetY = 6;
      ctx.fillStyle = isDark ? '#18202c' : '#ffffff';
      ctx.fillRect(sx, sy, pw, ph);
      ctx.restore();

      ctx.strokeStyle = isDark ? '#2d3a4d' : '#cbd5e1';
      ctx.lineWidth = 1;
      ctx.strokeRect(sx, sy, pw, ph);

      // 3. 模板参考线与页边距
      this._drawGuides(ctx, p, sx, sy, isDark);

      // 4. 空驶虚线路径
      if (this.showTravel && p.strokes.length > 0) {
        this._drawTravelPaths(ctx, p.strokes, sx, sy, isDark);
      }

      // 5. 正文笔画路径（支持进度回放）
      this._drawInkStrokes(ctx, p.strokes, sx, sy, isDark);

      // 6. 原点标记 (0,0) 与机器方向
      this._drawOriginMarker(ctx, p, sx, sy);

      // 7. 机器实时机头位置
      if (this.machineHead) {
        this._drawMachineHead(ctx, this.machineHead, sx, sy);
      }
    }

    // 8. 顶部与左侧毫米标尺
    this._drawRulers(ctx, cssW, cssH, isDark);

    ctx.restore();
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
    if (!g) return;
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
      // 页边距虚线框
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

      // 横线笔记参考线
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

    // 若非回放中且进度为 1，整批绘制性能极快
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

    // 回放模式：先淡色画全部底稿，再亮色画已写部分 + 动画笔尖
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
    const oy = cfg.originCorner === 'bottom-left' ? sy + page.heightMm * this.scale : sy;
    const ox = sx;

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
    ctx.fillText('(0,0)', ox + 7, oy - 6);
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

    // 选择合适的毫米主刻度步长
    const candidates = [5, 10, 20, 50, 100];
    const majorMm = candidates.find((c) => c * this.scale >= 44) || 100;
    const minorMm = majorMm / 5;

    ctx.font = '10px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.fillStyle = textCol;
    ctx.strokeStyle = textCol;

    // 水平标尺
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

    // 垂直标尺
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

    // 左上角 mm 角标
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, RULER_SIZE, RULER_SIZE);
    ctx.strokeStyle = border;
    ctx.strokeRect(0.5, 0.5, RULER_SIZE - 1, RULER_SIZE - 1);
    ctx.fillStyle = textCol;
    ctx.fillText('mm', 2, 14);
  }
}
