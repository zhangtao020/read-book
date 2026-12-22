import { Platform } from 'react-native';

/** 缓存名需与 public/sw.js 中的 CACHE_PREFIX 保持一致 */
const SHELL_CACHE_PREFIX = 'cangjuan-shell-';

async function clearShellCaches(): Promise<void> {
  try {
    if (typeof caches !== 'undefined') {
      const keys = await caches.keys();
      await Promise.all(
        keys.filter((k) => k.startsWith(SHELL_CACHE_PREFIX)).map((k) => caches.delete(k))
      );
    }
  } catch {
    // 忽略：部分隐私模式禁用 Cache Storage
  }
}

/**
 * 手机 H5 下拉刷新 / 强制更新：
 * 1. 先绕过缓存探测线上最新页面，网络不可用时直接报错（不破坏离线壳）；
 * 2. 清掉旧 Service Worker 壳缓存并通知 SW 检查更新；
 * 3. 用带时间戳的 URL 重新导航，确保 iOS Safari / 主屏幕独立应用不会沿用旧 index.html 与旧 JS bundle。
 */
export async function refreshWebApp(): Promise<void> {
  if (Platform.OS !== 'web' || typeof window === 'undefined' || typeof location === 'undefined') return;

  let url: URL;
  try {
    url = new URL(location.href);
  } catch {
    location.reload();
    return;
  }

  const stamp = String(Date.now());
  const probe = new URL(url.toString());
  probe.searchParams.set('_refresh', stamp);

  let res: Response;
  try {
    res = await fetch(probe.toString(), {
      cache: 'no-store',
      credentials: 'same-origin',
      headers: { Pragma: 'no-cache', 'Cache-Control': 'no-cache' },
    });
  } catch {
    throw new Error('网络不可用，请稍后再试');
  }
  if (!res || !res.ok) {
    throw new Error('网络异常，请稍后再试');
  }

  await clearShellCaches();
  try {
    if ('serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg) {
        // 不等待 SW 更新完成，避免弱网时卡住刷新；新壳会在下次导航时生效
        void reg.update().catch(() => {});
        const worker = reg.active || navigator.serviceWorker.controller;
        try {
          worker?.postMessage({ type: 'CLEAR_SHELL' });
        } catch {
          // 忽略
        }
      }
    }
  } catch {
    // 忽略 SW 不可用的环境
  }

  const target = new URL(url.toString());
  target.searchParams.set('_r', stamp);
  location.replace(target.toString());
}