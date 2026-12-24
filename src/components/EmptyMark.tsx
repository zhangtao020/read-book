import React, { useEffect, useRef } from 'react';
import { Animated, Easing, StyleSheet, View } from 'react-native';
import { radius, type Palette } from '../theme';
import { usePalette } from '../display';
import { EASE_INOUT, NATIVE } from '../motion';

/**
 * 空态标记（原生端）：与 Web 端 Lottie「墨滴涟漪」等价的 Animated 实现——中心琥珀点 + 向外扩散淡出的细环。
 * Web 端会优先加载同目录的 EmptyMark.web.tsx（lottie-web 矢量渲染）。
 */
export function EmptyMark({ size = 104 }: { size?: number }) {
  const { colors, styles } = useThemed();
  const ring = useRef(new Animated.Value(0)).current;
  const breathe = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    const loop = Animated.loop(
      Animated.timing(ring, { toValue: 1, duration: 1450, easing: Easing.out(Easing.quad), useNativeDriver: NATIVE })
    );
    const br = Animated.loop(
      Animated.sequence([
        Animated.timing(breathe, { toValue: 1, duration: 620, easing: EASE_INOUT, useNativeDriver: NATIVE }),
        Animated.timing(breathe, { toValue: 0, duration: 620, easing: EASE_INOUT, useNativeDriver: NATIVE }),
      ])
    );
    loop.start();
    br.start();
    return () => {
      loop.stop();
      br.stop();
    };
  }, [ring, breathe]);

  const ringSize = size * 0.72;
  return (
    <View style={[styles.root, { width: size, height: size }]} testID="empty-mark">
      <Animated.View
        style={{
          position: 'absolute',
          width: ringSize,
          height: ringSize,
          borderRadius: ringSize / 2,
          borderWidth: 1.5,
          borderColor: colors.tint,
          opacity: ring.interpolate({ inputRange: [0, 0.15, 1], outputRange: [0, 0.85, 0] }),
          transform: [{ scale: ring.interpolate({ inputRange: [0, 1], outputRange: [0.38, 1.2] }) }],
        }}
      />
      <Animated.View
        style={[
          styles.dot,
          { transform: [{ scale: breathe.interpolate({ inputRange: [0, 1], outputRange: [0.86, 1.14] }) }] },
        ]}
      />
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
  root: { alignItems: 'center', justifyContent: 'center' },
  dot: { width: 10, height: 10, borderRadius: radius.pill, backgroundColor: colors.tint },
});