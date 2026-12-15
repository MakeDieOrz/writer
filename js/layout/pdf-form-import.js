/**
 * PDF 填表多页导入引擎（Word → PDF 红字提取 + 去红底图生成 + KV 自动匹配）。
 * 浏览器端按需从 CDN 动态加载 pdfjs-dist，并将核心颜色判断、聚类、纸张匹配逻辑抽为纯函数以便单元测试。
 */

import { PAPER_SIZES } from './templates.js';

const PDFJS_VERSION = '4.10.38';
const PDFJS_CDN_BASES = [
  `https://cdn.jsdelivr.net/npm/pdfjs-dist@${PDFJS_VERSION}`,
  `https://unpkg.com/pdfjs-dist@${PDFJS_VERSION}`,
];

let pdfJsPromise = null;
let cachedWorkerBlobUrl = null;

function round1(v) {
  return Math.round(Number(v || 0) * 10) / 10;
}

function round2(v) {
  return Math.round(Number(v || 0) * 100) / 100;
}

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function mulMatrix(m1, m2) {
  return [
    m1[0] * m2[0] + m1[2] * m2[1],
    m1[1] * m2[0] + m1[3] * m2[1],
    m1[0] * m2[2] + m1[2] * m2[3],
    m1[1] * m2[2] + m1[3] * m2[3],
    m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
    m1[1] * m2[4] + m1[3] * m2[5] + m1[5],
  ];
}

function applyMatrix(m, x, y) {
  return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
}

/**
 * 动态加载 pdfjs-dist 与同源 Blob Worker，带多 CDN 容错。
 */
export async function loadPdfJs() {
  if (pdfJsPromise) return pdfJsPromise;
  pdfJsPromise = (async () => {
    let lastErr = null;
    for (const baseUrl of PDFJS_CDN_BASES) {
      try {
        const mod = await import(`${baseUrl}/build/pdf.min.mjs`);
        const pdfjsLib = mod?.default?.getDocument ? mod.default : mod;
        if (!pdfjsLib?.getDocument) {
          throw new Error('pdfjs-dist 模块缺少 getDocument');
        }
        if (!cachedWorkerBlobUrl && typeof fetch === 'function') {
          const workerRes = await fetch(`${baseUrl}/build/pdf.worker.min.mjs`, { mode: 'cors' });
          if (!workerRes.ok) {
            throw new Error(`Worker HTTP ${workerRes.status}`);
          }
          const workerCode = await workerRes.text();
          const blob = new Blob([workerCode], { type: 'text/javascript' });
          cachedWorkerBlobUrl = URL.createObjectURL(blob);
        }
        if (cachedWorkerBlobUrl && pdfjsLib.GlobalWorkerOptions) {
          pdfjsLib.GlobalWorkerOptions.workerSrc = cachedWorkerBlobUrl;
        }
        return { pdfjsLib, baseUrl };
      } catch (err) {
        lastErr = err;
      }
    }
    pdfJsPromise = null;
    throw new Error(`无法加载 PDF.js 解析引擎：${lastErr?.message || '请检查网络连接'}`);
  })();
  return pdfJsPromise;
}

/**
 * 将 PDF 操作流中的 RGB / Gray / CMYK / Hex 颜色统一解析为 [r, g, b]（0..255）。
 */
export function parsePdfColorToRgb(kind, args = []) {
  if (!args) return null;
  if (kind === 'rgb') {
    if (args.length === 1 && typeof args[0] === 'string') {
      const hex = args[0].trim();
      const m6 = /^#([0-9a-f]{6})$/i.exec(hex);
      if (m6) {
        const n = parseInt(m6[1], 16);
        return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
      }
      const m3 = /^#([0-9a-f]{3})$/i.exec(hex);
      if (m3) {
        return [
          parseInt(m3[1][0] + m3[1][0], 16),
          parseInt(m3[1][1] + m3[1][1], 16),
          parseInt(m3[1][2] + m3[1][2], 16),
        ];
      }
    }
    const nums = Array.from(args).slice(0, 3).map(Number);
    if (nums.length >= 3 && nums.every(Number.isFinite)) {
      const isUnit = nums.every((v) => v >= 0 && v <= 1) && nums.some((v) => v > 0 && v < 1);
      if (isUnit) {
        return nums.map((v) => Math.round(clamp(v, 0, 1) * 255));
      }
      if (nums.every((v) => v >= 0 && v <= 1) && nums.reduce((a, b) => a + b, 0) <= 3 && !args[0]?.toString?.().includes('255')) {
        // 如果全为 0/1，pdfjs 4.x 通常传入 Uint8ClampedArray (0..255)；若调用方传入纯浮点 [1,0,0] 也做判断
        const isTypedBytes = ArrayBuffer.isView(args) || (args[0] && ArrayBuffer.isView(args[0]));
        if (!isTypedBytes && nums.some((v) => v === 1) && nums.every((v) => v <= 1)) {
          return nums.map((v) => v * 255);
        }
      }
      return nums.map((v) => Math.round(clamp(v, 0, 255)));
    }
  }

  if (kind === 'gray') {
    const g = Number(args[0]);
    if (!Number.isFinite(g)) return null;
    const v = g <= 1 ? Math.round(clamp(g, 0, 1) * 255) : Math.round(clamp(g, 0, 255));
    return [v, v, v];
  }

  if (kind === 'cmyk') {
    const arr = Array.from(args).slice(0, 4).map(Number);
    if (arr.length >= 4 && arr.every(Number.isFinite)) {
      const scale = arr.some((v) => v > 1) ? 100 : 1;
      const [c, m, y, k] = arr.map((v) => clamp(v / scale, 0, 1));
      return [
        Math.round(255 * (1 - c) * (1 - k)),
        Math.round(255 * (1 - m) * (1 - k)),
        Math.round(255 * (1 - y) * (1 - k)),
      ];
    }
  }

  return null;
}

