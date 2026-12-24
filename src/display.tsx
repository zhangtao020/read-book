import React, { createContext, useContext } from 'react';
import { colors, nightColors, type Palette } from './theme';
import { editorialColors, nightEditorialColors, type EditorialPalette } from './editorialTheme';
import type { DisplayMode } from './types';

/**
 * 全局显示模式：
 * - day  日间：暖白纸面（纸质书皮肤 #EFECE2 / 水滴胶囊皮肤 #F4F2ED）
 * - night 深夜：暖夜低对比纸墨（#1E1A15 夜纸 + #D6CCB9 主墨），两套皮肤与阅读页统一生效
 * - ink  墨水屏：中性灰纸面 + 全局灰阶（沿用原 InkModeProvider / InkGrain）
 */
export type { DisplayMode };

export const DISPLAY_MODES: DisplayMode[] = ['day', 'night', 'ink'];

const DisplayModeContext = createContext<DisplayMode>('day');

export function DisplayModeProvider({ mode, children }: { mode: DisplayMode; children: React.ReactNode }) {
  return <DisplayModeContext.Provider value={mode}>{children}</DisplayModeContext.Provider>;
}

export function useDisplayMode(): DisplayMode {
  return useContext(DisplayModeContext);
}

export function isNightMode(mode: DisplayMode): boolean {
  return mode === 'night';
}

/** 当前是否处于深夜模式 */
export function useNightMode(): boolean {
  return useContext(DisplayModeContext) === 'night';
}

/**
 * 水滴胶囊（经典版）/ 常规界面色板。
 * 深夜模式返回暖夜色板；日间与墨水屏返回日间色板（墨水屏的灰阶由全局滤镜 / 主题色板负责）。
 */
export function usePalette(): Palette {
  return useContext(DisplayModeContext) === 'night' ? nightColors : colors;
}

/**
 * 纸质书（编辑式）色板。
 * 深夜模式返回暖夜纸面色板；日间与墨水屏返回日间纸面色板。
 */
export function useEditorial(): EditorialPalette {
  return useContext(DisplayModeContext) === 'night' ? nightEditorialColors : editorialColors;
}