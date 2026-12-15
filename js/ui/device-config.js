import { DIRECTION_PRESETS } from '../grbl/gcode.js';
import {
  createCompositionPageBox,
  createFullPageTextBox,
  createReceiptDemoBoxes,
} from '../layout/templates.js';

const STORAGE_KEY = 'grbl_esp32_web_writer_v1';
const STATE_VERSION = 2;
const ASSET_DB_NAME = 'GrblWriterAssetStore';
const ASSET_DB_VERSION = 2;
export const ASSET_STORE_NAME = 'assets';
export const FONT_STORE_NAME = 'fonts';
const BG_ASSET_KEY = 'page_bg';

export const DEFAULT_SIGNER_BINDINGS = [
  { id: 'kv_1', key: '张三', fontId: 'web:hongleixingshu', useSignature: false, skewDeg: 3, sizeScale: 1.05, tpsStrength: 0.42, offsetXMm: 0, offsetYMm: 0 },
  { id: 'kv_2', key: '李四', fontId: 'web:zhimangxing', useSignature: false, skewDeg: -2, sizeScale: 1.0, tpsStrength: 0.38, offsetXMm: 0, offsetYMm: 0 },
  { id: 'kv_3', key: '王五', fontId: 'web:slideyouran', useSignature: false, skewDeg: 1.5, sizeScale: 0.96, tpsStrength: 0.32, offsetXMm: 0, offsetYMm: 0 },
  { id: 'kv_4', key: '赵六', fontId: 'web:yozai', useSignature: false, skewDeg: 4, sizeScale: 1.0, tpsStrength: 0.4, offsetXMm: 0, offsetYMm: 0 },
];

export const SPEED_PROFILES = {
  fine: {
    label: '精写模式（高保真笔锋）',
    writeSpeed: 5500,
    travelSpeed: 8500,
    simplifyToleranceMm: 0.04,
    connectGapMm: 0,
    compactGcode: false,
    pauseOnPenUp: true,
    optimizeBoxOrder: true,
  },
  standard: {
    label: '标准均衡（推荐）',
    writeSpeed: 8500,
    travelSpeed: 12000,
    simplifyToleranceMm: 0.1,
    connectGapMm: 0.5,
    compactGcode: true,
    pauseOnPenUp: false,
    optimizeBoxOrder: true,
  },
  fast: {
    label: '极速批量（高效连写）',
    writeSpeed: 12500,
    travelSpeed: 16000,
    simplifyToleranceMm: 0.16,
    connectGapMm: 1.1,
    compactGcode: true,
    pauseOnPenUp: false,
    optimizeBoxOrder: true,
  },
};

export const DEFAULT_AUTOFEED_ERRORS = [
  {
    id: 'err_90',
    code: 'error:90',
    msgMatch: 'error=90',
    label: '缺纸（自动换纸失败，请补纸）',
    action: 'pause_refill',
    enabled: true,
  },
];

export const BATCH_PIPELINE_PRESETS = {
  manual: {
    name: '手动弹窗换纸（默认）',
    skipDefaultPageEndOrigin: false,
    unlockOnRetry: false,
    beforeBatch: [],
    beforePage: [],
    betweenPages: [
      {
        id: 'st_manual_pause',
        type: 'pause',
        label: '手动换纸确认',
        promptText: '',
        enabled: true,
        runOnLastPage: false,
      },
    ],
    afterBatch: [],
  },
  autofeed_between: {
    name: '自动换页（页间发送 G90G0 X0Y0 等反馈）',
    skipDefaultPageEndOrigin: true,
    unlockOnRetry: false,
    beforeBatch: [],
    beforePage: [],
    betweenPages: [
      {
        id: 'st_af_change',
        type: 'gcode',
        label: '自动换纸',
        gcode: 'G90G0 X0Y0',
        timeoutSec: 30,
        waitIdle: true,
        enabled: true,
        runOnLastPage: false,
      },
      {
        id: 'st_af_wait',
        type: 'delay',
        label: '稳纸延时',
        delayMs: 300,
        enabled: true,
        runOnLastPage: false,
      },
    ],
    afterBatch: [],
  },
  autofeed_full: {
    name: '全自动（批前上纸 + 页间换纸 + 末页吐纸）',
    skipDefaultPageEndOrigin: true,
    unlockOnRetry: false,
    beforeBatch: [
      {
        id: 'st_af_load',
        type: 'gcode',
        label: '首张自动上纸',
        gcode: 'G90G0 X0Y0',
        timeoutSec: 30,
        waitIdle: true,
        enabled: true,
      },
    ],
    beforePage: [],
    betweenPages: [
      {
        id: 'st_af_each',
        type: 'gcode',
        label: '自动换纸/吐纸',
        gcode: 'G90G0 X0Y0',
        timeoutSec: 30,
        waitIdle: true,
        enabled: true,
        runOnLastPage: true,
      },
      {
        id: 'st_af_delay',
        type: 'delay',
        label: '稳纸延时',
        delayMs: 300,
        enabled: true,
        runOnLastPage: true,
      },
    ],
    afterBatch: [],
  },
};

