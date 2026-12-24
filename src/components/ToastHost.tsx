import React, { useEffect, useRef, useState } from 'react';
import { Animated, StyleSheet, Text, View } from 'react-native';
import { fonts, radius, type Palette } from '../theme';
import { usePalette } from '../display';
import { useStore } from '../store';
import { DUR, EASE_OUT, NATIVE } from '../motion';

/** 全局轻提示：悬浮在标签栏上方，墨色胶囊 + 画布色文字，淡入并上浮，自动淡出 */
export function ToastHost() {
  const { colors, styles } = useThemed();
  const { toast } = useStore();
  const [msg, setMsg] = useState('');
  const v = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (!toast) return;
    setMsg(toast.msg);
    v.stopAnimation();
    Animated.spring(v, { toValue: 1, useNativeDriver: NATIVE, damping: 22, stiffness: 280, mass: 0.8 }).start();
    const t = setTimeout(() => {
      Animated.timing(v, { toValue: 0, duration: DUR.fast, easing: EASE_OUT, useNativeDriver: NATIVE }).start();
    }, 2100);
    return () => clearTimeout(t);
  }, [toast, v]);

  return (
    <View pointerEvents="none" style={styles.wrap}>
      <Animated.View
        style={[
          styles.bubble,
          {
            opacity: v,
            transform: [{ translateY: v.interpolate({ inputRange: [0, 1], outputRange: [10, 0] }) }],
          },
        ]}
      >
        <Text style={styles.text}>{msg}</Text>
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
  wrap: {
    position: 'absolute',
    left: 20,
    right: 20,
    bottom: 108,
    alignItems: 'center',
    zIndex: 90,
    elevation: 30,
  },
  bubble: {
    maxWidth: '100%',
    backgroundColor: colors.ink,
    paddingHorizontal: 18,
    paddingVertical: 12,
    borderRadius: radius.control,
    shadowColor: '#1A1916',
    shadowOpacity: 0.12,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 4 },
  },
  text: {
    color: colors.canvas,
    fontSize: 15,
    lineHeight: 21,
    fontWeight: '500',
    fontFamily: fonts.sans,
    textAlign: 'center',
  },
});
