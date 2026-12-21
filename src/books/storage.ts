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

function webKey(id: string) {
  return PREFIX + id;
}

type FsModule = typeof import('expo-file-system');
let fsPromise: Promise<FsModule> | null = null;
async function fs(): Promise<FsModule> {
  if (!fsPromise) fsPromise = import('expo-file-system');
  return fsPromise;
}

async function nativeFile(id: string) {
  const { File, Paths, Directory } = await fs();
  const dir = new Directory(Paths.document, DIR_NAME);
  if (!dir.exists) dir.create({ intermediates: true });
  return new File(dir, `${id.replace(/[^A-Za-z0-9_.-]/g, '_')}.json`);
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
        return;
      } catch (e) {
        if (isQuotaError(e)) throw new Error('本机存储空间不足，清理一些书籍或站点数据后再试');
        // 隐私模式 / 浏览器禁用 IndexedDB 等：回退 localStorage
      }
    }
    try {
      localStorage.setItem(webKey(id), json);
    } catch {
      throw new Error('本机存储空间不足，换一本小一点的书试试');
    }
    return;
  }
  const file = await nativeFile(id);
  if (!file.exists) file.create({ intermediates: true });
  await file.write(json);
}

export async function loadBookContent(id: string): Promise<Chapter[] | null> {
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
    return Array.isArray(data) && data.length ? (data as Chapter[]) : null;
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

export async function removeBookContent(id: string): Promise<void> {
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