function normalizePipelineStep(step, idx = 0) {
  const validTypes = new Set(['gcode', 'delay', 'pause', 'patrol']);
  const type = validTypes.has(step?.type) ? step.type : 'gcode';
  return {
    id: String(step?.id || `step_${Date.now().toString(36)}_${idx}`),
    type,
    label: String(step?.label || ''),
    gcode: typeof step?.gcode === 'string' ? step.gcode : type === 'gcode' ? 'G90G0 X0Y0' : '',
    timeoutSec: Math.max(3, Math.min(300, Number(step?.timeoutSec ?? 30) || 30)),
    waitIdle: step?.waitIdle !== false,
    delayMs: Math.max(0, Math.min(60000, Number(step?.delayMs ?? 300) || 0)),
    promptText: String(step?.promptText || ''),
    enabled: step?.enabled !== false,
    runOnLastPage: Boolean(step?.runOnLastPage),
  };
}

export function createBatchPipelinePreset(presetKey = 'manual') {
  const src = BATCH_PIPELINE_PRESETS[presetKey] || BATCH_PIPELINE_PRESETS.manual;
  return {
    presetKey: BATCH_PIPELINE_PRESETS[presetKey] ? presetKey : 'manual',
    skipDefaultPageEndOrigin: Boolean(src.skipDefaultPageEndOrigin),
    unlockOnRetry: Boolean(src.unlockOnRetry),
    beforeBatch: (src.beforeBatch || []).map((s, i) => normalizePipelineStep(s, i)),
    beforePage: (src.beforePage || []).map((s, i) => normalizePipelineStep(s, i)),
    betweenPages: (src.betweenPages || []).map((s, i) => normalizePipelineStep(s, i)),
    afterBatch: (src.afterBatch || []).map((s, i) => normalizePipelineStep(s, i)),
  };
}

export function normalizeBatchPipeline(raw) {
  if (!raw || typeof raw !== 'object') return createBatchPipelinePreset('manual');
  const presetKey = raw.presetKey || 'custom';
  return {
    presetKey,
    skipDefaultPageEndOrigin: Boolean(raw.skipDefaultPageEndOrigin),
    unlockOnRetry: Boolean(raw.unlockOnRetry),
    beforeBatch: Array.isArray(raw.beforeBatch) ? raw.beforeBatch.map(normalizePipelineStep) : [],
    beforePage: Array.isArray(raw.beforePage) ? raw.beforePage.map(normalizePipelineStep) : [],
    betweenPages: Array.isArray(raw.betweenPages) ? raw.betweenPages.map(normalizePipelineStep) : [],
    afterBatch: Array.isArray(raw.afterBatch) ? raw.afterBatch.map(normalizePipelineStep) : [],
  };
}

export function normalizeCustomErrorRule(rule, idx = 0) {
  const actions = new Set(['pause_refill', 'abort', 'warn']);
  return {
    id: String(rule?.id || `err_${Date.now().toString(36)}_${idx}`),
    code: String(rule?.code || '').trim(),
    msgMatch: String(rule?.msgMatch || '').trim(),
    label: String(rule?.label || '').trim() || '自定义固件异常',
    action: actions.has(rule?.action) ? rule.action : 'pause_refill',
    enabled: rule?.enabled !== false,
  };
}

