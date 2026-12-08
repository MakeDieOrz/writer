/**
 * 纸张尺寸与模板定义（单位：毫米 mm，参考 ChiXie 3.0.414 NoteTemplate / CompositionTemplate）。
 */

export const PAPER_SIZES = {
  A4: { label: 'A4 (210 × 297 mm)', width: 210, height: 297 },
  A5: { label: 'A5 (148 × 210 mm)', width: 148, height: 210 },
  B5: { label: 'B5 (176 × 250 mm)', width: 176, height: 250 },
  A3: { label: 'A3 (297 × 420 mm)', width: 297, height: 420 },
  CUSTOM: { label: '自定义尺寸', width: 210, height: 297 },
};

export const TEMPLATE_TYPES = {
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

  if (layoutConfig.landscape && width < height) {
    [width, height] = [height, width];
  } else if (!layoutConfig.landscape && width > height && layoutConfig.paperPreset !== 'CUSTOM') {
    [width, height] = [height, width];
  }
  return { widthMm: width, heightMm: height };
}

/**
 * 构建当前模板用于画布渲染的参考线几何信息。
 */
export function buildPageGuides(layoutConfig, widthMm, heightMm) {
  const tpl = layoutConfig.templateType || 'note';
  const showGuides = layoutConfig.showGuides !== false;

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
