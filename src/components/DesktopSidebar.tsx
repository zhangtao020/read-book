import React, { useEffect, useRef, useState } from 'react';
import { Animated, Image, Pressable, StyleSheet, Text, View } from 'react-native';
import { fonts, radius, tabular, type Palette } from '../theme';
import { useDisplayMode, useEditorial, usePalette } from '../display';
import { useShelfVariant } from '../shelfVariant';
import { useStore } from '../store';
import { NATIVE, SPRING_SOFT, usePressScale } from '../motion';
import { SIDEBAR_W } from '../layout';
import type { TabKey } from '../types';
import { Icon, type IconName } from './Icon';

const NAV: { key: TabKey; label: string; icon: IconName }[] = [
  { key: 'shelf', label: '书架', icon: 'shelf' },
  { key: 'listen', label: '听书', icon: 'headphones' },
  { key: 'search', label: '找书', icon: 'search' },
  { key: 'me', label: '我的', icon: 'user' },
];

const ROW_H = 42;
const GAP = 4;

/**
 * Windows 桌面版左侧固定导航栏（248pt）：
 * 顶部品牌字标，中部单行导航（选中项为抬升纸面 + 左侧朱印竖条），底部书源状态小卡与版本。
 * 只做导航与状态展示，不复制任何业务逻辑。
 */
export function DesktopSidebar({ activeNovelTitle }: { activeNovelTitle?: string | null }) {
  const { colors, styles } = useThemed();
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
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={styles.brandName}>藏卷</Text>
          <Text style={styles.brandSub}>纸上有书 · 桌面版</Text>
        </View>
      </View>

      <View style={styles.rule} />

      <Text style={styles.navLabel}>浏览</Text>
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
          >
            <View style={styles.activeBar} />
          </Animated.View>
        ) : null}
        {NAV.map((n) => (
          <NavRow key={n.key} item={n} on={tab === n.key} onPress={() => setTab(n.key)} />
        ))}
      </View>

      <View style={{ flex: 1 }} />

      {activeNovelTitle ? (
        <View style={styles.nowBox}>
          <Text style={styles.nowKicker}>正在收听</Text>
          <Text style={styles.nowTitle} numberOfLines={1}>
            {activeNovelTitle}
          </Text>
        </View>
      ) : null}

      {/* 底部状态卡 */}
      <View style={styles.footCard}>
        <View style={styles.statusRow}>
          <View style={[styles.dot, { backgroundColor: bridge.ok ? colors.tint : colors.ink3 }]} />
          <Text style={styles.statusLabel}>书源</Text>
          <Text style={styles.statusVal} numberOfLines={1}>
            {bridge.ok ? `已连接${bridge.version ? ` · ${bridge.version}` : ''}` : bridge.checking ? '连接中…' : '未连接'}
          </Text>
        </View>
        <View style={styles.footRule} />
        <View style={styles.statusRow}>
          <Text style={styles.ver}>v0.9.33</Text>
          <Text style={styles.verOs}>Windows</Text>
        </View>
      </View>
    </View>
  );
}

function NavRow({ item, on, onPress }: { item: (typeof NAV)[number]; on: boolean; onPress: () => void }) {
  const { colors, styles } = useThemed();
  const { scale, onPressIn, onPressOut } = usePressScale(0.98);
  const [hover, setHover] = useState(false);
  return (
    <Animated.View style={{ transform: [{ scale }] }}>
      <Pressable
        onPress={onPress}
        onPressIn={onPressIn}
        onPressOut={onPressOut}
        onHoverIn={() => setHover(true)}
        onHoverOut={() => setHover(false)}
        style={[styles.row, hover && !on && styles.rowHover, on && styles.rowOn]}
        accessibilityRole="tab"
        accessibilityState={{ selected: on }}
        accessibilityLabel={item.label}
      >
        <View style={styles.rowIcon}>
          <Icon name={item.icon} size={18} color={on ? colors.ink : colors.ink2} />
        </View>
        <Text style={[styles.rowLabel, on && styles.rowLabelOn]} numberOfLines={1}>
          {item.label}
        </Text>
      </Pressable>
    </Animated.View>
  );
}

