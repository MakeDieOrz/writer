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
 * 将规范化的字符笔画施加平滑与 TPS 局部形变，再变换到目标页坐标并施加重叠微扰与倾斜角。
 */
function placeGlyphStrokes(glyph, boxX, boxY, boxW, boxH, layoutConfig, rng) {
  const sizeJitter = Number(layoutConfig.sizeJitter || 0);
  const angleJitter = Number(layoutConfig.angleJitterDeg || 0);
  const baselineJitter = Number(layoutConfig.baselineJitterMm || 0);
  const strokeNoise = Number(layoutConfig.strokeNoiseMm || 0);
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

  for (const para of paragraphs) {
    const tokens = [];
    const chars = Array.from(para);
    for (let i = 0; i < chars.length; i++) {
      const ch = chars[i];
      if (ch === '\t') {
        tokens.push({ type: 'space', chars: [' ', ' '] });
      } else if (isEnglishWordChar(ch)) {
        let word = ch;
        while (i + 1 < chars.length && isEnglishWordChar(chars[i + 1])) {
          word += chars[++i];
        }
        tokens.push({ type: 'word', chars: Array.from(word) });
      } else {
        tokens.push({ type: 'char', chars: [ch] });
      }
    }

    const indentOffset = indentEnabled ? (fontSize + charSpacing) * 2 : 0;
    let curItems = [];
    let curWidth = 0;
    let isFirstLineOfPara = true;

    const flushLine = () => {
      visualLines.push({
        items: curItems,
        width: curWidth,
        indentOffset: isFirstLineOfPara ? indentOffset : 0,
      });
      curItems = [];
      curWidth = 0;
      isFirstLineOfPara = false;
    };

    for (let tIdx = 0; tIdx < tokens.length; tIdx++) {
      const tok = tokens[tIdx];
      const measured = tok.chars.map(measureChar);
      const unitWidth =
        measured.reduce((acc, m) => acc + m.width, 0) +
        Math.max(0, measured.length - 1) * charSpacing;
      const lineCap = maxLineWidth - (isFirstLineOfPara ? indentOffset : 0);

      if (wrap && curItems.length > 0 && curWidth + charSpacing + unitWidth > lineCap) {
        const firstCh = tok.chars[0];
        if (POST_PUNCTUATION.has(firstCh) && curItems.length >= 1) {
          curItems.push(...measured);
          curWidth += charSpacing + unitWidth;
          flushLine();
          continue;
        }
        const prevItem = curItems[curItems.length - 1];
        if (prevItem && LEADING_PUNCTUATION.has(prevItem.char)) {
          const moved = curItems.pop();
          flushLine();
          curItems.push(moved, ...measured);
          curWidth = moved.width + charSpacing + unitWidth;
          continue;
        }
        flushLine();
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
 * 解析组件生效的字体、偏移、形变或连笔签名绑定：
 * 优先级：组件显式绑定 > 签字人 KV 精确匹配 > 连笔签名库同名匹配 > 全局默认字体。
 */
export function resolveBoxFontBinding(el, layoutConfig = {}, signerBindings = [], fontEngine = null) {
  const boxOffX = Number(el?.offsetXMm || 0);
  const boxOffY = Number(el?.offsetYMm || 0);
  const boxSkew = Number(el?.skewDeg || 0);
  const boxTps =
    el?.tpsStrength !== null && el?.tpsStrength !== undefined && el?.tpsStrength !== ''
      ? Number(el.tpsStrength)
      : null;

  if (el?.kind === 'svg') {
    return {
      type: 'svg',
      fontId: 'svg',
      offsetXMm: boxOffX,
      offsetYMm: boxOffY,
      skewDeg: 0,
      sizeScale: 1,
      tpsStrength: 0,
      source: 'box',
      label: '🖼️ SVG 矢量',
    };
  }

  const globalFontId =
    fontEngine?.resolveFontId(layoutConfig) || layoutConfig.defaultFontId || 'medians:hanzi';
  const getFontName = (id) => fontEngine?.fontLibrary?.getFontById(id)?.name || id;

  const explicit = el?.fontId;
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
          offsetXMm: boxOffX,
          offsetYMm: boxOffY,
          skewDeg: boxSkew,
          sizeScale: 1,
          tpsStrength: boxTps ?? layoutConfig.tpsStrength,
          source: 'box',
          label: `✍️${sigName}`,
        };
      }
    }
    return {
      type: 'font',
      fontId: explicit,
      offsetXMm: boxOffX,
      offsetYMm: boxOffY,
      skewDeg: boxSkew,
      sizeScale: 1,
      tpsStrength: boxTps ?? layoutConfig.tpsStrength,
      source: 'box',
      label: getFontName(explicit),
    };
  }

  const trimmed = String(el?.text || '').trim();
  if (trimmed && Array.isArray(signerBindings)) {
    const rule = signerBindings.find((b) => String(b?.key || '').trim() === trimmed);
    if (rule) {
      const offX = boxOffX + Number(rule.offsetXMm || 0);
      const offY = boxOffY + Number(rule.offsetYMm || 0);
      const skew = boxSkew + Number(rule.skewDeg || 0);
      const tps = boxTps ?? rule.tpsStrength ?? layoutConfig.tpsStrength;
      if (rule.useSignature && fontEngine?.hasSignature?.(trimmed)) {
        return {
          type: 'signature',
          signatureName: trimmed,
          signature: fontEngine.getSignature(trimmed),
          fontId: rule.fontId || globalFontId,
          offsetXMm: offX,
          offsetYMm: offY,
          skewDeg: skew,
          sizeScale: Number(rule.sizeScale || 1),
          tpsStrength: tps,
          source: 'kv',
          label: `KV:✍️${trimmed}`,
        };
      }
      const fid = rule.fontId && rule.fontId !== 'auto' ? rule.fontId : globalFontId;
      return {
        type: 'font',
        fontId: fid,
        offsetXMm: offX,
        offsetYMm: offY,
        skewDeg: skew,
        sizeScale: Number(rule.sizeScale || 1),
        tpsStrength: tps,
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
      offsetXMm: boxOffX,
      offsetYMm: boxOffY,
      skewDeg: boxSkew,
      sizeScale: 1,
      tpsStrength: boxTps ?? layoutConfig.tpsStrength,
      source: 'signature',
      label: `✍️${trimmed}`,
    };
  }

  return {
    type: 'font',
    fontId: globalFontId,
    offsetXMm: boxOffX,
    offsetYMm: boxOffY,
    skewDeg: boxSkew,
    sizeScale: 1,
    tpsStrength: boxTps ?? layoutConfig.tpsStrength,
    source: 'global',
    label: getFontName(globalFontId),
  };
}

function placeRecordedSignature(signature, el, binding, layoutConfig, rng) {
  const aspect = Math.max(0.5, Number(signature.aspectRatio || 2.5));
  const rawStrokes = signature.strokes || [];
  if (rawStrokes.length === 0) return [];

  const unitStrokes = rawStrokes.map((s) => s.map((p) => ({ x: p.x / aspect, y: p.y })));
  const deformed = deformNormalizedStrokes(
    unitStrokes,
    {
      ...layoutConfig,
      tpsStrength: Math.min(0.45, Number(binding.tpsStrength ?? 0.25) * 0.7),
    },
    rng
  );

  const innerW = Math.max(6, el.widthMm * 0.92);
  const innerH = Math.max(4, el.heightMm * 0.88);
  const scaleH = Math.min(innerH, innerW / aspect);
  const targetW = scaleH * aspect;
  const targetH = scaleH;

  let originX = el.xMm + (el.widthMm - innerW) / 2 + (binding.offsetXMm || 0);
  if (el.align === 'center') {
    originX = el.xMm + (el.widthMm - targetW) / 2 + (binding.offsetXMm || 0);
  } else if (el.align === 'right') {
    originX = el.xMm + el.widthMm - targetW - (el.widthMm - innerW) / 2 + (binding.offsetXMm || 0);
  }
  const originY = el.yMm + (el.heightMm - targetH) / 2 + (binding.offsetYMm || 0);
  const skewTan = Math.tan(((Number(binding.skewDeg || 0)) * Math.PI) / 180);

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

function placeSvgComponent(el, binding) {
  const srcStrokes = el.svgStrokes || [];
  if (srcStrokes.length === 0) return [];

  const offX = el.xMm + (binding.offsetXMm || 0);
  const offY = el.yMm + (binding.offsetYMm || 0);
  const w = Math.max(4, el.widthMm);
  const h = Math.max(4, el.heightMm);

  const placed = [];
  for (const stroke of srcStrokes) {
    if (!stroke || stroke.length < 2) continue;
    const pts = [];
    for (const p of stroke) {
      const nx = offX + p.x * w;
      const ny = offY + p.y * h;
      if (Number.isFinite(nx) && Number.isFinite(ny)) {
        pts.push({ x: nx, y: ny });
      }
    }
    if (pts.length >= 2) placed.push(pts);
  }
  return placed;
}

function typesetGridElement({ el, binding, boxLayoutConfig, fontEngine, rng, ensurePage, enrichBox }) {
  const cellW = Math.max(4, Number(el.compCellMm || boxLayoutConfig.compCellWidthMm || 8));
  const cellH = cellW;
  const rowGap = Math.max(0, Number(el.compRowGapMm ?? boxLayoutConfig.compRowSpacingMm ?? 2.9));
  const colGap = Math.max(0, Number(el.compColGapMm ?? boxLayoutConfig.compColSpacingMm ?? 0));
  const cols = Math.max(1, Math.floor((el.widthMm + colGap) / (cellW + colGap)));
  const rows = Math.max(1, Math.floor((el.heightMm + rowGap) / (cellH + rowGap)));
  const indentEnabled = Boolean(el.firstLineIndent);
  const fontSize = Math.min(cellW, cellH) * 0.78 * (binding.sizeScale || 1);

  const offX = Number(binding.offsetXMm || 0);
  const offY = Number(binding.offsetYMm || 0);

  let pIdx = 0;
  let page = ensurePage(pIdx);
  if (!page.textBoxes.some((b) => b.id === el.id)) {
    page.textBoxes.push(enrichBox(el, binding));
  }

  let row = 0;
  let col = indentEnabled ? 2 : 0;
  const paragraphs = String(el.text || '').split(/\r?\n/);

  const advanceRow = () => {
    row++;
    if (row >= rows) {
      if (!el.autoPaginate) return false;
      pIdx++;
      page = ensurePage(pIdx);
      if (!page.textBoxes.some((b) => b.id === el.id)) {
        page.textBoxes.push(enrichBox(el, binding));
      }
      row = 0;
    }
    return true;
  };

  for (let pi = 0; pi < paragraphs.length; pi++) {
    const chars = Array.from(paragraphs[pi]);
    if (pi > 0) {
      col = indentEnabled ? 2 : 0;
      if (!advanceRow()) return;
    }

    for (let i = 0; i < chars.length; i++) {
      const ch = chars[i];
      if (ch === '\t') {
        col += 2;
      } else {
        if (col >= cols) {
          col = 0;
          if (!advanceRow()) return;
        }
        const cellX = el.xMm + offX + col * (cellW + colGap);
        const cellY = el.yMm + offY + row * (cellH + rowGap);
        const glyph = fontEngine.getGlyph(ch, boxLayoutConfig);
        const glyphW = (glyph.width || 1) * fontSize;
        const boxX = cellX + (cellW - glyphW) / 2;
        const boxY = cellY + (cellH - fontSize) / 2;

        const strokes = placeGlyphStrokes(glyph, boxX, boxY, glyphW, fontSize, boxLayoutConfig, rng);
        for (const pts of strokes) {
          page.strokes.push({ points: pts, char: ch, charIndex: page.charCount, boxId: el.id });
        }
        if (ch.trim()) page.charCount++;
        col++;
      }
      if (col >= cols && i + 1 < chars.length && POST_PUNCTUATION.has(chars[i + 1])) {
        continue;
      }
    }
  }
}

/**
 * 统一组件式排版引擎：
 * 同张纸张可任意混排全页文本框（自动分页）、独立自由文本框、KV 签名组件与 SVG 矢量图。
 */
export function typesetDocument({ elements, textBoxes, layoutConfig = {}, signerBindings = [], fontEngine }) {
  const list = Array.isArray(elements)
    ? elements
    : Array.isArray(textBoxes)
      ? textBoxes
      : [];

  const { widthMm, heightMm } = resolvePaperDimensions(layoutConfig);
  const guides = buildPageGuides(layoutConfig, widthMm, heightMm, list);
  const rng = mulberry32(Number(layoutConfig.randomSeed || 2026));
  const spacingJitter = Number(layoutConfig.spacingJitterMm || 0);

  const pages = [];
  const ensurePage = (idx) => {
    while (pages.length <= idx) {
      pages.push({
        pageIndex: pages.length,
        widthMm,
        heightMm,
        guides,
        textBoxes: [],
        strokes: [],
        charCount: 0,
        bounds: null,
      });
    }
    return pages[idx];
  };
  ensurePage(0);

  const enrichBox = (el, binding) => ({
    ...el,
    resolvedFontLabel: binding.label,
    resolvedSource: binding.source,
  });

  const sorted = [...list]
    .filter((b) => b && b.visible !== false)
    .sort((a, b) => {
      const ry = Math.round(a.yMm / 6) - Math.round(b.yMm / 6);
      return ry !== 0 ? ry : a.xMm - b.xMm;
    });

  for (const el of sorted) {
    const binding = resolveBoxFontBinding(el, layoutConfig, signerBindings, fontEngine);

    // 保证页面 0 上保留所有可见组件框（即便内容为空也能点击编辑）
    if (!pages[0].textBoxes.some((b) => b.id === el.id)) {
      pages[0].textBoxes.push(enrichBox(el, binding));
    }

    if (binding.type === 'svg') {
      const svgStrokes = placeSvgComponent(el, binding);
      for (const pts of svgStrokes) {
        pages[0].strokes.push({ points: pts, char: 'SVG', charIndex: pages[0].charCount, boxId: el.id });
      }
      pages[0].charCount += svgStrokes.length;
      continue;
    }

    if (!el.text || !el.text.trim()) continue;

    const boxLayoutConfig = {
      ...layoutConfig,
      fontId: binding.fontId,
      skewDeg: binding.skewDeg,
      tpsStrength: binding.tpsStrength ?? layoutConfig.tpsStrength,
    };

    if (binding.type === 'signature' && binding.signature) {
      const sigStrokes = placeRecordedSignature(binding.signature, el, binding, boxLayoutConfig, rng);
      for (const pts of sigStrokes) {
        pages[0].strokes.push({
          points: pts,
          char: el.text.trim(),
          charIndex: pages[0].charCount,
          boxId: el.id,
        });
      }
      pages[0].charCount += Array.from(el.text.trim()).length;
      continue;
    }

    if (el.kind === 'text' && el.layoutStyle === 'grid') {
      typesetGridElement({
        el,
        binding,
        boxLayoutConfig,
        fontEngine,
        rng,
        ensurePage,
        enrichBox,
      });
      continue;
    }

    const baseFontSize = Math.max(2, Number(el.fontSizeMm || 5));
    const fontSize = Math.max(2, baseFontSize * (binding.sizeScale || 1));
    const charSpacing = Number(el.charSpacingMm ?? 0.5);
    const lineHeight = Math.max(fontSize * 1.05, Number(el.lineHeightMm || fontSize * 1.4));
    const align = el.align || 'left';
    const offX = Number(binding.offsetXMm || 0);
    const offY = Number(binding.offsetYMm || 0);

    const vLines = layoutParagraphsToVisualLines({
      text: el.text,
      maxLineWidth: Math.max(4, el.widthMm),
      fontSize,
      charSpacing,
      indentEnabled: Boolean(el.firstLineIndent),
      wrap: el.wrap !== false,
      layoutConfig: boxLayoutConfig,
      fontEngine,
    });

    const topPadding = Math.max(0, (Math.min(lineHeight, el.heightMm) - fontSize) / 2);
    let pIdx = 0;
    let page = ensurePage(0);
    let lineTopY = el.yMm + offY + topPadding;
    const bottomLimit = el.yMm + offY + el.heightMm - fontSize * 0.35;

    for (const vLine of vLines) {
      if (lineTopY > bottomLimit && vLines.length > 1) {
        if (!el.autoPaginate) {
          break;
        }
        pIdx++;
        page = ensurePage(pIdx);
        if (!page.textBoxes.some((b) => b.id === el.id)) {
          page.textBoxes.push(enrichBox(el, binding));
        }
        lineTopY = el.yMm + offY + topPadding;
      }

      let cursorX = el.xMm + offX + (vLine.indentOffset || 0);
      if (align === 'center') {
        cursorX = el.xMm + offX + Math.max(0, (el.widthMm - vLine.width) / 2) + (vLine.indentOffset || 0);
      } else if (align === 'right') {
        cursorX = el.xMm + offX + Math.max(0, el.widthMm - vLine.width) + (vLine.indentOffset || 0);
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
          page.strokes.push({ points: pts, char: item.char, charIndex: page.charCount, boxId: el.id });
        }
        if (item.char.trim()) page.charCount++;
        const jitterStep = spacingJitter > 0 ? (rng() * 2 - 1) * spacingJitter : 0;
        cursorX += item.width + charSpacing + jitterStep;
      }

      lineTopY += lineHeight;
    }
  }

  for (const p of pages) {
    p.bounds = computePageBounds(p.strokes, widthMm, heightMm, p.textBoxes);
  }
  return pages;
}
