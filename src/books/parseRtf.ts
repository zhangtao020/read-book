import type { ParsedBook } from './parse';
import { chapterMeta, chaptersFromParagraphs, countChars } from './chapterSplit';

/**
 * RTF（Rich Text Format）文字提取，纯 JS。
 * 处理 \'hh 代码页字节、\uN Unicode、跳过字体表/样式表/图片等目标组；
 * 表格单元格转为空格，\par / \line 转段落。
 */

const SKIP_DESTS = new Set([
  'fonttbl',
  'colortbl',
  'stylesheet',
  'info',
  'pict',
  'object',
  'header',
  'headerl',
  'headerr',
  'headerf',
  'footer',
  'footerl',
  'footerr',
  'footerf',
  'footnote',
  'annotation',
  'atnid',
  'atnauthor',
  'listtable',
  'listoverridetable',
  'revtbl',
  'rsidtbl',
  'generator',
  'themedata',
  'colorschememapping',
  'latentstyles',
  'datastore',
  'xmlnstbl',
  'mmathPr',
  'filetbl',
  'pgdsctbl',
  'company',
  'category',
  'operator',
  'title',
  'subject',
  'keywords',
  'comment',
  'doccomm',
  'author',
  'creatim',
  'revtim',
  'printim',
  'buptim',
  'shppict',
  'nonshppict',
  'fldinst',
  'datafield',
  'bkmkstart',
  'bkmkend',
]);

const SYMBOLS: Record<string, string> = {
  par: '\n',
  line: '\n',
  sect: '\n\n',
  page: '\n\n',
  emdash: '—',
  endash: '–',
  bullet: '·',
  lquote: '‘',
  rquote: '’',
  ldblquote: '“',
  rdblquote: '”',
  tab: ' ',
  cell: ' ',
  row: '\n',
  nestcell: ' ',
  nestrow: '\n',
  emspace: ' ',
  enspace: ' ',
  qmspace: ' ',
  zwj: '',
  zwnj: '',
  ltrmark: '',
  rtlmark: '',
};

function decodeWithLabel(bytes: number[], label: string): string | null {
  try {
    if (typeof TextDecoder === 'undefined') return null;
    return new TextDecoder(label).decode(new Uint8Array(bytes));
  } catch {
    return null;
  }
}

function cpLabel(cp: number): string | null {
  switch (cp) {
    case 936:
    case 54936:
      return 'gb18030';
    case 950:
      return 'big5';
    case 932:
      return 'shift_jis';
    case 949:
      return 'euc-kr';
    case 1250:
      return 'windows-1250';
    case 1251:
      return 'windows-1251';
    case 1252:
      return 'windows-1252';
    case 1253:
      return 'windows-1253';
    case 1254:
      return 'windows-1254';
    case 1255:
      return 'windows-1255';
    case 1256:
      return 'windows-1256';
    case 1257:
      return 'windows-1257';
    case 1258:
      return 'windows-1258';
    case 65001:
      return 'utf-8';
    default:
      return null;
  }
}

function decodeRtfBytes(bytes: number[], codepage: number): string {
  if (!bytes.length) return '';
  const label = cpLabel(codepage);
  if (label) {
    const s = decodeWithLabel(bytes, label);
    if (s !== null) {
      // windows-1252 等单字节编码：确认没有异常控制字符；有中文乱码编码时尝试 gb18030
      if (codepage === 1252 && /[\u0080-\u009f]/.test(s)) {
        const alt = decodeWithLabel(bytes, 'gb18030');
        if (alt && !/[\ufffd]/.test(alt)) return alt;
      }
      return s;
    }
  }
  // 未声明代码页：先严格 UTF-8，再按国内常见 GBK / 俄文 windows-1251 兜底
  if (typeof TextDecoder !== 'undefined') {
    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(new Uint8Array(bytes));
    } catch {
      /* 不是 UTF-8，继续兜底 */
    }
    const gbk = decodeWithLabel(bytes, 'gb18030');
    if (gbk && !/\ufffd/.test(gbk)) return gbk;
    const cp1251 = decodeWithLabel(bytes, 'windows-1251');
    if (cp1251 && !/\ufffd/.test(cp1251)) return cp1251;
  }
  let out = '';
  for (const b of bytes) out += String.fromCharCode(b);
  return out;
}


