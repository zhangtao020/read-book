import { Platform } from 'react-native';
import * as DocumentPicker from 'expo-document-picker';
import { formatBytes } from '../api/bridge';
import { fetchBookContent } from '../api/sync';
import { chaptersFor, fallbackChapter } from '../data/demo';
import { coverPalettes } from '../theme';
import type { Book, Chapter } from '../types';
import { parseBookFile } from './parse';
import { loadBookContent, saveBookContent } from './storage';

/**
 * 本地书籍导入：选文件 → 解析 EPUB / TXT → 正文存本机 → 生成书架条目。
 */

export type PickedFile = { name: string; uri: string; size?: number; file?: File };

function hashStr(s: string): number {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0;
  return h;
}

const PALETTES = Object.values(coverPalettes);

function pickPalette(seed: string) {
  return PALETTES[hashStr(seed) % PALETTES.length];
}

/** 打开系统文件选择器（Web 上是 <input type=file>），可多选 */
export async function pickBookFiles(): Promise<PickedFile[]> {
  const res = await DocumentPicker.getDocumentAsync({
    type: '*/*',
    multiple: true,
    copyToCacheDirectory: true,
    base64: false,
  });
  if (res.canceled || !res.assets?.length) return [];
  return res.assets.map((a) => ({ name: a.name || '未命名', uri: a.uri, size: a.size, file: a.file }));
}

async function readBytes(asset: PickedFile): Promise<Uint8Array> {
  if (Platform.OS === 'web') {
    if (asset.file) return new Uint8Array(await asset.file.arrayBuffer());
    const resp = await fetch(asset.uri);
    return new Uint8Array(await resp.arrayBuffer());
  }
  const { File } = await import('expo-file-system');
  const f = new File(asset.uri);
  const bytes = await f.bytes();
  return bytes;
}

/** 解析单个文件并落盘正文，返回可直接放进书架的 Book */
export async function importBookFile(asset: PickedFile): Promise<Book> {
  const extension = (asset.name.split('.').pop() || '').toUpperCase();
  if (extension !== 'EPUB' && extension !== 'TXT') {
    throw new Error('只支持 EPUB 和 TXT');
  }
  const bytes = await readBytes(asset);
  if (!bytes.length) throw new Error('文件是空的');
  const { kind, parsed } = await parseBookFile(asset.name, bytes);

  const id = `local:${hashStr(`${asset.name}:${bytes.length}`).toString(36)}`;
  await saveBookContent(id, parsed.chapters);

  const blurbParts = [`本地导入的 ${kind}`, `${parsed.chapters.length} 章`, `约 ${parsed.chars.toLocaleString('en-US')} 字`];
  const book: Book = {
    id,
    title: parsed.title,
    author: parsed.author || '佚名',
    year: parsed.year || '',
    lang: parsed.lang || '中文',
    ext: kind,
    size: formatBytes(asset.size ?? bytes.length),
    pub: parsed.pub || '',
    blurb: parsed.blurb || blurbParts.join(' · '),
    cv: pickPalette(parsed.title + parsed.author),
    progress: 0,
    at: '',
    source: 'local',
    chars: parsed.chars,
  };
  return book;
}

/**
 * 离线下载单本书：确保正文已经写入本机（IndexedDB / 原生文件）。
 * 已缓存直接返回；否则从云端按账号拉取正文再落盘，断网后仍可打开阅读。
 */
export async function cacheBookOffline(
  book: Book,
  bridgeBase?: string,
  authToken?: string
): Promise<{ ok: boolean; error?: string }> {
  if (book.id.startsWith('demo:')) return { ok: true };
  const local = await loadBookContent(book.id);
  if (local && local.length) return { ok: true };
  const base = (bridgeBase || '').trim().replace(/\/+$/, '');
  if (!base) {
    return { ok: false, error: '当前未连接书源，无法下载正文' };
  }
  const remote = await fetchBookContent(base, book.id, authToken);
  if (!remote || !remote.length) {
    return { ok: false, error: '云端暂无这本书的正文（先在导入它的设备打开一次再试）' };
  }
  try {
    await saveBookContent(book.id, remote);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '本机存储写入失败' };
  }
}

/** 阅读器取章节：本机缓存 → 云端同步内容 → 内置样章 → 占位章节 */
export async function loadChapters(book: Book, bridgeBase?: string, authToken?: string): Promise<Chapter[]> {
  const isLocalId = book.id.startsWith('local:');
  // 本地导入 / zlib 下载的书都有正文缓存；演示书不查云端，避免无意义请求
  if (!book.id.startsWith('demo:') && (book.source === 'local' || book.source === 'zlib' || isLocalId)) {
    const local = await loadBookContent(book.id);
    if (local && local.length) return local;
  }
  if (bridgeBase && !book.id.startsWith('demo:') && (book.source === 'local' || book.source === 'zlib' || isLocalId)) {
    const remote = await fetchBookContent(bridgeBase.replace(/\/+$/, ''), book.id, authToken);
    if (remote && remote.length) {
      await saveBookContent(book.id, remote).catch(() => {});
      return remote;
    }
  }
  const demo = chaptersFor(book);
  if (demo) return demo;
  return [fallbackChapter(book)];
}