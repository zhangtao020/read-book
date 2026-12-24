export type CoverPalette = { bg: string; fg: string };

export type Book = {
  id: string;
  title: string;
  author: string;
  year: string;
  lang: string;
  ext: string;
  size: string;
  pages?: number | string;
  pub?: string;
  blurb?: string;
  cv: CoverPalette;
  /** 0–100，仅书架上的书有 */
  progress?: number;
  /** 当前章节标题，用于「继续阅读」 */
  at?: string;
  /** 来源：内置演示 / 本机导入 / zlib 搜索结果 */
  source?: 'demo' | 'local' | 'zlib';
  /** 本地导入书籍的正文字数 */
  chars?: number;
  /** 最近一次阅读进度更新时间（毫秒），用于多端同步冲突合并 */
  progressAt?: number;
};

/** 文件夹密码锁：只保存加盐哈希，不保存明文密码 */
export type FolderLock = {
  salt: string;
  hash: string;
};

/** 书架文件夹：只保存书籍 id 引用，书籍本体仍在书架上 */
export type Folder = {
  id: string;
  name: string;
  bookIds: string[];
  createdAt: number;
  /** 设置后打开文件夹需先输入密码 */
  lock?: FolderLock;
};

export type SyncStatus = 'idle' | 'syncing' | 'synced' | 'offline' | 'error';

export type Chapter = {
  t: string;
  meta: string;
  ps: string[];
};

export type TabKey = 'shelf' | 'listen' | 'search' | 'me';

/** 阅读主题：原纸 / 米黄 / 护眼豆沙绿 / （深夜、墨水屏为全局 displayMode，night 仅作全局深夜模式的阅读纸色） */
export type ReaderThemeKey = 'paper' | 'sepia' | 'eye' | 'ink' | 'night';

/** 翻页方式：滑动 / 覆盖 / 淡入 / 无动画 / 上下滚动 */
export type TurnMode = 'slide' | 'curl' | 'cover' | 'fade' | 'none' | 'scroll';

/** 书架首页样式：按本地日期自动轮换 / 手动固定经典版 / 手动固定编辑式新版 */
export type ShelfStyle = 'auto' | 'classic' | 'editorial';

/** 全局显示模式：日间 / 深夜（暖夜低对比）/ 墨水屏（灰阶电纸） */
export type DisplayMode = 'day' | 'night' | 'ink';

export type ReaderPrefs = {
  fontSize: number;
  /** 行间距倍数：行高 = 字号 × lineSpacing（1.4–2.8，默认 1.6） */
  lineSpacing: number;
  /** 阅读主题（原纸 / 米黄 / 护眼绿；深夜与墨水屏由全局 displayMode 决定） */
  theme: ReaderThemeKey;
  /** 全局显示模式：日间 / 深夜 / 墨水屏（整个应用生效） */
  displayMode: DisplayMode;
  /** 旧字段：等价于 displayMode === 'ink'，保留用于兼容旧数据与旧调用 */
  inkMode: boolean;
  /** 章节翻页过渡方式，默认滑动 */
  turn: TurnMode;
  /** 听书音色（Edge 神经语音 id） */
  voice: string;
  /** 听书语速倍率：0.5–2.0×（步进 0.05×，听书面板滑杆），1 为原速 */
  ttsRate: number;
  /** 书架首页样式：默认 auto 按日期奇偶轮换，可在「我的」手动固定 */
  shelfStyle: ShelfStyle;
};

export type BridgeState = {
  base: string;
  ok: boolean;
  checking: boolean;
  msg: string;
  version: string;
  loggedIn: boolean | null;
};