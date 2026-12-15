/**
 * 纸张尺寸、收据模板及自由文本框定义（单位：毫米 mm）。
 */

export const PAPER_SIZES = {
  A4: { label: 'A4 (210 × 297 mm)', width: 210, height: 297 },
  A5: { label: 'A5 (148 × 210 mm)', width: 148, height: 210 },
  B5: { label: 'B5 (176 × 250 mm)', width: 176, height: 250 },
  A3: { label: 'A3 (297 × 420 mm)', width: 297, height: 420 },
  RECEIPT_STD: { label: '三联收据 (190 × 93 mm)', width: 190, height: 93 },
  RECEIPT_WIDE: { label: '大号收据/支票 (210 × 100 mm)', width: 210, height: 100 },
  CUSTOM: { label: '自定义尺寸', width: 210, height: 297 },
};

export const TEMPLATE_TYPES = {
  freeform: {
    id: 'freeform',
    label: '收据 / 自由文本框 (PPT模式)',
  },
  note: {
    id: 'note',
    label: '横线笔记纸',
  },
  composition: {
    id: 'composition',
    label: '作文方格纸',
  },
  blank: {
    id: 'blank',
    label: '空白自由排版',
  },
  svg: {
    id: 'svg',
    label: 'SVG 矢量绘图',
  },
};

export function resolvePaperDimensions(layoutConfig) {
  const preset = PAPER_SIZES[layoutConfig.paperPreset] || PAPER_SIZES.A4;
  let width =
    layoutConfig.paperPreset === 'CUSTOM'
      ? Math.max(30, Number(layoutConfig.customWidthMm || 210))
      : preset.width;
  let height =
    layoutConfig.paperPreset === 'CUSTOM'
      ? Math.max(30, Number(layoutConfig.customHeightMm || 297))
      : preset.height;

  if (layoutConfig.paperPreset !== 'CUSTOM') {
    const isNativeLandscape = preset.width > preset.height;
    if (layoutConfig.landscape && !isNativeLandscape) {
      [width, height] = [height, width];
    } else if (!layoutConfig.landscape && isNativeLandscape) {
      [width, height] = [height, width];
    } else if (!layoutConfig.landscape && width > height) {
      [width, height] = [height, width];
    } else if (layoutConfig.landscape && width < height) {
      [width, height] = [height, width];
    }
  }
  return { widthMm: width, heightMm: height };
}

/**
 * 创建一个默认全页文本组件（支持自动分页）。
 */
export function createFullPageTextBox(text = '', options = {}) {
  const paperW = Number(options.paperWidthMm || 210);
  const paperH = Number(options.paperHeightMm || 297);
  return {
    id: 'el_fullpage',
    kind: 'text',
    name: '全页文本',
    text,
    xMm: 18,
    yMm: 24,
    widthMm: Math.max(40, paperW - 36),
    heightMm: Math.max(40, paperH - 48),
    fontId: 'auto',
    fontSizeMm: 6.2,
    charSpacingMm: 0.6,
    lineHeightMm: 9.0,
    offsetXMm: 0,
    offsetYMm: 0,
    skewDeg: 0,
    tpsStrength: null,
    align: 'left',
    wrap: true,
    firstLineIndent: true,
    layoutStyle: 'flow',
    compCellMm: 8,
    compRowGapMm: 2.9,
    compColGapMm: 0,
    autoPaginate: true,
    locked: false,
    visible: true,
  };
}

/**
 * 创建一个默认全页作文方格组件（支持自动分页）。
 */
export function createCompositionPageBox(text = '', options = {}) {
  const paperW = Number(options.paperWidthMm || 210);
  const paperH = Number(options.paperHeightMm || 297);
  return {
    id: 'el_composition',
    kind: 'text',
    name: '作文方格',
    text,
    xMm: 18,
    yMm: 22,
    widthMm: Math.max(40, paperW - 36),
    heightMm: Math.max(40, paperH - 45),
    fontId: 'auto',
    fontSizeMm: 6.2,
    charSpacingMm: 0.6,
    lineHeightMm: 10.9,
    offsetXMm: 0,
    offsetYMm: 0,
    skewDeg: 0,
    tpsStrength: null,
    align: 'left',
    wrap: true,
    firstLineIndent: true,
    layoutStyle: 'grid',
    compCellMm: 8,
    compRowGapMm: 2.9,
    compColGapMm: 0,
    autoPaginate: true,
    locked: false,
    visible: true,
  };
}

/**
 * 根据组件板类型生成一个可拖拽自由组件。
 */