function extractRtfText(raw: string): { text: string; codepage: number } {
  const bytes: number[] = [];
  let out = '';
  let codepage = 0;
  let codepageExplicit = false;
  let uc = 1;
  let ignorable = false;
  let skipChars = 0;
  let groupStart = true;
  const stack: { ignorable: boolean; uc: number }[] = [];
  let i = 0;
  const n = raw.length;

  const flushBytes = () => {
    if (bytes.length) {
      out += decodeRtfBytes(bytes, codepageExplicit ? codepage : 0);
      bytes.length = 0;
    }
  };
  const pushText = (s: string) => {
    if (ignorable) return;
    let ascii = true;
    for (let k = 0; k < s.length; k++) {
      if (s.charCodeAt(k) >= 0x80) {
        ascii = false;
        break;
      }
    }
    if (ascii) {
      for (let k = 0; k < s.length; k++) bytes.push(s.charCodeAt(k));
    } else {
      flushBytes();
      out += s;
    }
  };
  const pushUnicode = (cp: number) => {
    flushBytes();
    try {
      out += String.fromCodePoint(cp);
    } catch {
      /* 忽略非法码点 */
    }
  };

  while (i < n) {
    const ch = raw[i];
    if (ch === '{') {
      stack.push({ ignorable, uc });
      groupStart = true;
      i++;
      continue;
    }
    if (ch === '}') {
      const st = stack.pop();
      if (st) {
        ignorable = st.ignorable;
        uc = st.uc;
      }
      groupStart = false;
      i++;
      continue;
    }
    if (ch === '\r' || ch === '\n') {
      i++;
      continue;
    }
    if (ch === '\\') {
      const next = raw[i + 1];
      if (next === undefined) break;
      if (next === "'") {
        const hex = raw.slice(i + 2, i + 4);
        i += 4;
        const v = parseInt(hex, 16);
        if (Number.isFinite(v)) {
          if (skipChars > 0) skipChars--;
          else if (!ignorable) bytes.push(v);
        }
        groupStart = false;
        continue;
      }
      if (/[a-zA-Z]/.test(next)) {
        let j = i + 1;
        while (j < n && /[a-zA-Z]/.test(raw[j])) j++;
        const word = raw.slice(i + 1, j);
        let k = j;
        if (raw[k] === '-' && /\d/.test(raw[k + 1] ?? '')) k++;
        while (k < n && /\d/.test(raw[k])) k++;
        const paramRaw = raw.slice(j, k);
        const param = paramRaw ? parseInt(paramRaw, 10) : null;
        // 控制词后的一个空格只是分隔符
        if (raw[k] === ' ') k++;
        i = k;

        if (word === 'bin' && param && param > 0) {
          i += param;
          groupStart = false;
          continue;
        }
        if (word === 'ansicpg' && param !== null) {
          codepage = param;
          codepageExplicit = true;
          groupStart = false;
          continue;
        }
        if (word === 'uc' && param !== null) {
          uc = Math.max(0, param);
          if (stack.length) stack[stack.length - 1].uc = uc;
          groupStart = false;
          continue;
        }
        if (word === 'u' && param !== null) {
          if (!ignorable) {
            let cp = param;
            if (cp < 0) cp += 65536;
            pushUnicode(cp);
          }
          skipChars = uc;
          groupStart = false;
          continue;
        }
        if (SKIP_DESTS.has(word)) {
          ignorable = true;
          groupStart = false;
          continue;
        }
        const sym = SYMBOLS[word];
        if (sym !== undefined) {
          if (!ignorable) pushText(sym);
        }
        groupStart = false;
        continue;
      }
      // 控制符号
      i += 2;
      if (next === '*') {
        ignorable = true;
      } else if (next === '~') {
        if (!ignorable) pushText(' ');
      } else if (next === '_') {
        if (!ignorable) pushText('-');
      } else if (next === '-' || next === ':') {
        // 可选连字符 / 索引标记，忽略
      } else if (next === '\\' || next === '{' || next === '}') {
        if (!ignorable) pushText(next);
      } else if (next === '\n' || next === '\r') {
        if (!ignorable) pushText('\n');
      }
      groupStart = false;
      continue;
    }
    // 普通字符
    i++;
    if (ch === ' ' || ch === '\t') {
      if (skipChars > 0) {
        skipChars--;
      } else if (!ignorable) {
        bytes.push(ch === '\t' ? 32 : 32);
      }
      groupStart = false;
      continue;
    }
    if (skipChars > 0) {
      skipChars--;
      groupStart = false;
      continue;
    }
    if (!ignorable) {
      const code = ch.charCodeAt(0);
      if (code <= 0xff) bytes.push(code);
      else {
        flushBytes();
        out += ch;
      }
    }
    groupStart = false;
  }

  flushBytes();
  return { text: out, codepage };
}

function findBalancedGroup(raw: string, start: number): string {
  if (raw[start] !== '{') return '';
  let depth = 0;
  for (let i = start; i < raw.length; i++) {
    const c = raw[i];
    if (c === '\\') {
      i++;
      continue;
    }
    if (c === '{') depth++;
    else if (c === '}') {
      depth--;
      if (depth === 0) return raw.slice(start + 1, i);
    }
  }
  return '';
}

function findInfoGroup(raw: string): string {
  const idx = raw.search(/\\info\b/);
  if (idx < 0) return '';
  // 找到包含 \info 的组
  let depth = 0;
  for (let i = idx; i >= 0; i--) {
    if (raw[i] === '}') depth++;
    else if (raw[i] === '{') {
      if (depth === 0) return findBalancedGroup(raw, i);
      depth--;
    }
  }
  return '';
}

function metaField(info: string, field: string): string {
  const re = new RegExp(`\\{\\\\${field}\\b([\\s\\S]*?)\\}`, 'i');
  const m = re.exec(info);
  if (!m) return '';
  const frag = `{\\rtf1\\ansi ${m[1]}}`;
  const { text } = extractRtfText(frag);
  return text.replace(/\s+/g, ' ').trim();
}

export function parseRtf(bytes: Uint8Array, fallbackTitle: string): ParsedBook {
  let raw = '';
  const chunk = 8192;
  for (let i = 0; i < bytes.length; i += chunk) {
    raw += String.fromCharCode.apply(null, Array.from(bytes.subarray(i, i + chunk)) as unknown as number[]);
  }
  if (!/^\s*\{\\rtf/i.test(raw)) {
    throw new Error('不是有效的 RTF 文件');
  }
  const info = findInfoGroup(raw);
  const title = (info ? metaField(info, 'title') : '') || fallbackTitle || '未命名';
  const author = info ? metaField(info, 'author') : '';
  const { text } = extractRtfText(raw);

  const lines = text
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((l) => l.replace(/[\t \u00a0\u3000]+/g, ' ').trim())
    .filter(Boolean);

  if (!lines.length) throw new Error('RTF 里没有可读的正文');
  const chapters = chaptersFromParagraphs(lines, title);
  if (!chapters.length) throw new Error('RTF 里没有可读的正文');
  const chars = chapters.reduce((sum, c) => sum + countChars(c.ps), 0);
  return { title, author, year: '', pub: '', blurb: '', lang: '中文', chapters, chars };
}