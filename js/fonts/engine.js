import { getHersheyGlyph, hasHersheyGlyph } from './hershey.js';
import { getCachedHanziGlyphSync, isCjkChar, prefetchHanziChars } from './hanzi.js';
import { extractSkeletonGlyph } from './skeleton.js';
import { parseCustomJsonFont } from './custom-font.js';

const PERSONAL_STORAGE_KEY = 'grbl_writer_personal_glyphs_v1';
const SIGNATURES_STORAGE_KEY = 'grbl_writer_signatures_v1';
const DIRECT_VECTOR_MARKS = new Set(['×', '✕', '✖', '✗', '✘', '√', '✓', '✔', '○', '△', '÷', '±']);

/**
 * 统一矢量字体调度引擎。
 * 结合统一 FontLibrary（内置开源手写 Web Font、本地目录导入、GitHub 远程字库、规范汉字中线、系统离线字体）、
 * 个人单字手写笔迹覆盖，以及“签字人整段连笔签名”库。
 */
export class FontEngine {
  constructor(fontLibrary = null) {
    this.fontLibrary = fontLibrary;
    this.customGlyphs = null;
    this.personalGlyphs = new Map();
    this.personalSignatures = new Map();
    this._loadPersonalGlyphs();
    this._loadPersonalSignatures();
  }

  _loadPersonalGlyphs() {
    try {
      const raw = localStorage.getItem(PERSONAL_STORAGE_KEY);
      if (!raw) return;
      const obj = JSON.parse(raw);
      for (const [ch, g] of Object.entries(obj)) {
        if (g && Array.isArray(g.strokes)) {
          this.personalGlyphs.set(ch, g);
        }
      }
    } catch {
      // ignore corrupted cache
    }
  }

  _savePersonalGlyphs() {
    try {
      const obj = Object.fromEntries(this.personalGlyphs.entries());
      localStorage.setItem(PERSONAL_STORAGE_KEY, JSON.stringify(obj));
    } catch {
      // ignore quota error
    }
  }

  _loadPersonalSignatures() {
    try {
      const raw = localStorage.getItem(SIGNATURES_STORAGE_KEY);
      if (!raw) return;
      const obj = JSON.parse(raw);
      for (const [name, sig] of Object.entries(obj)) {
        if (sig && Array.isArray(sig.strokes) && sig.strokes.length > 0) {
          this.personalSignatures.set(name, sig);
        }
      }
    } catch {
      // ignore corrupted cache
    }
  }

  _savePersonalSignatures() {
    try {
      const obj = Object.fromEntries(this.personalSignatures.entries());
      localStorage.setItem(SIGNATURES_STORAGE_KEY, JSON.stringify(obj));
    } catch {
      // ignore quota error
    }
  }

  // ---- 单字手写录字 ----

  setPersonalGlyph(char, glyph) {
    if (!char || !glyph) return;
    this.personalGlyphs.set(char, glyph);
    this._savePersonalGlyphs();
  }

  deletePersonalGlyph(char) {
    if (!char) return;
    this.personalGlyphs.delete(char);
    this._savePersonalGlyphs();
  }

  hasPersonalGlyph(char) {
    return this.personalGlyphs.has(char);
  }

  getPersonalGlyph(char) {
    return this.personalGlyphs.get(char) || null;
  }

  exportPersonalGlyphsJson() {
    const obj = {};
    for (const [ch, g] of this.personalGlyphs.entries()) {
      obj[ch] = {
        width: g.width ?? 1.0,
        strokes: (g.strokes || []).map((pts) =>
          pts.map((p) => [Number(p.x.toFixed(4)), Number(p.y.toFixed(4))])
        ),
      };
    }
    return JSON.stringify({ meta: { format: 'grbl-writer-single-stroke-v1' }, glyphs: obj }, null, 2);
  }

  importPersonalGlyphsJson(jsonText) {
    const map = parseCustomJsonFont(jsonText);
    for (const [ch, g] of map.entries()) {
      this.personalGlyphs.set(ch, g);
    }
    this._savePersonalGlyphs();
    return map.size;
  }

