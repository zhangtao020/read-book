import pako from 'pako';
import type { ParsedBook } from './parse';
import { chapterMeta, chaptersFromParagraphs, countChars, isHeadingLine } from './chapterSplit';

/**
 * PDF 文字层提取（纯 JS，Web / Windows / Android / iOS 共用）。
 * 支持常规文字型 PDF（含对象流、ToUnicode CMap、Flate 压缩）；
 * 不渲染页面、不做 OCR：扫描版 PDF 会明确提示没有文字层。
 */

type PdfObj = {
  num: number;
  dict: string;
  streamStart: number;
  streamEnd: number;
};

type FontInfo = {
  maps: Map<number, string>[];
  codeLen: 1 | 2;
  isType0: boolean;
  encoding: 'win' | 'mac' | 'latin';
  differences: Map<number, string>;
  /** Type0 预定义 CMap（无 ToUnicode 时按对应编码直接解码） */
  encodingLabel?: string;
};

type Tok =
  | { t: 'str'; bytes: Uint8Array }
  | { t: 'num'; v: number }
  | { t: 'name'; v: string }
  | { t: 'arr'; items: Tok[] }
  | { t: 'op'; v: string };

const latin1 = (bytes: Uint8Array): string => {
  let out = '';
  const chunk = 8192;
  for (let i = 0; i < bytes.length; i += chunk) {
    const sub = bytes.subarray(i, Math.min(i + chunk, bytes.length));
    out += String.fromCharCode.apply(null, sub as unknown as number[]);
  }
  return out;
};

function stripDictOuter(s: string): string {
  const t = s.trim();
  if (t.startsWith('<<') && t.endsWith('>>')) return t.slice(2, -2);
  return t;
}

/** 从 s 开头取平衡的 << ... >> */
function takeBalancedDict(s: string): string {
  if (!s.startsWith('<<')) return '';
  let depth = 0;
  for (let i = 0; i < s.length - 1; i++) {
    if (s[i] === '<' && s[i + 1] === '<') {
      depth++;
      i++;
    } else if (s[i] === '>' && s[i + 1] === '>') {
      depth--;
      i++;
      if (depth === 0) return s.slice(2, i);
    }
  }
  return s.slice(2);
}

function takeBalancedArray(s: string): string {
  if (!s.startsWith('[')) return '';
  let depth = 0;
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '[') depth++;
    else if (s[i] === ']') {
      depth--;
      if (depth === 0) return s.slice(1, i);
    }
  }
  return s.slice(1);
}

function valueAfterKey(dict: string, key: string): string {
  const re = new RegExp(`/${key}(?=[\\s\\/><\\[]|$)`);
  const m = re.exec(dict);
  if (!m) return '';
  return dict.slice(m.index + m[0].length).trimStart();
}

function refFromValue(s: string): number | null {
  const m = /^(\d+)\s+\d+\s+R\b/.exec(s);
  return m ? parseInt(m[1], 10) : null;
}

function dictNumber(dict: string, key: string): number | null {
  const s = valueAfterKey(dict, key);
  const m = /^-?\d+(?:\.\d+)?/.exec(s);
  return m ? parseFloat(m[0]) : null;
}

function dictName(dict: string, key: string): string {
  const s = valueAfterKey(dict, key);
  const m = /^\/([^\s\/<>\[\]()]+)/.exec(s);
  return m ? m[1] : '';
}

function dictRef(dict: string, key: string): number | null {
  return refFromValue(valueAfterKey(dict, key));
}

/* -------------------- 流解码 -------------------- */

function asciiHexDecode(bytes: Uint8Array): Uint8Array {
  const out: number[] = [];
  let hi = -1;
  for (let i = 0; i < bytes.length; i++) {
    const c = bytes[i];
    if (c === 62) break; // '>'
    let v = -1;
    if (c >= 48 && c <= 57) v = c - 48;
    else if (c >= 65 && c <= 70) v = c - 55;
    else if (c >= 97 && c <= 102) v = c - 87;
    if (v < 0) continue;
    if (hi < 0) hi = v;
    else {
      out.push((hi << 4) | v);
      hi = -1;
    }
  }
  if (hi >= 0) out.push(hi << 4);
  return new Uint8Array(out);
}

