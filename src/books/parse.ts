import JSZip from 'jszip';
import type { Chapter } from '../types';
import { parseFb2 } from './parseFb2';
import { parseRtf } from './parseRtf';
import { parseMobi } from './parseMobi';
import { parsePdf } from './parsePdf';
import { parseDjvu, type ParseContext } from './parseDjvu';

export type BookFormat = 'EPUB' | 'TXT' | 'PDF' | 'MOBI' | 'AZW3' | 'FB2' | 'DJVU' | 'RTF';

/**
 * 本地书籍解析：
 * - EPUB（zip + OPF + XHTML）、TXT（UTF-8 / GBK 自动判断）
 * - PDF（文字层提取）、MOBI / AZW3（KF8）、FB2、RTF
 * - DJVU（经桥接服务 djvu-rs 提取文字层）
 * 全部由各端共用；不处理带 DRM 的电子书；扫描版 PDF/DJVU 不含文字层会明确提示。
 */

export type ParsedBook = {
  title: string;
  author: string;
  year: string;
  pub: string;
  blurb: string;
  lang: string;
  chapters: Chapter[];
  chars: number;
};

/* ------------------------------------------------------------------ */
/* 文本解码                                                            */
/* ------------------------------------------------------------------ */

/** 纯 JS 的 UTF-8 解码，供没有 TextDecoder 的运行时兜底 */
function utf8Decode(bytes: Uint8Array): string {
  let out = '';
  let i = 0;
  const n = bytes.length;
  while (i < n) {
    const b = bytes[i++];
    if (b < 0x80) {
      out += String.fromCharCode(b);
    } else if (b >= 0xc0 && b < 0xe0 && i < n) {
      out += String.fromCharCode(((b & 0x1f) << 6) | (bytes[i++] & 0x3f));
    } else if (b >= 0xe0 && b < 0xf0 && i + 1 < n) {
      out += String.fromCharCode(((b & 0x0f) << 12) | ((bytes[i++] & 0x3f) << 6) | (bytes[i++] & 0x3f));
    } else if (b >= 0xf0 && b < 0xf8 && i + 2 < n) {
      const cp =
        (((b & 0x07) << 18) | ((bytes[i++] & 0x3f) << 12) | ((bytes[i++] & 0x3f) << 6) | (bytes[i++] & 0x3f)) -
        0x10000;
      out += String.fromCharCode(0xd800 + (cp >> 10), 0xdc00 + (cp & 0x3ff));
    } else {
      out += '\uFFFD';
    }
  }
  return out;
}

function tryDecode(bytes: Uint8Array, encoding: string, fatal = false): string | null {
  try {
    if (typeof TextDecoder === 'undefined') return null;
    return new TextDecoder(encoding, { fatal }).decode(bytes);
  } catch {
    return null;
  }
}

/** 先按 UTF-8 严格解码，失败再看是不是 GBK（国内很多 TXT 是 GBK） */
export function decodeText(bytes: Uint8Array): string {
  const buf = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? bytes.subarray(3) : bytes;
  const utf8 = tryDecode(buf, 'utf-8', true);
  if (utf8 !== null) return stripBom(utf8);
  // UTF-16 BOM
  if (buf[0] === 0xff && buf[1] === 0xfe) {
    const u16 = tryDecode(buf, 'utf-16le');
    if (u16 !== null) return stripBom(u16);
  }
  const gbk = tryDecode(buf, 'gbk');
  if (gbk !== null) return stripBom(gbk);
  return stripBom(utf8Decode(buf));
}

function stripBom(s: string): string {
  return s.charCodeAt(0) === 0xfeff ? s.slice(1) : s;
}

/* ------------------------------------------------------------------ */
/* HTML 小工具                                                         */
/* ------------------------------------------------------------------ */

const ENTITIES: Record<string, string> = {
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

export function decodeEntities(s: string): string {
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
    const v = ENTITIES[code.toLowerCase()];
    return v !== undefined ? v : m;
  });
}