/**
 * 判断 RGB 是否属于 Word 约定的“手写红字”色域（覆盖标准红 #FF0000、主题深红 #C00000 等，排除黑灰蓝绿橙紫）。
 */
export function isRedColorRgb(rIn, gIn, bIn, sensitivity = 'normal') {
  let r = Number(rIn);
  let g = Number(gIn);
  let b = Number(bIn);
  if (!Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b)) return false;
  if (r <= 1 && g <= 1 && b <= 1 && (r > 0 || g > 0 || b > 0)) {
    r *= 255;
    g *= 255;
    b *= 255;
  }
  const maxGB = Math.max(g, b);
  if (sensitivity === 'strict') {
    return (
      r >= 150 &&
      r - maxGB >= 90 &&
      g <= r * 0.42 &&
      b <= r * 0.42 &&
      !(g > 55 && g > b * 2.0)
    );
  }
  if (sensitivity === 'loose') {
    return (
      r >= 95 &&
      r - maxGB >= 35 &&
      g <= r * 0.72 &&
      b <= r * 0.72 &&
      !(g > 95 && g > b * 2.4)
    );
  }
  return (
    r >= 120 &&
    r - maxGB >= 55 &&
    r >= maxGB * 1.45 &&
    g <= r * 0.58 &&
    b <= r * 0.58 &&
    !(g > 70 && g > b * 2.2)
  );
}

/**
 * 匹配标准纸张预设（含横纵向）；不匹配则落回 CUSTOM 毫米尺寸。
 */
export function matchPaperPreset(widthMm, heightMm, toleranceMm = 2.5) {
  const w = Number(widthMm || 210);
  const h = Number(heightMm || 297);
  for (const [key, preset] of Object.entries(PAPER_SIZES)) {
    if (key === 'CUSTOM') continue;
    if (Math.abs(w - preset.width) <= toleranceMm && Math.abs(h - preset.height) <= toleranceMm) {
      return { paperPreset: key, landscape: false, customWidthMm: round1(w), customHeightMm: round1(h) };
    }
    if (Math.abs(w - preset.height) <= toleranceMm && Math.abs(h - preset.width) <= toleranceMm) {
      return { paperPreset: key, landscape: true, customWidthMm: round1(w), customHeightMm: round1(h) };
    }
  }
  return {
    paperPreset: 'CUSTOM',
    landscape: false,
    customWidthMm: round1(Math.max(30, w)),
    customHeightMm: round1(Math.max(30, h)),
  };
}

function defaultGraphicsState() {
  return {
    ctm: [1, 0, 0, 1, 0, 0],
    fillRgb: [0, 0, 0],
    strokeRgb: [0, 0, 0],
    textRenderingMode: 0,
    leading: 0,
    charSpacing: 0,
    wordSpacing: 0,
    textHScale: 1,
    textRise: 0,
    fontId: null,
    fontSize: 12,
    fontDirection: 1,
    fontObj: null,
    fontMatrix: [0.001, 0, 0, 0.001, 0, 0],
    textMatrix: [1, 0, 0, 1, 0, 0],
    x: 0,
    y: 0,
    lineX: 0,
    lineY: 0,
  };
}

function cloneGraphicsState(s) {
  return {
    ...s,
    ctm: [...s.ctm],
    fillRgb: [...s.fillRgb],
    strokeRgb: [...s.strokeRgb],
    textMatrix: [...s.textMatrix],
    fontMatrix: [...s.fontMatrix],
  };
}

function normalizePdfUnicode(str) {
  return String(str || '')
    .replace(/\u0000/g, '')
    .replace(/[\u2E80-\u2FDF\uF900-\uFAFF]/g, (c) => c.normalize('NFKC'));
}

function decodeGlyphText(glyph) {
  if (!glyph) return '';
  if (typeof glyph.unicode === 'string' && glyph.unicode.length > 0) {
    return normalizePdfUnicode(glyph.unicode);
  }
  if (typeof glyph.fontChar === 'string' && glyph.fontChar.length > 0) {
    return normalizePdfUnicode(glyph.fontChar);
  }
  return '';
}

/**
 * 遍历 PDF 页面 OperatorList，精确同步 PDF 图形/文本矩阵状态机并提取全部红色文字片段（mm）。
 */
