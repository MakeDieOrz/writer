/**
 * 多端平台探测、跨系统（Windows / macOS / iOS / iPadOS / Android）深色模式管理与中英双语 i18n 引擎。
 */

export const THEME_STORAGE_KEY = 'grbl_writer_theme_mode_v1';
export const LOCALE_STORAGE_KEY = 'grbl_writer_locale_v1';

const VALID_THEMES = new Set(['auto', 'light', 'dark']);
let currentLocale = 'zh-CN';
const localeListeners = new Set();

export function detectPlatform() {
  if (typeof navigator === 'undefined') {
    return { os: 'other', isApple: false, isMobile: false, hasWebSerial: false, modKey: 'Ctrl+' };
  }
  const ua = navigator.userAgent || '';
  const platformStr = navigator.platform || '';
  const touchPts = Number(navigator.maxTouchPoints || 0);

  let os = 'other';
  if (/iPhone|iPod/i.test(ua) || (/iPad/i.test(ua) && touchPts > 0)) {
    os = 'ios';
  } else if (/Mac/i.test(platformStr) && touchPts > 1) {
    os = 'ipados';
  } else if (/Mac/i.test(platformStr) || /Macintosh/i.test(ua)) {
    os = 'mac';
  } else if (/Win/i.test(platformStr) || /Windows/i.test(ua)) {
    os = 'windows';
  } else if (/Android/i.test(ua)) {
    os = 'android';
  }

  const isApple = os === 'mac' || os === 'ios' || os === 'ipados';
  const isMobile = os === 'ios' || os === 'android';
  const hasWebSerial = 'serial' in navigator;
  const modKey = isApple ? '⌘' : 'Ctrl+';

  if (typeof document !== 'undefined') {
    document.documentElement.dataset.os = os;
    document.documentElement.dataset.serial = hasWebSerial ? '1' : '0';
  }
  return { os, isApple, isMobile, hasWebSerial, modKey };
}

export function getStoredThemeMode() {
  try {
    const raw = localStorage.getItem(THEME_STORAGE_KEY);
    if (VALID_THEMES.has(raw)) return raw;
  } catch {
    // ignore storage blocked
  }
  return 'auto';
}

export function resolveEffectiveTheme(mode = 'auto') {
  if (mode === 'dark' || mode === 'light') return mode;
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  return 'light';
}

export function applyThemeMode(mode = 'auto', { persist = true } = {}) {
  const safeMode = VALID_THEMES.has(mode) ? mode : 'auto';
  const effective = resolveEffectiveTheme(safeMode);

  if (typeof document !== 'undefined') {
    const root = document.documentElement;
    root.dataset.themeMode = safeMode;
    root.dataset.theme = effective;

    const metaScheme = document.querySelector('meta[name="color-scheme"]');
    if (metaScheme) {
      metaScheme.setAttribute('content', safeMode === 'auto' ? 'light dark' : safeMode);
    }
    const metaThemeColor = document.getElementById('meta-theme-color');
    if (metaThemeColor) {
      metaThemeColor.setAttribute('content', effective === 'dark' ? '#0b1017' : '#f3f6fa');
    }
  }

  if (persist) {
    try {
      if (safeMode === 'auto') {
        localStorage.removeItem(THEME_STORAGE_KEY);
      } else {
        localStorage.setItem(THEME_STORAGE_KEY, safeMode);
      }
    } catch {
      // ignore storage quota
    }
  }
  return { mode: safeMode, effective };
}

export function cycleThemeMode(currentMode = 'auto') {
  const safeMode = VALID_THEMES.has(currentMode) ? currentMode : 'auto';
  const systemDark = resolveEffectiveTheme('auto') === 'dark';
  const opp = systemDark ? 'light' : 'dark';
  const same = systemDark ? 'dark' : 'light';

  if (safeMode === 'auto') return opp;
  if (safeMode === opp) return same;
  return 'auto';
}

export function watchSystemTheme(onChange) {
  if (typeof window === 'undefined') return () => {};
  const mq = typeof window.matchMedia === 'function'
    ? window.matchMedia('(prefers-color-scheme: dark)')
    : null;

  const handleMq = () => {
    const mode = getStoredThemeMode();
    const res = applyThemeMode(mode, { persist: false });
    onChange?.(res);
  };
  const handleStorage = (e) => {
    if (e.key === THEME_STORAGE_KEY) {
      const mode = getStoredThemeMode();
      const res = applyThemeMode(mode, { persist: false });
      onChange?.(res);
    }
  };

  mq?.addEventListener?.('change', handleMq);
  window.addEventListener('storage', handleStorage);
  return () => {
    mq?.removeEventListener?.('change', handleMq);
    window.removeEventListener('storage', handleStorage);
  };
}