function stripTags(s: string): string {
  // 先解一层实体（dc:description 常把 <p> 转义），再去标签
  const once = decodeEntities(s);
  return decodeEntities(once.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
}

/** XHTML → 段落数组 */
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
  s = decodeEntities(s);
  const out: string[] = [];
  for (const raw of s.split(/\r?\n/)) {
    const line = raw.replace(/[\t \u00a0\u3000]+/g, ' ').trim();
    if (!line) continue;
    // 只由标点/数字组成的行（页码、分隔符）跳过
    if (!/[\u3400-\u9fffA-Za-z]/.test(line)) continue;
    out.push(line);
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* 统计与分章                                                          */
/* ------------------------------------------------------------------ */

export function countChars(ps: string[]): number {
  return ps.join('').replace(/\s/g, '').length;
}

function chapterMeta(index: number, ps: string[], single: boolean): string {
  const n = countChars(ps);
  return single ? `全文 ${n.toLocaleString('en-US')} 字` : `第 ${index + 1} 章 · 约 ${n} 字`;
}

const CN_DIGITS = '零一二三四五六七八九';
export function cnNum(n: number): string {
  if (n <= 0) return String(n);
  if (n < 10) return CN_DIGITS[n];
  if (n < 20) return '十' + (n % 10 ? CN_DIGITS[n % 10] : '');
  if (n < 100) return CN_DIGITS[Math.floor(n / 10)] + '十' + (n % 10 ? CN_DIGITS[n % 10] : '');
  return String(n);
}

/* ------------------------------------------------------------------ */
/* TXT                                                                 */
/* ------------------------------------------------------------------ */

const HEADING_RE =
  /^(第[0-9零一二三四五六七八九十百千万两]+[章节回卷部篇集].{0,26}|卷[一二三四五六七八九十百]+.{0,20}|序章.{0,20}|序言|自序|楔子|引子|尾声|后记|番外[ 0-9一二三四五六七八九十]{0,4}|(chapter|CHAPTER|Chapter)\s+([0-9]+|[IVXLC]+).{0,40})$/;

function isHeading(line: string): boolean {
  if (line.length > 42) return false;
  return HEADING_RE.test(line);
}

export function parseTxt(bytes: Uint8Array, fallbackTitle: string): ParsedBook {
  const text = decodeText(bytes).replace(/\r\n?/g, '\n');
  const lines = text.split('\n').map((l) => l.replace(/[\t \u00a0]+/g, ' ').trim());

  const marks: number[] = [];
  for (let i = 0; i < lines.length; i++) {
    if (lines[i] && isHeading(lines[i])) marks.push(i);
  }

  const chapters: Chapter[] = [];

  if (marks.length > 0) {
    const preface = lines.slice(0, marks[0]).filter(Boolean);
    if (countChars(preface) >= 60) {
      chapters.push({ t: '卷首', meta: chapterMeta(chapters.length, preface, false), ps: preface });
    }
    for (let m = 0; m < marks.length; m++) {
      const start = marks[m];
      const end = m + 1 < marks.length ? marks[m + 1] : lines.length;
      const title = lines[start];
      let ps = lines.slice(start + 1, end).filter(Boolean);
      if (!ps.length && preface.length && m === 0) ps = preface;
      if (!ps.length) continue;
      chapters.push({ t: title, meta: chapterMeta(chapters.length, ps, false), ps });
    }
  }

  if (!chapters.length) {
    const ps = lines.filter(Boolean);
    if (!ps.length) throw new Error('文件是空的，或者不是文本文件');
    // 没有章节标题：短篇单章，长篇按约 4500 字一节切开
    const CHUNK = 4500;
    const chunks: string[][] = [];
    let cur: string[] = [];
    let size = 0;
    for (const p of ps) {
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
      chapters.push({ t: fallbackTitle || '正文', meta: `全文 ${countChars(chunks[0]).toLocaleString('en-US')} 字`, ps: chunks[0] });
    } else {
      chunks.forEach((c, i) => {
        chapters.push({ t: `正文 · ${cnNum(i + 1)}`, meta: chapterMeta(i, c, false), ps: c });
      });
    }
  }

  const chars = chapters.reduce((sum, c) => sum + countChars(c.ps), 0);
  return { title: fallbackTitle, author: '', year: '', pub: '', blurb: '', lang: '中文', chapters, chars };
}

/* ------------------------------------------------------------------ */
/* EPUB                                                                */
/* ------------------------------------------------------------------ */

function attr(tag: string, name: string): string {
  const m = new RegExp(`\\b${name}\\s*=\\s*("([^"]*)"|'([^']*)')`, 'i').exec(tag);
  return m ? decodeEntities(m[2] ?? m[3] ?? '') : '';
}

function tagText(xml: string, tag: string): string {
  const m = new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'i').exec(xml);
  return m ? stripTags(m[1]) : '';
}

function dirname(p: string): string {
  const i = p.lastIndexOf('/');
  return i >= 0 ? p.slice(0, i) : '';
}

function safeDecode(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

function resolvePath(baseDir: string, href: string): string {
  const clean = safeDecode(href.split('#')[0].split('?')[0]);
  const joined = clean.startsWith('/') ? clean.slice(1) : baseDir ? `${baseDir}/${clean}` : clean;
  const out: string[] = [];
  for (const seg of joined.replace(/\\/g, '/').split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') out.pop();
    else out.push(seg);
  }
  return out.join('/');
}

function findTitleInDoc(doc: string): string {
  const h = /<h[1-3]\b[^>]*>([\s\S]*?)<\/h[1-3]>/i.exec(doc);
  if (h) {
    const t = stripTags(h[1]);
    if (t && t.length <= 60) return t;
  }
  const title = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(doc);
  if (title) {
    const t = stripTags(title[1]);
    if (t.length <= 60) return t;
  }
  return '';
}

export async function parseEpub(bytes: Uint8Array): Promise<ParsedBook> {
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(bytes);
  } catch {
    throw new Error('无法读取这个 EPUB（文件损坏，或带有 DRM 加密）');
  }

  const fileMap = new Map<string, JSZip.JSZipObject>();
  zip.forEach((rel, f) => {
    if (!f.dir) fileMap.set(rel.replace(/^\/+/, ''), f);
  });
  const lowerMap = new Map<string, string>();
  fileMap.forEach((_, k) => lowerMap.set(k.toLowerCase(), k));
  const getZipFile = (p: string): JSZip.JSZipObject | null => {
    return fileMap.get(p) ?? fileMap.get(lowerMap.get(p.toLowerCase()) ?? '__none__') ?? null;
  };
  const readText = async (f: JSZip.JSZipObject): Promise<string> => decodeText(await f.async('uint8array'));

  /* 1. container.xml → OPF */
  let opfPath = '';
  const container = getZipFile('META-INF/container.xml');
  if (container) {
    const xml = await readText(container);
    const m = /<rootfile\b[^>]*>/i.exec(xml);
    if (m) opfPath = attr(m[0], 'full-path');
  }
  if (!opfPath) {
    // 兜底：找第一个 .opf
    for (const k of fileMap.keys()) {
      if (k.toLowerCase().endsWith('.opf')) {
        opfPath = k;
        break;
      }
    }
  }
  const opfFile = opfPath ? getZipFile(opfPath) : null;
  if (!opfFile) throw new Error('EPUB 结构不完整：找不到 OPF 文件');

  const opf = await readText(opfFile);
  const baseDir = dirname(opfPath);

  /* 2. 元数据 */
  const title = tagText(opf, 'dc:title') || '未命名';
  const creators = [...opf.matchAll(/<dc:creator\b[^>]*>([\s\S]*?)<\/dc:creator>/gi)].map((m) => stripTags(m[1])).filter(Boolean);
  const author = creators.join(' / ');
  const dateRaw = tagText(opf, 'dc:date');
  const yearMatch = /(\d{4})/.exec(dateRaw);
  const year = yearMatch ? yearMatch[1] : '';
  const pub = tagText(opf, 'dc:publisher');
  const desc = tagText(opf, 'dc:description').slice(0, 160);
  const langRaw = tagText(opf, 'dc:language');
  const lang = /^zh/i.test(langRaw) || !langRaw ? '中文' : /^en/i.test(langRaw) ? '英文' : langRaw;

  /* 3. manifest & spine */
  const manifest = new Map<string, { href: string; type: string }>();
  for (const m of opf.matchAll(/<item\b[^>]*>/gi)) {
    const id = attr(m[0], 'id');
    const href = attr(m[0], 'href');
    const type = attr(m[0], 'media-type');
    if (id && href) manifest.set(id, { href, type });
  }
  const spineRefs: { idref: string; linear: boolean }[] = [];
  for (const m of opf.matchAll(/<itemref\b[^>]*>/gi)) {
    const idref = attr(m[0], 'idref');
    if (idref) spineRefs.push({ idref, linear: attr(m[0], 'linear').toLowerCase() !== 'no' });
  }

  const ordered: string[] = [];
  for (const ref of spineRefs) {
    if (!ref.linear) continue;
    const item = manifest.get(ref.idref);
    if (item) ordered.push(resolvePath(baseDir, item.href));
  }
  if (!ordered.length) {
    // 没有 spine：按 manifest 顺序取 XHTML
    manifest.forEach((it) => {
      if (/html|xml/i.test(it.type)) ordered.push(resolvePath(baseDir, it.href));
    });
  }

  /* 4. 逐章抽取段落 */
  const chapters: Chapter[] = [];
  for (const path of ordered) {
    const f = getZipFile(path);
    if (!f) continue;
    const doc = await readText(f);
    const ps = htmlToParagraphs(doc);
    if (!ps.length) continue;
    let t = findTitleInDoc(doc);
    // 标题和正文首段重复时去掉
    if (t && ps[0] === t) ps.shift();
    if (!ps.length) continue;
    if (!t) t = `第 ${chapters.length + 1} 章`;
    chapters.push({ t, meta: chapterMeta(chapters.length, ps, false), ps });
  }

  if (!chapters.length) throw new Error('EPUB 里没有可读的正文（可能是纯图片版或已加密）');
  if (chapters.length === 1 && chapters[0].t.startsWith('第 ')) {
    chapters[0].meta = `全文 ${countChars(chapters[0].ps).toLocaleString('en-US')} 字`;
  }

  const chars = chapters.reduce((sum, c) => sum + countChars(c.ps), 0);
  return { title, author, year, pub, blurb: desc, lang, chapters, chars };
}

/* ------------------------------------------------------------------ */
/* 入口                                                                */
/* ------------------------------------------------------------------ */

function looksLikeZip(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 4 &&
    bytes[0] === 0x50 &&
    bytes[1] === 0x4b &&
    ((bytes[2] === 0x03 && bytes[3] === 0x04) ||
      (bytes[2] === 0x05 && bytes[3] === 0x06) ||
      (bytes[2] === 0x07 && bytes[3] === 0x08))
  );
}

