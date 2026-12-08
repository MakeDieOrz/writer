import { buildPageGuides, resolvePaperDimensions } from './templates.js';
import { deformNormalizedStrokes } from '../fonts/deform.js';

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
 * 将规范化的字符笔画施加平滑与 TPS 局部形变，再变换到目标页坐标并施加重叠微扰。
 */
function placeGlyphStrokes(glyph, boxX, boxY, boxW, boxH, layoutConfig, rng) {
  const sizeJitter = Number(layoutConfig.sizeJitter || 0); // 0..0.25
  const angleJitter = Number(layoutConfig.angleJitterDeg || 0); // 0..12 deg
  const baselineJitter = Number(layoutConfig.baselineJitterMm || 0); // 0..2.5 mm
  const strokeNoise = Number(layoutConfig.strokeNoiseMm || 0); // 0..0.35 mm
  const skewTan = Math.tan(((Number(layoutConfig.skewDeg || 0)) * Math.PI) / 180);

  const deformedStrokes = deformNormalizedStrokes(glyph.strokes || [], layoutConfig, rng);

  const scaleFactor = 1 + (rng() * 2 - 1) * sizeJitter;
  const angleRad = (((rng() * 2 - 1) * angleJitter) * Math.PI) / 180;
  const dyJitter = (rng() * 2 - 1) * baselineJitter;
  const dxJitter = (rng() * 2 - 1) * (baselineJitter * 0.45);

  const cosA = Math.cos(angleRad);
  const sinA = Math.sin(angleRad);
  const cx = boxX + boxW / 2;
  const cy = boxY + boxH / 2;

  const placed = [];
  for (const stroke of deformedStrokes) {
    if (!stroke || stroke.length < 2) continue;
    const pts = [];
    for (let i = 0; i < stroke.length; i++) {
      const p = stroke[i];
      const skewedX = skewTan !== 0 ? p.x + (0.5 - p.y) * skewTan : p.x;
      const rawX = boxX + skewedX * boxH;
      const rawY = boxY + p.y * boxH;
      const rx = (rawX - cx) * scaleFactor;
      const ry = (rawY - cy) * scaleFactor;
      const rotX = cx + rx * cosA - ry * sinA + dxJitter;
      const rotY = cy + rx * sinA + ry * cosA + dyJitter;
      const nx = rotX + (strokeNoise > 0 ? (rng() * 2 - 1) * strokeNoise : 0);
      const ny = rotY + (strokeNoise > 0 ? (rng() * 2 - 1) * strokeNoise : 0);
      if (Number.isFinite(nx) && Number.isFinite(ny)) {
        pts.push({ x: nx, y: ny });
      }
    }
    if (pts.length >= 2) placed.push(pts);
  }
  return placed;
}

function computePageBounds(strokes, fallbackW, fallbackH, extraBoxes = null) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (const s of strokes || []) {
    for (const p of s.points) {
      minX = Math.min(minX, p.x);
      minY = Math.min(minY, p.y);
      maxX = Math.max(maxX, p.x);
      maxY = Math.max(maxY, p.y);
    }
  }

  if (!Number.isFinite(minX) && Array.isArray(extraBoxes) && extraBoxes.length > 0) {
    for (const b of extraBoxes) {
      if (b.visible === false) continue;
      minX = Math.min(minX, b.xMm);
      minY = Math.min(minY, b.yMm);
      maxX = Math.max(maxX, b.xMm + b.widthMm);
      maxY = Math.max(maxY, b.yMm + b.heightMm);
    }
  }

  if (!Number.isFinite(minX)) {
    return { minX: 0, minY: 0, maxX: fallbackW, maxY: fallbackH };
  }
  return { minX, minY, maxX, maxY };
}

/**
 * 将一段文本按给定宽度切分成视觉行（支持避头尾 + 英文整词换行）。
 */
