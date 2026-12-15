/**
 * 100% 离线单线骨架提取与标准笔顺贴合引擎（支持 TTF/OTF 汉字、西文及图片上传自动抽单线）。
 * 核心管线：
 * 1) `median_fit`：利用 `hanzi-writer-data` 标准单线笔顺做包围盒+斜度对齐，并沿 Chamfer 距离场贴合目标字体的墨迹中心，彻底消除交叉口断笔/乱拐。
 * 2) `extractStrokesFromBinary`：128×128 Zhang-Suen 细化 -> 端头短毛刺裁剪 -> 交叉点拓扑拆解与共线贯通 -> 弯钩裁剪 -> 运笔方向规范化 -> 标准笔顺/偏旁聚簇排序。
 */

const SKELETON_CACHE = new Map();
const GRID = 128;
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

export function rdpSimplify(points, epsilon) {
  if (!Array.isArray(points) || points.length <= 2) return points || [];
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

  while (changed && iter < 100) {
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

const NEIGHBORS_8 = [
  [1, 0],
  [1, 1],
  [0, 1],
  [-1, 1],
  [-1, 0],
  [-1, -1],
  [0, -1],
  [1, -1],
];

function getNeighbors(bin, w, h, x, y) {
  const res = [];
  for (const [dx, dy] of NEIGHBORS_8) {
    const nx = x + dx;
    const ny = y + dy;
    if (nx >= 0 && nx < w && ny >= 0 && ny < h && bin[ny * w + nx]) {
      res.push([nx, ny]);
    }
  }
  return res;
}

/**
 * 剪除细化后交叉口旁的短端头毛刺（顿笔鱼尾/小分叉）。
 */
function pruneSpurs(bin, w, h, maxLen = 5) {
  if (maxLen <= 0) return;
  for (let pass = 0; pass < 3; pass++) {
    let anyRemoved = false;
    const tips = [];
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        if (!bin[y * w + x]) continue;
        if (getNeighbors(bin, w, h, x, y).length === 1) {
          tips.push([x, y]);
        }
      }
    }

    for (const [tx, ty] of tips) {
      if (!bin[ty * w + tx]) continue;
      const chain = [];
      let cx = tx;
      let cy = ty;
      let px = -1;
      let py = -1;
      let hitJunction = false;

      while (chain.length <= maxLen) {
        const nbrs = getNeighbors(bin, w, h, cx, cy).filter(([nx, ny]) => nx !== px || ny !== py);
        const totalDeg = getNeighbors(bin, w, h, cx, cy).length;
        if (chain.length > 0 && totalDeg >= 3) {
          hitJunction = true;
          break;
        }
        chain.push([cx, cy]);
        if (nbrs.length !== 1) break;
        px = cx;
        py = cy;
        cx = nbrs[0][0];
        cy = nbrs[0][1];
      }

      if (hitJunction && chain.length > 0 && chain.length <= maxLen) {
        for (const [rx, ry] of chain) {
          bin[ry * w + rx] = 0;
        }
        anyRemoved = true;
      }
    }
    if (!anyRemoved) break;
  }
}

/**
 * 将细化骨架拆解为无分叉边与交叉点簇，然后在交叉点处按切线共线性合并贯通笔画。
 */
