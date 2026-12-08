import { WebSerialTransport } from './transport/webserial.js';
import { WifiEsp32Transport } from './transport/wifi.js';
import { SimulatorTransport } from './transport/simulator.js';
import { GrblController } from './grbl/controller.js';
import {
  buildPenCommands,
  generatePageGcode,
  generatePatrolGcode,
  parseGcodeToPreviewPage,
} from './grbl/gcode.js';
import { FontEngine } from './fonts/engine.js';
import { parseCustomJsonFont, parseSvgToStrokes } from './fonts/custom-font.js';
import { typesetDocument } from './layout/typesetter.js';
import { CanvasPreview } from './ui/canvas-preview.js';
import {
  DEVICE_PRESETS,
  applyDirectionPreset,
  loadAppState,
  saveAppState,
} from './ui/device-config.js';
import {
  Esp32DialogController,
  FirmwareDialogController,
  GcodeDialogController,
} from './ui/settings-dialog.js';

const state = loadAppState();
document.documentElement.dataset.theme = state.theme;

const controller = new GrblController();
const serialTransport = new WebSerialTransport();
const wifiTransport = new WifiEsp32Transport();
const simTransport = new SimulatorTransport();
const fontEngine = new FontEngine();

let pages = [];
let activePageIndex = 0;
let svgData = null;
let importedGcodePage = null; // 外部导入的 .gcode 预览页
let penIsDownTest = false;
let currentGcodeResult = { lines: [], text: '', stats: {} };

// DOM 引用
const $ = (id) => document.getElementById(id);
const canvasEl = $('preview-canvas');
const preview = new CanvasPreview(canvasEl, ({ playing, progress }) => {
  $('playback-slider').value = String(progress);
  $('play-preview-btn').textContent = playing ? '⏸ 暂停' : '▶ 回放';
});

function showToast(message, type = 'info') {
  const container = $('toast-container');
  const el = document.createElement('div');
  el.className = `toast toast-${type}`;
  el.textContent = message;
  container.appendChild(el);
  setTimeout(() => el.remove(), 3400);
}

function appendLog(dir, text) {
  const logEl = $('console-log');
  const row = document.createElement('div');
  row.className = `log-line log-${dir}`;
  const prefix = dir === 'tx' ? '>>> ' : dir === 'err' ? '[!] ' : dir === 'sys' ? '[*] ' : '';
  row.textContent = `${prefix}${text}`;
  logEl.appendChild(row);
  while (logEl.children.length > 350) {
    logEl.firstElementChild.remove();
  }
  logEl.scrollTop = logEl.scrollHeight;
}

// ---- 弹窗实例 ----
const fwDialog = new FirmwareDialogController($('fw-dialog'), controller, showToast);
const espDialog = new Esp32DialogController(
  $('esp-dialog'),
  controller,
  () => wifiTransport,
  () => ({ text: currentGcodeResult.text, pageIndex: activePageIndex }),
  showToast
);
const gcodeDialog = new GcodeDialogController($('gcode-dialog'), showToast);

