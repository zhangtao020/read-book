import { Platform } from 'react-native';
import { coverPalettes } from '../theme';
import type { Book, CoverPalette } from '../types';

export function defaultBridgeBase(): string {
  if (Platform.OS === 'web') {
    if (typeof location !== 'undefined' && /^https?:/.test(location.protocol)) return location.origin;
    return 'http://127.0.0.1:7788';
  }
  // Android 模拟器里 10.0.2.2 指向宿主机；真机请改成电脑的局域网 IP
  if (Platform.OS === 'android') return 'http://10.0.2.2:7788';
  return 'http://127.0.0.1:7788';
}

export type Health = { ok: boolean; version?: string; error?: string };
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
    return await request<Health>(`${base}/api/health`, { headers: { Accept: 'application/json' } }, 2500);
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
    title: String(raw.name ?? raw.title ?? '未命名'),
    author: authors || '佚名',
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