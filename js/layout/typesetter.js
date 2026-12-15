import { buildPageGuides, numberToChineseRmb, resolvePaperDimensions } from './templates.js';
import { deformNormalizedStrokes } from '../fonts/deform.js';

/**
 * 中文排版标点避头尾规则（行首禁则与行尾禁则）。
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
    // 用整笔低频平滑弧度漂移替代逐点白噪抖动，避免直线变成锯齿波浪
    const bowX = strokeNoise > 0 ? (rng() * 2 - 1) * strokeNoise * 1.4 : 0;
    const bowY = strokeNoise > 0 ? (rng() * 2 - 1) * strokeNoise * 1.4 : 0;
    const pts = [];
    const lastIdx = Math.max(1, stroke.length - 1);
    for (let i = 0; i < stroke.length; i++) {
      const p = stroke[i];
      const skewedX = skewTan !== 0 ? p.x + (0.5 - p.y) * skewTan : p.x;
      const rawX = boxX + skewedX * boxH;
      const rawY = boxY + p.y * boxH;
      const rx = (rawX - cx) * scaleFactor;
      const ry = (rawY - cy) * scaleFactor;
      const rotX = cx + rx * cosA - ry * sinA + dxJitter;
      const rotY = cy + rx * sinA + ry * cosA + dyJitter;
      const bowWeight = Math.sin((i / lastIdx) * Math.PI);
      const nx = rotX + bowX * bowWeight;
      const ny = rotY + bowY * bowWeight;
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
  const charCounts = new Map();

  const measureChar = (c) => {
    const occ = charCounts.get(c) || 0;
    charCounts.set(c, occ + 1);
    const glyph = fontEngine.getGlyph(c, layoutConfig, occ);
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

  if (el?.kind === 'multisign') {
    const cnt = Array.isArray(el.signerKeys) ? new Set(el.signerKeys.filter(Boolean)).size : 0;
    return {
      type: 'multisign',
      fontId: 'multisign',
      offsetXMm: boxOffX,
      offsetYMm: boxOffY,
      skewDeg: 0,
      sizeScale: 1,
      tpsStrength: boxTps ?? layoutConfig.tpsStrength,
      source: 'kv',
      label: `👥 多签名(${cnt}人)`,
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
    if (explicit.startsWith('kv:')) {
      const kvKey = explicit.slice(3).trim();
      const rule = Array.isArray(signerBindings)
        ? signerBindings.find((b) => String(b?.key || '').trim() === kvKey)
        : null;
      if (rule) {
        const offX = boxOffX + Number(rule.offsetXMm || 0);
        const offY = boxOffY + Number(rule.offsetYMm || 0);
        const skew = boxSkew + Number(rule.skewDeg || 0);
        const tps = boxTps ?? rule.tpsStrength ?? layoutConfig.tpsStrength;
        const sizeScale = Number(rule.sizeScale || 1);
        const trimmedText = String(el?.text || '').trim();
        if (rule.useSignature && trimmedText === kvKey && fontEngine?.hasSignature?.(kvKey)) {
          return {
            type: 'signature',
            signatureName: kvKey,
            signature: fontEngine.getSignature(kvKey),
            fontId: rule.fontId && rule.fontId !== 'auto' ? rule.fontId : globalFontId,
            offsetXMm: offX,
            offsetYMm: offY,
            skewDeg: skew,
            sizeScale,
            tpsStrength: tps,
            source: 'kv',
            label: `KV:✍️${kvKey}`,
          };
        }
        const fid = rule.fontId && rule.fontId !== 'auto' ? rule.fontId : globalFontId;
        return {
          type: 'font',
          fontId: fid,
          kvKey,
          offsetXMm: offX,
          offsetYMm: offY,
          skewDeg: skew,
          sizeScale,
          tpsStrength: tps,
          source: 'kv',
          label: `KV:${kvKey}(${getFontName(fid)})`,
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

  const overFactor = el.allowOverflow ? 1.12 : 1.0;
  const innerW = Math.max(6, el.widthMm * (el.allowOverflow ? 1.08 : 0.92));
  const innerH = Math.max(4, el.heightMm * (el.allowOverflow ? 1.08 : 0.88));
  const scaleH = Math.min(innerH, innerW / aspect) * (el.allowOverflow ? Math.max(0.85, overFactor) : 1);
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

/**
 * 多签名流式容器：
 * 1) 签字人列表去重并直接引用 KV / 连笔签名库；
 * 2) 容器内流式自动换行，每个单签名作为不可拆分的整体单元，绝不折断；
 * 3) 每个签名支持独立配置上下、左右、大小、横向间隔与行间隔随机量，并防重叠不越界。
 */
