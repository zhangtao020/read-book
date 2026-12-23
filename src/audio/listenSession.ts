/**
 * 原生听书全局会话：
 * - 播放器不跟随 ReaderScreen 卸载而销毁，离开阅读页 / 切到后台仍可继续朗读；
 * - 读完当前章自动续下一章，并把进度写回书架；
 * - 供阅读器面板与书架迷你播放条订阅同一份状态（不用 Context，避免跨页面重挂丢失）。
 */
import { ListenEngine, type ListenHandlers, type ListenPhase } from './listen';
import { splitChunks, type TtsChunk } from './voices';
import type { Chapter } from '../types';

export type ListenHighlight = {
  chapterIndex: number;
  p: number;
  s: number;
  e: number;
};

export type ListenSnapshot = {
  bookId: string;
  bookTitle: string;
  chapterIndex: number;
  chapterCount: number;
  chapterTitle: string;
  phase: ListenPhase;
  /** 0-based，当前句下标；展示时 +1 */
  chunkIndex: number;
  chunkTotal: number;
  highlight: ListenHighlight | null;
  fallback: boolean;
  voice: string;
  rate: number;
};

export type ListenStartPoint = {
  /** 章节内段落下标（与 splitChunks / 分页 metas 一致） */
  p: number;
  /** 归一化段落文本中的字符偏移，从该字开始读 */
  s: number;
};

export type ListenStartArgs = {
  bookId: string;
  bookTitle: string;
  chapters: Chapter[];
  chapterIndex: number;
  /** 起始位置：当前页第一行或选中文字；不传则从章节开头开始 */
  startAt?: ListenStartPoint | null;
  voice: string;
  rate: number;
  base: string;
  onProgress?: (bookId: string, progress: number, at?: string) => void;
  onNotice?: (msg: string) => void;
};

type Listener = () => void;

function estimateProgress(chapterIndex: number, chunkIndex: number, chunkTotal: number, chapterCount: number): number {
  const chapters = Math.max(1, chapterCount);
  const within = chunkTotal > 0 ? Math.max(0, Math.min(1, (chunkIndex + 1) / chunkTotal)) : 0;
  return Math.max(0, Math.min(100, Math.round(((chapterIndex + within) / chapters) * 100)));
}

class ListenSession {
  private engine: ListenEngine | null = null;
  private listeners = new Set<Listener>();
  private snapshot: ListenSnapshot | null = null;
  private args: ListenStartArgs | null = null;
  private chunks: TtsChunk[] = [];
  private chapterIndex = 0;

  subscribe = (listener: Listener): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = (): ListenSnapshot | null => this.snapshot;

  private emit() {
    for (const l of this.listeners) l();
  }

  private setSnapshot(next: ListenSnapshot | null) {
    this.snapshot = next;
    this.emit();
  }

  private getEngine(): ListenEngine {
    if (!this.engine) this.engine = new ListenEngine();
    return this.engine;
  }

  private handlers: ListenHandlers = {
    onPhase: (phase) => {
      if (!this.snapshot) return;
      if (this.snapshot.phase !== phase) this.setSnapshot({ ...this.snapshot, phase });
    },
    onChunk: (index, chunk, total) => {
      const args = this.args;
      if (!args || !this.snapshot) return;
      const chapter = args.chapters[this.chapterIndex];
      const chapterTitle = chapter?.t || this.snapshot.chapterTitle;
      this.setSnapshot({
        ...this.snapshot,
        chapterIndex: this.chapterIndex,
        chapterTitle,
        chunkIndex: index,
        chunkTotal: total,
        highlight: { chapterIndex: this.chapterIndex, p: chunk.p, s: chunk.s, e: chunk.e },
      });
      const pct = estimateProgress(this.chapterIndex, index, total, args.chapters.length);
      args.onProgress?.(args.bookId, pct, chapter?.t);
    },
    onFallback: () => {
      if (!this.snapshot) return;
      if (!this.snapshot.fallback) this.setSnapshot({ ...this.snapshot, fallback: true });
      const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
      this.args?.onNotice?.(
        offline ? '离线且未缓存当前音色语音，已切换系统朗读' : '神经语音不可用，已切换系统朗读'
      );
    },
    onError: (msg) => {
      if (!this.snapshot) return;
      this.setSnapshot({ ...this.snapshot, phase: 'error', highlight: null });
      this.args?.onNotice?.(msg);
    },
    onFinish: () => this.handleChapterFinish(),
  };

