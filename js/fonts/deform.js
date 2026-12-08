/**
 * 仿手写平滑与薄板样条 (TPS) 局部形变引擎（参考 ChiXie CharacterDeformationUtil）。
 * 所有坐标均工作在归一化字框 [0..1] 空间内，确保最终输出全部为有限数值。
 */

/**
 * 向心 Catmull-Rom 样条插值平滑（alpha = 0.5），消除刚性折线尖角。
 * 保持首尾端点严格不变；极短线段自动跳过细分以控制 G-code 行数。
 */
export function smoothStrokeCatmullRom(points, segmentsPerSpan = 3) {
  if (!Array.isArray(points) || points.length <= 2) {
    return points ? points.map((p) => ({ x: p.x, y: p.y })) : [];
  }

  const pts = points;
  const n = pts.length;
  // 构造首尾虚拟延伸点
  const ext = [
    { x: 2 * pts[0].x - pts[1].x, y: 2 * pts[0].y - pts[1].y },
    ...pts,
    { x: 2 * pts[n - 1].x - pts[n - 2].x, y: 2 * pts[n - 1].y - pts[n - 2].y },
  ];

  const out = [{ x: pts[0].x, y: pts[0].y }];
  const alpha = 0.5;

  const knotDist = (a, b) => {
    const d = Math.hypot(b.x - a.x, b.y - a.y);
    return Math.max(1e-4, Math.pow(d, alpha));
  };

  for (let i = 1; i < ext.length - 2; i++) {
    const p0 = ext[i - 1];
    const p1 = ext[i];
    const p2 = ext[i + 1];
    const p3 = ext[i + 2];

    const spanLen = Math.hypot(p2.x - p1.x, p2.y - p1.y);
    // 跳过极短线段及已近共线的直线段，避免过度细分造成减速和波浪感
    const dx1 = p2.x - p1.x;
    const dy1 = p2.y - p1.y;
    const dx0 = p1.x - p0.x;
    const dy0 = p1.y - p0.y;
    const dx2 = p3.x - p2.x;
    const dy2 = p3.y - p2.y;
    const l1 = Math.hypot(dx1, dy1) || 1;
    const l0 = Math.hypot(dx0, dy0) || 1;
    const l2 = Math.hypot(dx2, dy2) || 1;
    const sinIn = Math.abs(dx0 * dy1 - dy0 * dx1) / (l0 * l1);
    const sinOut = Math.abs(dx1 * dy2 - dy1 * dx2) / (l1 * l2);

    if (spanLen < 0.04 || (sinIn < 0.045 && sinOut < 0.045)) {
      out.push({ x: p2.x, y: p2.y });
      continue;
    }

    const t0 = 0;
    const t1 = t0 + knotDist(p0, p1);
    const t2 = t1 + knotDist(p1, p2);
    const t3 = t2 + knotDist(p2, p3);

    const steps = spanLen < 0.09 ? 2 : segmentsPerSpan;
    for (let s = 1; s < steps; s++) {
      const t = t1 + ((t2 - t1) * s) / steps;
      const a1x = ((t1 - t) / (t1 - t0)) * p0.x + ((t - t0) / (t1 - t0)) * p1.x;
      const a1y = ((t1 - t) / (t1 - t0)) * p0.y + ((t - t0) / (t1 - t0)) * p1.y;
      const a2x = ((t2 - t) / (t2 - t1)) * p1.x + ((t - t1) / (t2 - t1)) * p2.x;
      const a2y = ((t2 - t) / (t2 - t1)) * p1.y + ((t - t1) / (t2 - t1)) * p2.y;
      const a3x = ((t3 - t) / (t3 - t2)) * p2.x + ((t - t2) / (t3 - t2)) * p3.x;
      const a3y = ((t3 - t) / (t3 - t2)) * p2.y + ((t - t2) / (t3 - t2)) * p3.y;

      const b1x = ((t2 - t) / (t2 - t0)) * a1x + ((t - t0) / (t2 - t0)) * a2x;
      const b1y = ((t2 - t) / (t2 - t0)) * a1y + ((t - t0) / (t2 - t0)) * a2y;
      const b2x = ((t3 - t) / (t3 - t1)) * a2x + ((t - t1) / (t3 - t1)) * a3x;
      const b2y = ((t3 - t) / (t3 - t1)) * a2y + ((t - t1) / (t3 - t1)) * a3y;

      const cx = ((t2 - t) / (t2 - t1)) * b1x + ((t - t1) / (t2 - t1)) * b2x;
      const cy = ((t2 - t) / (t2 - t1)) * b1y + ((t - t1) / (t2 - t1)) * b2y;
      if (Number.isFinite(cx) && Number.isFinite(cy)) {
        out.push({ x: cx, y: cy });
      }
    }
    out.push({ x: p2.x, y: p2.y });
  }

  return out;
}

