/**
 * 纯浏览器离线 .gfont（kvenjoy / 奎享雕刻单线笔顺字库）解析、SVG Font 导出与 Web Writer 运行时适配器。
 * 零外部依赖，完整保留原字库手写笔序、多变体与三次贝塞尔曲线。
 */

const ZIP_LOCAL_SIG = 0x04034b50;
const ZIP_CD_SIG = 0x02014b50;
const ZIP_EOCD_SIG = 0x06054b50;

export const CMD_MOVE = 0;
export const CMD_LINE = 1;
export const CMD_CUBIC = 2;

function toUint8Array(input) {
  if (input instanceof Uint8Array) return input;
  if (input instanceof ArrayBuffer) return new Uint8Array(input);
  if (ArrayBuffer.isView(input)) {
    return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  }
  throw new TypeError('不支持的二进制输入类型');
}

async function resolveBytes(input) {
  if (typeof Blob !== 'undefined' && input instanceof Blob) {
    return new Uint8Array(await input.arrayBuffer());
  }
  if (input && typeof input.arrayBuffer === 'function') {
    return new Uint8Array(await input.arrayBuffer());
  }
  return toUint8Array(input);
}

function findZipStart(bytes, expectedPos) {
  if (
    expectedPos + 4 <= bytes.length &&
    bytes[expectedPos] === 0x50 &&
    bytes[expectedPos + 1] === 0x4b &&
    bytes[expectedPos + 2] === 0x03 &&
    bytes[expectedPos + 3] === 0x04
  ) {
    return expectedPos;
  }
  for (let i = Math.max(0, expectedPos); i + 4 <= bytes.length; i++) {
    if (
      bytes[i] === 0x50 &&
      bytes[i + 1] === 0x4b &&
      bytes[i + 2] === 0x03 &&
      bytes[i + 3] === 0x04
    ) {
      return i;
    }
  }
  throw new Error('未在 .gfont 中检测到标准内嵌字库数据（该文件可能已加密或已损坏，仅支持未加密 .gfont）');
}

function parseZipDirectory(zipBytes) {
  const dv = new DataView(zipBytes.buffer, zipBytes.byteOffset, zipBytes.byteLength);
  const minEocdOffset = Math.max(0, zipBytes.length - 65557);
  let eocdPos = -1;

  for (let i = zipBytes.length - 22; i >= minEocdOffset; i--) {
    if (dv.getUint32(i, true) === ZIP_EOCD_SIG) {
      const commentLen = dv.getUint16(i + 20, true);
      if (i + 22 + commentLen === zipBytes.length) {
        eocdPos = i;
        break;
      }
    }
  }
  if (eocdPos < 0) {
    for (let i = zipBytes.length - 22; i >= minEocdOffset; i--) {
      if (dv.getUint32(i, true) === ZIP_EOCD_SIG) {
        eocdPos = i;
        break;
      }
    }
  }
  if (eocdPos < 0) {
    throw new Error('未在 .gfont 中检测到标准内嵌字库数据（内嵌 ZIP 目录结尾缺失）');
  }

  const totalEntries = dv.getUint16(eocdPos + 10, true);
  const cdSize = dv.getUint32(eocdPos + 12, true);
  const cdOffset = dv.getUint32(eocdPos + 16, true);
  if (cdOffset + cdSize > zipBytes.length) {
    throw new Error('无效的 .gfont 内嵌索引：中央目录越界');
  }

  const entries = [];
  const decoder = new TextDecoder('utf-8');
  let ptr = cdOffset;
  let count = 0;

  while (ptr + 46 <= cdOffset + cdSize && count < totalEntries) {
    if (dv.getUint32(ptr, true) !== ZIP_CD_SIG) {
      throw new Error('无效的 .gfont 内嵌索引：中央目录记录头异常');
    }
    const flags = dv.getUint16(ptr + 8, true);
    const method = dv.getUint16(ptr + 10, true);
    const compSize = dv.getUint32(ptr + 20, true);
    const uncompSize = dv.getUint32(ptr + 24, true);
    const nameLen = dv.getUint16(ptr + 28, true);
    const extraLen = dv.getUint16(ptr + 30, true);
    const commentLen = dv.getUint16(ptr + 32, true);
    const localHeaderOffset = dv.getUint32(ptr + 42, true);

    const nameBytes = zipBytes.subarray(ptr + 46, ptr + 46 + nameLen);
    const name = decoder.decode(nameBytes);
    ptr += 46 + nameLen + extraLen + commentLen;
    count++;

    if ((flags & 1) !== 0) {
      throw new Error(`检测到加密条目 "${name}"，暂不支持解析加密 .gfont 字库`);
    }
    if (localHeaderOffset + 30 > zipBytes.length || dv.getUint32(localHeaderOffset, true) !== ZIP_LOCAL_SIG) {
      throw new Error(`字形条目 "${name}" 的本地文件头损坏`);
    }

    const localNameLen = dv.getUint16(localHeaderOffset + 26, true);
    const localExtraLen = dv.getUint16(localHeaderOffset + 28, true);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const dataEnd = dataStart + compSize;
    if (dataEnd > zipBytes.length) {
      throw new Error(`字形条目 "${name}" 数据截断`);
    }

    // 跳过目录项或 0 字节空占位条目
    if (name.endsWith('/') || (uncompSize === 0 && compSize === 0)) {
      continue;
    }

    entries.push({
      name,
      method,
      uncompSize,
      payload: zipBytes.subarray(dataStart, dataEnd),
    });
  }

  return entries;
}