function ascii85Decode(bytes: Uint8Array): Uint8Array {
  const out: number[] = [];
  let group: number[] = [];
  for (let i = 0; i < bytes.length; i++) {
    const c = bytes[i];
    if (c === 126) break; // ~>
    if (c <= 32) continue;
    if (c === 122 && group.length === 0) {
      out.push(0, 0, 0, 0);
      continue;
    }
    if (c < 33 || c > 117) continue;
    group.push(c - 33);
    if (group.length === 5) {
      let n = 0;
      for (const g of group) n = n * 85 + g;
      out.push((n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255);
      group = [];
    }
  }
  if (group.length > 1) {
    const len = group.length;
    while (group.length < 5) group.push(84);
    let n = 0;
    for (const g of group) n = n * 85 + g;
    const bytes4 = [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
    for (let k = 0; k < len - 1; k++) out.push(bytes4[k]);
  }
  return new Uint8Array(out);
}

function runLengthDecode(bytes: Uint8Array): Uint8Array {
  const out: number[] = [];
  let i = 0;
  while (i < bytes.length) {
    const len = bytes[i++];
    if (len === 128) break;
    if (len < 128) {
      for (let k = 0; k <= len && i < bytes.length; k++) out.push(bytes[i++]);
    } else {
      const b = bytes[i++];
      for (let k = 0; k < 257 - len; k++) out.push(b);
    }
  }
  return new Uint8Array(out);
}

function lzwDecode(bytes: Uint8Array, earlyChange = 1): Uint8Array {
  const out: number[] = [];
  let dict: number[][] = [];
  const reset = () => {
    dict = [];
    for (let i = 0; i < 256; i++) dict.push([i]);
    dict.push([], []); // 256 clear, 257 eod
  };
  reset();
  let codeLen = 9;
  let bitPos = 0;
  let prev: number[] | null = null;
  const readCode = (): number => {
    let code = 0;
    for (let i = 0; i < codeLen; i++) {
      const byteIdx = bitPos >> 3;
      if (byteIdx >= bytes.length) return 257;
      const bit = (bytes[byteIdx] >> (7 - (bitPos & 7))) & 1;
      code = (code << 1) | bit;
      bitPos++;
    }
    return code;
  };
  while (true) {
    const code = readCode();
    if (code === 257) break;
    if (code === 256) {
      reset();
      codeLen = 9;
      prev = null;
      continue;
    }
    let entry: number[];
    if (code < dict.length) entry = dict[code];
    else if (prev) entry = prev.concat(prev[0]);
    else break;
    for (const b of entry) out.push(b);
    if (prev) {
      dict.push(prev.concat(entry[0]));
      const nextLen = dict.length + earlyChange >= 1 << codeLen ? codeLen + 1 : codeLen;
      if (nextLen <= 12) codeLen = nextLen;
    }
    prev = entry;
  }
  return new Uint8Array(out);
}

function getFilters(dict: string): string[] {
  const raw = valueAfterKey(dict, 'Filter');
  if (!raw) return [];
  const names = [...raw.matchAll(/\/([A-Za-z0-9]+)/g)].map((m) => m[1]);
  // Filter 值可能是单个 Name，后面的 /DecodeParms 不能算；只取第一个数组或名称
  const arr = raw.startsWith('[') ? takeBalancedArray(raw) : raw.slice(0, raw.search(/[\s\/]/) < 0 ? raw.length : raw.search(/[\s\/]/) + 1);
  if (raw.startsWith('[')) return [...arr.matchAll(/\/([A-Za-z0-9]+)/g)].map((m) => m[1]);
  return names.length ? [names[0]] : [];
}

function decodeStreamBytes(bytes: Uint8Array, dict: string): Uint8Array {
  const filters = getFilters(dict);
  let cur = bytes;
  for (const f of filters) {
    if (f === 'FlateDecode' || f === 'Fl') {
      try {
        cur = pako.inflate(cur) as Uint8Array;
      } catch {
        try {
          cur = pako.inflateRaw(cur) as Uint8Array;
        } catch {
          return cur;
        }
      }
    } else if (f === 'ASCIIHexDecode' || f === 'AHx') {
      cur = asciiHexDecode(cur);
    } else if (f === 'ASCII85Decode' || f === 'A85') {
      cur = ascii85Decode(cur);
    } else if (f === 'RunLengthDecode' || f === 'RL') {
      cur = runLengthDecode(cur);
    } else if (f === 'LZWDecode' || f === 'LZW') {
      cur = lzwDecode(cur);
    }
  }
  return cur;
}

/* -------------------- PDF 字符串 / 字体 -------------------- */

function pdfBytesToString(bytes: Uint8Array): string {
  if (!bytes.length) return '';
  if (bytes[0] === 0xfe && bytes[1] === 0xff) {
    let s = '';
    for (let i = 2; i + 1 < bytes.length; i += 2) s += String.fromCharCode((bytes[i] << 8) | bytes[i + 1]);
    return s;
  }
  if (bytes[0] === 0xff && bytes[1] === 0xfe) {
    let s = '';
    for (let i = 2; i + 1 < bytes.length; i += 2) s += String.fromCharCode(bytes[i] | (bytes[i + 1] << 8));
    return s;
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    try {
      return new TextDecoder('windows-1252').decode(bytes);
    } catch {
      return latin1(bytes);
    }
  }
}

function parsePdfStringToken(raw: string): string {
  const s = raw.trim();
  if (s.startsWith('<')) {
    const hex = s.slice(1, -1).replace(/[^0-9a-fA-F]/g, '');
    const padded = hex.length % 2 ? hex + '0' : hex;
    const bytes = new Uint8Array(padded.length / 2);
    for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(padded.slice(i * 2, i * 2 + 2), 16);
    return pdfBytesToString(bytes);
  }
  if (s.startsWith('(')) {
    const inner = s.slice(1, -1);
    const out: number[] = [];
    for (let i = 0; i < inner.length; i++) {
      const c = inner[i];
      if (c !== '\\') {
        out.push(inner.charCodeAt(i) & 0xff);
        continue;
      }
      const n = inner[++i];
      if (n === undefined) break;
      if (n === 'n') out.push(10);
      else if (n === 'r') out.push(13);
      else if (n === 't') out.push(9);
      else if (n === 'b') out.push(8);
      else if (n === 'f') out.push(12);
      else if (n === '(' || n === ')' || n === '\\') out.push(n.charCodeAt(0));
      else if (n === '\r' || n === '\n') {
        if (n === '\r' && inner[i + 1] === '\n') i++;
      } else if (n >= '0' && n <= '7') {
        let oct = n;
        for (let k = 0; k < 2 && inner[i + 1] >= '0' && inner[i + 1] <= '7'; k++) oct += inner[++i];
        out.push(parseInt(oct, 8) & 0xff);
      } else out.push(n.charCodeAt(0));
    }
    return pdfBytesToString(new Uint8Array(out));
  }
  return '';
}

function dictString(dict: string, key: string): string {
  const s = valueAfterKey(dict, key);
  if (s.startsWith('(')) {
    let depth = 0;
    let i = 0;
    for (; i < s.length; i++) {
      const c = s[i];
      if (c === '\\') {
        i++;
        continue;
      }
      if (c === '(') depth++;
      else if (c === ')') {
        depth--;
        if (depth === 0) {
          i++;
          break;
        }
      }
    }
    return parsePdfStringToken(s.slice(0, i));
  }
  if (s.startsWith('<') && !s.startsWith('<<')) {
    const end = s.indexOf('>');
    if (end >= 0) return parsePdfStringToken(s.slice(0, end + 1));
  }
  return '';
}

function hexToUnicode(hex: string): string {
  const clean = hex.replace(/[^0-9a-fA-F]/g, '');
  const padded = clean.length % 2 ? clean + '0' : clean;
  let out = '';
  for (let i = 0; i + 1 < padded.length; i += 2) {
    out += String.fromCharCode(parseInt(padded.slice(i, i + 2), 16));
  }
  return out;
}

function hexToUnits(hex: string): number[] {
  const clean = hex.replace(/[^0-9a-fA-F]/g, '');
  const padded = clean.length % 4 ? clean.padStart(Math.ceil(clean.length / 4) * 4, '0') : clean;
  const units: number[] = [];
  for (let i = 0; i + 3 < padded.length; i += 4) units.push(parseInt(padded.slice(i, i + 4), 16));
  if (!units.length) units.push(parseInt(padded.slice(-4) || '0', 16));
  return units;
}

function unitsToString(units: number[]): string {
  let s = '';
  for (const u of units) s += String.fromCharCode(u & 0xffff);
  return s;
}

function incrementUnits(units: number[], offset: number): number[] {
  const out = units.slice();
  let carry = offset;
  for (let i = out.length - 1; i >= 0 && carry > 0; i--) {
    const v = out[i] + carry;
    out[i] = v & 0xffff;
    carry = Math.floor(v / 0x10000);
  }
  return out;
}

function parseCMap(txt: string): { maps: Map<number, string>[]; codeLen: 1 | 2 } {
  const maps: Map<number, string>[] = [new Map(), new Map(), new Map(), new Map()];
  const add = (srcHex: string, dst: string) => {
    const src = srcHex.replace(/[^0-9a-fA-F]/g, '');
    const bytes = Math.max(1, Math.ceil(src.length / 2));
    if (bytes > 4) return;
    maps[bytes - 1].set(parseInt(src, 16), dst);
  };

  for (const m of txt.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) {
    const body = m[1];
    for (const p of body.matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>/g)) {
      add(p[1], hexToUnicode(p[2]));
    }
  }
  for (const m of txt.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) {
    const body = m[1];
    // <start> <end> [ <d1> <d2> ... ]
    for (const p of body.matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*\[([^\]]*)\]/g)) {
      const start = parseInt(p[1], 16);
      const end = parseInt(p[2], 16);
      const dsts = [...p[3].matchAll(/<([0-9a-fA-F]+)>/g)].map((x) => hexToUnicode(x[1]));
      for (let code = start; code <= end && code - start < dsts.length; code++) {
        add(p[1], dsts[code - start]);
      }
    }
    // <start> <end> <dstStart>
    for (const p of body.matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>/g)) {
      const start = parseInt(p[1], 16);
      const end = parseInt(p[2], 16);
      const baseUnits = hexToUnits(p[3]);
      const span = end - start;
      if (!Number.isFinite(span) || span < 0 || span > 65535) continue;
      // 找到该 src 长度
      const len = Math.max(1, Math.ceil(p[1].length / 2));
      if (len > 4) continue;
      for (let off = 0; off <= span; off++) {
        maps[len - 1].set(start + off, unitsToString(incrementUnits(baseUnits, off)));
      }
    }
  }

  // 如果 mappings 同时存在 1 字节和 2 字节，按 2 字节（Identity-H 常见）优先
  const codeLen: 1 | 2 = maps[1].size > 0 ? 2 : 1;
  return { maps, codeLen };
}

