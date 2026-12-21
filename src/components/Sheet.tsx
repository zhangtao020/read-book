import React, { useEffect, useRef, useState } from 'react';
import { Animated, Modal, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { colors, MAX_WIDTH, radius } from '../theme';
import { DUR, EASE_OUT, NATIVE } from '../motion';
import { useIsDesktop } from '../layout';

type Props = {
  visible: boolean;
  onClose: () => void;
  children: React.ReactNode;
};

/**
 * 底部弹层：28pt 顶部圆角面板 + 36×5pt 抓杆。
 * 离场也要有动画：Modal 用 animationType="none"，由 Animated 负责遮罩淡入与面板上浮（EASE_OUT，无回弹）。
 */
export function Sheet({ visible, onClose, children }: Props) {
  const desktop = useIsDesktop();
  const [mounted, setMounted] = useState(visible);
  const v = useRef(new Animated.Value(0)).current;
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (visible) {
      setMounted(true);
      v.stopAnimation();
      v.setValue(0);
      Animated.timing(v, { toValue: 1, duration: DUR.base, easing: EASE_OUT, useNativeDriver: NATIVE }).start();
    } else if (mounted) {
      Animated.timing(v, { toValue: 0, duration: DUR.fast, easing: EASE_OUT, useNativeDriver: NATIVE }).start(({ finished }) => {
        if (finished) setMounted(false);
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);

  if (!mounted) return null;

  const translateY = v.interpolate({ inputRange: [0, 1], outputRange: [desktop ? 20 : 56, 0] });

  return (
    <Modal visible transparent animationType="none" onRequestClose={() => onCloseRef.current()} statusBarTranslucent>
      <View style={[styles.root, desktop && styles.rootDesk]}>
        <Animated.View pointerEvents={visible ? 'auto' : 'none'} style={[styles.backdrop, { opacity: v }]}>
          <Pressable style={styles.fill} onPress={() => onCloseRef.current()} accessibilityLabel="关闭" />
        </Animated.View>
        <Animated.View style={[styles.sheet, desktop && styles.sheetDesk, { opacity: v, transform: [{ translateY }] }]}>
          {desktop ? null : <View style={styles.grab} />}
          <ScrollView
            bounces={false}
            showsVerticalScrollIndicator={false}
            contentContainerStyle={{ paddingBottom: 24 }}
            keyboardShouldPersistTaps="handled"
          >
            {children}
          </ScrollView>
        </Animated.View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    justifyContent: 'flex-end',
    alignItems: 'center',
  },
  fill: { flex: 1 },
  backdrop: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'rgba(17,17,19,0.26)',
  },
  sheet: {
    width: '100%',
    maxWidth: MAX_WIDTH,
    maxHeight: '90%',
    backgroundColor: '#FCFBF7',
    borderTopLeftRadius: radius.hero,
    borderTopRightRadius: radius.hero,
    borderWidth: 0.75,
    borderBottomWidth: 0,
    borderColor: colors.hairline,
    shadowColor: '#1A1916',
    shadowOpacity: 0.10,
    shadowRadius: 24,
    shadowOffset: { width: 0, height: -8 },
    elevation: 16,
  },
  rootDesk: { justifyContent: 'center' },
  sheetDesk: {
    maxWidth: 600,
    borderRadius: radius.hero,
    borderWidth: 0.75,
    borderBottomWidth: 0.75,
    shadowOffset: { width: 0, height: 16 },
  },
  grab: {
    alignSelf: 'center',
    width: 36,
    height: 5,
    borderRadius: 2.5,
    backgroundColor: colors.ink3,
    marginTop: 10,
  },
});
