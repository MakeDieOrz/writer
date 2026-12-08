import { getHersheyGlyph, hasHersheyGlyph } from './hershey.js';
import { getCachedHanziGlyphSync, isCjkChar, prefetchHanziChars } from './hanzi.js';
import { clearSkeletonCache, ensureFontLoaded, extractSkeletonGlyph } from './skeleton.js';
import { parseCustomJsonFont } from './custom-font.js';

const PERSONAL_STORAGE_KEY = 'grbl_writer_personal_glyphs_v1';

/**
 * 统一矢量字体调度引擎。
 * 支持四种字体模式 + 个人手写字库优先覆盖：
 * - 'hanzi_medians': 汉字用在线单线中心路径（IndexedDB 缓存）+ ASCII/标点用内置 Hershey，缺失字符自动回退离线骨架。
 * - 'web_handwriting': 使用开源手写 Web Font（马善政、龙藏、刘建毛草等）+ Zhang-Suen 单线骨架提取。
 * - 'system_skeleton': 100% 离线，使用本机系统字体提取单线骨架。
 * - 'custom_json': 使用用户导入的单线 JSON 字体，未覆盖字符回退到 Hershey / Medians / 骨架。
 */
export class FontEngine {
  constructor() {
    this.customGlyphs = null;
    this.personalGlyphs = new Map();
    this._loadPersonalGlyphs();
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
      // ignore corrupted personal glyph cache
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

  setCustomGlyphs(map) {
    this.customGlyphs = map;
  }

  async prepareText(text, config, onProgress) {
    const mode = config.fontMode || 'hanzi_medians';
    if (mode === 'web_handwriting') {
      const family = config.webHandwritingFont || '"Ma Shan Zheng", "KaiTi", serif';
      await ensureFontLoaded(family, text || '永');
      clearSkeletonCache(family);
      return;
    }
    if (mode === 'system_skeleton') {
      const family = config.systemFontFamily || '"KaiTi", "STKaiti", "Kaiti SC", serif';
      await ensureFontLoaded(family, text || '永');
      return;
    }
    if (mode === 'hanzi_medians' || mode === 'custom_json') {
      const chars = Array.from(text || '').filter(
        (c) =>
          isCjkChar(c) &&
          !(config.usePersonalGlyphs !== false && this.personalGlyphs.has(c)) &&
          !(mode === 'custom_json' && this.customGlyphs?.has(c))
      );
      if (chars.length > 0) {
        await prefetchHanziChars(chars, onProgress);
      }
    }
  }

  getGlyph(char, config) {
    if (char === ' ' || char === '\u3000') {
      return { width: char === '\u3000' ? 1.0 : 0.42, strokes: [] };
    }

    // 个人手写录字优先覆盖
    if (config.usePersonalGlyphs !== false && this.personalGlyphs.has(char)) {
      return this.personalGlyphs.get(char);
    }

    const mode = config.fontMode || 'hanzi_medians';
    const sysFont = config.systemFontFamily || '"KaiTi", "STKaiti", "Kaiti SC", serif';

    if (mode === 'custom_json' && this.customGlyphs?.has(char)) {
      return this.customGlyphs.get(char);
    }

    if (mode === 'web_handwriting') {
      const webFamily = config.webHandwritingFont || '"Ma Shan Zheng", "KaiTi", serif';
      if (!isCjkChar(char) && hasHersheyGlyph(char) && config.asciiUseHershey !== false) {
        return getHersheyGlyph(char);
      }
      return extractSkeletonGlyph(char, webFamily);
    }

    if (mode === 'system_skeleton') {
      if (!isCjkChar(char) && hasHersheyGlyph(char) && config.asciiUseHershey !== false) {
        return getHersheyGlyph(char);
      }
      return extractSkeletonGlyph(char, sysFont);
    }

    // hanzi_medians 默认模式
    if (hasHersheyGlyph(char)) {
      return getHersheyGlyph(char);
    }
    if (isCjkChar(char)) {
      const median = getCachedHanziGlyphSync(char);
      if (median) return median;
    }
    return extractSkeletonGlyph(char, sysFont);
  }
}
