/**
 * 听书播放引擎（Web + iOS / Android）：
 *   1. 优先请求本机桥接 /api/tts（Edge / 讯飞）拿到 mp3 逐句播放：
 *      - Web：fetch → Web Audio API 提前解码，按精确时间接着排下一句，句间无缝；预取后 2 句
 *      - 原生（Android / iOS）：expo-audio（ExoPlayer / AVPlayer）直接流式播放 URL
 *   2. 桥接不可用 / 未安装 edge-tts / 断网时，自动回退系统朗读（机械音，但能读）：
 *      - Web：Web Speech API；原生：expo-speech
 *   3. Web 端内存缓存已解码音频（LRU）；同一句（音色 + 语速 + 文本）不重复合成。
 */
import { Platform } from 'react-native';
import {
  clearPreloadedSource,
  createAudioPlayer,
  preload,
  type AudioPlayer,
} from 'expo-audio';
import * as Speech from 'expo-speech';
import { edgeRate, voiceEngine, voiceName, type TtsChunk } from './voices';
import { fetchTtsBytes } from './ttsFetch';
import { getCachedAudio, putCachedAudio } from './audioCache';
import { ensureNativeAudioSession, installNativeAudioKeeper } from './nativeAudioService';

export type ListenPhase = 'idle' | 'loading' | 'playing' | 'paused' | 'error';

export type ListenOptions = {
  base: string;
  voice: string;
  rate: number;
  /** 锁屏 / 通知栏展示用：书名与章节名（原生端后台播放） */
  bookTitle?: string;
  chapterTitle?: string;
};

export type ListenHandlers = {
  onPhase: (p: ListenPhase) => void;
  onChunk: (index: number, chunk: TtsChunk, total: number) => void;
  onFallback?: () => void;
  onError: (msg: string) => void;
  onFinish: () => void;
};

type WebScheduledChunk = {
  index: number;
  chunk: TtsChunk;
  source: AudioBufferSourceNode;
  startAt: number;
  endAt: number;
  done: Promise<void>;
  resolve: () => void;
};

export class ListenEngine {
  private webCtx: AudioContext | null = null;
  private webUnlocked = false;
  private webScheduled: WebScheduledChunk[] = [];
  private webPoll: ReturnType<typeof setInterval> | null = null;
  private webLastReported = -1;
  private inflight = new Map<string, Promise<AudioBuffer>>();
  private bufCache = new Map<string, { buf: AudioBuffer; at: number }>();
  private queue: TtsChunk[] = [];
  private idx = 0;
  private opts: ListenOptions = { base: '', voice: '', rate: 1 };
  private handlers: ListenHandlers | null = null;
  private token = 0;
  private phase: ListenPhase = 'idle';
  private mode: 'neural' | 'system' = 'neural';
  private speaking = false;
  /* 原生端播放器（expo-audio）与状态订阅 */
  private nativePlayer: AudioPlayer | null = null;
  private nativeSub: { remove: () => void } | null = null;
  private nativePlaying = false;
  private nativeAudioConfigured = false;
  private nativeLockScreen = false;
  private nativePreloaded = new Set<string>();
  /** 当前真正在出声的通道：暂停/恢复必须作用在对应的播放器上（避免回退系统朗读时还去动 Audio 元素） */
  private activeSource: 'web-audio' | 'native-audio' | 'web-speech' | 'native-speech' | null = null;

  get currentIndex(): number {
    return this.idx;
  }

  get currentPhase(): ListenPhase {
    return this.phase;
  }

  isActive(): boolean {
    return this.phase === 'loading' || this.phase === 'playing' || this.phase === 'paused';
  }

  private setPhase(p: ListenPhase) {
    this.phase = p;
    this.handlers?.onPhase(p);
  }

  start(chunks: TtsChunk[], handlers: ListenHandlers, opts: ListenOptions, from = 0) {
    this.haltAudio();
    this.token += 1;
    this.queue = chunks;
    this.handlers = handlers;
    this.opts = opts;
    this.idx = Math.max(0, Math.min(from, Math.max(0, chunks.length - 1)));
    this.mode = 'neural';
    if (!chunks.length) {
      handlers.onFinish();
      return;
    }
    if (Platform.OS === 'web') {
      this.unlockWebAudio();
      void this.loopWeb(this.token);
    } else {
      void this.loopNative(this.token);
    }
  }