function layoutParagraphsToVisualLines({
  text,
  maxLineWidth,
  fontSize,
  charSpacing,
  indentEnabled,
  wrap,
  layoutConfig,
  fontEngine,
}) {
  const paragraphs = String(text || '').split(/\r?\n/);
  const visualLines = [];

  const measureChar = (c) => {
    const glyph = fontEngine.getGlyph(c, layoutConfig);
    const w = (glyph.width ?? 0.9) * fontSize;
    return { char: c, glyph, width: w };
  };

  for (let pIdx = 0; pIdx < paragraphs.length; pIdx++) {
    const chars = Array.from(paragraphs[pIdx]);
    if (chars.length === 0) {
      visualLines.push({ items: [], width: 0, indentOffset: 0 });
      continue;
    }

    if (!wrap) {
      const measured = chars.map(measureChar);
      const width =
        measured.reduce((acc, m) => acc + m.width, 0) +
        Math.max(0, measured.length - 1) * charSpacing;
      visualLines.push({ items: measured, width, indentOffset: 0 });
      continue;
    }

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

    const indentOffset = indentEnabled ? fontSize * 2 + charSpacing * 2 : 0;
    let curItems = [];
    let curWidth = indentOffset;
    let isFirstLineOfPara = true;

    for (const unit of tokens) {
      const measured = unit.map(measureChar);
      const unitWidth =
        measured.reduce((acc, m) => acc + m.width, 0) +
        Math.max(0, measured.length - 1) * charSpacing;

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

  return visualLines;
}

/**
 * 解析自由文本框生效的字体或签名配置：
 * 优先级：文本框显式指定 > 签字人 KV 精准匹配 > 已录制整段签名 > 全局默认字体。
 */
export function resolveBoxFontBinding(box, layoutConfig = {}, signerBindings = [], fontEngine = null) {
  const globalFontId = fontEngine?.resolveFontId(layoutConfig) || layoutConfig.defaultFontId || 'medians:hanzi';
  const getFontName = (id) => fontEngine?.fontLibrary?.getFontById(id)?.name || id;

  const explicit = box?.fontId;
  if (explicit && explicit !== 'auto') {
    if (explicit.startsWith('sig:')) {
      const sigName = explicit.slice(4);
      const sig = fontEngine?.getSignature?.(sigName);
      if (sig) {
        return {
          type: 'signature',
          signatureName: sigName,
          signature: sig,
          fontId: globalFontId,
          skewDeg: 0,
          sizeScale: 1,
          tpsStrength: layoutConfig.tpsStrength,
          source: 'box',
          label: `✍️${sigName}`,
        };
      }
    }
    return {
      type: 'font',
      fontId: explicit,
      skewDeg: 0,
      sizeScale: 1,
      tpsStrength: layoutConfig.tpsStrength,
      source: 'box',
      label: getFontName(explicit),
    };
  }

  const trimmed = String(box?.text || '').trim();
  if (trimmed && Array.isArray(signerBindings)) {
    const rule = signerBindings.find((b) => String(b?.key || '').trim() === trimmed);
    if (rule) {
      if (rule.useSignature && fontEngine?.hasSignature?.(trimmed)) {
        return {
          type: 'signature',
          signatureName: trimmed,
          signature: fontEngine.getSignature(trimmed),
          fontId: rule.fontId || globalFontId,
          skewDeg: Number(rule.skewDeg || 0),
          sizeScale: Number(rule.sizeScale || 1),
          tpsStrength: rule.tpsStrength ?? layoutConfig.tpsStrength,
          source: 'kv',
          label: `KV:✍️${trimmed}`,
        };
      }
      const fid = rule.fontId && rule.fontId !== 'auto' ? rule.fontId : globalFontId;
      return {
        type: 'font',
        fontId: fid,
        skewDeg: Number(rule.skewDeg || 0),
        sizeScale: Number(rule.sizeScale || 1),
        tpsStrength: rule.tpsStrength ?? layoutConfig.tpsStrength,
        source: 'kv',
        label: `KV:${getFontName(fid)}`,
      };
    }
  }

  if (trimmed && fontEngine?.hasSignature?.(trimmed)) {
    return {
      type: 'signature',
      signatureName: trimmed,
      signature: fontEngine.getSignature(trimmed),
      fontId: globalFontId,
      skewDeg: 0,
      sizeScale: 1,
      tpsStrength: layoutConfig.tpsStrength,
      source: 'signature',
      label: `✍️${trimmed}`,
    };
  }

  return {
    type: 'font',
    fontId: globalFontId,
    skewDeg: 0,
    sizeScale: 1,
    tpsStrength: layoutConfig.tpsStrength,
    source: 'global',
    label: getFontName(globalFontId),
  };
}

function placeRecordedSignature(signature, box, boxLayoutConfig, rng) {
  const aspect = Math.max(0.5, Number(signature.aspectRatio || 2.5));
  const rawStrokes = signature.strokes || [];
  if (rawStrokes.length === 0) return [];

  // 归一化到 [0..1] 后做轻微平滑/TPS形变，再恢复宽高比放入框内
  const unitStrokes = rawStrokes.map((s) => s.map((p) => ({ x: p.x / aspect, y: p.y })));
  const deformed = deformNormalizedStrokes(
    unitStrokes,
    {
      ...boxLayoutConfig,
      tpsStrength: Math.min(0.45, Number(boxLayoutConfig.tpsStrength ?? 0.25) * 0.7),
    },
    rng
  );

  const innerW = Math.max(6, box.widthMm * 0.92);
  const innerH = Math.max(4, box.heightMm * 0.88);
  const scaleH = Math.min(innerH, innerW / aspect);
  const targetW = scaleH * aspect;
  const targetH = scaleH;

  let originX = box.xMm + (box.widthMm - innerW) / 2;
  if (box.align === 'center') {
    originX = box.xMm + (box.widthMm - targetW) / 2;
  } else if (box.align === 'right') {
    originX = box.xMm + box.widthMm - targetW - (box.widthMm - innerW) / 2;
  }
  const originY = box.yMm + (box.heightMm - targetH) / 2;
  const skewTan = Math.tan(((Number(boxLayoutConfig.skewDeg || 0)) * Math.PI) / 180);

  const placed = [];
  for (const stroke of deformed) {
    if (!stroke || stroke.length < 2) continue;
    const pts = [];
    for (const p of stroke) {
      const sx = p.x * aspect + (0.5 - p.y) * skewTan;
      const nx = originX + sx * scaleH;
      const ny = originY + p.y * scaleH;
      if (Number.isFinite(nx) && Number.isFinite(ny)) {
        pts.push({ x: nx, y: ny });
      }
    }
    if (pts.length >= 2) placed.push(pts);
  }
  return placed;
}

/**
 * 自由文本框套打排版（PPT 模式 / 收据套打 / A4 多签名模式）。
 */
function typesetFreeformPage({
  textBoxes,
  widthMm,
  heightMm,
  guides,
  layoutConfig,
  signerBindings,
  fontEngine,
  rng,
}) {
  const strokes = [];
  let charCount = 0;
  const boxes = Array.isArray(textBoxes) ? textBoxes : [];
  const enrichedBoxes = [];

  // 按视觉从上到下、从左到右排序发射笔画，缩短空驶路径
  const sorted = [...boxes]
    .filter((b) => b && b.visible !== false)
    .sort((a, b) => {
      const ry = Math.round(a.yMm / 6) - Math.round(b.yMm / 6);
      return ry !== 0 ? ry : a.xMm - b.xMm;
    });

  const spacingJitter = Number(layoutConfig.spacingJitterMm || 0);
  const resolvedMap = new Map();

  for (const box of sorted) {
    const binding = resolveBoxFontBinding(box, layoutConfig, signerBindings, fontEngine);
    resolvedMap.set(box.id, binding);
    if (!box.text || !box.text.trim()) continue;

    const boxLayoutConfig = {
      ...layoutConfig,
      fontId: binding.fontId,
      skewDeg: binding.skewDeg,
      tpsStrength: binding.tpsStrength ?? layoutConfig.tpsStrength,
    };

    if (binding.type === 'signature' && binding.signature) {
      const sigStrokes = placeRecordedSignature(binding.signature, box, boxLayoutConfig, rng);
      for (const pts of sigStrokes) {
        strokes.push({ points: pts, char: box.text.trim(), charIndex: charCount, boxId: box.id });
      }
      charCount += Array.from(box.text.trim()).length;
      continue;
    }

    const baseFontSize = Math.max(2, Number(box.fontSizeMm || 5));
    const fontSize = Math.max(2, baseFontSize * (binding.sizeScale || 1));
    const charSpacing = Number(box.charSpacingMm ?? 0.5);
    const lineHeight = Math.max(fontSize * 1.05, Number(box.lineHeightMm || fontSize * 1.4));
    const align = box.align || 'left';

    const vLines = layoutParagraphsToVisualLines({
      text: box.text,
      maxLineWidth: Math.max(4, box.widthMm),
      fontSize,
      charSpacing,
      indentEnabled: false,
      wrap: box.wrap !== false,
      layoutConfig: boxLayoutConfig,
      fontEngine,
    });

    let lineTopY = box.yMm + Math.max(0, (Math.min(lineHeight, box.heightMm) - fontSize) / 2);

    for (const vLine of vLines) {
      if (lineTopY > box.yMm + box.heightMm - fontSize * 0.35 && vLines.length > 1) {
        break; // 超过框底高停止多行溢出
      }

      let cursorX = box.xMm;
      if (align === 'center') {
        cursorX = box.xMm + Math.max(0, (box.widthMm - vLine.width) / 2);
      } else if (align === 'right') {
        cursorX = box.xMm + Math.max(0, box.widthMm - vLine.width);
      }

      for (const item of vLine.items) {
        const placed = placeGlyphStrokes(
          item.glyph,
          cursorX,
          lineTopY,
          item.width,
          fontSize,
          boxLayoutConfig,
          rng
        );
        for (const pts of placed) {
          strokes.push({ points: pts, char: item.char, charIndex: charCount, boxId: box.id });
        }
        if (item.char.trim()) charCount++;
        const jitterStep = spacingJitter > 0 ? (rng() * 2 - 1) * spacingJitter : 0;
        cursorX += item.width + charSpacing + jitterStep;
      }

      lineTopY += lineHeight;
    }
  }

  for (const b of boxes) {
    const binding = resolvedMap.get(b.id) || resolveBoxFontBinding(b, layoutConfig, signerBindings, fontEngine);
    enrichedBoxes.push({
      ...b,
      resolvedFontLabel: binding.label,
      resolvedSource: binding.source,
    });
  }

  return [
    {
      pageIndex: 0,
      widthMm,
      heightMm,
      guides,
      textBoxes: enrichedBoxes,
      strokes,
      charCount,
      bounds: computePageBounds(strokes, widthMm, heightMm, boxes),
    },
  ];
}

/**
 * 对文本、自由文本框或已导入 SVG 进行分页排版。
 */
export function typesetDocument({ text, textBoxes, svgData, layoutConfig, signerBindings, fontEngine }) {
  const { widthMm, heightMm } = resolvePaperDimensions(layoutConfig);
  const guides = buildPageGuides(layoutConfig, widthMm, heightMm);
  const rng = mulberry32(Number(layoutConfig.randomSeed || 2026));

  if (layoutConfig.templateType === 'freeform') {
    return typesetFreeformPage({
      textBoxes,
      widthMm,
      heightMm,
      guides,
      layoutConfig,
      signerBindings,
      fontEngine,
      rng,
    });
  }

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

  if (layoutConfig.templateType === 'composition') {
    return typesetCompositionPages(text, widthMm, heightMm, guides, layoutConfig, fontEngine, rng);
  }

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

      if (col >= guides.cols && i + 1 < chars.length && POST_PUNCTUATION.has(chars[i + 1])) {
        continue;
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

  const visualLines = layoutParagraphsToVisualLines({
    text,
    maxLineWidth,
    fontSize,
    charSpacing,
    indentEnabled,
    wrap: true,
    layoutConfig,
    fontEngine,
  });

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
