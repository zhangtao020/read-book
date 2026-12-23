import { LinearGradient } from 'expo-linear-gradient';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated,
  PanResponder,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
  type GestureResponderEvent,
} from 'react-native';
import { EASE_OUT, NATIVE } from '../motion';
import type { ReaderTheme } from '../theme';
import type { Chapter, TurnMode } from '../types';
import type { ReaderPage } from '../reader/paginate';
import { splitLineHighlight, withAlpha, type PageHighlight } from '../reader/highlight';
import { getSelectionTextWithin, selectableTextStyle } from '../reader/selection';

export type { PageHighlight };

type Props = {
  pages: ReaderPage[];
  index: number;
  onIndexChange: (index: number) => void;
  onTapCenter: () => void;
  chapters: Chapter[];
  theme: ReaderTheme;
  fontSize: number;
  lineHeight: number;
  bodyFont: string;
  desktop: boolean;
  pageWidth: number;
  pageHeight: number;
  turnMode: TurnMode;
  /** 当前朗读高亮：所属章节 + 段落索引 + 归一化段落文本中的字符区间 */
  highlight?: PageHighlight | null;
};

type Pending = { index: number; dir: 1 | -1 } | null;

/**
 * Kindle 式横向分页阅读器：
 * - 一屏一页，不滚动；左右滑动跟手翻页，也可点屏幕左右两侧翻页、点中间显隐工具栏
 * - 支持 slide（跟手平移）/ curl（仿真纸页翻卷）/ cover（新页覆盖）/ fade（淡入）/ none（无动画）
 * - 桌面端支持 ← → / PageUp / PageDown 翻页
 */
