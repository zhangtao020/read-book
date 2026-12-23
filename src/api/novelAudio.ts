/**
 * 小说合成音频接口（BookVoiceServer）：
 *   GET /api/novels?page=&page_size=&q=            小说列表 / 搜索（按 updated_at 倒序）
 *   GET /api/novels/{id}/chapters?page=&page_size= 章节列表（含 audio_url 直链）
 * 读取接口无需鉴权；audio_url 是完整绝对地址，可直接交给播放器，也支持 Range 拖动。
 * 接口说明见服务端 BookVoiceServer API 文档（列表、章节、audio_url 直链、Range 拖动）。
 */

/**
 * 在线有声书服务地址：公开仓库不内置私有域名，构建时由环境变量 EXPO_PUBLIC_NOVEL_AUDIO_BASE 注入
 * （GitHub Actions 中取自仓库 Secret `NOVEL_AUDIO_BASE_URL`）；未配置时在线听书不可用，不影响本地阅读。
 */
export const NOVEL_AUDIO_BASE = (process.env.EXPO_PUBLIC_NOVEL_AUDIO_BASE || '').trim().replace(/\/+$/, '');

export type NovelAudioNovel = {
  id: number;
  title: string;
  author: string;
  description: string;
  chapter_count: number;
  created_at: string;
  updated_at: string;
};

export type NovelAudioChapter = {
  id: number;
  novel_id: number;
  chapter_no: number;
  title: string;
  filename: string;
  size_bytes: number;
  /** 解析失败时可能为 null，UI 需隐藏时长或等播放器回填 */
  duration_sec: number | null;
  /** 音频直链（完整绝对地址），播放和下载都用它 */
  audio_url: string;
  created_at: string;
  updated_at: string;
};

type Pagination = {
  page: number;
  page_size: number;
  total: number;
  total_pages: number;
  has_next: boolean;
  has_prev: boolean;
};

type Envelope<T> = {
  ok?: boolean;
  error?: string;
  data?: T;
  pagination?: Pagination;
  novel?: NovelAudioNovel;
};

type JsonResult<T> = { ok: boolean; json?: Envelope<T>; error?: string };

const TIMEOUT_MS = 12000;
/** 分页循环上限，避免服务端 has_next 异常时死循环 */
const MAX_PAGES = 30;

async function requestJson<T>(url: string): Promise<JsonResult<T>> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, { headers: { Accept: 'application/json' }, signal: ctl.signal });
    const text = await res.text();
    let json: Envelope<T>;
    try {
      json = JSON.parse(text) as Envelope<T>;
    } catch {
      return { ok: false, error: `音频服务返回了非 JSON 内容（${res.status}）` };
    }
    if (!res.ok || json?.ok === false) {
      return { ok: false, error: json?.error || `音频服务请求失败（${res.status}）` };
    }
    return { ok: true, json };
  } catch (e) {
    const name = (e as { name?: string } | null)?.name;
    if (name === 'AbortError') return { ok: false, error: '音频服务请求超时，请检查网络后重试' };
    return { ok: false, error: '网络不可用，暂时无法连接在线音频服务' };
  } finally {
    clearTimeout(timer);
  }
}

/* ------------------------------------------------------------------ */
/* 小说列表缓存（列表建议缓存，勿高频轮询）                              */
/* ------------------------------------------------------------------ */

const NOVELS_TTL_MS = 2 * 60 * 1000;
let novelsCache: { at: number; list: NovelAudioNovel[] } | null = null;

/**
 * 拉取在线音频服务里的小说列表。
 * - 传 q 时走服务端模糊搜索（不写缓存）；
 * - 不传 q 时从 page=1 循环拉到 has_next=false，结果缓存 2 分钟。
 * 失败时抛出带中文说明的 Error，由调用方决定重试/提示。
 */
export async function fetchNovelList(q?: string, force = false): Promise<NovelAudioNovel[]> {
  const keyword = (q || '').trim();
  if (!keyword && !force && novelsCache && Date.now() - novelsCache.at < NOVELS_TTL_MS) {
    return novelsCache.list;
  }
  const out: NovelAudioNovel[] = [];
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const params = new URLSearchParams({ page: String(page), page_size: '200' });
    if (keyword) params.set('q', keyword);
    const res = await requestJson<NovelAudioNovel[]>(`${NOVEL_AUDIO_BASE}/api/novels?${params.toString()}`);
    if (!res.ok || !res.json) throw new Error(res.error || '小说列表获取失败');
    if (!Array.isArray(res.json.data)) throw new Error('小说列表格式不正确');
    out.push(...res.json.data);
    if (!res.json.pagination?.has_next) break;
  }
  if (!keyword) novelsCache = { at: Date.now(), list: out };
  return out;
}

