import { Platform } from 'react-native';
import type { Chapter } from '../types';
import { BOOKS_STORE, getWebDb, idbDelete, idbGet, idbPut, isQuotaError } from './webDb';

/**
 * 导入书籍正文的持久化。
 * - 原生：expo-file-system 新 API，写入 document/cangjuan-books/<id>.json
 * - Web：IndexedDB（容量远大于 localStorage，iPhone Safari 可存整本书），
 *        不支持或写入失败时回退 localStorage；旧的 localStorage 数据会自动迁移。
 * 书架元信息仍存在 AsyncStorage，这里只放大块正文。
 */

const PREFIX = 'cangjuan.book.';
const DIR_NAME = 'cangjuan-books';

/** 最近读过的正文按书缓存（长书 JSON 解析一次要几百毫秒，再次打开 / 切书不必重新解析） */
const contentMem = new Map<string, Chapter[]>();
const CONTENT_MEM_LIMIT = 3;

function rememberContent(id: string, chapters: Chapter[]): void {
  if (contentMem.has(id)) contentMem.delete(id);
  contentMem.set(id, chapters);
  while (contentMem.size > CONTENT_MEM_LIMIT) {
    const oldest = contentMem.keys().next().value;
    if (oldest === undefined) break;
    contentMem.delete(oldest);
  }
}

function webKey(id: string) {
  return PREFIX + id;
}

type FsModule = typeof import('expo-file-system');
let fsPromise: Promise<FsModule> | null = null;
async function fs(): Promise<FsModule> {
  if (!fsPromise) fsPromise = import('expo-file-system');
  return fsPromise;
}

function nativeContentFileName(id: string): string {
  return `${id.replace(/[^A-Za-z0-9_.-]/g, '_')}.json`;
}

async function nativeFile(id: string) {
  const { File, Paths, Directory } = await fs();
  const dir = new Directory(Paths.document, DIR_NAME);
  if (!dir.exists) dir.create({ intermediates: true });
  return new File(dir, nativeContentFileName(id));
}

function readLegacyWeb(id: string): string | null {
  try {
    return localStorage.getItem(webKey(id));
  } catch {
    return null;
  }
}

function dropLegacyWeb(id: string): void {
  try {
    localStorage.removeItem(webKey(id));
  } catch {
    // 忽略
  }
}

/* ---------- 对外 API ---------- */

export async function saveBookContent(id: string, chapters: Chapter[]): Promise<void> {
  const json = JSON.stringify(chapters);
  if (Platform.OS === 'web') {
    const db = await getWebDb();
    if (db) {
      try {
        await idbPut(db, BOOKS_STORE, id, json);
        // 迁移完成后清掉旧的 localStorage 副本，释放约 5MB 的浏览器配额
        dropLegacyWeb(id);
        rememberContent(id, chapters);
        return;
      } catch (e) {
        if (isQuotaError(e)) throw new Error('本机存储空间不足，清理一些书籍或站点数据后再试');
        // 隐私模式 / 浏览器禁用 IndexedDB 等：回退 localStorage
      }
    }
    try {
      localStorage.setItem(webKey(id), json);
      rememberContent(id, chapters);
    } catch {
      throw new Error('本机存储空间不足，换一本小一点的书试试');
    }
    return;
  }
  const file = await nativeFile(id);
  if (!file.exists) file.create({ intermediates: true });
  await file.write(json);
  rememberContent(id, chapters);
}

