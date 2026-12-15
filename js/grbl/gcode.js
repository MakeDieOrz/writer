/**
 * Grbl_ESP32 G-code 生成器、坐标映射器、数值校验器及外部 G-code 解析器。
 */

/**
 * 格式化数字，绝对禁止输出科学计数法（如 1e-7），避免 Grbl 报 error:2。
 */
export function formatNum(n, digits = 3) {
  const num = Number(n);
  if (!Number.isFinite(num)) {
    throw new Error(`非有限数值无法生成 G-code: ${n}`);
  }
  const fixed = num.toFixed(digits);
  // 去掉小数点后多余的 0 以及把 -0 转成 0
  const trimmed = fixed.includes('.') ? fixed.replace(/\.?0+$/, '') : fixed;
  return trimmed === '-0' ? '0' : trimmed;
}

/**
 * 预校验单条 GRBL G-code，拦截 NaN / Inf / 科学计数法 / 畸形参数。
 */
export function validateGcodeLine(line) {
  const raw = String(line ?? '').trim();
  const stripped = raw.replace(/\([^)]*\)/g, '').split(';', 1)[0].trim();
  if (!stripped) return { valid: false, reason: '指令为空' };

  if (/(?:none|nan|[+-]?inf(?:inity)?)/i.test(stripped)) {
    return { valid: false, reason: '包含无效数值 (NaN/Inf/None)' };
  }
  if (/\d(?:\.\d*)?e[+-]?\d+/i.test(stripped)) {
    return { valid: false, reason: '包含 Grbl 不支持的科学计数法' };
  }
  if (/(?:--|\+\+|\+-|-\+)/.test(stripped)) {
    return { valid: false, reason: '包含连续正负号' };
  }

  if (/^[GMNXYZABCIJKREFSPT]/i.test(stripped)) {
    const tokenRe = /([GMNXYZABCIJKREFSPT])([^A-Za-z\s]*)/gi;
    let m;
    while ((m = tokenRe.exec(stripped)) !== null) {
      const code = m[1].toUpperCase();
      const valStr = m[2];
      if (!valStr) continue;
      const v = Number(valStr);
      if (!Number.isFinite(v)) {
        return { valid: false, reason: `参数 ${code}${valStr} 不是有限数值` };
      }
    }
  }
  return { valid: true, reason: null };
}

export function validateGcodeLines(lines) {
  if (!Array.isArray(lines) || lines.length === 0) {
    return { valid: false, index: 0, line: '', reason: 'G-code 列表为空' };
  }
  for (let i = 0; i < lines.length; i++) {
    const line = String(lines[i] ?? '').trim();
    if (!line || line.startsWith(';')) continue;
    const res = validateGcodeLine(line);
    if (!res.valid) {
      return { valid: false, index: i, line, reason: res.reason };
    }
  }
  return { valid: true, index: -1, line: '', reason: null };
}

/**
 * 常用机器方向预设（XY 极性与象限映射）。
 */
export const DIRECTION_PRESETS = {
  vertical_down_neg: {
    label: '竖向（默认：X+向右，Y-向下）',
    pageXAxis: 'X',
    pageXSign: 1,
    pageYAxis: 'Y',
    pageYSign: -1,
  },
  vertical_all_pos: {
    label: '竖向（象限正：X+向右，Y+向下）',
    pageXAxis: 'X',
    pageXSign: 1,
    pageYAxis: 'Y',
    pageYSign: 1,
  },
  vertical_flipped: {
    label: '竖向翻转（X-向右，Y+向下）',
    pageXAxis: 'X',
    pageXSign: -1,
    pageYAxis: 'Y',
    pageYSign: 1,
  },
  horizontal: {
    label: '横向（Y-向右，X-向下）',
    pageXAxis: 'Y',
    pageXSign: -1,
    pageYAxis: 'X',
    pageYSign: -1,
  },
  horizontal_pos: {
    label: '横向翻转（Y+向右，X+向下）',
    pageXAxis: 'Y',
    pageXSign: 1,
    pageYAxis: 'X',
    pageYSign: 1,
  },
};

/**
 * 判断当前页面是否需要按横版→竖向纸床自动旋转。
 */