export function ReaderPager({
  pages,
  index,
  onIndexChange,
  onTapCenter,
  chapters,
  theme,
  fontSize,
  lineHeight,
  bodyFont,
  desktop,
  pageWidth,
  pageHeight,
  turnMode,
  highlight,
}: Props) {
  const [pending, setPending] = useState<Pending>(null);
  const dragX = useRef(new Animated.Value(0)).current;
  const turning = useRef(false);
  const pendingRef = useRef<Pending>(null);
  const gestureDir = useRef<0 | 1 | -1>(0);
  const indexRef = useRef(index);
  const pagesRef = useRef(pages);
  const widthRef = useRef(pageWidth);
  const turnModeRef = useRef(turnMode);
  const onIndexRef = useRef(onIndexChange);
  const onTapCenterRef = useRef(onTapCenter);

  indexRef.current = index;
  pagesRef.current = pages;
  widthRef.current = pageWidth;
  turnModeRef.current = turnMode;
  onIndexRef.current = onIndexChange;
  onTapCenterRef.current = onTapCenter;

  const setPendingBoth = useCallback((next: Pending) => {
    pendingRef.current = next;
    setPending(next);
  }, []);

  /* 翻页动画结束后：等父级 index 已切到目标页，再清掉双层 pending、复位 dragX、恢复手势。
     此时渲染树已经是单页目标页，且目标页的 keyed 图层会原样复用，不会重挂载/重排版，避免闪一下。 */
  useEffect(() => {
    if (!pending) return;
    if (index !== pending.index && pages[pending.index]) return;
    dragX.setValue(0);
    turning.current = false;
    gestureDir.current = 0;
    pendingRef.current = null;
    setPending(null);
  }, [index, pages, pending, dragX]);

  const finishTurn = useCallback(
    (target: number) => {
      if (pendingRef.current) {
        // 关键：不在这里立刻清 pending / 把 dragX 归零。
        // 先让父级把 index 切到 target，等 index prop 真正到达后再用单页替换双层（见下方 effect），
        // 否则在动画结束那一帧旧页会回弹回屏幕中央再被移除，大书重排时就会看到“闪一下”。
        turning.current = true;
        onIndexRef.current(target);
        return;
      }
      turning.current = false;
      gestureDir.current = 0;
      onIndexRef.current(target);
    },
    []
  );

  const cancelTurn = useCallback(() => {
    turning.current = true;
    Animated.timing(dragX, {
      toValue: 0,
      duration: 180,
      easing: EASE_OUT,
      useNativeDriver: NATIVE,
    }).start(() => {
      dragX.setValue(0);
      turning.current = false;
      gestureDir.current = 0;
      setPendingBoth(null);
    });
  }, [dragX, setPendingBoth]);

  const animateTurn = useCallback(
    (dir: 1 | -1, target: number) => {
      const W = Math.max(1, widthRef.current);
      if (turnModeRef.current === 'none') {
        finishTurn(target);
        return;
      }
      turning.current = true;
      gestureDir.current = dir;
      setPendingBoth({ index: target, dir });
      dragX.setValue(0);
      Animated.timing(dragX, {
        toValue: dir === 1 ? -W : W,
        duration: 340,
        easing: EASE_OUT,
        useNativeDriver: NATIVE,
      }).start(({ finished }) => {
        if (!finished) {
          turning.current = false;
          setPendingBoth(null);
          dragX.setValue(0);
          return;
        }
        finishTurn(target);
      });
    },
    [dragX, finishTurn, setPendingBoth]
  );

  const turnByDir = useCallback(
    (dir: 1 | -1) => {
      if (turning.current) return;
      const target = indexRef.current + dir;
      if (target < 0 || target >= pagesRef.current.length) return;
      animateTurn(dir, target);
    },
    [animateTurn]
  );

  const turnRef = useRef(turnByDir);
  turnRef.current = turnByDir;

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => false,
        onMoveShouldSetPanResponderCapture: (_evt, g) =>
          !turning.current && Math.abs(g.dx) > 10 && Math.abs(g.dx) > Math.abs(g.dy) * 1.25,
        onPanResponderGrant: () => {
          gestureDir.current = 0;
          setPendingBoth(null);
          dragX.setValue(0);
        },
        onPanResponderMove: (_evt, g) => {
          if (turning.current) return;
          const W = Math.max(1, widthRef.current);
          if (gestureDir.current === 0) {
            const dir: 1 | -1 = g.dx < 0 ? 1 : -1;
            const target = indexRef.current + dir;
            if (target < 0 || target >= pagesRef.current.length) {
              dragX.setValue(g.dx * 0.16);
              return;
            }
            gestureDir.current = dir;
            setPendingBoth({ index: target, dir });
          }
          const target = pendingRef.current?.index;
          if (target === undefined) {
            dragX.setValue(g.dx * 0.16);
            return;
          }
          dragX.setValue(Math.max(-W, Math.min(W, g.dx)));
        },
        onPanResponderRelease: (_evt, g) => {
          const dir = gestureDir.current;
          const target = pendingRef.current?.index;
          if (dir === 0 || target === undefined) {
            turnModeRef.current === 'none' ? dragX.setValue(0) : cancelTurn();
            gestureDir.current = 0;
            return;
          }
          if (turnModeRef.current === 'none') {
            finishTurn(target);
            return;
          }
          const W = Math.max(1, widthRef.current);
          const farEnough = Math.abs(g.dx) > Math.min(96, W * 0.2);
          const fastEnough = Math.abs(g.vx) > 0.42;
          if (farEnough || fastEnough) {
            // 从当前手势位置继续滑到目标页
            turning.current = true;
            Animated.timing(dragX, {
              toValue: dir === 1 ? -W : W,
              duration: turnModeRef.current === 'curl' ? 280 : 220,
              easing: EASE_OUT,
              useNativeDriver: NATIVE,
            }).start(({ finished }) => {
              if (!finished) {
                turning.current = false;
                setPendingBoth(null);
                dragX.setValue(0);
                return;
              }
              finishTurn(target);
            });
          } else {
            cancelTurn();
          }
        },
        onPanResponderTerminate: () => {
          if (turning.current) return;
          cancelTurn();
        },
        onPanResponderTerminationRequest: () => true,
      }),
    [cancelTurn, dragX, finishTurn, setPendingBoth]
  );

  /* 桌面键盘翻页：← → / PageUp / PageDown / 空格 */
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined') return;
    const onKey = (e: KeyboardEvent) => {
      const tag = ((e.target as { tagName?: string } | null)?.tagName || '').toUpperCase();
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      if (e.key === 'ArrowRight' || e.key === 'PageDown' || e.key === ' ') {
        e.preventDefault();
        turnRef.current(1);
      } else if (e.key === 'ArrowLeft' || e.key === 'PageUp') {
        e.preventDefault();
        turnRef.current(-1);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const rootRef = useRef<any>(null);
  const handleTap = useCallback((e: GestureResponderEvent) => {
    // 正在长按 / 拖选正文：不翻页，也不切换工具栏（把操作留给选区和「写笔记」）
    if (getSelectionTextWithin(rootRef.current as unknown as Element | null)) return;
    const ne = e.nativeEvent as { locationX?: number; clientX?: number; pageX?: number };
    let x = Number(ne.locationX ?? 0);
    if (Platform.OS === 'web') {
      // Web 端 Pressable 的 locationX 可能缺失：用点击点相对分页容器的真实横坐标
      const node = rootRef.current as unknown as { getBoundingClientRect?: () => DOMRect };
      const rect = typeof node?.getBoundingClientRect === 'function' ? node.getBoundingClientRect() : null;
      const cx = Number(ne.clientX ?? ne.pageX);
      if (rect && Number.isFinite(cx)) x = cx - rect.left;
    }
    const W = Math.max(1, widthRef.current);
    if (x < W * 0.28) turnRef.current(-1);
    else if (x > W * 0.72) turnRef.current(1);
    else onTapCenterRef.current();
  }, []);

  const current = pages[index];
  const target = pending ? pages[pending.index] : null;
  const W = Math.max(1, pageWidth);

  if (!current) return null;

  const pageKey = (page: ReaderPage) => `reader-layer-${page.flatIndex}`;

  /* 所有非装饰页共用同一个稳定的 onPress，翻页结束切回单页时 PageContent 的 props 完全不变，
     React.memo 能直接复用已渲染好的文字层，避免大书翻页结束后重排闪一下。 */
  const renderPage = (page: ReaderPage, decorative?: boolean) => (
    <PageContent
      page={page}
      chapter={chapters[page.chapterIndex]}
      theme={theme}
      fontSize={fontSize}
      lineHeight={lineHeight}
      bodyFont={bodyFont}
      desktop={desktop}
      onPress={decorative ? undefined : handleTap}
      decorative={decorative}
      highlight={highlight && highlight.chapterIndex === page.chapterIndex ? highlight : null}
    />
  );

  const frameStyle = { width: W, height: pageHeight };
  const pageLayerStyle = {
    position: 'absolute' as const,
    top: 0,
    left: 0,
    width: W,
    height: pageHeight,
    backgroundColor: theme.bg,
    overflow: 'hidden' as const,
  };
  const renderLayer = (
    page: ReaderPage,
    key: string,
    extraStyle?: any,
    overlay?: React.ReactNode,
    pointerEvents: 'auto' | 'none' = 'none'
  ) => (
    <Animated.View key={key} pointerEvents={pointerEvents} style={[pageLayerStyle, extraStyle]}>
      <View style={frameStyle}>{renderPage(page)}</View>
      {overlay ?? null}
    </Animated.View>
  );

  /* 翻页动画收尾期间 pending 仍保留，但 index 已经由父级切到目标页：直接按单页目标页渲染。
     外层始终是 Fragment + 以页面 flatIndex 为 key 的图层，React 会复用目标页图层，不会闪回旧页。 */
  const activePending = pending && target && pending.index !== index ? pending : null;

  let content: React.ReactNode;
  if (!activePending || !target) {
    content = (
      <>
        {renderLayer(current, pageKey(current), undefined, undefined, 'auto')}
      </>
    );
  } else {
    const dir = activePending.dir;
    const mode = turnMode;
    if (mode === 'curl' && Platform.OS !== 'web') {
      /* 原生端仿真翻页：只用 transform + opacity（原生驱动），不再对 width/left 做 JS 驱动的布局动画。
         旧实现每帧重算折页宽度与大量内嵌文本的布局，在 iOS Fabric 上首次翻页会直接闪退；
         这里改成绕左侧书脊的 3D 纸页翻转，全程不动布局，稳定且更顺滑。 */
      const progress = dragX.interpolate({
        inputRange: [-W, 0, W],
        outputRange: [1, 0, 1],
        extrapolate: 'clamp',
      });
      const flipOutAngle = progress.interpolate({
        inputRange: [0, 1],
        outputRange: ['0deg', '-96deg'],
      });
      const flipInAngle = progress.interpolate({
        inputRange: [0, 1],
        outputRange: ['-96deg', '0deg'],
      });
      const flipInOpacity = progress.interpolate({
        inputRange: [0, 0.12, 1],
        outputRange: [0, 1, 1],
      });
      const flipOutOpacity = progress.interpolate({
        inputRange: [0, 0.84, 1],
        outputRange: [1, 1, 0],
      });
      const spineShadow = progress.interpolate({
        inputRange: [0, 0.5, 1],
        outputRange: [0, 0.24, 0],
      });
      if (dir === 1) {
        content = (
          <>
            {renderLayer(target, pageKey(target), { zIndex: 1 })}
            {renderLayer(current, pageKey(current), {
              zIndex: 2,
              opacity: flipOutOpacity,
              transformOrigin: 'left center',
              transform: [{ perspective: 1400 }, { rotateY: flipOutAngle }],
            })}
            <Animated.View
              key="native-curl-spine-shadow"
              pointerEvents="none"
              style={[styles.nativeCurlSpineShadow, { height: pageHeight, opacity: spineShadow }]}
            />
          </>
        );
      } else {
        content = (
          <>
            {renderLayer(current, pageKey(current), { zIndex: 1 })}
            {renderLayer(target, pageKey(target), {
              zIndex: 2,
              opacity: flipInOpacity,
              transformOrigin: 'left center',
              transform: [{ perspective: 1400 }, { rotateY: flipInAngle }],
            })}
          </>
        );
      }
    } else if (mode === 'curl') {
      // 仿真翻页（Web）：像翻开纸书一样，书页从一侧卷起、折出一条有明暗的弧面，露出下一张纸。
      // dir=1 向后翻：下一页铺在底下，当前页从右往左被卷走；dir=-1 向前翻：上一页从左往右展开。
      const baseIsTarget = dir === 1;
      const basePage = baseIsTarget ? target : current;
      const flatPage = baseIsTarget ? current : target;
      const at = (p: number) => (dir === 1 ? -p * W : p * W);
      const interp = (ps: number[], vs: number[]) => {
        const pairs = ps.map((p, i) => ({ x: at(p), v: vs[i] })).sort((a, b) => a.x - b.x);
        return dragX.interpolate({
          inputRange: pairs.map((p) => p.x),
          outputRange: pairs.map((p) => p.v),
          extrapolate: 'clamp',
        });
      };
      const fold = (p: number) => (dir === 1 ? W * (1 - p) : W * p);
      const bm = Math.min(68, Math.max(28, W * 0.26));
      const ps = [0, 0.04, 0.16, 0.5, 0.78, 0.94, 1];
      const bwVals = [0, bm * 0.25, bm * 0.82, bm, bm * 0.86, bm * 0.44, 0];
      const blVals = ps.map((p, i) => Math.max(0, fold(p) - bwVals[i]));
      const foldX = interp([0, 1], [fold(0), fold(1)]);
      const bandW = interp(ps, bwVals);
      const bandLeft = interp(ps, blVals);
      const bandCastLeft = interp(ps, blVals.map((v) => Math.max(0, v - 30)));
      // 纸背透出的反向字影：以折线为轴镜像当前页，裁剪在卷起弧面内
      const mirrorLeft = Animated.subtract(Animated.subtract(Animated.multiply(foldX, 2), W), bandLeft);
      const flatShadow = interp([0, 0.06, 0.35, 0.8, 1], [0, 0.55, 0.95, 0.85, 0]);
      const revealShadow = interp([0, 0.06, 0.35, 0.8, 1], [0, 0.55, 0.78, 0.55, 0]);
      const castShadow = interp(ps, [0, 0.25, 0.72, 0.95, 0.85, 0.4, 0]);
      const flatEdge = (
        <Animated.View pointerEvents="none" style={[styles.curlFlatEdge, { opacity: flatShadow }]}>
          <LinearGradient
            colors={['rgba(0,0,0,0)', 'rgba(0,0,0,0.24)']}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 0 }}
            style={StyleSheet.absoluteFill}
          />
        </Animated.View>
      );
      content = (
        <>
          {renderLayer(basePage, pageKey(basePage), { zIndex: 1 })}

          {/* 折页投影：落在刚露出的下一页上，贴着折线向另一侧迅速淡出 */}
          <Animated.View
            key="curl-reveal-shadow"
            pointerEvents="none"
            style={[styles.curlRevealShadow, { left: foldX, height: pageHeight, opacity: revealShadow }]}
          >
            <LinearGradient
              colors={['rgba(0,0,0,0.30)', 'rgba(0,0,0,0)']}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 0 }}
              style={StyleSheet.absoluteFill}
            />
          </Animated.View>

          {/* 未翻走的那半页：按折线裁切，右侧边缘压一道暗影 */}
          {renderLayer(
            flatPage,
            pageKey(flatPage),
            [styles.curlFlat, { width: foldX, zIndex: 3 }],
            flatEdge
          )}

          {/* 卷起纸页投在平摊页上的软影：紧贴弧面外沿，让纸页看起来真的离开纸面 */}
          <Animated.View
            key="curl-cast-shadow"
            pointerEvents="none"
            style={[styles.curlCastShadow, { left: bandCastLeft, height: pageHeight, opacity: castShadow }]}
          >
            <LinearGradient
              colors={['rgba(0,0,0,0)', 'rgba(0,0,0,0.16)', 'rgba(0,0,0,0.30)']}
              locations={[0, 0.55, 1]}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 0 }}
              style={StyleSheet.absoluteFill}
            />
          </Animated.View>

          {/* 卷起来的纸背：横向圆柱高光，靠折线一侧压暗，随跟手距离由右向左扫过 */}
          <Animated.View
            key="curl-band"
            pointerEvents="none"
            testID="reader-curl-band"
            style={[
              styles.curlBand,
              {
                left: bandLeft,
                width: bandW,
                height: pageHeight,
                backgroundColor: theme.bg,
              },
            ]}
          >
            <Animated.View
              pointerEvents="none"
              style={[styles.curlMirror, { left: mirrorLeft, width: W, height: pageHeight, opacity: 0.05 }]}
            >
              {renderPage(flatPage, true)}
            </Animated.View>
            <LinearGradient
              pointerEvents="none"
              colors={[
                'rgba(0,0,0,0.20)',
                'rgba(255,255,255,0.18)',
                'rgba(0,0,0,0.03)',
                'rgba(255,255,255,0.22)',
                'rgba(0,0,0,0.06)',
                'rgba(0,0,0,0.20)',
                'rgba(0,0,0,0.32)',
              ]}
              locations={[0, 0.08, 0.24, 0.5, 0.74, 0.92, 1]}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 0 }}
              style={StyleSheet.absoluteFill}
            />
            <View pointerEvents="none" style={styles.curlBandEdge} />
          </Animated.View>
        </>
      );
    } else if (mode === 'fade') {
      const targetOpacity = dragX.interpolate({
        inputRange: [-W, 0, W],
        outputRange: [1, 0, 1],
        extrapolate: 'clamp',
      });
      const currentOpacity = dragX.interpolate({
        inputRange: [-W, 0, W],
        outputRange: [0, 1, 0],
        extrapolate: 'clamp',
      });
      content = (
        <>
          {renderLayer(current, pageKey(current), { opacity: currentOpacity, zIndex: 1 })}
          {renderLayer(target, pageKey(target), { opacity: targetOpacity, zIndex: 2 })}
        </>
      );
    } else if (mode === 'cover') {
      if (dir === 1) {
        // 下一页从右侧盖上来
        const targetX = dragX.interpolate({
          inputRange: [-W, 0],
          outputRange: [0, W],
          extrapolate: 'clamp',
        });
        content = (
          <>
            {renderLayer(current, pageKey(current), { zIndex: 1 })}
            {renderLayer(target, pageKey(target), { zIndex: 2, transform: [{ translateX: targetX }] })}
          </>
        );
      } else {
        // 上一页：当前页向右让开，上一页从下层露出
        const currentX = dragX.interpolate({
          inputRange: [0, W],
          outputRange: [0, W],
          extrapolate: 'clamp',
        });
        content = (
          <>
            {renderLayer(target, pageKey(target), { zIndex: 1 })}
            {renderLayer(current, pageKey(current), { zIndex: 2, transform: [{ translateX: currentX }] })}
          </>
        );
      }
    } else {
      // slide（默认 Kindle 跟手）：下一张时当前页向左滑走露出下一页；上一张时上一页从左侧滑入
      if (dir === 1) {
        content = (
          <>
            {renderLayer(target, pageKey(target), { zIndex: 1 })}
            {renderLayer(current, pageKey(current), { zIndex: 2, transform: [{ translateX: dragX }] })}
          </>
        );
      } else {
        const targetX = dragX.interpolate({
          inputRange: [0, W],
          outputRange: [-W, 0],
          extrapolate: 'clamp',
        });
        content = (
          <>
            {renderLayer(current, pageKey(current), { zIndex: 1 })}
            {renderLayer(target, pageKey(target), { zIndex: 2, transform: [{ translateX: targetX }] })}
          </>
        );
      }
    }
  }

  return (
    <View
      ref={rootRef}
      testID="reader-pager"
      style={[styles.root, { height: pageHeight }]}
      {...panResponder.panHandlers}
    >
      {content}
    </View>
  );
}

