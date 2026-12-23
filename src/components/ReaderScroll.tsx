import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type LayoutChangeEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import type { ReaderTheme } from '../theme';
import type { Chapter } from '../types';
import { findScrollLine, type ScrollLayout } from '../reader/paginate';
import { splitLineHighlight, withAlpha, type PageHighlight } from '../reader/highlight';
import { getSelectionTextWithin, selectableTextStyle } from '../reader/selection';

/** 滚动模式章节区块的固定尺寸（与下方样式保持一致：标题 34 + 6 + 副题 21 + 18 = 79） */
const SCROLL_HEAD_H = 79;
const SCROLL_CHAPTER_GAP = 28;
const SCROLL_TOP_PAD = 6;
/** 视口上下额外多渲染的缓冲距离，避免快速滚动时出现空白（单位 px） */
const SCROLL_OVERSCAN = 900;

type Props = {
  chapters: Chapter[];
  layout: ScrollLayout;
  theme: ReaderTheme;
  fontSize: number;
  bodyFont: string;
  desktop: boolean;
  /** 正文列宽（与折行时的宽度一致） */
  contentWidth: number;
  /** 底部留白：保证最后一行不被底部工具条盖住 */
  bottomPad: number;
  /** 首次进入 / 回到滚动模式时的定位锚点（章索引 + 章内比例 0–1） */
  initialChapter: number;
  initialInner: number;
  /** 目录跳章：nonce 变化时滚动到对应章首 */
  jump: { chapterIndex: number; nonce: number } | null;
  /** 当前朗读高亮（仅本书正在朗读时有值） */
  highlight?: PageHighlight | null;
  /** 是否自动跟随朗读高亮滚动 */
  followHighlight: boolean;
  onTapCenter: () => void;
  /** 当前视口顶端第一行所属的章节与行号（供听书从当前页面第一行开始） */
  onLineChange?: (chapterIndex: number, lineIndex: number) => void;
  /** 阅读位置变化：章索引、章内比例（0–1）；autoFollow=true 表示由程序（恢复 / 听书跟随 / 跳章）触发 */
  onPositionChange: (chapterIndex: number, inner: number, autoFollow: boolean) => void;
};

type Metrics = {
  n: number;
  tops: number[];
  heights: number[];
  lineHeight: number;
  totalH: number;
  bottomPad: number;
  viewH: number;
};

/** 计算当前滚动位置需要渲染的章节范围（含上下缓冲；长书只渲染视口附近几章） */
function visibleRange(
  m: { n: number; tops: number[]; heights: number[] },
  y: number,
  viewH: number
): { start: number; end: number } {
  const n = m.n;
  if (!n) return { start: 0, end: -1 };
  const from = y - SCROLL_OVERSCAN;
  const to = y + Math.max(viewH, 1) + SCROLL_OVERSCAN;
  // 二分找到第一个「底部 >= from」的章节
  let lo = 0;
  let hi = n;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (m.tops[mid] + m.heights[mid] < from) lo = mid + 1;
    else hi = mid;
  }
  const start = Math.min(n - 1, lo);
  let end = start;
  while (end + 1 < n && m.tops[end + 1] <= to) end++;
  return { start, end };
}

/**
 * 上下滚动阅读模式（连续长文）：
 * - 全部章节按折行结果连续排版，触摸 / 滚轮 / 桌面方向键上下滚动；
 * - 章节虚拟化：只渲染视口附近几章，其余章节用占位高度撑起滚动条（百万字长书也能秒开）；
 * - 滚动时回报「章 + 章内比例」，与分页模式共用同一套进度百分比与云端进度；
 * - 听书时自动滚动到当前朗读句并高亮，用户手动滚开后暂停跟随；
 * - 点正文切换沉浸工具栏（与分页模式一致）。
 */