export function resolveEffectiveLandscapeRotation(pageWidth, pageHeight, config = {}) {
  const w = Number(pageWidth || 0);
  const h = Number(pageHeight || 0);
  if (!(w > h && h > 0)) return 'none';
  const mode = String(config?.landscapeRotateMode || 'cw90');
  if (mode === 'none' || mode === 'ccw90' || mode === 'cw90') return mode;
  return 'cw90';
}

/**
 * 将页面坐标 (xMm, yMm，左上角为 (0,0)，X 向右、Y 向下) 映射到机器 XY 坐标。
 * 若页面为横版 (pageWidth > pageHeight)，默认顺时针旋转 90° 以匹配竖向送纸机床的物理 XY 范围。
 */
export function mapPageToMachine(xMm, yMm, pageWidth, pageHeight, config = {}) {
  const w = Number(pageWidth || 0);
  const h = Number(pageHeight || 0);
  const rot = resolveEffectiveLandscapeRotation(w, h, config);

  let bedW = w;
  let bedH = h;
  let px = xMm;
  let py = yMm;

  if (rot === 'cw90') {
    bedW = h;
    bedH = w;
    px = h - yMm;
    py = xMm;
  } else if (rot === 'ccw90') {
    bedW = h;
    bedH = w;
    px = yMm;
    py = w - xMm;
  }

  if (config.flip180) {
    px = bedW - px;
    py = bedH - py;
  }

  if (config.originCorner === 'bottom-left') {
    py = py - bedH;
  }

  const offX = Number(config.offsetX || 0);
  const offY = Number(config.offsetY || 0);
  px += offX;
  py += offY;

  const xAxis = (config.pageXAxis || 'X').toUpperCase();
  const yAxis = (config.pageYAxis || 'Y').toUpperCase();
  const xSign = Number(config.pageXSign ?? 1);
  const ySign = Number(config.pageYSign ?? -1);

  if (xAxis === yAxis) {
    throw new Error('方向映射的 X/Y 轴不能绑定到同一个物理轴');
  }

  const machine = { X: 0, Y: 0 };
  machine[xAxis] = px * xSign;
  machine[yAxis] = py * ySign;

  return { x: machine.X, y: machine.Y };
}

/**
 * mapPageToMachine 的精确逆变换：将机器 XY 坐标还原为画布页面坐标 (xMm, yMm)。
 */
export function mapMachineToPage(mx, my, pageWidth, pageHeight, config = {}) {
  const w = Number(pageWidth || 0);
  const h = Number(pageHeight || 0);
  const rot = resolveEffectiveLandscapeRotation(w, h, config);
  const bedW = rot === 'none' ? w : h;
  const bedH = rot === 'none' ? h : w;

  const xAxis = (config.pageXAxis || 'X').toUpperCase();
  const yAxis = (config.pageYAxis || 'Y').toUpperCase();
  const xSign = Number(config.pageXSign ?? 1);
  const ySign = Number(config.pageYSign ?? -1);

  const raw = { X: Number(mx || 0), Y: Number(my || 0) };
  let bx = raw[xAxis] * xSign - Number(config.offsetX || 0);
  let by = raw[yAxis] * ySign - Number(config.offsetY || 0);

  if (config.originCorner === 'bottom-left') {
    by += bedH;
  }
  if (config.flip180) {
    bx = bedW - bx;
    by = bedH - by;
  }

  if (rot === 'cw90') {
    return { x: by, y: h - bx };
  }
  if (rot === 'ccw90') {
    return { x: w - by, y: bx };
  }
  return { x: bx, y: by };
}

/**
 * 构建抬笔和落笔 G-code 命令列表。
 */
