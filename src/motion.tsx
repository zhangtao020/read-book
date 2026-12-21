import React, { useEffect, useRef, useState } from 'react';
import {
  Animated,
  Easing,
  Platform,
  Pressable,
  type PressableProps,
  type StyleProp,
  type ViewStyle,
} from 'react-native';

/**
 * 动效基础件（对应 React Bits / Motion Primitives / Animate UI 的思路，用 RN 自带 Animated 实现，无原生依赖，可直接热更新）：
 * - 一条缓动曲线、三档时长；弹簧不过冲（damping 22+），符合 iOS Native 的克制手感
 * - Rise：入场淡入 + 上浮，主内容进场用一次，块与块之间小错峰
 * - usePressScale：按压缩放，松手回弹
 * - useTweenedNumber：数字滚动（CountUp）
 * - Pulse：骨架屏的呼吸式明暗
 */

export const NATIVE = Platform.OS !== 'web';
export const EASE_OUT = Easing.bezier(0.22, 1, 0.36, 1);
export const EASE_INOUT = Easing.inOut(Easing.sin);
export const DUR = { fast: 160, base: 260, slow: 420 };
/** 不回弹的弹簧：iOS 式"稳稳落位" */
export const SPRING = { damping: 24, stiffness: 260, mass: 0.9 } as const;
export const SPRING_SOFT = { damping: 22, stiffness: 200, mass: 0.9 } as const;

/** 入场：淡入 + 上浮 distance，delay 用来做小错峰 */
export function Rise({
  children,
  delay = 0,
  distance = 10,
  duration = DUR.slow,
  style,
}: {
  children: React.ReactNode;
  delay?: number;
  distance?: number;
  duration?: number;
  style?: StyleProp<ViewStyle>;
}) {
  const v = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const anim = Animated.timing(v, {
      toValue: 1,
      duration,
      delay,
      easing: EASE_OUT,
      useNativeDriver: NATIVE,
    });
    anim.start();
    return () => anim.stop();
  }, [v, delay, duration]);
  return (
    <Animated.View
      style={[
        style,
        {
          opacity: v,
          transform: [{ translateY: v.interpolate({ inputRange: [0, 1], outputRange: [distance, 0] }) }],
        },
      ]}
    >
      {children}
    </Animated.View>
  );
}

/** 按压缩放：返回 scale 与 onPressIn / onPressOut，套在 Pressable 上 */
export function usePressScale(to = 0.96, spring: typeof SPRING | typeof SPRING_SOFT = SPRING) {
  const scale = useRef(new Animated.Value(1)).current;
  const onPressIn = () => {
    Animated.spring(scale, { toValue: to, useNativeDriver: NATIVE, ...spring }).start();
  };
  const onPressOut = () => {
    Animated.spring(scale, { toValue: 1, useNativeDriver: NATIVE, ...spring }).start();
  };
  return { scale, onPressIn, onPressOut };
}

/** 带按压回弹的 Pressable：外层做缩放，内层是真正的可点击区域 */
export function ScalePressable({
  children,
  scaleTo = 0.96,
  style,
  wrapStyle,
  ...rest
}: PressableProps & {
  children: React.ReactNode;
  scaleTo?: number;
  style?: PressableProps['style'];
  wrapStyle?: StyleProp<ViewStyle>;
}) {
  const { scale, onPressIn, onPressOut } = usePressScale(scaleTo);
  return (
    <Animated.View style={[wrapStyle, { transform: [{ scale }] }]}>
      <Pressable {...rest} onPressIn={onPressIn} onPressOut={onPressOut} style={style}>
        {children}
      </Pressable>
    </Animated.View>
  );
}

/**
 * 数字滚动：value 变化时从旧值补间到新值（首次从 0 开始），返回四舍五入后的整数。
 */
export function useTweenedNumber(value: number, duration = 640, fromZero = true): number {
  const [shown, setShown] = useState(fromZero ? 0 : value);
  const anim = useRef(new Animated.Value(fromZero ? 0 : value)).current;
  const first = useRef(true);

  useEffect(() => {
    if (first.current) {
      first.current = false;
    }
    const id = anim.addListener(({ value: v }) => setShown(Math.round(v)));
    const t = Animated.timing(anim, {
      toValue: value,
      duration,
      easing: EASE_OUT,
      useNativeDriver: false,
    });
    t.start();
    return () => {
      t.stop();
      anim.removeListener(id);
    };
  }, [value, duration, anim]);

  return shown;
}

/** 数字变化时的轻微弹入（用于字号步进器等小数字） */
export function PopNumber({
  value,
  style,
  children,
}: {
  value: number | string;
  style?: any;
  children?: React.ReactNode;
}) {
  const scale = useRef(new Animated.Value(1)).current;
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    scale.setValue(0.82);
    Animated.spring(scale, { toValue: 1, useNativeDriver: NATIVE, damping: 15, stiffness: 320, mass: 0.6 }).start();
  }, [value, scale]);
  return <Animated.Text style={[style, { transform: [{ scale }] }]}>{children ?? value}</Animated.Text>;
}

/** 骨架屏呼吸：opacity 在 min 与 1 之间缓慢往返（只在加载时存在，不是常驻动画） */
export function Pulse({
  children,
  min = 0.5,
  duration = 760,
  style,
}: {
  children: React.ReactNode;
  min?: number;
  duration?: number;
  style?: StyleProp<ViewStyle>;
}) {
  const v = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(v, { toValue: min, duration, easing: EASE_INOUT, useNativeDriver: NATIVE }),
        Animated.timing(v, { toValue: 1, duration, easing: EASE_INOUT, useNativeDriver: NATIVE }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [v, min, duration]);
  return <Animated.View style={[style, { opacity: v }]}>{children}</Animated.View>;
}