const GLYPHS: Record<string, string> = {
  space: ' ',
  exclam: '!',
  quotedbl: '"',
  numbersign: '#',
  dollar: '$',
  percent: '%',
  ampersand: '&',
  quotesingle: "'",
  parenleft: '(',
  parenright: ')',
  asterisk: '*',
  plus: '+',
  comma: ',',
  hyphen: '-',
  period: '.',
  slash: '/',
  zero: '0',
  one: '1',
  two: '2',
  three: '3',
  four: '4',
  five: '5',
  six: '6',
  seven: '7',
  eight: '8',
  nine: '9',
  colon: ':',
  semicolon: ';',
  less: '<',
  equal: '=',
  greater: '>',
  question: '?',
  at: '@',
  bracketleft: '[',
  backslash: '\\',
  bracketright: ']',
  asciicircum: '^',
  underscore: '_',
  grave: '`',
  braceleft: '{',
  bar: '|',
  braceright: '}',
  asciitilde: '~',
  quoteleft: '‘',
  quoteright: '’',
  quotedblleft: '“',
  quotedblright: '”',
  endash: '–',
  emdash: '—',
  bullet: '•',
  ellipsis: '…',
  nbspace: ' ',
  fi: 'fi',
  fl: 'fl',
  ff: 'ff',
  ffi: 'ffi',
  ffl: 'ffl',
};