export function buildPenCommands(config) {
  const penType = config.penType || 'stepper';
  const penSpeed = Number(config.penSpeed || 7000);
  const penUp = Number(config.penUp ?? 0);
  const penDown = Number(config.penDown ?? -2.0);

  if (penType === 'stepper') {
    return {
      up: [`G1 G90 Z${formatNum(penUp, 2)} F${formatNum(penSpeed, 0)}`],
      down: [`G1 G90 Z${formatNum(penDown, 2)} F${formatNum(penSpeed, 0)}`],
    };
  }

  if (penType === 'servo' || penType === 'electromagnet') {
    return {
      up: [`M3 S${formatNum(penUp, 0)}`],
      down: [`M3 S${formatNum(penDown, 0)}`],
    };
  }

  const splitCustom = (txt, fallback) => {
    const arr = String(txt || '')
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean);
    return arr.length > 0 ? arr : [fallback];
  };

  return {
    up: splitCustom(config.customPenUp, 'G0 Z0'),
    down: splitCustom(config.customPenDown, 'G1 Z-2 F5000'),
  };
}

function simplifyMmPolyline(pts, tolMm) {
  if (!Array.isArray(pts) || pts.length <= 2 || tolMm <= 0) return pts;
  const rdp = (arr) => {
    if (arr.length <= 2) return arr;
    const a = arr[0];
    const b = arr[arr.length - 1];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const lenSq = dx * dx + dy * dy;
    let maxD = -1;
    let maxIdx = 0;
    for (let i = 1; i < arr.length - 1; i++) {
      const p = arr[i];
      const d =
        lenSq === 0
          ? Math.hypot(p.x - a.x, p.y - a.y)
          : Math.abs((p.y - a.y) * dx - (p.x - a.x) * dy) / Math.sqrt(lenSq);
      if (d > maxD) {
        maxD = d;
        maxIdx = i;
      }
    }
    if (maxD > tolMm) {
      return rdp(arr.slice(0, maxIdx + 1)).slice(0, -1).concat(rdp(arr.slice(maxIdx)));
    }
    return [a, b];
  };
  return rdp(pts);
}

/**
 * 保持单字内部笔顺不变，仅将同一页面内不同组件之间的书写顺序按就近路径排序以减少空驶。
 */
function optimizeStrokeBoxOrder(strokes) {
  if (!strokes || strokes.length <= 2) return strokes;
  const groups = [];
  const groupByKey = new Map();
  for (let i = 0; i < strokes.length; i++) {
    const s = strokes[i];
    const pts = s.points || [];
    if (pts.length < 2) continue;
    const key = s.boxId || `__anon_${i}`;
    let g = groupByKey.get(key);
    if (!g) {
      g = { key, strokes: [], start: pts[0], end: pts[pts.length - 1] };
      groupByKey.set(key, g);
      groups.push(g);
    }
    g.strokes.push(s);
    g.end = pts[pts.length - 1];
  }
  if (groups.length <= 1) return strokes;

  const remaining = [...groups];
  const ordered = [];
  let cur = { x: 0, y: 0 };
  while (remaining.length > 0) {
    let bestIdx = 0;
    let bestDist = Infinity;
    for (let i = 0; i < remaining.length; i++) {
      const d = Math.hypot(remaining[i].start.x - cur.x, remaining[i].start.y - cur.y);
      if (d < bestDist) {
        bestDist = d;
        bestIdx = i;
      }
    }
    const chosen = remaining.splice(bestIdx, 1)[0];
    ordered.push(...chosen.strokes);
    cur = chosen.end;
  }
  return ordered;
}

/**
 * 为单页排版结果生成完整的 Grbl_ESP32 G-code（含毫米级抽稀、模态压缩、近端连笔与空驶优化）。
 */