/** 文件被改名或丢了扩展名时，按内容判断是不是可读文本（TXT / 无扩展名文本） */
function looksLikeText(bytes: Uint8Array): boolean {
  const sample = bytes.subarray(0, Math.min(bytes.length, 8192));
  if (!sample.length) return false;
  // 带 BOM 的 UTF-16 文本
  if ((sample[0] === 0xff && sample[1] === 0xfe) || (sample[0] === 0xfe && sample[1] === 0xff)) return true;
  let nul = 0;
  let weird = 0;
  for (let i = 0; i < sample.length; i++) {
    const b = sample[i];
    if (b === 0) nul++;
    else if (b < 9 || (b > 13 && b < 32)) weird++;
  }
  if (nul > sample.length * 0.01) return false;
  if (weird > sample.length * 0.05) return false;
  const text = decodeText(sample);
  let bad = 0;
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 0xfffd) bad++;
  return bad <= text.length * 0.05;
}

function isPalmMobi(bytes: Uint8Array): boolean {
  if (bytes.length < 78) return false;
  let t = '';
  for (let i = 60; i < 68; i++) t += String.fromCharCode(bytes[i]);
  return t === 'BOOKMOBI';
}

function startsWithAscii(bytes: Uint8Array, s: string): boolean {
  if (bytes.length < s.length) return false;
  for (let i = 0; i < s.length; i++) if (bytes[i] !== s.charCodeAt(i)) return false;
  return true;
}

