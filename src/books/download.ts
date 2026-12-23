import { Platform } from 'react-native';
import { downloadBook } from '../api/bridge';
import { parseBookFile } from './parse';
import { pickBookTitle } from './title';
import type { Book, Chapter } from '../types';

export type DownloadStage = 'request' | 'downloading' | 'parsing' | 'saving' | 'done';

export type DownloadProgress = {
  stage: DownloadStage;
  /** 可选的自定义说明（例如换设备从云端读取正文） */
  label?: string;
  loaded?: number;
  total?: number;
  /** 0-100，未知总大小时省略 */
  percent?: number;
};

export type ZlibDownloadPrepared = {
  ok: boolean;
  error?: string;
  name?: string;
  file?: string;
  book?: Book;
  chapters?: Chapter[];
  /** 原始文件字节，供下载完成后再次保存 / iOS 分享面板存到「文件」 */
  bytes?: Uint8Array;
  mime?: string;
};

function report(onProgress: ((p: DownloadProgress) => void) | undefined, p: DownloadProgress) {
  if (!onProgress) return;
  try {
    onProgress(p);
  } catch {
    // 进度回调失败不影响下载
  }
}

export function mimeForFileName(name: string): string {
  const lower = name.toLowerCase();
  if (lower.endsWith('.epub')) return 'application/epub+zip';
  if (lower.endsWith('.txt')) return 'text/plain;charset=utf-8';
  if (lower.endsWith('.pdf')) return 'application/pdf';
  if (lower.endsWith('.mobi') || lower.endsWith('.prc')) return 'application/x-mobipocket-ebook';
  if (lower.endsWith('.azw3') || lower.endsWith('.azw')) return 'application/vnd.amazon.ebook';
  if (lower.endsWith('.fb2')) return 'application/x-fictionbook+xml';
  if (lower.endsWith('.djvu') || lower.endsWith('.djv')) return 'image/vnd.djvu';
  if (lower.endsWith('.rtf')) return 'application/rtf';
  return 'application/octet-stream';
}

const BOOK_FILE_RE = /\.(epub|txt|pdf|mobi|azw3|azw|prc|fb2|djvu|djv|rtf)$/i;

function normalizeBookExt(ext: string): string {
  const e = (ext || '').trim().toLowerCase().replace(/^\./, '');
  if (e === 'azw' || e === 'prc') return 'azw3';
  if (e === 'djv') return 'djvu';
  return e;
}

/** 清理文件名中的系统非法字符，保留可读书名 */
export function safeFileName(raw: string): string {
  const cleaned = String(raw || '')
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[. ]+|[. ]+$/g, '')
    .trim();
  return (cleaned || '未命名').slice(0, 120);
}

