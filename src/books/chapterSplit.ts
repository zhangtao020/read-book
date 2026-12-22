import type { Chapter } from '../types';

/** 各格式共用：从段落 / 纯文本切章 */

export function countChars(ps: string[]): number {
  return ps.join('').replace(/\s/g, '').length;
}

export function chapterMeta(index: number, ps: string[], single = false): string {
  const n = countChars(ps);
  return single ? `全文 ${n.toLocaleString('en-US')} 字` : `第 ${index + 1} 章 · 约 ${n} 字`;
}

const CN_DIGITS = '零一二三四五六七八九';
export function cnNum(n: number): string {
  if (n <= 0) return String(n);
  if (n < 10) return CN_DIGITS[n];
  if (n < 20) return '十' + (n % 10 ? CN_DIGITS[n % 10] : '');
  if (n <100) return CN_DIGITS[Math.floor(n / 10)] + '十' + (n % 10 ? CN_DIGITS[n % 10] : '');
  return String(n);
}

export const HEADING_RE =
  /^(第[0-9零一二三四五六七八九十百千万两]+[章节回卷部篇集].{0,26}|卷[一二三四五六七八九十百]+.{0,20}|序章.{0,20}|序言|自序|楔子|引子|尾声|后记|番外[ 0-9一二三四五六七八九十]{0,4}|(chapter|CHAPTER|Chapter)\s+([0-9]+|[IVXLC]+).{0,40})$/;

export function isHeadingLine(line: string): boolean {
  if (line.length > 42) return false;
  return HEADING_RE.test(line.trim());
}

/** 无章节标题时长文按约 4500 字分节；有标题则按标题分章 */
export function chaptersFromParagraphs(ps: string[], fallbackTitle: string): Chapter[] {
  const lines = ps.map((l) => l.replace(/[\t \u00a0]+/g, ' ').trim()).filter(Boolean);
  const marks: number[] = [];
  for (let i = 0; i < lines.length; i++) {
    if (isHeadingLine(lines[i])) marks.push(i);
  }

  const chapters: Chapter[] = [];
  if (marks.length > 0) {
    const preface = lines.slice(0, marks[0]);
    if (countChars(preface) >= 60) {
      chapters.push({ t: '卷首', meta: chapterMeta(chapters.length, preface), ps: preface });
    }
    for (let m = 0; m < marks.length; m++) {
      const start = marks[m];
      const end = m + 1 < marks.length ? marks[m + 1] : lines.length;
      const title = lines[start];
      let body = lines.slice(start + 1, end);
      if (!body.length && preface.length && m === 0) body = preface;
      if (!body.length) continue;
      chapters.push({ t: title, meta: chapterMeta(chapters.length, body), ps: body });
    }
    if (chapters.length) return chapters;
  }

  if (!lines.length) return [];
  const CHUNK = 4500;
  const chunks: string[][] = [];
  let cur: string[] = [];
  let size = 0;
  for (const p of lines) {
    if (cur.length && size + p.length > CHUNK) {
      chunks.push(cur);
      cur = [];
      size = 0;
    }
    cur.push(p);
    size += p.length;
  }
  if (cur.length) chunks.push(cur);
  if (chunks.length === 1) {
    chapters.push({
      t: fallbackTitle || '正文',
      meta: `全文 ${countChars(chunks[0]).toLocaleString('en-US')} 字`,
      ps: chunks[0],
    });
  } else {
    chunks.forEach((c, i) => {
      chapters.push({ t: `正文 · ${cnNum(i + 1)}`, meta: chapterMeta(i, c), ps: c });
    });
  }
  return chapters;
}

export const ENTITY_MAP: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  ensp: ' ',
  emsp: ' ',
  thinsp: ' ',
  mdash: '—',
  ndash: '–',
  hellip: '…',
  lsquo: '‘',
  rsquo: '’',
  ldquo: '“',
  rdquo: '”',
  middot: '·',
  copy: '©',
  times: '×',
  shy: '',
};

export function decodeXmlEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, code: string) => {
    if (code[0] === '#') {
      const n = code[1] === 'x' || code[1] === 'X' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      if (!Number.isFinite(n) || n <= 0 || n > 0x10ffff) return m;
      try {
        return String.fromCodePoint(n);
      } catch {
        return m;
      }
    }
    const v = ENTITY_MAP[code.toLowerCase()];
    return v !== undefined ? v : m;
  });
}

export function xmlText(fragment: string): string {
  return decodeXmlEntities(fragment.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
}

/** MOBI/KF8 等 HTML 章节 → 段落数组 */
export function htmlToParagraphs(html: string): string[] {
  let s = html;
  s = s.replace(/<!--[\s\S]*?-->/g, ' ');
  s = s.replace(/<(script|style|head|svg)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ');
  s = s.replace(/<rt\b[^>]*>[\s\S]*?<\/rt>/gi, '');
  s = s.replace(/<rp\b[^>]*>[\s\S]*?<\/rp>/gi, '');
  s = s.replace(/<(br)\b[^>]*\/?>/gi, '\n');
  s = s.replace(
    /<\/(p|div|h[1-6]|li|tr|section|article|blockquote|pre|dd|dt|figcaption|table|ul|ol|header|footer)\s*>/gi,
    '\n'
  );
  s = s.replace(
    /<(p|div|h[1-6]|li|tr|section|article|blockquote|pre|dd|dt|figcaption|header|footer)\b[^>]*>/gi,
    '\n'
  );
  s = s.replace(/<[^>]+>/g, '');
  s = decodeXmlEntities(s);
  const out: string[] = [];
  for (const raw of s.split(/\r?\n/)) {
    const line = raw.replace(/[\t \u00a0\u3000]+/g, ' ').trim();
    if (!line) continue;
    if (!/[\u3400-\u9fffA-Za-z0-9]/.test(line)) continue;
    out.push(line);
  }
  return out;
}

export function findHtmlTitle(html: string): string {
  const h = /<h[1-3]\b[^>]*>([\s\S]*?)<\/h[1-3]>/i.exec(html);
  if (h) {
    const t = xmlText(h[1]);
    if (t && t.length <= 80) return t;
  }
  const title = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  if (title) {
    const t = xmlText(title[1]);
    if (t && t.length <= 80) return t;
  }
  return '';
}