function glyphToChar(name: string): string {
  if (GLYPHS[name] !== undefined) return GLYPHS[name];
  if (/^uni[0-9A-Fa-f]{4,}$/.test(name)) return hexToUnicode(name.slice(3, 7));
  if (/^u[0-9A-Fa-f]{4,6}$/.test(name)) {
    const cp = parseInt(name.slice(1), 16);
    try {
      return String.fromCodePoint(cp);
    } catch {
      return '';
    }
  }
  return '';
}

function winAnsiChar(b: number): string {
  try {
    return new TextDecoder('windows-1252').decode(new Uint8Array([b]));
  } catch {
    return String.fromCharCode(b);
  }
}

function buildFont(obj: PdfObj | undefined, objs: Map<number, PdfObj>, decodedCache: Map<number, Uint8Array>, rawStreams: Map<number, Uint8Array>): FontInfo {
  const font: FontInfo = {
    maps: [new Map(), new Map(), new Map(), new Map()],
    codeLen: 1,
    isType0: false,
    encoding: 'win',
    differences: new Map(),
  };
  if (!obj) return font;
  const dict = obj.dict;
  const subtype = dictName(dict, 'Subtype');
  font.isType0 = subtype === 'Type0';
  const encName = dictName(dict, 'Encoding');
  if (encName === 'Identity-H' || encName === 'Identity-V' || font.isType0) {
    font.codeLen = 2;
  }
  if (encName === 'MacRomanEncoding') font.encoding = 'mac';
  if (font.isType0) {
    if (/UTF16/i.test(encName)) font.encodingLabel = 'utf-16be';
    else if (/UCS2/i.test(encName)) font.encodingLabel = 'utf-16be';
    else if (/^(?:GBK|GBpc|GB|GBK2K|GBKp)/i.test(encName) && /EUC/i.test(encName)) font.encodingLabel = 'gb18030';
    else if (/^(?:GBK2K|GBpc|GB)-EUC/i.test(encName)) font.encodingLabel = 'gb18030';
    else if (/^(?:B5|ETen|HKscs|CNS)/i.test(encName)) font.encodingLabel = 'big5';
    else if (/RKSJ|EUC-H|EUC-V/i.test(encName)) font.encodingLabel = 'shift_jis';
    else if (/^(?:KSC|KSCms|KSCpc)/i.test(encName)) font.encodingLabel = 'euc-kr';
  }
  const diffsRaw = valueAfterKey(dict, 'Differences');
  if (diffsRaw.startsWith('[')) {
    const arr = takeBalancedArray(diffsRaw);
    let code = 0;
    const toks = arr.match(/\/[^\s\/\[\]<>()]+|\d+/g) || [];
    for (const tk of toks) {
      if (tk.startsWith('/')) {
        const ch = glyphToChar(tk.slice(1));
        if (ch) font.differences.set(code, ch);
        code++;
      } else {
        code = parseInt(tk, 10);
      }
    }
  }
  const toUniRef = dictRef(dict, 'ToUnicode');
  if (toUniRef !== null) {
    let bytes = decodedCache.get(toUniRef) || null;
    if (!bytes) {
      const cmapObj = objs.get(toUniRef);
      if (cmapObj && cmapObj.streamStart >= 0) {
        bytes = decodeStreamBytes(rawStreams.get(cmapObj.num) || new Uint8Array(), cmapObj.dict);
        decodedCache.set(toUniRef, bytes);
      }
    }
    if (bytes) {
      const parsed = parseCMap(latin1(bytes));
      font.maps = parsed.maps;
      if (parsed.codeLen === 2) font.codeLen = 2;
    }
  }
  return font;
}

