// 允许 Android release 包访问局域网明文 HTTP 桥接（听书神经语音 http://<电脑IP>:7788）
const { withAndroidManifest } = require('@expo/config-plugins');

module.exports = function withCleartext(config) {
  return withAndroidManifest(config, (c) => {
    const app = c.modResults?.manifest?.application?.[0];
    if (app) app.$['android:usesCleartextTraffic'] = 'true';
    return c;
  });
};