function decomposeAndMergeCollinear(bin, w, h) {
  const deg = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (bin[y * w + x]) {
        deg[y * w + x] = getNeighbors(bin, w, h, x, y).length;
      }
    }
  }

  // 聚类度 >= 3 的交叉像素点
  const jMap = new Int32Array(w * h).fill(-1);
  const junctions = [];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = y * w + x;
      if (deg[idx] < 3 || jMap[idx] !== -1) continue;
      const jId = junctions.length;
      const q = [[x, y]];
      jMap[idx] = jId;
      let sumX = 0;
      let sumY = 0;
      const pixels = [];
      while (q.length > 0) {
        const [cx, cy] = q.shift();
        sumX += cx;
        sumY += cy;
        pixels.push([cx, cy]);
        for (const [nx, ny] of getNeighbors(bin, w, h, cx, cy)) {
          const nIdx = ny * w + nx;
          if (deg[nIdx] >= 3 && jMap[nIdx] === -1) {
            jMap[nIdx] = jId;
            q.push([nx, ny]);
          }
        }
      }
      junctions.push({
        id: jId,
        x: sumX / pixels.length,
        y: sumY / pixels.length,
      });
    }
  }

  const visited = new Uint8Array(w * h);
  const edges = [];

  const traceEdge = (sx, sy, startJ) => {
    const pts = [];
    if (startJ >= 0) {
      pts.push({ x: junctions[startJ].x, y: junctions[startJ].y });
    }
    pts.push({ x: sx, y: sy });
    visited[sy * w + sx] = 1;

    let cx = sx;
    let cy = sy;
    let endJ = -1;

    while (true) {
      let nextNonJ = null;
      let hitJ = -1;
      for (const [nx, ny] of getNeighbors(bin, w, h, cx, cy)) {
        const nIdx = ny * w + nx;
        const nJ = jMap[nIdx];
        if (nJ >= 0) {
          if (pts.length > (startJ >= 0 ? 2 : 1) || nJ !== startJ) {
            hitJ = nJ;
          }
          continue;
        }
        if (!visited[nIdx]) {
          nextNonJ = [nx, ny];
          break;
        }
      }

      if (nextNonJ) {
        const [nx, ny] = nextNonJ;
        visited[ny * w + nx] = 1;
        pts.push({ x: nx, y: ny });
        cx = nx;
        cy = ny;
        continue;
      }

      if (hitJ >= 0) {
        endJ = hitJ;
        pts.push({ x: junctions[endJ].x, y: junctions[endJ].y });
      }
      break;
    }

    if (pts.length >= 2) {
      edges.push({ id: edges.length, pts, startJ, endJ, removed: false });
    }
  };

  // 1. 从每个交叉点簇向外发射追踪各条分支边
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = y * w + x;
      const jId = jMap[idx];
      if (jId < 0) continue;
      for (const [nx, ny] of getNeighbors(bin, w, h, x, y)) {
        const nIdx = ny * w + nx;
        if (jMap[nIdx] < 0 && !visited[nIdx]) {
          traceEdge(nx, ny, jId);
        }
      }
    }
  }

  // 2. 追踪无分叉的孤立笔画（从端点开始）
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = y * w + x;
      if (bin[idx] && jMap[idx] < 0 && !visited[idx] && deg[idx] === 1) {
        traceEdge(x, y, -1);
      }
    }
  }

  // 3. 追踪完全无交叉点的独立闭环（如 "口" / "O"）
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = y * w + x;
      if (bin[idx] && jMap[idx] < 0 && !visited[idx]) {
        traceEdge(x, y, -1);
        const lastEdge = edges[edges.length - 1];
        if (lastEdge && lastEdge.pts.length >= 4) {
          lastEdge.pts.push({ ...lastEdge.pts[0] });
          lastEdge.closed = true;
        }
      }
    }
  }

  // 4. 在每个交叉点按切线方向共线性（dot <= -0.55，即夹角 >= ~123°）贯通合并边
  const outTangent = (pts, fromStart) => {
    const k = Math.min(pts.length - 1, 5);
    const p0 = fromStart ? pts[0] : pts[pts.length - 1];
    const pk = fromStart ? pts[k] : pts[pts.length - 1 - k];
    const dx = pk.x - p0.x;
    const dy = pk.y - p0.y;
    const len = Math.hypot(dx, dy) || 1;
    return { x: dx / len, y: dy / len };
  };

  for (let jId = 0; jId < junctions.length; jId++) {
    const stubs = [];
    for (let ei = 0; ei < edges.length; ei++) {
      const e = edges[ei];
      if (e.removed) continue;
      if (e.startJ === jId) stubs.push({ ei, atStart: true, vec: outTangent(e.pts, true) });
      if (e.endJ === jId) stubs.push({ ei, atStart: false, vec: outTangent(e.pts, false) });
    }

    const candidates = [];
    for (let i = 0; i < stubs.length; i++) {
      for (let j = i + 1; j < stubs.length; j++) {
        if (stubs[i].ei === stubs[j].ei) continue;
        const dot = stubs[i].vec.x * stubs[j].vec.x + stubs[i].vec.y * stubs[j].vec.y;
        if (dot <= -0.55) {
          candidates.push({ i, j, dot });
        }
      }
    }
    candidates.sort((a, b) => a.dot - b.dot);

    const usedStub = new Set();
    for (const c of candidates) {
      if (usedStub.has(c.i) || usedStub.has(c.j)) continue;
      const sa = stubs[c.i];
      const sb = stubs[c.j];
      const ea = edges[sa.ei];
      const eb = edges[sb.ei];
      if (ea.removed || eb.removed || ea === eb) continue;

      usedStub.add(c.i);
      usedStub.add(c.j);

      // 让 ea 终点落在该交叉点，eb 起点从该交叉点出发
      const ptsA = sa.atStart ? [...ea.pts].reverse() : [...ea.pts];
      const newStartJ = sa.atStart ? ea.endJ : ea.startJ;
      const ptsB = sb.atStart ? [...eb.pts] : [...eb.pts].reverse();
      const newEndJ = sb.atStart ? eb.endJ : eb.startJ;

      const joined = ptsA.concat(ptsB.slice(1));
      ea.pts = joined;
      ea.startJ = newStartJ;
      ea.endJ = newEndJ;
      eb.removed = true;

      // 更新剩余尚未处理的 stub 中对 eb 另一端的引用
      for (let sIdx = 0; sIdx < stubs.length; sIdx++) {
        if (usedStub.has(sIdx)) continue;
        if (stubs[sIdx].ei === sb.ei) {
          stubs[sIdx].ei = ea.id;
          stubs[sIdx].atStart = false;
        }
      }
    }
  }

  return edges.filter((e) => !e.removed).map((e) => e.pts);
}

