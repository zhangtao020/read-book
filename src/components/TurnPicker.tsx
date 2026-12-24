import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Svg, { Line, Path, Rect } from 'react-native-svg';
import { fonts, radius, type Palette } from '../theme';
import { usePalette } from '../display';
import type { TurnMode } from '../types';
import { Icon } from './Icon';

export const TURN_OPTIONS: { key: TurnMode; label: string; desc: string }[] = [
  { key: 'scroll', label: '上下滚动', desc: '纵向连续滚动' },
  { key: 'slide', label: '滑动', desc: '左右跟手滑动' },
  { key: 'curl', label: '仿真', desc: '纸页卷起翻过' },
  { key: 'cover', label: '覆盖', desc: '新页盖住旧页' },
  { key: 'fade', label: '淡入', desc: '旧页淡出新页' },
  { key: 'none', label: '无动画', desc: '直接换页' },
];

export function turnLabel(key: TurnMode): string {
  return TURN_OPTIONS.find((o) => o.key === key)?.label ?? '滑动';
}

type Props = {
  value: TurnMode;
  onChange: (k: TurnMode) => void;
};

/** 每种翻页方式一张线性小示意图，像书页目录里的版式小样，不靠文字堆叠 */
function TurnGlyph({ mode, active }: { mode: TurnMode; active: boolean }) {
  const { colors, styles } = useThemed();
  const line = active ? colors.tint : colors.ink2;
  const soft = active ? colors.tint : colors.ink3;
  const paper = active ? colors.cream : colors.glass;
  const fold = active ? colors.amberWash : colors.rim;
  const common = { stroke: line, strokeWidth: 1.2, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const };

  return (
    <Svg width={48} height={32} viewBox="0 0 48 32">
      {mode === 'scroll' ? (
        <>
          <Rect x={15} y={3} width={16} height={26} rx={2} fill={paper} {...common} />
          <Line x1={19} y1={9} x2={27} y2={9} stroke={soft} strokeWidth={1.1} strokeLinecap="round" />
          <Line x1={19} y1={13} x2={27} y2={13} stroke={soft} strokeWidth={1.1} strokeLinecap="round" />
          <Line x1={19} y1={17} x2={24} y2={17} stroke={soft} strokeWidth={1.1} strokeLinecap="round" />
          <Path d="M38 11v10M35.5 18.5 38 21l2.5-2.5" fill="none" {...common} />
        </>
      ) : null}

      {mode === 'slide' ? (
        <>
          <Rect x={6} y={6} width={15} height={21} rx={2} fill={paper} stroke={soft} strokeWidth={1.1} />
          <Rect x={15} y={4} width={18} height={24} rx={2} fill={paper} {...common} />
          <Line x1={20} y1={10} x2={28} y2={10} stroke={line} strokeWidth={1.1} strokeLinecap="round" />
          <Line x1={20} y1={14} x2={28} y2={14} stroke={soft} strokeWidth={1.1} strokeLinecap="round" />
          <Line x1={20} y1={18} x2={25} y2={18} stroke={soft} strokeWidth={1.1} strokeLinecap="round" />
          <Path d="M38 16h6M41.5 13.5 44 16l-2.5 2.5" fill="none" {...common} />
        </>
      ) : null}

      {mode === 'curl' ? (
        <>
          <Path d="M11 5a2 2 0 0 1 2-2h19v16.5L22.5 29H13a2 2 0 0 1-2-2V5z" fill={paper} {...common} />
          <Path d="M32 19.5C27 20 23.5 23.5 22.5 29L32 19.5z" fill={fold} stroke={line} strokeWidth={1.2} strokeLinejoin="round" />
          <Line x1={15} y1={10} x2={27} y2={10} stroke={soft} strokeWidth={1.1} strokeLinecap="round" />
          <Line x1={15} y1={14} x2={24} y2={14} stroke={soft} strokeWidth={1.1} strokeLinecap="round" />
        </>
      ) : null}

      {mode === 'cover' ? (
        <>
          <Rect x={7} y={5} width={18} height={22} rx={2} fill={paper} stroke={soft} strokeWidth={1.1} />
          <Rect x={18} y={5} width={20} height={22} rx={2} fill={paper} {...common} />
          <Line x1={23} y1={11} x2={33} y2={11} stroke={line} strokeWidth={1.1} strokeLinecap="round" />
          <Line x1={23} y1={15} x2={33} y2={15} stroke={soft} strokeWidth={1.1} strokeLinecap="round" />
          <Line x1={23} y1={19} x2={29} y2={19} stroke={soft} strokeWidth={1.1} strokeLinecap="round" />
        </>
      ) : null}

      {mode === 'fade' ? (
        <>
          <Rect x={8} y={6} width={17} height={21} rx={2} fill="none" stroke={soft} strokeWidth={1.1} opacity={0.45} />
          <Rect x={16} y={4} width={19} height={23} rx={2} fill={paper} stroke={line} strokeWidth={1.2} opacity={0.62} />
          <Line x1={21} y1={10} x2={30} y2={10} stroke={soft} strokeWidth={1.1} strokeLinecap="round" opacity={0.65} />
          <Line x1={21} y1={14} x2={30} y2={14} stroke={soft} strokeWidth={1.1} strokeLinecap="round" opacity={0.65} />
          <Line x1={21} y1={18} x2={26} y2={18} stroke={soft} strokeWidth={1.1} strokeLinecap="round" opacity={0.65} />
        </>
      ) : null}

      {mode === 'none' ? (
        <>
          <Rect x={15} y={3} width={18} height={26} rx={2} fill={paper} {...common} />
          <Line x1={19} y1={10} x2={29} y2={10} stroke={soft} strokeWidth={1.1} strokeLinecap="round" />
          <Line x1={19} y1={14} x2={29} y2={14} stroke={soft} strokeWidth={1.1} strokeLinecap="round" />
          <Line x1={19} y1={18} x2={25} y2={18} stroke={soft} strokeWidth={1.1} strokeLinecap="round" />
        </>
      ) : null}
    </Svg>
  );
}

