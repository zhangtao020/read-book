import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { DEMO_BOOKS, DEMO_RESULTS } from './data/demo';
import { bridgeBaseCandidates, defaultBridgeBase, downloadBook, health, profile } from './api/bridge';
import { pullSync, pushSync, uploadBookContent, fetchBookContent, bookContentExists } from './api/sync';
import {
  chaptersToTxtBytes,
  mimeForFileName,
  prepareZlibBookDownload,
  resolveBookDownloadName,
  safeFileName,
  saveOriginalFile,
  triggerWebFileDownload,
  webSavePlatform,
  type DownloadProgress,
} from './books/download';
import { loginAccount, registerAccount, logoutAccount, type AuthResult, type AuthUser } from './api/auth';
import { cacheBookOffline, importBookFile, pickBookFiles, type OfflineDownloadProgress } from './books/importer';
import { getBookContentBytes, hasBookContent, loadBookContent, removeBookContent, saveBookContent } from './books/storage';
import { cleanUserBookTitle, pickBookTitle } from './books/title';
import { DEFAULT_VOICE, normalizeRate, normalizeVoice } from './audio/voices';
import { clampLineSpacing, LINE_SPACING_DEFAULT } from './reader/prefs';
import { createFolderLock, normalizeFolderLock } from './folderLock';
import type { Book, BridgeState, Chapter, Folder, ReaderPrefs, SyncStatus, TabKey } from './types';

const STORAGE_KEY = 'cangjuan.rn.v1';
const AUTH_KEY = 'cangjuan.auth.v1';
const SETTINGS_KEY = 'cangjuan.settings.v1';
const DATA_KEY_PREFIX = 'cangjuan.data.';

type Persisted = {
  shelf?: Book[];
  prefs: ReaderPrefs;
  base: string;
  folders?: Folder[];
  syncDirty?: boolean;
  lastSyncedAt?: number | null;
};

type SettingsPersisted = {
  prefs: ReaderPrefs;
  base: string;
  legacyMigrated?: boolean;
  /** 阅读偏好迁移版本：2 = 行间距默认值由 2.0 调到 1.6 */
  prefsRev?: number;
};

const PREFS_REV = 2;

type DataPersisted = {
  shelf: Book[];
  folders: Folder[];
  syncDirty?: boolean;
  lastSyncedAt?: number | null;
  /** 已保存本机、但还没同步到云端的正文书籍 id（刷新/断网后自动续传） */
  pendingUploads?: string[];
  /** 已删除书籍的墓碑 id：防止离线/多端合并时被旧云端快照重新带回来 */
  deletedBookIds?: string[];
};

const DEFAULT_PREFS: ReaderPrefs = {
  fontSize: 18,
  lineSpacing: LINE_SPACING_DEFAULT,
  theme: 'paper',
  displayMode: 'day',
  inkMode: false,
  turn: 'slide',
  voice: DEFAULT_VOICE,
  ttsRate: 1,
  shelfStyle: 'auto',
};

function normalizePrefs(raw: Partial<ReaderPrefs> | null | undefined): ReaderPrefs {
  const p = raw || {};
  const rawTheme = ['paper', 'sepia', 'eye', 'ink', 'night'].includes(String(p.theme)) ? p.theme! : 'paper';
  const legacyInk = rawTheme === 'ink';
  // 旧数据迁移：theme==='ink'（或旧 inkMode）→ 全局墨水屏；theme==='night' → 全局深夜模式
  const legacyNight = rawTheme === 'night';
  const displayMode: ReaderPrefs['displayMode'] = ['day', 'night', 'ink'].includes(String(p.displayMode))
    ? (p.displayMode as ReaderPrefs['displayMode'])
    : legacyInk || p.inkMode === true
      ? 'ink'
      : legacyNight
        ? 'night'
        : 'day';
  return {
    fontSize: Math.min(24, Math.max(15, Number(p.fontSize) || 18)),
    lineSpacing: clampLineSpacing(Number(p.lineSpacing) || LINE_SPACING_DEFAULT),
    theme: legacyInk || legacyNight ? 'paper' : rawTheme,
    displayMode,
    inkMode: displayMode === 'ink',
    turn: ['slide', 'curl', 'cover', 'fade', 'none', 'scroll'].includes(String(p.turn)) ? p.turn! : 'slide',
    voice: normalizeVoice(p.voice),
    ttsRate: normalizeRate(p.ttsRate),
    shelfStyle: ['auto', 'classic', 'editorial'].includes(String(p.shelfStyle))
      ? (p.shelfStyle as ReaderPrefs['shelfStyle'])
      : 'auto',
  };
}

