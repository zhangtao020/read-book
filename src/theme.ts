import { Platform, type TextStyle, type ViewStyle } from 'react-native';

/**
 * 设计语言：纸面 · 墨色 · 编辑式。
 * 暖白纸张画布、实色纸面卡片 + 发丝细线、系统字体；
 * 界面只用中性纸墨色，唯一强调色是深琥珀（用于选中标记与链接）。
 */
export const colors = {
  // 纸面：暖白纸张与墨色文字，界面用色退到纸、墨、一条细分隔线
  canvas: '#F4F2ED',
  well: '#E9E6DF',
  hairline: '#D8D4CA',
  ink: '#1A1916',
  ink2: '#676259',
  ink3: '#A49E92',
  tint: '#8F5E17',
  tintSoft: 'rgba(180,121,31,0.13)',
  amberWash: '#F7F0E4',
  glow: '#E6D2A8',
  mist: '#DCE5EB',
  warm: '#F3EFE8',
  cream: '#FFFBF0',
  // 纸面卡片（保留旧命名避免大范围改动；不再是半透明磨砂）
  glass: '#FCFBF7',
  glassClear: '#FAF8F2',
  rim: 'rgba(26,25,22,0.08)',
  error: '#B0432D',
  success: '#3F6F51',
  backdrop: '#E3E3DF',
};

export type Palette = typeof colors;

/**
 * 深夜模式（暖夜 · 低对比）色板 — 对齐「水滴胶囊」经典版 / 常规界面。
 * 夜纸是带暖棕的墨色 #1E1A15（不是纯黑）；主墨 #D6CCB9 对夜纸 10.9:1（仍高于 WCAG AAA 7:1），
 * 次墨 6.6:1、弱墨 4.7:1；强调色保留灯下琥珀 #DBA653（7.9:1）。
 * 说明：cream 在经典版里是「深色/强调色块上的字与图标」，深夜模式反转为深墨 #1E1A15。
 */
export const nightColors: Palette = {
  canvas: '#1E1A15',
  well: '#352D22',
  hairline: '#40382C',
  ink: '#D6CCB9',
  ink2: '#A99E8B',
  ink3: '#8F8470',
  tint: '#DBA653',
  tintSoft: 'rgba(219,166,83,0.16)',
  amberWash: '#33291C',
  glow: '#3B3121',
  mist: '#2A3138',
  warm: '#262019',
  cream: '#1E1A15',
  glass: '#2A241C',
  glassClear: '#322B21',
  rim: 'rgba(214,204,185,0.10)',
  error: '#E27C64',
  success: '#86B494',
  backdrop: '#0F0D0A',
};

export const fonts = {
  sans: Platform.select({
    ios: 'System',
    android: 'sans-serif',
    web: '-apple-system, "SF Pro Text", "PingFang SC", system-ui, sans-serif',
    default: 'System',
  }) as string,
  /** 衬线字：书目刊头、书名、分区标题（编辑式书架新版使用） */
  serif: Platform.select({
    ios: 'Songti SC',
    android: 'serif',
    web: '"Songti SC", "STSong", "Noto Serif CJK SC", "Source Han Serif SC", "SimSun", serif',
    default: 'serif',
  }) as string,
};

/** 数字统一用等宽数字（tabular-nums） */
export const tabular: TextStyle = { fontVariant: ['tabular-nums'] };

/** 圆角分级：控件 10 / 卡片 16 / 面板 18 / 漂浮工具条与状态胶囊 999 */
export const radius = { ribbon: 6, control: 10, tile: 12, panel: 16, hero: 18, pill: 999 };

/** 纸面卡片不靠投影浮起来：只留极淡的中性投影（移动端列表层次） */
export const glassShadow: ViewStyle = {
  shadowColor: '#1A1916',
  shadowOpacity: 0.04,
  shadowRadius: 10,
  shadowOffset: { width: 0, height: 2 },
  elevation: 1,
};

/** 仅给真正悬浮在内容之上的工具条：小而淡的投影 */
export const floatingShadow: ViewStyle = {
  shadowColor: '#1A1916',
  shadowOpacity: 0.08,
  shadowRadius: 16,
  shadowOffset: { width: 0, height: 5 },
  elevation: 6,
};

export const MAX_WIDTH = 520;

/** 书架首页统一间距：模块之间 / 分区标题到内容 / 底部落款，旧版与编辑式新版共用 */
export const shelfSpace = {
  module: 16,
  moduleDesk: 28,
  head: 8,
  headDesk: 10,
  footer: 20,
  footerDesk: 28,
};

/** 书封配色：书封是内容本身，允许有自己的颜色；界面其余部分只用中性色 + 琥珀色 */
export const coverPalettes = {
  navy: { bg: '#2F3B46', fg: '#E9E1CE' },
  ochre: { bg: '#7C4B34', fg: '#F1E7D6' },
  pine: { bg: '#35473C', fg: '#E4E6D6' },
  clay: { bg: '#8D3F36', fg: '#F3E6D8' },
  stone: { bg: '#D9CDB2', fg: '#3A3227' },
  slate: { bg: '#4A5560', fg: '#E6E5DE' },
};

