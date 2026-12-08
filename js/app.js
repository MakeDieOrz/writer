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
import { FontLibrary } from './fonts/font-library.js';
import { parseSvgToStrokes } from './fonts/custom-font.js';
import { createA4MultiSignDemoBoxes, createReceiptDemoBoxes, numberToChineseRmb } from './layout/templates.js';
import { resolveBoxFontBinding, typesetDocument } from './layout/typesetter.js';
import { CanvasPreview } from './ui/canvas-preview.js';
import {
  DEFAULT_SIGNER_BINDINGS,
  DEVICE_PRESETS,
  applyDirectionPreset,
  clearBackgroundImage,
  exportReceiptTemplateJson,
  exportSignerBindingsJson,
  loadAppState,
  loadBackgroundImage,
  parseReceiptTemplateJson,
  parseSignerBindingsJson,
  saveAppState,
  saveBackgroundImage,
} from './ui/device-config.js';
import {
  Esp32DialogController,
  FirmwareDialogController,
  GcodeDialogController,
} from './ui/settings-dialog.js';
import { FontStudioDialog } from './ui/font-studio.js';
import { GlyphRecorderDialog } from './ui/glyph-recorder.js';

const state = loadAppState();
document.documentElement.dataset.theme = state.theme;

const controller = new GrblController();
const serialTransport = new WebSerialTransport();
const wifiTransport = new WifiEsp32Transport();
const simTransport = new SimulatorTransport();
const fontLibrary = new FontLibrary();
const fontEngine = new FontEngine(fontLibrary);

let pages = [];
let activePageIndex = 0;
let svgData = null;
let importedGcodePage = null;
let penIsDownTest = false;
let currentGcodeResult = { lines: [], text: '', stats: {} };

// 当前选中的自由文本框 ID & 背景底图 DataURL/Image 对象
let selectedBoxId = state.textBoxes?.[0]?.id || null;
let bgDataUrl = null;
let bgImageEl = null;

const $ = (id) => document.getElementById(id);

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

const preview = new CanvasPreview($('preview-canvas'), {
  onPlaybackUpdate: ({ playing, progress }) => {
    $('playback-slider').value = String(progress);
    $('play-preview-btn').textContent = playing ? '⏸ 暂停' : '▶ 回放';
  },
  onSelectBox: (boxId) => {
    selectedBoxId = boxId;
    renderTextboxList();
    syncSelectedBoxInspector();
  },
  onBoxTransform: (boxId, patch, commit) => {
    const box = state.textBoxes.find((b) => b.id === boxId);
    if (!box) return;
    Object.assign(box, patch);
    if (selectedBoxId === boxId) {
      syncSelectedBoxInspectorValuesOnly(box);
    }
    if (commit) {
      rebuildDocument();
    }
  },
  onEditBox: (boxId) => {
    selectedBoxId = boxId;
    renderTextboxList();
    syncSelectedBoxInspector();
    // 切换左侧到排版标签页并聚焦文本编辑框
    switchLeftTab('typeset');
    $('box-text')?.focus();
    $('box-text')?.select();
  },
  onDropImage: (file) => {
    loadBackgroundFile(file);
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
const gcodeDialog = new GcodeDialogController($('gcode-dialog'), showToast);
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
        });
      }
      refreshAllFontSelects();
      syncSelectedBoxInspector();
      rebuildDocument();
    },
    onSignatureDeleted: (name) => {
      const existing = state.signerBindings.find((b) => String(b.key || '').trim() === name);
      if (existing) {
        existing.useSignature = false;
      }
      refreshAllFontSelects();
      syncSelectedBoxInspector();
      rebuildDocument();
    },
  },
  showToast
);

