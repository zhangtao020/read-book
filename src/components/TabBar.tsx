import React, { useEffect, useRef, useState } from 'react';
import { Animated, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { colors, floatingShadow, fonts, radius } from '../theme';
import { useStore } from '../store';
import { NATIVE, SPRING_SOFT } from '../motion';
import type { TabKey } from '../types';
import { Icon, type IconName } from './Icon';

const TABS: { key: TabKey; label: string; icon: IconName }[] = [
  { key: 'shelf', label: '书架', icon: 'shelf' },
  { key: 'search', label: '找书', icon: 'search' },
  { key: 'me', label: '我的', icon: 'user' },
];

const PAD = 4;

/**
 * 悬浮胶囊标签栏：62pt 高玻璃胶囊，距两侧 20pt、距底部安全区 20pt。
 * 选中项背后是一块 well 色胶囊，切换时用不回弹的弹簧滑到新位置；图标随之轻微放大（Motion Primitives 式滑动标签）。
 */
export function TabBar() {
  const { tab, setTab } = useStore();
  const insets = useSafeAreaInsets();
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

  return (
    <View pointerEvents="box-none" style={[styles.wrap, { bottom: Math.max(insets.bottom, 8) + 12 }]}>
      <View style={styles.bar} onLayout={(e) => setBarW(e.nativeEvent.layout.width)}>
        {tabW > 0 ? (
          <Animated.View
            pointerEvents="none"
            style={[
              styles.pill,
              {
                width: tabW,
                transform: [
                  { translateX: pos.interpolate({ inputRange: [0, 1, 2], outputRange: [0, tabW, tabW * 2] }) },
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
                <Icon name={t.icon} size={24} color={on ? colors.tint : colors.ink} />
              </Animated.View>
              <Text style={[styles.label, on && styles.labelOn]}>{t.label}</Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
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
});