export const DEVICE_PRESETS = {
  grbl_esp32_stepper: {
    presetName: '通用 Grbl_ESP32（步进 Z 轴）',
    transportMode: 'serial',
    baudRate: 115200,
    sendMode: 'buffered',
    wifiHost: '192.168.1.100',
    wifiHttpPort: 80,
    wifiWsPort: 81,
    bluetoothProfile: 'auto',
    bluetoothMtu: 20,
    penType: 'stepper',
    penUp: 0,
    penDown: -2.0,
    penSpeed: 7000,
    pauseTime: 0,
    customPenUp: 'G0 Z0',
    customPenDown: 'G1 Z-2 F5000',
    speedProfile: 'standard',
    writeSpeed: 8000,
    travelSpeed: 10000,
    simplifyToleranceMm: 0.1,
    connectGapMm: 0.5,
    compactGcode: true,
    pauseOnPenUp: false,
    optimizeBoxOrder: true,
    rapidMode: 'G0',
    jogStepMm: 10,
    jogFeed: 5000,
    directionPreset: 'vertical_down_neg',
    landscapeRotateMode: 'cw90',
    pageXAxis: 'X',
    pageXSign: 1,
    pageYAxis: 'Y',
    pageYSign: -1,
    originCorner: 'top-left',
    flip180: false,
    offsetX: 0,
    offsetY: 0,
    autoSetOrigin: false,
    writeDonePos: 'origin',
    customEndGcode: '',
    paperChangeCmd: '',
    paperChangeTimeoutSec: 30,
    paperChangeWaitIdle: true,
    customErrors: [],
  },
  grbl_esp32_servo: {
    presetName: '通用 Grbl_ESP32（舵机 / 电磁铁 M3）',
    baudRate: 115200,
    sendMode: 'buffered',
    wifiHost: '192.168.1.100',
    wifiHttpPort: 80,
    wifiWsPort: 81,
    bluetoothProfile: 'auto',
    bluetoothMtu: 20,
    penType: 'servo',
    penUp: 0,
    penDown: 255,
    penSpeed: 7000,
    pauseTime: 0.08,
    customPenUp: 'M3 S0',
    customPenDown: 'M3 S255',
    speedProfile: 'standard',
    writeSpeed: 7000,
    travelSpeed: 9000,
    simplifyToleranceMm: 0.1,
    connectGapMm: 0.4,
    compactGcode: true,
    pauseOnPenUp: false,
    optimizeBoxOrder: true,
    rapidMode: 'G0',
    jogStepMm: 10,
    jogFeed: 5000,
    directionPreset: 'vertical_down_neg',
    landscapeRotateMode: 'cw90',
    pageXAxis: 'X',
    pageXSign: 1,
    pageYAxis: 'Y',
    pageYSign: -1,
    originCorner: 'top-left',
    flip180: false,
    offsetX: 0,
    offsetY: 0,
    autoSetOrigin: false,
    writeDonePos: 'origin',
    customEndGcode: '',
    paperChangeCmd: '',
    paperChangeTimeoutSec: 30,
    paperChangeWaitIdle: true,
    customErrors: [],
  },
  grbl_esp32_autofeed: {
    presetName: 'Grbl_ESP32（自动换页衍生型号）',
    baudRate: 115200,
    sendMode: 'buffered',
    wifiHost: '192.168.1.100',
    wifiHttpPort: 80,
    wifiWsPort: 81,
    bluetoothProfile: 'auto',
    bluetoothMtu: 20,
    penType: 'stepper',
    penUp: 0,
    penDown: -2.0,
    penSpeed: 7000,
    pauseTime: 0,
    customPenUp: 'G0 Z0',
    customPenDown: 'G1 Z-2 F5000',
    speedProfile: 'standard',
    writeSpeed: 8000,
    travelSpeed: 10000,
    simplifyToleranceMm: 0.1,
    connectGapMm: 0.5,
    compactGcode: true,
    pauseOnPenUp: false,
    optimizeBoxOrder: true,
    rapidMode: 'G0',
    jogStepMm: 10,
    jogFeed: 5000,
    directionPreset: 'vertical_down_neg',
    landscapeRotateMode: 'cw90',
    pageXAxis: 'X',
    pageXSign: 1,
    pageYAxis: 'Y',
    pageYSign: -1,
    originCorner: 'top-left',
    flip180: false,
    offsetX: 0,
    offsetY: 0,
    autoSetOrigin: false,
    writeDonePos: 'none',
    customEndGcode: '',
    paperChangeCmd: 'G90G0 X0Y0',
    paperChangeTimeoutSec: 30,
    paperChangeWaitIdle: true,
    customErrors: DEFAULT_AUTOFEED_ERRORS.map((e) => ({ ...e })),
  },
};