/* ------------------------------------------------------------------ */
/* 章节列表（核心接口）                                                  */
/* ------------------------------------------------------------------ */

export type NovelChaptersResult = {
  ok: boolean;
  novel?: NovelAudioNovel;
  chapters: NovelAudioChapter[];
  error?: string;
};

/** 拉取某本小说的全部章节音频（从 page=1 循环到 has_next=false，保持接口返回顺序） */
export async function fetchNovelChapters(novelId: number): Promise<NovelChaptersResult> {
  const chapters: NovelAudioChapter[] = [];
  let novel: NovelAudioNovel | undefined;
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const res = await requestJson<NovelAudioChapter[]>(
      `${NOVEL_AUDIO_BASE}/api/novels/${novelId}/chapters?page=${page}&page_size=100&order=asc`
    );
    if (!res.ok || !res.json) return { ok: false, chapters, error: res.error };
    if (!Array.isArray(res.json.data)) return { ok: false, chapters, error: '章节列表格式不正确' };
    if (!novel && res.json.novel) novel = res.json.novel;
    chapters.push(...res.json.data);
    if (!res.json.pagination?.has_next) break;
  }
  return { ok: true, novel, chapters };
}

/* ------------------------------------------------------------------ */
/* 书名匹配：本地书籍 ↔ 在线小说                                         */
/* ------------------------------------------------------------------ */

/**
 * 去掉括号里的版本补充信息，如「（书旗全本590章）」「【精校版】」
 * 注意不处理《》——有些书名整体被书名号包住。
 */
function stripBrackets(s: string): string {
  return s.replace(/[（(【\[〔][^）)】\]〕]*[）)】\]〕]/g, ' ');
}

/**
 * 去掉末尾的版本标签，如「-精选」「-精选版」「_全本」「-完结」「-精校版」。
 * 不剥离「加料版 / 重写版」等区分不同书稿的标记，避免把改写版误配到原著音频。
 */
function stripTrailingTags(raw: string): string {
  let out = raw.trim();
  for (let i = 0; i < 4; i += 1) {
    const next = out
      .replace(/[\s\-_—–·|｜]+(?:精选|精校|精修|校对|完结|全本|全集|试听|有声|版|本)+$/u, '')
      .trim();
    if (next === out) break;
    out = next;
  }
  return out;
}

/** 书名 → 归一化匹配键：去扩展名、括号补充、版本标签、标点与空白，转小写 */
export function normalizeTitleKey(raw: string): string {
  let s = String(raw || '').trim().toLowerCase();
  s = s.replace(/\.(txt|epub|mobi|azw3|pdf|fb2|djvu|rtf)$/i, '');
  s = stripBrackets(s);
  s = stripTrailingTags(s);
  s = s.replace(/[\s\u3000《》「」『』"'“”‘’，。、：:；;！!？?·•\-_—–~～|｜/\\.,()（）\[\]【】]/g, '');
  return s;
}

/**
 * 按书名把本地书籍匹配到在线小说：
 * 1. 归一化后完全相同（最高优先级）
 * 2. 互为前缀
 * 3. 互为包含（短串至少 4 字且占长串一半以上，避免「曹贼系统」误配长篇书名）
 */
export function matchNovelByTitle(list: NovelAudioNovel[], bookTitle: string): NovelAudioNovel | null {
  const target = normalizeTitleKey(bookTitle);
  if (!target) return null;
  let best: NovelAudioNovel | null = null;
  let bestScore = 0;
  for (const novel of list) {
    const key = normalizeTitleKey(novel.title);
    if (!key) continue;
    const short = Math.min(key.length, target.length);
    const long = Math.max(key.length, target.length);
    let score = 0;
    if (key === target) {
      score = 1000;
    } else if (key.startsWith(target) || target.startsWith(key)) {
      score = 800 + short / long;
    } else if (key.includes(target) || target.includes(key)) {
      if (short >= 4 && short / long >= 0.5) score = 600 + short / long;
    }
    if (score > bestScore) {
      best = novel;
      bestScore = score;
    }
  }
  return best;
}