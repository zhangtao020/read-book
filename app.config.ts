import type { ConfigContext, ExpoConfig } from 'expo/config';

/**
 * 热更新（EAS Update）：
 * - 默认使用 EAS Update，先执行一次 `eas init` 把 projectId 写进 extra.eas.projectId
 * - 自建更新服务时，用环境变量 EXPO_UPDATES_URL 覆盖地址：
 *     EXPO_UPDATES_URL=https://updates.example.com/api/updates npm run android
 * - runtimeVersion 采用 appVersion 策略：发版时用 version + android.versionCode / ios.buildNumber 做兼容边界
 *   只改 JS/资源可用 `eas update` 热更新；改了原生依赖或权限，需要重新出包
 */
const updatesUrl = process.env.EXPO_UPDATES_URL ?? 'https://u.expo.dev/00000000-0000-0000-0000-000000000000';

export default ({ config }: ConfigContext): ExpoConfig => ({
  ...config,
  name: '藏卷',
  slug: 'cangjuan-reader',
  version: '0.9.30',
  orientation: 'portrait',
  icon: './assets/icon.png',
  scheme: 'cangjuan',
  userInterfaceStyle: 'light',
  ios: {
    supportsTablet: true,
    bundleIdentifier: 'com.cangjuan.reader',
    // 让「文件」App 能看到藏卷的 Documents 目录，配合「打开所在目录」跳转到 cangjuan-books
    infoPlist: {
      UIFileSharingEnabled: true,
      LSSupportsOpeningDocumentsInPlace: true,
    },
  },
  android: {
    package: 'com.cangjuan.reader',
    adaptiveIcon: {
      backgroundColor: '#F7F6F0',
      foregroundImage: './assets/android-icon-foreground.png',
      backgroundImage: './assets/android-icon-background.png',
      monochromeImage: './assets/android-icon-monochrome.png',
    },
    predictiveBackGestureEnabled: false,
  },
  web: {
    favicon: './assets/favicon.png',
    bundler: 'metro',
    name: '藏卷',
    shortName: '藏卷',
    lang: 'zh-CN',
    description: '藏卷读书 · 个人书架、EPUB/TXT/PDF/MOBI/AZW3/FB2/DJVU/RTF 阅读与 zlib 书源',
    themeColor: '#F4F2ED',
    backgroundColor: '#F4F2ED',
    display: 'standalone',
    orientation: 'portrait',
  },
  plugins: [
    'expo-updates',
    // 只读播放：关闭录音权限；开启后台播放服务（锁屏/切后台听书继续）
    ['expo-audio', { recordAudioAndroid: false, microphonePermission: false, enableBackgroundPlayback: true }],
    './plugins/withCleartext',
  ],
  runtimeVersion: { policy: 'appVersion' },
  updates: {
    url: updatesUrl,
    enabled: true,
    checkAutomatically: 'ON_LOAD',
    fallbackToCacheTimeout: 3000,
  },
});