<#
.SYNOPSIS
  打包「藏卷」Windows x64 安装版（Electron + NSIS）。

.DESCRIPTION
  所有目录默认从脚本位置与当前用户环境推导，不依赖固定盘符或固定路径：
    - 仓库根目录 = 本脚本所在目录的上一级
    - 版本号 = 仓库 package.json 的 version
    - 工作/缓存目录 = %LOCALAPPDATA%\ReadBookBuild（可用 -WorkDir 覆盖）
    - 输出目录 = <仓库>\release\v<版本>（可用 -OutputDir 覆盖）
  需要：Windows x64、Node.js、npm、NSIS 3.x（makensis）、可访问 Electron 镜像或本地 zip。

.EXAMPLE
  pwsh -NoProfile -File scripts\build-windows-installer.ps1

.EXAMPLE
  pwsh -NoProfile -File scripts\build-windows-installer.ps1 -OutputDir "D:\tmp\0.8.5"

.EXAMPLE
  pwsh -NoProfile -File scripts\build-windows-installer.ps1 -ElectronZip "D:\downloads\electron-v45.8.2-win32-x64.zip" -NsisPath "D:\tools\NSIS\makensis.exe"
#>
[CmdletBinding()]
param(
  [string]$OutputDir = '',
  [string]$WorkDir = '',
  [string]$ElectronVersion = '45.8.2',
  [string]$ElectronZip = '',
  [string]$ElectronMirror = '',
  [string]$NsisPath = '',
  [string]$IconFile = '',
  [string]$ZlibExe = '',
  [switch]$SkipTypecheck,
  [switch]$SkipWebExport,
  [switch]$KeepWorkDir
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

function Write-Step([string]$text) { Write-Host ('==> ' + $text) -ForegroundColor Cyan }
function Write-Ok([string]$text) { Write-Host ('    ' + $text) -ForegroundColor Green }

function Resolve-RepoRoot {
  $root = Resolve-Path (Join-Path $PSScriptRoot '..')
  if (-not (Test-Path (Join-Path $root.Path 'package.json'))) {
    throw ('找不到仓库根目录（缺少 package.json）：' + $root.Path)
  }
  return $root.Path
}

function Find-Makensis([string]$explicit) {
  if ($explicit) {
    if (Test-Path -LiteralPath $explicit -PathType Leaf) { return (Resolve-Path -LiteralPath $explicit).Path }
    $candidate = Join-Path $explicit 'makensis.exe'
    if (Test-Path -LiteralPath $candidate -PathType Leaf) { return $candidate }
    throw ('-NsisPath 指向的文件不存在：' + $explicit)
  }
  $cmd = Get-Command makensis.exe -ErrorAction SilentlyContinue
  if ($cmd) { return $cmd.Source }

  $roots = @()
  if ($env:NSIS_DIR) { $roots += $env:NSIS_DIR }
  if ($env:LOCALAPPDATA) { $roots += (Join-Path $env:LOCALAPPDATA 'electron-builder\Cache') }
  if (${env:ProgramFiles(x86)}) { $roots += (Join-Path ${env:ProgramFiles(x86)} 'NSIS') }
  if ($env:ProgramFiles) { $roots += (Join-Path $env:ProgramFiles 'NSIS') }
  if ($env:LOCALAPPDATA) { $roots += (Join-Path $env:LOCALAPPDATA 'Programs\NSIS') }

  foreach ($root in $roots) {
    if (-not (Test-Path -LiteralPath $root)) { continue }
    $direct = Join-Path $root 'makensis.exe'
    if (Test-Path -LiteralPath $direct -PathType Leaf) { return $direct }
    $hit = Get-ChildItem -LiteralPath $root -Recurse -Filter 'makensis.exe' -File -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($hit) { return $hit.FullName }
  }
  throw '找不到 makensis.exe。请安装 NSIS 3.x 并加入 PATH，或用 -NsisPath 指定，或设置环境变量 NSIS_DIR。'
}

function Get-ElectronZip([string]$repoRoot, [string]$version, [string]$explicitZip, [string]$mirror, [string]$cacheDir) {
  if ($explicitZip) {
    if (-not (Test-Path -LiteralPath $explicitZip -PathType Leaf)) { throw ('-ElectronZip 不存在：' + $explicitZip) }
    return (Resolve-Path -LiteralPath $explicitZip).Path
  }
  if (-not (Test-Path -LiteralPath $cacheDir)) { New-Item -ItemType Directory -Path $cacheDir -Force | Out-Null }
  $zipPath = Join-Path $cacheDir ("electron-v{0}-win32-x64.zip" -f $version)
  if (Test-Path -LiteralPath $zipPath) {
    $size = (Get-Item -LiteralPath $zipPath).Length
    if ($size -gt 50000000) { return $zipPath }
    Remove-Item -LiteralPath $zipPath -Force
  }
  $base = $mirror.TrimEnd('/')
  $url = '{0}/{1}/electron-v{1}-win32-x64.zip' -f $base, $version
  Write-Step ('下载 Electron {0}: {1}' -f $version, $url)
  [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
  Invoke-WebRequest -Uri $url -OutFile $zipPath -UseBasicParsing
  if (-not (Test-Path -LiteralPath $zipPath) -or (Get-Item -LiteralPath $zipPath).Length -lt 50000000) {
    throw ('Electron 下载失败或文件不完整：' + $url)
  }
  return $zipPath
}

$repoRoot = Resolve-RepoRoot
$pkg = Get-Content -LiteralPath (Join-Path $repoRoot 'package.json') -Raw -Encoding UTF8 | ConvertFrom-Json
$version = [string]$pkg.version
if (-not $version) { throw 'package.json 中缺少 version' }
if ($version -notmatch '^\d+\.\d+\.\d+$') { throw ('当前版本号不是三段式：' + $version) }
$viVersion = "$version.0"

if (-not $OutputDir) { $OutputDir = Join-Path $repoRoot ("release\v{0}" -f $version) }
if (-not $WorkDir) {
  $localAppData = [Environment]::GetFolderPath('LocalApplicationData')
  if (-not $localAppData) { $localAppData = [IO.Path]::GetTempPath() }
  $WorkDir = Join-Path $localAppData 'ReadBookBuild'
}
if (-not $IconFile) { $IconFile = Join-Path $repoRoot 'desktop\icon.ico' }
if (-not $ZlibExe) { $ZlibExe = Join-Path $repoRoot 'bridge\zlib\zlib.exe' }
if (-not $ElectronMirror) {
  if ($env:ELECTRON_MIRROR) { $ElectronMirror = $env:ELECTRON_MIRROR } else { $ElectronMirror = 'https://npmmirror.com/mirrors/electron/' }
}

$node = Get-Command node -ErrorAction SilentlyContinue
if (-not $node) { throw '找不到 node，请先安装 Node.js 并加入 PATH。' }
$npm = Get-Command npm -ErrorAction SilentlyContinue
if (-not $npm) { throw '找不到 npm，请先安装 Node.js 并加入 PATH。' }
if (-not (Test-Path -LiteralPath (Join-Path $repoRoot 'node_modules\resedit'))) {
  throw '缺少 node_modules 依赖，请先在仓库根目录执行 npm install。'
}
if (-not (Test-Path -LiteralPath $ZlibExe -PathType Leaf)) { throw ('找不到 zlib.exe：' + $ZlibExe) }
if (-not (Test-Path -LiteralPath $IconFile -PathType Leaf)) { throw ('找不到 icon.ico：' + $IconFile) }
$makensis = Find-Makensis $NsisPath
Write-Ok ('仓库: ' + $repoRoot)
Write-Ok ('版本: v' + $version)
Write-Ok ('NSIS: ' + $makensis)

if (-not $SkipTypecheck) {
  Write-Step '类型检查 npm run typecheck'
  Push-Location $repoRoot
  try { & npm run typecheck; if ($LASTEXITCODE -ne 0) { throw 'npm run typecheck 失败' } } finally { Pop-Location }
}
if (-not $SkipWebExport) {
  Write-Step '导出 Web 构建 npm run export:web'
  Push-Location $repoRoot
  try { & npm run export:web; if ($LASTEXITCODE -ne 0) { throw 'npm run export:web 失败' } } finally { Pop-Location }
}
$distDir = Join-Path $repoRoot 'dist'
if (-not (Test-Path -LiteralPath (Join-Path $distDir 'index.html'))) { throw 'dist/index.html 不存在，请先执行 npm run export:web（或去掉 -SkipWebExport）。' }

$cacheDir = Join-Path $WorkDir 'cache'
$stageDir = Join-Path $WorkDir ("stage-v{0}" -f $version)
if (Test-Path -LiteralPath $stageDir) { Remove-Item -LiteralPath $stageDir -Recurse -Force }

$zipPath = Get-ElectronZip $repoRoot $version $ElectronZip $ElectronMirror $cacheDir
Write-Step '解压 Electron 运行时'
Expand-Archive -LiteralPath $zipPath -DestinationPath $stageDir -Force

# Electron zip 可能是“文件直接在根”，也可能有一层目录，统一找到 electron.exe 所在目录
$runtime = $stageDir
if (-not (Test-Path -LiteralPath (Join-Path $runtime 'electron.exe'))) {
  $exeHit = Get-ChildItem -LiteralPath $stageDir -Recurse -Filter 'electron.exe' -File -ErrorAction SilentlyContinue | Select-Object -First 1
  if (-not $exeHit) { throw ('Electron 压缩包里找不到 electron.exe：' + $zipPath) }
  $runtime = $exeHit.DirectoryName
}

Write-Step '组装应用 resources/app'
$oldApp = Join-Path $runtime 'resources\default_app.asar'
if (Test-Path -LiteralPath $oldApp) { Remove-Item -LiteralPath $oldApp -Force }
$renamedExe = Join-Path $runtime '藏卷.exe'
if (Test-Path -LiteralPath $renamedExe) { Remove-Item -LiteralPath $renamedExe -Force }
Rename-Item -LiteralPath (Join-Path $runtime 'electron.exe') -NewName '藏卷.exe'

$appDir = Join-Path $runtime 'resources\app'
if (Test-Path -LiteralPath $appDir) { Remove-Item -LiteralPath $appDir -Recurse -Force }
New-Item -ItemType Directory -Path $appDir -Force | Out-Null
Copy-Item -LiteralPath $distDir -Destination (Join-Path $appDir 'dist') -Recurse -Force
foreach ($f in @('package.json', 'main.cjs', 'server.cjs', 'zlib-api.cjs', 'icon.ico', 'icon.png')) {
  $srcFile = Join-Path $repoRoot ('desktop\' + $f)
  if (-not (Test-Path -LiteralPath $srcFile -PathType Leaf)) { throw ('缺少桌面端文件：' + $srcFile) }
  Copy-Item -LiteralPath $srcFile -Destination (Join-Path $appDir $f) -Force
}
$zlibDir = Join-Path $appDir 'zlib'
New-Item -ItemType Directory -Path $zlibDir -Force | Out-Null
Copy-Item -LiteralPath $ZlibExe -Destination (Join-Path $zlibDir 'zlib.exe') -Force

Write-Step '写入 exe 图标与版本信息'
$setRes = Join-Path $PSScriptRoot 'set-exe-resource.cjs'
& node $setRes $renamedExe $IconFile set $version
if ($LASTEXITCODE -ne 0) { throw '写入 exe 图标/版本信息失败' }

Write-Step '生成 NSIS 脚本并编译安装包'
if (-not (Test-Path -LiteralPath $OutputDir)) { New-Item -ItemType Directory -Path $OutputDir -Force | Out-Null }
$setupName = "藏卷读书-Windows-x64-v{0}-Setup.exe" -f $version
$setupPath = Join-Path $OutputDir $setupName
if (Test-Path -LiteralPath $setupPath) { Remove-Item -LiteralPath $setupPath -Force }

$templatePath = Join-Path $PSScriptRoot 'readbook-installer.nsi.template'
$nsi = Get-Content -LiteralPath $templatePath -Raw -Encoding UTF8
$nsi = $nsi.Replace('@@APP_DIR@@', $runtime)
$nsi = $nsi.Replace('@@OUT_FILE@@', $setupPath)
$nsi = $nsi.Replace('@@APP_VERSION@@', $version)
$nsi = $nsi.Replace('@@VI_VERSION@@', $viVersion)
$nsi = $nsi.Replace('@@ICON_FILE@@', (Resolve-Path -LiteralPath $IconFile).Path)
$generatedNsi = Join-Path $WorkDir ("installer-v{0}.nsi" -f $version)
[IO.File]::WriteAllText($generatedNsi, $nsi, (New-Object Text.UTF8Encoding($true)))

& $makensis '/V3' $generatedNsi
if ($LASTEXITCODE -ne 0) { throw ('makensis 编译失败，退出码 ' + $LASTEXITCODE) }
if (-not (Test-Path -LiteralPath $setupPath -PathType Leaf)) { throw ('安装包未生成：' + $setupPath) }

if (-not $KeepWorkDir) {
  Remove-Item -LiteralPath $stageDir -Recurse -Force -ErrorAction SilentlyContinue
}

$setupItem = Get-Item -LiteralPath $setupPath
$sha = (Get-FileHash -LiteralPath $setupPath -Algorithm SHA256).Hash
Write-Host ''
Write-Ok ('完成: ' + $setupItem.FullName)
Write-Ok ('大小: ' + $setupItem.Length + ' 字节')
Write-Ok ('SHA256: ' + $sha)
[PSCustomObject]@{
  Path = $setupItem.FullName
  Bytes = $setupItem.Length
  Version = $version
  Sha256 = $sha
}