export function createComponentTemplate(presetKind, xMm = 30, yMm = 30, extra = {}) {
  const uid = `el_${presetKind}_${Date.now().toString(36).slice(-4)}_${Math.random().toString(36).slice(2, 4)}`;
  const base = {
    id: uid,
    fontId: 'auto',
    offsetXMm: 0,
    offsetYMm: 0,
    skewDeg: 0,
    tpsStrength: null,
    firstLineIndent: false,
    layoutStyle: 'flow',
    autoPaginate: false,
    locked: false,
    visible: true,
  };

  if (presetKind === 'signature') {
    return {
      ...base,
      kind: 'signature',
      name: extra.name || '签字区',
      text: extra.signerName || '张三',
      xMm: Math.round(xMm * 10) / 10,
      yMm: Math.round(yMm * 10) / 10,
      widthMm: 64,
      heightMm: 18,
      fontSizeMm: 11,
      charSpacingMm: 0.9,
      lineHeightMm: 14,
      align: 'center',
      wrap: false,
    };
  }

  if (presetKind === 'multisign') {
    return {
      ...base,
      kind: 'multisign',
      name: extra.name || '多签名框',
      text: '',
      signerKeys: Array.isArray(extra.signerKeys)
        ? Array.from(new Set(extra.signerKeys.map((k) => String(k || '').trim()).filter(Boolean)))
        : ['张三', '李四', '王五', '赵六'],
      xMm: Math.round(xMm * 10) / 10,
      yMm: Math.round(yMm * 10) / 10,
      widthMm: 162,
      heightMm: 64,
      fontSizeMm: 10.5,
      charSpacingMm: 0.8,
      lineHeightMm: 20,
      itemGapMm: 12,
      scatterStrength: 1.0,
      jitterYMm: 3.5,
      jitterXMm: 3.0,
      sizeJitterPct: 15,
      gapJitterMm: 4.0,
      lineGapJitterMm: 3.0,
      randomSeed: 0,
      align: 'left',
      wrap: true,
    };
  }

  if (presetKind === 'rmb') {
    return {
      ...base,
      kind: 'text',
      subkind: 'rmb',
      name: '人民币大写',
      text: '壹仟贰佰捌拾元伍角整',
      rmbAmount: '1280.50',
      xMm: Math.round(xMm * 10) / 10,
      yMm: Math.round(yMm * 10) / 10,
      widthMm: 94,
      heightMm: 10,
      fontSizeMm: 4.8,
      charSpacingMm: 0.5,
      lineHeightMm: 7.5,
      align: 'left',
      wrap: false,
    };
  }

  if (presetKind === 'date') {
    return {
      ...base,
      kind: 'text',
      name: '日期',
      text: '2026-12-08',
      xMm: Math.round(xMm * 10) / 10,
      yMm: Math.round(yMm * 10) / 10,
      widthMm: 42,
      heightMm: 9,
      fontSizeMm: 4.8,
      charSpacingMm: 0.4,
      lineHeightMm: 7,
      align: 'center',
      wrap: false,
    };
  }

  if (presetKind === 'svg') {
    return {
      ...base,
      kind: 'svg',
      name: extra.name || 'SVG 矢量图',
      text: '',
      svgStrokes: extra.svgStrokes || [],
      xMm: Math.round(xMm * 10) / 10,
      yMm: Math.round(yMm * 10) / 10,
      widthMm: Number(extra.widthMm || 60),
      heightMm: Number(extra.heightMm || 60),
      fontSizeMm: 6,
      charSpacingMm: 0,
      lineHeightMm: 6,
      align: 'left',
      wrap: false,
    };
  }

  return {
    ...base,
    kind: 'text',
    name: extra.name || '文本框',
    text: extra.text || '双击直接编辑文本',
    xMm: Math.round(xMm * 10) / 10,
    yMm: Math.round(yMm * 10) / 10,
    widthMm: 72,
    heightMm: 16,
    fontSizeMm: 5.5,
    charSpacingMm: 0.5,
    lineHeightMm: 8,
    align: 'left',
    wrap: true,
  };
}

/**
 * 经典通用三联收据 (190 × 93 mm) 默认自由文本框模板。
 */