async function inflateDeflateRaw(payload, expectedLen) {
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('当前浏览器不支持 DecompressionStream("deflate-raw")，请升级至新版 Chrome / Edge / Safari');
  }
  const ds = new DecompressionStream('deflate-raw');
  const writer = ds.writable.getWriter();
  const reader = ds.readable.getReader();

  const writePromise = writer.write(payload).then(() => writer.close());
  const chunks = [];
  let total = 0;

  const readPromise = (async () => {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      chunks.push(value);
      total += value.byteLength;
    }
  })();

  await Promise.all([writePromise, readPromise]);

  if (chunks.length === 1) return chunks[0];
  const out = new Uint8Array(expectedLen > 0 ? Math.max(expectedLen, total) : total);
  let offset = 0;
  for (let i = 0; i < chunks.length; i++) {
    out.set(chunks[i], offset);
    offset += chunks[i].byteLength;
  }
  return offset === out.length ? out : out.subarray(0, offset);
}

async function decompressEntry(entry) {
  if (entry.method === 0) return entry.payload;
  if (entry.method === 8) return inflateDeflateRaw(entry.payload, entry.uncompSize);
  throw new Error(`字形 "${entry.name}" 使用了不支持的 ZIP 压缩算法 (${entry.method})`);
}

function parseGlyphEntry(raw, fallbackName) {
  if (raw.byteLength < 10) {
    throw new Error(`字形条目 "${fallbackName}" 数据过短 (${raw.byteLength} 字节)`);
  }
  const dv = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  const code = dv.getUint16(0, false);
  const variants = [];
  let p = 2;

  while (p < raw.byteLength) {
    if (p + 4 > raw.byteLength) {
      throw new Error(`字形 "${fallbackName}" (U+${code.toString(16)}) 坐标长度截断`);
    }
    const nFloats = dv.getUint32(p, false);
    p += 4;

    const floatBytes = nFloats * 4;
    if (p + floatBytes + 4 > raw.byteLength) {
      throw new Error(`字形 "${fallbackName}" (U+${code.toString(16)}) 坐标数据截断`);
    }

    const coords = new Float32Array(nFloats);
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;

    for (let i = 0; i < nFloats; i++) {
      const val = dv.getFloat32(p + i * 4, false);
      coords[i] = val;
      if ((i & 1) === 0) {
        if (val < minX) minX = val;
        if (val > maxX) maxX = val;
      } else {
        if (val < minY) minY = val;
        if (val > maxY) maxY = val;
      }
    }
    p += floatBytes;

    const nCmds = dv.getUint32(p, false);
    p += 4;
    if (p + nCmds > raw.byteLength) {
      throw new Error(`字形 "${fallbackName}" (U+${code.toString(16)}) 指令段截断`);
    }

    const cmds = raw.slice(p, p + nCmds);
    p += nCmds;

    let strokeCount = 0;
    let hasCubic = false;
    let ptIdx = 0;
    for (let i = 0; i < nCmds; i++) {
      const cmd = cmds[i];
      if (cmd === CMD_MOVE) {
        strokeCount++;
        ptIdx += 2;
      } else if (cmd === CMD_LINE) {
        ptIdx += 2;
      } else if (cmd === CMD_CUBIC) {
        hasCubic = true;
        ptIdx += 6;
      } else {
        throw new Error(`字形 "${fallbackName}" 含有未知路径指令 (${cmd})`);
      }
    }

    if (ptIdx !== nFloats) {
      throw new Error(
        `字形 "${fallbackName}" 指令与坐标不匹配：期望 ${ptIdx} 个浮点值，实际 ${nFloats}`
      );
    }

    if (nFloats === 0) {
      minX = 0;
      maxX = 0;
      minY = 0;
      maxY = 0;
    }

    variants.push({
      coords,
      cmds,
      strokeCount,
      hasCubic,
      pointCount: nFloats >> 1,
      bbox: { minX, maxX, minY, maxY },
    });
  }

  return { code, variants };
}

