/**
 * 在线听书数据层：
 * - 后台接口暂未提供，先用 mock 假数据跑通「音频列表 → 在线播放 → 下载到本机 → 离线播放 → 自动续播」整条链路；
 *   接口就绪后只需把 fetchOnlineAudioList 换成真实请求，UI 与播放层无需改动。
 * - 一章对应一条音频，字段对齐参考页面：序号 / 标题 / 时长 / 更新日期 / 播放量。
 * - 下载：原生端落到 app 文档目录（断网可直接播），Web 端落到 IndexedDB。
 */
import { Platform } from 'react-native';
import { Directory, File, Paths } from 'expo-file-system';
import { AUDIO_STORE, getAudioDb, idbDelete, idbGet, idbKeys, idbPut, isQuotaError } from '../books/webDb';
import { getAudioTicket, listAudio, manifestToItems } from '../api/audio';
import type { Book, Chapter } from '../types';

/** 一条音频 = 书籍的一个章节 */
export type OnlineAudioItem = {
  id: string;
  /** 章节序号（0 起） */
  index: number;
  /** 标题：书名 第N集 章节名 */
  title: string;
  /** 对应正文章节标题 */
  chapterTitle: string;
  /** 时长（秒） */
  durationSec: number;
  /** 更新日期（MM-DD） */
  date: string;
  /** 播放量文案，如 140万 */
  plays: string;
  /** 播放地址 */
  url: string;
  /** 预计体积（字节） */
  bytes: number;
  /** 真实接口章节：播放 / 下载前换取临时签名地址 */
  remote?: { base: string; token?: string | null; i: number };
};

/** 在线听书接口上下文（书源地址 + 账号令牌） */
export type AudioApiCtx = { base: string; token?: string | null };

export type OnlineAudioList = {
  ok: boolean;
  items: OnlineAudioItem[];
  /** 数据来源：mock = 后台接口未接入 */
  source: 'mock' | 'api';
  error?: string;
};

/**
 * mock 音频占位地址（后台就绪后替换为真实 CDN 地址）。
 * 选带 CORS 头的公开样例音频，Web 端「下载到本机」也能跑通。
 */
const MOCK_AUDIO_BASE = 'https://cdn.jsdelivr.net/gh/mdn/webaudio-examples@main';
const MOCK_AUDIO_PATHS = [
  '/audio-basics/outfoxing.mp3',
  '/audio-analyser/viper.mp3',
  '/multi-track/leadguitar.mp3',
  '/multi-track/bassguitar.mp3',
  '/multi-track/clav.mp3',
  '/multi-track/drums.mp3',
  '/multi-track/horns.mp3',
  '/step-sequencer/dtmf.mp3',
  '/voice-change-o-matic/audio/concert-crowd.mp3',
  '/iirfilter-node/outfoxing.mp3',
];

/** 一次最多给出的集数，避免超长列表拖垮渲染 */
const MAX_EPISODES = 200;

