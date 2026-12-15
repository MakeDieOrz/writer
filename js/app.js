import { WebSerialTransport } from './transport/webserial.js';
import { WifiEsp32Transport } from './transport/wifi.js';
import { BluetoothTransport } from './transport/bluetooth.js';
import { SimulatorTransport } from './transport/simulator.js';
import { GrblController } from './grbl/controller.js';
import {
  buildPenCommands,
  generatePageGcode,
  generatePatrolGcode,
  parseGcodeToPreviewPage,
  resolveEffectiveLandscapeRotation,
} from './grbl/gcode.js';
import { FontEngine } from './fonts/engine.js';
import { FontLibrary } from './fonts/font-library.js';
import { clearSkeletonCache } from './fonts/skeleton.js';
import { parseSvgToStrokes } from './fonts/custom-font.js';
import {
  createA4MultiSignDemoBoxes,
  createComponentTemplate,
  createCompositionPageBox,
  createFullPageTextBox,
  createReceiptDemoBoxes,
  numberToChineseRmb,
  resolvePaperDimensions,
} from './layout/templates.js';
import {
  applyBatchRowToElements,
  parseBatchTableText,
  resolveBoxFontBinding,
  typesetDocument,
} from './layout/typesetter.js';
import { parsePdfFormDocument } from './layout/pdf-form-import.js';
import { CanvasPreview } from './ui/canvas-preview.js';
import {
  BATCH_PIPELINE_PRESETS,
  DEFAULT_AUTOFEED_ERRORS,
  DEFAULT_SIGNER_BINDINGS,
  DEVICE_PRESETS,
  SAMPLE_TEXT,
  SPEED_PROFILES,
  applyDirectionPreset,
  clearBackgroundImage,
  createBatchPipelinePreset,
  createDocPage,
  detectDirectionPreset,
  exportDeviceConfigJson,
  exportReceiptTemplateJson,
  exportSignerBindingsJson,
  loadAppState,
  loadBackgroundImage,
  normalizeBatchPipeline,
  normalizeCustomErrorRule,
  normalizeDocPages,
  parseDeviceConfigJson,
  parseReceiptTemplateJson,
  parseSignerBindingsJson,
  saveAppState,
  saveBackgroundImage,
} from './ui/device-config.js';
import {
  Esp32DialogController,
  FirmwareDialogController,
  GcodeDialogController,
  enableLightDismiss,
} from './ui/settings-dialog.js';
import { FontStudioDialog } from './ui/font-studio.js';
import { GlyphRecorderDialog } from './ui/glyph-recorder.js';
import {
  applyI18nToDom,
  applyThemeMode,
  cycleThemeMode,
  detectPlatform,
  getLocale,
  initLocale,
  resolveEffectiveTheme,
  setLocale,
  t,
  watchSystemTheme,
} from './ui/i18n.js';

const platform = detectPlatform();
initLocale();
const state = loadAppState();
applyThemeMode(state.theme || 'auto', { persist: state.theme === 'dark' || state.theme === 'light' });
applyI18nToDom();

const controller = new GrblController();
const serialTransport = new WebSerialTransport();
const wifiTransport = new WifiEsp32Transport();
const btTransport = new BluetoothTransport();
const simTransport = new SimulatorTransport();
const fontLibrary = new FontLibrary();
const fontEngine = new FontEngine(fontLibrary);

let pages = [];
let activePageIndex = 0;
let activeDocPageIndex = 0;
if (!Array.isArray(state.docPages) || state.docPages.length === 0) {
  state.docPages = [createDocPage(state.elements || [], 'pg_1')];
}
Object.defineProperty(state, 'elements', {
  enumerable: true,
  configurable: true,
  get() {
    if (!Array.isArray(state.docPages) || state.docPages.length === 0) {
      state.docPages = [createDocPage([], 'pg_1')];
    }
    const idx = Math.max(0, Math.min(state.docPages.length - 1, activeDocPageIndex));
    if (!Array.isArray(state.docPages[idx].elements)) {
      state.docPages[idx].elements = [];
    }
    return state.docPages[idx].elements;
  },
  set(val) {
    if (!Array.isArray(state.docPages) || state.docPages.length === 0) {
      state.docPages = [createDocPage([], 'pg_1')];
    }
    const idx = Math.max(0, Math.min(state.docPages.length - 1, activeDocPageIndex));
    state.docPages[idx].elements = Array.isArray(val) ? val : [];
  },
});

let importedGcodePage = null;
let penIsDownTest = false;
let currentGcodeResult = { lines: [], text: '', stats: {} };

let selectedBoxId = null;
let inlineEditingBoxId = null;
let pendingSvgDropCoords = null;
let bgDataUrl = null;
let bgImageEl = null;
const pageBgImageCache = new Map();
let bgSyncSeq = 0;
let msSearchFilter = '';
let batchWriteActive = false;
let outlineShowAll = false;

// Undo history stack (stores JSON snapshots before mutations)
const undoStack = [];
let lastCommittedSnapshot = JSON.stringify({
  docPages: state.docPages,
  activeDocPageIndex,
  paperPreset: state.layout.paperPreset,
  landscape: state.layout.landscape,
  pageGuideStyle: state.layout.pageGuideStyle,
});

const $ = (id) => document.getElementById(id);

function announceLive(message, { urgent = false } = {}) {
  const el = $(urgent ? 'sr-alert' : 'sr-announcer');
  if (!el || !message) return;
  el.textContent = '';
  requestAnimationFrame(() => {
    el.textContent = String(message);
  });
}

function showToast(message, type = 'info') {
  const container = $('toast-container');
  const el = document.createElement('div');
  el.className = `toast toast-${type}`;
  el.textContent = message;
  container.appendChild(el);
  announceLive(message, { urgent: type === 'error' });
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

function currentSnapshotStr() {
  return JSON.stringify({
    docPages: state.docPages,
    activeDocPageIndex,
    paperPreset: state.layout.paperPreset,
    landscape: state.layout.landscape,
    pageGuideStyle: state.layout.pageGuideStyle,
  });
}

function commitSnapshot() {
  const next = currentSnapshotStr();
  if (next !== lastCommittedSnapshot) {
    undoStack.push(lastCommittedSnapshot);
    if (undoStack.length > 30) undoStack.shift();
    lastCommittedSnapshot = next;
    $('undo-btn').disabled = undoStack.length === 0;
  }
}

function performUndo() {
  if (undoStack.length === 0) return;
  closeInlineEditor();
  const prevStr = undoStack.pop();
  const prev = JSON.parse(prevStr);
  if (Array.isArray(prev.docPages) && prev.docPages.length > 0) {
    state.docPages = prev.docPages;
    activeDocPageIndex = Math.max(0, Math.min(state.docPages.length - 1, Number(prev.activeDocPageIndex || 0)));
  } else if (prev.elements) {
    state.elements = prev.elements;
  }
  state.layout.paperPreset = prev.paperPreset || 'A4';
  state.layout.landscape = Boolean(prev.landscape);
  state.layout.pageGuideStyle = prev.pageGuideStyle || 'ruled';
  lastCommittedSnapshot = prevStr;
  $('undo-btn').disabled = undoStack.length === 0;
  if (selectedBoxId && !state.elements.some((e) => e.id === selectedBoxId)) {
    selectedBoxId = null;
  }
  syncControlsFromState();
  preview._needsInitialFit = true;
  rebuildDocument({ resetPlayback: false, focusDocPageIndex: activeDocPageIndex });
  showToast('已撤销上一步操作', 'info');
}

function findSelectedBox() {
  return (state.elements || []).find((b) => b.id === selectedBoxId) || null;
}

function switchRightTab(tabName) {
  document.querySelectorAll('[data-right-tab]').forEach((b) => {
    const active = b.dataset.rightTab === tabName;
    b.classList.toggle('active', active);
    b.setAttribute('aria-selected', active ? 'true' : 'false');
    b.tabIndex = active ? 0 : -1;
  });
  document.querySelectorAll('[data-right-panel]').forEach((p) =>
    p.classList.toggle('hidden', p.dataset.rightPanel !== tabName)
  );
}

function bindAriaTabsKeyboard() {
  document.querySelectorAll('[role="tablist"]').forEach((tablist) => {
    if (tablist.dataset.ariaTabBound === '1') return;
    tablist.dataset.ariaTabBound = '1';
    tablist.addEventListener('keydown', (e) => {
      const tabs = Array.from(tablist.querySelectorAll('[role="tab"]'));
      if (tabs.length < 2) return;
      const idx = tabs.indexOf(document.activeElement);
      if (idx === -1) return;
      let nextIdx = -1;
      if (e.key === 'ArrowRight') nextIdx = (idx + 1) % tabs.length;
      else if (e.key === 'ArrowLeft') nextIdx = (idx - 1 + tabs.length) % tabs.length;
      else if (e.key === 'Home') nextIdx = 0;
      else if (e.key === 'End') nextIdx = tabs.length - 1;
      if (nextIdx >= 0) {
        e.preventDefault();
        tabs[nextIdx].focus();
        tabs[nextIdx].click();
      }
    });
  });
}

function syncAgentDomState() {
  if (!document?.body) return;
  const ds = document.body.dataset;
  ds.connected = controller.isConnected ? '1' : '0';
  ds.machineState = String(controller.status?.state || 'Disconnected');
  ds.transport = String(controller.transport?.id || state.device.transportMode || 'serial');
  ds.locale = getLocale();
  ds.themeMode = state.theme || 'auto';
  ds.pageCount = String(pages.length || 1);
  ds.activePage = String(activePageIndex);
  ds.boxCount = String((state.elements || []).length);
  ds.selectedBox = selectedBoxId || '';
  ds.jobRunning = controller.isJobRunning ? '1' : '0';
}

// ---- Canvas Preview 实例 ----
const preview = new CanvasPreview($('preview-canvas'), {
  onPlaybackUpdate: ({ playing, progress }) => {
    $('playback-slider').value = String(progress);
    $('play-preview-btn').textContent = playing ? '⏸ 暂停' : '▶ 回放';
  },
  onSelectBox: (boxId) => {
    if (inlineEditingBoxId && inlineEditingBoxId !== boxId) {
      closeInlineEditor();
    }
    selectedBoxId = boxId;
    if (boxId) {
      switchRightTab('inspector');
    }
    syncRightInspector();
    updateFloatBarPosition();
    syncAgentDomState();
  },
  onBoxTransform: (boxId, patch, commit) => {
    const box = state.elements.find((b) => b.id === boxId);
    if (!box) return;
    Object.assign(box, patch);
    if (selectedBoxId === boxId) {
      syncElementGeometryInputsOnly(box);
      updateFloatBarPosition();
    }
    if (commit) {
      commitSnapshot();
      rebuildDocument();
    }
  },
  onEditBox: (boxId) => {
    selectedBoxId = boxId;
    syncRightInspector();
    openInlineEditor(boxId);
  },
  onDropComponent: (kind, mmX, mmY) => {
    if (kind === 'svg') {
      pendingSvgDropCoords = { mmX, mmY };
      $('import-svg-input').click();
      return;
    }
    addComponentAt(kind, mmX, mmY);
  },
  onDropSvgFile: async (file, mmX, mmY) => {
    await importSvgFileAsElement(file, mmX, mmY);
  },
  onDropGfontFiles: async (files) => {
    await importAndActivateGfontFiles(files);
  },
  onDropPdfFile: async (file) => {
    await openPdfImportFlow(file);
  },
  onDropImage: (file) => {
    loadBackgroundFile(file);
  },
  onViewportChange: () => {
    updateFloatBarPosition();
    updateInlineEditorPosition();
  },
});

// ---- 弹窗实例 ----
const fwDialog = new FirmwareDialogController($('fw-dialog'), controller, showToast);
const espDialog = new Esp32DialogController(
  $('esp-dialog'),
  controller,
  () => wifiTransport,
  () => ({ text: currentGcodeResult.text, pageIndex: activePageIndex }),
  showToast
);
const gcodeDialog = new GcodeDialogController(
  $('gcode-dialog'),
  showToast,
  () => pages.map((p) => generatePageGcode(p, state.device))
);
const recorderDialog = new GlyphRecorderDialog(
  $('recorder-dialog'),
  fontEngine,
  {
    onCharChange: () => {
      updatePersonalGlyphCount();
      rebuildDocument();
    },
    onSignatureSaved: (name) => {
      const existing = state.signerBindings.find((b) => String(b.key || '').trim() === name);
      if (existing) {
        existing.useSignature = true;
      } else {
        state.signerBindings.push({
          id: `kv_${Date.now().toString(36)}`,
          key: name,
          fontId: state.layout.defaultFontId || 'web:hongleixingshu',
          useSignature: true,
          skewDeg: 0,
          sizeScale: 1.0,
          tpsStrength: 0.3,
          offsetXMm: 0,
          offsetYMm: 0,
        });
      }
      refreshAllFontSelects();
      syncRightInspector();
      rebuildDocument();
    },
    onSignatureDeleted: (name) => {
      const existing = state.signerBindings.find((b) => String(b.key || '').trim() === name);
      if (existing) {
        existing.useSignature = false;
      }
      refreshAllFontSelects();
      syncRightInspector();
      rebuildDocument();
    },
  },
  showToast
);

const fontStudioDialog = new FontStudioDialog($('font-studio-dialog'), fontLibrary, {
  onToast: showToast,
  getDefaultFontId: () => state.layout.defaultFontId || 'medians:hanzi',
  getSelectedBox: () => findSelectedBox(),
  onSetDefaultFont: (fontId) => {
    state.layout.defaultFontId = fontId;
    refreshAllFontSelects();
    rebuildDocument();
    const f = fontLibrary.getFontById(fontId);
    showToast(`已将「${f?.name || fontId}」设为全局默认字体`, 'success');
  },
  onApplyToSelectedBox: (fontId) => {
    const box = findSelectedBox();
    if (!box) return;
    box.fontId = fontId;
    commitSnapshot();
    syncRightInspector();
    rebuildDocument();
    const f = fontLibrary.getFontById(fontId);
    showToast(`已为「${box.name || '选中组件'}」绑定字体：${f?.name || fontId}`, 'success');
  },
  onLibraryChanged: () => {
    refreshAllFontSelects();
    rebuildDocument();
  },
});

const kvStudioDialog = $('kv-studio-dialog');
enableLightDismiss(kvStudioDialog);
$('kv-close-btn').addEventListener('click', () => kvStudioDialog.close());

// ---- 字库下拉与 KV 渲染 ----
function populateFontSelectElement(
  sel,
  { includeAuto = false, includeKv = false, includeSignatures = false } = {}
) {
  if (!sel) return;
  const prev = sel.value;
  sel.innerHTML = '';

  if (includeAuto) {
    const opt = document.createElement('option');
    opt.value = 'auto';
    opt.textContent = sel.id === 'pdf-default-kv-select'
      ? '跟随全局默认字体（导入后在页面再选）'
      : '自动（KV 签名映射 / 全局默认）';
    sel.appendChild(opt);
  }

  const kvRules = includeKv ? state.signerBindings || [] : [];
  if (kvRules.length > 0) {
    const grp = document.createElement('optgroup');
    grp.label = '👤 签字人 KV 字体规则（笔迹/倾角/自然度）';
    for (const rule of kvRules) {
      const k = String(rule?.key || '').trim();
      if (!k) continue;
      const fName =
        rule.useSignature && fontEngine.hasSignature(k)
          ? '✍️连笔签名+字体'
          : fontLibrary.getFontById(rule.fontId || state.layout.defaultFontId)?.name || '默认字体';
      const opt = document.createElement('option');
      opt.value = `kv:${k}`;
      opt.textContent = `👤 KV: ${k}（${fName}）`;
      grp.appendChild(opt);
    }
    if (grp.children.length > 0) sel.appendChild(grp);
  }

  const sigNames = includeSignatures ? fontEngine.listSignatures() : [];
  if (sigNames.length > 0) {
    const grp = document.createElement('optgroup');
    grp.label = '✍️ 个人已录制连笔签名';
    for (const sName of sigNames) {
      const opt = document.createElement('option');
      opt.value = `sig:${sName}`;
      opt.textContent = `✍️ ${sName}（连笔签名）`;
      grp.appendChild(opt);
    }
    sel.appendChild(grp);
  }

  const allFonts = fontLibrary.getAllFonts();
  const groups = [
    { label: '📐 规范单线笔顺', list: allFonts.filter((f) => f.kind === 'medians') },
    { label: '🖌️ 内置开源中文手写体', list: allFonts.filter((f) => f.kind === 'web_css') },
    { label: '📁 本地离线导入字库', list: allFonts.filter((f) => f.kind.startsWith('local_')) },
    { label: '🌐 GitHub 远程字库', list: allFonts.filter((f) => f.kind === 'github_remote') },
    { label: '💻 系统离线字体', list: allFonts.filter((f) => f.kind === 'sys') },
  ];

  for (const g of groups) {
    if (g.list.length === 0) continue;
    const grp = document.createElement('optgroup');
    grp.label = g.label;
    for (const f of g.list) {
      const opt = document.createElement('option');
      opt.value = f.id;
      opt.textContent = `${f.name} [${f.tag || f.kind}]`;
      grp.appendChild(opt);
    }
    sel.appendChild(grp);
  }

  if (prev && Array.from(sel.options).some((o) => o.value === prev)) {
    sel.value = prev;
  }
}

function refreshAllFontSelects({ skipKvList = false } = {}) {
  populateFontSelectElement($('global-font-select'), { includeAuto: false, includeSignatures: false });
  $('global-font-select').value = state.layout.defaultFontId || 'medians:hanzi';

  populateFontSelectElement($('kv-add-font'), { includeAuto: false, includeSignatures: true });
  populateFontSelectElement($('box-font-id'), { includeAuto: true, includeKv: true, includeSignatures: true });
  populateFontSelectElement($('float-font-select'), { includeAuto: true, includeKv: true, includeSignatures: true });
  populateFontSelectElement($('outline-batch-kv-select'), { includeAuto: true, includeKv: true, includeSignatures: false });
  populateFontSelectElement($('pdf-default-kv-select'), { includeAuto: true, includeKv: true, includeSignatures: false });

  const st = fontLibrary.getStats();
  $('font-count-badge').textContent = String(st.total);
  $('kv-count-badge').textContent = String((state.signerBindings || []).length);

  if (!skipKvList) renderSignerKvList();
  if (!selectedBoxId) renderPageOutline();
}

function renderSignerKvList() {
  const listEl = $('signer-kv-list');
  if (!listEl) return;
  listEl.innerHTML = '';

  const bindings = state.signerBindings || [];
  $('kv-count-badge').textContent = String(bindings.length);
  if (bindings.length === 0) {
    listEl.innerHTML = '<div class="muted-cell">暂无签字人绑定规则，请在上方添加姓名与字体</div>';
    return;
  }

  for (const rule of bindings) {
    const card = document.createElement('div');
    card.className = 'kv-card';

    const top = document.createElement('div');
    top.className = 'kv-card-top';

    const keyInput = document.createElement('input');
    keyInput.type = 'text';
    keyInput.className = 'kv-key-input';
    keyInput.value = rule.key || '';
    keyInput.placeholder = '姓名';
    keyInput.addEventListener('input', () => {
      rule.key = keyInput.value.trim();
      refreshAllFontSelects({ skipKvList: true });
      syncRightInspector();
      scheduleRebuild(120);
    });

    const fontSel = document.createElement('select');
    fontSel.className = 'kv-font-select';
    populateFontSelectElement(fontSel, { includeAuto: false, includeSignatures: true });
    const ruleVal =
      rule.useSignature && fontEngine.hasSignature(rule.key)
        ? `sig:${rule.key}`
        : rule.fontId || 'web:hongleixingshu';
    if (Array.from(fontSel.options).some((o) => o.value === ruleVal)) {
      fontSel.value = ruleVal;
    }
    fontSel.addEventListener('change', () => {
      const val = fontSel.value;
      if (val.startsWith('sig:')) {
        rule.useSignature = true;
      } else {
        rule.useSignature = false;
        rule.fontId = val;
      }
      refreshAllFontSelects({ skipKvList: true });
      syncRightInspector();
      rebuildDocument();
    });

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'btn btn-xs btn-danger';
    delBtn.textContent = '×';
    delBtn.title = '删除绑定';
    delBtn.addEventListener('click', () => {
      state.signerBindings = state.signerBindings.filter((b) => b.id !== rule.id);
      refreshAllFontSelects();
      syncRightInspector();
      rebuildDocument();
    });

    top.append(keyInput, fontSel, delBtn);

    const params = document.createElement('div');
    params.className = 'kv-card-params';

    const makeMiniNum = (label, val, step, min, max, onChange) => {
      const wrap = document.createElement('label');
      wrap.className = 'kv-mini-field';
      const sp = document.createElement('span');
      sp.textContent = label;
      const inp = document.createElement('input');
      inp.type = 'number';
      inp.step = String(step);
      inp.min = String(min);
      inp.max = String(max);
      inp.value = String(val);
      inp.addEventListener('input', () => {
        onChange(Number(inp.value));
        scheduleRebuild(120);
      });
      wrap.append(sp, inp);
      return wrap;
    };

    const sigBtn = document.createElement('button');
    sigBtn.type = 'button';
    sigBtn.className = 'btn btn-xs btn-ghost';
    const hasSig = fontEngine.hasSignature(rule.key);
    sigBtn.textContent = hasSig ? '✓ 签名' : '✍️ 录签名';
    sigBtn.addEventListener('click', () => recorderDialog.openSignature(rule.key || '张三'));

    params.append(
      makeMiniNum('倾角°', rule.skewDeg ?? 0, 0.5, -20, 20, (v) => (rule.skewDeg = v)),
      makeMiniNum('倍率', rule.sizeScale ?? 1, 0.05, 0.5, 2, (v) => (rule.sizeScale = Math.max(0.4, v))),
      makeMiniNum('TPS', rule.tpsStrength ?? 0.35, 0.05, 0, 1, (v) => (rule.tpsStrength = Math.max(0, v))),
      makeMiniNum('X偏', rule.offsetXMm ?? 0, 0.5, -20, 20, (v) => (rule.offsetXMm = v)),
      makeMiniNum('Y偏', rule.offsetYMm ?? 0, 0.5, -20, 20, (v) => (rule.offsetYMm = v)),
      sigBtn
    );

    card.append(top, params);
    listEl.appendChild(card);
  }
}

function updatePersonalGlyphCount() {
  $('personal-glyph-count').textContent = String(fontEngine.personalGlyphs.size);
}

// ---- 组件创建 / 复制 / 删除 ----
function addComponentAt(kind, dropXMm = null, dropYMm = null, extra = {}) {
  const { widthMm, heightMm } = resolvePaperDimensions(state.layout);
  const probe = createComponentTemplate(kind, 0, 0, extra);
  const offsetIdx = (state.elements || []).length % 6;
  const rawX =
    dropXMm !== null
      ? dropXMm - probe.widthMm / 2
      : Math.round((widthMm - probe.widthMm) / 2 + offsetIdx * 4);
  const rawY =
    dropYMm !== null
      ? dropYMm - probe.heightMm / 2
      : Math.round(heightMm * 0.65 - probe.heightMm / 2 + offsetIdx * 4);

  const clampedX = Math.max(2, Math.min(widthMm - probe.widthMm - 2, rawX));
  const clampedY = Math.max(2, Math.min(heightMm - probe.heightMm - 2, rawY));

  const el = createComponentTemplate(kind, clampedX, clampedY, extra);
  state.elements = [...(state.elements || []), el];
  selectedBoxId = el.id;
  commitSnapshot();
  switchRightTab('inspector');
  syncRightInspector();
  rebuildDocument();
  updateFloatBarPosition();
  return el;
}

function duplicateBox(boxId) {
  const src = (state.elements || []).find((b) => b.id === boxId);
  if (!src) return;
  const copy = {
    ...structuredClone(src),
    id: `el_copy_${Date.now().toString(36).slice(-4)}`,
    name: `${src.name || '组件'} 副本`,
    xMm: Math.round((src.xMm + 6) * 10) / 10,
    yMm: Math.round((src.yMm + 6) * 10) / 10,
    autoPaginate: false,
  };
  state.elements = [...state.elements, copy];
  selectedBoxId = copy.id;
  commitSnapshot();
  syncRightInspector();
  rebuildDocument();
  updateFloatBarPosition();
}

function deleteBox(boxId) {
  if (!boxId) return;
  if (inlineEditingBoxId === boxId) closeInlineEditor();
  state.elements = (state.elements || []).filter((b) => b.id !== boxId);
  selectedBoxId = null;
  commitSnapshot();
  syncRightInspector();
  rebuildDocument();
  updateFloatBarPosition();
}

async function importSvgFileAsElement(file, dropXMm = null, dropYMm = null) {
  try {
    const txt = await file.text();
    const parsed = parseSvgToStrokes(txt, 80);
    const w = Math.max(8, parsed.widthMm);
    const h = Math.max(8, parsed.heightMm);
    const normStrokes = parsed.strokes.map((s) =>
      s.points.map((p) => ({ x: p.x / w, y: p.y / h }))
    );
    const { widthMm, heightMm } = resolvePaperDimensions(state.layout);
    const xMm = dropXMm !== null ? dropXMm : widthMm / 2;
    const yMm = dropYMm !== null ? dropYMm : heightMm / 2;
    addComponentAt('svg', xMm, yMm, {
      name: file.name.replace(/\.svg$/i, ''),
      widthMm: Math.round(w * 10) / 10,
      heightMm: Math.round(h * 10) / 10,
      svgStrokes: normStrokes,
    });
    showToast(`已插入 SVG 组件（${normStrokes.length} 条路径）`, 'success');
  } catch (err) {
    showToast(`SVG 解析失败：${err.message}`, 'error');
  }
}

// ---- 双击就地 WYSIWYG 编辑 & 悬浮条位置同步 ----
function openInlineEditor(boxId) {
  const box = (state.elements || []).find((b) => b.id === boxId);
  if (!box || box.locked || box.kind === 'svg' || box.kind === 'multisign') return;

  inlineEditingBoxId = boxId;
  const editor = $('canvas-inline-editor');
  const ta = $('canvas-inline-textarea');
  ta.value = box.text || '';
  editor.classList.remove('hidden');
  updateInlineEditorPosition();
  updateFloatBarPosition();
  ta.focus();
  if (!box.wrap) ta.select();
}

function closeInlineEditor() {
  if (!inlineEditingBoxId) return;
  inlineEditingBoxId = null;
  $('canvas-inline-editor').classList.add('hidden');
  commitSnapshot();
  updateFloatBarPosition();
}

function updateInlineEditorPosition() {
  const editor = $('canvas-inline-editor');
  if (!inlineEditingBoxId) {
    editor.classList.add('hidden');
    return;
  }
  const rect = preview.getBoxScreenRect(inlineEditingBoxId);
  const wrap = $('canvas-wrap');
  if (!rect.visible || !wrap) {
    editor.classList.add('hidden');
    return;
  }
  const w = Math.max(150, Math.min(wrap.clientWidth - 16, rect.width));
  const h = Math.max(36, Math.min(wrap.clientHeight - 24, rect.height));
  const left = Math.max(24, Math.min(wrap.clientWidth - w - 8, rect.left));
  const top = Math.max(24, Math.min(wrap.clientHeight - h - 8, rect.top));

  editor.style.left = `${left}px`;
  editor.style.top = `${top}px`;
  editor.style.width = `${w}px`;
  editor.style.height = `${h}px`;
}

function updateFloatBarPosition() {
  const bar = $('canvas-float-bar');
  const box = findSelectedBox();
  if (!box || importedGcodePage || inlineEditingBoxId) {
    bar.classList.add('hidden');
    return;
  }
  const rect = preview.getBoxScreenRect(box.id);
  const wrap = $('canvas-wrap');
  if (!rect.visible || !wrap) {
    bar.classList.add('hidden');
    return;
  }

  bar.classList.remove('hidden');
  $('float-badge').textContent =
    box.kind === 'signature'
      ? '✍️'
      : box.kind === 'multisign'
        ? '👥'
        : box.kind === 'svg'
          ? '🖼️'
          : '📝';
  $('float-font-select').classList.toggle('hidden', box.kind === 'svg' || box.kind === 'multisign');
  $('float-size-dec').classList.toggle('hidden', box.kind === 'svg');
  $('float-size-val').classList.toggle('hidden', box.kind === 'svg');
  $('float-size-inc').classList.toggle('hidden', box.kind === 'svg');

  if (box.kind !== 'svg') {
    if (box.kind !== 'multisign') {
      const val = box.fontId || 'auto';
      $('float-font-select').value = Array.from($('float-font-select').options).some((o) => o.value === val)
        ? val
        : 'auto';
    }
    $('float-size-val').textContent = String(Number(box.fontSizeMm ?? 6).toFixed(1));
  }
  $('float-lock-btn').textContent = box.locked ? '🔓' : '🔒';

  const barW = bar.offsetWidth || 280;
  const left = Math.max(26, Math.min(wrap.clientWidth - barW - 8, rect.left));
  const preferredTop = rect.top - 48;
  const top = preferredTop >= 26 ? preferredTop : Math.min(wrap.clientHeight - 40, rect.top + rect.height + 8);
  bar.style.left = `${left}px`;
  bar.style.top = `${top}px`;
}

// ---- 右侧上下文属性检查器 ----
function syncRightInspector() {
  const box = findSelectedBox();
  const elPanel = $('prop-element-panel');
  const pagePanel = $('prop-page-panel');

  if (!box) {
    elPanel.classList.add('hidden');
    pagePanel.classList.remove('hidden');
    $('box-text').value = '';
    $('box-name').value = '';
    $('custom-paper-row').classList.toggle('hidden', $('paper-preset').value !== 'CUSTOM');
    renderPageOutline();
    return;
  }

  pagePanel.classList.add('hidden');
  elPanel.classList.remove('hidden');

  const kindBadge = $('prop-kind-badge');
  kindBadge.className = 'kind-badge';
  if (box.kind === 'signature') {
    kindBadge.classList.add('is-signature');
    kindBadge.textContent = '✍️ 签名组件';
  } else if (box.kind === 'multisign') {
    kindBadge.classList.add('is-multisig');
    kindBadge.textContent = '👥 多签名框（只选不可改项）';
  } else if (box.kind === 'svg') {
    kindBadge.classList.add('is-svg');
    kindBadge.textContent = '🖼️ 矢量 SVG';
  } else if (box.subkind === 'rmb') {
    kindBadge.textContent = '💰 金额大写';
  } else {
    kindBadge.textContent = '📝 文本框';
  }

  const isMultiSig = box.kind === 'multisign';
  const isSvg = box.kind === 'svg';

  $('box-name').value = box.name || '';
  $('prop-sig-section').classList.toggle('hidden', box.kind !== 'signature');
  $('prop-multisign-section').classList.toggle('hidden', !isMultiSig);
  $('prop-rmb-section').classList.toggle('hidden', box.subkind !== 'rmb');
  $('prop-text-wrap').classList.toggle('hidden', isSvg || isMultiSig);
  $('prop-font-section').classList.toggle('hidden', isSvg);

  // 多签名框屏蔽逐项字体/倾角/方格设置，仅保留容器整体字号、行距、对齐、偏移、分页
  $('box-font-wrap').classList.toggle('hidden', isMultiSig);
  $('box-resolved-font-hint').classList.toggle('hidden', isMultiSig);
  $('box-skew-wrap').classList.toggle('hidden', isMultiSig);
  $('box-tps-wrap').classList.toggle('hidden', isMultiSig);
  $('box-layout-style-wrap').classList.toggle('hidden', isMultiSig);
  $('box-wrap-lbl').classList.toggle('hidden', isMultiSig);
  $('box-indent-lbl').classList.toggle('hidden', isMultiSig);

  if (box.kind === 'signature') {
    renderQuickSignerChips(box);
  }
  if (isMultiSig) {
    renderMultiSignChecklist(box);
    $('ms-item-gap').value = String(box.itemGapMm ?? 12);
    const sc = Number(box.scatterStrength ?? 1.0);
    $('ms-scatter').value = String(sc);
    $('val-ms-scatter').textContent = `${Math.round(sc * 100)}%`;
    $('ms-jitter-y').value = String(box.jitterYMm ?? 3.5);
    $('ms-jitter-x').value = String(box.jitterXMm ?? 3.0);
    $('ms-size-jitter').value = String(box.sizeJitterPct ?? 15);
    $('ms-gap-jitter').value = String(box.gapJitterMm ?? 4.0);
    $('ms-line-gap-jitter').value = String(box.lineGapJitterMm ?? 3.0);
  }
  if (box.subkind === 'rmb' && box.rmbAmount !== undefined) {
    $('rmb-input').value = String(box.rmbAmount);
  }

  if (!isSvg) {
    $('box-text').value = box.text || '';
    if (!isMultiSig) {
      const boxFontSel = $('box-font-id');
      const fVal = box.fontId || 'auto';
      boxFontSel.value = Array.from(boxFontSel.options).some((o) => o.value === fVal) ? fVal : 'auto';
      updateBoxResolvedHint(box);
    }

    $('box-fontsize').value = String(box.fontSizeMm ?? 6);
    $('box-spacing').value = String(box.charSpacingMm ?? 0.5);
    $('box-lineheight').value = String(box.lineHeightMm ?? 8);
    $('box-align').value = box.align || 'left';
    $('box-skew').value = String(box.skewDeg ?? 0);
    $('box-tps').value =
      box.tpsStrength !== null && box.tpsStrength !== undefined ? String(box.tpsStrength) : '';
    $('box-offset-x').value = String(box.offsetXMm ?? 0);
    $('box-offset-y').value = String(box.offsetYMm ?? 0);
    $('box-layout-style').value = box.layoutStyle || 'flow';
    $('box-grid-opts').classList.toggle('hidden', isMultiSig || (box.layoutStyle || 'flow') !== 'grid');
    $('box-comp-cell').value = String(box.compCellMm ?? 8);
    $('box-wrap').checked = box.wrap !== false;
    $('box-indent').checked = Boolean(box.firstLineIndent);
    $('box-autopaginate').checked = Boolean(box.autoPaginate);
    $('box-locked').checked = Boolean(box.locked);
    $('box-visible').checked = box.visible !== false;
    if ($('box-allow-overflow')) $('box-allow-overflow').checked = Boolean(box.allowOverflow);
  }

  syncElementGeometryInputsOnly(box);
}

function syncElementGeometryInputsOnly(box) {
  $('box-x').value = String(box.xMm);
  $('box-y').value = String(box.yMm);
  $('box-w').value = String(box.widthMm);
  $('box-h').value = String(box.heightMm);
}

function updateBoxResolvedHint(box) {
  const hintEl = $('box-resolved-font-hint');
  if (!hintEl || !box || box.kind === 'svg') return;
  const resolved = resolveBoxFontBinding(box, state.layout, state.signerBindings, fontEngine);
  const srcText =
    resolved.source === 'box'
      ? '组件独立绑定'
      : resolved.source === 'kv'
        ? '命中签字人 KV'
        : resolved.source === 'signature'
          ? '命中连笔签名库'
          : '跟随全局默认';
  hintEl.textContent = `生效字体：${resolved.label}（${srcText}）`;
}

function renderQuickSignerChips(box) {
  const wrap = $('prop-sig-quick-chips');
  if (!wrap) return;
  wrap.innerHTML = '';
  const names = Array.from(
    new Set([
      ...(state.signerBindings || []).map((b) => String(b.key || '').trim()).filter(Boolean),
      ...fontEngine.listSignatures(),
    ])
  );
  const active = String(box.text || '').trim();
  for (const n of names) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'sig-pill';
    if (n === active) btn.classList.add('active');
    if (fontEngine.hasSignature(n)) btn.classList.add('recorded');
    btn.textContent = n;
    btn.addEventListener('click', () => {
      box.text = n;
      box.fontId = 'auto';
      $('box-text').value = n;
      $('box-font-id').value = 'auto';
      renderQuickSignerChips(box);
      updateBoxResolvedHint(box);
      commitSnapshot();
      rebuildDocument();
      updateFloatBarPosition();
    });
    wrap.appendChild(btn);
  }
}

