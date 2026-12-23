#!/usr/bin/env python3
"""
藏卷 · 本地 zlib 桥接（仅用 Python 标准库）

把 heartleo/zlib 的命令行 JSON 输出转成 HTTP 接口，供 React Native / Web 端调用，
同时可以把 `expo export --platform web` 导出的 dist/ 一起托管，做到同源、免跨域。

接口：
  GET  /api/health                      -> {"ok":true,"version":"x.y.z"}
  GET  /api/profile                     -> {"ok":true,"logged_in":true|false,...}
  GET  /api/search?q=..&ext=epub&limit=20&page=1
  POST /api/download  {"id":"id:hash"}  -> {"ok":true,"name":..,"path":..,"size":..}
  GET /api/tts?text=..&voice=zh-CN-XiaoxiaoNeural&rate=+0%  -> audio/mpeg
      双引擎：voice 为 Edge 音色走 edge-tts（免费）；voice 为讯飞超拟人音色（x4_/x5_ 前缀）
      走讯飞超拟人合成（需在 bridge/.xfyun.json 或环境变量配置凭据），相同参数命中磁盘缓存
  GET /api/voices                      -> {"ok":true,"tts":..,"xfyun":..,"engines":[..],"voices":[...]}

用法：
  python3 zlib-bridge.py --port 7788
"""

from __future__ import annotations

import argparse
import asyncio
import base64
import hashlib
import hmac
import json
import os
import re
import secrets
import shutil
import socket
import ssl
import struct
import subprocess
import threading
import time
from datetime import datetime, timezone
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, quote, unquote, urlparse

try:  # 神经语音可选依赖：没装 edge-tts 时其余接口照常工作，App 端回退系统朗读
    import edge_tts  # type: ignore
except Exception:  # noqa: BLE001
    edge_tts = None

ROOT = Path(__file__).resolve().parent
SEARCH_TIMEOUT = 70
DOWNLOAD_TIMEOUT = 1800
BOOK_ID_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9:_.\-]{0,200}$")

DOWNLOAD_LOCK = threading.Lock()
SYNC_LOCK = threading.Lock()
VERSION_CACHE: dict[str, object] = {"value": None, "at": 0.0}

# 微软 Edge 神经网络语音（免费、无需 key，中文接近真人；常用 5 个音色）
TTS_VOICES = [
    {"id": "zh-CN-XiaoxiaoNeural", "name": "晓晓", "desc": "温润女声", "gender": "女", "engine": "edge"},
    {"id": "zh-CN-XiaoyiNeural", "name": "晓伊", "desc": "清亮女声", "gender": "女", "engine": "edge"},
    {"id": "zh-CN-YunjianNeural", "name": "云健", "desc": "沉稳男声", "gender": "男", "engine": "edge"},
]
TTS_VOICE_IDS = {v["id"] for v in TTS_VOICES}
TTS_RATE_RE = re.compile(r"^[+-]\d{1,3}%$")
TTS_MAX_CHARS = 1500
TTS_LOCKS: dict[str, threading.Lock] = {}
TTS_LOCKS_GUARD = threading.Lock()


def _env_int(name: str, default: int, minimum: int) -> int:
    try:
        value = int(os.environ.get(name, "") or default)
    except ValueError:
        value = default
    return max(minimum, value)


# TTS 并发合成上限（默认 2 路，避免快速翻页/多设备同时请求把 1 核 CPU 和内存打满）
TTS_CONCURRENCY = _env_int("READBOOK_TTS_CONCURRENCY", 2, 1)
TTS_SEMAPHORE = threading.BoundedSemaphore(TTS_CONCURRENCY)
# TTS 磁盘缓存上限（默认 400MB，超过后按最后访问时间淘汰最旧 mp3；设 0 关闭清理）
TTS_CACHE_MAX_BYTES = _env_int("READBOOK_TTS_CACHE_MAX_MB", 400, 0) * 1024 * 1024
TTS_CACHE_TARGET_RATIO = 0.9
TTS_PRUNE_INTERVAL = 30.0
TTS_PRUNE_LOCK = threading.Lock()
TTS_PRUNE_STATE: dict[str, float] = {"last": 0.0}


def prune_tts_cache(cache_dir: Path, force: bool = False) -> None:
    """限制 tts 缓存总大小：超过上限时删除最久未修改的 mp3，并清理过期 .part 临时文件。"""
    if TTS_CACHE_MAX_BYTES <= 0:
        return
    now = time.time()
    with TTS_PRUNE_LOCK:
        if not force and now - TTS_PRUNE_STATE["last"] < TTS_PRUNE_INTERVAL:
            return
        TTS_PRUNE_STATE["last"] = now
        try:
            entries: list[tuple[float, int, Path]] = []
            total = 0
            for p in cache_dir.iterdir():
                try:
                    if not p.is_file():
                        continue
                    st = p.stat()
                    if p.suffix == ".mp3":
                        entries.append((st.st_mtime, st.st_size, p))
                        total += st.st_size
                    elif p.suffix == ".part" and now - st.st_mtime > 3600:
                        p.unlink(missing_ok=True)
                except OSError:
                    continue
            if total <= TTS_CACHE_MAX_BYTES:
                return
            target = int(TTS_CACHE_MAX_BYTES * TTS_CACHE_TARGET_RATIO)
            for _mtime, size, p in sorted(entries, key=lambda item: item[0]):
                if total <= target:
                    break
                try:
                    p.unlink()
                    total -= size
                except OSError:
                    continue
        except OSError:
            return

# ---------------------------------------------------------------------------
# 讯飞超拟人合成（console.xfyun.cn → 语音合成 → 超拟人语音合成 /services/uts）
# 真人级有声书朗读：大模型预测语气词/韵律，按字符计费。接口为 WebSocket 流式：
#   wss://cbm01.cn-huabei-1.xf-yun.com/v1/private/medd90fec（header/parameter/payload 帧）
# 凭据读取顺序：环境变量 XFYUN_APP_ID / XFYUN_API_KEY / XFYUN_API_SECRET → bridge/.xfyun.json
# .xfyun.json 还可选 {"scn": 2, "voices": [{"id":"x4_...","name":"..","desc":"..","gender":"女"}]}
# 覆盖默认发音人表（控制台 /services/uts 添加的发音人 vcn 填进 voices 即可）。
# ---------------------------------------------------------------------------
XFYUN_HOST = "cbm01.cn-huabei-1.xf-yun.com"
XFYUN_PATH = "/v1/private/medd90fec"
XFYUN_MAX_CHARS = 2000  # 接口上限：单帧文本 ≤2000 字符
XFYUN_VOICES_DEFAULT = [
    {"id": "x6_lingxiaoxuan_pro", "name": "聆小璇", "desc": "超拟人女声", "gender": "女", "engine": "xfyun"},
    {"id": "x6_lingfeiyi_pro", "name": "聆飞逸", "desc": "超拟人男声", "gender": "男", "engine": "xfyun"},
    {"id": "x5_lingyuzhao_flow", "name": "聆玉昭", "desc": "超拟人女声", "gender": "女", "engine": "xfyun"},
    {"id": "x6_lingxiaoyue_pro", "name": "聆小玥", "desc": "超拟人女声", "gender": "女", "engine": "xfyun"},
    {"id": "x6_lingyuyan_pro", "name": "聆玉言", "desc": "超拟人女声", "gender": "女", "engine": "xfyun"},
    {"id": "x6_wennuancixingnansheng_mini", "name": "温暖磁性男声", "desc": "超拟人男声", "gender": "男", "engine": "xfyun"},
]


def xfyun_config() -> dict:
    cfg = {
        "app_id": os.environ.get("XFYUN_APP_ID", "").strip(),
        "api_key": os.environ.get("XFYUN_API_KEY", "").strip(),
        "api_secret": os.environ.get("XFYUN_API_SECRET", "").strip(),
        "host": XFYUN_HOST,
        "path": XFYUN_PATH,
        "scn": 2,  # 场景：2=小说阅读（有声书朗读更自然）
        "voices": None,
    }
    f = ROOT / ".xfyun.json"
    if f.exists():
        try:
            j = json.loads(f.read_text("utf-8"))
            for k in ("app_id", "api_key", "api_secret"):
                val = str(j.get(k) or "").strip()
                if val:
                    cfg[k] = val
            if isinstance(j.get("scn"), int):
                cfg["scn"] = int(j["scn"])
            raw_voices = j.get("voices")
            if isinstance(raw_voices, list):
                voices = []
                for v in raw_voices:
                    if isinstance(v, dict) and str(v.get("id") or "").strip():
                        voices.append(
                            {
                                "id": str(v["id"]).strip(),
                                "name": str(v.get("name") or v["id"]).strip(),
                                "desc": str(v.get("desc") or "超拟人音色").strip(),
                                "gender": str(v.get("gender") or "女").strip(),
                                "engine": "xfyun",
                                # 音色原生语速校准：讯飞 speed 50=1.0×，+1≈+2%；默认 0
                                "speed_offset": int(v.get("speed_offset") or 0),
                            }
                        )
                if voices:
                    cfg["voices"] = voices
            p = str(j.get("path") or "").strip()
            if p:
                cfg["path"] = p if p.startswith("/") else "/" + p
            h = str(j.get("host") or "").strip()
            if h:
                cfg["host"] = h
            ws_url = str(j.get("ws_url") or "").strip()
            if ws_url:  # 控制台「超拟人合成API」的 WebApi 地址优先（每个服务实例后缀不同）
                u = urlparse(ws_url)
                if u.hostname:
                    cfg["host"] = u.hostname
                if u.path:
                    cfg["path"] = u.path
        except Exception:  # noqa: BLE001 配置文件损坏时按环境变量兜底
            pass
    env_h = os.environ.get("XFYUN_HOST", "").strip()
    env_p = os.environ.get("XFYUN_WS_PATH", "").strip()
    if env_h:
        cfg["host"] = env_h
    if env_p:
        cfg["path"] = env_p if env_p.startswith("/") else "/" + env_p
    return cfg