export function extractRedGlyphRunsFromOperatorList(opList, viewportMm, commonObjs, OPS, sensitivity = 'normal') {
  const runs = [];
  if (!opList || !Array.isArray(opList.fnArray)) return runs;

  const vpMatrix = viewportMm?.transform || [1, 0, 0, 1, 0, 0];
  const stack = [];
  let st = defaultGraphicsState();

  const applyColorArgList = (targetKey, opName, args) => {
    let rgb = null;
    if (opName === OPS.setFillRGBColor || opName === OPS.setStrokeRGBColor) {
      rgb = parsePdfColorToRgb('rgb', args);
    } else if (opName === OPS.setFillGray || opName === OPS.setStrokeGray) {
      rgb = parsePdfColorToRgb('gray', args);
    } else if (opName === OPS.setFillCMYKColor || opName === OPS.setStrokeCMYKColor) {
      rgb = parsePdfColorToRgb('cmyk', args);
    } else if (args && args.length >= 4) {
      rgb = parsePdfColorToRgb('cmyk', args);
    } else if (args && (args.length === 3 || typeof args[0] === 'string')) {
      rgb = parsePdfColorToRgb('rgb', args);
    } else if (args && args.length === 1) {
      rgb = parsePdfColorToRgb('gray', args);
    }
    if (rgb) st[targetKey] = rgb;
  };

  const emitRunSegment = (text, startS, endS, colorRgb) => {
    const clean = text.replace(/\u0000/g, '');
    if (!clean || !clean.trim()) return;
    if (!isRedColorRgb(colorRgb[0], colorRgb[1], colorRgb[2], sensitivity)) return;

    const h = st.textHScale * st.fontDirection;
    const isVert = Boolean(st.fontObj?.vertical);
    const tx0 = st.x + (isVert ? 0 : startS * h);
    const ty0 = st.y + st.textRise - (isVert ? startS : 0);
    const tx1 = st.x + (isVert ? 0 : endS * h);
    const ty1 = st.y + st.textRise - (isVert ? endS : 0);

    const M = mulMatrix(vpMatrix, mulMatrix(st.ctm, st.textMatrix));
    const [sx, sy] = applyMatrix(M, tx0, ty0);
    const [ex, ey] = applyMatrix(M, tx1, ty1);
    const [ax, ay] = applyMatrix(M, tx0, ty0 + st.fontSize * st.fontDirection);

    let fontSizeMm = Math.hypot(ax - sx, ay - sy);
    if (!Number.isFinite(fontSizeMm) || fontSizeMm < 0.8) {
      fontSizeMm = Math.max(1.5, Math.abs(st.fontSize * (25.4 / 72)));
    }
    let leftMm = Math.min(sx, ex);
    let rightMm = Math.max(sx, ex);
    if (isVert) {
      leftMm = sx - fontSizeMm * 0.5;
      rightMm = sx + fontSizeMm * 0.5;
    }
    const baselineYMm = isVert ? Math.min(sy, ey) + fontSizeMm * 0.85 : (sy + ey) / 2;
    const widthMm = Math.max(fontSizeMm * 0.45, rightMm - leftMm);

    runs.push({
      text: clean,
      xMm: leftMm,
      rightMm: leftMm + widthMm,
      wMm: widthMm,
      baselineYMm,
      topMm: baselineYMm - fontSizeMm * 0.85,
      bottomMm: baselineYMm + fontSizeMm * 0.2,
      fontSizeMm,
      rgb: [...colorRgb],
    });
  };

  const processShowText = (glyphs) => {
    if (!Array.isArray(glyphs) || st.fontSize === 0) return;
    const hidden = st.textRenderingMode === 3;
    const activeRgb = st.textRenderingMode === 1 ? st.strokeRgb : st.fillRgb;
    const isRed = !hidden && isRedColorRgb(activeRgb[0], activeRgb[1], activeRgb[2], sensitivity);

    const isVert = Boolean(st.fontObj?.vertical);
    const u = isVert ? 1 : -1;
    const s = st.fontSize;
    const fm = st.fontMatrix || [0.001, 0, 0, 0.001, 0, 0];
    const g = s * (Number(fm[0]) || 0.001);
    const l = st.fontDirection;
    const h = st.textHScale * l;

    let S = 0;
    let buf = '';
    let bufStartS = null;
    let bufEndS = 0;

    const flushBuf = () => {
      if (isRed && buf && bufStartS !== null) {
        emitRunSegment(buf, bufStartS, bufEndS, activeRgb);
      }
      buf = '';
      bufStartS = null;
    };

    for (let i = 0; i < glyphs.length; i++) {
      const item = glyphs[i];
      if (typeof item === 'number') {
        const delta = (u * item * s) / 1000;
        const nextS = S + delta;
        // WPS/Excel 常把整行几十个单元格打包在一条 TJ 中，跨格跳距约 -700~-1210（>=0.28 em），
        // 字内微调仅 -10 左右；按 >=0.28 em 拆成独立片段，同格内无竖线隔断的英文空格会由聚类阶段自动重新拼接
        if (Math.abs(delta) > s * 0.28) {
          flushBuf();
        }
        S = nextS;
        continue;
      }

      if (!item || typeof item !== 'object') continue;
      let ch = decodeGlyphText(item);
      if (item.isSpace && !ch.trim()) ch = ' ';

      let advWidth = Number(item.width ?? 0);
      if (isVert && Array.isArray(item.vmetric)) {
        advWidth = -Number(item.vmetric[0] ?? advWidth);
      }
      const d = (item.isSpace ? st.wordSpacing : 0) + st.charSpacing;
      const stepS = isVert ? advWidth * g - d * l : advWidth * g + d * l;

      if (isRed && ch) {
        if (bufStartS === null) bufStartS = S;
        buf += ch;
        bufEndS = S + Math.max(0, stepS);
      }
      S += stepS;
    }

    flushBuf();

    if (isVert) {
      st.y -= S;
    } else {
      st.x += S * h;
    }
  };

  const fns = opList.fnArray;
  const argsArr = opList.argsArray || [];

  for (let i = 0; i < fns.length; i++) {
    const fn = fns[i];
    const args = argsArr[i] || [];

    if (fn === OPS.save) {
      stack.push(cloneGraphicsState(st));
    } else if (fn === OPS.restore) {
      if (stack.length > 0) st = stack.pop();
    } else if (fn === OPS.transform) {
      if (args.length >= 6) st.ctm = mulMatrix(st.ctm, args.slice(0, 6));
    } else if (fn === OPS.paintFormXObjectBegin) {
      stack.push(cloneGraphicsState(st));
      if (Array.isArray(args[0]) && args[0].length >= 6) {
        st.ctm = mulMatrix(st.ctm, args[0].slice(0, 6));
      }
    } else if (fn === OPS.paintFormXObjectEnd) {
      if (stack.length > 0) st = stack.pop();
    } else if (
      fn === OPS.setFillRGBColor ||
      fn === OPS.setFillGray ||
      fn === OPS.setFillCMYKColor ||
      fn === OPS.setFillColor ||
      fn === OPS.setFillColorN
    ) {
      applyColorArgList('fillRgb', fn, args);
    } else if (
      fn === OPS.setStrokeRGBColor ||
      fn === OPS.setStrokeGray ||
      fn === OPS.setStrokeCMYKColor ||
      (OPS.setStrokeColor !== undefined && fn === OPS.setStrokeColor) ||
      (OPS.setStrokeColorN !== undefined && fn === OPS.setStrokeColorN)
    ) {
      applyColorArgList('strokeRgb', fn, args);
    } else if (fn === OPS.setTextRenderingMode) {
      st.textRenderingMode = Number(args[0] ?? 0);
    } else if (fn === OPS.beginText) {
      st.textMatrix = [1, 0, 0, 1, 0, 0];
      st.x = st.lineX = 0;
      st.y = st.lineY = 0;
    } else if (fn === OPS.endText) {
      // noop for coordinate tracking
    } else if (fn === OPS.setTextMatrix) {
      if (args.length >= 6) {
        st.textMatrix = args.slice(0, 6);
        st.x = st.lineX = 0;
        st.y = st.lineY = 0;
      }
    } else if (fn === OPS.moveText) {
      st.x = st.lineX += Number(args[0] || 0);
      st.y = st.lineY += Number(args[1] || 0);
    } else if (fn === OPS.setLeading) {
      st.leading = -Number(args[0] || 0);
    } else if (fn === OPS.setLeadingMoveText) {
      st.leading = -Number(args[1] || 0);
      st.x = st.lineX += Number(args[0] || 0);
      st.y = st.lineY += Number(args[1] || 0);
    } else if (fn === OPS.nextLine) {
      st.x = st.lineX;
      st.y = st.lineY += st.leading;
    } else if (fn === OPS.setCharSpacing) {
      st.charSpacing = Number(args[0] || 0);
    } else if (fn === OPS.setWordSpacing) {
      st.wordSpacing = Number(args[0] || 0);
    } else if (fn === OPS.setHScale) {
      st.textHScale = Number(args[0] ?? 100) / 100;
    } else if (fn === OPS.setTextRise) {
      st.textRise = Number(args[0] || 0);
    } else if (fn === OPS.setFont) {
      const fontId = args[0];
      const rawSize = Number(args[1] || 12);
      st.fontId = fontId;
      st.fontDirection = rawSize < 0 ? -1 : 1;
      st.fontSize = Math.abs(rawSize);
      try {
        st.fontObj = commonObjs && typeof commonObjs.has === 'function' && commonObjs.has(fontId)
          ? commonObjs.get(fontId)
          : commonObjs?.[fontId] || null;
      } catch {
        st.fontObj = null;
      }
      st.fontMatrix = Array.isArray(st.fontObj?.fontMatrix) && st.fontObj.fontMatrix.length >= 4
        ? st.fontObj.fontMatrix
        : [0.001, 0, 0, 0.001, 0, 0];
    } else if (fn === OPS.nextLineShowText) {
      st.x = st.lineX;
      st.y = st.lineY += st.leading;
      processShowText(args[0]);
    } else if (fn === OPS.nextLineSetSpacingShowText) {
      st.wordSpacing = Number(args[0] || 0);
      st.charSpacing = Number(args[1] || 0);
      st.x = st.lineX;
      st.y = st.lineY += st.leading;
      processShowText(args[2]);
    } else if (fn === OPS.showText || fn === OPS.showSpacedText) {
      processShowText(args[0]);
    }
  }

  return runs;
}

