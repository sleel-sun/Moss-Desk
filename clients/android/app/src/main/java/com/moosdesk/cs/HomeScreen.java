package com.moosdesk.cs;

import android.content.Context;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.TextView;

/** 主框架：底部 5 个 Tab（会话 / 联系人 / 知识库 / 数据 / 我的）+ 未读总数角标 + 切换动效。 */
public class HomeScreen extends Screen {
    private static final String[] LABELS = {"会话", "联系人", "知识库", "数据", "我的"};
    private static final int[] ICONS = {
            R.drawable.ic_inbox, R.drawable.ic_users, R.drawable.ic_book, R.drawable.ic_chart, R.drawable.ic_user
    };

    private FrameLayout contentHost;
    private Tab[] tabs;
    private int index = 0;
    private final FrameLayout[] iconWraps = new FrameLayout[5];
    private final ImageView[] tabIcons = new ImageView[5];
    private final TextView[] tabLabels = new TextView[5];
    private TextView badge;
    private boolean permissionAsked = false;

    public HomeScreen(MainActivity m) {
        super(m);
    }

    @Override
    protected View build() {
        LinearLayout root = Ui.column(c);
        root.setBackgroundColor(Ui.PAPER);

        contentHost = new FrameLayout(c);
        root.addView(contentHost, new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, 0, 1f));

        View line = new View(c);
        line.setBackgroundColor(Ui.LINE_SOFT);
        root.addView(line, new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, Ui.dp(c, 1)));

        LinearLayout bar = Ui.row(c);
        bar.setBackgroundColor(Ui.CARD);
        bar.setPadding(Ui.dp(c, 6), Ui.dp(c, 6), Ui.dp(c, 6), Ui.dp(c, 7));
        for (int i = 0; i < 5; i++) {
            final int idx = i;
            LinearLayout item = Ui.column(c);
            item.setGravity(Gravity.CENTER_HORIZONTAL);
            item.setMinimumHeight(Ui.dp(c, 48));
            item.setPadding(Ui.dp(c, 2), Ui.dp(c, 3), Ui.dp(c, 2), Ui.dp(c, 1));
            item.setBackground(Ui.pressable(c, 0x00000000, 0));
            item.setClickable(true);
            item.setFocusable(true);
            item.setOnClickListener(new View.OnClickListener() {
                @Override
                public void onClick(View v) {
                    switchTab(idx);
                }
            });
            LinearLayout.LayoutParams ilp = new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f);
            item.setLayoutParams(ilp);

            FrameLayout wrap = new FrameLayout(c);
            ImageView icon = new ImageView(c);
            icon.setImageResource(ICONS[i]);
            icon.setScaleType(ImageView.ScaleType.FIT_CENTER);
            wrap.addView(icon, new FrameLayout.LayoutParams(Ui.dp(c, 22), Ui.dp(c, 22), Gravity.CENTER));
            item.addView(wrap, new LinearLayout.LayoutParams(Ui.dp(c, 50), Ui.dp(c, 28)));
            iconWraps[i] = wrap;
            tabIcons[i] = icon;

            TextView label = new TextView(c);
            label.setText(LABELS[i]);
            label.setTypeface(Ui.MEDIUM);
            label.setTextSize(TypedValue.COMPLEX_UNIT_SP, 11);
            label.setGravity(Gravity.CENTER);
            label.setIncludeFontPadding(false);
            label.setPadding(0, Ui.dp(c, 4), 0, 0);
            item.addView(label);
            tabLabels[i] = label;

            TextView b = new TextView(c);
            b.setTextSize(TypedValue.COMPLEX_UNIT_SP, 9);
            b.setTypeface(Ui.BOLD);
            b.setTextColor(0xFFFFFFFF);
            b.setGravity(Gravity.CENTER);
            b.setIncludeFontPadding(false);
            b.setMinWidth(Ui.dp(c, 17));
            b.setPadding(Ui.dp(c, 4), 0, Ui.dp(c, 4), 0);
            b.setBackground(Ui.round(c, Ui.CORAL, 9));
            b.setVisibility(View.GONE);
            FrameLayout.LayoutParams blp = new FrameLayout.LayoutParams(
                    FrameLayout.LayoutParams.WRAP_CONTENT, Ui.dp(c, 17));
            blp.gravity = Gravity.TOP | Gravity.END;
            blp.topMargin = -Ui.dp(c, 2);
            b.setTag("tab_badge");
            wrap.addView(b, blp);
            if (i == 0) {
                badge = b;
            }

            bar.addView(item);
        }
        root.addView(bar, new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT));

        tabs = new Tab[]{
                new InboxTab(this), new ContactsTab(this), new KnowledgeTab(this), new AnalyticsTab(this), new MeTab(this)
        };
        index = 0;
        mountTab(0, false);
        styleTabs();
        return root;
    }

    /** 切换底栏页面。 */
    public void switchTab(int idx) {
        if (idx < 0 || idx > 4) {
            return;
        }
        Tab old = tabs[index];
        if (idx == index) {
            if (old != null) {
                old.onShow();
            }
            return;
        }
        if (old != null) {
            old.onHide();
        }
        index = idx;
        mountTab(idx, true);
        styleTabs();
        Tab t = tabs[idx];
        if (t != null) {
            t.onShow();
        }
    }

    private void mountTab(int idx, boolean animate) {
        contentHost.removeAllViews();
        Tab t = tabs[idx];
        if (t == null) {
            return;
        }
        View v = t.root();
        contentHost.addView(v, new FrameLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.MATCH_PARENT));
        if (animate) {
            v.setAlpha(0f);
            v.setTranslationY(Ui.dp(c, 8));
            v.animate().alpha(1f).translationY(0f).setDuration(170).start();
        }
    }

    public int currentIndex() {
        return index;
    }

    private void styleTabs() {
        for (int i = 0; i < 5; i++) {
            boolean sel = i == index;
            iconWraps[i].setBackground(sel ? Ui.round(c, Ui.FOREST_SOFT, 14) : null);
            tabIcons[i].setColorFilter(sel ? Ui.FOREST : Ui.INK3);
            tabLabels[i].setTextColor(sel ? Ui.FOREST : Ui.INK3);
            tabLabels[i].setTypeface(sel ? Ui.BOLD : Ui.MEDIUM);
        }
    }

    private void refreshBadge() {
        if (badge == null) {
            return;
        }
        int n = AppState.totalUnread();
        if (n > 0) {
            badge.setVisibility(View.VISIBLE);
            badge.setText(n > 99 ? "99+" : String.valueOf(n));
        } else {
            badge.setVisibility(View.GONE);
        }
    }

    @Override
    public void onShow() {
        refreshBadge();
        Tab t = tabs[index];
        if (t != null) {
            t.onShow();
        }
        if (!permissionAsked) {
            permissionAsked = true;
            m.maybeAskNotificationPermission();
        }
    }

    @Override
    public void onHide() {
        Tab t = tabs[index];
        if (t != null) {
            t.onHide();
        }
    }

    @Override
    public void onStateChanged() {
        refreshBadge();
        Tab t = tabs[index];
        if (t != null) {
            t.onStateChanged();
        }
    }

    @Override
    public void onResumeScreen() {
        refreshBadge();
        Tab t = tabs[index];
        if (t != null) {
            t.onShow();
        }
    }

    @Override
    public boolean onBack() {
        if (index != 0) {
            switchTab(0);
            return true;
        }
        return false;
    }
}
