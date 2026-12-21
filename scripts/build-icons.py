#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
藏卷读书 · 品牌图标生成脚本（v1「书山揽月」）

母版：assets/brand/logo-master.png
  —— 第一版定稿 Logo（水墨书山揽月），1536×1536 原始稿：
     浅灰底上的一枚圆角方形（squircle）底板，底板内是「摊开的书页化作三重远山 + 右上一轮满月 + 山脚一点朱砂」。
本脚本从母版确定性裁出圆角底板，再派生全平台图标资源，保证各处 Logo 同源一致：

  assets/icon.png                    1024² 不透明（Expo / iOS 应用图标，四角填纸色）
  assets/icon-tile.png               256²  透明圆角底板（App 内 UI：桌面侧栏、启动动效）
  assets/favicon.png                 64²   透明圆角底板（Web favicon）
  assets/icon.ico                    7 个尺寸（Windows 桌面版 exe / 窗口图标）
  assets/android-icon-foreground.png 1024² 透明前景（底板居中 58.6%，落在自适应图标安全区内）
  assets/android-icon-background.png 1024² 纯纸色背景
  assets/android-icon-monochrome.png 1024² 单色白剪影（Android 13+ 主题图标）
  assets/splash-icon.png             1024² 透明启动图（底板居中 62.5%）
  android/ 下已生成的 mipmap-* / drawable-* 同步刷新（目录不存在则跳过）