/** 秒 → mm:ss / h:mm:ss */
export function formatDuration(sec: number): string {
  const s = Math.max(0, Math.floor(sec || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  const mm = h > 0 ? String(m).padStart(2, '0') : String(m);
  return `${h > 0 ? `${h}:` : ''}${mm}:${String(r).padStart(2, '0')}`;
}

/** 秒 → 「7分钟」文案（列表里展示） */
export function formatMinutes(sec: number): string {
  const m = Math.max(1, Math.round((sec || 0) / 60));
  return `${m}分钟`;
}

/** 播放量 → 「140万」文案 */
export function formatPlays(plays: number): string {
  const v = Math.max(0, plays || 0);
  if (v >= 10000) {
    const w = v / 10000;
    return `${w >= 100 ? Math.round(w) : w.toFixed(1)}万`;
  }
  return String(Math.round(v));
}

function safeName(raw: string): string {
  return String(raw || '').replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 80) || 'audio';
}

/** 章节标题兜底：正文没有章节名时用序号 */
function chapterName(chapter: Chapter | undefined, index: number): string {
  const t = (chapter?.t || '').trim();
  if (t) return t;
  return `第 ${index + 1} 章`;
}

/**
 * 取这本书的音频列表。
 * 后台接口暂未提供，这里返回 mock 数据（章节数取自正文目录）。
 */
export async function fetchOnlineAudioList(
  book: Book,
  chapters: Chapter[] | null,
  ctx?: AudioApiCtx
): Promise<OnlineAudioList> {
  // 后台接口已就绪：直接取该书的章节音频清单
  if (ctx && ctx.base && ctx.token) {
    try {
      const res = await listAudio(ctx.base, book.id, ctx.token);
      if (res.ok && res.manifest) {
        const items = manifestToItems(res.manifest, book.id, book.title, { base: ctx.base, token: ctx.token });
        if (items.length) return { ok: true, items, source: 'api' };
      }
    } catch {
      // 接口不可用时回落 mock 数据
    }
  }
  const list = (chapters && chapters.length ? chapters : []).slice(0, MAX_EPISODES);
  const total = list.length || 12;
  const items: OnlineAudioItem[] = [];
  for (let i = 0; i < total; i += 1) {
    const chapter = list[i];
    const rawName = (chapter?.t || '').trim();
    const name = rawName || chapterName(chapter, i);
    const durationSec = 360 + ((i * 37) % 240);
    const plays = Math.max(12000, 1400000 - i * 63000);
    const day = 21 - (i % 21);
    items.push({
      id: `${safeName(book.id)}-ep-${i + 1}`,
      index: i,
      title: rawName ? `${book.title} 第${i + 1}集 ${name}` : `${book.title} 第${i + 1}集`,
      chapterTitle: name,
      durationSec,
      date: `09-${String(day).padStart(2, '0')}`,
      plays: formatPlays(plays),
      url: `${MOCK_AUDIO_BASE}${MOCK_AUDIO_PATHS[i % MOCK_AUDIO_PATHS.length]}`,
      bytes: Math.round((durationSec / 60) * 700 * 1024),
    });
  }
  return { ok: true, items, source: 'mock' };
}

/**
 * 解析这一集当前可用的地址：
 * - 已下载到本机 → 本地文件（离线可听）
 * - 真实接口章节 → 现取一张 5 分钟有效的签名地址
 * - mock 数据 → 直接用占位地址
 */
export async function resolveAudioUrl(
  bookId: string,
  item: OnlineAudioItem,
  ctx?: AudioApiCtx
): Promise<string | null> {
  if (item.remote) {
    const ticket = await getAudioTicket(item.remote.base, bookId, item.remote.i, item.remote.token);
    if (!ticket.ok || !ticket.url) throw new Error(ticket.error || '播放地址获取失败');
    return ticket.url;
  }
  return item.url || null;
}

/* ------------------------------------------------------------------ */
/* 离线存储：原生端文件目录，Web 端 IndexedDB                            */
/* ------------------------------------------------------------------ */

const WEB_PREFIX = 'oa|';

function webKey(bookId: string, itemId: string): string {
  return `${WEB_PREFIX}${bookId}|${itemId}`;
}

type WebAudioRec = {
  kind: 'audio';
  data: ArrayBuffer;
  mime: string;
  bytes: number;
  at: number;
};

function audioDir(bookId: string): Directory {
  return new Directory(Paths.document, 'cangjuan-audio', safeName(bookId));
}

function audioFile(bookId: string, item: OnlineAudioItem): File {
  return new File(audioDir(bookId), `${safeName(item.id)}.mp3`);
}

export type DownloadProgress = {
  loaded: number;
  total: number;
  /** 0–100 */
  percent: number;
};

/** 下载一条音频到本机，供离线播放 */
export async function downloadOnlineAudio(
  bookId: string,
  item: OnlineAudioItem,
  onProgress?: (p: DownloadProgress) => void,
  ctx?: AudioApiCtx
): Promise<{ ok: boolean; bytes?: number; error?: string }> {
  try {
    const url = await resolveAudioUrl(bookId, item, ctx);
    if (!url) throw new Error('这一集暂时没有可下载的音频');
    if (Platform.OS === 'web') {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`下载失败（${res.status}）`);
      const buf = await res.arrayBuffer();
      onProgress?.({ loaded: buf.byteLength, total: buf.byteLength, percent: 100 });
      const db = await getAudioDb();
      if (!db) throw new Error('浏览器不支持本地音频存储');
      const rec: WebAudioRec = {
        kind: 'audio',
        data: buf,
        mime: 'audio/mpeg',
        bytes: buf.byteLength,
        at: Date.now(),
      };
      try {
        await idbPut(db, AUDIO_STORE, webKey(bookId, item.id), rec);
      } catch (e) {
        if (isQuotaError(e)) throw new Error('本机存储空间不足，请先清理已下载的音频');
        throw e;
      }
      return { ok: true, bytes: buf.byteLength };
    }

    const dir = audioDir(bookId);
    if (!dir.exists) dir.create({ intermediates: true });
    const file = audioFile(bookId, item);
    const out = await File.downloadFileAsync(url, file, {
      idempotent: true,
      onProgress: (p) => {
        const total = p.totalBytes > 0 ? p.totalBytes : item.bytes;
        onProgress?.({
          loaded: p.bytesWritten,
          total,
          percent: total > 0 ? Math.min(99, Math.round((p.bytesWritten / total) * 100)) : 0,
        });
      },
    });
    onProgress?.({ loaded: out.size, total: out.size, percent: 100 });
    return { ok: true, bytes: out.size };
  } catch (e) {
    const raw = e instanceof Error ? e.message : '下载失败';
    const msg =
      /failed to fetch|networkerror|load failed/i.test(raw)
        ? '网络不可用或该音频暂不支持跨域下载，请稍后再试'
        : raw;
    return { ok: false, error: msg };
  }
}