const DICTS = {
  'zh-CN': {
    'app.docTitle': 'Grbl_ESP32 Web Writer — 所见即所得表单设计器 · 签名 KV 字库 · 写字机控制台',
    'brand.sub': '所见即所得表单画布 · 签字 KV 组件库 · Grbl_ESP32 写字机控制端',
    'transport.serial': 'USB 串口 (Web Serial)',
    'transport.serialUnsupported': 'USB 串口 (需桌面 Chrome/Edge)',
    'transport.wifi': 'Wi-Fi (Grbl_ESP32)',
    'transport.simulator': '内置模拟器 (免硬件预览)',
    'wifi.hostTitle': 'ESP32 控制板 IP 地址',
    'wifi.portTitle': 'WebSocket 通信端口',
    'btn.connect': '连接设备',
    'btn.disconnect': '断开连接',
    'btn.gcode': 'G-code',
    'btn.gcodeTitle': '查看、复制或导出当前与全部页 G-code',
    'btn.fw': '固件参数',
    'btn.fwTitle': '读取并修改 Grbl_ESP32 $$ / $S 固件参数',
    'btn.esp': 'Wi-Fi / SD',
    'btn.espTitle': 'ESP32 无线配网与 SD 卡文件管理',
    'btn.langTitle': 'Switch Language / 切换中英文界面',
    'btn.menuAria': '展开/收起组件与模板抽屉',
    'state.disconnected': '未连接',
    'state.ready': '已连接 ({mode})',

    'palette.title': '组件面板（拖到画布）',
    'palette.text': '文本框',
    'palette.textTitle': '拖拽到画布任意位置，或单击添加自由文本框',
    'palette.signature': '签名组件',
    'palette.signatureTitle': '自动匹配签字人 KV 字体与已录连笔签名',
    'palette.multisign': '多签名框',
    'palette.multisignTitle': '多签名流式容器：去重勾选多人，整签不拆散并支持五维随机',
    'palette.rmb': '金额大写',
    'palette.rmbTitle': '输入数字一键转换为中文人民币大写',
    'palette.date': '日期框',
    'palette.dateTitle': '快速日期字段框',
    'palette.svg': 'SVG 矢量',
    'palette.svgTitle': '导入标准矢量 SVG 图形或印章边框',
    'palette.helper': '提示：支持鼠标拖放或双击纸面直接输入（手机/平板可双指捏合缩放）。',

    'preset.title': '页面预设',
    'preset.fullpage': '📄 A4 全页文本（默认）',
    'preset.receipt': '🧾 三联收据 (190×93)',
    'preset.multisign': '✍️ A4 多签名表格',
    'preset.comp': '📖 A4 作文方格',
    'preset.clear': '🧹 清空画布',

    'library.title': '字库与签字 KV 中心',
    'library.kv': '👤 签字人 KV 库',
    'library.fonts': '📚 手写字体库',
    'library.recorder': '✍️ 录制连笔签名',
    'library.batch': '📑 批量多页套打',
    'library.batchSingle': '单页',
    'library.importGcode': '📥 导入外部 G-code',

    'stage.landscape': '横向',
    'stage.landscapeTitle': '切换纸张横向 / 纵向放置',
    'stage.guideRuled': '横线底纹',
    'stage.guideComp': '方格底纹',
    'stage.guideNone': '无底纹',
    'stage.frames': '显示框',
    'stage.undo': '↩ 撤销',
    'stage.undoTitle': '撤销上一步 ({mod}Z)',
    'stage.export': '导出',
    'stage.import': '导入',
    'stage.travel': '空驶',
    'stage.zoomOut': '－',
    'stage.zoomFit': '适应',
    'stage.zoomIn': '＋',
    'stage.extBanner': '当前为外部 G-code 预览模式',
    'stage.extExit': '返回表单设计',

    'float.dup': '复制',
    'float.del': '删',
    'float.dupTitle': '复制组件 ({mod}D)',
    'float.delTitle': '删除组件 (Delete)',

    'play.play': '▶ 回放',
    'play.pause': '⏸ 暂停',
    'play.reset': '■ 重置',
    'play.speed': '倍速',
    'status.ready': '就绪',

    'tab.inspector': '属性',
    'tab.machine': '设备控制',

    'prop.backPage': '← 页面设置',
    'prop.dup': '复制',
    'prop.del': '删除',
    'prop.boxName': '组件名称',
    'prop.sigHint': '点击签字人快速切换对应 KV 字体 / 连笔签名：',
    'prop.sigSaveKv': '📌 保存到 KV',
    'prop.sigRecord': '✍️ 录连笔签名',

    'ms.title': '从 KV 库去重勾选签字人（流式不拆散）：',
    'ms.manageKv': '管理 KV',
    'ms.searchPlaceholder': '搜索签字人...',
    'ms.selectAll': '全选',
    'ms.clear': '清空',
    'ms.shuffle': '打乱',
    'ms.reroll': '🎲 重随',
    'ms.baseGap': '基础间隔 (mm)',
    'ms.scatterLabel': '总随机倍率',
    'ms.randomTitle': '🎲 单签独立随机量',
    'ms.randomDefault': '默认',
    'ms.jitterY': '上下随机 (±mm)',
    'ms.jitterX': '左右随机 (±mm)',
    'ms.sizeJitter': '大小随机 (±%)',
    'ms.gapJitter': '横向间隔 (±mm)',
    'ms.lineGapJitter': '行间隔 (±mm)',
    'ms.randomZero': '全部归零',

    'rmb.placeholder': '输入金额如 1280.5',
    'rmb.convert': '转大写',
    'prop.textContent': '内容（也可双击画布直接改）',
    'prop.fontCardTitle': '字体、样式与偏移',
    'prop.fontBinding': '字体 / 签名绑定',
    'prop.fontSize': '字号 (mm)',
    'prop.charSpacing': '字距 (mm)',
    'prop.lineHeight': '行高 (mm)',
    'prop.align': '对齐',
    'prop.alignLeft': '左对齐',
    'prop.alignCenter': '居中',
    'prop.alignRight': '右对齐',
    'prop.skew': '倾斜角 (°)',
    'prop.tps': '独立 TPS (0~1)',
    'prop.tpsPlaceholder': '随全局',
    'prop.offsetX': '框内 X 偏移 (mm)',
    'prop.offsetY': '框内 Y 偏移 (mm)',
    'prop.layoutMode': '排版模式',
    'prop.layoutFlow': '流式排版',
    'prop.layoutGrid': '方格对齐',
    'prop.gridCell': '方格边长 (mm)',
    'prop.wrap': '换行',
    'prop.indent': '首行缩进',
    'prop.autopaginate': '自动分页',
    'prop.locked': '锁定',
    'prop.visible': '书写',

    'geo.title': '坐标与尺寸（mm）',
    'geo.centerH': '居中',
    'geo.fillPage': '铺满页',
    'geo.w': '宽度 (mm)',
    'geo.h': '高度 (mm)',

    'page.title': '页面设置与默认字体',
    'page.w': '纸宽 (mm)',
    'page.h': '纸高 (mm)',
    'page.defaultFont': '全局默认字体（组件未单独指定时使用）',
    'page.usePersonal': '优先使用个人单字覆盖',

    'bg.title': '背景底图模板（套打对齐）',
    'bg.upload': '上传底图',
    'bg.clear': '清除',
    'bg.show': '显示底图',
    'bg.opacity': '透明度',
    'bg.fitMode': '铺满方式',
    'bg.fitStretch': '拉伸铺满',
    'bg.fitContain': '保持比例',
    'bg.scale': '缩放倍率',
    'bg.offsetX': 'X 偏移 (mm)',
    'bg.offsetY': 'Y 偏移 (mm)',

    'tps.title': '全局手写自然度 (TPS)',
    'tps.reroll': '重随机',
    'tps.ttfMode': 'TTF 手写体抽线策略',
    'tps.ttfMedianFit': '标准笔顺贴合墨迹（推荐，不断笔/不乱拐）',
    'tps.ttfSkeleton': '纯拓扑骨架提取（保留连笔字形）',
    'tps.smooth': 'Catmull-Rom 笔画圆滑',
    'tps.strength': 'TPS 形变',
    'tps.sizeJitter': '字号微变',
    'tps.angleJitter': '倾角抖动',
    'tps.baselineJitter': '基线起伏',
    'tps.strokeNoise': '弧度漂移',
    'outline.title': '画布组件大纲（点击选中）',

    'exec.title': '书写执行',
    'exec.start': '▶ 开始书写当前页',
    'exec.startBatch': '📚 批量写全部页（换纸暂停）',
    'exec.pause': '⏸ 暂停',
    'exec.stop': '⏹ 急停复位',
    'exec.speedProfile': '速度与质量优化档位',
    'exec.patrol': '📐 物理巡边',
    'exec.penDown': '✒️ 落笔测试',
    'exec.penUp': '⬆️ 抬笔复位',

    'jog.title': '手动点动与归位',
    'jog.home': '回(0,0)',
    'jog.setOrigin': '设原点',
    'jog.unlock': '$X 解锁',

    'axis.title': '坐标系与 XY 轴映射',
    'axis.reset': '↻ 恢复常见方向',
    'axis.dirLabel': '纸面方向预设',
    'axis.xMap': '横轴 (→ 右)',
    'axis.yMap': '纵轴 (↓ 下)',
    'axis.pos': '+ 正方向',
    'axis.neg': '- 负方向',

    'cfg.summary': '⚙️ 机器预设与抬落笔标定',
    'cfg.devicePreset': '快速预设模板',
    'cfg.sendMode': '串口流控发送模式',
    'cfg.penType': '机构类型',
    'cfg.penSpeed': '抬落笔速度',
    'cfg.pauseTime': '停顿 (G4 P秒)',
    'cfg.writeSpeed': '书写速度',
    'cfg.travelSpeed': '空驶速度',
    'cfg.originCorner': '原点位置',
    'cfg.writeDone': '写完归位',
    'cfg.offsetX': '全局 X 偏移',
    'cfg.offsetY': '全局 Y 偏移',
    'cfg.simplifyTol': '路径抽稀 (mm)',
    'cfg.connectGap': '近笔免抬 (mm)',
    'cfg.flip180': '纸面旋转 180°',
    'cfg.autoOrigin': '自动设原点 (G92)',
    'cfg.compactGcode': '精简模态 G-code',
    'cfg.optimizeOrder': '组件就近排序',
    'cfg.pauseOnPenUp': '抬笔后也停顿',

    'console.title': 'Grbl 控制台',
    'console.clear': '清空',
    'console.send': '发送',
    'console.placeholder': '输入指令如 $$、$X、G0 X10 Y0...',

    'dock.canvas': '画布',
    'dock.palette': '组件',
    'dock.inspector': '属性',
    'dock.machine': '控制',

    'theme.auto': '主题：跟随系统（当前{eff}，点击切换）',
    'theme.dark': '主题：深色夜间模式（点击切换）',
    'theme.light': '主题：浅色日间模式（点击切换）',
    'theme.effDark': '深色',
    'theme.effLight': '浅色',
    'lang.switched': '已切换为简体中文界面',
  },
  en: {
    'app.docTitle': 'Grbl_ESP32 Web Writer — WYSIWYG Form Designer · Signer KV · Plotter Control',
    'brand.sub': 'WYSIWYG Form Canvas · Signer KV Library · Grbl_ESP32 Plotter',
    'transport.serial': 'USB Serial (Web Serial)',
    'transport.serialUnsupported': 'USB Serial (Desktop Chrome/Edge only)',
    'transport.wifi': 'Wi-Fi (Grbl_ESP32)',
    'transport.simulator': 'Built-in Simulator (No Hardware)',
    'wifi.hostTitle': 'ESP32 Controller IP Address',
    'wifi.portTitle': 'WebSocket Port',
    'btn.connect': 'Connect',
    'btn.disconnect': 'Disconnect',
    'btn.gcode': 'G-code',
    'btn.gcodeTitle': 'Inspect, copy, or download page G-code',
    'btn.fw': 'Firmware',
    'btn.fwTitle': 'Read and tune Grbl_ESP32 $$ / $S settings',
    'btn.esp': 'Wi-Fi / SD',
    'btn.espTitle': 'Configure ESP32 Wi-Fi & manage SD card files',
    'btn.langTitle': '切换中文 / Switch Language',
    'btn.menuAria': 'Toggle Blocks & Presets Drawer',
    'state.disconnected': 'Offline',
    'state.ready': 'Connected ({mode})',

    'palette.title': 'Blocks (Drag to Canvas)',
    'palette.text': 'Text Box',
    'palette.textTitle': 'Drag onto the sheet or click to add a text box',
    'palette.signature': 'Signature',
    'palette.signatureTitle': 'Auto-matches signer KV font or recorded cursive signature',
    'palette.multisign': 'Multi-Sign',
    'palette.multisignTitle': 'Flow container: deduplicated KV signers, intact wrapping & 5-axis jitter',
    'palette.rmb': 'CNY Words',
    'palette.rmbTitle': 'Converts numbers into Chinese RMB uppercase words',
    'palette.date': 'Date Box',
    'palette.dateTitle': 'Quick date field box',
    'palette.svg': 'SVG Vector',
    'palette.svgTitle': 'Import single-line SVG graphics or stamps',
    'palette.helper': 'Tip: Drag blocks or double-tap any text on paper to edit (pinch to zoom on touch).',

    'preset.title': 'Page Presets',
    'preset.fullpage': '📄 A4 Full-Page Text (Default)',
    'preset.receipt': '🧾 3-Part Receipt (190×93)',
    'preset.multisign': '✍️ A4 Multi-Signature Sheet',
    'preset.comp': '📖 A4 Composition Grid',
    'preset.clear': '🧹 Clear Canvas',

    'library.title': 'Fonts & Signer KV Hub',
    'library.kv': '👤 Signer KV Library',
    'library.fonts': '📚 Handwriting Fonts',
    'library.recorder': '✍️ Record Signature',
    'library.batch': '📑 Batch Mail Merge',
    'library.batchSingle': 'Single',
    'library.importGcode': '📥 Import G-code',

    'stage.landscape': 'Landscape',
    'stage.landscapeTitle': 'Toggle portrait / landscape orientation',
    'stage.guideRuled': 'Ruled Lines',
    'stage.guideComp': 'Grid Squares',
    'stage.guideNone': 'Blank Sheet',
    'stage.frames': 'Frames',
    'stage.undo': '↩ Undo',
    'stage.undoTitle': 'Undo last edit ({mod}Z)',
    'stage.export': 'Export',
    'stage.import': 'Import',
    'stage.travel': 'Travel',
    'stage.zoomOut': '－',
    'stage.zoomFit': 'Fit',
    'stage.zoomIn': '＋',
    'stage.extBanner': 'External G-code Preview Mode',
    'stage.extExit': 'Back to Designer',

    'float.dup': 'Duplicate',
    'float.del': 'Del',
    'float.dupTitle': 'Duplicate Box ({mod}D)',
    'float.delTitle': 'Delete Box (Delete)',

    'play.play': '▶ Play',
    'play.pause': '⏸ Pause',
    'play.reset': '■ Reset',
    'play.speed': 'Speed',
    'status.ready': 'Ready',

    'tab.inspector': 'Inspector',
    'tab.machine': 'Device Control',

    'prop.backPage': '← Page Setup',
    'prop.dup': 'Copy',
    'prop.del': 'Delete',
    'prop.boxName': 'Block Name',
    'prop.sigHint': 'Tap a signer to bind its KV font / recorded signature:',
    'prop.sigSaveKv': '📌 Save to KV',
    'prop.sigRecord': '✍️ Record Signature',

    'ms.title': 'Pick deduplicated signers from KV (never split across lines):',
    'ms.manageKv': 'Manage KV',
    'ms.searchPlaceholder': 'Search signers...',
    'ms.selectAll': 'All',
    'ms.clear': 'Clear',
    'ms.shuffle': 'Shuffle',
    'ms.reroll': '🎲 Reroll',
    'ms.baseGap': 'Base Gap (mm)',
    'ms.scatterLabel': 'Scatter Multiplier',
    'ms.randomTitle': '🎲 Per-Signer Jitter',
    'ms.randomDefault': 'Reset',
    'ms.jitterY': 'Vertical (±mm)',
    'ms.jitterX': 'Horizontal (±mm)',
    'ms.sizeJitter': 'Size Jitter (±%)',
    'ms.gapJitter': 'Gap Jitter (±mm)',
    'ms.lineGapJitter': 'Row Gap (±mm)',
    'ms.randomZero': 'Zero All',

    'rmb.placeholder': 'Amount e.g. 1280.5',
    'rmb.convert': 'Convert',
    'prop.textContent': 'Text (or double-tap directly on paper)',
    'prop.fontCardTitle': 'Font, Style & Offset',
    'prop.fontBinding': 'Font / Signature Binding',
    'prop.fontSize': 'Size (mm)',
    'prop.charSpacing': 'Spacing (mm)',
    'prop.lineHeight': 'Line Height (mm)',
    'prop.align': 'Align',
    'prop.alignLeft': 'Left',
    'prop.alignCenter': 'Center',
    'prop.alignRight': 'Right',
    'prop.skew': 'Slant (°)',
    'prop.tps': 'Box TPS (0~1)',
    'prop.tpsPlaceholder': 'Global',
    'prop.offsetX': 'Inner X Offset (mm)',
    'prop.offsetY': 'Inner Y Offset (mm)',
    'prop.layoutMode': 'Layout Mode',
    'prop.layoutFlow': 'Flow Text',
    'prop.layoutGrid': 'Grid Cells',
    'prop.gridCell': 'Cell Size (mm)',
    'prop.wrap': 'Wrap',
    'prop.indent': 'Indent',
    'prop.autopaginate': 'Auto Paginate',
    'prop.locked': 'Lock',
    'prop.visible': 'Plot',

    'geo.title': 'Geometry & Size (mm)',
    'geo.centerH': 'Center H',
    'geo.fillPage': 'Fill Sheet',
    'geo.w': 'Width (mm)',
    'geo.h': 'Height (mm)',

    'page.title': 'Page Setup & Default Font',
    'page.w': 'Width (mm)',
    'page.h': 'Height (mm)',
    'page.defaultFont': 'Global Default Font (used when block is Auto)',
    'page.usePersonal': 'Prefer Personal Recorded Char Glyphs',

    'bg.title': 'Tracing Background (Not Plotted)',
    'bg.upload': 'Upload Image',
    'bg.clear': 'Clear',
    'bg.show': 'Visible',
    'bg.opacity': 'Opacity',
    'bg.fitMode': 'Fit Mode',
    'bg.fitStretch': 'Stretch',
    'bg.fitContain': 'Keep Ratio',
    'bg.scale': 'Scale',
    'bg.offsetX': 'X Offset (mm)',
    'bg.offsetY': 'Y Offset (mm)',

    'tps.title': 'Handwriting Naturalness (TPS)',
    'tps.reroll': 'Reroll',
    'tps.ttfMode': 'TTF Single-Line Extraction Mode',
    'tps.ttfMedianFit': 'Stroke-Order Ink Fit (Recommended)',
    'tps.ttfSkeleton': 'Pure Skeleton Graph (Preserve Cursive)',
    'tps.smooth': 'Catmull-Rom Stroke Smoothing',
    'tps.strength': 'TPS Warp',
    'tps.sizeJitter': 'Size Jitter',
    'tps.angleJitter': 'Angle Jitter',
    'tps.baselineJitter': 'Baseline Drift',
    'tps.strokeNoise': 'Stroke Bow',
    'outline.title': 'Sheet Blocks Outline (Tap to Select)',

    'exec.title': 'Plotting Execution',
    'exec.start': '▶ Start Writing Page',
    'exec.startBatch': '📚 Batch All Pages (Pause to Swap)',
    'exec.pause': '⏸ Pause',
    'exec.stop': '⏹ E-Stop / Reset',
    'exec.speedProfile': 'Speed & Quality Profile',
    'exec.patrol': '📐 Frame Patrol',
    'exec.penDown': '✒️ Pen Down Test',
    'exec.penUp': '⬆️ Pen Up',

    'jog.title': 'Manual Jog & Homing',
    'jog.home': 'Home (0,0)',
    'jog.setOrigin': 'Set Origin',
    'jog.unlock': '$X Unlock',

    'axis.title': 'Axes & Polarity Mapping',
    'axis.reset': '↻ Reset Axes',
    'axis.dirLabel': 'Sheet Orientation Preset',
    'axis.xMap': 'Sheet X (→ Right)',
    'axis.yMap': 'Sheet Y (↓ Down)',
    'axis.pos': '+ Positive',
    'axis.neg': '- Negative',

    'cfg.summary': '⚙️ Machine Presets & Pen Calibration',
    'cfg.devicePreset': 'Hardware Preset',
    'cfg.sendMode': 'Streaming Flow Mode',
    'cfg.penType': 'Pen Lift Mechanism',
    'cfg.penSpeed': 'Pen Lift Speed',
    'cfg.pauseTime': 'Dwell (G4 s)',
    'cfg.writeSpeed': 'Write Feed',
    'cfg.travelSpeed': 'Travel Feed',
    'cfg.originCorner': 'Origin Corner',
    'cfg.writeDone': 'End Position',
    'cfg.offsetX': 'Global X Offset',
    'cfg.offsetY': 'Global Y Offset',
    'cfg.simplifyTol': 'RDP Simplify (mm)',
    'cfg.connectGap': 'Skip Lift Gap (mm)',
    'cfg.flip180': 'Rotate 180°',
    'cfg.autoOrigin': 'Auto G92 Origin',
    'cfg.compactGcode': 'Modal Compact G-code',
    'cfg.optimizeOrder': 'Nearest Box Order',
    'cfg.pauseOnPenUp': 'Dwell on Pen Up',

    'console.title': 'Grbl Console',
    'console.clear': 'Clear',
    'console.send': 'Send',
    'console.placeholder': 'Command e.g. $$, $X, G0 X10 Y0...',

    'dock.canvas': 'Canvas',
    'dock.palette': 'Blocks',
    'dock.inspector': 'Style',
    'dock.machine': 'Device',

    'theme.auto': 'Theme: System Auto ({eff} now, click to switch)',
    'theme.dark': 'Theme: Dark Mode (click to switch)',
    'theme.light': 'Theme: Light Mode (click to switch)',
    'theme.effDark': 'Dark',
    'theme.effLight': 'Light',
    'lang.switched': 'Switched interface to English',
  },
};

