import type { Book, Chapter, Folder } from '../types';

export type SyncSnapshot = {
  books: Book[];
  folders: Folder[];
  deletedBookIds?: string[];
  updatedAt: number;
};

async function fetchJson<T>(
  url: string,
  init?: RequestInit,
  timeoutMs = 12000,
  onBytes?: (loaded: number, total: number) => void
): Promise<{ ok: boolean; status?: number; data?: T; error?: string }> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...init, signal: ctl.signal });
    const total = Number(res.headers.get('content-length') || 0);
    const encoding = (res.headers.get('content-encoding') || '').toLowerCase();
    let text = '';
    // 云端正文接口带 Content-Length 且未压缩时，按接收字节回报下载进度；
    // 原生端或不支持流式读取的环境直接 res.text()。
    if (
      onBytes &&
      total > 0 &&
      (!encoding || encoding === 'identity') &&
      typeof TextDecoder !== 'undefined' &&
      res.body &&
      typeof res.body.getReader === 'function'
    ) {
      const reader = res.body.getReader();
      const chunks: Uint8Array[] = [];
      let loaded = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value && value.length) {
          chunks.push(value);
          loaded += value.length;
          try {
            onBytes(loaded, total);
          } catch {
            // 进度回调失败不影响读取
          }
        }
      }
      const merged = new Uint8Array(loaded);
      let offset = 0;
      for (const chunk of chunks) {
        merged.set(chunk, offset);
        offset += chunk.length;
      }
      text = new TextDecoder('utf-8').decode(merged);
    } else {
      text = await res.text();
    }
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      return { ok: false, status: res.status, error: '服务返回了非 JSON 内容' };
    }
    if (!res.ok) {
      const msg = (json as { error?: string })?.error || `HTTP ${res.status}`;
      return { ok: false, status: res.status, data: json as T, error: msg };
    }
    return { ok: true, status: res.status, data: json as T };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '网络请求失败' };
  } finally {
    clearTimeout(timer);
  }
}

function authHeaders(token?: string): Record<string, string> {
  return token ? { Authorization: `Bearer ${token}` } : {};
}

export async function pullSync(
  base: string,
  token?: string
): Promise<{ ok: boolean; snapshot?: SyncSnapshot | null; updatedAt?: number; error?: string; status?: number }> {
  const r = await fetchJson<{ ok?: boolean; state?: { books?: Book[]; folders?: Folder[]; deletedBookIds?: string[] } | null; updatedAt?: number; error?: string }>(
    `${base.replace(/\/+$/, '')}/api/sync`,
    { headers: { Accept: 'application/json', ...authHeaders(token) } },
    15000
  );
  if (!r.ok || !r.data?.ok) return { ok: false, status: r.status, error: r.error || r.data?.error || '同步失败' };
  const state = r.data.state;
  if (!state) return { ok: true, snapshot: null, updatedAt: r.data.updatedAt || 0 };
  return {
    ok: true,
    updatedAt: r.data.updatedAt || 0,
    snapshot: {
      books: Array.isArray(state.books) ? state.books : [],
      folders: Array.isArray(state.folders) ? state.folders : [],
      deletedBookIds: Array.isArray(state.deletedBookIds)
        ? state.deletedBookIds.filter((id): id is string => typeof id === 'string' && !!id)
        : [],
      updatedAt: r.data.updatedAt || 0,
    },
  };
}

export async function pushSync(
  base: string,
  books: Book[],
  folders: Folder[],
  token?: string,
  deletedBookIds: string[] = []
): Promise<{ ok: boolean; updatedAt?: number; error?: string; status?: number }> {
  const r = await fetchJson<{ ok?: boolean; updatedAt?: number; error?: string }>(
    `${base.replace(/\/+$/, '')}/api/sync`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json', ...authHeaders(token) },
      body: JSON.stringify({ books, folders, deletedBookIds, updatedAt: Date.now() }),
    },
    20000
  );
  if (!r.ok || !r.data?.ok) return { ok: false, status: r.status, error: r.error || r.data?.error || '同步失败' };
  return { ok: true, updatedAt: r.data.updatedAt || Date.now() };
}

export async function uploadBookContent(base: string, book: Book, chapters: Chapter[], token?: string): Promise<boolean> {
  const r = await fetchJson<{ ok?: boolean; error?: string }>(
    `${base.replace(/\/+$/, '')}/api/sync/books`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json', ...authHeaders(token) },
      body: JSON.stringify({ id: book.id, book, chapters }),
    },
    180000
  );
  return !!(r.ok && r.data?.ok);
}

export async function fetchBookContent(
  base: string,
  id: string,
  token?: string,
  onBytes?: (loaded: number, total: number) => void
): Promise<Chapter[] | null> {
  const params = new URLSearchParams({ id });
  const r = await fetchJson<{ ok?: boolean; chapters?: Chapter[] }>(
    `${base.replace(/\/+$/, '')}/api/sync/books?${params.toString()}`,
    { headers: { Accept: 'application/json', ...authHeaders(token) } },
    30000,
    onBytes
  );
  if (!r.ok || !r.data?.ok || !Array.isArray(r.data.chapters) || !r.data.chapters.length) return null;
  return r.data.chapters;
}

/** 只查询云端是否已有正文（不下载正文）；网络异常返回 null，避免误判 */
export async function bookContentExists(base: string, id: string, token?: string): Promise<boolean | null> {
  const params = new URLSearchParams({ id, meta: '1' });
  const r = await fetchJson<{ ok?: boolean; exists?: boolean }>(
    `${base.replace(/\/+$/, '')}/api/sync/books?${params.toString()}`,
    { headers: { Accept: 'application/json', ...authHeaders(token) } },
    12000
  );
  if (!r.ok || !r.data?.ok || typeof r.data.exists !== 'boolean') return null;
  return r.data.exists;
}