/**
 * 听书（TTS）共享常量与分句工具：纯 JS，无平台依赖。
 * 双引擎：
 *  - edge：微软 Edge 神经网络语音（免费、无需 key），音色 id 与桥接 TTS_VOICES 一致；
 *  - xfyun：讯飞超拟人合成（真人级读书感，按字符计费），音色 id 为控制台 /services/uts 的 vcn，
 *    桥接 /api/voices 会返回实际可用列表（含用户在控制台添加的发音人），App 打开听书面板时拉取合并。
 */

export type TtsEngine = 'edge' | 'xfyun';

export type TtsVoice = {
  id: string;
  name: string;
  desc: string;
  gender: '女' | '男';
  engine: TtsEngine;
};

export const ENGINE_LABEL: Record<TtsEngine, string> = {
  edge: 'Edge 神经语音',
  xfyun: '讯飞超拟人',
};

export const EDGE_VOICES: TtsVoice[] = [
  { id: 'zh-CN-XiaoxiaoNeural', name: '晓晓', desc: '温润女声', gender: '女', engine: 'edge' },
  { id: 'zh-CN-XiaoyiNeural', name: '晓伊', desc: '清亮女声', gender: '女', engine: 'edge' },
  { id: 'zh-CN-YunjianNeural', name: '云健', desc: '沉稳男声', gender: '男', engine: 'edge' },
];

/** 与桥接 .xfyun.json 的 voices 保持一致（账号已开通的超拟人音色）；桥接可用时以 /api/voices 返回为准 */
export const XFYUN_VOICES: TtsVoice[] = [
  { id: 'x6_lingxiaoxuan_pro', name: '聆小璇', desc: '超拟人女声', gender: '女', engine: 'xfyun' },
  { id: 'x6_lingfeiyi_pro', name: '聆飞逸', desc: '超拟人男声', gender: '男', engine: 'xfyun' },
  { id: 'x5_lingyuzhao_flow', name: '聆玉昭', desc: '超拟人女声', gender: '女', engine: 'xfyun' },
  { id: 'x6_lingxiaoyue_pro', name: '聆小玥', desc: '超拟人女声', gender: '女', engine: 'xfyun' },
  { id: 'x6_lingyuyan_pro', name: '聆玉言', desc: '超拟人女声', gender: '女', engine: 'xfyun' },
  { id: 'x6_wennuancixingnansheng_mini', name: '温暖磁性男声', desc: '超拟人男声', gender: '男', engine: 'xfyun' },
];

export const TTS_VOICES: TtsVoice[] = [...EDGE_VOICES, ...XFYUN_VOICES];

export const DEFAULT_VOICE = EDGE_VOICES[0].id;
/** 语速倍率（听书面板滑杆）：0.5× – 2.0×，步进 0.05×，1× 为原速；Edge 走 rate ±%，讯飞换算成 speed 0–100 */
export const TTS_RATE_MIN = 0.5;
export const TTS_RATE_MAX = 2;
export const TTS_RATE_STEP = 0.05;
export const TTS_RATE_DEFAULT = 1;

export function voiceEngine(id: string): TtsEngine {
  return TTS_VOICES.find((v) => v.id === id)?.engine ?? (id.startsWith('x4_') || id.startsWith('x5_') || id.startsWith('x6_') ? 'xfyun' : 'edge');
}

export function normalizeVoice(id: unknown): string {
  if (typeof id === 'string' && id) {
    if (TTS_VOICES.some((v) => v.id === id)) return id;
    // 讯飞控制台添加的超拟人 vcn（运行时以桥接 /api/voices 为准，这里先放行持久化）
    if (/^x[4-6]_[a-z0-9_]+$/i.test(id)) return id;
  }
  return DEFAULT_VOICE;
}

/** 把任意数值吸附到滑杆范围与步进上（0.5–2.0，步进 0.05，保留两位小数） */
export function snapRate(r: number): number {
  const n = Math.min(TTS_RATE_MAX, Math.max(TTS_RATE_MIN, r));
  const snapped = Math.round((n - TTS_RATE_MIN) / TTS_RATE_STEP) * TTS_RATE_STEP + TTS_RATE_MIN;
  return Math.round(snapped * 100) / 100;
}