// ---- 同步控件与 state ----
function syncControlsFromState() {
  const d = state.device;
  const l = state.layout;

  $('theme-toggle-btn').textContent = state.theme === 'dark' ? '☀️' : '🌙';
  $('transport-mode').value = d.transportMode || 'serial';
  $('baud-rate').value = String(d.baudRate || 115200);
  $('wifi-host').value = d.wifiHost || '192.168.1.100';
  $('wifi-ws-port').value = String(d.wifiWsPort || 81);
  updateTransportOptionVisibility();

  $('text-input').value = state.text;
  $('font-mode').value = l.fontMode || 'hanzi_medians';
  $('sys-font-family').value = l.systemFontFamily || '"KaiTi", "STKaiti", "Kaiti SC", serif';
  updateFontFieldVisibility();

  $('template-type').value = l.templateType || 'note';
  $('paper-preset').value = l.paperPreset || 'A4';
  $('paper-custom-w').value = String(l.customWidthMm || 210);
  $('paper-custom-h').value = String(l.customHeightMm || 297);
  $('paper-landscape').checked = Boolean(l.landscape);
  $('show-guides').checked = l.showGuides !== false;
  $('first-line-indent').checked = Boolean(l.firstLineIndent);
  $('toggle-travel').checked = state.showTravelPaths !== false;
  preview.setShowTravel(state.showTravelPaths !== false);

  $('font-size-mm').value = String(l.fontSizeMm);
  $('line-height-mm').value = String(l.lineHeightMm);
  $('char-spacing-mm').value = String(l.charSpacingMm);
  $('text-align').value = l.textAlign || 'left';
  $('margin-top').value = String(l.marginTop);
  $('margin-bottom').value = String(l.marginBottom);
  $('margin-left').value = String(l.marginLeft);
  $('margin-right').value = String(l.marginRight);

  $('comp-rows').value = String(l.compRows);
  $('comp-cols').value = String(l.compCols);
  $('comp-cell-w').value = String(l.compCellWidthMm);
  $('comp-cell-h').value = String(l.compCellHeightMm);
  $('comp-row-gap').value = String(l.compRowSpacingMm);
  $('comp-col-gap').value = String(l.compColSpacingMm);

  $('svg-offset-x').value = String(l.svgOffsetXMm);
  $('svg-offset-y').value = String(l.svgOffsetYMm);
  $('svg-scale').value = String(l.svgScale);
  updateTemplateFieldVisibility();

  $('size-jitter').value = String(l.sizeJitter);
  $('angle-jitter').value = String(l.angleJitterDeg);
  $('baseline-jitter').value = String(l.baselineJitterMm);
  $('stroke-noise').value = String(l.strokeNoiseMm);
  updateJitterLabels();

  $('device-preset').value = state.devicePresetKey || 'grbl_esp32_stepper';
  $('send-mode').value = d.sendMode || 'buffered';
  controller.sendMode = d.sendMode || 'buffered';
  $('pen-type').value = d.penType || 'stepper';
  $('pen-up-val').value = String(d.penUp ?? 0);
  $('pen-down-val').value = String(d.penDown ?? -2);
  $('pen-speed').value = String(d.penSpeed ?? 7000);
  $('pause-time').value = String(d.pauseTime ?? 0);
  $('custom-pen-up').value = d.customPenUp || '';
  $('custom-pen-down').value = d.customPenDown || '';
  updatePenFieldVisibility();

  $('write-speed').value = String(d.writeSpeed ?? 8000);
  $('travel-speed').value = String(d.travelSpeed ?? 10000);
  $('direction-preset').value = d.directionPreset || 'vertical_down_neg';
  $('origin-corner').value = d.originCorner || 'top-left';
  $('write-done-pos').value = d.writeDonePos || 'origin';
  $('offset-x').value = String(d.offsetX ?? 0);
  $('offset-y').value = String(d.offsetY ?? 0);
  $('flip-180').checked = Boolean(d.flip180);
  $('auto-set-origin').checked = Boolean(d.autoSetOrigin);
}

function updateTransportOptionVisibility() {
  const mode = $('transport-mode').value;
  $('serial-opts').classList.toggle('hidden', mode !== 'serial');
  $('wifi-opts').classList.toggle('hidden', mode !== 'wifi');
}

function updateFontFieldVisibility() {
  const mode = $('font-mode').value;
  $('sys-font-field').classList.toggle('hidden', mode !== 'system_skeleton');
  $('custom-font-field').classList.toggle('hidden', mode !== 'custom_json');
}

