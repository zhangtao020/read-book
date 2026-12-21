import { Platform } from 'react-native';
import { downloadBook } from '../api/bridge';
import { parseBookFile } from './parse';
import type { Book, Chapter } from '../types';

export type ZlibDownloadPrepared = {
  ok: boolean;
  error?: string;
  name?: string;
  file?: string;
  book?: Book;
  chapters?: Chapter[];
};

/**
 * 通过 zlib 桥接下载书籍并解析正文（不落书架 / 不存正文，由调用方决定如何入库）。
 * 供找书详情、书架未下载书籍的阅读器下载入口共用。
 */
export async function prepareZlibBookDownload(book: Book, base: string): Promise<ZlibDownloadPrepared> {
  const cleanBase = base.trim().replace(/\/+$/, '');
  if (!cleanBase) return { ok: false, error: '当前未连接书源，无法下载' };
  const res = await downloadBook(cleanBase, book.id);
  if (!res.ok) return { ok: false, error: res.error || '下载失败' };

  const name = res.name || res.path?.split('/').pop() || book.title;
  let finalBook: Book = { ...book, source: 'zlib', progress: book.progress ?? 0, at: book.at ?? '' };
  let chapters: Chapter[] = [];
  try {
    const fileUrl = res.file ? `${cleanBase}${res.file}` : null;
    if (fileUrl) {
      const resp = await fetch(fileUrl);
      if (resp.ok) {
        const bytes = new Uint8Array(await resp.arrayBuffer());
        const lower = name.toLowerCase();
        if (lower.endsWith('.epub') || lower.endsWith('.txt')) {
          const parsed = await parseBookFile(name, bytes);
          chapters = parsed.parsed.chapters;
          finalBook = {
            ...finalBook,
            title: parsed.parsed.title || finalBook.title || book.title,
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
    }
  } catch {
    // 解析失败不阻断：仍可把书加入书架，只是暂时没有正文
  }
  return { ok: true, name, file: res.file, book: finalBook, chapters };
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