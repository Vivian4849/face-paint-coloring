#!/usr/bin/env python3
"""
从「彩色完成图」生成精确 mask，并把白描图转成透明线稿。

彩色图里每个数字区域是纯色块，按颜色分类比从线稿做连通域识别可靠得多。
示例素材 p1-mask.png / p1-line.png 就是本脚本生成的。

依赖：pip install opencv-python-headless numpy pillow

用法：
    python scripts/build-demo-mask.py <彩色图.png> <白描图.png> <输出mask.png> [预览图.png]

说明：
    输入图尺寸可以不同；mask 会以白描图的尺寸输出（最近邻放大，保持硬边）。
    目标颜色写在 TARGETS 里，换成你自己的图时要按实际取色调整。
"""

import os
import sys
import cv2
import numpy as np
from PIL import Image

# 示例图 1 的主色：1红 2黄 3蓝 4黑 5绿（按 R,G,B）
TARGETS = np.array([
    [218, 47, 37],
    [242, 201, 15],
    [3, 98, 185],
    [8, 23, 48],
    [9, 164, 73],
], np.float32)
DIST_MAX = 115          # 超过此距离视为非涂色区（描边/肉色/眼白）
REGION_COLORS = {
    1: (255, 0, 0, 255),
    2: (0, 255, 0, 255),
    3: (0, 0, 255, 255),
    4: (255, 255, 0, 255),
    5: (255, 0, 255, 255),
    0: (0, 0, 0, 0),
}


def imread_any(path, flags=cv2.IMREAD_COLOR):
    """cv2 在 Windows 下读中文路径会失败，统一用 fromfile。"""
    return cv2.imdecode(np.fromfile(path, np.uint8), flags)


def save_rgba(path, arr):
    Image.fromarray(arr, "RGBA").save(path)


def main():
    if len(sys.argv) < 4:
        print("用法: python build-demo-mask.py <彩色图.png> <白描图.png> <输出mask.png> [预览图.png]")
        sys.exit(1)

    colored_path, line_path, mask_path = sys.argv[1:4]
    preview_path = sys.argv[4] if len(sys.argv) > 4 else None

    colored = np.asarray(Image.open(colored_path).convert("RGBA"))
    rgb = colored[:, :, :3].astype(np.float32)
    alpha = colored[:, :, 3]

    # 1) 按颜色分类到 1..5；不透明但距离都远的设为未知(-1)
    dist = np.sqrt(((rgb[:, :, None, :] - TARGETS[None, None, :, :]) ** 2).sum(3))
    lab = dist.argmin(2) + 1
    mind = dist.min(2)
    lab[alpha < 100] = 0
    lab[(mind > DIST_MAX) & (alpha >= 100)] = -1

    # 2) 肉色（皮肤）保留为不可涂
    skin = (rgb[:, :, 0] > 195) & (rgb[:, :, 1] > 165) & (rgb[:, :, 2] > 135) & (alpha >= 100)
    lab[skin] = 0

    # 3) 数字笔画：黑色像素若周围多为彩色，视为未知（稍后回填为周围区域）
    black = (lab == 4).astype(np.uint8)
    colored_px = ((lab >= 1) & (lab <= 5) & (lab != 4)).astype(np.uint8)
    kern = cv2.getStructuringElement(cv2.MORPH_RECT, (15, 15))
    nb = cv2.filter2D(black, cv2.CV_32F, kern)
    nc = cv2.filter2D(colored_px, cv2.CV_32F, kern)
    lab[(black == 1) & (nc > nb)] = -1

    # 4) 最近邻距离回填：每个未知像素取最近的已分类区域（比迭代膨胀边界更干净）
    unknown = lab == -1
    best = np.full(lab.shape, np.inf, np.float32)
    for region in range(1, 6):
        seed = (lab == region).astype(np.uint8)
        d = cv2.distanceTransform(1 - seed, cv2.DIST_L2, 5)
        take = unknown & (d < best)
        lab[take] = region
        best[take] = d[take]
    lab[lab == -1] = 0

    # 5) 眼白：白色且被黑色区域包围 → 不可涂
    whiteish = (rgb.min(2) > 215) & (alpha >= 100)
    k2 = cv2.getStructuringElement(cv2.MORPH_RECT, (21, 21))
    frac4 = cv2.filter2D((lab == 4).astype(np.uint8), cv2.CV_32F, k2) / 441.0
    lab[whiteish & (frac4 > 0.75)] = 0

    # 6) 按白描图尺寸输出 mask（最近邻 → 无抗锯齿）
    line = imread_any(line_path, cv2.IMREAD_COLOR)
    H, W = line.shape[:2]
    big = cv2.resize(lab.astype(np.uint8), (W, H), interpolation=cv2.INTER_NEAREST)
    mask = np.zeros((H, W, 4), np.uint8)
    for region, color in REGION_COLORS.items():
        mask[big == region] = color
    save_rgba(mask_path, mask)

    # 7) 白描图透明化：白色 → 透明，深色线条保留
    line_rgb = cv2.cvtColor(line, cv2.COLOR_BGR2RGB)
    g = line_rgb.mean(2)
    a = np.clip((235 - g) / 60 * 255, 0, 255).astype(np.uint8)
    line_out = mask_path.replace("-mask.png", "-line.png")
    save_rgba(line_out, np.dstack([line_rgb, a]))

    total = (big > 0).sum()
    print(f"mask: {mask_path}")
    print(f"线稿: {line_out}")
    for region in range(1, 6):
        n = (big == region).sum()
        print(f"  region{region}: {n} px ({100 * n / max(total, 1):.1f}%)")

    if preview_path:
        prev = np.full((H, W, 3), 255, np.uint8)
        for i, c in enumerate(TARGETS, 1):
            prev[big == i] = c.astype(np.uint8)
        prev[a > 40] = (prev[a > 40] * 0.4 + line_rgb[a > 40] * 0.6).astype(np.uint8)
        Image.fromarray(prev).save(preview_path)
        print(f"预览: {preview_path}")

    print("⚠️ 请人工检查预览图的边界；复杂脸谱必须修正后再用于正式验收。")


if __name__ == "__main__":
    main()