function median(arr) {
  if (!arr.length) return 0;
  const sorted = arr.slice().sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return (sorted.length & 1) === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) * 0.5;
}

/**
 * 解析离线 .gfont 二进制文件。
 */
export async function parseGfont(input, options = {}) {
  const { onProgress } = options;
  const bytes = await resolveBytes(input);
  if (bytes.byteLength < 12) {
    throw new Error('文件过小，不是有效的 .gfont 字库文件');
  }

  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const version = dv.getUint32(0, false);
  const headerLength = dv.getUint32(4, false);
  let pos = 8 + headerLength;
  if (pos + 4 > bytes.byteLength) {
    throw new Error('无效的 .gfont 头部长度（该文件可能已加密或已损坏）');
  }

  const plainCount = dv.getUint32(pos, false);
  pos += 4;
  for (let i = 0; i < plainCount; i++) {
    if (pos + 6 > bytes.byteLength) {
      throw new Error('无效的 .gfont 预览表记录（该文件可能已加密或已损坏）');
    }
    const nFloats = dv.getUint32(pos + 2, false);
    pos += 6 + nFloats * 4;
    if (pos + 4 > bytes.byteLength) {
      throw new Error('无效的 .gfont 预览指令长度（该文件可能已加密或已损坏）');
    }
    const nCmds = dv.getUint32(pos, false);
    pos += 4 + nCmds;
  }

  const zipStart = findZipStart(bytes, pos);
  const zipBytes = bytes.subarray(zipStart);
  const entries = parseZipDirectory(zipBytes);
  const total = entries.length;

  const glyphs = new Array(total);
  const batchSize = 64;
  let done = 0;

  if (typeof onProgress === 'function') {
    onProgress(0, total);
  }

  for (let start = 0; start < total; start += batchSize) {
    const end = Math.min(total, start + batchSize);
    const batch = new Array(end - start);
    for (let i = start; i < end; i++) {
      const entry = entries[i];
      batch[i - start] = decompressEntry(entry).then((raw) => parseGlyphEntry(raw, entry.name));
    }
    const resolved = await Promise.all(batch);
    for (let i = 0; i < resolved.length; i++) {
      glyphs[start + i] = resolved[i];
    }
    done = end;
    if (typeof onProgress === 'function') {
      onProgress(done, total);
    }
  }

  glyphs.sort((a, b) => a.code - b.code);

  const cjkHeights = [];
  const cjkMinYs = [];
  const cjkMaxYs = [];
  const allHeights = [];
  const allMinYs = [];
  const allMaxYs = [];

  let multiVariantGlyphs = 0;
  let cubicGlyphs = 0;
  let totalStrokes = 0;
  let cjkCount = 0;
  let asciiCount = 0;
  let gMinX = Infinity;
  let gMaxX = -Infinity;
  let gMinY = Infinity;
  let gMaxY = -Infinity;

  for (let i = 0; i < glyphs.length; i++) {
    const g = glyphs[i];
    if (g.variants.length > 1) multiVariantGlyphs++;
    const v0 = g.variants[0];
    if (!v0) continue;

    let glyphHasCubic = false;
    for (let k = 0; k < g.variants.length; k++) {
      if (g.variants[k].hasCubic) glyphHasCubic = true;
    }
    if (glyphHasCubic) cubicGlyphs++;
    totalStrokes += v0.strokeCount;

    if (v0.coords.length > 0) {
      const b = v0.bbox;
      if (b.minX < gMinX) gMinX = b.minX;
      if (b.maxX > gMaxX) gMaxX = b.maxX;
      if (b.minY < gMinY) gMinY = b.minY;
      if (b.maxY > gMaxY) gMaxY = b.maxY;

      const h = b.maxY - b.minY;
      if (h > 0) {
        allHeights.push(h);
        allMinYs.push(b.minY);
        allMaxYs.push(b.maxY);
        if (g.code >= 0x4e00 && g.code <= 0x9fff) {
          cjkHeights.push(h);
          cjkMinYs.push(b.minY);
          cjkMaxYs.push(b.maxY);
        }
      }
    }

    if (g.code >= 0x4e00 && g.code <= 0x9fff) cjkCount++;
    if (g.code >= 0x20 && g.code <= 0x7e) asciiCount++;
  }

  const useCjk = cjkHeights.length >= 20;
  const refHeight = median(useCjk ? cjkHeights : allHeights) || 100;
  const medianMinY = median(useCjk ? cjkMinYs : allMinYs);
  const medianMaxY = median(useCjk ? cjkMaxYs : allMaxYs);

  if (!Number.isFinite(gMinX)) {
    gMinX = gMaxX = gMinY = gMaxY = 0;
  }

  return {
    version,
    headerLength,
    plainCount,
    glyphs,
    metrics: {
      refHeight,
      medianMinY,
      medianMaxY,
    },
    stats: {
      totalGlyphs: glyphs.length,
      multiVariantGlyphs,
      cubicGlyphs,
      totalStrokes,
      cjkCount,
      asciiCount,
      globalBBox: { minX: gMinX, maxX: gMaxX, minY: gMinY, maxY: gMaxY },
    },
  };
}