export const DEFAULT_LAYOUT_CONFIG = {
  paperPreset: 'A4',
  customWidthMm: 210,
  customHeightMm: 297,
  landscape: false,
  pageGuideStyle: 'ruled', // 'none' | 'ruled' | 'composition'
  showGuides: true,
  showFrames: true,
  marginTop: 24,
  marginBottom: 24,
  marginLeft: 18,
  marginRight: 18,
  lineHeightMm: 9,
  fontSizeMm: 6.2,
  charSpacingMm: 0.6,
  textAlign: 'left',
  firstLineIndent: true,
  compRows: 20,
  compCols: 20,
  compCellWidthMm: 8,
  compCellHeightMm: 8,
  compRowSpacingMm: 2.9,
  compColSpacingMm: 0,
  defaultFontId: 'medians:hanzi',
  fontMode: 'hanzi_medians',
  webHandwritingFont: '"Ma Shan Zheng", "KaiTi", "STKaiti", serif',
  systemFontFamily: '"KaiTi", "STKaiti", "Kaiti SC", serif',
  usePersonalGlyphs: true,
  asciiUseHershey: true,
  ttfStrokeMode: 'median_fit',
  strokeSmooth: true,
  tpsStrength: 0.18,
  sizeJitter: 0.04,
  angleJitterDeg: 1.5,
  baselineJitterMm: 0.2,
  spacingJitterMm: 0.12,
  strokeNoiseMm: 0,
  randomSeed: 2026,
  svgOffsetXMm: 20,
  svgOffsetYMm: 25,
  svgScale: 1.0,
};

export const DEFAULT_BG_CONFIG = {
  visible: true,
  opacity: 0.55,
  fitMode: 'stretch', // 'stretch' | 'contain'
  offsetXMm: 0,
  offsetYMm: 0,
  scale: 1.0,
};

export const SAMPLE_TEXT = `山高水长，笔墨随心。
欢迎使用 MakeDie Write 纯 Web 浏览器 Grbl_ESP32 写字机控制软件，支持 USB 串口、Wi-Fi、蓝牙 BLE 与物理巡边预览。

Hello MakeDie Write! Ready to write on A4 paper.`;

function migrateLegacyDefaultFontId(layout) {
  if (layout.defaultFontId) return layout.defaultFontId;
  if (layout.fontMode === 'system_skeleton') {
    const sys = String(layout.systemFontFamily || '');
    return sys.includes('Xingkai') ? 'sys:xingkai' : 'sys:kaiti';
  }
  if (layout.fontMode === 'web_handwriting') {
    const web = String(layout.webHandwritingFont || '');
    if (web.includes('Long Cang')) return 'web:longcang';
    if (web.includes('Liu Jian')) return 'web:liujianmaocao';
    if (web.includes('Ma Shan')) return 'web:mashanzheng';
    return 'web:hongleixingshu';
  }
  return 'medians:hanzi';
}