const fontStudioDialog = new FontStudioDialog($('font-studio-dialog'), fontLibrary, {
  onToast: showToast,
  getDefaultFontId: () => state.layout.defaultFontId || 'medians:hanzi',
  getSelectedBox: () =>
    state.layout.templateType === 'freeform'
      ? (state.textBoxes || []).find((b) => b.id === selectedBoxId) || null
      : null,
  onSetDefaultFont: (fontId) => {
    state.layout.defaultFontId = fontId;
    refreshAllFontSelects();
    rebuildDocument();
    const f = fontLibrary.getFontById(fontId);
    showToast(`已将「${f?.name || fontId}」设为全局默认字体`, 'success');
  },
  onApplyToSelectedBox: (fontId) => {
    const box = (state.textBoxes || []).find((b) => b.id === selectedBoxId);
    if (!box) return;
    box.fontId = fontId;
    syncSelectedBoxInspector();
    rebuildDocument();
    const f = fontLibrary.getFontById(fontId);
    showToast(`已为「${box.name || '选中框'}」绑定字体：${f?.name || fontId}`, 'success');
  },
  onLibraryChanged: () => {
    refreshAllFontSelects();
    rebuildDocument();
  },
});

// ---- 字库下拉填充与签字人 KV 管理 ----
function populateFontSelectElement(sel, { includeAuto = false, includeSignatures = false } = {}) {
  if (!sel) return;
  const prev = sel.value;
  sel.innerHTML = '';

  if (includeAuto) {
    const opt = document.createElement('option');
    opt.value = 'auto';
    opt.textContent = '自动（按签字人 KV / 全局默认）';
    sel.appendChild(opt);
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

function refreshAllFontSelects() {
  populateFontSelectElement($('global-font-select'), { includeAuto: false, includeSignatures: false });
  $('global-font-select').value = state.layout.defaultFontId || 'medians:hanzi';

  populateFontSelectElement($('kv-add-font'), { includeAuto: false, includeSignatures: true });
  populateFontSelectElement($('box-font-id'), { includeAuto: true, includeSignatures: true });

  const defFont = fontLibrary.getFontById(state.layout.defaultFontId || 'medians:hanzi');
  $('val-default-font-name').textContent = defFont?.name || '规范汉字中线';

  const st = fontLibrary.getStats();
  const sigCnt = fontEngine.personalSignatures.size;
  $('font-pool-summary').textContent = `共 ${st.total} 款字体（本地 ${st.localCount} / GitHub ${st.githubCount}）· 已录连笔签名 ${sigCnt} 人`;

  renderSignerKvList();
}

function renderSignerKvList() {
  const listEl = $('signer-kv-list');
  if (!listEl) return;
  listEl.innerHTML = '';

  const bindings = state.signerBindings || [];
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
      syncSelectedBoxInspector();
      scheduleRebuild(120);
    });

    const fontSel = document.createElement('select');
    fontSel.className = 'kv-font-select';
    populateFontSelectElement(fontSel, { includeAuto: false, includeSignatures: true });
    const ruleVal = rule.useSignature && fontEngine.hasSignature(rule.key)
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
      syncSelectedBoxInspector();
      rebuildDocument();
    });

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'btn btn-xs btn-danger';
    delBtn.textContent = '×';
    delBtn.title = '删除绑定';
    delBtn.addEventListener('click', () => {
      state.signerBindings = state.signerBindings.filter((b) => b.id !== rule.id);
      renderSignerKvList();
      syncSelectedBoxInspector();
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
      sigBtn
    );

    card.append(top, params);
    listEl.appendChild(card);
  }
}

function updatePersonalGlyphCount() {
  $('personal-glyph-count').textContent = String(fontEngine.personalGlyphs.size);
}

// ---- 同步控件与 state ----
function syncControlsFromState() {
  const d = state.device;
  const l = state.layout;
  const bg = state.background;

  $('theme-toggle-btn').textContent = state.theme === 'dark' ? '☀️' : '🌙';
  $('transport-mode').value = d.transportMode || 'serial';
  $('baud-rate').value = String(d.baudRate || 115200);
  $('wifi-host').value = d.wifiHost || '192.168.1.100';
  $('wifi-ws-port').value = String(d.wifiWsPort || 81);
  updateTransportOptionVisibility();

  $('text-input').value = state.text;
  refreshAllFontSelects();
  $('use-personal-glyphs').checked = l.usePersonalGlyphs !== false;
  updatePersonalGlyphCount();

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

  $('bg-visible').checked = bg.visible !== false;
  $('bg-opacity').value = String(bg.opacity ?? 0.55);
  $('val-bg-opacity').textContent = `${Math.round((bg.opacity ?? 0.55) * 100)}%`;
  $('bg-fit-mode').value = bg.fitMode || 'stretch';
  $('bg-scale').value = String(bg.scale ?? 1.0);
  $('bg-offset-x').value = String(bg.offsetXMm ?? 0);
  $('bg-offset-y').value = String(bg.offsetYMm ?? 0);

  $('stroke-smooth').checked = l.strokeSmooth !== false;
  $('tps-strength').value = String(l.tpsStrength ?? 0.35);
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

  renderTextboxList();
  syncSelectedBoxInspector();
}