function getAvailableSignerPoolKeys() {
  return Array.from(
    new Set([
      ...(state.signerBindings || []).map((b) => String(b.key || '').trim()).filter(Boolean),
      ...fontEngine.listSignatures(),
    ])
  );
}

function renderMultiSignChecklist(box) {
  const wrap = $('ms-signer-checklist');
  if (!wrap || !box) return;
  wrap.innerHTML = '';

  const allKeys = Array.from(
    new Set([...getAvailableSignerPoolKeys(), ...(box.signerKeys || []).map((k) => String(k).trim()).filter(Boolean)])
  );
  const selectedSet = new Set((box.signerKeys || []).map((k) => String(k).trim()).filter(Boolean));
  const q = msSearchFilter.trim().toLowerCase();
  const visibleKeys = q ? allKeys.filter((k) => k.toLowerCase().includes(q)) : allKeys;

  if (visibleKeys.length === 0) {
    wrap.innerHTML = '<div class="muted-cell">暂无可选签字人，请先点击右上角“管理 KV”添加</div>';
    return;
  }

  for (const key of visibleKeys) {
    const checked = selectedSet.has(key);
    const label = document.createElement('label');
    label.className = `ms-check-item${checked ? ' is-checked' : ''}`;

    const left = document.createElement('span');
    left.className = 'ms-check-left';

    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.checked = checked;
    cb.addEventListener('change', () => {
      const cur = new Set(
        (box.signerKeys || []).map((k) => String(k || '').trim()).filter(Boolean)
      );
      if (cb.checked) cur.add(key);
      else cur.delete(key);
      box.signerKeys = Array.from(cur);
      label.classList.toggle('is-checked', cb.checked);
      commitSnapshot();
      rebuildDocument();
      renderPageOutline();
    });

    const nameSpan = document.createElement('span');
    nameSpan.textContent = key;
    left.append(cb, nameSpan);

    const resolved = resolveBoxFontBinding(
      { kind: 'signature', text: key, fontId: 'auto' },
      state.layout,
      state.signerBindings,
      fontEngine
    );
    const meta = document.createElement('span');
    meta.className = 'ms-check-meta';
    meta.textContent = resolved.label;

    label.append(left, meta);
    wrap.appendChild(label);
  }
}

function renderPageOutline() {
  const listEl = $('prop-outline-list');
  if (!listEl) return;
  listEl.innerHTML = '';
  const els = state.elements || [];
  if (els.length === 0) {
    listEl.innerHTML = '<div class="muted-cell">画布暂无组件，可从左侧拖入文本框、签名或导入 PDF 填表</div>';
    return;
  }

  const MAX_INITIAL_ROWS = 60;
  const displayEls = [...els].sort((a, b) => Number(Boolean(a?.isEmptyCell)) - Number(Boolean(b?.isEmptyCell)));
  const visibleCount = outlineShowAll ? displayEls.length : Math.min(displayEls.length, MAX_INITIAL_ROWS);

  // 构建 2 份下拉模板并克隆，避免 600+ 单元格表单重复遍历生成数万个 option 节点导致卡顿
  let textSelectTemplate = null;
  let sigSelectTemplate = null;
  const getSelectTemplate = (isSigKind) => {
    if (isSigKind) {
      if (!sigSelectTemplate) {
        sigSelectTemplate = document.createElement('select');
        sigSelectTemplate.className = 'select-xs outline-kv-select';
        populateFontSelectElement(sigSelectTemplate, { includeAuto: true, includeKv: true, includeSignatures: true });
      }
      return sigSelectTemplate;
    }
    if (!textSelectTemplate) {
      textSelectTemplate = document.createElement('select');
      textSelectTemplate.className = 'select-xs outline-kv-select';
      populateFontSelectElement(textSelectTemplate, { includeAuto: true, includeKv: true, includeSignatures: false });
    }
    return textSelectTemplate;
  };

  for (let i = 0; i < visibleCount; i++) {
    const el = displayEls[i];
    const row = document.createElement('div');
    row.className = 'outline-item';

    const ico = document.createElement('span');
    ico.textContent =
      el.kind === 'signature'
        ? '✍️'
        : el.kind === 'multisign'
          ? '👥'
          : el.kind === 'svg'
            ? '🖼️'
            : el.subkind === 'rmb'
              ? '💰'
              : '📝';

    const title = document.createElement('span');
    title.className = 'outline-title';
    title.textContent = el.name || el.text || '组件';

    const resolved = resolveBoxFontBinding(el, state.layout, state.signerBindings, fontEngine);
    const meta = document.createElement('span');
    meta.className = 'outline-meta';
    meta.textContent = el.pdfAutoMatchedKv ? `自动:${el.pdfAutoMatchedKv}` : resolved.label;

    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'btn btn-xs btn-ghost';
    del.textContent = '×';
    del.addEventListener('click', (e) => {
      e.stopPropagation();
      deleteBox(el.id);
    });

    row.addEventListener('click', () => {
      selectedBoxId = el.id;
      preview.setSelectedBoxId(el.id);
      syncRightInspector();
      updateFloatBarPosition();
    });

    if (el.kind === 'text' || el.kind === 'signature') {
      const sel = getSelectTemplate(el.kind === 'signature').cloneNode(true);
      sel.setAttribute('aria-label', `${el.name || '字段'} 字体/KV`);
      const curVal = el.fontId || 'auto';
      sel.value = Array.from(sel.options).some((o) => o.value === curVal) ? curVal : 'auto';
      sel.addEventListener('click', (e) => e.stopPropagation());
      sel.addEventListener('mousedown', (e) => e.stopPropagation());
      sel.addEventListener('change', async (e) => {
        e.stopPropagation();
        el.fontId = sel.value;
        commitSnapshot();
        await rebuildDocument();
        syncRightInspector();
      });
      if (el.pdfAutoMatchedKv && (el.fontId || 'auto') === 'auto') {
        row.append(ico, title, meta, sel, del);
      } else {
        row.append(ico, title, sel, del);
      }
    } else {
      row.append(ico, title, meta, del);
    }
    listEl.appendChild(row);
  }

  if (els.length > visibleCount) {
    const moreBtn = document.createElement('button');
    moreBtn.type = 'button';
    moreBtn.className = 'btn btn-xs btn-ghost';
    moreBtn.style.width = '100%';
    moreBtn.textContent = `展开剩余 ${els.length - visibleCount} 个组件（共 ${els.length} 个）`;
    moreBtn.addEventListener('click', () => {
      outlineShowAll = true;
      renderPageOutline();
    });
    listEl.appendChild(moreBtn);
  }
}

async function applyKvFontToPages(fontId, { allPages = false } = {}) {
  const cleanId = fontId || 'auto';
  const targetKvKey = cleanId.startsWith('kv:') ? cleanId.slice(3).trim() : null;
  const targetPages = allPages
    ? state.docPages || []
    : [state.docPages?.[activeDocPageIndex]].filter(Boolean);
  let updatedCount = 0;

  for (const pg of targetPages) {
    for (const el of pg.elements || []) {
      if (!el || (el.kind !== 'text' && el.kind !== 'signature')) continue;
      // 如果批量套用某个 KV 字体且该框是已自动命中另一个 KV 人名的签名栏，则保留原签字人匹配
      if (
        targetKvKey &&
        el.kind === 'signature' &&
        el.pdfAutoMatchedKv &&
        el.pdfAutoMatchedKv !== targetKvKey &&
        (el.fontId || 'auto') === 'auto'
      ) {
        continue;
      }
      el.fontId = cleanId;
      updatedCount++;
    }
  }

  commitSnapshot();
  if (!selectedBoxId) renderPageOutline();
  else syncRightInspector();
  await rebuildDocument();
  return updatedCount;
}

function syncThemeButton() {
  const mode = state.theme || 'auto';
  const eff = resolveEffectiveTheme(mode);
  const btn = $('theme-toggle-btn');
  if (!btn) return;
  btn.textContent = mode === 'auto' ? '🌗' : eff === 'dark' ? '🌙' : '☀️';
  const effLabel = eff === 'dark' ? t('theme.effDark') : t('theme.effLight');
  const title =
    mode === 'auto'
      ? t('theme.auto', { eff: effLabel })
      : eff === 'dark'
        ? t('theme.dark')
        : t('theme.light');
  btn.setAttribute('title', title);
  btn.setAttribute('aria-label', title);
}

function syncLangControl() {
  const sel = $('lang-select');
  if (sel) sel.value = getLocale();
  const serialOpt = $('transport-mode')?.querySelector('option[value="serial"]');
  if (serialOpt) {
    serialOpt.textContent = platform.hasWebSerial
      ? t('transport.serial')
      : t('transport.serialUnsupported');
  }
  const btOpt = $('transport-mode')?.querySelector('option[value="bluetooth"]');
  if (btOpt) {
    btOpt.textContent = platform.hasWebBluetooth
      ? t('transport.bluetooth')
      : t('transport.bluetoothUnsupported');
  }
  const connectBtn = $('connect-btn');
  if (connectBtn) {
    connectBtn.textContent = t(controller.isConnected ? 'btn.disconnect' : 'btn.connect');
  }
  const pill = $('machine-state-pill');
  if (pill) {
    const stName = controller.status?.state || 'Disconnected';
    const stateKeyMap = {
      Disconnected: 'state.disconnected',
      Idle: 'state.idle',
      Run: 'state.run',
      Jog: 'state.jog',
      Hold: 'state.hold',
      Alarm: 'state.alarm',
    };
    const key = stateKeyMap[stName];
    if (key) pill.textContent = t(key);
  }
  syncAgentDomState();
}

function setLeftDrawerOpen(open) {
  document.body.dataset.leftDrawer = open ? 'open' : 'closed';
  $('mobile-drawer-backdrop')?.classList.toggle('hidden', !open);
  $('mobile-left-btn')?.setAttribute('aria-expanded', open ? 'true' : 'false');
}

function setMobileView(view) {
  const safeView = ['canvas', 'palette', 'inspector', 'machine'].includes(view) ? view : 'canvas';
  document.body.dataset.mobileView = safeView;
  setLeftDrawerOpen(false);
  document.querySelectorAll('#mobile-dock [data-mobile-view]').forEach((b) => {
    const active = b.dataset.mobileView === safeView;
    b.classList.toggle('active', active);
    if (active) b.setAttribute('aria-current', 'page');
    else b.removeAttribute('aria-current');
  });
  if (safeView === 'inspector') {
    switchRightTab('inspector');
  } else if (safeView === 'machine') {
    switchRightTab('machine');
  } else if (safeView === 'canvas') {
    requestAnimationFrame(() => {
      preview._resize?.();
      preview.render();
    });
  }
}

