/**
 * 藏卷桌面版内置 zlib 接口（Node 版桥接，纯标准库）：
 *   - 直接调用随包的 zlib.exe，无需 Python / 无需另开 zlib-bridge.py
 *   - 输出结构与 bridge/zlib-bridge.py 保持一致：/api/health /api/profile /api/search /api/download /api/voices
 *   - 神经语音 /api/tts 不在桌面版内置，返回 503 JSON，让 App 自动回退系统朗读
 *   - 登录态复用 zlib 自己的配置（首次需在终端执行 zlib login）
 */
const { execFile } = require('child_process');
const fs = require('fs');
const path = require('path');

const SEARCH_TIMEOUT = 70 * 1000;
const DOWNLOAD_TIMEOUT = 1800 * 1000;
const BOOK_ID_RE = /^[A-Za-z0-9][A-Za-z0-9:_.\-]{0,200}$/;

const TTS_VOICES = [
  { id: 'zh-CN-XiaoxiaoNeural', name: '晓晓', desc: '温润女声', gender: '女' },
  { id: 'zh-CN-XiaoyiNeural', name: '晓伊', desc: '清亮女声', gender: '女' },
  { id: 'zh-CN-YunxiNeural', name: '云希', desc: '青年男声', gender: '男' },
  { id: 'zh-CN-YunjianNeural', name: '云健', desc: '沉稳男声', gender: '男' },
  { id: 'zh-CN-YunyangNeural', name: '云扬', desc: '播音男声', gender: '男' },
];

const VERSION_CACHE = { value: '', at: 0 };
let downloadChain = Promise.resolve();

class ZlibError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'ZlibError';
    this.code = code;
  }
}

function runZlib(binary, args, timeout) {
  return new Promise((resolve) => {
    let child;
    try {
      child = execFile(
        binary,
        args,
        {
          encoding: 'utf8',
          timeout,
          maxBuffer: 32 * 1024 * 1024,
          windowsHide: true,
        },
        (err, stdout, stderr) => {
          const out = (stdout || '').trim();
          const errText = (stderr || '').trim();
          if (!err) {
            resolve({ code: 0, out, err: errText });
            return;
          }
          if (err.code === 'ENOENT') {
            resolve({ code: 127, out, err: `未找到 zlib 命令（${binary}）：请重新解压完整安装包，或设置环境变量 CANGJUAN_ZLIB` });
            return;
          }
          if (err.killed || err.signal === 'SIGTERM') {
            resolve({ code: 124, out, err: 'zlib 命令超时，请检查网络或稍后重试' });
            return;
          }
          resolve({ code: typeof err.code === 'number' ? err.code : 1, out, err: errText });
        }
      );
    } catch (e) {
      resolve({ code: 127, out: '', err: `无法启动 zlib：${e.message}` });
      return;
    }
    if (child && child.stdin) child.stdin.end();
  });
}

function parseJson(out) {
  try {
    return JSON.parse(out);
  } catch {
    // 偶尔命令会在 JSON 前打印提示行，取最后一个 JSON 文档
    for (const raw of (out || '').split(/\r?\n/).reverse()) {
      const line = raw.trim();
      if (line.startsWith('{') || line.startsWith('[')) {
        try {
          return JSON.parse(line);
        } catch {
          // 继续找上一行
        }
      }
    }
    throw new ZlibError(1, 'zlib 返回了无法解析的内容');
  }
}

function zlibErrorMessage(code, stderr, stdout) {
  const text = stderr || stdout || '';
  const lines = text.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  const tail = lines.length ? lines[lines.length - 1] : '';
  if (code === 3) return 'zlib 需要登录：请在终端执行 zlib login --domain <可用域名>';
  if (code === 4) return 'zlib 网络不可用：请先在终端执行 zlib doctor 找可用域名';
  if (code === 2) return tail ? `zlib 参数错误：${tail}` : 'zlib 参数错误';
  return tail || `zlib 退出码 ${code}`;
}

