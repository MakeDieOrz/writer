import { buildPageGuides, resolvePaperDimensions } from './templates.js';

/**
 * 标点避头尾规则（与 ChiXie Constant.py 一致）。
 */
const LEADING_PUNCTUATION = new Set('([{·‘“〈《「『【〔〖（．［｛￡￥"');
const POST_PUNCTUATION = new Set('!),.:;?]}¨·ˇˉ―‖’”…∶、。〃々〉》」』】〕〗！＂＇），．：；？］｀｜｝～￠');

function mulberry32(seed) {
  let t = seed >>> 0;
  return () => {
    t += 0x6d2b79f5;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r ^= r + Math.imul(r ^ (r >>> 7), 61 | r);
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

function isEnglishWordChar(ch) {
  return /[A-Za-z0-9'\-–]/.test(ch);
}

/**
 * 将规范化的字符笔画变换到目标位置，并施加可控的手写自然微扰。
 */
function placeGlyphStrokes(glyph, boxX, boxY, boxW, boxH, layoutConfig, rng) {
  const sizeJitter = Number(layoutConfig.sizeJitter || 0); // 0..0.25
  const angleJitter = Number(layoutConfig.angleJitterDeg || 0); // 0..12 deg
  const baselineJitter = Number(layoutConfig.baselineJitterMm || 0); // 0..2.5 mm
  const strokeNoise = Number(layoutConfig.strokeNoiseMm || 0); // 0..0.35 mm

  const scaleFactor = 1 + (rng() * 2 - 1) * sizeJitter;
  const angleRad = (((rng() * 2 - 1) * angleJitter) * Math.PI) / 180;
  const dyJitter = (rng() * 2 - 1) * baselineJitter;
  const dxJitter = (rng() * 2 - 1) * (baselineJitter * 0.45);

  const cosA = Math.cos(angleRad);
  const sinA = Math.sin(angleRad);
  const cx = boxX + boxW / 2;
  const cy = boxY + boxH / 2;

  const placed = [];
  for (const stroke of glyph.strokes || []) {
    if (!stroke || stroke.length < 2) continue;
    const pts = [];
    for (let i = 0; i < stroke.length; i++) {
      const p = stroke[i];
      // 先在字符框内映射
      const rawX = boxX + p.x * boxH;
      const rawY = boxY + p.y * boxH;
      // 以字符中心施加缩放与旋转
      const rx = (rawX - cx) * scaleFactor;
      const ry = (rawY - cy) * scaleFactor;
      const rotX = cx + rx * cosA - ry * sinA + dxJitter;
      const rotY = cy + rx * sinA + ry * cosA + dyJitter;
      const nx = rotX + (strokeNoise > 0 ? (rng() * 2 - 1) * strokeNoise : 0);
      const ny = rotY + (strokeNoise > 0 ? (rng() * 2 - 1) * strokeNoise : 0);
      pts.push({ x: nx, y: ny });
    }
    placed.push(pts);
  }
  return placed;
}

function computePageBounds(strokes, fallbackW, fallbackH) {
  if (!strokes || strokes.length === 0) {
    return { minX: 0, minY: 0, maxX: fallbackW, maxY: fallbackH };
  }
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const s of strokes) {
    for (const p of s.points) {
      minX = Math.min(minX, p.x);
      minY = Math.min(minY, p.y);
      maxX = Math.max(maxX, p.x);
      maxY = Math.max(maxY, p.y);
    }
  }
  return { minX, minY, maxX, maxY };
}

/**
 * 对文本或已导入 SVG 进行分页排版，返回可直接画布渲染 & 生成 G-code 的页面列表。
 */
export function typesetDocument({ text, svgData, layoutConfig, fontEngine }) {
  const { widthMm, heightMm } = resolvePaperDimensions(layoutConfig);
  const guides = buildPageGuides(layoutConfig, widthMm, heightMm);
  const rng = mulberry32(Number(layoutConfig.randomSeed || 2026));

  // SVG 模式：直接按偏移和缩放放到单页上
  if (layoutConfig.templateType === 'svg') {
    const offX = Number(layoutConfig.svgOffsetXMm ?? guides.marginLeft ?? 20);
    const offY = Number(layoutConfig.svgOffsetYMm ?? guides.marginTop ?? 25);
    const scale = Number(layoutConfig.svgScale ?? 1.0);
    const strokes = (svgData?.strokes || []).map((s) => ({
      char: s.char,
      charIndex: s.charIndex,
      points: s.points.map((p) => ({
        x: offX + p.x * scale,
        y: offY + p.y * scale,
      })),
    }));
    const page = {
      pageIndex: 0,
      widthMm,
      heightMm,
      guides,
      strokes,
      charCount: strokes.length,
      bounds: computePageBounds(strokes, widthMm, heightMm),
    };
    return [page];
  }

  // 作文方格纸模式
  if (layoutConfig.templateType === 'composition') {
    return typesetCompositionPages(text, widthMm, heightMm, guides, layoutConfig, fontEngine, rng);
  }

  // 横线笔记纸 & 空白自由排版模式
  return typesetFlowPages(text, widthMm, heightMm, guides, layoutConfig, fontEngine, rng);
}

function typesetCompositionPages(text, widthMm, heightMm, guides, layoutConfig, fontEngine, rng) {
  const pages = [];
  const createPage = (idx) => ({
    pageIndex: idx,
    widthMm,
    heightMm,
    guides,
    strokes: [],
    charCount: 0,
    bounds: null,
  });

  let page = createPage(0);
  pages.push(page);

  const indentEnabled = Boolean(layoutConfig.firstLineIndent);
  const fontScaleInCell = 0.78;
  const fontSize = Math.min(guides.cellW, guides.cellH) * fontScaleInCell;

  let row = 0;
  let col = indentEnabled ? 2 : 0;
  const paragraphs = String(text || '').split(/\r?\n/);

  for (let pIdx = 0; pIdx < paragraphs.length; pIdx++) {
    const chars = Array.from(paragraphs[pIdx]);
    if (pIdx > 0) {
      row++;
      col = indentEnabled ? 2 : 0;
      if (row >= guides.rows) {
        page = createPage(pages.length);
        pages.push(page);
        row = 0;
      }
    }

    for (let i = 0; i < chars.length; i++) {
      const ch = chars[i];
      if (ch === '\t') {
        col += 2;
      } else {
        // 避头尾：如果后置标点刚好落在行首，允许压在上一格末尾或挤出（此处尽量把行尾字与后置标点一起推下或留格）
        if (col >= guides.cols) {
          row++;
          col = 0;
          if (row >= guides.rows) {
            page = createPage(pages.length);
            pages.push(page);
            row = 0;
          }
        }

        const cellX = guides.marginLeft + col * (guides.cellW + guides.colGap);
        const cellY = guides.marginTop + row * (guides.cellH + guides.rowGap);
        const glyph = fontEngine.getGlyph(ch, layoutConfig);
        const glyphW = (glyph.width || 1) * fontSize;
        const boxX = cellX + (guides.cellW - glyphW) / 2;
        const boxY = cellY + (guides.cellH - fontSize) / 2;

        const strokes = placeGlyphStrokes(glyph, boxX, boxY, glyphW, fontSize, layoutConfig, rng);
        for (const pts of strokes) {
          page.strokes.push({ points: pts, char: ch, charIndex: page.charCount });
        }
        if (ch.trim()) page.charCount++;
        col++;
      }

      if (col >= guides.cols && i + 1 < chars.length) {
        // 如果下一个字符是后置标点，则保持不孤立换行：留在同行格边轻微左移
        if (POST_PUNCTUATION.has(chars[i + 1])) {
          continue;
        }
      }
    }
  }

  for (const p of pages) {
    p.bounds = computePageBounds(p.strokes, widthMm, heightMm);
  }
  return pages;
}

function typesetFlowPages(text, widthMm, heightMm, guides, layoutConfig, fontEngine, rng) {
  const fontSize = Math.max(3, Number(layoutConfig.fontSizeMm || 6.5));
  const charSpacing = Number(layoutConfig.charSpacingMm ?? 0.6);
  const spacingJitter = Number(layoutConfig.spacingJitterMm || 0);
  const align = layoutConfig.textAlign || 'left';
  const indentEnabled = Boolean(layoutConfig.firstLineIndent);
  const maxLineWidth = Math.max(10, widthMm - guides.marginLeft - guides.marginRight);
  const bottomLimit = heightMm - guides.marginBottom;

  const paragraphs = String(text || '').split(/\r?\n/);

  // 1. 将文本流切分成视觉行（支持避头尾 + 英文整词换行）
  const visualLines = [];

  for (let pIdx = 0; pIdx < paragraphs.length; pIdx++) {
    const chars = Array.from(paragraphs[pIdx]);
    if (chars.length === 0) {
      visualLines.push({ items: [], width: 0 });
      continue;
    }

    // 把段落拆分为不可拆分的 token（英文单词 或 单字/绑定标点）
    const tokens = [];
    let i = 0;
    while (i < chars.length) {
      const ch = chars[i];
      if (isEnglishWordChar(ch)) {
        let word = '';
        while (i < chars.length && isEnglishWordChar(chars[i])) {
          word += chars[i];
          i++;
        }
        // 后缀标点绑定到词尾
        while (i < chars.length && POST_PUNCTUATION.has(chars[i])) {
          word += chars[i];
          i++;
        }
        tokens.push(Array.from(word));
      } else if (LEADING_PUNCTUATION.has(ch) && i + 1 < chars.length) {
        const unit = [ch, chars[i + 1]];
        i += 2;
        while (i < chars.length && POST_PUNCTUATION.has(chars[i])) {
          unit.push(chars[i]);
          i++;
        }
        tokens.push(unit);
      } else {
        const unit = [ch];
        i++;
        while (i < chars.length && POST_PUNCTUATION.has(chars[i])) {
          unit.push(chars[i]);
          i++;
        }
        tokens.push(unit);
      }
    }

    // 测量 token 宽度
    const measureChar = (c) => {
      const glyph = fontEngine.getGlyph(c, layoutConfig);
      const w = (glyph.width ?? 0.9) * fontSize;
      return { char: c, glyph, width: w };
    };

    let curItems = [];
    let curWidth = indentEnabled ? fontSize * 2 + charSpacing * 2 : 0;
    const indentOffset = indentEnabled ? fontSize * 2 + charSpacing * 2 : 0;
    let isFirstLineOfPara = true;

    for (const unit of tokens) {
      const measured = unit.map(measureChar);
      const unitWidth =
        measured.reduce((acc, m) => acc + m.width, 0) +
        Math.max(0, measured.length - 1) * charSpacing;

      // 行首如果是空格且刚换行，跳过
      if (curItems.length === 0 && !isFirstLineOfPara && unit.length === 1 && unit[0] === ' ') {
        continue;
      }

      const nextWidth = curItems.length === 0 ? curWidth + unitWidth : curWidth + charSpacing + unitWidth;
      if (curItems.length > 0 && nextWidth > maxLineWidth) {
        visualLines.push({
          items: curItems,
          width: curWidth,
          indentOffset: isFirstLineOfPara ? indentOffset : 0,
        });
        isFirstLineOfPara = false;
        curItems = [];
        curWidth = 0;
        if (unit.length === 1 && unit[0] === ' ') continue;
      }

      if (curItems.length > 0) curWidth += charSpacing;
      curItems.push(...measured);
      curWidth += unitWidth;
    }

    visualLines.push({
      items: curItems,
      width: curWidth,
      indentOffset: isFirstLineOfPara ? indentOffset : 0,
    });
  }

  // 2. 分页并落位绘制坐标
  const pages = [];
  const createPage = (idx) => ({
    pageIndex: idx,
    widthMm,
    heightMm,
    guides,
    strokes: [],
    charCount: 0,
    bounds: null,
  });

  let page = createPage(0);
  pages.push(page);
  let baselineY = guides.marginTop + guides.lineHeight;

  for (const vLine of visualLines) {
    if (baselineY > bottomLimit + 0.1) {
      page = createPage(pages.length);
      pages.push(page);
      baselineY = guides.marginTop + guides.lineHeight;
    }

    // 字符顶部 Y：横线模式下底端略贴横线（留 1.2mm 抬笔缓冲）
    const boxY = baselineY - fontSize - 0.8;
    let cursorX = guides.marginLeft + (vLine.indentOffset || 0);
    if (align === 'center') {
      cursorX = guides.marginLeft + Math.max(0, (maxLineWidth - vLine.width) / 2) + (vLine.indentOffset || 0);
    }

    for (const item of vLine.items) {
      const boxX = cursorX;
      const strokes = placeGlyphStrokes(
        item.glyph,
        boxX,
        boxY,
        item.width,
        fontSize,
        layoutConfig,
        rng
      );
      for (const pts of strokes) {
        page.strokes.push({ points: pts, char: item.char, charIndex: page.charCount });
      }
      if (item.char.trim()) page.charCount++;
      const jitterStep = spacingJitter > 0 ? (rng() * 2 - 1) * spacingJitter : 0;
      cursorX += item.width + charSpacing + jitterStep;
    }

    baselineY += guides.lineHeight;
  }

  for (const p of pages) {
    p.bounds = computePageBounds(p.strokes, widthMm, heightMm);
  }
  return pages;
}
