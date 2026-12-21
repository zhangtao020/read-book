import { Platform } from 'react-native';
import type { Chapter } from '../types';

/** 视觉行与原文段落的对应关系：p = 段落下标，s/e = 在归一化段落文本中的起止字符偏移 */
export type LineMeta = { p: number; s: number; e: number };

export type ReaderPage = {
  /** 整本书里的扁平页码 */
  flatIndex: number;
  chapterIndex: number;
  /** 当前章内的页码（从 0 开始） */
  pageIndex: number;
  /** 当前章总页数 */
  pageCount: number;
  /** 本章第一页：渲染章节标题与副标题 */
  showChapterHead: boolean;
  /** 当前页的正文行（已按行宽切好，含段首缩进） */
  lines: string[];
  /** 每一行对应的原文段落与字符区间，用于朗读高亮定位 */
  metas: LineMeta[];
};

export type PagedBook = {
  pages: ReaderPage[];
  chapterStarts: number[];
  chapterPageCounts: number[];
  lineHeight: number;
};

export type PaginateOptions = {
  width: number;
  height: number;
  fontSize: number;
  fontFamily: string;
};

const HEAD_HEIGHT = 84;
const CJK_RE = /[\u2E80-\u9FFF\uF900-\uFAFF\uFF00-\uFFEF]/;

function isWideChar(ch: string): boolean {
  return CJK_RE.test(ch);
}

