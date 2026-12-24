/**
 * 原生端系统音频服务统一入口（iOS AVAudioSession / Android MediaSession）：
 * - setAudioModeAsync：静音键下播放、后台继续播、独占音频焦点（锁屏媒体控制需要 doNotMix）；
 * - setIsAudioActiveAsync(true)：显式激活系统音频会话，避免切后台后会话未激活被系统挂起；
 * - AppState 切到后台 / 回前台时再次确保会话处于激活态（配合 Info.plist UIBackgroundModes=audio）。
 */
import { AppState, Platform } from 'react-native';
import { setAudioModeAsync, setIsAudioActiveAsync } from 'expo-audio';

let configured = false;
let configuring: Promise<void> | null = null;
let keeperInstalled = false;

export async function ensureNativeAudioSession(): Promise<void> {
  if (Platform.OS === 'web') return;
  if (configured) {
    try {
      await setIsAudioActiveAsync(true);
    } catch {
      // 已激活或平台不支持时忽略
    }
    return;
  }
  if (configuring) return configuring;
  configuring = (async () => {
    try {
      await setAudioModeAsync({
        playsInSilentMode: true,
        shouldPlayInBackground: true,
        interruptionMode: 'doNotMix',
        allowsRecording: false,
        shouldRouteThroughEarpiece: false,
      });
      configured = true;
    } catch {
      // 配置失败仍尝试激活动作；下次播放会重试
    }
    try {
      await setIsAudioActiveAsync(true);
    } catch {
      // 忽略
    }
  })();
  try {
    await configuring;
  } finally {
    configuring = null;
  }
}

/** 播放开始时调用一次：监听前后台切换，在切后台时确保系统音频服务保持激活 */
export function installNativeAudioKeeper(): void {
  if (Platform.OS === 'web' || keeperInstalled) return;
  keeperInstalled = true;
  try {
    AppState.addEventListener('change', (state) => {
      if (state === 'background' || state === 'active') {
        void ensureNativeAudioSession();
      }
    });
  } catch {
    // 忽略
  }
}