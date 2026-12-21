import { edgeRate, voiceEngine } from './voices';

/**
 * 请求本机桥接合成一句语音，返回 mp3 二进制。
 * 听书在线播放与离线语音包共用，保证 URL / 错误提示一致。
 */
export async function fetchTtsBytes(
  base: string,
  text: string,
  voice: string,
  rate: number,
  timeoutMs = 30000
): Promise<ArrayBuffer> {
  const root = String(base || '').replace(/\/+$/, '');
  if (!root) throw new Error('未连接书源');
  const qs = `text=${encodeURIComponent(text)}&voice=${encodeURIComponent(voice)}&rate=${encodeURIComponent(
    edgeRate(rate)
  )}&engine=${voiceEngine(voice)}`;
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await fetch(`${root}/api/tts?${qs}`, {
      headers: { Accept: 'audio/mpeg' },
      signal: ctl.signal,
    });
    const ct = res.headers.get('content-type') || '';
    if (!res.ok || !ct.includes('audio')) {
      let msg = `语音合成失败（${res.status}）`;
      try {
        const j = (await res.json()) as { error?: string };
        if (j && j.error) msg = String(j.error);
      } catch {
        // 非 JSON
      }
      throw new Error(msg);
    }
    return await res.arrayBuffer();
  } catch (e) {
    const name = (e as { name?: string } | null)?.name;
    if (name === 'AbortError') throw new Error('语音合成超时，请检查网络或书源');
    throw e instanceof Error ? e : new Error('语音合成失败');
  } finally {
    clearTimeout(timer);
  }
}