/** 非 Web 的保守宽度估算（与 Web 的 canvas 测量保持接近） */
function fallbackCharWidth(ch: string, fontSize: number): number {
  if (ch === '\t') return fontSize * 2;
  if (ch === ' ') return fontSize * 0.3;
  if (isWideChar(ch)) return fontSize;
  if (/[ilI.,'`!:;|]/.test(ch)) return fontSize * 0.3;
  if (/[mwMW@#%&]/.test(ch)) return fontSize * 0.82;
  return fontSize * 0.56;
}

type Measurer = (text: string) => number;

function createMeasurer(fontSize: number, fontFamily: string): Measurer {
  if (Platform.OS === 'web' && typeof document !== 'undefined') {
    try {
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.font = `${fontSize}px ${fontFamily}`;
        const cache = new Map<string, number>();
        return (text: string) => {
          if (!text) return 0;
          if (cache.has(text)) return cache.get(text)!;
          const w = ctx.measureText(text).width;
          cache.set(text, w);
          return w;
        };
      }
    } catch {
      // 测量失败时回退到估算
    }
  }
  return (text: string) => {
    let w = 0;
    for (const ch of text) w += fallbackCharWidth(ch, fontSize);
    return w;
  };
}

/** 按行宽把一段文字折成视觉行；首行加两格全角缩进，同时记录每行对应的字符区间 */
function wrapParagraph(
  pIndex: number,
  raw: string,
  maxWidth: number,
  measure: Measurer,
  fontSize: number,
  outLines: string[],
  outMetas: LineMeta[]
): void {
  // 与 splitChunks 相同的空白归一化，保证行偏移与朗读句的 s/e 一致
  const body = (raw ?? '').replace(/\s+/g, ' ').trim();
  if (!body) return;

  const INDENT = '　　';
  const source = INDENT + body;
  const cache = new Map<string, number>();
  const charW = (ch: string) => {
    const hit = cache.get(ch);
    if (hit !== undefined) return hit;
    const w = measure(ch) || fallbackCharWidth(ch, fontSize);
    cache.set(ch, w);
    return w;
  };

  const pushLine = (text: string, srcStart: number, srcEnd: number) => {
    if (!text) return;
    const s = Math.max(0, Math.min(body.length, srcStart - INDENT.length));
    const e = Math.max(s, Math.min(body.length, srcEnd - INDENT.length));
    outLines.push(text);
    outMetas.push({ p: pIndex, s, e });
  };

  let line = '';
  let lineW = 0;
  let lineStart = 0;
  for (let i = 0; i < source.length; i++) {
    const ch = source[i];
    const w = charW(ch);
    if (line && lineW + w > maxWidth) {
      pushLine(line, lineStart, i);
      line = ch === ' ' ? '' : ch;
      lineW = line ? charW(line) : 0;
      lineStart = ch === ' ' ? i + 1 : i;
    } else {
      line += ch;
      lineW += w;
    }
  }
  if (line) pushLine(line, lineStart, source.length);
}

/**
 * Kindle 式分页：按当前屏幕宽高、字号、字体把整本书切成固定页面。
 * 每章从新页开始，第一页预留章节标题与副标题高度；正文按视觉行切页。
 */
export function paginateBook(chapters: Chapter[], opts: PaginateOptions): PagedBook {
  const width = Math.max(120, opts.width);
  const height = Math.max(120, opts.height);
  const fontSize = opts.fontSize;
  const lineHeight = Math.max(20, Math.round(fontSize * 1.95));
  const safeWidth = Math.max(80, width - 4);
  const measure = createMeasurer(fontSize, opts.fontFamily);

  const firstCap = Math.max(1, Math.floor((height - HEAD_HEIGHT) / lineHeight));
  const normalCap = Math.max(1, Math.floor(height / lineHeight));

  const pages: ReaderPage[] = [];
  const chapterStarts: number[] = [];
  const chapterPageCounts: number[] = [];

  chapters.forEach((chapter, chapterIndex) => {
    const lines: string[] = [];
    const metas: LineMeta[] = [];
    (chapter.ps || []).forEach((para, pIdx) => {
      wrapParagraph(pIdx, para, safeWidth, measure, fontSize, lines, metas);
    });
    if (!lines.length) {
      lines.push('');
      metas.push({ p: 0, s: 0, e: 0 });
    }

    chapterStarts[chapterIndex] = pages.length;
    let cursor = 0;
    let pageIndex = 0;
    while (cursor < lines.length || pageIndex === 0) {
      const capacity = pageIndex === 0 ? firstCap : normalCap;
      const slice = lines.slice(cursor, cursor + capacity);
      pages.push({
        flatIndex: pages.length,
        chapterIndex,
        pageIndex,
        pageCount: 1,
        showChapterHead: pageIndex === 0,
        lines: slice,
        metas: metas.slice(cursor, cursor + capacity),
      });
      cursor += slice.length;
      pageIndex += 1;
      if (cursor >= lines.length) break;
    }
    const start = chapterStarts[chapterIndex];
    chapterPageCounts[chapterIndex] = Math.max(1, pages.length - start);
    for (let i = start; i < pages.length; i++) {
      pages[i].pageIndex = i - start;
      pages[i].pageCount = pages.length - start;
    }
  });

  return {
    pages: pages.map((p, i) => ({
      ...p,
      flatIndex: i,
      pageCount: chapterPageCounts[p.chapterIndex] || 1,
      pageIndex: i - (chapterStarts[p.chapterIndex] || 0),
    })),
    chapterStarts,
    chapterPageCounts,
    lineHeight,
  };
}

/** 根据上次保存的百分比与章节名，找到新分页下的起始页 */
export function findStartPage(
  paged: PagedBook,
  chapters: Chapter[],
  progress?: number,
  at?: string
): number {
  const total = chapters.length || 1;
  const startPct = progress && progress > 0 && progress < 100 ? progress : progress === 100 ? 100 : 0;
  const atIndex = at ? chapters.findIndex((c) => c.t === at) : -1;
  let chapterIndex: number;
  let innerPct: number;
  if (atIndex >= 0) {
    chapterIndex = atIndex;
    innerPct = Math.max(0, Math.min(100, (startPct / 100) * total * 100 - chapterIndex * 100));
  } else {
    const pos = (startPct / 100) * total;
    chapterIndex = Math.min(total - 1, Math.max(0, Math.floor(pos)));
    innerPct = Math.max(0, Math.min(100, (pos - chapterIndex) * 100));
  }
  const count = Math.max(1, paged.chapterPageCounts[chapterIndex] || 1);
  const local = count <= 1 ? 0 : Math.min(count - 1, Math.max(0, Math.round((innerPct / 100) * (count - 1))));
  return Math.min(
    Math.max(0, paged.pages.length - 1),
    (paged.chapterStarts[chapterIndex] || 0) + local
  );
}

/** 找到某章某段某字符偏移所在的页（用于听书时自动翻页跟随朗读） */
export function findPageAt(paged: PagedBook, chapterIndex: number, p: number, offset: number): number {
  const start = paged.chapterStarts[chapterIndex];
  const count = paged.chapterPageCounts[chapterIndex] || 0;
  if (start === undefined || count <= 0) return -1;
  let fallback = -1;
  const end = Math.min(paged.pages.length, start + count);
  for (let i = start; i < end; i++) {
    const metas = paged.pages[i].metas;
    if (!metas) continue;
    for (let m = 0; m < metas.length; m++) {
      const meta = metas[m];
      if (meta.p !== p) continue;
      if (fallback < 0) fallback = i;
      if (offset >= meta.s && offset < meta.e) return i;
    }
  }
  return fallback >= 0 ? fallback : start;
}

/** 页面进度：章首页 ≈ 章起点，章末页 ≈ 下一章起点，全书最后一页为 100% */
export function pageProgress(page: ReaderPage, totalChapters: number): number {
  const total = Math.max(1, totalChapters);
  let inner: number;
  if (page.pageCount <= 1) {
    inner = page.chapterIndex >= total - 1 ? 1 : 0;
  } else {
    inner = page.pageIndex / (page.pageCount - 1);
  }
  return Math.max(0, Math.min(100, Math.round(((page.chapterIndex + inner) / total) * 100)));
}