function typesetMultiSignElement({
  el,
  binding,
  layoutConfig,
  signerBindings,
  fontEngine,
  rng,
  ensurePage,
  enrichBox,
  pageOffset = 0,
}) {
  const keys = Array.from(
    new Set((el.signerKeys || []).map((k) => String(k || '').trim()).filter(Boolean))
  );
  if (keys.length === 0) return;

  const boxSeed =
    (Math.floor(rng() * 0x7fffffff) ^ Math.imul((Number(el.randomSeed || 0) + 1) | 0, 2654435761)) >>> 0;
  const boxRng = mulberry32(boxSeed);

  const baseFontSize = Math.max(4, Number(el.fontSizeMm || 10.5));
  const charSpacing = Number(el.charSpacingMm ?? 0.8);
  const lineHeight = Math.max(baseFontSize * 1.25, Number(el.lineHeightMm || baseFontSize * 1.9));
  const baseGap = Math.max(0, Number(el.itemGapMm ?? 12));
  const mult = Math.max(0, Math.min(2.5, Number(el.scatterStrength ?? 1.0)));
  const effJitterY = Math.max(0, Math.min(25, Number(el.jitterYMm ?? 3.5))) * mult;
  const effJitterX = Math.max(0, Math.min(25, Number(el.jitterXMm ?? 3.0))) * mult;
  const effSizePct = Math.max(0, Math.min(60, Number(el.sizeJitterPct ?? 15))) * mult;
  const effGapJitter = Math.max(0, Math.min(30, Number(el.gapJitterMm ?? 4.0))) * mult;
  const effLineGapJitter = Math.max(0, Math.min(25, Number(el.lineGapJitterMm ?? 3.0))) * mult;
  const tiltFactor = Math.min(1.5, mult);
  const offX = Number(binding.offsetXMm || 0);
  const offY = Number(binding.offsetYMm || 0);

  const tokens = keys.map((key) => {
    const itemBinding = resolveBoxFontBinding(
      { kind: 'signature', text: key, fontId: 'auto' },
      layoutConfig,
      signerBindings,
      fontEngine
    );
    const randScale = Math.max(0.45, Math.min(1.75, 1 + (boxRng() * 2 - 1) * (effSizePct / 100)));
    const sizeScale = (itemBinding.sizeScale || 1) * randScale;
    const fontSize = Math.max(4, baseFontSize * sizeScale);
    const scaledCharSpacing = charSpacing * randScale;
    const skewDeg = Number(itemBinding.skewDeg || 0) + (boxRng() * 2 - 1) * (4.5 * tiltFactor);
    const jitterX = (boxRng() * 2 - 1) * effJitterX + Number(itemBinding.offsetXMm || 0);
    const jitterY = (boxRng() * 2 - 1) * effJitterY + Number(itemBinding.offsetYMm || 0);
    const tpsStrength = Math.min(
      0.85,
      Math.max(0.08, Number(itemBinding.tpsStrength ?? layoutConfig.tpsStrength ?? 0.2) + 0.06 * tiltFactor)
    );
    const gapAfter = Math.max(1.0, baseGap + (boxRng() * 2 - 1) * effGapJitter);

    if (itemBinding.type === 'signature' && itemBinding.signature) {
      const aspect = Math.max(0.6, Number(itemBinding.signature.aspectRatio || 2.5));
      const tokenH = fontSize * 1.35;
      const tokenW = Math.min(el.widthMm * 0.92, tokenH * aspect);
      return {
        key,
        type: 'signature',
        itemBinding,
        fontSize,
        scaledCharSpacing,
        skewDeg,
        jitterX,
        jitterY,
        tpsStrength,
        tokenW,
        tokenH,
        gapAfter,
      };
    }

    const itemConfig = {
      ...layoutConfig,
      fontId: itemBinding.fontId,
      skewDeg,
      tpsStrength,
    };
    const charCounts = new Map();
    const glyphs = Array.from(key).map((ch) => {
      const occ = charCounts.get(ch) || 0;
      charCounts.set(ch, occ + 1);
      const glyph = fontEngine.getGlyph(ch, itemConfig, occ);
      const gw = (glyph.width ?? 0.9) * fontSize;
      return { char: ch, glyph, width: gw };
    });
    const tokenW =
      glyphs.reduce((sum, g) => sum + g.width, 0) +
      Math.max(0, glyphs.length - 1) * scaledCharSpacing;
    return {
      key,
      type: 'font',
      itemBinding,
      itemConfig,
      glyphs,
      fontSize,
      scaledCharSpacing,
      skewDeg,
      jitterX,
      jitterY,
      tpsStrength,
      tokenW: Math.max(fontSize * 0.8, tokenW),
      tokenH: fontSize,
      gapAfter,
    };
  });

  // 按整签不可拆散原则在预留左右抖动边距内进行流式换行
  const padX = Math.min(effJitterX * 0.65, el.widthMm * 0.12);
  const innerWidth = Math.max(12, el.widthMm - padX * 2);
  const lines = [];
  let curLine = [];
  let curWidth = 0;
  for (const tok of tokens) {
    const gap = curLine.length > 0 ? curLine[curLine.length - 1].gapAfter : 0;
    if (curLine.length > 0 && curWidth + gap + tok.tokenW > innerWidth) {
      lines.push({ items: curLine, width: curWidth });
      curLine = [tok];
      curWidth = tok.tokenW;
    } else {
      if (curLine.length > 0) curWidth += gap;
      curLine.push(tok);
      curWidth += tok.tokenW;
    }
  }
  if (curLine.length > 0) {
    lines.push({ items: curLine, width: curWidth });
  }

  let pIdx = pageOffset;
  let page = ensurePage(pIdx);
  if (!page.textBoxes.some((b) => b.id === el.id)) {
    page.textBoxes.push(enrichBox(el, binding));
  }

  const align = el.align || 'left';
  const padY = Math.min(effJitterY * 0.55, el.heightMm * 0.12);
  const topPadding = Math.max(padY, (Math.min(lineHeight, el.heightMm) - baseFontSize) / 2);
  let lineTopY = el.yMm + offY + topPadding;
  const bottomLimit = el.yMm + offY + el.heightMm - baseFontSize * 0.3;

  for (const line of lines) {
    if (lineTopY > bottomLimit && lines.length > 1) {
      if (!el.autoPaginate) break;
      pIdx++;
      page = ensurePage(pIdx);
      if (!page.textBoxes.some((b) => b.id === el.id)) {
        page.textBoxes.push(enrichBox(el, binding));
      }
      lineTopY = el.yMm + offY + topPadding;
    }

    let cursorX = el.xMm + offX + padX;
    if (align === 'center') {
      cursorX = el.xMm + offX + Math.max(padX, (el.widthMm - line.width) / 2);
    } else if (align === 'right') {
      cursorX = el.xMm + offX + Math.max(padX, el.widthMm - padX - line.width);
    }

    let prevRightEdge = el.xMm + offX + 0.5;
    for (let idx = 0; idx < line.items.length; idx++) {
      const tok = line.items[idx];
      const minX = idx === 0 ? el.xMm + offX + 0.5 : prevRightEdge + 1.2;
      const maxX = el.xMm + offX + Math.max(1, el.widthMm - tok.tokenW - 0.5);
      const rawX = cursorX + tok.jitterX;
      const drawX = minX <= maxX ? Math.max(minX, Math.min(maxX, rawX)) : Math.max(el.xMm + offX + 0.5, maxX);
      const minDrawY = el.yMm + offY + 0.5;
      const maxDrawY = el.yMm + offY + Math.max(1, el.heightMm - tok.tokenH - 0.5);
      const drawY = Math.max(minDrawY, Math.min(maxDrawY, lineTopY + tok.jitterY));
      const subBoxId = `${el.id}__${tok.key}`;

      if (tok.type === 'signature') {
        const subBox = {
          xMm: drawX,
          yMm: drawY - (tok.tokenH - baseFontSize) * 0.35,
          widthMm: tok.tokenW,
          heightMm: tok.tokenH,
          align: 'left',
        };
        const subBinding = {
          ...tok.itemBinding,
          offsetXMm: 0,
          offsetYMm: 0,
          skewDeg: tok.skewDeg,
          tpsStrength: tok.tpsStrength,
        };
        const sigStrokes = placeRecordedSignature(
          tok.itemBinding.signature,
          subBox,
          subBinding,
          layoutConfig,
          boxRng
        );
        for (const pts of sigStrokes) {
          page.strokes.push({ points: pts, char: tok.key, charIndex: page.charCount, boxId: subBoxId });
        }
        page.charCount += Array.from(tok.key).length;
      } else {
        let cx = drawX;
        for (const item of tok.glyphs) {
          const placed = placeGlyphStrokes(
            item.glyph,
            cx,
            drawY,
            item.width,
            tok.fontSize,
            tok.itemConfig,
            boxRng
          );
          for (const pts of placed) {
            page.strokes.push({ points: pts, char: item.char, charIndex: page.charCount, boxId: subBoxId });
          }
          if (item.char.trim()) page.charCount++;
          cx += item.width + tok.scaledCharSpacing;
        }
      }

      prevRightEdge = drawX + tok.tokenW;
      cursorX = Math.max(cursorX + tok.tokenW + tok.gapAfter, prevRightEdge + 1.2);
    }

    const lineMaxH = line.items.reduce((m, t) => Math.max(m, t.tokenH), baseFontSize);
    const rowAdvance = Math.max(
      lineMaxH * 1.05,
      lineHeight + (boxRng() * 2 - 1) * effLineGapJitter
    );
    lineTopY += rowAdvance;
  }
}