export function createReceiptDemoBoxes() {
  const mk = (overrides) => ({
    kind: 'text',
    fontId: 'auto',
    offsetXMm: 0,
    offsetYMm: 0,
    skewDeg: 0,
    tpsStrength: null,
    firstLineIndent: false,
    layoutStyle: 'flow',
    autoPaginate: false,
    locked: false,
    visible: true,
    ...overrides,
  });
  return [
    mk({ id: 'box_year', name: '年', text: '2026', xMm: 116, yMm: 15.5, widthMm: 18, heightMm: 8, fontSizeMm: 4.8, charSpacingMm: 0.4, lineHeightMm: 6.5, align: 'center', wrap: false }),
    mk({ id: 'box_month', name: '月', text: '12', xMm: 140, yMm: 15.5, widthMm: 12, heightMm: 8, fontSizeMm: 4.8, charSpacingMm: 0.4, lineHeightMm: 6.5, align: 'center', wrap: false }),
    mk({ id: 'box_day', name: '日', text: '08', xMm: 157, yMm: 15.5, widthMm: 12, heightMm: 8, fontSizeMm: 4.8, charSpacingMm: 0.4, lineHeightMm: 6.5, align: 'center', wrap: false }),
    mk({ id: 'box_payer', name: '交款单位', text: '星辰科技有限公司', xMm: 40, yMm: 26.5, widthMm: 130, heightMm: 9, fontSizeMm: 5.2, charSpacingMm: 0.6, lineHeightMm: 7.5, align: 'left', wrap: false }),
    mk({ id: 'box_reason', name: '收款事由', text: '软件技术服务费（第一期）', xMm: 40, yMm: 38.5, widthMm: 130, heightMm: 17, fontSizeMm: 5.0, charSpacingMm: 0.5, lineHeightMm: 7.5, align: 'left', wrap: true }),
    mk({ id: 'box_rmb_upper', subkind: 'rmb', rmbAmount: '1280.50', name: '人民币大写', text: '壹仟贰佰捌拾元伍角整', xMm: 46, yMm: 59.5, widthMm: 92, heightMm: 9, fontSizeMm: 4.8, charSpacingMm: 0.5, lineHeightMm: 7.5, align: 'left', wrap: false }),
    mk({ id: 'box_rmb_lower', name: '金额小写', text: '1280.50', xMm: 145, yMm: 59.5, widthMm: 35, heightMm: 9, fontSizeMm: 5.0, charSpacingMm: 0.4, lineHeightMm: 7.5, align: 'left', wrap: false }),
    mk({ id: 'box_payee', kind: 'signature', name: '收款人签名', text: '张明', xMm: 134, yMm: 75.5, widthMm: 40, heightMm: 10, fontSizeMm: 5.5, charSpacingMm: 0.8, lineHeightMm: 7.5, align: 'left', wrap: false }),
  ];
}

/**
 * 在 A4 纸张上生成多签名网格排版（每个签名组件默认 fontId: 'auto'，自动匹配签字人 KV 绑定字体）。
 */
export function createA4MultiSignDemoBoxes(namesList, options = {}) {
  const names =
    Array.isArray(namesList) && namesList.length > 0
      ? namesList.map((n) => String(n).trim()).filter(Boolean)
      : ['张三', '李四', '王五', '赵六', '钱七', '孙八', '周九', '吴十'];

  const paperW = Number(options.paperWidthMm || 210);
  const paperH = Number(options.paperHeightMm || 297);
  const cols = Math.max(1, Math.min(4, Number(options.cols || 2)));
  const fontSizeMm = Math.max(4, Math.min(28, Number(options.fontSizeMm || 11)));
  const marginX = 20;
  const marginTop = 26;
  const colGap = 12;
  const cellW = Math.max(30, Math.round(((paperW - marginX * 2 - colGap * (cols - 1)) / cols) * 10) / 10);
  const rows = Math.max(1, Math.ceil(names.length / cols));
  const availH = Math.max(40, paperH - marginTop - 20);
  const rowStep = Math.min(34, Math.max(fontSizeMm * 1.9, Math.floor((availH / rows) * 10) / 10));
  const boxH = Math.max(fontSizeMm * 1.45, Math.min(24, rowStep - 6));

  return names.map((name, idx) => {
    const r = Math.floor(idx / cols);
    const c = idx % cols;
    return {
      id: `sign_${idx + 1}_${Date.now().toString(36).slice(-3)}`,
      kind: 'signature',
      name: `签名 ${idx + 1}`,
      text: name,
      fontId: 'auto',
      xMm: Math.round((marginX + c * (cellW + colGap)) * 10) / 10,
      yMm: Math.round((marginTop + r * rowStep) * 10) / 10,
      widthMm: cellW,
      heightMm: Math.round(boxH * 10) / 10,
      fontSizeMm,
      charSpacingMm: Math.round(fontSizeMm * 0.08 * 10) / 10,
      lineHeightMm: Math.round(fontSizeMm * 1.35 * 10) / 10,
      offsetXMm: 0,
      offsetYMm: 0,
      skewDeg: 0,
      tpsStrength: null,
      firstLineIndent: false,
      layoutStyle: 'flow',
      autoPaginate: false,
      align: 'center',
      wrap: false,
      locked: false,
      visible: true,
    };
  });
}

/**
 * 将阿拉伯数字金额转换为人民币中文大写（如 1280.5 -> 壹仟贰佰捌拾元伍角整）。
 */
