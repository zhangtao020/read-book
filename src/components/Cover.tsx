import React, { useState } from 'react';
import { Platform, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import Svg, { Line, Path, Rect } from 'react-native-svg';
import type { Book } from '../types';
import { toInkGray, useInkMode } from '../ink';

type Size = 'xs' | 'sm' | 'md' | 'lg';

/** 未测量到实际宽度时的兜底（父级尺寸通常会在首帧布局后由 onLayout 校准） */
const FALLBACK_W: Record<Size, number> = { xs: 42, sm: 94, md: 132, lg: 168 };
const COVER_RADIUS = 8;
const COVER_RATIO = 4.3 / 3;

/** 书封字体：宋体/衬线，和界面无衬线体拉开层次 */
const SERIF = Platform.select({
  ios: 'Songti SC',
  android: 'serif',
  web: '"Songti SC", "STSong", "Noto Serif CJK SC", "Source Han Serif SC", "SimSun", serif',
  default: 'serif',
}) as string;

/** 16 种布面书衣配色：低饱和、纸面编辑风格，避免高饱和渐变 */
const PALETTES: { bg: string; fg: string; accent: string }[] = [
  { bg: '#2F4038', fg: '#EFE7D5', accent: '#C9A15B' }, // 松绿
  { bg: '#26384A', fg: '#ECE7D8', accent: '#D3AC6B' }, // 藏青
  { bg: '#8A5237', fg: '#F6EDDB', accent: '#E4C48A' }, // 赭石
  { bg: '#8B3A33', fg: '#F5E9DA', accent: '#E7C88F' }, // 朱砂
  { bg: '#4B5864', fg: '#ECEBE4', accent: '#E2C28A' }, // 黛灰
  { bg: '#59654A', fg: '#F0EDDC', accent: '#DCC486' }, // 苔绿
  { bg: '#334468', fg: '#ECE8DB', accent: '#D6AE6A' }, // 靛蓝
  { bg: '#5A303B', fg: '#F2E5D8', accent: '#D9B47F' }, // 紫檀
  { bg: '#222224', fg: '#EAE3D3', accent: '#BFA06A' }, // 墨黑
  { bg: '#6E5638', fg: '#F3E9D3', accent: '#DFC38C' }, // 烟草
  { bg: '#E6DCC6', fg: '#2D2923', accent: '#9E3E31' }, // 绢白
  { bg: '#A9B9AA', fg: '#1F2C27', accent: '#8E3C2F' }, // 青瓷
  { bg: '#6B7E8C', fg: '#F2EFE5', accent: '#E5CF9F' }, // 雾蓝
  { bg: '#472D25', fg: '#F0E4CF', accent: '#C99A5D' }, // 栗棕
  { bg: '#D6C5A4', fg: '#30281F', accent: '#7E4B35' }, // 沙缃
  { bg: '#47364B', fg: '#EFE7DF', accent: '#D6B985' }, // 紫棠
];

const CJK = /[\u3400-\u9fff]/;

function hash32(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function hexToRgb(hex: string): [number, number, number] {
  const raw = hex.replace('#', '');
  const full = raw.length === 3 ? raw.split('').map((c) => c + c).join('') : raw;
  const n = parseInt(full, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function luminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex).map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

type Palette = { bg: string; fg: string; accent: string };

type TitleParts = { main: string; clauses: string[]; badge?: string };

/** 清理书名：末尾的连载/站点括号注记去掉；卷册编号变成小角标；按标点拆成竖排分栏 */
function parseTitle(raw: string): TitleParts {
  let t = (raw || '未命名').replace(/\s+/g, ' ').trim() || '未命名';
  let badge: string | undefined;
  for (let k = 0; k < 2; k++) {
    const m = /[（(【\[]([^）)】\]]{1,18})[）)】\]]\s*$/.exec(t);
    if (!m) break;
    const inner = m[1].trim();
    const head = t.slice(0, m.index).trim();
    if (!head) break;
    if (/^\d+\s*[-–—~至]\s*\d+$/.test(inner) || /^(卷|第|[上中下])/.test(inner) || /册$/.test(inner)) {
      if (!badge) badge = inner.replace(/\s*[-–—~至]\s*/, '–');
      t = head;
      continue;
    }
    if (/(全本|全集|完结|连载|章|书旗|txt|精校|校对|无删减|免费|版)/i.test(inner) || inner.length > 10) {
      t = head;
      continue;
    }
    break;
  }
  t = t.replace(/[，,、；;：:\s]+$/, '').trim() || raw || '未命名';
  const clauses = t
    .split(/[，,：:；;·|｜]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  return { main: t, clauses: clauses.length ? clauses : [t], badge };
}

/** 竖排分栏：一列最多 maxRows 个字，自右向左排列，超出列数时末列加省略号 */
function splitColumns(clauses: string[], maxRows: number, maxCols: number): string[] {
  const cols: string[] = [];
  for (const clause of clauses) {
    if (!clause) continue;
    if (clause.length <= maxRows) {
      cols.push(clause);
      continue;
    }
    const n = Math.ceil(clause.length / maxRows);
    const size = Math.ceil(clause.length / n);
    for (let i = 0; i < clause.length; i += size) cols.push(clause.slice(i, i + size));
  }
  if (cols.length <= maxCols) return cols;
  const kept = cols.slice(0, Math.max(1, maxCols));
  const li = kept.length - 1;
  const last = kept[li];
  kept[li] = last.length >= 3 ? `${last.slice(0, last.length - 1)}…` : `${last}…`;
  return kept;
}

function VerticalTitle({
  columns,
  font,
  lineH,
  gap,
  color,
}: {
  columns: string[];
  font: number;
  lineH: number;
  gap: number;
  color: string;
}) {
  return (
    <View style={{ flexDirection: 'row-reverse', alignItems: 'flex-start', columnGap: gap }}>
      {columns.map((col, i) => (
        <Text
          key={i}
          allowFontScaling={false}
          style={{
            width: lineH,
            fontFamily: SERIF,
            fontSize: font,
            lineHeight: lineH,
            color,
            textAlign: 'center',
            fontWeight: '600',
            includeFontPadding: false,
          }}
        >
          {col.split('').join('\n')}
        </Text>
      ))}
    </View>
  );
}

/**
 * 生成式书封：竖排/横排书名 + 布面配色 + 几何或山水纹样，8pt 圆角。
 * 每本书按 id + 书名 + 作者 的哈希稳定分配 16 种书衣配色与 6 种版式：
 * 题签 / 竖排大字 / 横排现代 / 色块构成 / 山水 / 格纹细框，让书架上的封面彼此可辨。
 */
export function Cover({
  book,
  size = 'sm',
  width,
  style,
  radius = COVER_RADIUS,
}: {
  book: Pick<Book, 'id' | 'title' | 'author'>;
  size?: Size;
  width?: number;
  style?: StyleProp<ViewStyle>;
  /** 书封圆角；默认 8，编辑式书架传 2 */
  radius?: number;
}) {
  const [measured, setMeasured] = useState(0);
  const ink = useInkMode();
  const W = width ?? (measured || FALLBACK_W[size]);
  const H = W * COVER_RATIO;
  const seed = hash32(`${book.id ?? ''}|${book.title ?? ''}|${book.author ?? ''}`);
  const basePalette = PALETTES[seed % PALETTES.length];
  const palette = ink
    ? { bg: toInkGray(basePalette.bg), fg: toInkGray(basePalette.fg), accent: toInkGray(basePalette.accent) }
    : basePalette;
  const variant = (seed >>> 8) % 6;
  const artSeed = (seed >>> 16) % 997;
  const parts = parseTitle(book.title || '未命名');
  const author = (book.author || '佚名').trim() || '佚名';
  const subtitle = parts.badge ? `${author} · ${parts.badge}` : author;
  const tiny = W < 52;
  const vertical = CJK.test(parts.main);
  const variantResolved = vertical ? variant : 2;

  return (
    <View
      onLayout={
        width
          ? undefined
          : (e) => {
              const nw = Math.round(e.nativeEvent.layout.width);
              if (nw > 0 && Math.abs(nw - measured) > 0.5) setMeasured(nw);
            }
      }
      style={[
        {
          width: '100%',
          aspectRatio: 3 / 4.3,
          borderRadius: radius,
          backgroundColor: palette.bg,
          shadowColor: '#111113',
          shadowOpacity: 0.16,
          shadowRadius: 8,
          shadowOffset: { width: 0, height: 4 },
          elevation: 2,
        },
        style,
      ]}
    >
      <View style={[styles.clip, { borderRadius: radius }]}>
        {tiny ? (
          <TinyLayout parts={parts} palette={palette} W={W} H={H} />
        ) : (
          <FullLayout
            variant={variantResolved}
            parts={parts}
            subtitle={subtitle}
            palette={palette}
            W={W}
            H={H}
            artSeed={artSeed}
          />
        )}
        <View style={[styles.spine, { width: Math.max(2, W * 0.045) }]} />
        {/* 布面光泽：左上受光、右下压暗 */}
        <LinearGradient
          pointerEvents="none"
          colors={['rgba(255,255,255,0.18)', 'rgba(255,255,255,0)', 'rgba(0,0,0,0.16)']}
          locations={[0, 0.42, 1]}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={styles.gloss}
        />
      </View>
    </View>
  );
}

function TinyLayout({
  parts,
  palette: p,
  W,
  H,
}: {
  parts: TitleParts;
  palette: Palette;
  W: number;
  H: number;
}) {
  const latin = !CJK.test(parts.main);
  const display = latin ? parts.main.split(/\s+/).slice(0, 2).join(' ').replace(/[:,;]+$/, '') : parts.main;
  const font = latin ? clamp(W * 0.18, 6.8, 9.2) : clamp(W * 0.25, 8.4, 11.5);
  const lineH = font * 1.16;
  const pad = W * 0.1;
  return (
    <>
      <Svg width="100%" height="100%" viewBox="0 0 100 143" style={StyleSheet.absoluteFill as object} pointerEvents="none">
        <Rect x={0} y={112} width={100} height={31} fill={p.accent} opacity={0.94} />
        <Rect x={7} y={7} width={86} height={129} fill="none" stroke={p.fg} strokeOpacity={0.18} strokeWidth={0.8} />
        <Rect x={11} y={12} width={20} height={2.6} fill={p.fg} opacity={0.48} />
      </Svg>
      <View
        style={{
          position: 'absolute',
          top: (18 / 143) * H,
          left: pad,
          right: pad,
          bottom: (36 / 143) * H,
          justifyContent: 'center',
        }}
      >
        <Text
          allowFontScaling={false}
          numberOfLines={latin ? 4 : 3}
          style={{
            fontFamily: SERIF,
            fontSize: font,
            lineHeight: lineH,
            color: p.fg,
            textAlign: 'center',
            fontWeight: '700',
            includeFontPadding: false,
          }}
        >
          {display}
        </Text>
      </View>
    </>
  );
}

function FullLayout({
  variant,
  parts,
  subtitle,
  palette: p,
  W,
  H,
  artSeed,
}: {
  variant: number;
  parts: TitleParts;
  subtitle: string;
  palette: Palette;
  W: number;
  H: number;
  artSeed: number;
}) {
  const authorFont = clamp(W * 0.09, 6.8, 13);
  const authorLine = authorFont * 1.35;

  if (variant === 0) {
    /* 题签：布面 + 居中米色纸签 + 朱印 */
    const font = clamp(W * 0.112, 9.2, 23);
    const lineH = font * 1.24;
    const labelH = H * 0.665;
    const padV = H * 0.035;
    const maxRows = Math.max(2, Math.floor((labelH - padV * 2) / lineH));
    const colGap = Math.max(1.2, font * 0.12);
    const maxCols = Math.max(1, Math.min(2, Math.floor((W * 0.58) / (lineH + colGap))));
    const columns = splitColumns(parts.clauses, maxRows, maxCols);
    const labelW = Math.min(W * 0.66, Math.max(W * 0.27, columns.length * lineH + (columns.length - 1) * colGap + W * 0.11));
    const sealSize = Math.max(9, W * 0.135);
    return (
      <>
        <Svg width="100%" height="100%" viewBox="0 0 100 143" style={StyleSheet.absoluteFill as object} pointerEvents="none">
          <Rect x={6.5} y={6.5} width={87} height={130} fill="none" stroke={p.fg} strokeOpacity={0.15} strokeWidth={0.7} />
          <Line x1={11} y1={11.5} x2={11} y2={24} stroke={p.accent} strokeWidth={1.5} />
        </Svg>
        <View style={{ position: 'absolute', top: H * 0.105, left: 0, right: 0, alignItems: 'center' }}>
          <View
            style={{
              width: labelW,
              height: labelH,
              borderRadius: Math.max(1.5, W * 0.014),
              backgroundColor: '#F2E9D8',
              borderWidth: 1,
              borderColor: 'rgba(60,48,34,0.16)',
              alignItems: 'center',
              justifyContent: 'center',
              paddingVertical: padV,
              shadowColor: '#000',
              shadowOpacity: 0.12,
              shadowRadius: 3,
              shadowOffset: { width: 0, height: 1 },
            }}
          >
            <VerticalTitle columns={columns} font={font} lineH={lineH} gap={colGap} color="#2A251F" />
          </View>
        </View>
        <Text
          allowFontScaling={false}
          numberOfLines={1}
          style={{
            position: 'absolute',
            left: W * 0.12,
            right: W * 0.27,
            bottom: H * 0.062,
            fontFamily: SERIF,
            fontSize: authorFont,
            lineHeight: authorLine,
            color: p.fg,
            opacity: 0.86,
          }}
        >
          {subtitle}
        </Text>
        <View
          style={{
            position: 'absolute',
            right: W * 0.1,
            bottom: H * 0.058,
            width: sealSize,
            height: sealSize,
            borderRadius: Math.max(1.5, W * 0.02),
            backgroundColor: '#A34335',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Text
            allowFontScaling={false}
            style={{
              fontFamily: SERIF,
              fontSize: sealSize * 0.56,
              lineHeight: sealSize * 0.72,
              color: '#F7EEDC',
              fontWeight: '700',
              includeFontPadding: false,
            }}
          >
            卷
          </Text>
        </View>
      </>
    );
  }

  if (variant === 1) {
    /* 竖排大字：右侧大字竖排 + 左侧几何色块 */
    const font = clamp(W * 0.135, 9.2, 27);
    const lineH = font * 1.2;
    const colGap = Math.max(1.4, font * 0.13);
    const maxRows = Math.max(3, Math.floor((H * 0.74) / lineH));
    const maxCols = Math.max(1, Math.min(3, Math.floor((W * 0.6) / (lineH + colGap))));
    const columns = splitColumns(parts.clauses, maxRows, maxCols);
    const artMode = artSeed % 3;
    return (
      <>
        <Svg width="100%" height="100%" viewBox="0 0 100 143" style={StyleSheet.absoluteFill as object} pointerEvents="none">
          {artMode === 0 ? (
            <>
              <Rect x={12} y={84} width={12} height={32} fill={p.accent} opacity={0.9} />
              <Line x1={30} y1={85} x2={30} y2={116} stroke={p.fg} strokeOpacity={0.3} strokeWidth={0.9} />
              <Line x1={12} y1={121} x2={30} y2={121} stroke={p.fg} strokeOpacity={0.26} strokeWidth={0.9} />
              <Rect x={35} y={101} width={4.5} height={4.5} fill={p.fg} opacity={0.32} />
            </>
          ) : artMode === 1 ? (
            <>
              <Rect x={10} y={108} width={30} height={8} fill={p.accent} opacity={0.9} />
              <Rect x={14} y={80} width={5} height={20} fill={p.fg} opacity={0.26} />
              <Line x1={10} y1={121} x2={40} y2={121} stroke={p.fg} strokeOpacity={0.28} strokeWidth={0.9} />
              <Line x1={25} y1={80} x2={38} y2={80} stroke={p.fg} strokeOpacity={0.3} strokeWidth={0.9} />
            </>
          ) : (
            <>
              <Rect x={12} y={92} width={22} height={22} fill="none" stroke={p.fg} strokeOpacity={0.28} strokeWidth={0.9} />
              <Rect x={17} y={97} width={12} height={12} fill={p.accent} opacity={0.9} />
              <Line x1={12} y1={119} x2={34} y2={119} stroke={p.fg} strokeOpacity={0.26} strokeWidth={0.9} />
            </>
          )}
          <Line x1={11} y1={17} x2={31} y2={17} stroke={p.fg} strokeOpacity={0.5} strokeWidth={1.1} />
          <Line x1={11} y1={21} x2={21} y2={21} stroke={p.accent} strokeWidth={1.1} />
        </Svg>
        <View style={{ position: 'absolute', top: H * 0.12, right: W * 0.11, maxWidth: W * 0.72 }}>
          <VerticalTitle columns={columns} font={font} lineH={lineH} gap={colGap} color={p.fg} />
        </View>
        <Text
          allowFontScaling={false}
          numberOfLines={1}
          style={{
            position: 'absolute',
            left: W * 0.12,
            right: W * 0.2,
            bottom: H * 0.065,
            fontFamily: SERIF,
            fontSize: authorFont,
            lineHeight: authorLine,
            color: p.fg,
            opacity: 0.84,
          }}
        >
          {subtitle}
        </Text>
      </>
    );
  }

  if (variant === 2) {
    /* 横排现代：左上标题组 + 底部编辑式色块与细线 */
    const padX = W * 0.105;
    const titleFont = clamp(
      W * (parts.main.length > 10 ? 0.13 : parts.main.length > 6 ? 0.142 : 0.16),
      9.2,
      27
    );
    const lineH = titleFont * 1.28;
    const barH = Math.max(2, H * 0.018);
    const blockX = 62 + (artSeed % 3) * 5;
    return (
      <>
        <Svg width="100%" height="100%" viewBox="0 0 100 143" style={StyleSheet.absoluteFill as object} pointerEvents="none">
          <Rect x={blockX} y={99} width={24} height={25} fill={p.accent} opacity={0.94} />
          <Line x1={11} y1={130} x2={blockX - 8} y2={130} stroke={p.fg} strokeOpacity={0.26} strokeWidth={0.8} />
          <Line x1={11} y1={134} x2={blockX + 24} y2={134} stroke={p.fg} strokeOpacity={0.18} strokeWidth={0.8} />
          <Line x1={11} y1={98} x2={30} y2={98} stroke={p.fg} strokeOpacity={0.22} strokeWidth={0.8} />
        </Svg>
        <View style={{ position: 'absolute', top: H * 0.105, left: padX, right: padX }}>
          <View style={{ width: W * 0.16, height: barH, backgroundColor: p.accent, marginBottom: H * 0.04 }} />
          <Text
            allowFontScaling={false}
            numberOfLines={3}
            style={{
              fontFamily: SERIF,
              fontSize: titleFont,
              lineHeight: lineH,
              color: p.fg,
              fontWeight: '700',
              letterSpacing: -0.2,
              includeFontPadding: false,
            }}
          >
            {parts.main}
          </Text>
          <Text
            allowFontScaling={false}
            numberOfLines={1}
            style={{
              fontFamily: SERIF,
              fontSize: authorFont,
              lineHeight: authorLine,
              color: p.fg,
              opacity: 0.8,
              marginTop: H * 0.035,
            }}
          >
            {subtitle}
          </Text>
        </View>
      </>
    );
  }

  if (variant === 3) {
    /* 色块构成：底部撞色横带 + 上方居中竖排 */
    const bandTop = H * (100 / 143);
    const top = H * 0.08;
    const font = clamp(W * 0.118, 9.2, 23);
    const lineH = font * 1.2;
    const colGap = Math.max(1.4, font * 0.12);
    const maxRows = Math.max(2, Math.floor((bandTop - top - H * 0.012) / lineH));
    const maxCols = Math.max(1, Math.min(3, Math.floor((W * 0.58) / (lineH + colGap))));
    const columns = splitColumns(parts.clauses, maxRows, maxCols);
    const onAccent = luminance(p.bg) > 0.4 ? '#F8F1E4' : '#1F1B17';
    return (
      <>
        <Svg width="100%" height="100%" viewBox="0 0 100 143" style={StyleSheet.absoluteFill as object} pointerEvents="none">
          <Rect x={0} y={100} width={100} height={43} fill={p.accent} />
          <Line x1={11} y1={107} x2={89} y2={107} stroke={onAccent} strokeOpacity={0.26} strokeWidth={0.7} />
          <Rect x={78} y={115} width={9} height={9} fill="none" stroke={onAccent} strokeOpacity={0.36} strokeWidth={0.8} />
          <Rect x={82} y={119} width={5} height={5} fill={onAccent} opacity={0.34} />
          <Line x1={11} y1={14} x2={27} y2={14} stroke={p.fg} strokeOpacity={0.45} strokeWidth={1.1} />
          <Line x1={11} y1={18} x2={19} y2={18} stroke={p.accent} strokeWidth={1.1} />
        </Svg>
        <View style={{ position: 'absolute', top, left: 0, right: 0, alignItems: 'center' }}>
          <VerticalTitle columns={columns} font={font} lineH={lineH} gap={colGap} color={p.fg} />
        </View>
        <Text
          allowFontScaling={false}
          numberOfLines={1}
          style={{
            position: 'absolute',
            left: W * 0.115,
            right: W * 0.24,
            bottom: H * 0.068,
            fontFamily: SERIF,
            fontSize: authorFont,
            lineHeight: authorLine,
            color: onAccent,
            fontWeight: '600',
          }}
        >
          {subtitle}
        </Text>
      </>
    );
  }

  if (variant === 4) {
    /* 山水：右上竖排 + 左上印格 + 底部层叠远山 */
    const top = H * 0.095;
    const font = clamp(W * 0.12, 9.2, 23);
    const lineH = font * 1.2;
    const colGap = Math.max(1.4, font * 0.12);
    const maxRows = Math.max(2, Math.floor((H * 0.626) / lineH));
    const maxCols = Math.max(1, Math.min(3, Math.floor((W * 0.52) / (lineH + colGap))));
    const columns = splitColumns(parts.clauses, maxRows, maxCols);
    const back =
      artSeed % 2 === 0
        ? 'M0 119 C 16 106 28 102 42 113 C 56 100 72 106 86 115 L 100 108 L 100 143 L 0 143 Z'
        : 'M0 115 C 14 108 26 112 40 104 C 54 114 70 104 86 112 L 100 118 L 100 143 L 0 143 Z';
    const front =
      artSeed % 2 === 0
        ? 'M0 131 C 18 120 34 122 50 128 C 68 118 82 124 100 130 L 100 143 L 0 143 Z'
        : 'M0 128 C 20 124 34 116 50 126 C 64 120 82 122 100 127 L 100 143 L 0 143 Z';
    return (
      <>
        <Svg width="100%" height="100%" viewBox="0 0 100 143" style={StyleSheet.absoluteFill as object} pointerEvents="none">
          <Rect x={13} y={18} width={18} height={18} fill="none" stroke={p.fg} strokeOpacity={0.22} strokeWidth={0.8} />
          <Rect x={18} y={23} width={8} height={8} fill={p.accent} opacity={0.92} />
          <Path d={back} fill={p.fg} opacity={0.16} />
          <Path d={front} fill={p.fg} opacity={0.28} />
        </Svg>
        <View style={{ position: 'absolute', top, right: W * 0.115, maxWidth: W * 0.68 }}>
          <VerticalTitle columns={columns} font={font} lineH={lineH} gap={colGap} color={p.fg} />
        </View>
        <Text
          allowFontScaling={false}
          numberOfLines={1}
          style={{
            position: 'absolute',
            left: W * 0.115,
            right: W * 0.28,
            bottom: H * 0.06,
            fontFamily: SERIF,
            fontSize: authorFont,
            lineHeight: authorLine,
            color: p.fg,
            opacity: 0.9,
          }}
        >
          {subtitle}
        </Text>
      </>
    );
  }

  /* 5. 格纹细框：竖向细条纹 + 双层细框 + 居中竖排 */
  const top = H * 0.15;
  const font = clamp(W * 0.12, 9.2, 24);
  const lineH = font * 1.2;
  const colGap = Math.max(1.4, font * 0.12);
  const maxRows = Math.max(2, Math.floor((H * 0.66) / lineH));
  const maxCols = Math.max(1, Math.min(3, Math.floor((W * 0.56) / (lineH + colGap))));
  const columns = splitColumns(parts.clauses, maxRows, maxCols);
  const stripes = [8, 17, 26, 35, 44, 53, 62, 71, 80, 89];
  return (
    <>
      <Svg width="100%" height="100%" viewBox="0 0 100 143" style={StyleSheet.absoluteFill as object} pointerEvents="none">
        {stripes.map((x) => (
          <Line key={x} x1={x} y1={2} x2={x} y2={141} stroke={p.fg} strokeOpacity={0.055} strokeWidth={1.8} />
        ))}
        <Rect x={9} y={9} width={82} height={125} fill="none" stroke={p.fg} strokeOpacity={0.38} strokeWidth={0.8} />
        <Rect x={12.5} y={12.5} width={75} height={118} fill="none" stroke={p.fg} strokeOpacity={0.2} strokeWidth={0.5} />
        <Rect x={12.5} y={12.5} width={9.5} height={9.5} fill={p.accent} />
        <Rect x={79} y={118} width={7} height={7} fill={p.accent} opacity={0.9} />
        <Line x1={79} y1={129} x2={86} y2={129} stroke={p.fg} strokeOpacity={0.3} strokeWidth={0.7} />
      </Svg>
      <View style={{ position: 'absolute', top, left: 0, right: 0, alignItems: 'center' }}>
        <VerticalTitle columns={columns} font={font} lineH={lineH} gap={colGap} color={p.fg} />
      </View>
      <Text
        allowFontScaling={false}
        numberOfLines={1}
        style={{
          position: 'absolute',
          left: W * 0.13,
          right: W * 0.13,
          bottom: H * 0.072,
          fontFamily: SERIF,
          fontSize: authorFont,
          lineHeight: authorLine,
          color: p.fg,
          opacity: 0.86,
          textAlign: 'center',
        }}
      >
        {subtitle}
      </Text>
    </>
  );
}

const styles = StyleSheet.create({
  clip: {
    flex: 1,
    overflow: 'hidden',
    backgroundColor: 'transparent',
  },
  spine: {
    position: 'absolute',
    left: 0,
    top: 0,
    bottom: 0,
    backgroundColor: 'rgba(0,0,0,0.17)',
  },
  gloss: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 },
});