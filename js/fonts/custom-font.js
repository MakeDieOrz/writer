/**
 * 自定义单线 JSON 字体与 SVG 矢量路径导入器。
 */

/**
 * 解析自定义单线 JSON 字体。
 * 支持格式：
 * 1) { "字": [[[x, y], ...], ...], ... }
 * 2) { glyphs: { "字": { width: 1.0, strokes: [[[x,y], ...]] } } }
 */
export function parseCustomJsonFont(jsonText) {
  const data = typeof jsonText === 'string' ? JSON.parse(jsonText) : jsonText;
  const rawGlyphs = data.glyphs && typeof data.glyphs === 'object' ? data.glyphs : data;
  const map = new Map();

  for (const [char, entry] of Object.entries(rawGlyphs)) {
    if (!char || char === 'meta') continue;
    const rawStrokes = Array.isArray(entry) ? entry : entry?.strokes;
    if (!Array.isArray(rawStrokes)) continue;

    // 检测坐标系规模（>2 认为是 100 或 1000 网格，自动归一化到 0..1）
    let maxCoord = 1;
    for (const s of rawStrokes) {
      for (const pt of s) {
        const x = Array.isArray(pt) ? pt[0] : pt.x;
        const y = Array.isArray(pt) ? pt[1] : pt.y;
        maxCoord = Math.max(maxCoord, Math.abs(x), Math.abs(y));
      }
    }
    const scale = maxCoord > 2 ? (maxCoord > 120 ? 1000 : 100) : 1;

    const strokes = rawStrokes
      .map((s) =>
        s.map((pt) => {
          const x = Array.isArray(pt) ? pt[0] : pt.x;
          const y = Array.isArray(pt) ? pt[1] : pt.y;
          return { x: x / scale, y: y / scale };
        })
      )
      .filter((s) => s.length >= 2);

    const width = typeof entry?.width === 'number' ? entry.width : 1.0;
    map.set(char, { width, strokes });
  }

  return map;
}

/**
 * 解析 SVG 文件为毫米级多段线笔画列表（利用浏览器原生 SVG DOM 的 getTotalLength + CTM 矩阵）。
 */
export function parseSvgToStrokes(svgText, targetWidthMm = 120, sampleStepMm = 0.6) {
  const parser = new DOMParser();
  const doc = parser.parseFromString(svgText, 'image/svg+xml');
  const svgEl = doc.querySelector('svg');
  if (!svgEl) {
    throw new Error('无效的 SVG 文件：未找到 <svg> 根节点');
  }

  // 挂载到不可见宿主中以启用 getTotalLength / getCTM 计算
  const host = document.createElement('div');
  host.style.cssText = 'position:fixed;left:-99999px;top:-99999px;width:0;height:0;overflow:hidden;visibility:hidden;';
  const clone = document.importNode(svgEl, true);
  host.appendChild(clone);
  document.body.appendChild(host);

  try {
    const geomSelector = 'path, line, polyline, polygon, rect, circle, ellipse';
    const elements = clone.querySelectorAll(geomSelector);
    const rootCtm = clone.getScreenCTM() || new DOMMatrix();
    const rootInv = rootCtm.inverse();

    const rawPolylines = [];
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;

    for (const el of elements) {
      if (typeof el.getTotalLength !== 'function') continue;
      const totalLen = el.getTotalLength();
      if (!Number.isFinite(totalLen) || totalLen <= 0.01) continue;

      const elCtm = el.getScreenCTM();
      const matrix = elCtm ? rootInv.multiply(elCtm) : new DOMMatrix();

      // 对于 path 中的 M 断笔，需要按子路径拆分；其余几何元素单段采样
      if (el.tagName.toLowerCase() === 'path') {
        const d = el.getAttribute('d') || '';
        const subPaths = splitSvgPathData(d);
        for (const subD of subPaths) {
          const tempPath = document.createElementNS('http://www.w3.org/2000/svg', 'path');
          tempPath.setAttribute('d', subD);
          clone.appendChild(tempPath);
          const subLen = tempPath.getTotalLength();
          if (subLen > 0.01) {
            const pts = sampleElementPoints(tempPath, subLen, matrix, 120, 0.35);
            if (pts.length >= 2) {
              rawPolylines.push(pts);
              for (const p of pts) {
                minX = Math.min(minX, p.x);
                minY = Math.min(minY, p.y);
                maxX = Math.max(maxX, p.x);
                maxY = Math.max(maxY, p.y);
              }
            }
          }
          tempPath.remove();
        }
      } else {
        const pts = sampleElementPoints(el, totalLen, matrix, 120, 0.35);
        if (pts.length >= 2) {
          rawPolylines.push(pts);
          for (const p of pts) {
            minX = Math.min(minX, p.x);
            minY = Math.min(minY, p.y);
            maxX = Math.max(maxX, p.x);
            maxY = Math.max(maxY, p.y);
          }
        }
      }
    }

    if (rawPolylines.length === 0) {
      throw new Error('SVG 中未提取到有效矢量路径');
    }

    const srcW = Math.max(1e-3, maxX - minX);
    const srcH = Math.max(1e-3, maxY - minY);
    const scale = targetWidthMm / srcW;
    const stepTol = Math.max(0.15, sampleStepMm / Math.max(scale, 0.01));

    const strokes = rawPolylines.map((pts, idx) => ({
      char: 'SVG',
      charIndex: idx,
      points: pts.map((p) => ({
        x: (p.x - minX) * scale,
        y: (p.y - minY) * scale,
      })),
    }));

    return {
      strokes,
      widthMm: srcW * scale,
      heightMm: srcH * scale,
      toleranceUsed: stepTol,
    };
  } finally {
    host.remove();
  }
}