/**
 * 解析批量套打表格文本（支持 Excel 复制的 TSV 制表符格式以及 CSV 逗号格式）。
 */
export function parseBatchTableText(rawText) {
  const clean = String(rawText || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim();
  if (!clean) return { columns: [], rows: [] };

  const lines = clean.split('\n').filter((l) => l.trim().length > 0);
  if (lines.length === 0) return { columns: [], rows: [] };

  const delimiter = lines[0].includes('\t') ? '\t' : ',';
  const parseLine = (line) => {
    if (delimiter === '\t') {
      return line.split('\t').map((c) => c.trim());
    }
    const cells = [];
    let cur = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') {
          cur += '"';
          i++;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (ch === ',' && !inQuotes) {
        cells.push(cur.trim());
        cur = '';
      } else {
        cur += ch;
      }
    }
    cells.push(cur.trim());
    return cells;
  };

  const columns = parseLine(lines[0]).map((c, idx) => c || `字段${idx + 1}`);
  const rows = [];
  for (let i = 1; i < lines.length; i++) {
    const vals = parseLine(lines[i]);
    if (vals.every((v) => !v)) continue;
    const rowObj = {};
    for (let c = 0; c < columns.length; c++) {
      rowObj[columns[c]] = vals[c] ?? '';
    }
    rows.push(rowObj);
  }
  return { columns, rows };
}