function cleanAndSimplifyStroke(rawPts, rdpEps = 1.6, minArcLen = 4) {
  if (!rawPts || rawPts.length < 2) return null;
  let pts = rdpSimplify(rawPts, rdpEps).map((p) => ({ x: p.x, y: p.y }));

  // 裁剪收笔或起笔处锐角短小勾尾（常见楷书顿笔伪分叉）
  for (let pass = 0; pass < 2 && pts.length >= 3; pass++) {
    const firstLen = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
    const nextLen = Math.hypot(pts[2].x - pts[1].x, pts[2].y - pts[1].y);
    if (firstLen < 5.5 && nextLen >= firstLen * 1.35) {
      const ux1 = (pts[1].x - pts[0].x) / (firstLen || 1);
      const uy1 = (pts[1].y - pts[0].y) / (firstLen || 1);
      const ux2 = (pts[2].x - pts[1].x) / (nextLen || 1);
      const uy2 = (pts[2].y - pts[1].y) / (nextLen || 1);
      if (ux1 * ux2 + uy1 * uy2 < 0.55) {
        pts = pts.slice(1);
      }
    }
    if (pts.length >= 3) {
      const n = pts.length;
      const lastLen = Math.hypot(pts[n - 1].x - pts[n - 2].x, pts[n - 1].y - pts[n - 2].y);
      const prevLen = Math.hypot(pts[n - 2].x - pts[n - 3].x, pts[n - 2].y - pts[n - 3].y);
      if (lastLen < 5.5 && prevLen >= lastLen * 1.35) {
        const ux1 = (pts[n - 2].x - pts[n - 3].x) / (prevLen || 1);
        const uy1 = (pts[n - 2].y - pts[n - 3].y) / (prevLen || 1);
        const ux2 = (pts[n - 1].x - pts[n - 2].x) / (lastLen || 1);
        const uy2 = (pts[n - 1].y - pts[n - 2].y) / (lastLen || 1);
        if (ux1 * ux2 + uy1 * uy2 < 0.55) {
          pts = pts.slice(0, -1);
        }
      }
    }
  }

  let arc = 0;
  for (let i = 1; i < pts.length; i++) {
    arc += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
  }
  if (arc < minArcLen || pts.length < 2) return null;
  return pts;
}

function normalizeStrokeDirection(pts) {
  if (!pts || pts.length < 2) return pts;
  const first = pts[0];
  const last = pts[pts.length - 1];
  const dx = last.x - first.x;
  const dy = last.y - first.y;

  // 闭合环优先左上角起点
  if (Math.hypot(dx, dy) < 3.5 && pts.length >= 4) {
    let bestIdx = 0;
    let bestScore = Infinity;
    for (let i = 0; i < pts.length - 1; i++) {
      const s = pts[i].y + pts[i].x * 0.7;
      if (s < bestScore) {
        bestScore = s;
        bestIdx = i;
      }
    }
    const base = pts.slice(0, -1);
    const rotated = base.slice(bestIdx).concat(base.slice(0, bestIdx));
    rotated.push({ ...rotated[0] });
    return rotated;
  }

  // 偏水平笔画：从左到右
  if (Math.abs(dx) >= Math.abs(dy) * 1.15) {
    return dx < 0 ? [...pts].reverse() : pts;
  }

  // 排除真实“提”笔（向右上挑 dx>0, dy<0 且斜率缓），其余自下而上笔画统一改为自上而下
  if (dy < -1.5) {
    const isGenuineTi = dx > 2 && -dy < dx * 0.85;
    if (!isGenuineTi) {
      return [...pts].reverse();
    }
  }
  return pts;
}

/**
 * 通用二值图单线抽线器（同时服务于 TTF 字体栅格骨架提取与上传图片自动抽单线）。
 */
export function extractStrokesFromBinary(bin, w, h, options = {}) {
  const work = new Uint8Array(bin);
  zhangSuenThin(work, w, h);
  pruneSpurs(work, w, h, options.spurLen ?? 5);

  const rawEdges = decomposeAndMergeCollinear(work, w, h);
  const cleaned = [];
  for (const edge of rawEdges) {
    const s = cleanAndSimplifyStroke(edge, options.rdpEps ?? 1.6, options.minStrokePx ?? 4);
    if (s) {
      cleaned.push(normalizeStrokeDirection(s));
    }
  }
  return cleaned;
}

// ---- 笔顺引导排序 & 离线偏旁聚类排序 ----

