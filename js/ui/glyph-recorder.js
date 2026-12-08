import { extractSingleLineFromImage } from '../fonts/skeleton.js';
import { enableLightDismiss } from './settings-dialog.js';

const PRESET_GROUPS = {
  digits: Array.from('0123456789¥.-/年月日'),
  rmb: Array.from('零壹贰叁肆伍陆柒捌玖拾佰仟万亿元角分整'),
};

/**
 * 双模式个人手写录制弹窗：
 * 1) 连笔签名录制（signature）：宽画板一笔或多笔录入某签字人的整段签名，自动绑定 KV 映射
 * 2) 单字笔迹覆盖（char）：280×280 米字格录制单个数字/汉字，全局优先替换
 */
export class GlyphRecorderDialog {
  constructor(dialog, fontEngine, callbacks = {}, onToast = null) {
    this.dialog = dialog;
    this.fontEngine = fontEngine;
    if (typeof callbacks === 'function') {
      this.callbacks = { onCharChange: callbacks };
    } else {
      this.callbacks = callbacks || {};
    }
    this.onToast = onToast;

    this._mode = 'signature';

    // 单字模式状态
    this.canvas = dialog.querySelector('#rec-pad');
    this.ctx = this.canvas.getContext('2d');
    this.charInput = dialog.querySelector('#rec-char-input');
    this.chipsEl = dialog.querySelector('#rec-chips');
    this.statusEl = dialog.querySelector('#rec-status');
    this.currentChar = '0';
    this.strokes = [];
    this._activeGroup = 'digits';

    // 签名模式状态
    this.sigCanvas = dialog.querySelector('#rec-sig-pad');
    this.sigCtx = this.sigCanvas.getContext('2d');
    this.sigNameInput = dialog.querySelector('#rec-sig-name');
    this.sigChipsEl = dialog.querySelector('#rec-sig-chips');
    this.sigStatusEl = dialog.querySelector('#rec-sig-status');
    this.sigStrokes = [];
    this._sigBgImg = null;
    this._sigShowBg = true;
    this._charBgImg = null;
    this._charShowBg = true;

    enableLightDismiss(dialog);
    this._bind();
  }