function decodeUtf16be(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i + 1 < bytes.length; i += 2) {
    const u = (bytes[i] << 8) | bytes[i + 1];
    if (u >= 0xd800 && u <= 0xdbff && i + 3 < bytes.length) {
      const lo = (bytes[i + 2] << 8) | bytes[i + 3];
      if (lo >= 0xdc00 && lo <= 0xdfff) {
        out += String.fromCodePoint(0x10000 + ((u - 0xd800) << 10) + (lo - 0xdc00));
        i += 2;
        continue;
      }
    }
    if (u !== 0xfeff) out += String.fromCharCode(u);
  }
  return out;
}

function decodeBytesByLabel(bytes: Uint8Array, label: string): string {
  if (label === 'utf-16be') return decodeUtf16be(bytes);
  try {
    return new TextDecoder(label).decode(bytes);
  } catch {
    let out = '';
    for (const b of bytes) out += String.fromCharCode(b);
    return out;
  }
}

function decodeFontBytes(font: FontInfo, bytes: Uint8Array): string {
  let out = '';
  if (font.codeLen === 2) {
    const map = font.maps[1];
    const map1 = font.maps[0];
    const hasMap = map.size > 0 || map1.size > 0;
    if (!hasMap && font.encodingLabel) return decodeBytesByLabel(bytes, font.encodingLabel);
    for (let i = 0; i + 1 < bytes.length; i += 2) {
      const code = (bytes[i] << 8) | bytes[i + 1];
      const s = map.get(code);
      if (s !== undefined) out += s;
      else if (font.codeLen === 2 && map1.has(code)) out += map1.get(code);
      else if (code >= 32 && code < 127) out += String.fromCharCode(code);
    }
    if (bytes.length % 2 === 1) {
      const s = map1.get(bytes[bytes.length - 1]);
      if (s !== undefined) out += s;
    }
    return out;
  }
  const map = font.maps[0];
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i];
    const mapped = map.get(b) ?? font.differences.get(b);
    if (mapped !== undefined) {
      out += mapped;
    } else if (font.encoding === 'mac') {
      try {
        out += new TextDecoder('macintosh').decode(new Uint8Array([b]));
      } catch {
        out += winAnsiChar(b);
      }
    } else {
      out += winAnsiChar(b);
    }
  }
  return out;
}

/* -------------------- 内容流解析 -------------------- */

function tokenizeContent(data: Uint8Array): Tok[] {
  const toks: Tok[] = [];
  const n = data.length;
  let i = 0;
  const isWs = (b: number) => b === 0 || b === 9 || b === 10 || b === 12 || b === 13 || b === 32;
  const isDelim = (b: number) =>
    b === 40 || b === 41 || b === 60 || b === 62 || b === 91 || b === 93 || b === 123 || b === 125 || b === 47 || b === 37;

  const parse = (inArray: boolean): Tok[] => {
    const list: Tok[] = [];
    while (i < n) {
      const b = data[i];
      if (isWs(b)) {
        i++;
        continue;
      }
      if (b === 37) {
        while (i < n && data[i] !== 10 && data[i] !== 13) i++;
        continue;
      }
      if (b === 93 && inArray) {
        i++;
        return list;
      }
      if (b === 91) {
        i++;
        list.push({ t: 'arr', items: parse(true) });
        continue;
      }
      if (b === 60) {
        if (data[i + 1] === 60) {
          // 内联字典 << ... >>：内容流里极少携带文本，跳过它
          let depth = 0;
          while (i < n) {
            if (data[i] === 60 && data[i + 1] === 60) {
              depth++;
              i += 2;
            } else if (data[i] === 62 && data[i + 1] === 62) {
              depth--;
              i += 2;
              if (depth <= 0) break;
            } else i++;
          }
          continue;
        }
        i++;
        let hex = '';
        while (i < n && data[i] !== 62) {
          if (!isWs(data[i])) hex += String.fromCharCode(data[i]);
          i++;
        }
        i++;
        if (hex.length % 2) hex += '0';
        const bytes = new Uint8Array(hex.length / 2);
        for (let k = 0; k < bytes.length; k++) bytes[k] = parseInt(hex.slice(k * 2, k * 2 + 2), 16) || 0;
        list.push({ t: 'str', bytes });
        continue;
      }
      if (b === 40) {
        i++;
        let depth = 1;
        const out: number[] = [];
        while (i < n && depth > 0) {
          const c = data[i++];
          if (c === 92) {
            if (i >= n) break;
            const e = data[i++];
            if (e === 110) out.push(10);
            else if (e === 114) out.push(13);
            else if (e === 116) out.push(9);
            else if (e === 98) out.push(8);
            else if (e === 102) out.push(12);
            else if (e === 40 || e === 41 || e === 92) out.push(e);
            else if (e === 13) {
              if (data[i] === 10) i++;
            } else if (e === 10) {
              /* line continuation */
            } else if (e >= 48 && e <= 55) {
              let oct = String.fromCharCode(e);
              for (let k = 0; k < 2 && i < n && data[i] >= 48 && data[i] <= 55; k++) oct += String.fromCharCode(data[i++]);
              out.push(parseInt(oct, 8) & 0xff);
            } else out.push(e);
          } else if (c === 40) {
            depth++;
            out.push(c);
          } else if (c === 41) {
            depth--;
            if (depth > 0) out.push(c);
          } else {
            out.push(c);
          }
        }
        list.push({ t: 'str', bytes: new Uint8Array(out) });
        continue;
      }
      if (b === 47) {
        i++;
        let name = '';
        while (i < n && !isWs(data[i]) && !isDelim(data[i])) {
          if (data[i] === 35 && i + 2 < n) {
            const hx = String.fromCharCode(data[i + 1], data[i + 2]);
            if (/^[0-9a-fA-F]{2}$/.test(hx)) {
              name += String.fromCharCode(parseInt(hx, 16));
              i += 3;
              continue;
            }
          }
          name += String.fromCharCode(data[i++]);
        }
        list.push({ t: 'name', v: name });
        continue;
      }
      // number or operator
      let s = '';
      while (i < n && !isWs(data[i]) && !isDelim(data[i])) s += String.fromCharCode(data[i++]);
      if (!s) {
        i++;
        continue;
      }
      if (/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(s)) {
        list.push({ t: 'num', v: parseFloat(s) });
      } else {
        list.push({ t: 'op', v: s });
      }
    }
    return list;
  };
  toks.push(...parse(false));
  return toks;
}

