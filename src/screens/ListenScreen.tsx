import React, { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useStore } from '../store';
import { useShelfVariant } from '../shelfVariant';
import { useIsDesktop, SIDEBAR_W, DESK_MAX_W } from '../layout';
import { MAX_WIDTH } from '../theme';
import { fetchNovelList, type NovelAudioChapter, type NovelAudioNovel } from '../api/novelAudio';
import { onlineAudioSession, type OnlineAudioSnapshot } from '../audio/onlineSession';
import {
  downloadOnlineAudio,
  hasOfflineAudio,
  listOfflineAudioIds,
  novelChapterToItem,
  novelChaptersToItems,
  offlineKeyOf,
  removeOfflineAudio,
} from '../audio/onlineAudio';
import {
  chapterItemId,
  continueInfoOf,
  ensureChapters,
  getCachedChapters,
  listenProgressStore,
  loadHideTitles,
  saveHideTitles,
  sessionBookId,
  type ListenContinue,
  type ListenProgressMap,
} from '../audio/listenLibrary';
import { ListenEditorial } from './ListenEditorial';
import { ListenClassic } from './ListenClassic';

export type ListenDlState = { state: 'downloading' | 'done' | 'error'; percent: number; error?: string };

export type ListenChapterState = {
  /** 从旧到新（接口顺序） */
  items: NovelAudioChapter[];
  loading: boolean;
  error: string | null;
};

/** 听书 Tab 两套 UI（新版编辑式 / 老版经典）共用的数据与回调 */
export type ListenUIProps = {
  desktop: boolean;
  layoutWidth: number;
  insetsTop: number;
  insetsBottom: number;

  novels: NovelAudioNovel[];
  totalEpisodes: number;
  listLoading: boolean;
  listError: string | null;
  onReloadList: () => void;

  hideTitles: boolean;
  onToggleHide: () => void;

  progress: ListenProgressMap;
  cont: ListenContinue | null;
  onOpenNovel: (novel: NovelAudioNovel) => void;
  onContinue: (novel: NovelAudioNovel) => void;

  /** 当前打开的章节页；null = 听书馆书架 */
  activeNovel: NovelAudioNovel | null;
  activeState: ListenChapterState | null;
  asc: boolean;
  onToggleSort: () => void;
  onBack: () => void;
  onRetryChapters: (novel: NovelAudioNovel) => void;
  onCta: (novel: NovelAudioNovel) => void;
  onPlayFirst: (novel: NovelAudioNovel) => void;
  onToggleChapter: (novel: NovelAudioNovel, chapter: NovelAudioChapter) => void;

  dl: Record<number, ListenDlState>;
  offline: Record<number, boolean>;
  batchRunning: boolean;
  onDownload: (novel: NovelAudioNovel, chapter: NovelAudioChapter) => void;
  onDeleteDownload: (novel: NovelAudioNovel, chapter: NovelAudioChapter) => void;
  onToggleDownloadAll: () => void;

  snap: OnlineAudioSnapshot | null;
  /** 在线音频整体播放倍速（0.5×–2.0×） */
  onlineRate: number;
  onOnlineRateChange: (rate: number) => void;
  onMiniToggle: () => void;
  onMiniNext: () => void;
  onMiniStop: () => void;
};

const EMPTY_CHAPTERS: NovelAudioChapter[] = [];

/**
 * 听书 Tab 控制器：
 * - 拉取在线听书服务的书目（/api/novels）与章节（/api/novels/{id}/chapters）；
 * - 播放复用全局 onlineAudioSession（离开页面 / 锁屏继续播），下载复用离线音频存储；
 * - 界面按书架 A/B 变体交给 ListenEditorial（新版·编辑式纸面）或 ListenClassic（老版·经典纸面）。
 */