function basenameOf(p: string | undefined): string {
  if (!p) return '';
  const raw = p.split(/[\\/]/).pop() || '';
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

/** 根据桥接返回的文件名 / 路径推断最终下载文件名（保留原始扩展名） */
export function resolveBookDownloadName(
  book: Pick<Book, 'title' | 'ext'>,
  res: { name?: string; path?: string; file?: string }
): string {
  const pathName = basenameOf(res.path);
  const fileUrlName = basenameOf(res.file);
  const nameWithExt = [res.name || '', pathName, fileUrlName].find((n) => BOOK_FILE_RE.test(n));
  let name = nameWithExt || res.name || pathName || book.title;
  if (!BOOK_FILE_RE.test(name)) {
    const guessed = (fileUrlName.match(BOOK_FILE_RE) || pathName.match(BOOK_FILE_RE) || [])[0];
    const bookExt = normalizeBookExt(book.ext || '');
    if (guessed) name = `${name}${guessed.toLowerCase()}`;
    else if (bookExt) name = `${name}.${bookExt}`;
  }
  const extMatch = name.match(/\.[A-Za-z0-9]{1,8}$/);
  if (extMatch) {
    const ext = extMatch[0].toLowerCase();
    return `${safeFileName(name.slice(0, -extMatch[0].length))}${ext}`;
  }
  return safeFileName(name);
}

/** 把已解析章节拼成可读的 TXT 字节（用于没有保留原始文件时的兜底导出） */
export function chaptersToTxtBytes(chapters: Chapter[], title?: string): Uint8Array {
  const blocks: string[] = [];
  for (const c of chapters) {
    const head = String(c.t || '').trim();
    const body = (c.ps || [])
      .map((p) => String(p || '').replace(/\r\n/g, '\n'))
      .filter((p) => p.trim())
      .join('\n\n');
    const block = [head, body].filter(Boolean).join('\n\n');
    if (block) blocks.push(block);
  }
  const bookTitle = String(title || '').trim();
  const text = `${[bookTitle, ...blocks].filter(Boolean).join('\n\n\n')}\n`;
  return new TextEncoder().encode(text);
}

/** 当前 Web 端运行环境，用于提示原始文件实际保存位置 */
export function webSavePlatform(): 'ios' | 'android' | 'desktop' | 'native' {
  if (Platform.OS !== 'web') return 'native';
  const nav: any = typeof navigator !== 'undefined' ? navigator : null;
  const ua = String(nav?.userAgent || '');
  if (/iPad|iPhone|iPod/i.test(ua) || (nav?.platform === 'MacIntel' && Number(nav?.maxTouchPoints) > 1)) return 'ios';
  if (/Android/i.test(ua)) return 'android';
  return 'desktop';
}

function triggerBlobDownload(name: string, bytes: Uint8Array, mime: string) {
  const url = URL.createObjectURL(new Blob([bytes as any], { type: mime }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => {
    try {
      URL.revokeObjectURL(url);
    } catch {
      // 忽略
    }
  }, 60000);
}

/**
 * 保存原始书籍文件到设备：
 * - iPhone / iPad：用系统分享面板，用户可选「存储到“文件”」，明确知道存到哪里；
 * - 其他 Web：走浏览器下载（Android 保存到 Download，电脑保存到浏览器默认下载目录）。
 */
export async function saveOriginalFile(
  name: string,
  bytes: Uint8Array | undefined,
  fallback?: { url?: string; mime?: string }
): Promise<{ ok: boolean; method?: 'share' | 'download' | 'none'; canceled?: boolean; error?: string }> {
  if (Platform.OS !== 'web' || typeof document === 'undefined') {
    return { ok: false, method: 'none', error: '当前端不支持导出原始文件' };
  }
  const mime = fallback?.mime || mimeForFileName(name);
  const nav: any = typeof navigator !== 'undefined' ? navigator : null;
  if (webSavePlatform() === 'ios' && bytes && nav?.share && typeof File !== 'undefined') {
    try {
      const file = new File([bytes as any], name, { type: mime });
      if (!nav.canShare || nav.canShare({ files: [file] })) {
        await nav.share({ files: [file], title: name });
        return { ok: true, method: 'share' };
      }
    } catch (e: any) {
      if (e && e.name === 'AbortError') return { ok: false, canceled: true, method: 'share' };
      // 分享不可用时继续兜底走浏览器下载
    }
  }
  if (bytes && bytes.length) {
    triggerBlobDownload(name, bytes, mime);
    return { ok: true, method: 'download' };
  }
  if (fallback?.url) {
    const a = document.createElement('a');
    a.href = fallback.url;
    a.download = name;
    a.rel = 'noopener';
    document.body.appendChild(a);
    a.click();
    a.remove();
    return { ok: true, method: 'download' };
  }
  return { ok: false, method: 'none', error: '原始文件内容不可用，请重新下载' };
}

async function readResponseBytes(
  resp: Response,
  knownTotal: number,
  onProgress?: (p: DownloadProgress) => void
): Promise<Uint8Array> {
  const headerTotal = Number(resp.headers?.get?.('content-length') || 0) || 0;
  const total = headerTotal > 0 ? headerTotal : knownTotal > 0 ? knownTotal : 0;
  const body: any = (resp as any).body;
  if (body && typeof body.getReader === 'function') {
    const reader = body.getReader();
    const chunks: Uint8Array[] = [];
    let loaded = 0;
    report(onProgress, { stage: 'downloading', loaded: 0, total, percent: total ? 0 : undefined });
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value && value.length) {
        chunks.push(value);
        loaded += value.length;
        report(onProgress, {
          stage: 'downloading',
          loaded,
          total,
          percent: total > 0 ? Math.min(99, Math.round((loaded / total) * 100)) : undefined,
        });
      }
    }
    const out = new Uint8Array(loaded);
    let offset = 0;
    for (const chunk of chunks) {
      out.set(chunk, offset);
      offset += chunk.length;
    }
    if (total > 0 && loaded >= total) report(onProgress, { stage: 'downloading', loaded, total, percent: 100 });
    return out;
  }
  const bytes = new Uint8Array(await resp.arrayBuffer());
  report(onProgress, { stage: 'downloading', loaded: bytes.length, total: total || bytes.length, percent: 100 });
  return bytes;
}

