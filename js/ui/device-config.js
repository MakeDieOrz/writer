import { DIRECTION_PRESETS } from '../grbl/gcode.js';

const STORAGE_KEY = 'grbl_esp32_web_writer_v1';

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
    writeSpeed: 8000,
    travelSpeed: 10000,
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
    transportName: 'serial',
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
    writeSpeed: 7000,
    travelSpeed: 9000,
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
    writeSpeed: 8000,
    travelSpeed: 9000,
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
  templateType: 'note',
  showGuides: true,
  marginTop: 25,
  marginBottom: 20,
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
  fontMode: 'hanzi_medians',
  systemFontFamily: '"KaiTi", "STKaiti", "Kaiti SC", serif',
  asciiUseHershey: true,
  sizeJitter: 0.04,
  angleJitterDeg: 1.8,
  baselineJitterMm: 0.25,
  spacingJitterMm: 0.15,
  strokeNoiseMm: 0.05,
  randomSeed: 2026,
  svgOffsetXMm: 20,
  svgOffsetYMm: 25,
  svgScale: 1.0,
};

export const SAMPLE_TEXT = `山高水长，笔墨随心。
这是一套运行在纯 Web 浏览器中的 Grbl_ESP32 写字机控制软件，支持 USB 串口直连、Wi-Fi 扩展控制与物理巡边预览。

Hello Grbl_ESP32! Ready to write on A4 paper.`;

export function loadAppState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        theme: parsed.theme || 'light',
        text: typeof parsed.text === 'string' ? parsed.text : SAMPLE_TEXT,
        devicePresetKey: parsed.devicePresetKey || 'grbl_esp32_stepper',
        device: { ...DEVICE_PRESETS.grbl_esp32_stepper, ...(parsed.device || {}) },
        layout: { ...DEFAULT_LAYOUT_CONFIG, ...(parsed.layout || {}) },
        showTravelPaths: parsed.showTravelPaths !== false,
      };
    }
  } catch {
    // ignore corrupted local storage
  }
  return {
    theme: 'light',
    text: SAMPLE_TEXT,
    devicePresetKey: 'grbl_esp32_stepper',
    device: { ...DEVICE_PRESETS.grbl_esp32_stepper },
    layout: { ...DEFAULT_LAYOUT_CONFIG },
    showTravelPaths: true,
  };
}

export function saveAppState(state) {
  try {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        theme: state.theme,
        text: state.text,
        devicePresetKey: state.devicePresetKey,
        device: state.device,
        layout: state.layout,
        showTravelPaths: state.showTravelPaths,
      })
    );
  } catch {
    // ignore quota errors
  }
}

export function applyDirectionPreset(deviceConfig, presetKey) {
  const p = DIRECTION_PRESETS[presetKey];
  if (!p) return;
  deviceConfig.directionPreset = presetKey;
  deviceConfig.pageXAxis = p.pageXAxis;
  deviceConfig.pageXSign = p.pageXSign;
  deviceConfig.pageYAxis = p.pageYAxis;
  deviceConfig.pageYSign = p.pageYSign;
}
