/**
 * 藏卷桌面版内置静态服务器：
 *   - 托管 dist/ 里的 Web 构建（同 Windows 打包内 resources/app/dist）
 *   - 把 /api/* 反向代理到本机桥接（默认 http://127.0.0.1:7788），这样 App 默认的同源请求
 *     无需改配置就能连上 zlib / 神经语音；桥接没启动时返回可读 JSON 错误，App 自动走示例数据 + 系统朗读。
 * 纯 Node 标准库实现，不依赖 Electron API，方便单测。
 */
const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');
const { createZlibHandler } = require('./zlib-api.cjs');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.svg': 'image/svg+xml',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.mp3': 'audio/mpeg',
};

function createDesktopServer({ distDir, bridgeBase, zlibBin, libraryDir, onApiLog, syncBase }) {
  const root = path.resolve(distDir);
  const bridge = bridgeBase ? new URL(bridgeBase) : null;
  // 云端同步：桌面版的 /api/sync* 转发到与 H5 相同的服务端，书架 / 文件夹 / 进度 / 书籍正文跨端互通
  const syncUrl = syncBase || process.env.CANGJUAN_SYNC_BASE || '';
  const sync = syncUrl ? new URL(syncUrl) : null;
  // 有 zlibBin 时走内置 zlib（Windows 便携版默认）；否则沿用外部桥接反向代理
  const handleZlibApi = zlibBin ? createZlibHandler({ zlibBin, libraryDir, log: onApiLog }) : null;

  const server = http.createServer((req, res) => {
    let url;
    try {
      url = new URL(req.url, `http://127.0.0.1`);
    } catch {
      res.writeHead(400, { 'Content-Type': 'text/plain' });
      res.end('Bad Request');
      return;
    }
    if (
      url.pathname === '/api/sync' ||
      url.pathname === '/api/sync/books' ||
      url.pathname.startsWith('/api/auth/') ||
      // 内置 zlib 模式没有 Python 桥接，DJVU 转换转发到云端同源接口
      (url.pathname === '/api/convert' && handleZlibApi)
    ) {
      proxySync(req, res, url);
      return;
    }
    if (url.pathname.startsWith('/api/')) {
      if (handleZlibApi) {
        handleZlibApi(req, res, url);
      } else {
        proxy(req, res, url);
      }
      return;
    }
    serveStatic(req, res, url);
  });

  function sendJson(res, status, obj) {
    const body = JSON.stringify(obj);
    res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Length': Buffer.byteLength(body),
      'Access-Control-Allow-Origin': '*',
      'Cache-Control': 'no-store',
    });
    res.end(body);
  }

  function proxySync(req, res, url) {
    const mod = sync.protocol === 'https:' ? https : http;
    const basePath = sync.pathname.replace(/\/+$/, '');
    const headers = {
      ...req.headers,
      host: sync.host,
      origin: sync.origin,
      referer: `${sync.origin}/`,
      'accept-encoding': 'identity',
    };
    delete headers.cookie;
    const upstream = mod.request(
      {
        protocol: sync.protocol,
        hostname: sync.hostname,
        port: sync.port || (sync.protocol === 'https:' ? 443 : 80),
        path: basePath + url.pathname + url.search,
        method: req.method,
        headers,
      },
      (up) => {
        const outHeaders = { ...up.headers, 'access-control-allow-origin': '*', 'cache-control': 'no-store' };
        res.writeHead(up.statusCode || 502, outHeaders);
        up.pipe(res);
      }
    );
    upstream.on('error', (err) => {
      if (!res.headersSent) {
        sendJson(res, 502, { ok: false, error: `云端同步不可用（${sync.origin}）：${err.message}` });
      } else {
        res.destroy();
      }
    });
    upstream.setTimeout(60000, () => upstream.destroy(new Error('云端同步超时')));
    req.pipe(upstream);
  }

  function proxy(req, res, url) {
    if (!bridge) {
      const body = JSON.stringify({
        ok: false,
        error: '未配置书源：请设置 CANGJUAN_ZLIB 指向 zlib 可执行文件，或设置 CANGJUAN_BRIDGE 指向外部桥接地址',
      });
      res.writeHead(502, {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Length': Buffer.byteLength(body),
        'Access-Control-Allow-Origin': '*',
      });
      res.end(body);
      return;
    }
    const headers = { ...req.headers, host: bridge.host };
    delete headers['accept-encoding']; // 避免桥接压缩后透传 Content-Length 不一致
    const upstream = http.request(
      {
        hostname: bridge.hostname,
        port: bridge.port || 80,
        path: url.pathname + url.search,
        method: req.method,
        headers,
      },
      (up) => {
        res.writeHead(up.statusCode || 502, {
          ...up.headers,
          'access-control-allow-origin': '*',
        });
        up.pipe(res);
      }
    );
    upstream.on('error', () => {
      const body = JSON.stringify({
        ok: false,
        error: `未连接桥接（${bridge.origin}）：在电脑上启动 zlib-bridge.py，或在「我的 → 桥接地址」改成桥接电脑的地址`,
      });
      res.writeHead(502, {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Length': Buffer.byteLength(body),
        'Access-Control-Allow-Origin': '*',
      });
      res.end(body);
    });
    upstream.setTimeout(0);
    req.pipe(upstream);
  }

  function serveStatic(req, res, url) {
    let p;
    try {
      p = decodeURIComponent(url.pathname);
    } catch {
      p = url.pathname;
    }
    if (p === '/' || p === '') p = '/index.html';
    const file = path.normalize(path.join(root, p));
    if (!file.startsWith(root)) {
      res.writeHead(403, { 'Content-Type': 'text/plain' });
      res.end('Forbidden');
      return;
    }
    fs.stat(file, (err, st) => {
      if (err || !st.isFile()) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Not Found');
        return;
      }
      res.writeHead(200, {
        'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
        'Content-Length': st.size,
        'Cache-Control': 'no-cache',
      });
      if (req.method === 'HEAD') {
        res.end();
        return;
      }
      fs.createReadStream(file).pipe(res);
    });
  }

  return server;
}

module.exports = { createDesktopServer };