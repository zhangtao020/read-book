# 藏卷读书

个人书架、多格式电子书阅读、听书与多端同步的跨端读书应用。同一套 React Native + Expo 代码可输出 **iOS / Android 原生包** 与 **Web / Windows 桌面版**。

## 功能

- **书架**：网格书格、文件夹（支持密码加锁与独立详情页）、阅读进度、自动配色的几何纹样书封，纸面 · 墨色 · 编辑式设计，支持全局墨水屏模式（中性灰墨屏色板 + 原生颗粒层）；书架首页提供「编辑式 / 经典」两套 UI，可在「我的」页手动切换。未下载的书籍标出「未下载」，点开后可直接下载到本机并进入阅读，下载后的正文先落地本机立即阅读，并在后台可靠同步到云端（上传队列可断点续传）。
- **离线阅读**：「我的」页提供离线阅读页面，逐本展示下载进度与存储位置；支持把单本书下载到电脑 / 手机，离线文件可迁移。
- **找书**：接入 zlib 书源检索与下载（由本机桥接服务或桌面版内置引擎提供），支持格式/语言筛选与中文推荐词。
- **阅读器**：分页 / 滚动排版（实测章节高度纠偏与原生保守折行估算）、字号 / 行距（默认 1.6） / 页边距调节、多主题（切换主题时同步状态栏与页面底色）、目录跳转、划线笔记与进度同步；翻页收尾复用目标页图层避免大书闪烁；支持修改书名；本地导入 `.epub`（OPF 元数据、spine 章节、ruby 注音清理）、`.txt`（UTF-8 / GBK 自动识别、章节自动切分）、`.fb2`、`.mobi`、`.azw3`、`.rtf`、`.pdf`、`.djvu` 等格式。
- **听书**：首页「听书」Tab（编辑式 / 经典两套 UI），在线有声书架与章节播放，列表内嵌当前听书浮层（与字号 / 翻页 / 主题 / 笔记 / 目录 / 改名等弹层互斥），首页悬浮图标可直进阅读页；同时保留在线章节听书（多端语音接入）+ 原生端 `expo-audio` 流式播放与 `expo-speech` 系统朗读回退；支持后台播放、迷你播放条、定时关闭与离线语音包。
- **账号与同步**：书架状态、书籍正文与进度跨端同步；Web / 桌面壳固定同源后端，避免切到本机桥接导致账号库不一致。

## 技术栈

Expo SDK 58 · React Native 0.88 · React 19 · TypeScript · expo-audio / expo-speech / expo-file-system / expo-document-picker / expo-intent-launcher / expo-updates · Electron 45（桌面壳）· Gradle（Android）· Xcode（iOS）。

## 目录结构

```
├─ App.tsx / index.ts        入口
├─ app.config.ts             Expo 应用配置（名称、包名、插件、热更新）
├─ metro.config.js           Metro 解析配置（mobi-parser 浏览器入口）
├─ src/                      业务代码
│  ├─ api/                   服务地址、账号、同步、在线有声书、热更新接口
│  ├─ audio/                 听书播放、在线章节音频、会话与语音缓存
│  ├─ books/                 EPUB / TXT / MOBI / PDF 等解析、本地存储与下载
│  ├─ components/            通用组件（分页器、滚动阅读、Sheet、悬浮听书按钮等）
│  ├─ reader/                分页、选区、高亮与笔记
│  ├─ screens/               书架 / 听书 / 文件夹 / 找书 / 阅读器 / 离线 / 我的
│  └─ theme.ts / store.tsx   主题与全局状态
├─ plugins/                  Expo config plugin（Android 明文桥接放行）
├─ bridge/                   本地书源桥接服务（Python）
├─ desktop/                  Windows 桌面版（Electron 壳）
├─ public/                   Web 版静态资源与 Service Worker
├─ android/                  expo prebuild 生成的 Android 原生工程
├─ scripts/                  图标生成、Windows 安装包、GIF 录制等脚本
├─ assets/                   应用图标 / 启动图 / 纸面颗粒贴图等
└─ .github/workflows/        GitHub Actions（iOS 未签名 IPA 构建）
```

## 本地开发

```bash
npm install
npm run start          # Expo 开发服务器
npm run android        # Android 原生调试
npm run web            # Web 版
npm run typecheck      # TypeScript 检查
```

服务地址通过环境变量在构建时注入（仓库不内置任何私有域名）：

- `EXPO_PUBLIC_BRIDGE_BASE`：统一服务地址（登录 / 同步 / 书源 / TTS）。原生端默认使用它，未设置时回退到本机桥接（Android 模拟器默认 `http://10.0.2.2:7788`，iOS 模拟器默认 `http://127.0.0.1:7788`）；Web 端始终同源。
- `EXPO_PUBLIC_NOVEL_AUDIO_BASE`：在线有声书服务地址；未设置时在线听书不可用，不影响本地阅读。

真机联调可在 `.env` 或命令行里设置 `EXPO_PUBLIC_BRIDGE_BASE=http://<电脑局域网 IP>:7788`。

## iOS 未签名 IPA（GitHub Actions）

仓库内置工作流 `.github/workflows/ios-ipa.yml`，在 GitHub 托管的 macOS 跑机上自动完成：

1. `npm ci`
2. `npx expo prebuild --platform ios --no-install` 生成 iOS 工程
3. `pod install`
4. `xcodebuild archive`（关闭代码签名）
5. 打包 `Payload/*.app` 为 `.ipa`，上传 Artifact

构建前请在仓库 **Settings → Secrets and variables → Actions → Secrets** 添加以下 Secret（只写进 Secret，不进入源码）：

| Secret | 用途 |
| --- | --- |
| `BRIDGE_BASE_URL` | 统一服务地址（登录 / 同步 / 书源 / TTS） |
| `NOVEL_AUDIO_BASE_URL` | 在线有声书服务地址 |

工作流会在打包阶段把它们注入为 `EXPO_PUBLIC_BRIDGE_BASE` / `EXPO_PUBLIC_NOVEL_AUDIO_BASE` 并内联进 JS bundle，这样打出的 IPA 首次启动即可直连服务端；若未配置 `BRIDGE_BASE_URL`，IPA 会回退到本机桥接地址（真机无法连接）。

触发方式：

- 在 GitHub 仓库 **Actions → iOS IPA (unsigned) → Run workflow**；或
- 推送 `v*` 标签（如 `git tag v0.9.31 && git push origin v0.9.31`），产物同时挂到 GitHub Release。

> 产物为**未签名 IPA**，需使用 Sideloadly、AltStore 等工具配合自己的 Apple ID 重签后才能安装到非越狱设备。免费 Apple ID 签名的应用 7 天有效。服务地址会随 bundle 内联进 IPA，可被反解出来，请勿在 IPA 中放置任何密钥。

## Android 打包

```bash
npx expo prebuild --platform android
cd android && ./gradlew assembleRelease
# 产物：android/app/build/outputs/apk/release/app-release.apk
```

## 许可

个人项目，仅供学习交流使用。书源内容版权归原作者及出版方所有。