export function generatePageGcode(page, config, options = {}) {
  const lines = [];
  const writeSpeed = Number(config.writeSpeed || 8000);
  const travelSpeed = Number(config.travelSpeed || 10000);
  const pauseTime = Number(config.pauseTime || 0);
  const pauseOnPenUp = Boolean(config.pauseOnPenUp);
  const rapidMode = config.rapidMode === 'G1' ? 'G1' : 'G0';
  const compact = config.compactGcode !== false;
  const coordDigits = compact ? 2 : 3;
  const tolMm = Math.max(0, Number(config.simplifyToleranceMm ?? 0.1));
  const connectGapMm = Math.max(0, Number(config.connectGapMm ?? 0.5));
  const pen = buildPenCommands(config);

  // 1. 初始化头
  if (config.autoSetOrigin) {
    lines.push('G92 X0 Y0');
  }
  lines.push('G21');
  lines.push('G90');
  lines.push(`F${formatNum(writeSpeed, 0)}`);
  lines.push(...pen.up);

  let drawDist = 0;
  let travelDist = 0;
  let penDownCount = 0;
  let curMx = 0;
  let curMy = 0;
  let minMx = Infinity;
  let minMy = Infinity;
  let maxMx = -Infinity;
  let maxMy = -Infinity;

  const rawStrokes = page.strokes || [];
  const strokes =
    config.optimizeBoxOrder !== false ? optimizeStrokeBoxOrder(rawStrokes) : rawStrokes;
  const strokeLineRanges = [];

  let penIsDown = false;
  let prevBoxId = null;
  let lastMotion = '';
  let lastFeed = -1;

  for (let sIdx = 0; sIdx < strokes.length; sIdx++) {
    const stroke = strokes[sIdx];
    const pts = simplifyMmPolyline(stroke.points || [], tolMm);
    if (!pts || pts.length < 2) continue;

    const startLineIdx = lines.length;
    const p0 = mapPageToMachine(pts[0].x, pts[0].y, page.widthMm, page.heightMm, config);
    const gap = Math.hypot(p0.x - curMx, p0.y - curMy);

    const canBridge =
      penIsDown &&
      connectGapMm > 0 &&
      prevBoxId &&
      stroke.boxId === prevBoxId &&
      gap <= connectGapMm;

    if (canBridge) {
      drawDist += gap;
      if (gap > 0.02) {
        const needHeader = !compact || lastMotion !== 'G1' || lastFeed !== writeSpeed;
        lines.push(
          needHeader
            ? `G1 X${formatNum(p0.x, coordDigits)} Y${formatNum(p0.y, coordDigits)} F${formatNum(writeSpeed, 0)}`
            : `X${formatNum(p0.x, coordDigits)} Y${formatNum(p0.y, coordDigits)}`
        );
        lastMotion = 'G1';
        lastFeed = writeSpeed;
      }
    } else {
      if (penIsDown) {
        lines.push(...pen.up);
        penIsDown = false;
        lastMotion = '';
        lastFeed = config.penType === 'stepper' ? Number(config.penSpeed || 7000) : lastFeed;
        if (pauseTime > 0 && pauseOnPenUp) {
          lines.push(`G4 P${formatNum(pauseTime, 3)}`);
        }
      }

      travelDist += gap;
      if (rapidMode === 'G1') {
        lines.push(`G1 X${formatNum(p0.x, coordDigits)} Y${formatNum(p0.y, coordDigits)} F${formatNum(travelSpeed, 0)}`);
        lastMotion = 'G1';
        lastFeed = travelSpeed;
      } else {
        lines.push(`G0 X${formatNum(p0.x, coordDigits)} Y${formatNum(p0.y, coordDigits)}`);
        lastMotion = 'G0';
      }

      lines.push(...pen.down);
      penDownCount++;
      penIsDown = true;
      lastMotion = config.penType === 'stepper' ? 'G1' : lastMotion;
      lastFeed = config.penType === 'stepper' ? Number(config.penSpeed || 7000) : lastFeed;
      if (pauseTime > 0) {
        lines.push(`G4 P${formatNum(pauseTime, 3)}`);
      }
    }

    curMx = p0.x;
    curMy = p0.y;
    minMx = Math.min(minMx, curMx);
    minMy = Math.min(minMy, curMy);
    maxMx = Math.max(maxMx, curMx);
    maxMy = Math.max(maxMy, curMy);

    for (let i = 1; i < pts.length; i++) {
      const pm = mapPageToMachine(pts[i].x, pts[i].y, page.widthMm, page.heightMm, config);
      const seg = Math.hypot(pm.x - curMx, pm.y - curMy);
      if (compact && seg < 0.02 && i < pts.length - 1) continue;
      drawDist += seg;
      curMx = pm.x;
      curMy = pm.y;
      minMx = Math.min(minMx, curMx);
      minMy = Math.min(minMy, curMy);
      maxMx = Math.max(maxMx, curMx);
      maxMy = Math.max(maxMy, curMy);

      const needFeed = lastFeed !== writeSpeed;
      const needMotion = !compact || lastMotion !== 'G1' || needFeed;
      lines.push(
        needMotion
          ? `G1 X${formatNum(pm.x, coordDigits)} Y${formatNum(pm.y, coordDigits)} F${formatNum(writeSpeed, 0)}`
          : `X${formatNum(pm.x, coordDigits)} Y${formatNum(pm.y, coordDigits)}`
      );
      lastMotion = 'G1';
      lastFeed = writeSpeed;
    }

    prevBoxId = stroke.boxId || null;
    strokeLineRanges.push({ start: startLineIdx, end: lines.length - 1 });
  }

  // 3. 结束尾
  lines.push(...pen.up);
  if (pauseTime > 0 && pauseOnPenUp) {
    lines.push(`G4 P${formatNum(pauseTime, 3)}`);
  }
  const donePos = options.skipDonePos ? 'none' : config.writeDonePos || 'origin';
  if (donePos === 'origin') {
    lines.push('G90 G0 X0 Y0');
  } else if (donePos === 'origin_left_20') {
    const axis = (config.pageXAxis || 'X').toUpperCase();
    const sign = Number(config.pageXSign ?? 1);
    const val = -20 * sign;
    lines.push(axis === 'X' ? `G90 G0 X${formatNum(val, 2)} Y0` : `G90 G0 X0 Y${formatNum(val, 2)}`);
  }

  if (config.customEndGcode) {
    const extras = String(config.customEndGcode)
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean);
    lines.push(...extras);
  }

  const drawSec = drawDist / Math.max(100, writeSpeed / 60);
  const travelSec = travelDist / Math.max(100, travelSpeed / 60);
  const penTransitions = penDownCount * (0.12 + (pauseTime > 0 ? pauseTime * (pauseOnPenUp ? 2 : 1) : 0));

  return {
    lines,
    text: lines.join('\n'),
    strokeLineRanges,
    stats: {
      strokeCount: strokes.length,
      penDownCount,
      charCount: page.charCount || 0,
      lineCount: lines.length,
      drawDistanceMm: Math.round(drawDist * 10) / 10,
      travelDistanceMm: Math.round(travelDist * 10) / 10,
      estimatedSeconds: Math.round(drawSec + travelSec + penTransitions),
      machineBounds:
        strokes.length > 0
          ? { minX: minMx, minY: minMy, maxX: maxMx, maxY: maxMy }
          : { minX: 0, minY: 0, maxX: 0, maxY: 0 },
    },
  };
}