export function ListenScreen() {
  const { showToast, listenNovelId, setListenNovelId } = useStore();
  const { width } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const desktop = useIsDesktop();
  const layoutWidth = desktop ? Math.min(width - SIDEBAR_W, DESK_MAX_W) : Math.min(width, MAX_WIDTH);
  const editorial = useShelfVariant() === 'editorial';

  /* ---------- 书目列表 ---------- */
  const [novels, setNovels] = useState<NovelAudioNovel[]>([]);
  const [listLoading, setListLoading] = useState(true);
  const [listError, setListError] = useState<string | null>(null);
  const listReq = useRef(0);
  const novelsRef = useRef(novels);
  novelsRef.current = novels;

  const loadNovels = useCallback(async (force: boolean) => {
    const req = (listReq.current += 1);
    setListLoading(true);
    setListError(null);
    try {
      const list = await fetchNovelList(undefined, force);
      if (req !== listReq.current) return;
      const next = Array.isArray(list) ? list : [];
      novelsRef.current = next;
      setNovels(next);
      setListLoading(false);
    } catch (e) {
      if (req !== listReq.current) return;
      setListError(e instanceof Error ? e.message : '听书列表获取失败');
      setListLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadNovels(false);
  }, [loadNovels]);

  /* ---------- 本机偏好（隐藏书名）与收听进度 ---------- */
  const [hideTitles, setHideTitles] = useState(false);
  const hideTitlesRef = useRef(hideTitles);
  hideTitlesRef.current = hideTitles;

  useEffect(() => {
    let alive = true;
    void loadHideTitles().then((v) => {
      if (!alive) return;
      hideTitlesRef.current = v;
      setHideTitles(v);
    });
    void listenProgressStore.hydrate();
    return () => {
      alive = false;
      void listenProgressStore.persistNow();
    };
  }, []);

  const progress = useSyncExternalStore(
    listenProgressStore.subscribe,
    listenProgressStore.getSnapshot,
    listenProgressStore.getSnapshot
  );
  const progressRef = useRef(progress);
  progressRef.current = progress;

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

  /* ---------- 章节缓存 + 章节页状态 ---------- */
  const [chapterState, setChapterState] = useState<Record<number, ListenChapterState>>({});
  const chapterStateRef = useRef(chapterState);
  chapterStateRef.current = chapterState;
  const chapterReq = useRef<Record<number, number>>({});

  const loadChapters = useCallback(async (novelId: number, force: boolean) => {
    const cached = getCachedChapters(novelId);
    if (cached && !force) {
      setChapterState((s) => {
        const cur = s[novelId];
        if (cur && cur.items === cached && !cur.loading && !cur.error) return s;
        return { ...s, [novelId]: { items: cached, loading: false, error: null } };
      });
      return;
    }
    const req = (chapterReq.current[novelId] = (chapterReq.current[novelId] || 0) + 1);
    const prevItems = cached || chapterStateRef.current[novelId]?.items || EMPTY_CHAPTERS;
    setChapterState((s) => ({ ...s, [novelId]: { items: prevItems, loading: true, error: null } }));
    const res = await ensureChapters(novelId, force);
    if (req !== chapterReq.current[novelId]) return;
    const ok = res.ok || res.chapters.length > 0;
    setChapterState((s) => ({
      ...s,
      [novelId]: { items: res.chapters, loading: false, error: ok ? null : res.error || '章节加载失败' },
    }));
  }, []);

  const activeNovel = useMemo(
    () => (listenNovelId != null ? novels.find((n) => n.id === listenNovelId) || null : null),
    [novels, listenNovelId]
  );

  /* 进入章节页：确保章节已加载；书目里找不到这本书时退回听书馆书架 */
  useEffect(() => {
    if (listenNovelId == null) return;
    if (listLoading) return;
    const found = novels.find((n) => n.id === listenNovelId);
    if (!found) {
      if (!listError) setListenNovelId(null);
      return;
    }
    void loadChapters(listenNovelId, false);
  }, [listenNovelId, novels, listLoading, listError, loadChapters, setListenNovelId]);

  /* ---------- 下载状态 ---------- */
  const [dl, setDl] = useState<Record<number, ListenDlState>>({});
  const [offline, setOffline] = useState<Record<number, boolean>>({});
  const offlineRef = useRef<Record<number, boolean>>({});
  const [batchRunning, setBatchRunning] = useState(false);
  const batchRunningRef = useRef(false);
  const batchAbortRef = useRef(false);
  const ascRef = useRef(true);

  /* 切换小说 / 退出章节页时中止未开始的批量下载 */
  useEffect(() => {
    batchAbortRef.current = true;
  }, [listenNovelId]);

  const setOfflineFlag = useCallback((chapterId: number, val: boolean) => {
    offlineRef.current = { ...offlineRef.current, [chapterId]: val };
    setOffline((s) => (s[chapterId] === val ? s : { ...s, [chapterId]: val }));
  }, []);

  const activeState: ListenChapterState | null = activeNovel
    ? chapterState[activeNovel.id] || {
        items: getCachedChapters(activeNovel.id) || EMPTY_CHAPTERS,
        loading: true,
        error: null,
      }
    : null;

  /* 已下载标记（原生落文档目录 / Web 落 IndexedDB，按听书会话 bookId 隔离） */
  const activeItems = activeState?.items || EMPTY_CHAPTERS;
  const activeNovelId = activeNovel?.id ?? null;
  useEffect(() => {
    if (activeNovelId == null || !activeItems.length) return;
    let alive = true;
    const bookId = sessionBookId(activeNovelId);
    void (async () => {
      const ids = await listOfflineAudioIds(bookId);
      const entries = await Promise.all(
        activeItems.map(async (c) => {
          const item = novelChapterToItem(c, 0);
          const ok = ids.has(offlineKeyOf(item)) || (await hasOfflineAudio(bookId, item));
          return [c.id, ok] as const;
        })
      );
      if (!alive) return;
      const map: Record<number, boolean> = {};
      for (const [id, ok] of entries) map[id] = ok;
      offlineRef.current = map;
      setOffline(map);
    })();
    return () => {
      alive = false;
    };
  }, [activeNovelId, activeItems]);

  const downloadOne = useCallback(
    async (novel: NovelAudioNovel, chapter: NovelAudioChapter): Promise<boolean> => {
      const bookId = sessionBookId(novel.id);
      const item = novelChapterToItem(chapter, 0);
      setDl((s) => ({ ...s, [chapter.id]: { state: 'downloading', percent: 0 } }));
      const res = await downloadOnlineAudio(bookId, item, (p) => {
        setDl((s) => ({ ...s, [chapter.id]: { state: 'downloading', percent: p.percent } }));
      });
      if (res.ok) {
        setDl((s) => ({ ...s, [chapter.id]: { state: 'done', percent: 100 } }));
        setOfflineFlag(chapter.id, true);
        showToast(`《${item.chapterTitle}》已下载到本机`);
        return true;
      }
      setDl((s) => ({ ...s, [chapter.id]: { state: 'error', percent: 0, error: res.error } }));
      showToast(res.error || '下载失败');
      return false;
    },
    [setOfflineFlag, showToast]
  );

  const handleDownload = useCallback(
    (novel: NovelAudioNovel, chapter: NovelAudioChapter) => {
      if (offlineRef.current[chapter.id]) return;
      if (dl[chapter.id]?.state === 'downloading') return;
      void downloadOne(novel, chapter);
    },
    [dl, downloadOne]
  );

  const handleDeleteDownload = useCallback(
    async (novel: NovelAudioNovel, chapter: NovelAudioChapter) => {
      await removeOfflineAudio(sessionBookId(novel.id), novelChapterToItem(chapter, 0));
      setOfflineFlag(chapter.id, false);
      setDl((s) => {
        const next = { ...s };
        delete next[chapter.id];
        return next;
      });
      showToast('已删除本机音频');
    },
    [setOfflineFlag, showToast]
  );

  const handleToggleDownloadAll = useCallback(async () => {
    const novel = activeNovel;
    if (!novel) return;
    if (batchRunningRef.current) {
      batchAbortRef.current = true;
      return;
    }
    const chapters = getCachedChapters(novel.id) || chapterStateRef.current[novel.id]?.items || EMPTY_CHAPTERS;
    if (!chapters.length) return;
    const ordered = ascRef.current ? chapters : chapters.slice().reverse();
    batchRunningRef.current = true;
    batchAbortRef.current = false;
    setBatchRunning(true);
    let done = 0;
    for (const ch of ordered) {
      if (batchAbortRef.current) break;
      if (offlineRef.current[ch.id]) continue;
      // 逐个下载，避免同时占用带宽
      // eslint-disable-next-line no-await-in-loop
      const ok = await downloadOne(novel, ch);
      if (ok) done += 1;
    }
    const aborted = batchAbortRef.current;
    batchRunningRef.current = false;
    setBatchRunning(false);
    if (!aborted && done > 0) showToast(`已下载 ${done} 集到本机`);
  }, [activeNovel, downloadOne, showToast]);

  /* ---------- 播放 ---------- */
  const playChapter = useCallback(
    async (novel: NovelAudioNovel, chapter: NovelAudioChapter, startAtSec = 0) => {
      let list = getCachedChapters(novel.id);
      if (!list || !list.length) {
        const res = await ensureChapters(novel.id);
        const fetched = res.chapters;
        if (!fetched.length) {
          showToast(res.error || '章节还没加载出来，请稍后重试');
          return;
        }
        list = fetched;
        setChapterState((s) => ({ ...s, [novel.id]: { items: fetched, loading: false, error: null } }));
      }
      const items = novelChaptersToItems(list);
      const idx = items.findIndex((it) => it.id === chapterItemId(chapter.id));
      if (idx < 0) return;
      void onlineAudioSession.play(sessionBookId(novel.id), novel.title, items, idx, startAtSec);
    },
    [showToast]
  );

  const handleToggleChapter = useCallback(
    (novel: NovelAudioNovel, chapter: NovelAudioChapter) => {
      const cur = onlineAudioSession.getSnapshot();
      const same =
        cur && cur.bookId === sessionBookId(novel.id) && cur.itemId === chapterItemId(chapter.id)
          ? cur
          : null;
      if (same) {
        if (same.phase === 'playing') {
          onlineAudioSession.pause();
          return;
        }
        if (same.phase === 'paused') {
          onlineAudioSession.toggle();
          return;
        }
        if (same.phase === 'loading') return;
      }
      void playChapter(novel, chapter);
    },
    [playChapter]
  );

  /** 书架卷首「继续收听」：切到章节页并从上一次听到的位置接着播 */
  const handleContinue = useCallback(
    async (novel: NovelAudioNovel) => {
      setListenNovelId(novel.id);
      const cur = onlineAudioSession.getSnapshot();
      if (cur && cur.bookId === sessionBookId(novel.id)) {
        if (cur.phase === 'paused') onlineAudioSession.toggle();
        return;
      }
      const pg = progressRef.current[String(novel.id)];
      const res = await ensureChapters(novel.id);
      const chapters = res.chapters;
      if (chapters.length) {
        setChapterState((s) => ({ ...s, [novel.id]: { items: chapters, loading: false, error: null } }));
      }
      if (!chapters.length) {
        if (!res.ok) showToast(res.error || '章节加载失败');
        return;
      }
      const target = (pg && chapters.find((c) => c.id === pg.chapterId)) || chapters[0];
      const startAt = pg && target.id === pg.chapterId ? pg.positionSec || 0 : 0;
      void playChapter(novel, target, startAt);
    },
    [playChapter, setListenNovelId, showToast]
  );

  const handleCta = useCallback(
    (novel: NovelAudioNovel) => {
      const chapters = getCachedChapters(novel.id) || chapterStateRef.current[novel.id]?.items || EMPTY_CHAPTERS;
      const cur = onlineAudioSession.getSnapshot();
      const same = cur && cur.bookId === sessionBookId(novel.id) ? cur : null;
      if (same) {
        if (same.phase === 'playing') {
          onlineAudioSession.pause();
          return;
        }
        if (same.phase === 'paused') {
          onlineAudioSession.toggle();
          return;
        }
        if (same.phase === 'loading') return;
        // ended / error：重播当前集
        const ch = chapters.find((c) => chapterItemId(c.id) === same.itemId) || chapters[0];
        if (ch) void playChapter(novel, ch);
        return;
      }
      const pg = progressRef.current[String(novel.id)];
      const target = (pg && chapters.find((c) => c.id === pg.chapterId)) || chapters[0];
      if (!target) return;
      const startAt = pg && target.id === pg.chapterId ? pg.positionSec || 0 : 0;
      void playChapter(novel, target, startAt);
    },
    [playChapter]
  );

  const handlePlayFirst = useCallback(
    (novel: NovelAudioNovel) => {
      const chapters = getCachedChapters(novel.id) || chapterStateRef.current[novel.id]?.items || EMPTY_CHAPTERS;
      if (!chapters.length) return;
      void playChapter(novel, chapters[0], 0);
    },
    [playChapter]
  );

  const handleMiniToggle = useCallback(() => {
    const cur = onlineAudioSession.getSnapshot();
    if (!cur || cur.phase === 'loading') return;
    onlineAudioSession.toggle();
  }, []);
  const handleMiniNext = useCallback(() => onlineAudioSession.next(), []);
  const handleMiniStop = useCallback(() => onlineAudioSession.stop(), []);

  /* ---------- 其它交互 ---------- */
  const handleOpenNovel = useCallback(
    (novel: NovelAudioNovel) => {
      setListenNovelId(novel.id);
    },
    [setListenNovelId]
  );

  const handleBack = useCallback(() => setListenNovelId(null), [setListenNovelId]);

  const handleToggleHide = useCallback(() => {
    const next = !hideTitlesRef.current;
    hideTitlesRef.current = next;
    setHideTitles(next);
    void saveHideTitles(next);
    showToast(next ? `已隐藏全部书名（${novelsRef.current.length} 本）` : '已显示全部书名');
  }, [showToast]);

  const handleRetryChapters = useCallback(
    (novel: NovelAudioNovel) => {
      void loadChapters(novel.id, true);
    },
    [loadChapters]
  );

  const [asc, setAsc] = useState(true);
  ascRef.current = asc;
  const handleToggleSort = useCallback(() => setAsc((v) => !v), []);

  const totalEpisodes = useMemo(
    () => novels.reduce((a, n) => a + (Number(n.chapter_count) || 0), 0),
    [novels]
  );

  const cont = useMemo(() => continueInfoOf(novels, progress), [novels, progress]);

  const ui: ListenUIProps = {
    desktop,
    layoutWidth,
    insetsTop: insets.top,
    insetsBottom: insets.bottom,
    novels,
    totalEpisodes,
    listLoading,
    listError,
    onReloadList: () => void loadNovels(true),
    hideTitles,
    onToggleHide: handleToggleHide,
    progress,
    cont,
    onOpenNovel: handleOpenNovel,
    onContinue: (novel) => void handleContinue(novel),
    activeNovel,
    activeState,
    asc,
    onToggleSort: handleToggleSort,
    onBack: handleBack,
    onRetryChapters: handleRetryChapters,
    onCta: handleCta,
    onPlayFirst: handlePlayFirst,
    onToggleChapter: handleToggleChapter,
    dl,
    offline,
    batchRunning,
    onDownload: handleDownload,
    onDeleteDownload: (novel, chapter) => void handleDeleteDownload(novel, chapter),
    onToggleDownloadAll: () => void handleToggleDownloadAll(),
    snap,
    onlineRate,
    onOnlineRateChange: (rate) => onlineAudioSession.setRate(rate),
    onMiniToggle: handleMiniToggle,
    onMiniNext: handleMiniNext,
    onMiniStop: handleMiniStop,
  };

  return editorial ? <ListenEditorial {...ui} /> : <ListenClassic {...ui} />;
}