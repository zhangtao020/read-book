import type { OnlineAudioItem } from '../audio/onlineAudio';

/**
 * 章节音频接口（后台尚未提供，契约见 docs/audiobook-design.md）：
 *   GET  /api/audio/list?bookId=      → 该书的 manifest.json
 *   GET  /api/audio/ticket?bookId=&i=  → 5 分钟有效的签名播放地址
 * 鉴权沿用 /api/sync 的账号令牌；播放器无法带 Header 时可用 ticket 里的签名 URL。
 */

export type AudioChapter = {
  i: number;
  title: string;
  file: string;
  status: 'pending' | 'generating' | 'ready' | 'failed';
  /** 时长（秒） */
  dur?: number;
  bytes?: number;
  chars?: number;
  cast?: string[];
  updatedAt?: number;
  error?: string;
};

export type AudioManifest = {
  version: number;
  bookId: string;
  bookTitle?: string;
  engine?: string;
  format?: string;
  bitrate?: number;
  createdAt?: number;
  updatedAt?: number;
  characters?: { id: string; name: string; gender?: string; voice?: string }[];
  chapters: AudioChapter[];
};

export type AudioListResult = {
  ok: boolean;
  manifest?: AudioManifest;
  error?: string;
};

export type AudioTicketResult = {
  ok: boolean;
  url?: string;
  expiresAt?: number;
  error?: string;
};

function trimBase(base: string): string {
  return String(base || '').trim().replace(/\/+$/, '');
}

async function authed(url: string, token: string | null | undefined, timeoutMs = 12000): Promise<Response> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (token) headers.Authorization = `Bearer ${token}`;
    return await fetch(url, { headers, signal: ctl.signal });
  } finally {
    clearTimeout(timer);
  }
}

/** 取某本书的音频清单（manifest） */
export async function listAudio(base: string, bookId: string, token?: string | null): Promise<AudioListResult> {
  const root = trimBase(base);
  if (!root) return { ok: false, error: '未连接书源' };
  try {
    const res = await authed(`${root}/api/audio/list?bookId=${encodeURIComponent(bookId)}`, token);
    const text = await res.text();
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      return { ok: false, error: '音频服务返回了非 JSON 内容' };
    }
    const data = json as AudioManifest & { ok?: boolean; error?: string };
    if (!res.ok || data?.ok === false) {
      return { ok: false, error: data?.error || `音频清单获取失败（${res.status}）` };
    }
    if (!data || !Array.isArray(data.chapters)) return { ok: false, error: '音频清单格式不正确' };
    return { ok: true, manifest: data };
  } catch (e) {
    const name = (e as { name?: string } | null)?.name;
    if (name === 'AbortError') return { ok: false, error: '音频清单请求超时' };
    return { ok: false, error: e instanceof Error ? e.message : '音频清单获取失败' };
  }
}

/** 取某一章的临时播放地址（签名 URL 有时效，播放前再取一次） */
export async function getAudioTicket(
  base: string,
  bookId: string,
  index: number,
  token?: string | null
): Promise<AudioTicketResult> {
  const root = trimBase(base);
  if (!root) return { ok: false, error: '未连接书源' };
  try {
    const res = await authed(
      `${root}/api/audio/ticket?bookId=${encodeURIComponent(bookId)}&i=${encodeURIComponent(String(index))}`,
      token
    );
    const text = await res.text();
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      return { ok: false, error: '音频服务返回了非 JSON 内容' };
    }
    const data = json as { ok?: boolean; url?: string; expiresAt?: number; error?: string };
    if (!res.ok || data?.ok === false) {
      return { ok: false, error: data?.error || `播放地址获取失败（${res.status}）` };
    }
    if (!data?.url) return { ok: false, error: '播放地址为空' };
    // 桥接可能只返回相对路径（/api/audio/file?...），补成绝对地址
    const url = data.url.startsWith('/') ? `${root}${data.url}` : data.url;
    return { ok: true, url, expiresAt: data.expiresAt };
  } catch (e) {
    const name = (e as { name?: string } | null)?.name;
    if (name === 'AbortError') return { ok: false, error: '播放地址请求超时' };
    return { ok: false, error: e instanceof Error ? e.message : '播放地址获取失败' };
  }
}

/** manifest 章节 → 客户端音频条目 */
export function manifestToItems(
  manifest: AudioManifest,
  bookId: string,
  bookTitle: string,
  ctx: { base: string; token?: string | null }
): OnlineAudioItem[] {
  return manifest.chapters
    .filter((c) => c.status === 'ready' || !c.status)
    .map((c, idx) => {
      const dur = typeof c.dur === 'number' && c.dur > 0 ? c.dur : 0;
      return {
        id: `${bookId}-ch-${c.i}`,
        index: idx,
        title: `${bookTitle || manifest.bookTitle || '本书'} 第${c.i + 1}集 ${c.title || ''}`.trim(),
        chapterTitle: c.title || `第 ${c.i + 1} 章`,
        durationSec: dur,
        date: c.updatedAt ? formatDate(c.updatedAt) : '',
        plays: '',
        url: '',
        bytes: c.bytes || 0,
        remote: { base: ctx.base, token: ctx.token, i: c.i },
      };
    });
}

function formatDate(ms: number): string {
  const d = new Date(ms);
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${mm}-${dd}`;
}