export function ReaderScroll({
  chapters,
  layout,
  theme,
  fontSize,
  bodyFont,
  desktop,
  contentWidth,
  bottomPad,
  initialChapter,
  initialInner,
  jump,
  highlight,
  followHighlight,
  onTapCenter,
  onLineChange,
  onPositionChange,
}: Props) {
  const scrollRef = useRef<any>(null);
  const [viewH, setViewH] = useState(0);
  const viewHRef = useRef(0);
  const scrollYRef = useRef(0);
  const autoUntilRef = useRef(0);
  const posRef = useRef({
    chapterIndex: Math.max(0, initialChapter),
    inner: Math.max(0, Math.min(1, initialInner)),
  });
  const lastReportRef = useRef({ chapterIndex: -1, pct: -1 });
  const jumpNonceRef = useRef<number | null>(null);
  const onPosRef = useRef(onPositionChange);
  onPosRef.current = onPositionChange;
  const onLineRef = useRef(onLineChange);
  onLineRef.current = onLineChange;
  const lastLineRef = useRef({ chapterIndex: -1, lineIndex: -1 });
  /* 原生端（尤其 iOS）Text 的实测高度偶尔会和折行估算差几个像素：
     一旦某章渲染高度变高，后面所有章节都必须跟着往下挪，否则绝对定位的下一章会和上一章文字重叠。 */
  const extraRef = useRef<{ layout: ScrollLayout; extra: Map<number, number> }>({ layout, extra: new Map() });
  if (extraRef.current.layout !== layout) {
    extraRef.current = { layout, extra: new Map() };
  }
  const [metricsRev, setMetricsRev] = useState(0);
  const layoutFlushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    return () => {
      if (layoutFlushTimerRef.current) clearTimeout(layoutFlushTimerRef.current);
    };
  }, []);

  const handleChapterLayout = useCallback(
    (ci: number, e: LayoutChangeEvent) => {
      const h = e.nativeEvent.layout.height;
      const store = extraRef.current;
      if (store.layout !== layout) return;
      const lines = layout.chapters[ci]?.lines.length ?? 0;
      const baseH = SCROLL_HEAD_H + lines * layout.lineHeight;
      const delta = h - baseH;
      const prev = store.extra.get(ci) ?? 0;
      if (Math.abs(delta - prev) < 1) return;
      store.extra.set(ci, delta);
      if (layoutFlushTimerRef.current) return;
      layoutFlushTimerRef.current = setTimeout(() => {
        layoutFlushTimerRef.current = null;
        setMetricsRev((v) => v + 1);
      }, 0);
    },
    [layout]
  );

  const { tops, heights, totalH } = useMemo(() => {
    const t: number[] = [];
    const h: number[] = [];
    const extra = extraRef.current.layout === layout ? extraRef.current.extra : null;
    let y = SCROLL_TOP_PAD;
    for (let i = 0; i < layout.chapters.length; i++) {
      t[i] = y;
      const baseH = SCROLL_HEAD_H + layout.chapters[i].lines.length * layout.lineHeight;
      const height = Math.max(16, baseH + (extra?.get(i) ?? 0));
      h[i] = height;
      y += height + SCROLL_CHAPTER_GAP;
    }
    const last = Math.max(0, layout.chapters.length - 1);
    const total = layout.chapters.length ? t[last] + h[last] : 0;
    return { tops: t, heights: h, totalH: total };
  }, [layout, metricsRev]);

  const metricsRef = useRef<Metrics>({
    n: layout.chapters.length,
    tops,
    heights,
    lineHeight: layout.lineHeight,
    totalH,
    bottomPad,
    viewH,
  });
  metricsRef.current = {
    n: layout.chapters.length,
    tops,
    heights,
    lineHeight: layout.lineHeight,
    totalH,
    bottomPad,
    viewH,
  };

  /** 当前实际渲染的章节范围（虚拟化） */
  const [range, setRange] = useState(() => {
    const n = layout.chapters.length;
    const idx = Math.max(0, Math.min(Math.max(0, n - 1), Math.floor(initialChapter)));
    return { start: Math.max(0, idx - 1), end: Math.min(n - 1, idx + 1) };
  });
  const rangeRef = useRef(range);

  const updateRange = useCallback((y: number, h: number) => {
    const next = visibleRange(metricsRef.current, y, h);
    const prev = rangeRef.current;
    if (prev.start === next.start && prev.end === next.end) return;
    rangeRef.current = next;
    setRange(next);
  }, []);

  const computePosition = useCallback((y: number) => {
    const m = metricsRef.current;
    const n = m.n;
    if (!n) return { chapterIndex: 0, inner: 0, pct: 0 };
    const max = Math.max(0, m.totalH + m.bottomPad - m.viewH);
    // 滚到底部：视为全书 100%
    if (max > 0 && y >= max - 2) {
      return { chapterIndex: n - 1, inner: 1, pct: 100 };
    }
    let idx = 0;
    for (let i = 0; i < n; i++) {
      if (y >= m.tops[i]) idx = i;
      else break;
    }
    const h = Math.max(1, m.heights[idx]);
    const inner = Math.max(0, Math.min(1, (y - m.tops[idx]) / h));
    const pct = Math.max(0, Math.min(100, Math.round(((idx + inner) / n) * 100)));
    return { chapterIndex: idx, inner, pct };
  }, []);

  const reportY = useCallback(
    (y: number, autoFollow: boolean, force: boolean) => {
      const pos = computePosition(y);
      posRef.current = { chapterIndex: pos.chapterIndex, inner: pos.inner };
      const m = metricsRef.current;
      const chLayout = layout.chapters[pos.chapterIndex];
      if (chLayout && chLayout.lines.length) {
        const rawLine = Math.floor((y - m.tops[pos.chapterIndex] - SCROLL_HEAD_H) / m.lineHeight);
        const lineIdx = Math.max(0, Math.min(chLayout.lines.length - 1, rawLine < 0 ? 0 : rawLine));
        const prev = lastLineRef.current;
        if (prev.chapterIndex !== pos.chapterIndex || prev.lineIndex !== lineIdx) {
          lastLineRef.current = { chapterIndex: pos.chapterIndex, lineIndex: lineIdx };
          onLineRef.current?.(pos.chapterIndex, lineIdx);
        }
      }
      if (
        !force &&
        pos.chapterIndex === lastReportRef.current.chapterIndex &&
        pos.pct === lastReportRef.current.pct
      ) {
        return;
      }
      lastReportRef.current = { chapterIndex: pos.chapterIndex, pct: pos.pct };
      onPosRef.current(pos.chapterIndex, pos.inner, autoFollow);
    },
    [computePosition, layout]
  );

  const clampY = useCallback((y: number) => {
    const m = metricsRef.current;
    const max = Math.max(0, m.totalH + m.bottomPad - m.viewH);
    return Math.max(0, Math.min(max, y));
  }, []);

  const scrollToY = useCallback(
    (y: number, animated: boolean) => {
      const target = clampY(y);
      updateRange(target, viewHRef.current);
      scrollRef.current?.scrollTo({ y: target, animated });
      scrollYRef.current = target;
      return target;
    },
    [clampY, updateRange]
  );

  /* 首次布局 / 字号 / 行间距 / 窗口尺寸变化：滚回上次阅读位置，避免排版变化后跑偏 */
  useEffect(() => {
    if (viewH <= 0) return;
    const m = metricsRef.current;
    if (!m.n) return;
    const idx = Math.max(0, Math.min(m.n - 1, Math.floor(posRef.current.chapterIndex)));
    const h = Math.max(1, m.heights[idx]);
    const y = m.tops[idx] + Math.max(0, Math.min(1, posRef.current.inner)) * h;
    autoUntilRef.current = Date.now() + 600;
    const target = scrollToY(y, false);
    reportY(target, true, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layout, viewH, bottomPad]);

  /* 目录跳章：滚到目标章首 */
  useEffect(() => {
    if (!jump || viewH <= 0) return;
    if (jumpNonceRef.current === jump.nonce) return;
    jumpNonceRef.current = jump.nonce;
    const m = metricsRef.current;
    if (!m.n) return;
    const ch = Math.max(0, Math.min(m.n - 1, jump.chapterIndex));
    autoUntilRef.current = Date.now() + 700;
    scrollToY(m.tops[ch], true);
    posRef.current = { chapterIndex: ch, inner: 0 };
    lastLineRef.current = { chapterIndex: ch, lineIndex: 0 };
    onLineRef.current?.(ch, 0);
    lastReportRef.current = { chapterIndex: ch, pct: Math.round((ch / m.n) * 100) };
    onPosRef.current(ch, 0, false);
  }, [jump, viewH, layout, scrollToY]);

  /* 听书跟随：朗读句不在视口内时滚动到视口上方约 1/3 处，保证高亮句可见 */
  useEffect(() => {
    if (!highlight || !followHighlight || viewH <= 0) return;
    const m = metricsRef.current;
    if (!m.n) return;
    const ci = Math.max(0, Math.min(m.n - 1, highlight.chapterIndex));
    const lineIdx = findScrollLine(layout, ci, highlight.p, highlight.s);
    if (lineIdx < 0) return;
    const lineY = m.tops[ci] + SCROLL_HEAD_H + lineIdx * m.lineHeight;
    const cur = scrollYRef.current;
    // 当前句已经落在视口舒适区内：不重复滚动，保证阅读稳定
    if (lineY >= cur + viewH * 0.06 && lineY + m.lineHeight <= cur + viewH * 0.94) return;
    const target = clampY(lineY - viewH * 0.32);
    autoUntilRef.current = Date.now() + 800;
    scrollToY(target, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [highlight?.chapterIndex, highlight?.p, highlight?.s, highlight?.e, followHighlight, layout, viewH, bottomPad, scrollToY]);

  const handleScroll = useCallback(
    (e: NativeSyntheticEvent<NativeScrollEvent>) => {
      const y = e.nativeEvent.contentOffset.y;
      scrollYRef.current = y;
      updateRange(y, viewHRef.current);
      reportY(y, Date.now() < autoUntilRef.current, false);
    },
    [reportY, updateRange]
  );

  const handleScrollEnd = useCallback(
    (e: NativeSyntheticEvent<NativeScrollEvent>) => {
      const y = e.nativeEvent.contentOffset.y;
      scrollYRef.current = y;
      updateRange(y, viewHRef.current);
      reportY(y, Date.now() < autoUntilRef.current, true);
    },
    [reportY, updateRange]
  );

  const onLayout = useCallback(
    (e: LayoutChangeEvent) => {
      const h = e.nativeEvent.layout.height;
      if (Math.abs(h - viewHRef.current) <= 0.5) return;
      viewHRef.current = h;
      setViewH(h);
    },
    []
  );

  /* 桌面键盘滚动：↑ ↓ / PageUp / PageDown / 空格 / Home / End */
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined') return;
    const onKey = (e: KeyboardEvent) => {
      const tag = ((e.target as { tagName?: string } | null)?.tagName || '').toUpperCase();
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      const page = Math.max(120, viewHRef.current * 0.85);
      if (e.key === 'Home') {
        e.preventDefault();
        scrollToY(0, true);
        return;
      }
      if (e.key === 'End') {
        e.preventDefault();
        scrollToY(Number.MAX_SAFE_INTEGER, true);
        return;
      }
      let delta = 0;
      if (e.key === 'ArrowDown' || e.key === 'PageDown' || e.key === ' ') delta = 1;
      else if (e.key === 'ArrowUp' || e.key === 'PageUp') delta = -1;
      if (!delta) return;
      e.preventDefault();
      scrollToY(scrollYRef.current + delta * page, true);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [scrollToY]);

  const bodyStyle = {
    fontFamily: bodyFont,
    fontSize,
    lineHeight: layout.lineHeight,
    color: theme.ink,
    ...(Platform.OS === 'web' ? ({ whiteSpace: 'pre', wordBreak: 'keep-all' } as object) : null),
    ...(selectableTextStyle || {}),
  };
  const handleTapCenter = useCallback(() => {
    if (getSelectionTextWithin()) return;
    onTapCenter();
  }, [onTapCenter]);
  const hlBg = withAlpha(theme.tint, 0.26);
  const hlStyle = { backgroundColor: hlBg, color: theme.ink, borderRadius: 3 };

  const last = Math.max(0, layout.chapters.length - 1);
  const from = Math.max(0, Math.min(last, range.start));
  const to = Math.max(from, Math.min(last, range.end));
  const visible: number[] = [];
  for (let i = from; i <= to; i++) visible.push(i);

  return (
    <ScrollView
      ref={scrollRef}
      testID="reader-scroll"
      style={styles.root}
      contentContainerStyle={{ paddingBottom: bottomPad }}
      onLayout={onLayout}
      onScroll={handleScroll}
      onScrollEndDrag={handleScrollEnd}
      onMomentumScrollEnd={handleScrollEnd}
      scrollEventThrottle={16}
      showsVerticalScrollIndicator={desktop}
      bounces={false}
    >
      {/* 占位容器按全书总高度撑开滚动条，仅真实渲染视口附近章节 */}
      <View style={{ height: totalH, width: '100%' }}>
        {visible.map((ci) => {
          const c = chapters[ci];
          const ch = layout.chapters[ci];
          if (!c || !ch) return null;
          const hl = highlight && highlight.chapterIndex === ci ? highlight : null;
          return (
            <View key={`${c.t}-${ci}`} style={[styles.slot, { top: tops[ci] }]} pointerEvents="box-none">
              <Pressable
                testID={`reader-scroll-chapter-${ci}`}
                onPress={handleTapCenter}
                onLayout={(e) => handleChapterLayout(ci, e)}
                style={[styles.chapter, { width: contentWidth }]}
                accessibilityRole="button"
                accessibilityLabel="阅读正文"
              >
                <Text
                  testID="reader-chapter-title"
                  style={[styles.chTitle, { color: theme.ink, fontFamily: bodyFont }]}
                  numberOfLines={1}
                  allowFontScaling={false}
                >
                  {c.t}
                </Text>
                <Text
                  style={[styles.chMeta, { color: theme.ink2, fontFamily: bodyFont }]}
                  numberOfLines={1}
                  allowFontScaling={false}
                >
                  {c.meta}
                </Text>
                <Text
                  testID={`reader-scroll-lines-${ci}`}
                  style={bodyStyle as never}
                  selectable
                  allowFontScaling={false}
                >
                  {ch.lines.map((line, i) => {
                    const seg = splitLineHighlight(line, ch.metas[i], hl);
                    const meta = ch.metas[i];
                    return (
                      <Text
                        key={i}
                        {...(Platform.OS === 'web'
                          ? ({
                              dataSet: {
                                lineMeta: `${ci}:${meta?.p ?? 0}:${meta?.s ?? 0}:${meta?.e ?? 0}`,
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
                        {i < ch.lines.length - 1 ? '\n' : ''}
                      </Text>
                    );
                  })}
                </Text>
              </Pressable>
            </View>
          );
        })}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, width: '100%' },
  slot: { position: 'absolute', left: 0, right: 0, alignItems: 'center' },
  chapter: { alignSelf: 'center' },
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