/**
 * 字符级 + 逐笔画基础微变（宽高缩放、微旋转、笔画位移）。
 */
export function applyBaseDeformation(strokes, strength, rng = Math.random) {
  if (!strokes || strokes.length === 0 || strength <= 0) return strokes;
  const s = Math.max(0, Math.min(1.5, strength));
  const randRange = (half) => (rng() * 2 - 1) * half * s;

  const hScale = 1 + randRange(0.04);
  const vScale = 1 + randRange(0.04);
  const charRot = (randRange(2.5) * Math.PI) / 180;
  const cosC = Math.cos(charRot);
  const sinC = Math.sin(charRot);

  return strokes.map((pts) => {
    if (!pts || pts.length < 2) return pts;
    const sHScale = 1 + randRange(0.06);
    const sVScale = 1 + randRange(0.06);
    const sRot = (randRange(2.2) * Math.PI) / 180;
    const cosS = Math.cos(sRot);
    const sinS = Math.sin(sRot);
    const offX = randRange(0.035);
    const offY = randRange(0.035);

    // 计算当前笔画中心
    let sx = 0;
    let sy = 0;
    for (const p of pts) {
      sx += p.x;
      sy += p.y;
    }
    const scx = sx / pts.length;
    const scy = sy / pts.length;

    return pts.map((p) => {
      // 1. 笔画局部缩放旋转平移
      const lx = (p.x - scx) * sHScale;
      const ly = (p.y - scy) * sVScale;
      const bx = scx + lx * cosS - ly * sinS + offX;
      const by = scy + lx * sinS + ly * cosS + offY;

      // 2. 整字缩放旋转 (以 0.5, 0.5 为中心)
      const cx = (bx - 0.5) * hScale;
      const cy = (by - 0.5) * vScale;
      return {
        x: 0.5 + cx * cosC - cy * sinC,
        y: 0.5 + cx * sinC + cy * cosC,
      };
    });
  });
}

function solveLinearSystem(A, b) {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);

  for (let col = 0; col < n; col++) {
    let pivotRow = col;
    let maxVal = Math.abs(M[col][col]);
    for (let r = col + 1; r < n; r++) {
      const v = Math.abs(M[r][col]);
      if (v > maxVal) {
        maxVal = v;
        pivotRow = r;
      }
    }
    if (maxVal < 1e-10) return null;
    if (pivotRow !== col) {
      const tmp = M[col];
      M[col] = M[pivotRow];
      M[pivotRow] = tmp;
    }

    const pivot = M[col][col];
    for (let j = col; j <= n; j++) {
      M[col][j] /= pivot;
    }
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const factor = M[r][col];
      if (Math.abs(factor) < 1e-12) continue;
      for (let j = col; j <= n; j++) {
        M[r][j] -= factor * M[col][j];
      }
    }
  }

  return M.map((row) => row[n]);
}

function tpsKernel(dx, dy) {
  const r2 = dx * dx + dy * dy;
  if (r2 < 1e-12) return 0;
  return r2 * Math.log(r2);
}

/**
 * 2D 薄板样条 (Thin-Plate Spline) 局部形变（3x3 内控制点 + 4 角点固定）。
 */