function updateTransportOptionVisibility() {
  const mode = $('transport-mode').value;
  $('serial-opts').classList.toggle('hidden', mode !== 'serial');
  $('wifi-opts').classList.toggle('hidden', mode !== 'wifi');
}

function switchLeftTab(targetTab) {
  document.querySelectorAll('[data-left-tab]').forEach((b) =>
    b.classList.toggle('active', b.dataset.leftTab === targetTab)
  );
  document.querySelectorAll('[data-left-panel]').forEach((p) =>
    p.classList.toggle('hidden', p.dataset.leftPanel !== targetTab)
  );
}

function updateTemplateFieldVisibility() {
  const tpl = $('template-type').value;
  const preset = $('paper-preset').value;
  const isFree = tpl === 'freeform';
  const isReceiptPaper = preset === 'RECEIPT_STD' || preset === 'RECEIPT_WIDE';
  $('freeform-panel').classList.toggle('hidden', !isFree);
  $('text-editor-card').classList.toggle('hidden', isFree);
  $('flow-layout-fields').classList.toggle(
    'hidden',
    isFree || tpl === 'composition' || tpl === 'svg'
  );
  $('indent-check-wrap').classList.toggle('hidden', isFree || tpl === 'svg');
  $('comp-layout-fields').classList.toggle('hidden', tpl !== 'composition');
  $('svg-layout-fields').classList.toggle('hidden', tpl !== 'svg');
  $('custom-paper-row').classList.toggle('hidden', preset !== 'CUSTOM');

  const receiptBtn = $('quick-receipt-btn');
  const multiBtn = $('quick-multisign-btn');
  const noteBtn = $('quick-note-btn');
  const receiptActive = isFree && isReceiptPaper;
  const multiActive = isFree && !isReceiptPaper;
  const noteActive = !isFree && tpl !== 'svg';

  if (receiptBtn) {
    receiptBtn.className = `btn btn-xs ${receiptActive ? 'btn-primary is-active' : 'btn-ghost'}`;
    receiptBtn.textContent = receiptActive ? '✓ 收据模式' : '🧾 三联收据';
  }
  if (multiBtn) {
    multiBtn.className = `btn btn-xs ${multiActive ? 'btn-primary is-active' : 'btn-ghost'}`;
    multiBtn.textContent = multiActive ? '✓ A4多签名' : '✍️ A4多签名';
  }
  if (noteBtn) {
    noteBtn.className = `btn btn-xs ${noteActive ? 'btn-primary is-active' : 'btn-ghost'}`;
    noteBtn.textContent = noteActive ? '✓ 长文本' : '📝 长文本';
  }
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

// ---- 自由文本框列表 & 属性面板 ----
function renderTextboxList() {
  const listEl = $('textbox-list');
  if (!listEl) return;
  listEl.innerHTML = '';

  for (const box of state.textBoxes || []) {
    const row = document.createElement('div');
    row.className = `tb-row${box.id === selectedBoxId ? ' active' : ''}`;

    const label = document.createElement('span');
    label.className = 'tb-label';
    label.textContent = `${box.locked ? '🔒' : ''}${box.name || '字段'}`;
    label.title = `${box.name} (${box.xMm}, ${box.yMm})`;

    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'tb-inline-input';
    input.value = box.text || '';
    input.placeholder = '输入内容...';
    input.addEventListener('focus', () => {
      if (selectedBoxId !== box.id) {
        selectedBoxId = box.id;
        preview.setSelectedBoxId(box.id);
        syncSelectedBoxInspector();
        Array.from(listEl.children).forEach((el, idx) => {
          el.classList.toggle('active', state.textBoxes[idx]?.id === box.id);
        });
      }
    });
    input.addEventListener('input', () => {
      box.text = input.value;
      if (selectedBoxId === box.id) {
        $('box-text').value = box.text;
      }
      scheduleRebuild();
    });

    const lockBtn = document.createElement('button');
    lockBtn.type = 'button';
    lockBtn.className = 'btn btn-xs btn-ghost';
    lockBtn.textContent = box.locked ? '🔒' : '🔓';
    lockBtn.title = box.locked ? '解锁位置' : '锁定位置';
    lockBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      box.locked = !box.locked;
      renderTextboxList();
      syncSelectedBoxInspector();
      rebuildDocument();
    });

    row.addEventListener('click', () => {
      selectedBoxId = box.id;
      preview.setSelectedBoxId(box.id);
      renderTextboxList();
      syncSelectedBoxInspector();
    });

    row.append(label, input, lockBtn);
    listEl.appendChild(row);
  }
}

