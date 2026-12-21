import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type LayoutChangeEvent,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useIsDesktop } from '../layout';
import { Icon, type IconName } from '../components/Icon';
import { Sheet } from '../components/Sheet';
import { ThemePicker } from '../components/ThemePicker';
import { ReaderPager, type PageHighlight } from '../components/ReaderPager';
import { PrimaryButton } from '../components/Glass';
import { loadChapters } from '../books/importer';
import { colors, floatingShadow, fonts, radius, readerThemes, tabular, type ReaderTheme } from '../theme';
import { DUR, EASE_OUT, NATIVE, Pulse, usePressScale } from '../motion';
import { useOlaValue } from '../anim/useOlaValue';
import { ListenEngine, type ListenPhase } from '../audio/listen';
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
import { findPageAt, findStartPage, pageProgress, paginateBook, type PagedBook } from '../reader/paginate';
import type { Book, Chapter, ReaderThemeKey } from '../types';

const HAIR = StyleSheet.hairlineWidth;
const TOP_RESERVE = 78;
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
  const { prefs, setPrefs, updateProgress, showToast, inShelf, bridge, authToken, downloadShelfBook } = useStore();
  const insets = useSafeAreaInsets();
  const inkMode = !!prefs.inkMode || prefs.theme === 'ink';
  const baseThemeKey: Exclude<ReaderThemeKey, 'ink'> = prefs.theme === 'ink' ? 'paper' : prefs.theme;
  const theme = inkMode ? readerThemes.ink : readerThemes[baseThemeKey];
  const desktop = useIsDesktop();
  const bodyFont = theme.bodyFont ?? fonts.sans;
  /** 桌面阅读器左侧常驻目录栏（默认展开，可用顶部「目录」按钮收起） */
  const [deskToc, setDeskToc] = useState(true);
  const bottomInset = Math.max(insets.bottom, 8) + 12;

  const [chapters, setChapters] = useState<Chapter[] | null>(null);
  /** 正文加载状态：missing 时展示「下载到本机」入口，避免停在无内容占位页 */
  const [loadState, setLoadState] = useState<'loading' | 'ready' | 'missing'>('loading');
  const [bookDownloading, setBookDownloading] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const chaptersRef = useRef<Chapter[]>([]);
  const [pageIndex, setPageIndex] = useState(0);
  const pageIndexRef = useRef(0);
  const [progress, setProgress] = useState(() => clampPct(book.progress ?? 0));
  const [tocOpen, setTocOpen] = useState(false);
  const [fontOpen, setFontOpen] = useState(false);
  const [themeOpen, setThemeOpen] = useState(false);
  /** 沉浸阅读：点正文收起顶部/底部工具，再点一次恢复 */
  const [chrome, setChrome] = useState(true);
  const [layout, setLayout] = useState({ width: 0, height: 0 });
  /** 听书（TTS）：面板开关、播放阶段、当前朗读段落、句进度、是否回退到系统朗读 */
  const [listenOpen, setListenOpen] = useState(false);
  const [listenPhase, setListenPhase] = useState<ListenPhase>('idle');
  const [activeHL, setActiveHL] = useState<PageHighlight | null>(null);
  const [chunkPos, setChunkPos] = useState({ i: 0, n: 0 });
  const [ttsFallback, setTtsFallback] = useState(false);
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
  const engineRef = useRef<ListenEngine | null>(null);
  const listeningRef = useRef(false);
  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;
  const bridgeBaseRef = useRef(bridge.base);
  bridgeBaseRef.current = bridge.base;
  const authTokenRef = useRef(authToken);
  authTokenRef.current = authToken;
  const startListenRef = useRef<((idx: number) => void) | null>(null);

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
              if (engineRef.current?.isActive()) engineRef.current.setOptions({ voice: first.id });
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
  const topPad = TOP_RESERVE;
  /** 底栏同为浮层：分页高度与工具栏显隐无关，避免点正文切工具栏时页面跳动 */
  const bottomSafe = desktop ? 26 : Math.max(insets.bottom, 8) + 20;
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
    });
  }, [chapters, layout.width, layout.height, contentW, contentH, fontSize, bodyFont]);
  pagedRef.current = paged;

  const activeIndex = paged ? Math.min(Math.max(0, pageIndex), Math.max(0, paged.pages.length - 1)) : 0;
  const currentPage = paged?.pages[activeIndex] ?? null;
  const chapterIndex = currentPage?.chapterIndex ?? 0;
  const chapter = chapters ? chapters[chapterIndex] ?? chapters[0] : null;
  const lineHeight = paged?.lineHeight ?? Math.round(fontSize * 1.95);
  const pageHighlight = activeHL && activeHL.chapterIndex === chapterIndex ? activeHL : null;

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
      return;
    }
    showToast(res.cloudPending ? '已下载到本机，正在同步到云端' : '已下载到本机');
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

  /** 翻页回调：更新页码、顶部进度条与跨端阅读进度 */
  const handlePageIndexChange = useCallback(
    (next: number) => {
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
      if (wasInShelf) {
        if (saveTimer.current) clearTimeout(saveTimer.current);
        saveTimer.current = setTimeout(() => {
          updateProgress(book.id, pct, list[page.chapterIndex]?.t);
        }, 160);
      }
    },
    [book.id, updateProgress, wasInShelf]
  );

  const jumpChapter = useCallback(
    (i: number) => {
      const p = pagedRef.current;
      const list = chaptersRef.current;
      if (!p || !list[i]) return;
      setTocOpen(false);
      const start = p.chapterStarts[i];
      if (start === undefined) return;
      if (start === pageIndexRef.current) return;
      handlePageIndexChange(start);
    },
    [handlePageIndexChange]
  );

  const stepFont = (d: number) => {
    setPrefs({ fontSize: Math.max(15, Math.min(24, fontSize + d)) });
  };

  const openThemePicker = () => {
    setFontOpen(false);
    setThemeOpen(true);
  };

  /* ---------- 听书（TTS 神经语音，本机桥接合成；失败回退系统朗读） ---------- */
  const getEngine = () => {
    if (!engineRef.current) engineRef.current = new ListenEngine();
    return engineRef.current;
  };

  const stopListening = useCallback(() => {
    listeningRef.current = false;
    engineRef.current?.stop();
    setListenPhase('idle');
    setActiveHL(null);
    setTtsFallback(false);
    setChunkPos({ i: 0, n: 0 });
  }, []);

  const startListeningAt = useCallback(
    (chapIdx: number) => {
      const list = chaptersRef.current;
      const ch = list[chapIdx];
      if (!ch) return;
      const chunks = splitChunks(ch.ps);
      if (!chunks.length) {
        showToast('这一章没有可朗读的正文');
        return;
      }
      const p = prefsRef.current;
      listeningRef.current = true;
      setListenOpen(true);
      setTtsFallback(false);
      setActiveHL(null);
      setChunkPos({ i: 1, n: chunks.length });
      getEngine().start(
        chunks,
        {
          onPhase: (ph) => setListenPhase(ph),
          onChunk: (i, c, total) => {
            setChunkPos({ i: i + 1, n: total });
            setActiveHL({ chapterIndex: chapIdx, p: c.p, s: c.s, e: c.e });
            // 朗读进度走到别的页时自动翻页跟随，保证高亮句子始终可见
            const pagedNow = pagedRef.current;
            if (pagedNow && listeningRef.current) {
              const target = findPageAt(pagedNow, chapIdx, c.p, c.s);
              if (target >= 0 && target !== pageIndexRef.current) handlePageIndexChange(target);
            }
          },
          onFallback: () => {
            setTtsFallback(true);
            const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
            showToast(offline ? '离线且未缓存当前音色语音，已切换系统朗读' : '神经语音不可用，已切换系统朗读');
          },
          onError: (msg) => {
            listeningRef.current = false;
            setActiveHL(null);
            showToast(msg);
          },
          onFinish: () => {
            if (!listeningRef.current) return;
            const cur = chapterIndexRef.current;
            if (cur + 1 < chaptersRef.current.length) {
              jumpChapter(cur + 1); // 章节切换后由下方 effect 自动接着朗读
            } else {
              listeningRef.current = false;
              setActiveHL(null);
              setListenPhase('idle');
              showToast('已朗读到全书末尾');
            }
          },
        },
        { base: bridgeBaseRef.current, voice: p.voice, rate: p.ttsRate }
      );
    },
    [handlePageIndexChange, jumpChapter, showToast]
  );
  startListenRef.current = startListeningAt;
  const chapterIndexRef = useRef(chapterIndex);
  chapterIndexRef.current = chapterIndex;

  /* 听书中章节发生变化（读完自动续下一章 / 目录跳章）→ 自动朗读新章节 */
  useEffect(() => {
    if (!listeningRef.current) return;
    startListenRef.current?.(chapterIndex);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chapterIndex]);

  /* 离开阅读器：停掉朗读，释放音频与内存缓存，并取消未完成的离线语音下载 */
  useEffect(() => {
    return () => {
      listeningRef.current = false;
      const job = packJobRef.current;
      if (job) {
        job.canceled = true;
        packJobRef.current = null;
      }
      engineRef.current?.dispose();
      engineRef.current = null;
    };
  }, []);

  const toggleListen = () => {
    setFontOpen(false);
    if (listenOpen) {
      setListenOpen(false);
      return;
    }
    setListenOpen(true);
    if (!engineRef.current?.isActive()) startListenRef.current?.(chapterIndexRef.current);
  };

  const toggleListenPlay = () => {
    const eng = engineRef.current;
    if (!eng || !eng.isActive()) {
      startListenRef.current?.(chapterIndexRef.current);
      return;
    }
    eng.toggle();
  };

  const pickVoice = (id: string) => {
    setPrefs({ voice: id });
    const eng = engineRef.current;
    if (eng?.isActive()) {
      setTtsFallback(false);
      // 只更新音色参数，不重启/不自动开始朗读（新音色从下一句起生效）
      eng.setOptions({ voice: id });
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
    const eng = engineRef.current;
    if (eng?.isActive()) {
      setTtsFallback(false);
      eng.setOptions({ rate });
    }
  };

  const handleClose = () => {
    stopListening();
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

  const themeLabel = inkMode ? '墨水屏' : theme.label;
  const themeIcon: IconName = inkMode
    ? 'pages'
    : baseThemeKey === 'night'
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

  const circleStyle = [styles.toolCircle, { backgroundColor: theme.glass, borderColor: theme.rim }];

  const listenPanel = listenOpen ? (
    <View
      testID="listen-panel"
      style={[
        styles.listenPanel,
        { backgroundColor: theme.glass, borderColor: theme.rim },
        desktop && styles.listenPanelDesk,
      ]}
    >
      {/* 头部：播放键 · 状态与当前音色 · 收起 */}
      <View style={styles.listenHead}>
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
        <View style={styles.listenHeadTxt}>
          <Text testID="listen-status" style={[styles.listenStatus, { color: theme.ink }]} numberOfLines={1}>
            {listenStatusText}
          </Text>
          <Text style={[styles.listenSub, { color: theme.ink2 }]} numberOfLines={1}>
            {curVoiceName} · {curVoiceDesc}
          </Text>
        </View>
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
      {chunkPos.n > 0 ? (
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

      {/* 引擎：分段控件 */}
      <View style={[styles.seg, { backgroundColor: theme.well }]}>
        {(['edge', 'xfyun'] as TtsEngine[]).map((engId) => {
          if (!voiceCatalog.some((v) => v.engine === engId)) return null;
          const on = voiceEngine(prefs.voice) === engId;
          const ready = engineReady[engId];
          return (
            <Pressable
              key={engId}
              disabled={!ready}
              style={[styles.segItem, on && { backgroundColor: theme.glass, borderColor: theme.rim }, !ready && { opacity: 0.55 }]}
              onPress={() => pickEngine(engId)}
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
      </View>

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
    </View>
  ) : null;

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
                      <Text style={[styles.deskBookTitle, { color: theme.ink }]} numberOfLines={1}>
                        {book.title}
                      </Text>
                      <Text style={[styles.deskChapLine, { color: theme.ink2 }]} numberOfLines={1}>
                        {chapter ? `${chapter.t} · ${chapter.meta.replace(/^第 \d+ 章 · /, '')}` : '正在加载正文…'}
                      </Text>
                    </View>
                  </View>
                  <View style={styles.deskTopRight}>
                    <ToolChip compact={listenOpen} icon="toc" label={deskToc ? '收起目录' : '目录'} active={deskToc} theme={theme} onPress={() => setDeskToc((v) => !v)} />
                    <ToolChip compact={listenOpen} icon="headphones" label="听书" active={listenOpen} theme={theme} onPress={toggleListen} />
                    <ToolChip compact={listenOpen} icon="type" label="字号" active={fontOpen} theme={theme} onPress={() => setFontOpen((v) => !v)} />
                    <ToolChip compact={listenOpen} icon={themeIcon} label={themeLabel} theme={theme} onPress={openThemePicker} />
                    <ToolChip compact={listenOpen} icon="note" label="笔记" theme={theme} onPress={() => showToast('笔记功能后续接入：选中划线、批注、导出')} />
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
                    <Icon name="back" size={20} color={theme.ink} />
                  </Pressable>
                  <Text style={[styles.headTitle, { color: theme.ink2 }]} numberOfLines={1}>
                    {book.title}
                  </Text>
                  <Pressable
                    style={({ pressed }) => [...circleStyle, pressed && { opacity: 0.7, transform: [{ scale: 0.97 }] }]}
                    onPress={() => setTocOpen(true)}
                    disabled={!chapters}
                    accessibilityRole="button"
                    accessibilityLabel="目录"
                  >
                    <Icon name="toc" size={20} color={theme.ink} />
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

            {currentPage && paged ? (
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
                  style={[
                    styles.pageFooter,
                    {
                      bottom: desktop
                        ? 4
                        : chrome
                          ? bottomInset + 68
                          : Math.max(insets.bottom, 8) + 4,
                    },
                  ]}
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
                      label={bookDownloading ? '下载中…' : '下载到本机'}
                      icon="download"
                      onPress={onDownloadBook}
                      busy={bookDownloading}
                    />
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
                  <Text style={[styles.popLab, { color: theme.ink2 }]}>字号</Text>
                  <Pressable
                    style={[styles.popStep, { backgroundColor: theme.well }]}
                    onPress={() => stepFont(-1)}
                    accessibilityRole="button"
                    accessibilityLabel="减小字号"
                  >
                    <Icon name="minus" size={18} color={theme.ink} />
                  </Pressable>
                  <Text style={[styles.popVal, { color: theme.ink }]}>{fontSize}</Text>
                  <Pressable
                    style={[styles.popStep, { backgroundColor: theme.well }]}
                    onPress={() => stepFont(1)}
                    accessibilityRole="button"
                    accessibilityLabel="增大字号"
                  >
                    <Icon name="plus" size={18} color={theme.ink} />
                  </Pressable>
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
                  <BarButton icon="toc" label="目录" theme={theme} onPress={() => setTocOpen(true)} />
                  <BarButton icon="headphones" label="听书" theme={theme} active={listenOpen} onPress={toggleListen} />
                  <BarButton icon="type" label="字号" theme={theme} active={fontOpen} onPress={() => setFontOpen((v) => !v)} />
                  <BarButton icon={themeIcon} label={themeLabel} theme={theme} onPress={openThemePicker} />
                  <BarButton
                    icon="note"
                    label="笔记"
                    theme={theme}
                    onPress={() => showToast('笔记功能后续接入：选中划线、批注、导出')}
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

      {/* 目录弹层（手机端；桌面端为左侧常驻目录栏） */}
      {desktop ? null : (
        <Sheet visible={tocOpen} onClose={() => setTocOpen(false)}>
          <Text style={styles.tocTitle}>目录</Text>
          <View style={styles.tocList}>
            {tocRows.map((c, i) => (
              <Pressable
                key={`${c.t}-${i}`}
                style={({ pressed }) => [styles.tocRow, pressed && { backgroundColor: 'rgba(17,17,19,0.04)' }]}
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
                : '这本书的正文尚未接入 · 回到书架点右上角导入本机 EPUB / TXT'}
          </Text>
        </Sheet>
      )}

      {/* 阅读主题弹窗：一次列出全部主题，点选立即生效 */}
      <Sheet visible={themeOpen} onClose={() => setThemeOpen(false)}>
        <View style={styles.sheetHead}>
          <Text style={styles.sheetTitle}>阅读主题</Text>
          <Text style={styles.sheetSub}>
            {inkMode
              ? '当前已开启全局墨水屏模式，下方选择纸面主题会退出墨水屏'
              : '选一个喜欢的纸面，立即应用到整本书'}
          </Text>
        </View>
        <View style={styles.sheetBody}>
          <ThemePicker
            value={inkMode ? undefined : baseThemeKey}
            onChange={(k) => {
              setPrefs({ theme: k, inkMode: false });
              setThemeOpen(false);
              showToast(`主题：${readerThemes[k].label}`);
            }}
          />
        </View>
      </Sheet>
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

const styles = StyleSheet.create({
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
  deskBookTitle: { fontFamily: fonts.sans, fontSize: 18, lineHeight: 24, fontWeight: '500' },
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
    paddingTop: 8,
    paddingBottom: 10,
  },
  toolCircle: {
    width: 44,
    height: 44,
    borderRadius: 22,
    borderWidth: 0.75,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headTitle: {
    flex: 1,
    textAlign: 'center',
    fontFamily: fonts.sans,
    fontSize: 17,
    lineHeight: 23,
    fontWeight: '500',
    marginHorizontal: 10,
  },
  progTrack: { height: 4, borderRadius: 2, overflow: 'hidden', marginHorizontal: 24 },
  progFill: { height: 4, borderRadius: 2 },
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
  pageFooter: { position: 'absolute', left: 0, right: 0, alignItems: 'center', justifyContent: 'center', zIndex: 40 },
  pageFooterTxt: { fontFamily: fonts.sans, fontSize: 11.5, lineHeight: 16, ...tabular },
  sheetHead: { paddingHorizontal: 20, paddingTop: 16, paddingBottom: 12 },
  sheetTitle: { fontFamily: fonts.sans, fontSize: 21, lineHeight: 27, fontWeight: '700', color: colors.ink },
  sheetSub: { fontFamily: fonts.sans, fontSize: 13, lineHeight: 18, color: colors.ink2, marginTop: 4 },
  sheetBody: { paddingHorizontal: 20, paddingBottom: 8 },
  popWrap: { position: 'absolute', left: 20, right: 20, alignItems: 'center', zIndex: 85 },
  pop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: radius.hero,
    borderWidth: 0.75,
    ...floatingShadow,
  },
  popLab: { fontFamily: fonts.sans, fontSize: 15, lineHeight: 21, fontWeight: '500' },
  popStep: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  popVal: {
    fontFamily: fonts.sans,
    fontSize: 17,
    lineHeight: 23,
    fontWeight: '500',
    minWidth: 30,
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
  listenProg: { height: 2, borderRadius: 1, overflow: 'hidden', marginTop: -6 },
  listenProgFill: { height: 2, borderRadius: 1 },
  seg: { flexDirection: 'row', borderRadius: radius.control, padding: 3, gap: 3 },
  segItem: {
    flex: 1,
    height: 34,
    borderRadius: 8,
    borderWidth: 0.75,
    borderColor: 'transparent',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingHorizontal: 6,
  },
  segTxt: { fontFamily: fonts.sans, fontSize: 13, lineHeight: 18, fontWeight: '500' },
  segTag: { fontFamily: fonts.sans, fontSize: 10.5, lineHeight: 14, fontWeight: '400' },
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
});