export function isValidXmlChar(cp) {
  return (
    cp === 0x09 ||
    cp === 0x0a ||
    cp === 0x0d ||
    (cp >= 0x20 && cp <= 0xd7ff) ||
    (cp >= 0xe000 && cp <= 0xfffd) ||
    (cp >= 0x10000 && cp <= 0x10ffff)
  );
}

export function escapeXmlAttr(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function encodeXmlUnicodeAttr(cp) {
  if (cp === 0x26) return '&amp;';
  if (cp === 0x22) return '&quot;';
  if (cp === 0x27) return '&apos;';
  if (cp === 0x3c) return '&lt;';
  if (cp === 0x3e) return '&gt;';
  if (cp === 0x09) return '&#9;';
  if (cp === 0x0a) return '&#10;';
  if (cp === 0x0d) return '&#13;';
  return String.fromCodePoint(cp);
}

function formatNum(value, precision) {
  const factor = Math.pow(10, precision);
  const rounded = Math.round(value * factor) / factor;
  if (Object.is(rounded, -0) || rounded === 0) return '0';
  return String(rounded);
}

export function buildVariantPathD(variant, scale, offsetX, offsetY, flipY, precision) {
  const { coords, cmds } = variant;
  const parts = [];
  let p = 0;
  const ySign = flipY ? -1 : 1;

  for (let i = 0; i < cmds.length; i++) {
    const cmd = cmds[i];
    if (cmd === CMD_MOVE) {
      const x = formatNum(coords[p] * scale + offsetX, precision);
      const y = formatNum(coords[p + 1] * ySign * scale + offsetY, precision);
      parts.push(`M${x} ${y}`);
      p += 2;
    } else if (cmd === CMD_LINE) {
      const x = formatNum(coords[p] * scale + offsetX, precision);
      const y = formatNum(coords[p + 1] * ySign * scale + offsetY, precision);
      parts.push(`L${x} ${y}`);
      p += 2;
    } else if (cmd === CMD_CUBIC) {
      const x1 = formatNum(coords[p] * scale + offsetX, precision);
      const y1 = formatNum(coords[p + 1] * ySign * scale + offsetY, precision);
      const x2 = formatNum(coords[p + 2] * scale + offsetX, precision);
      const y2 = formatNum(coords[p + 3] * ySign * scale + offsetY, precision);
      const x3 = formatNum(coords[p + 4] * scale + offsetX, precision);
      const y3 = formatNum(coords[p + 5] * ySign * scale + offsetY, precision);
      parts.push(`C${x1} ${y1} ${x2} ${y2} ${x3} ${y3}`);
      p += 6;
    }
  }
  return parts.join('');
}

export function computeGlyphTransform(variant, metrics, options = {}) {
  const unitsPerEm = Number(options.unitsPerEm) || 1000;
  const spacingMode = options.spacingMode === 'centered' ? 'centered' : 'proportional';
  const sideBearing = options.sideBearing != null ? Number(options.sideBearing) : 60;
  const minAdvance = options.minAdvance != null ? Number(options.minAdvance) : 220;
  const scale = (unitsPerEm * 0.8) / (metrics.refHeight || 100);

  if (variant.coords.length === 0) {
    return {
      scale,
      offsetX: unitsPerEm * 0.5,
      advX: Math.round(unitsPerEm * 0.5),
    };
  }

  if (spacingMode === 'centered') {
    return {
      scale,
      offsetX: unitsPerEm * 0.5,
      advX: Math.round(unitsPerEm),
    };
  }

  const width = (variant.bbox.maxX - variant.bbox.minX) * scale;
  const offsetX = -variant.bbox.minX * scale + sideBearing;
  const advX = Math.max(minAdvance, Math.round(width + sideBearing * 2));
  return { scale, offsetX, advX };
}

/**
 * 导出标准单线 SVG Font (.svg) XML 文本。
 */
export function generateSvgFont(parsedFont, options = {}) {
  const unitsPerEm = Number(options.unitsPerEm) || 1000;
  const precision = options.precision != null ? Math.max(0, Math.min(4, Number(options.precision))) : 1;
  const variantIndex = Number(options.variantIndex) || 0;
  const fontFamily = options.fontFamily || 'GfontConverted';
  const fontId = (options.fontId || fontFamily).replace(/[^A-Za-z0-9_-]+/g, '_') || 'GfontConverted';
  const spacingMode = options.spacingMode === 'centered' ? 'centered' : 'proportional';
  const sideBearing = options.sideBearing != null ? Number(options.sideBearing) : 60;
  const minAdvance = options.minAdvance != null ? Number(options.minAdvance) : 220;

  const scale = (unitsPerEm * 0.8) / (parsedFont.metrics.refHeight || 100);
  const ascent = Math.round(
    Math.min(unitsPerEm * 0.9, Math.max(unitsPerEm * 0.75, -parsedFont.metrics.medianMinY * scale))
  );
  const descent = ascent - unitsPerEm;
  const spaceAdvance = Math.round(unitsPerEm * 0.5);

  const lines = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<svg xmlns="http://www.w3.org/2000/svg" version="1.1">',
    `  <metadata>Converted from .gfont (v${parsedFont.version}, ${parsedFont.glyphs.length} glyphs, single-line stroke order preserved)</metadata>`,
    '  <defs>',
    `    <font id="${escapeXmlAttr(fontId)}" horiz-adv-x="${unitsPerEm}">`,
    `      <font-face font-family="${escapeXmlAttr(fontFamily)}" units-per-em="${unitsPerEm}" ascent="${ascent}" descent="${descent}" alphabetic="0" />`,
    `      <missing-glyph horiz-adv-x="${spaceAdvance}" />`,
  ];

  let hasSpace = false;
  for (let i = 0; i < parsedFont.glyphs.length; i++) {
    if (parsedFont.glyphs[i].code === 0x20) {
      hasSpace = true;
      break;
    }
  }
  if (!hasSpace) {
    lines.push(`      <glyph unicode=" " glyph-name="space" horiz-adv-x="${spaceAdvance}" />`);
  }

  let glyphCount = 0;
  let skippedXmlCount = 0;

  for (let i = 0; i < parsedFont.glyphs.length; i++) {
    const glyph = parsedFont.glyphs[i];
    const cp = glyph.code;
    if (!isValidXmlChar(cp)) {
      skippedXmlCount++;
      continue;
    }

    const variant = glyph.variants[Math.min(variantIndex, glyph.variants.length - 1)];
    const tf = computeGlyphTransform(variant, parsedFont.metrics, {
      unitsPerEm,
      spacingMode,
      sideBearing,
      minAdvance,
    });
    const d = buildVariantPathD(variant, tf.scale, tf.offsetX, 0, true, precision);
    const unicodeAttr = encodeXmlUnicodeAttr(cp);
    const glyphName = `uni${cp.toString(16).toUpperCase().padStart(4, '0')}`;

    if (d) {
      lines.push(
        `      <glyph unicode="${unicodeAttr}" glyph-name="${glyphName}" horiz-adv-x="${tf.advX}" d="${d}" />`
      );
    } else {
      lines.push(`      <glyph unicode="${unicodeAttr}" glyph-name="${glyphName}" horiz-adv-x="${tf.advX}" />`);
    }
    glyphCount++;
  }

  lines.push('    </font>', '  </defs>', '</svg>');

  return {
    svg: lines.join('\n'),
    glyphCount,
    skippedXmlCount,
    scale,
    ascent,
    descent,
    unitsPerEm,
  };
}