function syncSelectedBoxInspector() {
  const inspector = $('textbox-inspector');
  const box = (state.textBoxes || []).find((b) => b.id === selectedBoxId);
  if (!box) {
    inspector.classList.add('hidden');
    return;
  }
  inspector.classList.remove('hidden');
  $('box-name').value = box.name || '';
  $('box-text').value = box.text || '';
  $('box-align').value = box.align || 'left';

  const boxFontSel = $('box-font-id');
  if (boxFontSel) {
    const val = box.fontId || 'auto';
    boxFontSel.value = Array.from(boxFontSel.options).some((o) => o.value === val) ? val : 'auto';
  }
  updateBoxResolvedHint(box);

  syncSelectedBoxInspectorValuesOnly(box);
  $('box-fontsize').value = String(box.fontSizeMm ?? 5);
  $('box-spacing').value = String(box.charSpacingMm ?? 0.5);
  $('box-lineheight').value = String(box.lineHeightMm ?? 7);
  $('box-wrap').checked = box.wrap !== false;
  $('box-locked').checked = Boolean(box.locked);
  $('box-visible').checked = box.visible !== false;
}

function updateBoxResolvedHint(box) {
  const hintEl = $('box-resolved-font-hint');
  if (!hintEl || !box) return;
  const resolved = resolveBoxFontBinding(box, state.layout, state.signerBindings, fontEngine);
  const srcText =
    resolved.source === 'box'
      ? '框独立绑定'
      : resolved.source === 'kv'
        ? '命中签字人 KV'
        : resolved.source === 'signature'
          ? '命中连笔签名库'
          : '跟随全局默认';
  hintEl.textContent = `当前生效：${resolved.label}（${srcText}）`;
}

function syncSelectedBoxInspectorValuesOnly(box) {
  $('box-x').value = String(box.xMm);
  $('box-y').value = String(box.yMm);
  $('box-w').value = String(box.widthMm);
  $('box-h').value = String(box.heightMm);
}

// ---- 背景底图加载 ----
function applyBgDataUrl(dataUrl) {
  bgDataUrl = dataUrl;
  if (!dataUrl) {
    bgImageEl = null;
    preview.setBackgroundImage(null, state.background);
    return;
  }
  const img = new Image();
  img.onload = () => {
    bgImageEl = img;
    preview.setBackgroundImage(img, state.background);
  };
  img.src = dataUrl;
}

function loadBackgroundFile(file) {
  const reader = new FileReader();
  reader.onload = async () => {
    const dataUrl = String(reader.result || '');
    state.background.visible = true;
    $('bg-visible').checked = true;
    applyBgDataUrl(dataUrl);
    await saveBackgroundImage(dataUrl);
    saveAppState(state);
    showToast('已加载页面背景底图并保存到本地缓存', 'success');
  };
  reader.readAsDataURL(file);
}

// ---- 排版与画布更新 ----
let typesetSeq = 0;
let rebuildTimer = null;