function normalizeElement(el) {
  const name = String(el?.name || '');
  const inferredKind = el?.kind || (name.includes('签名') || name.includes('收款人') ? 'signature' : 'text');
  const rawKeys = Array.isArray(el?.signerKeys)
    ? Array.from(new Set(el.signerKeys.map((k) => String(k || '').trim()).filter(Boolean)))
    : undefined;
  return {
    kind: inferredKind,
    subkind: el?.subkind || (name.includes('大写') ? 'rmb' : undefined),
    fontId: el?.fontId || 'auto',
    offsetXMm: Number(el?.offsetXMm || 0),
    offsetYMm: Number(el?.offsetYMm || 0),
    skewDeg: Number(el?.skewDeg || 0),
    tpsStrength: el?.tpsStrength ?? null,
    firstLineIndent: Boolean(el?.firstLineIndent),
    layoutStyle: el?.layoutStyle || 'flow',
    compCellMm: Number(el?.compCellMm || 8),
    compRowGapMm: Number(el?.compRowGapMm ?? 2.9),
    compColGapMm: Number(el?.compColGapMm ?? 0),
    itemGapMm: el?.itemGapMm !== undefined ? Number(el.itemGapMm) : 12,
    scatterStrength: el?.scatterStrength !== undefined ? Number(el.scatterStrength) : 1.0,
    jitterYMm: el?.jitterYMm !== undefined ? Number(el.jitterYMm) : 3.5,
    jitterXMm: el?.jitterXMm !== undefined ? Number(el.jitterXMm) : 3.0,
    sizeJitterPct: el?.sizeJitterPct !== undefined ? Number(el.sizeJitterPct) : 15,
    gapJitterMm: el?.gapJitterMm !== undefined ? Number(el.gapJitterMm) : 4.0,
    lineGapJitterMm: el?.lineGapJitterMm !== undefined ? Number(el.lineGapJitterMm) : 3.0,
    randomSeed: el?.randomSeed !== undefined ? Number(el.randomSeed) : 0,
    autoPaginate: Boolean(el?.autoPaginate),
    allowOverflow: Boolean(el?.allowOverflow),
    ...el,
    ...(rawKeys !== undefined ? { signerKeys: rawKeys } : {}),
  };
}

export function createDocPage(elements = [], id = null, bgAssetKey = null) {
  return {
    id: String(id || `pg_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`),
    elements: Array.isArray(elements) ? elements.map(normalizeElement) : [],
    bgAssetKey: bgAssetKey ? String(bgAssetKey) : null,
  };
}

export function normalizeDocPages(rawPages, fallbackElements = []) {
  if (Array.isArray(rawPages) && rawPages.length > 0) {
    return rawPages.map((pg, idx) =>
      createDocPage(
        Array.isArray(pg?.elements) ? pg.elements : [],
        pg?.id || `pg_${idx + 1}`,
        pg?.bgAssetKey || null
      )
    );
  }
  return [createDocPage(fallbackElements && fallbackElements.length > 0 ? fallbackElements : [createFullPageTextBox('')], 'pg_1', null)];
}