/**
 * 将单行批量套打数据填充到当前画布模板元素副本中。
 */
export function applyBatchRowToElements(elements, row = {}) {
  return (elements || []).map((el) => {
    const clone = {
      ...el,
      ...(Array.isArray(el.signerKeys) ? { signerKeys: [...el.signerKeys] } : {}),
    };
    const key = String(el?.name || '').trim();
    if (!key || !(key in row)) return clone;

    const val = String(row[key] ?? '').trim();
    if (clone.kind === 'multisign') {
      clone.signerKeys = Array.from(
        new Set(
          val
            .split(/[,，、;|；\s]+/)
            .map((s) => s.trim())
            .filter(Boolean)
        )
      );
      return clone;
    }

    if (clone.subkind === 'rmb' && val !== '' && Number.isFinite(Number(val))) {
      const upper = numberToChineseRmb(Number(val));
      clone.text = upper || val;
      clone.rmbAmount = val;
      return clone;
    }

    clone.text = val;
    return clone;
  });
}

function measureVisualLineInkBounds(vLine, fontSize, charSpacing) {
  let cursor = 0;
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;

  for (const item of vLine?.items || []) {
    for (const stroke of item.glyph?.strokes || []) {
      for (const p of stroke) {
        const gx = cursor + p.x * fontSize;
        const gy = p.y * fontSize;
        if (gx < minX) minX = gx;
        if (gx > maxX) maxX = gx;
        if (gy < minY) minY = gy;
        if (gy > maxY) maxY = gy;
      }
    }
    cursor += item.width + charSpacing;
  }

  return Number.isFinite(minX) ? { minX, maxX, minY, maxY } : null;
}

