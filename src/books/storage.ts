import AsyncStorage from '@react-native-async-storage/async-storage';
import { Linking, Platform } from 'react-native';
import type { Directory as FsDirectory, File as FsFile } from 'expo-file-system';
import type { Chapter } from '../types';
import { BOOKS_STORE, getWebDb, idbDelete, idbGet, idbPut, isQuotaError } from './webDb';

/**
 * 导入书籍正文的持久化。
 * - iOS：写入 Documents/cangjuan-books/<id>.json；Info.plist 开启文件共享后，
 *        Documents 会以「藏卷」出现在系统「文件」App 中，用户可直接查看/导出。
 * - Android：默认在应用私有目录；可在「本机离线文件」里迁移到用户通过系统文件管理器
 *            选定的可见目录（SAF，例如 内部存储/文档/藏卷），迁移后读写都走该目录。
 * - Web：IndexedDB（容量远大于 localStorage，iPhone Safari 可存整本书），
 *        不支持或写入失败时回退 localStorage；旧的 localStorage 数据会自动迁移。
 * 书架元信息仍存在 AsyncStorage，这里只放大块正文。
 */

const PREFIX = 'cangjuan.book.';
const DIR_NAME = 'cangjuan-books';
/** Android 可见目录配置：内容为 { uri: SAF tree URI, label: '藏卷' } */
const VISIBLE_DIR_KEY = 'cangjuan.offline.dir.v1';
const VISIBLE_DIR_NAME = '藏卷';

type VisibleDirConfig = { uri: string; label: string };
let visibleDirCache: VisibleDirConfig | null | undefined;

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

function decodeLastPathSegment(uri: string): string {
  const raw = uri.split('/').filter(Boolean).pop() || '';
  let decoded = raw;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    // 保留原始编码
  }
  const parts = decoded.split('/').filter(Boolean);
  return parts[parts.length - 1] || decoded;
}

function isFsDirectory(item: FsDirectory | FsFile): item is FsDirectory {
  return typeof (item as unknown as { list?: unknown }).list === 'function';
}

async function readVisibleDirConfig(): Promise<VisibleDirConfig | null> {
  if (visibleDirCache !== undefined) return visibleDirCache;
  try {
    const raw = await AsyncStorage.getItem(VISIBLE_DIR_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<VisibleDirConfig>;
      if (parsed && typeof parsed.uri === 'string' && parsed.uri.startsWith('content://')) {
        visibleDirCache = {
          uri: parsed.uri,
          label: typeof parsed.label === 'string' && parsed.label ? parsed.label : VISIBLE_DIR_NAME,
        };
        return visibleDirCache;
      }
    }
  } catch {
    // 读取失败按未配置处理
  }
  visibleDirCache = null;
  return null;
}

async function saveVisibleDirConfig(cfg: VisibleDirConfig): Promise<void> {
  await AsyncStorage.setItem(VISIBLE_DIR_KEY, JSON.stringify(cfg));
  visibleDirCache = cfg;
}

function getPrivateDir(mod: FsModule): FsDirectory {
  const dir = new mod.Directory(mod.Paths.document, DIR_NAME);
  if (!dir.exists) dir.create({ intermediates: true });
  return dir;
}

type ActiveNativeDir = { dir: FsDirectory; saf: boolean; label: string };

async function activeNativeDir(mod: FsModule): Promise<ActiveNativeDir> {
  if (Platform.OS === 'android') {
    const cfg = await readVisibleDirConfig();
    if (cfg) {
      try {
        const dir = new mod.Directory(cfg.uri);
        if (dir.exists) return { dir, saf: true, label: cfg.label };
      } catch {
        // 授权失效时回退到私有目录（迁移前会把原文件删除，此时只是找不到旧文件）
      }
    }
  }
  return { dir: getPrivateDir(mod), saf: false, label: '应用私有目录' };
}

