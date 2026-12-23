import { useEffect, useState } from 'react';
import { AppState, Platform } from 'react-native';
import { useStore } from './store';
import type { ShelfStyle } from './types';

export type ShelfVariant = 'classic' | 'editorial';

/**
 * 书架首页 A/B：
 * - 按本地日期的「日」做奇偶分流：偶数日（2、4、6…）进首页显示编辑式新版；
 * - 奇数日（1、3、5…）保持经典版；
 * - 默认不落持久化分组，用户在同一天内体验稳定，隔天自然轮换；
 * - 在「我的」手动选择经典版/新版后固定，选择「自动」恢复按日期轮换。
 */
export function shelfVariantForDate(date: Date = new Date()): ShelfVariant {
  return date.getDate() % 2 === 0 ? 'editorial' : 'classic';
}

/** 把「我的」里的书架样式偏好解析成实际渲染的版本 */
export function resolveShelfVariant(style: ShelfStyle | undefined, date: Date = new Date()): ShelfVariant {
  if (style === 'classic' || style === 'editorial') return style;
  return shelfVariantForDate(date);
}

/**
 * 进入书架页时读取日期；页面挂在后台跨过零点后，下一次回到前台会重新判定。
 * App.tsx 切页签时会卸载/重挂 ShelfScreen，因此「进首页」也会按当天重新取版本。
 * 手动固定（prefs.shelfStyle）优先于日期自动判定。
 */
export function useShelfVariant(): ShelfVariant {
  const { prefs } = useStore();
  const [autoVariant, setAutoVariant] = useState<ShelfVariant>(() => shelfVariantForDate());

  useEffect(() => {
    const refresh = () => setAutoVariant(shelfVariantForDate());

    if (Platform.OS === 'web') {
      if (typeof document === 'undefined') return;
      const onVisibility = () => {
        if (document.visibilityState === 'visible') refresh();
      };
      document.addEventListener('visibilitychange', onVisibility);
      return () => document.removeEventListener('visibilitychange', onVisibility);
    }

    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') refresh();
    });
    return () => sub.remove();
  }, []);

  const style = prefs.shelfStyle;
  if (style === 'classic' || style === 'editorial') return style;
  return autoVariant;
}