function scheduleRebuild(delay = 140) {
  clearTimeout(rebuildTimer);
  rebuildTimer = setTimeout(() => rebuildDocument(), delay);
}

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

  const renderCurrentPages = (resetPb) => {
    pages = typesetDocument({
      text: state.text,
      textBoxes: state.textBoxes,
      svgData,
      layoutConfig: state.layout,
      signerBindings: state.signerBindings,
      fontEngine,
    });

    if (activePageIndex >= pages.length) {
      activePageIndex = Math.max(0, pages.length - 1);
    }
    renderPageTabs();
    showActivePage({ resetPlayback: resetPb });
  };

  // 先立即排版并渲染，避免在线笔画或远程字体加载慢时切换模式或预览卡顿
  renderCurrentPages(resetPlayback);

  const tpl = state.layout.templateType;
  if (tpl !== 'svg') {
    const statusEl = $('font-load-status');
    const jobs = [];
    if (tpl === 'freeform') {
      for (const box of state.textBoxes || []) {
        if (!box || box.visible === false || !box.text?.trim()) continue;
        const binding = resolveBoxFontBinding(box, state.layout, state.signerBindings, fontEngine);
        if (binding.type === 'font') {
          jobs.push({
            text: box.text,
            config: { ...state.layout, fontId: binding.fontId },
          });
        }
      }
    } else {
      jobs.push({ text: state.text, config: state.layout });
    }

    try {
      await fontEngine.prepareJobs(jobs, (done, total) => {
        if (seq !== typesetSeq) return;
        statusEl.textContent = `正在下载汉字笔画数据: ${done}/${total}`;
      });
      if (seq !== typesetSeq) return;
      const defFont = fontLibrary.getFontById(state.layout.defaultFontId || 'medians:hanzi');
      statusEl.textContent = `字体已就绪：${defFont?.name || '规范汉字中线'}`;
      renderCurrentPages(false);
    } catch {
      if (seq !== typesetSeq) return;
      statusEl.textContent = '部分在线字体受限，已自动回退离线骨架';
    }
  }
}

function renderPageTabs() {
  const wrap = $('page-tabs');
  wrap.innerHTML = '';
  pages.forEach((p, idx) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `page-tab${idx === activePageIndex ? ' active' : ''}`;
    btn.textContent = importedGcodePage
      ? '外部 G-code'
      : state.layout.templateType === 'freeform'
        ? '自由套打页'
        : `第 ${idx + 1} 页`;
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
  preview.selectedBoxId = selectedBoxId;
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
    switchLeftTab(btn.dataset.leftTab);
  });
});

function enterFreeformMode({ applyReceiptPaper = false, preset = null, showNotice = false } = {}) {
  importedGcodePage = null;
  switchLeftTab('typeset');
  state.layout.templateType = 'freeform';
  $('template-type').value = 'freeform';

  if (preset === 'multisign') {
    state.layout.paperPreset = 'A4';
    state.layout.landscape = false;
    $('paper-preset').value = 'A4';
    $('paper-landscape').checked = false;
    if (!Array.isArray(state.textBoxes) || state.textBoxes.length === 0 || state.textBoxes[0]?.id?.startsWith('box_')) {
      state.textBoxes = createA4MultiSignDemoBoxes();
    }
  } else if (applyReceiptPaper || preset === 'receipt') {
    state.layout.paperPreset = 'RECEIPT_STD';
    state.layout.landscape = true;
    $('paper-preset').value = 'RECEIPT_STD';
    $('paper-landscape').checked = true;
    if (!Array.isArray(state.textBoxes) || state.textBoxes.length === 0 || state.textBoxes[0]?.id?.startsWith('sign_')) {
      state.textBoxes = createReceiptDemoBoxes();
    }
  } else if (!Array.isArray(state.textBoxes) || state.textBoxes.length === 0) {
    state.textBoxes = createReceiptDemoBoxes();
  }

  if (!state.textBoxes.some((b) => b.id === selectedBoxId)) {
    selectedBoxId = state.textBoxes[0]?.id || null;
  }
  updateTemplateFieldVisibility();
  renderTextboxList();
  syncSelectedBoxInspector();
  preview._needsInitialFit = true;
  rebuildDocument({ resetPlayback: true });
  if (showNotice) {
    showToast(
      preset === 'multisign'
        ? '已切换为 A4 多签名 KV 混排模式 (210 × 297 mm)'
        : '已切换为三联收据自由套打模式 (190 × 93 mm)',
      'success'
    );
  }
}