function resampleNormalizedStroke(pts, n = 6) {
  if (!pts || pts.length === 0) return [];
  if (pts.length === 1) return Array.from({ length: n }, () => ({ ...pts[0] }));
  const segLens = [0];
  let total = 0;
  for (let i = 1; i < pts.length; i++) {
    total += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
    segLens.push(total);
  }
  if (total < 1e-6) return Array.from({ length: n }, () => ({ ...pts[0] }));
  const out = [];
  for (let k = 0; k < n; k++) {
    const target = (total * k) / (n - 1);
    let idx = 0;
    while (idx < segLens.length - 2 && segLens[idx + 1] < target) idx++;
    const segLen = segLens[idx + 1] - segLens[idx] || 1;
    const t = (target - segLens[idx]) / segLen;
    out.push({
      x: pts[idx].x + (pts[idx + 1].x - pts[idx].x) * t,
      y: pts[idx].y + (pts[idx + 1].y - pts[idx].y) * t,
    });
  }
  return out;
}

function getStrokesBbox(strokes) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const s of strokes) {
    for (const p of s) {
      minX = Math.min(minX, p.x);
      minY = Math.min(minY, p.y);
      maxX = Math.max(maxX, p.x);
      maxY = Math.max(maxY, p.y);
    }
  }
  if (!Number.isFinite(minX)) return { minX: 0, minY: 0, maxX: 1, maxY: 1, w: 1, h: 1 };
  return {
    minX,
    minY,
    maxX,
    maxY,
    w: Math.max(0.05, maxX - minX),
    h: Math.max(0.05, maxY - minY),
  };
}

/**
 * 若有标准笔顺则按笔顺映射并校正起止方向；否则按空间偏旁连通分量从左上到右下书写。
 */
export function orderStrokes(normStrokes, referenceMedians = null) {
  if (!normStrokes || normStrokes.length <= 1) return normStrokes || [];

  if (referenceMedians?.strokes?.length > 0) {
    const srcBox = getStrokesBbox(normStrokes);
    const refBox = getStrokesBbox(referenceMedians.strokes);
    const mappedRefs = referenceMedians.strokes.map((rs) =>
      resampleNormalizedStroke(
        rs.map((p) => ({
          x: srcBox.minX + ((p.x - refBox.minX) / refBox.w) * srcBox.w,
          y: srcBox.minY + ((p.y - refBox.minY) / refBox.h) * srcBox.h,
        })),
        6
      )
    );

    const matched = normStrokes.map((s) => {
      const fwd = resampleNormalizedStroke(s, 6);
      const rev = [...fwd].reverse();
      let bestRef = 0;
      let bestCost = Infinity;
      let bestReverse = false;
      for (let ri = 0; ri < mappedRefs.length; ri++) {
        const refPts = mappedRefs[ri];
        let costF = 0;
        let costR = 0;
        for (let k = 0; k < 6; k++) {
          costF += Math.hypot(fwd[k].x - refPts[k].x, fwd[k].y - refPts[k].y);
          costR += Math.hypot(rev[k].x - refPts[k].x, rev[k].y - refPts[k].y);
        }
        if (costF < bestCost) {
          bestCost = costF;
          bestRef = ri;
          bestReverse = false;
        }
        if (costR < bestCost) {
          bestCost = costR;
          bestRef = ri;
          bestReverse = true;
        }
      }
      const oriented = bestReverse ? [...s].reverse() : s;
      const r0 = mappedRefs[bestRef][0];
      const p0 = oriented[0];
      const tie = Math.hypot(p0.x - r0.x, p0.y - r0.y);
      return { pts: oriented, refIdx: bestRef, tie };
    });

    matched.sort((a, b) => a.refIdx - b.refIdx || a.tie - b.tie);
    return matched.map((m) => m.pts);
  }

  // 离线偏旁聚类排序：空间邻近/交叉笔画归入同一部件，防止左右部件反复横跳
  const boxes = normStrokes.map((s) => getStrokesBbox([s]));
  const n = normStrokes.length;
  const compId = new Int32Array(n).fill(-1);
  const comps = [];
  const tol = 0.055;

  const overlaps = (a, b) =>
    a.minX - tol <= b.maxX &&
    a.maxX + tol >= b.minX &&
    a.minY - tol <= b.maxY &&
    a.maxY + tol >= b.minY;

  for (let i = 0; i < n; i++) {
    if (compId[i] !== -1) continue;
    const cid = comps.length;
    const members = [];
    const q = [i];
    compId[i] = cid;
    while (q.length > 0) {
      const cur = q.shift();
      members.push(cur);
      for (let j = 0; j < n; j++) {
        if (compId[j] === -1 && overlaps(boxes[cur], boxes[j])) {
          compId[j] = cid;
          q.push(j);
        }
      }
    }
    const cBox = getStrokesBbox(members.map((m) => normStrokes[m]));
    members.sort((a, b) => {
      const ka = boxes[a].minY * 0.72 + normStrokes[a][0].x * 0.45;
      const kb = boxes[b].minY * 0.72 + normStrokes[b][0].x * 0.45;
      return ka - kb;
    });
    comps.push({ box: cBox, members });
  }

  comps.sort((a, b) => {
    const keyA = a.box.minX * 0.65 + a.box.minY * 0.85;
    const keyB = b.box.minX * 0.65 + b.box.minY * 0.85;
    return keyA - keyB;
  });

  const out = [];
  for (const c of comps) {
    for (const m of c.members) {
      out.push(normStrokes[m]);
    }
  }
  return out;
}