function looksLikeFb2(bytes: Uint8Array): boolean {
  const head = decodeText(bytes.subarray(0, Math.min(bytes.length, 4096)));
  return /<FictionBook\b/i.test(head);
}

function looksLikeRtf(bytes: Uint8Array): boolean {
  let i = 0;
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) i = 3;
  while (i < bytes.length && (bytes[i] === 32 || bytes[i] === 9 || bytes[i] === 10 || bytes[i] === 13)) i++;
  return startsWithAscii(bytes.subarray(i), '{\\rtf');
}

function looksLikePdf(bytes: Uint8Array): boolean {
  const head = decodeText(bytes.subarray(0, Math.min(bytes.length, 1024)));
  return /%PDF-/.test(head);
}

function looksLikeDjvu(bytes: Uint8Array): boolean {
  return startsWithAscii(bytes, 'AT&TFORM');
}

export async function parseBookFile(
  name: string,
  bytes: Uint8Array,
  ctx?: ParseContext
): Promise<{ kind: BookFormat; parsed: ParsedBook }> {
  const dot = name.lastIndexOf('.');
  const ext = dot >= 0 ? name.slice(dot + 1).trim().toLowerCase() : '';
  const base = name.replace(/\.[^.]+$/, '') || '未命名';
  let kind: BookFormat | null = null;

  if (ext === 'epub') kind = 'EPUB';
  else if (ext === 'txt') kind = 'TXT';
  else if (ext === 'pdf') kind = 'PDF';
  else if (ext === 'mobi' || ext === 'prc') kind = 'MOBI';
  else if (ext === 'azw3' || ext === 'azw') kind = 'AZW3';
  else if (ext === 'fb2') kind = 'FB2';
  else if (ext === 'djvu' || ext === 'djv') kind = 'DJVU';
  else if (ext === 'rtf') kind = 'RTF';
  else if (looksLikePdf(bytes)) kind = 'PDF';
  else if (looksLikeZip(bytes)) kind = 'EPUB';
  else if (looksLikeDjvu(bytes)) kind = 'DJVU';
  else if (isPalmMobi(bytes)) kind = 'MOBI';
  else if (looksLikeRtf(bytes)) kind = 'RTF';
  else if (looksLikeFb2(bytes)) kind = 'FB2';
  else if (looksLikeText(bytes)) kind = 'TXT';

  // 扩展名与内容明显不符时按内容兜底（例如浏览器下载把 PDF 存成 .txt / 无扩展名）
  if (kind === 'PDF' && !looksLikePdf(bytes)) kind = null;
  if (kind === 'EPUB' && !looksLikeZip(bytes)) kind = null;
  if (kind === 'DJVU' && !looksLikeDjvu(bytes)) kind = null;
  if (kind === 'MOBI' || kind === 'AZW3') {
    if (!isPalmMobi(bytes)) kind = null;
  }
  if (kind === 'FB2' && !looksLikeFb2(bytes)) kind = null;
  if (kind === 'RTF' && !looksLikeRtf(bytes)) {
    kind = looksLikeText(bytes) ? 'TXT' : null;
  }
  if (!kind) {
    if (looksLikePdf(bytes)) kind = 'PDF';
    else if (looksLikeZip(bytes)) kind = 'EPUB';
    else if (looksLikeDjvu(bytes)) kind = 'DJVU';
    else if (isPalmMobi(bytes)) kind = 'MOBI';
    else if (looksLikeRtf(bytes)) kind = 'RTF';
    else if (looksLikeFb2(bytes)) kind = 'FB2';
    else if (looksLikeText(bytes)) kind = 'TXT';
  }

  if (kind === 'EPUB') {
    const parsed = await parseEpub(bytes);
    if (!parsed.author) parsed.author = '佚名';
    return { kind: 'EPUB', parsed };
  }
  if (kind === 'TXT') {
    const parsed = parseTxt(bytes, base);
    if (!parsed.author) parsed.author = '佚名';
    return { kind: 'TXT', parsed };
  }
  if (kind === 'PDF') {
    const parsed = await parsePdf(bytes, base);
    if (!parsed.author) parsed.author = '佚名';
    return { kind: 'PDF', parsed };
  }
  if (kind === 'MOBI' || kind === 'AZW3') {
    const parsed = await parseMobi(bytes, kind, base);
    if (!parsed.author) parsed.author = '佚名';
    return { kind, parsed };
  }
  if (kind === 'FB2') {
    const parsed = parseFb2(bytes, base);
    if (!parsed.author) parsed.author = '佚名';
    return { kind: 'FB2', parsed };
  }
  if (kind === 'RTF') {
    const parsed = parseRtf(bytes, base);
    if (!parsed.author) parsed.author = '佚名';
    return { kind: 'RTF', parsed };
  }
  if (kind === 'DJVU') {
    const parsed = await parseDjvu(bytes, name, ctx);
    if (!parsed.author) parsed.author = '佚名';
    return { kind: 'DJVU', parsed };
  }
  throw new Error('不支持的文件格式（支持 EPUB / TXT / PDF / MOBI / AZW3 / FB2 / DJVU / RTF）');
}