$('quick-receipt-btn').addEventListener('click', () => {
  enterFreeformMode({ applyReceiptPaper: true, preset: 'receipt', showNotice: true });
});

$('quick-multisign-btn').addEventListener('click', () => {
  enterFreeformMode({ preset: 'multisign', showNotice: true });
});

$('quick-note-btn').addEventListener('click', () => {
  importedGcodePage = null;
  state.layout.templateType = 'note';
  state.layout.paperPreset = 'A4';
  state.layout.landscape = false;
  $('template-type').value = 'note';
  $('paper-preset').value = 'A4';
  $('paper-landscape').checked = false;
  updateTemplateFieldVisibility();
  preview._needsInitialFit = true;
  rebuildDocument({ resetPlayback: true });
  showToast('已切换为 A4 长文本手写模式', 'info');
});

$('go-kv-tab-btn').addEventListener('click', () => switchLeftTab('fonts'));
$('open-font-studio-shortcut-btn').addEventListener('click', () => fontStudioDialog.open('all'));
$('open-font-studio-btn').addEventListener('click', () => fontStudioDialog.open('all'));

$('text-input').addEventListener('input', (e) => {
  state.text = e.target.value;
  importedGcodePage = null;
  scheduleRebuild(180);
});

const bindLayoutInput = (id, key, parser = (v) => v, onAfter) => {
  const el = $(id);
  const evt = el.tagName === 'SELECT' || el.type === 'checkbox' ? 'change' : 'input';
  el.addEventListener(evt, (e) => {
    const val = e.target.type === 'checkbox' ? e.target.checked : parser(e.target.value);
    state.layout[key] = val;
    const handled = onAfter?.(val);
    if (handled !== false) {
      rebuildDocument();
    }
  });
};

bindLayoutInput('global-font-select', 'defaultFontId', String, (val) => {
  const f = fontLibrary.getFontById(val);
  $('val-default-font-name').textContent = f?.name || val;
  syncSelectedBoxInspector();
});
bindLayoutInput('use-personal-glyphs', 'usePersonalGlyphs', Boolean);
bindLayoutInput('template-type', 'templateType', String, (val) => {
  if (val === 'freeform') {
    enterFreeformMode({ applyReceiptPaper: false, showNotice: false });
    return false;
  }
  updateTemplateFieldVisibility();
  preview._needsInitialFit = true;
});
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

// ---- 自由文本框按钮与属性绑定 ----
$('add-box-btn').addEventListener('click', () => {
  const id = `box_${Date.now().toString(36)}`;
  const newBox = {
    id,
    name: `文本框 ${(state.textBoxes?.length || 0) + 1}`,
    text: '新字段内容',
    xMm: 25,
    yMm: 25,
    widthMm: 60,
    heightMm: 10,
    fontSizeMm: 5.0,
    charSpacingMm: 0.5,
    lineHeightMm: 7.5,
    align: 'left',
    wrap: true,
    locked: false,
    visible: true,
  };
  state.textBoxes = [...(state.textBoxes || []), newBox];
  selectedBoxId = id;
  renderTextboxList();
  syncSelectedBoxInspector();
  rebuildDocument();
});

$('demo-receipt-btn').addEventListener('click', () => {
  state.textBoxes = createReceiptDemoBoxes();
  state.layout.paperPreset = 'RECEIPT_STD';
  state.layout.landscape = true;
  selectedBoxId = state.textBoxes[0].id;
  $('paper-preset').value = 'RECEIPT_STD';
  $('paper-landscape').checked = true;
  renderTextboxList();
  syncSelectedBoxInspector();
  preview._needsInitialFit = true;
  rebuildDocument({ resetPlayback: true });
  showToast('已重置为经典三联收据字段布局', 'info');
});

