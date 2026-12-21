import { Platform } from 'react-native';
import * as Updates from 'expo-updates';

export type UpdateCheck =
  | { status: 'ready'; message: string }
  | { status: 'latest'; message: string }
  | { status: 'unavailable'; message: string }
  | { status: 'error'; message: string };

/**
 * 热更新入口：expo-updates 在启动时自动检查（ON_LOAD），
 * 这里提供「我的 → 热更新」里的手动检查。
 */
export async function checkForUpdate(): Promise<UpdateCheck> {
  if (Platform.OS === 'web') {
    return { status: 'unavailable', message: 'Web 预览不走热更新，原生包生效' };
  }
  if (!Updates.isEnabled) {
    return { status: 'unavailable', message: '当前是开发模式，热更新未启用' };
  }
  try {
    const res = await Updates.checkForUpdateAsync();
    if (!res.isAvailable) return { status: 'latest', message: '已是最新版本' };
    const fetched = await Updates.fetchUpdateAsync();
    if (fetched.isNew) return { status: 'ready', message: '新版本已下载，重启后生效' };
    return { status: 'latest', message: '已是最新版本' };
  } catch (e) {
    return { status: 'error', message: e instanceof Error ? e.message : '检查更新失败' };
  }
}

export async function applyUpdate(): Promise<void> {
  if (Platform.OS === 'web' || !Updates.isEnabled) return;
  await Updates.reloadAsync();
}

export function updateEnv(): { enabled: boolean; channel: string; runtimeVersion: string; updateId: string | null } {
  if (Platform.OS === 'web') return { enabled: false, channel: '—', runtimeVersion: '—', updateId: null };
  return {
    enabled: Updates.isEnabled,
    channel: Updates.channel || '—',
    runtimeVersion: Updates.runtimeVersion || '—',
    updateId: Updates.updateId ?? null,
  };
}