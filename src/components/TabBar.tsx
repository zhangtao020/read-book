import React, { useEffect, useRef, useState } from 'react';
import { Animated, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { floatingShadow, fonts, radius } from '../theme';
import { INK_INK, INK_INK2, INK_PAPER_GLASS, INK_PAPER_LINE, INK_PAPER_WELL, useInkMode } from '../ink';
import { useStore } from '../store';
import { NATIVE, SPRING_SOFT } from '../motion';
import { useShelfVariant } from '../shelfVariant';
import type { EditorialPalette } from '../editorialTheme';
import { useEditorial, usePalette } from '../display';
import type { Palette } from '../theme';
import type { TabKey } from '../types';
import { Icon, type IconName } from './Icon';

const TABS: { key: TabKey; label: string; icon: IconName }[] = [
  { key: 'shelf', label: '书架', icon: 'shelf' },
  { key: 'listen', label: '听书', icon: 'headphones' },
  { key: 'search', label: '找书', icon: 'search' },
  { key: 'me', label: '我的', icon: 'user' },
];

const PAD = 4;

/** 主题化样式：纸质书颜色（ED）与水滴胶囊色板（colors）都随日间 / 深夜切换 */
function useThemed() {
  const ED = useEditorial();
  const colors = usePalette();
  const styles = React.useMemo(() => makeStyles(ED, colors), [ED, colors]);
  return { ED, colors, styles };
}

/**
 * 悬浮胶囊标签栏：62pt 高玻璃胶囊，距两侧 20pt、距底部安全区 20pt。
 * 选中项背后是一块 well 色胶囊，切换时用不回弹的弹簧滑到新位置；图标随之轻微放大（Motion Primitives 式滑动标签）。
 */
export function TabBar() {
  const { ED, colors, styles } = useThemed();
  const { tab, setTab } = useStore();
  const insets = useSafeAreaInsets();
  const shelfVariant = useShelfVariant();
  const editorial = shelfVariant === 'editorial';
  const ink = useInkMode();
  const [barW, setBarW] = useState(0);
  const idx = Math.max(0, TABS.findIndex((t) => t.key === tab));
  const pos = useRef(new Animated.Value(idx)).current;
  const first = useRef(true);

  useEffect(() => {
    if (first.current) {
      first.current = false;
      pos.setValue(idx);
      return;
    }
    Animated.spring(pos, { toValue: idx, useNativeDriver: NATIVE, ...SPRING_SOFT }).start();
  }, [idx, pos]);

  const tabW = barW > 0 ? (barW - PAD * 2) / TABS.length : 0;

  if (editorial) {
    return (
      <View
        pointerEvents="box-none"
        style={[styles.flatWrap, { paddingBottom: insets.bottom }]}
      >
        <View style={styles.flatBar}>
          {TABS.map((t) => {
            const on = tab === t.key;
            return (
              <Pressable
                key={t.key}
                style={styles.flatTab}
                onPress={() => setTab(t.key)}
                accessibilityRole="tab"
                accessibilityState={{ selected: on }}
                accessibilityLabel={t.label}
              >
                {on ? <View style={styles.flatMark} /> : null}
                <Icon name={t.icon} size={23} color={on ? ED.ink : ED.ink3} strokeWidth={on ? 1.9 : 1.5} />
                <Text style={[styles.flatLabel, on && styles.flatLabelOn]}>{t.label}</Text>
              </Pressable>
            );
          })}
        </View>
      </View>
    );
  }

  return (
    <View pointerEvents="box-none" style={[styles.wrap, { bottom: Math.max(insets.bottom, 8) + 12 }]}>
      <View style={[styles.bar, ink && styles.inkBar]} onLayout={(e) => setBarW(e.nativeEvent.layout.width)}>
        {tabW > 0 ? (
          <Animated.View
            pointerEvents="none"
            style={[
              styles.pill,
              ink && styles.inkPill,
              {
                width: tabW,
                transform: [
                  {
                    translateX: pos.interpolate({
                      inputRange: [0, 1, 2, 3],
                      outputRange: [0, tabW, tabW * 2, tabW * 3],
                    }),
                  },
                ],
              },
            ]}
          />
        ) : null}
        {TABS.map((t, i) => {
          const on = tab === t.key;
          const iconScale = pos.interpolate({
            inputRange: [i - 1, i, i + 1],
            outputRange: [0.97, 1.0, 0.97],
            extrapolate: 'clamp',
          });
          return (
            <Pressable
              key={t.key}
              style={styles.tab}
              onPress={() => setTab(t.key)}
              accessibilityRole="tab"
              accessibilityState={{ selected: on }}
              accessibilityLabel={t.label}
            >
              <Animated.View style={{ transform: [{ scale: iconScale }] }}>
                <Icon name={t.icon} size={24} color={on ? (ink ? INK_INK : colors.tint) : ink ? INK_INK : colors.ink} />
              </Animated.View>
              <Text style={[styles.label, ink && styles.inkLabel, on && styles.labelOn, on && ink && styles.inkLabelOn]}>{t.label}</Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const makeStyles = (ED: EditorialPalette, colors: Palette) => StyleSheet.create({
  wrap: {
    position: 'absolute',
    left: 20,
    right: 20,
    zIndex: 30,
    alignItems: 'center',
  },
  bar: {
    width: '100%',
    maxWidth: 480,
    height: 62,
    borderRadius: radius.pill,
    backgroundColor: colors.glass,
    borderWidth: 0.75,
    borderColor: colors.rim,
    flexDirection: 'row',
    padding: PAD,
    ...floatingShadow,
  },
  pill: {
    position: 'absolute',
    top: PAD,
    bottom: PAD,
    left: PAD,
    borderRadius: radius.pill,
    backgroundColor: colors.well,
  },
  tab: {
    flex: 1,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 1,
    paddingTop: 3,
    zIndex: 1,
  },
  label: {
    fontFamily: fonts.sans,
    fontSize: 10,
    lineHeight: 13,
    fontWeight: '500',
    color: colors.ink,
  },
  labelOn: { color: colors.tint },
  inkBar: { backgroundColor: INK_PAPER_GLASS, borderColor: INK_PAPER_LINE },
  inkPill: { backgroundColor: INK_PAPER_WELL },
  inkLabel: { color: INK_INK2 },
  inkLabelOn: { color: INK_INK },

  /* 编辑式纸面版（偶数日 A/B）：书页下缘的平铺导航，不用悬浮白胶囊 */
  flatWrap: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    zIndex: 30,
    backgroundColor: ED.paper,
    borderTopWidth: 1,
    borderTopColor: ED.hair,
  },
  flatBar: { height: 64, flexDirection: 'row', alignItems: 'stretch' },
  flatTab: {
    position: 'relative',
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    minHeight: 48,
  },
  flatMark: {
    position: 'absolute',
    top: 0,
    left: '50%',
    marginLeft: -9,
    width: 18,
    height: 2,
    backgroundColor: ED.sealMark,
  },
  flatLabel: {
    fontFamily: fonts.sans,
    fontSize: 10.5,
    lineHeight: 14,
    fontWeight: '500',
    letterSpacing: 0.8,
    color: ED.ink3,
  },
  flatLabelOn: { color: ED.ink, fontWeight: '700' },
});
