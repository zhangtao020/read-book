import type { ParsedBook } from './parse';
import { chapterMeta, chaptersFromParagraphs, countChars, decodeXmlEntities, xmlText } from './chapterSplit';

/**
 * FB2（FictionBook 2，XML）解析。
 * 纯 JS，Web / Windows / Android / iOS 共用；只提取文字与结构，不加载内嵌图片。
 */

function decodeXmlBytes(bytes: Uint8Array): string {
  // UTF-16 BOM
  if ((bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0xfe && bytes[1] === 0xff)) {
    try {
      return new TextDecoder('utf-16').decode(bytes).replace(/^\uFEFF/, '');
    } catch {
      /* fallthrough */
    }
  }
  // 读 XML 声明里的 encoding（俄文 FB2 常见 windows-1251）
  let head = '';
  const n = Math.min(bytes.length, 400);
  for (let i = 0; i < n; i++) head += String.fromCharCode(bytes[i]);
  const m = /<\?xml[^>]*encoding\s*=\s*["']([^"']+)["']/i.exec(head);
  const declared = (m ? m[1] : '').toLowerCase().trim();
  if (declared && !/^utf-?8$/.test(declared)) {
    try {
      return new TextDecoder(declared).decode(bytes).replace(/^\uFEFF/, '');
    } catch {
      /* fall through */
    }
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes).replace(/^\uFEFF/, '');
  } catch {
    // 没有声明编码的俄文 FB2：先试 windows-1251，再退回通用文本解码
    try {
      return new TextDecoder('windows-1251').decode(bytes).replace(/^\uFEFF/, '');
    } catch {
      let out = '';
      for (let i = 0; i < bytes.length; i++) out += String.fromCharCode(bytes[i]);
      return out;
    }
  }
}

type Block = { inner: string; start: number; end: number };

/** 找同名标签的顶层块（支持嵌套同名标签，如 section 套 section） */
function findBlocks(xml: string, tag: string): Block[] {
  const re = new RegExp(`<(/?)${tag}\\b[^>]*?(/?)>`, 'gi');
  const out: Block[] = [];
  let depth = 0;
  let openStart = -1;
  let innerStart = -1;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml))) {
    const closing = m[1] === '/';
    const selfClosing = m[2] === '/';
    if (selfClosing) continue;
    if (!closing) {
      if (depth === 0) {
        openStart = m.index;
        innerStart = m.index + m[0].length;
      }
      depth++;
    } else if (depth > 0) {
      depth--;
      if (depth === 0 && openStart >= 0) {
        out.push({ inner: xml.slice(innerStart, m.index), start: openStart, end: m.index + m[0].length });
        openStart = -1;
        innerStart = -1;
      }
    }
  }
  return out;
}

function removeBlocks(xml: string, blocks: Block[]): string {
  if (!blocks.length) return xml;
  let out = '';
  let pos = 0;
  for (const b of blocks) {
    out += xml.slice(pos, b.start) + ' ';
    pos = b.end;
  }
  return out + xml.slice(pos);
}

function firstText(xml: string, tag: string): string {
  const re = new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'i');
  const m = re.exec(xml);
  return m ? xmlText(m[1]) : '';
}

/** 把一段 FB2 正文标签转成行数组 */
function fb2Lines(xml: string): string[] {
  let s = xml;
  s = s.replace(/<!--[\s\S]*?-->/g, ' ');
  s = s.replace(/<binary\b[^>]*>[\s\S]*?<\/binary>/gi, ' ');
  s = s.replace(/<image\b[^>]*\/?>/gi, ' ');
  s = s.replace(/<empty-line\b[^>]*\/?>/gi, '\n');
  s = s.replace(/<br\b[^>]*\/?>/gi, '\n');
  s = s.replace(/<\/(p|v|subtitle|text-author|cite|epigraph|poem|stanza|table|tr|th|td|title)>/gi, '\n');
  s = s.replace(/<[^>]+>/g, '');
  s = decodeXmlEntities(s);
  return s
    .split(/\r?\n/)
    .map((x) => x.replace(/[\t \u00a0\u3000]+/g, ' ').trim())
    .filter(Boolean)
    .filter((x) => /[\u3400-\u9fffA-Za-z0-9а-яА-Я]/.test(x));
}

