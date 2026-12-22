/* 藏卷 Web 离线壳：缓存页面与静态资源；书籍正文由 IndexedDB 保存。
 * 部署更新后如需强制清旧壳缓存，把 CACHE_NAME 版本号 +1 即可。 */
const CACHE_PREFIX = 'cangjuan-shell-';
const CACHE_NAME = CACHE_PREFIX + 'v2';
const CORE_ASSETS = [
  '/',
  '/index.html',
  '/manifest.webmanifest',
  '/favicon.png',
  '/favicon.ico',
  '/apple-touch-icon.png',
  '/icon-192.png',
  '/icon-512.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE_NAME);
      await Promise.all(
        CORE_ASSETS.map(async (url) => {
          try {
            const res = await fetch(url, { cache: 'reload' });
            if (res && (res.ok || res.type === 'opaque')) await cache.put(url, res.clone());
          } catch {
            // 单个资源失败不阻断 SW 安装
          }
        })
      );
      await self.skipWaiting();
    })()
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys.filter((k) => k.startsWith(CACHE_PREFIX) && k !== CACHE_NAME).map((k) => caches.delete(k))
      );
      await self.clients.claim();
    })()
  );
});

function isCacheablePath(pathname) {
  if (!pathname) return false;
  if (pathname.startsWith('/api/')) return false;
  if (pathname === '/sw.js') return false;
  return true;
}

async function cachePutSafe(key, res) {
  if (!res || !res.ok) return;
  try {
    const cache = await caches.open(CACHE_NAME);
    await cache.put(key, res.clone());
  } catch {
    // 配额不足 / 响应不可缓存时忽略
  }
}

async function handleNavigate(request) {
  const cache = await caches.open(CACHE_NAME);
  try {
    const res = await fetch(request);
    if (res && res.ok) {
      await cache.put('/', res.clone());
      await cache.put('/index.html', res.clone());
    }
    return res;
  } catch {
    const cached = (await cache.match('/')) || (await cache.match('/index.html'));
    if (cached) return cached;
    return new Response('当前处于离线状态，且本机还没有页面缓存。请联网打开一次藏卷。', {
      status: 503,
      headers: { 'Content-Type': 'text/plain; charset=utf-8' },
    });
  }
}

async function handleAsset(request) {
  const cache = await caches.open(CACHE_NAME);
  const hit = await cache.match(request);
  if (hit) return hit;
  try {
    const res = await fetch(request);
    await cachePutSafe(request, res);
    return res;
  } catch {
    // 离线且未命中缓存：返回明确的 504，避免控制台误判为挂起
    return new Response('', { status: 504, statusText: 'Offline' });
  }
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  let url;
  try {
    url = new URL(req.url);
  } catch {
    return;
  }
  if (url.origin !== self.location.origin) return;
  if (!isCacheablePath(url.pathname)) return;
  // 下拉刷新 / 强制更新请求带时间戳，绕过 SW 直达网络，避免拿到旧壳缓存
  if (url.searchParams.has('_r') || url.searchParams.has('_refresh')) return;
  if (req.mode === 'navigate') {
    event.respondWith(handleNavigate(req));
    return;
  }
  event.respondWith(handleAsset(req));
});

// 页面加载完 JS bundle 后发来资源清单，主动缓存首屏脚本 / 样式 / 图标，
// 这样即使第一次访问后立刻断网，重新打开也能正常启动。
self.addEventListener('message', (event) => {
  const data = event.data || {};
  if (data.type === 'CLEAR_SHELL') {
    event.waitUntil(
      (async () => {
        const keys = await caches.keys();
        await Promise.all(
          keys.filter((k) => k.startsWith(CACHE_PREFIX)).map((k) => caches.delete(k))
        );
      })()
    );
    return;
  }
  if (data.type !== 'PRECACHE' || !Array.isArray(data.urls)) return;
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE_NAME);
      await Promise.all(
        data.urls.map(async (raw) => {
          try {
            const url = new URL(raw, self.location.origin);
            if (url.origin !== self.location.origin) return;
            if (!isCacheablePath(url.pathname)) return;
            const key = url.pathname + url.search;
            const existing = await cache.match(key);
            if (existing) return;
            const res = await fetch(url.href);
            if (res && res.ok) await cache.put(key, res.clone());
          } catch {
            // 忽略单个资源失败
          }
        })
      );
    })()
  );
});