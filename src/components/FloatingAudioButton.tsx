import React, { useEffect, useRef } from 'react';
import { Animated, Pressable, StyleSheet, View } from 'react-native';
import { floatingShadow, type Palette } from '../theme';
import { usePalette } from '../display';
import { EASE_OUT, NATIVE, usePressScale } from '../motion';
import { Icon } from './Icon';

type Props = {
  /** 正在播放（用于外圈脉冲与状态点）；暂停 / 加载中不脉冲 */
  playing: boolean;
  /** 暂停状态（用于状态点与无障碍描述） */
  paused?: boolean;
  onPress: () => void;
  /** 无障碍描述：书名 / 加锁脱敏文案 / 播放状态 */
  accessibilityLabel?: string;
  testID?: string;
};

/**
 * 后台音频悬浮入口（书架 / 找书 / 我的等页签统一使用同一个组件）：
 * - 只显示一个圆形耳机 icon，不再展开长胶囊书名条，避免遮挡书籍列表；
 * - 播放时外圈脉冲，暂停时状态点变灰；点击由外层决定打开阅读器 / 听书章节页；
 * - 加锁书籍不展示书名；完整文案放到 accessibilityLabel 供读屏使用。
 */
export function FloatingAudioButton({ playing, paused, onPress, accessibilityLabel, testID }: Props) {
  const { colors, styles } = useThemed();
  const { scale, onPressIn, onPressOut } = usePressScale(0.94);
  const pulse = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (!playing) {
      pulse.stopAnimation();
      pulse.setValue(0);
      return;
    }
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, {
          toValue: 1,
          duration: 1500,
          easing: EASE_OUT,
          useNativeDriver: NATIVE,
        }),
        Animated.timing(pulse, { toValue: 0, duration: 0, useNativeDriver: NATIVE }),
      ])
    );
    loop.start();
    return () => {
      loop.stop();
    };
  }, [playing, pulse]);

  const ringScale = pulse.interpolate({ inputRange: [0, 1], outputRange: [1, 1.38] });
  const ringOpacity = pulse.interpolate({ inputRange: [0, 1], outputRange: [0.34, 0] });

  return (
    <View style={styles.root}>
      <Animated.View style={{ transform: [{ scale }] }}>
        <Pressable
          testID={testID || 'home-audio-float'}
          onPress={onPress}
          onPressIn={onPressIn}
          onPressOut={onPressOut}
          accessibilityRole="button"
          accessibilityLabel={
            accessibilityLabel ||
            (paused ? '后台音频已暂停，点击返回对应页面' : '后台正在播放音频，点击返回对应页面')
          }
          style={({ pressed }) => [styles.btn, pressed && { opacity: 0.9 }]}
          hitSlop={6}
        >
          <View style={styles.iconWrap}>
            {playing ? (
              <Animated.View
                pointerEvents="none"
                style={[styles.ring, { opacity: ringOpacity, transform: [{ scale: ringScale }] }]}
              />
            ) : null}
            <View style={styles.iconBtn}>
              <Icon name="headphones" size={21} color={colors.cream} strokeWidth={1.8} />
            </View>
            <View
              style={[
                styles.dot,
                { backgroundColor: paused ? 'rgba(103,98,89,0.45)' : colors.tint },
              ]}
            />
          </View>
        </Pressable>
      </Animated.View>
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
  root: {
    alignItems: 'flex-end',
    justifyContent: 'flex-end',
  },
  btn: {
    width: 52,
    height: 52,
    borderRadius: 26,
    backgroundColor: colors.glass,
    borderWidth: 0.75,
    borderColor: colors.rim,
    alignItems: 'center',
    justifyContent: 'center',
    ...floatingShadow,
  },
  iconWrap: {
    width: 40,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
  },
  ring: {
    position: 'absolute',
    left: 0,
    top: 0,
    right: 0,
    bottom: 0,
    borderRadius: 20,
    borderWidth: 1.5,
    borderColor: colors.tint,
  },
  iconBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: colors.ink,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dot: {
    position: 'absolute',
    top: 0,
    right: 0,
    width: 9,
    height: 9,
    borderRadius: 4.5,
    borderWidth: 1.5,
    borderColor: colors.glass,
  },
});