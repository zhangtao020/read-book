import type { Chapter } from '../types';
import { splitChunks } from './voices';
import { fetchTtsBytes } from './ttsFetch';
import {
  audioSentenceKey,
  cachedAudioKeySet,
  putCachedAudio,
  saveAudioPackMeta,
  type AudioPackMeta,
} from './audioCache';

export type PackProgress = {
  total: number;
  done: number;
  downloaded: number;
  bytes: number;
};

export type PackBuildResult = PackProgress & {
  ok: boolean;
  canceled?: boolean;
  error?: string;
};

export type BuildPackOptions = {
  bookId: string;
  chapters: Chapter[];
  base: string;
  voice: string;
  rate: number;
  onProgress?: (p: PackProgress) => void;
  shouldCancel?: () => boolean;
};

/**
 * 把整本书按当前音色 + 语速预合成 mp3 写入 IndexedDB。
 * - 逐句 key 与在线播放一致（splitChunks 结果相同），断网后直接命中缓存
 * - 已缓存的句子跳过，可断点续传；并发 2 路，匹配桥接 TTS 保护上限
 * - 某句失败立即停止并返回已完成数量，下次重新点击会从断点继续
 */
export async function buildBookAudioPack(opts: BuildPackOptions): Promise<PackBuildResult> {
  const { bookId, chapters, base, voice, rate, onProgress, shouldCancel } = opts;
  const texts: string[] = [];
  const seen = new Set<string>();
  for (const ch of chapters) {
    for (const c of splitChunks(ch.ps)) {
      const text = (c.text || '').trim();
      if (!text || seen.has(text)) continue;
      seen.add(text);
      texts.push(text);
    }
  }
  const total = texts.length;
  if (!total) {
    return { ok: false, total: 0, done: 0, downloaded: 0, bytes: 0, error: '这本书没有可朗读的正文' };
  }
  if (!String(base || '').trim()) {
    return { ok: false, total, done: 0, downloaded: 0, bytes: 0, error: '未连接书源，无法合成语音' };
  }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return { ok: false, total, done: 0, downloaded: 0, bytes: 0, error: '当前处于离线状态，联网后才能下载离线语音' };
  }

  const existing = await cachedAudioKeySet();
  const pending = texts.filter((t) => !existing.has(audioSentenceKey(voice, rate, t)));
  let done = total - pending.length;
  let downloaded = 0;
  let bytes = 0;
  let firstError = '';
  let aborted = false;
  onProgress?.({ total, done, downloaded, bytes });

  if (pending.length) {
    let cursor = 0;
    const worker = async () => {
      while (!aborted) {
        if (shouldCancel?.()) {
          aborted = true;
          return;
        }
        const i = cursor;
        cursor += 1;
        if (i >= pending.length) return;
        const text = pending[i];
        try {
          const data = await fetchTtsBytes(base, text, voice, rate);
          await putCachedAudio(voice, rate, text, data);
          downloaded += 1;
          bytes += data.byteLength;
          done += 1;
          onProgress?.({ total, done, downloaded, bytes });
        } catch (e) {
          aborted = true;
          if (!firstError) firstError = e instanceof Error ? e.message : '语音合成失败';
          return;
        }
      }
    };
    await Promise.all([worker(), worker()]);
  }

  const canceled = !firstError && !!shouldCancel?.();
  if (firstError || canceled || done < total) {
    return {
      ok: false,
      canceled,
      total,
      done,
      downloaded,
      bytes,
      error: firstError || (canceled ? undefined : '还有句子未完成合成'),
    };
  }

  const meta: AudioPackMeta = { bookId, voice, rate, total, bytes, updatedAt: Date.now() };
  try {
    await saveAudioPackMeta(meta);
  } catch {
    // 元数据写失败不影响逐句缓存可用，只是状态显示未下载完成
  }
  return { ok: true, total, done, downloaded, bytes };
}