  // ---- 整段连笔签名库 ----

  setSignature(name, sig) {
    const key = String(name || '').trim();
    if (!key || !sig || !Array.isArray(sig.strokes)) return;
    this.personalSignatures.set(key, {
      aspectRatio: Math.max(0.5, Number(sig.aspectRatio || 2.5)),
      strokes: sig.strokes,
    });
    this._savePersonalSignatures();
  }

  deleteSignature(name) {
    const key = String(name || '').trim();
    if (!key) return;
    this.personalSignatures.delete(key);
    this._savePersonalSignatures();
  }

  hasSignature(name) {
    const key = String(name || '').trim();
    return Boolean(key && this.personalSignatures.has(key));
  }

  getSignature(name) {
    const key = String(name || '').trim();
    return key ? this.personalSignatures.get(key) || null : null;
  }

  listSignatures() {
    return Array.from(this.personalSignatures.keys());
  }

  exportSignaturesObj() {
    return Object.fromEntries(this.personalSignatures.entries());
  }

  importSignaturesObj(obj) {
    if (!obj || typeof obj !== 'object') return 0;
    let count = 0;
    for (const [name, sig] of Object.entries(obj)) {
      if (name && sig && Array.isArray(sig.strokes) && sig.strokes.length > 0) {
        this.personalSignatures.set(name, sig);
        count++;
      }
    }
    this._savePersonalSignatures();
    return count;
  }

  setCustomGlyphs(map) {
    this.customGlyphs = map;
  }

  resolveFontId(config = {}) {
    if (config.fontId && config.fontId !== 'auto') {
      return config.fontId;
    }
    if (config.defaultFontId) {
      return config.defaultFontId;
    }
    const mode = config.fontMode || 'hanzi_medians';
    if (mode === 'system_skeleton') {
      return String(config.systemFontFamily || '').includes('Xingkai') ? 'sys:xingkai' : 'sys:kaiti';
    }
    if (mode === 'web_handwriting') {
      const w = String(config.webHandwritingFont || '');
      if (w.includes('Long Cang')) return 'web:longcang';
      if (w.includes('Liu Jian')) return 'web:liujianmaocao';
      if (w.includes('Zhi Mang')) return 'web:zhimangxing';
      if (w.includes('Ma Shan')) return 'web:mashanzheng';
      return 'web:hongleixingshu';
    }
    return 'medians:hanzi';
  }

  /**
   * 并发预加载多个排版任务所需的全部字体资源（支持多签名同页使用多套字体）。
   */
  async prepareJobs(jobs, onProgress) {
    const list = Array.isArray(jobs) ? jobs : [];
    const sampleByFont = new Map();
    const medianChars = [];

    for (const job of list) {
      const cfg = job.config || {};
      const txt = String(job.text || '');
      const fontId = this.resolveFontId(cfg);

      if (!sampleByFont.has(fontId)) {
        sampleByFont.set(fontId, txt);
      } else if (sampleByFont.get(fontId).length < 24) {
        sampleByFont.set(fontId, sampleByFont.get(fontId) + txt);
      }

      const font = this.fontLibrary?.getFontById(fontId);
      if (fontId === 'medians:hanzi' && cfg.fontMode !== 'custom_json') {
        for (const c of Array.from(txt)) {
          if (
            isCjkChar(c) &&
            !(cfg.usePersonalGlyphs !== false && this.personalGlyphs.has(c))
          ) {
            medianChars.push(c);
          }
        }
      } else if (
        font &&
        (font.kind === 'web_css' ||
          font.kind === 'sys' ||
          font.kind === 'local_binary' ||
          font.kind === 'github_remote')
      ) {
        // 同时为 TTF 字体预加载标准笔顺中线作为骨架贴合与笔顺引导参考
        for (const c of Array.from(txt)) {
          if (
            isCjkChar(c) &&
            !(cfg.usePersonalGlyphs !== false && this.personalGlyphs.has(c))
          ) {
            medianChars.push(c);
          }
        }
      }
    }

    const loadTasks = [];
    if (this.fontLibrary) {
      for (const [fontId, sample] of sampleByFont.entries()) {
        if (fontId === 'medians:hanzi') continue;
        loadTasks.push(
          this.fontLibrary
            .ensureFontReady(fontId, sample || '永')
            .catch(() => null)
        );
      }
    }

    if (medianChars.length > 0) {
      loadTasks.push(prefetchHanziChars(medianChars, onProgress));
    }

    if (loadTasks.length > 0) {
      await Promise.all(loadTasks);
    }

    // 对 local_vector（如 3500 字规模的 .gfont / 自定义字库）中未收录的生僻汉字，预拉取标准笔顺中线作为兜底
    if (this.fontLibrary) {
      const missingMedianChars = [];
      for (const job of list) {
        const cfg = job.config || {};
        const fontId = this.resolveFontId(cfg);
        const font = this.fontLibrary.getFontById(fontId);
        if (font?.kind !== 'local_vector') continue;
        const vecMap = this.fontLibrary.getVectorGlyphMap(font.id);
        for (const c of Array.from(String(job.text || ''))) {
          if (
            isCjkChar(c) &&
            !vecMap?.has(c) &&
            !(cfg.usePersonalGlyphs !== false && this.personalGlyphs.has(c))
          ) {
            missingMedianChars.push(c);
          }
        }
      }
      if (missingMedianChars.length > 0) {
        await prefetchHanziChars(missingMedianChars, onProgress);
      }
    }
  }

