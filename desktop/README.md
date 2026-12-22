# 藏卷 · Windows 桌面版（Electron 壳）

桌面版不复制一套业务代码：直接加载 `npm run export:web` 产出的 `dist/`，再用一个极小的 Electron 壳把它包成 Windows 可执行程序。
读书、导入 EPUB / TXT / PDF / MOBI / AZW3 / FB2 / DJVU / RTF、翻页、护眼、听书（神经语音 / 系统朗读回退）与 Web 预览完全同源，改一次 `src/` 导出后即可重新打包。DJVU 文字层提取在桌面端转发到云端 `/api/convert`（外部桥接模式下转发到本机桥接）。

## 运行方式（成品）

解压后双击 `藏卷.exe`，默认 **1280×820** 桌面窗口（居中，最小 960×620）：

- **纸面风格（v0.8.1 起，全平台一致；v0.8.2 增加墨水屏阅读主题；v0.8.3 改为中性灰阶）**：暖白纸面 + 实色卡片 + 发丝细线；阅读器新增第五套「墨水」主题（中性灰纸面 `#E9E8E4` + 近黑墨字 `#111110`（纯灰阶无彩色） + 衬线正文，Kindle 电纸书观感）；已删除顶部渐变光斑、光晕圆点与呼吸动画，去掉满屏磨砂玻璃和全胶囊按钮，字重收敛为 400 / 500，强调色为深琥珀 `#8F5E17`。
- **桌面布局（窗口宽 ≥ 960px 自动启用）**：左侧 232px 固定导航（书架 / 找书 / 我的），主内容区铺满宽屏；书架 5 列书格 + 横向继续阅读 Hero，找书单行搜索 + 筛选，我的两栏设置；阅读器为左侧目录栏 + 居中正文（最宽 760px）+ 右侧听书 dock，听书打开时顶栏按钮自动收成图标；字号浮层、弹层为桌面化位置（弹层居中对话框）。把窗口拖到 960px 以下会回到移动布局。

- 书架、偏好、导入的本地书存在 Electron 的用户数据目录（`%APPDATA%/藏卷`），关掉再开还在；zlib 下载的书在 `%APPDATA%/藏卷/library`。
- 界面由内置静态服务器 `http://127.0.0.1:17888/` 提供（固定端口，保证 localStorage 同源持久化）；若端口被占用会自动顺延。
- **内置 zlib 书源（v0.8.3 Windows 版）**：`resources/app/zlib/zlib.exe` 随包分发，书源相关 `/api/*` 由 Electron 主进程直接调用它，无需 Python、无需另开 `zlib-bridge.py`。首次使用在本机终端执行一次 `zlib login --domain <书源域名>`（域名失效时先 `zlib doctor`），登录态与系统里安装的 zlib 共用。下载的书保存在 `%APPDATA%/藏卷/library`。如需外部桥接的全部能力，可设置环境变量 `CANGJUAN_BRIDGE=http://127.0.0.1:7788`（此时 /api 全部走外部桥接）。
- **听书神经语音**：内置 zlib 模式下，`/api/voices` 与 `/api/tts` 自动转发到线上同源服务，Windows 桌面版也可直接使用 Edge 神经语音与讯飞超拟人；断网或云端不可用时 `/api/voices` 回退为未启用、`/api/tts` 返回 503，App 自动回退系统朗读。无需安装 Python 或 edge-tts。

## 目录结构

```
desktop/
├─ package.json      Electron 入口元信息（main: main.cjs）
├─ main.cjs          主进程：单实例锁、窗口（含窗口图标 icon.ico）、静态服务器；默认启用内置 zlib
├─ server.cjs        纯 Node 标准库静态服务器（内置模式转发线上 TTS；可选外部桥接反向代理）
├─ zlib-api.cjs      内置 zlib 接口：/api/health /profile /search /download /voices
├─ icon.ico          窗口 / 任务栏图标（7 尺寸，由 scripts/build-icons.py 从品牌母版生成，与 assets/icon.ico 同源）
├─ icon.png          512² 透明圆角图标（备用，macOS / Linux 窗口图标）
└─ README.md         本说明
```

## 重新打包

推荐直接用仓库脚本 `scripts/build-windows-installer.ps1`（自动完成下列全部步骤并产出可安装的 Setup.exe）：

```powershell
pwsh -NoProfile -File scripts\build-windows-installer.ps1
```

脚本所有目录均按当前电脑自动推导，支持 `-OutputDir` / `-WorkDir` / `-ElectronZip` / `-ElectronMirror` / `-NsisPath` / `-ZlibExe` 等参数覆盖；完整说明见 `docs/build-windows.md`。

手工组装便携版（Linux / macOS 交叉打包或排查问题时）

1. `cd <仓库目录> && npm run export:web` 生成最新 `dist/`
2. 下载 Electron Windows 运行时（版本号见打包记录，当前 v45.8.2）：
   `https://npmmirror.com/mirrors/electron/45.8.2/electron-v45.8.2-win32-x64.zip`，解压到 `藏卷-win32-x64/`
3. 删掉 `resources/default_app.asar`，把 `electron.exe` 改名成 `藏卷.exe`
4. 把 `desktop/package.json`、`desktop/main.cjs`、`desktop/server.cjs`、`desktop/zlib-api.cjs`、`desktop/icon.ico`、`desktop/icon.png` 和 `dist/` 放到 `resources/app/`，并把 `zlib.exe`（heartleo/zlib Windows 版）放到 `resources/app/zlib/zlib.exe`
5. （可选）用 `resedit` 写 exe 图标与版本信息（纯 JS，无需 Wine）：替换图标组 id 1（图标用 `desktop/icon.ico`，7 个尺寸，「书山揽月」Logo），写入 `ProductName=藏卷`、`FileVersion` 等
6. 用 zip（UTF-8 文件名）压缩整个 `藏卷-win32-x64/` 目录即可分发

> Android 版见根 README「八、Windows / Android 打包」；`android/` 是 `expo prebuild` 生成的工程，已在 `.gitignore` 中忽略，需要时重新生成。