/**
 * 生成物理巡边指令（抬笔沿书写区域四角运行一圈并回原点）。
 */
export function generatePatrolGcode(bounds, pageWidth, pageHeight, config) {
  if (!bounds) {
    return [];
  }
  const pen = buildPenCommands(config);
  const patrolFeed = Number(config.travelSpeed || 6000);
  const corners = [
    mapPageToMachine(bounds.minX, bounds.minY, pageWidth, pageHeight, config),
    mapPageToMachine(bounds.maxX, bounds.minY, pageWidth, pageHeight, config),
    mapPageToMachine(bounds.maxX, bounds.maxY, pageWidth, pageHeight, config),
    mapPageToMachine(bounds.minX, bounds.maxY, pageWidth, pageHeight, config),
    mapPageToMachine(bounds.minX, bounds.minY, pageWidth, pageHeight, config),
  ];

  const lines = ['G21', 'G90', ...pen.up];
  for (const c of corners) {
    lines.push(`G1 X${formatNum(c.x)} Y${formatNum(c.y)} F${formatNum(patrolFeed, 0)}`);
  }
  lines.push('G90 G0 X0 Y0');
  return lines;
}

/**
 * 将外部导入的 .gcode / .nc 文本解析为画布预览页面（支持 G0/G1/G2/G3 及 Z/M3 落笔识别）。
 */
