#!/usr/bin/env python3
"""Generate the Moss Desk iOS app icon set without any third-party packages.

Design: moss-green gradient tile + white speech bubble + green leaf (matching
the web app palette: #2f5d43 primary, #f6f4ef paper). Shapes are rasterised with
an analytic signed-distance field and box-filtered supersampling, then encoded
as opaque RGB PNGs (zlib + struct only, no PIL).

Usage:
    python3 gen_icons.py [--out DIR] [--size 1024] [--supersample 3]

Outputs (into DIR, default ../resources/Icons):
    AppIcon-1024.png                 marketing / reference (1024)
    AppIcon60x60.png / @2x / @3x     60, 120, 180
    AppIcon76x76.png / @2x~ipad      76, 152
    AppIcon83.5x83.5@2x~ipad.png     167
    AppIcon40x40@2x / @3x            80, 120
    AppIcon29x29 / @2x / @3x         29, 58, 87
    AppIcon20x20@2x / @3x            40, 60
"""
import argparse
import math
import os
import struct
import sys
import zlib


# --------------------------------------------------------------------------
# PNG writer (opaque RGB, color type 2)
# --------------------------------------------------------------------------
def write_png(path, size, pixels):
    """pixels: list/bytes of RGB triples, row-major, length size*size*3."""
    raw = bytearray()
    stride = size * 3
    for y in range(size):
        raw.append(0)  # filter type 0 (None)
        raw.extend(pixels[y * stride:(y + 1) * stride])

    def chunk(tag, data):
        return (struct.pack(">I", len(data)) + tag + data +
                struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF))

    png = (b"\x89PNG\r\n\x1a\n" +
           chunk(b"IHDR", struct.pack(">IIBBBBB", size, size, 8, 2, 0, 0, 0)) +
           chunk(b"IDAT", zlib.compress(bytes(raw), 9)) +
           chunk(b"IEND", b""))
    with open(path, "wb") as fh:
        fh.write(png)


# --------------------------------------------------------------------------
# Signed distance primitives (unit coordinate space, y grows downwards)
# --------------------------------------------------------------------------
def clamp(v, lo=0.0, hi=1.0):
    return lo if v < lo else hi if v > hi else v


def sd_round_rect(px, py, cx, cy, hw, hh, r):
    dx = abs(px - cx) - (hw - r)
    dy = abs(py - cy) - (hh - r)
    ox = dx if dx > 0.0 else 0.0
    oy = dy if dy > 0.0 else 0.0
    inner = dx if dx > dy else dy
    if inner > 0.0:
        inner = 0.0
    return inner + math.hypot(ox, oy) - r


def sd_triangle(px, py, ax, ay, bx, by, cx, cy):
    """Approximate signed distance to a triangle (negative inside, positive outside)."""
    def side(x0, y0, x1, y1, qx, qy):
        return (x1 - x0) * (qy - y0) - (y1 - y0) * (qx - x0)

    def inward_dist(x0, y0, x1, y1):
        ex, ey = x1 - x0, y1 - y0
        return side(x0, y0, x1, y1, px, py) / math.hypot(ex, ey)

    mx, my = (ax + bx + cx) / 3.0, (ay + by + cy) / 3.0
    sgn = 1.0 if side(ax, ay, bx, by, mx, my) > 0.0 else -1.0
    d = min(sgn * inward_dist(ax, ay, bx, by),
            sgn * inward_dist(bx, by, cx, cy),
            sgn * inward_dist(cx, cy, ax, ay))
    return -d


def sd_segment(px, py, ax, ay, bx, by):
    vx, vy = bx - ax, by - ay
    wx, wy = px - ax, py - ay
    t = (wx * vx + wy * vy) / (vx * vx + vy * vy)
    t = 0.0 if t < 0.0 else 1.0 if t > 1.0 else t
    return math.hypot(wx - t * vx, wy - t * vy)


def smoothstep(e0, e1, x):
    t = clamp((x - e0) / (e1 - e0))
    return t * t * (3.0 - 2.0 * t)


