import React, { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import {
  Animated,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type LayoutChangeEvent,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useIsDesktop } from '../layout';
import { Icon, type IconName } from '../components/Icon';
import { Sheet } from '../components/Sheet';
import { RenameBookSheet } from '../components/RenameBookSheet';
import { DownloadDoneSheet, type DownloadDoneInfo } from '../components/DownloadDoneSheet';
import { downloadPercent, downloadStageText } from '../books/downloadStatus';
import { ThemePicker } from '../components/ThemePicker';
import { TurnPicker, turnLabel } from '../components/TurnPicker';
import { ReaderPager } from '../components/ReaderPager';
import { ReaderScroll } from '../components/ReaderScroll';
import { PrimaryButton } from '../components/Glass';
import { loadChapters } from '../books/importer';
import { formatBytes } from '../api/bridge';
import { floatingShadow, fonts, radius, readerThemes, nightReaderThemes, tabular, type ReaderTheme, type Palette } from '../theme';
import { useDisplayMode, usePalette } from '../display';
import { DUR, EASE_OUT, NATIVE, Pulse, usePressScale } from '../motion';
import { useOlaValue } from '../anim/useOlaValue';
import { listenSession } from '../audio/listenSession';
import { onlineAudioSession } from '../audio/onlineSession';
import { OnlineAudioPanel } from '../components/OnlineAudioPage';
import { buildBookAudioPack, type PackProgress } from '../audio/offlinePack';
import { getAudioPackMeta, type AudioPackMeta } from '../audio/audioCache';
import { Slider } from '../components/Slider';
import {
  ENGINE_LABEL,
  rateLabel,
  splitChunks,
  TTS_RATE_DEFAULT,
  TTS_RATE_MAX,
  TTS_RATE_MIN,
  TTS_RATE_STEP,
  TTS_VOICES,
  voiceDesc,
  voiceEngine,
  voiceName,
  type TtsEngine,
  type TtsVoice,
} from '../audio/voices';
import { useStore } from '../store';
import {
  findPageAt,
  findStartPage,
  pageProgress,
  paginateBook,
  scrollLayoutFromPaged,
  type PagedBook,
  type ScrollLayout,
} from '../reader/paginate';
import { clampLineSpacing, LINE_SPACING_STEP } from '../reader/prefs';
import { clearWebSelection, getSelectionStartInReader, getSelectionTextWithin } from '../reader/selection';
import { addReaderNote, deleteReaderNote, formatNoteTime, useAllReaderNotes, type ReaderNote } from '../reader/notes';
import type { Book, Chapter, ReaderThemeKey } from '../types';

const HAIR = StyleSheet.hairlineWidth;
const TOP_RESERVE = 78;
/** 手机端更矮的顶部标题栏留白：圆形按钮 38 + 上下间距 8 + 进度条 3 + 余量 */
const TOP_RESERVE_MOBILE = 52;
/** 听书音色卡片：三列网格的列间距与测宽 */
const VOICE_GAP = 8;

function clampPct(n: number): number {
  return Math.max(0, Math.min(100, Math.round(n)));
}

/**
 * 阅读器：Kindle 式一屏一页横向分页阅读（手势跟手 / 左右边缘点击 / 键盘方向键翻页）。
 * - 顶部与底部工具栏为浮层，点正文中间可收起；顶部始终保留标题栏高度，收起时正文不跳动、也不被标题栏遮挡
 * - 阅读主题弹窗直选，五套纸面色通过预览卡片清晰展示
 * - 翻页、章节、进度按当前屏幕宽高实时分页，跨章自动接续
 * - 听书：底部「听书」打开朗读面板，本机桥接 Edge 神经语音逐句朗读当前章节
 */
export function ReaderScreen({ book, onClose }: { book: Book; onClose: () => void }) {
  const { colors, styles } = useThemed();
  const { prefs, setPrefs, updateProgress, showToast, inShelf, bridge, authToken, downloadShelfBook, downloadProgress } = useStore();
  const insets = useSafeAreaInsets();
  const displayMode = useDisplayMode();
  const inkMode = displayMode === 'ink' || !!prefs.inkMode || prefs.theme === 'ink';
  const nightMode = displayMode === 'night' || prefs.theme === 'night';
  const baseThemeKey: Exclude<ReaderThemeKey, 'ink' | 'night'> = prefs.theme === 'ink' || prefs.theme === 'night' ? 'paper' : prefs.theme;
  const theme: ReaderTheme = nightMode
    ? nightReaderThemes[baseThemeKey]
    : inkMode
      ? { ...readerThemes[baseThemeKey], bodyFont: readerThemes.ink.bodyFont }
      : readerThemes[baseThemeKey];
  const desktop = useIsDesktop();
  const bodyFont = theme.bodyFont ?? fonts.sans;
  /** 桌面阅读器左侧常驻目录栏（默认展开，可用顶部「目录」按钮收起） */
  const [deskToc, setDeskToc] = useState(true);
  const bottomInset = Math.max(insets.bottom, 8) + 12;

  const [chapters, setChapters] = useState<Chapter[] | null>(null);
  /** 正文加载状态：missing 时展示「下载到本机」入口，避免停在无内容占位页 */
  const [loadState, setLoadState] = useState<'loading' | 'ready' | 'missing'>('loading');
  const [bookDownloading, setBookDownloading] = useState(false);
  const [downloadDone, setDownloadDone] = useState<DownloadDoneInfo | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const chaptersRef = useRef<Chapter[]>([]);
  const [pageIndex, setPageIndex] = useState(0);
  const pageIndexRef = useRef(0);
  const [progress, setProgress] = useState(() => clampPct(book.progress ?? 0));
  const [tocOpen, setTocOpen] = useState(false);
  const [renameOpen, setRenameOpen] = useState(false);
  const [fontOpen, setFontOpen] = useState(false);
  const [themeOpen, setThemeOpen] = useState(false);
  /** 翻页方式弹窗（手机端底部「翻页」入口 / 桌面端顶部「翻页」工具） */
  const [turnOpen, setTurnOpen] = useState(false);
  /** 上下滚动模式：当前章索引、目录跳章目标 */
  const [scrollChapter, setScrollChapter] = useState(0);
  const [scrollJump, setScrollJump] = useState<{ chapterIndex: number; nonce: number } | null>(null);
  /** 沉浸阅读：点正文收起顶部/底部工具，再点一次恢复 */
  const [chrome, setChrome] = useState(true);
  /** 选区摘录文字（Web / H5 长按或拖选正文时出现「写笔记」悬浮按钮） */
  const [selQuote, setSelQuote] = useState('');
  const selQuoteRef = useRef('');
  selQuoteRef.current = selQuote;
  /** Web 选区起点（章节 + 段落 + 字符偏移），用于从选中文字开始朗读 */
  const selStartRef = useRef<{ chapterIndex: number; p: number; s: number } | null>(null);
  /** 滚动模式下视口顶端第一行（章节 + 行号），用于从当前页面第一行开始朗读 */
  const scrollLineRef = useRef({ chapterIndex: 0, lineIndex: 0 });
  /** 笔记列表弹层 */
  const [noteListOpen, setNoteListOpen] = useState(false);
  /** 正在撰写笔记：摘录原文 + 归属章节 */
  const [noteDraft, setNoteDraft] = useState<{ quote: string; chapterIndex: number; chapterTitle: string } | null>(null);
  const [noteText, setNoteText] = useState('');
  const allNotes = useAllReaderNotes();
  const bookNotes = useMemo(() => allNotes.filter((n) => n.bookId === book.id), [allNotes, book.id]);
  const [layout, setLayout] = useState({ width: 0, height: 0 });
  /** 听书（TTS）：面板开关；播放状态订阅全局会话（离开阅读页仍可在后台继续） */
  const [listenOpen, setListenOpen] = useState(() => {
    const s = listenSession.getSnapshot();
    return !!s && s.bookId === book.id && s.phase !== 'idle' && s.phase !== 'error';
  });
  const sessionSnap = useSyncExternalStore(listenSession.subscribe, listenSession.getSnapshot, listenSession.getSnapshot);
  const sessionHere = sessionSnap && sessionSnap.bookId === book.id ? sessionSnap : null;
  const listenPhase = sessionHere?.phase ?? 'idle';
  const activeHL = sessionHere?.highlight ?? null;
  const chunkPos = sessionHere ? { i: sessionHere.chunkIndex + 1, n: sessionHere.chunkTotal } : { i: 0, n: 0 };
  const ttsFallback = sessionHere?.fallback ?? false;
  const listenActiveHere = listenPhase === 'loading' || listenPhase === 'playing' || listenPhase === 'paused';
  /** 听书面板内的「在线听书」页签：章节列表直接显示在当前面板里，不再另弹一层 */
  const [onlineTab, setOnlineTab] = useState(false);
  const onlineSnap = useSyncExternalStore(
    onlineAudioSession.subscribe,
    onlineAudioSession.getSnapshot,
    onlineAudioSession.getSnapshot
  );
  const onlineHere = onlineSnap && onlineSnap.bookId === book.id ? onlineSnap : null;
  const onlineActiveHere =
    !!onlineHere && (onlineHere.phase === 'loading' || onlineHere.phase === 'playing' || onlineHere.phase === 'paused');
  /** 用户手动翻到其他页/章节浏览时暂停自动翻页跟随，但不影响后台朗读继续 */
  const [followListen, setFollowListen] = useState(true);
  /** 听书音色目录：默认内置；桥接可用时拉 /api/voices 拿真实列表（含控制台添加的讯飞超拟人音色） */
  const [voiceCatalog, setVoiceCatalog] = useState<TtsVoice[]>(TTS_VOICES);
  const [engineReady, setEngineReady] = useState<Record<TtsEngine, boolean>>({ edge: true, xfyun: false });
  /** 音色网格容器宽度（三列等宽卡片：按实际宽度算列宽，不用百分比 hack） */
  const [voiceW, setVoiceW] = useState(0);
  /** 离线语音包（Web / H5）：当前书 + 音色 + 语速整本预合成到 IndexedDB */
  const [packMeta, setPackMeta] = useState<AudioPackMeta | null>(null);
  const [packProgress, setPackProgress] = useState<{ done: number; total: number } | null>(null);
  const packJobRef = useRef<{ canceled: boolean; voice: string; rate: number } | null>(null);
  const packUiAtRef = useRef(0);
  const playPress = usePressScale(0.94);
  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;
  const bridgeBaseRef = useRef(bridge.base);
  bridgeBaseRef.current = bridge.base;
  const authTokenRef = useRef(authToken);
  authTokenRef.current = authToken;
  const startListenRef = useRef<
    ((override?: { chapterIndex?: number; startAt?: { p: number; s: number } | null }) => void) | null
  >(null);

  /* 拉桥接音色列表：双引擎可用性 + 控制台添加的讯飞超拟人音色（进入阅读器即拉一次，打开面板再刷新） */
  useEffect(() => {
    const base = bridgeBaseRef.current;
    if (!base) return;
    let alive = true;
    (async () => {
      try {
        const signal =
          typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
            ? AbortSignal.timeout(6000)
            : undefined;
        const res = await fetch(`${base}/api/voices`, signal ? { signal } : undefined);
        if (!res.ok || !alive) {
          return;
        }
        const j = (await res.json()) as {
          voices?: Array<{ id: string; name?: string; desc?: string; gender?: string; engine?: string }>;
          engines?: Array<{ id?: string; ready?: boolean }>;
          tts?: boolean;
          xfyun?: boolean;
        };
        if (!alive) return;
        let list: TtsVoice[] = TTS_VOICES;
        if (Array.isArray(j.voices) && j.voices.length) {
          list = j.voices
            .filter((v) => v && typeof v.id === 'string' && v.id)
            .map((v) => ({
              id: v.id,
              name: v.name || v.id,
              desc: v.desc || (v.engine === 'xfyun' ? '超拟人音色' : '神经语音'),
              gender: v.gender === '男' ? ('男' as const) : ('女' as const),
              engine: v.engine === 'xfyun' ? ('xfyun' as const) : ('edge' as const),
            }));
          setVoiceCatalog(list);
        }
        const ready: Record<TtsEngine, boolean> = {
          edge: typeof j.tts === 'boolean' ? j.tts : true,
          xfyun: typeof j.xfyun === 'boolean' ? j.xfyun : false,
        };
        if (Array.isArray(j.engines)) {
          for (const e of j.engines) {
            if (e && (e.id === 'edge' || e.id === 'xfyun')) ready[e.id] = !!e.ready;
          }
        }
        setEngineReady(ready);
        // 当前所选引擎在线上未启用（如线上服务器没装 edge-tts）时，自动切到可用引擎的第一个音色
        const curEng = voiceEngine(prefsRef.current.voice);
        if (!ready[curEng]) {
          const alt: TtsEngine | null = ready.xfyun ? 'xfyun' : ready.edge ? 'edge' : null;
          if (alt && alt !== curEng) {
            const first = list.find((v) => v.engine === alt);
            if (first) {
              setPrefs({ voice: first.id });
              if (listenSession.isActive(book.id)) listenSession.setOptions({ voice: first.id });
            }
          }
        }
      } catch {
        // 桥接未连接：保持内置目录
      }
    })();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [listenOpen, bridge.base]);

  const enter = useRef(new Animated.Value(0)).current;
  const chromeAnim = useRef(new Animated.Value(1)).current;
  /* 顶部进度条：由 Ola 平滑追随 progress */
  const progAnim = useOlaValue(progress, 280);

  const pagedRef = useRef<PagedBook | null>(null);
  const initialRef = useRef({ progress: book.progress, at: book.at });
  const latestGlobal = useRef(book.progress ?? 0);
  const lastChapterAt = useRef<string | undefined>(book.at);
  const restored = useRef(false);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const wasInShelf = useRef(inShelf(book.id)).current;

  const fontSize = prefs.fontSize;
  /** 顶部标题栏是浮层：显隐都保留同样的顶部留白，标题栏浮在留白上，不遮挡正文也不触发重新分页 */
  const topPad = desktop ? TOP_RESERVE : TOP_RESERVE_MOBILE;
  /** 底栏同为浮层：分页高度与工具栏显隐无关，避免点正文切工具栏时页面跳动；底部固定预留页脚「页码」高度，正文不与页码重叠 */
  const bottomSafe = desktop ? 26 : bottomInset + 22;
  /** 上下滚动模式的底部页码安全区：正文视口在此高度之上结束，底部 40px 留给页码，避免正文滚到屏幕最底被页码/系统栏压住 */
  const scrollFootH = desktop ? 40 : Math.max(40, bottomInset + 24);
  const scrollFooterBottom = desktop ? 10 : bottomInset;
  const contentW = desktop
    ? Math.max(160, Math.min(layout.width - 96, 760))
    : Math.max(160, layout.width - 48);
  const contentH = Math.max(140, layout.height - topPad - bottomSafe);

  const paged = useMemo(() => {
    if (!chapters || !chapters.length || layout.width < 100 || layout.height < 100) return null;
    return paginateBook(chapters, {
      width: contentW,
      height: contentH,
      fontSize,
      fontFamily: bodyFont,
      lineSpacing: prefs.lineSpacing,
    });
  }, [chapters, layout.width, layout.height, contentW, contentH, fontSize, bodyFont, prefs.lineSpacing]);
  pagedRef.current = paged;

  /** 上下滚动模式排版：直接复用分页折行结果，避免整本书重复折行；ReaderScroll 内再做章节虚拟化 */
  const scrollLayout = useMemo(() => {
    if (prefs.turn !== 'scroll' || !paged || !chapters || !chapters.length) return null;
    return scrollLayoutFromPaged(paged, chapters.length);
  }, [prefs.turn, paged, chapters]);
  const scrollLayoutRef = useRef<ScrollLayout | null>(null);
  scrollLayoutRef.current = scrollLayout;

  const handleScrollLine = useCallback((chapterIndex: number, lineIndex: number) => {
    scrollLineRef.current = { chapterIndex, lineIndex };
  }, []);

  const activeIndex = paged ? Math.min(Math.max(0, pageIndex), Math.max(0, paged.pages.length - 1)) : 0;
  const currentPage = paged?.pages[activeIndex] ?? null;
  const chapterIndex =
    prefs.turn === 'scroll'
      ? Math.min(scrollChapter, Math.max(0, (chapters?.length ?? 1) - 1))
      : currentPage?.chapterIndex ?? 0;
  const chapter = chapters ? chapters[chapterIndex] ?? chapters[0] : null;
  const lineHeight =
    prefs.turn === 'scroll'
      ? scrollLayout?.lineHeight ?? Math.round(fontSize * prefs.lineSpacing)
      : paged?.lineHeight ?? Math.round(fontSize * prefs.lineSpacing);
  const pageHighlight = activeHL && activeHL.chapterIndex === chapterIndex ? activeHL : null;

  /** 滚动模式首次挂载时的定位锚点：首次打开按上次进度定位；切换自左右分页时按当前页定位 */
  let scrollInit: { chapterIndex: number; inner: number } | null = null;
  if (paged && chapters && paged.pages.length) {
    if (!restored.current) {
      const idx0 = findStartPage(paged, chapters, initialRef.current.progress, initialRef.current.at);
      const pg0 = paged.pages[idx0];
      if (pg0) {
        scrollInit = {
          chapterIndex: pg0.chapterIndex,
          inner: pg0.pageCount <= 1 ? 0 : pg0.pageIndex / (pg0.pageCount - 1),
        };
      }
    } else if (currentPage) {
      scrollInit = {
        chapterIndex: currentPage.chapterIndex,
        inner: currentPage.pageCount <= 1 ? 0 : currentPage.pageIndex / (currentPage.pageCount - 1),
      };
    }
  }

  if (chapters) chaptersRef.current = chapters;
  pageIndexRef.current = activeIndex;

  /* 进场：整体淡入 + 上浮 18pt */
  useEffect(() => {
    Animated.timing(enter, { toValue: 1, duration: 320, easing: EASE_OUT, useNativeDriver: NATIVE }).start();
  }, [enter]);

  /* 沉浸模式：工具层淡出并轻微位移 */
  useEffect(() => {
    Animated.timing(chromeAnim, { toValue: chrome ? 1 : 0, duration: DUR.base, easing: EASE_OUT, useNativeDriver: NATIVE }).start();
  }, [chrome, chromeAnim]);

  const toggleChrome = () => {
    setFontOpen(false);
    setListenOpen(false);
    setThemeOpen(false);
    setTurnOpen(false);
    setChrome((v) => !v);
  };

  /* 载入章节 */
  useEffect(() => {
    let alive = true;
    (async () => {
      setChapters(null);
      setLoadState('loading');
      restored.current = false;
      const list = await loadChapters(book, bridgeBaseRef.current, authTokenRef.current || undefined);
      if (!alive) return;
      if (!list.length) {
        chaptersRef.current = [];
        setLoadState('missing');
        return;
      }
      chaptersRef.current = list;
      setChapters(list);
      setLoadState('ready');
    })();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [book.id, reloadKey]);

  const onDownloadBook = useCallback(async () => {
    if (bookDownloading) return;
    setBookDownloading(true);
    const res = await downloadShelfBook(book);
    setBookDownloading(false);
    if (!res.ok) {
      showToast(res.error || '下载失败');
      return;
    }
    if (res.readable === false) {
      showToast('已下载，但该格式正文暂不支持解析');
      setDownloadDone({ name: res.name || book.title, bytes: res.bytes, readable: false, cloudPending: res.cloudPending });
      return;
    }
    showToast(res.cloudPending ? '已下载到本机，正在同步到云端' : '已下载到本机');
    setDownloadDone({ name: res.name || book.title, bytes: res.bytes, readable: true, cloudPending: res.cloudPending });
    setReloadKey((k) => k + 1);
  }, [book, bookDownloading, downloadShelfBook, showToast]);

  /* 退出时保存一次进度 */
  useEffect(() => {
    return () => {
      if (saveTimer.current) clearTimeout(saveTimer.current);
      if (wasInShelf && chaptersRef.current.length) {
        updateProgress(book.id, latestGlobal.current, lastChapterAt.current);
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* 分页结果就绪 / 字号或窗口变化时：首次按上次进度定位；之后保持当前章节与阅读百分比 */
  useEffect(() => {
    if (!paged || !paged.pages.length || !chaptersRef.current.length) return;
    if (!restored.current) {
      restored.current = true;
      const idx = findStartPage(paged, chaptersRef.current, initialRef.current.progress, initialRef.current.at);
      setPageIndex(idx);
      const page = paged.pages[idx];
      if (page) {
        const pct = pageProgress(page, chaptersRef.current.length);
        latestGlobal.current = pct;
        setProgress(pct);
        lastChapterAt.current = chaptersRef.current[page.chapterIndex]?.t;
        if (prefsRef.current.turn === 'scroll') setScrollChapter(page.chapterIndex);
      }
    } else {
      const idx = findStartPage(paged, chaptersRef.current, latestGlobal.current, lastChapterAt.current);
      setPageIndex(idx);
    }
  }, [paged]);

  const onMainLayout = useCallback((e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    setLayout((prev) => (prev.width === width && prev.height === height ? prev : { width, height }));
  }, []);

  /** 翻页回调：更新页码、顶部进度条与跨端阅读进度；播放中手动翻页只切浏览位置，不打断朗读 */
  const handlePageIndexChange = useCallback(
    (next: number, autoFollow = false) => {
      const p = pagedRef.current;
      const list = chaptersRef.current;
      const page = p?.pages[next];
      if (!p || !page || !list.length) return;
      pageIndexRef.current = next;
      setPageIndex(next);
      const pct = pageProgress(page, list.length);
      latestGlobal.current = pct;
      setProgress(pct);
      lastChapterAt.current = list[page.chapterIndex]?.t;
      if (!autoFollow) {
        const snap = listenSession.getSnapshot();
        const listeningHere =
          !!snap &&
          snap.bookId === book.id &&
          (snap.phase === 'loading' || snap.phase === 'playing' || snap.phase === 'paused');
        if (listeningHere && snap?.highlight) {
          const hl = snap.highlight;
          const onListenPage = findPageAt(p, hl.chapterIndex, hl.p, hl.s) === next;
          setFollowListen(onListenPage);
        } else if (!listeningHere) {
          setFollowListen(true);
        }
      }
      if (wasInShelf) {
        if (saveTimer.current) clearTimeout(saveTimer.current);
        saveTimer.current = setTimeout(() => {
          updateProgress(book.id, pct, list[page.chapterIndex]?.t);
        }, 160);
      }
    },
    [book.id, updateProgress, wasInShelf]
  );

  /** 滚动模式位置回调：与分页模式共用进度百分比、章节记录与云端进度保存 */
  const handleScrollPosition = useCallback(
    (ci: number, inner: number, autoFollow = false) => {
      const list = chaptersRef.current;
      if (!list.length) return;
      const idx = Math.max(0, Math.min(list.length - 1, Math.floor(ci)));
      const frac = Math.max(0, Math.min(1, inner));
      const pct = Math.max(0, Math.min(100, Math.round(((idx + frac) / list.length) * 100)));
      setScrollChapter(idx);
      latestGlobal.current = pct;
      setProgress(pct);
      lastChapterAt.current = list[idx]?.t;
      if (!autoFollow) {
        const snap = listenSession.getSnapshot();
        const listeningHere =
          !!snap &&
          snap.bookId === book.id &&
          (snap.phase === 'loading' || snap.phase === 'playing' || snap.phase === 'paused');
        if (listeningHere) setFollowListen(false);
      }
      if (wasInShelf) {
        if (saveTimer.current) clearTimeout(saveTimer.current);
        saveTimer.current = setTimeout(() => {
          updateProgress(book.id, pct, list[idx]?.t);
        }, 200);
      }
    },
    [book.id, updateProgress, wasInShelf]
  );

  /** 切换翻页方式：从上下滚动切回左右分页时，按滚动位置换算回对应页码 */
  const prevTurnRef = useRef(prefs.turn);
  useEffect(() => {
    const prev = prevTurnRef.current;
    if (prev === prefs.turn) return;
    prevTurnRef.current = prefs.turn;
    if (prev === 'scroll' && prefs.turn !== 'scroll') {
      const p = pagedRef.current;
      const list = chaptersRef.current;
      if (p && list.length) {
        const idx = findStartPage(p, list, latestGlobal.current, lastChapterAt.current);
        pageIndexRef.current = idx;
        setPageIndex(idx);
      }
    }
  }, [prefs.turn]);

  const jumpChapter = useCallback(
    (i: number) => {
      const list = chaptersRef.current;
      if (!list[i]) return;
      setTocOpen(false);
      if (prefsRef.current.turn === 'scroll') {
        // 滚动模式：交给 ReaderScroll 滚到目标章首，并更新进度
        setScrollJump({ chapterIndex: i, nonce: Date.now() });
        return;
      }
      const p = pagedRef.current;
      if (!p) return;
      const start = p.chapterStarts[i];
      if (start === undefined) return;
      // 只切换正在浏览的位置；正在播放的听书会话保持原样继续，不重启也不暂停
      if (start !== pageIndexRef.current) handlePageIndexChange(start);
    },
    [handlePageIndexChange]
  );

  /* 分页模式：朗读进度走到别的页时自动翻页跟随；用户手动翻去别页浏览时暂停跟随，但后台朗读继续 */
  useEffect(() => {
    if (prefs.turn === 'scroll') return;
    if (!activeHL || !followListen) return;
    const pagedNow = pagedRef.current;
    if (!pagedNow) return;
    const target = findPageAt(pagedNow, activeHL.chapterIndex, activeHL.p, activeHL.s);
    if (target >= 0 && target !== pageIndexRef.current) handlePageIndexChange(target, true);
  }, [activeHL, paged, handlePageIndexChange, followListen, prefs.turn]);

  /* 听书结束后恢复默认跟随，下次从当前页开始听时自动翻页 */
  useEffect(() => {
    if (!listenActiveHere) setFollowListen(true);
  }, [listenActiveHere]);

  const stepFont = (d: number) => {
    setPrefs({ fontSize: Math.max(15, Math.min(24, fontSize + d)) });
  };

  const stepLineSpacing = (d: number) => {
    setPrefs({ lineSpacing: clampLineSpacing(prefs.lineSpacing + d * LINE_SPACING_STEP) });
  };

  /** 收起字号 / 手机端听书这类非模态浮层（桌面端的听书侧栏不算弹窗，不随其他工具收起） */
  const dismissTransientPops = () => {
    setFontOpen(false);
    if (!desktop) setListenOpen(false);
  };

  const openFontPop = () => {
    // 打开字号浮层前先收起听书面板，避免两个浮层叠在一起；字号自身保持点击切换
    setTurnOpen(false);
    if (!desktop) setListenOpen(false);
    setFontOpen((v) => !v);
  };

  const openTurnPicker = () => {
    dismissTransientPops();
    setTurnOpen((v) => !v);
  };

  const openThemePicker = () => {
    dismissTransientPops();
    setTurnOpen(false);
    setThemeOpen(true);
  };

  /* ---------- 听书（TTS 神经语音，本机桥接合成；原生端后台播放由 listenSession 托管） ---------- */
  const stopListening = useCallback(() => {
    listenSession.stop();
  }, []);

  const startListeningAt = useCallback(
    (override?: { chapterIndex?: number; startAt?: { p: number; s: number } | null }) => {
      const list = chaptersRef.current;
      if (!list.length) return;
      let chapIdx = override?.chapterIndex ?? chapterIndexRef.current;
      let startAt = override?.startAt ?? null;
      // 未显式指定起点时：优先从当前选中的文字开始，否则从当前页 / 当前滚动位置的第一行开始
      if (override?.chapterIndex === undefined && !startAt) {
        const sel = selQuoteRef.current ? selStartRef.current : null;
        if (sel && list[sel.chapterIndex]) {
          chapIdx = sel.chapterIndex;
          startAt = { p: sel.p, s: sel.s };
        } else if (prefsRef.current.turn === 'scroll') {
          const ci = Math.max(0, Math.min(list.length - 1, scrollLineRef.current.chapterIndex));
          chapIdx = ci;
          const metas = scrollLayoutRef.current?.chapters[ci]?.metas ?? [];
          if (metas.length) {
            let line = Math.max(0, Math.min(metas.length - 1, scrollLineRef.current.lineIndex));
            let meta = metas[line];
            let guard = 0;
            while (meta && meta.e <= meta.s && line < metas.length - 1 && guard++ < 20) {
              line += 1;
              meta = metas[line];
            }
            if (meta) startAt = { p: meta.p, s: meta.s };
          }
        } else {
          const page = pagedRef.current?.pages[pageIndexRef.current];
          if (page) {
            chapIdx = page.chapterIndex;
            const meta = page.metas.find((m) => m.e > m.s) ?? page.metas[0];
            if (meta) startAt = { p: meta.p, s: meta.s };
          }
        }
      }
      chapIdx = Math.max(0, Math.min(list.length - 1, chapIdx));
      const ch = list[chapIdx];
      if (!ch) return;
      const chunks = splitChunks(ch.ps);
      if (!chunks.length) {
        showToast('这一章没有可朗读的正文');
        return;
      }
      const p = prefsRef.current;
      setListenOpen(true);
      setFollowListen(true);
      listenSession.start({
        bookId: book.id,
        bookTitle: book.title,
        chapters: list,
        chapterIndex: chapIdx,
        startAt,
        voice: p.voice,
        rate: p.ttsRate,
        base: bridgeBaseRef.current,
        onProgress: (id, pct, at) => updateProgress(id, pct, at),
        onNotice: (msg) => showToast(msg),
      });
    },
    [book.id, book.title, updateProgress, showToast]
  );
  startListenRef.current = startListeningAt;
  const chapterIndexRef = useRef(chapterIndex);
  chapterIndexRef.current = chapterIndex;

  /* 离开阅读器：取消未完成的离线语音下载；Web 端停掉朗读，原生端保留全局会话继续后台播放 */
  useEffect(() => {
    return () => {
      const job = packJobRef.current;
      if (job) {
        job.canceled = true;
        packJobRef.current = null;
      }
      if (Platform.OS === 'web') listenSession.stop();
    };
  }, []);

  /** 点击「听书」只打开面板，不自动开始朗读；要点面板里的播放键才会从当前章节开始 */
  const toggleListen = () => {
    setFontOpen(false);
    setTurnOpen(false);
    setListenOpen((v) => !v);
  };

  /** 字号浮层与手机端听书面板是浮在正文上的非模态浮层：点击外部先收起它们；
   *  同时用透明遮罩挡住正文点击，避免关浮层的那一下穿透去翻页或切换工具栏。 */
  const transientPopVisible = fontOpen || (!desktop && listenOpen);

  const openRename = () => {
    dismissTransientPops();
    setTocOpen(false);
    setThemeOpen(false);
    setRenameOpen(true);
  };

  const openNoteList = () => {
    dismissTransientPops();
    setTocOpen(false);
    setNoteListOpen(true);
  };

  const openTocSheet = () => {
    dismissTransientPops();
    setThemeOpen(false);
    setTocOpen(true);
  };

  const toggleListenPlay = () => {
    if (!listenSession.isActive(book.id)) {
      startListenRef.current?.();
      return;
    }
    listenSession.toggle();
  };

  const pickVoice = (id: string) => {
    setPrefs({ voice: id });
    if (listenSession.isActive(book.id)) {
      // 只更新音色参数，不重启/不自动开始朗读（新音色从下一句起生效）
      listenSession.setOptions({ voice: id });
    }
  };

  /* 打开听书面板 / 切换音色与语速 / 换书时：查询当前组合是否已下载离线语音包；切换组合时停止旧下载任务 */
  useEffect(() => {
    const job = packJobRef.current;
    if (job && (job.voice !== prefs.voice || job.rate !== prefs.ttsRate)) {
      job.canceled = true;
      packJobRef.current = null;
      setPackProgress(null);
    }
    if (Platform.OS !== 'web' || !listenOpen) return;
    let alive = true;
    setPackMeta(null);
    void getAudioPackMeta(book.id, prefs.voice, prefs.ttsRate).then((m) => {
      if (alive) setPackMeta(m);
    });
    return () => {
      alive = false;
    };
  }, [listenOpen, book.id, prefs.voice, prefs.ttsRate]);

  const startOfflineAudioPack = async () => {
    if (Platform.OS !== 'web') {
      showToast('离线语音目前支持 Web / H5 端；原生端可离线使用系统朗读');
      return;
    }
    const currentJob = packJobRef.current;
    if (currentJob) {
      currentJob.canceled = true;
      packJobRef.current = null;
      setPackProgress(null);
      showToast('已停止下载离线语音');
      return;
    }
    const list = chaptersRef.current;
    if (!list.length) {
      showToast('正文还没加载完成');
      return;
    }
    const voice = prefsRef.current.voice;
    const rate = prefsRef.current.ttsRate;
    const base = bridgeBaseRef.current;
    if (!base) {
      showToast('未连接书源，无法合成离线语音');
      return;
    }
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      showToast('当前离线，联网后才能下载离线语音');
      return;
    }
    const nextJob = { canceled: false, voice, rate };
    packJobRef.current = nextJob;
    packUiAtRef.current = 0;
    setPackMeta(null);
    setPackProgress({ done: 0, total: 0 });
    try {
      const res = await buildBookAudioPack({
        bookId: book.id,
        chapters: list,
        base,
        voice,
        rate,
        shouldCancel: () => nextJob.canceled || packJobRef.current !== nextJob,
        onProgress: (p: PackProgress) => {
          if (packJobRef.current !== nextJob) return;
          const now = Date.now();
          if (p.done < p.total && now - packUiAtRef.current < 120) return;
          packUiAtRef.current = now;
          setPackProgress({ done: p.done, total: p.total });
        },
      });
      if (packJobRef.current !== nextJob) return;
      packJobRef.current = null;
      setPackProgress(null);
      if (res.ok) {
        const meta = await getAudioPackMeta(book.id, voice, rate);
        setPackMeta(
          meta || { bookId: book.id, voice, rate, total: res.total, bytes: res.bytes, updatedAt: Date.now() }
        );
        showToast(`离线语音已下载到本机（${res.total} 句）`);
      } else if (res.canceled) {
        setPackMeta(null);
      } else {
        setPackMeta(null);
        if (res.done > 0 && res.total > 0) {
          showToast(`离线语音下载中断（已缓存 ${res.done}/${res.total} 句）：${res.error || '请稍后重试'}`);
        } else {
          showToast(res.error || '离线语音下载失败');
        }
      }
    } catch (e) {
      if (packJobRef.current === nextJob) {
        packJobRef.current = null;
        setPackProgress(null);
        setPackMeta(null);
      }
      showToast(e instanceof Error ? e.message : '离线语音下载失败');
    }
  };

  /** 切换引擎：自动选中该引擎下的第一个音色（当前音色已属该引擎则不动） */
  const pickEngine = (engId: TtsEngine) => {
    if (voiceEngine(prefs.voice) === engId) return;
    const first = voiceCatalog.find((v) => v.engine === engId);
    if (first) pickVoice(first.id);
  };

  const pickRate = (rate: number) => {
    setPrefs({ ttsRate: rate });
    if (listenSession.isActive(book.id)) listenSession.setOptions({ rate });
  };

  const handleClose = () => {
    // Web / H5 离开阅读器即停止；原生端继续后台播放，可从锁屏或书架迷你条控制
    if (Platform.OS === 'web') stopListening();
    onClose();
  };

  const listenStatusText =
    listenPhase === 'loading'
      ? '正在准备语音…'
      : listenPhase === 'playing'
        ? `正在朗读 · 第 ${chunkPos.i}/${chunkPos.n} 句`
        : listenPhase === 'paused'
          ? `已暂停 · 第 ${chunkPos.i}/${chunkPos.n} 句`
          : listenPhase === 'error'
            ? '朗读暂不可用'
            : chunkPos.n > 0 && chunkPos.i >= chunkPos.n
              ? '本章已读完'
              : '点击播放，从本章开始朗读';

  const themeLabel = inkMode ? '墨水屏' : nightMode ? '深夜' : theme.label;
const themeIcon: IconName = inkMode
  ? 'pages'
  : nightMode
  ? 'sun'
  : baseThemeKey === 'eye'
  ? 'leaf'
  : 'moon';
  const curVoiceItem = voiceCatalog.find((v) => v.id === prefs.voice);
  const curVoiceName = curVoiceItem?.name ?? voiceName(prefs.voice);
  const curVoiceDesc = curVoiceItem?.desc ?? voiceDesc(prefs.voice);
  const packDownloading = !!packProgress;
  const packDone =
    !packDownloading && !!packMeta && packMeta.voice === prefs.voice && packMeta.rate === prefs.ttsRate;
  const packLabel = packDownloading
    ? `正在缓存离线语音 ${packProgress.total ? `${packProgress.done}/${packProgress.total}` : '…'}`
    : packDone
      ? '离线语音已缓存 · 断网可听'
      : '下载离线语音（当前音色 · 整本）';

  const tocRows = useMemo(() => chapters ?? [], [chapters]);
  const totalChars = useMemo(
    () => (chapters ? chapters.reduce((sum, c) => sum + c.ps.join('').length, 0) : 0),
    [chapters]
  );

  const circleStyle = [
    styles.toolCircle,
    !desktop && styles.toolCircleMob,
    { backgroundColor: theme.glass, borderColor: theme.rim },
  ];

  const listenPanel = listenOpen ? (
    <View
      testID="listen-panel"
      style={[
        styles.listenPanel,
        { backgroundColor: theme.glass, borderColor: theme.rim },
        desktop && styles.listenPanelDesk,
      ]}
    >
      {/* 头部：播放键 / 在线听书状态 · 当前音色 · 收起 */}
      <View style={styles.listenHead}>
        {onlineTab ? (
          <View style={[styles.listenPlay, { backgroundColor: theme.tint }]}>
            <Icon name="headphones" size={19} color={theme.bg} />
          </View>
        ) : (
          <Animated.View style={{ transform: [{ scale: playPress.scale }] }}>
            <Pressable
              testID="listen-toggle"
              style={[styles.listenPlay, { backgroundColor: theme.tint }]}
              onPress={toggleListenPlay}
              onPressIn={playPress.onPressIn}
              onPressOut={playPress.onPressOut}
              accessibilityRole="button"
              accessibilityLabel={listenPhase === 'playing' ? '暂停朗读' : '开始朗读'}
            >
              <Icon name={listenPhase === 'playing' ? 'pause' : 'play'} size={19} color={theme.bg} />
            </Pressable>
          </Animated.View>
        )}
        <View style={styles.listenHeadTxt}>
          <Text testID="listen-status" style={[styles.listenStatus, { color: theme.ink }]} numberOfLines={1}>
            {onlineTab
              ? onlineHere
                ? `${
                    onlineHere.phase === 'playing'
                      ? '正在播放'
                      : onlineHere.phase === 'paused'
                        ? '已暂停'
                        : onlineHere.phase === 'loading'
                          ? '正在加载'
                          : '在线听书'
                  } · ${onlineHere.title}`
                : '在线听书'
              : listenStatusText}
          </Text>
          <Text style={[styles.listenSub, { color: theme.ink2 }]} numberOfLines={1}>
            {onlineTab
              ? onlineHere
                ? `第 ${onlineHere.index + 1}/${onlineHere.total} 集 · ${onlineHere.offline ? '离线文件' : '在线播放'}`
                : '点击章节播放 · 播完自动续下一集'
              : `${curVoiceName} · ${curVoiceDesc}`}
          </Text>
        </View>
        {onlineTab ? (
          onlineActiveHere ? (
            <Pressable
              style={({ pressed }) => [styles.listenStopBtn, { borderColor: theme.line }, pressed && { opacity: 0.55 }]}
              onPress={() => onlineAudioSession.stop()}
              accessibilityRole="button"
              accessibilityLabel="停止在线听书"
              hitSlop={6}
            >
              <Text style={[styles.listenStopTxt, { color: theme.ink2 }]}>停止</Text>
            </Pressable>
          ) : null
        ) : listenActiveHere ? (
          <Pressable
            style={({ pressed }) => [styles.listenStopBtn, { borderColor: theme.line }, pressed && { opacity: 0.55 }]}
            onPress={stopListening}
            accessibilityRole="button"
            accessibilityLabel="停止朗读"
            hitSlop={6}
          >
            <Text style={[styles.listenStopTxt, { color: theme.ink2 }]}>停止</Text>
          </Pressable>
        ) : null}
        <Pressable
          style={({ pressed }) => [styles.listenClose, pressed && { opacity: 0.55 }]}
          onPress={() => setListenOpen(false)}
          accessibilityRole="button"
          accessibilityLabel="收起听书面板"
          hitSlop={8}
        >
          <Icon name="close" size={17} color={theme.ink2} />
        </Pressable>
      </View>

      {/* 本章朗读进度：一条细线，开始朗读后才出现 */}
      {!onlineTab && chunkPos.n > 0 ? (
        <View style={[styles.listenProg, { backgroundColor: theme.well }]}>
          <View
            style={[
              styles.listenProgFill,
              {
                width: `${Math.min(100, Math.round((chunkPos.i / chunkPos.n) * 100))}%`,
                backgroundColor: theme.tint,
              },
            ]}
          />
        </View>
      ) : null}

      {/* 用户正在翻看其他页面：提示朗读仍在继续，可一键回到当前朗读句 */}
      {!onlineTab && listenActiveHere && !followListen ? (
        <Pressable
          style={({ pressed }) => [styles.followBar, { backgroundColor: theme.well }, pressed && { opacity: 0.7 }]}
          onPress={() => setFollowListen(true)}
          accessibilityRole="button"
          accessibilityLabel="回到朗读位置"
        >
          <Text style={[styles.followTxt, { color: theme.ink2 }]} numberOfLines={1}>
            正在浏览其他页面 · 点此回到朗读位置
          </Text>
        </Pressable>
      ) : null}

      {/* 引擎 / 入口：分段控件，在线听书与讯飞超拟人同级 */}
      <View style={[styles.seg, { backgroundColor: theme.well }]}>
        {(['edge', 'xfyun'] as TtsEngine[]).map((engId) => {
          if (!voiceCatalog.some((v) => v.engine === engId)) return null;
          const on = !onlineTab && voiceEngine(prefs.voice) === engId;
          const ready = engineReady[engId];
          return (
            <Pressable
              key={engId}
              disabled={!ready}
              style={[styles.segItem, on && { backgroundColor: theme.glass, borderColor: theme.rim }, !ready && { opacity: 0.55 }]}
              onPress={() => {
                setOnlineTab(false);
                pickEngine(engId);
              }}
              accessibilityRole="button"
              accessibilityState={{ selected: on, disabled: !ready }}
              accessibilityLabel={`引擎 ${ENGINE_LABEL[engId]}${!ready ? '，未启用' : ''}`}
            >
              <Text style={[styles.segTxt, { color: on ? theme.ink : theme.ink2 }]} numberOfLines={1}>
                {ENGINE_LABEL[engId]}
              </Text>
              {!ready ? (
                <Text style={[styles.segTag, { color: on ? theme.ink2 : theme.ink2 }]} numberOfLines={1}>
                  未启用
                </Text>
              ) : null}
            </Pressable>
          );
        })}
        <Pressable
          testID="online-audio-btn"
          onPress={() => setOnlineTab(true)}
          style={[
            styles.segItem,
            onlineTab && { backgroundColor: theme.glass, borderColor: theme.rim },
          ]}
          accessibilityRole="button"
          accessibilityState={{ selected: onlineTab }}
          accessibilityLabel={onlineHere ? '在线听书，正在播放' : '在线听书'}
        >
          <Text style={[styles.segTxt, { color: onlineTab ? theme.ink : theme.ink2 }]} numberOfLines={1}>
            在线听书
          </Text>
        </Pressable>
      </View>

      {onlineTab ? (
        <OnlineAudioPanel
          book={book}
          chapters={chapters}
          theme={theme}
          maxListHeight={desktop ? 360 : 260}
        />
      ) : (
        <>
      {/* 音色：三列卡片，直接给出音色名与类型 */}
      <View style={styles.listenBlock}>
        <Text style={[styles.listenLab, { color: theme.ink2 }]}>音色</Text>
        <View style={styles.voiceGrid} onLayout={(e) => setVoiceW(e.nativeEvent.layout.width)}>
          {voiceCatalog.filter((v) => v.engine === voiceEngine(prefs.voice)).map((v) => {
            const on = prefs.voice === v.id;
            const tileW = voiceW > 0 ? Math.floor((voiceW - VOICE_GAP * 2) / 3) : undefined;
            return (
              <Pressable
                key={v.id}
                style={[
                  styles.voiceTile,
                  tileW ? { width: tileW } : null,
                  {
                    borderColor: on ? theme.tint : theme.line,
                    backgroundColor: on ? `${theme.tint}1A` : 'transparent',
                  },
                ]}
                onPress={() => pickVoice(v.id)}
                accessibilityRole="button"
                accessibilityState={{ selected: on }}
                accessibilityLabel={`音色 ${v.name}，${v.gender}`}
              >
                <Text style={[styles.voiceName, { color: on ? theme.ink : theme.ink2 }]} numberOfLines={1}>
                  {v.name}
                </Text>
                <Text style={[styles.voiceDesc, { color: on ? theme.ink2 : theme.ink2 }]} numberOfLines={1}>
                  {v.desc}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>

      {/* 语速：0.5× – 2.0× 滑杆（步进 0.05×）；点右侧数值回到原速 1.0× */}
      <View style={styles.listenBlock}>
        <View style={styles.speedHead}>
          <Text style={[styles.listenLab, { color: theme.ink2 }]}>语速</Text>
          <View style={styles.speedSpacer} />
          {prefs.ttsRate === TTS_RATE_DEFAULT ? (
            <Text style={[styles.speedTag, { color: theme.ink2 }]}>原速</Text>
          ) : null}
          <Pressable
            onPress={() => pickRate(TTS_RATE_DEFAULT)}
            disabled={prefs.ttsRate === TTS_RATE_DEFAULT}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel="恢复原速"
          >
            <Text testID="listen-rate" style={[styles.speedVal, { color: theme.ink }]}>
              {rateLabel(prefs.ttsRate)}
            </Text>
          </Pressable>
        </View>
        <Slider
          value={prefs.ttsRate}
          min={TTS_RATE_MIN}
          max={TTS_RATE_MAX}
          step={TTS_RATE_STEP}
          onChange={pickRate}
          trackColor={theme.well}
          fillColor={theme.tint}
          thumbColor={theme.glass}
          thumbBorderColor={theme.tint}
          labelColor={theme.ink2}
          marks={[{ value: TTS_RATE_DEFAULT, color: theme.ink2 }]}
          labels={[
            { value: TTS_RATE_MIN, text: '0.5×', align: 'left' },
            { value: TTS_RATE_DEFAULT, text: '1×', align: 'center' },
            { value: 1.5, text: '1.5×', align: 'center' },
            { value: TTS_RATE_MAX, text: '2×', align: 'right' },
          ]}
          accessibilityLabel={`语速 ${rateLabel(prefs.ttsRate)}`}
          accessibilityValueText={rateLabel(prefs.ttsRate)}
          testID="listen-rate-slider"
        />
      </View>

      {/* 离线语音包：按当前音色 + 语速把整本预合成到 IndexedDB，断网直接播放 */}
      {Platform.OS === 'web' ? (
        <>
          <Pressable
            testID="offline-audio-btn"
            disabled={packDone}
            onPress={() => void startOfflineAudioPack()}
            accessibilityRole="button"
            accessibilityLabel={packDone ? '离线语音已缓存' : '下载整本离线语音'}
            style={({ pressed }) => [
              styles.packBtn,
              {
                borderColor: packDone ? theme.line : theme.tint,
                backgroundColor: packDone ? theme.well : 'transparent',
              },
              (pressed || packDone) && { opacity: 0.78 },
            ]}
          >
            <Icon name={packDone ? 'check' : 'download'} size={15} color={packDone ? theme.ink2 : theme.tint} />
            <Text
              testID="offline-audio-label"
              style={[styles.packTxt, { color: packDone ? theme.ink2 : theme.ink }]}
              numberOfLines={1}
            >
              {packLabel}
            </Text>
            {packDownloading ? (
              <Text style={[styles.packRight, { color: theme.tint }]}>停止</Text>
            ) : !packDone ? (
              <Text style={[styles.packRight, { color: theme.ink2 }]}>离线听</Text>
            ) : null}
          </Pressable>
          {packDownloading && packProgress && packProgress.total > 0 ? (
            <View style={[styles.packProg, { backgroundColor: theme.well }]}>
              <View
                style={[
                  styles.packProgFill,
                  {
                    width: `${Math.min(100, Math.round((packProgress.done / packProgress.total) * 100))}%`,
                    backgroundColor: theme.tint,
                  },
                ]}
              />
            </View>
          ) : null}
        </>
      ) : null}

      {/* 脚注：当前引擎说明 / 未启用提示（告警态用 tint 强调） */}
      <View style={[styles.listenRule, { backgroundColor: theme.line }]} />
      <Text
        style={[
          styles.listenHint,
          {
            color:
              ttsFallback || (voiceEngine(prefs.voice) === 'xfyun' && !engineReady.xfyun) ? theme.tint : theme.ink2,
          },
        ]}
      >
        {ttsFallback
          ? '桥接语音不可用，已回退系统朗读（机械音）'
          : voiceEngine(prefs.voice) === 'xfyun'
            ? engineReady.xfyun
              ? '讯飞超拟人 · 本机桥接合成 · 按字符计费 · 读完自动续下一章'
              : '超拟人未启用：在桥接电脑 bridge/.xfyun.json 填入讯飞凭据后重启桥接'
            : '神经语音 · 本机桥接合成 · 读完自动续下一章'}
      </Text>
        </>
      )}
    </View>
  ) : null;

  /** 页脚（页码）固定在底部不动：显示工具栏时完全被工具栏盖住，收起工具栏即可在底部看到；正文区始终为页脚留出空间 */
  const footerBottom = desktop ? 4 : bottomInset;

  /* 监听浏览器选区：选中正文文字时弹出「写笔记」入口（节流，避免拖选过程中频繁整页重渲染） */
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof document === 'undefined') return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const readSel = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        const next = getSelectionTextWithin().slice(0, 800);
        selStartRef.current = next ? getSelectionStartInReader() : null;
        if (next !== selQuoteRef.current) setSelQuote(next);
      }, 120);
    };
    document.addEventListener('selectionchange', readSel);
    return () => {
      if (timer) clearTimeout(timer);
      document.removeEventListener('selectionchange', readSel);
    };
  }, []);

  const openNoteFromSelection = useCallback(() => {
    const quote = getSelectionTextWithin().slice(0, 800) || selQuoteRef.current;
    if (!quote) return;
    const ch = chaptersRef.current[chapterIndexRef.current];
    setNoteText('');
    setNoteDraft({ quote, chapterIndex: chapterIndexRef.current, chapterTitle: ch?.t || `第 ${chapterIndexRef.current + 1} 章` });
    setSelQuote('');
    selStartRef.current = null;
    // 收起系统选区手柄，避免与笔记输入弹层互相打架
    clearWebSelection();
  }, []);

  /** 选中文字后直接点「朗读」：从选区起点开始朗读，并收起选区 */
  const startListenFromSelection = useCallback(() => {
    const loc = selStartRef.current;
    if (!loc) {
      showToast('请先选中正文文字');
      return;
    }
    startListenRef.current?.({ chapterIndex: loc.chapterIndex, startAt: { p: loc.p, s: loc.s } });
    setSelQuote('');
    selStartRef.current = null;
    clearWebSelection();
  }, [showToast]);

  const closeNoteCompose = useCallback(() => {
    setNoteDraft(null);
    setNoteText('');
    clearWebSelection();
  }, []);

  const saveNote = useCallback(() => {
    const text = noteText.trim();
    if (!noteDraft || !text) return;
    addReaderNote({
      bookId: book.id,
      chapterIndex: noteDraft.chapterIndex,
      chapterTitle: noteDraft.chapterTitle,
      quote: noteDraft.quote,
      text,
    });
    setNoteDraft(null);
    setNoteText('');
    clearWebSelection();
    showToast('笔记已保存');
  }, [book.id, noteDraft, noteText, showToast]);

  return (
    <Animated.View
      style={[
        styles.root,
        {
          backgroundColor: theme.bg,
          paddingTop: insets.top,
          opacity: enter,
          transform: [{ translateY: enter.interpolate({ inputRange: [0, 1], outputRange: [18, 0] }) }],
        },
      ]}
    >
      <View style={desktop ? styles.deskRow : styles.mobileRow}>
        {desktop ? (
          <View style={[styles.tocSide, { backgroundColor: theme.bg, borderRightColor: theme.line }]}>
            <View style={styles.tocSideHead}>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={[styles.tocSideTitleH, { color: theme.ink }]}>目录</Text>
                <Text style={[styles.tocSideSub, { color: theme.ink2 }]} numberOfLines={1}>
                  {book.title} · {tocRows.length} 章
                </Text>
              </View>
              <Pressable
                style={[styles.sideClose, { backgroundColor: theme.well }]}
                onPress={() => setDeskToc(false)}
                accessibilityRole="button"
                accessibilityLabel="收起目录栏"
              >
                <Icon name="close" size={15} color={theme.ink2} />
              </Pressable>
            </View>
            <ScrollView style={{ flex: 1 }} showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: 20, gap: 2 }}>
              {tocRows.map((c, i) => {
                const on = i === chapterIndex;
                return (
                  <Pressable
                    key={`${c.t}-${i}`}
                    style={({ pressed }) => [
                      styles.tocSideRow,
                      on && { backgroundColor: theme.well },
                      pressed && { opacity: 0.75 },
                    ]}
                    onPress={() => jumpChapter(i)}
                    accessibilityRole="button"
                    accessibilityLabel={c.t}
                  >
                    <Text style={[styles.tocSideIdx, { color: on ? theme.tint : theme.ink2 }]}>
                      {String(i + 1).padStart(2, '0')}
                    </Text>
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Text
                        style={[styles.tocSideRowTitle, { color: theme.ink }, on && { fontWeight: '500' }]}
                        numberOfLines={1}
                      >
                        {c.t}
                      </Text>
                      <Text style={[styles.tocSideRowMeta, { color: theme.ink2 }]} numberOfLines={1}>
                        {c.meta.replace(/^第 \d+ 章 · /, '')}
                      </Text>
                    </View>
                  </Pressable>
                );
              })}
            </ScrollView>
            <View style={[styles.tocSideFoot, { borderTopColor: theme.line }]}>
              <Text style={[styles.tocSideFootTxt, { color: theme.ink2 }]} numberOfLines={1}>
                全书 {tocRows.length} 章 · 约 {totalChars.toLocaleString('en-US')} 字
              </Text>
              <Text style={[styles.tocSideFootPct, { color: theme.tint }]}>{Math.round(progress)}% · 已读</Text>
            </View>
          </View>
        ) : null}

        <View style={styles.deskMain}>
          <View style={styles.mainArea} onLayout={onMainLayout}>
            {/* 顶部浮层：标题栏 + 进度条，浮在顶部留白上；收起时淡出，正文位置不变 */}
            <Animated.View
              pointerEvents={chrome ? 'auto' : 'none'}
              style={[
                styles.topOverlay,
                {
                  opacity: chromeAnim,
                  transform: [{ translateY: chromeAnim.interpolate({ inputRange: [0, 1], outputRange: [-14, 0] }) }],
                },
              ]}
            >
              {desktop ? (
                <View style={styles.deskTop}>
                  <View style={styles.deskTopLeft}>
                    <Pressable
                      style={({ pressed }) => [...circleStyle, pressed && { opacity: 0.7, transform: [{ scale: 0.97 }] }]}
                      onPress={handleClose}
                      accessibilityRole="button"
                      accessibilityLabel="返回"
                    >
                      <Icon name="back" size={20} color={theme.ink} />
                    </Pressable>
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Pressable
                        testID="reader-rename-btn"
                        onPress={openRename}
                        style={({ pressed }) => [styles.deskTitleBtn, pressed && { opacity: 0.62 }]}
                        accessibilityRole="button"
                        accessibilityLabel={`修改书名：${book.title}`}
                      >
                        <Text style={[styles.deskBookTitle, { color: theme.ink }]} numberOfLines={1}>
                          {book.title}
                        </Text>
                        <Icon name="edit" size={13} color={theme.ink2} />
                      </Pressable>
                      <Text style={[styles.deskChapLine, { color: theme.ink2 }]} numberOfLines={1}>
                        {chapter ? `${chapter.t} · ${chapter.meta.replace(/^第 \d+ 章 · /, '')}` : '正在加载正文…'}
                      </Text>
                    </View>
                  </View>
                  <View style={styles.deskTopRight}>
                    <ToolChip compact={listenOpen} icon="toc" label={deskToc ? '收起目录' : '目录'} active={deskToc} theme={theme} onPress={() => setDeskToc((v) => !v)} />
                    <ToolChip compact={listenOpen} icon="turn" label="翻页" active={turnOpen} theme={theme} onPress={openTurnPicker} />
                    <ToolChip compact={listenOpen} icon="headphones" label="听书" active={listenOpen} theme={theme} onPress={toggleListen} />
                    <ToolChip compact={listenOpen} icon="type" label="字号" active={fontOpen} theme={theme} onPress={openFontPop} />
                    <ToolChip compact={listenOpen} icon={themeIcon} label={themeLabel} theme={theme} onPress={openThemePicker} />
                    <ToolChip compact={listenOpen} icon="note" label="笔记" theme={theme} onPress={openNoteList} />
                  </View>
                </View>
              ) : (
                <View style={styles.head}>
                  <Pressable
                    style={({ pressed }) => [...circleStyle, pressed && { opacity: 0.7, transform: [{ scale: 0.97 }] }]}
                    onPress={handleClose}
                    accessibilityRole="button"
                    accessibilityLabel="返回"
                  >
                    <Icon name="back" size={desktop ? 20 : 18} color={theme.ink} />
                  </Pressable>
                  <Pressable
                    testID="reader-rename-btn"
                    onPress={openRename}
                    style={({ pressed }) => [styles.headTitleBtn, pressed && { opacity: 0.62 }]}
                    accessibilityRole="button"
                    accessibilityLabel={`修改书名：${book.title}`}
                  >
                    <Text style={[styles.headTitle, { color: theme.ink2 }]} numberOfLines={1}>
                      {book.title}
                    </Text>
                    <Icon name="edit" size={13} color={theme.ink2} />
                  </Pressable>
                  <Pressable
                    style={({ pressed }) => [...circleStyle, pressed && { opacity: 0.7, transform: [{ scale: 0.97 }] }]}
                    onPress={openTocSheet}
                    disabled={!chapters}
                    accessibilityRole="button"
                    accessibilityLabel="目录"
                  >
                    <Icon name="toc" size={desktop ? 20 : 18} color={theme.ink} />
                  </Pressable>
                </View>
              )}
              <View style={[styles.progTrack, desktop && styles.progTrackDesk, { backgroundColor: theme.well }]}>
                <Animated.View
                  testID="reader-progress-fill"
                  style={[
                    styles.progFill,
                    {
                      backgroundColor: theme.tint,
                      width: progAnim.interpolate({ inputRange: [0, 100], outputRange: ['0%', '100%'] }),
                    },
                  ]}
                />
              </View>
            </Animated.View>

            {/* 字号 / 手机听书浮层的透明遮罩：点击浮层外只收起浮层，不触发底层翻页 */}
            {transientPopVisible ? (
              <Pressable
                testID="reader-pop-backdrop"
                accessibilityRole="button"
                accessibilityLabel="关闭弹窗"
                onPress={dismissTransientPops}
                style={styles.popBackdrop}
              />
            ) : null}

            {prefs.turn === 'scroll' && scrollLayout && chapters && chapters.length ? (
              <View
                testID="reader-content"
                style={{
                  flex: 1,
                  paddingTop: topPad,
                  paddingBottom: scrollFootH,
                }}
              >
                <ReaderScroll
                  chapters={chapters}
                  layout={scrollLayout}
                  theme={theme}
                  fontSize={fontSize}
                  bodyFont={bodyFont}
                  desktop={desktop}
                  contentWidth={contentW}
                  bottomPad={bottomSafe + (desktop ? 14 : 6)}
                  initialChapter={scrollInit?.chapterIndex ?? 0}
                  initialInner={scrollInit?.inner ?? 0}
                  jump={scrollJump}
                  highlight={activeHL}
                  followHighlight={followListen}
                  onTapCenter={toggleChrome}
                  onLineChange={handleScrollLine}
                  onPositionChange={handleScrollPosition}
                />
                <View
                  testID="reader-page-footer"
                  style={[styles.pageFooter, { bottom: scrollFooterBottom }]}
                  pointerEvents="none"
                >
                  <Text style={[styles.pageFooterTxt, { color: theme.ink2 }]}>
                    第 {chapterIndex + 1} / {chapters.length} 章 · {Math.round(progress)}%
                  </Text>
                </View>
              </View>
            ) : currentPage && paged ? (
              <View
                testID="reader-content"
                style={{
                  flex: 1,
                  paddingTop: topPad,
                  paddingBottom: 0,
                }}
              >
                <ReaderPager
                  pages={paged.pages}
                  index={activeIndex}
                  onIndexChange={handlePageIndexChange}
                  onTapCenter={toggleChrome}
                  chapters={chapters ?? []}
                  theme={theme}
                  fontSize={fontSize}
                  lineHeight={lineHeight}
                  bodyFont={bodyFont}
                  desktop={desktop}
                  pageWidth={layout.width}
                  pageHeight={contentH}
                  turnMode={prefs.turn}
                  highlight={pageHighlight}
                />
                <View
                  testID="reader-page-footer"
                  style={[styles.pageFooter, { bottom: footerBottom }]}
                  pointerEvents="none"
                >
                  <Text style={[styles.pageFooterTxt, { color: theme.ink2 }]}>
                    {activeIndex + 1} / {paged.pages.length}
                  </Text>
                </View>
              </View>
            ) : loadState === 'missing' ? (
              <View style={styles.missingWrap}>
                <View style={[styles.missingCard, { backgroundColor: theme.glass, borderColor: theme.rim }]}>
                  <View style={[styles.missingIcon, { backgroundColor: theme.well }]}>
                    <Icon name="download" size={22} color={theme.tint} />
                  </View>
                  <Text style={[styles.missingTitle, { color: theme.ink }]}>本书还没下载正文</Text>
                  <Text style={[styles.missingDesc, { color: theme.ink2 }]}>
                    下载到本机后即可开始阅读，之后断网也能继续看。
                  </Text>
                  <View style={{ alignSelf: 'stretch', marginTop: 18 }}>
                    <PrimaryButton
                      label={bookDownloading ? downloadStageText(downloadProgress[book.id]) : '下载到本机'}
                      icon="download"
                      onPress={onDownloadBook}
                      busy={bookDownloading}
                    />
                    {bookDownloading ? (
                      <>
                        <View style={[styles.dlTrack, { backgroundColor: theme.well }]}>
                          <View
                            style={[
                              styles.dlFill,
                              {
                                width: `${downloadPercent(downloadProgress[book.id])}%`,
                                backgroundColor: theme.tint,
                              },
                            ]}
                          />
                        </View>
                        <Text style={[styles.dlHint, { color: theme.ink2 }]}>
                          {(() => {
                            const p = downloadProgress[book.id];
                            if (!p) return '正在准备下载…';
                            if (p.stage === 'downloading' && p.total && p.loaded !== undefined) {
                              return `${formatBytes(p.loaded)} / ${formatBytes(p.total)}`;
                            }
                            return downloadStageText(p);
                          })()}
                        </Text>
                      </>
                    ) : null}
                  </View>
                </View>
              </View>
            ) : (
              <View style={styles.loadingWrap}>
                <Pulse min={0.5} duration={820} style={{ width: '100%', paddingHorizontal: 24 }}>
                  <View style={{ width: '46%', height: 26, borderRadius: 8, backgroundColor: theme.well, marginBottom: 12 }} />
                  <View style={{ width: '30%', height: 13, borderRadius: 6, backgroundColor: theme.well, marginBottom: 30 }} />
                  {['100%', '95%', '98%', '74%', '100%', '93%', '97%', '66%'].map((w, i) => (
                    <View
                      key={i}
                      style={{
                        width: w as unknown as number,
                        height: 15,
                        borderRadius: 6,
                        backgroundColor: theme.well,
                        marginBottom: 16,
                      }}
                    />
                  ))}
                </Pulse>
              </View>
            )}

            {/* 字号浮层：悬浮胶囊 */}
            {fontOpen ? (
              <Animated.View
                pointerEvents="box-none"
                style={desktop ? [styles.popWrapDesk, { opacity: chromeAnim }] : [styles.popWrap, { bottom: bottomInset + 62 + 12, opacity: chromeAnim }]}
              >
                <View style={[styles.pop, { backgroundColor: theme.glass, borderColor: theme.rim }]}>
                  <View style={styles.popRow}>
                    <Text numberOfLines={1} allowFontScaling={false} style={[styles.popLab, { color: theme.ink2 }]}>字号</Text>
                    <Pressable
                      style={[styles.popStep, { backgroundColor: theme.well }]}
                      onPress={() => stepFont(-1)}
                      accessibilityRole="button"
                      accessibilityLabel="减小字号"
                    >
                      <Icon name="minus" size={18} color={theme.ink} />
                    </Pressable>
                    <Text testID="font-size-val" style={[styles.popVal, { color: theme.ink }]}>
                      {fontSize}
                    </Text>
                    <Pressable
                      style={[styles.popStep, { backgroundColor: theme.well }]}
                      onPress={() => stepFont(1)}
                      accessibilityRole="button"
                      accessibilityLabel="增大字号"
                    >
                      <Icon name="plus" size={18} color={theme.ink} />
                    </Pressable>
                  </View>
                  <View style={[styles.popRule, { backgroundColor: theme.line }]} />
                  <View style={styles.popRow}>
                    <Text numberOfLines={1} allowFontScaling={false} style={[styles.popLab, { color: theme.ink2 }]}>行间距</Text>
                    <Pressable
                      style={[styles.popStep, { backgroundColor: theme.well }]}
                      onPress={() => stepLineSpacing(-1)}
                      accessibilityRole="button"
                      accessibilityLabel="减小行间距"
                      testID="line-spacing-minus"
                    >
                      <Icon name="minus" size={18} color={theme.ink} />
                    </Pressable>
                    <Text testID="line-spacing-val" style={[styles.popVal, { color: theme.ink }]}>
                      {prefs.lineSpacing.toFixed(1)}
                    </Text>
                    <Pressable
                      style={[styles.popStep, { backgroundColor: theme.well }]}
                      onPress={() => stepLineSpacing(1)}
                      accessibilityRole="button"
                      accessibilityLabel="增大行间距"
                      testID="line-spacing-plus"
                    >
                      <Icon name="plus" size={18} color={theme.ink} />
                    </Pressable>
                  </View>
                </View>
              </Animated.View>
            ) : null}

            {!desktop && listenPanel ? (
              <View pointerEvents="box-none" style={[styles.listenWrap, { bottom: bottomInset + 62 + 12 }]}>
                {listenPanel}
              </View>
            ) : null}

            {/* 底部悬浮胶囊工具条（手机端；桌面端工具在顶部工具栏） */}
            {desktop ? null : (
              <View pointerEvents="box-none" style={[styles.bottomBar, { bottom: bottomInset }]}>
                <Animated.View
                  pointerEvents={chrome ? 'auto' : 'none'}
                  style={[
                    styles.barInner,
                    {
                      backgroundColor: theme.glass,
                      borderColor: theme.rim,
                      opacity: chromeAnim,
                      transform: [{ translateY: chromeAnim.interpolate({ inputRange: [0, 1], outputRange: [26, 0] }) }],
                    },
                  ]}
                >
                  <BarButton icon="turn" label="翻页" theme={theme} active={turnOpen} onPress={openTurnPicker} />
                  <BarButton icon="headphones" label="听书" theme={theme} active={listenOpen} onPress={toggleListen} />
                  <BarButton icon="type" label="字号" theme={theme} active={fontOpen} onPress={openFontPop} />
                  <BarButton icon={themeIcon} label={themeLabel} theme={theme} onPress={openThemePicker} />
                  <BarButton
                    icon="note"
                    label="笔记"
                    theme={theme}
                    onPress={openNoteList}
                  />
                </Animated.View>
              </View>
            )}
          </View>
        </View>

        {desktop && listenPanel ? (
          <View style={[styles.listenDock, { backgroundColor: theme.bg, borderLeftColor: theme.line }]}>{listenPanel}</View>
        ) : null}
      </View>

      {/* 修改书名弹层：点顶部书名打开 */}
      <RenameBookSheet book={renameOpen ? book : null} onClose={() => setRenameOpen(false)} />

      {/* 目录弹层（手机端；桌面端为左侧常驻目录栏） */}
      {desktop ? null : (
        <Sheet visible={tocOpen} onClose={() => setTocOpen(false)}>
          <Text style={styles.tocTitle}>目录</Text>
          <View style={styles.tocList}>
            {tocRows.map((c, i) => (
              <Pressable
                key={`${c.t}-${i}`}
                style={({ pressed }) => [styles.tocRow, pressed && { backgroundColor: nightMode ? 'rgba(214,204,185,0.06)' : 'rgba(17,17,19,0.04)' }]}
                onPress={() => jumpChapter(i)}
                accessibilityRole="button"
                accessibilityLabel={c.t}
              >
                <Text
                  style={[styles.tocRowTitle, i === chapterIndex && { color: colors.tint, fontWeight: '500' }]}
                  numberOfLines={1}
                >
                  {c.t}
                </Text>
                <Text style={styles.tocRowMeta} numberOfLines={1}>
                  {c.meta.replace(/^第 \d+ 章 · /, '')}
                </Text>
                {i < tocRows.length - 1 ? <View style={styles.tocSep} /> : null}
              </Pressable>
            ))}
          </View>
          <Text style={styles.tocHint}>
            {chapters && chapters.length > 0 && book.source === 'local'
              ? `全书共 ${chapters.length} 章 · 约 ${totalChars.toLocaleString('en-US')} 字 · 来自本机导入`
              : chapters && chapters.length > 1
                ? '全书共 3 章，取自原型内置样章'
                : '这本书的正文尚未接入 · 回到书架点右上角导入本机书籍（EPUB / TXT / PDF / MOBI / AZW3 / FB2 / DJVU / RTF）'}
          </Text>
        </Sheet>
      )}

      {/* 阅读主题弹窗：一次列出全部主题，点选立即生效 */}
      <Sheet visible={themeOpen} onClose={() => setThemeOpen(false)}>
        <View style={styles.sheetHead}>
          <Text style={styles.sheetTitle}>阅读主题</Text>
          <Text style={styles.sheetSub}>
            {inkMode
              ? '阅读主题只作用于阅读页；当前为全局墨水屏，阅读页统一使用墨水屏'
              : nightMode
              ? '阅读主题只作用于阅读页；当前为全局深夜，阅读页统一使用暖夜纸墨'
              : '选一个喜欢的纸面，仅应用于阅读页'}
          </Text>
        </View>
        <View style={styles.sheetBody}>
          <ThemePicker
            value={baseThemeKey}
            onChange={(k) => {
              setPrefs({ theme: k });
              setThemeOpen(false);
              showToast(
                `阅读主题：${readerThemes[k].label}${nightMode ? ' · 夜间' : inkMode ? ' · 灰度' : ''}`,
              );
            }}
          />
        </View>
      </Sheet>

      {/* 翻页方式弹窗：底部「翻页」入口 / 桌面顶部「翻页」工具，点选立即生效 */}
      <Sheet visible={turnOpen} onClose={() => setTurnOpen(false)}>
        <View style={styles.sheetHead}>
          <Text style={styles.sheetTitle}>翻页方式</Text>
          <Text style={styles.sheetSub}>左右翻页支持仿真、滑动、覆盖等效果，也可像网页一样上下连续滚动</Text>
        </View>
        <View style={styles.sheetBody}>
          <TurnPicker
            value={prefs.turn}
            onChange={(k) => {
              setPrefs({ turn: k });
              setTurnOpen(false);
              showToast(`翻页方式：${turnLabel(k)}`);
            }}
          />
        </View>
      </Sheet>

      {/* 选中正文后的悬浮入口：从选区朗读 / 写笔记（位于底栏上方） */}
      {selQuote && !noteDraft ? (
        <View pointerEvents="box-none" style={[styles.selBar, { bottom: desktop ? 24 : bottomInset + 74 }]}>
          <Pressable
            testID="selection-listen-btn"
            accessibilityRole="button"
            accessibilityLabel="从选中文字开始朗读"
            onPress={startListenFromSelection}
            style={({ pressed }) => [styles.selBtn, { backgroundColor: theme.tint, opacity: pressed ? 0.82 : 1 }]}
          >
            <Icon name="headphones" size={15} color={theme.bg} />
            <Text style={[styles.selBtnTxt, { color: theme.bg }]}>朗读</Text>
          </Pressable>
          <Pressable
            testID="selection-note-btn"
            accessibilityRole="button"
            accessibilityLabel="写笔记"
            onPress={openNoteFromSelection}
            style={({ pressed }) => [styles.selBtn, { backgroundColor: theme.ink, opacity: pressed ? 0.82 : 1 }]}
          >
            <Icon name="note" size={15} color={theme.bg} />
            <Text style={[styles.selBtnTxt, { color: theme.bg }]}>写笔记</Text>
          </Pressable>
        </View>
      ) : null}

      {/* 写笔记弹层：摘录原文 + 输入想法 */}
      <Sheet visible={!!noteDraft} onClose={closeNoteCompose}>
        {noteDraft ? (
          <>
            <View style={styles.sheetHead}>
              <Text style={styles.sheetTitle}>写笔记</Text>
              <Text style={styles.sheetSub} numberOfLines={1}>
                {noteDraft.chapterTitle}
              </Text>
            </View>
            <View style={styles.sheetBody}>
              <View style={styles.noteQuoteBox}>
                <Text style={styles.noteQuoteTxt} numberOfLines={4}>
                  {noteDraft.quote}
                </Text>
              </View>
              <TextInput
                testID="note-input"
                style={styles.noteInput}
                value={noteText}
                onChangeText={setNoteText}
                placeholder="写下这一刻的想法…"
                placeholderTextColor={colors.ink3}
                multiline
                textAlignVertical="top"
                accessibilityLabel="笔记内容"
              />
              <View style={styles.noteActions}>
                <Pressable
                  onPress={closeNoteCompose}
                  style={[styles.noteActionBtn, styles.noteCancelBtn]}
                  accessibilityRole="button"
                  accessibilityLabel="取消写笔记"
                >
                  <Text style={styles.noteCancelTxt}>取消</Text>
                </Pressable>
                <Pressable
                  testID="note-save-btn"
                  onPress={saveNote}
                  disabled={!noteText.trim()}
                  style={[styles.noteActionBtn, styles.noteSaveBtn, !noteText.trim() && { opacity: 0.4 }]}
                  accessibilityRole="button"
                  accessibilityLabel="保存笔记"
                >
                  <Text style={styles.noteSaveTxt}>保存笔记</Text>
                </Pressable>
              </View>
            </View>
          </>
        ) : null}
      </Sheet>

      {/* 笔记列表弹层 */}
      <Sheet visible={noteListOpen} onClose={() => setNoteListOpen(false)}>
        <View style={styles.sheetHead}>
          <Text style={styles.sheetTitle}>笔记</Text>
          <Text style={styles.sheetSub}>
            {bookNotes.length
              ? `《${book.title}》共 ${bookNotes.length} 条 · 长按正文选中文字可继续摘录`
              : '长按正文选中文字，点「写笔记」即可记录'}
          </Text>
        </View>
        {bookNotes.length ? (
          <ScrollView style={styles.noteList} showsVerticalScrollIndicator={false}>
            {bookNotes.map((n) => (
              <View key={n.id} testID={`note-row-${n.id}`} style={styles.noteRow}>
                <Text style={styles.noteRowHead} numberOfLines={1}>
                  {n.chapterTitle} · {formatNoteTime(n.createdAt)}
                </Text>
                <View style={styles.noteRowQuoteBox}>
                  <Text style={styles.noteRowQuote} numberOfLines={3}>
                    {n.quote}
                  </Text>
                </View>
                <Text style={styles.noteRowText}>{n.text}</Text>
                <Pressable
                  onPress={() => {
                    deleteReaderNote(n.id);
                    showToast('已删除笔记');
                  }}
                  style={styles.noteDel}
                  accessibilityRole="button"
                  accessibilityLabel="删除笔记"
                >
                  <Text style={styles.noteDelTxt}>删除</Text>
                </Pressable>
              </View>
            ))}
            <View style={{ height: 16 }} />
          </ScrollView>
        ) : (
          <View style={styles.noteEmpty}>
            <Text style={styles.noteEmptyTxt}>在正文里长按并拖动，选中想记住的句子，再点弹出的「写笔记」。</Text>
          </View>
        )}
      </Sheet>

      <DownloadDoneSheet visible={!!downloadDone} info={downloadDone} onClose={() => setDownloadDone(null)} />
    </Animated.View>
  );
}

function BarButton({
  icon,
  label,
  theme,
  active,
  onPress,
}: {
  icon: IconName;
  label: string;
  theme: ReaderTheme;
  active?: boolean;
  onPress: () => void;
}) {
  const { colors, styles } = useThemed();
  const color = active ? theme.tint : theme.ink;
  const { scale, onPressIn, onPressOut } = usePressScale(0.92);
  return (
    <Pressable
      style={[styles.rbtn, active && { backgroundColor: theme.well }]}
      onPress={onPress}
      onPressIn={onPressIn}
      onPressOut={onPressOut}
      accessibilityRole="button"
      accessibilityLabel={label}
    >
      <Animated.View style={{ alignItems: 'center', gap: 1, transform: [{ scale }] }}>
        <Icon name={icon} size={24} color={color} />
        <Text style={[styles.rbtnLabel, { color }]}>{label}</Text>
      </Animated.View>
    </Pressable>
  );
}

/** 桌面阅读器顶部工具按钮：玻璃胶囊 + 17pt 图标 + 13pt 标签，激活项底色为 well */
function ToolChip({
  icon,
  label,
  theme,
  active,
  compact,
  onPress,
}: {
  icon: IconName;
  label: string;
  theme: ReaderTheme;
  active?: boolean;
  compact?: boolean;
  onPress: () => void;
}) {
  const { colors, styles } = useThemed();
  const color = active ? theme.tint : theme.ink;
  const { scale, onPressIn, onPressOut } = usePressScale(0.94);
  return (
    <Pressable
      onPress={onPress}
      onPressIn={onPressIn}
      onPressOut={onPressOut}
      style={({ pressed }) => [
        tchipStyles.chip,
        compact && { paddingHorizontal: 0, width: 38 },
        { backgroundColor: active ? theme.well : theme.glass, borderColor: theme.rim },
        pressed && { opacity: 0.75 },
      ]}
      accessibilityRole="button"
      accessibilityLabel={label}
    >
      <Animated.View style={[tchipStyles.inner, { transform: [{ scale }] }]}>
        <Icon name={icon} size={17} color={color} />
        {compact ? null : <Text style={[tchipStyles.txt, { color }]}>{label}</Text>}
      </Animated.View>
    </Pressable>
  );
}

const tchipStyles = StyleSheet.create({
  chip: {
    height: 36,
    borderRadius: radius.control,
    paddingHorizontal: 12,
    borderWidth: 0.75,
    alignItems: 'center',
    justifyContent: 'center',
  },
  inner: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  txt: { fontFamily: fonts.sans, fontSize: 13, lineHeight: 18, fontWeight: '500' },
});

/** 主题化样式：色板随日间 / 深夜切换重建 */
function useThemed() {
  const colors = usePalette();
  const styles = React.useMemo(() => makeStyles(colors), [colors]);
  return { colors, styles };
}

const makeStyles = (colors: Palette) => StyleSheet.create({
  root: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, zIndex: 80, elevation: 80 },
  mobileRow: { flex: 1 },
  deskRow: { flex: 1, flexDirection: 'row' },
  deskMain: { flex: 1, minWidth: 0 },
  mainArea: { flex: 1, position: 'relative', overflow: 'hidden' },
  topOverlay: { position: 'absolute', top: 0, left: 0, right: 0, zIndex: 30 },
  tocSide: { width: 264, borderRightWidth: 0.75, paddingTop: 18, paddingHorizontal: 12 },
  tocSideHead: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 8, paddingBottom: 12 },
  tocSideTitleH: { fontFamily: fonts.sans, fontSize: 18, lineHeight: 24, fontWeight: '500' },
  tocSideSub: { fontFamily: fonts.sans, fontSize: 12, lineHeight: 17, marginTop: 2 },
  sideClose: { width: 28, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  tocSideRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 10, paddingVertical: 10, borderRadius: 12, minHeight: 54 },
  tocSideIdx: { width: 18, fontFamily: fonts.sans, fontSize: 11, lineHeight: 16, fontWeight: '500', ...tabular },
  tocSideRowTitle: { fontFamily: fonts.sans, fontSize: 14, lineHeight: 20, fontWeight: '400' },
  tocSideRowMeta: { fontFamily: fonts.sans, fontSize: 12, lineHeight: 17, marginTop: 1 },
  tocSideFoot: { borderTopWidth: 0.75, paddingTop: 12, paddingHorizontal: 8, gap: 3 },
  tocSideFootTxt: { fontFamily: fonts.sans, fontSize: 11, lineHeight: 16 },
  tocSideFootPct: { fontFamily: fonts.sans, fontSize: 12, lineHeight: 17, fontWeight: '500', ...tabular },
  deskTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 16, paddingHorizontal: 24, paddingTop: 14, paddingBottom: 12 },
  deskTopLeft: { flexDirection: 'row', alignItems: 'center', gap: 12, flex: 1, minWidth: 0 },
  deskTopRight: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  deskTitleBtn: { flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start', maxWidth: '100%' },
  deskBookTitle: { fontFamily: fonts.sans, fontSize: 18, lineHeight: 24, fontWeight: '500', flexShrink: 1 },
  deskChapLine: { fontFamily: fonts.sans, fontSize: 12, lineHeight: 17, marginTop: 2 },
  progTrackDesk: { marginHorizontal: 32 },
  popWrapDesk: { position: 'absolute', right: 32, top: 76, zIndex: 85, alignItems: 'flex-end' },
  listenDock: { width: 372, borderLeftWidth: 0.75, paddingHorizontal: 16, paddingTop: 18, paddingBottom: 16 },
  listenPanelDesk: { width: '100%', maxWidth: 340 },
  head: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingTop: 4,
    paddingBottom: 4,
  },
  toolCircle: {
    width: 44,
    height: 44,
    borderRadius: 22,
    borderWidth: 0.75,
    alignItems: 'center',
    justifyContent: 'center',
  },
  toolCircleMob: { width: 38, height: 38, borderRadius: 19 },
  headTitleBtn: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    marginHorizontal: 10,
    paddingVertical: 4,
  },
  headTitle: {
    flexShrink: 1,
    textAlign: 'center',
    fontFamily: fonts.sans,
    fontSize: 15.5,
    lineHeight: 21,
    fontWeight: '500',
  },
  progTrack: { height: 3, borderRadius: 1.5, overflow: 'hidden', marginHorizontal: 24 },
  progFill: { height: 3, borderRadius: 1.5 },
  loadingWrap: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12 },
  missingWrap: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 24,
    paddingTop: TOP_RESERVE,
    paddingBottom: 72,
  },
  missingCard: {
    width: '100%',
    maxWidth: 380,
    alignItems: 'center',
    borderWidth: HAIR,
    borderRadius: radius.panel,
    paddingHorizontal: 24,
    paddingVertical: 28,
  },
  missingIcon: { width: 52, height: 52, borderRadius: 26, alignItems: 'center', justifyContent: 'center' },
  missingTitle: { fontFamily: fonts.sans, fontSize: 19, lineHeight: 26, fontWeight: '600', marginTop: 16 },
  missingDesc: { fontFamily: fonts.sans, fontSize: 14, lineHeight: 22, textAlign: 'center', marginTop: 8 },
  dlTrack: { height: 4, borderRadius: 2, overflow: 'hidden', marginTop: 12 },
  dlFill: { height: 4, borderRadius: 2 },
  dlHint: { fontFamily: fonts.sans, fontSize: 12, lineHeight: 17, textAlign: 'center', marginTop: 8, ...tabular },
  pageFooter: { position: 'absolute', left: 0, right: 0, alignItems: 'center', justifyContent: 'center', zIndex: 40 },
  pageFooterTxt: { fontFamily: fonts.sans, fontSize: 11.5, lineHeight: 16, ...tabular },
  sheetHead: { paddingHorizontal: 20, paddingTop: 16, paddingBottom: 12 },
  sheetTitle: { fontFamily: fonts.sans, fontSize: 21, lineHeight: 27, fontWeight: '700', color: colors.ink },
  sheetSub: { fontFamily: fonts.sans, fontSize: 13, lineHeight: 18, color: colors.ink2, marginTop: 4 },
  sheetBody: { paddingHorizontal: 20, paddingBottom: 8 },
  popWrap: { position: 'absolute', left: 20, right: 20, alignItems: 'center', zIndex: 85 },
  popBackdrop: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, zIndex: 20 },
  pop: {
    alignItems: 'stretch',
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: radius.hero,
    borderWidth: 0.75,
    ...floatingShadow,
  },
  popRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  popRule: { height: HAIR, marginVertical: 4 },
  popLab: {
    width: 56,
    flexShrink: 0,
    fontFamily: fonts.sans,
    fontSize: 15,
    lineHeight: 21,
    fontWeight: '500',
  },
  popStep: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  popVal: {
    fontFamily: fonts.sans,
    fontSize: 17,
    lineHeight: 23,
    fontWeight: '500',
    minWidth: 38,
    textAlign: 'center',
    ...tabular,
  },
  bottomBar: { position: 'absolute', left: 20, right: 20, zIndex: 82, alignItems: 'center' },
  listenWrap: { position: 'absolute', left: 16, right: 16, zIndex: 84, alignItems: 'center' },
  listenPanel: {
    width: '100%',
    maxWidth: 480,
    borderRadius: radius.hero,
    borderWidth: 0.75,
    paddingHorizontal: 16,
    paddingTop: 14,
    paddingBottom: 14,
    gap: 12,
    ...floatingShadow,
  },
  listenHead: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  listenPlay: { width: 46, height: 46, borderRadius: 23, alignItems: 'center', justifyContent: 'center' },
  listenHeadTxt: { flex: 1, minWidth: 0 },
  listenStatus: { fontFamily: fonts.sans, fontSize: 17, lineHeight: 23, fontWeight: '500', ...tabular },
  listenSub: { fontFamily: fonts.sans, fontSize: 12, lineHeight: 17, marginTop: 2 },
  listenClose: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  listenStopBtn: { height: 28, paddingHorizontal: 9, borderRadius: 14, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  listenStopTxt: { fontFamily: fonts.sans, fontSize: 12, lineHeight: 16, fontWeight: '500' },
  followBar: { borderRadius: radius.control, paddingHorizontal: 11, paddingVertical: 8, marginBottom: 10, alignItems: 'center' },
  followTxt: { fontFamily: fonts.sans, fontSize: 12, lineHeight: 16, fontWeight: '500' },
  listenProg: { height: 2, borderRadius: 1, overflow: 'hidden', marginTop: -6 },
  listenProgFill: { height: 2, borderRadius: 1 },
  seg: { flexDirection: 'row', borderRadius: radius.control, padding: 3, gap: 3 },
  segItem: {
    flex: 1,
    height: 38,
    borderRadius: 8,
    borderWidth: 0.75,
    borderColor: 'transparent',
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 0,
    paddingHorizontal: 4,
  },
  segTxt: { fontFamily: fonts.sans, fontSize: 13, lineHeight: 17, fontWeight: '500', textAlign: 'center' },
  segTag: { fontFamily: fonts.sans, fontSize: 9.5, lineHeight: 11, fontWeight: '400', textAlign: 'center' },
  listenBlock: { gap: 8 },
  listenLab: { fontFamily: fonts.sans, fontSize: 12, lineHeight: 16, fontWeight: '500', letterSpacing: 0.4 },
  voiceGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: VOICE_GAP },
  voiceTile: {
    height: 48,
    borderRadius: radius.control,
    borderWidth: 0.75,
    paddingHorizontal: 8,
    justifyContent: 'center',
  },
  voiceName: { fontFamily: fonts.sans, fontSize: 13, lineHeight: 18, fontWeight: '500' },
  voiceDesc: { fontFamily: fonts.sans, fontSize: 10.5, lineHeight: 14, marginTop: 1 },
  speedHead: { flexDirection: 'row', alignItems: 'center', minHeight: 20 },
  speedSpacer: { flex: 1 },
  speedTag: { fontFamily: fonts.sans, fontSize: 11, lineHeight: 15, marginRight: 6 },
  speedVal: {
    fontFamily: fonts.sans,
    fontSize: 16,
    lineHeight: 20,
    fontWeight: '500',
    ...tabular,
    minWidth: 48,
    textAlign: 'right',
  },
  listenRule: { height: 0.75, marginTop: -2 },
  listenHint: { fontFamily: fonts.sans, fontSize: 11, lineHeight: 16, marginTop: -4 },
  packBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minHeight: 36,
    paddingHorizontal: 12,
    borderRadius: radius.control,
    borderWidth: 0.75,
  },
  packTxt: { flex: 1, minWidth: 0, fontFamily: fonts.sans, fontSize: 12.5, lineHeight: 17, fontWeight: '500' },
  packRight: { fontFamily: fonts.sans, fontSize: 11.5, lineHeight: 16, fontWeight: '600', flexShrink: 0 },
  packProg: { height: 2, borderRadius: 1, overflow: 'hidden', marginTop: -8 },
  packProgFill: { height: 2, borderRadius: 1 },
  barInner: {
    width: '100%',
    maxWidth: 480,
    height: 62,
    borderRadius: radius.pill,
    borderWidth: 0.75,
    flexDirection: 'row',
    padding: 4,
    gap: 2,
    ...floatingShadow,
  },
  rbtn: {
    flex: 1,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 1,
    paddingTop: 3,
  },
  rbtnLabel: { fontFamily: fonts.sans, fontSize: 10, lineHeight: 13, fontWeight: '500' },
  tocTitle: {
    paddingHorizontal: 20,
    paddingTop: 16,
    paddingBottom: 8,
    fontFamily: fonts.sans,
    fontSize: 22,
    lineHeight: 28,
    fontWeight: '600',
    color: colors.ink,
  },
  tocList: { marginTop: 4 },
  tocRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 20,
    minHeight: 54,
    paddingVertical: 12,
  },
  tocRowTitle: { flex: 1, fontFamily: fonts.sans, fontSize: 17, lineHeight: 23, color: colors.ink },
  tocRowMeta: { fontFamily: fonts.sans, fontSize: 13, lineHeight: 18, color: colors.ink2 },
  tocSep: { position: 'absolute', left: 20, right: 0, bottom: 0, height: HAIR, backgroundColor: colors.hairline },
  tocHint: {
    paddingHorizontal: 20,
    marginTop: 14,
    fontFamily: fonts.sans,
    fontSize: 15,
    lineHeight: 21,
    color: colors.ink2,
  },
  selBar: {
    position: 'absolute',
    left: 0,
    right: 0,
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 16,
    zIndex: 95,
  },
  selBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    height: 38,
    borderRadius: 19,
    paddingHorizontal: 16,
    ...floatingShadow,
  },
  selBtnTxt: { fontFamily: fonts.sans, fontSize: 14, lineHeight: 19, fontWeight: '500' },
  noteQuoteBox: {
    backgroundColor: colors.well,
    borderRadius: radius.control,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderLeftWidth: 2,
    borderLeftColor: colors.tint,
  },
  noteQuoteTxt: { fontFamily: fonts.sans, fontSize: 13.5, lineHeight: 21, color: colors.ink2 },
  noteInput: {
    marginTop: 12,
    minHeight: 96,
    maxHeight: 180,
    borderRadius: radius.control,
    borderWidth: 1,
    borderColor: colors.hairline,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontFamily: fonts.sans,
    fontSize: 15,
    lineHeight: 22,
    color: colors.ink,
    backgroundColor: colors.glass,
  },
  noteActions: { flexDirection: 'row', gap: 10, marginTop: 14 },
  noteActionBtn: { flex: 1, height: 44, borderRadius: radius.control, alignItems: 'center', justifyContent: 'center' },
  noteCancelBtn: { backgroundColor: colors.well },
  noteCancelTxt: { fontFamily: fonts.sans, fontSize: 15, lineHeight: 20, fontWeight: '500', color: colors.ink2 },
  noteSaveBtn: { backgroundColor: colors.ink },
  noteSaveTxt: { fontFamily: fonts.sans, fontSize: 15, lineHeight: 20, fontWeight: '500', color: colors.canvas },
  noteList: { maxHeight: 420, paddingHorizontal: 20 },
  noteRow: {
    paddingVertical: 14,
    borderBottomWidth: HAIR,
    borderBottomColor: colors.hairline,
  },
  noteRowHead: { fontFamily: fonts.sans, fontSize: 12, lineHeight: 17, color: colors.ink2, marginBottom: 8 },
  noteRowQuoteBox: {
    backgroundColor: colors.well,
    borderRadius: radius.control,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderLeftWidth: 2,
    borderLeftColor: colors.tint,
  },
  noteRowQuote: { fontFamily: fonts.sans, fontSize: 13, lineHeight: 20, color: colors.ink2 },
  noteRowText: { fontFamily: fonts.sans, fontSize: 15, lineHeight: 23, color: colors.ink, marginTop: 8 },
  noteDel: { alignSelf: 'flex-start', marginTop: 8, paddingVertical: 4, paddingHorizontal: 2 },
  noteDelTxt: { fontFamily: fonts.sans, fontSize: 12.5, lineHeight: 17, color: colors.ink3 },
  noteEmpty: { paddingHorizontal: 20, paddingTop: 8, paddingBottom: 28 },
  noteEmptyTxt: { fontFamily: fonts.sans, fontSize: 14, lineHeight: 22, color: colors.ink2 },
});