function parseJson<T>(raw: string | null): T | null {
  if (!raw) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

export type OfflineBookStatus = 'queued' | 'downloading' | 'done' | 'error';

export type OfflineBookState = {
  status: OfflineBookStatus;
  /** 0-100 */
  percent?: number;
  label?: string;
  loaded?: number;
  total?: number;
  /** 已落盘的正文大小（字节） */
  bytes?: number;
  error?: string;
  updatedAt?: number;
};

type StoreValue = {
  hydrated: boolean;
  authReady: boolean;
  authUser: AuthUser | null;
  authToken: string | null;
  login: (username: string, password: string) => Promise<AuthResult>;
  register: (username: string, password: string) => Promise<AuthResult>;
  logout: () => Promise<void>;
  tab: TabKey;
  setTab: (t: TabKey) => void;
  /** 听书 Tab 当前打开的在线小说 id（章节页）；null = 停留在听书馆书架 */
  listenNovelId: number | null;
  setListenNovelId: (id: number | null) => void;
  shelf: Book[];
  addToShelf: (b: Book) => boolean;
  addDownloadedBook: (b: Book, chapters: Chapter[]) => Promise<{ ok: boolean; error?: string }>;
  /** 把书架里已保存本机但云端缺失的正文，按 pendingUploads 队列补传到服务器 */
  flushPendingUploads: () => Promise<void>;
  inShelf: (id: string) => boolean;
  updateProgress: (id: string, progress: number, at?: string) => void;
  /** 修改书架上的书名；只更新展示元数据并同步云端，不改正文与进度 */
  renameBook: (id: string, title: string) => boolean;
  /** 删除书籍：从书架/文件夹/待补传队列移除，并删除本机正文；返回是否删到了书 */
  deleteBook: (id: string) => Promise<boolean>;
  folders: Folder[];
  createFolder: (name: string, password?: string) => string | null;
  setFolderPassword: (id: string, password: string) => boolean;
  removeFolderPassword: (id: string) => void;
  deleteFolder: (id: string) => void;
  addBooksToFolder: (folderId: string, bookIds: string[]) => void;
  removeBookFromFolder: (folderId: string, bookId: string) => void;
  prefs: ReaderPrefs;
  setPrefs: (p: Partial<ReaderPrefs>) => void;
  bridge: BridgeState;
  setBridgeBase: (base: string) => void;
  checkBridge: (silent?: boolean) => Promise<void>;
  syncStatus: SyncStatus;
  lastSyncedAt: number | null;
  syncNow: (silent?: boolean) => Promise<void>;
  readerId: string | null;
  openReader: (id: string) => void;
  closeReader: () => void;
  importing: boolean;
  importLocalBooks: () => Promise<void>;
  cacheShelfOffline: (options?: { bookIds?: string[] }) => Promise<{ total: number; downloaded: number; failed: number; error?: string }>;
  /** 书架离线下载的逐本状态：排队 / 下载中（含百分比）/ 已完成 / 失败 */
  offlineBookStates: Record<string, OfflineBookState>;
  /** 是否有离线下载任务正在后台运行 */
  offlineRunning: boolean;
  /** 各书籍正在进行的下载进度（阶段 + 字节百分比） */
  downloadProgress: Record<string, DownloadProgress>;
  downloadShelfBook: (book: Book) => Promise<{
    ok: boolean;
    error?: string;
    chapters?: Chapter[];
    readable?: boolean;
    cloudOk?: boolean;
    /** 正文已保存在本机，正在后台补传到云端 */
    cloudPending?: boolean;
    name?: string;
    file?: string;
    /** 原始文件字节，下载完成后可用于保存到设备 / iOS 系统分享 */
    bytes?: Uint8Array;
    mime?: string;
  }>;
  /** 书架单本导出到电脑 / 手机：优先原始文件，拿不到原始文件时用正文导出 TXT */
  exportShelfBookFile: (book: Book) => Promise<{
    ok: boolean;
    error?: string;
    name?: string;
    bytes?: Uint8Array;
    mime?: string;
    readable?: boolean;
    cloudPending?: boolean;
    converted?: boolean;
    note?: string;
    autoDownloaded?: boolean;
  }>;
  getBook: (id: string) => Book | null;
  toast: { msg: string; key: number } | null;
  showToast: (msg: string) => void;
};

const StoreContext = createContext<StoreValue | null>(null);

function sanitizeBooks(input: unknown): Book[] {
  if (!Array.isArray(input)) return [];
  return input.filter((b): b is Book => !!b && typeof b === 'object' && typeof (b as Book).id === 'string');
}

function sanitizeFolders(input: unknown): Folder[] {
  if (!Array.isArray(input)) return [];
  const out: Folder[] = [];
  for (const raw of input) {
    if (!raw || typeof raw !== 'object') continue;
    const f = raw as Partial<Folder>;
    if (typeof f.id !== 'string' || typeof f.name !== 'string') continue;
    const lock = normalizeFolderLock(f.lock);
    out.push({
      id: f.id,
      name: f.name.slice(0, 30),
      bookIds: Array.isArray(f.bookIds) ? f.bookIds.filter((x): x is string => typeof x === 'string') : [],
      createdAt: Number(f.createdAt) || Date.now(),
      ...(lock ? { lock } : {}),
    });
  }
  return out;
}

const DEMO_ID_PREFIX = 'demo:';

/** 内置演示样书不再进入用户书架；同时清掉文件夹里对样书的引用 */
function stripDemoBooks(input: unknown): Book[] {
  return sanitizeBooks(input).filter((b) => !b.id.startsWith(DEMO_ID_PREFIX));
}

function stripDemoFolders(input: unknown): Folder[] {
  return sanitizeFolders(input).map((f) => ({
    ...f,
    bookIds: f.bookIds.filter((id) => !id.startsWith(DEMO_ID_PREFIX)),
  }));
}

function hadDemoRefs(rawBooks: Book[], books: Book[], rawFolders: Folder[], folders: Folder[]): boolean {
  if (rawBooks.length !== books.length) return true;
  return rawFolders.some((f, i) => f.bookIds.length !== (folders[i]?.bookIds.length ?? 0));
}

/** 合并本地与云端书架：并集；同一本书的阅读进度按 progressAt 取较新的一份 */
function mergeBooks(local: Book[], remote: Book[]): Book[] {
  const remoteMap = new Map(remote.map((b) => [b.id, b]));
  const seen = new Set<string>();
  const out: Book[] = [];
  for (const lb of local) {
    seen.add(lb.id);
    const rb = remoteMap.get(lb.id);
    if (!rb) {
      out.push(lb);
      continue;
    }
    const localAt = Number(lb.progressAt) || 0;
    const remoteAt = Number(rb.progressAt) || 0;
    const useLocalProgress = localAt > remoteAt;
    out.push({
      ...rb,
      ...lb,
      // 已在云端且本地无阅读记录的字段，以云端为准；封面元信息保持本地缺省回退
      progress: useLocalProgress ? lb.progress ?? 0 : rb.progress ?? lb.progress ?? 0,
      at: useLocalProgress ? lb.at ?? '' : rb.at ?? lb.at ?? '',
      progressAt: useLocalProgress ? lb.progressAt : rb.progressAt,
    });
  }
  for (const rb of remote) {
    if (!seen.has(rb.id)) out.push(rb);
  }
  return out;
}

export function StoreProvider({ children }: { children: React.ReactNode }) {
  const [hydrated, setHydrated] = useState(false);
  const [authReady, setAuthReady] = useState(false);
  const [authUser, setAuthUser] = useState<AuthUser | null>(null);
  const [authToken, setAuthToken] = useState<string | null>(null);
  const [dataReadyUserId, setDataReadyUserId] = useState<string | null>(null);
  const [tab, setTab] = useState<TabKey>('shelf');
  const [listenNovelId, setListenNovelId] = useState<number | null>(null);
  const [shelf, setShelf] = useState<Book[]>([]);
  const [folders, setFolders] = useState<Folder[]>([]);
  const [prefs, setPrefsState] = useState<ReaderPrefs>(DEFAULT_PREFS);
  const [bridge, setBridge] = useState<BridgeState>({
    base: defaultBridgeBase(),
    ok: false,
    checking: false,
    msg: '未连接',
    version: '',
    loggedIn: null,
  });
  const [syncStatus, setSyncStatus] = useState<SyncStatus>('idle');
  const [lastSyncedAt, setLastSyncedAt] = useState<number | null>(null);
  const [readerId, setReaderId] = useState<string | null>(null);
  const [toast, setToast] = useState<{ msg: string; key: number } | null>(null);
  const [importing, setImporting] = useState(false);
  const [pendingUploads, setPendingUploads] = useState<string[]>([]);
  const [deletedBookIds, setDeletedBookIds] = useState<string[]>([]);
  const [downloadProgress, setDownloadProgress] = useState<Record<string, DownloadProgress>>({});
  const [offlineBookStates, setOfflineBookStates] = useState<Record<string, OfflineBookState>>({});
  const [offlineRunning, setOfflineRunning] = useState(false);

  const baseRef = useRef(bridge.base);
  baseRef.current = bridge.base;
  const shelfRef = useRef(shelf);
  shelfRef.current = shelf;
  const lastSyncedAtRef = useRef<number | null>(lastSyncedAt);
  lastSyncedAtRef.current = lastSyncedAt;
  const foldersRef = useRef(folders);
  foldersRef.current = folders;
  const pendingUploadsRef = useRef<Set<string>>(new Set());
  const deletedBookIdsRef = useRef<string[]>([]);
  const pendingNotifyRef = useRef<Set<string>>(new Set());
  const pendingRetryAtRef = useRef<Record<string, number>>({});
  const uploadFlushRef = useRef(false);
  const reconciledUserIdRef = useRef<string>('');
  const reconcileBusyRef = useRef(false);
  const authTokenRef = useRef<string | null>(null);
  const authUserRef = useRef<AuthUser | null>(null);
  const legacyClaimedRef = useRef(false);
  const checkingRef = useRef(false);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const syncingRef = useRef(false);
  const syncDirtyRef = useRef(false);
  const pushTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const offlineRunRef = useRef<Promise<{ total: number; downloaded: number; failed: number; error?: string }> | null>(null);

  const rememberDeletedBook = useCallback((id: string) => {
    const next = Array.from(new Set([...deletedBookIdsRef.current, id])).slice(-2000);
    deletedBookIdsRef.current = next;
    setDeletedBookIds(next);
  }, []);

  const forgetDeletedBook = useCallback((id: string) => {
    if (!deletedBookIdsRef.current.includes(id)) return;
    const next = deletedBookIdsRef.current.filter((x) => x !== id);
    deletedBookIdsRef.current = next;
    setDeletedBookIds(next);
  }, []);

  const showToast = useCallback((msg: string) => {
    setToast({ msg, key: Date.now() });
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 2400);
  }, []);

  const clearSession = useCallback(() => {
    if (pushTimer.current) {
      clearTimeout(pushTimer.current);
      pushTimer.current = null;
    }
    authTokenRef.current = null;
    authUserRef.current = null;
    setAuthToken(null);
    setAuthUser(null);
    setDataReadyUserId(null);
    setTab('shelf');
    setListenNovelId(null);
    setReaderId(null);
    setShelf([]);
    shelfRef.current = [];
    setFolders([]);
    foldersRef.current = [];
    pendingUploadsRef.current = new Set();
    pendingNotifyRef.current = new Set();
    pendingRetryAtRef.current = {};
    setPendingUploads([]);
    deletedBookIdsRef.current = [];
    setDeletedBookIds([]);
    reconciledUserIdRef.current = '';
    reconcileBusyRef.current = false;
    syncDirtyRef.current = false;
    setLastSyncedAt(null);
    setSyncStatus('idle');
    setOfflineBookStates({});
    setOfflineRunning(false);
    AsyncStorage.removeItem(AUTH_KEY).catch(() => {});
  }, []);

  const handleUnauthorized = useCallback(() => {
    if (!authTokenRef.current) return;
    clearSession();
    showToast('登录已过期，请重新登录');
  }, [clearSession, showToast]);

  /** 读取某个账号在本机的书架/文件夹数据；首次登录时迁移升级前的本地数据 */
  const loadUserData = useCallback(async (uid: string) => {
    let dp = parseJson<Partial<DataPersisted>>(await AsyncStorage.getItem(DATA_KEY_PREFIX + uid).catch(() => null));
    if (!dp && !legacyClaimedRef.current) {
      const legacy = parseJson<Partial<Persisted>>(await AsyncStorage.getItem(STORAGE_KEY).catch(() => null));
      if (legacy && (Array.isArray(legacy.shelf) || Array.isArray(legacy.folders))) {
        dp = {
          shelf: sanitizeBooks(legacy.shelf),
          folders: sanitizeFolders(legacy.folders),
          syncDirty: legacy.syncDirty,
          lastSyncedAt: legacy.lastSyncedAt ?? null,
        };
        legacyClaimedRef.current = true;
        await AsyncStorage.removeItem(STORAGE_KEY).catch(() => {});
      }
    }
    const rawBooks = dp && Array.isArray(dp.shelf) ? sanitizeBooks(dp.shelf) : [];
    const rawFolders = dp && Array.isArray(dp.folders) ? sanitizeFolders(dp.folders) : [];
    const books = stripDemoBooks(rawBooks);
    const fs = stripDemoFolders(rawFolders);
    const removedDemo = hadDemoRefs(rawBooks, books, rawFolders, fs);
    const dirty = (dp ? !!dp.syncDirty : false) || removedDemo;
    const syncedAt = dp && typeof dp.lastSyncedAt === 'number' && dp.lastSyncedAt > 0 ? dp.lastSyncedAt : null;
    const storedPending =
      dp && Array.isArray(dp.pendingUploads)
        ? dp.pendingUploads.filter((id): id is string => typeof id === 'string' && !id.startsWith('demo:'))
        : [];
    const pendingSet = new Set(storedPending);
    pendingUploadsRef.current = pendingSet;
    pendingNotifyRef.current = new Set();
    pendingRetryAtRef.current = {};
    setPendingUploads(Array.from(pendingSet));
    const storedDeleted =
      dp && Array.isArray(dp.deletedBookIds)
        ? Array.from(new Set(dp.deletedBookIds.filter((id): id is string => typeof id === 'string' && !!id && !id.startsWith('demo:'))))
        : [];
    deletedBookIdsRef.current = storedDeleted;
    setDeletedBookIds(storedDeleted);
    shelfRef.current = books;
    foldersRef.current = fs;
    syncDirtyRef.current = dirty;
    setShelf(books);
    setFolders(fs);
    setLastSyncedAt(syncedAt);
    setDataReadyUserId(uid);
  }, []);

  const runPush = useCallback(async (): Promise<boolean> => {
    if (syncingRef.current) return false;
    const token = authTokenRef.current;
    if (!token) return false;
    syncingRef.current = true;
    setSyncStatus('syncing');
    try {
      const res = await pushSync(baseRef.current, shelfRef.current, foldersRef.current, token, deletedBookIdsRef.current);
      if (authTokenRef.current !== token) return false;
      if (!res.ok) {
        if (res.status === 401) handleUnauthorized();
        setSyncStatus('offline');
        return false;
      }
      syncDirtyRef.current = false;
      setLastSyncedAt(res.updatedAt || Date.now());
      setSyncStatus('synced');
      return true;
    } finally {
      syncingRef.current = false;
    }
  }, [handleUnauthorized]);

  const schedulePush = useCallback(() => {
    syncDirtyRef.current = true;
    if (!authTokenRef.current) return;
    if (pushTimer.current) clearTimeout(pushTimer.current);
    pushTimer.current = setTimeout(() => {
      pushTimer.current = null;
      void runPush();
    }, 900);
  }, [runPush]);

  const markDirty = useCallback(() => {
    schedulePush();
  }, [schedulePush]);

  /**
   * 补传「已下载到本机、云端还没有正文」的书籍。
   * 不阻塞阅读：下载保存后立刻进入阅读，这里在后台把正文同步到服务器；刷新/断网后自动续传。
   */
  const flushPendingUploads = useCallback(async () => {
    if (uploadFlushRef.current) return;
    const token = authTokenRef.current;
    if (!token || !baseRef.current.trim()) return;
    if (!pendingUploadsRef.current.size) return;
    uploadFlushRef.current = true;
    try {
      const ids = Array.from(pendingUploadsRef.current);
      for (const id of ids) {
        if (authTokenRef.current !== token) return;
        if (!pendingUploadsRef.current.has(id)) continue;
        const retryAt = pendingRetryAtRef.current[id] || 0;
        if (Date.now() < retryAt) continue;
        const book = shelfRef.current.find((b) => b.id === id);
        const chapters = await loadBookContent(id);
        const wasNotify = pendingNotifyRef.current.has(id);
        pendingNotifyRef.current.delete(id);
        if (!book || !chapters || !chapters.length) {
          const next = new Set(pendingUploadsRef.current);
          next.delete(id);
          pendingUploadsRef.current = next;
          setPendingUploads(Array.from(next));
          continue;
        }
        const ok = await uploadBookContent(baseRef.current, book, chapters, authTokenRef.current || undefined);
        if (authTokenRef.current !== token) return;
        if (ok) {
          delete pendingRetryAtRef.current[id];
          const next = new Set(pendingUploadsRef.current);
          next.delete(id);
          pendingUploadsRef.current = next;
          setPendingUploads(Array.from(next));
          if (wasNotify) showToast(`《${book.title}》已同步到云端`);
        } else {
          pendingRetryAtRef.current[id] = Date.now() + 30000;
          if (wasNotify) showToast('已保存到本机，云端同步稍后自动重试');
        }
      }
    } finally {
      uploadFlushRef.current = false;
    }
  }, [showToast]);

  const queueBookUpload = useCallback(
    (id: string) => {
      const next = new Set(pendingUploadsRef.current);
      next.add(id);
      pendingUploadsRef.current = next;
      setPendingUploads(Array.from(next));
      pendingNotifyRef.current.add(id);
      delete pendingRetryAtRef.current[id];
      const uid = authUserRef.current?.id;
      if (uid) {
        // 立即落盘队列，避免用户刚点完下载就刷新时丢掉补传任务
        const data: DataPersisted = {
          shelf: shelfRef.current,
          folders: foldersRef.current,
          syncDirty: syncDirtyRef.current,
          lastSyncedAt: lastSyncedAtRef.current,
          pendingUploads: Array.from(next),
          deletedBookIds: deletedBookIdsRef.current,
        };
        AsyncStorage.setItem(DATA_KEY_PREFIX + uid, JSON.stringify(data)).catch(() => {});
      }
      void flushPendingUploads();
    },
    [flushPendingUploads]
  );

  /**
   * 自愈：书架上已有本机正文、云端却没正文的书（例如旧版本上传中断遗留），自动排入补传队列。
   * 每个账号每次会话只核对一次；网络异常时不标记完成，等下次同步重试。
   */
  const reconcileLocalUploads = useCallback(async () => {
    const uid = authUserRef.current?.id;
    const token = authTokenRef.current;
    if (!uid || !token || !baseRef.current.trim()) return;
    if (reconciledUserIdRef.current === uid || reconcileBusyRef.current) return;
    reconcileBusyRef.current = true;
    try {
      const candidates = shelfRef.current.filter(
        (b) => !b.id.startsWith('demo:') && !pendingUploadsRef.current.has(b.id)
      );
      for (const b of candidates) {
        if (authUserRef.current?.id !== uid) return;
        let localOk = false;
        try {
          localOk = await hasBookContent(b.id);
        } catch {
          localOk = false;
        }
        if (!localOk) continue;
        const exists = await bookContentExists(baseRef.current, b.id, authTokenRef.current || undefined);
        if (exists === null) return;
        if (!exists) queueBookUpload(b.id);
      }
      if (authUserRef.current?.id === uid) reconciledUserIdRef.current = uid;
    } finally {
      reconcileBusyRef.current = false;
    }
  }, [queueBookUpload]);

  const establishSession = useCallback(
    async (token: string, user: AuthUser) => {
      await AsyncStorage.setItem(AUTH_KEY, JSON.stringify({ token, user })).catch(() => {});
      authTokenRef.current = token;
      authUserRef.current = user;
      await loadUserData(user.id);
      setTab('shelf');
      setListenNovelId(null);
      setAuthToken(token);
      setAuthUser(user);
      setSyncStatus('idle');
    },
    [loadUserData]
  );

  const login = useCallback(
    async (username: string, password: string): Promise<AuthResult> => {
      const res = await loginAccount(baseRef.current, username, password);
      if (!res.ok || !res.token || !res.user) return res;
      await establishSession(res.token, res.user);
      return res;
    },
    [establishSession]
  );

  const register = useCallback(
    async (username: string, password: string): Promise<AuthResult> => {
      const res = await registerAccount(baseRef.current, username, password);
      if (!res.ok || !res.token || !res.user) return res;
      await establishSession(res.token, res.user);
      return res;
    },
    [establishSession]
  );

  const logout = useCallback(async () => {
    const token = authTokenRef.current;
    const base = baseRef.current;
    if (token) {
      try {
        await logoutAccount(base, token);
      } catch {
        // 网络失败也允许本机退出
      }
    }
    clearSession();
    showToast('已退出登录');
  }, [clearSession, showToast]);

  /* ---------- 持久化：读取（设置 + 登录态 + 当前账号数据） ---------- */
  useEffect(() => {
    (async () => {
      try {
        const [authRaw, settingsRaw, legacyRaw] = await Promise.all([
          AsyncStorage.getItem(AUTH_KEY).catch(() => null),
          AsyncStorage.getItem(SETTINGS_KEY).catch(() => null),
          AsyncStorage.getItem(STORAGE_KEY).catch(() => null),
        ]);
        const settings = parseJson<Partial<SettingsPersisted>>(settingsRaw);
        const legacy = parseJson<Partial<Persisted>>(legacyRaw);
        if (settings?.legacyMigrated) legacyClaimedRef.current = true;
        const prefsSrc = settings?.prefs || legacy?.prefs;
        if (prefsSrc) {
          // 旧版本会把默认行间距 2.0 一并持久化；升级后把未改过的旧默认值迁移到 1.6，避免老用户看不到新默认值
          const needSpacingMigration =
            (settings?.prefsRev ?? 0) < PREFS_REV && Number(prefsSrc.lineSpacing) === 2;
          setPrefsState(
            normalizePrefs(needSpacingMigration ? { ...prefsSrc, lineSpacing: LINE_SPACING_DEFAULT } : prefsSrc)
          );
        }
        const persistedBase =
          typeof settings?.base === 'string' && settings.base.trim()
            ? settings.base.trim()
            : legacy && typeof legacy.base === 'string' && legacy.base.trim()
              ? legacy.base.trim()
              : '';
        // Web / 桌面壳始终使用当前页面同源：桌面壳内置服务会把 /api/auth、/api/sync 转发到云端，
        // 旧的本地设置（如 http://127.0.0.1:7788）会把网页端带到本机开发桥接的独立账号库里。
        const canonicalWebBase =
          Platform.OS === 'web' && typeof location !== 'undefined' && /^https?:/.test(location.protocol)
            ? defaultBridgeBase()
            : '';
        const baseSrc = canonicalWebBase || persistedBase;
        if (baseSrc) {
          baseRef.current = baseSrc;
          setBridge((b) => ({ ...b, base: baseSrc }));
        }
        const auth = parseJson<{ token?: string; user?: AuthUser }>(authRaw);
        if (auth?.token && auth?.user && typeof auth.user.id === 'string' && typeof auth.user.username === 'string') {
          authTokenRef.current = auth.token;
          authUserRef.current = auth.user;
          await loadUserData(auth.user.id);
          setAuthToken(auth.token);
          setAuthUser(auth.user);
        }
      } catch {
        // 本地数据损坏时使用默认值
      } finally {
        setHydrated(true);
        setAuthReady(true);
      }
    })();
  }, [loadUserData]);

  /* ---------- 持久化：写入（设置全局保存，书架/文件夹按账号隔离） ---------- */
  useEffect(() => {
    if (!hydrated) return;
    const t = setTimeout(() => {
      const data: SettingsPersisted = {
        prefs,
        base: bridge.base,
        legacyMigrated: legacyClaimedRef.current,
        prefsRev: PREFS_REV,
      };
      AsyncStorage.setItem(SETTINGS_KEY, JSON.stringify(data)).catch(() => {});
    }, 300);
    return () => clearTimeout(t);
  }, [hydrated, prefs, bridge.base]);

  useEffect(() => {
    if (!hydrated || !authUser || dataReadyUserId !== authUser.id) return;
    const uid = authUser.id;
    const t = setTimeout(() => {
      const data: DataPersisted = {
        shelf,
        folders,
        syncDirty: syncDirtyRef.current,
        lastSyncedAt,
        pendingUploads,
        deletedBookIds,
      };
      AsyncStorage.setItem(DATA_KEY_PREFIX + uid, JSON.stringify(data)).catch(() => {});
    }, 300);
    return () => clearTimeout(t);
  }, [hydrated, authUser, dataReadyUserId, shelf, folders, lastSyncedAt, pendingUploads, deletedBookIds]);

  /* ---------- 云端同步 ---------- */
  const syncNow = useCallback(
    async (silent = false) => {
      if (!hydrated) return;
      const token = authTokenRef.current;
      if (!token) return;
      if (syncingRef.current) return;
      syncingRef.current = true;
      if (!silent) setSyncStatus('syncing');
      try {
        const remote = await pullSync(baseRef.current, token);
        if (authTokenRef.current !== token) return;
        if (!remote.ok) {
          if (remote.status === 401) {
            handleUnauthorized();
            return;
          }
          setSyncStatus('offline');
          if (!silent) showToast(`同步失败：${remote.error || '无法连接服务器'}`);
          return;
        }

        const snap = remote.snapshot;
        if (!snap) {
          // 云端还没有数据：首次把本机书架传上去
          syncingRef.current = false;
          const ok = await runPush();
          if (!ok) setSyncStatus('offline');
          else if (!silent) showToast('已同步到云端');
          return;
        }

        const rawRemoteBooks = sanitizeBooks(snap.books);
        const rawRemoteFolders = sanitizeFolders(snap.folders);
        const remoteDeleted = Array.isArray(snap.deletedBookIds)
          ? snap.deletedBookIds.filter((id): id is string => typeof id === 'string' && !!id)
          : [];
        const allDeleted = Array.from(new Set([...deletedBookIdsRef.current, ...remoteDeleted])).slice(-2000);
        deletedBookIdsRef.current = allDeleted;
        setDeletedBookIds(allDeleted);
        const remoteBooks = stripDemoBooks(rawRemoteBooks).filter((b) => !allDeleted.includes(b.id));
        const remoteFolders = stripDemoFolders(rawRemoteFolders);
        const remoteHadDemo = hadDemoRefs(rawRemoteBooks, remoteBooks, rawRemoteFolders, remoteFolders);

        if (!syncDirtyRef.current) {
          // 本机没有未上传的改动：直接采用云端快照
          if (authTokenRef.current !== token) return;
          shelfRef.current = remoteBooks;
          foldersRef.current = remoteFolders;
          setShelf(remoteBooks);
          setFolders(remoteFolders);
          setLastSyncedAt(remote.updatedAt || Date.now());
          setSyncStatus('synced');
          if (remoteHadDemo) {
            // 云端旧数据里还带着内置样书：顺手回写一次干净的书架
            syncDirtyRef.current = true;
            syncingRef.current = false;
            const ok = await runPush();
            if (!ok) setSyncStatus('offline');
            else if (!silent) showToast('已从云端更新');
            return;
          }
          if (!silent) showToast('已从云端更新');
          return;
        }

        // 本机有离线改动：合并书架（按 id 取并集，进度取较新），文件夹以本机为准（支持删除）
        const mergedBooks = mergeBooks(shelfRef.current, remoteBooks).filter((b) => !allDeleted.includes(b.id));
        const mergedFolders = stripDemoFolders(foldersRef.current);
        shelfRef.current = mergedBooks;
        foldersRef.current = mergedFolders;
        setShelf(mergedBooks);
        setFolders(mergedFolders);
        syncingRef.current = false;
        const ok = await runPush();
        if (!ok) setSyncStatus('offline');
        else if (!silent) showToast('已同步到云端');
      } finally {
        syncingRef.current = false;
      }
    },
    [hydrated, runPush, showToast, handleUnauthorized]
  );

  /* ---------- 书源连接 ---------- */
  const checkBridge = useCallback(
    async (silent = false) => {
      if (checkingRef.current) return;
      checkingRef.current = true;
      const base = baseRef.current;
      setBridge((b) => ({ ...b, checking: true }));
      const h = await health(base);
      if (h.ok) {
        setBridge((b) => ({
          ...b,
          ok: true,
          checking: false,
          version: h.version || 'zlib',
          msg: `已连接 · ${h.version || 'zlib'}`,
        }));
        // 账号状态单独查，不阻塞连接结果
        const p = await profile(base);
        if (baseRef.current === base) {
          setBridge((b) => ({
            ...b,
            loggedIn: p.ok ? p.logged_in !== false : null,
            msg: p.ok && p.logged_in === false ? '已连接 · 需要登录' : `已连接 · ${h.version || 'zlib'}`,
          }));
          if (!silent) {
            if (p.ok && p.logged_in === false) showToast('桥接已连接，但 zlib 还没登录');
            else showToast('书源已连接');
          }
        }
      } else {
        setBridge((b) => ({
          ...b,
          ok: false,
          checking: false,
          loggedIn: null,
          version: '',
          msg: h.error || '无法连接桥接',
        }));
        setSyncStatus('offline');
        if (!silent) showToast(h.error || '无法连接桥接');
      }
      checkingRef.current = false;
    },
    [showToast]
  );

  useEffect(() => {
    if (hydrated && authToken) checkBridge(true);
  }, [hydrated, authToken, checkBridge]);

  /* 书源地址自动纠正：开发时页面跑在 Metro 上（/api 不在页面里），登录会拿到非 JSON；
     启动时探测候选地址（页面同源 / 本机桥接 127.0.0.1:7788），能连通就自动切过去。 */
  useEffect(() => {
    if (!hydrated) return;
    let alive = true;
    void (async () => {
      const cur = baseRef.current.trim();
      if (!cur) return;
      const h = await health(cur);
      if (!alive || h.ok) return;
      for (const cand of bridgeBaseCandidates(cur)) {
        if (cand === cur) continue;
        const r = await health(cand);
        if (!alive) return;
        if (r.ok) {
          baseRef.current = cand;
          setBridge((b) => ({ ...b, base: cand }));
          showToast(`书源地址已自动切换到 ${cand}`);
          return;
        }
      }
    })();
    return () => {
      alive = false;
    };
  }, [hydrated, showToast]);

  useEffect(() => {
    if (!hydrated || !authToken || bridge.ok) return;
    const t = setInterval(() => checkBridge(true), 20000);
    return () => clearInterval(t);
  }, [hydrated, authToken, bridge.ok, checkBridge]);

  /* 已下载到本机但云端尚未收到正文的队列：启动 / 断开恢复 / 定期自动补传 */
  useEffect(() => {
    if (!hydrated || !authToken || !authUser || !bridge.ok || dataReadyUserId !== authUser.id) return;
    if (pendingUploads.length) void flushPendingUploads();
  }, [hydrated, authToken, authUser, bridge.ok, dataReadyUserId, pendingUploads.length, flushPendingUploads]);

  /* 书源可用且已登录时：启动拉取一次，并每 15 秒同步一次；手机切回前台时也刷新 */
  useEffect(() => {
    if (!hydrated || !authToken || !authUser || !bridge.ok || dataReadyUserId !== authUser.id) return;
    const flush = () => {
      if (pendingUploadsRef.current.size) void flushPendingUploads();
      else void reconcileLocalUploads();
    };
    const tick = () => {
      if (pushTimer.current) return;
      void syncNow(true);
      flush();
    };
    void syncNow(true);
    flush();
    const t = setInterval(tick, 15000);
    const onVisible = () => {
      try {
        if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
          void syncNow(true);
          flush();
        }
      } catch {
        // 忽略
      }
    };
    if (Platform.OS === 'web' && typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVisible);
    }
    return () => {
      clearInterval(t);
      if (Platform.OS === 'web' && typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisible);
      }
    };
  }, [hydrated, authToken, authUser, bridge.ok, dataReadyUserId, syncNow, flushPendingUploads, reconcileLocalUploads]);

  const setBridgeBase = useCallback((base: string) => {
    setBridge((b) => ({ ...b, base }));
  }, []);

  /* ---------- 书架 ---------- */
  const getBook = useCallback(
    (id: string) => {
      return (
        shelf.find((b) => b.id === id) ||
        DEMO_RESULTS.find((b) => b.id === id) ||
        DEMO_BOOKS.find((b) => b.id === id) ||
        null
      );
    },
    [shelf]
  );

  const inShelf = useCallback((id: string) => shelf.some((b) => b.id === id), [shelf]);

  const addToShelf = useCallback(
    (b: Book) => {
      if (shelfRef.current.some((x) => x.id === b.id)) return false;
      forgetDeletedBook(b.id);
      const next = [{ ...b, progress: b.progress ?? 0, at: b.at ?? '', progressAt: b.progressAt ?? 0 }, ...shelfRef.current];
      shelfRef.current = next;
      setShelf(next);
      markDirty();
      return true;
    },
    [markDirty, forgetDeletedBook]
  );

  const addDownloadedBook = useCallback(
    async (book: Book, chapters: Chapter[]) => {
      try {
        await saveBookContent(book.id, chapters);
      } catch (e) {
        return { ok: false, error: e instanceof Error ? e.message : '正文保存失败' };
      }
      const existing = shelfRef.current.find((b) => b.id === book.id);
      const merged: Book = existing
        ? {
            ...existing,
            ...book,
            // 已有书名（含用户手动改名）优先，避免下载解析出的元数据把书名改坏
            title: pickBookTitle(existing.title, book.title),
            progress: existing.progress ?? 0,
            at: existing.at ?? '',
            progressAt: existing.progressAt ?? 0,
          }
        : { ...book, title: pickBookTitle(book.title), progress: book.progress ?? 0, at: book.at ?? '', progressAt: Date.now() };
      const next = [merged, ...shelfRef.current.filter((b) => b.id !== book.id)];
      forgetDeletedBook(book.id);
      shelfRef.current = next;
      setShelf(next);
      markDirty();
      // 阅读不被云端上传阻塞：内容已落本机，云端同步交给补传队列在后台完成
      queueBookUpload(merged.id);
      return { ok: true };
    },
    [markDirty, queueBookUpload, forgetDeletedBook]
  );

  /**
   * 从书架 / 详情下载单本书到本机：
   * - zlib 书籍：走桥接下载、解析正文、写入本机并更新书架 + 同步云端；
   * - local 书籍（换设备尚未缓存正文）：从云端按账号拉取正文写入本机。
   */
  const setBookDownloadProgress = useCallback((id: string, next: DownloadProgress | null) => {
    setDownloadProgress((prev) => {
      if (!next) {
        if (!(id in prev)) return prev;
        const copy = { ...prev };
        delete copy[id];
        return copy;
      }
      const cur = prev[id];
      if (
        cur &&
        cur.stage === next.stage &&
        cur.loaded === next.loaded &&
        cur.total === next.total &&
        cur.percent === next.percent &&
        cur.label === next.label
      ) {
        return prev;
      }
      return { ...prev, [id]: next };
    });
  }, []);

  /**
   * 从书架 / 详情下载单本书到本机：
   * - zlib 书籍：走桥接下载、解析正文、写入本机并更新书架 + 同步云端；
   * - local 书籍（换设备尚未缓存正文）：从云端按账号拉取正文写入本机。
   * 过程中通过 downloadProgress 暴露阶段与字节进度，供按钮 / 进度条展示。
   */
  const downloadShelfBook = useCallback(
    async (book: Book) => {
      const report = (p: DownloadProgress | null) => setBookDownloadProgress(book.id, p);
      try {
        if (book.id.startsWith('demo:')) {
          return { ok: false, error: '内置样书已下线，请连接书源搜索真实书籍' };
        }
        const base = baseRef.current.trim().replace(/\/+$/, '');
        if (book.id.startsWith('local:') || book.source === 'local') {
          if (!base) return { ok: false, error: '当前未连接书源，无法下载正文' };
          report({ stage: 'request', label: '正在从云端读取正文…', percent: 6 });
          const remote = await fetchBookContent(base, book.id, authTokenRef.current || undefined);
          if (!remote || !remote.length) {
            return { ok: false, error: '云端暂无这本书的正文（先在导入它的设备打开一次再试）' };
          }
          report({ stage: 'saving' });
          try {
            await saveBookContent(book.id, remote);
          } catch (e) {
            return { ok: false, error: e instanceof Error ? e.message : '本机存储写入失败' };
          }
          if (shelfRef.current.some((b) => b.id === book.id && b.source !== 'local')) {
            const next = shelfRef.current.map((b) => (b.id === book.id ? { ...b, source: 'local' as const } : b));
            shelfRef.current = next;
            setShelf(next);
            markDirty();
          }
          return { ok: true, chapters: remote, readable: true, cloudOk: true, name: book.title };
        }
        if (!bridge.ok) return { ok: false, error: '书源未连接，请稍后重试或重新连接书源' };
        report({ stage: 'request' });
        const prepared = await prepareZlibBookDownload(book, base, (p) => report(p), authTokenRef.current || undefined);
        if (!prepared.ok || !prepared.book) return { ok: false, error: prepared.error || '下载失败' };
        const preparedBook = prepared.book;
        report({ stage: 'saving' });
        // iOS 浏览器会拦截/悄悄放到下载项，改为在完成面板里由用户点「保存到“文件”」走系统分享面板，避免双份文件
        if (webSavePlatform() !== 'ios') {
          triggerWebFileDownload(base, prepared.file, prepared.name || book.title);
        }
        if (prepared.chapters && prepared.chapters.length) {
          const added = await addDownloadedBook(preparedBook, prepared.chapters);
          if (!added.ok) return { ok: false, error: added.error || '正文保存失败' };
          return {
            ok: true,
            chapters: prepared.chapters,
            readable: true,
            cloudPending: true,
            name: prepared.name,
            file: prepared.file,
            bytes: prepared.bytes,
            mime: prepared.mime,
          };
        }
        // 下载成功但格式暂不能解析正文：仍保留在书架，供用户看到已下载文件
        const existing = shelfRef.current.find((b) => b.id === book.id);
        const next = existing
          ? shelfRef.current.map((b) =>
              b.id === book.id
                ? {
                    ...b,
                    ...preparedBook,
                    title: pickBookTitle(b.title, preparedBook.title),
                    progress: b.progress ?? 0,
                    at: b.at ?? '',
                    progressAt: b.progressAt ?? 0,
                  }
                : b
            )
          : [{ ...preparedBook, title: pickBookTitle(preparedBook.title, book.title) }, ...shelfRef.current];
        shelfRef.current = next;
        setShelf(next);
        markDirty();
        return {
          ok: true,
          readable: false,
          name: prepared.name,
          file: prepared.file,
          cloudOk: true,
          bytes: prepared.bytes,
          mime: prepared.mime,
        };
      } finally {
        report(null);
      }
    },
    [addDownloadedBook, markDirty, bridge.ok, setBookDownloadProgress]
  );

  /**
   * 书架单本导出到电脑 / 手机：
   * - 已缓存或可从书源获取：优先导出原始文件（保留原格式）；书源不可用时用本机正文导出 TXT 兜底；
   * - 本机导入的书：云端 / 本机没有保留原始二进制，按章节导出 TXT；
   * - Web 非 iOS 自动触发浏览器下载，iOS 返回 bytes 交给保存面板走系统「存储到文件」。
   */
  const exportShelfBookFile = useCallback(
    async (book: Book) => {
      const report = (p: DownloadProgress | null) => setBookDownloadProgress(book.id, p);
      const base = baseRef.current.trim().replace(/\/+$/, '');
      const auth = authTokenRef.current || undefined;
      const isLocal = book.id.startsWith('local:') || book.source === 'local';

      const exportTxt = async (chapters: Chapter[], note?: string) => {
        const bytes = chaptersToTxtBytes(chapters, book.title);
        const name = `${safeFileName(book.title)}.txt`;
        report({ stage: 'saving' });
        let autoDownloaded = false;
        if (Platform.OS === 'web' && webSavePlatform() !== 'ios') {
          const r = await saveOriginalFile(name, bytes);
          if (!r.ok && !r.canceled) return { ok: false, error: r.error || '保存失败' };
          autoDownloaded = r.ok;
        }
        return {
          ok: true,
          name,
          bytes,
          mime: mimeForFileName(name),
          readable: true,
          converted: true,
          note,
          autoDownloaded,
        };
      };

      const readChapters = async (): Promise<Chapter[] | null> => {
        const local = await loadBookContent(book.id);
        if (local && local.length) return local;
        if (!base) return null;
        const remote = await fetchBookContent(base, book.id, auth);
        if (remote && remote.length) {
          try {
            await saveBookContent(book.id, remote);
          } catch {
            // 导出仍可继续，只是下次还需要重新拉取
          }
          return remote;
        }
        return null;
      };

      try {
        if (book.id.startsWith('demo:')) {
          return { ok: false, error: '内置样书已下线，请连接书源搜索真实书籍' };
        }

        if (isLocal) {
          report({ stage: 'request', label: '正在准备书籍文件…', percent: 10 });
          const chapters = await readChapters();
          if (!chapters) {
            return { ok: false, error: base ? '云端暂无这本书的正文，暂时无法导出' : '当前未连接书源，且本机没有这本书的正文' };
          }
          const isTxt = /^txt$/i.test(book.ext || '') || /\.txt$/i.test(book.title || '');
          const note = isTxt
            ? '已按本机正文生成 TXT 文件，保留全部章节与段落。'
            : `原始 ${book.ext || '文件'} 未保存在本机，已将正文导出为 TXT 文件。`;
          return await exportTxt(chapters, note);
        }

        const localCached = await hasBookContent(book.id);
        if (!localCached) {
          // 首次下载：沿用完整下载流程（存正文、同步云端，非 iOS 浏览器同时触发原始文件下载）
          const res = await downloadShelfBook(book);
          if (!res.ok) return res;
          return {
            ...res,
            converted: false,
            autoDownloaded: Platform.OS === 'web' && webSavePlatform() !== 'ios',
          };
        }

        // 已缓存：直接从书源取原始文件，不重复解析整本
        let sourceError = '';
        if (base) {
          report({ stage: 'request', label: '正在获取原始文件…', percent: 12 });
          const res = await downloadBook(base, book.id);
          if (res.ok && res.file) {
            const name = resolveBookDownloadName(book, res);
            const fileUrl = `${base}${res.file}`;
            if (Platform.OS === 'web') {
              if (webSavePlatform() === 'ios') {
                try {
                  const resp = await fetch(fileUrl);
                  if (resp.ok) {
                    report({ stage: 'downloading', loaded: 0, total: Number(res.size) || 0, percent: 20 });
                    const bytes = new Uint8Array(await resp.arrayBuffer());
                    report({ stage: 'saving' });
                    return { ok: true, name, bytes, mime: mimeForFileName(name), readable: true, autoDownloaded: false };
                  }
                  sourceError = '原始文件读取失败';
                } catch {
                  sourceError = '原始文件读取失败';
                }
              } else {
                triggerWebFileDownload(base, res.file, name);
                return { ok: true, name, mime: mimeForFileName(name), readable: true, autoDownloaded: true };
              }
            } else {
              try {
                const resp = await fetch(fileUrl);
                if (resp.ok) {
                  const bytes = new Uint8Array(await resp.arrayBuffer());
                  return { ok: true, name, bytes, mime: mimeForFileName(name), readable: true, autoDownloaded: false };
                }
                sourceError = '原始文件读取失败';
              } catch {
                sourceError = '原始文件读取失败';
              }
            }
          } else {
            sourceError = res.error || '原始文件下载失败';
          }
        } else {
          sourceError = '当前未连接书源';
        }

        // 书源拿不到原始文件：用本机缓存正文导出 TXT，保证随时能下载一份
        report({ stage: 'request', label: '正在导出本机正文为 TXT…', percent: 35 });
        const chapters = await readChapters();
        if (!chapters) return { ok: false, error: sourceError || '下载失败' };
        const note = `${sourceError ? `${sourceError}，` : ''}已将本机正文导出为 TXT 文件。`;
        return await exportTxt(chapters, note);
      } catch (e) {
        return { ok: false, error: e instanceof Error ? e.message : '下载失败' };
      } finally {
        report(null);
      }
    },
    [downloadShelfBook, setBookDownloadProgress]
  );

  const updateProgress = useCallback(
    (id: string, progress: number, at?: string) => {
      const now = Date.now();
      const next = shelfRef.current.map((b) =>
        b.id === id
          ? {
              ...b,
              progress: Math.max(0, Math.min(100, Math.round(progress))),
              at: at !== undefined ? at : b.at,
              progressAt: now,
            }
          : b
      );
      shelfRef.current = next;
      setShelf(next);
      markDirty();
    },
    [markDirty]
  );

  const renameBook = useCallback(
    (id: string, rawTitle: string) => {
      const title = cleanUserBookTitle(rawTitle);
      if (!title) return false;
      const current = shelfRef.current.find((b) => b.id === id);
      if (!current) return false;
      if (current.title === title) return true;
      const next = shelfRef.current.map((b) => (b.id === id ? { ...b, title } : b));
      shelfRef.current = next;
      setShelf(next);
      markDirty();
      return true;
    },
    [markDirty]
  );

  const deleteBook = useCallback(
    async (id: string) => {
      if (!id) return false;
      const current = shelfRef.current.find((b) => b.id === id);
      if (!current) return false;
      const next = shelfRef.current.filter((b) => b.id !== id);
      shelfRef.current = next;
      setShelf(next);
      const nextFolders = foldersRef.current.map((f) =>
        f.bookIds.includes(id) ? { ...f, bookIds: f.bookIds.filter((x) => x !== id) } : f
      );
      foldersRef.current = nextFolders;
      setFolders(nextFolders);
      rememberDeletedBook(id);
      if (pendingUploadsRef.current.has(id)) {
        const nextPending = new Set(pendingUploadsRef.current);
        nextPending.delete(id);
        pendingUploadsRef.current = nextPending;
        setPendingUploads(Array.from(nextPending));
      }
      pendingNotifyRef.current.delete(id);
      delete pendingRetryAtRef.current[id];
      setDownloadProgress((prev) => {
        if (!(id in prev)) return prev;
        const copy = { ...prev };
        delete copy[id];
        return copy;
      });
      setOfflineBookStates((prev) => {
        if (!(id in prev)) return prev;
        const copy = { ...prev };
        delete copy[id];
        return copy;
      });
      setReaderId((prev) => (prev === id ? null : prev));
      await removeBookContent(id);
      markDirty();
      return true;
    },
    [markDirty, rememberDeletedBook]
  );

  /* ---------- 文件夹 ---------- */
  const createFolder = useCallback(
    (name: string, password?: string) => {
      const clean = name.trim().slice(0, 30);
      if (!clean) return null;
      const id = `folder:${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
      const folder: Folder = {
        id,
        name: clean,
        bookIds: [],
        createdAt: Date.now(),
        ...(password ? { lock: createFolderLock(password) } : {}),
      };
      const next = [...foldersRef.current, folder];
      foldersRef.current = next;
      setFolders(next);
      markDirty();
      return id;
    },
    [markDirty]
  );

  const setFolderPassword = useCallback(
    (id: string, password: string) => {
      if (!password) return false;
      let found = false;
      const lock = createFolderLock(password);
      const next = foldersRef.current.map((f) => {
        if (f.id !== id) return f;
        found = true;
        return { ...f, lock };
      });
      if (!found) return false;
      foldersRef.current = next;
      setFolders(next);
      markDirty();
      return true;
    },
    [markDirty]
  );

  const removeFolderPassword = useCallback(
    (id: string) => {
      const next = foldersRef.current.map((f) => {
        if (f.id !== id || !f.lock) return f;
        const copy = { ...f };
        delete copy.lock;
        return copy;
      });
      foldersRef.current = next;
      setFolders(next);
      markDirty();
    },
    [markDirty]
  );

  const deleteFolder = useCallback(
    (id: string) => {
      const next = foldersRef.current.filter((f) => f.id !== id);
      foldersRef.current = next;
      setFolders(next);
      markDirty();
    },
    [markDirty]
  );

  const addBooksToFolder = useCallback(
    (folderId: string, bookIds: string[]) => {
      const next = foldersRef.current.map((f) =>
        f.id === folderId
          ? { ...f, bookIds: Array.from(new Set([...f.bookIds, ...bookIds])) }
          : f
      );
      foldersRef.current = next;
      setFolders(next);
      markDirty();
    },
    [markDirty]
  );

  const removeBookFromFolder = useCallback(
    (folderId: string, bookId: string) => {
      const next = foldersRef.current.map((f) =>
        f.id === folderId ? { ...f, bookIds: f.bookIds.filter((id) => id !== bookId) } : f
      );
      foldersRef.current = next;
      setFolders(next);
      markDirty();
    },
    [markDirty]
  );

  const setPrefs = useCallback((p: Partial<ReaderPrefs>) => {
    setPrefsState((prev) => {
      const next = { ...prev, ...p };
      // 兼容旧调用：只改 inkMode 时同步 displayMode，只改 displayMode 时同步 inkMode
      if (p.displayMode !== undefined && p.inkMode === undefined) {
        next.inkMode = p.displayMode === 'ink';
      } else if (p.inkMode !== undefined && p.displayMode === undefined) {
        next.displayMode = p.inkMode ? 'ink' : prev.displayMode === 'ink' ? 'day' : prev.displayMode;
      }
      return next;
    });
  }, []);

  const openReader = useCallback(
    (id: string) => {
      const found =
        shelfRef.current.find((b) => b.id === id) ||
        DEMO_RESULTS.find((b) => b.id === id) ||
        DEMO_BOOKS.find((b) => b.id === id);
      if (!found) {
        showToast('没有这本书');
        return;
      }
      setReaderId(id);
    },
    [showToast]
  );

  const closeReader = useCallback(() => setReaderId(null), []);

  /* ---------- 导入本地书籍（EPUB / TXT / PDF / MOBI / AZW3 / FB2 / DJVU / RTF） ---------- */
  const importingRef = useRef(false);
  const importLocalBooks = useCallback(async () => {
    if (importingRef.current) return;
    importingRef.current = true;
    setImporting(true);
    try {
      const files = await pickBookFiles();
      if (!files.length) return;
      const added: Book[] = [];
      const failed: string[] = [];
      for (const f of files) {
        try {
          added.push(await importBookFile(f, { bridgeBase: baseRef.current, authToken: authTokenRef.current || undefined }));
        } catch (e) {
          failed.push(`${f.name}：${e instanceof Error ? e.message : '解析失败'}`);
        }
      }
      if (added.length) {
        const prev = shelfRef.current;
        const merged = added.map((n) => {
          const old = prev.find((b) => b.id === n.id);
          return old ? { ...n, progress: old.progress ?? 0, at: old.at ?? '', progressAt: old.progressAt } : n;
        });
        const next = [...merged, ...prev.filter((b) => !added.some((n) => n.id === b.id))];
        shelfRef.current = next;
        setShelf(next);
        markDirty();

        // 把解析后的正文一并上传到云端，其他设备打开即可阅读
        let uploaded = 0;
        let uploadFailed = 0;
        for (const b of merged) {
          try {
            const chapters = await loadBookContent(b.id);
            if (chapters && chapters.length) {
              const ok = await uploadBookContent(baseRef.current, b, chapters, authTokenRef.current || undefined);
              if (ok) uploaded += 1;
              else uploadFailed += 1;
            }
          } catch {
            uploadFailed += 1;
          }
        }
        if (uploadFailed > 0) {
          showToast(`已导入 ${added.length} 本，${uploadFailed} 本云端正文上传失败`);
        }
        void uploaded;
      }
      if (added.length && failed.length) {
        showToast(`已导入 ${added.length} 本，${failed.length} 本失败：${failed[0]}`);
      } else if (added.length) {
        showToast(added.length === 1 ? `已导入《${added[0].title}》` : `已导入 ${added.length} 本书`);
      } else if (failed.length) {
        showToast(failed[0]);
      }
    } catch (e) {
      showToast(e instanceof Error ? e.message : '导入失败');
    } finally {
      importingRef.current = false;
      setImporting(false);
    }
  }, [markDirty, showToast]);

  /* ---------- 离线下载：书架正文全部落本机 ---------- */
  const updateOfflineBookState = useCallback(
    (id: string, next: Partial<OfflineBookState> | null) => {
      setOfflineBookStates((prev) => {
        if (!next) {
          if (!(id in prev)) return prev;
          const copy = { ...prev };
          delete copy[id];
          return copy;
        }
        const cur = prev[id];
        if (
          cur &&
          cur.status === next.status &&
          cur.percent === next.percent &&
          cur.label === next.label &&
          cur.loaded === next.loaded &&
          cur.total === next.total &&
          cur.bytes === next.bytes &&
          cur.error === next.error
        ) {
          return prev;
        }
        return { ...prev, [id]: { ...cur, ...next, updatedAt: Date.now() } };
      });
    },
    []
  );

  /**
   * 把书架书籍的正文离线缓存到本机。
   * 逐本串行执行，并通过 offlineBookStates 暴露每本书的排队 / 百分比 / 完成 / 失败状态，
   * 供「本机离线文件」独立页面实时展示；页面关闭后任务仍在后台继续。
   */
  const cacheShelfOffline = useCallback(
    (options?: { bookIds?: string[] }) => {
      if (offlineRunRef.current) return offlineRunRef.current;
      const onlyIds = options?.bookIds?.length ? new Set(options.bookIds) : null;
      const books = shelfRef.current.filter(
        (b) => !b.id.startsWith('demo:') && (!onlyIds || onlyIds.has(b.id))
      );
      const run = (async () => {
        setOfflineRunning(true);
        const pending: Book[] = [];
        for (const b of books) {
          if (await hasBookContent(b.id)) {
            const bytes = await getBookContentBytes(b.id);
            updateOfflineBookState(b.id, {
              status: 'done',
              percent: 100,
              label: '已保存到本机',
              bytes,
              error: undefined,
            });
          } else {
            pending.push(b);
            updateOfflineBookState(b.id, {
              status: 'queued',
              percent: 0,
              label: '排队等待下载…',
              loaded: undefined,
              total: undefined,
              bytes: undefined,
              error: undefined,
            });
          }
        }
        let downloaded = 0;
        let failed = 0;
        let error = '';
        for (const b of pending) {
          updateOfflineBookState(b.id, {
            status: 'downloading',
            percent: 3,
            label: '正在连接云端…',
            loaded: undefined,
            total: undefined,
            error: undefined,
          });
          const onProgress = (p: OfflineDownloadProgress) => {
            updateOfflineBookState(b.id, {
              status: 'downloading',
              percent: p.percent,
              label: p.label,
              loaded: p.loaded,
              total: p.total,
              error: undefined,
            });
          };
          let res: { ok: boolean; error?: string };
          try {
            res = await cacheBookOffline(b, baseRef.current, authTokenRef.current || undefined, onProgress);
          } catch (e) {
            res = { ok: false, error: e instanceof Error ? e.message : '下载失败' };
          }
          if (res.ok) {
            downloaded += 1;
            const bytes = await getBookContentBytes(b.id);
            updateOfflineBookState(b.id, {
              status: 'done',
              percent: 100,
              label: '已保存到本机',
              loaded: undefined,
              total: undefined,
              bytes,
              error: undefined,
            });
          } else {
            failed += 1;
            if (!error) error = res.error || '';
            updateOfflineBookState(b.id, {
              status: 'error',
              label: res.error || '下载失败',
              error: res.error || '下载失败',
            });
          }
        }
        return { total: books.length, downloaded, failed, error: error || undefined };
      })();
      offlineRunRef.current = run;
      return run.finally(() => {
        offlineRunRef.current = null;
        setOfflineRunning(false);
      });
    },
    [updateOfflineBookState]
  );

  const value = useMemo<StoreValue>(
    () => ({
      hydrated,
      authReady,
      authUser,
      authToken,
      login,
      register,
      logout,
      tab,
      setTab,
      listenNovelId,
      setListenNovelId,
      shelf,
      addToShelf,
      addDownloadedBook,
      flushPendingUploads,
      inShelf,
      updateProgress,
      renameBook,
      deleteBook,
      folders,
      createFolder,
      setFolderPassword,
      removeFolderPassword,
      deleteFolder,
      addBooksToFolder,
      removeBookFromFolder,
      prefs,
      setPrefs,
      bridge,
      setBridgeBase,
      checkBridge,
      syncStatus,
      lastSyncedAt,
      syncNow,
      readerId,
      openReader,
      closeReader,
      importing,
      importLocalBooks,
      cacheShelfOffline,
      offlineBookStates,
      offlineRunning,
      downloadProgress,
      downloadShelfBook,
      exportShelfBookFile,
      getBook,
      toast,
      showToast,
    }),
    [
      hydrated,
      authReady,
      authUser,
      authToken,
      login,
      register,
      logout,
      tab,
      listenNovelId,
      shelf,
      addToShelf,
      addDownloadedBook,
      flushPendingUploads,
      inShelf,
      updateProgress,
      renameBook,
      deleteBook,
      folders,
      createFolder,
      setFolderPassword,
      removeFolderPassword,
      deleteFolder,
      addBooksToFolder,
      removeBookFromFolder,
      prefs,
      setPrefs,
      bridge,
      setBridgeBase,
      checkBridge,
      syncStatus,
      lastSyncedAt,
      syncNow,
      readerId,
      openReader,
      closeReader,
      importing,
      importLocalBooks,
      cacheShelfOffline,
      offlineBookStates,
      offlineRunning,
      downloadProgress,
      downloadShelfBook,
      exportShelfBookFile,
      getBook,
      toast,
      showToast,
    ]
  );

  return <StoreContext.Provider value={value}>{children}</StoreContext.Provider>;
}

export function useStore(): StoreValue {
  const ctx = useContext(StoreContext);
  if (!ctx) throw new Error('useStore must be used inside StoreProvider');
  return ctx;
}
