import { getHersheyGlyph, hasHersheyGlyph } from './hershey.js';
import { getCachedHanziGlyphSync, isCjkChar, prefetchHanziChars } from './hanzi.js';
import { extractSkeletonGlyph } from './skeleton.js';

/**
 * 统一矢量字体调度引擎。
 * 支持三种模式：
 * - 'hanzi_medians': 汉字用在线单线中心路径（IndexedDB 缓存）+ ASCII/标点用内置 Hershey，缺失字符自动回退离线骨架。
 * - 'system_skeleton': 100% 离线，使用系统指定字体通过 Zhang-Suen 细化提取单线骨架。
 * - 'custom_json': 使用用户导入的单线 JSON 字体，未覆盖字符回退到 Hershey / Medians / 骨架。
 */
export class FontEngine {
  constructor() {
    this.customGlyphs = null;
  }

  setCustomGlyphs(map) {
    this.customGlyphs = map;
  }

  async prepareText(text, config, onProgress) {
    const mode = config.fontMode || 'hanzi_medians';
    if (mode === 'hanzi_medians' || mode === 'custom_json') {
      const chars = Array.from(text || '').filter(
        (c) => isCjkChar(c) && !(mode === 'custom_json' && this.customGlyphs?.has(c))
      );
      if (chars.length > 0) {
        await prefetchHanziChars(chars, onProgress);
      }
    }
  }

  getGlyph(char, config) {
    const mode = config.fontMode || 'hanzi_medians';
    const sysFont = config.systemFontFamily || '"KaiTi", "STKaiti", "Kaiti SC", serif';

    if (char === ' ' || char === '\u3000') {
      return { width: char === '\u3000' ? 1.0 : 0.42, strokes: [] };
    }

    if (mode === 'custom_json' && this.customGlyphs?.has(char)) {
      return this.customGlyphs.get(char);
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
