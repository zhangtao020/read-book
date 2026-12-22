import { initKf8File, initMobiFile } from '@lingo-reader/mobi-parser';
import type { ParsedBook } from './parse';
import { chapterMeta, countChars, findHtmlTitle, htmlToParagraphs } from './chapterSplit';

/**
 * MOBI / AZW3（KF8）解析，基于纯 JS 的 @lingo-reader/mobi-parser（foliate-js 移植）。
 * Web、Electron、Android、iOS 共用；带 DRM 的文件无法解析。
 */

function ensureObjectUrlShim() {
  // React Native 没有 URL.createObjectURL / 完整 Blob：图片资源在这里用不到，给个空实现避免解析器崩溃
  try {
    const g = globalThis as unknown as {
      URL?: { createObjectURL?: (b: unknown, t?: string) => string; revokeObjectURL?: (u: string) => void };
      Blob?: unknown;
    };
    if (!g.URL) g.URL = {};
    if (g.URL) {
      if (typeof g.URL.createObjectURL !== 'function') {
        g.URL.createObjectURL = () => 'blob:rn-unavailable';
      }
      if (typeof g.URL.revokeObjectURL !== 'function') {
        g.URL.revokeObjectURL = () => {};
      }
    }
    if (typeof g.Blob === 'undefined') {
      g.Blob = class {
        constructor(_parts?: unknown, _opts?: unknown) {}
      };
    }
  } catch {
    /* ignore */
  }
}

function authorLabel(author: unknown): string {
  if (Array.isArray(author)) return author.filter(Boolean).join(' / ');
  return typeof author === 'string' ? author : '';
}

function normalizeDate(raw: string): string {
  const m = /(\d{4})/.exec(raw || '');
  return m ? m[1] : '';
}

export async function parseMobi(bytes: Uint8Array, ext: 'MOBI' | 'AZW3', fallbackTitle: string): Promise<ParsedBook> {
  ensureObjectUrlShim();
  // 有的 .azw3 实际是旧 MOBI 容器，两种都试
  const tries: Array<'kf8' | 'mobi'> = ext === 'AZW3' ? ['kf8', 'mobi'] : ['mobi', 'kf8'];
  let lastError: unknown = null;

  for (const kind of tries) {
    let parser: { destroy?: () => void } | null = null;
    try {
      const book: any = kind === 'kf8' ? await initKf8File(bytes as any) : await initMobiFile(bytes as any);
      parser = book;
      const meta = book.getMetadata?.() || {};
      const spine = book.getSpine?.() || [];
      const title = String(meta.title || '').trim() || fallbackTitle || '未命名';
      const author = authorLabel(meta.author);
      const year = normalizeDate(String(meta.published || ''));
      const pub = String(meta.publisher || '').trim();
      const descRaw = String(meta.description || '');
      const blurb = htmlToParagraphs(descRaw).join(' ').slice(0, 160) || descRaw.replace(/<[^>]+>/g, '').trim().slice(0, 160);
      const langRaw = String(meta.language || '').toLowerCase();
      const lang = !langRaw ? '中文' : /^zh/.test(langRaw) ? '中文' : /^en/.test(langRaw) ? '英文' : langRaw;

      const chapters: ParsedBook['chapters'] = [];
      for (const item of spine) {
        let html = '';
        try {
          const processed = book.loadChapter?.(item.id);
          html = processed?.html || item.text || '';
        } catch {
          html = item.text || '';
        }
        if (!html) continue;
        const ps = htmlToParagraphs(html);
        if (!ps.length) continue;
        let t = findHtmlTitle(html);
        if (t && ps[0] === t) ps.shift();
        if (!ps.length) continue;
        if (!t) t = `第 ${chapters.length + 1} 章`;
        chapters.push({ t, meta: chapterMeta(chapters.length, ps), ps });
      }

      if (!chapters.length) throw new Error('MOBI/AZW3 里没有可读的正文（可能带 DRM 加密或仅图片）');
      if (chapters.length === 1 && chapters[0].t.startsWith('第 ')) {
        chapters[0].meta = `全文 ${countChars(chapters[0].ps).toLocaleString('en-US')} 字`;
      }
      const chars = chapters.reduce((sum, c) => sum + countChars(c.ps), 0);
      try {
        book.destroy?.();
      } catch {
        /* ignore */
      }
      return { title, author, year, pub, blurb, lang, chapters, chars };
    } catch (e) {
      lastError = e;
      try {
        parser?.destroy?.();
      } catch {
        /* ignore */
      }
      // 已经解析出明确原因（如正文为空）就不再换模式重试
      if (e instanceof Error && e.message.includes('没有可读的正文')) {
        if (kind === tries[tries.length - 1]) throw e;
        // 另一种模式可能能读出内容，继续试
      }
    }
  }

  const rawMsg = lastError instanceof Error ? lastError.message : '';
  if (/DRM|encrypt/i.test(rawMsg) || /Encryption Type|DRM/i.test(rawMsg)) {
    throw new Error('这本书带有 DRM 加密，无法解析');
  }
  throw new Error('无法读取这个 MOBI / AZW3 文件（文件损坏、带 DRM 加密或格式不受支持）');
}