export function loadAppState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      const layout = { ...DEFAULT_LAYOUT_CONFIG, ...(parsed.layout || {}) };
      layout.defaultFontId = migrateLegacyDefaultFontId(parsed.layout || {});

      let elements = null;
      if (parsed.stateVersion === STATE_VERSION && Array.isArray(parsed.elements)) {
        elements = parsed.elements.map(normalizeElement);
      } else {
        // v1 -> v2 自动迁移
        const oldTpl = parsed.layout?.templateType;
        if (oldTpl === 'freeform' && Array.isArray(parsed.textBoxes) && parsed.textBoxes.length > 0) {
          elements = parsed.textBoxes.map(normalizeElement);
          layout.pageGuideStyle = 'none';
        } else if (oldTpl === 'composition') {
          elements = [createCompositionPageBox(typeof parsed.text === 'string' ? parsed.text : SAMPLE_TEXT)];
          layout.pageGuideStyle = 'composition';
        } else {
          elements = [createFullPageTextBox(typeof parsed.text === 'string' ? parsed.text : SAMPLE_TEXT)];
          layout.pageGuideStyle = oldTpl === 'blank' ? 'none' : 'ruled';
        }
      }

      if (!elements || elements.length === 0) {
        elements = [createFullPageTextBox('')];
      }

      const sanitizedDevice = sanitizeDeviceAxes({
        ...DEVICE_PRESETS.grbl_esp32_stepper,
        ...(parsed.device || {}),
      });
      sanitizedDevice.paperChangeCmd =
        typeof sanitizedDevice.paperChangeCmd === 'string' ? sanitizedDevice.paperChangeCmd : '';
      sanitizedDevice.paperChangeTimeoutSec = Math.max(
        3,
        Math.min(300, Number(sanitizedDevice.paperChangeTimeoutSec ?? 30) || 30)
      );
      sanitizedDevice.paperChangeWaitIdle = sanitizedDevice.paperChangeWaitIdle !== false;
      sanitizedDevice.landscapeRotateMode = ['cw90', 'ccw90', 'none'].includes(
        sanitizedDevice.landscapeRotateMode
      )
        ? sanitizedDevice.landscapeRotateMode
        : 'cw90';
      sanitizedDevice.customErrors = Array.isArray(sanitizedDevice.customErrors)
        ? sanitizedDevice.customErrors.map(normalizeCustomErrorRule)
        : [];

      const customDevicePresets =
        parsed.customDevicePresets && typeof parsed.customDevicePresets === 'object'
          ? parsed.customDevicePresets
          : {};

      let storedMode = 'auto';
      try {
        const m = localStorage.getItem('grbl_writer_theme_mode_v1');
        if (m === 'light' || m === 'dark' || m === 'auto') storedMode = m;
        else if (parsed.theme === 'dark') storedMode = 'dark';
      } catch {
        // ignore
      }

      const safePresetKey =
        parsed.devicePresetKey &&
        (DEVICE_PRESETS[parsed.devicePresetKey] || customDevicePresets[parsed.devicePresetKey])
          ? parsed.devicePresetKey
          : 'grbl_esp32_stepper';

      const rawBatch = parsed.batchMode || { enabled: false, rawText: '', columns: [], rows: [] };
      const batchMode = {
        enabled: Boolean(rawBatch.enabled),
        rawText: typeof rawBatch.rawText === 'string' ? rawBatch.rawText : '',
        columns: Array.isArray(rawBatch.columns) ? rawBatch.columns : [],
        rows: Array.isArray(rawBatch.rows) ? rawBatch.rows : [],
        pipeline: normalizeBatchPipeline(rawBatch.pipeline),
      };

      const docPages = normalizeDocPages(parsed.docPages, elements);

      return {
        stateVersion: STATE_VERSION,
        theme: storedMode,
        docPages,
        elements: docPages[0].elements,
        signerBindings:
          Array.isArray(parsed.signerBindings)
            ? parsed.signerBindings.map((b) => ({ offsetXMm: 0, offsetYMm: 0, ...b }))
            : DEFAULT_SIGNER_BINDINGS.map((b) => ({ ...b })),
        background: { ...DEFAULT_BG_CONFIG, ...(parsed.background || {}) },
        devicePresetKey: safePresetKey,
        customDevicePresets,
        device: sanitizedDevice,
        layout,
        batchMode,
        showTravelPaths: parsed.showTravelPaths !== false,
      };
    }
  } catch {
    // ignore corrupted local storage
  }
  const hasSerial = typeof navigator !== 'undefined' && 'serial' in navigator;
  const initPages = normalizeDocPages(null, [createFullPageTextBox(SAMPLE_TEXT)]);
  return {
    stateVersion: STATE_VERSION,
    theme: 'auto',
    docPages: initPages,
    elements: initPages[0].elements,
    signerBindings: DEFAULT_SIGNER_BINDINGS.map((b) => ({ ...b })),
    background: { ...DEFAULT_BG_CONFIG },
    devicePresetKey: 'grbl_esp32_stepper',
    customDevicePresets: {},
    device: {
      ...DEVICE_PRESETS.grbl_esp32_stepper,
      customErrors: [],
      transportMode: hasSerial ? 'serial' : 'wifi',
    },
    layout: { ...DEFAULT_LAYOUT_CONFIG },
    batchMode: {
      enabled: false,
      rawText: '',
      columns: [],
      rows: [],
      pipeline: createBatchPipelinePreset('manual'),
    },
    showTravelPaths: true,
  };
}