const PageContent = React.memo(function PageContent({
  page,
  chapter,
  theme,
  fontSize,
  lineHeight,
  bodyFont,
  desktop,
  onPress,
  decorative,
  highlight,
}: {
  page: ReaderPage;
  chapter?: Chapter;
  theme: ReaderTheme;
  fontSize: number;
  lineHeight: number;
  bodyFont: string;
  desktop: boolean;
  onPress?: (e: GestureResponderEvent) => void;
  decorative?: boolean;
  highlight?: PageHighlight | null;
}) {
  const bodyStyle = {
    fontFamily: bodyFont,
    fontSize,
    lineHeight,
    color: theme.ink,
    overflow: 'hidden' as const,
    ...(Platform.OS === 'web' ? ({ whiteSpace: 'pre', wordBreak: 'keep-all' } as object) : null),
    ...(selectableTextStyle || {}),
  };
  const hlBg = withAlpha(theme.tint, 0.26);
  const hlStyle = {
    backgroundColor: hlBg,
    color: theme.ink,
    borderRadius: 3,
  };
  return (
    <Pressable
      testID={decorative ? undefined : `reader-page-${page.flatIndex}`}
      style={styles.pagePress}
      onPress={decorative ? undefined : onPress}
      accessibilityRole={decorative ? undefined : 'button'}
      accessibilityLabel={decorative ? undefined : '阅读正文'}
    >
      <View style={[styles.pageInner, desktop && styles.pageInnerDesk]}>
        {page.showChapterHead && chapter ? (
          <View>
            <Text
              testID={decorative ? undefined : 'reader-chapter-title'}
              style={[styles.chTitle, { color: theme.ink, fontFamily: bodyFont }]}
              numberOfLines={1}
              allowFontScaling={false}
            >
              {chapter.t}
            </Text>
            <Text
              style={[styles.chMeta, { color: theme.ink2, fontFamily: bodyFont }]}
              numberOfLines={1}
              allowFontScaling={false}
            >
              {chapter.meta}
            </Text>
          </View>
        ) : null}
        <Text
          testID={decorative ? undefined : `reader-page-lines-${page.flatIndex}`}
          style={bodyStyle}
          selectable={!decorative}
          allowFontScaling={false}
        >
          {page.lines.map((line, i) => {
            const seg = splitLineHighlight(line, page.metas?.[i], highlight);
            const meta = page.metas?.[i];
            return (
              <Text
                key={i}
                {...(Platform.OS === 'web'
                  ? ({
                      dataSet: {
                        lineMeta: `${page.chapterIndex}:${meta?.p ?? 0}:${meta?.s ?? 0}:${meta?.e ?? 0}`,
                      },
                    } as any)
                  : null)}
              >
                {seg ? (
                  <>
                    {seg.pre}
                    <Text style={hlStyle}>{seg.mid}</Text>
                    {seg.post}
                  </>
                ) : (
                  line
                )}
                {i < page.lines.length - 1 ? '\n' : ''}
              </Text>
            );
          })}
        </Text>
      </View>
    </Pressable>
  );
});