export function splitVariantStrokes(variant, scale, offsetX, offsetY, precision) {
  const { coords, cmds } = variant;
  const strokes = [];
  let current = [];
  let startPt = null;
  let p = 0;

  for (let i = 0; i < cmds.length; i++) {
    const cmd = cmds[i];
    if (cmd === CMD_MOVE) {
      if (current.length) {
        strokes.push({ d: current.join(''), start: startPt });
      }
      const x = coords[p] * scale + offsetX;
      const y = coords[p + 1] * scale + offsetY;
      startPt = { x, y };
      current = [`M${formatNum(x, precision)} ${formatNum(y, precision)}`];
      p += 2;
    } else if (cmd === CMD_LINE) {
      const x = coords[p] * scale + offsetX;
      const y = coords[p + 1] * scale + offsetY;
      if (!current.length) {
        startPt = { x, y };
        current = [`M${formatNum(x, precision)} ${formatNum(y, precision)}`];
      } else {
        current.push(`L${formatNum(x, precision)} ${formatNum(y, precision)}`);
      }
      p += 2;
    } else if (cmd === CMD_CUBIC) {
      const x1 = coords[p] * scale + offsetX;
      const y1 = coords[p + 1] * scale + offsetY;
      const x2 = coords[p + 2] * scale + offsetX;
      const y2 = coords[p + 3] * scale + offsetY;
      const x3 = coords[p + 4] * scale + offsetX;
      const y3 = coords[p + 5] * scale + offsetY;
      if (!current.length) {
        startPt = { x: x1, y: y1 };
        current = [`M${formatNum(x1, precision)} ${formatNum(y1, precision)}`];
      }
      current.push(
        `C${formatNum(x1, precision)} ${formatNum(y1, precision)} ${formatNum(x2, precision)} ${formatNum(
          y2,
          precision
        )} ${formatNum(x3, precision)} ${formatNum(y3, precision)}`
      );
      p += 6;
    }
  }
  if (current.length) {
    strokes.push({ d: current.join(''), start: startPt });
  }
  return strokes;
}