  private finishBook() {
    const args = this.args;
    if (!args) return;
    const last = args.chapters[args.chapters.length - 1];
    if (this.snapshot) {
      this.setSnapshot({
        ...this.snapshot,
        phase: 'idle',
        chunkIndex: Math.max(0, this.snapshot.chunkTotal - 1),
        highlight: null,
      });
    }
    args.onProgress?.(args.bookId, 100, last?.t);
    args.onNotice?.('已朗读到全书末尾');
  }

  private startChapter(from: number, startAt?: ListenStartPoint | null) {
    const args = this.args;
    if (!args) return;
    let idx = Math.max(0, Math.min(from, Math.max(0, args.chapters.length - 1)));
    while (idx < args.chapters.length) {
      const chapter = args.chapters[idx];
      const chunks = chapter ? splitChunks(chapter.ps) : [];
      if (chunks.length) {
        // 从当前页第一行 / 选中文字开始：定位到对应句子，并把首句前半段裁掉
        let startIndex = 0;
        if (startAt && idx === from) {
          const at = startAt;
          let found = chunks.findIndex((c) => c.p === at.p && c.e > at.s);
          if (found < 0) found = chunks.findIndex((c) => c.p > at.p);
          if (found >= 0) {
            startIndex = found;
            const c = chunks[found];
            if (c.p === at.p && at.s > c.s && at.s < c.e) {
              const raw = c.text.slice(at.s - c.s);
              const trimmed = raw.trimStart();
              if (trimmed) {
                const removed = at.s - c.s + (raw.length - trimmed.length);
                chunks[found] = { ...c, text: trimmed, s: c.s + removed };
              }
            }
          }
        }
        this.chapterIndex = idx;
        this.chunks = chunks;
        const chapterTitle = chapter.t || `第 ${idx + 1} 章`;
        this.setSnapshot({
          bookId: args.bookId,
          bookTitle: args.bookTitle,
          chapterIndex: idx,
          chapterCount: args.chapters.length,
          chapterTitle,
          phase: 'loading',
          chunkIndex: startIndex,
          chunkTotal: chunks.length,
          highlight: null,
          fallback: false,
          voice: args.voice,
          rate: args.rate,
        });
        this.getEngine().start(
          chunks,
          this.handlers,
          {
            base: args.base,
            voice: args.voice,
            rate: args.rate,
            bookTitle: args.bookTitle,
            chapterTitle,
          },
          startIndex
        );
        return;
      }
      idx += 1;
      startAt = null;
    }
    this.finishBook();
  }

  private handleChapterFinish() {
    const args = this.args;
    if (!args) return;
    const next = this.chapterIndex + 1;
    if (next < args.chapters.length) {
      this.startChapter(next);
      return;
    }
    this.finishBook();
  }

  start(args: ListenStartArgs): void {
    this.args = { ...args, chapters: args.chapters.slice() };
    this.startChapter(args.chapterIndex, args.startAt ?? null);
  }

  toggle(): boolean {
    return this.engine?.toggle() ?? false;
  }

  setOptions(patch: Partial<Pick<ListenStartArgs, 'voice' | 'rate' | 'base'>>): void {
    const args = this.args;
    if (!args) return;
    this.args = { ...args, ...patch };
    if (this.snapshot) {
      const voice = this.args.voice;
      const rate = this.args.rate;
      if (this.snapshot.voice !== voice || this.snapshot.rate !== rate) {
        this.setSnapshot({ ...this.snapshot, voice, rate, fallback: false });
      }
    }
    this.engine?.setOptions(patch);
  }

  stop(): void {
    this.args = null;
    this.chunks = [];
    try {
      this.engine?.stop();
    } catch {
      // 忽略
    }
    if (this.snapshot) this.setSnapshot(null);
  }

  isActive(bookId?: string): boolean {
    const s = this.snapshot;
    if (!s) return false;
    if (bookId && s.bookId !== bookId) return false;
    return s.phase === 'loading' || s.phase === 'playing' || s.phase === 'paused';
  }
}

export const listenSession = new ListenSession();