function updateTemplateFieldVisibility() {
  const tpl = $('template-type').value;
  $('flow-layout-fields').classList.toggle('hidden', tpl === 'composition' || tpl === 'svg');
  $('comp-layout-fields').classList.toggle('hidden', tpl !== 'composition');
  $('svg-layout-fields').classList.toggle('hidden', tpl !== 'svg');
  $('custom-paper-row').classList.toggle('hidden', $('paper-preset').value !== 'CUSTOM');
}

function updatePenFieldVisibility() {
  const t = $('pen-type').value;
  $('custom-pen-fields').classList.toggle('hidden', t !== 'custom');
  $('lbl-pen-up').textContent = t === 'stepper' ? '抬笔值 (Z mm)' : '抬笔 PWM (S)';
  $('lbl-pen-down').textContent = t === 'stepper' ? '落笔值 (Z mm)' : '落笔 PWM (S)';
}

function updateJitterLabels() {
  $('val-size-jitter').textContent = `${Math.round(state.layout.sizeJitter * 100)}%`;
  $('val-angle-jitter').textContent = `${state.layout.angleJitterDeg}°`;
  $('val-baseline-jitter').textContent = `${state.layout.baselineJitterMm}mm`;
  $('val-stroke-noise').textContent = `${state.layout.strokeNoiseMm}mm`;
}

// ---- 排版与画布更新 ----
let typesetSeq = 0;
async function rebuildDocument({ resetPlayback = false } = {}) {
  const seq = ++typesetSeq;
  saveAppState(state);

  if (importedGcodePage) {
    pages = [importedGcodePage];
    activePageIndex = 0;
    $('external-mode-banner').classList.remove('hidden');
    renderPageTabs();
    showActivePage({ resetPlayback });
    return;
  }
  $('external-mode-banner').classList.add('hidden');

  if (state.layout.templateType !== 'svg') {
    const statusEl = $('font-load-status');
    await fontEngine.prepareText(state.text, state.layout, (done, total) => {
      if (seq !== typesetSeq) return;
      statusEl.textContent = `正在下载汉字笔画数据: ${done}/${total}`;
    });
    if (seq !== typesetSeq) return;
    statusEl.textContent =
      state.layout.fontMode === 'system_skeleton'
        ? '离线系统字体骨架模式（无需网络）'
        : '汉字笔画已就绪（已缓存在本地 IndexedDB）';
  }

  pages = typesetDocument({
    text: state.text,
    svgData,
    layoutConfig: state.layout,
    fontEngine,
  });

  if (activePageIndex >= pages.length) {
    activePageIndex = Math.max(0, pages.length - 1);
  }
  renderPageTabs();
  showActivePage({ resetPlayback });
}

function renderPageTabs() {
  const wrap = $('page-tabs');
  wrap.innerHTML = '';
  pages.forEach((p, idx) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `page-tab${idx === activePageIndex ? ' active' : ''}`;
    btn.textContent = importedGcodePage ? '外部 G-code' : `第 ${idx + 1} 页`;
    btn.addEventListener('click', () => {
      activePageIndex = idx;
      renderPageTabs();
      showActivePage({ resetPlayback: true });
    });
    wrap.appendChild(btn);
  });
}

function showActivePage({ resetPlayback = false } = {}) {
  const page = pages[activePageIndex];
  if (!page) return;
  preview.setPage(page, state.device, { resetPlayback });

  if (importedGcodePage?.importedLines) {
    currentGcodeResult = {
      lines: importedGcodePage.importedLines,
      text: importedGcodePage.importedText,
      stats: {
        lineCount: importedGcodePage.importedLines.length,
        strokeCount: page.strokes.length,
        charCount: page.charCount,
        drawDistanceMm: '-',
        travelDistanceMm: '-',
        estimatedSeconds: '-',
      },
    };
  } else {
    currentGcodeResult = generatePageGcode(page, state.device);
  }

  const st = currentGcodeResult.stats;
  $('page-stats').textContent = `${page.charCount} 字符 · ${page.strokes.length} 笔 · 书写 ${st.drawDistanceMm}mm · ${st.lineCount} 行`;
}