async function getVersion(binary) {
  const now = Date.now();
  if (VERSION_CACHE.value && now - VERSION_CACHE.at < 30 * 1000) return VERSION_CACHE.value;
  const { code, out, err } = await runZlib(binary, ['version'], 10000);
  const raw = (out || err || '').trim();
  const text = raw ? raw.split(/\r?\n/)[0] : '';
  if (code !== 0) throw new ZlibError(code, zlibErrorMessage(code, err, out));
  const m = text.match(/v?(\d+\.\d+(?:\.\d+)?[0-9A-Za-z.\-+]*)/);
  const version = m ? m[1] : text.replace(/zlib/i, '').replace(/^version/i, '').trim() || 'zlib';
  VERSION_CACHE.value = version;
  VERSION_CACHE.at = now;
  return version;
}

function normalizeBook(raw) {
  if (!raw || typeof raw !== 'object') return {};
  let authors = raw.authors;
  if (authors === undefined || authors === null) authors = raw.author;
  if (typeof authors === 'string') authors = [authors];
  if (!Array.isArray(authors)) authors = [];
  let size = raw.size !== undefined ? raw.size : raw.filesize;
  if (size !== undefined && size !== null) {
    const n = Number(size);
    size = Number.isFinite(n) ? Math.trunc(n) : null;
  } else {
    size = null;
  }
  return {
    id: raw.id,
    name: raw.name || raw.title,
    authors: authors.map(String),
    year: raw.year,
    language: raw.language || raw.lang,
    extension: raw.extension || raw.format,
    size,
    publisher: raw.publisher,
    description: raw.description,
    pages: raw.pages,
    isbn: raw.isbn,
  };
}

async function apiHealth(binary) {
  try {
    return { ok: true, version: await getVersion(binary), tts: false };
  } catch (e) {
    if (e instanceof ZlibError) return { ok: false, error: e.message, tts: false };
    throw e;
  }
}

async function apiProfile(binary) {
  const { code, out, err } = await runZlib(binary, ['profile', '--json'], 30000);
  if (code === 3) return { ok: true, logged_in: false };
  if (code !== 0) throw new ZlibError(code, zlibErrorMessage(code, err, out));
  let data = parseJson(out);
  if (!data || typeof data !== 'object' || Array.isArray(data)) data = {};
  const result = { ok: true, logged_in: true };
  const keys = ['quota_known', 'daily_remaining', 'daily_limit', 'daily_quota', 'daily_downloads', 'quota', 'used', 'limit'];
  for (const key of keys) {
    if (key in data) result[key] = data[key];
  }
  return result;
}

async function apiSearch(binary, q, ext, page, limit) {
  const safeLimit = Math.max(1, Math.min(50, Number(limit) || 20));
  const safePage = Math.max(1, Number(page) || 1);
  const args = ['search', q, '--json', '--count', String(safeLimit), '--page', String(safePage)];
  if (ext) args.push('--ext', ext);
  const { code, out, err } = await runZlib(binary, args, SEARCH_TIMEOUT);
  if (code !== 0) throw new ZlibError(code, zlibErrorMessage(code, err, out));
  const data = parseJson(out);
  let books = [];
  let totalPages = null;
  if (Array.isArray(data)) {
    books = data;
  } else if (data && typeof data === 'object') {
    books = data.books || data.items || [];
    if (data.total_pages !== undefined) totalPages = data.total_pages;
  }
  return {
    ok: true,
    books: (Array.isArray(books) ? books : []).filter((b) => b && typeof b === 'object').map(normalizeBook),
    page: safePage,
    total_pages: totalPages,
  };
}

async function doDownload(binary, libraryDir, bookId) {
  fs.mkdirSync(libraryDir, { recursive: true });
  const { code, out, err } = await runZlib(binary, ['download', bookId, '--dir', libraryDir, '--json'], DOWNLOAD_TIMEOUT);
  if (code !== 0) throw new ZlibError(code, zlibErrorMessage(code, err, out));
  let data = parseJson(out);
  if (!data || typeof data !== 'object' || Array.isArray(data)) data = {};
  return {
    ok: true,
    id: data.id || bookId,
    name: data.name,
    path: data.path,
    size: data.size,
    isbn: data.isbn,
  };
}

