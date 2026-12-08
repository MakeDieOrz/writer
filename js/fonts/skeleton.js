/**
 * 100% 离线系统字体单线骨架提取器。
 * 原理：Canvas 光栅化文字 -> 二值化 -> Zhang-Suen 细化算法提取 1px 中轴 -> 连通路径追踪 -> RDP 简化。
 */

const SKELETON_CACHE = new Map();
const GRID = 84;
let offscreenCanvas = null;
let offscreenCtx = null;

function getCtx() {
  if (!offscreenCanvas) {
    offscreenCanvas = document.createElement('canvas');
    offscreenCanvas.width = GRID;
    offscreenCanvas.height = GRID;
    offscreenCtx = offscreenCanvas.getContext('2d', { willReadFrequently: true });
  }
  return offscreenCtx;
}

function rdpSimplify(points, epsilon) {
  if (points.length <= 2) return points;
  const first = points[0];
  const last = points[points.length - 1];
  const dx = last.x - first.x;
  const dy = last.y - first.y;
  const lenSq = dx * dx + dy * dy;

  let maxDist = -1;
  let index = 0;
  for (let i = 1; i < points.length - 1; i++) {
    const p = points[i];
    let dist;
    if (lenSq === 0) {
      dist = Math.hypot(p.x - first.x, p.y - first.y);
    } else {
      const t = ((p.x - first.x) * dx + (p.y - first.y) * dy) / lenSq;
      const projX = first.x + t * dx;
      const projY = first.y + t * dy;
      dist = Math.hypot(p.x - projX, p.y - projY);
    }
    if (dist > maxDist) {
      maxDist = dist;
      index = i;
    }
  }
  if (maxDist > epsilon) {
    const left = rdpSimplify(points.slice(0, index + 1), epsilon);
    const right = rdpSimplify(points.slice(index), epsilon);
    return left.slice(0, -1).concat(right);
  }
  return [first, last];
}

function zhangSuenThin(bin, w, h) {
  const mark = new Uint8Array(w * h);
  let changed = true;
  let iter = 0;

  while (changed && iter < 80) {
    changed = false;
    iter++;
    for (let step = 0; step < 2; step++) {
      mark.fill(0);
      for (let y = 1; y < h - 1; y++) {
        const row = y * w;
        for (let x = 1; x < w - 1; x++) {
          const i = row + x;
          if (!bin[i]) continue;
          const p2 = bin[i - w];
          const p3 = bin[i - w + 1];
          const p4 = bin[i + 1];
          const p5 = bin[i + w + 1];
          const p6 = bin[i + w];
          const p7 = bin[i + w - 1];
          const p8 = bin[i - 1];
          const p9 = bin[i - w - 1];

          const B = p2 + p3 + p4 + p5 + p6 + p7 + p8 + p9;
          if (B < 2 || B > 6) continue;

          const A =
            (p2 === 0 && p3 === 1 ? 1 : 0) +
            (p3 === 0 && p4 === 1 ? 1 : 0) +
            (p4 === 0 && p5 === 1 ? 1 : 0) +
            (p5 === 0 && p6 === 1 ? 1 : 0) +
            (p6 === 0 && p7 === 1 ? 1 : 0) +
            (p7 === 0 && p8 === 1 ? 1 : 0) +
            (p8 === 0 && p9 === 1 ? 1 : 0) +
            (p9 === 0 && p2 === 1 ? 1 : 0);
          if (A !== 1) continue;

          if (step === 0) {
            if (p2 * p4 * p6 !== 0 || p4 * p6 * p8 !== 0) continue;
          } else {
            if (p2 * p4 * p8 !== 0 || p2 * p6 * p8 !== 0) continue;
          }
          mark[i] = 1;
        }
      }
      for (let i = 0; i < w * h; i++) {
        if (mark[i]) {
          bin[i] = 0;
          changed = true;
        }
      }
    }
  }
}

function traceSkeleton(bin, w, h) {
  const dirs = [
    [1, 0],
    [1, 1],
    [0, 1],
    [-1, 1],
    [-1, 0],
    [-1, -1],
    [0, -1],
    [1, -1],
  ];

  const degree = (x, y) => {
    let c = 0;
    for (const [dx, dy] of dirs) {
      const nx = x + dx;
      const ny = y + dy;
      if (nx >= 0 && nx < w && ny >= 0 && ny < h && bin[ny * w + nx]) c++;
    }
    return c;
  };

  const visited = new Uint8Array(w * h);
  const strokes = [];

  const traceFrom = (sx, sy) => {
    const pts = [{ x: sx, y: sy }];
    visited[sy * w + sx] = 1;
    let cx = sx;
    let cy = sy;
    let prevDx = 0;
    let prevDy = 0;

    while (true) {
      let best = null;
      let bestScore = -999;
      for (const [dx, dy] of dirs) {
        const nx = cx + dx;
        const ny = cy + dy;
        if (nx < 0 || nx >= w || ny < 0 || ny >= h) continue;
        const idx = ny * w + nx;
        if (!bin[idx] || visited[idx]) continue;
        // 优先延续当前方向，并略微偏好四邻域
        const dot = prevDx * dx + prevDy * dy;
        const orth = dx === 0 || dy === 0 ? 0.3 : 0;
        const score = dot + orth;
        if (score > bestScore) {
          bestScore = score;
          best = [nx, ny, dx, dy];
        }
      }
      if (!best) break;
      const [nx, ny, dx, dy] = best;
      visited[ny * w + nx] = 1;
      pts.push({ x: nx, y: ny });
      prevDx = dx;
      prevDy = dy;
      cx = nx;
      cy = ny;
    }
    return pts;
  };

  // 先从端点（度=1）开始追踪，保证主干笔画连续
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const idx = y * w + x;
      if (bin[idx] && !visited[idx] && degree(x, y) === 1) {
        const pts = traceFrom(x, y);
        if (pts.length >= 3) strokes.push(pts);
      }
    }
  }

  // 再处理闭环（如“口”、“日”或“o”）
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const idx = y * w + x;
      if (bin[idx] && !visited[idx]) {
        const pts = traceFrom(x, y);
        if (pts.length >= 3) {
          pts.push({ ...pts[0] });
          strokes.push(pts);
        }
      }
    }
  }

  return strokes;
}

