import { Platform } from 'react-native';
import { coverPalettes } from '../theme';
import { cleanBookTitle } from '../books/title';
import type { Book, CoverPalette } from '../types';

/**
 * 线上统一服务：H5 同源、Windows 桌面转发、原生 App 默认都指向它（登录/同步/书源/TTS）。
 * 公开仓库不内置任何私有域名：构建时由环境变量 EXPO_PUBLIC_BRIDGE_BASE 注入（Expo 打包时内联），
 * GitHub Actions 中取自仓库 Secret `BRIDGE_BASE_URL`；本地开发可设置为电脑局域网桥接地址。
 */
const ENV_BRIDGE_BASE = (process.env.EXPO_PUBLIC_BRIDGE_BASE || '').trim().replace(/\/+$/, '');
export const ONLINE_BRIDGE_BASE = ENV_BRIDGE_BASE;

export function defaultBridgeBase(): string {
  if (Platform.OS === 'web') {
    if (typeof location !== 'undefined' && /^https?:/.test(location.protocol)) return location.origin;
    return 'http://127.0.0.1:7788';
  }
  // 原生端默认走构建时注入的线上地址；未注入时回退本机桥接（Android 模拟器 10.0.2.2）
  if (ENV_BRIDGE_BASE) return ENV_BRIDGE_BASE;
  if (Platform.OS === 'android') return 'http://10.0.2.2:7788';
  return 'http://127.0.0.1:7788';
}

/**
 * 候选书源地址（按优先级）：
 * 1. Web / 桌面壳页面：只允许当前页面同源。桌面壳的 /api/auth、/api/sync 已由内置服务转发云端，
 *    绝不能再切到本机开发桥接 127.0.0.1:7788 —— 它自带一套独立账号与同步库，切过去会导致
 *    「同名账号、不同 user id」，网页端与桌面端书架/进度不一致。
 * 2. 原生端：当前手工地址、线上地址、本机桥接默认端口。
 */
export function bridgeBaseCandidates(current?: string): string[] {
  const list: string[] = [];
  let webOrigin = '';
  try {
    if (Platform.OS === 'web' && typeof location !== 'undefined' && /^https?:/.test(location.protocol)) {
      webOrigin = location.origin;
    }
  } catch {
    // 忽略
  }
  if (webOrigin) {
    list.push(webOrigin);
    if (current && current.trim().replace(/\/+$/, '') === webOrigin) list.push(current.trim());
    return Array.from(new Set(list.filter(Boolean)));
  }
  if (current) list.push(current.trim());
  list.push(ONLINE_BRIDGE_BASE);
  list.push('http://127.0.0.1:7788');
  return Array.from(new Set(list.filter(Boolean)));
}

export type Health = {
  ok: boolean;
  version?: string;
  error?: string;
  /** 桥接是否支持章节音频接口（/api/audio/*） */
  audio?: boolean;
};
export type Profile = {
  ok: boolean;
  logged_in?: boolean;
  daily_remaining?: number | null;
  daily_limit?: number | null;
  error?: string;
};

type RawBook = Record<string, unknown>;

async function request<T>(url: string, init?: RequestInit, timeoutMs = 4000): Promise<T> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...init, signal: ctl.signal });
    const text = await res.text();
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      throw new Error('桥接返回了非 JSON 内容');
    }
    return json as T;
  } finally {
    clearTimeout(timer);
  }
}

export async function health(base: string): Promise<Health> {
  try {
    const h = await request<Health & { audio?: boolean }>(
      `${base}/api/health`,
      { headers: { Accept: 'application/json' } },
      2500
    );
    return { ...h, audio: h.audio === true };
  } catch {
    return { ok: false, error: '无法连接桥接' };
  }
}

export async function profile(base: string): Promise<Profile> {
  try {
    return await request<Profile>(`${base}/api/profile`, { headers: { Accept: 'application/json' } }, 12000);
  } catch {
    return { ok: false, error: '无法连接桥接' };
  }
}

const paletteList: CoverPalette[] = [
  coverPalettes.navy,
  coverPalettes.ochre,
  coverPalettes.pine,
  coverPalettes.clay,
  coverPalettes.stone,
  coverPalettes.slate,
];

function hashPalette(seed: string): CoverPalette {
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) % 997;
  return paletteList[h % paletteList.length];
}

export function formatBytes(n: number): string {
  if (!n || n <= 0) return '—';
  if (n >= 1024 * 1024 * 1024) return `${(n / 1024 / 1024 / 1024).toFixed(1)} GB`;
  if (n >= 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`;
  if (n >= 1024) return `${Math.round(n / 1024)} KB`;
  return `${n} B`;
}

export function normalizeBridgeBook(raw: RawBook, index: number): Book {
  const id = String(raw.id ?? `zlib:${index}`);
  const authors = Array.isArray(raw.authors)
    ? raw.authors.map(String).join(' / ')
    : String(raw.authors ?? raw.author ?? '佚名');
  const sizeNum = typeof raw.size === 'number' ? raw.size : Number(raw.size ?? 0);
  const ext = String(raw.extension ?? raw.format ?? 'epub').toUpperCase();
  return {
    id,
    title: cleanBookTitle(raw.name ?? raw.title) || '未命名',
    author: cleanBookTitle(authors) || '佚名',
    year: String(raw.year ?? '—'),
    lang: String(raw.language ?? raw.lang ?? '—'),
    ext,
    size: formatBytes(sizeNum),
    pages: typeof raw.pages === 'number' ? raw.pages : undefined,
    pub: raw.publisher ? String(raw.publisher) : undefined,
    blurb: raw.description ? String(raw.description) : undefined,
    cv: hashPalette(id),
  };
}

export type SearchOptions = { ext?: string; limit?: number };

export async function searchBooks(
  base: string,
  q: string,
  opts: SearchOptions = {}
): Promise<{ ok: boolean; books: Book[]; error?: string }> {
  const params = new URLSearchParams({ q, limit: String(opts.limit ?? 20) });
  if (opts.ext) params.set('ext', opts.ext);
  try {
    const j = await request<{ ok: boolean; books?: RawBook[]; error?: string }>(
      `${base}/api/search?${params.toString()}`,
      { headers: { Accept: 'application/json' } },
      45000
    );
    if (!j.ok || !Array.isArray(j.books)) return { ok: false, books: [], error: j.error || '搜索失败' };
    return { ok: true, books: j.books.map(normalizeBridgeBook) };
  } catch (e) {
    return { ok: false, books: [], error: e instanceof Error ? e.message : '搜索请求失败' };
  }
}

export type DownloadResult = { ok: boolean; path?: string; name?: string; size?: number; file?: string; error?: string };

export async function downloadBook(base: string, id: string): Promise<DownloadResult> {
  try {
    const j = await request<DownloadResult>(
      `${base}/api/download`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ id }),
      },
      15 * 60 * 1000
    );
    return j;
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '下载请求失败' };
  }
}