// ---- Chamfer 距离场 + 标准笔顺贴合目标 TTF 墨迹 ----

function computeChamferInside(bin, w, h) {
  const INF = 1e6;
  const d = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) {
    d[i] = bin[i] ? INF : 0;
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (d[i] === 0) continue;
      let v = d[i];
      if (x > 0) v = Math.min(v, d[i - 1] + 1);
      if (y > 0) v = Math.min(v, d[i - w] + 1);
      if (x > 0 && y > 0) v = Math.min(v, d[i - w - 1] + 1.414);
      if (x < w - 1 && y > 0) v = Math.min(v, d[i - w + 1] + 1.414);
      d[i] = v;
    }
  }
  for (let y = h - 1; y >= 0; y--) {
    for (let x = w - 1; x >= 0; x--) {
      const i = y * w + x;
      if (d[i] === 0) continue;
      let v = d[i];
      if (x < w - 1) v = Math.min(v, d[i + 1] + 1);
      if (y < h - 1) v = Math.min(v, d[i + w] + 1);
      if (x < w - 1 && y < h - 1) v = Math.min(v, d[i + w + 1] + 1.414);
      if (x > 0 && y < h - 1) v = Math.min(v, d[i + w - 1] + 1.414);
      d[i] = v;
    }
  }
  return d;
}

function pointToSegmentDistSq(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-6) return (px - ax) * (px - ax) + (py - ay) * (py - ay);
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
  const qx = ax + t * dx;
  const qy = ay + t * dy;
  return (px - qx) * (px - qx) + (py - qy) * (py - qy);
}

/**
 * 将标准单线笔顺（hanzi-writer-data）贴合到目标 TTF 字体的实际墨迹上：
 * 保留目标字体的高低宽窄、倾斜风味，同时恒定保证 100% 正确的笔画数、不断笔与真笔顺。
 */