function langLabel(raw: string): string {
  const v = raw.trim().toLowerCase();
  if (!v) return '中文';
  if (v.startsWith('zh')) return '中文';
  if (v.startsWith('en')) return '英文';
  if (v.startsWith('ru')) return '俄文';
  if (v.startsWith('ja')) return '日文';
  return raw.trim();
}

export function parseFb2(bytes: Uint8Array, fallbackTitle: string): ParsedBook {
  const xml = decodeXmlBytes(bytes);
  if (!/<FictionBook\b/i.test(xml)) {
    throw new Error('不是有效的 FB2 文件（缺少 FictionBook 根节点）');
  }

  const info = /<title-info\b[^>]*>([\s\S]*?)<\/title-info>/i.exec(xml)?.[1] ?? xml;
  const title = firstText(info, 'book-title') || fallbackTitle || '未命名';

  const authors: string[] = [];
  for (const a of info.matchAll(/<author\b[^>]*>([\s\S]*?)<\/author>/gi)) {
    const part = ['first-name', 'middle-name', 'last-name'].map((t) => firstText(a[1], t)).filter(Boolean).join(' ');
    const nick = firstText(a[1], 'nickname');
    const name = part || nick;
    if (name) authors.push(name);
  }
  const author = authors.join(' / ');

  const annotationRaw = /<annotation\b[^>]*>([\s\S]*?)<\/annotation>/i.exec(info)?.[1] ?? '';
  const blurb = fb2Lines(annotationRaw).join(' ').slice(0, 160);
  const dateRaw = firstText(info, 'date');
  const year = /(\d{4})/.exec(dateRaw)?.[1] ?? '';
  const pub = firstText(info, 'publisher');
  const lang = langLabel(firstText(info, 'lang'));

  const chapters: { t: string; ps: string[] }[] = [];

  const walkSection = (inner: string) => {
    const childBlocks = findBlocks(inner, 'section');
    let own = removeBlocks(inner, childBlocks);
    // 去掉本 section 的标题块后再抽正文
    const titleBlock = findBlocks(own, 'title')[0];
    let t = '';
    if (titleBlock) {
      t = fb2Lines(titleBlock.inner).join(' ').replace(/\s+/g, ' ').trim();
      own = removeBlocks(own, [titleBlock]);
    }
    const ownPs = fb2Lines(own);
    if (ownPs.length) {
      chapters.push({ t: t || `第 ${chapters.length + 1} 章`, ps: ownPs });
    }
    for (const child of childBlocks) walkSection(child.inner);
  };

  const bodies = findBlocks(xml, 'body');
  for (const body of bodies) {
    const secs = findBlocks(body.inner, 'section');
    let own = removeBlocks(body.inner, secs);
    const bodyTitleBlock = findBlocks(own, 'title')[0];
    let bodyTitle = '';
    if (bodyTitleBlock) {
      bodyTitle = fb2Lines(bodyTitleBlock.inner).join(' ').trim();
      own = removeBlocks(own, [bodyTitleBlock]);
    }
    const ownPs = fb2Lines(own);
    if (ownPs.length) {
      chapters.push({ t: bodyTitle || `第 ${chapters.length + 1} 章`, ps: ownPs });
    }
    for (const sec of secs) walkSection(sec.inner);
  }

  let finalChapters = chapters.map((c, i) => ({
    t: c.t,
    meta: chapterMeta(i, c.ps),
    ps: c.ps,
  }));

  if (!finalChapters.length) {
    const ps = fb2Lines(xml);
    finalChapters = chaptersFromParagraphs(ps, title);
  }
  if (!finalChapters.length) throw new Error('FB2 里没有可读的正文');

  const chars = finalChapters.reduce((sum, c) => sum + countChars(c.ps), 0);
  return { title, author, year, pub, blurb, lang, chapters: finalChapters, chars };
}