const styles = StyleSheet.create({
  root: {
    width: '100%',
    overflow: 'hidden',
  },
  layer: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    width: '100%',
  },
  curlRevealShadow: {
    position: 'absolute',
    top: 0,
    width: 46,
  },
  nativeCurlSpineShadow: {
    position: 'absolute',
    top: 0,
    left: 0,
    width: 44,
    zIndex: 3,
    backgroundColor: 'rgba(0,0,0,0.22)',
  },
  curlFlat: {
    position: 'absolute',
    top: 0,
    left: 0,
    overflow: 'hidden',
  },
  curlFlatEdge: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    right: 0,
    width: 46,
  },
  curlCastShadow: {
    position: 'absolute',
    top: 0,
    width: 30,
    zIndex: 4,
  },
  curlBand: {
    position: 'absolute',
    top: 0,
    zIndex: 5,
    overflow: 'hidden',
    borderLeftWidth: 1,
    borderLeftColor: 'rgba(255,255,255,0.34)',
    borderRightWidth: 1,
    borderRightColor: 'rgba(0,0,0,0.08)',
  },
  curlMirror: {
    position: 'absolute',
    top: 0,
    transform: [{ scaleX: -1 }],
  },
  curlBandEdge: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: 2,
    width: 1,
    backgroundColor: 'rgba(255,255,255,0.14)',
  },
  pagePress: {
    flex: 1,
  },
  pageInner: {
    flex: 1,
    width: '100%',
    maxWidth: 760,
    alignSelf: 'center',
    paddingHorizontal: 24,
  },
  pageInnerDesk: {
    paddingHorizontal: 0,
  },
  chTitle: {
    fontSize: 26,
    lineHeight: 34,
    fontWeight: '500',
    letterSpacing: -0.4,
    marginBottom: 6,
  },
  chMeta: {
    fontSize: 15,
    lineHeight: 21,
    marginBottom: 18,
  },
});