// ---- 事件绑定：左侧 Tab 与配置控件 ----
document.querySelectorAll('[data-left-tab]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const target = btn.dataset.leftTab;
    document.querySelectorAll('[data-left-tab]').forEach((b) => b.classList.toggle('active', b === btn));
    document
      .querySelectorAll('[data-left-panel]')
      .forEach((p) => p.classList.toggle('hidden', p.dataset.leftPanel !== target));
  });
});

let textTimer = null;
$('text-input').addEventListener('input', (e) => {
  state.text = e.target.value;
  importedGcodePage = null;
  clearTimeout(textTimer);
  textTimer = setTimeout(() => rebuildDocument(), 180);
});

const bindLayoutInput = (id, key, parser = (v) => v, onAfter) => {
  $(id).addEventListener('input', (e) => {
    const val = e.target.type === 'checkbox' ? e.target.checked : parser(e.target.value);
    state.layout[key] = val;
    onAfter?.(val);
    rebuildDocument();
  });
};

bindLayoutInput('font-mode', 'fontMode', String, () => updateFontFieldVisibility());
bindLayoutInput('sys-font-family', 'systemFontFamily', String);
bindLayoutInput('template-type', 'templateType', String, () => updateTemplateFieldVisibility());
bindLayoutInput('paper-preset', 'paperPreset', String, () => {
  updateTemplateFieldVisibility();
  preview._needsInitialFit = true;
});
bindLayoutInput('paper-custom-w', 'customWidthMm', Number);
bindLayoutInput('paper-custom-h', 'customHeightMm', Number);
bindLayoutInput('paper-landscape', 'landscape', Boolean, () => {
  preview._needsInitialFit = true;
});
bindLayoutInput('show-guides', 'showGuides', Boolean);
bindLayoutInput('first-line-indent', 'firstLineIndent', Boolean);

bindLayoutInput('font-size-mm', 'fontSizeMm', Number);
bindLayoutInput('line-height-mm', 'lineHeightMm', Number);
bindLayoutInput('char-spacing-mm', 'charSpacingMm', Number);
bindLayoutInput('text-align', 'textAlign', String);
bindLayoutInput('margin-top', 'marginTop', Number);
bindLayoutInput('margin-bottom', 'marginBottom', Number);
bindLayoutInput('margin-left', 'marginLeft', Number);
bindLayoutInput('margin-right', 'marginRight', Number);

bindLayoutInput('comp-rows', 'compRows', Number);
bindLayoutInput('comp-cols', 'compCols', Number);
bindLayoutInput('comp-cell-w', 'compCellWidthMm', Number);
bindLayoutInput('comp-cell-h', 'compCellHeightMm', Number);
bindLayoutInput('comp-row-gap', 'compRowSpacingMm', Number);
bindLayoutInput('comp-col-gap', 'compColSpacingMm', Number);

bindLayoutInput('svg-offset-x', 'svgOffsetXMm', Number);
bindLayoutInput('svg-offset-y', 'svgOffsetYMm', Number);
bindLayoutInput('svg-scale', 'svgScale', Number);

bindLayoutInput('size-jitter', 'sizeJitter', Number, updateJitterLabels);
bindLayoutInput('angle-jitter', 'angleJitterDeg', Number, updateJitterLabels);
bindLayoutInput('baseline-jitter', 'baselineJitterMm', Number, updateJitterLabels);
bindLayoutInput('stroke-noise', 'strokeNoiseMm', Number, updateJitterLabels);

$('reroll-seed-btn').addEventListener('click', () => {
  state.layout.randomSeed = Math.floor(Math.random() * 999999) + 1;
  rebuildDocument();
});