function isLatinOrDigit(ch) {
  return /[A-Za-z0-9]/.test(ch || '');
}

/**
 * 将提取出的红色文字片段聚合成行与多行填表输入框，结合表格分隔线避免跨格合并，并自动匹配签字人 KV。
 */
export function clusterRedGlyphRunsToBoxes(runs, options = {}) {
  if (!Array.isArray(runs) || runs.length === 0) return [];
  const pageWidthMm = Number(options.pageWidthMm || 210);
  const pageHeightMm = Number(options.pageHeightMm || 297);
  const signerBindings = Array.isArray(options.signerBindings) ? options.signerBindings : [];
  const hasSignatureFn = typeof options.hasSignatureFn === 'function' ? options.hasSignatureFn : null;
  const hasHorizontalDivider = typeof options.hasHorizontalDivider === 'function' ? options.hasHorizontalDivider : null;
  const hasVerticalDivider = typeof options.hasVerticalDivider === 'function' ? options.hasVerticalDivider : null;
  const defaultKvFontId = String(options.defaultKvFontId || 'auto');
  const allowOverflow = options.allowOverflow !== false;

  const sorted = [...runs]
    .filter((r) => r && typeof r.text === 'string' && r.text.trim())
    .sort((a, b) => {
      const yTol = Math.min(a.fontSizeMm || 5, b.fontSizeMm || 5) * 0.35;
      if (Math.abs(a.baselineYMm - b.baselineYMm) <= yTol) {
        return a.xMm - b.xMm;
      }
      return a.baselineYMm - b.baselineYMm;
    });

  // Step A: 同行相邻合并（排除跨竖线表格线 & 明显制表空格）
  const lines = [];
  for (const run of sorted) {
    const prevLine = lines[lines.length - 1];
    let merged = false;
    if (prevLine) {
      const lastSeg = prevLine.runs[prevLine.runs.length - 1];
      const maxFs = Math.max(prevLine.fontSizeMm, run.fontSizeMm);
      const minFs = Math.min(prevLine.fontSizeMm, run.fontSizeMm);
      const avgFs = (prevLine.fontSizeMm + run.fontSizeMm) / 2;
      const sameBaseline = Math.abs(run.baselineYMm - prevLine.baselineYMm) <= maxFs * 0.45;
      const sameFontScale = maxFs / Math.max(0.5, minFs) <= 1.35;
      const gap = run.xMm - prevLine.rightMm;
      const closeEnough = gap >= -minFs * 0.45 && gap <= Math.max(avgFs * 1.15, 3.5);
      const blocked = closeEnough && sameBaseline && hasVerticalDivider ? hasVerticalDivider(lastSeg, run) : false;

      if (sameBaseline && sameFontScale && closeEnough && !blocked) {
        const lastChar = prevLine.text.slice(-1);
        const nextChar = run.text.slice(0, 1);
        const needSpace =
          gap > avgFs * 0.32 &&
          isLatinOrDigit(lastChar) &&
          isLatinOrDigit(nextChar) &&
          !prevLine.text.endsWith(' ') &&
          !run.text.startsWith(' ');
        prevLine.text += (needSpace ? ' ' : '') + run.text;
        prevLine.rightMm = Math.max(prevLine.rightMm, run.rightMm);
        prevLine.topMm = Math.min(prevLine.topMm, run.topMm);
        prevLine.bottomMm = Math.max(prevLine.bottomMm, run.bottomMm);
        prevLine.fontSizeMm = (prevLine.fontSizeMm * prevLine.runs.length + run.fontSizeMm) / (prevLine.runs.length + 1);
        prevLine.baselineYMm = (prevLine.baselineYMm * prevLine.runs.length + run.baselineYMm) / (prevLine.runs.length + 1);
        prevLine.runs.push(run);
        merged = true;
      }
    }
    if (!merged) {
      lines.push({
        text: run.text.trimStart(),
        xMm: run.xMm,
        rightMm: run.rightMm,
        baselineYMm: run.baselineYMm,
        topMm: run.topMm,
        bottomMm: run.bottomMm,
        fontSizeMm: run.fontSizeMm,
        runs: [run],
      });
    }
  }

  // Step B: 相邻行纵向合并为多行文本框（如连续手写审批意见；跨表格横线则切分）
  const blocks = [];
  for (const line of lines) {
    let targetBlock = null;
    for (let bi = blocks.length - 1; bi >= 0; bi--) {
      const blk = blocks[bi];
      const lastLine = blk.lines[blk.lines.length - 1];
      const dy = line.baselineYMm - lastLine.baselineYMm;
      const avgFs = (lastLine.fontSizeMm + line.fontSizeMm) / 2;
      if (dy > avgFs * 2.2) continue;

      const fontRatio = Math.max(lastLine.fontSizeMm, line.fontSizeMm) / Math.max(0.5, Math.min(lastLine.fontSizeMm, line.fontSizeMm));
      if (fontRatio > 1.25) continue;
      if (dy < avgFs * 0.85) continue;

      const leftAligned = Math.abs(line.xMm - blk.minXMm) <= Math.max(avgFs * 2.6, 12);
      const horizOverlap = Math.min(blk.maxRightMm, line.rightMm) - Math.max(blk.minXMm, line.xMm);
      if (!leftAligned || horizOverlap <= -avgFs * 0.5) continue;

      if (hasHorizontalDivider && hasHorizontalDivider(lastLine, line)) continue;
      targetBlock = blk;
      break;
    }

    if (targetBlock) {
      targetBlock.lines.push(line);
      targetBlock.minXMm = Math.min(targetBlock.minXMm, line.xMm);
      targetBlock.maxRightMm = Math.max(targetBlock.maxRightMm, line.rightMm);
      targetBlock.topMm = Math.min(targetBlock.topMm, line.topMm);
      targetBlock.bottomMm = Math.max(targetBlock.bottomMm, line.bottomMm);
    } else {
      blocks.push({
        lines: [line],
        minXMm: line.xMm,
        maxRightMm: line.rightMm,
        topMm: line.topMm,
        bottomMm: line.bottomMm,
      });
    }
  }

  // Step C: 转为兼容 typesetter.js 基线公式的画布组件，并执行 KV 签名自动匹配
  const signerKeys = new Set(signerBindings.map((b) => String(b?.key || '').trim()).filter(Boolean));
  const stamp = Date.now().toString(36).slice(-4);
  const pageIdx = Number(options.pageNumber || 1);

  return blocks.map((blk, idx) => {
    const first = blk.lines[0];
    const last = blk.lines[blk.lines.length - 1];
    const avgFs = blk.lines.reduce((s, l) => s + l.fontSizeMm, 0) / blk.lines.length;
    const fontSizeMm = round1(clamp(avgFs, 2.5, 28));
    const trimmed = blk.lines.map((l) => l.text.trim()).filter(Boolean).join('\n');

    let lineHeightMm;
    let heightMm;
    let yMm;

    if (blk.lines.length >= 2) {
      const avgDy = (last.baselineYMm - first.baselineYMm) / (blk.lines.length - 1);
      lineHeightMm = round1(Math.max(fontSizeMm * 1.05, avgDy));
      const topPadding = Math.max(0, (lineHeightMm - fontSizeMm) / 2);
      const glyphTopMm = first.baselineYMm - fontSizeMm * 0.86;
      yMm = round1(clamp(glyphTopMm - topPadding, 0, Math.max(0, pageHeightMm - fontSizeMm)));
      heightMm = round1(
        Math.max(lineHeightMm * blk.lines.length + topPadding * 2, last.bottomMm - yMm + 1.5)
      );
    } else {
      lineHeightMm = round1(fontSizeMm * 1.25);
      heightMm = round1(Math.max(lineHeightMm, fontSizeMm * 1.35));
      const topPadding = Math.max(0, (Math.min(lineHeightMm, heightMm) - fontSizeMm) / 2);
      const glyphTopMm = first.baselineYMm - fontSizeMm * 0.86;
      yMm = round1(clamp(glyphTopMm - topPadding, 0, Math.max(0, pageHeightMm - heightMm)));
    }

    const xMm = round1(clamp(blk.minXMm, 0, Math.max(0, pageWidthMm - fontSizeMm)));
    const compactShort = trimmed.length <= 2 && !trimmed.includes('\n');
    const extraW = compactShort
      ? (allowOverflow ? Math.max(fontSizeMm * 0.45, 1.8) : Math.max(fontSizeMm * 0.3, 1.2))
      : (allowOverflow ? Math.max(fontSizeMm * 1.0, 3.8) : Math.max(fontSizeMm * 0.8, 3));
    const rawW = blk.maxRightMm - blk.minXMm + extraW;
    const minW = compactShort ? Math.max(fontSizeMm * 1.05, 4.2) : Math.max(fontSizeMm * 1.5, 6);
    const widthMm = round1(clamp(rawW, minW, Math.max(minW, pageWidthMm - xMm)));

    const isSingleLine = blk.lines.length === 1;
    const singleTrim = isSingleLine ? trimmed.trim() : '';
    const kvAutoMatched =
      isSingleLine &&
      singleTrim &&
      (signerKeys.has(singleTrim) || Boolean(hasSignatureFn && hasSignatureFn(singleTrim)));

    return {
      id: `pdf_${stamp}_p${pageIdx}_${idx + 1}`,
      kind: kvAutoMatched ? 'signature' : 'text',
      name: `红字 #${idx + 1} · ${trimmed.replace(/\s+/g, ' ').slice(0, 10)}`,
      text: trimmed,
      xMm,
      yMm,
      widthMm,
      heightMm,
      fontSizeMm,
      charSpacingMm: round2(Math.max(0, fontSizeMm * 0.05)),
      lineHeightMm,
      align: 'left',
      wrap: blk.lines.length >= 2,
      firstLineIndent: false,
      autoPaginate: false,
      allowOverflow,
      fontId: kvAutoMatched ? 'auto' : defaultKvFontId || 'auto',
      visible: true,
      locked: false,
      pdfAutoMatchedKv: kvAutoMatched ? singleTrim : null,
    };
  });
}

