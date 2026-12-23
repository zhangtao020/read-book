/**
 * 在线听书数据层（BookVoiceServer 小说合成音频）：
 * - 按书名把本地书籍匹配到在线音频服务里的同名小说（服务端只认书名，没有本地 bookId）；
 * - 章节标题、时长、日期、音频直链全部来自服务端，不再有 mock 数据；
 * - 下载到本机后离线播放：原生端落 app 文档目录，Web 端落 IndexedDB；
 * - 同一章重新上传后章节 id 不变、updated_at 变化，离线缓存按 updated_at 版本失效。
 */
import { Platform } from 'react-native';
import { Directory, File, Paths } from 'expo-file-system';
import { AUDIO_STORE, getAudioDb, idbDelete, idbGet, idbKeys, idbPut, isQuotaError } from '../books/webDb';
import {
  NOVEL_AUDIO_BASE,
  fetchNovelChapters,
  fetchNovelList,
  matchNovelByTitle,
  type NovelAudioChapter,
} from '../api/novelAudio';
import type { Book, Chapter } from '../types';

/** 一条音频 = 在线小说的一章 */
export type OnlineAudioItem = {
  id: string;
  /** 章节序号（0 起，按接口返回顺序） */
  index: number;
  /** 列表主标题：章节标题（服务端已含「第X章」前缀，不重复拼章节号） */
  title: string;
  /** 章节标题（锁屏 / 迷你播放条展示） */
  chapterTitle: string;
  /** 时长（秒）；0 表示服务端未解析出时长，列表里隐藏 */
  durationSec: number;
  /** 更新日期（MM-dd，东八区）；空字符串不展示 */
  date: string;
  /** 播放量：接口无此字段，恒为空，UI 隐藏 */
  plays: string;
  /** 音频直链（完整绝对地址） */
  url: string;
  /** 音频文件大小（字节） */
  bytes: number;
  /** 内容版本（章节 updated_at），同一章重新上传后版本变化，离线缓存自动失效 */
  version?: string;
  /** 这一章是否有可播放的合成音频；false = 接口未返回该章音频，列表置灰不可播 */
  available?: boolean;
  /** 章节号（第几章）：本地教材与接口章节按它对齐 */
  chapterNo?: number;
  /** 旧桥接音频接口（/api/audio/*）的签名地址参数，已停用，仅保留类型兼容 */
  remote?: { base: string; token?: string | null; i: number };
};

export type OnlineAudioList = {
  ok: boolean;
  items: OnlineAudioItem[];
  /** 匹配到的在线小说书名（未匹配时为空） */
  novelTitle?: string;
  error?: string;
};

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

function safeName(raw: string): string {
  return String(raw || '').replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 80) || 'audio';
}

/** ISO 时间 → 东八区 MM-dd */
function shanghaiDate(iso: string | undefined): string {
  if (!iso) return '';
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return '';
  const d = new Date(ms + 8 * 3600 * 1000);
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(d.getUTCDate()).padStart(2, '0');
  return `${mm}-${dd}`;
}

/** updated_at → 短版本号（base36 毫秒时间戳） */
function versionOf(iso: string | undefined): string | undefined {
  const ms = iso ? Date.parse(iso) : NaN;
  return Number.isFinite(ms) ? ms.toString(36) : undefined;
}

/** 接口章节 → 客户端音频条目 */
function chapterToItem(c: NovelAudioChapter, index: number): OnlineAudioItem {
  const name = (c.title || '').trim() || `第${c.chapter_no}章`;
  const dur = typeof c.duration_sec === 'number' && c.duration_sec > 0 ? c.duration_sec : 0;
  return {
    id: `na-${c.id}`,
    index,
    title: name,
    chapterTitle: name,
    durationSec: dur,
    // 文档字段映射：日期取 created_at 转东八区后的 MM-dd
    date: shanghaiDate(c.created_at || c.updated_at),
    plays: '',
    url: c.audio_url || `${NOVEL_AUDIO_BASE}/api/chapters/${c.id}/audio`,
    bytes: c.size_bytes > 0 ? c.size_bytes : 0,
    version: versionOf(c.updated_at),
    available: true,
    chapterNo: c.chapter_no,
  };
}

/** 听书 Tab：直接把在线小说的章节列表转成播放会话条目（按章节号顺序播放） */
export function novelChaptersToItems(chapters: NovelAudioChapter[]): OnlineAudioItem[] {
  return chapters.map((c, i) => chapterToItem(c, i));
}

/** 单章转播放条目（index 为它在整本里的序号） */
export function novelChapterToItem(c: NovelAudioChapter, index: number): OnlineAudioItem {
  return chapterToItem(c, index);
}

/* ------------------------------------------------------------------ */
/* 本地目录 ↔ 接口章节对齐：没有音频的章节置灰                            */
/* ------------------------------------------------------------------ */

const CN_DIGITS: Record<string, number> = {
  零: 0,
  一: 1,
  二: 2,
  两: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  七: 7,
  八: 8,
  九: 9,
};
const CN_UNITS: Record<string, number> = { 十: 10, 百: 100, 千: 1000 };

function chineseToNumber(s: string): number {
  let section = 0;
  let num = 0;
  for (const ch of s) {
    if (ch in CN_DIGITS) {
      num = CN_DIGITS[ch];
    } else if (ch in CN_UNITS) {
      const unit = CN_UNITS[ch];
      section += (num || (unit === 10 ? 1 : 0)) * unit;
      num = 0;
    } else {
      return 0;
    }
  }
  return section + num;
}