/**
 * 翻页方式选择：上下滚动 + 五种左右翻页过渡（含仿真翻页）。
 * 三列两行的版式小样卡片，紧凑直观；阅读器底部「翻页」弹窗与「我的」页共用。
 */
export function TurnPicker({ value, onChange }: Props) {
  const { colors, styles } = useThemed();
  return (
    <View style={styles.grid}>
      {TURN_OPTIONS.map((opt) => {
        const active = value === opt.key;
        return (
          <Pressable
            key={opt.key}
            onPress={() => onChange(opt.key)}
            accessibilityRole="button"
            accessibilityState={{ selected: active }}
            accessibilityLabel={`翻页方式 ${opt.label}，${opt.desc}${active ? '，当前使用' : ''}`}
            testID={`turn-option-${opt.key}`}
            style={({ pressed }) => [
              styles.tile,
              active && styles.tileActive,
              pressed && { opacity: 0.82, transform: [{ scale: 0.985 }] },
            ]}
          >
            <View style={styles.tileTop}>
              <TurnGlyph mode={opt.key} active={active} />
              <View style={[styles.mark, active && styles.markActive]}>
                {active ? <Icon name="check" size={11} color={colors.cream} strokeWidth={2.4} /> : null}
              </View>
            </View>
            <Text style={styles.tileTitle} numberOfLines={1}>
              {opt.label}
            </Text>
            <Text style={styles.tileDesc} numberOfLines={1}>
              {opt.desc}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/** 主题化样式：色板随日间 / 深夜切换重建 */
function useThemed() {
  const colors = usePalette();
  const styles = React.useMemo(() => makeStyles(colors), [colors]);
  return { colors, styles };
}

const makeStyles = (colors: Palette) => StyleSheet.create({
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  tile: {
    flexGrow: 1,
    flexBasis: '31%',
    minHeight: 108,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: radius.tile,
    borderWidth: 1,
    borderColor: colors.hairline,
    backgroundColor: colors.canvas,
  },
  tileActive: {
    borderColor: colors.tint,
    backgroundColor: colors.amberWash,
  },
  tileTop: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    marginBottom: 6,
  },
  mark: {
    width: 16,
    height: 16,
    borderRadius: 8,
    borderWidth: 1.25,
    borderColor: colors.ink3,
    alignItems: 'center',
    justifyContent: 'center',
  },
  markActive: {
    borderColor: colors.tint,
    backgroundColor: colors.tint,
  },
  tileTitle: {
    fontFamily: fonts.sans,
    fontSize: 15,
    lineHeight: 20,
    fontWeight: '600',
    color: colors.ink,
  },
  tileDesc: {
    fontFamily: fonts.sans,
    fontSize: 11.5,
    lineHeight: 16,
    color: colors.ink2,
    marginTop: 2,
  },
});