def xfyun_ready() -> bool:
    c = xfyun_config()
    return bool(c["app_id"] and c["api_key"] and c["api_secret"])


def xfyun_voices() -> list:
    return xfyun_config()["voices"] or XFYUN_VOICES_DEFAULT


def xfyun_voice_ids() -> set:
    return {v["id"] for v in xfyun_voices()}


def voice_engine(voice: str) -> str:
    return "xfyun" if voice in xfyun_voice_ids() else "edge"


def xfyun_speed_offset(voice: str) -> int:
    """音色原生语速偏移（配置 voices[].speed_offset）：抵消各音色自带的基础快慢差异。"""
    for v in xfyun_voices():
        if v.get("id") == voice:
            return int(v.get("speed_offset") or 0)
    return 0


def rate_to_xfyun_speed(rate: str, offset: int = 0) -> int:
    """Edge 的 '+25%' 语速 → 讯飞 speed（50=原速，0=半速，100=两倍），再叠加音色语速偏移。"""
    try:
        mult = 1.0 + int(rate.replace("%", "")) / 100.0
    except ValueError:
        mult = 1.0
    return max(0, min(100, int(round(50 * mult)) + offset))


class _WsConn:
    """极简 WebSocket 客户端（仅标准库）：够讯飞超拟人这种"发一帧、收多帧"的流式接口用。"""

    def __init__(self, ssock: ssl.SSLSocket, rest: bytes):
        self.s = ssock
        self.buf = rest

    def _recv(self, n: int) -> bytes:
        while len(self.buf) < n:
            chunk = self.s.recv(65536)
            if not chunk:
                raise ZlibError(502, "讯飞超拟人：连接被提前关闭")
            self.buf += chunk
        out, self.buf = self.buf[:n], self.buf[n:]
        return out

    def recv_text(self) -> str:
        while True:
            h = self._recv(2)
            op = h[0] & 0x0F
            ln = h[1] & 0x7F
            if ln == 126:
                ln = struct.unpack(">H", self._recv(2))[0]
            elif ln == 127:
                ln = struct.unpack(">Q", self._recv(8))[0]
            payload = self._recv(ln) if ln else b""
            if op == 0x8:
                raise ZlibError(502, "讯飞超拟人：服务端关闭连接")
            if op in (0x1, 0x2):
                return payload.decode("utf-8", errors="replace")
            # 0x9/0xA ping/pong：服务端极少发，忽略即可


def _ws_open(timeout: int = 60) -> tuple:
    cfg = xfyun_config()
    host, path = cfg["host"], cfg["path"]
    ctx = ssl.create_default_context()
    sock = socket.create_connection((host, 443), timeout=timeout)
    ssock = ctx.wrap_socket(sock, server_hostname=host)
    key = base64.b64encode(secrets.token_bytes(16)).decode()
    date = datetime.now(timezone.utc).strftime("%a, %d %b %Y %H:%M:%S GMT")
    sig_raw = f"host: {host}\ndate: {date}\nGET {path} HTTP/1.1"
    sig = base64.b64encode(
        hmac.new(cfg["api_secret"].encode("utf-8"), sig_raw.encode("utf-8"), hashlib.sha256).digest()
    ).decode()
    auth_raw = f'api_key="{cfg["api_key"]}", algorithm="hmac-sha256", headers="host date request-line", signature="{sig}"'
    auth = base64.b64encode(auth_raw.encode("utf-8")).decode()
    query = f"authorization={quote(auth)}&date={quote(date)}&host={quote(host)}"
    req = (
        f"GET {path}?{query} HTTP/1.1\r\n"
        f"Host: {host}\r\n"
        "Upgrade: websocket\r\n"
        "Connection: Upgrade\r\n"
        f"Sec-WebSocket-Key: {key}\r\n"
        "Sec-WebSocket-Version: 13\r\n\r\n"
    )
    ssock.sendall(req.encode("utf-8"))
    buf = b""
    while b"\r\n\r\n" not in buf:
        chunk = ssock.recv(4096)
        if not chunk:
            raise ZlibError(502, "讯飞超拟人：握手时连接被关闭")
        buf += chunk
        if len(buf) > 65536:
            raise ZlibError(502, "讯飞超拟人：握手响应异常")
    head, rest = buf.split(b"\r\n\r\n", 1)
    if not head.split(b"\r\n", 1)[0].startswith(b"HTTP/1.1 101"):
        raise ZlibError(502, f"讯飞超拟人：握手失败 {head.split(b'\r\n', 1)[0].decode(errors='replace')}")
    return ssock, rest


def _ws_send_text(ssock: ssl.SSLSocket, text: str) -> None:
    data = text.encode("utf-8")
    mask = secrets.token_bytes(4)
    header = bytearray([0x81])
    n = len(data)
    if n < 126:
        header.append(0x80 | n)
    elif n < 65536:
        header.append(0x80 | 126)
        header += struct.pack(">H", n)
    else:
        header.append(0x80 | 127)
        header += struct.pack(">Q", n)
    header += mask
    masked = bytes(b ^ mask[i % 4] for i, b in enumerate(data))
    ssock.sendall(bytes(header) + masked)


def xfyun_tts_bytes(text: str, voice: str, speed: int) -> bytes:
    """调用讯飞超拟人合成，返回完整 mp3 字节（响应帧按 seq 重排序后拼接）。"""
    cfg = xfyun_config()
    ssock, rest = _ws_open()
    wc = _WsConn(ssock, rest)
    frame = {
        "header": {"app_id": cfg["app_id"], "status": 2},
        "parameter": {
            "oral": {"oral_level": "mid"},
            "tts": {
                "vcn": voice,
                "speed": speed,
                "volume": 50,
                "pitch": 50,
                "bgs": 0,
                "reg": 0,
                "rdn": 0,
                "rhy": 0,
                "scn": cfg["scn"],
                "version": 0,
                "audio": {"encoding": "lame", "sample_rate": 24000, "channels": 1, "bit_depth": 16, "frame_size": 0},
                "pybuf": {"encoding": "utf8", "compress": "raw", "format": "plain"},
            },
        },
        "payload": {
            "text": {
                "encoding": "utf8",
                "compress": "raw",
                "format": "plain",
                "status": 2,
                "seq": 0,
                "text": base64.b64encode(text.encode("utf-8")).decode(),
            }
        },
    }
    parts: dict[int, bytes] = {}
    try:
        _ws_send_text(ssock, json.dumps(frame))
        while True:
            msg = json.loads(wc.recv_text())
            hd = msg.get("header") or {}
            code = int(hd.get("code") or 0)
            if code != 0:
                raise ZlibError(502, f"讯飞超拟人合成失败（{code}）：{hd.get('message') or '未知错误'}")
            audio = (msg.get("payload") or {}).get("audio") or {}
            b64 = audio.get("audio") or ""
            if b64:
                parts[int(audio.get("seq") or len(parts))] = base64.b64decode(b64)
            if int(hd.get("status") or 0) == 2:
                break
    finally:
        try:
            ssock.close()
        except OSError:
            pass
    if not parts:
        raise ZlibError(502, "讯飞超拟人合成返回了空音频")
    return b"".join(parts[k] for k in sorted(parts))


class ZlibError(Exception):
    def __init__(self, code: int, message: str):
        super().__init__(message)
        self.code = code
        self.message = message


def zlib_error_message(code: int, stderr: str, stdout: str = "") -> str:
    text = (stderr or "").strip() or (stdout or "").strip()
    tail = text.splitlines()[-1].strip() if text else ""
    if code == 3:
        return "zlib 需要登录：请在终端执行 zlib login --domain <可用域名>"
    if code == 4:
        return "zlib 网络不可用：请先在终端执行 zlib doctor 找可用域名"
    if code == 2:
        return f"zlib 参数错误：{tail}" if tail else "zlib 参数错误"
    return tail or f"zlib 退出码 {code}"


