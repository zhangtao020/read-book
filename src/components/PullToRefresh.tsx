import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  Platform,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { fonts, type Palette } from '../theme';
import { usePalette } from '../display';

const THRESHOLD = 58;
const MAX_PULL = 104;

type Phase = 'idle' | 'pull' | 'ready' | 'refreshing' | 'error';

/**
 * 手机 H5 的下拉刷新容器：包在主页面（书架 / 找书 / 我的）外层。
 * 仅 Web 生效：用原生 touch 事件在页面处于顶部时接管向下手势，下拉超过阈值松手触发 onRefresh；
 * 阅读器与底部弹层不在这个 DOM 容器内，不会误触发。原生端直接渲染子节点。
 */
export function PullToRefresh({
  enabled = true,
  onRefresh,
  children,
}: {
  enabled?: boolean;
  onRefresh: () => Promise<void> | void;
  children: React.ReactNode;
}) {
  const { colors, styles } = useThemed();
  const insets = useSafeAreaInsets();
  const hostRef = useRef<unknown>(null);
  const pull = useRef(new Animated.Value(0)).current;
  const [phase, setPhaseState] = useState<Phase>('idle');
  const [errorMsg, setErrorMsg] = useState('');
  const phaseRef = useRef<Phase>('idle');
  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;
  const onRefreshRef = useRef(onRefresh);
  onRefreshRef.current = onRefresh;
  const aliveRef = useRef(true);

  const setPhase = (next: Phase) => {
    phaseRef.current = next;
    if (aliveRef.current) setPhaseState(next);
  };

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (Platform.OS !== 'web') return;
    const node = hostRef.current as HTMLElement | null;
    if (!node || typeof window === 'undefined') return;

    let startX = 0;
    let startY = 0;
    let tracking = false;
    let pulling = false;
    let curPull = 0;
    let scrollEl: HTMLElement | null = null;
    let resetTimer: number | null = null;

    const clearTimer = () => {
      if (resetTimer !== null) {
        window.clearTimeout(resetTimer);
        resetTimer = null;
      }
    };

    const settleBack = () => {
      Animated.spring(pull, {
        toValue: 0,
        useNativeDriver: false,
        bounciness: 4,
        speed: 16,
      }).start();
    };

    const findVerticalScroller = (el: HTMLElement | null): HTMLElement | null => {
      let cur: HTMLElement | null = el;
      while (cur && cur !== node) {
        const cs = window.getComputedStyle(cur);
        if (/(auto|scroll)/.test(cs.overflowY || '')) return cur;
        cur = cur.parentElement;
      }
      return null;
    };

    const startRefresh = () => {
      if (phaseRef.current === 'refreshing') return;
      setErrorMsg('');
      setPhase('refreshing');
      Animated.timing(pull, { toValue: THRESHOLD + 4, duration: 140, useNativeDriver: false }).start();
      Promise.resolve()
        .then(() => onRefreshRef.current())
        .then(() => {
          // 正常刷新会重新导航；若没有离开页面，则回到初始位置
          if (!aliveRef.current) return;
          clearTimer();
          resetTimer = window.setTimeout(() => {
            if (phaseRef.current !== 'refreshing') return;
            setPhase('idle');
            settleBack();
          }, 600);
        })
        .catch((err: unknown) => {
          if (!aliveRef.current) return;
          const msg = err instanceof Error && err.message ? err.message : '刷新失败，请重试';
          setErrorMsg(msg);
          setPhase('error');
          clearTimer();
          resetTimer = window.setTimeout(() => {
            if (phaseRef.current !== 'error') return;
            setPhase('idle');
            settleBack();
          }, 1400);
        });
      // 兜底：极弱网下若导航迟迟没有发生，10 秒后收回，允许再次下拉
      clearTimer();
      resetTimer = window.setTimeout(() => {
        if (phaseRef.current === 'refreshing') {
          setPhase('idle');
          settleBack();
        }
      }, 10000);
    };

    const onTouchStart = (e: TouchEvent) => {
      if (!enabledRef.current) return;
      if (phaseRef.current === 'refreshing' || phaseRef.current === 'error') return;
      if (e.touches.length !== 1) {
        tracking = false;
        pulling = false;
        return;
      }
      const target = e.target as HTMLElement | null;
      if (
        target &&
        typeof target.closest === 'function' &&
        target.closest('input, textarea, select, [contenteditable="true"], [role="dialog"]')
      ) {
        tracking = false;
        return;
      }
      // 只从页面顶部开始下拉；若当前垂直滚动容器已经滚下去了，交给正常滚动
      scrollEl = findVerticalScroller(target);
      if (scrollEl && scrollEl.scrollTop > 0.5) {
        tracking = false;
        return;
      }
      const t = e.touches[0];
      startX = t.clientX;
      startY = t.clientY;
      tracking = true;
      pulling = false;
      curPull = 0;
      pull.stopAnimation();
    };

    const onTouchMove = (e: TouchEvent) => {
      if (!tracking) return;
      if (e.touches.length !== 1) {
        tracking = false;
        pulling = false;
        return;
      }
      const t = e.touches[0];
      const dx = t.clientX - startX;
      const dy = t.clientY - startY;
      if (!pulling) {
        // 横向滑动（例如横向滚动的文件夹条）或向上滑滚动正文：放弃接管
        if (Math.abs(dx) > Math.abs(dy) && Math.abs(dx) > 8) {
          tracking = false;
          return;
        }
        if (dy < -4) {
          tracking = false;
          return;
        }
        if (dy < 6) return;
        if (scrollEl && scrollEl.scrollTop > 0.5) {
          tracking = false;
          return;
        }
        pulling = true;
      }
      if (e.cancelable) e.preventDefault();
      const eased = dy <= 60 ? dy : 60 + (dy - 60) * 0.44;
      curPull = Math.min(MAX_PULL, Math.max(0, eased));
      pull.setValue(curPull);
      const next: Phase = curPull >= THRESHOLD ? 'ready' : 'pull';
      if (phaseRef.current !== next) setPhase(next);
    };

    const finishTouch = (cancelled: boolean) => {
      if (!tracking) return;
      const wasPulling = pulling;
      tracking = false;
      pulling = false;
      if (!wasPulling) {
        if (phaseRef.current === 'pull' || phaseRef.current === 'ready') {
          setPhase('idle');
          settleBack();
        }
        return;
      }
      if (cancelled) {
        setPhase('idle');
        settleBack();
        return;
      }
      if (phaseRef.current === 'ready' || curPull >= THRESHOLD) {
        startRefresh();
      } else {
        setPhase('idle');
        settleBack();
      }
    };

    const onTouchEnd = () => finishTouch(false);
    const onTouchCancel = () => finishTouch(true);

    node.addEventListener('touchstart', onTouchStart, { passive: true });
    node.addEventListener('touchmove', onTouchMove, { passive: false });
    node.addEventListener('touchend', onTouchEnd, { passive: true });
    node.addEventListener('touchcancel', onTouchCancel, { passive: true });
    return () => {
      clearTimer();
      node.removeEventListener('touchstart', onTouchStart);
      node.removeEventListener('touchmove', onTouchMove);
      node.removeEventListener('touchend', onTouchEnd);
      node.removeEventListener('touchcancel', onTouchCancel);
    };
  }, [pull]);

  if (Platform.OS !== 'web') {
    return <>{children}</>;
  }

  const indicatorOpacity = pull.interpolate({
    inputRange: [0, 26, THRESHOLD],
    outputRange: [0, 0.55, 1],
    extrapolate: 'clamp',
  });
  const indicatorTranslate = pull.interpolate({
    inputRange: [0, THRESHOLD],
    outputRange: [-14, 0],
    extrapolate: 'clamp',
  });
  const refreshing = phase === 'refreshing';
  const pillText = refreshing
    ? '正在刷新…'
    : phase === 'error'
      ? errorMsg || '刷新失败，请重试'
      : phase === 'ready'
        ? '松开刷新'
        : '下拉刷新';

  return (
    <View ref={hostRef as never} style={styles.host} collapsable={false}>
      <Animated.View style={[styles.content, { transform: [{ translateY: pull }] }]}>
        {children}
      </Animated.View>
      <Animated.View
        pointerEvents="none"
        testID="pull-refresh-indicator"
        accessibilityLabel={pillText}
        style={[
          styles.indicatorWrap,
          {
            top: insets.top + 8,
            opacity: indicatorOpacity,
            transform: [{ translateY: indicatorTranslate }],
          },
        ]}
      >
        <View style={styles.pill}>
          {refreshing ? (
            <ActivityIndicator size="small" color={colors.tint} />
          ) : phase === 'error' ? null : (
            <Text allowFontScaling={false} style={styles.arrow}>
              {phase === 'ready' ? '↑' : '↓'}
            </Text>
          )}
          <Text style={styles.pillText} numberOfLines={1}>
            {pillText}
          </Text>
        </View>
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
  host: { flex: 1, overflow: 'hidden' },
  content: { flex: 1 },
  indicatorWrap: {
    position: 'absolute',
    left: 0,
    right: 0,
    alignItems: 'center',
    zIndex: 20,
  },
  pill: {
    height: 34,
    paddingHorizontal: 12,
    borderRadius: 17,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: colors.glass,
    borderWidth: 0.75,
    borderColor: colors.hairline,
    shadowColor: '#1A1916',
    shadowOpacity: 0.1,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 3 },
    elevation: 4,
  },
  pillText: {
    fontFamily: fonts.sans,
    fontSize: 12.5,
    lineHeight: 17,
    fontWeight: '500',
    color: colors.ink2,
  },
  arrow: {
    fontFamily: fonts.sans,
    fontSize: 13,
    lineHeight: 16,
    fontWeight: '600',
    color: colors.ink2,
  },
});