function fitMediansToTtfInk(bin, w, h, fontSize, xOrigin, yOrigin, medianGlyph) {
  if (!medianGlyph?.strokes?.length) return null;

  let inkMinX = w;
  let inkMinY = h;
  let inkMaxX = -1;
  let inkMaxY = -1;
  const inkSamples = [];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (!bin[y * w + x]) continue;
      if (x < inkMinX) inkMinX = x;
      if (y < inkMinY) inkMinY = y;
      if (x > inkMaxX) inkMaxX = x;
      if (y > inkMaxY) inkMaxY = y;
      if ((x + y) % 2 === 0) inkSamples.push([x, y]);
    }
  }
  if (inkSamples.length < 10) return null;

  const inkW = Math.max(8, inkMaxX - inkMinX);
  const inkH = Math.max(8, inkMaxY - inkMinY);

  // 估算目标手写体的微弱倾斜角
  const inkMidY = (inkMinY + inkMaxY) / 2;
  let topSumX = 0;
  let topCnt = 0;
  let botSumX = 0;
  let botCnt = 0;
  for (const [ix, iy] of inkSamples) {
    if (iy < inkMidY) {
      topSumX += ix;
      topCnt++;
    } else {
      botSumX += ix;
      botCnt++;
    }
  }
  let slant = 0;
  if (topCnt > 4 && botCnt > 4) {
    slant = ((topSumX / topCnt - botSumX / botCnt) / (inkH * 0.5)) * 0.45;
    slant = Math.max(-0.16, Math.min(0.16, slant));
  }

  const mBox = getStrokesBbox(medianGlyph.strokes);
  const distIn = computeChamferInside(bin, w, h);
  const distOut = computeChamferInside(
    bin.map((v) => (v ? 0 : 1)),
    w,
    h
  );

  const fittedPxStrokes = [];
  for (const ms of medianGlyph.strokes) {
    if (!ms || ms.length < 2) continue;
    const mapped = ms.map((p) => {
      const ny = (p.y - mBox.minY) / mBox.h;
      const nx = (p.x - mBox.minX) / mBox.w + (0.5 - ny) * slant;
      return {
        x: inkMinX + nx * inkW,
        y: inkMinY + ny * inkH,
      };
    });

    let totalLen = 0;
    for (let i = 1; i < mapped.length; i++) {
      totalLen += Math.hypot(mapped[i].x - mapped[i - 1].x, mapped[i].y - mapped[i - 1].y);
    }
    const sampleCount = Math.max(4, Math.min(9, Math.round(totalLen / 11) + 2));
    const ctrl = resampleNormalizedStroke(mapped, sampleCount);

    const snapped = ctrl.map((pt, idx) => {
      const isEnd = idx === 0 || idx === ctrl.length - 1;
      const prev = ctrl[Math.max(0, idx - 1)];
      const next = ctrl[Math.min(ctrl.length - 1, idx + 1)];
      const tdx = next.x - prev.x;
      const tdy = next.y - prev.y;
      const tLen = Math.hypot(tdx, tdy) || 1;
      const normX = -tdy / tLen;
      const normY = tdx / tLen;

      let bestX = pt.x;
      let bestY = pt.y;
      let bestScore = -1e9;
      const R = isEnd ? 6 : 7;

      if (isEnd) {
        for (let oy = -R; oy <= R; oy += 1) {
          for (let ox = -R; ox <= R; ox += 1) {
            const cx = Math.round(pt.x + ox);
            const cy = Math.round(pt.y + oy);
            if (cx < 0 || cx >= w || cy < 0 || cy >= h) continue;
            const d2 = ox * ox + oy * oy;
            if (d2 > R * R) continue;
            const id = cy * w + cx;
            const score = bin[id] ? distIn[id] * 1.4 - d2 * 0.08 : -distOut[id] * 2.0 - d2 * 0.1;
            if (score > bestScore) {
              bestScore = score;
              bestX = cx;
              bestY = cy;
            }
          }
        }
      } else {
        for (let s = -R; s <= R; s += 1) {
          const cx = Math.round(pt.x + normX * s);
          const cy = Math.round(pt.y + normY * s);
          if (cx < 0 || cx >= w || cy < 0 || cy >= h) continue;
          const id = cy * w + cx;
          const score = bin[id] ? distIn[id] * 1.5 - s * s * 0.07 : -distOut[id] * 2.0 - s * s * 0.08;
          if (score > bestScore) {
            bestScore = score;
            bestX = cx;
            bestY = cy;
          }
        }
      }

      const blend = isEnd ? 0.68 : 0.62;
      return {
        x: pt.x + (bestX - pt.x) * blend,
        y: pt.y + (bestY - pt.y) * blend,
      };
    });

    // 轻度拉普拉斯平滑：保持直线笔挺、消除像素台阶
    for (let it = 0; it < 2; it++) {
      for (let i = 1; i < snapped.length - 1; i++) {
        snapped[i].x = 0.22 * snapped[i - 1].x + 0.56 * snapped[i].x + 0.22 * snapped[i + 1].x;
        snapped[i].y = 0.22 * snapped[i - 1].y + 0.56 * snapped[i].y + 0.22 * snapped[i + 1].y;
      }
    }

    fittedPxStrokes.push(rdpSimplify(snapped, 0.85));
  }

  // 校验贴合墨迹覆盖率（过滤差异过大的狂草 TTF）
  let covered = 0;
  const maxDistSq = 7.0 * 7.0;
  for (const [ix, iy] of inkSamples) {
    let minD2 = Infinity;
    for (const s of fittedPxStrokes) {
      for (let i = 1; i < s.length; i++) {
        const d2 = pointToSegmentDistSq(ix, iy, s[i - 1].x, s[i - 1].y, s[i].x, s[i].y);
        if (d2 < minD2) minD2 = d2;
      }
    }
    if (minD2 <= maxDistSq) covered++;
  }
  const coverage = covered / inkSamples.length;
  if (coverage < 0.56) {
    return null;
  }

  return fittedPxStrokes.map((pts) =>
    pts.map((p) => ({
      x: (p.x - xOrigin) / fontSize,
      y: (p.y - yOrigin) / fontSize,
    }))
  );
}

/**
 * 提取单个字符的单线矢量字形：
 * - `mode === 'median_fit'`（默认）：优先用标准笔顺贴合 TTF 墨迹（恒定不断笔、无毛刺）；不匹配则回退骨架图提取+笔顺重排。
 * - `mode === 'skeleton_graph'`：纯拓扑骨架抽取（保留狂草连笔），配合交叉点共线与去钩刺。
 */