export function parseGcodeToPreviewPage(gcodeText, config) {
  const rawLines = String(gcodeText || '').split(/\r?\n/);
  const lines = [];
  let absMode = true;
  let lastMotionRapid = false;
  let pos = { x: 0, y: 0, z: 0 };
  let penIsDown = false;
  let activeStroke = null;
  const strokes = [];

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  const axisToken = (cmd, axis) => {
    const m = cmd.match(new RegExp(`${axis}([+-]?\\d+(?:\\.\\d+)?)`));
    return m ? Number(m[1]) : null;
  };

  // 将机器坐标反向投影回预览页坐标（以页面左上角为基础，若为标准 Y- 向下则取反）
  const xAxis = (config.pageXAxis || 'X').toUpperCase();
  const yAxis = (config.pageYAxis || 'Y').toUpperCase();
  const xSign = Number(config.pageXSign ?? 1);
  const ySign = Number(config.pageYSign ?? -1);

  const toPagePoint = (mPos) => {
    const px = mPos[xAxis.toLowerCase()] * xSign;
    const py = mPos[yAxis.toLowerCase()] * ySign;
    return { x: px, y: py };
  };

  const commitStroke = () => {
    if (activeStroke && activeStroke.points.length >= 2) {
      strokes.push(activeStroke);
    }
    activeStroke = null;
  };

  for (const raw of rawLines) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    lines.push(trimmed);
    const clean = trimmed.replace(/\([^)]*\)/g, '').split(';', 1)[0].trim().toUpperCase();
    if (!clean) continue;

    if (clean.includes('G90')) absMode = true;
    if (clean.includes('G91')) absMode = false;

    const mCode = axisToken(clean, 'M');
    const sVal = axisToken(clean, 'S');
    if (mCode === 3 && sVal !== null) {
      const upVal = Number(config.penUp ?? 0);
      const nextDown = sVal !== upVal && sVal > 0;
      if (nextDown && !penIsDown) {
        penIsDown = true;
        activeStroke = { points: [toPagePoint(pos)], char: 'G', charIndex: strokes.length };
      } else if (!nextDown && penIsDown) {
        penIsDown = false;
        commitStroke();
      }
    } else if (mCode === 5) {
      penIsDown = false;
      commitStroke();
    }

    const nx = axisToken(clean, 'X');
    const ny = axisToken(clean, 'Y');
    const nz = axisToken(clean, 'Z');

    if (nz !== null) {
      const nextZ = absMode ? nz : pos.z + nz;
      const nextDown = nextZ < 0;
      pos.z = nextZ;
      if (nextDown && !penIsDown) {
        penIsDown = true;
        activeStroke = { points: [toPagePoint(pos)], char: 'G', charIndex: strokes.length };
      } else if (!nextDown && penIsDown) {
        penIsDown = false;
        commitStroke();
      }
    }

    if (nx !== null || ny !== null) {
      const tx = nx !== null ? (absMode ? nx : pos.x + nx) : pos.x;
      const ty = ny !== null ? (absMode ? ny : pos.y + ny) : pos.y;
      if (/\bG0\b|\bG00\b/.test(clean)) lastMotionRapid = true;
      else if (/\bG1\b|\bG01\b/.test(clean)) lastMotionRapid = false;
      const isRapid = lastMotionRapid;
      pos.x = tx;
      pos.y = ty;
      const pt = toPagePoint(pos);
      minX = Math.min(minX, pt.x);
      minY = Math.min(minY, pt.y);
      maxX = Math.max(maxX, pt.x);
      maxY = Math.max(maxY, pt.y);

      if (!isRapid && penIsDown) {
        if (!activeStroke) {
          activeStroke = { points: [pt], char: 'G', charIndex: strokes.length };
        } else {
          activeStroke.points.push(pt);
        }
      }
    }
  }
  commitStroke();

  const bounds =
    strokes.length > 0
      ? { minX, minY, maxX, maxY }
      : { minX: 0, minY: 0, maxX: 0, maxY: 0 };

  return {
    pageIndex: 0,
    widthMm: Math.max(210, Math.ceil(bounds.maxX + 20)),
    heightMm: Math.max(297, Math.ceil(bounds.maxY + 20)),
    guides: null,
    strokes,
    charCount: strokes.length,
    bounds,
    importedLines: lines,
    importedText: lines.join('\n'),
  };
}