export function normalizeRate(r: unknown): number {
  const n = Number(r);
  return Number.isFinite(n) && n > 0 ? snapRate(n) : TTS_RATE_DEFAULT;
}

export function voiceName(id: string): string {
  return TTS_VOICES.find((v) => v.id === id)?.name ?? TTS_VOICES[0].name;
}

export function voiceDesc(id: string): string {
  return TTS_VOICES.find((v) => v.id === id)?.desc ?? TTS_VOICES[0].desc;
}

/** 语速读数：至少一位小数（1.0× / 1.1× / 1.25× / 2.0×），滑杆上等宽对齐不跳动 */
export function rateLabel(r: number): string {
  const v = snapRate(r);
  const one = Math.round(v * 10) / 10;
  return `${Math.abs(v - one) < 1e-6 ? one.toFixed(1) : v.toFixed(2)}×`;
}

/** 语速倍率 → Edge TTS 的 rate 参数（'+25%' / '-20%' / '+0%'）；桥接会再换算成讯飞 speed */
export function edgeRate(rate: number): string {
  const pct = Math.round((rate - 1) * 100);
  return `${pct >= 0 ? '+' : ''}${pct}%`;
}

/**
 * 朗读单位：按句切分（每句可独立合成）
 * p = 章节段落索引；s/e = 该句在「归一化段落文本」中的起止字符偏移（用于正文朗读高亮）
 */
export type TtsChunk = { p: number; text: string; s: number; e: number };

const CHUNK_MAX = 110;

export type ChunkPart = { text: string; s: number; e: number };

function hardSplit(s: string, max: number, base = 0): ChunkPart[] {
  const out: ChunkPart[] = [];
  if (!s) return out;
  if (s.length <= max) {
    const text = s.trim();
    if (!text) return out;
    const lead = s.length - s.trimStart().length;
    return [{ text, s: base + lead, e: base + lead + text.length }];
  }
  let rest = s;
  let offset = 0;
  while (rest.length > max) {
    let cut = max;
    for (let k = max; k >= Math.floor(max * 0.5); k--) {
      if ('，,、：:'.includes(rest[k - 1])) {
        cut = k;
        break;
      }
    }
    const raw = rest.slice(0, cut);
    const text = raw.trim();
    if (text) {
      const lead = raw.length - raw.trimStart().length;
      out.push({ text, s: base + offset + lead, e: base + offset + lead + text.length });
    }
    const after = rest.slice(cut);
    const next = after.replace(/^\s+/, '');
    offset += cut + (after.length - next.length);
    rest = next;
  }
  const tail = rest.trim();
  if (tail) {
    const lead = rest.length - rest.trimStart().length;
    out.push({ text: tail, s: base + offset + lead, e: base + offset + lead + tail.length });
  }
  return out;
}

/** 把章节段落切成句子队列：短句合成更快、起播更快，且能精确高亮当前句子 */
export function splitChunks(paragraphs: string[]): TtsChunk[] {
  const out: TtsChunk[] = [];
  paragraphs.forEach((raw, p) => {
    // 与 paginate.ts 的行折分保持同一套空白归一化规则，保证 s/e 偏移与正文行对得上
    const text = (raw || '').replace(/\s+/g, ' ').trim();
    if (!text) return;
    const re = /[^。！？!?…；;.]+[。！？!?…；;.]*[”’」』"')）]*/g;
    let m: RegExpExecArray | null;
    let any = false;
    while ((m = re.exec(text))) {
      const rawPiece = m[0];
      const s = rawPiece.trim();
      if (!s) continue;
      any = true;
      const lead = rawPiece.length - rawPiece.trimStart().length;
      for (const part of hardSplit(s, CHUNK_MAX, m.index + lead)) out.push({ p, ...part });
    }
    if (!any) for (const part of hardSplit(text, CHUNK_MAX, 0)) out.push({ p, ...part });
  });
  return out;
}
