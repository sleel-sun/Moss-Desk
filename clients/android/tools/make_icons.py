#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Moss Desk Android 图标生成器（纯标准库，无 PIL 依赖）。

设计：莫斯绿渐变圆角底 + 米白对话气泡 + 气泡内莫斯绿叶子 + 右上珊瑚色通知圆点。
输出：
  res/mipmap-{mdpi,hdpi,xhdpi,xxhdpi,xxxhdpi}/ic_launcher.png        48/72/96/144/192
  res/mipmap-{...}/ic_launcher_round.png                            48/72/96/144/192
  res/mipmap-{...}/ic_launcher_foreground.png (adaptive, 透明底)      108/162/216/324/432
"""
import math
import os
import struct
import sys
import zlib

HERE = os.path.dirname(os.path.abspath(__file__))
RES = os.path.normpath(os.path.join(HERE, "..", "app", "src", "main", "res"))

# ---- 调色板（与前端 Moss 风格一致） ----
BG_TL = (0x3E, 0x76, 0x59)   # 左上：偏亮的莫斯绿
BG_BR = (0x23, 0x49, 0x36)   # 右下：深莫斯绿
BG_MID = (0x2F, 0x5D, 0x43)  # 品牌主色 #2F5D43
CREAM = (0xF7, 0xF4, 0xEC)
LEAF = (0x2F, 0x5D, 0x43)
LEAF_DARK = (0x1F, 0x45, 0x32)
CORAL = (0xE8, 0x67, 0x45)   # 珊瑚色通知点
CORAL_HI = (0xF4, 0x8B, 0x6C)

DENSITIES = [
    ("mdpi", 48, 108),
    ("hdpi", 72, 162),
    ("xhdpi", 96, 216),
    ("xxhdpi", 144, 324),
    ("xxxhdpi", 192, 432),
]


def lerp(a, b, t):
    return a + (b - a) * t


def mix(c1, c2, t):
    if t < 0.0:
        t = 0.0
    elif t > 1.0:
        t = 1.0
    return (lerp(c1[0], c2[0], t), lerp(c1[1], c2[1], t), lerp(c1[2], c2[2], t))


# ---- 形状（返回 0..1 的覆盖率，带抗锯齿） ----

def sd_rounded_rect(px, py, cx, cy, hx, hy, r):
    """圆角矩形有符号距离（负=内部）。px,py 为像素中心坐标。"""
    qx = abs(px - cx) - (hx - r)
    qy = abs(py - cy) - (hy - r)
    ax = qx if qx > 0 else 0.0
    ay = qy if qy > 0 else 0.0
    return math.hypot(ax, ay) + min(max(qx, qy), 0.0) - r


def sd_circle(px, py, cx, cy, r):
    return math.hypot(px - cx, py - cy) - r


def sd_segment(px, py, ax, ay, bx, by):
    abx, aby = bx - ax, by - ay
    l2 = abx * abx + aby * aby
    t = ((px - ax) * abx + (py - ay) * aby) / l2 if l2 > 0 else 0.0
    t = 0.0 if t < 0.0 else (1.0 if t > 1.0 else t)
    return math.hypot(px - (ax + abx * t), py - (ay + aby * t))


def sd_triangle(px, py, ax, ay, bx, by, cx, cy):
    """三角形有符号距离（负=内部）。"""
    def edge(x0, y0, x1, y1):
        return (x1 - x0) * (py - y0) - (y1 - y0) * (px - x0)
    e0 = edge(ax, ay, bx, by)
    e1 = edge(bx, by, cx, cy)
    e2 = edge(cx, cy, ax, ay)
    # 逆时针/顺时针都归一到负内部
    if (e0 < 0 and e1 < 0 and e2 < 0) or (e0 > 0 and e1 > 0 and e2 > 0):
        inside = True
    else:
        inside = False
    # 到三条边的最短距离
    d = min(sd_segment(px, py, ax, ay, bx, by),
            sd_segment(px, py, bx, by, cx, cy),
            sd_segment(px, py, cx, cy, ax, ay))
    return -d if inside else d


def cover_stroke(px, py, ax, ay, bx, by, half_w):
    """线段（圆头）覆盖率，用于叶脉/叶柄。"""
    return half_w - sd_segment(px, py, ax, ay, bx, by)  # 正=内部


def leaf_sd(px, py, ax, ay, bx, by, half_w, power=0.72):
    """杏仁形叶片：沿 A→B 轴、最大半宽 half_w，两端尖。返回负=内部的距离近似。"""
    abx, aby = bx - ax, by - ay
    L2 = abx * abx + aby * aby
    L = math.sqrt(L2)
    if L <= 0:
        return 1e9
    t = ((px - ax) * abx + (py - ay) * aby) / L2
    if t <= 0.0:
        return math.hypot(px - ax, py - ay)
    if t >= 1.0:
        return math.hypot(px - bx, py - by)
    # 到轴线的垂距
    dist = abs((px - ax) * aby - (py - ay) * abx) / L
    # 半宽轮廓 (两端 0，中间最大)
    w = half_w * (4.0 * t * (1.0 - t)) ** power
    return dist - w


class Canvas:
    def __init__(self, size, mode):
        self.size = size
        self.mode = mode  # 'legacy' | 'round' | 'foreground'
        self.ss = 4 if size <= 192 else 3
        # 主体（气泡+叶子）在画布上的缩放：legacy/round 留边距，foreground 缩进安全区
        self.pad = 0.14 if mode in ("legacy", "round") else 0.215
        self.scale = 1.0 - 2.0 * self.pad

    def motif_pt(self, u, v):
        """把设计坐标（0..1 方形空间）映射到像素坐标。"""
        return ((self.pad + u * self.scale) * self.size,
                (self.pad + v * self.scale) * self.size)

    def sample(self, x, y):
        """返回 (r,g,b,a) 浮点 0..255 / 0..1；x,y 为像素坐标（可带子采样偏移）。"""
        S = self.size
        mode = self.mode
        a = 0.0
        col = (0.0, 0.0, 0.0)
        # 背景层
        if mode == "legacy":
            # 圆角方形整铺（半径约 22%），略留 0.5px 便于清晰
            inset = 0.0
            r = S * 0.23
            d = sd_rounded_rect(x, y, S / 2.0, S / 2.0, S / 2.0 - inset, S / 2.0 - inset, r)
            bg = 1.0 if d < -0.5 else (0.0 if d > 0.5 else 0.5 - d)
            if bg > 0:
                # 对角渐变 + 左上柔光
                t = (x / S * 0.55 + y / S * 0.65)
                c = mix(BG_TL, BG_BR, t)
                hl = math.hypot(x - S * 0.26, y - S * 0.20) / (S * 0.62)
                c = mix(c, BG_TL + (0,), 1.0) if False else c
                light = max(0.0, 1.0 - hl)
                c = mix(c, (0x5C, 0x97, 0x78), light * light * 0.30)
                col = c
                a = bg
        elif mode == "round":
            d = sd_circle(x, y, S / 2.0, S / 2.0, S / 2.0)
            bg = 1.0 if d < -0.5 else (0.0 if d > 0.5 else 0.5 - d)
            if bg > 0:
                t = (x / S * 0.55 + y / S * 0.65)
                c = mix(BG_TL, BG_BR, t)
                hl = math.hypot(x - S * 0.28, y - S * 0.22) / (S * 0.62)
                light = max(0.0, 1.0 - hl)
                c = mix(c, (0x5C, 0x97, 0x78), light * light * 0.32)
                col = c
                a = bg
        else:
            # foreground：透明底，仅画主体（系统给背景上色/自适应遮罩）
            pass

        # 主体参数（设计坐标 0..1）
        # 气泡：圆角矩形 u∈[0.15,0.84], v∈[0.17,0.645], r=0.145；尾巴三角形
        # 统一用像素坐标
        def px(u, v):
            return self.motif_pt(u, v)

        bx, by = px(0.495, 0.4075)
        hx = 0.345 * self.scale * S
        hy = 0.2375 * self.scale * S
        br = 0.15 * self.scale * S
        d_bubble = sd_rounded_rect(x, y, bx, by, hx, hy, br)
        # 尾巴
        t1 = px(0.265, 0.60)
        t2 = px(0.225, 0.845)
        t3 = px(0.47, 0.645)
        d_tail = sd_triangle(x, y, t1[0], t1[1], t2[0], t2[1], t3[0], t3[1])
        d_shape = min(d_bubble, d_tail)
        # 组合体抗锯齿：以像素为单位（1px 过渡）
        cov = 1.0 if d_shape < -0.5 else (0.0 if d_shape > 0.5 else 0.5 - d_shape)
        # 气泡自带的轻微底部投影（只画在气泡下方、主体外）
        if mode != "foreground":
            d_shadow = sd_rounded_rect(x, y - S * 0.012, bx, by, hx, hy, br)
            sh = 1.0 if d_shadow < -0.5 else max(0.0, 1.0 - (d_shadow + 0.5) / (S * 0.035))
            if sh > 0:
                shadow_a = (1.0 - cov) * sh * 0.16
                if shadow_a > 0:
                    base_a = a
                    col = mix(col if base_a > 0 else (0x1B, 0x3A, 0x2B), (0x12, 0x2A, 0x1E), 0.5)
                    a = base_a + shadow_a * (1.0 - base_a)

        if cov > 0:
            # 气泡填充：米白，顶部略亮、底部略暖
            tfill = (y - (by - hy)) / (2.0 * hy + 1e-6)
            fill = mix((0xFB, 0xF9, 0xF3), CREAM, max(0.0, min(1.0, tfill)))
            col = mix(col, fill, cov)
            a = a + cov * (1.0 - a)

            # 叶子：A=(0.315, 0.545) → B=(0.675, 0.285)，最大半宽 0.108（设计坐标）
            ax, ay = px(0.315, 0.545)
            ex, ey = px(0.675, 0.275)
            half_w = 0.100 * self.scale * S
            d_leaf = leaf_sd(x, y, ax, ay, ex, ey, half_w, 0.74)
            lcov = 1.0 if d_leaf < -0.5 else (0.0 if d_leaf > 0.5 else 0.5 - d_leaf)
            if lcov > 0:
                tl = (y - min(ay, ey)) / (abs(ey - ay) + 1e-6)
                lcol = mix(LEAF_DARK, LEAF, max(0.0, min(1.0, tl)))
                col = mix(col, lcol, lcov * cov)
            # 叶脉：一条细线（米白色）从叶柄到叶尖
            v1 = px(0.365, 0.505)
            v2 = px(0.625, 0.322)
            d_vein = sd_segment(x, y, v1[0], v1[1], v2[0], v2[1])
            w_vein = 0.0095 * self.scale * S
            vcov = 1.0 if d_vein < w_vein - 0.5 else (0.0 if d_vein > w_vein + 0.5 else 0.5 - (d_vein - w_vein))
            if vcov > 0:
                col = mix(col, (0xF4, 0xF1, 0xE6), vcov * cov * 0.92)
            # 叶柄（短线段，从 A 向外延伸）
            p1 = px(0.315, 0.545)
            p2 = px(0.245, 0.605)
            d_stem = sd_segment(x, y, p1[0], p1[1], p2[0], p2[1])
            w_stem = 0.016 * self.scale * S
            scov = 1.0 if d_stem < w_stem - 0.5 else (0.0 if d_stem > w_stem + 0.5 else 0.5 - (d_stem - w_stem))
            if scov > 0:
                col = mix(col, LEAF, scov * cov)

        # 珊瑚色通知圆点徽章（右上角，压在气泡角上；不受气泡裁剪）
        dx, dy = px(0.83, 0.165)
        d_ring = sd_circle(x, y, dx, dy, 0.102 * self.scale * S)
        rcov = 1.0 if d_ring < -0.5 else (0.0 if d_ring > 0.5 else 0.5 - d_ring)
        if rcov > 0:
            col = mix(col, CREAM, rcov)
            a = a + rcov * (1.0 - a)
            d_dot = sd_circle(x, y, dx, dy, 0.074 * self.scale * S)
            dcov = 1.0 if d_dot < -0.5 else (0.0 if d_dot > 0.5 else 0.5 - d_dot)
            if dcov > 0:
                th = math.hypot(x - (dx - 0.03 * self.scale * S), y - (dy - 0.03 * self.scale * S)) / (0.085 * self.scale * S + 1e-6)
                dcol = mix(CORAL_HI, CORAL, max(0.0, min(1.0, th * 0.9)))
                col = mix(col, dcol, dcov)
                a = a + dcov * (1.0 - a)

        return (col[0], col[1], col[2], a)


def render(size, mode):
    c = Canvas(size, mode)
    ss = c.ss
    out = bytearray(size * size * 4)
    idx = 0
    for y in range(size):
        for x in range(size):
            r = g = b = a = 0.0
            inv = 1.0 / (ss * ss)
            for sy in range(ss):
                py = y + (sy + 0.5) / ss
                for sx in range(ss):
                    px = x + (sx + 0.5) / ss
                    pr, pg, pb, pa = c.sample(px, py)
                    # 预乘合成
                    r += pr * pa
                    g += pg * pa
                    b += pb * pa
                    a += pa
            a *= inv
            if a > 1e-6:
                r = (r * inv) / a
                g = (g * inv) / a
                b = (b * inv) / a
            out[idx] = int(round(max(0.0, min(255.0, r))))
            out[idx + 1] = int(round(max(0.0, min(255.0, g))))
            out[idx + 2] = int(round(max(0.0, min(255.0, b))))
            out[idx + 3] = int(round(max(0.0, min(255.0, a * 255.0))))
            idx += 4
    return bytes(out)


def write_png(path, width, height, rgba):
    def chunk(tag, data):
        c = tag + data
        return struct.pack(">I", len(data)) + c + struct.pack(">I", zlib.crc32(c) & 0xFFFFFFFF)

    raw = bytearray()
    stride = width * 4
    for y in range(height):
        raw.append(0)
        raw.extend(rgba[y * stride:(y + 1) * stride])
    ihdr = struct.pack(">IIBBBBB", width, height, 8, 6, 0, 0, 0)
    png = b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + chunk(b"IDAT", zlib.compress(bytes(raw), 9)) + chunk(b"IEND", b"")
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "wb") as f:
        f.write(png)


def main():
    only = None
    if len(sys.argv) > 1 and sys.argv[1] in ("legacy", "round", "foreground"):
        only = sys.argv[1]
    for dens, icon_px, fg_px in DENSITIES:
        d = os.path.join(RES, "mipmap-" + dens)
        if only in (None, "legacy"):
            p = os.path.join(d, "ic_launcher.png")
            write_png(p, icon_px, icon_px, render(icon_px, "legacy"))
            print("wrote", p, icon_px)
        if only in (None, "round"):
            p = os.path.join(d, "ic_launcher_round.png")
            write_png(p, icon_px, icon_px, render(icon_px, "round"))
            print("wrote", p, icon_px)
        if only in (None, "foreground"):
            p = os.path.join(d, "ic_launcher_foreground.png")
            write_png(p, fg_px, fg_px, render(fg_px, "foreground"))
            print("wrote", p, fg_px)


if __name__ == "__main__":
    main()
