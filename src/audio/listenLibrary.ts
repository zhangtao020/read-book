/**
 * 听书 Tab 数据层（BookVoiceServer 在线有声书）：
 * - 小说列表 / 章节列表的内存缓存（重进 Tab 不闪烁）；
 * - 「继续收听」进度按小说记录在本机 AsyncStorage，播放时自动随 onlineAudioSession 快照更新；
 * - 听书会话的 bookId 使用 `novel-audio:<novelId>`，和阅读器里「本地书 ↔ 同名在线小说」的 bookId 区分开；
 * - 「隐藏全部书名」开关本机持久化（两套 UI 共用）。
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  fetchNovelChapters,
  type NovelAudioChapter,
  type NovelAudioNovel,
} from '../api/novelAudio';
import { onlineAudioSession, type OnlineAudioSnapshot } from './onlineSession';

/* ------------------------------------------------------------------ */
/* 会话标识                                                             */
/* ------------------------------------------------------------------ */

const SESSION_PREFIX = 'novel-audio:';

/** 听书 Tab 里一本在线小说对应的播放会话 bookId（同时用于离线音频目录） */
export function sessionBookId(novelId: number): string {
  return `${SESSION_PREFIX}${novelId}`;
}

/** 从播放会话 bookId 解析出小说 id；不是听书 Tab 的会话返回 null */
export function parseSessionBookId(bookId: string | undefined | null): number | null {
  if (!bookId || !bookId.startsWith(SESSION_PREFIX)) return null;
  const n = Number(bookId.slice(SESSION_PREFIX.length));
  return Number.isFinite(n) && n > 0 ? n : null;
}

/** 章节 → 播放会话里的条目 id（与 onlineAudio 的 chapterToItem 保持一致） */
export function chapterItemId(chapterId: number): string {
  return `na-${chapterId}`;
}

/* ------------------------------------------------------------------ */
/* 书封配色 · 文案格式化                                                 */
/* ------------------------------------------------------------------ */

export type ListenPalette = { bg: string; deep: string; fg: string };

const LISTEN_PALETTES: ListenPalette[] = [
  { bg: '#2F3B46', deep: '#222C36', fg: '#E9E1CE' }, // navy
  { bg: '#7C4B34', deep: '#5E3725', fg: '#F1E7D6' }, // ochre
  { bg: '#35473C', deep: '#27362D', fg: '#E4E6D6' }, // pine
  { bg: '#8D3F36', deep: '#6D2D26', fg: '#F3E6D8' }, // clay
  { bg: '#D9CDB2', deep: '#C3B492', fg: '#3A3227' }, // stone
  { bg: '#4A5560', deep: '#38424C', fg: '#E6E5DE' }, // slate
];

