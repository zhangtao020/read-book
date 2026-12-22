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