import React, { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import {
  ActivityIndicator,
  Animated,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Icon } from './Icon';
import { Slider } from './Slider';
import { useStore } from '../store';
import { health } from '../api/bridge';
import { NATIVE } from '../motion';
import { colors, fonts, radius, tabular } from '../theme';
import {
  downloadOnlineAudio,
  fetchOnlineAudioList,
  formatDuration,
  formatMinutes,
  hasOfflineAudio,
  listOfflineAudioIds,
  removeOfflineAudio,
  type OnlineAudioItem,
} from '../audio/onlineAudio';
import { onlineAudioSession } from '../audio/onlineSession';
import type { Book, Chapter } from '../types';

type Props = {
  visible: boolean;
  onClose: () => void;
  book: Book;
  /** 正文目录：一章对应一条音频 */
  chapters: Chapter[] | null;
};

type DlState = { state: 'downloading' | 'done' | 'error'; percent: number; error?: string };

/**
 * 在线听书页：本书的音频列表（每章一条）
 * - 在线播放 / 下载到本机离线播放 / 播完自动续下一集
 * - 播放走独立会话（onlineAudioSession），关掉本页或离开阅读器都继续播
 */
export function OnlineAudioPage({ visible, onClose, book, chapters }: Props) {
  const { showToast, bridge, authToken } = useStore();
  const insets = useSafeAreaInsets();
  const [items, setItems] = useState<OnlineAudioItem[]>([]);
  const [loading, setLoading] = useState(false);
  /** true = 从旧到新 */
  const [asc, setAsc] = useState(true);
  const [dl, setDl] = useState<Record<string, DlState>>({});
  const [offline, setOffline] = useState<Record<string, boolean>>({});
  const [batchRunning, setBatchRunning] = useState(false);
  const batchAbort = useRef(false);
  const batchRunningRef = useRef(false);
  const anim = useRef(new Animated.Value(0)).current;

  const snap = useSyncExternalStore(
    onlineAudioSession.subscribe,
    onlineAudioSession.getSnapshot,
    onlineAudioSession.getSnapshot
  );
  const here = snap && snap.bookId === book.id ? snap : null;

  useEffect(() => {
    if (!visible) return;
    anim.setValue(0);
    Animated.timing(anim, { toValue: 1, duration: 220, useNativeDriver: NATIVE }).start();
    let alive = true;
    setLoading(true);
    /* 书源上下文：桥接声明支持章节音频（/api/health 的 audio 能力位）时才走真实接口，
       否则先用 mock 假数据，接口就绪后无需改 UI */
    void (async () => {
      const h = await health(bridge.base);
      const ctx = h.ok && h.audio ? { base: bridge.base, token: authToken } : undefined;
      onlineAudioSession.setContext(ctx ?? null);
      const list = await fetchOnlineAudioList(book, chapters, ctx);
      if (!alive) return;
      setItems(list.items);
      setLoading(false);
      const ids = await listOfflineAudioIds(book.id);
      if (!alive) return;
      const map: Record<string, boolean> = {};
      for (const it of list.items) {
        map[it.id] = ids.has(it.id) || (await hasOfflineAudio(book.id, it));
      }
      if (alive) setOffline(map);
    })();
    return () => {
      alive = false;
      batchAbort.current = true;
    };
  }, [visible, book.id, chapters, anim, bridge.base, authToken]);

  const ordered = useMemo(() => (asc ? items : [...items].reverse()), [items, asc]);

  const playIndex = useCallback(
    (index: number) => {
      const list = ordered;
      const item = list[index];
      if (!item) return;
      void onlineAudioSession.play(book.id, book.title, list, index);
    },
    [ordered, book.id, book.title]
  );

  const downloadOne = useCallback(
    async (item: OnlineAudioItem) => {
      setDl((s) => ({ ...s, [item.id]: { state: 'downloading', percent: 0 } }));
      const res = await downloadOnlineAudio(
        book.id,
        item,
        (p) => {
          setDl((s) => ({ ...s, [item.id]: { state: 'downloading', percent: p.percent } }));
        },
        { base: bridge.base, token: authToken }
      );
      if (res.ok) {
        setDl((s) => ({ ...s, [item.id]: { state: 'done', percent: 100 } }));
        setOffline((s) => ({ ...s, [item.id]: true }));
        showToast(`《${item.chapterTitle}》已下载到本机，可离线收听`);
      } else {
        setDl((s) => ({ ...s, [item.id]: { state: 'error', percent: 0, error: res.error } }));
        showToast(res.error || '下载失败');
      }
    },
    [book.id, showToast, bridge.base, authToken]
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
    [book.id, showToast, bridge.base, authToken]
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
      if (offline[item.id]) continue;
      // 逐个下载：避免同时占用带宽
      // eslint-disable-next-line no-await-in-loop
      await downloadOne(item);
      done += 1;
    }
    batchRunningRef.current = false;
    setBatchRunning(false);
    if (!batchAbort.current && done > 0) showToast(`已下载 ${done} 集到本机`);
  }, [items, offline, downloadOne, showToast, batchRunning]);

  const togglePlay = useCallback(() => {
    if (!here) {
      playIndex(0);
      return;
    }
    if (here.phase === 'playing') {
      onlineAudioSession.pause();
      return;
    }
    if (here.phase === 'paused') {
      onlineAudioSession.toggle();
      return;
    }
    onlineAudioSession.play(book.id, book.title, ordered, here.index);
  }, [here, ordered, book.id, book.title, playIndex]);

  const position = here?.positionSec ?? 0;
  const duration = here?.durationSec ?? 0;
  const progress = duration > 0 ? Math.max(0, Math.min(1, position / duration)) : 0;

  const translateY = anim.interpolate({ inputRange: [0, 1], outputRange: [28, 0] });

  return (
    <Modal visible={visible} transparent animationType="none" onRequestClose={onClose} statusBarTranslucent>
      <View style={styles.root}>
        <Animated.View style={[styles.backdrop, { opacity: anim }]}>
          <Pressable style={styles.fill} onPress={onClose} accessibilityRole="button" accessibilityLabel="关闭" />
        </Animated.View>

        <Animated.View
          style={[
            styles.page,
            { opacity: anim, transform: [{ translateY }], paddingTop: Math.max(insets.top, 12) + 4 },
          ]}
        >
          {/* 顶部：返回 · 标题 · 关闭 */}
          <View style={styles.head}>
            <Pressable
              style={({ pressed }) => [styles.headBtn, pressed && { opacity: 0.6 }]}
              onPress={onClose}
              accessibilityRole="button"
              accessibilityLabel="返回"
            >
              <Icon name="back" size={20} color={colors.ink} />
            </Pressable>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={styles.headTitle} numberOfLines={1}>
                在线听书
              </Text>
              <Text style={styles.headSub} numberOfLines={1}>
                {book.title} · 共 {items.length} 集
              </Text>
            </View>
            <Pressable
              style={({ pressed }) => [styles.headBtn, pressed && { opacity: 0.6 }]}
              onPress={onClose}
              accessibilityRole="button"
              accessibilityLabel="关闭"
            >
              <Icon name="close" size={18} color={colors.ink2} />
            </Pressable>
          </View>

          {/* 工具条：排序 · 全部下载 */}
          <View style={styles.toolBar}>
            <Pressable
              style={({ pressed }) => [styles.toolChip, pressed && { opacity: 0.6 }]}
              onPress={() => setAsc((v) => !v)}
              accessibilityRole="button"
              accessibilityLabel="切换排序"
            >
              <Text style={styles.toolChipTxt}>{asc ? '从旧到新' : '从新到旧'}</Text>
            </Pressable>
            <View style={{ flex: 1 }} />
            <Pressable
              style={({ pressed }) => [styles.toolChip, pressed && { opacity: 0.6 }]}
              onPress={() => void downloadAll()}
              accessibilityRole="button"
              accessibilityLabel="全部下载"
              disabled={batchRunning}
            >
              <Icon name="download" size={14} color={colors.ink2} />
              <Text style={[styles.toolChipTxt, { marginLeft: 5 }]}>
                {batchRunning ? '下载中…' : '全部下载'}
              </Text>
            </Pressable>
          </View>

          {loading ? (
            <View style={styles.center}>
              <ActivityIndicator color={colors.tint} />
              <Text style={styles.centerTxt}>正在获取音频列表…</Text>
            </View>
          ) : (
            <ScrollView
              style={{ flex: 1 }}
              showsVerticalScrollIndicator={false}
              contentContainerStyle={{ paddingBottom: 18 }}
            >
              {ordered.map((item, i) => {
                const state = dl[item.id];
                const isCurrent = here?.itemId === item.id;
                const isPlaying = isCurrent && here?.phase === 'playing';
                const downloaded = !!offline[item.id];
                return (
                  <View key={item.id} style={[styles.row, isCurrent && styles.rowOn]}>
                    <Text style={[styles.rowIdx, isCurrent && { color: colors.tint }]}>{i + 1}</Text>
                    <Pressable
                      style={{ flex: 1, minWidth: 0 }}
                      onPress={() => playIndex(i)}
                      accessibilityRole="button"
                      accessibilityLabel={`播放 ${item.title}`}
                    >
                      <Text style={[styles.rowTitle, isCurrent && { color: colors.tint }]} numberOfLines={2}>
                        {item.title}
                      </Text>
                      <View style={styles.metaRow}>
                        <Text style={styles.metaTxt}>{formatMinutes(item.durationSec)}</Text>
                        <Text style={styles.metaDot}>·</Text>
                        <Text style={styles.metaTxt}>{item.date}</Text>
                        {item.plays ? (
                          <>
                            <Text style={styles.metaDot}>·</Text>
                            <Icon name="play" size={10} color={colors.ink3} />
                            <Text style={styles.metaTxt}>{item.plays}</Text>
                          </>
                        ) : null}
                      </View>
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
                        <Text style={styles.dlPct}>{state.percent}%</Text>
                      ) : downloaded ? (
                        <Icon name="check" size={16} color={colors.success} />
                      ) : (
                        <Icon name="download" size={16} color={colors.ink2} />
                      )}
                    </Pressable>

                    {/* 播放 */}
                    <Pressable
                      style={({ pressed }) => [
                        styles.rowPlay,
                        isCurrent && { backgroundColor: colors.tint },
                        pressed && { opacity: 0.7 },
                      ]}
                      onPress={() => playIndex(i)}
                      hitSlop={6}
                      accessibilityRole="button"
                      accessibilityLabel={isPlaying ? '暂停' : '播放'}
                    >
                      <Icon name={isPlaying ? 'pause' : 'play'} size={15} color={isCurrent ? colors.canvas : colors.ink2} />
                    </Pressable>
                  </View>
                );
              })}
              <Text style={styles.footNote}>
                试听数据（后台接口待接入）· 下载后可在无网络时离线收听
              </Text>
            </ScrollView>
          )}

          {/* 底部播放条 */}
          <View style={[styles.footer, { paddingBottom: Math.max(insets.bottom, 10) + 8 }]}>
            <View style={styles.nowRow}>
              <Text style={styles.nowTitle} numberOfLines={1}>
                {here ? here.title : '尚未开始播放'}
              </Text>
              <Text style={styles.nowSub} numberOfLines={1}>
                {here
                  ? `${formatDuration(position)} / ${formatDuration(duration)} · ${
                      here.offline ? '离线文件' : '在线播放'
                    }${here.total ? ` · 第 ${here.index + 1}/${here.total} 集` : ''}`
                  : '选一集开始收听，播完自动续下一集'}
              </Text>
            </View>
            <Slider
              value={position}
              min={0}
              max={Math.max(1, duration)}
              step={0}
              onChange={(v) => onlineAudioSession.seekTo(v)}
              trackColor={colors.well}
              fillColor={colors.tint}
              thumbColor={colors.glass}
              thumbBorderColor={colors.tint}
              labelColor={colors.ink2}
              disabled={!here}
              accessibilityLabel="播放进度"
            />
            <View style={styles.ctrlRow}>
              <Pressable
                style={({ pressed }) => [styles.ctrlBtn, pressed && { opacity: 0.6 }]}
                onPress={() => onlineAudioSession.prev()}
                accessibilityRole="button"
                accessibilityLabel="上一集"
              >
                <View style={{ transform: [{ rotate: '180deg' }] }}>
                  <Icon name="chevron" size={16} color={colors.ink2} />
                </View>
              </Pressable>
              <Pressable
                style={({ pressed }) => [styles.playBig, { backgroundColor: colors.tint }, pressed && { opacity: 0.75 }]}
                onPress={togglePlay}
                accessibilityRole="button"
                accessibilityLabel={here?.phase === 'playing' ? '暂停' : '播放'}
              >
                <Icon name={here?.phase === 'playing' ? 'pause' : 'play'} size={20} color={colors.canvas} />
              </Pressable>
              <Pressable
                style={({ pressed }) => [styles.ctrlBtn, pressed && { opacity: 0.6 }]}
                onPress={() => onlineAudioSession.next()}
                accessibilityRole="button"
                accessibilityLabel="下一集"
              >
                <Icon name="chevron" size={16} color={colors.ink2} />
              </Pressable>
              <View style={{ flex: 1 }} />
              <Text style={styles.pctTxt}>{Math.round(progress * 100)}%</Text>
            </View>
          </View>
        </Animated.View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, justifyContent: 'flex-end', alignItems: 'center' },
  fill: { flex: 1 },
  backdrop: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'rgba(17,17,19,0.26)',
  },
  page: {
    width: '100%',
    maxWidth: 520,
    height: '92%',
    backgroundColor: colors.canvas,
    borderTopLeftRadius: radius.hero,
    borderTopRightRadius: radius.hero,
    overflow: 'hidden',
    ...(Platform.OS === 'web'
      ? ({ boxShadow: '0 -6px 28px rgba(26,25,22,0.14)' } as any)
      : {
          shadowColor: '#1A1916',
          shadowOpacity: 0.12,
          shadowRadius: 24,
          shadowOffset: { width: 0, height: -8 },
          elevation: 16,
        }),
  },
  head: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 14, paddingBottom: 8 },
  headBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.well,
  },
  headTitle: { fontFamily: fonts.sans, fontSize: 17, lineHeight: 23, fontWeight: '600', color: colors.ink },
  headSub: { fontFamily: fonts.sans, fontSize: 12.5, lineHeight: 17, color: colors.ink2, marginTop: 2 },
  toolBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 14,
    paddingBottom: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.hairline,
  },
  toolChip: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 10,
    height: 30,
    borderRadius: radius.control,
    backgroundColor: colors.well,
  },
  toolChipTxt: { fontFamily: fonts.sans, fontSize: 13, lineHeight: 18, color: colors.ink2 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 10 },
  centerTxt: { fontFamily: fonts.sans, fontSize: 13, color: colors.ink2 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 11,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.hairline,
  },
  rowOn: { backgroundColor: `${colors.tint}0F` },
  rowIdx: {
    width: 26,
    textAlign: 'right',
    fontFamily: fonts.sans,
    fontSize: 15,
    color: colors.ink3,
    ...tabular,
  },
  rowTitle: { fontFamily: fonts.sans, fontSize: 15, lineHeight: 21, color: colors.ink },
  metaRow: { flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: 4 },
  metaTxt: { fontFamily: fonts.sans, fontSize: 12, lineHeight: 16, color: colors.ink3, ...tabular },
  metaDot: { fontFamily: fonts.sans, fontSize: 12, color: colors.ink3 },
  rowBtn: { width: 32, height: 32, alignItems: 'center', justifyContent: 'center' },
  dlPct: { fontFamily: fonts.sans, fontSize: 10.5, color: colors.tint, ...tabular },
  rowPlay: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.well,
  },
  footNote: {
    fontFamily: fonts.sans,
    fontSize: 11.5,
    lineHeight: 17,
    color: colors.ink3,
    textAlign: 'center',
    paddingHorizontal: 20,
    paddingTop: 14,
  },
  footer: {
    paddingHorizontal: 14,
    paddingTop: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.hairline,
    backgroundColor: colors.glass,
  },
  nowRow: { marginBottom: 2 },
  nowTitle: { fontFamily: fonts.sans, fontSize: 13.5, lineHeight: 19, fontWeight: '600', color: colors.ink },
  nowSub: { fontFamily: fonts.sans, fontSize: 11.5, lineHeight: 16, color: colors.ink2, marginTop: 1, ...tabular },
  ctrlRow: { flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: 2 },
  ctrlBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.well,
  },
  playBig: { width: 46, height: 46, borderRadius: 23, alignItems: 'center', justifyContent: 'center' },
  pctTxt: { fontFamily: fonts.sans, fontSize: 12, color: colors.ink2, ...tabular },
});