function typesetSingleTemplate({
  list,
  widthMm,
  heightMm,
  guides,
  layoutConfig,
  signerBindings,
  fontEngine,
  rng,
  ensurePage,
  pageOffset = 0,
}) {
  ensurePage(pageOffset);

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

  const spacingJitter = Number(layoutConfig.spacingJitterMm || 0);

  for (const el of sorted) {
    const binding = resolveBoxFontBinding(el, layoutConfig, signerBindings, fontEngine);
    const firstPage = ensurePage(pageOffset);

    if (!firstPage.textBoxes.some((b) => b.id === el.id)) {
      firstPage.textBoxes.push(enrichBox(el, binding));
    }

    if (binding.type === 'svg') {
      const svgStrokes = placeSvgComponent(el, binding);
      for (const pts of svgStrokes) {
        firstPage.strokes.push({ points: pts, char: 'SVG', charIndex: firstPage.charCount, boxId: el.id });
      }
      firstPage.charCount += svgStrokes.length;
      continue;
    }

    if (el.kind === 'multisign') {
      typesetMultiSignElement({
        el,
        binding,
        layoutConfig,
        signerBindings,
        fontEngine,
        rng,
        ensurePage,
        enrichBox,
        pageOffset,
      });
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
        firstPage.strokes.push({
          points: pts,
          char: el.text.trim(),
          charIndex: firstPage.charCount,
          boxId: el.id,
        });
      }
      firstPage.charCount += Array.from(el.text.trim()).length;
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
        pageOffset,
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
      maxLineWidth: Math.max(4, el.allowOverflow ? el.widthMm * 1.12 : el.widthMm),
      fontSize,
      charSpacing,
      indentEnabled: Boolean(el.firstLineIndent),
      wrap: el.wrap !== false,
      layoutConfig: boxLayoutConfig,
      fontEngine,
    });

    const singleLineInk =
      vLines.length === 1 ? measureVisualLineInkBounds(vLines[0], fontSize, charSpacing) : null;
    const topPadding =
      (align === 'center' || el.fromTableCell) &&
      el.allowOverflow &&
      vLines.length === 1 &&
      lineHeight >= el.heightMm
        ? (el.heightMm - fontSize) / 2
        : Math.max(0, (Math.min(lineHeight, el.heightMm) - fontSize) / 2);
    let pIdx = pageOffset;
    let page = ensurePage(pIdx);
    let lineTopY = el.yMm + offY + topPadding;
    if (
      el.fromTableCell &&
      vLines.length === 1 &&
      lineHeight >= el.heightMm &&
      singleLineInk &&
      singleLineInk.maxY - singleLineInk.minY >= fontSize * 0.25
    ) {
      lineTopY = el.yMm + offY + el.heightMm / 2 - (singleLineInk.minY + singleLineInk.maxY) / 2;
    }
    const bottomLimit = el.yMm + offY + el.heightMm - fontSize * 0.35;

    for (const vLine of vLines) {
      if (lineTopY > bottomLimit && vLines.length > 1) {
        if (!el.autoPaginate) {
          if (!el.allowOverflow) break;
        } else {
          pIdx++;
          page = ensurePage(pIdx);
          if (!page.textBoxes.some((b) => b.id === el.id)) {
            page.textBoxes.push(enrichBox(el, binding));
          }
          lineTopY = el.yMm + offY + topPadding;
        }
      }

      let cursorX = el.xMm + offX + (vLine.indentOffset || 0);
      if (align === 'center') {
        const lineInk =
          vLines.length === 1 ? singleLineInk : measureVisualLineInkBounds(vLine, fontSize, charSpacing);
        if (lineInk && lineInk.maxX > lineInk.minX) {
          const inkW = lineInk.maxX - lineInk.minX;
          const opticalOffset = el.widthMm / 2 - (lineInk.minX + lineInk.maxX) / 2;
          const centerOffset =
            el.allowOverflow || inkW <= el.widthMm ? opticalOffset : Math.max(0, -lineInk.minX);
          cursorX = el.xMm + offX + centerOffset + (vLine.indentOffset || 0);
        } else {
          const centerOffset = el.allowOverflow
            ? (el.widthMm - vLine.width) / 2
            : Math.max(0, (el.widthMm - vLine.width) / 2);
          cursorX = el.xMm + offX + centerOffset + (vLine.indentOffset || 0);
        }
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
}

/**
 * 统一组件式排版引擎：
 * 支持 Word 式多页独立画布 (`docPages`)、单模板混排（全页文本、收据字段、单签名 KV、多签名流式容器、SVG），也支持传入 `batchRows` 一键展开批量多页套打。
 */
export function typesetDocument({
  docPages = null,
  elements,
  textBoxes,
  layoutConfig = {},
  signerBindings = [],
  fontEngine,
  batchRows = null,
}) {
  const list = Array.isArray(elements)
    ? elements
    : Array.isArray(textBoxes)
      ? textBoxes
      : [];

  const { widthMm, heightMm } = resolvePaperDimensions(layoutConfig);
  const guides = buildPageGuides(layoutConfig, widthMm, heightMm, list);
  const rng = mulberry32(Number(layoutConfig.randomSeed || 2026));

  const pages = [];
  const ensurePage = (idx, pageGuides = guides) => {
    while (pages.length <= idx) {
      pages.push({
        pageIndex: pages.length,
        widthMm,
        heightMm,
        guides: pageGuides,
        textBoxes: [],
        strokes: [],
        charCount: 0,
        bounds: null,
      });
    }
    return pages[idx];
  };

  if (Array.isArray(batchRows) && batchRows.length > 0) {
    for (let rIdx = 0; rIdx < batchRows.length; rIdx++) {
      const pageOffset = pages.length;
      const rowEls = applyBatchRowToElements(list, batchRows[rIdx]);
      typesetSingleTemplate({
        list: rowEls,
        widthMm,
        heightMm,
        guides,
        layoutConfig,
        signerBindings,
        fontEngine,
        rng,
        ensurePage,
        pageOffset,
      });
      for (let pi = pageOffset; pi < pages.length; pi++) {
        pages[pi].batchRowIndex = rIdx;
      }
    }
  } else if (Array.isArray(docPages) && docPages.length > 0) {
    for (let dIdx = 0; dIdx < docPages.length; dIdx++) {
      const pageOffset = pages.length;
      const pageEls = Array.isArray(docPages[dIdx]?.elements) ? docPages[dIdx].elements : [];
      const pageGuides = buildPageGuides(layoutConfig, widthMm, heightMm, pageEls);
      typesetSingleTemplate({
        list: pageEls,
        widthMm,
        heightMm,
        guides: pageGuides,
        layoutConfig,
        signerBindings,
        fontEngine,
        rng,
        ensurePage: (i) => ensurePage(i, pageGuides),
        pageOffset,
      });
      for (let pi = pageOffset; pi < pages.length; pi++) {
        pages[pi].docPageIndex = dIdx;
        pages[pi].docPageSubIndex = pi - pageOffset;
        pages[pi].guides = pageGuides;
      }
    }
  } else {
    typesetSingleTemplate({
      list,
      widthMm,
      heightMm,
      guides,
      layoutConfig,
      signerBindings,
      fontEngine,
      rng,
      ensurePage,
      pageOffset: 0,
    });
  }

  if (pages.length === 0) ensurePage(0);
  for (const p of pages) {
    p.bounds = computePageBounds(p.strokes, widthMm, heightMm, p.textBoxes);
  }
  return pages;
}
