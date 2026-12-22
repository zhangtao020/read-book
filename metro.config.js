const { getDefaultConfig } = require('expo/metro-config');
const path = require('path');

const config = getDefaultConfig(__dirname);

/**
 * @lingo-reader/mobi-parser 的 node 入口依赖 node:fs / node:path，React Native 原生端无法解析；
 * 它同时带了不依赖文件系统的浏览器入口，这里统一把 mobi-parser 与 @lingo-reader/shared
 * 指向浏览器构建（纯 Uint8Array 解析，Web / Windows / Android / iOS 行为一致）。
 */
const BROWSER_OVERRIDES = {
  '@lingo-reader/mobi-parser': path.join(
    __dirname,
    'node_modules/@lingo-reader/mobi-parser/dist/index.browser.mjs'
  ),
  '@lingo-reader/shared': path.join(
    __dirname,
    'node_modules/@lingo-reader/shared/dist/index.browser.mjs'
  ),
};

const upstreamResolveRequest = config.resolver.resolveRequest;
config.resolver.resolveRequest = (context, moduleName, platform) => {
  if (Object.prototype.hasOwnProperty.call(BROWSER_OVERRIDES, moduleName)) {
    return { type: 'sourceFile', filePath: BROWSER_OVERRIDES[moduleName] };
  }
  if (upstreamResolveRequest) {
    return upstreamResolveRequest(context, moduleName, platform);
  }
  return context.resolveRequest(context, moduleName, platform);
};

module.exports = config;