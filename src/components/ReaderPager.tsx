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

  const finishTurn = useCallback(
    (target: number) => {
      dragX.setValue(0);
      turning.current = false;
      gestureDir.current = 0;
      setPendingBoth(null);
      onIndexRef.current(target);
    },
    [dragX, setPendingBoth]
  );

  const cancelTurn = useCallback(() => {
    turning.current = true;
    Animated.timing(dragX, {
      toValue: 0,
      duration: 180,
      easing: EASE_OUT,
      useNativeDriver: turnModeRef.current === 'curl' ? false : NATIVE,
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
        useNativeDriver: turnModeRef.current === 'curl' ? false : NATIVE,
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
              useNativeDriver: turnModeRef.current === 'curl' ? false : NATIVE,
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
  const handleTap = (e: GestureResponderEvent) => {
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
    const W = Math.max(1, widthRef.current || pageWidth);
    if (x < W * 0.28) turnRef.current(-1);
    else if (x > W * 0.72) turnRef.current(1);
    else onTapCenterRef.current();
  };

  const current = pages[index];
  const target = pending ? pages[pending.index] : null;
  const W = Math.max(1, pageWidth);

  if (!current) return null;

  const renderPage = (
    page: ReaderPage,
    onPress?: (e: GestureResponderEvent) => void,
    decorative?: boolean
  ) => (
    <PageContent
      page={page}
      chapter={chapters[page.chapterIndex]}
      theme={theme}
      fontSize={fontSize}
      lineHeight={lineHeight}
      bodyFont={bodyFont}
      desktop={desktop}
      onPress={onPress}
      decorative={decorative}
      highlight={highlight && highlight.chapterIndex === page.chapterIndex ? highlight : null}
    />
  );

  const pageLayerStyle = [styles.layer, { height: pageHeight, backgroundColor: theme.bg }];

  let content: React.ReactNode;
  if (!pending || !target) {
    content = (
      <Animated.View style={pageLayerStyle}>
        {renderPage(current, handleTap)}
      </Animated.View>
    );
  } else {
    const dir = pending.dir;
    const mode = turnMode;
    if (mode === 'curl') {
      // 仿真翻页：像翻开纸书一样，书页从一侧卷起、折出一条有明暗的弧面，露出下一张纸。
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
      content = (
        <>
          <Animated.View style={[...pageLayerStyle, { zIndex: 1 }]}>
            {renderPage(basePage, baseIsTarget ? undefined : handleTap)}
          </Animated.View>

          {/* 折页投影：落在刚露出的下一页上，贴着折线向另一侧迅速淡出 */}
          <Animated.View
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
          <Animated.View
            pointerEvents="box-none"
            style={[
              styles.curlFlat,
              { width: foldX, height: pageHeight, backgroundColor: theme.bg, zIndex: 3 },
            ]}
          >
            <View pointerEvents="box-none" style={{ width: W, height: pageHeight }}>
              {renderPage(flatPage, baseIsTarget ? handleTap : undefined)}
            </View>
            <Animated.View pointerEvents="none" style={[styles.curlFlatEdge, { opacity: flatShadow }]}>
              <LinearGradient
                colors={['rgba(0,0,0,0)', 'rgba(0,0,0,0.24)']}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 0 }}
                style={StyleSheet.absoluteFill}
              />
            </Animated.View>
          </Animated.View>

          {/* 卷起纸页投在平摊页上的软影：紧贴弧面外沿，让纸页看起来真的离开纸面 */}
          <Animated.View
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
              style={[
                styles.curlMirror,
                { left: mirrorLeft, width: W, height: pageHeight, opacity: 0.05 },
              ]}
            >
              {renderPage(flatPage, undefined, true)}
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
          <Animated.View style={[...pageLayerStyle, { opacity: currentOpacity, zIndex: 1 }]}>
            {renderPage(current, handleTap)}
          </Animated.View>
          <Animated.View pointerEvents="none" style={[...pageLayerStyle, { opacity: targetOpacity, zIndex: 2 }]}>
            {renderPage(target)}
          </Animated.View>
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
            <Animated.View style={[...pageLayerStyle, { zIndex: 1 }]}>{renderPage(current, handleTap)}</Animated.View>
            <Animated.View
              pointerEvents="none"
              style={[...pageLayerStyle, { zIndex: 2, transform: [{ translateX: targetX }] }]}
            >
              {renderPage(target)}
            </Animated.View>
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
            <Animated.View style={[...pageLayerStyle, { zIndex: 1 }]}>{renderPage(target)}</Animated.View>
            <Animated.View
              pointerEvents="none"
              style={[...pageLayerStyle, { zIndex: 2, transform: [{ translateX: currentX }] }]}
            >
              {renderPage(current)}
            </Animated.View>
          </>
        );
      }
    } else {
      // slide（默认 Kindle 跟手）：下一张时当前页向左滑走露出下一页；上一张时上一页从左侧滑入
      if (dir === 1) {
        content = (
          <>
            <Animated.View style={[...pageLayerStyle, { zIndex: 1 }]}>{renderPage(target)}</Animated.View>
            <Animated.View
              style={[...pageLayerStyle, { zIndex: 2, transform: [{ translateX: dragX }] }]}
            >
              {renderPage(current, handleTap)}
            </Animated.View>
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
            <Animated.View style={[...pageLayerStyle, { zIndex: 1 }]}>{renderPage(current, handleTap)}</Animated.View>
            <Animated.View
              pointerEvents="none"
              style={[...pageLayerStyle, { zIndex: 2, transform: [{ translateX: targetX }] }]}
            >
              {renderPage(target)}
            </Animated.View>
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
            >
              {chapter.t}
            </Text>
            <Text
              style={[styles.chMeta, { color: theme.ink2, fontFamily: bodyFont }]}
              numberOfLines={1}
            >
              {chapter.meta}
            </Text>
          </View>
        ) : null}
        <Text
          testID={decorative ? undefined : `reader-page-lines-${page.flatIndex}`}
          style={bodyStyle}
          selectable={!decorative}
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