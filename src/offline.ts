import { Platform } from 'react-native';

/**
 * Web 端离线壳：注册 Service Worker，并把当前首屏 JS / 样式 / 图标清单交给 SW 预缓存。
 * 仅 HTTPS 或 localhost 生效（iOS Safari 同样要求安全上下文）；书本正文由 IndexedDB 存储。
 */
export function setupWebOffline(): void {
  if (Platform.OS !== 'web') return;
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return;
  if (!('serviceWorker' in navigator)) return;

  const secure =
    window.isSecureContext ||
    location.hostname === 'localhost' ||
    location.hostname === '127.0.0.1' ||
    location.protocol === 'https:';
  if (!secure) return;

  // 尽量申请持久化存储，降低浏览器在空间紧张或长期未访问时清理数据的概率
  try {
    const storage = navigator.storage as (StorageManager & { persist?: () => Promise<boolean> }) | undefined;
    if (storage && typeof storage.persist === 'function') void storage.persist().catch(() => {});
  } catch {
    // 忽略：部分浏览器不支持
  }

  const collectUrls = (): string[] => {
    const urls = new Set<string>(['/', '/index.html', '/manifest.webmanifest']);
    try {
      document
        .querySelectorAll<HTMLScriptElement | HTMLLinkElement>('script[src], link[href]')
        .forEach((el) => {
          const href = 'src' in el ? el.src : el.href;
          if (href && href.startsWith(location.origin)) urls.add(href);
        });
      const entries = performance.getEntriesByType('resource') as PerformanceResourceTiming[];
      entries.forEach((entry) => {
        if (entry && entry.name && entry.name.startsWith(location.origin)) urls.add(entry.name);
      });
    } catch {
      // 忽略
    }
    return Array.from(urls);
  };

  const register = () => {
    navigator.serviceWorker
      .register('/sw.js')
      .then(() => navigator.serviceWorker.ready)
      .then((reg) => {
        const push = () => {
          const worker = reg.active || navigator.serviceWorker.controller;
          if (!worker) return;
          try {
            worker.postMessage({ type: 'PRECACHE', urls: collectUrls() });
          } catch {
            // 忽略
          }
        };
        push();
        // 首帧字体 / 图片可能稍晚加载完，补一次清单
        window.setTimeout(push, 2500);
      })
      .catch(() => {
        // SW 注册失败时仍可在线使用；正文仍存 IndexedDB
      });
  };

  if (document.readyState === 'complete') register();
  else window.addEventListener('load', register, { once: true });
}