// 导入 SVG / 外部 G-code / 自定义 JSON 字体
$('import-svg-input').addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  e.target.value = '';
  if (!file) return;
  try {
    const txt = await file.text();
    svgData = parseSvgToStrokes(txt, 140);
    importedGcodePage = null;
    state.layout.templateType = 'svg';
    $('template-type').value = 'svg';
    updateTemplateFieldVisibility();
    showToast(`SVG 导入成功（共 ${svgData.strokes.length} 条路径）`, 'success');
    await rebuildDocument({ resetPlayback: true });
    preview.fitToView();
  } catch (err) {
    showToast(`SVG 导入失败：${err.message}`, 'error');
  }
});

$('import-gcode-input').addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  e.target.value = '';
  if (!file) return;
  try {
    const txt = await file.text();
    importedGcodePage = parseGcodeToPreviewPage(txt, state.device);
    showToast(`已导入 ${file.name}（${importedGcodePage.strokes.length} 条笔画）`, 'success');
    preview._needsInitialFit = true;
    await rebuildDocument({ resetPlayback: true });
  } catch (err) {
    showToast(`G-code 解析失败：${err.message}`, 'error');
  }
});

$('exit-external-btn').addEventListener('click', () => {
  importedGcodePage = null;
  preview._needsInitialFit = true;
  rebuildDocument({ resetPlayback: true });
});

$('import-font-input').addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  e.target.value = '';
  if (!file) return;
  try {
    const txt = await file.text();
    const map = parseCustomJsonFont(txt);
    fontEngine.setCustomGlyphs(map);
    state.layout.fontMode = 'custom_json';
    $('font-mode').value = 'custom_json';
    updateFontFieldVisibility();
    showToast(`自定义单线字体导入成功（${map.size} 个字符）`, 'success');
    rebuildDocument();
  } catch (err) {
    showToast(`字体 JSON 解析失败：${err.message}`, 'error');
  }
});

// 机器参数绑定
$('device-preset').addEventListener('change', (e) => {
  const key = e.target.value;
  const preset = DEVICE_PRESETS[key];
  if (!preset) return;
  state.devicePresetKey = key;
  state.device = {
    ...state.device,
    ...preset,
    transportMode: state.device.transportMode,
    wifiHost: state.device.wifiHost,
  };
  syncControlsFromState();
  showActivePage();
  saveAppState(state);
  showToast(`已切换到预设：${preset.presetName}`, 'info');
});

const bindDeviceInput = (id, key, parser = (v) => v, onAfter) => {
  $(id).addEventListener('input', (e) => {
    const val = e.target.type === 'checkbox' ? e.target.checked : parser(e.target.value);
    state.device[key] = val;
    onAfter?.(val);
    saveAppState(state);
    showActivePage();
  });
};

bindDeviceInput('transport-mode', 'transportMode', String, updateTransportOptionVisibility);
bindDeviceInput('baud-rate', 'baudRate', Number);
bindDeviceInput('wifi-host', 'wifiHost', String);
bindDeviceInput('wifi-ws-port', 'wifiWsPort', Number);
bindDeviceInput('send-mode', 'sendMode', String, (v) => {
  controller.sendMode = v;
});
bindDeviceInput('pen-type', 'penType', String, updatePenFieldVisibility);
bindDeviceInput('pen-up-val', 'penUp', Number);
bindDeviceInput('pen-down-val', 'penDown', Number);
bindDeviceInput('pen-speed', 'penSpeed', Number);
bindDeviceInput('pause-time', 'pauseTime', Number);
bindDeviceInput('custom-pen-up', 'customPenUp', String);
bindDeviceInput('custom-pen-down', 'customPenDown', String);
bindDeviceInput('write-speed', 'writeSpeed', Number);
bindDeviceInput('travel-speed', 'travelSpeed', Number);
bindDeviceInput('direction-preset', 'directionPreset', String, (v) => {
  applyDirectionPreset(state.device, v);
});
bindDeviceInput('origin-corner', 'originCorner', String);
bindDeviceInput('write-done-pos', 'writeDonePos', String);
bindDeviceInput('offset-x', 'offsetX', Number);
bindDeviceInput('offset-y', 'offsetY', Number);
bindDeviceInput('flip-180', 'flip180', Boolean);
bindDeviceInput('auto-set-origin', 'autoSetOrigin', Boolean);

