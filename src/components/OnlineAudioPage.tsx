import React, { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { ActivityIndicator, FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import { Icon } from './Icon';
import { AudioRateControl } from './AudioRateControl';
import { useStore } from '../store';
import { fonts, radius, tabular, type ReaderTheme } from '../theme';
import {
  downloadOnlineAudio,
  fetchOnlineAudioList,
  formatMinutes,
  hasOfflineAudio,
  listOfflineAudioIds,
  offlineKeyOf,
  removeOfflineAudio,
  type OnlineAudioItem,
} from '../audio/onlineAudio';
import { onlineAudioSession } from '../audio/onlineSession';
import type { Book, Chapter } from '../types';

type Props = {
  book: Book;
  /** 本书目录：用来和接口返回的音频章节按章号对齐，没有音频的章节置灰 */
  chapters: Chapter[] | null;
  theme: ReaderTheme;
  /** 列表最大高度，超出后在面板内滚动 */
  maxListHeight?: number;
};

type DlState = { state: 'downloading' | 'done' | 'error'; percent: number; error?: string };

/**
 * 在线听书章节列表（嵌在阅读器「听书」面板内，不再单独弹一层）：
 * - 按书名匹配在线小说，按章号对齐本地目录；接口未返回的章节置灰
 * - 列表行直接播放 / 暂停当前集，播完自动续下一集
 * - 在线播放 / 下载到本机离线播放（Web 落 IndexedDB，原生落文档目录）
 */
export function OnlineAudioPanel({ book, chapters, theme, maxListHeight = 260 }: Props) {
  const { showToast } = useStore();
  const [items, setItems] = useState<OnlineAudioItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** 点「重试」时自增，触发重新拉取 */
  const [reload, setReload] = useState(0);
  /** true = 从旧到新 */
  const [asc, setAsc] = useState(true);
  const [dl, setDl] = useState<Record<string, DlState>>({});
  const [offline, setOffline] = useState<Record<string, boolean>>({});
  const [batchRunning, setBatchRunning] = useState(false);
  const [listContentH, setListContentH] = useState(0);
  const batchAbort = useRef(false);
  const batchRunningRef = useRef(false);

  const snap = useSyncExternalStore(
    onlineAudioSession.subscribe,
    onlineAudioSession.getSnapshot,
    onlineAudioSession.getSnapshot
  );
  const onlineRate = useSyncExternalStore(
    onlineAudioSession.subscribe,
    onlineAudioSession.getRate,
    onlineAudioSession.getRate
  );
  const here = snap && snap.bookId === book.id ? snap : null;

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError(null);
    setListContentH(0);
    void (async () => {
      const list = await fetchOnlineAudioList(book, chapters);
      if (!alive) return;
      setItems(list.items);
      setError(list.ok ? null : list.error || '在线音频加载失败');
      setLoading(false);
      if (!list.items.some((it) => it.available !== false)) {
        setOffline({});
        return;
      }
      const ids = await listOfflineAudioIds(book.id);
      if (!alive) return;
      const map: Record<string, boolean> = {};
      for (const it of list.items) {
        if (it.available === false) continue;
        map[it.id] = ids.has(offlineKeyOf(it)) || (await hasOfflineAudio(book.id, it));
      }
      if (alive) setOffline(map);
    })();
    return () => {
      alive = false;
      batchAbort.current = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [book.id, book.title, reload]);

  const ordered = useMemo(() => (asc ? items : [...items].reverse()), [items, asc]);
  /** 只把有音频的章节交给播放会话：上一集 / 下一集自动跳过置灰章节 */
  const playable = useMemo(() => ordered.filter((it) => it.available !== false), [ordered]);

  const playIndex = useCallback(
    (index: number) => {
      const item = ordered[index];
      if (!item) return;
      if (item.available === false) {
        showToast('该章暂无音频');
        return;
      }
      const pi = playable.findIndex((x) => x.id === item.id);
      if (pi < 0) return;
      void onlineAudioSession.play(book.id, book.title, playable, pi);
    },
    [ordered, playable, book.id, book.title, showToast]
  );

  /** 列表行播放 / 暂停：当前集正在播就暂停，已暂停就继续，其他集则切换播放 */
  const toggleRow = useCallback(
    (index: number) => {
      const item = ordered[index];
      if (!item || item.available === false) return;
      const cur = snap && snap.bookId === book.id && snap.itemId === item.id ? snap : null;
      if (cur) {
        if (cur.phase === 'playing') {
          onlineAudioSession.pause();
          return;
        }
        if (cur.phase === 'paused') {
          onlineAudioSession.toggle();
          return;
        }
        if (cur.phase === 'loading') return;
      }
      playIndex(index);
    },
    [ordered, snap, book.id, playIndex]
  );

  const downloadOne = useCallback(
    async (item: OnlineAudioItem) => {
      setDl((s) => ({ ...s, [item.id]: { state: 'downloading', percent: 0 } }));
      const res = await downloadOnlineAudio(book.id, item, (p) => {
        setDl((s) => ({ ...s, [item.id]: { state: 'downloading', percent: p.percent } }));
      });
      if (res.ok) {
        setDl((s) => ({ ...s, [item.id]: { state: 'done', percent: 100 } }));
        setOffline((s) => ({ ...s, [item.id]: true }));
        showToast(`《${item.chapterTitle}》已下载到本机，可离线收听`);
      } else {
        setDl((s) => ({ ...s, [item.id]: { state: 'error', percent: 0, error: res.error } }));
        showToast(res.error || '下载失败');
      }
    },
    [book.id, showToast]
  );

  const deleteOne = useCallback(
    async (item: OnlineAudioItem) => {
      await removeOfflineAudio(book.id, item);
      setOffline((s) => ({ ...s, [item.id]: false }));
      setDl((s) => {
        const next = { ...s };
        delete next[item.id];
        return next;
      });
      showToast('已删除本机音频');
    },
    [book.id, showToast]
  );

  const downloadAll = useCallback(async () => {
    if (batchRunning) {
      batchAbort.current = true;
      return;
    }
    batchRunningRef.current = true;
    setBatchRunning(true);
    batchAbort.current = false;
    let done = 0;
    for (const item of items) {
      if (batchAbort.current) break;
      if (item.available === false || offline[item.id]) continue;
      // 逐个下载：避免同时占用带宽
      // eslint-disable-next-line no-await-in-loop
      await downloadOne(item);
      done += 1;
    }
    batchRunningRef.current = false;
    setBatchRunning(false);
    if (!batchAbort.current && done > 0) showToast(`已下载 ${done} 集到本机`);
  }, [items, offline, downloadOne, showToast, batchRunning]);

  const renderItem = useCallback(
    ({ item, index: i }: { item: OnlineAudioItem; index: number }) => {
      const state = dl[item.id];
      const isCurrent = here?.itemId === item.id;
      const isPlaying = isCurrent && here?.phase === 'playing';
      const isLoading = isCurrent && here?.phase === 'loading';
      const downloaded = !!offline[item.id];
      const available = item.available !== false;
      const showMeta = available ? item.durationSec > 0 || !!item.date : false;
      if (!available) {
        // 没有音频的章节：置灰展示，不可播放 / 下载
        return (
          <View style={[styles.row, styles.rowOff, { borderBottomColor: theme.line }]}>
            <Text style={[styles.rowIdx, { color: theme.ink2 }]}>{i + 1}</Text>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={[styles.rowTitle, { color: theme.ink2 }]} numberOfLines={2}>
                {item.title}
              </Text>
              <View style={styles.metaRow}>
                <Text style={[styles.metaTxt, { color: theme.ink2 }]}>暂无音频</Text>
              </View>
            </View>
            <View style={styles.rowBtn} />
            <View style={styles.rowPlay}>
              <Icon name="play" size={15} color={theme.ink2} />
            </View>
          </View>
        );
      }
      return (
        <View
          style={[
            styles.row,
            { borderBottomColor: theme.line },
            isCurrent && { backgroundColor: `${theme.tint}14` },
          ]}
        >
          <Text style={[styles.rowIdx, { color: isCurrent ? theme.tint : theme.ink2 }]}>{i + 1}</Text>
          <Pressable
            style={{ flex: 1, minWidth: 0 }}
            onPress={() => toggleRow(i)}
            accessibilityRole="button"
            accessibilityLabel={isPlaying ? `暂停 ${item.title}` : `播放 ${item.title}`}
          >
            <Text style={[styles.rowTitle, { color: isCurrent ? theme.tint : theme.ink }]} numberOfLines={2}>
              {item.title}
            </Text>
            {showMeta ? (
              <View style={styles.metaRow}>
                {item.durationSec > 0 ? (
                  <>
                    <Text style={[styles.metaTxt, { color: theme.ink2 }]}>{formatMinutes(item.durationSec)}</Text>
                    {item.date ? <Text style={[styles.metaTxt, { color: theme.ink2 }]}>·</Text> : null}
                  </>
                ) : null}
                {item.date ? <Text style={[styles.metaTxt, { color: theme.ink2 }]}>{item.date}</Text> : null}
              </View>
            ) : null}
          </Pressable>

          {/* 下载 / 已下载 */}
          <Pressable
            style={({ pressed }) => [styles.rowBtn, pressed && { opacity: 0.55 }]}
            onPress={() => (downloaded ? void deleteOne(item) : void downloadOne(item))}
            hitSlop={6}
            accessibilityRole="button"
            accessibilityLabel={downloaded ? '删除本机音频' : '下载到本机'}
          >
            {state?.state === 'downloading' ? (
              <Text style={[styles.dlPct, { color: theme.tint }]}>{state.percent}%</Text>
            ) : downloaded ? (
              <Icon name="check" size={16} color={theme.tint} />
            ) : (
              <Icon name="download" size={16} color={theme.ink2} />
            )}
          </Pressable>

          {/* 播放 / 暂停 */}
          <Pressable
            style={({ pressed }) => [
              styles.rowPlay,
              { backgroundColor: isCurrent ? theme.tint : theme.well },
              pressed && { opacity: 0.7 },
            ]}
            onPress={() => toggleRow(i)}
            hitSlop={6}
            accessibilityRole="button"
            accessibilityLabel={isPlaying ? '暂停' : '播放'}
          >
            {isLoading ? (
              <ActivityIndicator size="small" color={theme.bg} />
            ) : (
              <Icon name={isPlaying ? 'pause' : 'play'} size={15} color={isCurrent ? theme.bg : theme.ink2} />
            )}
          </Pressable>
        </View>
      );
    },
    [dl, here, offline, deleteOne, downloadOne, toggleRow, theme]
  );

  const hasItems = ordered.length > 0;
  const availableCount = playable.length;
  const listHeight = listContentH > 0 ? Math.min(maxListHeight, Math.max(40, listContentH)) : maxListHeight;

  return (
    <View testID="online-audio-panel" style={styles.wrap}>
      {/* 工具条：排序 · 全部下载 */}
      <View style={styles.toolBar}>
        <Pressable
          style={({ pressed }) => [styles.toolChip, { backgroundColor: theme.well }, pressed && { opacity: 0.6 }]}
          onPress={() => setAsc((v) => !v)}
          accessibilityRole="button"
          accessibilityLabel="切换排序"
        >
          <Text style={[styles.toolChipTxt, { color: theme.ink2 }]}>{asc ? '从旧到新' : '从新到旧'}</Text>
        </Pressable>
        <Text style={[styles.countTxt, { color: theme.ink2 }]} numberOfLines={1}>
          可听 {availableCount}/{items.length} 集
        </Text>
        <View style={{ flex: 1 }} />
        <Pressable
          style={({ pressed }) => [
            styles.toolChip,
            { backgroundColor: theme.well },
            !hasItems && { opacity: 0.4 },
            pressed && { opacity: 0.6 },
          ]}
          onPress={() => void downloadAll()}
          accessibilityRole="button"
          accessibilityLabel={batchRunning ? '停止下载' : '全部下载'}
          disabled={!hasItems}
        >
          <Icon name={batchRunning ? 'close' : 'download'} size={14} color={theme.ink2} />
          <Text style={[styles.toolChipTxt, { color: theme.ink2, marginLeft: 5 }]}>
            {batchRunning ? '停止下载' : '全部下载'}
          </Text>
        </Pressable>
      </View>

      {/* 整体播放倍速：跨集 / 跨页面共用同一档，参考阅读器听书面板的语速 UI */}
      {hasItems ? (
        <View style={styles.rateRow}>
          <AudioRateControl
            rate={onlineRate}
            onChange={(r) => onlineAudioSession.setRate(r)}
            palette={theme}
            testIDPrefix="online-rate"
          />
        </View>
      ) : null}

      {loading ? (
        <View style={styles.center}>
          <ActivityIndicator color={theme.tint} />
          <Text style={[styles.centerTxt, { color: theme.ink2 }]}>正在获取音频列表…</Text>
        </View>
      ) : error ? (
        <View style={styles.center}>
          <Icon name="headphones" size={30} color={theme.ink2} />
          <Text style={[styles.emptyTitle, { color: theme.ink }]}>在线音频加载失败</Text>
          <Text style={[styles.emptySub, { color: theme.ink2 }]}>{error}</Text>
          <Pressable
            style={({ pressed }) => [styles.retryBtn, { backgroundColor: theme.well }, pressed && { opacity: 0.7 }]}
            onPress={() => setReload((n) => n + 1)}
            accessibilityRole="button"
            accessibilityLabel="重试"
          >
            <Text style={[styles.retryTxt, { color: theme.tint }]}>重试</Text>
          </Pressable>
        </View>
      ) : !hasItems ? (
        <View style={styles.center}>
          <Icon name="headphones" size={30} color={theme.ink2} />
          <Text style={[styles.emptyTitle, { color: theme.ink }]}>本书暂无在线音频</Text>
          <Text style={[styles.emptySub, { color: theme.ink2 }]}>
            在线听书按书名匹配，服务端还没有收录这本书的合成音频
          </Text>
        </View>
      ) : (
        <FlatList
          style={[styles.list, { height: listHeight, borderTopColor: theme.line }]}
          data={ordered}
          keyExtractor={(item) => item.id}
          extraData={[dl, offline, here, ordered, theme]}
          showsVerticalScrollIndicator={false}
          nestedScrollEnabled
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ paddingBottom: 4 }}
          onContentSizeChange={(_w, h) => setListContentH(h)}
          renderItem={renderItem}
          ListFooterComponent={
            <Text style={[styles.footNote, { color: theme.ink2 }]}>
              音频由在线听书服务提供 · 置灰章节暂无音频 · 下载后可在无网络时离线收听
            </Text>
          }
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { width: '100%', gap: 6 },
  rateRow: { paddingHorizontal: 2, paddingTop: 6, paddingBottom: 2 },
  toolBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingBottom: 2,
  },
  toolChip: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 10,
    height: 30,
    borderRadius: radius.control,
  },
  toolChipTxt: { fontFamily: fonts.sans, fontSize: 13, lineHeight: 18 },
  countTxt: { fontFamily: fonts.sans, fontSize: 12, lineHeight: 16, ...tabular },
  center: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: 9,
    paddingHorizontal: 20,
    paddingVertical: 26,
  },
  centerTxt: { fontFamily: fonts.sans, fontSize: 13, lineHeight: 18 },
  emptyTitle: { fontFamily: fonts.sans, fontSize: 15, lineHeight: 21, fontWeight: '600' },
  emptySub: {
    fontFamily: fonts.sans,
    fontSize: 12.5,
    lineHeight: 18,
    textAlign: 'center',
  },
  retryBtn: {
    marginTop: 2,
    paddingHorizontal: 18,
    height: 34,
    borderRadius: radius.control,
    alignItems: 'center',
    justifyContent: 'center',
  },
  retryTxt: { fontFamily: fonts.sans, fontSize: 13.5, fontWeight: '600' },
  list: { width: '100%', borderTopWidth: StyleSheet.hairlineWidth },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 9,
    paddingHorizontal: 2,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  rowOff: { opacity: 0.55 },
  rowIdx: {
    width: 24,
    textAlign: 'right',
    fontFamily: fonts.sans,
    fontSize: 14,
    ...tabular,
  },
  rowTitle: { fontFamily: fonts.sans, fontSize: 14.5, lineHeight: 20 },
  metaRow: { flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: 3 },
  metaTxt: { fontFamily: fonts.sans, fontSize: 11.5, lineHeight: 15, ...tabular },
  rowBtn: { width: 30, height: 30, alignItems: 'center', justifyContent: 'center' },
  dlPct: { fontFamily: fonts.sans, fontSize: 10.5, ...tabular },
  rowPlay: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
  },
  footNote: {
    fontFamily: fonts.sans,
    fontSize: 11,
    lineHeight: 16,
    textAlign: 'center',
    paddingHorizontal: 12,
    paddingTop: 10,
    paddingBottom: 4,
  },
});