/** 在目录里按文件名定位已存在的文件（SAF content:// 不能直接 new File(dir, name)） */
function findNativeChild(
  mod: FsModule,
  dir: FsDirectory,
  saf: boolean,
  filename: string
): FsFile | null {
  if (!saf) {
    const file = new mod.File(dir, filename);
    return file.exists ? file : null;
  }
  try {
    for (const item of dir.list()) {
      if (isFsDirectory(item)) continue;
      if (decodeLastPathSegment(item.uri) === filename) return item;
    }
  } catch {
    // 目录不可读时按不存在处理
  }
  return null;
}

async function readNativeText(
  mod: FsModule,
  dir: FsDirectory,
  saf: boolean,
  filename: string
): Promise<string | null> {
  const file = findNativeChild(mod, dir, saf, filename);
  if (!file) return null;
  try {
    return await file.text();
  } catch {
    return null;
  }
}

async function writeNativeText(
  mod: FsModule,
  dir: FsDirectory,
  saf: boolean,
  filename: string,
  content: string
): Promise<void> {
  let file = findNativeChild(mod, dir, saf, filename);
  if (!file) {
    if (saf) {
      file = dir.createFile(filename, 'application/json');
    } else {
      file = new mod.File(dir, filename);
      if (!file.exists) file.create({ intermediates: true });
    }
  }
  await file.write(content);
}

async function deleteNativeChild(
  mod: FsModule,
  dir: FsDirectory,
  saf: boolean,
  filename: string
): Promise<void> {
  const file = findNativeChild(mod, dir, saf, filename);
  if (file) await file.delete();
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
  const mod = await fs();
  const active = await activeNativeDir(mod);
  await writeNativeText(mod, active.dir, active.saf, nativeContentFileName(id), json);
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
      const mod = await fs();
      const active = await activeNativeDir(mod);
      json = await readNativeText(mod, active.dir, active.saf, nativeContentFileName(id));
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
    const mod = await fs();
    const active = await activeNativeDir(mod);
    return !!findNativeChild(mod, active.dir, active.saf, nativeContentFileName(id));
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
    const mod = await fs();
    const active = await activeNativeDir(mod);
    const file = findNativeChild(mod, active.dir, active.saf, nativeContentFileName(id));
    if (!file) return 0;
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
  if (Platform.OS === 'ios') return '「文件」App · 藏卷 / cangjuan-books';
  if (Platform.OS === 'android') return '应用私有目录 · cangjuan-books（文件管理器不可见）';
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
  if (Platform.OS === 'android') return `藏卷 / ${fileName}`;
  return `本机文档目录 · cangjuan-books / ${fileName}`;
}

export type OfflineStorageStatus = {
  kind: 'web' | 'ios-files' | 'android-saf' | 'android-private' | 'other';
  /** 是否在系统「文件」App / 文件管理器里对用户可见 */
  visible: boolean;
  /** 是否支持迁移/更改可见文件夹（仅 Android） */
  canMigrate: boolean;
  label: string;
  hint: string;
  directoryUri: string | null;
};

/** 当前离线正文存放状态（用于「本机离线文件」页展示与迁移入口） */
export async function getOfflineStorageStatus(): Promise<OfflineStorageStatus> {
  if (Platform.OS === 'web') {
    return {
      kind: 'web',
      visible: false,
      canMigrate: false,
      label: offlineDirHint(),
      hint: '',
      directoryUri: null,
    };
  }
  if (Platform.OS === 'ios') {
    return {
      kind: 'ios-files',
      visible: true,
      canMigrate: false,
      label: '「文件」App · 藏卷 / cangjuan-books',
      hint: '已位于系统「文件」App 的「藏卷」目录，可直接在文件 App 中查看、拷贝或备份；卸载应用会一并清除。',
      directoryUri: null,
    };
  }
  if (Platform.OS === 'android') {
    const cfg = await readVisibleDirConfig();
    if (cfg) {
      return {
        kind: 'android-saf',
        visible: true,
        canMigrate: true,
        label: `系统文件管理器 · ${cfg.label}`,
        hint: '已存放在系统文件管理器可见的「藏卷」目录，打开「文件管理」即可看到；卸载应用不会自动删除该目录中的文件。',
        directoryUri: cfg.uri,
      };
    }
    return {
      kind: 'android-private',
      visible: false,
      canMigrate: true,
      label: offlineDirHint(),
      hint: '当前在应用私有目录，系统文件管理器看不到。可迁移到可见文件夹（例如 内部存储/文档/藏卷），迁移后可在文件管理器中查看和备份。',
      directoryUri: null,
    };
  }
  return {
    kind: 'other',
    visible: false,
    canMigrate: false,
    label: offlineDirHint(),
    hint: '',
    directoryUri: null,
  };
}