def run_zlib(binary: str, args: list[str], timeout: int) -> tuple[int, str, str]:
    try:
        proc = subprocess.run(
            [binary, *args],
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=timeout,
        )
    except FileNotFoundError:
        raise ZlibError(127, f"未找到 zlib 命令（{binary}）：请先安装 heartleo/zlib 并加入 PATH")
    except subprocess.TimeoutExpired:
        raise ZlibError(124, "zlib 命令超时，请检查网络或稍后重试")
    return proc.returncode, proc.stdout.strip(), proc.stderr.strip()


def parse_json(out: str):
    try:
        return json.loads(out)
    except (json.JSONDecodeError, TypeError):
        # 偶尔命令会在 JSON 前打印提示行，取最后一个 JSON 文档
        for line in reversed((out or "").splitlines()):
            line = line.strip()
            if line.startswith("{") or line.startswith("["):
                try:
                    return json.loads(line)
                except json.JSONDecodeError:
                    continue
        raise ZlibError(1, "zlib 返回了无法解析的内容")


def get_version(binary: str) -> str:
    now = time.time()
    if VERSION_CACHE["value"] and now - float(VERSION_CACHE["at"]) < 30:
        return str(VERSION_CACHE["value"])
    code, out, err = run_zlib(binary, ["version"], 10)
    text = (out or err or "").strip().splitlines()[0] if (out or err or "").strip() else ""
    m = re.search(r"v?(\d+\.\d+(?:\.\d+)?[0-9A-Za-z.\-+]*)", text)
    version = m.group(1) if m else (text.replace("zlib", "", 1).strip() or "zlib")
    VERSION_CACHE.update(value=version, at=now)
    return version


def normalize_book(raw: dict) -> dict:
    if not isinstance(raw, dict):
        return {}
    authors = raw.get("authors")
    if authors is None:
        authors = raw.get("author")
    if isinstance(authors, str):
        authors = [authors]
    if not isinstance(authors, list):
        authors = []
    size = raw.get("size", raw.get("filesize"))
    try:
        size = int(size) if size is not None else None
    except (TypeError, ValueError):
        size = None
    return {
        "id": raw.get("id"),
        "name": raw.get("name") or raw.get("title"),
        "authors": [str(a) for a in authors],
        "year": raw.get("year"),
        "language": raw.get("language") or raw.get("lang"),
        "extension": raw.get("extension") or raw.get("format"),
        "size": size,
        "publisher": raw.get("publisher"),
        "description": raw.get("description"),
        "pages": raw.get("pages"),
        "isbn": raw.get("isbn"),
    }


def api_health(binary: str) -> dict:
    try:
        return {"ok": True, "version": get_version(binary), "tts": edge_tts is not None,
                "xfyun": xfyun_ready(), "audio": True}
    except ZlibError as e:
        return {"ok": False, "error": e.message, "tts": edge_tts is not None,
                "xfyun": xfyun_ready(), "audio": True}


def api_voices() -> dict:
    xok = xfyun_ready()
    return {
        "ok": True,
        "tts": edge_tts is not None,
        "xfyun": xok,
        "engines": [
            {"id": "edge", "name": "Edge 神经语音", "ready": edge_tts is not None, "desc": "免费、无需 key"},
            {"id": "xfyun", "name": "讯飞超拟人", "ready": xok, "desc": "真人级读书感，按字符计费"},
        ],
        "voices": TTS_VOICES + xfyun_voices(),
    }


def tts_lock_for(key: str) -> threading.Lock:
    with TTS_LOCKS_GUARD:
        lock = TTS_LOCKS.get(key)
        if lock is None:
            lock = threading.Lock()
            TTS_LOCKS[key] = lock
        return lock


def api_tts(text: str, voice: str, rate: str, cache_dir: Path) -> Path:
    """合成一段语音并返回 mp3 文件路径；相同（引擎 + 音色 + 语速 + 文本）命中磁盘缓存，不重复请求。"""
    text = (text or "").strip()
    if not text:
        raise ZlibError(2, "缺少朗读文本 text")
    engine = voice_engine(voice)
    if engine == "xfyun":
        if not xfyun_ready():
            raise ZlibError(
                503,
                "讯飞超拟人未启用：在桥接电脑的 bridge/.xfyun.json 填入 app_id/api_key/api_secret"
                "（或环境变量 XFYUN_APP_ID/XFYUN_API_KEY/XFYUN_API_SECRET）后重启桥接",
            )
        ids = xfyun_voice_ids()
        if voice not in ids:
            voice = xfyun_voices()[0]["id"]
        max_chars = XFYUN_MAX_CHARS
    else:
        if edge_tts is None:
            raise ZlibError(503, "桥接未安装神经语音依赖：在运行桥接的电脑上执行 pip install edge-tts 后重启")
        if voice not in TTS_VOICE_IDS:
            voice = TTS_VOICES[0]["id"]
        max_chars = TTS_MAX_CHARS
    if len(text) > max_chars:
        text = text[:max_chars]
    if not TTS_RATE_RE.match(rate or ""):
        rate = "+0%"
    # 讯飞音色按"倍率 + 音色语速偏移"得到最终 speed 并计入缓存键（改偏移后旧缓存自动失效）
    eff_speed = (
        rate_to_xfyun_speed(rate, xfyun_speed_offset(voice)) if engine == "xfyun" else ""
    )
    key = hashlib.sha1(f"{engine}|{voice}|{rate}|{eff_speed}|{text}".encode("utf-8")).hexdigest()
    path = cache_dir / f"{key}.mp3"
    if path.exists() and path.stat().st_size > 0:
        return path
    with tts_lock_for(key):
        if path.exists() and path.stat().st_size > 0:
            return path
        cache_dir.mkdir(parents=True, exist_ok=True)
        tmp = cache_dir / f"{key}.{threading.get_ident()}.part"
        try:
            # 全局信号量限制同时合成的请求数；per-key 锁仍保证同一句不会重复合成
            with TTS_SEMAPHORE:
                if engine == "xfyun":
                    data = xfyun_tts_bytes(text, voice, eff_speed)
                    if not data:
                        raise ZlibError(502, "讯飞超拟人合成返回了空音频")
                    tmp.write_bytes(data)
                else:
                    asyncio.run(edge_tts.Communicate(text, voice=voice, rate=rate).save(str(tmp)))
                if not tmp.exists() or tmp.stat().st_size == 0:
                    raise ZlibError(502, "神经语音合成返回了空音频")
                os.replace(tmp, path)
            prune_tts_cache(cache_dir)
        except ZlibError:
            raise
        except Exception as e:  # noqa: BLE001
            raise ZlibError(502, f"神经语音合成失败：{e}")
        finally:
            try:
                if tmp.exists():
                    tmp.unlink()
            except OSError:
                pass
    return path


def api_profile(binary: str) -> dict:
    code, out, err = run_zlib(binary, ["profile", "--json"], 30)
    if code == 3:
        return {"ok": True, "logged_in": False}
    if code != 0:
        raise ZlibError(code, zlib_error_message(code, err, out))
    data = parse_json(out)
    if not isinstance(data, dict):
        data = {}
    result: dict = {"ok": True, "logged_in": True}
    for key in ("quota_known", "daily_remaining", "daily_limit", "daily_quota", "daily_downloads"):
        if key in data:
            result[key] = data[key]
    return result


def api_search(binary: str, q: str, ext: str, page: int, limit: int) -> dict:
    limit = max(1, min(50, limit))
    page = max(1, page)
    args = ["search", q, "--json", "--count", str(limit), "--page", str(page)]
    if ext:
        args += ["--ext", ext]
    code, out, err = run_zlib(binary, args, SEARCH_TIMEOUT)
    if code != 0:
        raise ZlibError(code, zlib_error_message(code, err, out))
    data = parse_json(out)
    books = []
    total_pages = None
    if isinstance(data, dict):
        books = data.get("books") or data.get("items") or []
        total_pages = data.get("total_pages")
    elif isinstance(data, list):
        books = data
    return {
        "ok": True,
        "books": [normalize_book(b) for b in books if isinstance(b, dict)],
        "page": page,
        "total_pages": total_pages,
    }


def sync_dir_for(srv) -> Path:
    raw = getattr(srv, "sync_dir", None)
    d = Path(raw) if raw else (Path(srv.library_dir) / "_sync")
    d.mkdir(parents=True, exist_ok=True)
    return d


# ---------------------------------------------------------------------------
# 账号体系：本地桥接即账号服务。密码使用 PBKDF2-SHA256 加盐存储；
# 每个账号的同步数据独立存放在 _sync/accounts/<uid>/ 下。
# ---------------------------------------------------------------------------

USERNAME_RE = re.compile(r"^[A-Za-z0-9_.@\-\u4e00-\u9fa5]{3,32}$")
PBKDF2_ROUNDS = 200_000
SESSION_TTL_MS = 30 * 24 * 3600 * 1000