  /** 播放 / 暂停切换：返回切换后是否处于播放态 */
  toggle(): boolean {
    if (this.phase === 'playing') {
      const src = this.activeSource;
      if (src === 'web-audio') {
        try {
          const p = this.webCtx?.suspend();
          if (p && typeof p.catch === 'function') p.catch(() => {});
        } catch {
          // 忽略
        }
      } else if (src === 'native-audio') {
        try {
          this.nativePlayer?.pause();
        } catch {
          // 忽略
        }
      } else if (src === 'web-speech') {
        try {
          window.speechSynthesis?.pause();
        } catch {
          // 忽略
        }
      } else if (src === 'native-speech') {
        try {
          if (Platform.OS === 'ios') void Speech.pause();
          else void Speech.stop(); // Android 的 expo-speech 不支持暂停：停止当前句，继续时重读
        } catch {
          // 忽略
        }
      }
      this.setPhase('paused');
      return false;
    }
    if (this.phase === 'paused') {
      const src = this.activeSource;
      if (src === 'web-audio') {
        try {
          this.unlockWebAudio();
          const p = this.webCtx?.resume();
          if (p && typeof p.catch === 'function') p.catch(() => {});
        } catch {
          // 忽略
        }
      } else if (src === 'native-audio') {
        try {
          void ensureNativeAudioSession();
          this.nativePlayer?.play();
        } catch {
          // 忽略
        }
      } else if (src === 'web-speech') {
        try {
          window.speechSynthesis?.resume();
        } catch {
          // 忽略
        }
      } else if (src === 'native-speech' && Platform.OS === 'ios') {
        try {
          void Speech.resume();
        } catch {
          // 忽略
        }
      }
      this.setPhase('playing');
      return true;
    }
    return false;
  }

  /**
   * 仅切换音色 / 语速参数：不打断当前句、不重启朗读；新参数从下一句起生效。
   * 之前回退到系统朗读的，允许下一句重新尝试神经语音。
   */
  setOptions(patch: Partial<ListenOptions>): void {
    this.opts = { ...this.opts, ...patch };
    if (this.mode === 'system') {
      this.mode = 'neural';
      this.speaking = false;
    }
    if (Platform.OS !== 'web') this.updateNativeLockScreen();
  }

  stop() {
    this.token += 1;
    this.haltAudio();
    this.clearNativeLockScreen();
    this.clearNativePreloads();
    // 主动停止时挂起 AudioContext 省电；下次点击播放属于用户手势，unlockWebAudio 里再 resume
    try {
      const p = this.webCtx?.suspend();
      if (p && typeof p.catch === 'function') p.catch(() => {});
    } catch {
      // 忽略
    }
    if (this.phase !== 'idle') this.setPhase('idle');
  }

  /** 组件卸载时释放内存缓存 / 原生播放器 / AudioContext */
  dispose() {
    this.stop();
    if (this.nativePlayer) {
      try {
        this.nativePlayer.remove();
      } catch {
        // 忽略
      }
      this.nativePlayer = null;
    }
    if (this.webCtx) {
      try {
        const p = this.webCtx.close();
        if (p && typeof p.catch === 'function') p.catch(() => {});
      } catch {
        // 忽略
      }
      this.webCtx = null;
    }
    this.webUnlocked = false;
    this.webScheduled = [];
    this.stopWebPoll();
    this.inflight.clear();
    this.bufCache.clear();
  }

