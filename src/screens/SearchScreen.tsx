import React, { useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { Atmosphere } from '../components/Atmosphere';
import { BookDetailSheet } from '../components/BookDetailSheet';
import { Cover } from '../components/Cover';
import { EmptyMark } from '../components/EmptyMark';
import { GlassCircle, GlassPanel } from '../components/Glass';
import { Icon } from '../components/Icon';
import { ScreenHeader } from '../components/ScreenHeader';
import { DEMO_RESULTS } from '../data/demo';
import { searchBooks } from '../api/bridge';
import { colors, fonts, radius, tabular } from '../theme';
import { Pulse, Rise, ScalePressable } from '../motion';
import { useStore } from '../store';
import { useIsDesktop } from '../layout';
import type { Book } from '../types';

type Chip = 'all' | 'epub' | 'pdf' | 'zh' | 'en';

const CHIPS: { key: Chip; label: string }[] = [
  { key: 'all', label: '全部' },
  { key: 'epub', label: 'EPUB' },
  { key: 'pdf', label: 'PDF' },
  { key: 'zh', label: '中文' },
  { key: 'en', label: '英文' },
];

const HAIR = StyleSheet.hairlineWidth;

function filterDemo(q: string, chip: Chip): Book[] {
  const kw = q.trim().toLowerCase();
  let list = DEMO_RESULTS.filter(
    (b) => !kw || `${b.title} ${b.author} ${b.blurb ?? ''} ${b.pub ?? ''}`.toLowerCase().includes(kw)
  );
  if (chip === 'epub') list = list.filter((b) => b.ext === 'EPUB');
  if (chip === 'pdf') list = list.filter((b) => b.ext === 'PDF');
  if (chip === 'zh') list = list.filter((b) => b.lang === '中文');
  if (chip === 'en') list = list.filter((b) => b.lang === '英文');
  return kw ? list : list.slice(0, 6);
}

/** 找书（列表屏幕）：安静氛围 → 大标题 → 玻璃搜索框 + 胶囊筛选 → 结果列表面板 */
export function SearchScreen() {
  const { bridge, checkBridge, showToast } = useStore();
  const desktop = useIsDesktop();
  const [query, setQuery] = useState('');
  const [chip, setChip] = useState<Chip>('all');
  const [results, setResults] = useState<Book[]>(() => filterDemo('', 'all'));
  const [loading, setLoading] = useState(false);
  const [detail, setDetail] = useState<Book | null>(null);

  useEffect(() => {
    const kw = query.trim();
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;

    if (!kw) {
      setLoading(false);
      setResults(filterDemo('', chip));
      return;
    }
    if (!bridge.ok) {
      setLoading(false);
      setResults(filterDemo(kw, chip));
      return;
    }
    setLoading(true);
    timer = setTimeout(async () => {
      const ext = chip === 'epub' ? 'epub' : chip === 'pdf' ? 'pdf' : '';
      const res = await searchBooks(bridge.base.trim().replace(/\/+$/, ''), kw, {
        ext: ext || undefined,
        limit: 20,
      });
      if (cancelled) return;
      if (res.ok) {
        let books = res.books;
        if (chip === 'zh') books = books.filter((b) => /中文|chinese|chi/i.test(b.lang));
        if (chip === 'en') books = books.filter((b) => /english|eng/i.test(b.lang));
        setResults(books);
      } else {
        setResults(filterDemo(kw, chip));
        showToast(res.error || '搜索失败');
      }
      setLoading(false);
    }, 420);

    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [query, chip, bridge.ok, bridge.base, showToast]);

  const statusText = bridge.ok
    ? `已连接 zlib${bridge.version ? ` · ${bridge.version}` : ''}${
        bridge.loggedIn === false ? ' · 账号未登录' : ''
      }`
    : bridge.checking
      ? '正在连接…'
      : '未连接 zlib，当前为演示数据';

  const showStatusRow = bridge.checking || !bridge.ok || bridge.loggedIn === false;

  const footerNote = bridge.ok
    ? '结果来自书源 · 点任意一本查看详情并下载'
    : '以上为内置演示书目 · 连接书源后可搜索真实结果';

  return (
    <View style={{ flex: 1 }}>
      <Atmosphere mode="quiet" />
      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={[styles.content, desktop && styles.contentDesk]}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        {desktop ? (
          <Rise style={styles.deskHead} distance={6} duration={360}>
            <View>
              <Text style={styles.deskTitle} accessibilityRole="header">
                找书
              </Text>
              <Text style={styles.deskSub}>书名 / 作者 / ISBN · 找到后加入书架或下载到本机</Text>
            </View>
            <View style={styles.deskTools}>
              <GlassCircle icon="plug" size={36} iconSize={17} label="重新连接书源" onPress={() => checkBridge(false)} />
            </View>
          </Rise>
        ) : (
          <Rise distance={6} duration={360}>
            <ScreenHeader
              title="找书"
              sub="书名 / 作者 / ISBN"
              rightIcon="plug"
              rightLabel="重新连接书源"
              onRightPress={() => checkBridge(false)}
              inlineRight
            />
          </Rise>
        )}

        <Rise style={[styles.body, desktop && styles.bodyDesk]} delay={50}>
          <View style={[desktop && styles.filterRow]}>
          {/* 搜索框：10px 圆角纸面控件 */}
          <View style={[styles.searchField, desktop && styles.searchFieldDesk]}>
            <Icon name="search" size={16} color={colors.ink2} />
            <TextInput
              style={styles.input}
              placeholder="输入书名或作者"
              placeholderTextColor={colors.ink3}
              value={query}
              onChangeText={setQuery}
              autoCapitalize="none"
              autoCorrect={false}
              returnKeyType="search"
              accessibilityLabel="搜索书名或作者"
            />
            {query.length > 0 ? (
              <Pressable onPress={() => setQuery('')} hitSlop={8} accessibilityRole="button" accessibilityLabel="清空搜索">
                <Icon name="close" size={16} color={colors.ink2} />
              </Pressable>
            ) : null}
          </View>

          {/* 筛选：8px 圆角分段片 */}
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            style={{ flexGrow: desktop ? 0 : 0 }}
            contentContainerStyle={[styles.chips, desktop && { paddingTop: 0, paddingBottom: 0 }]}
          >
            {CHIPS.map((c) => {
              const on = chip === c.key;
              return (
                <ScalePressable
                  key={c.key}
                  scaleTo={0.93}
                  style={[styles.chip, on && styles.chipOn]}
                  onPress={() => setChip(c.key)}
                  accessibilityRole="button"
                  accessibilityState={{ selected: on }}
                >
                  <Text style={[styles.chipText, on && styles.chipTextOn]}>{c.label}</Text>
                </ScalePressable>
              );
            })}
          </ScrollView>
          </View>

          {/* 状态：仅在连接中 / 未连接 / 未登录时出现，正常连接时保持页面干净 */}
          {showStatusRow ? (
            <View style={styles.statusRow}>
              <View style={[styles.statusDot, { backgroundColor: bridge.ok ? colors.tint : colors.ink3 }]} />
              <Text style={styles.statusText} numberOfLines={2}>
                {statusText}
              </Text>
              {!bridge.ok && !bridge.checking ? (
                <Pressable onPress={() => checkBridge(false)} hitSlop={8} accessibilityRole="button">
                  <Text style={styles.statusLink}>连接</Text>
                </Pressable>
              ) : null}
            </View>
          ) : null}
        </Rise>

        {loading ? (
          <Pulse min={0.55} duration={720}>
          <GlassPanel r={radius.panel} style={desktop ? styles.panelDesk : { marginHorizontal: 16, marginTop: 8 }}>
            {[0, 1, 2, 3].map((i) => (
              <View key={i} style={styles.skeletonRow}>
                <View style={styles.skCover} />
                <View style={{ flex: 1, paddingTop: 6 }}>
                  <View style={[styles.skLine, { width: '62%' }]} />
                  <View style={[styles.skLine, { width: '38%', marginTop: 10, height: 12 }]} />
                </View>
              </View>
            ))}
          </GlassPanel>
          </Pulse>
        ) : results.length === 0 ? (
          <Rise style={styles.empty}>
            <EmptyMark size={104} />
            <Text style={[styles.emptyTitle, { marginTop: 10 }]}>没有找到</Text>
            <Text style={styles.emptyText}>换个关键词，或去掉格式筛选</Text>
          </Rise>
        ) : (
          <GlassPanel r={radius.panel} style={desktop ? styles.panelDesk : { marginHorizontal: 16, marginTop: 8 }}>
            {results.map((b, i) => (
              <Rise key={`${query}|${chip}|${b.id}`} delay={Math.min(i, 6) * 30} distance={8}>
              <Pressable
                style={({ pressed }) => [styles.row, pressed && { backgroundColor: 'rgba(17,17,19,0.04)' }]}
                onPress={() => setDetail(b)}
                accessibilityRole="button"
                accessibilityLabel={`${b.title}，${b.author}，${b.ext}`}
              >
                <View style={{ width: desktop ? 46 : 44 }}>
                  <Cover book={b} size="xs" />
                </View>
                <View style={styles.rowBody}>
                  <Text style={styles.rowTitle} numberOfLines={2}>
                    {b.title}
                  </Text>
                  <Text style={styles.rowSub} numberOfLines={1}>
                    {b.author} · {b.year} · {b.ext}
                  </Text>
                </View>
                <Text style={styles.rowValue}>{b.size}</Text>
                <Icon name="chevron" size={14} color={colors.ink3} strokeWidth={2} />
                {i < results.length - 1 ? <View style={styles.separator} /> : null}
              </Pressable>
              </Rise>
            ))}
          </GlassPanel>
        )}

        <Text style={[styles.hint, desktop && styles.hintDesk]}>{footerNote}</Text>
      </ScrollView>

      <BookDetailSheet book={detail} onClose={() => setDetail(null)} />
    </View>
  );
}

const styles = StyleSheet.create({
  content: { paddingBottom: 140 },
  contentDesk: {
    width: '100%',
    maxWidth: 1120,
    alignSelf: 'center',
    paddingHorizontal: 40,
    paddingTop: 28,
    paddingBottom: 64,
  },
  deskHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  deskTitle: {
    fontFamily: fonts.sans,
    fontSize: 32,
    lineHeight: 39,
    fontWeight: '600',
    letterSpacing: -0.4,
    color: colors.ink,
  },
  deskSub: { fontFamily: fonts.sans, fontSize: 14, lineHeight: 20, color: colors.ink2, marginTop: 4 },
  deskTools: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  body: { paddingHorizontal: 16 },
  bodyDesk: { paddingHorizontal: 0, marginTop: 28, maxWidth: 960 },
  filterRow: { flexDirection: 'row', alignItems: 'center', gap: 16 },
  searchFieldDesk: { marginTop: 0, flex: 1, maxWidth: 560, height: 46, paddingHorizontal: 16 },
  panelDesk: { marginHorizontal: 0, marginTop: 12 },
  hintDesk: { paddingHorizontal: 0, fontSize: 13, lineHeight: 19, marginTop: 16 },
  searchField: {
    marginTop: 12,
    height: 46,
    borderRadius: radius.control,
    backgroundColor: colors.glass,
    borderWidth: 0.75,
    borderColor: colors.hairline,
    paddingHorizontal: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  input: {
    flex: 1,
    minWidth: 0,
    padding: 0,
    fontFamily: fonts.sans,
    fontSize: 17,
    lineHeight: 22,
    color: colors.ink,
    outlineStyle: 'none',
  } as object,
  chips: { paddingTop: 12, paddingBottom: 2, gap: 8, alignItems: 'center' },
  chip: {
    height: 30,
    paddingHorizontal: 12,
    borderRadius: 8,
    backgroundColor: 'transparent',
    justifyContent: 'center',
  },
  chipOn: {
    backgroundColor: colors.ink,
  },
  chipText: { fontFamily: fonts.sans, fontSize: 13, lineHeight: 18, fontWeight: '500', color: colors.ink2 },
  chipTextOn: { fontWeight: '500', color: '#FFFFFF' },
  statusRow: { flexDirection: 'row', alignItems: 'center', gap: 7, marginTop: 14 },
  statusDot: { width: 6, height: 6, borderRadius: 3 },
  statusText: { fontFamily: fonts.sans, fontSize: 15, lineHeight: 21, color: colors.ink2, flexShrink: 1 },
  statusLink: { fontFamily: fonts.sans, fontSize: 15, lineHeight: 21, fontWeight: '500', color: colors.tint },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 11,
    minHeight: 84,
  },
  rowBody: { flex: 1, minWidth: 0 },
  rowTitle: {
    fontFamily: fonts.sans,
    fontSize: 17,
    lineHeight: 23,
    fontWeight: '400',
    color: colors.ink,
  },
  rowSub: {
    fontFamily: fonts.sans,
    fontSize: 15,
    lineHeight: 20,
    color: colors.ink2,
    marginTop: 2,
  },
  rowValue: { fontFamily: fonts.sans, fontSize: 15, lineHeight: 20, color: colors.ink2, ...tabular },
  separator: {
    position: 'absolute',
    left: 72,
    right: 0,
    bottom: 0,
    height: HAIR,
    backgroundColor: colors.hairline,
  },
  skeletonRow: {
    flexDirection: 'row',
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 11,
    minHeight: 84,
    alignItems: 'center',
  },
  skCover: { width: 44, height: 63, borderRadius: radius.ribbon, backgroundColor: colors.well },
  skLine: { height: 14, borderRadius: 6, backgroundColor: colors.well },
  empty: { paddingVertical: 56, paddingHorizontal: 32, alignItems: 'center' },
  emptyTitle: { fontFamily: fonts.sans, fontSize: 20, lineHeight: 27, fontWeight: '500', color: colors.ink },
  emptyText: { fontFamily: fonts.sans, fontSize: 15, lineHeight: 21, color: colors.ink2, marginTop: 4, textAlign: 'center' },
  hint: {
    paddingHorizontal: 20,
    marginTop: 14,
    fontFamily: fonts.sans,
    fontSize: 15,
    lineHeight: 22,
    color: colors.ink2,
  },
});