export function extractSkeletonGlyph(
  char,
  fontFamily = '"KaiTi", "STKaiti", "Kaiti SC", serif',
  options = {}
) {
  if (!char || char === ' ' || char === '\u3000') {
    return { width: char === '\u3000' ? 1.0 : 0.42, strokes: [] };
  }
  const mode = options.mode || 'median_fit';
  const refMedians = options.referenceMedians || null;
  const cacheKey = `${fontFamily}::${mode}::${refMedians ? 1 : 0}::${char}`;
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
  let inkMinX = GRID;
  let inkMaxX = -1;
  for (let y = 0; y < GRID; y++) {
    const row = y * GRID;
    for (let x = 0; x < GRID; x++) {
      const i = row + x;
      if (img[i * 4 + 3] > 96) {
        bin[i] = 1;
        hasPixels = true;
        if (x < inkMinX) inkMinX = x;
        if (x > inkMaxX) inkMaxX = x;
      }
    }
  }

  if (!hasPixels) {
    const empty = { width: 0.5, strokes: [] };
    SKELETON_CACHE.set(cacheKey, empty);
    return empty;
  }

  const rawAdvance = metrics.width / fontSize;
  const inkSpanNorm = inkMaxX >= inkMinX ? (inkMaxX - inkMinX + 1) / fontSize : 0;
  const advance = Math.max(
    0.32,
    Math.min(1.12, Math.max(rawAdvance, inkSpanNorm > 0 ? inkSpanNorm + 0.08 : 0))
  );
  const pad = (GRID - fontSize) / 2;
  const cp = char.codePointAt(0) || 0;
  let xOrigin = GRID / 2 - (advance * fontSize) / 2;
  if (cp < 0x3000 && inkMaxX >= inkMinX) {
    // ASCII 数字/英文/符号：按实际墨迹中心严格对齐到 [0 .. advance] 中央
    xOrigin = (inkMinX + inkMaxX) / 2 - (advance * fontSize) / 2;
  } else if (inkMaxX >= inkMinX) {
    // 中文及全角标点：保留标点原始偏左/偏右视觉特征，同时防止溢出 [0 .. advance]
    const minAllowed = inkMaxX - (advance - 0.03) * fontSize;
    const maxAllowed = inkMinX + 0.03 * fontSize;
    if (minAllowed <= maxAllowed) {
      if (xOrigin < minAllowed) xOrigin = minAllowed;
      if (xOrigin > maxAllowed) xOrigin = maxAllowed;
    }
  }

  if (mode === 'median_fit' && refMedians?.strokes?.length > 0) {
    const fitted = fitMediansToTtfInk(bin, GRID, GRID, fontSize, xOrigin, pad, refMedians);
    if (fitted && fitted.length > 0) {
      const res = { width: advance, strokes: fitted };
      SKELETON_CACHE.set(cacheKey, res);
      return res;
    }
  }

  const pxStrokes = extractStrokesFromBinary(bin, GRID, GRID, {
    spurLen: 5,
    rdpEps: 1.55,
    minStrokePx: 4.5,
  });

  const normStrokes = pxStrokes.map((pts) =>
    pts.map((p) => ({
      x: (p.x - xOrigin) / fontSize,
      y: (p.y - pad) / fontSize,
    }))
  );
  const ordered = orderStrokes(normStrokes, refMedians);
  const res = { width: advance, strokes: ordered };
  SKELETON_CACHE.set(cacheKey, res);
  return res;
}

// ---- 上传图片自动抽单线（支持自适应去阴影、反色、白边裁切、噪点过滤） ----

function computeOtsuThreshold(gray) {
  const hist = new Int32Array(256);
  for (let i = 0; i < gray.length; i++) hist[gray[i]]++;
  const total = gray.length;
  let sumAll = 0;
  for (let t = 0; t < 256; t++) sumAll += t * hist[t];

  let sumBg = 0;
  let wBg = 0;
  let maxVar = -1;
  let best = 128;

  for (let t = 0; t < 256; t++) {
    wBg += hist[t];
    if (wBg === 0) continue;
    const wFg = total - wBg;
    if (wFg === 0) break;
    sumBg += t * hist[t];
    const mBg = sumBg / wBg;
    const mFg = (sumAll - sumBg) / wFg;
    const between = wBg * wFg * (mBg - mFg) * (mBg - mFg);
    if (between > maxVar) {
      maxVar = between;
      best = t;
    }
  }
  return best;
}

function removeSmallBlobs(bin, w, h, minArea = 6) {
  if (minArea <= 1) return;
  const seen = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const startIdx = y * w + x;
      if (!bin[startIdx] || seen[startIdx]) continue;
      const q = [startIdx];
      seen[startIdx] = 1;
      const comp = [startIdx];
      while (q.length > 0) {
        const cur = q.shift();
        const cx = cur % w;
        const cy = (cur - cx) / w;
        for (const [dx, dy] of NEIGHBORS_8) {
          const nx = cx + dx;
          const ny = cy + dy;
          if (nx < 0 || nx >= w || ny < 0 || ny >= h) continue;
          const nIdx = ny * w + nx;
          if (bin[nIdx] && !seen[nIdx]) {
            seen[nIdx] = 1;
            q.push(nIdx);
            comp.push(nIdx);
          }
        }
      }
      if (comp.length < minArea) {
        for (const p of comp) bin[p] = 0;
      }
    }
  }
}

/**
 * 从上传的图片（白纸拍照、电子签名 PNG 等）自动提取单线笔画（归一化 y∈[0..1], x∈[0..aspectRatio]）。
 */