def mix(a, b, t):
    return (a[0] + (b[0] - a[0]) * t,
            a[1] + (b[1] - a[1]) * t,
            a[2] + (b[2] - a[2]) * t)


# --------------------------------------------------------------------------
# Scene description
# --------------------------------------------------------------------------
C_TOP_LEFT = (0.255, 0.510, 0.365)     # #41825d-ish moss highlight
C_BOTTOM_RIGHT = (0.118, 0.243, 0.192)  # #1e3e31 deep moss
C_GLOW = (0.360, 0.620, 0.450)          # soft radial glow
C_SHADOW = (0.063, 0.145, 0.110)        # bubble drop shadow
C_BUBBLE = (0.996, 0.996, 0.984)        # warm white
C_LEAF = (0.184, 0.365, 0.263)          # #2f5d43 primary green
C_VEIN = (0.976, 0.984, 0.965)

# Bubble geometry
BUB_CX, BUB_CY = 0.500, 0.452
BUB_HW, BUB_HH, BUB_R = 0.288, 0.212, 0.112
TAIL = ((0.285, 0.625), (0.300, 0.800), (0.455, 0.648))

# Leaf geometry (local frame: x along the leaf, y across it)
LEAF_CX, LEAF_CY = 0.500, 0.442
LEAF_ANGLE = math.radians(-42.0)
LEAF_COS = math.cos(LEAF_ANGLE)
LEAF_SIN = math.sin(LEAF_ANGLE)
LEAF_R = 0.190
LEAF_C = 0.085  # circle centres at (0, +-c) in leaf-local space

# Vein segments in leaf-local space: (x0, y0, x1, y1, half-thickness)
VEINS = (
    (-0.105, 0.000, 0.135, 0.000, 0.0105),   # midrib
    (-0.030, 0.000, 0.026, -0.060, 0.0080),
    (-0.030, 0.000, 0.026, 0.060, 0.0080),
    (0.040, 0.000, 0.092, -0.048, 0.0075),
    (0.040, 0.000, 0.092, 0.048, 0.0075),
)


def sample(px, py):
    """Return the RGB colour at unit-space point (px, py)."""
    # --- background: diagonal gradient + radial glow ---------------------
    t = clamp((px + py) * 0.5 * 1.08 - 0.04)
    t = t * t * (3.0 - 2.0 * t) * 0.55 + t * 0.45
    col = mix(C_TOP_LEFT, C_BOTTOM_RIGHT, t)
    gx, gy = px - 0.26, py - 0.18
    glow = clamp(1.0 - math.hypot(gx, gy) / 0.72)
    col = mix(col, C_GLOW, glow * glow * 0.34)

    # --- bubble + tail signed distance -----------------------------------
    sd_bubble = sd_round_rect(px, py, BUB_CX, BUB_CY, BUB_HW, BUB_HH, BUB_R)
    sd_tail = sd_triangle(px, py, *TAIL[0], *TAIL[1], *TAIL[2])
    # round the tail corners slightly
    sd_tail = sd_tail - 0.018
    sd_shape = sd_bubble if sd_bubble < sd_tail else sd_tail

    # soft drop shadow behind the bubble
    sd_shadow = sd_shape + 0.020
    sh = 1.0 - smoothstep(-0.015, 0.085, sd_shadow)
    if sh > 0.0:
        col = mix(col, C_SHADOW, sh * 0.34)

    if sd_shape > 0.0:
        return col

    # --- bubble fill (subtle top-to-bottom sheen) ------------------------
    bt = clamp((py - (BUB_CY - BUB_HH)) / (BUB_HH * 2.0))
    col = mix(C_BUBBLE, (0.955, 0.965, 0.945), bt * 0.5)

    # --- leaf (local rotated frame) --------------------------------------
    dx, dy = px - LEAF_CX, py - LEAF_CY
    lx = dx * LEAF_COS + dy * LEAF_SIN
    ly = -dx * LEAF_SIN + dy * LEAF_COS
    sd_leaf = max(math.hypot(lx, ly - LEAF_C), math.hypot(lx, ly + LEAF_C)) - LEAF_R

    # subtle drop shadow under the leaf
    if sd_leaf < 0.03:
        lsh = 1.0 - smoothstep(-0.010, 0.030, sd_leaf + 0.014)
        if lsh > 0.0:
            col = mix(col, (0.70, 0.77, 0.72), lsh * 0.30)

    if sd_leaf <= 0.0:
        # gentle leaf gradient along its axis
        lt = clamp(lx / 0.19 * 0.5 + 0.5)
        col = mix((0.125, 0.290, 0.203), (0.196, 0.392, 0.283), lt)
        # veins carved in warm white
        for (x0, y0, x1, y1, thick) in VEINS:
            d = sd_segment(lx, ly, x0, y0, x1, y1)
            cov = 1.0 - smoothstep(thick * 0.55, thick * 1.55, d)
            if cov > 0.0:
                col = mix(col, C_VEIN, cov * 0.94)
    return col


