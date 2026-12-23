/**
 * 在线听书全局会话（独立于阅读器的播放线程）：
 * - 自己持有一个 expo-audio 播放器，读书、翻页、切页面都不影响它；
 * - 一条音频播完自动续下一条，播到最后一集结束；
 * - 已下载到本机的音频优先用本地文件播放（离线可听）；
 * - 通过 useSyncExternalStore 订阅同一份状态，页面卸载后播放继续。
 */
import { Platform } from 'react-native';
import { createAudioPlayer, setAudioModeAsync, type AudioPlayer } from 'expo-audio';
import { getOfflineAudioUri, resolveAudioUrl, type OnlineAudioItem } from './onlineAudio';
import { listenSession } from './listenSession';

export type OnlinePhase = 'idle' | 'loading' | 'playing' | 'paused' | 'ended' | 'error';

export type OnlineAudioSnapshot = {
  bookId: string;
  bookTitle: string;
  itemId: string;
  /** 当前集序号（0 起） */
  index: number;
  total: number;
  title: string;
  chapterTitle: string;
  phase: OnlinePhase;
  /** 播放位置（秒） */
  positionSec: number;
  /** 时长（秒） */
  durationSec: number;
  /** 当前播放的是本机已下载文件 */
  offline: boolean;
  error?: string;
};

function clampIndex(index: number, total: number): number {
  if (total <= 0) return 0;
  return Math.max(0, Math.min(index, total - 1));
}

class OnlineAudioSession {
  private player: AudioPlayer | null = null;
  private sub: { remove(): void } | null = null;
  private items: OnlineAudioItem[] = [];
  private bookId = '';
  private bookTitle = '';
  private index = 0;
  private snap: OnlineAudioSnapshot | null = null;
  private listeners = new Set<() => void>();
  private token = 0;
  private audioModeReady = false;
  private lockScreenReady = false;
  /** 下一次 load 要用的起播位置（秒）：play(..., startAtSec) 设置，load 消费一次 */
  private pendingSeekSec: number | null = null;
  /** 本次载入后等播放器 ready 再 seek 到的位置（用于「继续收听」从上一次听到的位置接着播） */
  private seekTarget: number | null = null;
  private seekIssued = false;
  private seekIssuedAt = 0;

  subscribe = (cb: () => void): (() => void) => {
    this.listeners.add(cb);
    return () => {
      this.listeners.delete(cb);
    };
  };

  getSnapshot = (): OnlineAudioSnapshot | null => this.snap;

  /** 当前是否有正在进行的在线听书 */
  isActive(): boolean {
    const s = this.snap;
    if (!s) return false;
    return s.phase === 'loading' || s.phase === 'playing' || s.phase === 'paused';
  }

  /** 播放指定书的第 index 条音频；startAtSec > 0 时从该位置接着播（「继续收听」） */
  async play(
    bookId: string,
    bookTitle: string,
    items: OnlineAudioItem[],
    index: number,
    startAtSec = 0
  ): Promise<void> {
    if (!items.length) return;
    // 与本机朗读互斥：避免两种声音同时播（在线听书是独立线程，不受阅读影响）
    try {
      listenSession.stop();
    } catch {
      // 忽略
    }
    this.items = items;
    this.bookId = bookId;
    this.bookTitle = bookTitle;
    this.pendingSeekSec = startAtSec > 0.5 ? startAtSec : null;
    await this.load(clampIndex(index, items.length));
  }

  /** 暂停 / 继续；返回切换后是否在播放 */
  toggle(): boolean {
    const s = this.snap;
    if (!s || !this.player) return false;
    if (s.phase === 'playing') {
      try {
        this.player.pause();
      } catch {
        // 忽略
      }
      this.setSnap({ ...s, phase: 'paused' });
      return false;
    }
    if (s.phase === 'paused') {
      try {
        this.player.play();
      } catch {
        // 忽略
      }
      this.setSnap({ ...s, phase: 'playing' });
      return true;
    }
    void this.load(this.index);
    return true;
  }

  pause(): void {
    const s = this.snap;
    if (!s || !this.player) return;
    try {
      this.player.pause();
    } catch {
      // 忽略
    }
    this.setSnap({ ...s, phase: 'paused' });
  }

  /** 停止播放并清空会话（不影响已下载文件） */
  stop(): void {
    this.token += 1;
    try {
      this.player?.pause();
    } catch {
      // 忽略
    }
    try {
      this.player?.clearLockScreenControls();
    } catch {
      // 忽略
    }
    this.lockScreenReady = false;
    this.pendingSeekSec = null;
    this.seekTarget = null;
    this.seekIssued = false;
    this.items = [];
    this.snap = null;
    this.emit();
  }

  /** 下一集 */
  next(): void {
    if (!this.items.length) return;
    const nextIndex = this.index + 1;
    if (nextIndex >= this.items.length) {
      const s = this.snap;
      if (s) this.setSnap({ ...s, phase: 'ended', positionSec: s.durationSec });
      return;
    }
    void this.load(nextIndex);
  }

  /** 上一集 */
  prev(): void {
    if (!this.items.length) return;
    void this.load(clampIndex(this.index - 1, this.items.length));
  }

  /** 跳转到指定秒数 */
  seekTo(sec: number): void {
    if (!this.player) return;
    try {
      void this.player.seekTo(Math.max(0, sec));
    } catch {
      // 忽略
    }
  }

  private emit(): void {
    for (const l of this.listeners) l();
  }

  private setSnap(next: OnlineAudioSnapshot | null): void {
    this.snap = next;
    this.emit();
  }

