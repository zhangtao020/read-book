import { useSyncExternalStore } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';

/**
 * 阅读笔记：长按 / 拖选正文摘录 + 写下想法，按书保存到本机（AsyncStorage）。
 * 独立成轻量 store（useSyncExternalStore 订阅），不牵动全局书架状态。
 */
export type ReaderNote = {
  id: string;
  bookId: string;
  chapterIndex: number;
  chapterTitle: string;
  /** 选中的原文摘录 */
  quote: string;
  /** 用户写的笔记内容 */
  text: string;
  createdAt: number;
};

const STORAGE_KEY = 'cangjuan.notes.v1';

let notes: ReaderNote[] = [];
let loaded = false;
let loadPromise: Promise<void> | null = null;
const listeners = new Set<() => void>();

function emit(): void {
  listeners.forEach((fn) => {
    try {
      fn();
    } catch {
      // 忽略单个订阅者异常
    }
  });
}

function isNote(v: unknown): v is ReaderNote {
  if (!v || typeof v !== 'object') return false;
  const n = v as Partial<ReaderNote>;
  return (
    typeof n.id === 'string' &&
    typeof n.bookId === 'string' &&
    typeof n.quote === 'string' &&
    typeof n.text === 'string' &&
    typeof n.createdAt === 'number'
  );
}

export function ensureNotesLoaded(): Promise<void> {
  if (loaded) return Promise.resolve();
  if (!loadPromise) {
    loadPromise = AsyncStorage.getItem(STORAGE_KEY)
      .then((raw) => {
        if (raw) {
          try {
            const data = JSON.parse(raw);
            if (Array.isArray(data)) notes = data.filter(isNote);
          } catch {
            // 损坏数据忽略
          }
        }
      })
      .catch(() => {})
      .then(() => {
        loaded = true;
        emit();
      });
  }
  return loadPromise;
}

void ensureNotesLoaded();

export function subscribeNotes(cb: () => void): () => void {
  listeners.add(cb);
  void ensureNotesLoaded();
  return () => {
    listeners.delete(cb);
  };
}

export function getNotesSnapshot(): ReaderNote[] {
  return notes;
}

function persist(): void {
  AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(notes)).catch(() => {});
}

export function addReaderNote(input: Omit<ReaderNote, 'id' | 'createdAt'>): ReaderNote {
  const note: ReaderNote = {
    ...input,
    id: `n${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    createdAt: Date.now(),
  };
  notes = [note, ...notes];
  persist();
  emit();
  return note;
}

export function deleteReaderNote(id: string): void {
  notes = notes.filter((n) => n.id !== id);
  persist();
  emit();
}

export function useAllReaderNotes(): ReaderNote[] {
  return useSyncExternalStore(subscribeNotes, getNotesSnapshot, getNotesSnapshot);
}

export function formatNoteTime(ts: number): string {
  try {
    const d = new Date(ts);
    const now = new Date();
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    if (d.toDateString() === now.toDateString()) return `今天 ${hh}:${mm}`;
    if (d.getFullYear() === now.getFullYear()) return `${d.getMonth() + 1}月${d.getDate()}日 ${hh}:${mm}`;
    return `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()} ${hh}:${mm}`;
  } catch {
    return '';
  }
}