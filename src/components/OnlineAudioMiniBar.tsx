import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { onlineAudioSession, type OnlineAudioSnapshot } from '../audio/onlineSession';
import { formatDuration } from '../audio/onlineAudio';
import { floatingShadow, fonts, radius, type Palette } from '../theme';
import { usePalette } from '../display';
import { Icon } from './Icon';

/**
 * 在线听书迷你播放条：离开阅读器后仍能控制当前这一集（播放 / 暂停 / 停止）。
 * 播放会话独立于阅读器，这里只是控制入口。
 */
export function OnlineAudioMiniBar({
  snap,
  bottom,
  desktop,
  onOpen,
}: {
  snap: OnlineAudioSnapshot;
  bottom: number;
  desktop?: boolean;
  onOpen: () => void;
}) {
  const { colors, styles } = useThemed();
  const playing = snap.phase === 'playing';
  const status = snap.phase === 'loading' ? '正在加载…' : snap.phase === 'paused' ? '已暂停' : '正在播放';
  const pct = snap.durationSec > 0 ? Math.max(0, Math.min(100, Math.round((snap.positionSec / snap.durationSec) * 100))) : 0;

  return (
    <View pointerEvents="box-none" style={[styles.layer, { bottom }]}>
      <View style={[styles.bar, desktop && styles.barDesk]}>
        <Pressable
          style={styles.main}
          onPress={onOpen}
          accessibilityRole="button"
          accessibilityLabel={`打开 ${snap.bookTitle} 在线听书`}
        >
          <View style={styles.iconWrap}>
            <Icon name="headphones" size={17} color={colors.tint} />
          </View>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={styles.title} numberOfLines={1}>
              {snap.chapterTitle || snap.title}
            </Text>
            <Text style={styles.sub} numberOfLines={1}>
              {status} · {snap.bookTitle} · {formatDuration(snap.positionSec)}/{formatDuration(snap.durationSec)}
              {snap.offline ? ' · 离线' : ''}
            </Text>
          </View>
        </Pressable>
        <Pressable
          style={({ pressed }) => [styles.btn, pressed && { opacity: 0.55 }]}
          onPress={() => onlineAudioSession.toggle()}
          accessibilityRole="button"
          accessibilityLabel={playing ? '暂停' : '继续播放'}
          hitSlop={4}
        >
          <Icon name={playing ? 'pause' : 'play'} size={18} color={colors.ink} />
        </Pressable>
        <Pressable
          style={({ pressed }) => [styles.btn, pressed && { opacity: 0.55 }]}
          onPress={() => onlineAudioSession.stop()}
          accessibilityRole="button"
          accessibilityLabel="停止播放"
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
    zIndex: 26,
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