export function layoutTextToSvg(parsedFont, text, options = {}) {
  const unitsPerEm = Number(options.unitsPerEm) || 1000;
  const precision = options.precision != null ? Math.max(0, Math.min(4, Number(options.precision))) : 1;
  const spacingMode = options.spacingMode === 'centered' ? 'centered' : 'proportional';
  const sideBearing = options.sideBearing != null ? Number(options.sideBearing) : 60;
  const minAdvance = options.minAdvance != null ? Number(options.minAdvance) : 220;
  const lineHeight = options.lineHeight != null ? Number(options.lineHeight) : unitsPerEm * 1.25;
  const padding = options.padding != null ? Number(options.padding) : unitsPerEm * 0.25;
  const strokeWidth = options.strokeWidth != null ? Number(options.strokeWidth) : 28;
  const variantIndex = Number(options.variantIndex) || 0;

  const glyphMap = new Map();
  for (let i = 0; i < parsedFont.glyphs.length; i++) {
    glyphMap.set(parsedFont.glyphs[i].code, parsedFont.glyphs[i]);
  }

  const scale = (unitsPerEm * 0.8) / (parsedFont.metrics.refHeight || 100);
  const ascent = Math.round(
    Math.min(unitsPerEm * 0.9, Math.max(unitsPerEm * 0.75, -parsedFont.metrics.medianMinY * scale))
  );

  const lines = String(text || '').split(/\r?\n/);
  const strokeItems = [];
  const missingChars = [];
  let maxLineWidth = unitsPerEm;

  for (let lineIdx = 0; lineIdx < lines.length; lineIdx++) {
    const lineStr = lines[lineIdx];
    let cursorX = padding;
    const baselineY = padding + ascent + lineIdx * lineHeight;

    for (const ch of lineStr) {
      const cp = ch.codePointAt(0);
      if (cp === 0x20 && !glyphMap.has(0x20)) {
        cursorX += unitsPerEm * 0.45;
        continue;
      }
      const glyph = glyphMap.get(cp);
      if (!glyph) {
        missingChars.push(ch);
        cursorX += unitsPerEm * 0.5;
        continue;
      }
      const variant = glyph.variants[Math.min(variantIndex, glyph.variants.length - 1)];
      const tf = computeGlyphTransform(variant, parsedFont.metrics, {
        unitsPerEm,
        spacingMode,
        sideBearing,
        minAdvance,
      });
      const strokes = splitVariantStrokes(
        variant,
        tf.scale,
        cursorX + tf.offsetX,
        baselineY,
        precision
      );
      for (let s = 0; s < strokes.length; s++) {
        strokeItems.push({
          d: strokes[s].d,
          start: strokes[s].start,
          charCode: cp,
          strokeIndex: s,
        });
      }
      cursorX += tf.advX;
    }
    if (cursorX + padding > maxLineWidth) {
      maxLineWidth = cursorX + padding;
    }
  }

  const totalHeight = Math.max(unitsPerEm + padding * 2, padding * 2 + lines.length * lineHeight);

  const svgLines = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${Math.round(maxLineWidth)} ${Math.round(totalHeight)}">`,
    `  <g fill="none" stroke="currentColor" stroke-width="${strokeWidth}" stroke-linecap="round" stroke-linejoin="round">`,
  ];
  for (let i = 0; i < strokeItems.length; i++) {
    svgLines.push(`    <path d="${strokeItems[i].d}" />`);
  }
  svgLines.push('  </g>', '</svg>');

  return {
    width: Math.round(maxLineWidth),
    height: Math.round(totalHeight),
    strokes: strokeItems,
    missingChars: Array.from(new Set(missingChars)),
    svg: svgLines.join('\n'),
  };
}