/** 按小说 id 轮换六套书皮色：id=1 navy、id=2 ochre … */
export function listenPalette(novelId: number): ListenPalette {
  const n = Math.max(1, Number(novelId) || 1);
  return LISTEN_PALETTES[(n - 1) % LISTEN_PALETTES.length];
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

/** UTC ISO → 东八区 MM-dd；解析失败返回空字符串 */
export function shanghaiMMDD(iso: string | undefined | null): string {
  if (!iso) return '';
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return '';
  const d = new Date(t + 8 * 3600 * 1000);
  return `${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
}

/** 秒 → mm:ss（列表与迷你条用，分钟不截断到 60） */
export function fmtClock(sec: number | null | undefined): string {
  const s = Math.max(0, Math.floor(Number(sec) || 0));
  return `${pad2(Math.floor(s / 60))}:${pad2(s % 60)}`;
}

/** 秒 → 「4分钟」；时长缺失 / 为 0 时返回空字符串（列表里隐藏） */
export function minutesLabel(sec: number | null | undefined): string {
  if (sec == null || !(sec > 0)) return '';
  return `${Math.max(1, Math.round(sec / 60))}分钟`;
}

/** 章节总时长 → 「约 1 小时 18 分钟」 */
export function totalDurationText(chapters: NovelAudioChapter[]): string {
  let s = 0;
  for (const c of chapters) {
    if (c && typeof c.duration_sec === 'number' && c.duration_sec > 0) s += c.duration_sec;
  }
  if (!s) return '';
  const mins = Math.round(s / 60);
  if (mins >= 60) {
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    return m ? `约 ${h} 小时 ${m} 分钟` : `约 ${h} 小时`;
  }
  return `约 ${mins} 分钟`;
}

/* ------------------------------------------------------------------ */
/* 章节缓存                                                             */
/* ------------------------------------------------------------------ */

export type ChaptersResult = { ok: boolean; chapters: NovelAudioChapter[]; error?: string };

const chapterCache = new Map<number, NovelAudioChapter[]>();
const chapterInflight = new Map<number, Promise<ChaptersResult>>();

/** 已缓存（升序）的章节；还没加载过返回 null */
export function getCachedChapters(novelId: number): NovelAudioChapter[] | null {
  return chapterCache.get(novelId) || null;
}

/** 拉取一本小说的全部章节（自动分页），成功结果缓存在内存；失败时回退已有缓存 */
export function ensureChapters(novelId: number, force = false): Promise<ChaptersResult> {
  const cached = chapterCache.get(novelId);
  if (cached && !force) return Promise.resolve({ ok: true, chapters: cached });
  const running = chapterInflight.get(novelId);
  if (running) return running;
  const task = (async (): Promise<ChaptersResult> => {
    try {
      const res = await fetchNovelChapters(novelId);
      if (!res.ok) {
        return {
          ok: false,
          chapters: cached || [],
          error: res.error || '章节加载失败',
        };
      }
      const list = res.chapters.slice();
      chapterCache.set(novelId, list);
      return { ok: true, chapters: list };
    } catch (e) {
      return {
        ok: false,
        chapters: cached || [],
        error: e instanceof Error ? e.message : '章节加载失败',
      };
    } finally {
      chapterInflight.delete(novelId);
    }
  })();
  chapterInflight.set(novelId, task);
  return task;
}

/* ------------------------------------------------------------------ */
/* 隐藏全部书名开关                                                     */
/* ------------------------------------------------------------------ */

const HIDE_TITLES_KEY = 'cj_audio_hide_titles';

export async function loadHideTitles(): Promise<boolean> {
  try {
    return (await AsyncStorage.getItem(HIDE_TITLES_KEY)) === '1';
  } catch {
    return false;
  }
}

export async function saveHideTitles(hide: boolean): Promise<void> {
  try {
    await AsyncStorage.setItem(HIDE_TITLES_KEY, hide ? '1' : '0');
  } catch {
    // 本地偏好写失败不影响本次会话
  }
}

/* ------------------------------------------------------------------ */
/* 收听进度（按小说记录，本机持久化）                                    */
/* ------------------------------------------------------------------ */

export type ListenProgress = {
  novelId: number;
  /** 章节 id（接口 chapter.id） */
  chapterId: number;
  /** 第几章（chapter_no） */
  chapterNo: number;
  chapterTitle: string;
  positionSec: number;
  durationSec: number;
  /** 0–1 */
  ratio: number;
  updatedAt: number;
};

export type ListenProgressMap = Record<string, ListenProgress>;

const PROGRESS_KEY = 'cangjuan-listen-progress-v1';

function normalizeProgressMap(raw: unknown): ListenProgressMap {
  const out: ListenProgressMap = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const [key, val] of Object.entries(raw as Record<string, unknown>)) {
    if (!val || typeof val !== 'object') continue;
    const p = val as Partial<ListenProgress>;
    const novelId = Number(p.novelId ?? key);
    const chapterId = Number(p.chapterId);
    if (!Number.isFinite(novelId) || novelId <= 0 || !Number.isFinite(chapterId) || chapterId <= 0) continue;
    const durationSec = Number(p.durationSec) > 0 ? Number(p.durationSec) : 0;
    const positionSec = Math.max(0, Number(p.positionSec) || 0);
    const ratio =
      typeof p.ratio === 'number' && Number.isFinite(p.ratio)
        ? Math.max(0, Math.min(1, p.ratio))
        : durationSec > 0
          ? Math.max(0, Math.min(1, positionSec / durationSec))
          : 0;
    out[String(novelId)] = {
      novelId,
      chapterId,
      chapterNo: Number(p.chapterNo) > 0 ? Number(p.chapterNo) : 1,
      chapterTitle: typeof p.chapterTitle === 'string' ? p.chapterTitle : '',
      positionSec,
      durationSec,
      ratio,
      updatedAt: Number(p.updatedAt) || 0,
    };
  }
  return out;
}

class ListenProgressStore {
  private snap: ListenProgressMap = {};
  private listeners = new Set<() => void>();
  private hydrated = false;
  private hydrating: Promise<void> | null = null;
  private persistTimer: ReturnType<typeof setTimeout> | null = null;

  subscribe = (cb: () => void): (() => void) => {
    this.listeners.add(cb);
    return () => {
      this.listeners.delete(cb);
    };
  };

  getSnapshot = (): ListenProgressMap => this.snap;

  private emit(): void {
    for (const l of this.listeners) l();
  }

  /** 首次读取本机进度（只读一次；本机数据合并时以较新的记录为准） */
  hydrate(): Promise<void> {
    if (this.hydrated) return Promise.resolve();
    if (this.hydrating) return this.hydrating;
    this.hydrating = (async () => {
      try {
        const raw = await AsyncStorage.getItem(PROGRESS_KEY).catch(() => null);
        const disk = normalizeProgressMap(raw ? JSON.parse(raw) : null);
        const merged: ListenProgressMap = { ...disk };
        for (const [key, cur] of Object.entries(this.snap)) {
          const old = merged[key];
          if (!old || cur.updatedAt >= old.updatedAt) merged[key] = cur;
        }
        this.snap = merged;
      } catch {
        // 读失败按空进度处理
      } finally {
        this.hydrated = true;
        this.hydrating = null;
        this.emit();
      }
    })();
    return this.hydrating;
  }

  record(entry: Omit<ListenProgress, 'updatedAt'>): void {
    const key = String(entry.novelId);
    const prev = this.snap[key];
    const pos = Math.max(0, entry.positionSec);
    // 刚开始播（0 秒）且之前没有记录时不落进度，避免书架出现「第 1 集 · 0%」的噪音
    if (!prev && pos < 0.5) return;
    const dirty =
      !prev ||
      prev.chapterId !== entry.chapterId ||
      prev.chapterNo !== entry.chapterNo ||
      prev.chapterTitle !== entry.chapterTitle ||
      Math.floor(prev.positionSec) !== Math.floor(pos) ||
      Math.abs(prev.ratio - entry.ratio) >= 0.002 ||
      Math.abs(prev.durationSec - entry.durationSec) >= 1;
    if (!dirty) return;
    this.snap = {
      ...this.snap,
      [key]: { ...entry, positionSec: pos, updatedAt: Date.now() },
    };
    this.emit();
    this.schedulePersist();
  }

  private schedulePersist(): void {
    if (this.persistTimer) clearTimeout(this.persistTimer);
    this.persistTimer = setTimeout(() => {
      this.persistTimer = null;
      void this.persistNow();
    }, 700);
  }

  /** 立即把当前进度写进本机（退出页面 / 切后台时可主动调用） */
  persistNow(): Promise<void> {
    if (this.persistTimer) {
      clearTimeout(this.persistTimer);
      this.persistTimer = null;
    }
    return AsyncStorage.setItem(PROGRESS_KEY, JSON.stringify(this.snap)).catch(() => {});
  }
}

export const listenProgressStore = new ListenProgressStore();

/** 播放会话快照 → 记录当前小说的收听进度（只在听书 Tab 的会话上生效） */
function syncProgressFromSession(): void {
  const snap = onlineAudioSession.getSnapshot();
  if (!snap) return;
  const novelId = parseSessionBookId(snap.bookId);
  if (novelId == null) return;
  if (snap.phase !== 'playing' && snap.phase !== 'paused' && snap.phase !== 'ended') return;
  const chapterId = Number(String(snap.itemId || '').replace(/^na-/, ''));
  if (!Number.isFinite(chapterId) || chapterId <= 0) return;
  const cached = chapterCache.get(novelId);
  const ch = cached?.find((c) => c.id === chapterId);
  const dur = snap.durationSec > 0 ? snap.durationSec : ch?.duration_sec && ch.duration_sec > 0 ? ch.duration_sec : 0;
  const rawPos = Math.max(0, Number(snap.positionSec) || 0);
  const pos = dur > 0 ? Math.min(rawPos, dur) : rawPos;
  const ratio = dur > 0 ? Math.max(0, Math.min(1, pos / dur)) : 0;
  listenProgressStore.record({
    novelId,
    chapterId,
    chapterNo: ch?.chapter_no && ch.chapter_no > 0 ? ch.chapter_no : snap.index + 1,
    chapterTitle: snap.chapterTitle || snap.title || ch?.title || '',
    positionSec: pos,
    durationSec: dur,
    ratio,
  });
}

onlineAudioSession.subscribe(syncProgressFromSession);

/** 书架卷首「继续收听」：取书目顺序里第一本有进度的小说 */
export type ListenContinue = {
  novel: NovelAudioNovel;
  pg: ListenProgress;
  ratio: number;
  pos: number;
};

export function continueInfoOf(
  novels: NovelAudioNovel[],
  progress: ListenProgressMap
): ListenContinue | null {
  for (const novel of novels) {
    const pg = progress[String(novel.id)];
    if (!pg) continue;
    const dur = pg.durationSec || 0;
    const ratio = Math.max(0, Math.min(1, pg.ratio || 0));
    const pos = dur > 0 ? Math.max(0, Math.min(dur, pg.positionSec || 0)) : Math.max(0, pg.positionSec || 0);
    return { novel, pg, ratio, pos };
  }
  return null;
}

/* ------------------------------------------------------------------ */
/* 章节页主按钮（播放 / 暂停 / 继续 / 从头）                              */
/* ------------------------------------------------------------------ */

export type ChapterCta = {
  /** 当前这本小说在播放会话里的快照（不是这本就是 null） */
  cur: OnlineAudioSnapshot | null;
  ctaCh: NovelAudioChapter | null;
  playing: boolean;
  label: string;
};

/** 章节页主 CTA 文案：暂停播放 · 第 7 集 / 继续收听 · 第 7 集 / 从第 1 集开始听 */
export function chapterCtaInfo(
  novelId: number,
  chapters: NovelAudioChapter[],
  snap: OnlineAudioSnapshot | null,
  pg: ListenProgress | undefined
): ChapterCta {
  const bookId = sessionBookId(novelId);
  const cur = snap && snap.bookId === bookId ? snap : null;
  const curCh = cur ? chapters.find((c) => chapterItemId(c.id) === cur.itemId) || null : null;
  const pgCh = pg ? chapters.find((c) => c.id === pg.chapterId) || null : null;
  const ctaCh = curCh || pgCh || chapters[0] || null;
  const playing = !!cur && cur.phase === 'playing';
  let label: string;
  if (!ctaCh) label = '暂无音频';
  else if (playing) label = `暂停播放 · 第 ${ctaCh.chapter_no} 集`;
  else if (pg) label = `继续收听 · 第 ${ctaCh.chapter_no} 集`;
  else label = '从第 1 集开始听';
  return { cur, ctaCh, playing, label };
}