/**
 * 通过 zlib 桥接下载书籍并解析正文（不落书架 / 不存正文，由调用方决定如何入库）。
 * 供找书详情、书架未下载书籍的阅读器下载入口共用；onProgress 会报告下载、解析阶段与字节进度。
 */
export async function prepareZlibBookDownload(
  book: Book,
  base: string,
  onProgress?: (p: DownloadProgress) => void,
  authToken?: string
): Promise<ZlibDownloadPrepared> {
  const cleanBase = base.trim().replace(/\/+$/, '');
  if (!cleanBase) return { ok: false, error: '当前未连接书源，无法下载' };
  report(onProgress, { stage: 'request' });
  const res = await downloadBook(cleanBase, book.id);
  if (!res.ok) return { ok: false, error: res.error || '下载失败' };

  const name = resolveBookDownloadName(book, res);
  let finalBook: Book = {
    ...book,
    title: pickBookTitle(book.title),
    source: 'zlib',
    progress: book.progress ?? 0,
    at: book.at ?? '',
  };
  let chapters: Chapter[] = [];
  let rawBytes: Uint8Array | undefined;
  try {
    const fileUrl = res.file ? `${cleanBase}${res.file}` : null;
    if (fileUrl) {
      const resp = await fetch(fileUrl);
      if (resp.ok) {
        const bytes = await readResponseBytes(resp, Number(res.size) || 0, onProgress);
        rawBytes = bytes;
        report(onProgress, { stage: 'parsing' });
        // 让 React 先把「正在解析」画出来，再开始同步解析大文件
        await new Promise((resolve) => setTimeout(resolve, 0));
        const parsed = await parseBookFile(name, bytes, { bridgeBase: cleanBase, authToken });
        chapters = parsed.parsed.chapters;
        // 书源搜索 / 书架里的书名优先；只有已知书名缺失或为「未命名」时才回退到文件内元数据
        finalBook = {
          ...finalBook,
          title: pickBookTitle(finalBook.title || book.title, parsed.parsed.title),
          author: parsed.parsed.author || finalBook.author || book.author,
          year: parsed.parsed.year || finalBook.year,
          pub: parsed.parsed.pub || finalBook.pub,
          blurb: parsed.parsed.blurb || finalBook.blurb,
          lang: parsed.parsed.lang || finalBook.lang,
          pages: finalBook.pages || chapters.length,
          chars: parsed.parsed.chars,
          source: 'zlib',
        };
      }
    }
  } catch {
    // 解析失败不阻断：仍可把书加入书架，只是暂时没有正文
  }
  return {
    ok: true,
    name,
    file: res.file,
    book: finalBook,
    chapters,
    bytes: rawBytes,
    mime: mimeForFileName(name),
  };
}

/** Web / H5 下载时顺带触发浏览器原始文件保存；原生端无操作 */
export function triggerWebFileDownload(base: string, file: string | undefined, name: string) {
  if (Platform.OS !== 'web' || !file || typeof document === 'undefined') return;
  const cleanBase = base.trim().replace(/\/+$/, '');
  const a = document.createElement('a');
  a.href = `${cleanBase}${file}`;
  a.download = name;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
}