export type OfflineMigrationResult = {
  ok: boolean;
  moved: number;
  failed: number;
  cancelled?: boolean;
  targetLabel?: string;
  error?: string;
};

/**
 * Android：让用户选择系统文件管理器可见的目录，并在其中创建「藏卷」文件夹，
 * 把当前离线正文从应用私有目录迁移过去。迁移成功后读写都使用该可见目录。
 * 复制并校验完成后才写入配置、删除旧文件；中途失败会回滚新目录并保留原文件。
 */
export async function migrateOfflineFilesToVisibleDirectory(): Promise<OfflineMigrationResult> {
  if (Platform.OS !== 'android') {
    return { ok: false, moved: 0, failed: 0, error: '当前平台不需要迁移离线文件' };
  }
  const mod = await fs();
  let picked: FsDirectory;
  try {
    picked = await mod.Directory.pickDirectoryAsync();
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (/cancel/i.test(msg)) return { ok: false, moved: 0, failed: 0, cancelled: true };
    return { ok: false, moved: 0, failed: 0, error: '无法打开系统文件夹选择器' };
  }

  let target: FsDirectory;
  try {
    const pickedName = decodeLastPathSegment(picked.uri);
    if (pickedName === VISIBLE_DIR_NAME) {
      target = picked;
    } else {
      const existing = picked
        .list()
        .find(
          (it): it is FsDirectory =>
            isFsDirectory(it) && decodeLastPathSegment(it.uri) === VISIBLE_DIR_NAME
        );
      target = existing ?? picked.createDirectory(VISIBLE_DIR_NAME);
    }
  } catch {
    return { ok: false, moved: 0, failed: 0, error: '无法在所选位置创建「藏卷」文件夹' };
  }

  let source: ActiveNativeDir;
  try {
    source = await activeNativeDir(mod);
    if (source.saf && source.dir.uri === target.uri) {
      return { ok: false, moved: 0, failed: 0, error: '所选文件夹已经是当前存放位置' };
    }
  } catch {
    return { ok: false, moved: 0, failed: 0, error: '无法读取当前存放位置' };
  }

  let entries: { name: string; text: string }[] = [];
  let sourceFiles: FsFile[] = [];
  try {
    sourceFiles = source.dir.list().filter((it): it is FsFile => !isFsDirectory(it));
    for (const file of sourceFiles) {
      const name = decodeLastPathSegment(file.uri);
      if (!name || !name.endsWith('.json')) continue;
      const text = await file.text();
      if (typeof text === 'string' && text) entries.push({ name, text });
    }
  } catch {
    return { ok: false, moved: 0, failed: 0, error: '读取当前离线文件失败' };
  }

  const written: string[] = [];
  try {
    for (const entry of entries) {
      await writeNativeText(mod, target, true, entry.name, entry.text);
      written.push(entry.name);
    }
    // 校验目标文件内容一致，避免只写了一半就删源文件
    for (const entry of entries) {
      const back = await readNativeText(mod, target, true, entry.name);
      if (back !== entry.text) throw new Error('verify failed');
    }
    await saveVisibleDirConfig({ uri: target.uri, label: VISIBLE_DIR_NAME });
  } catch {
    for (const name of written) {
      try {
        await deleteNativeChild(mod, target, true, name);
      } catch {
        // 清理失败忽略
      }
    }
    return { ok: false, moved: 0, failed: entries.length, error: '迁移失败，原文件未改动' };
  }

  // 配置已切到可见目录，再清理旧文件；清理失败只会留下副本，不影响读取
  for (const file of sourceFiles) {
    try {
      await file.delete();
    } catch {
      // 忽略
    }
  }
  contentMem.clear();
  return { ok: true, moved: entries.length, failed: 0, targetLabel: VISIBLE_DIR_NAME };
}

