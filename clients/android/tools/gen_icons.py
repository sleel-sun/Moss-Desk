#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Moss Desk 原生 Android 自绘矢量图标生成器（纯标准库）。

统一 24x24 viewport、24dp、线宽 1.8、圆头圆角、描边色 #FF000000（运行时由 ImageView tint）。
生成 res/drawable/ic_*.xml。同时保留旧壳的 ic_stat_leaf / ic_gear（通知小图标与齿轮）。
"""
import os

HERE = os.path.dirname(os.path.abspath(__file__))
RES = os.path.normpath(os.path.join(HERE, "..", "app", "src", "main", "res"))

STROKE = "#FF000000"
FILL = "#FF000000"


def circle(cx, cy, r):
    return "M%s,%s a%s,%s 0 1,0 %s,0 a%s,%s 0 1,0 -%s,0" % (
        cx - r, cy, r, r, 2 * r, r, r, 2 * r)


def dot(cx, cy, r):
    return "M%s,%s a%s,%s 0 1,0 %s,0 a%s,%s 0 1,0 -%s,0" % (
        cx - r, cy, r, r, 2 * r, r, r, 2 * r)


# name: (paths, filled)  —— paths 为 "M ..." 字符串列表；filled=True 时整枚图标填充（无描边）
ICONS = {
    # ---- 底部 Tab ----
    "inbox": ([
        "M4 5 Q4 4 5 4 L19 4 Q20 4 20 5 L20 15 Q20 16 19 16 L9 16 L4.5 19.5 L4.5 16 Q4 16 4 15 Z",
        "M8 8.5 L16 8.5",
        "M8 11.8 L13 11.8",
    ], False),
    "users": ([
        circle(9, 8, 3.2),
        "M3 19.5 C3 16.5 5.7 15 9 15 C12.3 15 15 16.5 15 19.5",
        circle(17.4, 9.2, 2.4),
        "M16.8 14.5 C19.4 14.8 21 16.4 21 19.5",
    ], False),
    "book": ([
        "M4 5.5 C6.8 4.4 9.5 4.4 12 5.5 C14.5 4.4 17.2 4.4 20 5.5 L20 19 C17.2 17.9 14.5 17.9 12 19 C9.5 17.9 6.8 17.9 4 19 Z",
        "M12 5.5 L12 19",
    ], False),
    "chart": ([
        "M4 4 L4 20 L20 20",
        "M8 16 L8 11.5",
        "M12 16 L12 7.5",
        "M16 16 L16 13.5",
    ], False),
    "user": ([
        circle(12, 8, 3.6),
        "M4.8 20 C4.8 16.5 7.8 14.5 12 14.5 C16.2 14.5 19.2 16.5 19.2 20",
    ], False),
    # ---- 通用操作 ----
    "search": ([circle(11, 11, 6.6), "M15.8 15.8 L20.5 20.5"], False),
    "send": (["M20.5 3.5 L3.5 10.5 L10 13.5 L13 20 Z", "M10 13.5 L20.5 3.5"], False),
    "attach": ([
        "M19.5 11.5 L11.8 19.2 A4.3 4.3 0 0 1 5.7 13.1 L13.6 5.2 A2.9 2.9 0 0 1 17.7 9.3 L9.9 17.1 A1.5 1.5 0 0 1 7.8 15 L15 7.8",
    ], False),
    "camera": ([
        "M4 8.5 Q4 7.5 5 7.5 L7.3 7.5 L8.8 5 L15.2 5 L16.7 7.5 L19 7.5 Q20 7.5 20 8.5 L20 18.5 Q20 19.5 19 19.5 L5 19.5 Q4 19.5 4 18.5 Z",
        circle(12, 13.2, 3.2),
    ], False),
    "image": ([
        "M5 4.5 L19 4.5 Q20.5 4.5 20.5 6 L20.5 18 Q20.5 19.5 19 19.5 L5 19.5 Q3.5 19.5 3.5 18 L3.5 6 Q3.5 4.5 5 4.5 Z",
        circle(9, 9.5, 1.6),
        "M4.5 17 L9 12.5 L12.5 16 L15 13.5 L20 18.5",
    ], False),
    "file": (["M6 3.5 L14 3.5 L18 7.5 L18 20.5 L6 20.5 Z", "M14 3.5 L14 7.5 L18 7.5"], False),
    "star": ([
        "M12 3.8 L14.6 9.1 L20.4 9.9 L16.2 14 L17.2 19.8 L12 17.1 L6.8 19.8 L7.8 14 L3.6 9.9 L9.4 9.1 Z",
    ], False),
    "star_filled": ([
        "M12 3.8 L14.6 9.1 L20.4 9.9 L16.2 14 L17.2 19.8 L12 17.1 L6.8 19.8 L7.8 14 L3.6 9.9 L9.4 9.1 Z",
    ], True),
    "back": (["M14.5 5.5 L8 12 L14.5 18.5"], False),
    "more": ([dot(5, 12, 1.5), dot(12, 12, 1.5), dot(19, 12, 1.5)], True),
    "close": (["M6 6 L18 18", "M18 6 L6 18"], False),
    "check": (["M5 12.5 L9.5 17 L19 7.5"], False),
    "plus": (["M12 5 L12 19", "M5 12 L19 12"], False),
    "trash": ([
        "M4.5 7 L19.5 7", "M9 7 L9 4.5 L15 4.5 L15 7",
        "M6.8 7 L7.8 20 L16.2 20 L17.2 7", "M10.2 10.5 L10.2 16.5", "M13.8 10.5 L13.8 16.5",
    ], False),
    "edit": (["M4 20 L4.8 16.2 L15.8 5.2 L18.8 8.2 L7.8 19.2 Z", "M13.6 7.4 L16.6 10.4"], False),
    "bolt": (["M13.2 3 L5.2 13.6 L10.6 13.6 L9.6 21 L18.8 10.4 L13.2 10.4 Z"], False),
    "bell": ([
        "M6 17.2 L18 17.2 L16.4 14.8 L16.4 10.2 A4.4 4.4 0 0 0 7.6 10.2 L7.6 14.8 Z",
        "M10 20 A2 2 0 0 0 14 20",
    ], False),
    "server": ([
        "M5 4.5 L19 4.5 Q20 4.5 20 5.5 L20 9.5 Q20 10.5 19 10.5 L5 10.5 Q4 10.5 4 9.5 L4 5.5 Q4 4.5 5 4.5 Z",
        "M5 13.5 L19 13.5 Q20 13.5 20 14.5 L20 18.5 Q20 19.5 19 19.5 L5 19.5 Q4 19.5 4 18.5 L4 14.5 Q4 13.5 5 13.5 Z",
        dot(7.4, 7.5, 0.9),
        dot(7.4, 16.5, 0.9),
    ], False),
    "lock": ([
        "M6 11 L18 11 Q19 11 19 12 L19 19 Q19 20 18 20 L6 20 Q5 20 5 19 L5 12 Q5 11 6 11 Z",
        "M8.2 11 L8.2 8 A3.8 3.8 0 0 1 15.8 8 L15.8 11",
        circle(12, 15.5, 1.2),
    ], False),
    "logout": (["M10 4 L5 4 L5 20 L10 20", "M15 8 L19 12 L15 16", "M9 12 L19 12"], False),
    "filter": (["M4 6.5 L20 6.5", "M7 12 L17 12", "M10 17.5 L14 17.5"], False),
    "chevron_right": (["M9 5.5 L15.5 12 L9 18.5"], False),
    "chevron_down": (["M5.5 9 L12 15.5 L18.5 9"], False),
    "arrow_up": (["M12 19 L12 5", "M6.5 10.5 L12 5 L17.5 10.5"], False),
    "arrow_down": (["M12 5 L12 19", "M6.5 13.5 L12 19 L17.5 13.5"], False),
    "mail": ([
        "M4 6 L20 6 Q21 6 21 7 L21 17 Q21 18 20 18 L4 18 Q3 18 3 17 L3 7 Q3 6 4 6 Z",
        "M3.5 7 L12 13.2 L20.5 7",
    ], False),
    "phone": ([
        "M6.2 3.5 L9.5 3.5 L11.3 8 L9 9.8 C10.2 12.2 12.3 14.3 14.7 15.5 L16.5 13.2 L21 15 L21 18.3 A2 2 0 0 1 18.9 20.4 C11 19.8 4.7 13.5 4.1 5.6 A2 2 0 0 1 6.2 3.5 Z",
    ], False),
    "pin": ([
        "M12 21 C12 21 18 15.3 18 10.2 A6 6 0 0 0 6 10.2 C6 15.3 12 21 12 21 Z",
        circle(12, 10.2, 2.2),
    ], False),
    "clock": ([circle(12, 12, 8.4), "M12 7.2 L12 12.2 L15.5 14.2"], False),
    "refresh": (["M20 12 A8 8 0 1 1 17.7 6.4", "M20 4.2 L20 8.8 L15.4 8.8"], False),
    "sparkle": ([
        "M12 3.2 L13.7 8.5 L19 10.2 L13.7 11.9 L12 17.2 L10.3 11.9 L5 10.2 L10.3 8.5 Z",
        "M18.6 15.4 L19.2 17.2 L21 17.8 L19.2 18.4 L18.6 20.2 L18 18.4 L16.2 17.8 L18 17.2 Z",
    ], False),
    "warning": (["M12 4.2 L21 19.5 L3 19.5 Z", "M12 10 L12 14.2", dot(12, 16.8, 0.9)], False),
    "download": (["M12 4 L12 15", "M7.5 10.8 L12 15.3 L16.5 10.8", "M5 20 L19 20"], False),
    "share": (["M12 15 L12 4", "M8 8 L12 4 L16 8", "M5 12 L5 19 L19 19 L19 12"], False),
    "globe": ([
        circle(12, 12, 8.4),
        "M3.6 12 L20.4 12",
        "M12 3.6 C15 6.5 15 17.5 12 20.4",
        "M12 3.6 C9 6.5 9 17.5 12 20.4",
    ], False),
    "tag": (["M4 4 L11 4 L20 13 L13 20 L4 11 Z", circle(7.8, 7.8, 1.2)], False),
    "moon": (["M20 14.6 A8.6 8.6 0 1 1 9.4 4 A7 7 0 0 0 20 14.6 Z"], False),
    "crown": (["M4 18 L3 7.5 L8 11.5 L12 5 L16 11.5 L21 7.5 L20 18 Z"], False),
    "heart": ([
        "M12 20.2 C12 20.2 4.5 15.5 4.5 10 A4.2 4.2 0 0 1 12 7.4 A4.2 4.2 0 0 1 19.5 10 C19.5 15.5 12 20.2 12 20.2 Z",
    ], False),
    "eye": ([
        "M2.8 12 C2.8 12 6.2 5.6 12 5.6 C17.8 5.6 21.2 12 21.2 12 C21.2 12 17.8 18.4 12 18.4 C6.2 18.4 2.8 12 2.8 12 Z",
        circle(12, 12, 3),
    ], False),
    "eye_off": ([
        "M2.8 12 C2.8 12 6.2 5.6 12 5.6 C17.8 5.6 21.2 12 21.2 12 C21.2 12 17.8 18.4 12 18.4 C6.2 18.4 2.8 12 2.8 12 Z",
        circle(12, 12, 3),
        "M4 4 L20 20",
    ], False),
    "send_filled": (["M20.5 3.5 L3.5 10.5 L10 13.5 L13 20 Z"], True),
}

HEADER = """<?xml version="1.0" encoding="utf-8"?>
<!-- 由 tools/gen_icons.py 生成：24dp / 线宽 1.8 / 圆头圆角，运行时 tint。 -->
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="24dp"
    android:height="24dp"
    android:viewportWidth="24"
    android:viewportHeight="24">
"""


def main():
    out_dir = os.path.join(RES, "drawable")
    os.makedirs(out_dir, exist_ok=True)
    count = 0
    for name, (paths, filled) in sorted(ICONS.items()):
        parts = [HEADER]
        for d in paths:
            if filled:
                parts.append(
                    '    <path android:fillColor="%s" android:pathData="%s" />\n' % (FILL, d))
            else:
                parts.append(
                    '    <path android:fillColor="#00000000" android:strokeColor="%s" '
                    'android:strokeWidth="1.8" android:strokeLineCap="round" '
                    'android:strokeLineJoin="round" android:pathData="%s" />\n' % (STROKE, d))
        parts.append("</vector>\n")
        with open(os.path.join(out_dir, "ic_%s.xml" % name), "w", encoding="utf-8") as f:
            f.write("".join(parts))
        count += 1
    print("generated %d vector icons in %s" % (count, out_dir))


if __name__ == "__main__":
    main()
