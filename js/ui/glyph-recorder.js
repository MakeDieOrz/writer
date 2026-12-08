import { enableLightDismiss } from './settings-dialog.js';

const PRESET_GROUPS = {
  digits: Array.from('0123456789¥.-/年月日'),
  rmb: Array.from('零壹贰叁肆伍陆柒捌玖拾佰仟万亿元角分整'),
};

/**
 * 个人手写字库 / 签名录制器弹窗。
 * 用户可用鼠标/触控板/手写笔直接在米字格内单线书写数字、大写金额或个人签名，保存后即刻覆盖主画布排版。
 */
export class GlyphRecorderDialog {
  constructor(dialog, fontEngine, onChange, onToast) {
    this.dialog = dialog;
    this.fontEngine = fontEngine;
    this.onChange = onChange;
    this.onToast = onToast;

    this.canvas = dialog.querySelector('#rec-pad');
    this.ctx = this.canvas.getContext('2d');
    this.charInput = dialog.querySelector('#rec-char-input');
    this.chipsEl = dialog.querySelector('#rec-chips');
    this.statusEl = dialog.querySelector('#rec-status');

    this.currentChar = '0';
    this.strokes = []; // Array<Array<{x, y}>> 像素坐标 0..300
    this._drawing = false;
    this._activeStroke = null;
    this._activeGroup = 'digits';

    enableLightDismiss(dialog);
    this._bind();
  }

  _bind() {
    this.dialog.querySelector('#rec-close-btn').addEventListener('click', () => this.dialog.close());

    this.dialog.querySelectorAll('[data-rec-group]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this._activeGroup = btn.dataset.recGroup;
        this.dialog
          .querySelectorAll('[data-rec-group]')
          .forEach((b) => b.classList.toggle('active', b === btn));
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
      if (!ch) return this.onToast('请输入要录制的字符', 'warning');
      if (this.strokes.length === 0) return this.onToast('请先在米字格内书写至少一笔', 'warning');

      const glyph = this._normalizeStrokes(this.strokes);
      this.fontEngine.setPersonalGlyph(ch, glyph);
      this.currentChar = ch;
      this._renderChips();
      this._updateStatus();
      this.onChange?.();
      this.onToast(`已保存手写字符「${ch}」`, 'success');
    });

    this.dialog.querySelector('#rec-del-btn').addEventListener('click', () => {
      const ch = Array.from(this.charInput.value.trim())[0] || this.currentChar;
      if (!ch) return;
      this.fontEngine.deletePersonalGlyph(ch);
      this.strokes = [];
      this._renderPad();
      this._renderChips();
      this._updateStatus();
      this.onChange?.();
      this.onToast(`已清除手写字符「${ch}」`, 'info');
    });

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
        this.onChange?.();
        this.onToast(`成功导入 ${cnt} 个个人手写字符`, 'success');
      } catch (err) {
        this.onToast(`导入失败：${err.message}`, 'error');
      }
    });

    // 画板指针事件
    const toLocal = (e) => {
      const rect = this.canvas.getBoundingClientRect();
      const scaleX = this.canvas.width / rect.width;
      const scaleY = this.canvas.height / rect.height;
      return {
        x: Math.max(0, Math.min(this.canvas.width, (e.clientX - rect.left) * scaleX)),
        y: Math.max(0, Math.min(this.canvas.height, (e.clientY - rect.top) * scaleY)),
      };
    };

    this.canvas.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      this._drawing = true;
      const pt = toLocal(e);
      this._activeStroke = [pt];
      this.strokes.push(this._activeStroke);
      this.canvas.setPointerCapture(e.pointerId);
      this._renderPad();
    });

    this.canvas.addEventListener('pointermove', (e) => {
      if (!this._drawing || !this._activeStroke) return;
      const pt = toLocal(e);
      const last = this._activeStroke[this._activeStroke.length - 1];
      if (Math.hypot(pt.x - last.x, pt.y - last.y) >= 3) {
        this._activeStroke.push(pt);
        this._renderPad();
      }
    });

    const finishStroke = (e) => {
      if (!this._drawing) return;
      this._drawing = false;
      if (this._activeStroke && this._activeStroke.length < 2) {
        // 单击点按，生成一个微短线段保证落笔成点
        const p = this._activeStroke[0];
        this._activeStroke.push({ x: p.x + 1.5, y: p.y + 1.5 });
      }
      this._activeStroke = null;
      try {
        this.canvas.releasePointerCapture(e.pointerId);
      } catch {
        // ignore
      }
      this._renderPad();
    };
    this.canvas.addEventListener('pointerup', finishStroke);
    this.canvas.addEventListener('pointercancel', finishStroke);
  }

  open(initialChar = '0') {
    this.selectChar(initialChar);
    this.dialog.showModal();
  }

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

  _normalizeStrokes(rawPixelStrokes) {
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

    // 数字或窄符号自适应较窄的进位宽度，汉字保留约 0.95~1.0
    const spanX = Number.isFinite(minX) ? Math.max(0.28, maxX - minX + 0.16) : 0.9;
    const width = Math.min(1.05, Math.max(0.36, spanX));
    return { width, strokes };
  }

  _renderPad() {
    const ctx = this.ctx;
    const w = this.canvas.width;
    const h = this.canvas.height;
    const isDark = document.documentElement.dataset.theme === 'dark';

    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = isDark ? '#0e141d' : '#ffffff';
    ctx.fillRect(0, 0, w, h);

    // 米字格底纹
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

    // 若当前画布空白，绘制淡色描红参考字
    if (this.strokes.length === 0 && this.currentChar) {
      ctx.save();
      ctx.fillStyle = isDark ? 'rgba(148,163,184,0.14)' : 'rgba(15,23,42,0.08)';
      ctx.font = `400 ${Math.round(inner * 0.85)}px "Ma Shan Zheng", "KaiTi", "STKaiti", serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(this.currentChar, w / 2, h / 2 + 4);
      ctx.restore();
    }

    // 绘制已录入笔画（含起笔绿色圆点，方便确认单线走向）
    ctx.save();
    ctx.strokeStyle = isDark ? '#38bdf8' : '#0f172a';
    ctx.lineWidth = 3;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    for (const s of this.strokes) {
      if (s.length < 2) continue;
      ctx.beginPath();
      ctx.moveTo(s[0].x, s[0].y);
      for (let i = 1; i < s.length; i++) {
        ctx.lineTo(s[i].x, s[i].y);
      }
      ctx.stroke();

      ctx.fillStyle = '#10b981';
      ctx.beginPath();
      ctx.arc(s[0].x, s[0].y, 3.5, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }
}
