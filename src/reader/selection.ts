import { Platform } from 'react-native';

/** 读取落在阅读正文区域内的浏览器选区文字（Web / H5）；无选区或选区在工具栏等其它区域时返回空串 */
export function getSelectionTextWithin(root?: Element | null): string {
  if (Platform.OS !== 'web' || typeof window === 'undefined' || typeof document === 'undefined') return '';
  try {
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0) return '';
    const text = sel.toString().replace(/\s+/g, ' ').trim();
    if (!text) return '';
    const container = root || (document.querySelector('[data-testid="reader-content"]') as Element | null);
    if (!container) return '';
    const node = sel.anchorNode;
    const el = node && node.nodeType === 1 ? (node as Element) : node?.parentElement || null;
    if (!el || !container.contains(el)) return '';
    return text;
  } catch {
    return '';
  }
}

export type ReaderSelectionStart = {
  chapterIndex: number;
  p: number;
  s: number;
};

/** 读取浏览器选区在正文中的起始位置（章节 + 段落 + 字符偏移），用于从选中文字开始朗读 */
export function getSelectionStartInReader(): ReaderSelectionStart | null {
  if (Platform.OS !== 'web' || typeof window === 'undefined' || typeof document === 'undefined') return null;
  try {
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0) return null;
    const text = sel.toString().replace(/\s+/g, ' ').trim();
    if (!text) return null;
    const container = document.querySelector('[data-testid="reader-content"]') as Element | null;
    if (!container) return null;
    const range = sel.getRangeAt(0);
    const startNode = range.startContainer;
    const startEl = startNode && startNode.nodeType === 1 ? (startNode as Element) : startNode?.parentElement || null;
    if (!startEl || !container.contains(startEl)) return null;
    const lineEl = (startEl.closest ? startEl.closest('[data-line-meta]') : null) as HTMLElement | null;
    if (!lineEl) return null;
    const raw = lineEl.getAttribute('data-line-meta') || '';
    const parts = raw.split(':').map((x) => Number(x));
    if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n))) return null;
    const [chapterIndex, p, s, e] = parts;
    let renderedOffset = 0;
    try {
      const pre = document.createRange();
      pre.selectNodeContents(lineEl);
      pre.setEnd(range.startContainer, range.startOffset);
      renderedOffset = pre.toString().length;
    } catch {
      renderedOffset = 0;
    }
    const lineText = lineEl.textContent || '';
    const lead = lineText.length - lineText.trimStart().length;
    const offset = Math.max(0, Math.min(Math.max(0, e - s), renderedOffset - lead));
    return { chapterIndex, p, s: s + offset };
  } catch {
    return null;
  }
}

/** 清除浏览器选区（保存笔记 / 翻页 / 切换模式后调用） */
export function clearWebSelection(): void {
  if (Platform.OS !== 'web' || typeof window === 'undefined') return;
  try {
    window.getSelection()?.removeAllRanges();
  } catch {
    // 忽略
  }
}

/** 正文可被长按 / 拖选（覆盖 Pressable 在 Web 上的 user-select: none） */
export const selectableTextStyle =
  Platform.OS === 'web'
    ? ({
        userSelect: 'text',
        WebkitUserSelect: 'text',
        WebkitTouchCallout: 'default',
        cursor: 'text',
      } as object)
    : null;