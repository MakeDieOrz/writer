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

export const DEVICE_PRESETS = {
  grbl_esp32_stepper: {
    presetName: '通用 Grbl_ESP32（步进 Z 轴）',
    transportMode: 'serial',
    baudRate: 115200,
    sendMode: 'buffered',
    wifiHost: '192.168.1.100',
    wifiHttpPort: 80,
    wifiWsPort: 81,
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
  },
  grbl_esp32_servo: {
    presetName: '通用 Grbl_ESP32（舵机 / 电磁铁 M3）',
    baudRate: 115200,
    sendMode: 'buffered',
    wifiHost: '192.168.1.100',
    wifiHttpPort: 80,
    wifiWsPort: 81,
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
  },
  chixie_esp32_compat: {
    presetName: '炽写 ESP32 兼容预设',
    baudRate: 115200,
    sendMode: 'buffered',
    wifiHost: '192.168.1.100',
    wifiHttpPort: 80,
    wifiWsPort: 81,
    penType: 'stepper',
    penUp: 0,
    penDown: -3.0,
    penSpeed: 7000,
    pauseTime: 0,
    customPenUp: 'G1 G90 Z0 F7000',
    customPenDown: 'G1 G90 Z-3 F7000',
    speedProfile: 'standard',
    writeSpeed: 8000,
    travelSpeed: 9000,
    simplifyToleranceMm: 0.1,
    connectGapMm: 0.5,
    compactGcode: true,
    pauseOnPenUp: false,
    optimizeBoxOrder: true,
    rapidMode: 'G0',
    jogStepMm: 10,
    jogFeed: 5000,
    directionPreset: 'vertical_flipped',
    pageXAxis: 'X',
    pageXSign: -1,
    pageYAxis: 'Y',
    pageYSign: 1,
    originCorner: 'top-left',
    flip180: false,
    offsetX: 0,
    offsetY: 0,
    autoSetOrigin: false,
    writeDonePos: 'origin',
    customEndGcode: '',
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
这是一套运行在纯 Web 浏览器中的 Grbl_ESP32 写字机控制软件，支持 USB 串口直连、Wi-Fi 扩展控制与物理巡边预览。

Hello Grbl_ESP32! Ready to write on A4 paper.`;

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
    ...el,
    ...(rawKeys !== undefined ? { signerKeys: rawKeys } : {}),
  };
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

      let storedMode = 'auto';
      try {
        const m = localStorage.getItem('grbl_writer_theme_mode_v1');
        if (m === 'light' || m === 'dark' || m === 'auto') storedMode = m;
        else if (parsed.theme === 'dark') storedMode = 'dark';
      } catch {
        // ignore
      }

      return {
        stateVersion: STATE_VERSION,
        theme: storedMode,
        elements,
        signerBindings:
          Array.isArray(parsed.signerBindings)
            ? parsed.signerBindings.map((b) => ({ offsetXMm: 0, offsetYMm: 0, ...b }))
            : DEFAULT_SIGNER_BINDINGS.map((b) => ({ ...b })),
        background: { ...DEFAULT_BG_CONFIG, ...(parsed.background || {}) },
        devicePresetKey: parsed.devicePresetKey || 'grbl_esp32_stepper',
        device: sanitizedDevice,
        layout,
        batchMode: parsed.batchMode || { enabled: false, rawText: '', columns: [], rows: [] },
        showTravelPaths: parsed.showTravelPaths !== false,
      };
    }
  } catch {
    // ignore corrupted local storage
  }
  const hasSerial = typeof navigator !== 'undefined' && 'serial' in navigator;
  return {
    stateVersion: STATE_VERSION,
    theme: 'auto',
    elements: [createFullPageTextBox(SAMPLE_TEXT)],
    signerBindings: DEFAULT_SIGNER_BINDINGS.map((b) => ({ ...b })),
    background: { ...DEFAULT_BG_CONFIG },
    devicePresetKey: 'grbl_esp32_stepper',
    device: {
      ...DEVICE_PRESETS.grbl_esp32_stepper,
      transportMode: hasSerial ? 'serial' : 'wifi',
    },
    layout: { ...DEFAULT_LAYOUT_CONFIG },
    batchMode: { enabled: false, rawText: '', columns: [], rows: [] },
    showTravelPaths: true,
  };
}

export function saveAppState(state) {
  try {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        stateVersion: STATE_VERSION,
        elements: state.elements,
        signerBindings: state.signerBindings,
        background: state.background,
        devicePresetKey: state.devicePresetKey,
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

export async function saveBackgroundImage(dataUrl) {
  const db = await openAssetDb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(ASSET_STORE_NAME, 'readwrite');
      tx.objectStore(ASSET_STORE_NAME).put(dataUrl, BG_ASSET_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function loadBackgroundImage() {
  const db = await openAssetDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(ASSET_STORE_NAME, 'readonly');
      const req = tx.objectStore(ASSET_STORE_NAME).get(BG_ASSET_KEY);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function clearBackgroundImage() {
  const db = await openAssetDb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(ASSET_STORE_NAME, 'readwrite');
      tx.objectStore(ASSET_STORE_NAME).delete(BG_ASSET_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

// ---- 模板 / 页面 JSON 导出 / 导入 ----

export function exportReceiptTemplateJson(state, bgDataUrl) {
  const payload = {
    format: 'grbl-writer-form-template-v2',
    paperPreset: state.layout.paperPreset,
    customWidthMm: state.layout.customWidthMm,
    customHeightMm: state.layout.customHeightMm,
    landscape: state.layout.landscape,
    pageGuideStyle: state.layout.pageGuideStyle,
    background: state.background,
    backgroundImageDataUrl: bgDataUrl || null,
    elements: state.elements || [],
    signerBindings: state.signerBindings || [],
  };
  return JSON.stringify(payload, null, 2);
}

export function parseReceiptTemplateJson(jsonText) {
  const data = JSON.parse(jsonText);
  const rawEls = Array.isArray(data?.elements)
    ? data.elements
    : Array.isArray(data?.textBoxes)
      ? data.textBoxes
      : null;
  if (!rawEls) {
    throw new Error('无效的模板 JSON：缺少 elements 或 textBoxes 字段');
  }
  return {
    ...data,
    elements: rawEls.map(normalizeElement),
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