function extractContentText(data: Uint8Array, fonts: Map<string, FontInfo>): string {
  const toks = tokenizeContent(data);
  const operands: Tok[] = [];
  let font: FontInfo = buildFont(undefined, new Map(), new Map(), new Map());
  let fontSize = 12;
  let out = '';
  let lastY: number | null = null;
  let lastX = 0;
  let inText = false;

  const newline = () => {
    if (!out) return;
    if (!out.endsWith('\n')) out += '\n';
  };
  const appendText = (s: string) => {
    if (!s) return;
    out += s;
  };

  for (const tk of toks) {
    if (tk.t !== 'op') {
      operands.push(tk);
      continue;
    }
    const op = tk.v;
    const num = (idx: number) => {
      const t = operands[idx];
      return t && t.t === 'num' ? t.v : 0;
    };
    if (op === 'BT') {
      inText = true;
      lastY = null;
      lastX = 0;
    } else if (op === 'ET') {
      inText = false;
    } else if (op === 'Tf') {
      const nm = operands[0]?.t === 'name' ? operands[0].v : '';
      fontSize = num(1) || fontSize;
      if (nm && fonts.has(nm)) font = fonts.get(nm)!;
    } else if (op === 'Tm') {
      const x = num(4);
      const y = num(5);
      if (inText && lastY !== null && Math.abs(y - lastY) > Math.max(1, fontSize * 0.35)) newline();
      if (inText && lastY !== null && Math.abs(y - lastY) <= Math.max(1, fontSize * 0.35) && Math.abs(x - lastX) > fontSize * 1.5) {
        if (out && !/\s$/.test(out)) out += ' ';
      }
      lastX = x;
      lastY = y;
    } else if (op === 'Td' || op === 'TD') {
      const ty = num(1);
      const tx = num(0);
      if (inText && Math.abs(ty) > 0.05) newline();
      else if (inText && Math.abs(tx) > fontSize * 1.5 && out && !/\s$/.test(out)) out += ' ';
      if (lastY !== null) lastY += ty;
      lastX += tx;
    } else if (op === 'T*') {
      newline();
    } else if (op === 'Tj' || op === "'" || op === '"') {
      if (op !== 'Tj') newline();
      const t = op === '"' ? operands[2] : operands[0];
      if (t && t.t === 'str') appendText(decodeFontBytes(font, t.bytes));
    } else if (op === 'TJ') {
      const arr = operands[0];
      if (arr && arr.t === 'arr') {
        for (const item of arr.items) {
          if (item.t === 'str') appendText(decodeFontBytes(font, item.bytes));
          else if (item.t === 'num' && item.v <= -180) {
            if (out && !/\s$/.test(out)) out += ' ';
          }
        }
      }
    }
    operands.length = 0;
  }
  return out;
}

/* -------------------- 页面文本整理 -------------------- */

