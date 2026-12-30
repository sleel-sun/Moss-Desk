package com.moosdesk.cs;

import android.app.Activity;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.animation.DecelerateInterpolator;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import java.util.ArrayList;

/**
 * 底部抽屉（Bottom Sheet）：圆角顶部、拖拽把手、标题与关闭按钮、遮罩点击关闭、返回键逐层关闭。
 * 键盘弹出时随内容区上移（Activity 使用 adjustResize）。
 */
public final class Sheet {
    private static final ArrayList<Sheet> STACK = new ArrayList<>();

    private final Activity activity;
    private final FrameLayout wrapper;
    private final LinearLayout container;
    private final ScrollView scroll;
    private boolean closed;

    private Sheet(Activity a, FrameLayout wrapper, LinearLayout container, ScrollView scroll) {
        this.activity = a;
        this.wrapper = wrapper;
        this.container = container;
        this.scroll = scroll;
    }

    /** 普通高度（内容自适应），标题可空（自定义头部）。 */
    public static Sheet show(Activity a, String title, View content) {
        return show(a, title, content, false);
    }

    /** tall=true 时抽屉占屏高 82%，内容可滚动（适合长列表/搜索）。 */
    public static Sheet show(Activity a, String title, View content, boolean tall) {
        return build(a, title, content, tall, true, false);
    }

    /** 无标题栏的纯内容抽屉（自定义布局自带关闭/把手）。 */
    public static Sheet raw(Activity a, View content, boolean tall) {
        return build(a, null, content, tall, false, true);
    }

    private static Sheet build(Activity a, String title, View content, boolean tall, boolean header, boolean handleOnly) {
        FrameLayout overlay = MainActivity.overlay();
        if (a == null || a.isFinishing() || overlay == null) {
            return null;
        }
        final FrameLayout wrapper = new FrameLayout(a);
        wrapper.setLayoutParams(new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        wrapper.setClickable(true);

        View scrim = new View(a);
        scrim.setBackgroundColor(Ui.SCRIM);
        scrim.setLayoutParams(new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        wrapper.addView(scrim);

        final LinearLayout container = new LinearLayout(a);
        container.setOrientation(LinearLayout.VERTICAL);
        container.setBackground(Ui.topRound(a, Ui.CARD, 20));
        container.setElevation(Ui.dp(a, 16));
        container.setClickable(true);
        int screenH = Ui.screenHeight(a);
        int height = tall ? Math.round(screenH * 0.82f) : ViewGroup.LayoutParams.WRAP_CONTENT;
        FrameLayout.LayoutParams clp = new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, height, Gravity.BOTTOM);
        container.setLayoutParams(clp);
        container.setClipToOutline(true);

        // 拖拽把手
        View handle = new View(a);
        handle.setBackground(Ui.round(a, Ui.LINE, 999));
        LinearLayout.LayoutParams hlp = new LinearLayout.LayoutParams(Ui.dp(a, 36), Ui.dp(a, 4));
        hlp.topMargin = Ui.dp(a, 10);
        hlp.bottomMargin = Ui.dp(a, 6);
        hlp.gravity = Gravity.CENTER_HORIZONTAL;
        container.addView(handle, hlp);

        FrameLayout closeBtn = null;
        if (header) {
            LinearLayout head = Ui.row(a);
            head.setPadding(Ui.dp(a, 20), Ui.dp(a, 4), Ui.dp(a, 8), Ui.dp(a, 6));
            TextView t = Ui.text(a, title == null ? "" : title, 18, Ui.INK, Ui.BOLD);
            head.addView(t, Ui.lp(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
            closeBtn = Ui.iconButton(a, R.drawable.ic_close, Ui.INK3, 36, 18, null);
            head.addView(closeBtn);
            container.addView(head, Ui.match());
        } else if (!handleOnly) {
            container.addView(Ui.space(a, 4));
        }

        ScrollView sv = new ScrollView(a);
        sv.setFillViewport(false);
        sv.setClipToPadding(false);
        sv.setVerticalScrollBarEnabled(false);
        sv.setOverScrollMode(View.OVER_SCROLL_NEVER);
        LinearLayout.LayoutParams slp = tall
                ? new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f)
                : new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        sv.setLayoutParams(slp);
        if (content != null) {
            if (content.getLayoutParams() != null) {
                sv.addView(content, new ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
            } else {
                sv.addView(content, new ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
            }
        }
        container.addView(sv);

        // 底部安全留白
        View bottomPad = new View(a);
        bottomPad.setLayoutParams(new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, Ui.dp(a, 18)));
        container.addView(bottomPad);

        wrapper.addView(container);
        overlay.addView(wrapper);

        final Sheet sheet = new Sheet(a, wrapper, container, sv);
        scrim.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                sheet.dismiss();
            }
        });
        if (closeBtn != null) {
            closeBtn.setOnClickListener(new View.OnClickListener() {
                @Override
                public void onClick(View v) {
                    sheet.dismiss();
                }
            });
        }
        wrapper.setAlpha(0f);
        container.setTranslationY(Ui.dp(a, 48));
        wrapper.animate().alpha(1f).setDuration(180).start();
        container.animate().translationY(0f).setDuration(240).setInterpolator(new DecelerateInterpolator()).start();
        STACK.add(sheet);
        return sheet;
    }