/**
 * 纯 JS De Casteljau 自适应三次贝塞尔曲线离散化（无 SVG DOM 开销，严格保留笔画方向）。
 */
export function tessellateCubic(x0, y0, x1, y1, x2, y2, x3, y3, outPts, tolSq = 0.000016, depth = 0) {
  const dx = x3 - x0;
  const dy = y3 - y0;
  const d2Sq = dx * dx + dy * dy;

  let errSq;
  if (d2Sq < 1e-10) {
    errSq = Math.max(
      (x1 - x0) * (x1 - x0) + (y1 - y0) * (y1 - y0),
      (x2 - x0) * (x2 - x0) + (y2 - y0) * (y2 - y0)
    );
  } else {
    const c1 = (x1 - x0) * dy - (y1 - y0) * dx;
    const c2 = (x2 - x0) * dy - (y2 - y0) * dx;
    errSq = Math.max((c1 * c1) / d2Sq, (c2 * c2) / d2Sq);
  }

  if (depth >= 6 || errSq <= tolSq) {
    outPts.push({ x: x3, y: y3 });
    return;
  }

  const x01 = (x0 + x1) * 0.5;
  const y01 = (y0 + y1) * 0.5;
  const x12 = (x1 + x2) * 0.5;
  const y12 = (y1 + y2) * 0.5;
  const x23 = (x2 + x3) * 0.5;
  const y23 = (y2 + y3) * 0.5;

  const x012 = (x01 + x12) * 0.5;
  const y012 = (y01 + y12) * 0.5;
  const x123 = (x12 + x23) * 0.5;
  const y123 = (y12 + y23) * 0.5;

  const x0123 = (x012 + x123) * 0.5;
  const y0123 = (y012 + y123) * 0.5;

  tessellateCubic(x0, y0, x01, y01, x012, y012, x0123, y0123, outPts, tolSq, depth + 1);
  tessellateCubic(x0123, y0123, x123, y123, x23, y23, x3, y3, outPts, tolSq, depth + 1);
}

/**
 * 为已解析的 .gfont 字库构建 Web Writer 归一化排版运行时：
 * - 按需将指定码点变体延迟转换为 [0..width] × [0..1] Y 向下单线笔画
 * - 支持多写法变体轮换（同字重复出现不呆板）
 * - 自动过滤并生成适合字库预览卡片的内联 SVG
 */
