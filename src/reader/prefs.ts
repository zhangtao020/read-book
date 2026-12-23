/** 阅读偏好里字号与行间距的取值范围（阅读器字号浮层与「我的 → 阅读偏好」共用） */
export const FONT_SIZE_MIN = 15;
export const FONT_SIZE_MAX = 24;

/** 行间距：行高 = 字号 × lineSpacing（默认 1.6；旧版 2.0 默认值会在加载时自动迁移） */
export const LINE_SPACING_MIN = 1.4;
export const LINE_SPACING_MAX = 2.8;
export const LINE_SPACING_STEP = 0.1;
export const LINE_SPACING_DEFAULT = 1.6;

export function clampLineSpacing(n: number): number {
  const raw = Number.isFinite(n) ? n : LINE_SPACING_DEFAULT;
  const rounded = Math.round(raw * 10) / 10;
  return Math.max(LINE_SPACING_MIN, Math.min(LINE_SPACING_MAX, rounded));
}

export function clampFontSize(n: number): number {
  const raw = Number.isFinite(n) ? n : 18;
  return Math.max(FONT_SIZE_MIN, Math.min(FONT_SIZE_MAX, Math.round(raw)));
}