class AuthError(Exception):
    def __init__(self, message: str, status: int = 401, code: int = 0):
        super().__init__(message)
        self.message = message
        self.status = status
        self.code = code


def _auth_path(srv) -> Path:
    return sync_dir_for(srv) / "auth.json"


def _read_auth(srv) -> dict:
    path = _auth_path(srv)
    if not path.is_file():
        return {"users": [], "sessions": {}}
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return {"users": [], "sessions": {}}
    if not isinstance(data, dict):
        return {"users": [], "sessions": {}}
    users = data.get("users") if isinstance(data.get("users"), list) else []
    sessions = data.get("sessions") if isinstance(data.get("sessions"), dict) else {}
    return {"users": users, "sessions": sessions}


def _write_auth(srv, data: dict) -> None:
    _write_json_atomic(_auth_path(srv), data)


def _public_user(user: dict) -> dict:
    return {
        "id": str(user.get("id") or ""),
        "username": str(user.get("username") or ""),
        "createdAt": int(user.get("createdAt") or 0),
    }


def _hash_password(password: str, salt_hex: str) -> str:
    salt = bytes.fromhex(salt_hex)
    return hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, PBKDF2_ROUNDS).hex()


def _normalize_username(raw: str) -> tuple[str, str]:
    username = (raw or "").strip()
    if not USERNAME_RE.match(username):
        raise AuthError("账号需为 3–32 位字母、数字、下划线、点、@、短横线或中文", 400, 2)
    return username, username.lower()


def _new_session(srv, data: dict, uid: str) -> str:
    now = int(time.time() * 1000)
    sessions = data.setdefault("sessions", {})
    # 清理过期会话
    for key in list(sessions.keys()):
        info = sessions.get(key)
        if not isinstance(info, dict) or int(info.get("expiresAt") or 0) <= now:
            sessions.pop(key, None)
    token = secrets.token_urlsafe(32)
    sessions[token] = {"uid": uid, "createdAt": now, "expiresAt": now + SESSION_TTL_MS}
    return token


def user_sync_dir(srv, uid: str) -> Path:
    if not uid or "/" in uid or "\\" in uid or uid in (".", ".."):
        raise AuthError("无效的账号标识", 401)
    d = sync_dir_for(srv) / "accounts" / uid
    d.mkdir(parents=True, exist_ok=True)
    return d


def _claim_legacy_sync(srv, uid: str) -> None:
    """第一个注册账号自动认领升级前已有的全局同步数据（书架/文件夹/正文）。"""
    base = sync_dir_for(srv)
    dest = user_sync_dir(srv, uid)
    legacy_state = base / "state.json"
    legacy_books = base / "books"
    try:
        if legacy_state.is_file() and not (dest / "state.json").exists():
            os.replace(legacy_state, dest / "state.json")
        if legacy_books.is_dir() and not (dest / "books").exists():
            os.replace(legacy_books, dest / "books")
    except OSError as e:
        print(f"[bridge] 旧同步数据认领失败：{e}")


def api_auth_register(srv, payload: dict) -> dict:
    username, key = _normalize_username(str(payload.get("username") or ""))
    password = str(payload.get("password") or "")
    if len(password) < 6:
        raise AuthError("密码至少 6 位", 400, 2)
    if len(password) > 128:
        raise AuthError("密码过长", 400, 2)
    with SYNC_LOCK:
        data = _read_auth(srv)
        users = data["users"]
        if any(str(u.get("usernameKey") or "") == key for u in users if isinstance(u, dict)):
            raise AuthError("该账号已存在，请直接登录", 409, 3)
        was_empty = len(users) == 0
        salt = secrets.token_hex(16)
        user = {
            "id": secrets.token_hex(8),
            "username": username,
            "usernameKey": key,
            "salt": salt,
            "hash": _hash_password(password, salt),
            "createdAt": int(time.time() * 1000),
        }
        users.append(user)
        token = _new_session(srv, data, user["id"])
        _write_auth(srv, data)
        if was_empty:
            _claim_legacy_sync(srv, user["id"])
    return {"ok": True, "token": token, "user": _public_user(user)}


def api_auth_login(srv, payload: dict) -> dict:
    username = str(payload.get("username") or "").strip().lower()
    password = str(payload.get("password") or "")
    if not username or not password:
        raise AuthError("请输入账号和密码", 400, 2)
    with SYNC_LOCK:
        data = _read_auth(srv)
        user = next(
            (u for u in data["users"] if isinstance(u, dict) and str(u.get("usernameKey") or "") == username),
            None,
        )
        if not user:
            raise AuthError("账号或密码错误", 401, 4)
        expected = str(user.get("hash") or "")
        actual = _hash_password(password, str(user.get("salt") or ""))
        if not expected or not secrets.compare_digest(expected, actual):
            raise AuthError("账号或密码错误", 401, 4)
        token = _new_session(srv, data, str(user.get("id") or ""))
        _write_auth(srv, data)
    return {"ok": True, "token": token, "user": _public_user(user)}


def api_auth_user(srv, token: str) -> dict:
    if not token:
        raise AuthError("未登录", 401, 5)
    now = int(time.time() * 1000)
    with SYNC_LOCK:
        data = _read_auth(srv)
        info = data["sessions"].get(token)
        if not isinstance(info, dict) or int(info.get("expiresAt") or 0) <= now:
            raise AuthError("登录已过期，请重新登录", 401, 5)
        uid = str(info.get("uid") or "")
        user = next(
            (u for u in data["users"] if isinstance(u, dict) and str(u.get("id") or "") == uid),
            None,
        )
        if not user:
            raise AuthError("账号不存在或已失效", 401, 5)
        return _public_user(user)


def api_auth_logout(srv, token: str) -> dict:
    if token:
        with SYNC_LOCK:
            data = _read_auth(srv)
            if token in data["sessions"]:
                data["sessions"].pop(token, None)
                _write_auth(srv, data)
    return {"ok": True}