    public View contentHost() {
        return scroll;
    }

    /** 抽屉内内容高度变化后调用（非 tall 模式会自适应）。 */
    public void requestLayoutPass() {
        container.requestLayout();
    }

    public boolean isClosed() {
        return closed;
    }

    public void dismiss() {
        if (closed) {
            return;
        }
        closed = true;
        STACK.remove(this);
        if (container.getParent() == null) {
            return;
        }
        Ui.hideKeyboard(activity);
        container.animate().translationY(Ui.dp(activity, 64)).setDuration(180).start();
        wrapper.animate().alpha(0f).setDuration(180).withEndAction(new Runnable() {
            @Override
            public void run() {
                ViewGroup parent = (ViewGroup) wrapper.getParent();
                if (parent != null) {
                    parent.removeView(wrapper);
                }
            }
        }).start();
    }

    /** 关闭最上层抽屉；返回是否消费了返回键。 */
    public static boolean dismissTop() {
        if (STACK.isEmpty()) {
            return false;
        }
        Sheet top = STACK.get(STACK.size() - 1);
        top.dismiss();
        return true;
    }

    public static boolean hasOpen() {
        return !STACK.isEmpty();
    }

    public static void dismissAll() {
        while (!STACK.isEmpty()) {
            STACK.get(STACK.size() - 1).dismiss();
        }
    }

    // ------------------------------------------------------------ 常用抽屉内容：列表行 / 表单
    /** 抽屉菜单行：左侧图标（可空）+ 标题 + 副标题 + 右侧箭头/勾选。 */
    public static LinearLayout menuRow(Activity a, int iconRes, String title, String subtitle, boolean checked, int iconTint, final Runnable onClick) {
        LinearLayout row = Ui.row(a);
        row.setPadding(Ui.dp(a, 20), Ui.dp(a, 13), Ui.dp(a, 20), Ui.dp(a, 13));
        row.setBackground(Ui.ripple(a, Ui.round(a, 0x00000000, 0), 0, 0x1416352B));
        row.setClickable(true);
        row.setFocusable(true);
        if (iconRes != 0) {
            row.addView(Ui.icon(a, iconRes, iconTint, 20));
            row.addView(Ui.hSpacer(a, 12));
        }
        LinearLayout col = Ui.column(a);
        TextView t = Ui.text(a, title, 15, Ui.INK, Ui.MEDIUM);
        col.addView(t);
        if (subtitle != null && !subtitle.isEmpty()) {
            TextView s = Ui.text(a, subtitle, 12, Ui.INK3, Ui.SANS);
            s.setPadding(0, Ui.dp(a, 2), 0, 0);
            col.addView(s);
        }
        row.addView(col, Ui.lp(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
        if (checked) {
            row.addView(Ui.icon(a, R.drawable.ic_check, Ui.FOREST, 18));
        } else {
            row.addView(Ui.icon(a, R.drawable.ic_chevron_right, Ui.INK4, 16));
        }
        if (onClick != null) {
            row.setOnClickListener(new View.OnClickListener() {
                @Override
                public void onClick(View v) {
                    onClick.run();
                }
            });
        }
        return row;
    }

    /** 抽屉内的小标题分隔。 */
    public static TextView groupLabel(Activity a, String label) {
        TextView tv = Ui.kicker(a, label);
        tv.setPadding(Ui.dp(a, 20), Ui.dp(a, 14), Ui.dp(a, 20), Ui.dp(a, 6));
        return tv;
    }

    /** 抽屉内的块状提示（例如 AI 摘要）。 */
    public static TextView noteBox(Activity a, String text, int bg, int fg) {
        TextView tv = Ui.text(a, text, 14, fg, Ui.SANS);
        tv.setBackground(Ui.round(a, bg, 12));
        tv.setPadding(Ui.dp(a, 14), Ui.dp(a, 12), Ui.dp(a, 14), Ui.dp(a, 12));
        tv.setLineSpacing(0f, 1.35f);
        return tv;
    }
}
