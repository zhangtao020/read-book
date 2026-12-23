import React, { useEffect, useRef } from 'react';
import { Animated, Pressable, StyleSheet, Text, View } from 'react-native';
import { colors, floatingShadow, fonts, radius } from '../theme';
import { EASE_OUT, NATIVE, usePressScale } from '../motion';
import { Icon } from './Icon';

type Props = {
  /** 正在播放（用于外圈脉冲与状态点）；暂停 / 加载中不脉冲 */
  playing: boolean;
  /** 暂停状态（仅用于无障碍描述） */
  paused?: boolean;
  onPress: () => void;
  /** 主标题：书籍 / 有声书名称；加锁书籍由外层传入脱敏文案 */
  title?: string;
  /** 副标题：朗读 / 播放状态与章节信息 */
  subtitle?: string;
  /** 书籍已加锁时由外层传入不暴露书名的说明 */
  accessibilityLabel?: string;
  testID?: string;
};

/**
 * 首页后台音频快捷入口：
 * - 仅在有后台音频（阅读器朗读 / 阅读器在线听书 / 听书 Tab 在线有声书）时出现，浮在右下角、底部页签上方；
 * - 纸面胶囊：墨色耳机圆钮 + 书名 / 播放状态 + 右箭头，明确提示可点击回到对应页面；
 * - 加锁书籍不展示书名；点击由外层决定打开阅读器、听书章节页，加锁书籍先验证密码。
 */
export function FloatingAudioButton({
  playing,
  paused,
  onPress,
  title,
  subtitle,
  accessibilityLabel,
  testID,
}: Props) {
  const { scale, onPressIn, onPressOut } = usePressScale(0.96);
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

  const ringScale = pulse.interpolate({ inputRange: [0, 1], outputRange: [1, 1.42] });
  const ringOpacity = pulse.interpolate({ inputRange: [0, 1], outputRange: [0.34, 0] });

  return (
    <View style={styles.root}>
      <Animated.View style={[styles.scaleWrap, { transform: [{ scale }] }]}>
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
          style={({ pressed }) => [styles.pill, pressed && { opacity: 0.9 }]}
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
              <Icon name="headphones" size={19} color={colors.cream} strokeWidth={1.8} />
            </View>
            <View
              style={[
                styles.dot,
                { backgroundColor: paused ? 'rgba(255,251,240,0.42)' : colors.tint },
              ]}
            />
          </View>
          <View style={styles.copy}>
            <Text style={styles.title} numberOfLines={1}>
              {title || (paused ? '后台音频已暂停' : '后台正在播放')}
            </Text>
            <Text style={styles.subtitle} numberOfLines={1}>
              {subtitle || '点击返回对应页面'}
            </Text>
          </View>
          <Icon name="chevron" size={17} color={colors.ink2} strokeWidth={1.8} />
        </Pressable>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    width: '100%',
    alignItems: 'flex-end',
  },
  scaleWrap: {
    width: '100%',
    maxWidth: 360,
    alignItems: 'flex-end',
  },
  pill: {
    width: '100%',
    minHeight: 54,
    borderRadius: radius.hero,
    backgroundColor: colors.glass,
    borderWidth: 0.75,
    borderColor: colors.rim,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingLeft: 8,
    paddingRight: 12,
    paddingVertical: 7,
    ...floatingShadow,
  },
  iconWrap: {
    width: 38,
    height: 38,
    alignItems: 'center',
    justifyContent: 'center',
  },
  ring: {
    position: 'absolute',
    left: 1,
    top: 1,
    right: 1,
    bottom: 1,
    borderRadius: 18,
    borderWidth: 1.5,
    borderColor: colors.tint,
  },
  iconBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: colors.ink,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dot: {
    position: 'absolute',
    top: 2,
    right: 2,
    width: 8,
    height: 8,
    borderRadius: 4,
    borderWidth: 1.5,
    borderColor: colors.glass,
  },
  copy: {
    flex: 1,
    minWidth: 0,
  },
  title: {
    fontFamily: fonts.sans,
    fontSize: 13.5,
    lineHeight: 18,
    fontWeight: '600',
    color: colors.ink,
  },
  subtitle: {
    fontFamily: fonts.sans,
    fontSize: 11.5,
    lineHeight: 16,
    marginTop: 1,
    color: colors.ink2,
  },
});