export function extractSingleLineFromImage(imgEl, options = {}) {
  const maxW = Math.max(80, Math.min(420, Number(options.maxWidth || 280)));
  const maxH = Math.max(60, Math.min(260, Number(options.maxHeight || 160)));
  const bias = Number(options.thresholdBias || 0);
  const adaptive = options.adaptive !== false;
  const invert = Boolean(options.invert);
  const minNoiseArea = Math.max(1, Number(options.minNoiseArea ?? 6));

  const natW = imgEl.naturalWidth || imgEl.width || 240;
  const natH = imgEl.naturalHeight || imgEl.height || 120;
  const scale = Math.min(maxW / natW, maxH / natH, 1.5);
  const w = Math.max(32, Math.round(natW * scale));
  const h = Math.max(32, Math.round(natH * scale));

  const cvs = document.createElement('canvas');
  cvs.width = w;
  cvs.height = h;
  const ctx = cvs.getContext('2d', { willReadFrequently: true });
  ctx.fillStyle = invert ? '#000000' : '#ffffff';
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(imgEl, 0, 0, w, h);

  const rgba = ctx.getImageData(0, 0, w, h).data;
  const gray = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) {
    const a = rgba[i * 4 + 3] / 255;
    const r = rgba[i * 4];
    const g = rgba[i * 4 + 1];
    const b = rgba[i * 4 + 2];
    const lum = Math.round(0.299 * r + 0.587 * g + 0.114 * b);
    const bgLum = invert ? 0 : 255;
    gray[i] = Math.round(lum * a + bgLum * (1 - a));
  }

  const bin = new Uint8Array(w * h);
  if (adaptive) {
    // 积分图自适应局部阈值，有效抑制手机拍照四角暗影
    const integ = new Int32Array((w + 1) * (h + 1));
    const stride = w + 1;
    for (let y = 1; y <= h; y++) {
      let rowSum = 0;
      for (let x = 1; x <= w; x++) {
        rowSum += gray[(y - 1) * w + (x - 1)];
        integ[y * stride + x] = integ[(y - 1) * stride + x] + rowSum;
      }
    }
    const rad = Math.max(8, Math.round(Math.min(w, h) * 0.11));
    const offset = 14 - bias;
    for (let y = 0; y < h; y++) {
      const y1 = Math.max(0, y - rad);
      const y2 = Math.min(h - 1, y + rad);
      for (let x = 0; x < w; x++) {
        const x1 = Math.max(0, x - rad);
        const x2 = Math.min(w - 1, x + rad);
        const area = (x2 - x1 + 1) * (y2 - y1 + 1);
        const sum =
          integ[(y2 + 1) * stride + (x2 + 1)] -
          integ[y1 * stride + (x2 + 1)] -
          integ[(y2 + 1) * stride + x1] +
          integ[y1 * stride + x1];
        const mean = sum / area;
        const val = gray[y * w + x];
        bin[y * w + x] = invert ? (val > mean + offset ? 1 : 0) : val < mean - offset ? 1 : 0;
      }
    }
  } else {
    const otsu = computeOtsuThreshold(gray) + bias;
    for (let i = 0; i < w * h; i++) {
      bin[i] = invert ? (gray[i] > otsu ? 1 : 0) : gray[i] < otsu ? 1 : 0;
    }
  }

  removeSmallBlobs(bin, w, h, minNoiseArea);

  const pxStrokes = extractStrokesFromBinary(bin, w, h, {
    spurLen: options.spurLen ?? 4,
    rdpEps: options.rdpEps ?? 1.05,
    minStrokePx: 4,
  });

  if (pxStrokes.length === 0) {
    return { strokes: [], aspectRatio: w / h, cropFrac: { fx: 0, fy: 0, fw: 1, fh: 1 } };
  }

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const s of pxStrokes) {
    for (const p of s) {
      minX = Math.min(minX, p.x);
      minY = Math.min(minY, p.y);
      maxX = Math.max(maxX, p.x);
      maxY = Math.max(maxY, p.y);
    }
  }

  const boxW = Math.max(6, maxX - minX);
  const boxH = Math.max(6, maxY - minY);
  const rawAspect = boxW / boxH;
  const aspectRatio = Math.max(0.5, Math.min(8.5, rawAspect));
  const unit = rawAspect > aspectRatio ? boxW / aspectRatio : boxH;
  const norm = pxStrokes.map((s) =>
    s.map((p) => ({
      x: Number(((p.x - minX) / unit).toFixed(4)),
      y: Number(((p.y - minY) / unit).toFixed(4)),
    }))
  );

  // 按书写习惯从左上到右下轻度排序
  const ordered = orderStrokes(
    norm.map((s) => s.map((p) => ({ x: p.x / aspectRatio, y: p.y })))
  ).map((s) => s.map((p) => ({ x: Number((p.x * aspectRatio).toFixed(4)), y: p.y })));

  return {
    strokes: ordered,
    aspectRatio: Number(aspectRatio.toFixed(3)),
    normHeight: Number((boxH / unit).toFixed(4)),
    cropFrac: {
      fx: minX / w,
      fy: minY / h,
      fw: boxW / w,
      fh: boxH / h,
    },
  };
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