  _bindPadPointer(canvas, getStrokes, onUpdate) {
    let drawing = false;
    let activeStroke = null;
    const toLocal = (e) => {
      const rect = canvas.getBoundingClientRect();
      const sx = canvas.width / rect.width;
      const sy = canvas.height / rect.height;
      return {
        x: Math.max(0, Math.min(canvas.width, (e.clientX - rect.left) * sx)),
        y: Math.max(0, Math.min(canvas.height, (e.clientY - rect.top) * sy)),
      };
    };

    canvas.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      e.preventDefault();
      drawing = true;
      activeStroke = [toLocal(e)];
      getStrokes().push(activeStroke);
      canvas.setPointerCapture(e.pointerId);
      onUpdate();
    });

    canvas.addEventListener('pointermove', (e) => {
      if (!drawing || !activeStroke) return;
      const pt = toLocal(e);
      const last = activeStroke[activeStroke.length - 1];
      if (Math.hypot(pt.x - last.x, pt.y - last.y) >= 2.5) {
        activeStroke.push(pt);
        onUpdate();
      }
    });

    const finish = (e) => {
      if (!drawing) return;
      drawing = false;
      if (activeStroke && activeStroke.length < 2) {
        const p = activeStroke[0];
        activeStroke.push({ x: p.x + 1.5, y: p.y + 1.5 });
      }
      activeStroke = null;
      try {
        canvas.releasePointerCapture(e.pointerId);
      } catch {
        // ignore
      }
      onUpdate();
    };
    canvas.addEventListener('pointerup', finish);
    canvas.addEventListener('pointercancel', finish);
  }

  _bind() {
    this.dialog.querySelector('#rec-close-btn').addEventListener('click', () => this.dialog.close());

    this.dialog.querySelectorAll('[data-rec-mode]').forEach((btn) => {
      btn.addEventListener('click', () => this.switchMode(btn.dataset.recMode));
    });

    // ---- 签名模式事件 ----
    this._bindPadPointer(
      this.sigCanvas,
      () => this.sigStrokes,
      () => this._renderSigPad()
    );

    this.sigNameInput.addEventListener('input', () => {
      this._loadSignaturePreview(this.sigNameInput.value.trim(), false);
    });

    this.dialog.querySelector('#rec-sig-undo-btn').addEventListener('click', () => {
      if (this.sigStrokes.length > 0) {
        this.sigStrokes.pop();
        this._renderSigPad();
      }
    });

    this.dialog.querySelector('#rec-sig-clear-btn').addEventListener('click', () => {
      this.sigStrokes = [];
      this._renderSigPad();
    });

    this.dialog.querySelector('#rec-sig-save-btn').addEventListener('click', () => {
      const name = this.sigNameInput.value.trim();
      if (!name) return this.onToast?.('请输入签字人姓名（作为 KV 匹配键）', 'warning');
      if (this.sigStrokes.length === 0) return this.onToast?.('请先在签名区手写签名', 'warning');

      const sig = this._normalizeSignature(this.sigStrokes);
      this.fontEngine.setSignature(name, sig);
      this._renderSigChips();
      this._updateSigStatus(name);
      this.callbacks.onSignatureSaved?.(name, sig);
      this.onToast?.(`已保存并绑定「${name}」连笔签名`, 'success');
    });

    this.dialog.querySelector('#rec-sig-del-btn').addEventListener('click', () => {
      const name = this.sigNameInput.value.trim();
      if (!name) return;
      this.fontEngine.deleteSignature(name);
      this.sigStrokes = [];
      this._renderSigPad();
      this._renderSigChips();
      this._updateSigStatus(name);
      this.callbacks.onSignatureDeleted?.(name);
      this.onToast?.(`已删除「${name}」的连笔签名`, 'info');
    });

    // ---- 签名图片上传自动抽单线 ----
    const runSigImageExtract = () => {
      if (!this._sigBgImg) return;
      const threshEl = this.dialog.querySelector('#rec-sig-img-thresh');
      const adaptiveEl = this.dialog.querySelector('#rec-sig-img-adaptive');
      const invertEl = this.dialog.querySelector('#rec-sig-img-invert');
      const noiseEl = this.dialog.querySelector('#rec-sig-img-noise');
      const threshVal = Number(threshEl?.value || 0);
      const valLbl = this.dialog.querySelector('#val-rec-sig-thresh');
      if (valLbl) valLbl.textContent = threshVal > 0 ? `+${threshVal}` : String(threshVal);

      const res = extractSingleLineFromImage(this._sigBgImg, {
        thresholdBias: threshVal,
        adaptive: adaptiveEl ? adaptiveEl.checked : true,
        invert: Boolean(invertEl?.checked),
        minNoiseArea: Number(noiseEl?.value || 6),
      });

      const padW = this.sigCanvas.width;
      const padH = this.sigCanvas.height;
      const innerH = padH * 0.72;
      const aspect = Math.max(0.5, Number(res.aspectRatio || 2.5));
      const targetW = Math.min(padW * 0.84, innerH * aspect);
      const actualH = targetW / aspect;
      const normH = Number(res.normHeight || 1);
      const cropDrawH = actualH * normH;
      const ox = (padW - targetW) / 2;
      const oy = (padH - cropDrawH) / 2;

      this._sigBgMeta = { ox, oy, drawW: targetW, drawH: cropDrawH, cropFrac: res.cropFrac };
      this.sigStrokes = res.strokes.map((s) =>
        s.map((p) => ({ x: ox + p.x * actualH, y: oy + p.y * actualH }))
      );
      this._renderSigPad();
      this.sigStatusEl.textContent =
        res.strokes.length > 0
          ? `已从图片自动提取 ${res.strokes.length} 条单线笔画，可调节阈值或撤销杂笔后点击保存`
          : '未识别到明显笔画，可尝试关闭“自适应”或反色、调节阈值';
    };

    const sigImgInput = this.dialog.querySelector('#rec-sig-img-input');
    sigImgInput?.addEventListener('change', (e) => {
      const file = e.target.files?.[0];
      e.target.value = '';
      if (!file) return;
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        URL.revokeObjectURL(url);
        this._sigBgImg = img;
        this._sigShowBg = true;
        this.dialog.querySelector('#rec-sig-img-controls')?.classList.remove('hidden');
        const clearBgBtn = this.dialog.querySelector('#rec-sig-img-clear-bg');
        if (clearBgBtn) clearBgBtn.textContent = '隐藏底图';
        runSigImageExtract();
        this.onToast?.('已加载图片并自动提取单线笔画', 'success');
      };
      img.onerror = () => {
        URL.revokeObjectURL(url);
        this.onToast?.('图片加载失败，请选择 PNG / JPG / WebP 图片', 'error');
      };
      img.src = url;
    });

    this.dialog.querySelector('#rec-sig-img-thresh')?.addEventListener('input', runSigImageExtract);
    this.dialog.querySelector('#rec-sig-img-adaptive')?.addEventListener('change', runSigImageExtract);
    this.dialog.querySelector('#rec-sig-img-invert')?.addEventListener('change', runSigImageExtract);
    this.dialog.querySelector('#rec-sig-img-noise')?.addEventListener('input', runSigImageExtract);
    this.dialog.querySelector('#rec-sig-img-clear-bg')?.addEventListener('click', (e) => {
      this._sigShowBg = !this._sigShowBg;
      e.target.textContent = this._sigShowBg ? '隐藏底图' : '显示底图';
      this._renderSigPad();
    });

    // ---- 单字模式事件 ----
    this._bindPadPointer(
      this.canvas,
      () => this.strokes,
      () => this._renderPad()
    );

    this.dialog.querySelectorAll('[data-rec-group]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this._activeGroup = btn.dataset.recGroup;
        this.dialog
          .querySelectorAll('[data-rec-group]')
          .forEach((b) => {
            const active = b === btn;
            b.classList.toggle('active', active);
            b.setAttribute('aria-selected', active ? 'true' : 'false');
            b.tabIndex = active ? 0 : -1;
          });
        this._renderChips();
      });
    });

    this.charInput.addEventListener('input', () => {
      const ch = Array.from(this.charInput.value.trim())[0];
      if (ch) {
        this.selectChar(ch);
      }
    });

    this.dialog.querySelector('#rec-undo-btn').addEventListener('click', () => {
      if (this.strokes.length > 0) {
        this.strokes.pop();
        this._renderPad();
      }
    });

    this.dialog.querySelector('#rec-clear-btn').addEventListener('click', () => {
      this.strokes = [];
      this._renderPad();
    });

    this.dialog.querySelector('#rec-save-btn').addEventListener('click', () => {
      const ch = Array.from(this.charInput.value.trim())[0] || this.currentChar;
      if (!ch) return this.onToast?.('请输入要录制的字符', 'warning');
      if (this.strokes.length === 0) return this.onToast?.('请先在米字格内书写至少一笔', 'warning');

      const glyph = this._normalizeCharStrokes(this.strokes);
      this.fontEngine.setPersonalGlyph(ch, glyph);
      this.currentChar = ch;
      this._renderChips();
      this._updateStatus();
      this.callbacks.onCharChange?.();
      this.onToast?.(`已保存手写字符「${ch}」`, 'success');
    });

    this.dialog.querySelector('#rec-del-btn').addEventListener('click', () => {
      const ch = Array.from(this.charInput.value.trim())[0] || this.currentChar;
      if (!ch) return;
      this.fontEngine.deletePersonalGlyph(ch);
      this.strokes = [];
      this._renderPad();
      this._renderChips();
      this._updateStatus();
      this.callbacks.onCharChange?.();
      this.onToast?.(`已清除手写字符「${ch}」`, 'info');
    });

    // ---- 单字图片上传自动抽单线 ----
    const runCharImageExtract = () => {
      if (!this._charBgImg) return;
      const threshVal = Number(this.dialog.querySelector('#rec-char-img-thresh')?.value || 0);
      const adaptive = this.dialog.querySelector('#rec-char-img-adaptive')?.checked ?? true;
      const res = extractSingleLineFromImage(this._charBgImg, {
        maxWidth: 180,
        maxHeight: 180,
        thresholdBias: threshVal,
        adaptive,
        minNoiseArea: 4,
      });
      const padSize = this.canvas.width;
      const boxSize = padSize * 0.78;
      const pad = (padSize - boxSize) / 2;
      const aspect = Math.max(0.2, Number(res.aspectRatio || 1));
      const scaleH = Math.min(boxSize, boxSize / aspect);
      const ox = pad + (boxSize - scaleH * aspect) / 2;
      const oy = pad + (boxSize - scaleH) / 2;

      this.strokes = res.strokes.map((s) =>
        s.map((p) => ({ x: ox + p.x * scaleH, y: oy + p.y * scaleH }))
      );
      this._renderPad();
      this.statusEl.textContent =
        res.strokes.length > 0
          ? `已自动提取 ${res.strokes.length} 条单线笔画，可调节阈值或微修后保存「${this.currentChar}」`
          : '未识别到明显笔画，请调高阈值或切换自适应模式';
    };

    this.dialog.querySelector('#rec-char-img-input')?.addEventListener('change', (e) => {
      const file = e.target.files?.[0];
      e.target.value = '';
      if (!file) return;
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        URL.revokeObjectURL(url);
        this._charBgImg = img;
        this._charShowBg = true;
        this.dialog.querySelector('#rec-char-img-controls')?.classList.remove('hidden');
        runCharImageExtract();
      };
      img.src = url;
    });
    this.dialog.querySelector('#rec-char-img-thresh')?.addEventListener('input', runCharImageExtract);
    this.dialog.querySelector('#rec-char-img-adaptive')?.addEventListener('change', runCharImageExtract);

    this.dialog.querySelector('#rec-export-btn').addEventListener('click', () => {
      const txt = this.fontEngine.exportPersonalGlyphsJson();
      const blob = new Blob([txt], { type: 'application/json;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'personal_handwriting_glyphs.json';
      a.click();
      URL.revokeObjectURL(url);
    });

    this.dialog.querySelector('#rec-import-input').addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      e.target.value = '';
      if (!file) return;
      try {
        const txt = await file.text();
        const cnt = this.fontEngine.importPersonalGlyphsJson(txt);
        this.selectChar(this.currentChar);
        this.callbacks.onCharChange?.();
        this.onToast?.(`成功导入 ${cnt} 个个人手写字符`, 'success');
      } catch (err) {
        this.onToast?.(`导入失败：${err.message}`, 'error');
      }
    });
  }

  switchMode(mode) {
    this._mode = mode;
    this.dialog.querySelectorAll('[data-rec-mode]').forEach((btn) => {
      const active = btn.dataset.recMode === mode;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
      btn.tabIndex = active ? 0 : -1;
    });
    this.dialog.querySelectorAll('[data-rec-panel]').forEach((p) => {
      p.classList.toggle('hidden', p.dataset.recPanel !== mode);
    });
    if (mode === 'signature') {
      this._renderSigChips();
      this._renderSigPad();
      this._updateSigStatus(this.sigNameInput.value.trim());
    } else {
      this.selectChar(this.currentChar);
    }
  }

  open(initialChar = '0') {
    this.selectChar(initialChar);
    this.switchMode('char');
    this.dialog.showModal();
  }

  openSignature(signerName = '') {
    const clean = String(signerName || '').trim() || this.fontEngine.listSignatures()[0] || '张三';
    this.sigNameInput.value = clean;
    this._loadSignaturePreview(clean, true);
    this.switchMode('signature');
    this.dialog.showModal();
  }

  _loadSignaturePreview(name, overwriteBlank = true) {
    const saved = this.fontEngine.getSignature(name);
    const padH = this.sigCanvas.height;
    const padW = this.sigCanvas.width;
    const innerH = padH * 0.72;
    const marginY = (padH - innerH) / 2;

    if (saved && Array.isArray(saved.strokes)) {
      const targetW = Math.min(padW * 0.84, innerH * saved.aspectRatio);
      const actualH = targetW / saved.aspectRatio;
      const ox = (padW - targetW) / 2;
      const oy = (padH - actualH) / 2;
      this.sigStrokes = saved.strokes.map((pts) =>
        pts.map((p) => ({
          x: ox + p.x * actualH,
          y: oy + p.y * actualH,
        }))
      );
    } else if (overwriteBlank) {
      this.sigStrokes = [];
    }
    this._renderSigChips();
    this._renderSigPad();
    this._updateSigStatus(name);
  }

  _updateSigStatus(name) {
    const count = this.fontEngine.personalSignatures.size;
    const has = name && this.fontEngine.hasSignature(name);
    this.sigStatusEl.textContent = name
      ? `「${name}」${has ? '已保存连笔签名（可在 KV 映射中直接启用）' : '尚未录制连笔签名'} · 签名库共 ${count} 人`
      : `签名库共 ${count} 人`;
  }

  _renderSigChips() {
    const names = Array.from(
      new Set(['张三', '李四', '王五', '赵六', ...this.fontEngine.listSignatures()])
    );
    const active = this.sigNameInput.value.trim();
    this.sigChipsEl.innerHTML = '';
    for (const n of names) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'sig-pill';
      if (n === active) btn.classList.add('active');
      if (this.fontEngine.hasSignature(n)) btn.classList.add('recorded');
      btn.textContent = n;
      btn.addEventListener('click', () => {
        this.sigNameInput.value = n;
        this._loadSignaturePreview(n, true);
      });
      this.sigChipsEl.appendChild(btn);
    }
  }

  _normalizeSignature(rawPixelStrokes) {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    const valid = rawPixelStrokes.filter((s) => s.length >= 2);
    for (const s of valid) {
      for (const p of s) {
        minX = Math.min(minX, p.x);
        minY = Math.min(minY, p.y);
        maxX = Math.max(maxX, p.x);
        maxY = Math.max(maxY, p.y);
      }
    }
    const w = Math.max(12, maxX - minX);
    const h = Math.max(12, maxY - minY);
    const aspectRatio = Math.max(0.5, Math.min(6.5, w / h));
    const strokes = valid.map((s) =>
      s.map((p) => ({
        x: Number(((p.x - minX) / h).toFixed(4)),
        y: Number(((p.y - minY) / h).toFixed(4)),
      }))
    );
    return { aspectRatio: Number(aspectRatio.toFixed(3)), strokes };
  }

  _renderSigPad() {
    const ctx = this.sigCtx;
    const w = this.sigCanvas.width;
    const h = this.sigCanvas.height;
    const isDark = document.documentElement.dataset.theme === 'dark';

    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = isDark ? '#0e141d' : '#ffffff';
    ctx.fillRect(0, 0, w, h);

    // 签名基线与参考框
    ctx.save();
    ctx.strokeStyle = isDark ? 'rgba(148,163,184,0.2)' : 'rgba(148,163,184,0.36)';
    ctx.setLineDash([5, 4]);
    ctx.lineWidth = 1;
    ctx.strokeRect(18, 16, w - 36, h - 32);
    ctx.beginPath();
    ctx.moveTo(24, h * 0.72);
    ctx.lineTo(w - 24, h * 0.72);
    ctx.stroke();
    ctx.restore();

    if (this._sigBgImg && this._sigShowBg) {
      const iw = this._sigBgImg.naturalWidth || w;
      const ih = this._sigBgImg.naturalHeight || h;
      ctx.save();
      ctx.globalAlpha = 0.25;
      if (this._sigBgMeta?.cropFrac) {
        const { ox, oy, drawW, drawH, cropFrac } = this._sigBgMeta;
        ctx.drawImage(
          this._sigBgImg,
          cropFrac.fx * iw,
          cropFrac.fy * ih,
          cropFrac.fw * iw,
          cropFrac.fh * ih,
          ox,
          oy,
          drawW,
          drawH
        );
      } else {
        const boxW = w - 36;
        const boxH = h - 32;
        const ratio = Math.min(boxW / iw, boxH / ih);
        const dw = iw * ratio;
        const dh = ih * ratio;
        ctx.drawImage(this._sigBgImg, (w - dw) / 2, (h - dh) / 2, dw, dh);
      }
      ctx.restore();
    }

    if (this.sigStrokes.length === 0) {
      ctx.save();
      ctx.fillStyle = isDark ? 'rgba(148,163,184,0.28)' : 'rgba(100,116,139,0.28)';
      ctx.font = '13px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(`在此手写「${this.sigNameInput.value.trim() || '签字人'}」的连笔签名`, w / 2, h / 2);
      ctx.restore();
    }

    ctx.save();
    ctx.strokeStyle = isDark ? '#38bdf8' : '#0f172a';
    ctx.lineWidth = 2.8;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const s of this.sigStrokes) {
      if (s.length < 2) continue;
      ctx.beginPath();
      ctx.moveTo(s[0].x, s[0].y);
      for (let i = 1; i < s.length; i++) ctx.lineTo(s[i].x, s[i].y);
      ctx.stroke();
      ctx.fillStyle = '#10b981';
      ctx.beginPath();
      ctx.arc(s[0].x, s[0].y, 3, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  // ---- 单字模式绘制与归一化 ----

  selectChar(ch) {
    this.currentChar = ch;
    this.charInput.value = ch;
    const saved = this.fontEngine.getPersonalGlyph(ch);
    const padSize = this.canvas.width;
    const boxSize = padSize * 0.78;
    const pad = (padSize - boxSize) / 2;

    if (saved && Array.isArray(saved.strokes)) {
      this.strokes = saved.strokes.map((pts) =>
        pts.map((p) => ({
          x: pad + p.x * boxSize,
          y: pad + p.y * boxSize,
        }))
      );
    } else {
      this.strokes = [];
    }
    this._renderChips();
    this._renderPad();
    this._updateStatus();
  }

  _updateStatus() {
    const total = this.fontEngine.personalGlyphs.size;
    const hasCur = this.fontEngine.hasPersonalGlyph(this.currentChar);
    this.statusEl.textContent = `当前「${this.currentChar}」${hasCur ? '已录制（书写时自动优先使用）' : '未录制'} · 共已录制 ${total} 字`;
  }

  _renderChips() {
    const list = PRESET_GROUPS[this._activeGroup] || PRESET_GROUPS.digits;
    this.chipsEl.innerHTML = '';
    for (const ch of list) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'rec-chip';
      if (ch === this.currentChar) btn.classList.add('active');
      if (this.fontEngine.hasPersonalGlyph(ch)) btn.classList.add('recorded');
      btn.textContent = ch;
      btn.addEventListener('click', () => this.selectChar(ch));
      this.chipsEl.appendChild(btn);
    }
  }

  _normalizeCharStrokes(rawPixelStrokes) {
    const padSize = this.canvas.width;
    const boxSize = padSize * 0.78;
    const pad = (padSize - boxSize) / 2;

    let minX = Infinity;
    let maxX = -Infinity;
    const strokes = rawPixelStrokes
      .filter((s) => s.length >= 2)
      .map((s) =>
        s.map((p) => {
          const nx = (p.x - pad) / boxSize;
          const ny = (p.y - pad) / boxSize;
          minX = Math.min(minX, nx);
          maxX = Math.max(maxX, nx);
          return { x: nx, y: ny };
        })
      );

    const spanX = Number.isFinite(minX) ? Math.max(0.28, maxX - minX + 0.16) : 0.9;
    const width = Math.min(1.05, Math.max(0.36, spanX));
    return { width, strokes };
  }

  refreshTheme() {
    this._renderSigPad();
    this._renderPad();
  }

  _renderPad() {
    const ctx = this.ctx;
    const w = this.canvas.width;
    const h = this.canvas.height;
    const isDark = document.documentElement.dataset.theme === 'dark';

    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = isDark ? '#0e141d' : '#ffffff';
    ctx.fillRect(0, 0, w, h);

    const margin = w * 0.11;
    const inner = w - margin * 2;
    ctx.save();
    ctx.strokeStyle = isDark ? 'rgba(148,163,184,0.22)' : 'rgba(148,163,184,0.4)';
    ctx.lineWidth = 1;
    ctx.strokeRect(margin, margin, inner, inner);
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(w / 2, margin);
    ctx.lineTo(w / 2, h - margin);
    ctx.moveTo(margin, h / 2);
    ctx.lineTo(w - margin, h / 2);
    ctx.moveTo(margin, margin);
    ctx.lineTo(w - margin, h - margin);
    ctx.moveTo(w - margin, margin);
    ctx.lineTo(margin, h - margin);
    ctx.stroke();
    ctx.restore();

    if (this._charBgImg && this._charShowBg) {
      ctx.save();
      ctx.globalAlpha = 0.22;
      ctx.drawImage(this._charBgImg, margin, margin, inner, inner);
      ctx.restore();
    }

    if (this.strokes.length === 0 && this.currentChar) {
      ctx.save();
      ctx.fillStyle = isDark ? 'rgba(148,163,184,0.14)' : 'rgba(15,23,42,0.08)';
      ctx.font = `400 ${Math.round(inner * 0.85)}px "Ma Shan Zheng", "KaiTi", "STKaiti", serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(this.currentChar, w / 2, h / 2 + 4);
      ctx.restore();
    }

    ctx.save();
    ctx.strokeStyle = isDark ? '#38bdf8' : '#0f172a';
    ctx.lineWidth = 3;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    for (const s of this.strokes) {
      if (s.length < 2) continue;
      ctx.beginPath();
      ctx.moveTo(s[0].x, s[0].y);
      for (let i = 1; i < s.length; i++) ctx.lineTo(s[i].x, s[i].y);
      ctx.stroke();
      ctx.fillStyle = '#10b981';
      ctx.beginPath();
      ctx.arc(s[0].x, s[0].y, 3.5, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }
}
