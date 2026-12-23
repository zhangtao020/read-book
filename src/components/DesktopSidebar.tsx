import React, { useEffect, useRef, useState } from 'react';
import { Animated, Image, Pressable, StyleSheet, Text, View } from 'react-native';
import { colors, fonts, radius, tabular } from '../theme';
import { useStore } from '../store';
import { NATIVE, SPRING_SOFT, usePressScale } from '../motion';
import { SIDEBAR_W } from '../layout';
import type { TabKey } from '../types';
import { Icon, type IconName } from './Icon';

const NAV: { key: TabKey; label: string; sub: string; icon: IconName }[] = [
  { key: 'shelf', label: '书架', sub: '我的藏书', icon: 'shelf' },
  { key: 'listen', label: '听书', sub: '在线有声书', icon: 'headphones' },
  { key: 'search', label: '找书', sub: 'zlib 书源', icon: 'search' },
  { key: 'me', label: '我的', sub: '偏好与设置', icon: 'user' },
];

/**
 * Windows 桌面版左侧固定导航栏（232pt）：
 * 顶部品牌字标，中部纵向导航（选中项为纸面白底 + 细线），底部显示书源连接状态与版本。
 * 只做导航与状态展示，不复制任何业务逻辑。
 */
export function DesktopSidebar() {
  const { tab, setTab, bridge } = useStore();
  const [rowW, setRowW] = useState(0);
  const idx = Math.max(0, NAV.findIndex((n) => n.key === tab));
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

  return (
    <View style={styles.side} accessibilityRole="navigation">
      {/* 品牌（Logo 由 scripts/build-icons.py 从 assets/brand/logo-master.png 派生） */}
      <View style={styles.brand}>
        <Image source={require('../../assets/icon-tile.png')} style={styles.logo} accessibilityLabel="藏卷 Logo" />
        <View>
          <Text style={styles.brandName}>藏卷</Text>
          <Text style={styles.brandSub}>读书 · 桌面版</Text>
        </View>
      </View>

      {/* 导航 */}
      <View style={styles.nav} onLayout={(e) => setRowW(e.nativeEvent.layout.width)}>
        {rowW > 0 ? (
          <Animated.View
            pointerEvents="none"
            style={[
              styles.activePill,
              {
                transform: [
                  {
                    translateY: pos.interpolate({
                      inputRange: [0, 1, 2, 3],
                      outputRange: [0, ROW_H + GAP, (ROW_H + GAP) * 2, (ROW_H + GAP) * 3],
                    }),
                  },
                ],
              },
            ]}
          />
        ) : null}
        {NAV.map((n) => {
          const on = tab === n.key;
          return (
            <NavRow key={n.key} item={n} on={on} onPress={() => setTab(n.key)} />
          );
        })}
      </View>

      <View style={{ flex: 1 }} />

      {/* 底部状态 */}
      <View style={styles.foot}>
        <View style={styles.statusRow}>
          <View style={[styles.dot, { backgroundColor: bridge.ok ? colors.tint : colors.ink3 }]} />
          <Text style={styles.statusText} numberOfLines={1}>
            {bridge.ok ? `书源已连接${bridge.version ? ` · ${bridge.version}` : ''}` : bridge.checking ? '正在连接书源…' : '书源未连接'}
          </Text>
        </View>
        <Text style={styles.ver}>藏卷 v0.9.32 · Windows</Text>
      </View>
    </View>
  );
}

const ROW_H = 52;
const GAP = 6;

function NavRow({ item, on, onPress }: { item: (typeof NAV)[number]; on: boolean; onPress: () => void }) {
  const { scale, onPressIn, onPressOut } = usePressScale(0.97);
  return (
    <Animated.View style={{ transform: [{ scale }] }}>
      <Pressable
        onPress={onPress}
        onPressIn={onPressIn}
        onPressOut={onPressOut}
        style={[styles.row, on && styles.rowOn]}
        accessibilityRole="tab"
        accessibilityState={{ selected: on }}
        accessibilityLabel={item.label}
      >
        <View style={[styles.rowIcon, on && styles.rowIconOn]}>
          <Icon name={item.icon} size={19} color={on ? colors.ink : colors.ink2} />
        </View>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={[styles.rowLabel, on && styles.rowLabelOn]}>{item.label}</Text>
          <Text style={[styles.rowSub, on && { color: colors.ink2 }]} numberOfLines={1}>
            {item.sub}
          </Text>
        </View>
        {on ? <View style={styles.rowMark} /> : null}
      </Pressable>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  side: {
    width: SIDEBAR_W,
    height: '100%',
    backgroundColor: '#EFEDE7',
    borderRightWidth: 0.75,
    borderRightColor: colors.hairline,
    paddingHorizontal: 16,
    paddingTop: 24,
    paddingBottom: 18,
  },
  brand: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 6, marginBottom: 28 },
  logo: { width: 40, height: 40 },
  brandName: { fontFamily: fonts.sans, fontSize: 21, lineHeight: 26, fontWeight: '500', letterSpacing: 0.5, color: colors.ink },
  brandSub: { fontFamily: fonts.sans, fontSize: 11, lineHeight: 15, color: colors.ink2, marginTop: 1, letterSpacing: 0.3 },
  nav: { position: 'relative', gap: GAP },
  activePill: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: ROW_H,
    borderRadius: radius.tile,
    backgroundColor: '#FCFBF7',
    borderWidth: 0.75,
    borderColor: colors.hairline,
  },
  row: {
    height: ROW_H,
    borderRadius: radius.tile,
    paddingHorizontal: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  rowOn: {},
  rowIcon: { width: 32, height: 32, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  rowIconOn: { backgroundColor: 'rgba(180,121,31,0.13)' },
  rowLabel: { fontFamily: fonts.sans, fontSize: 15, lineHeight: 20, fontWeight: '500', color: colors.ink2 },
  rowLabelOn: { fontWeight: '500', color: colors.ink },
  rowSub: { fontFamily: fonts.sans, fontSize: 11, lineHeight: 15, color: colors.ink3, marginTop: 1 },
  rowMark: { width: 6, height: 6, borderRadius: 3, backgroundColor: colors.tint },
  foot: { gap: 8, paddingHorizontal: 6 },
  statusRow: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  dot: { width: 6, height: 6, borderRadius: 3 },
  statusText: { flex: 1, fontFamily: fonts.sans, fontSize: 12, lineHeight: 17, color: colors.ink2 },
  ver: { fontFamily: fonts.sans, fontSize: 11, lineHeight: 15, color: colors.ink3, ...tabular },
});