def _write_json_atomic(path: Path, obj: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(f"{path.name}.{threading.get_ident()}.tmp")
    try:
        tmp.write_text(json.dumps(obj, ensure_ascii=False), encoding="utf-8")
        os.replace(tmp, path)
    finally:
        try:
            if tmp.exists():
                tmp.unlink()
        except OSError:
            pass


def api_sync_pull(srv, uid: str) -> dict:
    path = user_sync_dir(srv, uid) / "state.json"
    if not path.is_file():
        return {"ok": True, "state": None, "updatedAt": 0}
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return {"ok": True, "state": None, "updatedAt": 0}
    return {
        "ok": True,
        "state": {
            "books": data.get("books") if isinstance(data.get("books"), list) else [],
            "folders": data.get("folders") if isinstance(data.get("folders"), list) else [],
            "deletedBookIds": (
                [x for x in data.get("deletedBookIds") if isinstance(x, str) and x.strip()]
                if isinstance(data.get("deletedBookIds"), list)
                else []
            ),
        },
        "updatedAt": int(data.get("updatedAt") or 0),
    }


def _clean_deleted_book_ids(raw) -> list:
    if not isinstance(raw, list):
        return []
    out = []
    for item in raw[:2000]:
        if isinstance(item, str):
            bid = item.strip()
            if bid and bid not in out:
                out.append(bid)
    return out


def api_sync_push(srv, uid: str, payload: dict) -> dict:
    books = payload.get("books")
    folders = payload.get("folders")
    if not isinstance(books, list):
        books = []
    if not isinstance(folders, list):
        folders = []
    updated_at = int(time.time() * 1000)
    incoming_deleted = _clean_deleted_book_ids(payload.get("deletedBookIds"))
    path = user_sync_dir(srv, uid) / "state.json"
    with SYNC_LOCK:
        old = {}
        try:
            if path.is_file():
                loaded = json.loads(path.read_text(encoding="utf-8"))
                if isinstance(loaded, dict):
                    old = loaded
        except (OSError, json.JSONDecodeError):
            old = {}
        merged_deleted = _clean_deleted_book_ids(old.get("deletedBookIds"))
        for bid in incoming_deleted:
            if bid not in merged_deleted:
                merged_deleted.append(bid)
        # 重新加入书架的书清掉墓碑，避免再次被旧快照过滤掉
        present_ids = {str(b.get("id")) for b in books if isinstance(b, dict) and b.get("id")}
        merged_deleted = [x for x in merged_deleted if x not in present_ids][:2000]
        state = {
            "books": books[:5000],
            "folders": folders[:500],
            "deletedBookIds": merged_deleted,
            "updatedAt": updated_at,
        }
        _write_json_atomic(path, state)
        # 删除书籍时顺便清掉云端正文，避免留下孤儿文件
        for bid in merged_deleted:
            try:
                content_path = _book_content_path(srv, uid, bid)
                if content_path.is_file():
                    content_path.unlink()
            except OSError:
                pass
    return {"ok": True, "updatedAt": updated_at}


def _book_content_path(srv, uid: str, book_id: str) -> Path:
    key = hashlib.sha1(book_id.encode("utf-8")).hexdigest()
    return user_sync_dir(srv, uid) / "books" / f"{key}.json"


def api_sync_book_put(srv, uid: str, payload: dict) -> dict:
    book_id = str(payload.get("id") or "").strip()
    chapters = payload.get("chapters")
    if not book_id:
        raise ZlibError(2, "缺少书籍 ID")
    if not isinstance(chapters, list) or not chapters:
        raise ZlibError(2, "缺少书籍正文 chapters")
    doc = {
        "id": book_id,
        "book": payload.get("book") if isinstance(payload.get("book"), dict) else {},
        "chapters": chapters,
        "updatedAt": int(time.time() * 1000),
    }
    with SYNC_LOCK:
        _write_json_atomic(_book_content_path(srv, uid, book_id), doc)
    return {"ok": True, "id": book_id, "chapters": len(chapters)}


def api_sync_book_get(srv, uid: str, book_id: str) -> dict:
    if not book_id:
        raise ZlibError(2, "缺少书籍 ID")
    path = _book_content_path(srv, uid, book_id)
    if not path.is_file():
        return {"ok": False, "error": "云端暂无这本书的正文"}
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return {"ok": False, "error": "云端正文文件损坏"}
    chapters = data.get("chapters")
    if not isinstance(chapters, list) or not chapters:
        return {"ok": False, "error": "云端正文为空"}
    return {"ok": True, "id": book_id, "book": data.get("book") or {}, "chapters": chapters}


def api_download(binary: str, library_dir: Path, book_id: str) -> dict:
    if not book_id or not BOOK_ID_RE.match(book_id):
        raise ZlibError(2, "无效的书籍 ID，应为 zlib 结果里的完整 id:hash")
    library_dir.mkdir(parents=True, exist_ok=True)
    with DOWNLOAD_LOCK:
        code, out, err = run_zlib(
            binary, ["download", book_id, "--dir", str(library_dir), "--json"], DOWNLOAD_TIMEOUT
        )
    if code != 0:
        raise ZlibError(code, zlib_error_message(code, err, out))
    data = parse_json(out)
    if not isinstance(data, dict):
        data = {}
    result = {
        "ok": True,
        "id": data.get("id") or book_id,
        "name": data.get("name"),
        "path": data.get("path"),
        "size": data.get("size"),
        "isbn": data.get("isbn"),
    }
    # 给 Web 端一个同源下载地址：浏览器无法读取服务器本地 path，需通过 HTTP 取回文件
    lib = library_dir.resolve()
    name = str(data.get("name") or "").strip()
    raw_path = str(data.get("path") or "").strip()
    candidate: Path | None = None
    if raw_path:
        p = Path(raw_path)
        candidate = p.resolve() if p.is_absolute() else (lib / p).resolve()
    elif name:
        candidate = (lib / name).resolve()
    if candidate is not None and candidate.parent == lib and candidate.is_file():
        result["file"] = "/api/library/" + quote(candidate.name)
        result["name"] = candidate.name
    elif name or raw_path:
        # 有些版本的 zlib 返回的 name 不带扩展名（落盘文件却带 .epub/.txt），
        # 按精确文件名 / 去扩展名后的文件名在书库目录里匹配最新文件
        wanted_names = {Path(name).name, Path(raw_path).name if raw_path else ""} - {""}
        wanted_stems = {Path(n).stem.lower() for n in wanted_names}
        matches = []
        try:
            for f in lib.iterdir():
                if not f.is_file():
                    continue
                if f.suffix.lower() not in (".epub", ".txt"):
                    continue
                if f.name in wanted_names or f.stem.lower() in wanted_stems:
                    matches.append(f)
        except OSError:
            matches = []
        if matches:
            matches.sort(key=lambda f: f.stat().st_mtime, reverse=True)
            picked = matches[0].resolve()
            if picked.parent == lib:
                result["file"] = "/api/library/" + quote(picked.name)
                result["name"] = picked.name
    return result


def api_convert_djvu(payload: dict) -> dict:
    """把 DJVU 文字层提取成按页的段落（供 Web / Windows / Android / iOS 共用）。"""
    fmt = str(payload.get("format") or "").strip().lower()
    if fmt != "djvu":
        return {"ok": False, "error": "暂只支持 DJVU 转换"}
    raw_b64 = str(payload.get("data") or "")
    if not raw_b64:
        return {"ok": False, "error": "缺少文件数据"}
    try:
        data = base64.b64decode(raw_b64, validate=False)
    except Exception:
        return {"ok": False, "error": "文件数据不是合法的 Base64"}
    if not data:
        return {"ok": False, "error": "文件是空的"}
    if not data.startswith(b"AT&TFORM"):
        return {"ok": False, "error": "不是有效的 DJVU 文件"}
    try:
        import djvu_rs  # type: ignore
    except Exception:
        return {"ok": False, "error": "服务端缺少 DJVU 解析组件（djvu-rs），请刷新后重试"}
    try:
        doc = djvu_rs.Document.from_bytes(data)
    except Exception as e:  # noqa: BLE001
        msg = str(e) or ""
        if "ocr" in msg.lower():
            return {"ok": False, "error": "DJVU 没有可提取的文字层（可能是纯扫描版，需要 OCR）"}
        return {"ok": False, "error": f"无法读取这个 DJVU 文件（{msg or '文件损坏或格式不受支持'}）"}
    try:
        meta = doc.metadata() or {}
    except Exception:  # noqa: BLE001
        meta = {}
    chapters = []
    total_pages = 0
    try:
        total_pages = int(doc.page_count())
    except Exception:  # noqa: BLE001
        total_pages = 0
    for idx in range(total_pages):
        try:
            page = doc.page(idx)
            text = page.text() or ""
        except Exception:  # noqa: BLE001
            text = ""
        lines = [ln.strip() for ln in str(text).replace("\r\n", "\n").replace("\r", "\n").split("\n") if ln.strip()]
        if lines:
            title = f"第 {idx + 1} 页" if total_pages > 1 else "正文"
            chapters.append({"t": title, "ps": lines})
    if not chapters:
        return {"ok": False, "error": "DJVU 没有可提取的文字层（可能是纯扫描版，需要 OCR）"}
    name = str(payload.get("name") or "")
    base = re.sub(r"\.[^.]+$", "", name).strip()
    title = str(meta.get("title") or "").strip() or base or "未命名"
    author = str(meta.get("author") or "").strip()
    return {
        "ok": True,
        "title": title,
        "author": author,
        "year": str(meta.get("year") or "").strip(),
        "pub": str(meta.get("publisher") or "").strip(),
        "blurb": str(meta.get("subject") or "").strip(),
        "lang": "中文",
        "pages": total_pages,
        "chapters": chapters,
    }


# ---------------------------------------------------------------------------
# AI 听书：书籍章节音频（一本书一个文件夹：manifest.json + ch-001.mp3 ...）
#   GET  /api/audio/list?bookId=..        -> manifest + 用量
#   GET  /api/audio/ticket?bookId=&i=     -> 短时签名播放 URL
#   GET  /api/audio/file?bookId=&i=&uid=&exp=&sig= -> 流式 mp3（支持 Range / HEAD）
#   POST /api/audio/upload?bookId=&i=     -> 二进制直传单章 mp3（Bearer 或 token 参数）
#   POST /api/audio/manifest?bookId=      -> 上传/覆盖 manifest.json
#   GET  /api/audio/usage                 -> 存储用量
#   GET  /api/audio/queue                 -> 生成队列
#   POST /api/audio/queue                 -> 加入队列 {bookId,title}
#   POST /api/audio/queue/remove          -> 移出队列 {bookId}
#   POST /api/audio/delete                -> 删除一本书的听书音频 {bookId}
# ---------------------------------------------------------------------------
AUDIO_QUOTA_BYTES = int(os.environ.get("AUDIO_QUOTA_MB", "800")) * 1024 * 1024
AUDIO_MAX_UPLOAD = 40 * 1024 * 1024
AUDIO_TICKET_TTL = 300
AUDIO_LOCK = threading.Lock()
AUDIO_SECRET_CACHE: dict[str, str] = {}
AUDIO_MP3_NAME_RE = re.compile(r'^[^/\\:*?"<>|\x00-\x1f]{1,120}\.mp3$')


def _audio_valid_name(name: str | None) -> str | None:
    """校验章节音频文件名（= 章节标题.mp3），拒绝路径穿越与非法字符。"""
    s = (name or "").strip()
    if not s or ".." in s or "/" in s or "\\" in s:
        return None
    if not AUDIO_MP3_NAME_RE.match(s):
        return None
    return s


def _audio_chapter_file(d: Path, i: int) -> Path:
    """按 manifest 里章节标题对应的 file 定位音频；缺省回退旧命名 ch-xxx.mp3。"""
    try:
        manifest = json.loads((d / "manifest.json").read_text(encoding="utf-8"))
        for ch in manifest.get("chapters", []):
            if isinstance(ch, dict) and int(ch.get("i", -1)) == i:
                name = _audio_valid_name(ch.get("file"))
                if name and (d / name).is_file():
                    return d / name
                break
    except Exception:  # noqa: BLE001
        pass
    return d / f"ch-{i + 1:03d}.mp3"


def _audio_secret(srv) -> str:
    path = sync_dir_for(srv) / "audio_secret.txt"
    key = str(path)
    cached = AUDIO_SECRET_CACHE.get(key)
    if cached:
        return cached
    with AUDIO_LOCK:
        cached = AUDIO_SECRET_CACHE.get(key)
        if cached:
            return cached
        try:
            sec = path.read_text(encoding="utf-8").strip()
        except FileNotFoundError:
            sec = ""
        if not sec:
            sec = secrets.token_hex(32)
            try:
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_text(sec, encoding="utf-8")
            except OSError:
                pass
        AUDIO_SECRET_CACHE[key] = sec
        return sec


def _audio_root(srv, uid: str) -> Path:
    return user_sync_dir(srv, uid) / "audio"


def _audio_book_dir(srv, uid: str, book_id: str) -> Path:
    if not BOOK_ID_RE.match(book_id or ""):
        raise AuthError("无效的书籍 ID", 400, 0)
    root = _audio_root(srv, uid)
    d = root / book_id
    try:
        if root.resolve() not in d.resolve().parents and d.resolve() != root.resolve():
            raise AuthError("无效的书籍 ID", 400, 0)
    except OSError:
        raise AuthError("无效的书籍 ID", 400, 0)
    return d


def _audio_usage(root: Path) -> int:
    total = 0
    if root.is_dir():
        for p in root.rglob("*.mp3"):
            try:
                if p.is_file():
                    total += p.stat().st_size
            except OSError:
                pass
    return total


def _audio_queue_path(srv, uid: str) -> Path:
    return _audio_root(srv, uid) / "queue.json"


def _audio_read_queue(srv, uid: str) -> list:
    p = _audio_queue_path(srv, uid)
    try:
        data = json.loads(p.read_text(encoding="utf-8"))
        return data if isinstance(data, list) else []
    except Exception:  # noqa: BLE001
        return []


def _audio_write_queue(srv, uid: str, items: list) -> None:
    _write_json_atomic(_audio_queue_path(srv, uid), items)


def api_audio_list(srv, uid: str, book_id: str) -> dict:
    d = _audio_book_dir(srv, uid, book_id)
    mp = d / "manifest.json"
    if not mp.is_file():
        raise AuthError("这本书还没有生成听书音频", 404, 0)
    try:
        manifest = json.loads(mp.read_text(encoding="utf-8"))
    except Exception:  # noqa: BLE001
        raise AuthError("听书清单损坏", 500, 0)
    usage = {"used": _audio_usage(_audio_root(srv, uid)), "quota": AUDIO_QUOTA_BYTES}
    # 顶层直接摊平 manifest 字段（App 端 listAudio 按 AudioManifest 解析），同时保留 manifest 键兼容脚本
    return {**manifest, "ok": True, "manifest": manifest, "usage": usage}


def api_audio_ticket(srv, uid: str, book_id: str, i: int, origin: str = "") -> dict:
    d = _audio_book_dir(srv, uid, book_id)
    if i < 0 or i > 9999:
        raise AuthError("无效的章节序号", 400, 0)
    f = _audio_chapter_file(d, i)
    if not f.is_file():
        raise AuthError("章节音频不存在", 404, 0)
    exp = int(time.time()) + AUDIO_TICKET_TTL
    sig = hmac.new(_audio_secret(srv).encode("utf-8"), f"{uid}|{book_id}|{i}|{exp}".encode("utf-8"),
                   hashlib.sha256).hexdigest()[:32]
    path = (
        f"/api/audio/file?bookId={quote(book_id, safe='')}&i={i}&uid={quote(uid, safe='')}"
        f"&exp={exp}&sig={sig}"
    )
    url = (origin.rstrip("/") + path) if origin else path
    return {"ok": True, "url": url, "expiresAt": exp * 1000}


def api_audio_verify(srv, qs: dict) -> tuple[Path, int]:
    book_id = (qs.get("bookId") or [""])[0]
    uid = (qs.get("uid") or [""])[0]
    exp_s = (qs.get("exp") or ["0"])[0]
    sig = (qs.get("sig") or [""])[0]
    try:
        i = int((qs.get("i") or ["-1"])[0])
        exp = int(exp_s)
    except ValueError:
        raise AuthError("无效的播放凭证", 403, 0)
    if not uid or not sig or exp < int(time.time()):
        raise AuthError("播放凭证已过期", 403, 0)
    expect = hmac.new(_audio_secret(srv).encode("utf-8"), f"{uid}|{book_id}|{i}|{exp}".encode("utf-8"),
                      hashlib.sha256).hexdigest()[:32]
    if not secrets.compare_digest(expect, sig):
        raise AuthError("无效的播放凭证", 403, 0)
    d = _audio_book_dir(srv, uid, book_id)
    f = _audio_chapter_file(d, i)
    if not f.is_file():
        raise AuthError("章节音频不存在", 404, 0)
    return f, i


def api_audio_manifest_put(srv, uid: str, book_id: str, manifest: dict) -> dict:
    if not isinstance(manifest, dict) or not isinstance(manifest.get("chapters"), list):
        raise AuthError("manifest 格式不正确", 400, 0)
    d = _audio_book_dir(srv, uid, book_id)
    d.mkdir(parents=True, exist_ok=True)
    manifest["bookId"] = book_id
    manifest["updatedAt"] = int(time.time() * 1000)
    _write_json_atomic(d / "manifest.json", manifest)
    return {"ok": True, "updatedAt": manifest["updatedAt"]}


def api_audio_upload(srv, uid: str, book_id: str, i: int, data: bytes, file_name: str | None = None) -> dict:
    if i < 0 or i > 9999:
        raise AuthError("无效的章节序号", 400, 0)
    if not data:
        raise AuthError("上传内容为空", 400, 0)
    if len(data) > AUDIO_MAX_UPLOAD:
        raise AuthError("单个章节音频过大（上限 40MB）", 413, 0)
    if not (data[:3] == b"ID3" or data[:1] == b"\xff"):
        raise AuthError("不是合法的 MP3 文件", 400, 0)
    with AUDIO_LOCK:
        d = _audio_book_dir(srv, uid, book_id)
        d.mkdir(parents=True, exist_ok=True)
        name = _audio_valid_name(file_name) or f"ch-{i + 1:03d}.mp3"
        f = d / name
        old_size = f.stat().st_size if f.is_file() else 0
        # 清理同一章的旧命名文件（旧 ch-xxx.mp3 或改名前的章节名文件），避免目录里留重复音频
        stale_names = {f"ch-{i + 1:03d}.mp3"}
        try:
            mf = json.loads((d / "manifest.json").read_text(encoding="utf-8"))
            for ch in mf.get("chapters", []):
                if isinstance(ch, dict) and int(ch.get("i", -1)) == i:
                    old_name = _audio_valid_name(ch.get("file"))
                    if old_name:
                        stale_names.add(old_name)
                    break
        except Exception:  # noqa: BLE001
            pass
        stale_names.discard(name)
        root = _audio_root(srv, uid)
        if _audio_usage(root) - old_size + len(data) > AUDIO_QUOTA_BYTES:
            raise AuthError(
                f"听书存储空间不足（上限 {AUDIO_QUOTA_BYTES // (1024 * 1024)}MB），请先删除不需要的听书音频",
                413, 0,
            )
        tmp = d / f".{name}.{threading.get_ident()}.tmp"
        try:
            tmp.write_bytes(data)
            os.replace(tmp, f)
        finally:
            try:
                if tmp.exists():
                    tmp.unlink()
            except OSError:
                pass
        for sn in stale_names:
            try:
                (d / sn).unlink(missing_ok=True)
            except OSError:
                pass
    return {"ok": True, "bookId": book_id, "i": i, "file": name, "bytes": len(data)}


def api_audio_queue(srv, uid: str) -> dict:
    return {"ok": True, "queue": _audio_read_queue(srv, uid)}


def api_audio_queue_add(srv, uid: str, payload: dict) -> dict:
    book_id = str(payload.get("bookId") or "").strip()
    if not BOOK_ID_RE.match(book_id):
        raise AuthError("无效的书籍 ID", 400, 0)
    with AUDIO_LOCK:
        q = _audio_read_queue(srv, uid)
        if not any(isinstance(x, dict) and x.get("bookId") == book_id for x in q):
            q.append({
                "bookId": book_id,
                "title": str(payload.get("title") or "")[:120],
                "addedAt": int(time.time() * 1000),
            })
            _audio_write_queue(srv, uid, q)
    return {"ok": True, "queue": q}


def api_audio_queue_remove(srv, uid: str, book_id: str) -> dict:
    with AUDIO_LOCK:
        q = [x for x in _audio_read_queue(srv, uid) if not (isinstance(x, dict) and x.get("bookId") == book_id)]
        _audio_write_queue(srv, uid, q)
    return {"ok": True, "queue": q}


def api_audio_delete(srv, uid: str, book_id: str) -> dict:
    with AUDIO_LOCK:
        d = _audio_book_dir(srv, uid, book_id)
        freed = _audio_usage(d)
        if d.is_dir():
            shutil.rmtree(d, ignore_errors=True)
        q = [x for x in _audio_read_queue(srv, uid) if not (isinstance(x, dict) and x.get("bookId") == book_id)]
        _audio_write_queue(srv, uid, q)
    return {"ok": True, "freed": freed, "used": _audio_usage(_audio_root(srv, uid)), "quota": AUDIO_QUOTA_BYTES}


class BridgeHandler(SimpleHTTPRequestHandler):
    server_version = "CangjuanBridge/0.1"

    def log_message(self, fmt: str, *args) -> None:  # noqa: A003
        path = getattr(self, "path", "")
        if path.startswith("/api/"):
            print(f"[bridge] {self.command} {path} -> {fmt % args}")

    def end_headers(self) -> None:
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Headers", "Content-Type, Accept, Authorization")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def _json(self, obj: dict, status: int = 200) -> None:
        body = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _text(self, text: str, status: int = 200) -> None:
        body = text.encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "text/plain; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_OPTIONS(self) -> None:  # noqa: N802
        self.send_response(204)
        self.send_header("Content-Length", "0")
        self.end_headers()

    def _bearer_token(self) -> str:
        raw = self.headers.get("Authorization") or ""
        if raw.lower().startswith("bearer "):
            return raw[7:].strip()
        return ""

    def _require_user(self) -> dict:
        return api_auth_user(self.server, self._bearer_token())  # type: ignore[arg-type]

    def _public_origin(self) -> str:
        """当前请求对外的站点来源，用于生成绝对播放 URL（反代后靠 X-Forwarded-*）。"""
        proto = (self.headers.get("X-Forwarded-Proto") or "http").split(",")[0].strip() or "http"
        host = (self.headers.get("X-Forwarded-Host") or self.headers.get("Host") or "127.0.0.1").split(",")[0].strip()
        return f"{proto}://{host}"

    def _send_audio_file(self, f: Path, head_only: bool = False) -> None:
        """流式返回 mp3，支持单段 Range（206）。"""
        size = f.stat().st_size
        start, end, status = 0, size - 1, 200
        rng = self.headers.get("Range")
        if rng:
            m = re.match(r"^\s*bytes=(\d*)-(\d*)\s*$", rng)
            if m and (m.group(1) or m.group(2)):
                if m.group(1) == "":
                    n = int(m.group(2))
                    start = max(0, size - n)
                    end = size - 1
                else:
                    start = int(m.group(1))
                    end = int(m.group(2)) if m.group(2) else size - 1
                if start >= size or end < start:
                    self.send_response(416)
                    self.send_header("Content-Range", f"bytes */{size}")
                    self.send_header("Content-Length", "0")
                    self.end_headers()
                    return
                end = min(end, size - 1)
                status = 206
        length = end - start + 1
        self.send_response(status)
        self.send_header("Content-Type", "audio/mpeg")
        self.send_header("Accept-Ranges", "bytes")
        if status == 206:
            self.send_header("Content-Range", f"bytes {start}-{end}/{size}")
        self.send_header("Content-Length", str(length))
        self.end_headers()
        if head_only:
            return
        with f.open("rb") as fh:
            fh.seek(start)
            remain = length
            while remain > 0:
                chunk = fh.read(min(256 * 1024, remain))
                if not chunk:
                    break
                try:
                    self.wfile.write(chunk)
                except (BrokenPipeError, ConnectionResetError):
                    break
                remain -= len(chunk)

    def do_HEAD(self) -> None:  # noqa: N802
        parsed = urlparse(self.path)
        if parsed.path == "/api/audio/file":
            try:
                f, _i = api_audio_verify(self.server, parse_qs(parsed.query))  # type: ignore[arg-type]
                return self._send_audio_file(f, head_only=True)
            except AuthError as e:
                return self._json({"ok": False, "error": e.message, "code": e.code}, e.status)
        return super().do_HEAD()

    def _handle_audio_upload(self, parsed) -> None:
        try:
            srv = self.server
            qs = parse_qs(parsed.query)
            token = self._bearer_token() or (qs.get("token") or [""])[0]
            user = api_auth_user(srv, token)  # type: ignore[arg-type]
            book_id = (qs.get("bookId") or [""])[0].strip()
            try:
                i = int((qs.get("i") or ["-1"])[0])
            except ValueError:
                raise AuthError("无效的章节序号", 400, 0)
            length = int(self.headers.get("Content-Length") or "0")
            if length <= 0:
                raise AuthError("上传内容为空", 400, 0)
            if length > AUDIO_MAX_UPLOAD:
                raise AuthError("单个章节音频过大（上限 40MB）", 413, 0)
            data = self.rfile.read(length)
            fname = (qs.get("file") or [None])[0]
            return self._json(api_audio_upload(srv, user["id"], book_id, i, data, fname))  # type: ignore[arg-type]
        except AuthError as e:
            return self._json({"ok": False, "error": e.message, "code": e.code}, e.status)
        except Exception as e:  # noqa: BLE001
            return self._json({"ok": False, "error": f"上传失败：{e}"}, 500)

    def _handle_audio_post(self, route: str, parsed) -> None:
        try:
            srv = self.server
            qs = parse_qs(parsed.query)
            length = int(self.headers.get("Content-Length") or "0")
            if length > 2 * 1024 * 1024:
                return self._json({"ok": False, "error": "请求体过大（上限 2MB）"}, 413)
            raw = self.rfile.read(length) if length > 0 else b"{}"
            payload = json.loads(raw.decode("utf-8") or "{}")
            if not isinstance(payload, dict):
                payload = {}
            user = self._require_user()
            if route == "/api/audio/manifest":
                book_id = ((qs.get("bookId") or [""])[0] or str(payload.get("bookId") or "")).strip()
                return self._json(api_audio_manifest_put(srv, user["id"], book_id, payload))  # type: ignore[arg-type]
            if route == "/api/audio/queue":
                return self._json(api_audio_queue_add(srv, user["id"], payload))  # type: ignore[arg-type]
            book_id = ((qs.get("bookId") or [""])[0] or str(payload.get("bookId") or "")).strip()
            if route == "/api/audio/queue/remove":
                return self._json(api_audio_queue_remove(srv, user["id"], book_id))  # type: ignore[arg-type]
            if route == "/api/audio/delete":
                return self._json(api_audio_delete(srv, user["id"], book_id))  # type: ignore[arg-type]
            raise AuthError("未知接口", 404, 0)
        except AuthError as e:
            return self._json({"ok": False, "error": e.message, "code": e.code}, e.status)
        except (json.JSONDecodeError, UnicodeDecodeError):
            return self._json({"ok": False, "error": "请求体不是合法 JSON"}, 400)
        except Exception as e:  # noqa: BLE001
            return self._json({"ok": False, "error": f"请求处理失败：{e}"}, 500)

    def do_GET(self) -> None:  # noqa: N802
        parsed = urlparse(self.path)
        path = parsed.path
        srv = self.server
        try:
            if path == "/api/health":
                return self._json(api_health(srv.zlib_bin))  # type: ignore[attr-defined]
            if path == "/api/profile":
                return self._json(api_profile(srv.zlib_bin))  # type: ignore[attr-defined]
            if path == "/api/voices":
                return self._json(api_voices())
            if path == "/api/tts":
                qs = parse_qs(parsed.query)
                text = (qs.get("text") or [""])[0]
                voice = (qs.get("voice") or [TTS_VOICES[0]["id"]])[0]
                rate = (qs.get("rate") or ["+0%"])[0]
                audio_path = api_tts(text, voice, rate, srv.tts_cache)  # type: ignore[attr-defined]
                body = audio_path.read_bytes()
                self.send_response(200)
                self.send_header("Content-Type", "audio/mpeg")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)
                return
            if path == "/api/search":
                qs = parse_qs(parsed.query)
                q = (qs.get("q") or [""])[0].strip()
                if not q:
                    return self._json({"ok": False, "error": "缺少查询词 q"}, 400)
                ext = (qs.get("ext") or [""])[0].strip().lower()
                if ext not in ("", "epub", "pdf", "mobi", "azw3", "txt", "fb2", "djvu", "rtf"):
                    ext = ""
                try:
                    page = int((qs.get("page") or ["1"])[0])
                    limit = int((qs.get("limit") or ["20"])[0])
                except ValueError:
                    page, limit = 1, 20
                return self._json(api_search(srv.zlib_bin, q, ext, page, limit))  # type: ignore[attr-defined]
            if path == "/api/auth/me":
                return self._json({"ok": True, "user": self._require_user()})
            if path == "/api/sync":
                user = self._require_user()
                return self._json(api_sync_pull(srv, user["id"]))
            if path == "/api/sync/books":
                user = self._require_user()
                qs = parse_qs(parsed.query)
                book_id = (qs.get("id") or [""])[0].strip()
                # 轻量存在性检查：只返回云端是否有正文，不读取/传输正文本身
                if (qs.get("meta") or [""])[0] == "1":
                    if not book_id:
                        return self._json({"ok": False, "error": "缺少书籍 ID"}, 400)
                    exists = _book_content_path(srv, user["id"], book_id).is_file()
                    return self._json({"ok": True, "id": book_id, "exists": exists})
                return self._json(api_sync_book_get(srv, user["id"], book_id))
            if path == "/api/audio/list":
                user = self._require_user()
                qs = parse_qs(parsed.query)
                return self._json(api_audio_list(srv, user["id"], (qs.get("bookId") or [""])[0].strip()))
            if path == "/api/audio/ticket":
                user = self._require_user()
                qs = parse_qs(parsed.query)
                try:
                    i = int((qs.get("i") or ["-1"])[0])
                except ValueError:
                    raise AuthError("无效的章节序号", 400, 0)
                return self._json(api_audio_ticket(srv, user["id"], (qs.get("bookId") or [""])[0].strip(), i,
                                                   origin=self._public_origin()))
            if path == "/api/audio/file":
                qs = parse_qs(parsed.query)
                f, _i = api_audio_verify(srv, qs)
                return self._send_audio_file(f, head_only=False)
            if path == "/api/audio/usage":
                user = self._require_user()
                used = _audio_usage(_audio_root(srv, user["id"]))
                return self._json({"ok": True, "used": used, "quota": AUDIO_QUOTA_BYTES})
            if path == "/api/audio/queue":
                user = self._require_user()
                return self._json(api_audio_queue(srv, user["id"]))
            if path.startswith("/api/library/"):
                filename = unquote(path[len("/api/library/") :])
                if not filename or "/" in filename or "\\" in filename or filename in (".", ".."):
                    return self._json({"ok": False, "error": "无效的文件名"}, 400)
                lib: Path = srv.library_dir.resolve()  # type: ignore[attr-defined]
                candidate = (lib / filename).resolve()
                if candidate.parent != lib or not candidate.is_file():
                    return self._json({"ok": False, "error": "文件不存在"}, 404)
                size = candidate.stat().st_size
                self.send_response(200)
                self.send_header("Content-Type", "application/octet-stream")
                self.send_header("Content-Disposition", f"attachment; filename*=UTF-8''{quote(filename)}")
                self.send_header("Content-Length", str(size))
                self.end_headers()
                with candidate.open("rb") as fh:
                    while True:
                        chunk = fh.read(1024 * 1024)
                        if not chunk:
                            break
                        self.wfile.write(chunk)
                return
            if path.startswith("/api/"):
                return self._json({"ok": False, "error": "未知接口"}, 404)
        except AuthError as e:
            return self._json({"ok": False, "error": e.message, "code": e.code}, e.status)
        except ZlibError as e:
            return self._json({"ok": False, "error": e.message, "code": e.code}, 200)
        except Exception as e:  # noqa: BLE001
            return self._json({"ok": False, "error": f"桥接内部错误：{e}"}, 500)

        web_dir: Path = srv.web_dir  # type: ignore[attr-defined]
        if not web_dir.is_dir():
            if path in ("/", "/index.html"):
                return self._text(
                    "藏卷桥接运行中。Web 预览目录不存在，请先在 cangjuan-reader 下执行：\n"
                    "  npm run export:web\n"
                    "然后重启本脚本。\n",
                    200,
                )
            return self._text("Not Found", 404)
        return super().do_GET()

    def do_POST(self) -> None:  # noqa: N802
        parsed = urlparse(self.path)
        route = parsed.path
        if route == "/api/audio/upload":
            return self._handle_audio_upload(parsed)
        if route in ("/api/audio/manifest", "/api/audio/queue", "/api/audio/queue/remove", "/api/audio/delete"):
            return self._handle_audio_post(route, parsed)
        if route not in (
            "/api/download",
            "/api/auth/register",
            "/api/auth/login",
            "/api/auth/logout",
            "/api/sync",
            "/api/sync/books",
            "/api/convert",
        ):
            return self._json({"ok": False, "error": "未知接口"}, 404)
        try:
            length = int(self.headers.get("Content-Length") or "0")
            if length > 80 * 1024 * 1024:
                return self._json({"ok": False, "error": "请求体过大（上限 80MB）"}, 413)
            raw = self.rfile.read(length) if length > 0 else b"{}"
            payload = json.loads(raw.decode("utf-8") or "{}")
            if not isinstance(payload, dict):
                payload = {}
            srv = self.server
            if route == "/api/download":
                book_id = str(payload.get("id") or "").strip()
                result = api_download(srv.zlib_bin, srv.library_dir, book_id)  # type: ignore[attr-defined]
            elif route == "/api/convert":
                result = api_convert_djvu(payload)
            elif route == "/api/auth/register":
                result = api_auth_register(srv, payload)
            elif route == "/api/auth/login":
                result = api_auth_login(srv, payload)
            elif route == "/api/auth/logout":
                result = api_auth_logout(srv, self._bearer_token())
            elif route == "/api/sync":
                user = self._require_user()
                result = api_sync_push(srv, user["id"], payload)
            else:
                user = self._require_user()
                result = api_sync_book_put(srv, user["id"], payload)
            return self._json(result)
        except AuthError as e:
            return self._json({"ok": False, "error": e.message, "code": e.code}, e.status)
        except ZlibError as e:
            return self._json({"ok": False, "error": e.message, "code": e.code}, 200)
        except (json.JSONDecodeError, UnicodeDecodeError):
            return self._json({"ok": False, "error": "请求体不是合法 JSON"}, 400)
        except Exception as e:  # noqa: BLE001
            return self._json({"ok": False, "error": f"请求处理失败：{e}"}, 500)


