import { Platform, useWindowDimensions } from 'react-native';

/** 桌面布局断点：Windows 桌面版（Electron）与宽屏 Web 生效；手机竖屏保持原生 iOS 布局 */
export const DESKTOP_BP = 960;
/** 桌面左侧导航栏宽度 */
export const SIDEBAR_W = 248;
/** 桌面版内容列最大宽度与页面左右留白：所有页面共用同一版心，避免宽屏下内容缩成一窄条 */
export const DESK_MAX_W = 1200;
export const DESK_PAD_X = 40;

/**
 * 手机浏览器（含开启「桌面版网站」的移动端）始终使用移动端布局。
 * 开启桌面版网站时视口宽度会变成 ~980px，仅靠宽度断点会误判成桌面版。
 */
function isPhoneBrowser(): boolean {
  if (Platform.OS !== 'web') return false;
  try {
    const ua = String((globalThis as { navigator?: { userAgent?: string } }).navigator?.userAgent || '');
    return /iPhone|iPod|Windows Phone|BlackBerry|Opera Mini|IEMobile|Android.*Mobile/i.test(ua);
  } catch {
    return false;
  }
}

export function useIsDesktop(): boolean {
  const { width } = useWindowDimensions();
  if (isPhoneBrowser()) return false;
  return Platform.OS === 'web' && width >= DESKTOP_BP;
}