export type BookOfflineLocationInfo = {
  /** 弹窗里展示的本机地址：原生为实际文件路径，Web 为 IndexedDB 缓存地址 */
  address: string;
  /** 实际所在目录（仅原生可用） */
  directoryPath: string | null;
  /** 目录 URI，用于交给系统文件管理器 / 「文件」App 打开 */
  directoryUri: string | null;
  /** 实际文件 URI */
  fileUri: string | null;
};

function uriToDisplayPath(uri: string): string {
  if (!uri.startsWith('file://')) return uri;
  try {
    return decodeURIComponent(uri.slice('file://'.length));
  } catch {
    return uri.slice('file://'.length);
  }
}

/** 读取某本书离线正文的真实位置，供书籍卡片弹窗展示与「打开所在目录」使用 */
export async function getBookOfflineLocationInfo(id: string): Promise<BookOfflineLocationInfo> {
  if (Platform.OS === 'web') {
    return { address: bookOfflineLocation(id), directoryPath: null, directoryUri: null, fileUri: null };
  }
  try {
    const mod = await fs();
    const active = await activeNativeDir(mod);
    const filename = nativeContentFileName(id);
    if (active.saf) {
      const file = findNativeChild(mod, active.dir, true, filename);
      return {
        address: `${active.label} / ${filename}`,
        directoryPath: null,
        directoryUri: active.dir.uri,
        fileUri: file?.uri ?? null,
      };
    }
    const file = new mod.File(active.dir, filename);
    return {
      address: uriToDisplayPath(file.uri),
      directoryPath: uriToDisplayPath(active.dir.uri),
      directoryUri: active.dir.uri,
      fileUri: file.uri,
    };
  } catch {
    return {
      address: bookOfflineLocation(id),
      directoryPath: null,
      directoryUri: null,
      fileUri: null,
    };
  }
}

/**
 * 在系统文件管理器里打开离线正文所在目录。
 * - iOS：通过「文件」App 的 shareddocuments:// 跳转到应用 Documents 下的 cangjuan-books 目录
 *   （需要 Info.plist 开启 UIFileSharingEnabled / LSSupportsOpeningDocumentsInPlace）
 * - Android：交给系统文件管理器尝试打开目录
 * - Web：不支持，返回 false（页面不会显示入口）
 */
export async function openBookOfflineDirectory(
  info: BookOfflineLocationInfo
): Promise<{ ok: boolean; error?: string }> {
  if (Platform.OS === 'web' || !info.directoryUri) {
    return { ok: false, error: '当前平台不支持打开所在目录' };
  }
  if (Platform.OS === 'ios') {
    const dirPath = info.directoryPath || uriToDisplayPath(info.directoryUri);
    try {
      await Linking.openURL(encodeURI(`shareddocuments://${dirPath}`));
      return { ok: true };
    } catch {
      try {
        await Linking.openURL('shareddocuments://');
        return { ok: true };
      } catch {
        return { ok: false, error: '无法打开「文件」App，请确认设备未删除该应用' };
      }
    }
  }
  if (Platform.OS === 'android') {
    if (info.directoryUri.startsWith('file://')) {
      return { ok: false, error: '文件还在应用私有目录，请先迁移到可见文件夹后再打开' };
    }
    let lastError: unknown = null;
    try {
      const IntentLauncher = await import('expo-intent-launcher');
      for (const type of ['vnd.android.document/directory', 'resource/folder']) {
        try {
          await IntentLauncher.startActivityAsync('android.intent.action.VIEW', {
            data: info.directoryUri,
            type,
            flags: 1,
          });
          return { ok: true };
        } catch (e) {
          lastError = e;
        }
      }
    } catch (e) {
      lastError = e;
    }
    return {
      ok: false,
      error: lastError instanceof Error && lastError.message ? lastError.message : '没有找到可打开目录的文件管理器',
    };
  }
  return { ok: false, error: '当前平台不支持打开所在目录' };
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
    const mod = await fs();
    const active = await activeNativeDir(mod);
    await deleteNativeChild(mod, active.dir, active.saf, nativeContentFileName(id));
  } catch {
    // 删除失败不影响书架操作
  }
}