// ---- 画布工具与回放 ----
$('toggle-travel').addEventListener('change', (e) => {
  state.showTravelPaths = e.target.checked;
  preview.setShowTravel(e.target.checked);
  saveAppState(state);
});
$('zoom-in-btn').addEventListener('click', () => preview.zoomCenter(1.25));
$('zoom-out-btn').addEventListener('click', () => preview.zoomCenter(0.8));
$('zoom-fit-btn').addEventListener('click', () => preview.fitToView());

$('play-preview-btn').addEventListener('click', () => {
  if (preview.playing) preview.pausePlayback();
  else preview.playPlayback();
});
$('stop-preview-btn').addEventListener('click', () => preview.stopPlayback());
$('playback-slider').addEventListener('input', (e) => {
  preview.pausePlayback();
  preview.setPlaybackProgress(e.target.value);
});
$('playback-speed').addEventListener('change', (e) => {
  preview.setPlaybackSpeed(e.target.value);
});

window.addEventListener('keydown', (e) => {
  const tag = document.activeElement?.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
  if (e.key === '=' || e.key === '+') {
    preview.zoomCenter(1.2);
  } else if (e.key === '-') {
    preview.zoomCenter(0.82);
  } else if (e.key === '0') {
    preview.fitToView();
  } else if (e.key === ' ') {
    e.preventDefault();
    if (preview.playing) preview.pausePlayback();
    else preview.playPlayback();
  }
});

// ---- 主题与弹窗按钮 ----
$('theme-toggle-btn').addEventListener('click', () => {
  state.theme = state.theme === 'dark' ? 'light' : 'dark';
  document.documentElement.dataset.theme = state.theme;
  $('theme-toggle-btn').textContent = state.theme === 'dark' ? '☀️' : '🌙';
  saveAppState(state);
  preview.render();
});

$('open-fw-btn').addEventListener('click', () => fwDialog.open());
$('open-esp-btn').addEventListener('click', () => espDialog.open());
$('open-gcode-btn').addEventListener('click', () => gcodeDialog.open(currentGcodeResult, activePageIndex));

// ---- 设备连接与 Grbl 事件 ----
$('connect-btn').addEventListener('click', async () => {
  if (controller.isConnected) {
    await controller.disconnect();
    return;
  }

  const mode = state.device.transportMode || 'serial';
  $('connect-btn').disabled = true;
  try {
    if (mode === 'serial') {
      await controller.connect(serialTransport, { baudRate: state.device.baudRate || 115200 });
      showToast('USB 串口连接成功', 'success');
    } else if (mode === 'wifi') {
      await controller.connect(wifiTransport, {
        host: state.device.wifiHost,
        httpPort: state.device.wifiHttpPort || 80,
        wsPort: state.device.wifiWsPort || 81,
      });
      showToast(`Wi-Fi 控制板 ${state.device.wifiHost} 连接成功`, 'success');
    } else {
      await controller.connect(simTransport);
      showToast('已连接虚拟 Grbl_ESP32 模拟器', 'success');
    }
  } catch (err) {
    showToast(err.message, 'error');
    appendLog('err', err.message);
  } finally {
    $('connect-btn').disabled = false;
  }
});

controller.addEventListener('connection', (ev) => {
  const { connected, info } = ev.detail;
  $('connect-btn').textContent = connected ? '断开连接' : '连接设备';
  $('connect-btn').classList.toggle('btn-danger', connected);
  $('connect-btn').classList.toggle('btn-primary', !connected);
  if (info) appendLog('sys', info);
});

controller.addEventListener('log', (ev) => {
  appendLog(ev.detail.dir, ev.detail.text);
});

