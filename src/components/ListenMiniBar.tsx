import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { listenSession, type ListenSnapshot } from '../audio/listenSession';
import { floatingShadow, fonts, radius, type Palette } from '../theme';
import { usePalette } from '../display';
import { Icon } from './Icon';

/**
 * 原生端听书迷你播放条：离开阅读器后仍能看到当前书目、暂停/继续或停止。
 * 点击文字重新进入阅读器；Web / H5 由于无法真正后台播放，不展示该条。
 */
export function ListenMiniBar({
  snap,
  bottom,
  desktop,
  onOpen,
}: {
  snap: ListenSnapshot;
  bottom: number;
  desktop?: boolean;
  onOpen: () => void;
}) {
  const { colors, styles } = useThemed();
  const playing = snap.phase === 'playing';
  const status = snap.phase === 'loading' ? '正在准备语音…' : snap.phase === 'paused' ? '已暂停' : '正在朗读';
  const pct =
    snap.chunkTotal > 0 ? Math.max(0, Math.min(100, Math.round(((snap.chunkIndex + 1) / snap.chunkTotal) * 100))) : 0;

  return (
    <View pointerEvents="box-none" style={[styles.layer, { bottom }]}>
      <View style={[styles.bar, desktop && styles.barDesk]}>
        <Pressable
          style={styles.main}
          onPress={onOpen}
          accessibilityRole="button"
          accessibilityLabel={`继续阅读 ${snap.bookTitle}`}
        >
          <View style={styles.iconWrap}>
            <Icon name="headphones" size={17} color={colors.tint} />
          </View>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={styles.title} numberOfLines={1}>
              {snap.bookTitle}
            </Text>
            <Text style={styles.sub} numberOfLines={1}>
              {status} · {snap.chapterTitle} · {Math.min(snap.chunkTotal, snap.chunkIndex + 1)}/{snap.chunkTotal}
            </Text>
          </View>
        </Pressable>
        <Pressable
          style={({ pressed }) => [styles.btn, pressed && { opacity: 0.55 }]}
          onPress={() => listenSession.toggle()}
          accessibilityRole="button"
          accessibilityLabel={playing ? '暂停朗读' : '继续朗读'}
          hitSlop={4}
        >
          <Icon name={playing ? 'pause' : 'play'} size={18} color={colors.ink} />
        </Pressable>
        <Pressable
          style={({ pressed }) => [styles.btn, pressed && { opacity: 0.55 }]}
          onPress={() => listenSession.stop()}
          accessibilityRole="button"
          accessibilityLabel="停止朗读"
          hitSlop={4}
        >
          <Icon name="close" size={17} color={colors.ink2} />
        </Pressable>
        <View pointerEvents="none" style={styles.progressTrack}>
          <View style={[styles.progressFill, { width: `${pct}%` }]} />
        </View>
      </View>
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
  layer: {
    position: 'absolute',
    left: 20,
    right: 20,
    zIndex: 25,
    alignItems: 'center',
  },
  bar: {
    width: '100%',
    maxWidth: 480,
    minHeight: 56,
    borderRadius: radius.panel,
    backgroundColor: colors.glass,
    borderWidth: 0.75,
    borderColor: colors.rim,
    flexDirection: 'row',
    alignItems: 'center',
    paddingLeft: 10,
    paddingRight: 6,
    overflow: 'hidden',
    ...floatingShadow,
  },
  barDesk: {
    alignSelf: 'flex-end',
    width: 420,
    maxWidth: '100%',
  },
  main: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    paddingVertical: 8,
  },
  iconWrap: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: colors.well,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: {
    fontFamily: fonts.sans,
    fontSize: 13.5,
    lineHeight: 18,
    fontWeight: '600',
    color: colors.ink,
  },
  sub: {
    fontFamily: fonts.sans,
    fontSize: 11,
    lineHeight: 15,
    marginTop: 1,
    color: colors.ink2,
  },
  btn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  progressTrack: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    height: 2,
    backgroundColor: colors.well,
  },
  progressFill: {
    height: 2,
    backgroundColor: colors.tint,
  },
});