def render(size, supersample=3):
    """Rasterise one icon at `size` x `size` with box-filtered supersampling."""
    n = supersample
    inv = 1.0 / (n * n)
    offs = [(i + 0.5) / n for i in range(n)]
    out = bytearray(size * size * 3)
    o = 0
    inv_size = 1.0 / size
    for y in range(size):
        fy = y * inv_size
        for x in range(size):
            fx = x * inv_size
            r = g = b = 0.0
            for oy in offs:
                py = fy + oy * inv_size
                for ox in offs:
                    px = fx + ox * inv_size
                    cr, cg, cb = sample(px, py)
                    r += cr
                    g += cg
                    b += cb
            r *= inv
            g *= inv
            b *= inv
            out[o] = int(clamp(r) * 255.0 + 0.5)
            out[o + 1] = int(clamp(g) * 255.0 + 0.5)
            out[o + 2] = int(clamp(b) * 255.0 + 0.5)
            o += 3
    return out


# name -> pixel size
VARIANTS = [
    ("AppIcon-1024.png", 1024),
    ("AppIcon60x60@2x.png", 120),
    ("AppIcon60x60@3x.png", 180),
    ("AppIcon60x60.png", 60),
    ("AppIcon76x76.png", 76),
    ("AppIcon76x76@2x~ipad.png", 152),
    ("AppIcon83.5x83.5@2x~ipad.png", 167),
    ("AppIcon40x40@2x.png", 80),
    ("AppIcon40x40@3x.png", 120),
    ("AppIcon29x29.png", 29),
    ("AppIcon29x29@2x.png", 58),
    ("AppIcon29x29@3x.png", 87),
    ("AppIcon20x20@2x.png", 40),
    ("AppIcon20x20@3x.png", 60),
]


def main():
    ap = argparse.ArgumentParser(description="Generate Moss Desk iOS icons")
    ap.add_argument("--out", default=os.path.join(os.path.dirname(os.path.abspath(__file__)),
                                                  "..", "resources", "Icons"))
    ap.add_argument("--supersample", type=int, default=3)
    ap.add_argument("--only", default="", help="comma separated variant names to (re)build")
    args = ap.parse_args()

    outdir = os.path.abspath(args.out)
    os.makedirs(outdir, exist_ok=True)
    only = set(x.strip() for x in args.only.split(",") if x.strip())

    # Render each distinct pixel size once and reuse it for duplicate sizes.
    cache = {}
    for name, size in VARIANTS:
        if only and name not in only:
            continue
        path = os.path.join(outdir, name)
        if not only and os.path.exists(path) and os.path.getsize(path) > 0:
            # already generated; keep the checked-in asset (fast, idempotent builds)
            print("keep   %-32s %4dpx" % (name, size))
            continue
        if size not in cache:
            cache[size] = render(size, args.supersample)
        write_png(path, size, cache[size])
        print("write  %-32s %4dpx  %d bytes" % (name, size, os.path.getsize(path)))
    print("icons in", outdir)


if __name__ == "__main__":
    sys.exit(main())
