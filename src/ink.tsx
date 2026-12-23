import React, { createContext, useContext } from 'react';

/** 墨水屏模式统一纸面：严格中性灰（R=G=B），不偏黄；Web / iOS / Android 共用同一套色值 */
export const INK_PAPER = '#E9E9E9';
export const INK_PAPER_GLASS = '#F5F5F5';
export const INK_PAPER_WELL = '#DEDEDE';
export const INK_PAPER_LINE = 'rgba(0,0,0,0.14)';
export const INK_INK = '#111111';
export const INK_INK2 = '#5B5B5B';
export const INK_INK3 = '#8E8E8E';

const InkModeContext = createContext(false);

export function InkModeProvider({ value, children }: { value: boolean; children: React.ReactNode }) {
  return <InkModeContext.Provider value={value}>{children}</InkModeContext.Provider>;
}

export function useInkMode(): boolean {
  return useContext(InkModeContext);
}

/** 把任意 #RRGGBB 转成等亮度中性灰，用于墨水屏下压掉书封/彩色插画的颜色 */
export function toInkGray(hex: string): string {
  const raw = hex.replace('#', '');
  if (raw.length !== 6) return hex;
  const n = parseInt(raw, 16);
  if (Number.isNaN(n)) return hex;
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  const v = Math.round(0.299 * r + 0.587 * g + 0.114 * b);
  return `#${[v, v, v].map((c) => c.toString(16).padStart(2, '0')).join('')}`;
}