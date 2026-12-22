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
import { defaultBridgeBase, health, profile } from './api/bridge';
import { pullSync, pushSync, uploadBookContent, fetchBookContent, bookContentExists } from './api/sync';
import { prepareZlibBookDownload, triggerWebFileDownload, webSavePlatform, type DownloadProgress } from './books/download';
import { loginAccount, registerAccount, logoutAccount, type AuthResult, type AuthUser } from './api/auth';
import { cacheBookOffline, importBookFile, pickBookFiles } from './books/importer';
import { hasBookContent, loadBookContent, saveBookContent } from './books/storage';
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
};

type DataPersisted = {
  shelf: Book[];
  folders: Folder[];
  syncDirty?: boolean;
  lastSyncedAt?: number | null;
  /** 已保存本机、但还没同步到云端的正文书籍 id（刷新/断网后自动续传） */
  pendingUploads?: string[];
};

const DEFAULT_PREFS: ReaderPrefs = {
  fontSize: 18,
  lineSpacing: LINE_SPACING_DEFAULT,
  theme: 'paper',
  inkMode: false,
  turn: 'slide',
  voice: DEFAULT_VOICE,
  ttsRate: 1,
};

function normalizePrefs(raw: Partial<ReaderPrefs> | null | undefined): ReaderPrefs {
  const p = raw || {};
  const rawTheme = ['paper', 'sepia', 'eye', 'ink', 'night'].includes(String(p.theme)) ? p.theme! : 'paper';
  const legacyInk = rawTheme === 'ink';
  return {
    fontSize: Math.min(24, Math.max(15, Number(p.fontSize) || 18)),
    lineSpacing: clampLineSpacing(Number(p.lineSpacing) || LINE_SPACING_DEFAULT),
    theme: legacyInk ? 'paper' : rawTheme,
    inkMode: typeof p.inkMode === 'boolean' ? p.inkMode : legacyInk,
    turn: ['slide', 'curl', 'cover', 'fade', 'none', 'scroll'].includes(String(p.turn)) ? p.turn! : 'slide',
    voice: normalizeVoice(p.voice),
    ttsRate: normalizeRate(p.ttsRate),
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
  shelf: Book[];
  addToShelf: (b: Book) => boolean;
  addDownloadedBook: (b: Book, chapters: Chapter[]) => Promise<{ ok: boolean; error?: string }>;
  /** 把书架里已保存本机但云端缺失的正文，按 pendingUploads 队列补传到服务器 */
  flushPendingUploads: () => Promise<void>;
  inShelf: (id: string) => boolean;
  updateProgress: (id: string, progress: number, at?: string) => void;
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
  cacheShelfOffline: () => Promise<{ total: number; downloaded: number; failed: number; error?: string }>;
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
  const [downloadProgress, setDownloadProgress] = useState<Record<string, DownloadProgress>>({});

  const baseRef = useRef(bridge.base);
  baseRef.current = bridge.base;
  const shelfRef = useRef(shelf);
  shelfRef.current = shelf;
  const lastSyncedAtRef = useRef<number | null>(lastSyncedAt);
  lastSyncedAtRef.current = lastSyncedAt;
  const foldersRef = useRef(folders);
  foldersRef.current = folders;
  const pendingUploadsRef = useRef<Set<string>>(new Set());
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
    setReaderId(null);
    setShelf([]);
    shelfRef.current = [];
    setFolders([]);
    foldersRef.current = [];
    pendingUploadsRef.current = new Set();
    pendingNotifyRef.current = new Set();
    pendingRetryAtRef.current = {};
    setPendingUploads([]);
    reconciledUserIdRef.current = '';
    reconcileBusyRef.current = false;
    syncDirtyRef.current = false;
    setLastSyncedAt(null);
    setSyncStatus('idle');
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
      const res = await pushSync(baseRef.current, shelfRef.current, foldersRef.current, token);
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
        if (prefsSrc) setPrefsState(normalizePrefs(prefsSrc));
        const baseSrc =
          typeof settings?.base === 'string' && settings.base.trim()
            ? settings.base.trim()
            : legacy && typeof legacy.base === 'string' && legacy.base.trim()
              ? legacy.base.trim()
              : '';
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
      const data: SettingsPersisted = { prefs, base: bridge.base, legacyMigrated: legacyClaimedRef.current };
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
      };
      AsyncStorage.setItem(DATA_KEY_PREFIX + uid, JSON.stringify(data)).catch(() => {});
    }, 300);
    return () => clearTimeout(t);
  }, [hydrated, authUser, dataReadyUserId, shelf, folders, lastSyncedAt, pendingUploads]);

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
        const remoteBooks = stripDemoBooks(rawRemoteBooks);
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
        const mergedBooks = mergeBooks(shelfRef.current, remoteBooks);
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
      const next = [{ ...b, progress: b.progress ?? 0, at: b.at ?? '', progressAt: b.progressAt ?? 0 }, ...shelfRef.current];
      shelfRef.current = next;
      setShelf(next);
      markDirty();
      return true;
    },
    [markDirty]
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
            progress: existing.progress ?? 0,
            at: existing.at ?? '',
            progressAt: existing.progressAt ?? 0,
          }
        : { ...book, progress: book.progress ?? 0, at: book.at ?? '', progressAt: Date.now() };
      const next = [merged, ...shelfRef.current.filter((b) => b.id !== book.id)];
      shelfRef.current = next;
      setShelf(next);
      markDirty();
      // 阅读不被云端上传阻塞：内容已落本机，云端同步交给补传队列在后台完成
      queueBookUpload(merged.id);
      return { ok: true };
    },
    [markDirty, queueBookUpload]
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
        report({ stage: 'saving' });
        // iOS 浏览器会拦截/悄悄放到下载项，改为在完成面板里由用户点「保存到“文件”」走系统分享面板，避免双份文件
        if (webSavePlatform() !== 'ios') {
          triggerWebFileDownload(base, prepared.file, prepared.name || book.title);
        }
        if (prepared.chapters && prepared.chapters.length) {
          const added = await addDownloadedBook(prepared.book, prepared.chapters);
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
                    ...prepared.book,
                    progress: b.progress ?? 0,
                    at: b.at ?? '',
                    progressAt: b.progressAt ?? 0,
                  }
                : b
            )
          : [prepared.book, ...shelfRef.current];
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
    setPrefsState((prev) => ({ ...prev, ...p }));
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
  const cacheShelfOffline = useCallback(async () => {
    const books = shelfRef.current.filter((b) => !b.id.startsWith('demo:'));
    let downloaded = 0;
    let failed = 0;
    let error = '';
    for (const b of books) {
      if (await hasBookContent(b.id)) continue;
      const res = await cacheBookOffline(b, baseRef.current, authTokenRef.current || undefined);
      if (res.ok) downloaded += 1;
      else {
        failed += 1;
        if (!error) error = res.error || '';
      }
    }
    return { total: books.length, downloaded, failed, error: error || undefined };
  }, []);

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
      shelf,
      addToShelf,
      addDownloadedBook,
      flushPendingUploads,
      inShelf,
      updateProgress,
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
      downloadProgress,
      downloadShelfBook,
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
      shelf,
      addToShelf,
      addDownloadedBook,
      flushPendingUploads,
      inShelf,
      updateProgress,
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
      downloadProgress,
      downloadShelfBook,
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