/** 主题化样式：跟随皮肤与日间 / 深夜色板重建（纸质书皮肤日间与书架同用编辑式纸面） */
function useThemed() {
  const base = usePalette();
  const ed = useEditorial();
  const mode = useDisplayMode();
  const variant = useShelfVariant();
  const colors = React.useMemo<Palette>(() => {
    if (variant !== 'editorial' || mode !== 'day') return base;
    return {
      ...base,
      canvas: ed.paper,
      well: ed.paper2,
      hairline: ed.hair,
      ink: ed.ink,
      ink2: ed.ink2,
      ink3: ed.ink3,
      tint: ed.seal,
      tintSoft: 'rgba(178,53,34,0.10)',
      amberWash: ed.sealSoft,
      glow: ed.paper2,
      mist: ed.paper2,
      warm: ed.paper,
      cream: ed.onInk,
      glass: ed.paperHi,
      glassClear: ed.paperSel,
      rim: ed.hair,
    };
  }, [base, ed, mode, variant]);
  const styles = React.useMemo(() => makeStyles(colors), [colors]);
  return { colors, styles };
}

const makeStyles = (colors: Palette) => StyleSheet.create({
  side: {
    width: SIDEBAR_W,
    height: '100%',
    backgroundColor: colors.warm,
    borderRightWidth: 1,
    borderRightColor: colors.hairline,
    paddingHorizontal: 16,
    paddingTop: 22,
    paddingBottom: 16,
  },
  brand: { flexDirection: 'row', alignItems: 'center', gap: 11, paddingHorizontal: 6 },
  logo: { width: 34, height: 34, borderRadius: 8 },
  brandName: {
    fontFamily: fonts.serif,
    fontSize: 20,
    lineHeight: 25,
    fontWeight: '700',
    letterSpacing: 2,
    color: colors.ink,
  },
  brandSub: { fontFamily: fonts.sans, fontSize: 11, lineHeight: 15, color: colors.ink3, marginTop: 1, letterSpacing: 0.3 },
  rule: { height: 1, backgroundColor: colors.hairline, marginTop: 18, marginBottom: 18, marginHorizontal: 6 },
  navLabel: {
    fontFamily: fonts.sans,
    fontSize: 11,
    lineHeight: 15,
    color: colors.ink3,
    letterSpacing: 1.2,
    paddingHorizontal: 10,
    marginBottom: 8,
  },
  nav: { position: 'relative', gap: GAP },
  activePill: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: ROW_H,
    borderRadius: radius.tile,
    backgroundColor: colors.glass,
    borderWidth: 1,
    borderColor: colors.hairline,
  },
  activeBar: {
    position: 'absolute',
    left: 0,
    top: 9,
    bottom: 9,
    width: 3,
    borderTopRightRadius: 2,
    borderBottomRightRadius: 2,
    backgroundColor: colors.tint,
  },
  row: {
    height: ROW_H,
    borderRadius: radius.tile,
    paddingHorizontal: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  rowHover: { backgroundColor: colors.tintSoft },
  rowOn: {},
  rowIcon: { width: 24, height: 24, alignItems: 'center', justifyContent: 'center' },
  rowLabel: { fontFamily: fonts.sans, fontSize: 14.5, lineHeight: 20, fontWeight: '500', color: colors.ink2 },
  rowLabelOn: { fontWeight: '600', color: colors.ink },

  nowBox: {
    marginHorizontal: 2,
    marginBottom: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: radius.tile,
    backgroundColor: colors.glass,
    borderWidth: 1,
    borderColor: colors.hairline,
  },
  nowKicker: { fontFamily: fonts.sans, fontSize: 10.5, lineHeight: 14, color: colors.tint, letterSpacing: 0.6 },
  nowTitle: { fontFamily: fonts.sans, fontSize: 13, lineHeight: 18, fontWeight: '600', color: colors.ink, marginTop: 3 },

  footCard: {
    paddingHorizontal: 12,
    paddingVertical: 11,
    borderRadius: radius.tile,
    backgroundColor: colors.glass,
    borderWidth: 1,
    borderColor: colors.hairline,
  },
  statusRow: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  dot: { width: 6, height: 6, borderRadius: 3 },
  statusLabel: { fontFamily: fonts.sans, fontSize: 12, lineHeight: 17, color: colors.ink2 },
  statusVal: { flex: 1, textAlign: 'right', fontFamily: fonts.sans, fontSize: 12, lineHeight: 17, color: colors.ink, ...tabular },
  footRule: { height: 1, backgroundColor: colors.hairline, marginVertical: 8 },
  ver: { fontFamily: fonts.sans, fontSize: 11.5, lineHeight: 15, color: colors.ink2, ...tabular },
  verOs: { flex: 1, textAlign: 'right', fontFamily: fonts.sans, fontSize: 11.5, lineHeight: 15, color: colors.ink3 },
});