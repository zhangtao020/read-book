/**
 * Web 端 IndexedDB 封装，拆成两个独立库避免版本升级互相阻塞：
 * - `cangjuan`（v1）：books —— 书籍正文（章节 JSON），沿用旧版本库结构，老用户升级无需迁移
 * - `cangjuan-audio`（v1）：audio —— 听书离线语音（逐句 mp3）与整本离线语音包元数据
 */

export const WEB_DB_NAME = 'cangjuan';
export const WEB_DB_VERSION = 1;
export const BOOKS_STORE = 'books';

export const AUDIO_DB_NAME = 'cangjuan-audio';
export const AUDIO_DB_VERSION = 1;
export const AUDIO_STORE = 'audio';

let dbPromise: Promise<IDBDatabase | null> | null = null;
let audioDbPromise: Promise<IDBDatabase | null> | null = null;

function openNamedDb(
  name: string,
  version: number,
  stores: string[],
  onReset: () => void
): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    let settled = false;
    const done = (db: IDBDatabase | null) => {
      if (!settled) {
        settled = true;
        resolve(db);
      }
    };
    try {
      const req = indexedDB.open(name, version);
      req.onupgradeneeded = () => {
        const db = req.result;
        for (const store of stores) {
          if (!db.objectStoreNames.contains(store)) db.createObjectStore(store);
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        if (settled) {
          // 之前 onblocked 已回退，这个迟到连接直接关掉
          try {
            db.close();
          } catch {
            // 忽略
          }
          return;
        }
        db.onversionchange = () => {
          try {
            db.close();
          } catch {
            // 忽略
          }
          onReset();
        };
        done(db);
      };
      req.onerror = () => done(null);
      req.onblocked = () => done(null);
    } catch {
      done(null);
    }
  });
}

export function getWebDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  if (!dbPromise) {
    dbPromise = openNamedDb(WEB_DB_NAME, WEB_DB_VERSION, [BOOKS_STORE], () => {
      dbPromise = null;
    });
  }
  return dbPromise;
}

export function getAudioDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  if (!audioDbPromise) {
    audioDbPromise = openNamedDb(AUDIO_DB_NAME, AUDIO_DB_VERSION, [AUDIO_STORE], () => {
      audioDbPromise = null;
    });
  }
  return audioDbPromise;
}

export function idbGet<T = unknown>(db: IDBDatabase, store: string, key: string): Promise<T | null> {
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(store, 'readonly');
      const req = tx.objectStore(store).get(key);
      req.onsuccess = () => resolve((req.result as T | undefined) ?? null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export function idbPut(db: IDBDatabase, store: string, key: string, value: unknown): Promise<void> {
  return new Promise((resolve, reject) => {
    try {
      const tx = db.transaction(store, 'readwrite');
      tx.objectStore(store).put(value, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('IndexedDB 写入失败'));
      tx.onabort = () => reject(tx.error || new Error('IndexedDB 写入中止'));
    } catch (e) {
      reject(e);
    }
  });
}

export function idbDelete(db: IDBDatabase, store: string, key: string): Promise<void> {
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(store, 'readwrite');
      tx.objectStore(store).delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

export function idbKeys(db: IDBDatabase, store: string): Promise<string[]> {
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(store, 'readonly');
      const req = tx.objectStore(store).getAllKeys();
      req.onsuccess = () => resolve((req.result || []).map((k) => String(k)));
      req.onerror = () => resolve([]);
    } catch {
      resolve([]);
    }
  });
}

export function isQuotaError(e: unknown): boolean {
  if (!e || typeof e !== 'object') return false;
  const err = e as { name?: string; code?: number };
  return err.name === 'QuotaExceededError' || err.name === 'NS_ERROR_DOM_QUOTA_REACHED' || err.code === 22 || err.code === 1014;
}