export function extractSkeletonGlyph(char, fontFamily = '"KaiTi", "STKaiti", "Kaiti SC", serif') {
  if (!char || char === ' ' || char === '\u3000') {
    return { width: char === '\u3000' ? 1.0 : 0.42, strokes: [] };
  }
  const cacheKey = `${fontFamily}::${char}`;
  if (SKELETON_CACHE.has(cacheKey)) {
    return SKELETON_CACHE.get(cacheKey);
  }

  const ctx = getCtx();
  ctx.clearRect(0, 0, GRID, GRID);
  const fontSize = Math.round(GRID * 0.72);
  ctx.font = `400 ${fontSize}px ${fontFamily}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#000';
  ctx.fillText(char, GRID / 2, GRID / 2 + 2);

  const metrics = ctx.measureText(char);
  const img = ctx.getImageData(0, 0, GRID, GRID).data;
  const bin = new Uint8Array(GRID * GRID);
  let hasPixels = false;
  for (let i = 0; i < GRID * GRID; i++) {
    if (img[i * 4 + 3] > 96) {
      bin[i] = 1;
      hasPixels = true;
    }
  }

  if (!hasPixels) {
    const empty = { width: 0.5, strokes: [] };
    SKELETON_CACHE.set(cacheKey, empty);
    return empty;
  }

  zhangSuenThin(bin, GRID, GRID);
  const rawStrokes = traceSkeleton(bin, GRID, GRID);

  const pad = (GRID - fontSize) / 2;
  const normStrokes = rawStrokes.map((pts) =>
    rdpSimplify(pts, 0.95).map((p) => ({
      x: (p.x - pad) / fontSize,
      y: (p.y - pad) / fontSize,
    }))
  );

  const advance = Math.max(0.32, Math.min(1.08, metrics.width / fontSize));
  const res = { width: advance, strokes: normStrokes };
  SKELETON_CACHE.set(cacheKey, res);
  return res;
}

/**
 * SIL OFL 开源中文手写 / 书法 Web 字体与本地系统字体列表。
 */
export const WEB_HANDWRITING_FONTS = [
  {
    id: 'mashanzheng',
    label: '马善政毛笔楷书（开源手写）',
    family: '"Ma Shan Zheng", "KaiTi", "STKaiti", serif',
  },
  {
    id: 'longcang',
    label: '龙藏行书（开源硬笔行书）',
    family: '"Long Cang", "STKaiti", "KaiTi", cursive',
  },
  {
    id: 'liujianmaocao',
    label: '刘建毛草（开源行草）',
    family: '"Liu Jian Mao Cao", "STXingkai", cursive',
  },
  {
    id: 'zcoolxiaowei',
    label: '站酷小薇体（开源细楷）',
    family: '"ZCOOL XiaoWei", "Songti SC", serif',
  },
  {
    id: 'sys_kaiti',
    label: '系统楷体（100% 离线）',
    family: '"KaiTi", "STKaiti", "Kaiti SC", serif',
  },
  {
    id: 'sys_xingkai',
    label: '系统行楷（100% 离线）',
    family: '"STXingkai", "Xingkai SC", "KaiTi", cursive',
  },
];

/**
 * 在离线 Canvas 光栅化前等待 Web Font 字体族加载完成（最多等 2.5 秒）。
 */
export async function ensureFontLoaded(fontFamily, sampleText = '永') {
  if (typeof document === 'undefined' || !document.fonts?.load) return;
  try {
    const sample = (sampleText || '永').slice(0, 16);
    await Promise.race([
      document.fonts.load(`400 48px ${fontFamily}`, sample),
      new Promise((resolve) => setTimeout(resolve, 2500)),
    ]);
  } catch {
    // 字体加载失败则静默回退到系统字体
  }
}

export function clearSkeletonCache(fontFamily) {
  if (!fontFamily) {
    SKELETON_CACHE.clear();
    return;
  }
  const prefix = `${fontFamily}::`;
  for (const key of SKELETON_CACHE.keys()) {
    if (key.startsWith(prefix)) {
      SKELETON_CACHE.delete(key);
    }
  }
}