// ---- 同步控件与 state ----
function syncControlsFromState() {
  const d = state.device;
  const l = state.layout;
  const bg = state.background;

  syncThemeButton();
  syncLangControl();
  $('transport-mode').value = d.transportMode || (platform.hasWebSerial ? 'serial' : 'wifi');
  $('baud-rate').value = String(d.baudRate || 115200);
  $('wifi-host').value = d.wifiHost || '192.168.1.100';
  if ($('wifi-http-port')) $('wifi-http-port').value = String(d.wifiHttpPort || 80);
  $('wifi-ws-port').value = String(d.wifiWsPort || 81);
  if ($('bt-profile')) $('bt-profile').value = d.bluetoothProfile || 'auto';
  updateTransportOptionVisibility();

  $('paper-preset').value = l.paperPreset || 'A4';
  $('paper-custom-w').value = String(l.customWidthMm || 210);
  $('paper-custom-h').value = String(l.customHeightMm || 297);
  $('paper-landscape').checked = Boolean(l.landscape);
  $('page-guide-style').value = l.pageGuideStyle || 'ruled';
  $('toggle-frames').checked = l.showFrames !== false;
  preview.setShowBoxFrames(l.showFrames !== false);
  $('toggle-travel').checked = state.showTravelPaths !== false;
  preview.setShowTravel(state.showTravelPaths !== false);

  refreshAllFontSelects();
  $('use-personal-glyphs').checked = l.usePersonalGlyphs !== false;
  updatePersonalGlyphCount();

  $('bg-visible').checked = bg.visible !== false;
  $('bg-opacity').value = String(bg.opacity ?? 0.55);
  $('val-bg-opacity').textContent = `${Math.round((bg.opacity ?? 0.55) * 100)}%`;
  $('bg-fit-mode').value = bg.fitMode || 'stretch';
  $('bg-scale').value = String(bg.scale ?? 1.0);
  $('bg-offset-x').value = String(bg.offsetXMm ?? 0);
  $('bg-offset-y').value = String(bg.offsetYMm ?? 0);

  $('ttf-stroke-mode').value = l.ttfStrokeMode || 'median_fit';
  $('stroke-smooth').checked = l.strokeSmooth !== false;
  $('tps-strength').value = String(l.tpsStrength ?? 0.18);
  $('size-jitter').value = String(l.sizeJitter);
  $('angle-jitter').value = String(l.angleJitterDeg);
  $('baseline-jitter').value = String(l.baselineJitterMm);
  $('stroke-noise').value = String(l.strokeNoiseMm ?? 0);
  updateJitterLabels();

  refreshDevicePresetSelect();
  $('device-preset').value = state.devicePresetKey || 'grbl_esp32_stepper';
  $('send-mode').value = d.sendMode || 'buffered';
  controller.sendMode = d.sendMode || 'buffered';
  controller.setCustomErrors(d.customErrors || []);
  $('pen-type').value = d.penType || 'stepper';
  $('pen-up-val').value = String(d.penUp ?? 0);
  $('pen-down-val').value = String(d.penDown ?? -2);
  $('pen-speed').value = String(d.penSpeed ?? 7000);
  $('pause-time').value = String(d.pauseTime ?? 0);
  $('custom-pen-up').value = d.customPenUp || '';
  $('custom-pen-down').value = d.customPenDown || '';
  updatePenFieldVisibility();

  $('speed-profile').value = d.speedProfile || 'standard';
  $('write-speed').value = String(d.writeSpeed ?? 8000);
  $('travel-speed').value = String(d.travelSpeed ?? 10000);
  $('simplify-tol').value = String(d.simplifyToleranceMm ?? 0.1);
  $('connect-gap').value = String(d.connectGapMm ?? 0.5);
  $('compact-gcode').checked = d.compactGcode !== false;
  $('optimize-box-order').checked = d.optimizeBoxOrder !== false;
  $('pause-on-penup').checked = Boolean(d.pauseOnPenUp);
  syncAxisMappingUi();
  $('origin-corner').value = d.originCorner || 'top-left';
  $('write-done-pos').value = d.writeDonePos || 'origin';
  $('offset-x').value = String(d.offsetX ?? 0);
  $('offset-y').value = String(d.offsetY ?? 0);
  $('flip-180').checked = Boolean(d.flip180);
  $('auto-set-origin').checked = Boolean(d.autoSetOrigin);

  if ($('cfg-paper-cmd')) $('cfg-paper-cmd').value = d.paperChangeCmd || '';
  if ($('cfg-paper-timeout')) $('cfg-paper-timeout').value = String(d.paperChangeTimeoutSec ?? 30);
  if ($('cfg-paper-wait-idle')) $('cfg-paper-wait-idle').checked = d.paperChangeWaitIdle !== false;
  renderCustomErrorsList();
  syncPaperChangeQuickUi();

  syncRightInspector();
}

function getAllDevicePresets() {
  return { ...DEVICE_PRESETS, ...(state.customDevicePresets || {}) };
}

function refreshDevicePresetSelect() {
  const sel = $('device-preset');
  if (!sel) return;
  const cur = state.devicePresetKey || 'grbl_esp32_stepper';
  sel.innerHTML = '';
  for (const [k, p] of Object.entries(DEVICE_PRESETS)) {
    const opt = document.createElement('option');
    opt.value = k;
    opt.textContent = p.presetName || k;
    sel.appendChild(opt);
  }
  const customs = state.customDevicePresets || {};
  const customKeys = Object.keys(customs);
  if (customKeys.length > 0) {
    const grp = document.createElement('optgroup');
    grp.label = '自定义衍生型号预设';
    for (const k of customKeys) {
      const opt = document.createElement('option');
      opt.value = k;
      opt.textContent = customs[k]?.presetName || k;
      grp.appendChild(opt);
    }
    sel.appendChild(grp);
  }
  if (DEVICE_PRESETS[cur] || customs[cur]) {
    sel.value = cur;
  }
  $('del-device-preset-btn')?.classList.toggle('hidden', !String(cur).startsWith('custom:'));
}

function syncPaperChangeQuickUi() {
  const cmd = String(state.device.paperChangeCmd || '').trim();
  $('quick-paper-change-btn')?.classList.toggle('hidden', !cmd);
  updateBatchPipelineSummaryUi();
}

function describeBatchPipelineSummary(pipeline) {
  const p = normalizeBatchPipeline(pipeline);
  const countStage = (arr) => (arr || []).filter((s) => s.enabled !== false).length;
  const totalSteps =
    countStage(p.beforeBatch) +
    countStage(p.beforePage) +
    countStage(p.betweenPages) +
    countStage(p.afterBatch);
  const gcodeBetween = (p.betweenPages || []).find((s) => s.enabled !== false && s.type === 'gcode');
  if (gcodeBetween) {
    const firstLine = String(gcodeBetween.gcode || '').split(/\r?\n/)[0]?.trim() || '';
    return `编排：自动 (${firstLine || 'G-code'}${totalSteps > 1 ? ` 等${totalSteps}步` : ''})`;
  }
  const hasPause = [...p.beforeBatch, ...p.beforePage, ...p.betweenPages, ...p.afterBatch].some(
    (s) => s.enabled !== false && s.type === 'pause'
  );
  if (hasPause) return `编排：手动弹窗换纸 (${totalSteps}步)`;
  return totalSteps > 0 ? `编排：自定义 (${totalSteps}步)` : '编排：无页间动作（直连）';
}

function updateBatchPipelineSummaryUi() {
  const pipe = state.batchMode?.pipeline || createBatchPipelinePreset('manual');
  const txt = describeBatchPipelineSummary(pipe);
  if ($('batch-pipeline-summary')) $('batch-pipeline-summary').textContent = txt;
  if ($('batch-pipeline-preview')) $('batch-pipeline-preview').textContent = txt;
  const batchBtn = $('start-batch-write-btn');
  if (batchBtn && getLocale() === 'zh-CN') {
    const hasAutoGcode = (pipe.betweenPages || []).some((s) => s.enabled !== false && s.type === 'gcode');
    batchBtn.textContent = hasAutoGcode ? '📚 批量自动连写（自动换页）' : '📚 批量写全部页（换纸暂停）';
  }
}

function renderCustomErrorsList() {
  const listEl = $('custom-errors-list');
  if (!listEl) return;
  const rules = Array.isArray(state.device.customErrors) ? state.device.customErrors : [];
  listEl.innerHTML = '';
  if (rules.length === 0) {
    listEl.innerHTML = '<div class="muted-cell">暂无自定义错误码规则（可点上方 + 添加缺纸 error:90）</div>';
    return;
  }

  for (const rule of rules) {
    const row = document.createElement('div');
    row.className = 'custom-err-row';

    const top = document.createElement('div');
    top.className = 'custom-err-row-top';

    const codeInp = document.createElement('input');
    codeInp.type = 'text';
    codeInp.className = 'input-xs mono';
    codeInp.style.width = '78px';
    codeInp.placeholder = 'error:90';
    codeInp.value = rule.code || '';
    codeInp.setAttribute('aria-label', '自定义错误码');
    codeInp.addEventListener('input', () => {
      rule.code = codeInp.value.trim();
      controller.setCustomErrors(state.device.customErrors);
      saveAppState(state);
    });

    const msgInp = document.createElement('input');
    msgInp.type = 'text';
    msgInp.className = 'input-xs mono';
    msgInp.style.flex = '1';
    msgInp.placeholder = '可选 MSG 关键词 (如 error=90)';
    msgInp.value = rule.msgMatch || '';
    msgInp.setAttribute('aria-label', '辅助 MSG 关键词');
    msgInp.addEventListener('input', () => {
      rule.msgMatch = msgInp.value.trim();
      controller.setCustomErrors(state.device.customErrors);
      saveAppState(state);
    });

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'btn btn-xs btn-danger';
    delBtn.textContent = '删';
    delBtn.addEventListener('click', () => {
      state.device.customErrors = state.device.customErrors.filter((r) => r.id !== rule.id);
      controller.setCustomErrors(state.device.customErrors);
      saveAppState(state);
      renderCustomErrorsList();
    });

    top.append(codeInp, msgInp, delBtn);

    const bot = document.createElement('div');
    bot.className = 'custom-err-row-bot';

    const labelInp = document.createElement('input');
    labelInp.type = 'text';
    labelInp.className = 'input-xs';
    labelInp.style.flex = '1';
    labelInp.placeholder = '提示说明（如：缺纸，请补纸）';
    labelInp.value = rule.label || '';
    labelInp.setAttribute('aria-label', '错误提示说明');
    labelInp.addEventListener('input', () => {
      rule.label = labelInp.value;
      controller.setCustomErrors(state.device.customErrors);
      saveAppState(state);
    });

    const actSel = document.createElement('select');
    actSel.className = 'select-xs';
    actSel.setAttribute('aria-label', '异常动作策略');
    for (const [val, txt] of [
      ['pause_refill', '暂停等补纸/恢复'],
      ['abort', '立即中止任务'],
      ['warn', '仅提示警告并继续'],
    ]) {
      const o = document.createElement('option');
      o.value = val;
      o.textContent = txt;
      actSel.appendChild(o);
    }
    actSel.value = rule.action || 'pause_refill';
    actSel.addEventListener('change', () => {
      rule.action = actSel.value;
      controller.setCustomErrors(state.device.customErrors);
      saveAppState(state);
    });

    bot.append(labelInp, actSel);
    row.append(top, bot);
    listEl.appendChild(row);
  }
}

function syncAxisMappingUi() {
  const d = state.device;
  const xAxis = String(d.pageXAxis || 'X').toUpperCase() === 'Y' ? 'Y' : 'X';
  let yAxis = String(d.pageYAxis || 'Y').toUpperCase() === 'Y' ? 'Y' : 'X';
  if (yAxis === xAxis) yAxis = xAxis === 'X' ? 'Y' : 'X';

  const xSign = Number(d.pageXSign ?? 1) < 0 ? -1 : 1;
  const ySign = Number(d.pageYSign ?? -1) < 0 ? -1 : 1;
  d.pageXAxis = xAxis;
  d.pageYAxis = yAxis;
  d.pageXSign = xSign;
  d.pageYSign = ySign;
  d.directionPreset = detectDirectionPreset(d);

  $('direction-preset').value = d.directionPreset;
  if ($('landscape-rotate-mode')) {
    $('landscape-rotate-mode').value = ['cw90', 'ccw90', 'none'].includes(d.landscapeRotateMode)
      ? d.landscapeRotateMode
      : 'cw90';
  }
  $('page-x-axis').value = xAxis;
  $('page-x-sign').value = String(xSign);
  $('page-y-axis').value = yAxis;
  $('page-y-sign').value = String(ySign);

  const xSym = xSign > 0 ? '+' : '-';
  const ySym = ySign > 0 ? '+' : '-';
  const curPg = pages?.[activePageIndex];
  const paperDim = curPg
    ? { widthMm: curPg.widthMm, heightMm: curPg.heightMm }
    : resolvePaperDimensions(state.layout);
  const rot = resolveEffectiveLandscapeRotation(paperDim.widthMm, paperDim.heightMm, d);
  const baseAxisStr = `纸面右(→) = 电机 ${xAxis}${xSym} · 纸面下(↓) = 电机 ${yAxis}${ySym}`;
  $('axis-mapping-summary').textContent =
    rot === 'none'
      ? baseAxisStr
      : `横版 ${paperDim.widthMm}×${paperDim.heightMm}mm → 写入自动${rot === 'cw90' ? '顺时针' : '逆时针'}旋转 90°（适配竖向纸床） · ${baseAxisStr}`;

  const physXSign = xAxis === 'X' ? xSign : ySign;
  const physYSign = xAxis === 'Y' ? xSign : ySign;
  $('invert-x-btn').textContent = `X 轴 (${physXSign > 0 ? '+' : '-'}) 取反`;
  $('invert-y-btn').textContent = `Y 轴 (${physYSign > 0 ? '+' : '-'}) 取反`;

  const setJogLabel = (dir, text) => {
    const btn = document.querySelector(`.jog-btn[data-jog="${dir}"]`);
    if (btn) btn.textContent = text;
  };
  setJogLabel('up', `▲ ${yAxis}${-ySign > 0 ? '+' : '-'}`);
  setJogLabel('down', `▼ ${yAxis}${ySym}`);
  setJogLabel('left', `◀ ${xAxis}${-xSign > 0 ? '+' : '-'}`);
  setJogLabel('right', `${xAxis}${xSym} ▶`);
}

function updateTransportOptionVisibility() {
  const mode = $('transport-mode').value;
  $('serial-opts').classList.toggle('hidden', mode !== 'serial');
  $('wifi-opts').classList.toggle('hidden', mode !== 'wifi');
  $('bt-opts')?.classList.toggle('hidden', mode !== 'bluetooth');
}

function updatePenFieldVisibility() {
  const t = $('pen-type').value;
  $('custom-pen-fields').classList.toggle('hidden', t !== 'custom');
  $('lbl-pen-up').textContent = t === 'stepper' ? '抬笔值 (Z mm)' : '抬笔 PWM (S)';
  $('lbl-pen-down').textContent = t === 'stepper' ? '落笔值 (Z mm)' : '落笔 PWM (S)';
}

function updateJitterLabels() {
  $('val-tps-strength').textContent = `${Math.round((state.layout.tpsStrength || 0) * 100)}%`;
  $('val-size-jitter').textContent = `${Math.round(state.layout.sizeJitter * 100)}%`;
  $('val-angle-jitter').textContent = `${state.layout.angleJitterDeg}°`;
  $('val-baseline-jitter').textContent = `${state.layout.baselineJitterMm}mm`;
  $('val-stroke-noise').textContent = `${state.layout.strokeNoiseMm}mm`;
}

// ---- 背景底图加载（支持每页独立底图 + 全局兼容底图） ----
function loadImageFromDataUrl(dataUrl) {
  return new Promise((resolve) => {
    if (!dataUrl) {
      resolve(null);
      return;
    }
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = dataUrl;
  });
}

async function syncActivePageBackground() {
  const seq = ++bgSyncSeq;
  const page = pages[activePageIndex];
  const dIdx = page?.docPageIndex !== undefined ? page.docPageIndex : activeDocPageIndex;
  const docPage = state.docPages?.[dIdx];
  const assetKey = docPage?.bgAssetKey || null;

  if (!assetKey) {
    preview.setBackgroundImage(bgImageEl, state.background);
    return;
  }

  let cached = pageBgImageCache.get(assetKey);
  if (!cached) {
    const dataUrl = await loadBackgroundImage(assetKey);
    if (seq !== bgSyncSeq) return;
    if (dataUrl) {
      const img = await loadImageFromDataUrl(dataUrl);
      if (seq !== bgSyncSeq) return;
      if (img) {
        cached = { dataUrl, img };
        pageBgImageCache.set(assetKey, cached);
      }
    }
  }
  preview.setBackgroundImage(cached?.img || null, state.background);
}

function applyBgDataUrl(dataUrl) {
  bgDataUrl = dataUrl;
  if (!dataUrl) {
    bgImageEl = null;
    syncActivePageBackground();
  syncAxisMappingUi();
    return;
  }
  const img = new Image();
  img.onload = () => {
    bgImageEl = img;
    syncActivePageBackground();
  syncAxisMappingUi();
  };
  img.src = dataUrl;
}

function loadBackgroundFile(file) {
  const reader = new FileReader();
  reader.onload = async () => {
    const dataUrl = String(reader.result || '');
    state.background.visible = true;
    $('bg-visible').checked = true;
    const curDocPage = state.docPages?.[activeDocPageIndex];
    if (curDocPage && (curDocPage.bgAssetKey || state.docPages.length > 1)) {
      const key = curDocPage.bgAssetKey || `page_bg_${Date.now().toString(36)}_${activeDocPageIndex}`;
      const img = await loadImageFromDataUrl(dataUrl);
      if (img) pageBgImageCache.set(key, { dataUrl, img });
      curDocPage.bgAssetKey = key;
      await saveBackgroundImage(dataUrl, key);
      syncActivePageBackground();
  syncAxisMappingUi();
    } else {
      applyBgDataUrl(dataUrl);
      await saveBackgroundImage(dataUrl);
    }
    saveAppState(state);
    showToast('已加载本页背景底图并写入本地缓存', 'success');
  };
  reader.readAsDataURL(file);
}

// ---- 排版与画布更新 ----
let typesetSeq = 0;
let rebuildTimer = null;

function scheduleRebuild(delay = 120) {
  clearTimeout(rebuildTimer);
  rebuildTimer = setTimeout(() => rebuildDocument(), delay);
}

async function rebuildDocument({ resetPlayback = false, focusDocPageIndex = null } = {}) {
  const seq = ++typesetSeq;
  saveAppState(state);

  if (importedGcodePage) {
    pages = [importedGcodePage];
    activePageIndex = 0;
    $('external-mode-banner').classList.remove('hidden');
    renderPageTabs();
    showActivePage({ resetPlayback });
    updateFloatBarPosition();
    return;
  }
  $('external-mode-banner').classList.add('hidden');

  const batchActive = Boolean(state.batchMode?.enabled && state.batchMode?.rows?.length > 0);
  const batchBadge = $('batch-count-badge');
  const docCount = Array.isArray(state.docPages) ? state.docPages.length : 1;

  const renderCurrentPages = (resetPb) => {
    pages = typesetDocument({
      docPages: batchActive ? null : state.docPages,
      elements: state.elements,
      layoutConfig: state.layout,
      signerBindings: state.signerBindings,
      fontEngine,
      batchRows: batchActive ? state.batchMode.rows : null,
    });

    if (!batchActive && focusDocPageIndex !== null) {
      const focusedPhys = pages.findIndex((p) => p.docPageIndex === focusDocPageIndex);
      if (focusedPhys >= 0) activePageIndex = focusedPhys;
    }

    if (activePageIndex >= pages.length) {
      activePageIndex = Math.max(0, pages.length - 1);
    }
    const targetDocIdx = pages[activePageIndex]?.docPageIndex;
    if (!batchActive && targetDocIdx !== undefined) {
      activeDocPageIndex = Math.max(0, Math.min(docCount - 1, targetDocIdx));
    }

    if (batchBadge) {
      batchBadge.textContent = batchActive
        ? `${state.batchMode.rows.length} 份`
        : pages.length > 1
          ? `${pages.length} 页`
          : t('library.batchSingle');
    }

    if ($('del-page-btn')) $('del-page-btn').disabled = batchActive || docCount <= 1;
    if ($('add-page-btn')) $('add-page-btn').disabled = batchActive;
    if ($('dup-page-btn')) $('dup-page-btn').disabled = batchActive;
    if ($('batch-del-page-btn')) $('batch-del-page-btn').disabled = batchActive || docCount <= 1;
    if ($('batch-run-now-btn')) $('batch-run-now-btn').disabled = pages.length <= 1 || controller.isJobRunning;

    renderPageTabs();
    showActivePage({ resetPlayback: resetPb });
    $('start-batch-write-btn').disabled = pages.length <= 1 || controller.isJobRunning;
    if (!selectedBoxId) {
      renderPageOutline();
    }
    if (batchDialog?.open) {
      renderBatchDocPagesList();
    }
  };

  // 先立即排版并渲染（即使断网或 CDN 阻塞也能在 16ms 内响应）
  renderCurrentPages(resetPlayback);

  const jobs = [];
  const collectElementJobs = (els) => {
    for (const el of els || []) {
      if (!el || el.visible === false || el.kind === 'svg') continue;
      if (el.kind === 'multisign') {
        for (const k of el.signerKeys || []) {
          const itemBinding = resolveBoxFontBinding(
            { kind: 'signature', text: k, fontId: 'auto' },
            state.layout,
            state.signerBindings,
            fontEngine
          );
          if (itemBinding.type === 'font') {
            jobs.push({ text: k, config: { ...state.layout, fontId: itemBinding.fontId } });
          }
        }
        continue;
      }
      if (!el.text?.trim()) continue;
      const binding = resolveBoxFontBinding(el, state.layout, state.signerBindings, fontEngine);
      if (binding.type === 'font') {
        jobs.push({
          text: el.text,
          config: { ...state.layout, fontId: binding.fontId },
        });
      }
    }
  };

  if (batchActive) {
    for (const row of state.batchMode.rows) {
      collectElementJobs(
        state.elements.map((el) => {
          const k = String(el?.name || '').trim();
          if (!k || !(k in row)) return el;
          const v = String(row[k] ?? '');
          if (el.kind === 'multisign') {
            return { ...el, signerKeys: v.split(/[,，、;|；\s]+/).filter(Boolean) };
          }
          if (el.subkind === 'rmb' && Number.isFinite(Number(v))) {
            return { ...el, text: numberToChineseRmb(Number(v)) || v };
          }
          return { ...el, text: v };
        })
      );
    }
  } else {
    for (const pg of state.docPages || []) {
      collectElementJobs(pg.elements || []);
    }
  }

  const statusEl = $('font-load-status');
  if (jobs.length === 0) {
    statusEl.textContent = '就绪';
    return;
  }

  try {
    await fontEngine.prepareJobs(jobs, (done, total) => {
      if (seq !== typesetSeq) return;
      statusEl.textContent = `加载笔画: ${done}/${total}`;
    });
    if (seq !== typesetSeq) return;
    const defFont = fontLibrary.getFontById(state.layout.defaultFontId || 'medians:hanzi');
    statusEl.textContent = `已就绪（${defFont?.name || '默认'}）`;
    renderCurrentPages(false);
    const curBox = findSelectedBox();
    if (curBox) updateBoxResolvedHint(curBox);
  } catch {
    if (seq !== typesetSeq) return;
    statusEl.textContent = '部分字体已回退离线骨架';
  }
}

function selectCanvasPage(idx, { focusDoc = true } = {}) {
  closeInlineEditor();
  outlineShowAll = false;
  activePageIndex = Math.max(0, Math.min(pages.length - 1, idx));
  const targetDocIdx = pages[activePageIndex]?.docPageIndex;
  if (focusDoc && targetDocIdx !== undefined && !state.batchMode?.enabled) {
    activeDocPageIndex = Math.max(0, Math.min((state.docPages?.length || 1) - 1, targetDocIdx));
  }
  const hadSelection = Boolean(selectedBoxId);
  if (selectedBoxId && !state.elements.some((b) => b.id === selectedBoxId)) {
    selectedBoxId = hadSelection && state.elements.length === 1 ? state.elements[0].id : null;
  }
  renderPageTabs();
  showActivePage({ resetPlayback: true });
  syncRightInspector();
  updateFloatBarPosition();
  if (batchDialog?.open) renderBatchDocPagesList();
}