  async prepareText(text, config, onProgress) {
    return this.prepareJobs([{ text, config }], onProgress);
  }

  getGlyph(char, config = {}, occurrenceIndex = 0) {
    if (char === ' ' || char === '\u3000') {
      return { width: char === '\u3000' ? 1.0 : 0.42, strokes: [] };
    }

    // 个人手写单字录字优先覆盖
    if (config.usePersonalGlyphs !== false && !config.skipPersonalCharOverride && this.personalGlyphs.has(char)) {
      return this.personalGlyphs.get(char);
    }

    // 兼容传统 custom_json
    if (config.fontMode === 'custom_json' && !config.fontId && this.customGlyphs?.has(char)) {
      return this.customGlyphs.get(char);
    }

    const fontId = this.resolveFontId(config);
    const font = this.fontLibrary?.getFontById(fontId);

    if (font) {
      if (font.kind === 'local_vector') {
        const vecMap = this.fontLibrary.getVectorGlyphMap(font.id);
        if (vecMap?.has(char)) {
          return typeof vecMap.getVariant === 'function'
            ? vecMap.getVariant(char, occurrenceIndex)
            : vecMap.get(char);
        }
        if (hasHersheyGlyph(char)) return getHersheyGlyph(char);
        if (isCjkChar(char)) {
          const median = getCachedHanziGlyphSync(char);
          if (median) return median;
        }
        return extractSkeletonGlyph(char, '"KaiTi", "STKaiti", serif');
      }

      if (
        font.kind === 'web_css' ||
        font.kind === 'sys' ||
        font.kind === 'local_binary' ||
        font.kind === 'github_remote'
      ) {
        if (DIRECT_VECTOR_MARKS.has(char) && hasHersheyGlyph(char)) {
          return getHersheyGlyph(char);
        }
        const refMedians = isCjkChar(char) ? getCachedHanziGlyphSync(char) : null;
        return extractSkeletonGlyph(char, font.cssFamily, {
          mode: config.ttfStrokeMode || 'median_fit',
          referenceMedians: refMedians,
        });
      }
    }

    // medians:hanzi 默认模式
    if (hasHersheyGlyph(char)) {
      return getHersheyGlyph(char);
    }
    if (isCjkChar(char)) {
      const median = getCachedHanziGlyphSync(char);
      if (median) return median;
    }
    const fallbackFamily = config.systemFontFamily || '"KaiTi", "STKaiti", "Kaiti SC", serif';
    return extractSkeletonGlyph(char, fallbackFamily, {
      mode: config.ttfStrokeMode || 'median_fit',
      referenceMedians: isCjkChar(char) ? getCachedHanziGlyphSync(char) : null,
    });
  }
}
