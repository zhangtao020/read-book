// 必须第一行：给 shifty 的浏览器 UMD 包准备 self 别名（见 src/anim/polyfill.ts）
import './src/anim/polyfill';

import { registerRootComponent } from 'expo';
import { setupWebOffline } from './src/offline';

import App from './App';

// Web 端注册离线壳 Service Worker（原生端为空操作）
setupWebOffline();

// registerRootComponent calls AppRegistry.registerComponent('main', () => App);
// It also ensures that whether you load the app in Expo Go or in a native build,
// the environment is set up appropriately
registerRootComponent(App);