function makeDividerCheckers(imageData, pxPerMmX, pxPerMmY) {
  if (!imageData) {
    return { hasHorizontalDivider: null, hasVerticalDivider: null };
  }
  const { data, width, height } = imageData;
  const isDarkInk = (px, py) => {
    if (px < 0 || py < 0 || px >= width || py >= height) return false;
    const off = (py * width + px) * 4;
    const a = data[off + 3];
    if (a < 80) return false;
    const r = data[off];
    const g = data[off + 1];
    const b = data[off + 2];
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;
    const redDom = r - Math.max(g, b);
    // 兼顾 Excel 细灰边框 (lum ≈ 160..190) 与纯黑表格线，排除浅灰底纹 (lum > 220)
    return lum < 195 && redDom < 28;
  };

  const hasHorizontalDivider = (lineA, lineB) => {
    const y0 = Math.max(0, Math.floor((lineA.baselineYMm - 0.15) * pxPerMmY));
    const y1 = Math.min(height - 1, Math.ceil((lineB.baselineYMm - lineB.fontSizeMm * 0.6) * pxPerMmY));
    if (y1 - y0 < 1) return false;
    const x0 = Math.max(0, Math.floor(Math.min(lineA.xMm, lineB.xMm) * pxPerMmX));
    const x1 = Math.min(width - 1, Math.ceil(Math.max(lineA.rightMm, lineB.rightMm) * pxPerMmX));
    const span = x1 - x0;
    if (span < 4) return false;
    for (let py = y0; py <= y1; py++) {
      let darkCount = 0;
      const step = Math.max(1, Math.floor(span / 40));
      let samples = 0;
      for (let px = x0; px <= x1; px += step) {
        samples++;
        if (isDarkInk(px, py)) darkCount++;
      }
      if (samples > 0 && darkCount / samples >= 0.55) return true;
    }
    return false;
  };

  const hasVerticalDivider = (runA, runB) => {
    const padX = Math.max(1, Math.round(0.45 * pxPerMmX));
    const padY = Math.max(1, Math.round(0.5 * pxPerMmY));
    const x0 = Math.max(0, Math.floor(runA.rightMm * pxPerMmX) - padX);
    const x1 = Math.min(width - 1, Math.ceil(runB.xMm * pxPerMmX) + padX);
    if (x1 - x0 < 1) return false;
    const y0 = Math.max(0, Math.floor(Math.min(runA.topMm, runB.topMm) * pxPerMmY) - padY);
    const y1 = Math.min(height - 1, Math.ceil(Math.max(runA.bottomMm, runB.bottomMm) * pxPerMmY) + padY);
    const span = y1 - y0;
    if (span < 4) return false;
    for (let px = x0; px <= x1; px++) {
      let darkCount = 0;
      const step = Math.max(1, Math.floor(span / 20));
      let samples = 0;
      for (let py = y0; py <= y1; py += step) {
        samples++;
        if (isDarkInk(px, py)) darkCount++;
      }
      if (samples > 0 && darkCount / samples >= 0.55) return true;
    }
    return false;
  };

  return { hasHorizontalDivider, hasVerticalDivider };
}