/** 从本地章节标题解析「第几章」；解析不出时退回目录顺序 */
export function localChapterNo(title: string, index: number): number {
  const m = /第\s*([0-9０-９]+|[零一二两三四五六七八九十百千]+)\s*[章节回]/u.exec(title || '');
  if (!m) return index + 1;
  const raw = m[1];
  const n = /^[0-9０-９]+$/.test(raw)
    ? parseInt(
        raw.replace(/[０-９]/g, (d) => String(d.charCodeAt(0) - 0xff10)),
        10
      )
    : chineseToNumber(raw);
  return n > 0 ? n : index + 1;
}

/** 没音频的章节占位行：置灰展示，不可播放 / 下载 */
function placeholderItem(chapterNo: number, localIndex: number, title: string, index: number): OnlineAudioItem {
  const name = title.trim() || `第 ${localIndex + 1} 章`;
  return {
    id: `na-local-${chapterNo}-${localIndex}`,
    index,
    title: name,
    chapterTitle: name,
    durationSec: 0,
    date: '',
    plays: '',
    url: '',
    bytes: 0,
    available: false,
    chapterNo,
  };
}

/**
 * 把接口章节音频与本地目录对齐：
 * - 本地第 N 章在接口里有音频 → 用接口返回的章节（标题 / 时长 / 日期 / 直链）；
 * - 本地第 N 章接口没返回音频 → 置灰占位行；
 * - 接口多出来的章节（本地目录没有）→ 追加在后面，仍可播放；
 * - 没有本地目录时直接用接口返回的章节列表。
 */
function mergeWithLocalChapters(
  apiChapters: NovelAudioChapter[],
  localChapters: Chapter[] | null | undefined
): OnlineAudioItem[] {
  const local = (localChapters || []).filter((c): c is Chapter => !!c);
  if (!local.length) return apiChapters.map((c, i) => chapterToItem(c, i));

  const byNo = new Map<number, NovelAudioChapter>();
  for (const c of apiChapters) {
    if (!byNo.has(c.chapter_no)) byNo.set(c.chapter_no, c);
  }
  const used = new Set<number>();
  const rows: OnlineAudioItem[] = [];
  local.forEach((ch, i) => {
    const title = (ch.t || '').trim();
    const no = localChapterNo(title, i);
    const api = used.has(no) ? undefined : byNo.get(no);
    if (api) {
      used.add(no);
      rows.push(chapterToItem(api, rows.length));
    } else {
      rows.push(placeholderItem(no, i, title, rows.length));
    }
  });
  // 接口有、本地目录对不上的章节补在后面，避免漏掉音频
  const seen = new Set<string>();
  for (const c of apiChapters) {
    if (used.has(c.chapter_no)) continue;
    const id = `na-${c.id}`;
    if (seen.has(id)) continue;
    seen.add(id);
    rows.push(chapterToItem(c, rows.length));
  }
  return rows;
}

/**
 * 取这本书的在线音频列表：
 * 按书名（归一化后精确 / 前缀 / 包含）匹配在线小说 → 拉该小说全部章节音频，
 * 再和本地目录按章号对齐：接口返回的章节可播放，其余章节置灰。
 * 匹配不到或接口失败不会回退任何假数据。
 */
export async function fetchOnlineAudioList(
  book: Book,
  localChapters?: Chapter[] | null
): Promise<OnlineAudioList> {
  try {
    const novels = await fetchNovelList();
    const novel = matchNovelByTitle(novels, book.title);
    if (!novel) return { ok: true, items: [], novelTitle: '' };
    const res = await fetchNovelChapters(novel.id);
    if (!res.ok) {
      return { ok: false, items: [], novelTitle: novel.title, error: res.error || '音频列表获取失败' };
    }
    return {
      ok: true,
      items: mergeWithLocalChapters(res.chapters, localChapters),
      novelTitle: (res.novel || novel).title,
    };
  } catch (e) {
    return {
      ok: false,
      items: [],
      error: e instanceof Error ? e.message : '在线音频服务暂时不可用，请稍后再试',
    };
  }
}

/** 取这一集当前可用的播放地址：audio_url 本身是完整直链，无需再换签名 */
export async function resolveAudioUrl(_bookId: string, item: OnlineAudioItem): Promise<string | null> {
  return item.url || null;
}

/* ------------------------------------------------------------------ */
/* 离线存储：原生端文件目录，Web 端 IndexedDB                            */
/* ------------------------------------------------------------------ */

const WEB_PREFIX = 'oa|';

/** 离线缓存键：章节 id + 内容版本（updated_at），重新上传后自动失效 */
export function offlineKeyOf(item: OnlineAudioItem): string {
  return item.version ? `${item.id}-${item.version}` : item.id;
}

function webKey(bookId: string, item: OnlineAudioItem): string {
  return `${WEB_PREFIX}${bookId}|${offlineKeyOf(item)}`;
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
  return new File(audioDir(bookId), `${safeName(offlineKeyOf(item))}.mp3`);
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
  onProgress?: (p: DownloadProgress) => void
): Promise<{ ok: boolean; bytes?: number; error?: string }> {
  try {
    const url = await resolveAudioUrl(bookId, item);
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
        await idbPut(db, AUDIO_STORE, webKey(bookId, item), rec);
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
      const rec = await idbGet<WebAudioRec>(db, AUDIO_STORE, webKey(bookId, item));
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
      const rec = await idbGet<WebAudioRec>(db, AUDIO_STORE, webKey(bookId, item));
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
      await idbDelete(db, AUDIO_STORE, webKey(bookId, item));
      return;
    }
    const file = audioFile(bookId, item);
    if (file.exists) file.delete();
  } catch {
    // 删除失败不阻断 UI
  }
}

/** 已下载到本机的音频缓存键集合（含版本后缀，与 offlineKeyOf 对应） */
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