$('lock-all-boxes-btn').addEventListener('click', () => {
  const anyUnlocked = (state.textBoxes || []).some((b) => !b.locked);
  for (const b of state.textBoxes || []) {
    b.locked = anyUnlocked;
  }
  $('lock-all-boxes-btn').textContent = anyUnlocked ? '解锁全部' : '锁定全部';
  renderTextboxList();
  syncSelectedBoxInspector();
  rebuildDocument();
});

$('export-tpl-btn').addEventListener('click', () => {
  const json = exportReceiptTemplateJson(state, bgDataUrl);
  const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'receipt_template.json';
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
    state.textBoxes = data.textBoxes;
    state.layout.templateType = 'freeform';
    if (data.paperPreset) state.layout.paperPreset = data.paperPreset;
    if (data.customWidthMm) state.layout.customWidthMm = data.customWidthMm;
    if (data.customHeightMm) state.layout.customHeightMm = data.customHeightMm;
    if (typeof data.landscape === 'boolean') state.layout.landscape = data.landscape;
    if (data.background) state.background = { ...state.background, ...data.background };
    if (data.backgroundImageDataUrl) {
      applyBgDataUrl(data.backgroundImageDataUrl);
      await saveBackgroundImage(data.backgroundImageDataUrl);
    }
    selectedBoxId = state.textBoxes[0]?.id || null;
    syncControlsFromState();
    preview._needsInitialFit = true;
    await rebuildDocument({ resetPlayback: true });
    showToast(`已导入收据模板（${state.textBoxes.length} 个文本框）`, 'success');
  } catch (err) {
    showToast(`模板导入失败：${err.message}`, 'error');
  }
});

$('rmb-convert-btn').addEventListener('click', () => {
  const val = $('rmb-input').value;
  if (!val) return showToast('请输入小写金额数字', 'warning');
  const upper = numberToChineseRmb(val);
  if (!upper) return showToast('金额格式无效', 'warning');

  const boxes = state.textBoxes || [];
  const upperBox =
    boxes.find((b) => (b.name || '').includes('大写')) ||
    boxes.find((b) => b.id === selectedBoxId);
  const lowerBox = boxes.find((b) => (b.name || '').includes('小写'));

  if (upperBox) upperBox.text = upper;
  if (lowerBox && Number.isFinite(Number(val))) {
    lowerBox.text = Number(val).toFixed(2);
  }
  renderTextboxList();
  syncSelectedBoxInspector();
  rebuildDocument();
  showToast(`已填入大写：${upper}`, 'success');
});

const bindBoxInput = (id, key, parser = (v) => v, onAfter) => {
  const el = $(id);
  const evt = el.tagName === 'SELECT' || el.type === 'checkbox' ? 'change' : 'input';
  el.addEventListener(evt, (e) => {
    const box = (state.textBoxes || []).find((b) => b.id === selectedBoxId);
    if (!box) return;
    box[key] = e.target.type === 'checkbox' ? e.target.checked : parser(e.target.value);
    onAfter?.(box);
    scheduleRebuild(100);
  });
};

bindBoxInput('box-name', 'name', String, () => renderTextboxList());
bindBoxInput('box-text', 'text', String, (box) => {
  renderTextboxList();
  updateBoxResolvedHint(box);
});
bindBoxInput('box-font-id', 'fontId', String, (box) => {
  updateBoxResolvedHint(box);
});
bindBoxInput('box-align', 'align', String);
bindBoxInput('box-x', 'xMm', Number);
bindBoxInput('box-y', 'yMm', Number);
bindBoxInput('box-w', 'widthMm', (v) => Math.max(6, Number(v)));
bindBoxInput('box-h', 'heightMm', (v) => Math.max(4, Number(v)));
bindBoxInput('box-fontsize', 'fontSizeMm', (v) => Math.max(2, Number(v)));
bindBoxInput('box-spacing', 'charSpacingMm', Number);
bindBoxInput('box-lineheight', 'lineHeightMm', (v) => Math.max(3, Number(v)));
bindBoxInput('box-wrap', 'wrap', Boolean);
bindBoxInput('box-locked', 'locked', Boolean, () => renderTextboxList());
bindBoxInput('box-visible', 'visible', Boolean);

