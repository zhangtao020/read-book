/**
 * 书名规范化：
 * - 下载解析、书源搜索结果与本地导入的书名可能带 HTML 实体、CDATA、换行/零宽字符，
 *   或直接是「未命名 / Untitled」这类占位值；统一清洗后再展示与合并。
 * - 用户手动改名时保留输入内容，只做空白与非法控制字符清理。
 */

const TITLE_ENTITIES: Record<string, string> = {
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
  bull: '•',
  copy: '©',
  reg: '®',
  trade: '™',
  times: '×',
  shy: '',
};

const BOOK_EXT_RE = /\.(epub|txt|pdf|mobi|azw3|azw|prc|fb2|djvu|djv|rtf)$/i;

const PLACEHOLDER_TITLES = new Set([
  '未命名',
  '未命名书籍',
  '未命名书名',
  '未命名文件',
  '无标题',
  '未知',
  '未知书名',
  '书籍',
  '书名',
  '标题',
  'untitled',
  'untitled book',
  'untitled document',
  'unknown',
  'unknown book',
  'unknown title',
  'no title',
  'noname',
  'none',
  'null',
  'undefined',
]);

function decodeTitleEntities(input: string): string {
  return input.replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]+);/gi, (m, code: string) => {
    if (code[0] === '#') {
      const n = code[1] === 'x' || code[1] === 'X' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      if (!Number.isFinite(n) || n <= 0 || n > 0x10ffff) return m;
      try {
        return String.fromCodePoint(n);
      } catch {
        return m;
      }
    }
    const v = TITLE_ENTITIES[code.toLowerCase()];
    return v !== undefined ? v : m;
  });
}

function stripMarkup(input: string): string {
  let s = input.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/gi, '$1');
  // 先解码再剥离标签，兼容被转义存储的 <b>书名</b>
  for (let i = 0; i < 2; i++) {
    const decoded = decodeTitleEntities(s);
    s = decoded.replace(/<[^>]*>/g, ' ');
    if (s === decoded) break;
  }
  return s;
}

/** 清洗自动来源（解析元数据 / 书源接口 / 文件名）的书名，不做占位判断 */
export function normalizeBookTitle(raw: unknown): string {
  let s = stripMarkup(String(raw ?? ''));
  s = s.replace(/[\u0000-\u001f\u007f]/g, ' ');
  s = s.replace(/[\u200b-\u200f\u202a-\u202e\u2060\ufeff]/g, '');
  if (typeof s.normalize === 'function') s = s.normalize('NFC');
  s = s.replace(/\s+/g, ' ').trim();
  s = s.replace(BOOK_EXT_RE, '').replace(/\s+/g, ' ').trim();
  return s.slice(0, 100);
}

/** 空值、未命名、Untitled 等占位书名不能覆盖已有书名 */
export function isBookTitlePlaceholder(raw: string): boolean {
  const t = normalizeBookTitle(raw).toLowerCase();
  if (!t) return true;
  return PLACEHOLDER_TITLES.has(t);
}

/** 清洗自动来源书名；占位值直接返回空串，交给调用方走回退 */
export function cleanBookTitle(raw: unknown): string {
  const t = normalizeBookTitle(raw);
  return isBookTitlePlaceholder(t) ? '' : t;
}

/** 用户手动输入的书名：保留输入原样（允许标点、版本号等），仅整理空白与限制长度 */
export function cleanUserBookTitle(raw: unknown): string {
  let s = String(raw ?? '');
  s = s.replace(/[\u0000-\u001f\u007f]/g, ' ');
  s = s.replace(/[\u200b-\u200f\u202a-\u202e\u2060\ufeff]/g, '');
  if (typeof s.normalize === 'function') s = s.normalize('NFC');
  return s.replace(/\s+/g, ' ').trim().slice(0, 80).trim();
}

/** 优先保留已有书名；已有书名是占位/空值时，才采用解析或回退书名 */
export function pickBookTitle(preferred: unknown, fallback?: unknown): string {
  return cleanBookTitle(preferred) || cleanBookTitle(fallback) || '未命名';
}