function sampleElementPoints(el, totalLen, matrix, maxSamples = 240, approxStepPx = 1.5) {
  const count = Math.max(2, Math.min(maxSamples, Math.ceil(totalLen / approxStepPx)));
  const pts = [];
  for (let i = 0; i <= count; i++) {
    const dist = (totalLen * i) / count;
    const raw = el.getPointAtLength(dist);
    const transformed = new DOMPoint(raw.x, raw.y).matrixTransform(matrix);
    pts.push({ x: transformed.x, y: transformed.y });
  }
  return pts;
}

/**
 * 将含多个 M/m 命令的 SVG path d 拆分成独立子路径（保持每段起点为绝对坐标）。
 */
function splitSvgPathData(d) {
  const clean = String(d || '').trim();
  if (!clean) return [];
  // 如果只有一个 M 且在开头，直接返回
  const mMatches = [...clean.matchAll(/[Mm]/g)];
  if (mMatches.length <= 1) return [clean];

  // 简单拆分绝对 M 命令；对于含相对 m 的多子路径保留原 d 交给通用分段逻辑
  if (clean.includes('m')) {
    return [clean];
  }
  const parts = [];
  for (let i = 0; i < mMatches.length; i++) {
    const start = mMatches[i].index;
    const end = i + 1 < mMatches.length ? mMatches[i + 1].index : clean.length;
    const seg = clean.slice(start, end).trim();
    if (seg) parts.push(seg);
  }
  return parts;
}

/**
 * 解析标准单线 SVG 字体（<font><font-face .../><glyph unicode="..." d="..."/></font>）。
 * 将每个字形转为 0..1 归一化笔画列表（Map<char, { width, strokes }>）。
 */
export function parseSvgFont(svgText) {
  const parser = new DOMParser();
  const doc = parser.parseFromString(svgText, 'image/svg+xml');
  const fontEl = doc.querySelector('font');
  const glyphEls = Array.from(doc.querySelectorAll('glyph[unicode][d]'));
  if (!fontEl && glyphEls.length === 0) {
    throw new Error('SVG 字体中未找到带 unicode 与 d 属性的 <glyph> 节点');
  }

  const faceEl = doc.querySelector('font-face');
  const unitsPerEm = Math.max(100, Number(faceEl?.getAttribute('units-per-em') || 1000));
  const ascent = Number(faceEl?.getAttribute('ascent') ?? unitsPerEm * 0.85);
  const defaultAdvX = Number(fontEl?.getAttribute('horiz-adv-x') || unitsPerEm);

  const svgHost = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svgHost.setAttribute('width', '0');
  svgHost.setAttribute('height', '0');
  svgHost.style.cssText = 'position:fixed;left:-99999px;top:-99999px;overflow:hidden;visibility:hidden;';
  const pathEl = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  svgHost.appendChild(pathEl);
  document.body.appendChild(svgHost);

  const identity = new DOMMatrix();
  const map = new Map();

  try {
    for (const g of glyphEls) {
      const uni = g.getAttribute('unicode');
      const d = g.getAttribute('d');
      if (!uni || !d) continue;
      const ch = Array.from(uni)[0];
      if (!ch) continue;

      const advX = Number(g.getAttribute('horiz-adv-x') || defaultAdvX);
      const width = Math.max(0.25, Math.min(1.3, advX / unitsPerEm));
      const subPaths = splitSvgPathData(d);
      const strokes = [];

      for (const subD of subPaths) {
        pathEl.setAttribute('d', subD);
        let len = 0;
        try {
          len = pathEl.getTotalLength();
        } catch {
          len = 0;
        }
        if (!Number.isFinite(len) || len <= 0.01) continue;
        const pts = sampleElementPoints(pathEl, len, identity, 64, Math.max(12, unitsPerEm / 40));
        if (pts.length >= 2) {
          strokes.push(
            pts.map((p) => ({
              x: p.x / unitsPerEm,
              y: (ascent - p.y) / unitsPerEm,
            }))
          );
        }
      }

      if (strokes.length > 0 || ch === ' ') {
        map.set(ch, { width, strokes });
      }
    }
  } finally {
    svgHost.remove();
  }

  if (map.size === 0) {
    throw new Error('SVG 字体中未解析出有效的字形轮廓');
  }
  return map;
}