function isBgSampleRed(r, g, b) {
  return r - Math.max(g, b) >= 16 && r >= 75 && g <= r * 0.78 && b <= r * 0.78;
}

/**
 * 抹除渲染后 PDF 底图中红色文字区域的像素，仅保留黑色印刷框线和单元格底色，防止预览重影。
 */
export function eraseRedPixelsInRects(ctx, canvasW, canvasH, rectsPx, padPx = 2) {
  if (!ctx || !Array.isArray(rectsPx) || rectsPx.length === 0) return;
  const imgData = ctx.getImageData(0, 0, canvasW, canvasH);
  const { data } = imgData;
  const pad = Math.max(2, Number(padPx || 2));

  for (const rect of rectsPx) {
    const x0 = Math.max(0, Math.floor(rect.x0 - pad));
    const y0 = Math.max(0, Math.floor(rect.y0 - pad));
    const x1 = Math.min(canvasW - 1, Math.ceil(rect.x1 + pad));
    const y1 = Math.min(canvasH - 1, Math.ceil(rect.y1 + pad));

    // 从区域外框采样最亮/最多的非红、非黑背景像素
    const bgRs = [];
    const bgGs = [];
    const bgBs = [];
    const sampleBorder = (px, py) => {
      if (px < 0 || py < 0 || px >= canvasW || py >= canvasH) return;
      const off = (py * canvasW + px) * 4;
      const r = data[off];
      const g = data[off + 1];
      const b = data[off + 2];
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      if (lum > 185 && !isBgSampleRed(r, g, b)) {
        bgRs.push(r);
        bgGs.push(g);
        bgBs.push(b);
      }
    };
    for (let px = x0; px <= x1; px += 2) {
      sampleBorder(px, y0 - 1);
      sampleBorder(px, y1 + 1);
    }
    for (let py = y0; py <= y1; py += 2) {
      sampleBorder(x0 - 1, py);
      sampleBorder(x1 + 1, py);
    }
    const median = (arr, def) => {
      if (arr.length === 0) return def;
      arr.sort((a, b) => a - b);
      return arr[Math.floor(arr.length / 2)];
    };
    const bgR = median(bgRs, 255);
    const bgG = median(bgGs, 255);
    const bgB = median(bgBs, 255);

    for (let py = y0; py <= y1; py++) {
      for (let px = x0; px <= x1; px++) {
        const off = (py * canvasW + px) * 4;
        const r = data[off];
        const g = data[off + 1];
        const b = data[off + 2];
        if (isBgSampleRed(r, g, b)) {
          data[off] = bgR;
          data[off + 1] = bgG;
          data[off + 2] = bgB;
          data[off + 3] = 255;
        }
      }
    }
  }

  ctx.putImageData(imgData, 0, 0);
}