const SENTENCE_END = /[。！？!?.…；;：:]["”’」』）)]?$/;

function reflowPage(raw: string): string[] {
  const rawLines = raw
    .replace(/\r/g, '\n')
    .split('\n')
    .map((l) => l.replace(/[\t \u00a0\u3000]+/g, ' ').trim())
    .filter(Boolean);
  const paras: string[] = [];
  let cur = '';
  const flush = () => {
    if (cur.trim()) paras.push(cur.trim());
    cur = '';
  };
  for (const line of rawLines) {
    // 去掉行内孤立页码
    if (/^[-—\s]*\d{1,4}[-—\s]*$/.test(line) && line.length <= 6) continue;
    if (isHeadingLine(line)) {
      flush();
      paras.push(line);
      continue;
    }
    if (!cur) {
      cur = line;
      continue;
    }
    if (SENTENCE_END.test(cur) || cur.length > 1200) {
      flush();
      cur = line;
      continue;
    }
    const a = cur[cur.length - 1];
    const b = line[0];
    const asciiA = /[A-Za-z0-9]/.test(a);
    const asciiB = /[A-Za-z0-9]/.test(b);
    if (asciiA && asciiB) cur += ' ' + line;
    else cur += line;
    if (SENTENCE_END.test(line)) flush();
  }
  flush();
  return paras;
}

/* -------------------- 主入口 -------------------- */

export async function parsePdf(bytes: Uint8Array, fallbackTitle: string): Promise<ParsedBook> {
  const raw = latin1(bytes);
  if (!/%PDF-/.test(raw.slice(0, 1024))) throw new Error('不是有效的 PDF 文件');
  if (/\/Encrypt\s+\d+\s+\d+\s+R|\/Encrypt\s*<</.test(raw)) {
    throw new Error('PDF 已加密，暂不支持解析加密文档');
  }

  const objs = new Map<number, PdfObj>();
  const rawBytesSlice = new Map<number, Uint8Array>();
  const objRe = /(^|[^\d])(\d+)\s+(\d+)\s+obj\b/g;
  let m: RegExpExecArray | null;
  while ((m = objRe.exec(raw))) {
    const num = parseInt(m[2], 10);
    const start = objRe.lastIndex;
    let endObj = raw.indexOf('endobj', start);
    if (endObj < 0) break;
    const streamPos = raw.indexOf('stream', start);
    let dict = '';
    let streamStart = -1;
    let streamEnd = -1;
    let nextPos = endObj + 6;
    if (streamPos >= 0 && streamPos < endObj) {
      // 确认 stream 前面是字典/空白，且后面紧跟换行（避免 matches 到字符串中的 stream）
      const after = raw.slice(streamPos + 6, streamPos + 8);
      if (/^\r\n|^\n|^\r/.test(after)) {
        dict = stripDictOuter(raw.slice(start, streamPos));
        streamStart = streamPos + 6;
        if (raw[streamStart] === '\r') streamStart++;
        if (raw[streamStart] === '\n') streamStart++;
        const lenRaw = valueAfterKey(dict, 'Length');
        const lenDirect = /^(\d+)(?!\s+\d+\s+R)/.exec(lenRaw);
        if (lenDirect) {
          streamEnd = Math.min(raw.length, streamStart + parseInt(lenDirect[1], 10));
        }
        const es = raw.indexOf('endstream', streamEnd > 0 ? streamEnd : streamStart);
        if (streamEnd < 0 || es < 0) {
          if (es >= 0) streamEnd = es;
          else streamEnd = streamStart;
        }
        // 如果 streamEnd 指向的位置并不是 endstream 附近，退回查找 endstream
        if (raw.slice(streamEnd, streamEnd + 20).indexOf('endstream') < 0 && es >= 0 && Math.abs(es - streamEnd) < 4096) {
          streamEnd = es;
        }
        const ds = raw.indexOf('endstream', streamEnd);
        if (ds >= 0) {
          const eo = raw.indexOf('endobj', ds + 9);
          nextPos = eo >= 0 ? eo + 6 : ds + 9;
        } else {
          const eo = raw.indexOf('endobj', streamEnd);
          nextPos = eo >= 0 ? eo + 6 : endObj + 6;
        }
      } else {
        dict = stripDictOuter(raw.slice(start, endObj));
      }
    } else {
      dict = stripDictOuter(raw.slice(start, endObj));
    }
    if (dict.trim().startsWith('<<')) dict = stripDictOuter(dict);
    if (streamStart >= 0 && streamEnd > streamStart) {
      rawBytesSlice.set(num, bytes.subarray(streamStart, streamEnd));
    }
    objs.set(num, { num, dict, streamStart, streamEnd });
    objRe.lastIndex = Math.max(nextPos, objRe.lastIndex);
  }

  if (!objs.size) throw new Error('PDF 文件损坏，未找到任何对象');

  // 解码缓存（流按需解码）
  const decodedCache = new Map<number, Uint8Array>();
  const getStream = (num: number): Uint8Array | null => {
    if (decodedCache.has(num)) return decodedCache.get(num)!;
    const obj = objs.get(num);
    if (!obj || obj.streamStart < 0) return null;
    const src = rawBytesSlice.get(num) || new Uint8Array();
    const out = decodeStreamBytes(src, obj.dict);
    decodedCache.set(num, out);
    return out;
  };

  // 展开 PDF 1.5 对象流 /ObjStm
  for (const obj of [...objs.values()]) {
    if (!/\/Type\s*\/ObjStm\b/.test(obj.dict)) continue;
    const data = getStream(obj.num);
    if (!data) continue;
    const text = latin1(data);
    const n = dictNumber(obj.dict, 'N') ?? 0;
    const first = dictNumber(obj.dict, 'First') ?? 0;
    const header = text.slice(0, first).trim().split(/\s+/);
    for (let k = 0; k < n; k++) {
      const onum = parseInt(header[k * 2] || '', 10);
      const off = parseInt(header[k * 2 + 1] || '', 10);
      if (!Number.isFinite(onum) || !Number.isFinite(off)) continue;
      const nextOff = k + 1 < n ? parseInt(header[(k + 1) * 2 + 1] || '', 10) : data.length - first;
      const s = text.slice(first + off, Number.isFinite(nextOff) ? first + nextOff : undefined);
      if (!objs.has(onum)) {
        objs.set(onum, { num: onum, dict: stripDictOuter(s.trim()), streamStart: -1, streamEnd: -1 });
      }
    }
  }

  // 资源子字典 / 字体集合
  const subDict = (dict: string, key: string): string => {
    let s = valueAfterKey(dict, key);
    if (!s) return '';
    if (s.startsWith('<<')) return takeBalancedDict(s);
    const ref = refFromValue(s);
    if (ref !== null) {
      const o = objs.get(ref);
      return o ? o.dict : '';
    }
    return '';
  };
  const arrayRefs = (dict: string, key: string): number[] => {
    let s = valueAfterKey(dict, key);
    if (!s) return [];
    if (s.startsWith('[')) {
      const arr = takeBalancedArray(s);
      return [...arr.matchAll(/(\d+)\s+\d+\s+R/g)].map((x) => parseInt(x[1], 10));
    }
    const ref = refFromValue(s);
    return ref !== null ? [ref] : [];
  };

  const findCatalog = () => {
    for (const o of objs.values()) if (/\/Type\s*\/Catalog\b/.test(o.dict)) return o;
    return null;
  };
  const catalog = findCatalog();
  const pageOrder: number[] = [];
  const visited = new Set<number>();
  const walkPages = (num: number) => {
    if (visited.has(num)) return;
    visited.add(num);
    const o = objs.get(num);
    if (!o) return;
    if (/\/Type\s*\/Page\b(?!s)/.test(o.dict)) {
      pageOrder.push(num);
      return;
    }
    for (const kid of arrayRefs(o.dict, 'Kids')) walkPages(kid);
  };
  if (catalog) {
    const root = dictRef(catalog.dict, 'Pages');
    if (root !== null) walkPages(root);
  }
  if (!pageOrder.length) {
    for (const o of [...objs.values()].sort((a, b) => a.num - b.num)) {
      if (/\/Type\s*\/Page\b(?!s)/.test(o.dict)) pageOrder.push(o.num);
    }
  }
  if (!pageOrder.length) throw new Error('PDF 里没有找到页面');

  // 找页面资源（可能从父节点继承）
  const getResources = (pageObj: PdfObj): string => {
    let cur: PdfObj | undefined = pageObj;
    for (let depth = 0; cur && depth < 20; depth++) {
      const r = subDict(cur.dict, 'Resources');
      if (r) return r;
      const parent = dictRef(cur.dict, 'Parent');
      cur = parent !== null ? objs.get(parent) : undefined;
    }
    return '';
  };

  const pagesText: string[] = [];
  for (const pnum of pageOrder) {
    const page = objs.get(pnum)!;
    const res = getResources(page);
    const fontDict = subDict(res, 'Font');
    const fonts = new Map<string, FontInfo>();
    for (const fm of fontDict.matchAll(/\/([^\s\/<>\[\]()]+)\s+(\d+)\s+\d+\s+R/g)) {
      fonts.set(fm[1], buildFont(objs.get(parseInt(fm[2], 10)), objs, decodedCache, rawBytesSlice));
    }
    const contentRefs = arrayRefs(page.dict, 'Contents');
    const chunks: Uint8Array[] = [];
    for (const ref of contentRefs) {
      const data = getStream(ref);
      if (data) chunks.push(data);
    }
    if (!chunks.length) continue;
    let total = 0;
    for (const c of chunks) total += c.length + 1;
    const joined = new Uint8Array(total);
    let pos = 0;
    for (const c of chunks) {
      joined.set(c, pos);
      pos += c.length;
      joined[pos++] = 10;
    }
    const txt = extractContentText(joined, fonts);
    if (txt.trim()) pagesText.push(txt);
  }

  if (!pagesText.length) {
    throw new Error('PDF 没有可提取的文字层（可能是扫描版，需要 OCR）');
  }

  const infoRefMatch = /\/Info\s+(\d+)\s+\d+\s+R/.exec(raw);
  let title = '';
  let author = '';
  let year = '';
  let subject = '';
  if (infoRefMatch) {
    const info = objs.get(parseInt(infoRefMatch[1], 10));
    if (info) {
      title = dictString(info.dict, 'Title');
      author = dictString(info.dict, 'Author');
      subject = dictString(info.dict, 'Subject');
      const date = dictString(info.dict, 'CreationDate');
      year = /(\d{4})/.exec(date)?.[1] || '';
    }
  }
  title = title.replace(/\s+/g, ' ').trim() || fallbackTitle || '未命名';
  author = author.replace(/\s+/g, ' ').trim();
  subject = subject.replace(/\s+/g, ' ').trim().slice(0, 160);

  const paragraphs: string[] = [];
  for (const pt of pagesText) paragraphs.push(...reflowPage(pt));
  if (!paragraphs.length) throw new Error('PDF 没有可提取的文字层（可能是扫描版，需要 OCR）');

  let chapters = chaptersFromParagraphs(paragraphs, title);
  if (!chapters.length) throw new Error('PDF 没有可读的正文');
  // 若按页提取出的标题分章只有一个且没有明确章节，仍保留自动分节结果
  const chars = chapters.reduce((sum, c) => sum + countChars(c.ps), 0);
  return { title, author, pub: '', year, blurb: subject, lang: '中文', chapters, chars };
}