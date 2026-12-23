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
    // 全局墨水屏模式还会经过一层轻微灰阶/亮度滤镜，这里保留稍亮的纸面，最终呈现在 #E9E8E4 左右并叠上颗粒
    bg: '#F4F3EF',
    ink: '#111110',
    ink2: '#5C5B58',
    line: 'rgba(17,17,16,0.18)',
    well: 'rgba(17,17,16,0.07)',
    glass: '#FCFBF8',
    rim: 'rgba(17,17,16,0.13)',
    tint: '#2B2B29',
    bodyFont: serifBody,
  },
  night: {
    label: '夜间',
    bg: '#0B0B0D',
    ink: '#F5F5F7',
    ink2: '#98989F',
    line: 'rgba(245,245,247,0.12)',
    well: '#2A2A2E',
    glass: '#1C1C1F',
    rim: 'rgba(245,245,247,0.12)',
    tint: '#E9B45C',
  },
};