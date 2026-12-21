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

export type PageHighlight = { chapterIndex: number; p: number; s: number; e: number };

/** 把 hex 颜色转成带透明度的 rgba，用作朗读高亮底色（兼容各阅读主题） */
function withAlpha(hex: string, alpha: number): string {
  const m = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!m) return hex;
  const n = parseInt(m[1], 16);
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  return `rgba(${r},${g},${b},${alpha})`;
}

/** 计算某一行里被朗读高亮覆盖的片段（可能横跨多行） */
function splitLineHighlight(
  line: string,
  meta: { p: number; s: number; e: number } | undefined,
  hl: PageHighlight | null | undefined
): { pre: string; mid: string; post: string } | null {
  if (!hl || !meta || meta.p !== hl.p || meta.e <= meta.s) return null;
  const from = Math.max(hl.s, meta.s);
  const to = Math.min(hl.e, meta.e);
  if (to <= from) return null;
  const prefix = line.startsWith('　　') ? 2 : 0;
  const a = Math.max(0, Math.min(line.length, from - meta.s + prefix));
  const b = Math.max(a, Math.min(line.length, to - meta.s + prefix));
  if (b <= a) return null;
  return { pre: line.slice(0, a), mid: line.slice(a, b), post: line.slice(b) };
}

/**
 * Kindle 式横向分页阅读器：
 * - 一屏一页，不滚动；左右滑动跟手翻页，也可点屏幕左右两侧翻页、点中间显隐工具栏
 * - 支持 slide（跟手平移）/ cover（新页覆盖）/ fade（淡入）/ none（无动画）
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
        duration: 280,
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
              duration: 220,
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
  const handleTap = (e: GestureResponderEvent) => {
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

  const renderPage = (page: ReaderPage, onPress?: (e: GestureResponderEvent) => void) => (
    <PageContent
      page={page}
      chapter={chapters[page.chapterIndex]}
      theme={theme}
      fontSize={fontSize}
      lineHeight={lineHeight}
      bodyFont={bodyFont}
      desktop={desktop}
      onPress={onPress}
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
    if (mode === 'fade') {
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
  highlight?: PageHighlight | null;
}) {
  const bodyStyle = {
    fontFamily: bodyFont,
    fontSize,
    lineHeight,
    color: theme.ink,
    overflow: 'hidden' as const,
    ...(Platform.OS === 'web' ? ({ whiteSpace: 'pre', wordBreak: 'keep-all' } as object) : null),
  };
  const hlBg = withAlpha(theme.tint, 0.26);
  const hlStyle = {
    backgroundColor: hlBg,
    color: theme.ink,
    borderRadius: 3,
  };
  return (
    <Pressable
      testID={`reader-page-${page.flatIndex}`}
      style={styles.pagePress}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel="阅读正文"
    >
      <View style={[styles.pageInner, desktop && styles.pageInnerDesk]}>
        {page.showChapterHead && chapter ? (
          <View>
            <Text
              testID="reader-chapter-title"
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
        <Text testID={`reader-page-lines-${page.flatIndex}`} style={bodyStyle}>
          {page.lines.map((line, i) => {
            const seg = splitLineHighlight(line, page.metas?.[i], highlight);
            return (
              <Text key={i}>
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