#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
线稿压缩：把 RGBA 线稿转成「纯黑 + 透明度」的双通道（LA）PNG。

为什么能压：
    线稿本质只有黑白两色，但 PNG 里存了 RGB 三个通道 + 透明度，其中一个通道就够。
    转成 LA 后，浏览器渲染结果在白底上完全等价，体积通常降到 1/5 ~ 1/6。

用法：
    python scripts/compress-lineart.py public/assets/patterns/p2-line.png
    python scripts/compress-lineart.py public/assets/patterns/*.png      # 批量

说明：
    - 原文件会先备份成 <名字>-orig.png（已存在则不再覆盖）。
    - 脚本会打印压缩比与「白底合成后的平均色差」，色差 > 2 会给出警告。
    - mask 不要用这个脚本处理（mask 靠颜色区分区域，压成灰度会毁掉索引）。
"""
import io
import os
import sys

from PIL import Image
import numpy as np


def compress(path: str) -> bool:
    if not path.lower().endswith(".png"):
        print("跳过（不是 PNG）:", path)
        return False

    orig = Image.open(path).convert("RGBA")
    arr = np.asarray(orig).astype(np.float32)
    gray = arr[:, :, :3].mean(2)
    alpha = arr[:, :, 3]

    # 白底等价换算：黑线以 alpha' 绘制，与「原灰度 × 原透明度」叠加白底的结果一致
    new_alpha = np.clip(alpha * (255.0 - gray) / 255.0, 0, 255).astype(np.uint8)
    la = Image.merge("LA", [Image.new("L", orig.size, 0), Image.fromarray(new_alpha, "L")])

    buf = io.BytesIO()
    la.save(buf, "PNG", optimize=True)
    raw = buf.getvalue()

    before = os.path.getsize(path)
    # 备份原图（只备份一次）
    backup = path[:-4] + "-orig.png"
    if not os.path.exists(backup):
        with open(backup, "wb") as f:
            f.write(open(path, "rb").read())

    if len(raw) >= before:
        print("%-40s 已是最优（%.1f KB），未改动" % (os.path.basename(path), before / 1024))
        return False

    with open(path, "wb") as f:
        f.write(raw)

    # 视觉校验：白底合成后的差异
    def over_white(img):
        x = np.asarray(img.convert("RGBA")).astype(np.float32)
        a = x[:, :, 3:4] / 255.0
        return x[:, :, :3] * a + 255.0 * (1.0 - a)

    saved = Image.open(path)
    diff = np.abs(over_white(orig) - over_white(saved))
    mean_diff = float(diff.mean())
    max_diff = float(diff.max())
    pct = float((diff > 2).mean() * 100)

    print("%-28s %7.1f KB -> %6.1f KB  (-%.0f%%)  平均色差 %.3f  最大 %.0f  差异>2 占 %.2f%%"
          % (os.path.basename(path), before / 1024, len(raw) / 1024,
             (1 - len(raw) / before) * 100, mean_diff, max_diff, pct))
    if mean_diff > 2:
        print("  ⚠ 色差偏大，检查这张线稿是不是有彩色或半透明底")
    print("  原图已备份为:", os.path.basename(backup))
    return True


def main() -> int:
    targets = sys.argv[1:]
    if not targets:
        print(__doc__)
        return 1
    changed = 0
    for t in targets:
        if os.path.isfile(t):
            if compress(t):
                changed += 1
        else:
            print("找不到文件:", t)
    print("\n完成，改动 %d 个文件。" % changed)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