function apiDownload(binary, libraryDir, bookId) {
  if (!bookId || !BOOK_ID_RE.test(bookId)) {
    return Promise.reject(new ZlibError(2, '无效的书籍 ID，应为 zlib 结果里的完整 id:hash'));
  }
  const task = downloadChain.then(() => doDownload(binary, libraryDir, bookId));
  downloadChain = task.catch(() => {});
  return task;
}

function apiVoices() {
  return { ok: true, tts: false, voices: TTS_VOICES };
}

function corsHeaders() {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type, Accept',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Cache-Control': 'no-store',
  };
}

function sendJson(res, status, obj) {
  const body = Buffer.from(JSON.stringify(obj), 'utf8');
  res.writeHead(status, {
    ...corsHeaders(),
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': body.length,
  });
  res.end(body);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > 1024 * 1024) {
        reject(new ZlibError(400, '请求体过大'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'));
      } catch {
        reject(new ZlibError(400, '请求体不是合法 JSON'));
      }
    });
    req.on('error', (e) => reject(e));
  });
}

/**
 * @param {{ zlibBin: string, libraryDir: string, log?: (line: string) => void }} opts
 * @returns {(req: import('http').IncomingMessage, res: import('http').ServerResponse, url: URL) => Promise<void>}
 */
function createZlibHandler({ zlibBin, libraryDir, log }) {
  const writeLog = typeof log === 'function' ? log : () => {};
  return async function handle(req, res, url) {
    const pathname = url.pathname;
    try {
      if (req.method === 'OPTIONS') {
        res.writeHead(204, corsHeaders());
        res.end();
        return;
      }
      if (pathname === '/api/health') {
        sendJson(res, 200, await apiHealth(zlibBin));
        return;
      }
      if (pathname === '/api/profile') {
        sendJson(res, 200, await apiProfile(zlibBin));
        return;
      }
      if (pathname === '/api/voices') {
        sendJson(res, 200, apiVoices());
        return;
      }
      if (pathname === '/api/tts') {
        sendJson(res, 503, {
          ok: false,
          error: 'Windows 桌面版未内置神经语音（edge-tts），已自动回退系统朗读',
        });
        return;
      }
      if (pathname === '/api/search') {
        const q = (url.searchParams.get('q') || '').trim();
        if (!q) {
          sendJson(res, 400, { ok: false, error: '缺少查询词 q' });
          return;
        }
        let ext = (url.searchParams.get('ext') || '').trim().toLowerCase();
        if (!['', 'epub', 'pdf', 'mobi', 'azw3', 'txt', 'fb2', 'djvu', 'rtf'].includes(ext)) ext = '';
        const page = parseInt(url.searchParams.get('page') || '1', 10) || 1;
        const limit = parseInt(url.searchParams.get('limit') || '20', 10) || 20;
        sendJson(res, 200, await apiSearch(zlibBin, q, ext, page, limit));
        return;
      }
      if (pathname === '/api/download') {
        if (req.method !== 'POST') {
          sendJson(res, 404, { ok: false, error: '未知接口' });
          return;
        }
        const payload = await readJsonBody(req);
        const bookId = String((payload && payload.id) || '').trim();
        sendJson(res, 200, await apiDownload(zlibBin, libraryDir, bookId));
        return;
      }
      sendJson(res, 404, { ok: false, error: '未知接口' });
    } catch (e) {
      if (e instanceof ZlibError) {
        const status = e.code === 400 ? 400 : e.code === 503 ? 503 : 200;
        sendJson(res, status, { ok: false, error: e.message, code: e.code });
      } else {
        sendJson(res, 500, { ok: false, error: `桌面书源内部错误：${e && e.message ? e.message : e}` });
      }
    } finally {
      writeLog(`[desktop-api] ${req.method} ${url.pathname}`);
    }
  };
}

module.exports = {
  createZlibHandler,
  ZlibError,
  apiHealth,
  apiProfile,
  apiSearch,
  apiDownload,
  apiVoices,
  normalizeBook,
  runZlib,
  parseJson,
};