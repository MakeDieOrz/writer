/**
 * 多端平台探测、跨系统（Windows / macOS / iOS / iPadOS / Android）深色模式管理与中/英/日三语 i18n 引擎。
 */

export const THEME_STORAGE_KEY = 'grbl_writer_theme_mode_v1';
export const LOCALE_STORAGE_KEY = 'grbl_writer_locale_v1';
export const SUPPORTED_LOCALES = ['zh-CN', 'en', 'ja'];

const VALID_THEMES = new Set(['auto', 'light', 'dark']);
let currentLocale = 'zh-CN';
const localeListeners = new Set();

export function normalizeLocale(raw) {
  const s = String(raw || '').trim().toLowerCase();
  if (s === 'en' || s.startsWith('en-')) return 'en';
  if (s === 'ja' || s === 'jp' || s.startsWith('ja-')) return 'ja';
  return 'zh-CN';
}

export function detectPlatform() {
  if (typeof navigator === 'undefined') {
    return {
      os: 'other',
      isApple: false,
      isMobile: false,
      hasWebSerial: false,
      hasWebBluetooth: false,
      modKey: 'Ctrl+',
    };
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
  const hasWebBluetooth = 'bluetooth' in navigator;
  const modKey = isApple ? '⌘' : 'Ctrl+';

  if (typeof document !== 'undefined') {
    document.documentElement.dataset.os = os;
    document.documentElement.dataset.serial = hasWebSerial ? '1' : '0';
    document.documentElement.dataset.bluetooth = hasWebBluetooth ? '1' : '0';
  }
  return { os, isApple, isMobile, hasWebSerial, hasWebBluetooth, modKey };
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
  const mq =
    typeof window.matchMedia === 'function'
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
    'app.docTitle': 'MakeDie Write — 所见即所得表单设计 · 签名 KV · 写字机控制台',
    'brand.sub': 'MakeDie Write · 所见即所得表单 · USB / Wi-Fi / BLE 控制端',
    'transport.serial': 'USB 串口 (Web Serial)',
    'transport.serialUnsupported': 'USB 串口 (需桌面 Chrome/Edge)',
    'transport.wifi': 'Wi-Fi (Grbl_ESP32)',
    'transport.bluetooth': '蓝牙 BLE (Web Bluetooth)',
    'transport.bluetoothUnsupported': '蓝牙 BLE (当前浏览器不支持)',
    'transport.simulator': '内置模拟器 (免硬件预览)',
    'transport.modeAria': '选择设备连接通道',
    'transport.baudAria': '选择串口波特率',
    'bt.profileAria': '选择蓝牙 BLE UART 服务配置',
    'bt.profileAuto': '自动识别 (NUS/HM-10/ISSC)',
    'bt.profileNus': 'Nordic UART (NUS)',
    'bt.profileHm10': 'HM-10 / FFE0',
    'bt.profileAll': '扫描全部 BLE 设备',
    'wifi.hostTitle': 'ESP32 IP 或主机名 (如 192.168.4.1 / grblesp.local)',
    'wifi.httpPortTitle': 'ESP32 HTTP 端口（默认 80）',
    'wifi.portTitle': 'WebSocket 实时端口（默认 81）',
    'btn.connect': '连接设备',
    'btn.disconnect': '断开连接',
    'btn.gcode': 'G-code',
    'btn.gcodeTitle': '查看、复制或导出当前与全部页 G-code',
    'btn.fw': '固件参数',
    'btn.fwTitle': '读取并修改 Grbl_ESP32 $$ / $S 固件参数',
    'btn.esp': '无线 / SD',
    'btn.espTitle': 'ESP32 Wi-Fi (STA/AP)、蓝牙配网与 SD 卡管理',
    'lang.selectAria': '选择界面语言 / Language / 言語',
    'pwa.install': '📲 安装应用',
    'pwa.installTitle': '将 MakeDie Write 安装到手机桌面或电脑应用窗口',
    'pwa.iosHint': 'iPhone / iPad 请点浏览器底部分享按钮，选择「添加到主屏幕」即可像原生 App 一样运行',
    'pwa.installed': '已安装为 MakeDie Write 桌面/手机应用',
    'btn.menuAria': '展开/收起组件与模板抽屉',
    'state.disconnected': '未连接',
    'state.idle': '空闲 Idle',
    'state.run': '运行中 Run',
    'state.jog': '点动 Jog',
    'state.hold': '已暂停 Hold',
    'state.alarm': '报警 Alarm',
    'state.ready': '已连接 ({mode})',

    'a11y.skipToCanvas': '跳到画布工作区',
    'a11y.leftPanel': '组件面板、页面预设与字库中心',
    'a11y.canvasStage': '所见即所得书写画布工作区',
    'a11y.rightPanel': '属性检查器与机器控制面板',
    'a11y.mobileDock': '移动端主视图导航',
    'a11y.closeDialog': '关闭弹窗',
    'a11y.canvasAria': 'MakeDie Write 书写排版与刀具路径预览画布',
    'a11y.progressAria': '书写任务进度',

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
    'library.batch': '📑 多页与批量编排',
    'library.batchSingle': '单页',
    'library.importPdfForm': '📄 导入 PDF 填表（红字手写）',
    'library.importGcode': '📥 导入外部 G-code',

    'stage.addPage': '+ 新页',
    'stage.addPageTitle': '像 Word 一样直接新增一页画布',
    'stage.dupPage': '复制页',
    'stage.delPage': '删页',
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
    'prop.allowOverflow': '允许微出格',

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
    'bg.printCurrent': '🖨️ 打印当前页底图',
    'bg.printAll': '🖨️ 打印全部页底图',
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
    'outline.applyPageKv': '套用本页',
    'outline.applyAllKv': '套用全部页',

    'exec.title': '书写执行',
    'exec.start': '▶ 开始书写当前页',
    'exec.startBatch': '📚 批量写全部页（换纸暂停）',
    'exec.editPipeline': '编排',
    'exec.paperChange': '📄 换纸',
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
    'axis.landscapeRotate': '横版纸写入方向（适配竖向纸床 / 自动进纸）',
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
    'cfg.paperErrorTitle': '📄 自动换页宏与自定义错误码',
    'cfg.testPaper': '🧪 测试换纸',
    'cfg.paperCmd': '换纸 G-code 命令（原样无空格透传）',
    'cfg.paperTimeout': '换纸等待超时 (秒)',
    'cfg.paperWaitIdle': 'ok 后等待 Idle',
    'cfg.customErrList': '自定义错误码映射（如 error:90 缺纸）：',
    'batch.pipeTitle': '批量 G-code 执行流程编排（原样无空格透传，如 G90G0 X0Y0）',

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
    'app.docTitle': 'MakeDie Write — WYSIWYG Form Designer · Signer KV · Plotter Control',
    'brand.sub': 'MakeDie Write · WYSIWYG Canvas · USB / Wi-Fi / BLE Plotter',
    'transport.serial': 'USB Serial (Web Serial)',
    'transport.serialUnsupported': 'USB Serial (Desktop Chrome/Edge only)',
    'transport.wifi': 'Wi-Fi (Grbl_ESP32)',
    'transport.bluetooth': 'Bluetooth BLE (Web Bluetooth)',
    'transport.bluetoothUnsupported': 'Bluetooth BLE (Not supported here)',
    'transport.simulator': 'Built-in Simulator (No Hardware)',
    'transport.modeAria': 'Select device connection transport',
    'transport.baudAria': 'Select serial baud rate',
    'bt.profileAria': 'Select BLE UART service profile',
    'bt.profileAuto': 'Auto (NUS / HM-10 / ISSC)',
    'bt.profileNus': 'Nordic UART (NUS)',
    'bt.profileHm10': 'HM-10 / FFE0',
    'bt.profileAll': 'Scan All BLE Devices',
    'wifi.hostTitle': 'ESP32 Host or IP (e.g. 192.168.4.1 / grblesp.local)',
    'wifi.httpPortTitle': 'ESP32 HTTP Port (default 80)',
    'wifi.portTitle': 'WebSocket Port (default 81)',
    'btn.connect': 'Connect',
    'btn.disconnect': 'Disconnect',
    'btn.gcode': 'G-code',
    'btn.gcodeTitle': 'Inspect, copy, or download page G-code',
    'btn.fw': 'Firmware',
    'btn.fwTitle': 'Read and tune Grbl_ESP32 $$ / $S settings',
    'btn.esp': 'Wireless / SD',
    'btn.espTitle': 'Configure ESP32 Wi-Fi (STA/AP), Bluetooth & SD card',
    'lang.selectAria': 'Select Interface Language',
    'pwa.install': '📲 Install App',
    'pwa.installTitle': 'Install MakeDie Write on your phone or desktop',
    'pwa.iosHint': 'On iPhone/iPad Safari, tap Share then "Add to Home Screen" to install MakeDie Write',
    'pwa.installed': 'MakeDie Write installed as an app',
    'btn.menuAria': 'Toggle Blocks & Presets Drawer',
    'state.disconnected': 'Offline',
    'state.idle': 'Idle',
    'state.run': 'Run',
    'state.jog': 'Jog',
    'state.hold': 'Hold',
    'state.alarm': 'Alarm',
    'state.ready': 'Connected ({mode})',

    'a11y.skipToCanvas': 'Skip to canvas workspace',
    'a11y.leftPanel': 'Blocks palette, page presets, and font library',
    'a11y.canvasStage': 'WYSIWYG plotting canvas stage',
    'a11y.rightPanel': 'Inspector and machine control panel',
    'a11y.mobileDock': 'Mobile workspace navigation',
    'a11y.closeDialog': 'Close dialog',
    'a11y.canvasAria': 'MakeDie Write plotting layout and toolpath preview canvas',
    'a11y.progressAria': 'Plotting job progress',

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
    'library.batch': '📑 Multi-Page & Pipeline',
    'library.batchSingle': '1 Page',
    'library.importPdfForm': '📄 Import PDF Form (Red Text)',
    'library.importGcode': '📥 Import G-code',

    'stage.addPage': '+ Page',
    'stage.addPageTitle': 'Add a new canvas page directly like Word',
    'stage.dupPage': 'Dup Page',
    'stage.delPage': 'Del Page',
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
    'prop.allowOverflow': 'Allow Overflow',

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
    'bg.printCurrent': '🖨️ Print Page Bg',
    'bg.printAll': '🖨️ Print All Bg',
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
    'outline.applyPageKv': 'Apply Page',
    'outline.applyAllKv': 'Apply All Pages',

    'exec.title': 'Plotting Execution',
    'exec.start': '▶ Start Writing Page',
    'exec.startBatch': '📚 Batch All Pages (Pause to Swap)',
    'exec.editPipeline': 'Pipeline',
    'exec.paperChange': '📄 Feed Paper',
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
    'axis.landscapeRotate': 'Landscape Sheet Rotation (for Portrait Bed / Autofeed)',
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
    'cfg.paperErrorTitle': '📄 Auto Paper Feed & Custom Errors',
    'cfg.testPaper': '🧪 Test Feed',
    'cfg.paperCmd': 'Paper Change G-code (verbatim, no auto-spaces)',
    'cfg.paperTimeout': 'Feed Timeout (s)',
    'cfg.paperWaitIdle': 'Wait Idle after ok',
    'cfg.customErrList': 'Custom Error Rules (e.g. error:90 Paper Out):',
    'batch.pipeTitle': 'Batch G-code Workflow Pipeline (e.g. G90G0 X0Y0)',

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

  ja: {
    'app.docTitle': 'MakeDie Write — WYSIWYG 帳票デザイナー · 署名 KV · プロッター制御',
    'brand.sub': 'MakeDie Write · 用紙プレビュー · USB / Wi-Fi / BLE ペンプロッター',
    'transport.serial': 'USB シリアル (Web Serial)',
    'transport.serialUnsupported': 'USB シリアル (PC Chrome/Edge 専用)',
    'transport.wifi': 'Wi-Fi (Grbl_ESP32)',
    'transport.bluetooth': 'Bluetooth BLE (Web Bluetooth)',
    'transport.bluetoothUnsupported': 'Bluetooth BLE (現在のブラウザ非対応)',
    'transport.simulator': '内蔵シミュレーター (ハードウェア不要)',
    'transport.modeAria': '接続方式を選択',
    'transport.baudAria': 'シリアル通信ボーレートを選択',
    'bt.profileAria': 'BLE UART プロファイルを選択',
    'bt.profileAuto': '自動検出 (NUS/HM-10/ISSC)',
    'bt.profileNus': 'Nordic UART (NUS)',
    'bt.profileHm10': 'HM-10 / FFE0',
    'bt.profileAll': 'すべての BLE デバイスを検索',
    'wifi.hostTitle': 'ESP32 の IP またはホスト名 (例: 192.168.4.1 / grblesp.local)',
    'wifi.httpPortTitle': 'ESP32 HTTP ポート（既定 80）',
    'wifi.portTitle': 'WebSocket ポート（既定 81）',
    'btn.connect': '接続',
    'btn.disconnect': '切断',
    'btn.gcode': 'G-code',
    'btn.gcodeTitle': '現在ページおよび全ページの G-code を確認・コピー・保存',
    'btn.fw': 'FW 設定',
    'btn.fwTitle': 'Grbl_ESP32 の $$ / $S ファームウェア設定を読み書き',
    'btn.esp': '無線 / SD',
    'btn.espTitle': 'ESP32 Wi-Fi (STA/AP)・Bluetooth 設定と SD カード管理',
    'lang.selectAria': '表示言語を選択 / Select Language',
    'pwa.install': '📲 アプリ導入',
    'pwa.installTitle': 'MakeDie Write をスマホや PC にインストール',
    'pwa.iosHint': 'iPhone / iPad の Safari では共有ボタンから「ホーム画面に追加」でアプリとして使えます',
    'pwa.installed': 'MakeDie Write をアプリとしてインストールしました',
    'btn.menuAria': 'ブロックとテンプレートドロワーを開閉',
    'state.disconnected': '未接続',
    'state.idle': '待機 Idle',
    'state.run': '実行中 Run',
    'state.jog': '手動移動 Jog',
    'state.hold': '一時停止 Hold',
    'state.alarm': '警告 Alarm',
    'state.ready': '接続済み ({mode})',

    'a11y.skipToCanvas': 'キャンバス作業エリアへスキップ',
    'a11y.leftPanel': 'ブロックパレット・ページプリセット・フォント庫',
    'a11y.canvasStage': 'WYSIWYG 用紙デザイン・経路プレビューキャンバス',
    'a11y.rightPanel': 'プロパティインスペクタとマシン制御パネル',
    'a11y.mobileDock': 'モバイル表示切り替えナビゲーション',
    'a11y.closeDialog': 'ダイアログを閉じる',
    'a11y.canvasAria': 'MakeDie Write 用紙レイアウトと筆記経路プレビュー',
    'a11y.progressAria': '筆記ジョブ進捗',

    'palette.title': 'ブロック（キャンバスへドラッグ）',
    'palette.text': 'テキスト枠',
    'palette.textTitle': '用紙へドラッグまたはクリックしてテキスト枠を追加',
    'palette.signature': '署名枠',
    'palette.signatureTitle': '署名者 KV のフォントや登録済み連続筆跡を自動適用',
    'palette.multisign': '複数署名枠',
    'palette.multisignTitle': '複数署名コンテナ：重複なし複数選択・行跨ぎ分割防止・5軸ランダム配置',
    'palette.rmb': '漢数字金額',
    'palette.rmbTitle': '数値を中国語大字金額へ自動変換',
    'palette.date': '日付枠',
    'palette.dateTitle': '日付入力用クイックフィールド',
    'palette.svg': 'SVG ベクター',
    'palette.svgTitle': '単線 SVG 図形や印鑑枠を読み込み',
    'palette.helper': 'ヒント：ドラッグ配置や用紙上のダブルタップで直接編集（ピンチ操作で拡大縮小）。',

    'preset.title': 'ページプリセット',
    'preset.fullpage': '📄 A4 全面テキスト（既定）',
    'preset.receipt': '🧾 3連領収書 (190×93)',
    'preset.multisign': '✍️ A4 複数署名シート',
    'preset.comp': '📖 A4 原稿用紙マス目',
    'preset.clear': '🧹 キャンバスをクリア',

    'library.title': 'フォント・署名 KV ハブ',
    'library.kv': '👤 署名者 KV ライブラリ',
    'library.fonts': '📚 手書きフォントライブラリ',
    'library.recorder': '✍️ 連続署名を録音',
    'library.batch': '📑 複数ページ・フロー編成',
    'library.batchSingle': '1ページ',
    'library.importPdfForm': '📄 PDFフォーム取込（赤字手書き）',
    'library.importGcode': '📥 外部 G-code 読込',

    'stage.addPage': '+ ページ',
    'stage.addPageTitle': 'Word のように新しいキャンバスページを追加',
    'stage.dupPage': '複製',
    'stage.delPage': '削除',
    'stage.landscape': '横向き',
    'stage.landscapeTitle': '用紙の縦 / 横向きを切り替え',
    'stage.guideRuled': '横罫線',
    'stage.guideComp': '方眼・原稿マス',
    'stage.guideNone': '白紙（罫線なし）',
    'stage.frames': '枠表示',
    'stage.undo': '↩ 元に戻す',
    'stage.undoTitle': '直前の操作を元に戻す ({mod}Z)',
    'stage.export': '書き出し',
    'stage.import': '読み込み',
    'stage.travel': '空送り',
    'stage.zoomOut': '－',
    'stage.zoomFit': '全体表示',
    'stage.zoomIn': '＋',
    'stage.extBanner': '外部 G-code プレビュー中',
    'stage.extExit': 'デザインに戻る',

    'float.dup': '複製',
    'float.del': '削除',
    'float.dupTitle': '選択ブロックを複製 ({mod}D)',
    'float.delTitle': '選択ブロックを削除 (Delete)',

    'play.play': '▶ 再生',
    'play.pause': '⏸ 一時停止',
    'play.reset': '■ リセット',
    'play.speed': '倍率',
    'status.ready': '準備完了',

    'tab.inspector': 'プロパティ',
    'tab.machine': 'デバイス制御',

    'prop.backPage': '← ページ設定',
    'prop.dup': '複製',
    'prop.del': '削除',
    'prop.boxName': 'ブロック名',
    'prop.sigHint': '署名者をタップして KV フォント / 連続署名を切り替え：',
    'prop.sigSaveKv': '📌 KV に保存',
    'prop.sigRecord': '✍️ 署名録音',

    'ms.title': 'KV から署名者を重複なしで選択（行分割なし）：',
    'ms.manageKv': 'KV 管理',
    'ms.searchPlaceholder': '署名者を検索...',
    'ms.selectAll': '全選択',
    'ms.clear': 'クリア',
    'ms.shuffle': 'シャッフル',
    'ms.reroll': '🎲 再抽選',
    'ms.baseGap': '基本間隔 (mm)',
    'ms.scatterLabel': '全体ランダム倍率',
    'ms.randomTitle': '🎲 署名ごとのランダム揺らぎ',
    'ms.randomDefault': '既定値',
    'ms.jitterY': '上下揺らぎ (±mm)',
    'ms.jitterX': '左右揺らぎ (±mm)',
    'ms.sizeJitter': 'サイズ揺らぎ (±%)',
    'ms.gapJitter': '横間隔 (±mm)',
    'ms.lineGapJitter': '行間揺らぎ (±mm)',
    'ms.randomZero': 'すべて 0',

    'rmb.placeholder': '金額を入力 例: 1280.5',
    'rmb.convert': '変換',
    'prop.textContent': '内容（用紙をダブルクリックでも編集可）',
    'prop.fontCardTitle': 'フォント・スタイル・オフセット',
    'prop.fontBinding': 'フォント / 署名バインド',
    'prop.fontSize': '文字サイズ (mm)',
    'prop.charSpacing': '字間 (mm)',
    'prop.lineHeight': '行高 (mm)',
    'prop.align': '配置',
    'prop.alignLeft': '左揃え',
    'prop.alignCenter': '中央揃え',
    'prop.alignRight': '右揃え',
    'prop.skew': '傾き角 (°)',
    'prop.tps': '個別 TPS (0~1)',
    'prop.tpsPlaceholder': '全体設定',
    'prop.offsetX': '枠内 X 補正 (mm)',
    'prop.offsetY': '枠内 Y 補正 (mm)',
    'prop.layoutMode': 'レイアウト方式',
    'prop.layoutFlow': '流し込み組版',
    'prop.layoutGrid': 'マス目揃え',
    'prop.gridCell': 'マスサイズ (mm)',
    'prop.wrap': '折り返し',
    'prop.indent': '字下げ',
    'prop.autopaginate': '自動改ページ',
    'prop.locked': '固定',
    'prop.visible': '筆記出力',
    'prop.allowOverflow': 'はみ出し許可',

    'geo.title': '座標とサイズ (mm)',
    'geo.centerH': '水平中央',
    'geo.fillPage': 'ページ全体',
    'geo.w': '幅 (mm)',
    'geo.h': '高さ (mm)',

    'page.title': '用紙設定と既定フォント',
    'page.w': '用紙幅 (mm)',
    'page.h': '用紙高 (mm)',
    'page.defaultFont': '全体既定フォント（ブロック未指定時に適用）',
    'page.usePersonal': '個人手書き単字の上書きを優先',

    'bg.title': '下絵背景（位置合わせ専用・筆記しない）',
    'bg.upload': '下絵を選択',
    'bg.clear': '消去',
    'bg.printCurrent': '🖨️ 現ページ背景印刷',
    'bg.printAll': '🖨️ 全ページ背景印刷',
    'bg.show': '下絵を表示',
    'bg.opacity': '不透明度',
    'bg.fitMode': '配置方式',
    'bg.fitStretch': '引き伸ばし',
    'bg.fitContain': '比率を維持',
    'bg.scale': '拡大縮小',
    'bg.offsetX': 'X オフセット (mm)',
    'bg.offsetY': 'Y オフセット (mm)',

    'tps.title': '手書きゆらぎ (TPS)',
    'tps.reroll': '再生成',
    'tps.ttfMode': 'TTF 単線抽出アルゴリズム',
    'tps.ttfMedianFit': '筆順フィット単線（推奨・途切れ防止）',
    'tps.ttfSkeleton': '純トポロジー細線化（続け字保持）',
    'tps.smooth': 'Catmull-Rom 筆跡スムージング',
    'tps.strength': 'TPS 変形',
    'tps.sizeJitter': 'サイズ揺らぎ',
    'tps.angleJitter': '角度揺らぎ',
    'tps.baselineJitter': 'ベースライン揺らぎ',
    'tps.strokeNoise': '線のしなり',
    'outline.title': '用紙ブロック一覧（タップで選択）',
    'outline.applyPageKv': '現ページ適用',
    'outline.applyAllKv': '全ページ適用',

    'exec.title': '筆記実行',
    'exec.start': '▶ 現在ページを筆記開始',
    'exec.startBatch': '📚 全ページ連続筆記（用紙交換で停止）',
    'exec.editPipeline': '手順編集',
    'exec.paperChange': '📄 用紙送り',
    'exec.pause': '⏸ 一時停止',
    'exec.stop': '⏹ 緊急停止 / リセット',
    'exec.speedProfile': '速度・品質プロファイル',
    'exec.patrol': '📐 外周パトロール',
    'exec.penDown': '✒️ ペン下げテスト',
    'exec.penUp': '⬆️ ペン上げ復帰',

    'jog.title': '手動ジョグと原点復帰',
    'jog.home': '原点へ(0,0)',
    'jog.setOrigin': '現在地を原点',
    'jog.unlock': '$X ロック解除',

    'axis.title': '座標系と XY 軸マッピング',
    'axis.reset': '↻ 標準方向に戻す',
    'axis.dirLabel': '用紙方向プリセット',
    'axis.landscapeRotate': '横長用紙の回転方向（縦置きベッド／自動給紙向け）',
    'axis.xMap': '横軸 (→ 右)',
    'axis.yMap': '縦軸 (↓ 下)',
    'axis.pos': '+ 正方向',
    'axis.neg': '- 負方向',

    'cfg.summary': '⚙️ マシンプリセットとペン上下校正',
    'cfg.devicePreset': 'ハードウェアプリセット',
    'cfg.sendMode': 'ストリーミング制御方式',
    'cfg.penType': 'ペン昇降機構',
    'cfg.penSpeed': '昇降速度',
    'cfg.pauseTime': '待機時間 (G4 s)',
    'cfg.writeSpeed': '筆記速度',
    'cfg.travelSpeed': '移動速度',
    'cfg.originCorner': '原点コーナー',
    'cfg.writeDone': '完了後位置',
    'cfg.offsetX': '全体 X オフセット',
    'cfg.offsetY': '全体 Y オフセット',
    'cfg.simplifyTol': 'パス間引き (mm)',
    'cfg.connectGap': '近接無昇降 (mm)',
    'cfg.flip180': '用紙 180° 回転',
    'cfg.autoOrigin': '開始時自動 G92 原点',
    'cfg.compactGcode': 'モーダル省略 G-code',
    'cfg.optimizeOrder': '最短順ブロック並び替え',
    'cfg.pauseOnPenUp': 'ペン上げ時も待機',
    'cfg.paperErrorTitle': '📄 自動給紙マクロとカスタムエラーコード',
    'cfg.testPaper': '🧪 給紙テスト',
    'cfg.paperCmd': '給紙 G-code コマンド（スペース変更なし生送信）',
    'cfg.paperTimeout': '給紙タイムアウト (秒)',
    'cfg.paperWaitIdle': 'ok 後に Idle 待機',
    'cfg.customErrList': 'カスタムエラー規則 (例: error:90 用紙切れ):',
    'batch.pipeTitle': '一括 G-code 実行フロー編成（例: G90G0 X0Y0）',

    'console.title': 'Grbl コンソール',
    'console.clear': '消去',
    'console.send': '送信',
    'console.placeholder': 'コマンド例: $$, $X, G0 X10 Y0...',

    'dock.canvas': '用紙',
    'dock.palette': '追加',
    'dock.inspector': '設定',
    'dock.machine': '制御',

    'theme.auto': 'テーマ：システム連動（現在{eff}・クリックで切替）',
    'theme.dark': 'テーマ：ダークモード（クリックで切替）',
    'theme.light': 'テーマ：ライトモード（クリックで切替）',
    'theme.effDark': 'ダーク',
    'theme.effLight': 'ライト',
    'lang.switched': '表示言語を日本語に切り替えました',
  },
};

export function initLocale() {
  if (typeof window !== 'undefined') {
    const params = new URLSearchParams(window.location.search);
    const urlLang = params.get('lang');
    if (urlLang) {
      currentLocale = normalizeLocale(urlLang);
    } else {
      try {
        const saved = localStorage.getItem(LOCALE_STORAGE_KEY);
        if (saved) currentLocale = normalizeLocale(saved);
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
  currentLocale = normalizeLocale(locale);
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

export function getDictKeys(locale = 'zh-CN') {
  return Object.keys(DICTS[locale] || {});
}

export function applyI18nToDom(root = document) {
  if (!root) return;
  if (root === document && document.documentElement) {
    document.documentElement.lang = currentLocale;
    document.title = t('app.docTitle');
    if (document.body) {
      document.body.dataset.locale = currentLocale;
    }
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