export function applyTpsDeformation(strokes, tpsStrength, rng = Math.random) {
  if (!strokes || strokes.length === 0 || tpsStrength <= 0) return strokes;
  const strength = Math.max(0, Math.min(1.5, tpsStrength));

  // 4 个角点固定 + 9 个内部控制点
  const srcPts = [
    [0.0, 0.0],
    [1.0, 0.0],
    [0.0, 1.0],
    [1.0, 1.0],
  ];
  const dstPts = [
    [0.0, 0.0],
    [1.0, 0.0],
    [0.0, 1.0],
    [1.0, 1.0],
  ];

  const coords = [0.1, 0.5, 0.9];
  for (let iy = 0; iy < 3; iy++) {
    for (let ix = 0; ix < 3; ix++) {
      const px = coords[ix];
      const py = coords[iy];
      srcPts.push([px, py]);
      const isCorner = (ix === 0 || ix === 2) && (iy === 0 || iy === 2);
      const isCenter = ix === 1 && iy === 1;
      const wave = (isCenter ? 0.085 : isCorner ? 0.045 : 0.065) * strength;
      dstPts.push([
        px + (rng() * 2 - 1) * wave,
        py + (rng() * 2 - 1) * wave,
      ]);
    }
  }

  const m = srcPts.length; // 13
  const dim = m + 3; // 16
  const L = Array.from({ length: dim }, () => new Array(dim).fill(0));
  const rhsX = new Array(dim).fill(0);
  const rhsY = new Array(dim).fill(0);
  const lambda = 1e-4;

  for (let i = 0; i < m; i++) {
    for (let j = 0; j < m; j++) {
      if (i === j) {
        L[i][j] = lambda;
      } else {
        L[i][j] = tpsKernel(srcPts[i][0] - srcPts[j][0], srcPts[i][1] - srcPts[j][1]);
      }
    }
    L[i][m] = 1;
    L[i][m + 1] = srcPts[i][0];
    L[i][m + 2] = srcPts[i][1];

    L[m][i] = 1;
    L[m + 1][i] = srcPts[i][0];
    L[m + 2][i] = srcPts[i][1];

    rhsX[i] = dstPts[i][0];
    rhsY[i] = dstPts[i][1];
  }

  const solX = solveLinearSystem(L, rhsX);
  const solY = solveLinearSystem(L, rhsY);
  if (!solX || !solY) return strokes;

  const evalPoint = (x, y) => {
    let nx = solX[m] + solX[m + 1] * x + solX[m + 2] * y;
    let ny = solY[m] + solY[m + 1] * x + solY[m + 2] * y;
    for (let i = 0; i < m; i++) {
      const k = tpsKernel(x - srcPts[i][0], y - srcPts[i][1]);
      nx += solX[i] * k;
      ny += solY[i] * k;
    }
    if (!Number.isFinite(nx) || !Number.isFinite(ny)) {
      return { x, y };
    }
    return { x: nx, y: ny };
  };

  return strokes.map((pts) => pts.map((p) => evalPoint(p.x, p.y)));
}

/**
 * 组合形变入口：平滑 -> 基础笔画微变 -> TPS 局部形变。
 */
export function deformNormalizedStrokes(strokes, layoutConfig = {}, rng = Math.random) {
  if (!strokes || strokes.length === 0) return [];
  let res = strokes.map((s) => s.map((p) => ({ x: p.x, y: p.y })));

  if (layoutConfig.strokeSmooth !== false) {
    res = res.map((s) => smoothStrokeCatmullRom(s, 3));
  }

  const baseStrength = Math.min(1.2, Number(layoutConfig.sizeJitter || 0) * 6);
  if (baseStrength > 0.01) {
    res = applyBaseDeformation(res, baseStrength, rng);
  }

  const tpsStrength = Number(layoutConfig.tpsStrength || 0);
  if (tpsStrength > 0.01) {
    res = applyTpsDeformation(res, tpsStrength, rng);
  }

  return res;
}