def main() -> None:
    ap = argparse.ArgumentParser(description="藏卷 · zlib 本地桥接")
    ap.add_argument("--host", default="127.0.0.1", help="监听地址（真机访问用 0.0.0.0）")
    ap.add_argument("--port", type=int, default=7788, help="监听端口，默认 7788")
    ap.add_argument("--zlib", default="zlib", help="zlib 可执行文件，默认取 PATH 里的 zlib")
    ap.add_argument("--web-dir", default=str(ROOT.parent / "dist"), help="Web 预览目录，默认 ../dist")
    ap.add_argument("--library", default=str(ROOT / "library"), help="下载文件保存目录，默认 ./library")
    ap.add_argument("--tts-cache", default=str(ROOT / ".tts-cache"), help="神经语音 mp3 缓存目录，默认 ./bridge/.tts-cache")
    args = ap.parse_args()

    web_dir = Path(args.web_dir).expanduser().resolve()
    library_dir = Path(args.library).expanduser().resolve()
    tts_cache = Path(args.tts_cache).expanduser().resolve()

    prune_tts_cache(tts_cache, force=True)
    handler = partial(BridgeHandler, directory=str(web_dir if web_dir.is_dir() else ROOT))
    server = ThreadingHTTPServer((args.host, args.port), handler)
    server.zlib_bin = args.zlib  # type: ignore[attr-defined]
    server.web_dir = web_dir  # type: ignore[attr-defined]
    server.library_dir = library_dir  # type: ignore[attr-defined]
    server.sync_dir = library_dir / "_sync"  # type: ignore[attr-defined]
    server.tts_cache = tts_cache  # type: ignore[attr-defined]

    print("藏卷 · zlib 桥接已启动")
    print(f"  接口      http://{args.host}:{args.port}/api/health")
    print(f"  Web 预览  {web_dir}{'' if web_dir.is_dir() else '（不存在，请先 npm run export:web）'}")
    print(f"  下载目录  {library_dir}")
    print(
        f"  神经语音  {'已就绪（edge-tts，缓存 ' + str(tts_cache) + '）' if edge_tts is not None else '未安装（pip install edge-tts 后重启即可听书）'}"
    )
    print(
        f"  TTS 限制  并发 {TTS_CONCURRENCY} 路，缓存上限 {TTS_CACHE_MAX_BYTES // (1024 * 1024)} MB"
        if TTS_CACHE_MAX_BYTES > 0
        else f"  TTS 限制  并发 {TTS_CONCURRENCY} 路，缓存清理已关闭"
    )
    print(f"  zlib      {args.zlib}")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\n已停止")
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