export function initLocale() {
  if (typeof window !== 'undefined') {
    const params = new URLSearchParams(window.location.search);
    const urlLang = params.get('lang');
    if (urlLang === 'en' || urlLang === 'zh-CN') {
      currentLocale = urlLang;
    } else {
      try {
        const saved = localStorage.getItem(LOCALE_STORAGE_KEY);
        if (saved === 'en' || saved === 'zh-CN') currentLocale = saved;
      } catch {
        // default zh-CN
      }
    }
  }
  return currentLocale;
}

export function getLocale() {
  return currentLocale;
}

export function setLocale(locale) {
  currentLocale = locale === 'en' ? 'en' : 'zh-CN';
  try {
    localStorage.setItem(LOCALE_STORAGE_KEY, currentLocale);
  } catch {
    // ignore storage blocked
  }
  applyI18nToDom();
  for (const fn of localeListeners) fn(currentLocale);
  return currentLocale;
}

export function onLocaleChange(fn) {
  localeListeners.add(fn);
  return () => localeListeners.delete(fn);
}

export function t(key, vars = {}) {
  const dict = DICTS[currentLocale] || DICTS['zh-CN'];
  const fallback = DICTS['zh-CN'][key] ?? key;
  let str = dict[key] ?? fallback;
  const modKey =
    typeof document !== 'undefined' &&
    ['mac', 'ios', 'ipados'].includes(document.documentElement.dataset.os)
      ? '⌘'
      : 'Ctrl+';
  const merged = { mod: modKey, ...vars };
  for (const [k, v] of Object.entries(merged)) {
    str = str.replaceAll(`{${k}}`, String(v));
  }
  return str;
}

export function applyI18nToDom(root = document) {
  if (!root) return;
  if (root === document && document.documentElement) {
    document.documentElement.lang = currentLocale;
    document.title = t('app.docTitle');
  }
  const modVars = {
    mod: ['mac', 'ios', 'ipados'].includes(document.documentElement?.dataset?.os) ? '⌘' : 'Ctrl+',
  };

  root.querySelectorAll('[data-i18n]').forEach((el) => {
    const key = el.getAttribute('data-i18n');
    if (key) el.textContent = t(key, modVars);
  });
  root.querySelectorAll('[data-i18n-placeholder]').forEach((el) => {
    const key = el.getAttribute('data-i18n-placeholder');
    if (key) el.setAttribute('placeholder', t(key, modVars));
  });
  root.querySelectorAll('[data-i18n-title]').forEach((el) => {
    const key = el.getAttribute('data-i18n-title');
    if (key) el.setAttribute('title', t(key, modVars));
  });
  root.querySelectorAll('[data-i18n-aria]').forEach((el) => {
    const key = el.getAttribute('data-i18n-aria');
    if (key) el.setAttribute('aria-label', t(key, modVars));
  });
}
