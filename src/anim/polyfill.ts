/**
 * 全局兼容补丁：必须在任何第三方库之前执行（在 index.ts 第一行 import 本文件）。
 * shifty 的浏览器 UMD 包在加载时会把 `self` 当全局对象传入工厂函数；
 * React Native（Hermes）没有 `self`，补一个指向 globalThis 的别名即可让同一份纯 JS 库在原生端工作。
 */
const g = globalThis as { self?: unknown };
if (typeof g.self === 'undefined') {
  g.self = globalThis;
}