function addNewDocPage({ copyCurrent = false, customElements = null } = {}) {
  closeInlineEditor();
  importedGcodePage = null;
  if (state.batchMode?.enabled) {
    state.batchMode.enabled = false;
  }
  let newEls;
  if (Array.isArray(customElements)) {
    newEls = customElements;
  } else if (copyCurrent) {
    const stamp = Date.now().toString(36).slice(-4);
    newEls = (state.elements || []).map((el, i) => ({
      ...structuredClone(el),
      id: `${el.kind || 'el'}_${stamp}_${i}`,
    }));
  } else {
    const { widthMm, heightMm } = resolvePaperDimensions(state.layout);
    const box =
      state.layout.pageGuideStyle === 'composition'
        ? createCompositionPageBox('', { paperWidthMm: widthMm, paperHeightMm: heightMm })
        : createFullPageTextBox('', { paperWidthMm: widthMm, paperHeightMm: heightMm });
    box.id = `page_${Date.now().toString(36).slice(-4)}`;
    newEls = [box];
  }
  const copiedBgKey = copyCurrent ? state.docPages?.[activeDocPageIndex]?.bgAssetKey || null : null;
  const newPage = createDocPage(newEls, null, copiedBgKey);
  const insertAt = Math.min(state.docPages.length, activeDocPageIndex + 1);
  state.docPages.splice(insertAt, 0, newPage);
  activeDocPageIndex = insertAt;
  selectedBoxId = newPage.elements[0]?.id || null;
  commitSnapshot();

  const expectedPhysicalIdx = pages.filter((p) => (p.docPageIndex ?? 0) < insertAt).length;
  activePageIndex = expectedPhysicalIdx;
  syncRightInspector();
  rebuildDocument({ resetPlayback: true, focusDocPageIndex: insertAt });
  const targetPhysIdx = pages.findIndex((p) => p.docPageIndex === insertAt);
  if (targetPhysIdx >= 0 && targetPhysIdx !== activePageIndex) {
    activePageIndex = targetPhysIdx;
    renderPageTabs();
    showActivePage({ resetPlayback: true });
  }
  updateFloatBarPosition();
  return newPage;
}

function deleteCurrentDocPage(docIdx = activeDocPageIndex) {
  if (!Array.isArray(state.docPages) || state.docPages.length <= 1) {
    showToast('至少保留 1 页画布', 'warning');
    return false;
  }
  closeInlineEditor();
  const safeIdx = Math.max(0, Math.min(state.docPages.length - 1, docIdx));
  state.docPages.splice(safeIdx, 1);
  activeDocPageIndex = Math.max(0, Math.min(state.docPages.length - 1, safeIdx));
  selectedBoxId = null;
  commitSnapshot();
  syncRightInspector();
  rebuildDocument({ resetPlayback: true, focusDocPageIndex: activeDocPageIndex });
  const physIdx = pages.findIndex((p) => p.docPageIndex === activeDocPageIndex);
  if (physIdx >= 0) {
    activePageIndex = physIdx;
    renderPageTabs();
    showActivePage({ resetPlayback: true });
  }
  updateFloatBarPosition();
  return true;
}

function renderPageTabs() {
  const wrap = $('page-tabs');
  wrap.innerHTML = '';
  pages.forEach((p, idx) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `page-tab${idx === activePageIndex ? ' active' : ''}`;
    if (importedGcodePage) {
      btn.textContent = '外部 G-code';
    } else if (p.docPageIndex !== undefined && (p.docPageSubIndex || 0) > 0) {
      btn.textContent = `第 ${p.docPageIndex + 1}-${p.docPageSubIndex + 1} 页`;
    } else {
      btn.textContent = `第 ${idx + 1} 页`;
    }
    btn.addEventListener('click', () => selectCanvasPage(idx));
    wrap.appendChild(btn);
  });
}

function showActivePage({ resetPlayback = false } = {}) {
  const page = pages[activePageIndex];
  if (!page) return;
  preview.selectedBoxId = selectedBoxId;
  preview.setPage(page, state.device, { resetPlayback });
  syncActivePageBackground();
  syncAxisMappingUi();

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
  $('page-stats').textContent = `${page.charCount} 字 · ${page.strokes.length} 笔 · 书写 ${st.drawDistanceMm}mm · ${st.lineCount} 行`;
  const canvasEl = $('preview-canvas');
  if (canvasEl) {
    canvasEl.setAttribute(
      'aria-label',
      `${t('a11y.canvasAria')} (${activePageIndex + 1}/${pages.length}, ${page.charCount} chars, ${page.strokes.length} strokes)`
    );
  }
  syncAgentDomState();
}

// ---- 事件绑定：左侧组件盘、模板预设与弹窗 ----
document.querySelectorAll('.palette-item[data-comp-kind]').forEach((item) => {
  const kind = item.dataset.compKind;
  item.addEventListener('dragstart', (e) => {
    e.dataTransfer.setData('application/x-grbl-component', kind);
    e.dataTransfer.effectAllowed = 'copy';
  });
  item.addEventListener('click', () => {
    setLeftDrawerOpen(false);
    if (window.innerWidth <= 768) setMobileView('canvas');
    if (kind === 'svg') {
      pendingSvgDropCoords = null;
      $('import-svg-input').click();
      return;
    }
    addComponentAt(kind, null, null);
  });
});

$('preset-fullpage-btn').addEventListener('click', () => {
  setLeftDrawerOpen(false);
  if (window.innerWidth <= 768) setMobileView('canvas');
  closeInlineEditor();
  importedGcodePage = null;
  state.layout.paperPreset = 'A4';
  state.layout.landscape = false;
  state.layout.pageGuideStyle = 'ruled';
  if (state.docPages?.[activeDocPageIndex]) state.docPages[activeDocPageIndex].bgAssetKey = null;
  state.elements = [createFullPageTextBox(SAMPLE_TEXT)];
  selectedBoxId = state.elements[0].id;
  commitSnapshot();
  syncControlsFromState();
  preview._needsInitialFit = true;
  rebuildDocument({ resetPlayback: true });
  showToast('已重置为 A4 全页自由文本框（双击纸面可输入，拖入签名可混排）', 'success');
});

$('quick-receipt-btn').addEventListener('click', () => {
  closeInlineEditor();
  importedGcodePage = null;
  state.layout.paperPreset = 'RECEIPT_STD';
  state.layout.landscape = true;
  state.layout.pageGuideStyle = 'none';
  if (state.docPages?.[activeDocPageIndex]) state.docPages[activeDocPageIndex].bgAssetKey = null;
  state.elements = createReceiptDemoBoxes();
  selectedBoxId = state.elements[0]?.id || null;
  commitSnapshot();
  syncControlsFromState();
  preview._needsInitialFit = true;
  rebuildDocument({ resetPlayback: true });
  showToast('已切换为三联收据模板 (190 × 93 mm)', 'success');
});

$('quick-multisign-btn').addEventListener('click', () => {
  closeInlineEditor();
  importedGcodePage = null;
  state.layout.paperPreset = 'A4';
  state.layout.landscape = false;
  state.layout.pageGuideStyle = 'none';
  if (state.docPages?.[activeDocPageIndex]) state.docPages[activeDocPageIndex].bgAssetKey = null;
  state.elements = createA4MultiSignDemoBoxes();
  selectedBoxId = state.elements[0]?.id || null;
  commitSnapshot();
  syncControlsFromState();
  preview._needsInitialFit = true;
  rebuildDocument({ resetPlayback: true });
  showToast('已生成 A4 多签名表格（每个签名自动匹配 KV 字体）', 'success');
});

$('preset-comp-btn').addEventListener('click', () => {
  closeInlineEditor();
  importedGcodePage = null;
  state.layout.paperPreset = 'A4';
  state.layout.landscape = false;
  state.layout.pageGuideStyle = 'composition';
  if (state.docPages?.[activeDocPageIndex]) state.docPages[activeDocPageIndex].bgAssetKey = null;
  state.elements = [createCompositionPageBox(SAMPLE_TEXT)];
  selectedBoxId = state.elements[0].id;
  commitSnapshot();
  syncControlsFromState();
  preview._needsInitialFit = true;
  rebuildDocument({ resetPlayback: true });
  showToast('已切换为 A4 作文方格（自动分页）', 'info');
});

$('preset-clear-btn').addEventListener('click', () => {
  closeInlineEditor();
  importedGcodePage = null;
  state.elements = [];
  selectedBoxId = null;
  commitSnapshot();
  syncRightInspector();
  rebuildDocument({ resetPlayback: true, focusDocPageIndex: activeDocPageIndex });
  updateFloatBarPosition();
  showToast('已清空当前画布组件，可从左侧拖入组件', 'info');
});

async function importAndActivateGfontFiles(fileList) {
  if (!fileList || fileList.length === 0) return;
  showToast('正在离线解析 .gfont 单线字库...', 'info');
  const res = await fontLibrary.importLocalFiles(fileList);
  if (res.imported.length === 0) {
    const errMsg = res.failed[0]?.error || '未检测到有效的 .gfont 字库文件';
    showToast(`导入 .gfont 失败：${errMsg}`, 'error');
    return;
  }

  const first = res.imported[0];
  state.layout.defaultFontId = first.id;

  const box = findSelectedBox();
  if (box && box.kind !== 'svg' && box.kind !== 'multisign' && box.fontId && box.fontId !== 'auto') {
    box.fontId = first.id;
    commitSnapshot();
  }

  refreshAllFontSelects();
  syncControlsFromState();
  syncRightInspector();
  await rebuildDocument();
  showToast(`已离线解析「${first.name}」(${first.glyphCount || 0} 字，保留原笔顺) 并立即启用`, 'success');
}

$('open-kv-studio-btn').addEventListener('click', () => {
  refreshAllFontSelects();
  kvStudioDialog.showModal();
});
$('open-font-studio-btn').addEventListener('click', () => fontStudioDialog.open('all'));
$('open-recorder-btn').addEventListener('click', () => {
  const box = findSelectedBox();
  recorderDialog.openSignature(box?.kind === 'signature' && box.text?.trim() ? box.text.trim() : '张三');
});

$('undo-btn').addEventListener('click', () => performUndo());

// ---- 右侧 Tab 切换 ----
document.querySelectorAll('[data-right-tab]').forEach((btn) => {
  btn.addEventListener('click', () => switchRightTab(btn.dataset.rightTab));
});
$('prop-back-page-btn').addEventListener('click', () => {
  selectedBoxId = null;
  preview.setSelectedBoxId(null);
  syncRightInspector();
  updateFloatBarPosition();
});

$('add-page-btn')?.addEventListener('click', () => {
  addNewDocPage({ copyCurrent: false });
  showToast(`已新增第 ${activeDocPageIndex + 1} 页画布（共 ${state.docPages.length} 页）`, 'success');
});

$('dup-page-btn')?.addEventListener('click', () => {
  addNewDocPage({ copyCurrent: true });
  showToast(`已复制当前页为第 ${activeDocPageIndex + 1} 页`, 'success');
});

$('del-page-btn')?.addEventListener('click', () => {
  if (deleteCurrentDocPage(activeDocPageIndex)) {
    showToast(`已删除画布页，当前共 ${state.docPages.length} 页`, 'info');
  }
});
const bindLayoutInput = (id, key, parser = (v) => v, onAfter) => {
  const el = $(id);
  const evt = el.tagName === 'SELECT' || el.type === 'checkbox' ? 'change' : 'input';
  el.addEventListener(evt, (e) => {
    const val = e.target.type === 'checkbox' ? e.target.checked : parser(e.target.value);
    state.layout[key] = val;
    onAfter?.(val);
    rebuildDocument();
  });
};

bindLayoutInput('paper-preset', 'paperPreset', String, () => {
  $('custom-paper-row').classList.toggle('hidden', $('paper-preset').value !== 'CUSTOM');
  commitSnapshot();
  preview._needsInitialFit = true;
});
bindLayoutInput('paper-custom-w', 'customWidthMm', Number);
bindLayoutInput('paper-custom-h', 'customHeightMm', Number);
bindLayoutInput('paper-landscape', 'landscape', Boolean, () => {
  if (state.layout.paperPreset === 'CUSTOM') {
    const w = Number(state.layout.customWidthMm || 210);
    const h = Number(state.layout.customHeightMm || 297);
    if ((state.layout.landscape && w < h) || (!state.layout.landscape && w > h)) {
      state.layout.customWidthMm = h;
      state.layout.customHeightMm = w;
      $('paper-custom-w').value = String(h);
      $('paper-custom-h').value = String(w);
    }
  }
  const { widthMm, heightMm } = resolvePaperDimensions(state.layout);
  if (
    state.elements?.length === 1 &&
    (['el_fullpage', 'el_composition'].includes(state.elements[0]?.id) ||
      String(state.elements[0]?.id || '').startsWith('page_'))
  ) {
    state.elements[0].widthMm = Math.max(40, widthMm - 36);
    state.elements[0].heightMm = Math.max(40, heightMm - 48);
  }
  commitSnapshot();
  preview._needsInitialFit = true;
  syncAxisMappingUi();
});
bindLayoutInput('page-guide-style', 'pageGuideStyle', String, () => commitSnapshot());
bindLayoutInput('toggle-frames', 'showFrames', Boolean, (val) => {
  preview.setShowBoxFrames(val);
});
bindLayoutInput('global-font-select', 'defaultFontId', String, () => {
  syncRightInspector();
});
bindLayoutInput('use-personal-glyphs', 'usePersonalGlyphs', Boolean);

$('ttf-stroke-mode').addEventListener('change', (e) => {
  state.layout.ttfStrokeMode = e.target.value;
  clearSkeletonCache();
  rebuildDocument();
});
bindLayoutInput('stroke-smooth', 'strokeSmooth', Boolean);
bindLayoutInput('tps-strength', 'tpsStrength', Number, updateJitterLabels);
bindLayoutInput('size-jitter', 'sizeJitter', Number, updateJitterLabels);
bindLayoutInput('angle-jitter', 'angleJitterDeg', Number, updateJitterLabels);
bindLayoutInput('baseline-jitter', 'baselineJitterMm', Number, updateJitterLabels);
bindLayoutInput('stroke-noise', 'strokeNoiseMm', Number, updateJitterLabels);

$('reroll-seed-btn').addEventListener('click', () => {
  state.layout.randomSeed = Math.floor(Math.random() * 999999) + 1;
  rebuildDocument();
});

// ---- 悬浮工具条与就地编辑器事件 ----
$('canvas-inline-textarea').addEventListener('input', (e) => {
  const box = (state.elements || []).find((b) => b.id === inlineEditingBoxId);
  if (!box) return;
  box.text = e.target.value;
  if (selectedBoxId === box.id) {
    $('box-text').value = box.text;
    if (box.kind === 'signature') renderQuickSignerChips(box);
    updateBoxResolvedHint(box);
  }
  scheduleRebuild(90);
});

$('canvas-inline-textarea').addEventListener('keydown', (e) => {
  const box = (state.elements || []).find((b) => b.id === inlineEditingBoxId);
  if (e.key === 'Escape' || ((e.metaKey || e.ctrlKey) && e.key === 'Enter')) {
    e.preventDefault();
    closeInlineEditor();
    rebuildDocument();
  } else if (e.key === 'Enter' && !e.shiftKey && box && box.wrap === false) {
    e.preventDefault();
    closeInlineEditor();
    rebuildDocument();
  }
});

$('canvas-inline-textarea').addEventListener('blur', () => {
  closeInlineEditor();
  rebuildDocument();
});

$('float-font-select').addEventListener('change', (e) => {
  const box = findSelectedBox();
  if (!box) return;
  box.fontId = e.target.value;
  commitSnapshot();
  syncRightInspector();
  rebuildDocument();
  updateFloatBarPosition();
});

$('float-size-dec').addEventListener('click', () => {
  const box = findSelectedBox();
  if (!box) return;
  box.fontSizeMm = Math.max(2, Math.round(((box.fontSizeMm ?? 6) - 0.5) * 10) / 10);
  commitSnapshot();
  syncRightInspector();
  rebuildDocument();
  updateFloatBarPosition();
});

$('float-size-inc').addEventListener('click', () => {
  const box = findSelectedBox();
  if (!box) return;
  box.fontSizeMm = Math.min(40, Math.round(((box.fontSizeMm ?? 6) + 0.5) * 10) / 10);
  commitSnapshot();
  syncRightInspector();
  rebuildDocument();
  updateFloatBarPosition();
});

$('float-dup-btn').addEventListener('click', () => duplicateBox(selectedBoxId));
$('float-lock-btn').addEventListener('click', () => {
  const box = findSelectedBox();
  if (!box) return;
  box.locked = !box.locked;
  commitSnapshot();
  syncRightInspector();
  rebuildDocument();
  updateFloatBarPosition();
});
$('float-del-btn').addEventListener('click', () => deleteBox(selectedBoxId));

// ---- 右侧属性检查器控件绑定 ----
const bindBoxInput = (id, key, parser = (v) => v, onAfter) => {
  const el = $(id);
  const evt = el.tagName === 'SELECT' || el.type === 'checkbox' ? 'change' : 'input';
  el.addEventListener(evt, (e) => {
    const box = findSelectedBox();
    if (!box) return;
    box[key] = e.target.type === 'checkbox' ? e.target.checked : parser(e.target.value);
    onAfter?.(box);
    scheduleRebuild(100);
  });
};

bindBoxInput('box-name', 'name', String);
bindBoxInput('box-text', 'text', String, (box) => {
  if (box.kind === 'signature') renderQuickSignerChips(box);
  updateBoxResolvedHint(box);
});
bindBoxInput('box-font-id', 'fontId', String, (box) => {
  updateBoxResolvedHint(box);
  updateFloatBarPosition();
});
bindBoxInput('box-fontsize', 'fontSizeMm', (v) => Math.max(2, Number(v)), () => updateFloatBarPosition());
bindBoxInput('box-spacing', 'charSpacingMm', Number);
bindBoxInput('box-lineheight', 'lineHeightMm', (v) => Math.max(3, Number(v)));
bindBoxInput('box-align', 'align', String);
bindBoxInput('box-skew', 'skewDeg', Number);
bindBoxInput('box-tps', 'tpsStrength', (v) => (v === '' ? null : Math.max(0, Math.min(1, Number(v)))));
bindBoxInput('box-offset-x', 'offsetXMm', Number);
bindBoxInput('box-offset-y', 'offsetYMm', Number);
bindBoxInput('box-layout-style', 'layoutStyle', String, (box) => {
  $('box-grid-opts').classList.toggle('hidden', box.layoutStyle !== 'grid');
});
bindBoxInput('box-comp-cell', 'compCellMm', (v) => Math.max(4, Number(v)));
bindBoxInput('box-wrap', 'wrap', Boolean);
bindBoxInput('box-indent', 'firstLineIndent', Boolean);
bindBoxInput('box-autopaginate', 'autoPaginate', Boolean);
bindBoxInput('box-locked', 'locked', Boolean, () => updateFloatBarPosition());
bindBoxInput('box-visible', 'visible', Boolean);
bindBoxInput('box-allow-overflow', 'allowOverflow', Boolean);

bindBoxInput('box-x', 'xMm', Number, () => updateFloatBarPosition());
bindBoxInput('box-y', 'yMm', Number, () => updateFloatBarPosition());
bindBoxInput('box-w', 'widthMm', (v) => Math.max(6, Number(v)), () => updateFloatBarPosition());
bindBoxInput('box-h', 'heightMm', (v) => Math.max(4, Number(v)), () => updateFloatBarPosition());

// ---- 多签名容器专属事件 ----
$('ms-signer-search').addEventListener('input', (e) => {
  msSearchFilter = e.target.value;
  const box = findSelectedBox();
  if (box?.kind === 'multisign') renderMultiSignChecklist(box);
});
$('ms-select-all-btn').addEventListener('click', () => {
  const box = findSelectedBox();
  if (!box || box.kind !== 'multisign') return;
  box.signerKeys = getAvailableSignerPoolKeys();
  commitSnapshot();
  renderMultiSignChecklist(box);
  rebuildDocument();
});
$('ms-clear-all-btn').addEventListener('click', () => {
  const box = findSelectedBox();
  if (!box || box.kind !== 'multisign') return;
  box.signerKeys = [];
  commitSnapshot();
  renderMultiSignChecklist(box);
  rebuildDocument();
});
$('ms-shuffle-btn').addEventListener('click', () => {
  const box = findSelectedBox();
  if (!box || box.kind !== 'multisign' || !Array.isArray(box.signerKeys)) return;
  const arr = [...box.signerKeys];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  box.signerKeys = arr;
  commitSnapshot();
  renderMultiSignChecklist(box);
  rebuildDocument();
});
$('ms-reroll-btn').addEventListener('click', () => {
  const box = findSelectedBox();
  if (!box || box.kind !== 'multisign') return;
  box.randomSeed = (Number(box.randomSeed || 0) + 1) % 1000000;
  commitSnapshot();
  rebuildDocument();
});
$('ms-open-kv-btn').addEventListener('click', () => {
  refreshAllFontSelects();
  kvStudioDialog.showModal();
});
$('ms-item-gap').addEventListener('input', (e) => {
  const box = findSelectedBox();
  if (!box || box.kind !== 'multisign') return;
  box.itemGapMm = e.target.value === '' ? 12 : Math.max(0, Number(e.target.value));
  scheduleRebuild(80);
});
$('ms-item-gap').addEventListener('change', () => commitSnapshot());
$('ms-scatter').addEventListener('input', (e) => {
  const box = findSelectedBox();
  if (!box || box.kind !== 'multisign') return;
  const v = Math.max(0, Number(e.target.value || 0));
  box.scatterStrength = v;
  $('val-ms-scatter').textContent = `${Math.round(v * 100)}%`;
  scheduleRebuild(80);
});
$('ms-scatter').addEventListener('change', () => commitSnapshot());

for (const [elId, field, maxVal] of [
  ['ms-jitter-y', 'jitterYMm', 25],
  ['ms-jitter-x', 'jitterXMm', 25],
  ['ms-size-jitter', 'sizeJitterPct', 60],
  ['ms-gap-jitter', 'gapJitterMm', 30],
  ['ms-line-gap-jitter', 'lineGapJitterMm', 25],
]) {
  $(elId).addEventListener('input', (e) => {
    const box = findSelectedBox();
    if (!box || box.kind !== 'multisign') return;
    if (e.target.value === '') return;
    box[field] = Math.max(0, Math.min(maxVal, Number(e.target.value)));
    scheduleRebuild(80);
  });
  $(elId).addEventListener('change', () => commitSnapshot());
}

$('ms-random-reset-btn').addEventListener('click', () => {
  const box = findSelectedBox();
  if (!box || box.kind !== 'multisign') return;
  box.scatterStrength = 1.0;
  box.jitterYMm = 3.5;
  box.jitterXMm = 3.0;
  box.sizeJitterPct = 15;
  box.gapJitterMm = 4.0;
  box.lineGapJitterMm = 3.0;
  commitSnapshot();
  syncRightInspector();
  rebuildDocument();
});

$('ms-random-zero-btn').addEventListener('click', () => {
  const box = findSelectedBox();
  if (!box || box.kind !== 'multisign') return;
  box.jitterYMm = 0;
  box.jitterXMm = 0;
  box.sizeJitterPct = 0;
  box.gapJitterMm = 0;
  box.lineGapJitterMm = 0;
  commitSnapshot();
  syncRightInspector();
  rebuildDocument();
});

$('box-dup-btn').addEventListener('click', () => duplicateBox(selectedBoxId));
$('box-delete-btn').addEventListener('click', () => deleteBox(selectedBoxId));

