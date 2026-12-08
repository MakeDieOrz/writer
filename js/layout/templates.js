/**
 * 纸张尺寸、收据模板及自由文本框定义（单位：毫米 mm，参考 ChiXie 3.0.414）。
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
    } else if (!layoutConfig.landscape && !isNativeLandscape && width > height) {
      [width, height] = [height, width];
    } else if (layoutConfig.landscape && isNativeLandscape && width < height) {
      [width, height] = [height, width];
    }
  }
  return { widthMm: width, heightMm: height };
}

/**
 * 经典通用三联收据 (190 × 93 mm) 默认自由文本框模板。
 */
export function createReceiptDemoBoxes() {
  return [
    {
      id: 'box_year',
      name: '年',
      text: '2026',
      xMm: 116,
      yMm: 15.5,
      widthMm: 18,
      heightMm: 8,
      fontSizeMm: 4.8,
      charSpacingMm: 0.4,
      lineHeightMm: 6.5,
      align: 'center',
      wrap: false,
      locked: false,
      visible: true,
    },
    {
      id: 'box_month',
      name: '月',
      text: '12',
      xMm: 140,
      yMm: 15.5,
      widthMm: 12,
      heightMm: 8,
      fontSizeMm: 4.8,
      charSpacingMm: 0.4,
      lineHeightMm: 6.5,
      align: 'center',
      wrap: false,
      locked: false,
      visible: true,
    },
    {
      id: 'box_day',
      name: '日',
      text: '08',
      xMm: 157,
      yMm: 15.5,
      widthMm: 12,
      heightMm: 8,
      fontSizeMm: 4.8,
      charSpacingMm: 0.4,
      lineHeightMm: 6.5,
      align: 'center',
      wrap: false,
      locked: false,
      visible: true,
    },
    {
      id: 'box_payer',
      name: '交款单位',
      text: '星辰科技有限公司',
      xMm: 40,
      yMm: 26.5,
      widthMm: 130,
      heightMm: 9,
      fontSizeMm: 5.2,
      charSpacingMm: 0.6,
      lineHeightMm: 7.5,
      align: 'left',
      wrap: false,
      locked: false,
      visible: true,
    },
    {
      id: 'box_reason',
      name: '收款事由',
      text: '软件技术服务费（第一期）',
      xMm: 40,
      yMm: 38.5,
      widthMm: 130,
      heightMm: 17,
      fontSizeMm: 5.0,
      charSpacingMm: 0.5,
      lineHeightMm: 7.5,
      align: 'left',
      wrap: true,
      locked: false,
      visible: true,
    },
    {
      id: 'box_rmb_upper',
      name: '人民币大写',
      text: '壹仟贰佰捌拾元伍角整',
      xMm: 46,
      yMm: 59.5,
      widthMm: 92,
      heightMm: 9,
      fontSizeMm: 4.8,
      charSpacingMm: 0.5,
      lineHeightMm: 7.5,
      align: 'left',
      wrap: false,
      locked: false,
      visible: true,
    },
    {
      id: 'box_rmb_lower',
      name: '金额小写',
      text: '1280.50',
      xMm: 145,
      yMm: 59.5,
      widthMm: 35,
      heightMm: 9,
      fontSizeMm: 5.0,
      charSpacingMm: 0.4,
      lineHeightMm: 7.5,
      align: 'left',
      wrap: false,
      locked: false,
      visible: true,
    },
    {
      id: 'box_payee',
      name: '收款人',
      text: '张明',
      xMm: 134,
      yMm: 75.5,
      widthMm: 40,
      heightMm: 9,
      fontSizeMm: 5.2,
      charSpacingMm: 0.8,
      lineHeightMm: 7.5,
      align: 'left',
      wrap: false,
      locked: false,
      visible: true,
    },
  ];
}

/**
 * 在 A4 纸张上生成多签名网格排版（每个签名框默认 fontId: 'auto'，自动匹配签字人 KV 绑定字体）。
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
 * 构建当前模板用于画布渲染的参考线几何信息。
 */
export function buildPageGuides(layoutConfig, widthMm, heightMm) {
  const tpl = layoutConfig.templateType || 'note';
  const showGuides = layoutConfig.showGuides !== false;

  if (tpl === 'freeform') {
    return {
      type: 'freeform',
      showGuides,
    };
  }

  if (tpl === 'composition') {
    const rows = Math.max(1, Number(layoutConfig.compRows || 20));
    const cols = Math.max(1, Number(layoutConfig.compCols || 20));
    const cellW = Math.max(3, Number(layoutConfig.compCellWidthMm || 8));
    const cellH = Math.max(3, Number(layoutConfig.compCellHeightMm || 8));
    const rowGap = Math.max(0, Number(layoutConfig.compRowSpacingMm ?? 2.9));
    const colGap = Math.max(0, Number(layoutConfig.compColSpacingMm ?? 0));
    const marginLeft = Math.max(0, Number(layoutConfig.marginLeft ?? 15));
    const marginTop = Math.max(0, Number(layoutConfig.marginTop ?? 20));

    return {
      type: 'composition',
      showGuides,
      rows,
      cols,
      cellW,
      cellH,
      rowGap,
      colGap,
      marginLeft,
      marginTop,
      regionW: cols * cellW + Math.max(0, cols - 1) * colGap,
      regionH: rows * cellH + Math.max(0, rows - 1) * rowGap,
    };
  }

  const marginTop = Math.max(2, Number(layoutConfig.marginTop ?? 25));
  const marginBottom = Math.max(2, Number(layoutConfig.marginBottom ?? 20));
  const marginLeft = Math.max(2, Number(layoutConfig.marginLeft ?? 18));
  const marginRight = Math.max(2, Number(layoutConfig.marginRight ?? 18));
  const lineHeight = Math.max(4, Number(layoutConfig.lineHeightMm ?? 9));

  const lines = [];
  if (tpl === 'note' && showGuides) {
    const bottomLimit = heightMm - marginBottom;
    for (let y = marginTop + lineHeight; y <= bottomLimit + 0.1; y += lineHeight) {
      lines.push(y);
    }
  }

  return {
    type: tpl,
    showGuides,
    marginTop,
    marginBottom,
    marginLeft,
    marginRight,
    lineHeight,
    ruledLinesY: lines,
  };
}
