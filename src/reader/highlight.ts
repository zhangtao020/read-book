/** 听书朗读高亮类型与分页 / 滚动两种排版共用的行内高亮切分工具 */
export type PageHighlight = { chapterIndex: number; p: number; s: number; e: number };

/** 把 hex 颜色转成带透明度的 rgba，用作朗读高亮底色（兼容各阅读主题） */
export function withAlpha(hex: string, alpha: number): string {
  const m = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!m) return hex;
  const n = parseInt(m[1], 16);
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  return `rgba(${r},${g},${b},${alpha})`;
}

/** 计算某一行里被朗读高亮覆盖的片段（可能横跨多行） */
export function splitLineHighlight(
  line: string,
  meta: { p: number; s: number; e: number } | undefined,
  hl: PageHighlight | null | undefined
): { pre: string; mid: string; post: string } | null {
  if (!hl || !meta || meta.p !== hl.p || meta.e <= meta.s) return null;
  const from = Math.max(hl.s, meta.s);
  const to = Math.min(hl.e, meta.e);
  if (to <= from) return null;
  const prefix = line.startsWith('　　') ? 2 : 0;
  const a = Math.max(0, Math.min(line.length, from - meta.s + prefix));
  const b = Math.max(a, Math.min(line.length, to - meta.s + prefix));
  if (b <= a) return null;
  return { pre: line.slice(0, a), mid: line.slice(a, b), post: line.slice(b) };
}