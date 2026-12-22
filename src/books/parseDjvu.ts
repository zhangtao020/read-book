import type { ParsedBook } from './parse';
import type { Chapter } from '../types';
import { chapterMeta, chaptersFromParagraphs, countChars } from './chapterSplit';

/**
 * DJVU 解析：DJVU 文本层通常经过 BZZ 压缩，纯 JS 解码代价很高。
 * 统一走桥接服务 `/api/convert`（服务端用 djvu-rs 提取文字层），
 * Web / Windows / Android / iOS 客户端共用同一接口；没有文字层的扫描版会给出明确提示。
 */

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function bytesToBase64(bytes: Uint8Array): string {
  let out = '';
  const n = bytes.length;
  for (let i = 0; i < n; i += 3) {
    const b0 = bytes[i];
    const b1 = i + 1 < n ? bytes[i + 1] : 0;
    const b2 = i + 2 < n ? bytes[i + 2] : 0;
    out += B64[b0 >> 2];
    out += B64[((b0 & 3) << 4) | (b1 >> 4)];
    out += i + 1 < n ? B64[((b1 & 15) << 2) | (b2 >> 6)] : '=';
    out += i + 2 < n ? B64[b2 & 63] : '=';
  }
  return out;
}

export type ParseContext = { bridgeBase?: string; authToken?: string };

export async function parseDjvu(bytes: Uint8Array, name: string, ctx?: ParseContext): Promise<ParsedBook> {
  const base = (ctx?.bridgeBase || '').trim().replace(/\/+$/, '');
  if (!base) {
    throw new Error('解析 DJVU 需要连接书源服务，请先检查网络/书源连接后重试');
  }
  let res: Response;
  try {
    res = await fetch(`${base}/api/convert`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(ctx?.authToken ? { Authorization: `Bearer ${ctx.authToken}` } : {}),
      },
      body: JSON.stringify({ format: 'djvu', name, data: bytesToBase64(bytes) }),
    });
  } catch {
    throw new Error('解析 DJVU 需要连接书源服务，当前网络不可用或服务器无法访问');
  }
  let data: any = null;
  try {
    data = await res.json();
  } catch {
    throw new Error('DJVU 转换服务返回异常');
  }
  if (!data || data.ok === false) {
    throw new Error((data && data.error) || 'DJVU 解析失败');
  }
  const title = String(data.title || '').trim() || name.replace(/\.[^.]+$/, '') || '未命名';
  const author = String(data.author || '').trim();
  let chapters: Chapter[] = Array.isArray(data.chapters)
    ? (data.chapters as Array<{ t?: unknown; ps?: unknown }>)
        .map((c, i) => {
          const ps: string[] = Array.isArray(c.ps) ? c.ps.map((x: unknown) => String(x).trim()).filter(Boolean) : [];
          return { t: String(c.t || `第 ${i + 1} 页`), ps };
        })
        .filter((c) => c.ps.length)
        .map((c, i) => ({ t: c.t, meta: chapterMeta(i, c.ps), ps: c.ps }))
    : [];
  if (!chapters.length && typeof data.text === 'string' && data.text.trim()) {
    const ps = data.text
      .replace(/\r\n?/g, '\n')
      .split('\n')
      .map((x: string) => x.trim())
      .filter(Boolean);
    chapters = chaptersFromParagraphs(ps, title);
  }
  if (!chapters.length) {
    throw new Error('DJVU 没有可提取的文字层（可能是纯扫描版，需要 OCR）');
  }
  const chars = chapters.reduce((sum: number, c: Chapter) => sum + countChars(c.ps), 0);
  return {
    title,
    author,
    year: String(data.year || ''),
    pub: String(data.pub || ''),
    blurb: String(data.blurb || '').slice(0, 160),
    lang: String(data.lang || '中文'),
    chapters,
    chars,
  };
}