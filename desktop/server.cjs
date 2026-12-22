/**
 * 藏卷桌面版内置静态服务器：
 *   - 托管 dist/ 里的 Web 构建（同 Windows 打包内 resources/app/dist）
 *   - 把 /api/* 反向代理到本机桥接（默认 http://127.0.0.1:7788），这样 App 默认的同源请求
 *     无需改配置就能连上 zlib / 神经语音；桥接没启动时返回可读 JSON 错误，App 自动走示例数据 + 系统朗读。
 *   - 内置 zlib 模式（未设置 CANGJUAN_BRIDGE）时，/api/voices 与 /api/tts 转发到云端同源服务，
 *     复用线上 Edge 神经语音 / 讯飞超拟人；云端不可用时自动回退系统朗读。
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
  // 公开仓库不内置任何云端地址：通过 syncBase 参数或环境变量 CANGJUAN_SYNC_BASE 指定同步服务地址
  const syncRaw = (syncBase || process.env.CANGJUAN_SYNC_BASE || '').trim();
  const sync = syncRaw ? new URL(syncRaw) : null;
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
        // 内置 zlib 模式仍保留随包书源；神经语音转发到线上（Edge + 讯飞），断网/失败时再回退系统朗读
        if (req.method !== 'OPTIONS' && url.pathname === '/api/voices') {
          proxyCloudVoices(req, res, url);
          return;
        }
        if (req.method !== 'OPTIONS' && url.pathname === '/api/tts') {
          proxyCloudTts(req, res, url);
          return;
        }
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
    if (!sync) {
      sendJson(res, 503, { ok: false, error: '未配置云端同步地址（环境变量 CANGJUAN_SYNC_BASE）' });
      return;
    }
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

  /** 把请求转发到云端同源服务，供桌面端复用线上 TTS / 同步接口 */
  function startCloudRequest(req, url, timeoutMs, onResponse, onError) {
    if (!sync) {
      onError(new Error('未配置云端服务地址（环境变量 CANGJUAN_SYNC_BASE）'));
      return;
    }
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
      onResponse
    );
    upstream.on('error', onError);
    upstream.setTimeout(timeoutMs, () => upstream.destroy(new Error('请求超时')));
    req.on('aborted', () => upstream.destroy());
    req.pipe(upstream);
    return upstream;
  }

  /** 音色列表走线上；线上不可用时回退内置书源的 tts:false，让 App 正常显示未启用并用系统朗读 */
  function proxyCloudVoices(req, res, url) {
    let done = false;
    const fallback = () => {
      if (done || res.headersSent) return;
      done = true;
      Promise.resolve(handleZlibApi(req, res, url)).catch(() => {
        if (!res.headersSent) sendJson(res, 200, { ok: true, tts: false, voices: [] });
      });
    };
    startCloudRequest(
      req,
      url,
      6000,
      (up) => {
        const chunks = [];
        up.on('data', (c) => chunks.push(c));
        up.on('error', fallback);
        up.on('end', () => {
          if (done) return;
          if ((up.statusCode || 0) !== 200) {
            fallback();
            return;
          }
          const body = Buffer.concat(chunks);
          let valid = false;
          try {
            const j = JSON.parse(body.toString('utf8'));
            valid = !!j && typeof j === 'object' && typeof j.tts === 'boolean';
          } catch {
            valid = false;
          }
          if (!valid) {
            fallback();
            return;
          }
          done = true;
          res.writeHead(200, {
            'Content-Type': 'application/json; charset=utf-8',
            'Content-Length': body.length,
            'Access-Control-Allow-Origin': '*',
            'Cache-Control': 'no-store',
          });
          res.end(body);
        });
      },
      fallback
    );
  }

  /** 神经语音合成转发到线上；连接失败返回 503 JSON，App 收到后自动回退系统朗读 */
  function proxyCloudTts(req, res, url) {
    startCloudRequest(
      req,
      url,
      90000,
      (up) => {
        const status = up.statusCode || 502;
        res.writeHead(status, {
          ...up.headers,
          'access-control-allow-origin': '*',
        });
        up.on('error', () => res.destroy());
        up.pipe(res);
      },
      (err) => {
        if (!res.headersSent) {
          sendJson(res, 503, {
            ok: false,
            error: `在线神经语音不可用（${sync.origin}），已回退系统朗读：${err.message}`,
          });
        } else {
          res.destroy();
        }
      }
    );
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