/**
 * 解析多页 PDF 表单文件，提取每页红色文字为可手写框，并生成去红字的每页对位底图。
 */
export async function parsePdfFormDocument(arrayBuffer, options = {}) {
  const {
    sensitivity = 'normal',
    eraseRedFromBg = true,
    allowOverflow = true,
    signerBindings = [],
    hasSignatureFn = null,
    defaultKvFontId = 'auto',
    renderScale = 3.0,
    onProgress = null,
  } = options;

  const { pdfjsLib, baseUrl } = await loadPdfJs();
  const loadingTask = pdfjsLib.getDocument({
    data: new Uint8Array(arrayBuffer),
    cMapUrl: `${baseUrl}/cmaps/`,
    cMapPacked: true,
    standardFontDataUrl: `${baseUrl}/standard_fonts/`,
  });
  const pdfDoc = await loadingTask.promise;
  const totalPages = pdfDoc.numPages;
  const parsedPages = [];

  for (let pNum = 1; pNum <= totalPages; pNum++) {
    onProgress?.(pNum, totalPages, 'rendering');
    const page = await pdfDoc.getPage(pNum);
    const viewportMm = page.getViewport({ scale: 25.4 / 72 });
    const baseVp = page.getViewport({ scale: 1 });
    const maxEdge = Math.max(baseVp.width, baseVp.height);
    const effScale = Math.min(renderScale, 3200 / Math.max(1, maxEdge));
    const renderVp = page.getViewport({ scale: Math.max(1, effScale) });

    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(renderVp.width));
    canvas.height = Math.max(1, Math.round(renderVp.height));
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    await page.render({ canvasContext: ctx, viewport: renderVp }).promise;
    const opList = await page.getOperatorList();

    const widthMm = round1(viewportMm.width);
    const heightMm = round1(viewportMm.height);
    const pxPerMmX = canvas.width / Math.max(1, widthMm);
    const pxPerMmY = canvas.height / Math.max(1, heightMm);

    const redRuns = extractRedGlyphRunsFromOperatorList(
      opList,
      viewportMm,
      page.commonObjs,
      pdfjsLib.OPS,
      sensitivity
    );

    const imgData = redRuns.length > 0 ? ctx.getImageData(0, 0, canvas.width, canvas.height) : null;
    const { hasHorizontalDivider, hasVerticalDivider } = makeDividerCheckers(imgData, pxPerMmX, pxPerMmY);

    const elements = clusterRedGlyphRunsToBoxes(redRuns, {
      pageNumber: pNum,
      pageWidthMm: widthMm,
      pageHeightMm: heightMm,
      signerBindings,
      hasSignatureFn,
      hasHorizontalDivider,
      hasVerticalDivider,
      defaultKvFontId,
      allowOverflow,
    });

    if (eraseRedFromBg && redRuns.length > 0) {
      const rectsPx = redRuns.map((run) => ({
        x0: run.xMm * pxPerMmX,
        y0: (run.baselineYMm - run.fontSizeMm * 0.92) * pxPerMmY,
        x1: run.rightMm * pxPerMmX,
        y1: (run.baselineYMm + run.fontSizeMm * 0.28) * pxPerMmY,
      }));
      const padPx = Math.max(2, Math.round(effScale * 1.1));
      eraseRedPixelsInRects(ctx, canvas.width, canvas.height, rectsPx, padPx);
    }

    // 使用打印级无损 PNG 保证 Excel/Word 细黑表格线直接打印时不虚边
    const bgDataUrl = canvas.toDataURL('image/png');

    const thumbCanvas = document.createElement('canvas');
    const thumbScale = Math.min(1, 220 / canvas.width);
    thumbCanvas.width = Math.max(40, Math.round(canvas.width * thumbScale));
    thumbCanvas.height = Math.max(40, Math.round(canvas.height * thumbScale));
    const tctx = thumbCanvas.getContext('2d');
    tctx.drawImage(canvas, 0, 0, thumbCanvas.width, thumbCanvas.height);
    const thumbDataUrl = thumbCanvas.toDataURL('image/jpeg', 0.78);

    const kvMatchedCount = elements.filter((el) => Boolean(el.pdfAutoMatchedKv)).length;
    parsedPages.push({
      pageNumber: pNum,
      widthMm,
      heightMm,
      elements,
      redFieldCount: elements.length,
      kvMatchedCount,
      bgDataUrl,
      thumbDataUrl,
      previewItems: elements.map((el) => ({
        text: el.text,
        autoKv: el.pdfAutoMatchedKv || null,
      })),
    });

    try {
      page.cleanup();
    } catch {
      // ignore cleanup error
    }
  }

  const first = parsedPages[0] || { widthMm: 210, heightMm: 297 };
  const paperMatch = matchPaperPreset(first.widthMm, first.heightMm);

  return {
    pageCount: totalPages,
    widthMm: first.widthMm,
    heightMm: first.heightMm,
    paperMatch,
    pages: parsedPages,
  };
}