export function numberToChineseRmb(amount) {
  const num = Number(amount);
  if (!Number.isFinite(num) || num < 0) return '';
  if (num >= 1e12) return '金额过大';

  const CN_NUMS = ['零', '壹', '贰', '叁', '肆', '伍', '陆', '柒', '捌', '玖'];
  const CN_INT_RADICE = ['', '拾', '佰', '仟'];
  const CN_INT_UNITS = ['', '万', '亿'];
  const CN_DEC_UNITS = ['角', '分'];

  const fixed = num.toFixed(2);
  const [intStr, decStr] = fixed.split('.');

  let chineseStr = '';
  if (Number(intStr) > 0) {
    let zeroCount = 0;
    const len = intStr.length;
    for (let i = 0; i < len; i++) {
      const n = Number(intStr[i]);
      const p = len - i - 1;
      const q = Math.floor(p / 4);
      const r = p % 4;
      if (n === 0) {
        zeroCount++;
      } else {
        if (zeroCount > 0) {
          chineseStr += CN_NUMS[0];
        }
        zeroCount = 0;
        chineseStr += CN_NUMS[n] + CN_INT_RADICE[r];
      }
      if (r === 0 && zeroCount < 4) {
        chineseStr += CN_INT_UNITS[q];
      }
    }
    chineseStr += '元';
  }

  const jiao = Number(decStr[0]);
  const fen = Number(decStr[1]);
  if (jiao === 0 && fen === 0) {
    return chineseStr ? `${chineseStr}整` : '零元整';
  }
  if (!chineseStr && jiao === 0 && fen > 0) {
    return `${CN_NUMS[fen]}分`;
  }
  if (jiao > 0) {
    chineseStr += `${CN_NUMS[jiao]}${CN_DEC_UNITS[0]}`;
  } else if (chineseStr && fen > 0) {
    chineseStr += '零';
  }
  if (fen > 0) {
    chineseStr += `${CN_NUMS[fen]}${CN_DEC_UNITS[1]}`;
  } else {
    chineseStr += '整';
  }
  return chineseStr;
}

/**
 * 构建当前纸张用于画布渲染的底纹参考线几何信息（横线 / 方格 / 无底纹）。
 */
export function buildPageGuides(layoutConfig, widthMm, heightMm, elements = []) {
  const style = layoutConfig.pageGuideStyle || (layoutConfig.templateType === 'composition' ? 'composition' : layoutConfig.templateType === 'note' ? 'ruled' : 'none');
  const showGuides = layoutConfig.showGuides !== false && style !== 'none';

  if (!showGuides) {
    return { type: 'none', showGuides: false };
  }

  if (style === 'composition') {
    const gridEl = (elements || []).find((e) => e?.layoutStyle === 'grid' && e.visible !== false);
    const marginLeft = Number(gridEl?.xMm ?? layoutConfig.marginLeft ?? 18);
    const marginTop = Number(gridEl?.yMm ?? layoutConfig.marginTop ?? 22);
    const regionW = Number(gridEl?.widthMm ?? Math.max(40, widthMm - 36));
    const regionH = Number(gridEl?.heightMm ?? Math.max(40, heightMm - 45));
    const cellW = Math.max(4, Number(gridEl?.compCellMm ?? layoutConfig.compCellWidthMm ?? 8));
    const cellH = cellW;
    const rowGap = Math.max(0, Number(gridEl?.compRowGapMm ?? layoutConfig.compRowSpacingMm ?? 2.9));
    const colGap = Math.max(0, Number(gridEl?.compColGapMm ?? layoutConfig.compColSpacingMm ?? 0));
    const cols = Math.max(1, Math.floor((regionW + colGap) / (cellW + colGap)));
    const rows = Math.max(1, Math.floor((regionH + rowGap) / (cellH + rowGap)));

    return {
      type: 'composition',
      showGuides: true,
      rows,
      cols,
      cellW,
      cellH,
      rowGap,
      colGap,
      marginLeft,
      marginTop,
    };
  }

  const flowEl = (elements || []).find((e) => e?.autoPaginate && e.visible !== false);
  const marginLeft = Number(flowEl?.xMm ?? layoutConfig.marginLeft ?? 18);
  const marginRight = Math.max(2, widthMm - (marginLeft + Number(flowEl?.widthMm ?? widthMm - 36)));
  const marginTop = Number(flowEl?.yMm ?? layoutConfig.marginTop ?? 24);
  const marginBottom = Math.max(2, heightMm - (marginTop + Number(flowEl?.heightMm ?? heightMm - 48)));
  const lineHeight = Math.max(4, Number(flowEl?.lineHeightMm ?? layoutConfig.lineHeightMm ?? 9));

  const lines = [];
  const bottomLimit = heightMm - marginBottom;
  for (let y = marginTop + lineHeight; y <= bottomLimit + 0.1; y += lineHeight) {
    lines.push(y);
  }

  return {
    type: 'ruled',
    showGuides: true,
    marginTop,
    marginBottom,
    marginLeft,
    marginRight,
    lineHeight,
    ruledLinesY: lines,
  };
}