export type ReaderThemeName = 'paper' | 'sepia' | 'eye' | 'ink' | 'night';

export type ReaderTheme = {
  label: string;
  bg: string;
  ink: string;
  ink2: string;
  line: string;
  well: string;
  glass: string;
  rim: string;
  tint: string;
  /** 正文衬线字体（仅墨水屏主题使用，贴近电纸书阅读观感） */
  bodyFont?: string;
};

const serifBody = Platform.select({
  web: 'Georgia, "Songti SC", "Noto Serif CJK SC", "Source Han Serif SC", "STSong", "SimSun", "AR PL UMing CN", serif',
  ios: 'Songti SC',
  android: 'serif',
  default: 'serif',
}) as string;

export const readerThemes: Record<ReaderThemeName, ReaderTheme> = {
  paper: {
    label: '原纸',
    bg: '#F4F2ED',
    ink: '#1A1916',
    ink2: '#676259',
    line: 'rgba(26,25,22,0.10)',
    well: '#E9E6DF',
    glass: '#FCFBF7',
    rim: 'rgba(26,25,22,0.09)',
    tint: '#8F5E17',
  },
  sepia: {
    label: '米黄',
    bg: '#F3EFE8',
    ink: '#1F1B16',
    ink2: '#7A6E5E',
    line: 'rgba(31,27,22,0.10)',
    well: 'rgba(31,27,22,0.06)',
    glass: '#FBF7EF',
    rim: 'rgba(31,27,22,0.10)',
    tint: '#8F5E17',
  },
  /** 护眼：低饱和豆沙绿纸面（降蓝光、低对比刺眼感）；主题内强调色改为松绿，避免琥珀在绿底上发脏 */
  eye: {
    label: '护眼绿',
    bg: '#DDE7D6',
    ink: '#1E2A20',
    ink2: '#55655A',
    line: 'rgba(30,42,32,0.12)',
    well: 'rgba(30,42,32,0.07)',
    glass: '#F5F9F1',
    rim: 'rgba(30,42,32,0.10)',
    tint: '#4C7653',
  },
  /** 墨水屏：中性灰纸面 + 纯黑墨字，全程无彩色（R=G=B 灰阶），正文改用衬线字体，贴近 Kindle 电纸书 */
  ink: {
    label: '墨水屏',
    // 直接使用最终呈现在屏幕上的中性灰值，不依赖 Web 的亮度滤镜；原生端也能得到一致的不偏黄纸面
    bg: '#E9E9E9',
    ink: '#111111',
    ink2: '#5B5B5B',
    line: 'rgba(17,17,17,0.18)',
    well: 'rgba(17,17,17,0.07)',
    glass: '#F5F5F5',
    rim: 'rgba(17,17,17,0.13)',
    tint: '#2B2B2B',
    bodyFont: serifBody,
  },
  /** 深夜（暖夜 · 低对比）：夜纸 #1E1A15 + 暖墨 #D6CCB9（10.9:1），与全局深夜模式同一套纸墨 */
  night: {
    label: '深夜',
    bg: '#1E1A15',
    ink: '#D6CCB9',
    ink2: '#A99E8B',
    line: 'rgba(214,204,185,0.13)',
    well: '#352D22',
    glass: '#2A241C',
    rim: 'rgba(214,204,185,0.12)',
    tint: '#DBA653',
  },
};

/**
 * 深夜模式下的分主题配色：保持暖夜低对比，只让纸面与墨色随所选主题略有偏移，
 * 这样在深夜模式里切换「原纸 / 米黄 / 护眼绿」也能立刻看出变化，而不是一律同一套暖夜。
 */
export const nightReaderThemes: Record<'paper' | 'sepia' | 'eye', ReaderTheme> = {
  /** 原纸 → 暖夜（与全局深夜模式同纸墨） */
  paper: readerThemes.night,
  /** 米黄 → 偏棕的烛纸夜色，更暖更黄一点 */
  sepia: {
    label: '米黄',
    bg: '#211A12',
    ink: '#DECDB0',
    ink2: '#B09F84',
    line: 'rgba(222,205,176,0.13)',
    well: '#3A2E1F',
    glass: '#2D2318',
    rim: 'rgba(222,205,176,0.12)',
    tint: '#DBA653',
  },
  /** 护眼绿 → 墨绿夜色，降蓝光、昏暗中更柔 */
  eye: {
    label: '护眼绿',
    bg: '#161F19',
    ink: '#C6D4C1',
    ink2: '#95A794',
    line: 'rgba(198,212,193,0.13)',
    well: '#2A382E',
    glass: '#1F2A22',
    rim: 'rgba(198,212,193,0.12)',
    tint: '#A3BE93',
  },
};