$('box-delete-btn').addEventListener('click', () => {
  if (!selectedBoxId) return;
  state.textBoxes = (state.textBoxes || []).filter((b) => b.id !== selectedBoxId);
  selectedBoxId = state.textBoxes[0]?.id || null;
  renderTextboxList();
  syncSelectedBoxInspector();
  rebuildDocument();
});

// ---- 页面背景底图绑定 ----
$('import-bg-input').addEventListener('change', (e) => {
  const file = e.target.files?.[0];
  e.target.value = '';
  if (file) loadBackgroundFile(file);
});

$('bg-clear-btn').addEventListener('click', async () => {
  applyBgDataUrl(null);
  await clearBackgroundImage();
  saveAppState(state);
  showToast('已清除页面背景底图', 'info');
});

const bindBgInput = (id, key, parser = (v) => v, onAfter) => {
  const el = $(id);
  const evt = el.tagName === 'SELECT' || el.type === 'checkbox' ? 'change' : 'input';
  el.addEventListener(evt, (e) => {
    state.background[key] = e.target.type === 'checkbox' ? e.target.checked : parser(e.target.value);
    onAfter?.(state.background[key]);
    preview.setBackgroundImage(bgImageEl, state.background);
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

// ---- 导入 SVG / 外部 G-code / 自定义 JSON 字体 ----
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

// ---- 签字人 KV 映射与批量 A4 多签名绑定 ----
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
    });
  }
  $('kv-add-key').value = '';
  renderSignerKvList();
  syncSelectedBoxInspector();
  rebuildDocument();
  showToast(`已绑定签字人「${key}」`, 'success');
});

$('demo-kv-btn').addEventListener('click', () => {
  state.signerBindings = DEFAULT_SIGNER_BINDINGS.map((b) => ({ ...b }));
  renderSignerKvList();
  syncSelectedBoxInspector();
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
    state.signerBindings = data.signerBindings.map((b) => ({ ...b }));
    const sigCnt = data.signatures ? fontEngine.importSignaturesObj(data.signatures) : 0;
    refreshAllFontSelects();
    syncSelectedBoxInspector();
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
        });
      }
    }
  }

  state.textBoxes = createA4MultiSignDemoBoxes(rawNames, { cols, fontSizeMm });
  selectedBoxId = state.textBoxes[0]?.id || null;
  renderSignerKvList();
  enterFreeformMode({ preset: 'multisign', showNotice: false });
  showToast(`已生成 A4 多签名排版：共 ${rawNames.length} 人`, 'success');
});

// ---- 机器参数绑定 ----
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

// ---- 画布工具与键盘微调 ----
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

  // 自由文本框模式下方向键微调选中框位置
  if (
    state.layout.templateType === 'freeform' &&
    selectedBoxId &&
    ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)
  ) {
    const box = (state.textBoxes || []).find((b) => b.id === selectedBoxId);
    if (box && !box.locked) {
      e.preventDefault();
      const step = e.altKey ? 0.1 : e.shiftKey ? 2 : 0.5;
      if (e.key === 'ArrowLeft') box.xMm = Math.round((box.xMm - step) * 10) / 10;
      if (e.key === 'ArrowRight') box.xMm = Math.round((box.xMm + step) * 10) / 10;
      if (e.key === 'ArrowUp') box.yMm = Math.round((box.yMm - step) * 10) / 10;
      if (e.key === 'ArrowDown') box.yMm = Math.round((box.yMm + step) * 10) / 10;
      syncSelectedBoxInspectorValuesOnly(box);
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
$('open-recorder-btn').addEventListener('click', () => {
  const box = (state.textBoxes || []).find((b) => b.id === selectedBoxId);
  if (state.layout.templateType === 'freeform' && box?.text?.trim()) {
    recorderDialog.openSignature(box.text.trim());
  } else {
    recorderDialog.openSignature('张三');
  }
});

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
loadBackgroundImage().then((url) => {
  if (url) applyBgDataUrl(url);
});
appendLog('sys', 'Grbl_ESP32 Web Writer 已启动（支持多签名 KV 字库、本地目录/GitHub 字体、收据自由套打与底图对齐）。');
rebuildDocument({ resetPlayback: true });