export async function loadBookContent(id: string): Promise<Chapter[] | null> {
  const mem = contentMem.get(id);
  if (mem) return mem;
  try {
    let json: string | null = null;
    if (Platform.OS === 'web') {
      const db = await getWebDb();
      if (db) {
        const raw = await idbGet<unknown>(db, BOOKS_STORE, id);
        if (typeof raw === 'string') json = raw;
      }
      if (!json) {
        const legacy = readLegacyWeb(id);
        if (legacy) {
          json = legacy;
          // 旧版本存在 localStorage 的正文，读到时顺手迁移进 IndexedDB
          if (db) {
            try {
              await idbPut(db, BOOKS_STORE, id, legacy);
              dropLegacyWeb(id);
            } catch {
              // 迁移失败也仍可读，下次再试
            }
          }
        }
      }
    } else {
      const file = await nativeFile(id);
      if (file.exists) json = await file.text();
    }
    if (!json) return null;
    const data = JSON.parse(json);
    if (!(Array.isArray(data) && data.length)) return null;
    const chapters = data as Chapter[];
    rememberContent(id, chapters);
    return chapters;
  } catch {
    return null;
  }
}

/** 判断某本书正文是否已经在本地（不解析正文，轻量） */
export async function hasBookContent(id: string): Promise<boolean> {
  try {
    if (Platform.OS === 'web') {
      const db = await getWebDb();
      if (db) {
        const hit = await idbGet<unknown>(db, BOOKS_STORE, id);
        if (typeof hit === 'string' && hit) return true;
      }
      return !!readLegacyWeb(id);
    }
    const file = await nativeFile(id);
    return file.exists;
  } catch {
    return false;
  }
}

/** 本机离线正文大小（字节），用于「本机文件目录」展示 */
export async function getBookContentBytes(id: string): Promise<number> {
  try {
    if (Platform.OS === 'web') {
      const db = await getWebDb();
      if (db) {
        const raw = await idbGet<unknown>(db, BOOKS_STORE, id);
        if (typeof raw === 'string' && raw) return raw.length;
      }
      const legacy = readLegacyWeb(id);
      return legacy ? legacy.length : 0;
    }
    const file = await nativeFile(id);
    if (!file.exists) return 0;
    const size = (file as unknown as { size?: number }).size;
    return typeof size === 'number' && size > 0 ? size : (await file.text()).length;
  } catch {
    return 0;
  }
}

/** 离线正文的存放位置说明（Web / 原生不同，供「本机文件目录」展示） */
export function offlineDirHint(): string {
  if (Platform.OS === 'web') {
    let origin = '';
    try {
      if (typeof location !== 'undefined' && location.origin) origin = location.origin;
    } catch {
      // 忽略
    }
    return `${origin ? `${origin} · ` : ''}IndexedDB「cangjuan」/ cangjuan-books（浏览器本地存储，非系统文件夹）`;
  }
  if (Platform.OS === 'ios') return '本机文件 App · 藏卷 / cangjuan-books';
  if (Platform.OS === 'android') return '本机存储 · Android/data · cangjuan-books';
  return '本机文档目录 · cangjuan-books';
}

/** 单本书离线正文的具体存放位置（供「本机离线文件」下载页逐本展示） */
export function bookOfflineLocation(id: string): string {
  if (Platform.OS === 'web') {
    let origin = '';
    try {
      if (typeof location !== 'undefined' && location.origin) origin = location.origin;
    } catch {
      // 忽略
    }
    return `${origin ? `${origin} · ` : ''}IndexedDB「cangjuan」/ cangjuan-books / ${id}`;
  }
  const fileName = nativeContentFileName(id);
  if (Platform.OS === 'ios') return `「文件」App · 藏卷 / cangjuan-books / ${fileName}`;
  if (Platform.OS === 'android') return `本机存储 · Android/data/…/cangjuan-books / ${fileName}`;
  return `本机文档目录 · cangjuan-books / ${fileName}`;
}

export async function removeBookContent(id: string): Promise<void> {
  contentMem.delete(id);
  try {
    if (Platform.OS === 'web') {
      dropLegacyWeb(id);
      const db = await getWebDb();
      if (db) await idbDelete(db, BOOKS_STORE, id);
      return;
    }
    const file = await nativeFile(id);
    if (file.exists) file.delete();
  } catch {
    // 删除失败不影响书架操作
  }
}