  private haltAudio() {
    this.stopWebAudio();
    this.clearNativeLockScreen();
    if (this.nativeSub) {
      try {
        this.nativeSub.remove();
      } catch {
        // 忽略
      }
      this.nativeSub = null;
    }
    this.nativePlaying = false;
    if (this.nativePlayer) {
      try {
        this.nativePlayer.pause();
        this.nativePlayer.replace(null);
      } catch {
        // 忽略
      }
    }
    if (Platform.OS !== 'web') {
      try {
        void Speech.stop();
      } catch {
        // 忽略
      }
    }
    if (typeof window !== 'undefined' && window.speechSynthesis) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // 忽略
      }
    }
    this.activeSource = null;
    this.speaking = false;
  }

  private ensureWebContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    if (!this.webCtx) {
      const w = window as unknown as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext };
      const Ctor = w.AudioContext || w.webkitAudioContext;
      if (!Ctor) return null;
      try {
        this.webCtx = new Ctor();
      } catch {
        return null;
      }
    }
    return this.webCtx;
  }

  /**
   * iOS Safari 要求音频播放来自用户手势：在点击「播放」的同步调用里创建/恢复 AudioContext，
   * 并播一个 1 帧的静音 buffer 解锁；之后异步解码、调度各句不再被拦截。
   */
  private unlockWebAudio() {
    const ctx = this.ensureWebContext();
    if (!ctx) return;
    try {
      const p = ctx.resume();
      if (p && typeof p.catch === 'function') {
        p.catch((e: unknown) => {
          const name = (e as { name?: string } | null)?.name;
          if (name === 'NotAllowedError') this.webUnlocked = false;
        });
      }
    } catch {
      // 忽略
    }
    if (this.webUnlocked) return;
    this.webUnlocked = true;
    try {
      const b = ctx.createBuffer(1, 1, ctx.sampleRate || 48000);
      const s = ctx.createBufferSource();
      s.buffer = b;
      s.connect(ctx.destination);
      s.start(0);
    } catch {
      this.webUnlocked = false;
    }
  }

  private ttsUrl(text: string): string {
    const qs = `text=${encodeURIComponent(text)}&voice=${encodeURIComponent(this.opts.voice)}&rate=${encodeURIComponent(edgeRate(this.opts.rate))}&engine=${voiceEngine(this.opts.voice)}`;
    return `${this.opts.base}/api/tts?${qs}`;
  }

  /**
   * 原生端系统音频服务：允许静音键下播放、切后台/锁屏继续播，
   * 并以 doNotMix 独占音频焦点 + 显式激活会话，锁屏媒体控制才会绑定到当前播放器。
   */
  private async configureNativeAudioMode(): Promise<void> {
    if (Platform.OS === 'web' || this.nativeAudioConfigured) return;
    installNativeAudioKeeper();
    await ensureNativeAudioSession();
    this.nativeAudioConfigured = true;
  }

  private nativeLockScreenMetadata() {
    const book = this.opts.bookTitle?.trim() || '';
    const chapter = this.opts.chapterTitle?.trim() || '';
    const voice = voiceName(this.opts.voice) || '朗读';
    const artist = [chapter, voice].filter(Boolean).join(' · ') || '藏卷听书';
    return {
      title: book || chapter || '藏卷听书',
      artist,
      albumTitle: '藏卷听书',
    };
  }

  private activateNativeLockScreen(player: AudioPlayer): void {
    const metadata = this.nativeLockScreenMetadata();
    try {
      if (!this.nativeLockScreen) {
        player.setActiveForLockScreen(true, metadata, {
          isLiveStream: true,
          showSeekForward: false,
          showSeekBackward: false,
          showNextTrack: false,
          showPreviousTrack: false,
        });
        this.nativeLockScreen = true;
      } else {
        player.updateLockScreenMetadata(metadata);
      }
    } catch {
      // 锁屏控制不可用不影响听书
    }
  }

  private updateNativeLockScreen(): void {
    if (!this.nativeLockScreen || !this.nativePlayer) return;
    try {
      this.nativePlayer.updateLockScreenMetadata(this.nativeLockScreenMetadata());
    } catch {
      // 忽略
    }
  }

  private clearNativeLockScreen(): void {
    if (!this.nativeLockScreen) return;
    try {
      this.nativePlayer?.clearLockScreenControls();
    } catch {
      // 忽略
    }
    this.nativeLockScreen = false;
  }

  /** 预取下一句原生音频，避免锁屏/后台切句时等待网络，同时限制缓存数量 */
  private preloadNativeUrl(url: string): void {
    if (Platform.OS === 'web' || this.nativePreloaded.has(url)) return;
    this.nativePreloaded.add(url);
    if (this.nativePreloaded.size > 6) {
      const oldest = this.nativePreloaded.values().next().value as string | undefined;
      if (oldest) {
        this.nativePreloaded.delete(oldest);
        try {
          void clearPreloadedSource({ uri: oldest }).catch(() => {});
        } catch {
          // 忽略
        }
      }
    }
    try {
      void preload({ uri: url }, { preferredForwardBufferDuration: 12 }).catch(() => {});
    } catch {
      // 忽略
    }
  }

  private clearNativePreloads(): void {
    for (const url of this.nativePreloaded) {
      try {
        void clearPreloadedSource({ uri: url }).catch(() => {});
      } catch {
        // 忽略
      }
    }
    this.nativePreloaded.clear();
  }

  /** 原生端主循环：expo-audio 流式播放桥接 mp3，失败回退 expo-speech 系统朗读 */
  private async loopNative(token: number) {
    await this.configureNativeAudioMode();
    if (token !== this.token) return;
    while (token === this.token) {
      if (this.idx >= this.queue.length) {
        if (token !== this.token) return;
        this.token += 1;
        this.clearNativeLockScreen();
        this.setPhase('idle');
        this.handlers?.onFinish();
        return;
      }
      const chunk = this.queue[this.idx];
      this.handlers?.onChunk(this.idx, chunk, this.queue.length);
      this.setPhase('loading');

      let played = false;
      if (this.mode === 'neural') {
        // 原生后台播放时多预取后 3 句，缩短句间等待，避免系统判定无声而挂起
        for (let ahead = 1; ahead <= 3; ahead += 1) {
          const next = this.queue[this.idx + ahead];
          if (next) this.preloadNativeUrl(this.ttsUrl(next.text));
        }
        played = await this.playNativeUrl(this.ttsUrl(chunk.text), token);
      }
      if (token !== this.token) return;

      if (!played) {
        // 回退系统朗读时保留锁屏媒体会话，后台仍按音频应用继续朗读
        if (!this.speaking) {
          this.speaking = true;
          this.mode = 'system';
          this.handlers?.onFallback?.();
        }
        const ok = await this.speakNative(chunk.text, token);
        if (token !== this.token) return;
        if (!ok) {
          this.token += 1;
          this.setPhase('error');
          this.handlers?.onError('神经语音与系统朗读均不可用，请检查桥接连接或系统语音引擎');
          return;
        }
      }
      this.idx += 1;
    }
  }

  private playNativeUrl(url: string, token: number): Promise<boolean> {
    return new Promise<boolean>((resolve) => {
      let settled = false;
      let started = false;
      let loadTimer: ReturnType<typeof setTimeout> | null = null;
      const cleanup = () => {
        if (loadTimer) clearTimeout(loadTimer);
        loadTimer = null;
        if (this.nativeSub) {
          try {
            this.nativeSub.remove();
          } catch {
            // 忽略
          }
          this.nativeSub = null;
        }
        this.nativePlaying = false;
        if (this.activeSource === 'native-audio') this.activeSource = null;
      };
      const finish = (ok: boolean) => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(token === this.token ? ok : false);
      };
      let player: AudioPlayer;
      try {
        if (!this.nativePlayer) {
          this.nativePlayer = createAudioPlayer(null, {
            updateInterval: 150,
            keepAudioSessionActive: true,
            preferredForwardBufferDuration: 10,
            allowsExternalPlayback: false,
          });
        }
        player = this.nativePlayer;
        this.nativePlaying = true;
        this.activeSource = 'native-audio';
        if (this.nativeSub) {
          try {
            this.nativeSub.remove();
          } catch {
            // 忽略
          }
          this.nativeSub = null;
        }
        this.activateNativeLockScreen(player);
        player.replace({ uri: url });
      } catch {
        finish(false);
        return;
      }
      loadTimer = setTimeout(() => finish(false), 15000);
      this.nativeSub = player.addListener('playbackStatusUpdate', (st) => {
        if (settled || token !== this.token) return;
        if (st.didJustFinish) {
          finish(true);
          return;
        }
        if (st.isLoaded && st.playing) {
          started = true;
          if (loadTimer) {
            clearTimeout(loadTimer);
            loadTimer = null;
          }
          if (this.phase !== 'paused') this.setPhase('playing');
          return;
        }
        // 锁屏 / 通知栏暂停或来电打断：同步为暂停态；恢复后系统会再次上报 playing
        if (started && st.isLoaded && !st.playing && this.phase === 'playing') {
          this.setPhase('paused');
        }
      });
      try {
        player.play();
      } catch {
        finish(false);
      }
    });
  }

  private async speakNative(text: string, token: number): Promise<boolean> {
    // 先等上一次系统朗读真正停止，避免 iOS 上 stop 异步取消掉紧接着的 speak
    try {
      await Speech.stop();
    } catch {
      // 忽略
    }
    if (token !== this.token) return false;
    return new Promise<boolean>((resolve) => {
      let settled = false;
      let guard: ReturnType<typeof setTimeout> | null = setTimeout(() => finish(false), 45000);
      const finish = (ok: boolean) => {
        if (settled) return;
        settled = true;
        if (this.activeSource === 'native-speech') this.activeSource = null;
        if (guard) clearTimeout(guard);
        guard = null;
        resolve(token === this.token ? ok : false);
      };
      try {
        this.activeSource = 'native-speech';
        Speech.speak(text, {
          language: 'zh-CN',
          rate: this.opts.rate,
          onStart: () => {
            if (token === this.token) this.setPhase('playing');
          },
          onDone: () => finish(true),
          onStopped: () => finish(false),
          onError: () => finish(false),
        });
      } catch {
        finish(false);
      }
    });
  }

  /**
   * Web 端主循环（Web Audio）：
   * 提前把当前句与下一句解码成 AudioBuffer，下一句用 SourceNode.start(上一句精确结束时间) 排程，句间无缝；
   * 同时预取后面 2 句。暂停通过 suspend AudioContext 实现（时钟冻结，已排程节点原地暂停）。
   */
  private async loopWeb(token: number) {
    const ctx = this.ensureWebContext();
    if (!ctx) {
      await this.fallbackWebSystem(token, '浏览器不支持 Web Audio');
      return;
    }
    let nextIdx = this.idx;
    let nextTime = 0;
    let first = true;
    let bufferError: unknown = null;
    this.webLastReported = -1;
    this.startWebPolling(token);
    try {
      while (token === this.token) {
        if (!this.webScheduled.length && nextIdx >= this.queue.length) break;
        const preloadIdx = nextIdx;
        let preload: Promise<AudioBuffer> | null = null;
        if (!bufferError && preloadIdx < this.queue.length) {
          // 当前待播句优先发起请求，避免预取把首句带宽/合成名额挤到后面
          preload = this.getWebBuffer(this.queue[preloadIdx].text);
          preload.catch(() => {});
        }
        if (!bufferError) {
          // 以当前正在播的句子为基准预取后面 2 句（已缓存/在途会自动去重）
          const ahead = this.webScheduled.length ? this.webScheduled[0].index : preloadIdx;
          this.prefetchWeb(ahead + 1);
          this.prefetchWeb(ahead + 2);
        }
        while (!bufferError && nextIdx < this.queue.length && this.webScheduled.length < 2) {
          const chunk = this.queue[nextIdx];
          if (first) this.setPhase('loading');
          let buf: AudioBuffer;
          try {
            buf = nextIdx === preloadIdx && preload ? await preload : await this.getWebBuffer(chunk.text);
          } catch (e) {
            if (token !== this.token) return;
            bufferError = e;
            break;
          }
          if (token !== this.token) return;
          const source = ctx.createBufferSource();
          source.buffer = buf;
          source.connect(ctx.destination);
          const now = ctx.currentTime;
          // 首句留 40ms 启动缓冲；后续紧贴上一句的结束时间（已在未来时间点，可做到采样级衔接）
          const startAt = first ? now + 0.04 : Math.max(nextTime, now + 0.02);
          const endAt = startAt + buf.duration;
          nextTime = endAt;
          let resolveDone!: () => void;
          const done = new Promise<void>((res) => {
            resolveDone = res;
          });
          const item: WebScheduledChunk = { index: nextIdx, chunk, source, startAt, endAt, done, resolve: resolveDone };
          source.onended = () => {
            try {
              source.disconnect();
            } catch {
              // 忽略
            }
            resolveDone();
          };
          this.webScheduled.push(item);
          first = false;
          try {
            source.start(startAt);
          } catch (e) {
            source.onended = null;
            try {
              source.disconnect();
            } catch {
              // 忽略
            }
            this.webScheduled.pop();
            resolveDone();
            throw e;
          }
          nextIdx += 1;
        }
        if (this.webScheduled.length) {
          const cur = this.webScheduled[0];
          this.idx = cur.index;
          await cur.done;
          if (token !== this.token) return;
          const pos = this.webScheduled.indexOf(cur);
          if (pos >= 0) this.webScheduled.splice(pos, 1);
          this.idx = this.webScheduled.length ? this.webScheduled[0].index : nextIdx;
        }
        if (bufferError && !this.webScheduled.length) throw bufferError;
      }
      if (token !== this.token) return;
      this.stopWebPoll();
      this.stopWebSources();
      this.token += 1;
      this.activeSource = null;
      this.idx = this.queue.length;
      this.setPhase('idle');
      this.handlers?.onFinish();
    } catch (e) {
      if (token !== this.token) return;
      this.stopWebPoll();
      this.stopWebSources();
      this.activeSource = null;
      this.setPhase('loading');
      await this.fallbackWebSystem(token, e instanceof Error ? e.message : '语音合成失败');
    }
  }

  private async fallbackWebSystem(token: number, lastErr: string) {
    if (!this.speaking) {
      this.speaking = true;
      this.mode = 'system';
      this.handlers?.onFallback?.();
    }
    while (token === this.token) {
      if (this.idx >= this.queue.length) {
        if (token !== this.token) return;
        this.token += 1;
        this.setPhase('idle');
        this.handlers?.onFinish();
        return;
      }
      const chunk = this.queue[this.idx];
      this.handlers?.onChunk(this.idx, chunk, this.queue.length);
      this.setPhase('loading');
      const ok = await this.playSystem(chunk.text, token);
      if (token !== this.token) return;
      if (!ok) {
        this.token += 1;
        this.setPhase('error');
        this.handlers?.onError(lastErr || '系统朗读不可用');
        return;
      }
      this.idx += 1;
    }
  }

  private webKey(text: string): string {
    return `${this.opts.voice}|${this.opts.rate}|${text}`;
  }

  private prefetchWeb(index: number) {
    if (index < 0 || index >= this.queue.length) return;
    const text = this.queue[index].text;
    const key = this.webKey(text);
    if (this.bufCache.has(key) || this.inflight.has(key)) return;
    void this.getWebBuffer(text).catch(() => {});
  }

  private getWebBuffer(text: string): Promise<AudioBuffer> {
    const voice = this.opts.voice;
    const rate = this.opts.rate;
    const key = `${voice}|${rate}|${text}`;
    const hit = this.bufCache.get(key);
    if (hit) {
      hit.at = Date.now();
      return Promise.resolve(hit.buf);
    }
    const existing = this.inflight.get(key);
    if (existing) return existing;
    const ctx = this.ensureWebContext();
    if (!ctx) return Promise.reject(new Error('浏览器不支持 Web Audio'));
    const req = (async (): Promise<AudioBuffer> => {
      // 先读 IndexedDB 离线语音缓存；没有才请求桥接合成，合成成功后顺手落本机，之后断网也能听这句
      let data: ArrayBuffer | null = null;
      try {
        data = await getCachedAudio(voice, rate, text);
      } catch {
        data = null;
      }
      if (!data) {
        data = await fetchTtsBytes(this.opts.base, text, voice, rate);
        void putCachedAudio(voice, rate, text, data.slice(0)).catch(() => {});
      }
      const buf = await new Promise<AudioBuffer>((resolve, reject) => {
        try {
          const decode = ctx.decodeAudioData as unknown as (
            audioData: ArrayBuffer,
            success?: (decoded: AudioBuffer) => void,
            error?: (err: unknown) => void
          ) => Promise<AudioBuffer> | void;
          const maybe = decode.call(ctx, data as ArrayBuffer, resolve, (err) => reject(err || new Error('音频解码失败')));
          if (maybe && typeof maybe.catch === 'function') maybe.catch(() => {});
        } catch (e) {
          reject(e);
        }
      });
      this.bufCache.set(key, { buf, at: Date.now() });
      this.trimBufCache();
      return buf;
    })();
    this.inflight.set(key, req);
    const clear = () => {
      if (this.inflight.get(key) === req) this.inflight.delete(key);
    };
    req.then(clear, clear);
    return req;
  }

  private trimBufCache() {
    if (this.bufCache.size <= 10) return;
    const items = Array.from(this.bufCache.entries()).sort((a, b) => a[1].at - b[1].at);
    for (const [k] of items.slice(0, items.length - 6)) this.bufCache.delete(k);
  }

  private startWebPolling(token: number) {
    this.stopWebPoll();
    this.webPoll = setInterval(() => {
      if (token !== this.token || !this.webCtx) return;
      if (this.phase === 'paused') return;
      const now = this.webCtx.currentTime;
      const active = this.webScheduled.find((x) => now >= x.startAt && now < x.endAt);
      if (!active) return;
      if (this.activeSource !== 'web-audio') this.activeSource = 'web-audio';
      if (this.phase !== 'playing') this.setPhase('playing');
      if (active.index !== this.webLastReported) {
        this.webLastReported = active.index;
        this.idx = active.index;
        this.handlers?.onChunk(active.index, active.chunk, this.queue.length);
      }
    }, 50);
  }

  private stopWebPoll() {
    if (this.webPoll) {
      clearInterval(this.webPoll);
      this.webPoll = null;
    }
  }

  private stopWebSources() {
    const list = this.webScheduled;
    this.webScheduled = [];
    for (const item of list) {
      item.source.onended = null;
      try {
        item.source.stop();
      } catch {
        // 忽略
      }
      try {
        item.source.disconnect();
      } catch {
        // 忽略
      }
      item.resolve();
    }
    this.webLastReported = -1;
  }

  private stopWebAudio() {
    this.stopWebPoll();
    this.stopWebSources();
  }

  private playSystem(text: string, token: number): Promise<boolean> {
    return new Promise<boolean>((resolve) => {
      const synth = typeof window !== 'undefined' ? window.speechSynthesis : null;
      if (!synth || typeof SpeechSynthesisUtterance === 'undefined') {
        resolve(false);
        return;
      }
      try {
        synth.cancel();
      } catch {
        // 忽略
      }
      let settled = false;
      const finish = (ok: boolean) => {
        if (settled) return;
        settled = true;
        if (this.activeSource === 'web-speech') this.activeSource = null;
        if (token === this.token) resolve(ok);
        else resolve(false);
      };
      const u = new SpeechSynthesisUtterance(text);
      u.lang = 'zh-CN';
      u.rate = this.opts.rate;
      try {
        const voices = synth.getVoices();
        const zh = voices.find((v) => /zh[-_]CN/i.test(v.lang));
        if (zh) u.voice = zh;
      } catch {
        // 忽略
      }
      u.onstart = () => {
        if (token === this.token) this.setPhase('playing');
      };
      u.onend = () => finish(true);
      u.onerror = (ev: { error?: string }) => {
        const err = ev && ev.error;
        if (err === 'canceled' || err === 'interrupted') finish(false);
        else finish(true); // 某些浏览器无音频设备时仍给出 error，按跳过处理避免整章卡死
      };
      try {
        this.activeSource = 'web-speech';
        synth.speak(u);
      } catch {
        finish(false);
      }
    });
  }
}