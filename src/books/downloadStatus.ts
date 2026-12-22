import { formatBytes } from '../api/bridge';
import type { DownloadProgress } from './download';

/** 下载阶段文案：按钮和进度条下方共用 */
export function downloadStageText(p?: DownloadProgress | null): string {
  if (!p) return '下载中…';
  if (p.label) return p.label;
  if (p.stage === 'request') return '正在从书源获取文件…';
  if (p.stage === 'downloading') {
    if (p.percent !== undefined) return `正在下载 ${p.percent}%`;
    return p.loaded ? `已下载 ${formatBytes(p.loaded)}` : '正在下载…';
  }
  if (p.stage === 'parsing') return '正在解析正文…';
  if (p.stage === 'saving') return '正在保存到本机…';
  return '下载完成';
}

/** 进度条百分比 0-100；总大小未知的流式下载用已下载字节做视觉反馈 */
export function downloadPercent(p?: DownloadProgress | null): number {
  if (!p) return 0;
  if (p.percent !== undefined) return Math.max(0, Math.min(100, p.percent));
  if (p.stage === 'request') return 4;
  if (p.stage === 'downloading') return p.loaded ? 42 : 8;
  if (p.stage === 'parsing') return 92;
  if (p.stage === 'saving') return 98;
  if (p.stage === 'done') return 100;
  return 0;
}