controller.addEventListener('status', (ev) => {
  const st = ev.detail;
  const pill = $('machine-state-pill');
  const labelMap = {
    Disconnected: '未连接',
    Idle: '空闲 Idle',
    Run: '运行中 Run',
    Jog: '点动 Jog',
    Hold: '已暂停 Hold',
    Alarm: '报警 Alarm',
  };
  pill.textContent = labelMap[st.state] || st.state;
  pill.className = 'state-pill';
  if (st.state === 'Disconnected') pill.classList.add('state-disconnected');
  else if (st.state === 'Idle') pill.classList.add('state-idle');
  else if (st.state === 'Hold') pill.classList.add('state-hold');
  else if (st.state === 'Alarm') pill.classList.add('state-alarm');
  else pill.classList.add('state-run');

  const w = st.wpos || { x: 0, y: 0, z: 0 };
  $('coord-readout').textContent = `X: ${w.x.toFixed(3)}  Y: ${w.y.toFixed(3)}  Z: ${w.z.toFixed(3)}`;
  preview.setMachineHeadFromStatus(st, state.device);
});

controller.addEventListener('jobstate', (ev) => {
  const { running, paused, sent, total } = ev.detail;
  $('start-write-btn').disabled = running;
  $('pause-write-btn').disabled = !running;
  $('stop-write-btn').disabled = !running;
  $('pause-write-btn').textContent = paused ? '▶ 继续' : '⏸ 暂停';

  if (typeof sent === 'number' && typeof total === 'number' && total > 0) {
    const pct = Math.round((sent / total) * 100);
    $('job-progress-bar').style.width = `${pct}%`;
    $('job-progress-text').textContent = paused ? `已暂停 (${pct}%)` : `${sent}/${total} (${pct}%)`;
  } else if (!running) {
    $('job-progress-text').textContent = '就绪';
  }
});

controller.addEventListener('jobdone', () => {
  $('job-progress-bar').style.width = '100%';
  $('job-progress-text').textContent = '书写完成 100%';
  showToast('当前页面书写任务已完成！', 'success');
});

// ---- 书写控制、巡边与点动 ----
$('start-write-btn').addEventListener('click', async () => {
  if (!controller.isConnected) {
    showToast('请先连接控制板（或切换到“内置模拟器”试跑）', 'warning');
    return;
  }
  const lines = currentGcodeResult.lines || [];
  if (lines.length === 0) {
    showToast('当前页没有可书写的笔画内容', 'warning');
    return;
  }
  try {
    await controller.runJob(lines);
  } catch (err) {
    if (!String(err.message).includes('停止')) {
      showToast(err.message, 'error');
    }
  }
});

$('pause-write-btn').addEventListener('click', async () => {
  if (controller.isJobPaused) {
    await controller.cycleStart();
  } else {
    await controller.feedHold();
  }
});

$('stop-write-btn').addEventListener('click', async () => {
  await controller.softReset({ unlockAfter: true });
  $('job-progress-bar').style.width = '0%';
  $('job-progress-text').textContent = '已急停复位';
  showToast('已发送急停软复位并尝试解锁', 'warning');
});

$('patrol-btn').addEventListener('click', async () => {
  if (!controller.isConnected) {
    showToast('请先连接设备', 'warning');
    return;
  }
  const page = pages[activePageIndex];
  if (!page || page.strokes.length === 0) {
    showToast('当前页无内容边界可巡边', 'warning');
    return;
  }
  const lines = generatePatrolGcode(page.bounds, page.widthMm, page.heightMm, state.device);
  try {
    showToast('开始抬笔巡边...', 'info');
    await controller.runJob(lines);
  } catch (err) {
    showToast(err.message, 'error');
  }
});

