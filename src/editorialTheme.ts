/**
 * 编辑式纸面（纸质书皮肤）色板。
 * 日间：暖白纸 + 朱砂印章；深夜：暖夜纸 #1E1A15 + 暖墨 #D6CCB9（正文 10.9:1）。
 * - seal：朱印实底（印章方块 / 实心强调底），配 onSeal 字色
 * - sealMark：印线（分区小方点 / 下划线 / 强调字 / 进度条），深夜提亮到 #D26A50（4.9:1）
 * - onInk：墨色实底上的字与图标（深夜为深墨 #1E1A15）
 * - paperSel：选中态抬起的纸面（皮肤卡选中底）
 * - rule：分区标题下的粗发丝线；press：行按压反馈底
 */
export const editorialColors = {
  paper: '#EFECE2',
  paperHi: '#F8F5EC',
  paper2: '#E6E1D3',
  paperSel: '#FBF8F0',
  ink: '#1B1A17',
  ink2: '#5F5A4F',
  ink3: '#8B8475',
  hair: '#D4CEBD',
  hairStrong: '#BEB6A3',
  seal: '#B23522',
  sealDeep: '#8B2617',
  sealMark: '#B23522',
  sealSoft: 'rgba(178,53,34,0.065)',
  onSeal: '#F8F5EC',
  onInk: '#F8F5EC',
  rule: 'rgba(27,26,23,0.72)',
  press: 'rgba(27,26,23,0.04)',
  shadow: 'rgba(27,26,23,0.38)',
};

export type EditorialPalette = typeof editorialColors;

/** 深夜模式 · 暖夜纸面（对齐配色方案 v3「暖夜」色板） */
export const nightEditorialColors: EditorialPalette = {
  paper: '#1E1A15',
  paperHi: '#2A241C',
  paper2: '#352D22',
  paperSel: '#332B21',
  ink: '#D6CCB9',
  ink2: '#A99E8B',
  ink3: '#8F8470',
  hair: '#40382C',
  hairStrong: '#52483A',
  seal: '#B23D29',
  sealDeep: '#E8846C',
  sealMark: '#D26A50',
  sealSoft: 'rgba(210,106,80,0.12)',
  onSeal: '#F4ECDB',
  onInk: '#1E1A15',
  rule: 'rgba(214,204,185,0.30)',
  press: 'rgba(214,204,185,0.06)',
  shadow: 'rgba(0,0,0,0.55)',
};