export function saveAppState(state) {
  try {
    const docPages = Array.isArray(state.docPages) && state.docPages.length > 0
      ? state.docPages
      : normalizeDocPages(null, state.elements || []);
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        stateVersion: STATE_VERSION,
        docPages,
        elements: docPages[0]?.elements || state.elements || [],
        signerBindings: state.signerBindings,
        background: state.background,
        devicePresetKey: state.devicePresetKey,
        customDevicePresets: state.customDevicePresets || {},
        device: state.device,
        layout: state.layout,
        batchMode: state.batchMode,
        showTravelPaths: state.showTravelPaths,
      })
    );
  } catch {
    // ignore quota errors
  }
}

export function exportDeviceConfigJson(device, presetName = '自定义机器预设') {
  return JSON.stringify(
    {
      format: 'makedie-write-device-config-v1',
      presetName,
      device: device || {},
    },
    null,
    2
  );
}

export function parseDeviceConfigJson(jsonText) {
  const data = JSON.parse(jsonText);
  const dev = data?.device || data;
  if (!dev || typeof dev !== 'object' || (!dev.penType && !dev.paperChangeCmd && !dev.writeSpeed)) {
    throw new Error('无效的机器配置 JSON 文件');
  }
  const clean = sanitizeDeviceAxes({
    ...DEVICE_PRESETS.grbl_esp32_stepper,
    ...dev,
  });
  clean.landscapeRotateMode = ['cw90', 'ccw90', 'none'].includes(clean.landscapeRotateMode)
    ? clean.landscapeRotateMode
    : 'cw90';
  clean.customErrors = Array.isArray(clean.customErrors)
    ? clean.customErrors.map(normalizeCustomErrorRule)
    : [];
  return {
    presetName: String(data?.presetName || dev.presetName || '导入机器预设').trim(),
    device: clean,
  };
}

export function detectDirectionPreset(deviceConfig) {
  if (!deviceConfig) return 'vertical_down_neg';
  const xAxis = String(deviceConfig.pageXAxis || 'X').toUpperCase();
  const xSign = Number(deviceConfig.pageXSign ?? 1) < 0 ? -1 : 1;
  const yAxis = String(deviceConfig.pageYAxis || 'Y').toUpperCase();
  const ySign = Number(deviceConfig.pageYSign ?? -1) < 0 ? -1 : 1;
  for (const [key, preset] of Object.entries(DIRECTION_PRESETS)) {
    if (
      preset.pageXAxis === xAxis &&
      preset.pageXSign === xSign &&
      preset.pageYAxis === yAxis &&
      preset.pageYSign === ySign
    ) {
      return key;
    }
  }
  return 'custom';
}

export function sanitizeDeviceAxes(deviceConfig) {
  const xAxis = String(deviceConfig.pageXAxis || 'X').toUpperCase() === 'Y' ? 'Y' : 'X';
  let yAxis = String(deviceConfig.pageYAxis || 'Y').toUpperCase() === 'Y' ? 'Y' : 'X';
  if (yAxis === xAxis) {
    yAxis = xAxis === 'X' ? 'Y' : 'X';
  }
  deviceConfig.pageXAxis = xAxis;
  deviceConfig.pageYAxis = yAxis;
  deviceConfig.pageXSign = Number(deviceConfig.pageXSign ?? 1) < 0 ? -1 : 1;
  deviceConfig.pageYSign = Number(deviceConfig.pageYSign ?? -1) < 0 ? -1 : 1;
  deviceConfig.directionPreset = detectDirectionPreset(deviceConfig);
  return deviceConfig;
}

export function applyDirectionPreset(deviceConfig, presetKey) {
  if (presetKey === 'custom') {
    deviceConfig.directionPreset = 'custom';
    return;
  }
  const p = DIRECTION_PRESETS[presetKey];
  if (!p) return;
  deviceConfig.directionPreset = presetKey;
  deviceConfig.pageXAxis = p.pageXAxis;
  deviceConfig.pageXSign = p.pageXSign;
  deviceConfig.pageYAxis = p.pageYAxis;
  deviceConfig.pageYSign = p.pageYSign;
}

