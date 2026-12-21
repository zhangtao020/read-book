#!/usr/bin/env node
/**
 * 用 gifenc 把「藏卷」v0.4.0 的新动效录成 docs/motion.gif（README / 交付展示用）。
 *
 * 录屏方式：Chrome DevTools Protocol 的 Page.startScreencast（合成器有画面变化才推帧，约 15–20fps），
 * 再用 jpeg-js 解码、gifenc 量化编码——全部是 devDependencies，不进 App 包。
 *
 * 用法：先启动桥接 / 静态托管（npm run bridge），再执行：
 *   CHROME_PATH=/path/to/chrome npm run gif
 * 可用环境变量：GIF_URL（默认 http://127.0.0.1:7799/）、GIF_WIDTH（默认 300）、CHROME_PATH。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import jpeg from 'jpeg-js';
import gifenc from 'gifenc';

const { GIFEncoder, quantize, applyPalette } = gifenc;

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'docs', 'motion.gif');
const BASE = process.env.GIF_URL || 'http://127.0.0.1:7799/';
const CHROME =
  process.env.CHROME_PATH || '/opt/vm/preinstall/ms-playwright/chromium-1169/chrome-linux/chrome';
const TARGET_W = Number(process.env.GIF_WIDTH || 300);
const MAX_COLORS = 128;
const MIN_STEP_MS = 58; // ≈17fps 上限，控制 GIF 体积

/** 等比缩到目标宽度（盒式滤波） */
function downscale(img, tw) {
  const sw = img.width;
  const sh = img.height;
  const th = Math.round((sh * tw) / sw);
  const src = img.data;
  const out = new Uint8Array(tw * th * 4);
  const rx = sw / tw;
  const ry = sh / th;
  for (let y = 0; y < th; y++) {
    const y0 = Math.floor(y * ry);
    const y1 = Math.min(sh, Math.ceil((y + 1) * ry));
    for (let x = 0; x < tw; x++) {
      const x0 = Math.floor(x * rx);
      const x1 = Math.min(sw, Math.ceil((x + 1) * rx));
      let r = 0;
      let g = 0;
      let b = 0;
      let n = 0;
      for (let yy = y0; yy < y1; yy++) {
        for (let xx = x0; xx < x1; xx++) {
          const i = (yy * sw + xx) * 4;
          r += src[i];
          g += src[i + 1];
          b += src[i + 2];
          n++;
        }
      }
      const o = (y * tw + x) * 4;
      out[o] = Math.round(r / n);
      out[o + 1] = Math.round(g / n);
      out[o + 2] = Math.round(b / n);
      out[o + 3] = 255;
    }
  }
  return { width: tw, height: th, rgba: out };
}

/** 录屏脚本：动作 + 停留时长，实际帧由 screencast 按需推送 */
async function play(page, onBootVisible) {
  // ① 启动品牌动效（anime.js 时间轴，约 1.56s）
  await page.goto(BASE, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('[data-testid="boot-splash"]', { timeout: 20000 });
  onBootVisible(); // 品牌页一出现就开始录，避免录进白屏
  await page.waitForTimeout(1850);

  // ② 标签切换（滑动胶囊 + 各屏 Rise 错峰入场）；切回书架时组件重新挂载，
  //    正好录到 Shifty 的 0 → 42% 数字滚动与进度带 / 书签点同步补间
  await page.getByRole('tab', { name: '找书' }).click();
  await page.waitForTimeout(620);
  await page.getByRole('tab', { name: '我的' }).click();
  await page.waitForTimeout(760);
  await page.getByRole('tab', { name: '书架' }).click();
  await page.waitForTimeout(980);

  // ③ 阅读器进场（Ola 进度条从 0 平滑到 42%）
  await page.getByRole('button', { name: '继续阅读 桃花源记' }).click();
  await page.waitForTimeout(1000);

  // ④ 目录 → 翻章（TweenJS 链式过渡：旧章滑出淡出 → 新章滑入，进度由 Ola 平滑到 67%）
  await page.getByRole('button', { name: '目录' }).first().click();
  await page.waitForTimeout(560);
  await page.getByRole('button', { name: '三 · 笺注' }).click();
  await page.waitForTimeout(760);

  // ⑤ 沉浸阅读：点正文收起工具层
  await page.locator('[data-testid="reader-page"]').click({ position: { x: 160, y: 250 } });
  await page.waitForTimeout(620);
}

async function main() {
  const browser = await chromium.launch({ executablePath: CHROME, args: ['--no-sandbox'] });
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 1,
    locale: 'zh-CN',
  });
  const page = await ctx.newPage();

  /** @type {{ data: Buffer, ts: number }[]} */
  const raw = [];
  let recording = false;
  const client = await ctx.newCDPSession(page);
  client.on('Page.screencastFrame', (f) => {
    if (recording) raw.push({ data: Buffer.from(f.data, 'base64'), ts: f.metadata.timestamp * 1000 });
    client.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {});
  });
  const startScreencast = async () => {
    await client.send('Page.startScreencast', {
      format: 'jpeg',
      quality: 82,
      maxWidth: 390,
      maxHeight: 844,
      everyNthFrame: 1,
    });
    recording = true;
  };
  try {
    await play(page, startScreencast);
  } finally {
    recording = false;
    await client.send('Page.stopScreencast').catch(() => {});
    await browser.close();
  }

  // 节流到 MIN_STEP_MS 一帧；相邻帧时间差作为该帧的停留时长（静止画面自动变成较长停留）
  /** @type {{ width:number, height:number, rgba:Uint8Array, delay:number }[]} */
  const frames = [];
  let nextOk = 0;
  for (const r of raw) {
    if (r.ts < nextOk) continue;
    nextOk = r.ts + MIN_STEP_MS;
    const img = jpeg.decode(r.data, { useTArray: true, formatAsRGBA: true, maxMemoryUsageInMB: 256 });
    const scaled = downscale(img, TARGET_W);
    if (frames.length) {
      frames[frames.length - 1].delay = Math.max(50, Math.min(900, r.ts - frames[frames.length - 1].ts));
    }
    frames.push({ ...scaled, ts: r.ts, delay: 0 });
  }
  if (frames.length < 2) throw new Error('screencast captured too few frames');
  frames[frames.length - 1].delay = 900;

  const w = frames[0].width;
  const h = frames[0].height;
  // 全局调色板：每 4 帧取样拼在一起量化，避免逐帧调色板造成颜色闪烁
  const sample = frames.filter((_, i) => i % 4 === 0);
  const pool = new Uint8Array(sample.length * w * h * 4);
  sample.forEach((f, i) => pool.set(f.rgba, i * w * h * 4));
  const palette = quantize(pool, MAX_COLORS);

  const gif = GIFEncoder();
  frames.forEach((f, i) => {
    const index = applyPalette(f.rgba, palette);
    gif.writeFrame(index, w, h, { palette, delay: i === frames.length - 1 ? 900 : f.delay || 80, repeat: 0 });
  });
  gif.finish();
  const bytes = gif.bytes();
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, bytes);

  const totalMs = frames.reduce((s, f) => s + (f.delay || 80), 0);
  console.log(
    `GIF OK: ${frames.length} frames (raw ${raw.length}), ${w}x${h}, ${(bytes.length / 1024 / 1024).toFixed(2)} MB, ~${(totalMs / 1000).toFixed(1)}s -> ${OUT}`
  );
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});