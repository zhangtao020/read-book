import { Platform } from 'react-native';
import { AUDIO_STORE, getAudioDb, idbGet, idbKeys, idbPut, isQuotaError } from '../books/webDb';

/**
 * 听书离线语音缓存（Web / H5）：
 * - 逐句 mp3 存放在独立 IndexedDB `cangjuan-audio / audio`，key = voice + rate + 句子原文
 * - 整本下载完成后写一条 pack 元数据，记录当前书 + 音色 + 语速已可离线听
 * 原生端仍走现有桥接流式播放 / 系统朗读，这里返回空值不报错。
 */

export type AudioPackMeta = {
  bookId: string;
  voice: string;
  rate: number;
  total: number;
  bytes: number;
  updatedAt: number;
};

type StoredAudio = {
  kind: 'audio';
  data: ArrayBuffer;
  mime: string;
  bytes: number;
  at: number;
};

type StoredPack = AudioPackMeta & { kind: 'pack' };

const AUDIO_PREFIX = 's|';
const PACK_PREFIX = 'p|';

export function audioSentenceKey(voice: string, rate: number, text: string): string {
  return `${AUDIO_PREFIX}${voice}|${rate}|${text}`;
}

export function audioPackKey(bookId: string, voice: string, rate: number): string {
  return `${PACK_PREFIX}${bookId}|${voice}|${rate}`;
}

/** 读取某句已缓存 mp3 的二进制；没有返回 null */
export async function getCachedAudio(voice: string, rate: number, text: string): Promise<ArrayBuffer | null> {
  if (Platform.OS !== 'web') return null;
  try {
    const db = await getAudioDb();
    if (!db) return null;
    const rec = await idbGet<StoredAudio>(db, AUDIO_STORE, audioSentenceKey(voice, rate, text));
    if (!rec || rec.kind !== 'audio' || !rec.data) return null;
    return rec.data;
  } catch {
    return null;
  }
}

/** 写入一句 mp3；配额不足等会抛出可读错误，调用方可选择忽略或提示 */
export async function putCachedAudio(voice: string, rate: number, text: string, data: ArrayBuffer): Promise<void> {
  if (Platform.OS !== 'web') return;
  const db = await getAudioDb();
  if (!db) throw new Error('浏览器不支持本地音频存储');
  const rec: StoredAudio = {
    kind: 'audio',
    data,
    mime: 'audio/mpeg',
    bytes: data.byteLength,
    at: Date.now(),
  };
  try {
    await idbPut(db, AUDIO_STORE, audioSentenceKey(voice, rate, text), rec);
  } catch (e) {
    if (isQuotaError(e)) throw new Error('本机存储空间不足，清理一些离线语音后再试');
    throw e instanceof Error ? e : new Error('离线语音写入失败');
  }
}

/** 当前已缓存的全部句子 key（批量预下载时用来快速跳过已缓存句子） */
export async function cachedAudioKeySet(): Promise<Set<string>> {
  if (Platform.OS !== 'web') return new Set();
  try {
    const db = await getAudioDb();
    if (!db) return new Set();
    const keys = await idbKeys(db, AUDIO_STORE);
    return new Set(keys.filter((k) => k.startsWith(AUDIO_PREFIX)));
  } catch {
    return new Set();
  }
}

export async function getAudioPackMeta(bookId: string, voice: string, rate: number): Promise<AudioPackMeta | null> {
  if (Platform.OS !== 'web') return null;
  try {
    const db = await getAudioDb();
    if (!db) return null;
    const rec = await idbGet<StoredPack>(db, AUDIO_STORE, audioPackKey(bookId, voice, rate));
    if (!rec || rec.kind !== 'pack') return null;
    return {
      bookId: rec.bookId,
      voice: rec.voice,
      rate: rec.rate,
      total: rec.total,
      bytes: rec.bytes,
      updatedAt: rec.updatedAt,
    };
  } catch {
    return null;
  }
}

export async function saveAudioPackMeta(meta: AudioPackMeta): Promise<void> {
  if (Platform.OS !== 'web') return;
  const db = await getAudioDb();
  if (!db) return;
  const rec: StoredPack = { kind: 'pack', ...meta };
  await idbPut(db, AUDIO_STORE, audioPackKey(meta.bookId, meta.voice, meta.rate), rec);
}