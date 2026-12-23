import { Platform } from 'react-native';
import type { Chapter } from '../types';
import { LINE_SPACING_DEFAULT } from './prefs';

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
  /** 行间距倍数（行高 = 字号 × lineSpacing），缺省 1.6 */
  lineSpacing?: number;
};

/** 滚动模式：整章折行后的排版结果（不做按页切分） */
export type ScrollChapterLayout = {
  chapterIndex: number;
  lines: string[];
  metas: LineMeta[];
};

export type ScrollLayout = {
  chapters: ScrollChapterLayout[];
  lineHeight: number;
};

export type ScrollLayoutOptions = {
  width: number;
  fontSize: number;
  fontFamily: string;
  lineSpacing?: number;
};

const HEAD_HEIGHT = 84;
const CJK_RE = /[\u2E80-\u9FFF\uAC00-\uD7AF\uF900-\uFAFF\uFF00-\uFFEF]/;
/** 中文书里常见的全角标点（引号、破折号、省略号），在 iOS 中文字体里同样占满一格 */
const WIDE_PUNCT_RE = /[\u2014\u2015\u2018\u2019\u201c\u201d\u2026]/;
const ZERO_WIDTH_RE = /[\u0300-\u036f\u200b-\u200f\u202a-\u202e\u2060\ufeff]/;

/** 行高：字号 × 行间距倍数（最小 20） */
export function lineHeightFor(fontSize: number, lineSpacing?: number): number {
  const ratio = lineSpacing && lineSpacing > 0 ? lineSpacing : LINE_SPACING_DEFAULT;
  return Math.max(20, Math.round(fontSize * ratio));
}

function isWideChar(ch: string): boolean {
  return CJK_RE.test(ch);
}

/**
 * 非 Web 的保守宽度估算（与 Web 的 canvas 测量保持接近）。
 * iOS / Android 没有 canvas 同步测量，估宽必须“宁宽勿窄”：一旦估算比实际字形窄，
 * 预折好的行会在原生 Text 里二次折行，分页页底被裁、滚动模式章节高度算短就会和下一章文字重叠。
 */
