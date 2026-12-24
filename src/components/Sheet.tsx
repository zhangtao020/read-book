import React, { useEffect, useRef, useState } from 'react';
import { Animated, Keyboard, Modal, Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { colors, MAX_WIDTH, radius } from '../theme';
import { DUR, EASE_OUT, NATIVE, SPRING_SOFT } from '../motion';
import { useIsDesktop } from '../layout';
import { INK_INK3, INK_PAPER_GLASS, INK_PAPER_LINE, useInkMode } from '../ink';
import { useNightMode } from '../display';
import { InkGrain } from './InkGrain';

type Props = {
  visible: boolean;
  onClose: () => void;
  /** 退场动画结束且 Modal 已卸载后触发（用于等前一个 Modal 完全收起再打开下一个，避免 iOS 叠层卡死） */
  onClosed?: () => void;
  children: React.ReactNode;
};

/**
 * 底部弹层：顶部大圆角面板 + 36×5pt 抓杆。
 * - Modal 用 animationType="none"，由 Animated 负责遮罩淡入与面板位移：
 *   iOS 用弹簧（带回弹、跟手，类似系统 sheet），Android 用 EASE_OUT 时间曲线（Material 风格），桌面/Web 居中淡入。
 * - 软键盘弹出时整体上移，并压缩面板最大高度，避免输入框被键盘遮挡。
 * - 底部内容留出安全区距离，避免最后一行与手势条 / 底部页签重叠。
 */
export function Sheet({ visible, onClose, onClosed, children }: Props) {
  const desktop = useIsDesktop();
  const insets = useSafeAreaInsets();
  const ink = useInkMode();
  const night = useNightMode();
  const isIOS = Platform.OS === 'ios';
  const [mounted, setMounted] = useState(visible);
  const [kb, setKb] = useState(0);
  const backdrop = useRef(new Animated.Value(0)).current;
  const panel = useRef(new Animated.Value(0)).current;
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const onClosedRef = useRef(onClosed);
  onClosedRef.current = onClosed;

  // 软键盘高度（原生端）
  useEffect(() => {
    if (Platform.OS === 'web') return;
    const showEvent = isIOS ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent = isIOS ? 'keyboardWillHide' : 'keyboardDidHide';
    const showSub = Keyboard.addListener(showEvent, (e) => {
      setKb(e?.endCoordinates?.height ?? 0);
    });
    const hideSub = Keyboard.addListener(hideEvent, () => setKb(0));
    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, [isIOS]);

  useEffect(() => {
    if (visible) {
      setMounted(true);
      backdrop.stopAnimation();
      panel.stopAnimation();
      backdrop.setValue(0);
      panel.setValue(0);
      Animated.timing(backdrop, { toValue: 1, duration: DUR.base, easing: EASE_OUT, useNativeDriver: NATIVE }).start();
      if (desktop) {
        Animated.timing(panel, { toValue: 1, duration: DUR.base, easing: EASE_OUT, useNativeDriver: NATIVE }).start();
      } else if (isIOS) {
        Animated.spring(panel, { toValue: 1, useNativeDriver: NATIVE, ...SPRING_SOFT }).start();
      } else {
        Animated.timing(panel, { toValue: 1, duration: DUR.base, easing: EASE_OUT, useNativeDriver: NATIVE }).start();
      }
    } else if (mounted) {
      backdrop.stopAnimation();
      panel.stopAnimation();
      Animated.timing(backdrop, { toValue: 0, duration: isIOS ? 200 : DUR.fast, easing: EASE_OUT, useNativeDriver: NATIVE }).start();
      Animated.timing(panel, { toValue: 0, duration: isIOS ? 200 : DUR.fast, easing: EASE_OUT, useNativeDriver: NATIVE }).start(
        ({ finished }) => {
          if (finished) {
            setMounted(false);
            setKb(0);
            onClosedRef.current?.();
          }
        },
      );
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);

  // Web 端支持按 Esc 关闭弹层
  useEffect(() => {
    if (!visible || Platform.OS !== 'web' || typeof window === 'undefined') return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCloseRef.current();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [visible]);

  if (!mounted) return null;

  const lift = desktop ? 20 : isIOS ? 104 : 64;
  const translateY = panel.interpolate({ inputRange: [0, 1], outputRange: [lift, 0] });
  const kbOn = kb > 0;
  const bottomPad = kbOn ? 24 : Math.max(insets.bottom, 16) + 20;

  return (
    <Modal visible transparent animationType="none" onRequestClose={() => onCloseRef.current()} statusBarTranslucent>
      <View style={[styles.root, desktop && styles.rootDesk, !desktop && kbOn ? { paddingBottom: kb } : null]}>
        <Animated.View pointerEvents={visible ? 'auto' : 'none'} style={[styles.backdrop, night && styles.backdropNight, { opacity: backdrop }]}>
          {/* onPressIn 兜底 iOS Safari：触点在遮罩上按下即关闭，不等 click 合成；只绑定一次避免重复触发 */}
          <Pressable
            style={styles.fill}
            onPressIn={() => onCloseRef.current()}
            accessibilityRole="button"
            accessibilityLabel="关闭"
          />
        </Animated.View>
        <Animated.View
          style={[
            styles.sheet,
            ink && styles.sheetInk,
            night && styles.sheetNight,
            desktop && styles.sheetDesk,
            !desktop && kbOn ? styles.sheetKb : null,
            { opacity: backdrop, transform: [{ translateY }] },
          ]}
        >
          {desktop ? null : <View style={[styles.grab, ink && styles.grabInk, night && styles.grabNight]} />}
          <ScrollView
            bounces={false}
            showsVerticalScrollIndicator={false}
            contentContainerStyle={{ paddingBottom: bottomPad }}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode={isIOS ? 'interactive' : 'on-drag'}
          >
            {children}
          </ScrollView>
        </Animated.View>
        {ink ? <InkGrain /> : null}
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
    // Web 端使用标准 CSS 投影；RN 的 shadowOpacity 在 Web 上会被忽略成硬黑边
    ...(Platform.OS === 'web'
      ? ({ boxShadow: '0 -6px 28px rgba(26,25,22,0.12)' } as any)
      : {
          shadowColor: '#1A1916',
          shadowOpacity: 0.10,
          shadowRadius: 24,
          shadowOffset: { width: 0, height: -8 },
          elevation: 16,
        }),
  },
  sheetKb: { maxHeight: '78%' },
  sheetInk: { backgroundColor: INK_PAPER_GLASS, borderColor: INK_PAPER_LINE },
  grabInk: { backgroundColor: INK_INK3 },
  /* 深夜模式：暖夜抬升纸面 + 35% 暖灰边框 + 加深遮罩 */
  backdropNight: { backgroundColor: 'rgba(8,7,5,0.58)' },
  sheetNight: {
    backgroundColor: '#2A241C',
    borderColor: '#40382C',
    ...(Platform.OS === 'web'
      ? ({ boxShadow: '0 -8px 32px rgba(0,0,0,0.55)' } as any)
      : { shadowColor: '#000000', shadowOpacity: 0.4, shadowRadius: 24 }),
  },
  grabNight: { backgroundColor: '#6E6452' },
  rootDesk: { justifyContent: 'center' },
  sheetDesk: {
    maxWidth: 600,
    borderRadius: radius.hero,
    borderWidth: 0.75,
    borderBottomWidth: 0.75,
    ...(Platform.OS === 'web'
      ? ({ boxShadow: '0 16px 32px rgba(26,25,22,0.14)' } as any)
      : { shadowOffset: { width: 0, height: 16 } }),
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