export function createGfontRuntime(parsedFont) {
  const byCode = new Map();
  for (let i = 0; i < parsedFont.glyphs.length; i++) {
    byCode.set(parsedFont.glyphs[i].code, parsedFont.glyphs[i]);
  }

  const refHeight = parsedFont.metrics.refHeight || 100;
  const scaleNorm = 0.8 / refHeight;
  const ascentNorm = Math.min(0.9, Math.max(0.75, -parsedFont.metrics.medianMinY * scaleNorm));
  // 兼容少数顶置坐标系 .gfont（所有 Y 均非负）
  const offsetYNorm =
    parsedFont.metrics.medianMinY >= 0 && parsedFont.metrics.medianMaxY * scaleNorm + ascentNorm > 1.05
      ? 0.08 - parsedFont.metrics.medianMinY * scaleNorm
      : ascentNorm;

  const sideNorm = 0.06;
  const minAdvNorm = 0.24;
  const variantCache = new Map();

  function finalizeStroke(stroke, strokesOut) {
    if (!stroke || stroke.length === 0) return;
    if (stroke.length === 1) {
      const pt = stroke[0];
      stroke.push({ x: pt.x + 0.006, y: pt.y + 0.004 });
    }
    strokesOut.push(stroke);
  }

  function convertVariant(glyph, vIdx) {
    const cacheKey = `${glyph.code}:${vIdx}`;
    if (variantCache.has(cacheKey)) {
      return variantCache.get(cacheKey);
    }

    const variant = glyph.variants[vIdx] || glyph.variants[0];
    if (!variant || variant.coords.length === 0) {
      const empty = { width: glyph.code === 0x3000 ? 1.0 : 0.42, strokes: [] };
      variantCache.set(cacheKey, empty);
      return empty;
    }

    const glyphSpanW = Math.max(0, (variant.bbox.maxX - variant.bbox.minX) * scaleNorm);
    const rawAdv = glyphSpanW + sideNorm * 2;
    const width = Math.max(minAdvNorm, Math.min(1.4, rawAdv));
    const offsetXNorm =
      rawAdv < minAdvNorm
        ? -variant.bbox.minX * scaleNorm + (width - glyphSpanW) * 0.5
        : -variant.bbox.minX * scaleNorm + sideNorm;

    const { coords, cmds } = variant;
    const strokes = [];
    let current = [];
    let p = 0;

    for (let i = 0; i < cmds.length; i++) {
      const cmd = cmds[i];
      if (cmd === CMD_MOVE) {
        finalizeStroke(current, strokes);
        const x = coords[p] * scaleNorm + offsetXNorm;
        const y = coords[p + 1] * scaleNorm + offsetYNorm;
        current = Number.isFinite(x) && Number.isFinite(y) ? [{ x, y }] : [];
        p += 2;
      } else if (cmd === CMD_LINE) {
        const x = coords[p] * scaleNorm + offsetXNorm;
        const y = coords[p + 1] * scaleNorm + offsetYNorm;
        if (Number.isFinite(x) && Number.isFinite(y)) {
          current.push({ x, y });
        }
        p += 2;
      } else if (cmd === CMD_CUBIC) {
        const x1 = coords[p] * scaleNorm + offsetXNorm;
        const y1 = coords[p + 1] * scaleNorm + offsetYNorm;
        const x2 = coords[p + 2] * scaleNorm + offsetXNorm;
        const y2 = coords[p + 3] * scaleNorm + offsetYNorm;
        const x3 = coords[p + 4] * scaleNorm + offsetXNorm;
        const y3 = coords[p + 5] * scaleNorm + offsetYNorm;
        p += 6;
        if (
          Number.isFinite(x1) &&
          Number.isFinite(y1) &&
          Number.isFinite(x2) &&
          Number.isFinite(y2) &&
          Number.isFinite(x3) &&
          Number.isFinite(y3)
        ) {
          if (current.length === 0) {
            current.push({ x: x1, y: y1 });
          }
          const prev = current[current.length - 1];
          tessellateCubic(prev.x, prev.y, x1, y1, x2, y2, x3, y3, current);
        }
      }
    }
    finalizeStroke(current, strokes);

    const out = { width, strokes };
    variantCache.set(cacheKey, out);
    return out;
  }

  function getVariant(char, occurrenceIndex = 0) {
    if (!char) return null;
    const cp = char.codePointAt(0);
    const glyph = byCode.get(cp);
    if (!glyph) return null;
    const vIdx =
      glyph.variants.length > 1 ? Math.abs(occurrenceIndex | 0) % glyph.variants.length : 0;
    return convertVariant(glyph, vIdx);
  }

  function getSampleText(preferredText = '') {
    const cleanPref = String(preferredText || '');
    for (const ch of cleanPref) {
      const cp = ch.codePointAt(0);
      if (cp !== 0x20 && byCode.has(cp)) {
        return cleanPref;
      }
    }
    const cjkChars = [];
    const fallbackChars = [];
    for (let i = 0; i < parsedFont.glyphs.length; i++) {
      const cp = parsedFont.glyphs[i].code;
      if (!isValidXmlChar(cp) || cp <= 0x20) continue;
      const ch = String.fromCodePoint(cp);
      if (cp >= 0x4e00 && cp <= 0x9fff) {
        cjkChars.push(ch);
        if (cjkChars.length >= 12) break;
      } else if (fallbackChars.length < 14) {
        fallbackChars.push(ch);
      }
    }
    return (cjkChars.length > 0 ? cjkChars : fallbackChars).join('');
  }

  return {
    isGfont: true,
    size: parsedFont.glyphs.length,
    has(char) {
      return Boolean(char && byCode.has(char.codePointAt(0)));
    },
    get(char) {
      return getVariant(char, 0);
    },
    getVariant,
    getParsed() {
      return parsedFont;
    },
    getSampleText,
    renderSampleSvg(text, opts = {}) {
      const usedText = getSampleText(text);
      const layout = layoutTextToSvg(parsedFont, usedText, {
        unitsPerEm: 1000,
        strokeWidth: 30,
        padding: 120,
        lineHeight: 1150,
        ...opts,
      });
      return {
        ...layout,
        strokeCount: layout.strokes.length,
        usedText,
        fallbackUsed: usedText !== String(text || ''),
      };
    },
  };
}