用法：python scripts/build-icons.py
"""
from __future__ import annotations

import os
from pathlib import Path

from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
ASSETS = ROOT / "assets"
MASTER = ASSETS / "brand" / "logo-master.png"

# 母版中圆角底板的外接矩形（像素坐标，1536 画布）：x0, y0, x1, y1
TILE_BOX = (225, 227, 1311, 1314)
# 派生图标统一以 1024 为基准边长，圆角半径约 19.1%（贴合母版底板弧度）
ART = 1024
RADIUS = 196
# 自适应图标：前景底板占画布 58.6%（≈600/1024），完整图案落在中心 66% 安全区内
FG_SCALE = 600 / 1024
SPLASH_SCALE = 0.625
ICO_SIZES = [16, 24, 32, 48, 64, 128, 256]
ANDROID_DENSITIES = {"mdpi": 1.0, "hdpi": 1.5, "xhdpi": 2.0, "xxhdpi": 3.0, "xxxhdpi": 4.0}


def rounded_mask(size: int, radius: int, ss: int = 4) -> Image.Image:
    """超采样抗锯齿的圆角矩形蒙版。"""
    m = Image.new("L", (size * ss, size * ss), 0)
    ImageDraw.Draw(m).rounded_rectangle([0, 0, size * ss - 1, size * ss - 1], radius=radius * ss, fill=255)
    return m.resize((size, size), Image.LANCZOS)


def circle_mask(size: int, ss: int = 4) -> Image.Image:
    m = Image.new("L", (size * ss, size * ss), 0)
    ImageDraw.Draw(m).ellipse([0, 0, size * ss - 1, size * ss - 1], fill=255)
    return m.resize((size, size), Image.LANCZOS)


def load_art() -> tuple[Image.Image, tuple[int, int, int], float]:
    src = Image.open(MASTER).convert("RGB").crop(TILE_BOX).resize((ART, ART), Image.LANCZOS)
    # 取样四角内侧的纸色（底板纸面）
    corner = src.crop((28, 28, 108, 108))
    raw = corner.get_flattened_data() if hasattr(corner, "get_flattened_data") else corner.getdata()
    px = list(raw)
    px.sort(key=lambda c: c[0] + c[1] + c[2])
    paper = px[len(px) // 2]
    paper_lum = 0.299 * paper[0] + 0.587 * paper[1] + 0.114 * paper[2]
    return src, paper, paper_lum


def main() -> None:
    art, paper, paper_lum = load_art()
    print(f"纸色取样 #{paper[0]:02X}{paper[1]:02X}{paper[2]:02X}  (luma {paper_lum:.1f})")

    def scaled(size: int) -> Image.Image:
        return art.resize((size, size), Image.LANCZOS)

    def tile(size: int, radius: int | None = None) -> Image.Image:
        """透明圆角底板：水墨图案 + 圆角方形蒙版。"""
        a = scaled(size)
        r = round(RADIUS * size / ART) if radius is None else radius
        a.putalpha(rounded_mask(size, r))
        return a

    def round_icon(size: int) -> Image.Image:
        a = scaled(size)
        a.putalpha(circle_mask(size))
        return a

    def layer_tile(size: int, scale: float) -> Image.Image:
        """透明画布 + 居中的圆角底板（Android 自适应前景 / 启动图）。"""
        canvas = Image.new("RGBA", (size, size), (0, 0, 0, 0))
        ts = round(size * scale)
        t = tile(ts)
        off = (size - ts) // 2
        canvas.paste(t, (off, off), t)
        return canvas

    def monochrome(size: int, scale: float) -> Image.Image:
        """单色白剪影：按墨色浓度把图案转成白色透明度。"""
        canvas = Image.new("RGBA", (size, size), (0, 0, 0, 0))
        ts = round(size * scale)
        lum = scaled(ts).convert("L")
        lo = 120.0  # 比最深墨略高的下限 + 0.7 伽马：让淡墨远山在单色下也有清晰轮廓
        inv = lum.point(
            lambda v: int(max(0.0, min(1.0, (paper_lum - v) / (paper_lum - lo))) ** 0.7 * 255)
        )
        white = Image.new("RGBA", (ts, ts), (255, 255, 255, 255))
        white.putalpha(inv)
        off = (size - ts) // 2
        canvas.paste(white, (off, off), white)
        return canvas

    # ---------- 1. Expo / 全平台主资产 ----------
    opaque = Image.new("RGB", (ART, ART), paper)
    t1024 = tile(ART)
    opaque.paste(t1024, (0, 0), t1024)
    opaque.save(ASSETS / "icon.png", optimize=True)

    tile(256).save(ASSETS / "icon-tile.png", optimize=True)
    tile(64).save(ASSETS / "favicon.png", optimize=True)

    t256 = tile(256)
    t256.save(ASSETS / "icon.ico", format="ICO", sizes=[(s, s) for s in ICO_SIZES])

    layer_tile(ART, FG_SCALE).save(ASSETS / "android-icon-foreground.png", optimize=True)
    Image.new("RGB", (ART, ART), paper).save(ASSETS / "android-icon-background.png", optimize=True)
    monochrome(ART, FG_SCALE).save(ASSETS / "android-icon-monochrome.png", optimize=True)
    layer_tile(ART, SPLASH_SCALE).save(ASSETS / "splash-icon.png", optimize=True)

    # ---------- 2. Android 原生 res（expo prebuild 产物，存在才刷新） ----------
    res = ROOT / "android" / "app" / "src" / "main" / "res"
    if res.is_dir():
        for dname, k in ANDROID_DENSITIES.items():
            mip = res / f"mipmap-{dname}"
            if mip.is_dir():
                tile(round(48 * k)).save(mip / "ic_launcher.webp", "WEBP", lossless=True, quality=100, method=6)
                round_icon(round(48 * k)).save(mip / "ic_launcher_round.webp", "WEBP", lossless=True, quality=100, method=6)
                fg = round(108 * k)
                layer_tile(fg, FG_SCALE).save(mip / "ic_launcher_foreground.webp", "WEBP", lossless=True, quality=100, method=6)
                Image.new("RGBA", (fg, fg), (*paper, 255)).save(mip / "ic_launcher_background.webp", "WEBP", lossless=True, quality=100, method=6)
                monochrome(fg, FG_SCALE).save(mip / "ic_launcher_monochrome.webp", "WEBP", lossless=True, quality=100, method=6)
            drw = res / f"drawable-{dname}"
            if drw.is_dir():
                s = round(288 * k)
                canvas = Image.new("RGB", (s, s), paper)
                ts = s // 2
                t = tile(ts)
                canvas.paste(t, ((s - ts) // 2, (s - ts) // 2), t)
                canvas.save(drw / "splashscreen_logo.png", optimize=True)
        print("android res 已同步刷新")

    # ---------- 3. 桌面版（Electron 打包目录，存在才刷新） ----------
    desktop = ROOT / "desktop"
    if desktop.is_dir():
        t256.save(desktop / "icon.ico", format="ICO", sizes=[(s, s) for s in ICO_SIZES])
        tile(512).save(desktop / "icon.png", optimize=True)

    for f in [
        "icon.png", "icon-tile.png", "favicon.png", "icon.ico",
        "android-icon-foreground.png", "android-icon-background.png", "android-icon-monochrome.png", "splash-icon.png",
    ]:
        p = ASSETS / f
        print(f"  {f:<32} {Image.open(p).size}  {p.stat().st_size:,} B")


if __name__ == "__main__":
    main()