  /** 原生端：允许静音键下播放、切后台 / 锁屏继续播 */
  private async ensureAudioMode(): Promise<void> {
    if (Platform.OS === 'web' || this.audioModeReady) return;
    try {
      await setAudioModeAsync({
        playsInSilentMode: true,
        shouldPlayInBackground: true,
        interruptionMode: 'doNotMix',
        allowsRecording: false,
        shouldRouteThroughEarpiece: false,
      });
      this.audioModeReady = true;
    } catch {
      // 配置失败仍尝试播放
    }
  }

  private ensurePlayer(): AudioPlayer {
    if (this.player) return this.player;
    const player = createAudioPlayer(null, {
      updateInterval: 400,
      keepAudioSessionActive: true,
      preferredForwardBufferDuration: 12,
      allowsExternalPlayback: false,
    });
    this.player = player;
    this.sub = player.addListener('playbackStatusUpdate', (status) => {
      this.onStatus(status);
    });
    return player;
  }

  private onStatus(status: {
    playing?: boolean;
    isLoaded?: boolean;
    didJustFinish?: boolean;
    currentTime?: number;
    duration?: number;
    error?: string | null;
  }): void {
    const s = this.snap;
    if (!s) return;
    if (status.didJustFinish) {
      this.advance();
      return;
    }
    if (status.error) {
      this.setSnap({ ...s, phase: 'error', error: status.error });
      return;
    }
    const phase: OnlinePhase = status.playing ? 'playing' : status.isLoaded ? 'paused' : s.phase;
    const nextDur =
      typeof status.duration === 'number' && status.duration > 0 ? status.duration : s.durationSec;
    // 「继续收听」：播放器 ready 后跳到上次听到的位置；跳转完成前界面/进度保持目标位置，避免闪回 0
    if (this.seekTarget != null) {
      if (status.isLoaded && !this.seekIssued) {
        this.seekIssued = true;
        this.seekIssuedAt = Date.now();
        try {
          void this.player?.seekTo(this.seekTarget);
        } catch {
          // 忽略
        }
      }
      if (!this.seekIssued || Date.now() - this.seekIssuedAt < 600) {
        this.setSnap({ ...s, phase, positionSec: this.seekTarget, durationSec: nextDur });
        return;
      }
      this.seekTarget = null;
    }
    this.setSnap({
      ...s,
      phase,
      positionSec: typeof status.currentTime === 'number' ? status.currentTime : s.positionSec,
      durationSec: nextDur,
    });
  }

  /** 一条播完：自动续下一集 */
  private advance(): void {
    const nextIndex = this.index + 1;
    if (nextIndex < this.items.length) {
      void this.load(nextIndex);
      return;
    }
    const s = this.snap;
    if (s) this.setSnap({ ...s, phase: 'ended', positionSec: s.durationSec });
  }

  private activateLockScreen(player: AudioPlayer, item: OnlineAudioItem): void {
    if (Platform.OS === 'web') return;
    try {
      const metadata = {
        title: item.chapterTitle || item.title,
        artist: this.bookTitle || '藏卷听书',
        albumTitle: '藏卷·在线听书',
      };
      if (!this.lockScreenReady) {
        player.setActiveForLockScreen(true, metadata, {
          isLiveStream: false,
          showSeekForward: true,
          showSeekBackward: true,
          showNextTrack: true,
          showPreviousTrack: true,
        });
        this.lockScreenReady = true;
      } else {
        player.updateLockScreenMetadata(metadata);
      }
    } catch {
      // 锁屏控制不可用不影响播放
    }
  }

  /** 载入并播放第 index 条 */
  private async load(index: number): Promise<void> {
    const item = this.items[index];
    if (!item) return;
    const token = ++this.token;
    this.index = index;
    const pendingSeek = this.pendingSeekSec;
    this.pendingSeekSec = null;
    const maxDur = item.durationSec > 0 ? item.durationSec : 0;
    this.seekTarget =
      pendingSeek != null && pendingSeek > 0.5
        ? Math.min(pendingSeek, maxDur > 0 ? maxDur : pendingSeek)
        : null;
    this.seekIssued = false;
    this.seekIssuedAt = 0;
    this.setSnap({
      bookId: this.bookId,
      bookTitle: this.bookTitle,
      itemId: item.id,
      index,
      total: this.items.length,
      title: item.title,
      chapterTitle: item.chapterTitle,
      phase: 'loading',
      positionSec: this.seekTarget ?? 0,
      durationSec: item.durationSec,
      offline: false,
    });

    // 已下载到本机的优先播本地文件（离线可听）
    const local = await getOfflineAudioUri(this.bookId, item);
    if (token !== this.token) return;

    let uri = local;
    if (!uri) {
      try {
        uri = await resolveAudioUrl(this.bookId, item);
      } catch (e) {
        const s = this.snap;
        if (s) {
          this.setSnap({
            ...s,
            phase: 'error',
            error: e instanceof Error ? e.message : '这一集暂时无法播放，请稍后重试',
          });
        }
        return;
      }
      if (token !== this.token) return;
    }
    if (!uri) {
      const s = this.snap;
      if (s) this.setSnap({ ...s, phase: 'error', error: '这一集暂时没有可播放的音频' });
      return;
    }

    await this.ensureAudioMode();
    if (token !== this.token) return;

    const player = this.ensurePlayer();
    try {
      player.replace({ uri });
      player.play();
    } catch (e) {
      const s = this.snap;
      if (s) {
        this.setSnap({
          ...s,
          phase: 'error',
          error: e instanceof Error ? e.message : '这一集暂时无法播放，请稍后重试',
        });
      }
      return;
    }
    const s = this.snap;
    if (s) this.setSnap({ ...s, offline: !!local });
    this.activateLockScreen(player, item);
  }
}

export const onlineAudioSession = new OnlineAudioSession();