function fallbackCharWidth(ch: string, fontSize: number): number {
  const code = ch.charCodeAt(0);
  if (ch === '\t') return fontSize * 2;
  if (ch === ' ') return fontSize * 0.33;
  if (code >= 0xd800 && code <= 0xdfff) {
    // 代理区：单个码元按 0.66em 估，完整 emoji 两个码元约 1.32em
    return ch.length >= 2 ? fontSize * 1.32 : fontSize * 0.66;
  }
  if (ZERO_WIDTH_RE.test(ch)) return 0;
  if (isWideChar(ch) || WIDE_PUNCT_RE.test(ch)) return fontSize;
  if (/[ilI.,'`!:;|]/.test(ch)) return fontSize * 0.34;
  if (/[mwMW@#%&]/.test(ch)) return fontSize * 0.9;
  if (/[A-Z]/.test(ch)) return fontSize * 0.68;
  if (/[a-z]/.test(ch)) return fontSize * 0.54;
  if (/[0-9]/.test(ch)) return fontSize * 0.58;
  if (/[()[\]{}/\\\-+=<>?~"^*_]/.test(ch)) return fontSize * 0.42;
  return fontSize * 0.62;
}

/** 原生端折行时额外留一点安全余量，抵消字体度量/字距误差，防止原生 Text 二次换行 */
function wrapWidthFor(safeWidth: number, fontSize: number): number {
  if (Platform.OS === 'web') return safeWidth;
  return Math.max(80, safeWidth - Math.max(6, fontSize * 0.5));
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

/** 字符宽度查找表：按字符编码缓存（BMP 直接数组命中，长书折行提速明显） */
type CharWidth = (ch: string, code: number) => number;

function createCharWidth(fontSize: number, fontFamily: string): CharWidth {
  const table = new Float32Array(65536);
  const measure = createMeasurer(fontSize, fontFamily);
  return (ch: string, code: number) => {
    if (code >= 0xd800 && code <= 0xdfff) {
      // 代理区（emoji 等非 BMP 字符）：按单字符现测，避免查到半个码元
      return measure(ch) || fallbackCharWidth(ch, fontSize);
    }
    let w = table[code];
    if (w === 0) {
      w = measure(ch) || fallbackCharWidth(ch, fontSize);
      if (w > 0) table[code] = w;
    }
    return w;
  };
}

/** 段落空白归一化结果缓存：与字号 / 行间距无关，同一章节重排时直接复用（长书改字号不必反复正则处理整本正文） */
const normCache = new WeakMap<Chapter, string[]>();
function normalizedParas(chapter: Chapter): string[] {
  const cached = normCache.get(chapter);
  if (cached) return cached;
  const raw = chapter.ps || [];
  const out = raw.map((s) => String(s ?? '').replace(/\s+/g, ' ').trim());
  normCache.set(chapter, out);
  return out;
}

/** 按行宽把一段文字折成视觉行；首行加两格全角缩进，同时记录每行对应的字符区间 */
function wrapParagraph(
  pIndex: number,
  body: string,
  maxWidth: number,
  charWidth: CharWidth,
  fontSize: number,
  outLines: string[],
  outMetas: LineMeta[]
): void {
  if (!body) return;

  const INDENT = '　　';
  const source = INDENT + body;
  const srcLen = source.length;

  const pushLine = (srcStart: number, srcEnd: number) => {
    if (srcEnd <= srcStart) return;
    const text = source.slice(srcStart, srcEnd);
    const s = Math.max(0, Math.min(body.length, srcStart - INDENT.length));
    const e = Math.max(s, Math.min(body.length, srcEnd - INDENT.length));
    outLines.push(text);
    outMetas.push({ p: pIndex, s, e });
  };

  let lineStart = 0;
  let lineW = 0;
  for (let i = 0; i < srcLen; i++) {
    const code = source.charCodeAt(i);
    const w = charWidth(source[i], code);
    if (i > lineStart && lineW + w > maxWidth) {
      pushLine(lineStart, i);
      if (code === 32) {
        // 行尾空格直接丢弃，不在下一行开头保留
        lineStart = i + 1;
        lineW = 0;
      } else {
        lineStart = i;
        lineW = w;
      }
    } else {
      lineW += w;
    }
  }
  pushLine(lineStart, srcLen);
}

/**
 * Kindle 式分页：按当前屏幕宽高、字号、字体把整本书切成固定页面。
 * 每章从新页开始，第一页预留章节标题与副标题高度；正文按视觉行切页。
 */
export function paginateBook(chapters: Chapter[], opts: PaginateOptions): PagedBook {
  const width = Math.max(120, opts.width);
  const height = Math.max(120, opts.height);
  const fontSize = opts.fontSize;
  const lineHeight = lineHeightFor(fontSize, opts.lineSpacing);
  const safeWidth = Math.max(80, width - 4);
  const wrapWidth = wrapWidthFor(safeWidth, fontSize);
  const charWidth = createCharWidth(fontSize, opts.fontFamily);

  const firstCap = Math.max(1, Math.floor((height - HEAD_HEIGHT) / lineHeight));
  const normalCap = Math.max(1, Math.floor(height / lineHeight));

  const pages: ReaderPage[] = [];
  const chapterStarts: number[] = [];
  const chapterPageCounts: number[] = [];

  chapters.forEach((chapter, chapterIndex) => {
    const lines: string[] = [];
    const metas: LineMeta[] = [];
    const paras = normalizedParas(chapter);
    paras.forEach((para, pIdx) => {
      wrapParagraph(pIdx, para, wrapWidth, charWidth, fontSize, lines, metas);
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

/**
 * 从已算好的分页结果还原滚动模式排版：章节折行与 metas 与分页完全一致，
 * 只是把每章被切开的行重新拼回整章，避免切换滚动模式时对整本书重复折行。
 */
export function scrollLayoutFromPaged(paged: PagedBook, chapterCount: number): ScrollLayout {
  const list: ScrollChapterLayout[] = [];
  for (let i = 0; i < chapterCount; i++) {
    list.push({ chapterIndex: i, lines: [], metas: [] });
  }
  for (const page of paged.pages) {
    const ch = list[page.chapterIndex];
    if (!ch) continue;
    for (let i = 0; i < page.lines.length; i++) {
      ch.lines.push(page.lines[i]);
      ch.metas.push(page.metas[i] ?? { p: 0, s: 0, e: 0 });
    }
  }
  for (const ch of list) {
    if (!ch.lines.length) {
      ch.lines.push('');
      ch.metas.push({ p: 0, s: 0, e: 0 });
    }
  }
  return { chapters: list, lineHeight: paged.lineHeight };
}

/**
 * 上下滚动模式排版（独立入口，按给定章列表整本折行，不按屏幕高度切页）。
 * 阅读器内切换滚动模式优先使用 scrollLayoutFromPaged 复用已有分页结果。
 */
export function layoutScrollBook(chapters: Chapter[], opts: ScrollLayoutOptions): ScrollLayout {
  const width = Math.max(120, opts.width);
  const fontSize = opts.fontSize;
  const lineHeight = lineHeightFor(fontSize, opts.lineSpacing);
  const safeWidth = Math.max(80, width - 4);
  const wrapWidth = wrapWidthFor(safeWidth, fontSize);
  const charWidth = createCharWidth(fontSize, opts.fontFamily);
  const list: ScrollChapterLayout[] = chapters.map((chapter, chapterIndex) => {
    const lines: string[] = [];
    const metas: LineMeta[] = [];
    normalizedParas(chapter).forEach((para, pIdx) => {
      wrapParagraph(pIdx, para, wrapWidth, charWidth, fontSize, lines, metas);
    });
    if (!lines.length) {
      lines.push('');
      metas.push({ p: 0, s: 0, e: 0 });
    }
    return { chapterIndex, lines, metas };
  });
  return { chapters: list, lineHeight };
}

/** 找到滚动布局中某章某段某字符偏移所在的行号（用于听书高亮定位与自动滚动） */
export function findScrollLine(layout: ScrollLayout, chapterIndex: number, p: number, offset: number): number {
  const ch = layout.chapters[chapterIndex];
  if (!ch) return -1;
  let fallback = -1;
  for (let i = 0; i < ch.metas.length; i++) {
    const meta = ch.metas[i];
    if (meta.p !== p) continue;
    if (fallback < 0) fallback = i;
    if (offset >= meta.s && offset < meta.e) return i;
  }
  return fallback >= 0 ? fallback : 0;
}