$('box-center-h-btn').addEventListener('click', () => {
  const box = findSelectedBox();
  if (!box || box.locked) return;
  const { widthMm } = resolvePaperDimensions(state.layout);
  box.xMm = Math.round(((widthMm - box.widthMm) / 2) * 10) / 10;
  commitSnapshot();
  syncElementGeometryInputsOnly(box);
  rebuildDocument();
  updateFloatBarPosition();
});

$('box-fill-page-btn').addEventListener('click', () => {
  const box = findSelectedBox();
  if (!box || box.locked) return;
  const { widthMm, heightMm } = resolvePaperDimensions(state.layout);
  box.xMm = 18;
  box.yMm = 24;
  box.widthMm = Math.max(40, widthMm - 36);
  box.heightMm = Math.max(40, heightMm - 48);
  commitSnapshot();
  syncElementGeometryInputsOnly(box);
  rebuildDocument();
  updateFloatBarPosition();
});

$('prop-sig-save-kv-btn').addEventListener('click', () => {
  const box = findSelectedBox();
  if (!box) return;
  const key = String(box.text || '').trim();
  if (!key) return showToast('请先输入签字人姓名再保存 KV', 'warning');

  const resolved = resolveBoxFontBinding(box, state.layout, state.signerBindings, fontEngine);
  const existing = state.signerBindings.find((b) => String(b.key || '').trim() === key);
  const isSig = resolved.type === 'signature';
  const patch = {
    fontId: isSig ? state.layout.defaultFontId || 'web:hongleixingshu' : resolved.fontId,
    useSignature: isSig,
    skewDeg: Number(box.skewDeg || 0),
    sizeScale: 1.0,
    tpsStrength: box.tpsStrength ?? state.layout.tpsStrength ?? 0.35,
    offsetXMm: Number(box.offsetXMm || 0),
    offsetYMm: Number(box.offsetYMm || 0),
  };

  if (existing) {
    Object.assign(existing, patch);
  } else {
    state.signerBindings.push({ id: `kv_${Date.now().toString(36)}`, key, ...patch });
  }
  box.fontId = 'auto';
  refreshAllFontSelects();
  syncRightInspector();
  rebuildDocument();
  showToast(`已保存签字人「${key}」参数到 KV 库`, 'success');
});

$('prop-sig-record-btn').addEventListener('click', () => {
  const box = findSelectedBox();
  recorderDialog.openSignature(box?.text?.trim() || '张三');
});

$('rmb-convert-btn').addEventListener('click', () => {
  const val = $('rmb-input').value;
  if (!val) return showToast('请输入小写金额数字', 'warning');
  const upper = numberToChineseRmb(val);
  if (!upper) return showToast('金额格式无效', 'warning');

  const box = findSelectedBox();
  const upperBox =
    (box?.subkind === 'rmb' ? box : null) ||
    state.elements.find((b) => b.subkind === 'rmb' || (b.name || '').includes('大写')) ||
    box;
  const lowerBox = state.elements.find((b) => (b.name || '').includes('小写'));

  if (upperBox) {
    upperBox.text = upper;
    upperBox.rmbAmount = val;
  }
  if (lowerBox && Number.isFinite(Number(val))) {
    lowerBox.text = Number(val).toFixed(2);
  }
  commitSnapshot();
  syncRightInspector();
  rebuildDocument();
  showToast(`已填入大写：${upper}`, 'success');
});

// ---- 页面背景底图绑定 ----
$('import-bg-input').addEventListener('change', (e) => {
  const file = e.target.files?.[0];
  e.target.value = '';
  if (file) loadBackgroundFile(file);
});

$('bg-clear-btn').addEventListener('click', async () => {
  const curDocPage = state.docPages?.[activeDocPageIndex];
  if (curDocPage?.bgAssetKey) {
    const k = curDocPage.bgAssetKey;
    curDocPage.bgAssetKey = null;
    pageBgImageCache.delete(k);
    await clearBackgroundImage(k);
    syncActivePageBackground();
  syncAxisMappingUi();
  } else {
    applyBgDataUrl(null);
    await clearBackgroundImage();
  }
  saveAppState(state);
  showToast('已清除当前页背景底图', 'info');
});

const bindBgInput = (id, key, parser = (v) => v, onAfter) => {
  const el = $(id);
  const evt = el.tagName === 'SELECT' || el.type === 'checkbox' ? 'change' : 'input';
  el.addEventListener(evt, (e) => {
    state.background[key] = e.target.type === 'checkbox' ? e.target.checked : parser(e.target.value);
    onAfter?.(state.background[key]);
    syncActivePageBackground();
  syncAxisMappingUi();
    saveAppState(state);
  });
};

bindBgInput('bg-visible', 'visible', Boolean);
bindBgInput('bg-opacity', 'opacity', Number, (v) => {
  $('val-bg-opacity').textContent = `${Math.round(v * 100)}%`;
});
bindBgInput('bg-fit-mode', 'fitMode', String);
bindBgInput('bg-scale', 'scale', Number);
bindBgInput('bg-offset-x', 'offsetXMm', Number);
bindBgInput('bg-offset-y', 'offsetYMm', Number);