// ---- IndexedDB 页面背景图持久化 ----

let assetDbPromise = null;

export function openAssetDb() {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  if (assetDbPromise) return assetDbPromise;
  assetDbPromise = new Promise((resolve) => {
    try {
      const req = indexedDB.open(ASSET_DB_NAME, ASSET_DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(ASSET_STORE_NAME)) {
          db.createObjectStore(ASSET_STORE_NAME);
        }
        if (!db.objectStoreNames.contains(FONT_STORE_NAME)) {
          db.createObjectStore(FONT_STORE_NAME);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return assetDbPromise;
}

export async function saveBackgroundImage(dataUrl, assetKey = BG_ASSET_KEY) {
  const db = await openAssetDb();
  if (!db) return;
  const key = String(assetKey || BG_ASSET_KEY);
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(ASSET_STORE_NAME, 'readwrite');
      tx.objectStore(ASSET_STORE_NAME).put(dataUrl, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function loadBackgroundImage(assetKey = BG_ASSET_KEY) {
  const db = await openAssetDb();
  if (!db) return null;
  const key = String(assetKey || BG_ASSET_KEY);
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(ASSET_STORE_NAME, 'readonly');
      const req = tx.objectStore(ASSET_STORE_NAME).get(key);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function clearBackgroundImage(assetKey = BG_ASSET_KEY) {
  const db = await openAssetDb();
  if (!db) return;
  const key = String(assetKey || BG_ASSET_KEY);
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(ASSET_STORE_NAME, 'readwrite');
      tx.objectStore(ASSET_STORE_NAME).delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

// ---- 模板 / 页面 JSON 导出 / 导入 ----

export function exportReceiptTemplateJson(state, bgDataUrl, pageBgMap = null) {
  const docPages = Array.isArray(state.docPages) && state.docPages.length > 0
    ? state.docPages
    : normalizeDocPages(null, state.elements || []);
  const payload = {
    format: 'grbl-writer-form-template-v2',
    paperPreset: state.layout.paperPreset,
    customWidthMm: state.layout.customWidthMm,
    customHeightMm: state.layout.customHeightMm,
    landscape: state.layout.landscape,
    pageGuideStyle: state.layout.pageGuideStyle,
    background: state.background,
    backgroundImageDataUrl: bgDataUrl || null,
    pageBackgroundDataUrls: pageBgMap || null,
    docPages,
    elements: docPages[0]?.elements || state.elements || [],
    signerBindings: state.signerBindings || [],
  };
  return JSON.stringify(payload, null, 2);
}

export function parseReceiptTemplateJson(jsonText) {
  const data = JSON.parse(jsonText);
  const rawDocPages = Array.isArray(data?.docPages) && data.docPages.length > 0 ? data.docPages : null;
  const rawEls = rawDocPages
    ? rawDocPages[0]?.elements || []
    : Array.isArray(data?.elements)
      ? data.elements
      : Array.isArray(data?.textBoxes)
        ? data.textBoxes
        : null;
  if (!rawEls && !rawDocPages) {
    throw new Error('无效的模板 JSON：缺少 docPages、elements 或 textBoxes 字段');
  }
  const normalizedEls = (rawEls || []).map(normalizeElement);
  return {
    ...data,
    docPages: normalizeDocPages(rawDocPages, normalizedEls),
    elements: normalizedEls,
  };
}

export function exportSignerBindingsJson(bindings, signaturesObj = {}) {
  return JSON.stringify(
    {
      format: 'grbl-writer-signer-kv-v1',
      signerBindings: Array.isArray(bindings) ? bindings : [],
      signatures: signaturesObj || {},
    },
    null,
    2
  );
}

export function parseSignerBindingsJson(jsonText) {
  const data = JSON.parse(jsonText);
  if (!data || !Array.isArray(data.signerBindings)) {
    throw new Error('无效的签字人 KV 配置 JSON：缺少 signerBindings 数组');
  }
  return data;
}
