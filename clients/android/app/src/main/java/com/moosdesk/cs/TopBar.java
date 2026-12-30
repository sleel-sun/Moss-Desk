package com.moosdesk.cs;

import android.content.Context;
import android.text.TextUtils;
import android.view.Gravity;
import android.view.View;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;

/** 统一的二级页面顶部栏：返回按钮 44dp + 标题/副标题 + 右侧动作按钮槽位。 */
public final class TopBar {
    private TopBar() {
    }

    public static LinearLayout create(Context c, String title, String subtitle, Runnable onBack) {
        LinearLayout bar = Ui.row(c);
        bar.setGravity(Gravity.CENTER_VERTICAL);
        bar.setBackgroundColor(Ui.PAPER);
        bar.setPadding(Ui.dp(c, 6), Ui.dp(c, 8), Ui.dp(c, 10), Ui.dp(c, 8));
        bar.setTag("topbar");
        if (onBack != null) {
            FrameLayout back = Ui.iconButton(c, R.drawable.ic_back, Ui.INK, 44, 22, onBack);
            back.setTag("topbar_back");
            back.setContentDescription("返回");
            bar.addView(back);
        } else {
            bar.addView(Ui.hSpacer(c, 10));
        }
        LinearLayout col = Ui.column(c);
        TextView t = Ui.text(c, title, 18, Ui.INK, Ui.BOLD);
        t.setSingleLine(true);
        t.setEllipsize(TextUtils.TruncateAt.END);
        t.setTag("topbar_title");
        col.addView(t);
        if (subtitle != null && !subtitle.isEmpty()) {
            TextView s = Ui.text(c, subtitle, 12, Ui.INK3, Ui.SANS);
            s.setSingleLine(true);
            s.setEllipsize(TextUtils.TruncateAt.END);
            s.setPadding(0, Ui.dp(c, 1), 0, 0);
            s.setTag("topbar_sub");
            col.addView(s);
        }
        bar.addView(col, new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f));
        return bar;
    }

    public static void addAction(LinearLayout bar, View action) {
        if (bar != null && action != null) {
            LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT);
            lp.leftMargin = Ui.dp(bar.getContext(), 2);
            bar.addView(action, lp);
        }
    }
}
