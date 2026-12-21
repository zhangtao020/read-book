import { Platform } from 'react-native';

/** 是否以「添加到主屏幕」的独立应用形式运行 */
export function isStandalone(): boolean {
  if (Platform.OS !== 'web' || typeof window === 'undefined') return false;
  try {
    const nav = window.navigator as Navigator & { standalone?: boolean };
    return !!(
      window.matchMedia?.('(display-mode: standalone)').matches ||
      window.matchMedia?.('(display-mode: fullscreen)').matches ||
      nav.standalone === true
    );
  } catch {
    return false;
  }
}

export function isIOSWeb(): boolean {
  if (Platform.OS !== 'web' || typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  const iOS = /iPad|iPhone|iPod/.test(ua) || (ua.includes('Macintosh') && 'ontouchend' in document);
  return iOS && !(window as unknown as { MSStream?: unknown }).MSStream;
}

export function isFullscreen(): boolean {
  if (Platform.OS !== 'web' || typeof document === 'undefined') return false;
  const d = document as Document & { webkitFullscreenElement?: Element | null };
  return !!(d.fullscreenElement || d.webkitFullscreenElement);
}

/** 进入全屏（必须在用户点击等手势中调用）。iPhone Safari 不支持元素全屏，会返回明确提示 */
export async function enterFullscreen(): Promise<{ ok: boolean; message?: string }> {
  if (Platform.OS !== 'web' || typeof document === 'undefined') return { ok: true };
  if (isStandalone() || isFullscreen()) return { ok: true };
  if (isIOSWeb()) {
    return {
      ok: false,
      message: 'iPhone 浏览器不支持网页全屏：请点 Safari 底部「分享 → 添加到主屏幕」，之后从桌面图标打开就是全屏',
    };
  }
  const el = document.documentElement as HTMLElement & {
    webkitRequestFullscreen?: (opts?: unknown) => Promise<void> | void;
    mozRequestFullScreen?: () => Promise<void> | void;
    msRequestFullscreen?: () => Promise<void> | void;
  };
  const req = el.requestFullscreen || el.webkitRequestFullscreen || el.mozRequestFullScreen || el.msRequestFullscreen;
  if (!req) {
    return { ok: false, message: '当前浏览器不支持全屏，请把本页「添加到主屏幕」后从桌面图标打开' };
  }
  try {
    const ret = req.call(el, { navigationUI: 'hide' });
    if (ret && typeof (ret as Promise<void>).then === 'function') await ret;
    return { ok: true };
  } catch {
    return { ok: false, message: '全屏请求被浏览器拦截，请再点一次按钮' };
  }
}

export async function exitFullscreen(): Promise<void> {
  if (Platform.OS !== 'web' || typeof document === 'undefined') return;
  const d = document as Document & {
    webkitExitFullscreen?: () => Promise<void> | void;
    mozCancelFullScreen?: () => Promise<void> | void;
    msExitFullscreen?: () => Promise<void> | void;
  };
  if (!isFullscreen()) return;
  try {
    if (d.exitFullscreen) await d.exitFullscreen();
    else if (d.webkitExitFullscreen) await d.webkitExitFullscreen();
    else if (d.mozCancelFullScreen) await d.mozCancelFullScreen();
    else if (d.msExitFullscreen) await d.msExitFullscreen();
  } catch {
    // 忽略退出全屏失败
  }
}

/** 用于界面提示：当前环境是否还能靠按钮进入全屏 */
export function fullscreenHint(): string | null {
  if (Platform.OS !== 'web') return null;
  if (isStandalone()) return null;
  if (isIOSWeb()) return 'iPhone 请「分享 → 添加到主屏幕」，从图标打开即全屏';
  if (typeof document !== 'undefined' && !document.documentElement.requestFullscreen) {
    return '点「全屏」按钮，或添加到主屏幕后打开';
  }
  return '点「全屏」可隐藏浏览器地址栏';
}