/** 取已下载音频的本地地址；没有下载过返回 null */
export async function getOfflineAudioUri(bookId: string, item: OnlineAudioItem): Promise<string | null> {
  try {
    if (Platform.OS === 'web') {
      const db = await getAudioDb();
      if (!db) return null;
      const rec = await idbGet<WebAudioRec>(db, AUDIO_STORE, webKey(bookId, item.id));
      if (!rec || rec.kind !== 'audio' || !rec.data) return null;
      const blob = new Blob([rec.data as unknown as BlobPart], { type: rec.mime || 'audio/mpeg' });
      return URL.createObjectURL(blob);
    }
    const file = audioFile(bookId, item);
    if (!file.exists || !file.size) return null;
    return file.uri;
  } catch {
    return null;
  }
}

/** 是否已下载到本机 */
export async function hasOfflineAudio(bookId: string, item: OnlineAudioItem): Promise<boolean> {
  try {
    if (Platform.OS === 'web') {
      const db = await getAudioDb();
      if (!db) return false;
      const rec = await idbGet<WebAudioRec>(db, AUDIO_STORE, webKey(bookId, item.id));
      return !!rec && rec.kind === 'audio' && !!rec.data && rec.data.byteLength > 0;
    }
    const file = audioFile(bookId, item);
    return !!file.exists && file.size > 0;
  } catch {
    return false;
  }
}

/** 删除本机已下载的音频 */
export async function removeOfflineAudio(bookId: string, item: OnlineAudioItem): Promise<void> {
  try {
    if (Platform.OS === 'web') {
      const db = await getAudioDb();
      if (!db) return;
      await idbDelete(db, AUDIO_STORE, webKey(bookId, item.id));
      return;
    }
    const file = audioFile(bookId, item);
    if (file.exists) file.delete();
  } catch {
    // 删除失败不阻断 UI
  }
}

/** 已下载到本机的音频 id 集合 */
export async function listOfflineAudioIds(bookId: string): Promise<Set<string>> {
  const out = new Set<string>();
  try {
    if (Platform.OS === 'web') {
      const db = await getAudioDb();
      if (!db) return out;
      const keys = await idbKeys(db, AUDIO_STORE);
      const prefix = `${WEB_PREFIX}${bookId}|`;
      for (const k of keys) {
        if (k.startsWith(prefix)) out.add(k.slice(prefix.length));
      }
      return out;
    }
    const dir = audioDir(bookId);
    if (!dir.exists) return out;
    for (const f of dir.list()) {
      const name = f.name.replace(/\.mp3$/i, '');
      if (name) out.add(name);
    }
  } catch {
    // 读取失败按「没有离线文件」处理
  }
  return out;
}