function escapeHtmlAttr(str) {
  return String(str || '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

async function collectPrintableBackgroundPages({ allPages = true } = {}) {
  const { widthMm, heightMm } = resolvePaperDimensions(state.layout);
  const list = allPages
    ? state.docPages || []
    : [state.docPages?.[activeDocPageIndex]].filter(Boolean);
  const printable = [];
  for (let i = 0; i < list.length; i++) {
    const pg = list[i];
    const assetKey = pg?.bgAssetKey || null;
    let dataUrl = null;
    if (assetKey) {
      const cached = pageBgImageCache.get(assetKey);
      dataUrl = cached?.dataUrl || (await loadBackgroundImage(assetKey));
    } else if (bgDataUrl) {
      dataUrl = bgDataUrl;
    }
    if (dataUrl) {
      printable.push({
        pageNumber: allPages ? i + 1 : activeDocPageIndex + 1,
        dataUrl,
      });
    }
  }
  return {
    widthMm,
    heightMm,
    fitMode: state.background?.fitMode || 'stretch',
    pages: printable,
  };
}

function buildPrintBackgroundHtml(payload) {
  const w = Number(payload?.widthMm || 210);
  const h = Number(payload?.heightMm || 297);
  const fit = payload?.fitMode === 'contain' ? 'contain' : 'fill';
  const sheets = (payload?.pages || [])
    .map(
      (pg) =>
        `<div class="print-sheet"><img src="${escapeHtmlAttr(pg.dataUrl)}" alt="Page ${pg.pageNumber}" /></div>`
    )
    .join('\n');

  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8" />
<title>MakeDie Write 背景底图打印</title>
<style>
  @page { size: ${w}mm ${h}mm; margin: 0; }
  html, body { margin: 0; padding: 0; background: #ffffff; }
  .print-sheet {
    width: ${w}mm;
    height: ${h}mm;
    overflow: hidden;
    page-break-after: always;
    break-after: page;
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .print-sheet:last-child {
    page-break-after: auto;
    break-after: auto;
  }
  .print-sheet img {
    width: 100%;
    height: 100%;
    object-fit: ${fit};
    display: block;
  }
</style>
</head>
<body>
${sheets}
</body>
</html>`;
}

async function printBackgroundPages({ allPages = true } = {}) {
  const payload = await collectPrintableBackgroundPages({ allPages });
  if (payload.pages.length === 0) {
    showToast('当前没有可打印的背景底图，请先导入 PDF 填表或上传底图', 'warning');
    return { printed: false, pageCount: 0 };
  }
  const html = buildPrintBackgroundHtml(payload);
  const iframe = document.createElement('iframe');
  iframe.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden;';
  document.body.appendChild(iframe);

  const cleanup = () => {
    setTimeout(() => {
      try {
        iframe.remove();
      } catch {
        // ignore
      }
    }, 300);
  };

  await new Promise((resolve) => {
    iframe.onload = () => resolve();
    iframe.srcdoc = html;
  });

  const doc = iframe.contentDocument;
  const imgs = Array.from(doc?.images || []);
  await Promise.all(
    imgs.map((img) =>
      img.complete
        ? Promise.resolve()
        : new Promise((res) => {
            img.onload = res;
            img.onerror = res;
          })
    )
  );

  showToast('正在唤起打印机（请在打印设置中选择「缩放 100% / 实际大小」与「无边距」）', 'info');
  try {
    iframe.contentWindow?.addEventListener?.('afterprint', cleanup, { once: true });
    iframe.contentWindow?.focus();
    iframe.contentWindow?.print();
  } finally {
    setTimeout(cleanup, 60000);
  }
  return { printed: true, pageCount: payload.pages.length, widthMm: payload.widthMm, heightMm: payload.heightMm };
}

$('print-bg-current-btn')?.addEventListener('click', () => printBackgroundPages({ allPages: false }));
$('print-bg-all-btn')?.addEventListener('click', () => printBackgroundPages({ allPages: true }));

// ---- 页面大纲内一键套用 KV 字体 ----
$('outline-apply-page-kv-btn')?.addEventListener('click', async () => {
  const val = $('outline-batch-kv-select')?.value || 'auto';
  const label = $('outline-batch-kv-select')?.selectedOptions?.[0]?.textContent || val;
  const cnt = await applyKvFontToPages(val, { allPages: false });
  showToast(cnt > 0 ? `已为当前页 ${cnt} 个手写框套用「${label}」` : '当前页没有可更新的手写文本框', 'success');
});

$('outline-apply-all-kv-btn')?.addEventListener('click', async () => {
  const val = $('outline-batch-kv-select')?.value || 'auto';
  const label = $('outline-batch-kv-select')?.selectedOptions?.[0]?.textContent || val;
  const cnt = await applyKvFontToPages(val, { allPages: true });
  showToast(cnt > 0 ? `已为全部页面共 ${cnt} 个手写框套用「${label}」` : '当前文档没有可更新的手写文本框', 'success');
});

// ---- PDF 填表多页导入（红字约定为手写 + 每页独立底图） ----
const pdfImportDialog = $('pdf-import-dialog');
let activePdfImportSession = null;

async function renderPdfImportDialog() {
  const listEl = $('pdf-import-pages-list');
  const sumEl = $('pdf-import-summary');
  const confirmBtn = $('pdf-import-confirm-btn');
  if (!listEl || !sumEl || !confirmBtn) return;
  listEl.innerHTML = '';

  const parsed = activePdfImportSession?.parsed;
  if (!parsed || !parsed.pages?.length) {
    sumEl.textContent = '未能识别 PDF 页面';
    confirmBtn.disabled = true;
    return;
  }

  const skipEmpty = Boolean($('pdf-skip-empty-pages')?.checked);
  let totalFields = 0;
  let totalEmptyCells = 0;
  let totalKvAuto = 0;
  let selectedPageCount = 0;

  for (const pg of parsed.pages) {
    const hasFillable = pg.redFieldCount > 0 || (pg.emptyCellCount || 0) > 0;
    if (skipEmpty && pg.redFieldCount === 0) {
      pg._included = false;
    } else if (pg._included === undefined) {
      pg._included = true;
    } else if (!skipEmpty && !hasFillable && pg._userToggled !== true) {
      pg._included = true;
    } else if (!skipEmpty && pg.redFieldCount === 0 && pg._userToggled !== true) {
      pg._included = true;
    }

    if (pg._included) {
      selectedPageCount++;
      totalFields += pg.redFieldCount;
      totalEmptyCells += pg.emptyCellCount || 0;
      totalKvAuto += pg.kvMatchedCount;
    }

    const card = document.createElement('div');
    card.className = `pdf-page-card${!hasFillable ? ' is-empty' : ''}`;

    const thumb = document.createElement('img');
    thumb.className = 'pdf-page-thumb';
    thumb.src = pg.thumbDataUrl;
    thumb.alt = `第 ${pg.pageNumber} 页缩略图`;

    const meta = document.createElement('div');
    meta.className = 'pdf-page-meta';

    const head = document.createElement('div');
    head.className = 'pdf-page-head';
    const chkLbl = document.createElement('label');
    chkLbl.className = 'checkbox-inline';
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.checked = Boolean(pg._included);
    cb.addEventListener('change', () => {
      pg._included = cb.checked;
      pg._userToggled = true;
      renderPdfImportDialog();
    });
    const titleSp = document.createElement('span');
    titleSp.textContent = `第 ${pg.pageNumber} 页 (${pg.widthMm}×${pg.heightMm}mm)`;
    chkLbl.append(cb, titleSp);

    const cntBadge = document.createElement('span');
    cntBadge.className = 'pill-count';
    if (pg.redFieldCount > 0 && (pg.emptyCellCount || 0) > 0) {
      cntBadge.textContent = `${pg.redFieldCount} 红字 · ${pg.emptyCellCount} 空白格`;
    } else if (pg.redFieldCount > 0) {
      cntBadge.textContent = `${pg.redFieldCount} 处红字`;
    } else if ((pg.emptyCellCount || 0) > 0) {
      cntBadge.textContent = `${pg.emptyCellCount} 个空白格`;
    } else {
      cntBadge.textContent = '无红字/空表';
    }
    head.append(chkLbl, cntBadge);

    const chips = document.createElement('div');
    chips.className = 'pdf-field-chips';
    if (pg.previewItems.length === 0) {
      const emptyTag = document.createElement('span');
      emptyTag.className = 'helper-text';
      emptyTag.textContent =
        (pg.emptyCellCount || 0) > 0
          ? `未检测到红字；已识别 ${pg.emptyCellCount} 个可双击填写的表格空白单元格`
          : '未检测到红字；勾选可保留底表或调宽松灵敏度重试';
      chips.appendChild(emptyTag);
    } else {
      for (const item of pg.previewItems) {
        const chip = document.createElement('span');
        chip.className = `pdf-field-chip${item.autoKv ? ' is-kv' : ''}`;
        const previewTxt = item.text.replace(/\s+/g, ' ').slice(0, 18);
        chip.textContent = item.autoKv ? `✍️ ${previewTxt} (自动KV)` : previewTxt;
        chip.title = item.text;
        chips.appendChild(chip);
      }
    }

    meta.append(head, chips);
    card.append(thumb, meta);
    listEl.appendChild(card);
  }

  const presetInfo =
    parsed.paperMatch.paperPreset === 'CUSTOM'
      ? `自定义 ${parsed.paperMatch.customWidthMm}×${parsed.paperMatch.customHeightMm}mm`
      : `${parsed.paperMatch.paperPreset}${parsed.paperMatch.landscape ? ' (横向)' : ''}`;
  sumEl.textContent = `共 ${parsed.pageCount} 页（匹配纸型：${presetInfo}）· 拟导入 ${selectedPageCount} 页，提取 ${totalFields} 个红字框${totalEmptyCells ? ` + ${totalEmptyCells} 个空白单元格` : ''}（${totalKvAuto} 个自动命中 KV 签字人）`;
  confirmBtn.disabled = selectedPageCount === 0;
}

async function runPdfParse() {
  if (!activePdfImportSession?.buffer) return;
  const sumEl = $('pdf-import-summary');
  const confirmBtn = $('pdf-import-confirm-btn');
  if (sumEl) sumEl.textContent = '正在加载 PDF 解析引擎与识别红字，请稍候...';
  if (confirmBtn) confirmBtn.disabled = true;

  try {
    const sensitivity = $('pdf-red-sensitivity')?.value || 'normal';
    const eraseRedFromBg = Boolean($('pdf-erase-red-bg')?.checked ?? true);
    const allowOverflow = Boolean($('pdf-allow-overflow')?.checked ?? true);
    const useTableCells = Boolean($('pdf-use-table-cells')?.checked ?? true);
    const includeEmptyCells = Boolean($('pdf-include-empty-cells')?.checked ?? true);
    const defaultKvFontId = $('pdf-default-kv-select')?.value || 'auto';
    const parsed = await parsePdfFormDocument(activePdfImportSession.buffer, {
      sensitivity,
      eraseRedFromBg,
      allowOverflow,
      useTableCells,
      includeEmptyCells,
      defaultKvFontId,
      signerBindings: state.signerBindings || [],
      hasSignatureFn: (name) => fontEngine.hasSignature(name),
      onProgress: (cur, total) => {
        if (sumEl) sumEl.textContent = `正在识别第 ${cur}/${total} 页表格框线、红字与生成去红底图...`;
      },
    });
    activePdfImportSession.parsed = parsed;
    await renderPdfImportDialog();
  } catch (err) {
    if (sumEl) sumEl.textContent = `PDF 解析失败：${err.message}`;
    showToast(`PDF 导入失败：${err.message}`, 'error');
  }
}

async function openPdfImportFlow(file) {
  if (!file) return;
  populateFontSelectElement($('pdf-default-kv-select'), { includeAuto: true, includeKv: true, includeSignatures: false });
  const buffer = await file.arrayBuffer();
  activePdfImportSession = {
    fileName: file.name,
    buffer,
    parsed: null,
  };
  if ($('pdf-import-pages-list')) $('pdf-import-pages-list').innerHTML = '';
  pdfImportDialog?.showModal();
  await runPdfParse();
}

$('import-pdf-form-input')?.addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  e.target.value = '';
  if (file) await openPdfImportFlow(file);
});

$('pdf-reparse-btn')?.addEventListener('click', () => runPdfParse());
$('pdf-skip-empty-pages')?.addEventListener('change', () => renderPdfImportDialog());
$('pdf-import-close-btn')?.addEventListener('click', () => pdfImportDialog?.close());
$('pdf-import-cancel-btn')?.addEventListener('click', () => pdfImportDialog?.close());

$('pdf-import-confirm-btn')?.addEventListener('click', async () => {
  const parsed = activePdfImportSession?.parsed;
  if (!parsed) return;
  const chosenPages = parsed.pages.filter((p) => p._included);
  if (chosenPages.length === 0) {
    return showToast('请至少勾选 1 页用于导入', 'warning');
  }

  closeInlineEditor();
  importedGcodePage = null;
  if (state.batchMode) state.batchMode.enabled = false;

  // 应用匹配的 PDF 纸张尺寸并切换为无辅助线底图填表模式
  state.layout.paperPreset = parsed.paperMatch.paperPreset;
  state.layout.landscape = Boolean(parsed.paperMatch.landscape);
  state.layout.customWidthMm = parsed.paperMatch.customWidthMm;
  state.layout.customHeightMm = parsed.paperMatch.customHeightMm;
  state.layout.pageGuideStyle = 'none';

  state.background.visible = true;
  state.background.fitMode = 'stretch';
  state.background.scale = 1;
  state.background.offsetXMm = 0;
  state.background.offsetYMm = 0;
  if (Number(state.background.opacity || 0) < 0.25) state.background.opacity = 0.72;

  const stamp = Date.now().toString(36).slice(-5);
  const newDocPages = [];
  for (let i = 0; i < chosenPages.length; i++) {
    const srcPg = chosenPages[i];
    const assetKey = `pdf_bg_${stamp}_${i + 1}`;
    if (srcPg.bgDataUrl) {
      const img = await loadImageFromDataUrl(srcPg.bgDataUrl);
      if (img) pageBgImageCache.set(assetKey, { dataUrl: srcPg.bgDataUrl, img });
      await saveBackgroundImage(srcPg.bgDataUrl, assetKey);
    }
    newDocPages.push(createDocPage(srcPg.elements, `pg_pdf_${stamp}_${i + 1}`, assetKey));
  }

  state.docPages = newDocPages;
  activeDocPageIndex = 0;
  activePageIndex = 0;
  selectedBoxId = null;
  outlineShowAll = false;

  commitSnapshot();
  syncControlsFromState();
  preview._needsInitialFit = true;
  await rebuildDocument({ resetPlayback: true, focusDocPageIndex: 0 });
  syncRightInspector();
  updateFloatBarPosition();
  pdfImportDialog?.close();
  const totalBoxes = newDocPages.reduce((s, pg) => s + pg.elements.length, 0);
  showToast(
    `已导入 ${newDocPages.length} 页填表画布（提取 ${totalBoxes} 个红字手写框），可在右侧大纲为每页或整批选择 KV 字体`,
    'success'
  );
});

// ---- 导入 / 导出模板、SVG 组件与外部 G-code ----
$('export-tpl-btn').addEventListener('click', async () => {
  const pageBgMap = {};
  for (const pg of state.docPages || []) {
    if (!pg?.bgAssetKey) continue;
    const cached = pageBgImageCache.get(pg.bgAssetKey);
    const dataUrl = cached?.dataUrl || (await loadBackgroundImage(pg.bgAssetKey));
    if (dataUrl) pageBgMap[pg.bgAssetKey] = dataUrl;
  }
  const json = exportReceiptTemplateJson(state, bgDataUrl, Object.keys(pageBgMap).length ? pageBgMap : null);
  const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'form_template.json';
  a.click();
  URL.revokeObjectURL(url);
});

$('import-tpl-input').addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  e.target.value = '';
  if (!file) return;
  try {
    const txt = await file.text();
    const data = parseReceiptTemplateJson(txt);
    state.docPages = normalizeDocPages(data.docPages, data.elements);
    activeDocPageIndex = 0;
    activePageIndex = 0;
    if (data.paperPreset) state.layout.paperPreset = data.paperPreset;
    if (data.customWidthMm) state.layout.customWidthMm = data.customWidthMm;
    if (data.customHeightMm) state.layout.customHeightMm = data.customHeightMm;
    if (typeof data.landscape === 'boolean') state.layout.landscape = data.landscape;
    if (data.pageGuideStyle) state.layout.pageGuideStyle = data.pageGuideStyle;
    if (Array.isArray(data.signerBindings)) state.signerBindings = data.signerBindings;
    if (data.background) state.background = { ...state.background, ...data.background };
    if (data.pageBackgroundDataUrls && typeof data.pageBackgroundDataUrls === 'object') {
      for (const [k, dUrl] of Object.entries(data.pageBackgroundDataUrls)) {
        if (!dUrl) continue;
        const img = await loadImageFromDataUrl(dUrl);
        if (img) pageBgImageCache.set(k, { dataUrl: dUrl, img });
        await saveBackgroundImage(dUrl, k);
      }
    }
    if (data.backgroundImageDataUrl) {
      applyBgDataUrl(data.backgroundImageDataUrl);
      await saveBackgroundImage(data.backgroundImageDataUrl);
    }
    selectedBoxId = state.elements[0]?.id || null;
    commitSnapshot();
    syncControlsFromState();
    preview._needsInitialFit = true;
    await rebuildDocument({ resetPlayback: true });
    showToast(`已导入模板（${state.elements.length} 个组件）`, 'success');
  } catch (err) {
    showToast(`模板导入失败：${err.message}`, 'error');
  }
});

$('import-svg-input').addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  e.target.value = '';
  const coords = pendingSvgDropCoords;
  pendingSvgDropCoords = null;
  if (file) {
    await importSvgFileAsElement(file, coords?.mmX ?? null, coords?.mmY ?? null);
  }
});

$('import-gcode-input').addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  e.target.value = '';
  if (!file) return;
  try {
    const txt = await file.text();
    importedGcodePage = parseGcodeToPreviewPage(txt, state.device);
    selectedBoxId = null;
    updateFloatBarPosition();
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

// ---- 签字人 KV 库 & 批量多签名 ----
$('kv-add-btn').addEventListener('click', () => {
  const key = $('kv-add-key').value.trim();
  const fontVal = $('kv-add-font').value;
  if (!key) return showToast('请输入签字人姓名（Key）', 'warning');

  const isSig = fontVal.startsWith('sig:');
  const existing = state.signerBindings.find((b) => String(b.key || '').trim() === key);
  if (existing) {
    existing.useSignature = isSig;
    if (!isSig) existing.fontId = fontVal;
  } else {
    state.signerBindings.push({
      id: `kv_${Date.now().toString(36)}`,
      key,
      fontId: isSig ? state.layout.defaultFontId || 'web:hongleixingshu' : fontVal,
      useSignature: isSig,
      skewDeg: 0,
      sizeScale: 1.0,
      tpsStrength: 0.38,
      offsetXMm: 0,
      offsetYMm: 0,
    });
  }
  $('kv-add-key').value = '';
  refreshAllFontSelects();
  syncRightInspector();
  rebuildDocument();
  showToast(`已绑定签字人「${key}」`, 'success');
});

$('demo-kv-btn').addEventListener('click', () => {
  state.signerBindings = DEFAULT_SIGNER_BINDINGS.map((b) => ({ ...b }));
  refreshAllFontSelects();
  syncRightInspector();
  rebuildDocument();
  showToast('已恢复默认 4 组签字人 KV 示例', 'info');
});

$('export-kv-btn').addEventListener('click', () => {
  const txt = exportSignerBindingsJson(state.signerBindings, fontEngine.exportSignaturesObj());
  const blob = new Blob([txt], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'signer_kv_bindings.json';
  a.click();
  URL.revokeObjectURL(url);
});

$('import-kv-input').addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  e.target.value = '';
  if (!file) return;
  try {
    const txt = await file.text();
    const data = parseSignerBindingsJson(txt);
    state.signerBindings = data.signerBindings.map((b) => ({ offsetXMm: 0, offsetYMm: 0, ...b }));
    const sigCnt = data.signatures ? fontEngine.importSignaturesObj(data.signatures) : 0;
    refreshAllFontSelects();
    syncRightInspector();
    rebuildDocument();
    showToast(`已导入 ${state.signerBindings.length} 条 KV 映射${sigCnt ? `与 ${sigCnt} 个连笔签名` : ''}`, 'success');
  } catch (err) {
    showToast(`KV 配置导入失败：${err.message}`, 'error');
  }
});

$('batch-sign-generate-btn').addEventListener('click', () => {
  const rawNames = $('batch-sign-names').value
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (rawNames.length === 0) {
    return showToast('请输入至少一个签字人姓名', 'warning');
  }

  const cols = Math.max(1, Math.min(3, Number($('batch-sign-cols').value || 2)));
  const fontSizeMm = Math.max(5, Math.min(26, Number($('batch-sign-size').value || 11)));
  const autoAssign = $('batch-sign-auto-assign').checked;
  const replaceCanvas = $('batch-sign-replace').checked;

  if (autoAssign) {
    const pool = fontLibrary
      .getAllFonts()
      .filter((f) => f.kind === 'web_css' || f.kind.startsWith('local_') || f.kind === 'github_remote');
    let rr = 0;
    for (const name of rawNames) {
      const exists = state.signerBindings.some((b) => String(b.key || '').trim() === name);
      if (!exists && pool.length > 0) {
        const picked = pool[rr % pool.length];
        rr++;
        state.signerBindings.push({
          id: `kv_${Date.now().toString(36)}_${rr}`,
          key: name,
          fontId: picked.id,
          useSignature: fontEngine.hasSignature(name),
          skewDeg: Number((((rr % 5) - 2) * 1.5).toFixed(1)),
          sizeScale: 1.0,
          tpsStrength: 0.38,
          offsetXMm: 0,
          offsetYMm: 0,
        });
      }
    }
  }

  const { widthMm, heightMm } = resolvePaperDimensions(state.layout);
  const newSignBoxes = createA4MultiSignDemoBoxes(rawNames, {
    paperWidthMm: widthMm,
    paperHeightMm: heightMm,
    cols,
    fontSizeMm,
  });

  if (replaceCanvas) {
    state.elements = newSignBoxes;
  } else {
    state.elements = [...(state.elements || []), ...newSignBoxes];
  }
  selectedBoxId = newSignBoxes[0]?.id || null;
  commitSnapshot();
  refreshAllFontSelects();
  syncRightInspector();
  kvStudioDialog.close();
  preview._needsInitialFit = true;
  rebuildDocument({ resetPlayback: true });
  updateFloatBarPosition();
  showToast(`已生成 ${rawNames.length} 个签名组件并匹配 KV 字体`, 'success');
});

// ---- 机器参数绑定 ----
$('device-preset').addEventListener('change', (e) => {
  const key = e.target.value;
  const presets = getAllDevicePresets();
  const preset = presets[key];
  if (!preset) return;
  state.devicePresetKey = key;
  state.device = {
    ...state.device,
    ...structuredClone(preset),
    transportMode: state.device.transportMode,
    wifiHost: state.device.wifiHost,
  };
  if (key === 'grbl_esp32_autofeed') {
    const curPipe = normalizeBatchPipeline(state.batchMode?.pipeline);
    if (curPipe.presetKey === 'manual') {
      state.batchMode = state.batchMode || { enabled: false, rawText: '', columns: [], rows: [] };
      state.batchMode.pipeline = createBatchPipelinePreset('autofeed_between');
    }
  }
  syncControlsFromState();
  showActivePage();
  saveAppState(state);
  showToast(`已切换到预设：${preset.presetName}`, 'info');
});

$('save-device-preset-btn')?.addEventListener('click', () => {
  const defaultName = state.device.paperChangeCmd?.trim()
    ? `衍生型号 (${state.device.paperChangeCmd.trim()})`
    : '我的机器预设';
  const name = window.prompt('输入要保存的机器预设名称：', defaultName);
  if (!name || !name.trim()) return;
  const key = `custom:${Date.now().toString(36)}`;
  state.customDevicePresets = state.customDevicePresets || {};
  state.customDevicePresets[key] = {
    ...structuredClone(state.device),
    presetName: name.trim(),
  };
  state.devicePresetKey = key;
  refreshDevicePresetSelect();
  saveAppState(state);
  showToast(`已保存自定义预设：${name.trim()}`, 'success');
});

$('del-device-preset-btn')?.addEventListener('click', () => {
  const key = state.devicePresetKey;
  if (!String(key).startsWith('custom:')) return;
  delete state.customDevicePresets[key];
  state.devicePresetKey = 'grbl_esp32_stepper';
  refreshDevicePresetSelect();
  saveAppState(state);
  showToast('已删除自定义预设', 'info');
});

$('export-device-cfg-btn')?.addEventListener('click', () => {
  const curName = getAllDevicePresets()[state.devicePresetKey]?.presetName || 'MakeDie_Device';
  const text = exportDeviceConfigJson(state.device, curName);
  const blob = new Blob([text], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `makedie_device_config.json`;
  a.click();
  URL.revokeObjectURL(url);
  showToast('已导出机器配置 JSON', 'success');
});

$('import-device-cfg-input')?.addEventListener('change', async (e) => {
  const f = e.target.files?.[0];
  e.target.value = '';
  if (!f) return;
  try {
    const parsed = parseDeviceConfigJson(await f.text());
    const key = `custom:${Date.now().toString(36)}`;
    state.customDevicePresets = state.customDevicePresets || {};
    state.customDevicePresets[key] = {
      ...parsed.device,
      presetName: parsed.presetName,
    };
    state.devicePresetKey = key;
    state.device = { ...state.device, ...structuredClone(parsed.device) };
    syncControlsFromState();
    saveAppState(state);
    showActivePage();
    showToast(`已导入并应用预设：${parsed.presetName}`, 'success');
  } catch (err) {
    showToast(`导入失败：${err.message}`, 'error');
  }
});

const bindDeviceInput = (id, key, parser = (v) => v, onAfter) => {
  const el = $(id);
  const evt = el.tagName === 'SELECT' || el.type === 'checkbox' ? 'change' : 'input';
  el.addEventListener(evt, (e) => {
    const val = e.target.type === 'checkbox' ? e.target.checked : parser(e.target.value);
    state.device[key] = val;
    onAfter?.(val);
    saveAppState(state);
    showActivePage();
  });
};

bindDeviceInput('transport-mode', 'transportMode', String, () => {
  updateTransportOptionVisibility();
  syncAgentDomState();
});
bindDeviceInput('baud-rate', 'baudRate', Number);
bindDeviceInput('wifi-host', 'wifiHost', String);
if ($('wifi-http-port')) bindDeviceInput('wifi-http-port', 'wifiHttpPort', Number);
bindDeviceInput('wifi-ws-port', 'wifiWsPort', Number);
if ($('bt-profile')) bindDeviceInput('bt-profile', 'bluetoothProfile', String);
if ($('cfg-paper-cmd')) bindDeviceInput('cfg-paper-cmd', 'paperChangeCmd', String, syncPaperChangeQuickUi);
if ($('cfg-paper-timeout')) {
  bindDeviceInput('cfg-paper-timeout', 'paperChangeTimeoutSec', (v) => Math.max(3, Math.min(300, Number(v) || 30)));
}
if ($('cfg-paper-wait-idle')) bindDeviceInput('cfg-paper-wait-idle', 'paperChangeWaitIdle', Boolean);

$('add-err90-preset-btn')?.addEventListener('click', () => {
  state.device.customErrors = state.device.customErrors || [];
  if (!state.device.customErrors.some((r) => String(r.code).trim().toLowerCase() === 'error:90')) {
    state.device.customErrors.push({ ...DEFAULT_AUTOFEED_ERRORS[0], id: `err_${Date.now().toString(36)}` });
    controller.setCustomErrors(state.device.customErrors);
    saveAppState(state);
    renderCustomErrorsList();
    showToast('已添加缺纸规则 error:90', 'success');
  } else {
    showToast('列表中已包含 error:90 规则', 'info');
  }
});

$('add-custom-err-btn')?.addEventListener('click', () => {
  state.device.customErrors = state.device.customErrors || [];
  state.device.customErrors.push(
    normalizeCustomErrorRule({
      id: `err_${Date.now().toString(36)}`,
      code: 'error:91',
      msgMatch: '',
      label: '自定义异常（请检查设备）',
      action: 'pause_refill',
    })
  );
  controller.setCustomErrors(state.device.customErrors);
  saveAppState(state);
  renderCustomErrorsList();
});

async function runQuickPaperChange() {
  if (!controller.isConnected) {
    showToast('请先连接控制板（或切换到“内置模拟器”测试）', 'warning');
    return;
  }
  const cmdText = String(state.device.paperChangeCmd || '').trim();
  if (!cmdText) {
    showToast('请先在机器配置中填写“换纸 G-code 命令”（例如 G90G0 X0Y0）', 'warning');
    return;
  }
  try {
    showToast(`正在执行换纸命令 (${cmdText})...`, 'info');
    await executeGcodeLines(cmdText, {
      timeoutSec: state.device.paperChangeTimeoutSec ?? 30,
      waitIdle: state.device.paperChangeWaitIdle !== false,
    });
    showToast('换纸命令执行完成并已收到控制板反馈', 'success');
  } catch (err) {
    showToast(err.message, 'error');
  }
}

$('cfg-test-paper-btn')?.addEventListener('click', () => runQuickPaperChange());
$('quick-paper-change-btn')?.addEventListener('click', () => runQuickPaperChange());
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
const markCustomSpeedProfile = () => {
  state.device.speedProfile = 'custom';
  $('speed-profile').value = 'custom';
};

$('speed-profile').addEventListener('change', (e) => {
  const key = e.target.value;
  state.device.speedProfile = key;
  const p = SPEED_PROFILES[key];
  if (p) {
    Object.assign(state.device, {
      writeSpeed: p.writeSpeed,
      travelSpeed: p.travelSpeed,
      simplifyToleranceMm: p.simplifyToleranceMm,
      connectGapMm: p.connectGapMm,
      compactGcode: p.compactGcode,
      pauseOnPenUp: p.pauseOnPenUp,
      optimizeBoxOrder: p.optimizeBoxOrder,
    });
    syncControlsFromState();
    showToast(`已切换到：${p.label}`, 'info');
  }
  saveAppState(state);
  showActivePage();
});

bindDeviceInput('write-speed', 'writeSpeed', Number, markCustomSpeedProfile);
bindDeviceInput('travel-speed', 'travelSpeed', Number, markCustomSpeedProfile);
bindDeviceInput('simplify-tol', 'simplifyToleranceMm', Number, markCustomSpeedProfile);
bindDeviceInput('connect-gap', 'connectGapMm', Number, markCustomSpeedProfile);
bindDeviceInput('compact-gcode', 'compactGcode', Boolean, markCustomSpeedProfile);
bindDeviceInput('optimize-box-order', 'optimizeBoxOrder', Boolean, markCustomSpeedProfile);
bindDeviceInput('pause-on-penup', 'pauseOnPenUp', Boolean, markCustomSpeedProfile);
$('direction-preset').addEventListener('change', (e) => {
  const val = e.target.value;
  if (val === 'custom') {
    state.device.directionPreset = 'custom';
  } else {
    applyDirectionPreset(state.device, val);
  }
  syncAxisMappingUi();
  saveAppState(state);
  showActivePage();
});

$('landscape-rotate-mode')?.addEventListener('change', (e) => {
  const val = e.target.value;
  state.device.landscapeRotateMode = ['cw90', 'ccw90', 'none'].includes(val) ? val : 'cw90';
  syncAxisMappingUi();
  showActivePage();
  saveAppState(state);
});

const commitAxisChange = () => {
  syncAxisMappingUi();
  saveAppState(state);
  showActivePage();
};

$('page-x-axis').addEventListener('change', (e) => {
  const xAxis = e.target.value === 'Y' ? 'Y' : 'X';
  state.device.pageXAxis = xAxis;
  state.device.pageYAxis = xAxis === 'X' ? 'Y' : 'X';
  commitAxisChange();
});

$('page-y-axis').addEventListener('change', (e) => {
  const yAxis = e.target.value === 'Y' ? 'Y' : 'X';
  state.device.pageYAxis = yAxis;
  state.device.pageXAxis = yAxis === 'X' ? 'Y' : 'X';
  commitAxisChange();
});

$('page-x-sign').addEventListener('change', (e) => {
  state.device.pageXSign = Number(e.target.value) < 0 ? -1 : 1;
  commitAxisChange();
});

$('page-y-sign').addEventListener('change', (e) => {
  state.device.pageYSign = Number(e.target.value) < 0 ? -1 : 1;
  commitAxisChange();
});

$('axis-swap-btn').addEventListener('click', () => {
  const prevX = state.device.pageXAxis;
  state.device.pageXAxis = state.device.pageYAxis;
  state.device.pageYAxis = prevX;
  commitAxisChange();
  showToast('已互换横轴与纵轴对应的物理电机', 'info');
});

$('invert-x-btn').addEventListener('click', () => {
  if (state.device.pageXAxis === 'X') {
    state.device.pageXSign = -Number(state.device.pageXSign ?? 1);
  } else {
    state.device.pageYSign = -Number(state.device.pageYSign ?? -1);
  }
  commitAxisChange();
});

$('invert-y-btn').addEventListener('click', () => {
  if (state.device.pageYAxis === 'Y') {
    state.device.pageYSign = -Number(state.device.pageYSign ?? -1);
  } else {
    state.device.pageXSign = -Number(state.device.pageXSign ?? 1);
  }
  commitAxisChange();
});

bindDeviceInput('origin-corner', 'originCorner', String);
bindDeviceInput('write-done-pos', 'writeDonePos', String);
bindDeviceInput('offset-x', 'offsetX', Number);
bindDeviceInput('offset-y', 'offsetY', Number);
bindDeviceInput('flip-180', 'flip180', Boolean);
bindDeviceInput('auto-set-origin', 'autoSetOrigin', Boolean);

// ---- 画布缩放 / 回放与快捷键 ----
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

  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
    e.preventDefault();
    performUndo();
    return;
  }
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'd' && selectedBoxId) {
    e.preventDefault();
    duplicateBox(selectedBoxId);
    return;
  }
  if ((e.key === 'Delete' || e.key === 'Backspace') && selectedBoxId) {
    e.preventDefault();
    deleteBox(selectedBoxId);
    return;
  }
  if (e.key === 'Escape') {
    closeInlineEditor();
    if (selectedBoxId) {
      selectedBoxId = null;
      preview.setSelectedBoxId(null);
      syncRightInspector();
      updateFloatBarPosition();
    }
    return;
  }

  if (selectedBoxId && ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)) {
    const box = findSelectedBox();
    if (box && !box.locked) {
      e.preventDefault();
      const step = e.altKey ? 0.1 : e.shiftKey ? 2 : 0.5;
      if (e.key === 'ArrowLeft') box.xMm = Math.round((box.xMm - step) * 10) / 10;
      if (e.key === 'ArrowRight') box.xMm = Math.round((box.xMm + step) * 10) / 10;
      if (e.key === 'ArrowUp') box.yMm = Math.round((box.yMm - step) * 10) / 10;
      if (e.key === 'ArrowDown') box.yMm = Math.round((box.yMm + step) * 10) / 10;
      syncElementGeometryInputsOnly(box);
      updateFloatBarPosition();
      scheduleRebuild(80);
      return;
    }
  }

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

// ---- 主题、语言切换与多端视图切换 ----
$('theme-toggle-btn').addEventListener('click', () => {
  state.theme = cycleThemeMode(state.theme || 'auto');
  applyThemeMode(state.theme, { persist: true });
  syncThemeButton();
  saveAppState(state);
  preview.render();
  recorderDialog.refreshTheme();
});

$('lang-select')?.addEventListener('change', (e) => {
  setLocale(e.target.value);
  syncControlsFromState();
  syncRightInspector();
  refreshAllFontSelects();
  showToast(t('lang.switched'), 'info');
});

watchSystemTheme((res) => {
  if (res?.mode) state.theme = res.mode;
  syncThemeButton();
  preview.render();
  recorderDialog.refreshTheme();
});

$('mobile-left-btn')?.addEventListener('click', () => {
  const isOpen = document.body.dataset.leftDrawer === 'open';
  setLeftDrawerOpen(!isOpen);
});

$('mobile-drawer-backdrop')?.addEventListener('click', () => setLeftDrawerOpen(false));

document.querySelectorAll('#mobile-dock [data-mobile-view]').forEach((btn) => {
  btn.addEventListener('click', () => setMobileView(btn.dataset.mobileView));
});

$('open-fw-btn').addEventListener('click', () => fwDialog.open());
$('open-esp-btn').addEventListener('click', () => espDialog.open());
$('open-gcode-btn').addEventListener('click', () =>
  gcodeDialog.open(currentGcodeResult, activePageIndex, pages.length)
);

// ---- 批量多页套打弹窗（场景 B + 可编排 G-code 流程） ----
const batchDialog = $('batch-dialog');
enableLightDismiss(batchDialog);
$('batch-close-btn').addEventListener('click', () => batchDialog.close());

function getBatchPipeline() {
  state.batchMode = state.batchMode || { enabled: false, rawText: '', columns: [], rows: [] };
  state.batchMode.pipeline = normalizeBatchPipeline(state.batchMode.pipeline);
  return state.batchMode.pipeline;
}

function makeDefaultPipelineStep(type, stageKey) {
  const id = `step_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`;
  if (type === 'delay') {
    return { id, type: 'delay', label: '稳纸延时', delayMs: 300, enabled: true, runOnLastPage: false };
  }
  if (type === 'pause') {
    return { id, type: 'pause', label: '人工暂停确认', promptText: '', enabled: true, runOnLastPage: false };
  }
  if (type === 'patrol') {
    return { id, type: 'patrol', label: '自动巡边', enabled: true, runOnLastPage: false };
  }
  const defaultCmd =
    String(state.device.paperChangeCmd || '').trim() || 'G90G0 X0Y0';
  return {
    id,
    type: 'gcode',
    label: stageKey === 'betweenPages' ? '自动换纸' : '发送 G-code',
    gcode: defaultCmd,
    timeoutSec: Number(state.device.paperChangeTimeoutSec || 30),
    waitIdle: state.device.paperChangeWaitIdle !== false,
    enabled: true,
    runOnLastPage: false,
  };
}

function renderBatchPipelineEditor() {
  const pipe = getBatchPipeline();
  if ($('batch-pipeline-preset')) {
    $('batch-pipeline-preset').value = BATCH_PIPELINE_PRESETS[pipe.presetKey] ? pipe.presetKey : 'custom';
  }
  if ($('batch-skip-done-pos')) $('batch-skip-done-pos').checked = Boolean(pipe.skipDefaultPageEndOrigin);
  if ($('batch-unlock-on-retry')) $('batch-unlock-on-retry').checked = Boolean(pipe.unlockOnRetry);

  const stageKeys = ['beforeBatch', 'beforePage', 'betweenPages', 'afterBatch'];
  const typeLabelMap = {
    gcode: '⚡ G-code',
    delay: '⏱ 延时',
    pause: '✋ 暂停确认',
    patrol: '📐 自动巡边',
  };

  for (const stageKey of stageKeys) {
    const listEl = $(`pipe-stage-${stageKey}`);
    if (!listEl) continue;
    const steps = pipe[stageKey] || [];
    listEl.innerHTML = '';

    if (steps.length === 0) {
      listEl.innerHTML = '<div class="muted-cell">无步骤（可直接点上方按钮添加）</div>';
      continue;
    }

    steps.forEach((step, idx) => {
      const card = document.createElement('div');
      card.className = `pipe-step-card${step.enabled === false ? ' is-disabled' : ''}`;
      card.dataset.stepId = step.id;

      const head = document.createElement('div');
      head.className = 'pipe-step-head';

      const chkEnable = document.createElement('input');
      chkEnable.type = 'checkbox';
      chkEnable.checked = step.enabled !== false;
      chkEnable.title = '启用/禁用该步骤';
      chkEnable.addEventListener('change', () => {
        step.enabled = chkEnable.checked;
        pipe.presetKey = 'custom';
        saveAppState(state);
        renderBatchPipelineEditor();
      });

      const badge = document.createElement('span');
      badge.className = 'pipe-step-type';
      badge.textContent = typeLabelMap[step.type] || step.type;

      const nameInp = document.createElement('input');
      nameInp.type = 'text';
      nameInp.className = 'input-xs';
      nameInp.style.flex = '1';
      nameInp.style.minWidth = '110px';
      nameInp.value = step.label || '';
      nameInp.placeholder = '步骤说明（如 自动换纸）';
      nameInp.addEventListener('input', () => {
        step.label = nameInp.value;
        pipe.presetKey = 'custom';
        saveAppState(state);
      });

      const btnUp = document.createElement('button');
      btnUp.type = 'button';
      btnUp.className = 'btn btn-xs btn-ghost';
      btnUp.textContent = '▲';
      btnUp.disabled = idx === 0;
      btnUp.addEventListener('click', () => {
        if (idx <= 0) return;
        [steps[idx - 1], steps[idx]] = [steps[idx], steps[idx - 1]];
        pipe.presetKey = 'custom';
        saveAppState(state);
        renderBatchPipelineEditor();
      });

      const btnDown = document.createElement('button');
      btnDown.type = 'button';
      btnDown.className = 'btn btn-xs btn-ghost';
      btnDown.textContent = '▼';
      btnDown.disabled = idx === steps.length - 1;
      btnDown.addEventListener('click', () => {
        if (idx >= steps.length - 1) return;
        [steps[idx + 1], steps[idx]] = [steps[idx], steps[idx + 1]];
        pipe.presetKey = 'custom';
        saveAppState(state);
        renderBatchPipelineEditor();
      });

      const btnDel = document.createElement('button');
      btnDel.type = 'button';
      btnDel.className = 'btn btn-xs btn-danger';
      btnDel.textContent = '删';
      btnDel.addEventListener('click', () => {
        pipe[stageKey] = steps.filter((s) => s.id !== step.id);
        pipe.presetKey = 'custom';
        saveAppState(state);
        renderBatchPipelineEditor();
      });

      head.append(chkEnable, badge, nameInp, btnUp, btnDown, btnDel);
      card.appendChild(head);

      const body = document.createElement('div');
      body.className = 'pipe-step-body';

      if (step.type === 'gcode') {
        const ta = document.createElement('textarea');
        ta.className = 'pipe-gcode-ta mono';
        ta.rows = 2;
        ta.placeholder = '每行一条指令，严格原样发送，例如：\nG90G0 X0Y0';
        ta.value = step.gcode || '';
        ta.addEventListener('input', () => {
          step.gcode = ta.value;
          pipe.presetKey = 'custom';
          saveAppState(state);
          updateBatchPipelineSummaryUi();
        });

        const meta = document.createElement('div');
        meta.className = 'pipe-step-meta';

        const toLbl = document.createElement('label');
        toLbl.className = 'inline-row';
        const toInp = document.createElement('input');
        toInp.type = 'number';
        toInp.className = 'input-xs mono';
        toInp.min = '3';
        toInp.max = '300';
        toInp.value = String(step.timeoutSec ?? 30);
        toInp.addEventListener('input', () => {
          step.timeoutSec = Math.max(3, Math.min(300, Number(toInp.value) || 30));
          saveAppState(state);
        });
        toLbl.append('超时(秒)', toInp);

        const idleLbl = document.createElement('label');
        idleLbl.className = 'checkbox-inline compact-check';
        const idleChk = document.createElement('input');
        idleChk.type = 'checkbox';
        idleChk.checked = step.waitIdle !== false;
        idleChk.addEventListener('change', () => {
          step.waitIdle = idleChk.checked;
          saveAppState(state);
        });
        idleLbl.append(idleChk, 'ok后等Idle');

        const testBtn = document.createElement('button');
        testBtn.type = 'button';
        testBtn.className = 'btn btn-xs btn-ghost';
        testBtn.textContent = '▶ 测试发送';
        testBtn.addEventListener('click', async () => {
          if (!controller.isConnected) {
            return showToast('请先连接设备或内置模拟器', 'warning');
          }
          try {
            const firstRow = state.batchMode?.rows?.[0] || {};
            await executeGcodeLines(step.gcode, {
              timeoutSec: step.timeoutSec ?? 30,
              waitIdle: step.waitIdle !== false,
              ctx: { pageIndex: 0, totalPages: Math.max(1, pages.length), row: firstRow },
            });
            showToast(`步骤「${step.label || 'G-code'}」测试发送成功`, 'success');
          } catch (err) {
            showToast(err.message, 'error');
          }
        });

        meta.append(toLbl, idleLbl, testBtn);
        body.append(ta, meta);
      } else if (step.type === 'delay') {
        const meta = document.createElement('div');
        meta.className = 'pipe-step-meta';
        const msInp = document.createElement('input');
        msInp.type = 'number';
        msInp.className = 'input-xs mono';
        msInp.min = '0';
        msInp.max = '60000';
        msInp.step = '50';
        msInp.value = String(step.delayMs ?? 300);
        msInp.addEventListener('input', () => {
          step.delayMs = Math.max(0, Math.min(60000, Number(msInp.value) || 0));
          saveAppState(state);
        });
        meta.append('延时时长 (ms)', msInp);
        body.append(meta);
      } else if (step.type === 'pause') {
        const pInp = document.createElement('input');
        pInp.type = 'text';
        pInp.className = 'input-xs';
        pInp.placeholder = '可选弹窗提示文字（留空使用默认换纸提示）';
        pInp.value = step.promptText || '';
        pInp.addEventListener('input', () => {
          step.promptText = pInp.value;
          saveAppState(state);
        });
        body.append(pInp);
      }

      if (stageKey === 'betweenPages') {
        const lastLbl = document.createElement('label');
        lastLbl.className = 'checkbox-inline compact-check';
        const lastChk = document.createElement('input');
        lastChk.type = 'checkbox';
        lastChk.checked = Boolean(step.runOnLastPage);
        lastChk.addEventListener('change', () => {
          step.runOnLastPage = lastChk.checked;
          pipe.presetKey = 'custom';
          saveAppState(state);
          updateBatchPipelineSummaryUi();
        });
        lastLbl.append(lastChk, '最后一页写完后也执行（如最终吐纸）');
        body.append(lastLbl);
      }

      card.appendChild(body);
      listEl.appendChild(card);
    });
  }
  updateBatchPipelineSummaryUi();
}

function switchBatchTab(tabName) {
  const safe = tabName === 'csv' ? 'csv' : 'pipeline';
  batchDialog.querySelectorAll('[data-batch-tab]').forEach((btn) => {
    const active = btn.dataset.batchTab === safe;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-selected', active ? 'true' : 'false');
    btn.tabIndex = active ? 0 : -1;
  });
  batchDialog.querySelectorAll('[data-batch-panel]').forEach((p) => {
    p.classList.toggle('hidden', p.dataset.batchPanel !== safe);
  });
}

function renderBatchDocPagesList() {
  const wrap = $('batch-doc-pages-list');
  if (!wrap) return;
  wrap.innerHTML = '';
  if (state.batchMode?.enabled && state.batchMode?.rows?.length > 0) {
    const pill = document.createElement('span');
    pill.className = 'resolved-pill';
    pill.textContent = `当前处于 Excel/CSV 动态套打预览（共 ${pages.length} 页）；如需改为独立多页画布，请在右上「Excel/CSV」标签点「转为独立多页画布」。`;
    wrap.appendChild(pill);
    return;
  }
  const list = state.docPages || [];
  list.forEach((pg, dIdx) => {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = `batch-page-chip${dIdx === activeDocPageIndex ? ' active' : ''}`;
    const boxCount = (pg.elements || []).length;
    chip.textContent = `第 ${dIdx + 1} 页 (${boxCount} 框)`;
    chip.addEventListener('click', () => {
      const targetPhys = pages.findIndex((p) => p.docPageIndex === dIdx);
      if (targetPhys >= 0) selectCanvasPage(targetPhys);
      else {
        activeDocPageIndex = dIdx;
        renderBatchDocPagesList();
      }
    });
    wrap.appendChild(chip);
  });
}

const openBatchDialog = (initialTab = 'pipeline') => {
  if (state.batchMode?.rawText) {
    $('batch-csv-input').value = state.batchMode.rawText;
  }
  renderBatchFieldsHintAndPreview();
  renderBatchDocPagesList();
  renderBatchPipelineEditor();
  switchBatchTab(initialTab);
  if ($('batch-run-now-btn')) {
    $('batch-run-now-btn').disabled = pages.length <= 1 || controller.isJobRunning;
  }
  batchDialog.showModal();
};

batchDialog.querySelectorAll('[data-batch-tab]').forEach((btn) => {
  btn.addEventListener('click', () => switchBatchTab(btn.dataset.batchTab));
});

$('open-batch-dialog-btn').addEventListener('click', () => openBatchDialog('pipeline'));
$('open-batch-pipeline-btn')?.addEventListener('click', () => openBatchDialog('pipeline'));
$('batch-done-close-btn')?.addEventListener('click', () => batchDialog.close());
$('batch-run-now-btn')?.addEventListener('click', () => {
  batchDialog.close();
  $('start-batch-write-btn')?.click();
});
$('batch-add-page-btn')?.addEventListener('click', () => {
  addNewDocPage({ copyCurrent: false });
  renderBatchDocPagesList();
});
$('batch-dup-page-btn')?.addEventListener('click', () => {
  addNewDocPage({ copyCurrent: true });
  renderBatchDocPagesList();
});
$('batch-del-page-btn')?.addEventListener('click', () => {
  deleteCurrentDocPage(activeDocPageIndex);
  renderBatchDocPagesList();
});

$('batch-materialize-pages-btn')?.addEventListener('click', () => {
  const rawText = $('batch-csv-input').value;
  const parsed = parseBatchTableText(rawText);
  if (parsed.rows.length === 0) {
    return showToast('请先输入或填入表格数据行', 'warning');
  }
  const baseTemplate = structuredClone(state.elements || []);
  const stamp = Date.now().toString(36).slice(-4);
  state.docPages = parsed.rows.map((row, rIdx) => {
    const filled = applyBatchRowToElements(baseTemplate, row).map((el, eIdx) => ({
      ...el,
      id: `${el.kind || 'el'}_${stamp}_${rIdx}_${eIdx}`,
    }));
    return createDocPage(filled, `pg_${stamp}_${rIdx}`);
  });
  state.batchMode = {
    enabled: false,
    rawText,
    columns: parsed.columns,
    rows: parsed.rows,
    pipeline: getBatchPipeline(),
  };
  activeDocPageIndex = 0;
  activePageIndex = 0;
  selectedBoxId = state.docPages[0]?.elements?.[0]?.id || null;
  commitSnapshot();
  syncRightInspector();
  rebuildDocument({ resetPlayback: true, focusDocPageIndex: 0 });
  renderBatchDocPagesList();
  switchBatchTab('pipeline');
  showToast(`已将 ${state.docPages.length} 行数据展开为独立可编辑的多页画布`, 'success');
});

$('batch-pipeline-apply-preset-btn')?.addEventListener('click', () => {
  const key = $('batch-pipeline-preset')?.value || 'manual';
  if (key === 'custom') return;
  state.batchMode = state.batchMode || { enabled: false, rawText: '', columns: [], rows: [] };
  state.batchMode.pipeline = createBatchPipelinePreset(key);
  saveAppState(state);
  renderBatchPipelineEditor();
  showToast(`已套用批量编排预设：${BATCH_PIPELINE_PRESETS[key]?.name || key}`, 'success');
});

$('batch-skip-done-pos')?.addEventListener('change', (e) => {
  const pipe = getBatchPipeline();
  pipe.skipDefaultPageEndOrigin = e.target.checked;
  saveAppState(state);
});

$('batch-unlock-on-retry')?.addEventListener('change', (e) => {
  const pipe = getBatchPipeline();
  pipe.unlockOnRetry = e.target.checked;
  saveAppState(state);
});

document.querySelectorAll('[data-add-step]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const [stageKey, type] = String(btn.dataset.addStep || '').split(':');
    const pipe = getBatchPipeline();
    if (!Array.isArray(pipe[stageKey])) return;
    pipe[stageKey].push(makeDefaultPipelineStep(type, stageKey));
    pipe.presetKey = 'custom';
    saveAppState(state);
    renderBatchPipelineEditor();
  });
});

const renderBatchFieldsHintAndPreview = () => {
  const fieldNames = (state.elements || [])
    .filter((e) => e && e.kind !== 'svg' && e.name)
    .map((e) => e.name.trim());
  const uniqueFields = Array.from(new Set(fieldNames));
  $('batch-fields-hint').textContent =
    uniqueFields.length > 0
      ? `当前画布可映射列名：${uniqueFields.join(' , ')}`
      : '当前画布暂无命名组件，可先拖入文本框或签名组件';

  const parsed = parseBatchTableText($('batch-csv-input').value);
  const metaEl = $('batch-preview-meta');
  const wrap = $('batch-preview-wrap');
  if (parsed.rows.length === 0) {
    metaEl.textContent = '尚未解析出有效数据行';
    wrap.innerHTML = '<div class="muted-cell">请在上方粘贴或导入包含表头的多行数据</div>';
    return parsed;
  }

  const fieldSet = new Set(uniqueFields);
  const matchedCount = parsed.columns.filter((c) => fieldSet.has(c)).length;
  metaEl.textContent = `已解析 ${parsed.rows.length} 页数据 · 匹配画布字段 ${matchedCount}/${parsed.columns.length} 列`;

  const tbl = document.createElement('table');
  tbl.className = 'data-table';
  const thead = document.createElement('thead');
  const htr = document.createElement('tr');
  const idxTh = document.createElement('th');
  idxTh.textContent = '#';
  htr.appendChild(idxTh);
  for (const col of parsed.columns) {
    const th = document.createElement('th');
    th.className = fieldSet.has(col) ? 'is-matched' : 'is-unmatched';
    th.textContent = fieldSet.has(col) ? `✓ ${col}` : col;
    htr.appendChild(th);
  }
  thead.appendChild(htr);

  const tbody = document.createElement('tbody');
  for (let i = 0; i < Math.min(20, parsed.rows.length); i++) {
    const tr = document.createElement('tr');
    const tdIdx = document.createElement('td');
    tdIdx.className = 'mono';
    tdIdx.textContent = String(i + 1);
    tr.appendChild(tdIdx);
    for (const col of parsed.columns) {
      const td = document.createElement('td');
      td.textContent = parsed.rows[i][col] || '';
      tr.appendChild(td);
    }
    tbody.appendChild(tr);
  }
  tbl.append(thead, tbody);
  wrap.innerHTML = '';
  wrap.appendChild(tbl);
  return parsed;
};

// ---- 批量打开弹窗替换掉原旧单一监听器 ----

$('batch-csv-input').addEventListener('input', renderBatchFieldsHintAndPreview);

$('batch-csv-file').addEventListener('change', async (e) => {
  const f = e.target.files?.[0];
  e.target.value = '';
  if (!f) return;
  $('batch-csv-input').value = await f.text();
  renderBatchFieldsHintAndPreview();
});

$('batch-fill-sample-btn').addEventListener('click', () => {
  const els = (state.elements || []).filter((e) => e && e.kind !== 'svg' && e.name);
  const cols = Array.from(new Set(els.map((e) => e.name.trim())));
  if (cols.length === 0) return showToast('请先添加组件再生成示例', 'warning');

  const signerCycle = ['张三', '李四', '王五', '赵六'];
  const sampleRows = [0, 1, 2].map((i) =>
    cols.map((c) => {
      const el = els.find((e) => e.name.trim() === c);
      if (el?.kind === 'multisign') return `${signerCycle[i % 4]},${signerCycle[(i + 1) % 4]}`;
      if (el?.kind === 'signature') return signerCycle[i % 4];
      if (el?.subkind === 'rmb') return String((i + 1) * 1250 + 0.5);
      if (c.includes('小写')) return ((i + 1) * 1250 + 0.5).toFixed(2);
      if (c.includes('单位') || c.includes('公司')) return ['星辰科技有限公司', '远航贸易有限公司', '创智设计工作室'][i];
      if (c.includes('年')) return '2026';
      if (c.includes('月')) return '12';
      if (c.includes('日')) return String(8 + i).padStart(2, '0');
      return `${c}_第${i + 1}份`;
    })
  );
  $('batch-csv-input').value = [cols.join(','), ...sampleRows.map((r) => r.join(','))].join('\n');
  renderBatchFieldsHintAndPreview();
});

$('batch-disable-btn').addEventListener('click', () => {
  const pipeline = getBatchPipeline();
  state.batchMode = { enabled: false, rawText: $('batch-csv-input').value, columns: [], rows: [], pipeline };
  batchDialog.close();
  activePageIndex = 0;
  rebuildDocument({ resetPlayback: true });
  showToast('已恢复单页模板设计模式', 'info');
});

$('batch-apply-btn').addEventListener('click', () => {
  const rawText = $('batch-csv-input').value;
  const parsed = parseBatchTableText(rawText);
  if (parsed.rows.length === 0) {
    return showToast('请输入至少一行有效数据（包含首行列名）', 'warning');
  }
  const pipeline = getBatchPipeline();
  state.batchMode = { enabled: true, rawText, columns: parsed.columns, rows: parsed.rows, pipeline };
  batchDialog.close();
  activePageIndex = 0;
  rebuildDocument({ resetPlayback: true });
  showToast(`已生成 ${parsed.rows.length} 份多页套打预览（可通过上方页签逐页检查）`, 'success');
});

// ---- 设备连接与 Grbl 事件 ----
async function connectActiveTransport(overrideMode = null, overrideOpts = {}) {
  const mode = overrideMode || state.device.transportMode || 'serial';
  if (mode === 'serial') {
    await controller.connect(serialTransport, {
      baudRate: overrideOpts.baudRate || state.device.baudRate || 115200,
    });
    showToast('USB 串口连接成功', 'success');
  } else if (mode === 'wifi') {
    const host = overrideOpts.host ?? state.device.wifiHost;
    const httpPort = overrideOpts.httpPort ?? state.device.wifiHttpPort ?? 80;
    const wsPort = overrideOpts.wsPort ?? state.device.wifiWsPort ?? 81;
    await controller.connect(wifiTransport, { host, httpPort, wsPort });
    const diag = wifiTransport.getDiagnostics();
    showToast(`Wi-Fi ${diag.host} 已连接 (${diag.channelMode})`, 'success');
  } else if (mode === 'bluetooth') {
    const profile = overrideOpts.profile ?? state.device.bluetoothProfile ?? 'auto';
    const mtu = overrideOpts.mtu ?? state.device.bluetoothMtu ?? 20;
    await controller.connect(btTransport, {
      profile,
      mtu,
      serviceUuid: overrideOpts.serviceUuid || '',
      txUuid: overrideOpts.txUuid || '',
      rxUuid: overrideOpts.rxUuid || '',
    });
    showToast(`蓝牙 BLE ${btTransport.device?.name || ''} 连接成功`, 'success');
  } else {
    await controller.connect(simTransport);
    showToast('已连接虚拟 Grbl_ESP32 模拟器', 'success');
  }
}

$('connect-btn').addEventListener('click', async () => {
  if (controller.isConnected) {
    await controller.disconnect();
    return;
  }

  $('connect-btn').disabled = true;
  try {
    await connectActiveTransport();
  } catch (err) {
    showToast(err.message, 'error');
    appendLog('err', err.message);
  } finally {
    $('connect-btn').disabled = false;
  }
});

controller.addEventListener('connection', (ev) => {
  const { connected, info } = ev.detail;
  $('connect-btn').textContent = t(connected ? 'btn.disconnect' : 'btn.connect');
  $('connect-btn').classList.toggle('btn-danger', connected);
  $('connect-btn').classList.toggle('btn-primary', !connected);
  syncAgentDomState();
  if (info) appendLog('sys', info);
});

controller.addEventListener('log', (ev) => {
  appendLog(ev.detail.dir, ev.detail.text);
});

controller.addEventListener('status', (ev) => {
  const st = ev.detail;
  const pill = $('machine-state-pill');
  const labelMap = {
    Disconnected: t('state.disconnected'),
    Idle: t('state.idle'),
    Run: t('state.run'),
    Jog: t('state.jog'),
    Hold: t('state.hold'),
    Alarm: t('state.alarm'),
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
  syncAgentDomState();
});

controller.addEventListener('jobstate', (ev) => {
  const { running, paused, sent, total } = ev.detail;
  $('start-write-btn').disabled = running;
  $('start-batch-write-btn').disabled = running || pages.length <= 1;
  $('pause-write-btn').disabled = !running;
  $('stop-write-btn').disabled = !running;
  $('pause-write-btn').textContent = paused ? '▶ 继续' : t('exec.pause');

  const progressWrap = $('job-progress-wrap');
  if (typeof sent === 'number' && typeof total === 'number' && total > 0) {
    const pct = Math.round((sent / total) * 100);
    $('job-progress-bar').style.width = `${pct}%`;
    progressWrap?.setAttribute('aria-valuenow', String(pct));
    $('job-progress-text').textContent = paused ? `已暂停 (${pct}%)` : `${sent}/${total} (${pct}%)`;
  } else if (!running) {
    progressWrap?.setAttribute('aria-valuenow', '0');
    $('job-progress-text').textContent = t('status.ready');
  }
  syncAgentDomState();
});

controller.addEventListener('jobdone', () => {
  $('job-progress-bar').style.width = '100%';
  $('job-progress-wrap')?.setAttribute('aria-valuenow', '100');
  $('job-progress-text').textContent = '书写完成 100%';
  syncAgentDomState();
  if (!batchWriteActive) {
    showToast('当前页面书写任务已完成！', 'success');
  }
});

// ---- 书写控制、可编排批量流水线、异常恢复与点动 ----
const paperSwapDialog = $('paper-swap-dialog');
let swapResolveFn = null;

function expandGcodeTemplate(rawText, ctx = {}) {
  const text = String(rawText ?? '');
  const pageNum = (ctx.pageIndex ?? 0) + 1;
  const nextPageNum = Math.min(ctx.totalPages ?? pageNum, pageNum + 1);
  const totalPages = ctx.totalPages ?? 1;
  const row = ctx.row && typeof ctx.row === 'object' ? ctx.row : {};
  return text.replace(/\{\{([^}]+)\}\}/g, (full, rawKey) => {
    const key = String(rawKey || '').trim();
    if (key === 'page') return String(pageNum);
    if (key === 'nextPage') return String(nextPageNum);
    if (key === 'total') return String(totalPages);
    if (key in row) return String(row[key] ?? '');
    return full;
  });
}

async function executeGcodeLines(rawText, { timeoutSec = 30, waitIdle = true, ctx = {} } = {}) {
  const expanded = expandGcodeTemplate(rawText, ctx);
  const lines = expanded
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith(';') && !l.startsWith('('));
  if (lines.length === 0) return [];
  const timeoutMs = Math.max(3000, Number(timeoutSec || 30) * 1000);
  const allResponses = [];
  for (const rawLine of lines) {
    // 严格原样发送（如 G90G0 X0Y0，不自动补/删空格）
    try {
      const resp = await controller.sendCommand(rawLine, { timeoutMs });
      allResponses.push(...resp);
    } catch (err) {
      if (err?.customRule?.action === 'warn') {
        showToast(err.message, 'warning');
        continue;
      }
      throw err;
    }
  }
  if (waitIdle) {
    await controller.waitForIdle(timeoutMs);
  }
  return allResponses;
}

function promptPaperSwap(finishedIdx, nextIdx, totalCount, opts = {}) {
  return new Promise((resolve) => {
    swapResolveFn = resolve;
    const isErr = Boolean(opts.errorText);
    const nextPage = pages[nextIdx];
    $('swap-dialog-title').textContent =
      opts.title || `第 ${finishedIdx + 1} / ${totalCount} 页已完成，请更换第 ${nextIdx + 1} 页纸张`;
    $('swap-dialog-meta').textContent =
      opts.meta || `下一页预览：${nextPage?.charCount || 0} 字 · ${nextPage?.strokes?.length || 0} 笔`;

    const errEl = $('swap-error-banner');
    if (errEl) {
      errEl.textContent = opts.errorText || '';
      errEl.classList.toggle('hidden', !isErr);
    }
    const hintEl = $('swap-dialog-hint');
    if (hintEl) {
      hintEl.textContent =
        opts.hint ||
        '笔头已抬笔并按归位配置复位。请放好下一页纸张后，可先点击「巡边校准」确认对齐，再点「换好纸，写下一页」。';
    }
    $('swap-unlock-wrap')?.classList.toggle('hidden', !isErr);
    if ($('swap-unlock-before-retry')) {
      $('swap-unlock-before-retry').checked = Boolean(opts.unlockOnRetry);
    }
    $('swap-retry-step-btn')?.classList.toggle('hidden', !isErr);
    if ($('swap-next-btn')) {
      $('swap-next-btn').textContent = isErr ? '▶ 跳过此步，写下一页' : '▶ 换好纸，写下一页';
    }
    paperSwapDialog.showModal();
  });
}

const finishSwapChoice = (choice) => {
  if (paperSwapDialog.open) paperSwapDialog.close();
  const fn = swapResolveFn;
  swapResolveFn = null;
  fn?.(choice);
};

$('swap-retry-step-btn')?.addEventListener('click', () => finishSwapChoice('retry_step'));
$('swap-next-btn').addEventListener('click', () => finishSwapChoice('next'));
$('swap-retry-btn').addEventListener('click', () => finishSwapChoice('retry'));
$('swap-skip-btn').addEventListener('click', () => finishSwapChoice('skip'));
$('swap-abort-btn').addEventListener('click', () => finishSwapChoice('abort'));
$('swap-patrol-btn').addEventListener('click', async () => {
  if (!controller.isConnected || controller.isJobRunning) return;
  const nextIdx = Math.min(pages.length - 1, activePageIndex + 1);
  const targetPage = pages[nextIdx];
  if (!targetPage) return;
  const lines = generatePatrolGcode(targetPage.bounds, targetPage.widthMm, targetPage.heightMm, state.device);
  try {
    await controller.runJob(lines);
  } catch (err) {
    showToast(err.message, 'error');
  }
});

async function runPipelineStage(stageKey, ctx) {
  const pipe = getBatchPipeline();
  const steps = (pipe[stageKey] || []).filter((s) => s.enabled !== false);
  const { pageIndex, totalPages, isLastPage } = ctx;

  for (const step of steps) {
    if (stageKey === 'betweenPages' && isLastPage && !step.runOnLastPage) {
      continue;
    }

    while (true) {
      try {
        if (step.type === 'gcode') {
          await executeGcodeLines(step.gcode, {
            timeoutSec: step.timeoutSec ?? 30,
            waitIdle: step.waitIdle !== false,
            ctx,
          });
          break;
        }
        if (step.type === 'delay') {
          const ms = Math.max(0, Number(step.delayMs || 0));
          if (ms > 0) await new Promise((r) => setTimeout(r, ms));
          break;
        }
        if (step.type === 'patrol') {
          const targetPage = pages[pageIndex];
          if (targetPage?.strokes?.length > 0) {
            const pLines = generatePatrolGcode(targetPage.bounds, targetPage.widthMm, targetPage.heightMm, state.device);
            await controller.runJob(pLines);
          }
          break;
        }
        if (step.type === 'pause') {
          const nextIdx = stageKey === 'betweenPages' ? Math.min(totalPages - 1, pageIndex + 1) : pageIndex;
          const customTitle =
            stageKey === 'betweenPages'
              ? `第 ${pageIndex + 1} / ${totalPages} 页已完成，请更换第 ${nextIdx + 1} 页纸张`
              : `步骤「${step.label || '暂停确认'}」（第 ${pageIndex + 1} / ${totalPages} 页）`;
          const choice = await promptPaperSwap(pageIndex, nextIdx, totalPages, {
            title: customTitle,
            hint: step.promptText?.trim() || undefined,
          });
          if (choice === 'abort') return 'abort';
          if (choice === 'retry') return 'retry_page';
          if (choice === 'skip') return 'skip_page';
          break;
        }
        break;
      } catch (err) {
        const rule = err?.customRule;
        if (rule?.action === 'warn') {
          showToast(err.message, 'warning');
          break;
        }
        if (rule?.action === 'pause_refill') {
          const nextIdx = Math.min(totalPages - 1, pageIndex + 1);
          const detailMsg = err.lastMsg ? `${err.message} | ${err.lastMsg}` : err.message;
          const choice = await promptPaperSwap(pageIndex, nextIdx, totalPages, {
            title: `第 ${pageIndex + 1} / ${totalPages} 页执行异常：${rule.label || err.grblCode || '需要处理'}`,
            errorText: detailMsg,
            meta: `出错步骤：${step.label || step.type} (${step.gcode || ''})`,
            hint: '请检查纸仓补纸或清除卡纸后，点击下方「🔄 已补纸，重试当前步骤」自动续写剩余页面。',
            unlockOnRetry: Boolean(pipe.unlockOnRetry),
          });
          if (choice === 'abort') return 'abort';
          if (choice === 'retry') return 'retry_page';
          if (choice === 'skip') return 'skip_page';
          if (choice === 'next') break;
          if (choice === 'retry_step') {
            if ($('swap-unlock-before-retry')?.checked) {
              await controller.unlock().catch(() => {});
            }
            continue;
          }
        }
        throw err;
      }
    }
  }
  return 'continue';
}

$('start-batch-write-btn').addEventListener('click', async () => {
  if (!controller.isConnected) {
    showToast('请先连接控制板（或切换到“内置模拟器”试跑）', 'warning');
    return;
  }
  if (pages.length <= 1) {
    showToast('当前仅有 1 页，请直接点“开始书写当前页”', 'info');
    return;
  }

  const pipeline = getBatchPipeline();
  const batchRows = state.batchMode?.rows || [];
  batchWriteActive = true;
  let idx = activePageIndex;
  let completed = 0;

  try {
    const beforeAct = await runPipelineStage('beforeBatch', {
      pageIndex: idx,
      totalPages: pages.length,
      isLastPage: idx + 1 >= pages.length,
      row: batchRows[idx] || {},
    });
    if (beforeAct === 'abort') {
      showToast('已终止批量书写', 'warning');
      return;
    }

    while (idx < pages.length) {
      activePageIndex = idx;
      renderPageTabs();
      showActivePage({ resetPlayback: true });

      const ctx = {
        pageIndex: idx,
        totalPages: pages.length,
        isLastPage: idx + 1 >= pages.length,
        row: batchRows[idx] || {},
      };

      const preAct = await runPipelineStage('beforePage', ctx);
      if (preAct === 'abort') {
        showToast(`已终止批量书写（已完成 ${completed} 页）`, 'warning');
        return;
      }
      if (preAct === 'retry_page') continue;
      if (preAct === 'skip_page') {
        idx++;
        continue;
      }

      const gcode = generatePageGcode(pages[idx], state.device, {
        skipDonePos: Boolean(pipeline.skipDefaultPageEndOrigin),
      });
      if ((gcode.lines || []).length > 0) {
        await controller.runJob(gcode.lines);
        completed++;
      }

      const betweenAct = await runPipelineStage('betweenPages', ctx);
      if (betweenAct === 'abort') {
        showToast(`已终止批量书写（已完成 ${completed} 页）`, 'warning');
        return;
      }
      if (betweenAct === 'retry_page') continue;
      if (betweenAct === 'skip_page') {
        idx += 2;
        continue;
      }

      if (idx + 1 >= pages.length) {
        break;
      }
      idx++;
    }

    await runPipelineStage('afterBatch', {
      pageIndex: Math.max(0, pages.length - 1),
      totalPages: pages.length,
      isLastPage: true,
      row: batchRows[pages.length - 1] || {},
    });
    showToast(`批量全部 ${pages.length} 页书写完成！`, 'success');
  } catch (err) {
    if (!String(err.message).includes('停止')) {
      showToast(`批量书写中断：${err.message}`, 'error');
    }
  } finally {
    batchWriteActive = false;
    $('start-batch-write-btn').disabled = pages.length <= 1 || controller.isJobRunning;
  }
});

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
  $('job-progress-wrap')?.setAttribute('aria-valuenow', '0');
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

// ---- PWA 安装支持 & Service Worker 注册 ----
let deferredInstallPrompt = null;
const pwaInstallBtn = $('pwa-install-btn');
const isStandaloneMode =
  typeof window !== 'undefined' &&
  (window.matchMedia?.('(display-mode: standalone)').matches || window.navigator?.standalone === true);

if (pwaInstallBtn && !isStandaloneMode && (platform.os === 'ios' || platform.os === 'ipados')) {
  pwaInstallBtn.classList.remove('hidden');
}

window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  deferredInstallPrompt = e;
  pwaInstallBtn?.classList.remove('hidden');
});

window.addEventListener('appinstalled', () => {
  deferredInstallPrompt = null;
  pwaInstallBtn?.classList.add('hidden');
  showToast(t('pwa.installed'), 'success');
});

pwaInstallBtn?.addEventListener('click', async () => {
  if (deferredInstallPrompt) {
    deferredInstallPrompt.prompt();
    const res = await deferredInstallPrompt.userChoice.catch(() => null);
    if (res?.outcome === 'accepted') {
      deferredInstallPrompt = null;
      pwaInstallBtn.classList.add('hidden');
    }
    return;
  }
  showToast(t('pwa.iosHint'), 'info');
});

if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator && /^https?:$/i.test(window.location.protocol)) {
  navigator.serviceWorker.register('./sw.js', { scope: './' }).catch(() => {});
}

// ---- 面向 AI Agent 与自动化测试的结构化 API (window.MakeDieWrite & WebMCP) ----
const MakeDieWriteApi = {
  version: '20261215r18',

  getState() {
    const page = pages[activePageIndex];
    return {
      locale: getLocale(),
      themeMode: state.theme || 'auto',
      effectiveTheme: resolveEffectiveTheme(state.theme || 'auto'),
      platform: {
        os: platform.os,
        hasWebSerial: platform.hasWebSerial,
        hasWebBluetooth: platform.hasWebBluetooth,
      },
      connected: controller.isConnected,
      transportMode: state.device.transportMode,
      activeTransportId: controller.transport?.id || null,
      machineStatus: { ...controller.status },
      jobRunning: controller.isJobRunning,
      paper: {
        preset: state.layout.paperPreset,
        landscape: Boolean(state.layout.landscape),
        widthMm: page?.widthMm || state.layout.customWidthMm,
        heightMm: page?.heightMm || state.layout.customHeightMm,
      },
      pageCount: pages.length,
      activePageIndex,
      boxCount: (state.elements || []).length,
      selectedBoxId,
      stats: { ...(currentGcodeResult.stats || {}) },
    };
  },

  setLocale(locale) {
    const next = setLocale(locale);
    syncControlsFromState();
    syncRightInspector();
    refreshAllFontSelects();
    return next;
  },

  setTheme(mode) {
    const applied = applyThemeMode(mode, { persist: true });
    state.theme = applied.mode;
    syncThemeButton();
    saveAppState(state);
    preview.render();
    recorderDialog.refreshTheme();
    syncAgentDomState();
    return applied;
  },

  listBoxes() {
    return (state.elements || []).map((b) => ({
      id: b.id,
      kind: b.kind,
      subkind: b.subkind || null,
      name: b.name || '',
      text: b.text || '',
      fontId: b.fontId || 'auto',
      xMm: b.xMm,
      yMm: b.yMm,
      widthMm: b.widthMm,
      heightMm: b.heightMm,
      fontSizeMm: b.fontSizeMm,
      align: b.align || 'left',
      allowOverflow: Boolean(b.allowOverflow),
      fromTableCell: Boolean(b.fromTableCell),
      isEmptyCell: Boolean(b.isEmptyCell),
      locked: Boolean(b.locked),
      visible: b.visible !== false,
      ...(Array.isArray(b.signerKeys) ? { signerKeys: [...b.signerKeys] } : {}),
    }));
  },

  selectBox(id) {
    if (!id) {
      selectedBoxId = null;
    } else if ((state.elements || []).some((b) => b.id === id)) {
      selectedBoxId = id;
    } else {
      return null;
    }
    preview.setSelectedBoxId(selectedBoxId);
    syncRightInspector();
    updateFloatBarPosition();
    syncAgentDomState();
    return findSelectedBox();
  },

  async addBox(kind = 'text', opts = {}) {
    const el = addComponentAt(kind, opts.xMm ?? null, opts.yMm ?? null, opts);
    if (opts && typeof opts === 'object') {
      const allowed = [
        'name',
        'text',
        'fontId',
        'fontSizeMm',
        'charSpacingMm',
        'lineHeightMm',
        'align',
        'widthMm',
        'heightMm',
        'wrap',
        'visible',
        'locked',
        'signerKeys',
      ];
      for (const k of allowed) {
        if (opts[k] !== undefined) el[k] = opts[k];
      }
      syncRightInspector();
      await rebuildDocument();
    }
    return structuredClone(el);
  },

  async updateBox(id, patch = {}) {
    const box = (state.elements || []).find((b) => b.id === id);
    if (!box) throw new Error(`未找到组件: ${id}`);
    Object.assign(box, patch);
    commitSnapshot();
    syncRightInspector();
    await rebuildDocument();
    return structuredClone(box);
  },

  async deleteBox(id) {
    if (!id) throw new Error('必须提供组件 id');
    deleteBox(id);
    return { deleted: id, boxCount: (state.elements || []).length };
  },

  async applyPreset(name) {
    const map = {
      fullpage: 'preset-fullpage-btn',
      receipt: 'quick-receipt-btn',
      multisign: 'quick-multisign-btn',
      composition: 'preset-comp-btn',
      clear: 'preset-clear-btn',
    };
    const btnId = map[name];
    if (!btnId || !$(btnId)) throw new Error(`未知页面预设: ${name}`);
    $(btnId).click();
    return { preset: name, boxCount: (state.elements || []).length };
  },

  listFonts() {
    return fontLibrary.getAllFonts().map((f) => ({
      id: f.id,
      name: f.name,
      kind: f.kind,
      tag: f.tag || '',
    }));
  },

  async setDefaultFont(fontId) {
    state.layout.defaultFontId = fontId;
    refreshAllFontSelects();
    await rebuildDocument();
    return fontId;
  },

  listSigners() {
    return (state.signerBindings || []).map((b) => ({
      ...b,
      hasRecordedSignature: fontEngine.hasSignature(b.key),
    }));
  },

  async upsertSigner(entry) {
    if (!entry?.key) throw new Error('缺少签字人 key');
    const cleanKey = String(entry.key).trim();
    const existing = state.signerBindings.find((b) => String(b.key || '').trim() === cleanKey);
    if (existing) {
      Object.assign(existing, entry, { key: cleanKey });
    } else {
      state.signerBindings.push({
        id: `kv_${Date.now().toString(36)}`,
        key: cleanKey,
        fontId: entry.fontId || state.layout.defaultFontId || 'web:hongleixingshu',
        useSignature: Boolean(entry.useSignature),
        skewDeg: entry.skewDeg ?? 0,
        sizeScale: entry.sizeScale ?? 1.0,
        tpsStrength: entry.tpsStrength ?? 0.35,
        offsetXMm: entry.offsetXMm ?? 0,
        offsetYMm: entry.offsetYMm ?? 0,
      });
    }
    refreshAllFontSelects();
    syncRightInspector();
    await rebuildDocument();
    return this.listSigners().find((b) => b.key === cleanKey);
  },

  getGcode(pageIdx = activePageIndex) {
    const idx = Math.max(0, Math.min(pages.length - 1, Number(pageIdx ?? activePageIndex)));
    if (idx === activePageIndex && currentGcodeResult?.text) {
      return { ...currentGcodeResult, pageIndex: idx, pageCount: pages.length };
    }
    const p = pages[idx];
    return p ? { ...generatePageGcode(p, state.device), pageIndex: idx, pageCount: pages.length } : null;
  },

  async connect(mode = state.device.transportMode, opts = {}) {
    if (mode) {
      state.device.transportMode = mode;
      $('transport-mode').value = mode;
      updateTransportOptionVisibility();
      saveAppState(state);
    }
    await connectActiveTransport(mode, opts);
    return this.getState();
  },

  async disconnect() {
    await controller.disconnect();
    return this.getState();
  },

  async sendCommand(cmd, opts = {}) {
    return controller.sendCommand(cmd, opts);
  },

  async changePaper() {
    const cmdText = String(state.device.paperChangeCmd || '').trim() || 'G90G0 X0Y0';
    return executeGcodeLines(cmdText, {
      timeoutSec: state.device.paperChangeTimeoutSec ?? 30,
      waitIdle: state.device.paperChangeWaitIdle !== false,
    });
  },

  async runGcodeStep(gcodeText, opts = {}) {
    return executeGcodeLines(gcodeText, opts);
  },

  getCustomErrors() {
    return structuredClone(state.device.customErrors || []);
  },

  setCustomErrors(rules = []) {
    state.device.customErrors = (Array.isArray(rules) ? rules : []).map(normalizeCustomErrorRule);
    controller.setCustomErrors(state.device.customErrors);
    saveAppState(state);
    renderCustomErrorsList();
    return this.getCustomErrors();
  },

  getBatchPipeline() {
    return structuredClone(getBatchPipeline());
  },

  setBatchPipeline(pipelineOrPreset) {
    state.batchMode = state.batchMode || { enabled: false, rawText: '', columns: [], rows: [] };
    state.batchMode.pipeline =
      typeof pipelineOrPreset === 'string'
        ? createBatchPipelinePreset(pipelineOrPreset)
        : normalizeBatchPipeline(pipelineOrPreset);
    saveAppState(state);
    renderBatchPipelineEditor();
    return this.getBatchPipeline();
  },

  _simSetPaperOut(failCount = 1, cmd = 'G90G0 X0Y0', failCode = 90) {
    simTransport.setMockPaperOut(failCount, cmd, failCode);
    return { ...simTransport.mockPaperConfig };
  },

  async startWrite() {
    const lines = currentGcodeResult.lines || [];
    if (!controller.isConnected) throw new Error('设备未连接');
    if (lines.length === 0) throw new Error('当前页无 G-code');
    await controller.runJob(lines);
    return { status: 'done', lineCount: lines.length };
  },

  async stopWrite() {
    await controller.softReset({ unlockAfter: true });
    return this.getState();
  },

  async patrol() {
    const page = pages[activePageIndex];
    if (!controller.isConnected) throw new Error('设备未连接');
    if (!page || page.strokes.length === 0) throw new Error('当前页无边界可巡边');
    const lines = generatePatrolGcode(page.bounds, page.widthMm, page.heightMm, state.device);
    await controller.runJob(lines);
    return { patrolled: true, lineCount: lines.length };
  },

  exportTemplate() {
    return JSON.parse(exportReceiptTemplateJson(state));
  },

  listPages() {
    return (state.docPages || []).map((pg, idx) => ({
      docPageIndex: idx,
      id: pg.id,
      boxCount: (pg.elements || []).length,
      active: idx === activeDocPageIndex,
    }));
  },

  addPage(opts = {}) {
    const pg = addNewDocPage(opts);
    return {
      docPageIndex: activeDocPageIndex,
      pageCount: state.docPages.length,
      physicalPageCount: pages.length,
      id: pg.id,
    };
  },

  duplicatePage() {
    return this.addPage({ copyCurrent: true });
  },

  deletePage(docIdx = activeDocPageIndex) {
    const ok = deleteCurrentDocPage(docIdx);
    return { deleted: ok, pageCount: state.docPages.length, activeDocPageIndex };
  },

  selectPage(idx = 0) {
    selectCanvasPage(Number(idx || 0));
    return { activePageIndex, activeDocPageIndex, pageCount: pages.length };
  },

  async applyPageKvFont(fontId = 'auto', { allPages = false } = {}) {
    const count = await applyKvFontToPages(fontId, { allPages: Boolean(allPages) });
    return { updatedCount: count, fontId };
  },

  async getPrintBackgroundHtml({ allPages = true } = {}) {
    const payload = await collectPrintableBackgroundPages({ allPages: Boolean(allPages) });
    return {
      pageCount: payload.pages.length,
      widthMm: payload.widthMm,
      heightMm: payload.heightMm,
      html: buildPrintBackgroundHtml(payload),
    };
  },

  async importTemplate(tplObjOrJson) {
    const jsonStr = typeof tplObjOrJson === 'string' ? tplObjOrJson : JSON.stringify(tplObjOrJson);
    const parsed = parseReceiptTemplateJson(jsonStr);
    if (parsed.layout) Object.assign(state.layout, parsed.layout);
    state.docPages = normalizeDocPages(parsed.docPages, parsed.elements);
    activeDocPageIndex = 0;
    activePageIndex = 0;
    selectedBoxId = state.elements[0]?.id || null;
    syncControlsFromState();
    await rebuildDocument({ resetPlayback: true });
    return this.listBoxes();
  },

  describeTools() {
    return [
      { name: 'getState', description: 'Get MakeDie Write UI, device connection, and canvas summary state' },
      { name: 'listPages', description: 'List all Word-style canvas pages in the document' },
      { name: 'addPage', description: 'Add a new editable canvas page (or duplicate current page)' },
      { name: 'duplicatePage', description: 'Duplicate the active canvas page into a new page' },
      { name: 'deletePage', description: 'Delete a canvas page by index' },
      { name: 'selectPage', description: 'Switch active canvas page by index' },
      { name: 'applyPageKvFont', description: 'Apply a KV font rule (e.g. kv:张三) to boxes on current page or all pages' },
      { name: 'getPrintBackgroundHtml', description: 'Build 1:1 mm printable HTML for red-erased background sheets' },
      { name: 'setLocale', description: 'Switch interface language (zh-CN | en | ja)' },
      { name: 'setTheme', description: 'Set theme mode (auto | light | dark)' },
      { name: 'listBoxes', description: 'List all layout elements on the sheet with geometry and text' },
      { name: 'addBox', description: 'Add a text, signature, multisign, rmb, or date box onto the sheet' },
      { name: 'updateBox', description: 'Update box geometry, text, fontId, or signerKeys' },
      { name: 'deleteBox', description: 'Delete a box by id' },
      { name: 'getGcode', description: 'Get generated G-code lines and statistics for a page' },
      { name: 'connect', description: 'Connect hardware or built-in simulator (serial | wifi | bluetooth | simulator)' },
      { name: 'disconnect', description: 'Disconnect current plotter transport' },
      { name: 'sendCommand', description: 'Send raw Grbl command and return response lines' },
      { name: 'patrol', description: 'Run pen-up bounding box perimeter patrol on current page' },
      { name: 'startWrite', description: 'Stream current page G-code to connected plotter' },
      { name: 'stopWrite', description: 'Send soft-reset E-stop (0x18) + $X unlock' },
      { name: 'changePaper', description: 'Send configured paper-change G-code macro verbatim and wait for feedback' },
      { name: 'getCustomErrors', description: 'Get machine custom Grbl error code rules (e.g. error:90 paper out)' },
      { name: 'setCustomErrors', description: 'Configure custom Grbl error code mappings and recovery actions' },
      { name: 'getBatchPipeline', description: 'Get multi-stage batch G-code execution pipeline' },
      { name: 'setBatchPipeline', description: 'Set batch G-code pipeline from preset key or custom stage definition' },
      { name: 'runGcodeStep', description: 'Send arbitrary verbatim G-code lines and wait for ok/Idle' },
    ];
  },
};

window.MakeDieWrite = MakeDieWriteApi;

if (typeof navigator !== 'undefined' && navigator.modelContext?.registerTool) {
  try {
    navigator.modelContext.registerTool({
      name: 'makedie_get_state',
      description: 'Read MakeDie Write workspace state, page count, boxes, and plotter connection status.',
      inputSchema: { type: 'object', properties: {} },
      execute: async () => MakeDieWriteApi.getState(),
    });
    navigator.modelContext.registerTool({
      name: 'makedie_add_box',
      description: 'Add a text, signature, multisign, or rmb box to the MakeDie Write canvas.',
      inputSchema: {
        type: 'object',
        properties: {
          kind: { type: 'string', enum: ['text', 'signature', 'multisign', 'rmb', 'date'] },
          text: { type: 'string' },
          xMm: { type: 'number' },
          yMm: { type: 'number' },
          fontSizeMm: { type: 'number' },
        },
        required: ['kind'],
      },
      execute: async (args) => MakeDieWriteApi.addBox(args?.kind || 'text', args || {}),
    });
    navigator.modelContext.registerTool({
      name: 'makedie_get_gcode',
      description: 'Get generated Grbl_ESP32 G-code and stroke metrics for the active or target page.',
      inputSchema: { type: 'object', properties: { pageIndex: { type: 'number' } } },
      execute: async (args) => MakeDieWriteApi.getGcode(args?.pageIndex),
    });
  } catch {
    // WebMCP optional experimental browser API
  }
}

// ---- 初始化启动 ----
bindAriaTabsKeyboard();
syncControlsFromState();
loadBackgroundImage().then((url) => {
  if (url) applyBgDataUrl(url);
});
appendLog('sys', 'MakeDie Write (Grbl_ESP32) WYSIWYG 工作台已就绪（支持 USB 串口 / Wi-Fi / 蓝牙 BLE / PWA）。');
rebuildDocument({ resetPlayback: true });