$('pen-toggle-btn').addEventListener('click', async () => {
  if (!controller.isConnected) {
    showToast('请先连接设备', 'warning');
    return;
  }
  const pen = buildPenCommands(state.device);
  const cmds = penIsDownTest ? pen.up : pen.down;
  try {
    for (const c of cmds) {
      await controller.sendCommand(c);
    }
    penIsDownTest = !penIsDownTest;
    $('pen-toggle-btn').textContent = penIsDownTest ? '✒️ 抬笔复位' : '✒️ 落笔测试';
  } catch (err) {
    showToast(err.message, 'error');
  }
});

document.querySelectorAll('[data-jog]').forEach((btn) => {
  btn.addEventListener('click', async () => {
    if (!controller.isConnected) {
      showToast('请先连接设备', 'warning');
      return;
    }
    const action = btn.dataset.jog;
    const step = Number($('jog-step').value || 10);
    const feed = Number(state.device.jogFeed || 5000);

    try {
      if (action === 'setorigin') {
        await controller.setOrigin(false);
        showToast('已将当前 XY 坐标设为原点 (G92 X0 Y0)', 'success');
      } else if (action === 'home') {
        await controller.sendCommand('G90 G0 X0 Y0');
      } else if (action === 'unlock') {
        await controller.unlock();
        showToast('已发送 $X 解锁指令', 'success');
      } else if (action === 'zup') {
        await controller.jog({ dz: Math.min(5, step), feed });
      } else if (action === 'zdown') {
        await controller.jog({ dz: -Math.min(5, step), feed });
      } else {
        // 屏幕方向点动遵循当前方向映射
        const d = state.device;
        const move = { dx: 0, dy: 0, feed };
        const screenDx = action === 'right' ? step : action === 'left' ? -step : 0;
        const screenDy = action === 'down' ? step : action === 'up' ? -step : 0;
        if (screenDx !== 0) {
          const axis = (d.pageXAxis || 'X').toUpperCase();
          const val = screenDx * Number(d.pageXSign ?? 1);
          if (axis === 'X') move.dx = val;
          else move.dy = val;
        }
        if (screenDy !== 0) {
          const axis = (d.pageYAxis || 'Y').toUpperCase();
          const val = screenDy * Number(d.pageYSign ?? -1);
          if (axis === 'X') move.dx = val;
          else move.dy = val;
        }
        await controller.jog(move);
      }
    } catch (err) {
      showToast(err.message, 'error');
    }
  });
});

$('home-all-btn').addEventListener('click', async () => {
  if (!controller.isConnected) return showToast('请先连接设备', 'warning');
  try {
    await controller.home('');
    showToast('全轴归零完成', 'success');
  } catch (err) {
    showToast(err.message, 'error');
  }
});

$('home-z-btn').addEventListener('click', async () => {
  if (!controller.isConnected) return showToast('请先连接设备', 'warning');
  try {
    await controller.home('Z');
    showToast('Z 轴抬笔归零完成', 'success');
  } catch (err) {
    showToast(err.message, 'error');
  }
});

// ---- 控制台命令行 ----
$('clear-log-btn').addEventListener('click', () => {
  $('console-log').innerHTML = '';
});

$('console-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const cmd = $('console-cmd-input').value.trim();
  if (!cmd) return;
  if (!controller.isConnected) {
    showToast('请先连接设备', 'warning');
    return;
  }
  $('console-cmd-input').value = '';
  try {
    if (cmd === '?') await controller.queryStatus();
    else if (cmd === '!') await controller.feedHold();
    else if (cmd === '~') await controller.cycleStart();
    else await controller.sendCommand(cmd, { timeoutMs: 8000 });
  } catch (err) {
    showToast(err.message, 'error');
  }
});

// ---- 初始化启动 ----
syncControlsFromState();
appendLog('sys', 'Grbl_ESP32 Web Writer 已启动。支持 USB 串口、Wi-Fi 扩展及内置模拟器测试。');
rebuildDocument({ resetPlayback: true });
