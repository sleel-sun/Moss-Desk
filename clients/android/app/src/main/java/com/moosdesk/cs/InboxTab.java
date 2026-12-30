package com.moosdesk.cs;

import android.content.Context;
import android.text.Editable;
import android.text.TextWatcher;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.HorizontalScrollView;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.ScrollView;
import android.widget.TextView;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

/** 会话列表：筛选 chips（全部/我的/未读/已解决）、搜索、网站筛选、实时更新与空态。 */
public class InboxTab extends Tab {
    private static final String[] FILTER_KEYS = {"all", "mine", "unread", "resolved"};
    private static final String[] FILTER_LABELS = {"全部", "我的", "未读", "已解决"};
    private static final String[] STATUS_LABELS = {"待回复", "等待客户", "已解决"};
    private static final String[] STATUS_COLORS = {"open", "pending", "resolved"};

    private final TextView[] chipViews = new TextView[4];
    private LinearLayout siteChips;
    private HorizontalScrollView siteScroll;
    private LinearLayout searchRow;
    private EditText searchEt;
    private ScrollView scroll;
    private LinearLayout listBox;
    private LinearLayout stateBox;
    private ScrollView emptyScroll;
    private ProgressBar spinner;
    private View liveDot;
    private TextView liveText;

    private String filter = "all";
    private String siteFilter = "";
    private String query = "";
    private boolean searchOpen = false;
    private boolean refreshing = false;

    public InboxTab(HomeScreen home) {
        super(home);
    }

    @Override
    protected View build() {
        LinearLayout root = Ui.column(c);
        root.setBackgroundColor(Ui.PAPER);

        // ---- 顶栏 ----
        LinearLayout header = Ui.column(c);
        header.setPadding(Ui.dp(c, 20), Ui.dp(c, 14), Ui.dp(c, 8), 0);

        LinearLayout kickerRow = Ui.row(c);
        kickerRow.setGravity(Gravity.CENTER_VERTICAL);
        kickerRow.addView(Ui.kicker(c, "收件箱 / INBOX"));
        kickerRow.addView(new View(c), new LinearLayout.LayoutParams(0, 1, 1f));
        liveDot = new View(c);
        liveDot.setBackground(Ui.round(c, Ui.FOREST, 4));
        LinearLayout.LayoutParams dlp = new LinearLayout.LayoutParams(Ui.dp(c, 7), Ui.dp(c, 7));
        dlp.rightMargin = Ui.dp(c, 5);
        kickerRow.addView(liveDot, dlp);
        liveText = Ui.text(c, "实时", 10, Ui.INK3, Ui.MONO);
        kickerRow.addView(liveText);
        View lsp = new View(c);
        kickerRow.addView(lsp, new LinearLayout.LayoutParams(Ui.dp(c, 10), 1));
        header.addView(kickerRow);

        header.addView(Ui.space(c, 6));

        LinearLayout titleRow = Ui.row(c);
        titleRow.setGravity(Gravity.CENTER_VERTICAL);
        TextView title = Ui.text(c, "会话", 28, Ui.INK, Ui.BOLD);
        titleRow.addView(title);
        titleRow.addView(new View(c), new LinearLayout.LayoutParams(Ui.dp(c, 10), 1));
        final TextView ws = Ui.pill(c, AppState.workspaceName(), Ui.OAT, Ui.INK2);
        ws.setMaxWidth(Ui.dp(c, 150));
        ws.setEllipsize(android.text.TextUtils.TruncateAt.END);
        ws.setTag("inbox_workspace");
        titleRow.addView(ws);
        titleRow.addView(new View(c), new LinearLayout.LayoutParams(0, 1, 1f));

        spinner = new ProgressBar(c, null, android.R.attr.progressBarStyleSmall);
        spinner.setIndeterminate(true);
        spinner.setIndeterminateTintList(android.content.res.ColorStateList.valueOf(Ui.FOREST));
        spinner.setVisibility(View.GONE);
        LinearLayout.LayoutParams splp = new LinearLayout.LayoutParams(Ui.dp(c, 18), Ui.dp(c, 18));
        splp.rightMargin = Ui.dp(c, 4);
        titleRow.addView(spinner, splp);

        final FrameLayout searchBtn = Ui.iconButton(c, R.drawable.ic_search, Ui.INK, new Runnable() {
            @Override
            public void run() {
                toggleSearch();
            }
        });
        searchBtn.setTag("inbox_search_btn");
        titleRow.addView(searchBtn);
        FrameLayout refreshBtn = Ui.iconButton(c, R.drawable.ic_refresh, Ui.INK, new Runnable() {
            @Override
            public void run() {
                refresh();
            }
        });
        refreshBtn.setTag("inbox_refresh_btn");
        titleRow.addView(refreshBtn);
        header.addView(titleRow);

        // ---- 搜索框（可展开） ----
        searchRow = Ui.row(c);
        searchRow.setGravity(Gravity.CENTER_VERTICAL);
        searchRow.setPadding(0, Ui.dp(c, 4), Ui.dp(c, 12), 0);
        searchEt = Ui.searchInput(c, "搜索联系人、主题、消息、标签");
        searchEt.setTag("inbox_search_input");
        searchEt.setImeOptions(android.view.inputmethod.EditorInfo.IME_ACTION_SEARCH);
        searchEt.addTextChangedListener(new TextWatcher() {
            @Override
            public void beforeTextChanged(CharSequence s, int start, int count, int after) {
            }

            @Override
            public void onTextChanged(CharSequence s, int start, int before, int count) {
                query = s == null ? "" : s.toString();
                renderList();
            }

            @Override
            public void afterTextChanged(Editable s) {
            }
        });
        searchRow.addView(searchEt, new LinearLayout.LayoutParams(0, Ui.dp(c, 44), 1f));
        searchRow.addView(Ui.iconButton(c, R.drawable.ic_close, Ui.INK3, new Runnable() {
            @Override
            public void run() {
                closeSearch();
            }
        }));
        searchRow.setVisibility(View.GONE);
        header.addView(searchRow);

        // ---- 筛选 chips ----
        HorizontalScrollView chipScroll = new HorizontalScrollView(c);
        chipScroll.setHorizontalScrollBarEnabled(false);
        chipScroll.setOverScrollMode(View.OVER_SCROLL_NEVER);
        chipScroll.setClipToPadding(false);
        chipScroll.setPadding(0, Ui.dp(c, 12), 0, Ui.dp(c, 4));
        LinearLayout chipRow = Ui.row(c);
        chipRow.setPadding(Ui.dp(c, 20), 0, Ui.dp(c, 20), 0);
        for (int i = 0; i < 4; i++) {
            final int idx = i;
            TextView chip = Ui.chip(c, FILTER_LABELS[i], false);
            chip.setTag("inbox_chip_" + FILTER_KEYS[i]);
            chip.setOnClickListener(new View.OnClickListener() {
                @Override
                public void onClick(View v) {
                    filter = FILTER_KEYS[idx];
                    renderList();
                }
            });
            LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.WRAP_CONTENT, Ui.dp(c, 34));
            lp.rightMargin = Ui.dp(c, 8);
            chipRow.addView(chip, lp);
            chipViews[i] = chip;
        }
        chipScroll.addView(chipRow);
        header.addView(chipScroll);

        // ---- 网站筛选（多站点时显示） ----
        siteScroll = new HorizontalScrollView(c);
        siteScroll.setHorizontalScrollBarEnabled(false);
        siteScroll.setOverScrollMode(View.OVER_SCROLL_NEVER);
        siteScroll.setClipToPadding(false);
        siteScroll.setPadding(0, Ui.dp(c, 2), 0, Ui.dp(c, 6));
        siteChips = Ui.row(c);
        siteChips.setPadding(Ui.dp(c, 20), 0, Ui.dp(c, 20), 0);
        siteScroll.addView(siteChips);
        siteScroll.setVisibility(View.GONE);
        header.addView(siteScroll);

        root.addView(header, new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT));

        // ---- 列表主体 ----
        body:
        {
            FrameLayout bodyFrame = new FrameLayout(c);
            scroll = new ScrollView(c);
            scroll.setClipToPadding(false);
            scroll.setVerticalScrollBarEnabled(false);
            scroll.setOverScrollMode(View.OVER_SCROLL_NEVER);
            listBox = Ui.column(c);
            listBox.setPadding(0, Ui.dp(c, 4), 0, Ui.dp(c, 24));
            scroll.addView(listBox, new FrameLayout.LayoutParams(
                    FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.WRAP_CONTENT));
            bodyFrame.addView(scroll, new FrameLayout.LayoutParams(
                    FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));

            emptyScroll = new ScrollView(c);
            emptyScroll.setFillViewport(true);
            emptyScroll.setVerticalScrollBarEnabled(false);
            stateBox = Ui.column(c);
            stateBox.setGravity(Gravity.CENTER_HORIZONTAL);
            stateBox.setPadding(0, Ui.dp(c, 24), 0, Ui.dp(c, 24));
            emptyScroll.addView(stateBox, new FrameLayout.LayoutParams(
                    FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.WRAP_CONTENT));
            bodyFrame.addView(emptyScroll, new FrameLayout.LayoutParams(
                    FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));
            emptyScroll.setVisibility(View.GONE);

            root.addView(bodyFrame, new LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT, 0, 1f));
        }

        rebuildSiteChips();
        updateChips();
        return root;
    }

    private void rebuildSiteChips() {
        siteChips.removeAllViews();
        JSONArray sites = AppState.websites();
        boolean multi = sites != null && sites.length() > 1;
        siteScroll.setVisibility(multi ? View.VISIBLE : View.GONE);
        if (!multi) {
            siteFilter = "";
            return;
        }
        if (siteFilter.isEmpty()) {
            siteFilter = "all";
        }
        List<String[]> items = new ArrayList<String[]>();
        items.add(new String[]{"all", "全部网站"});
        for (int i = 0; i < sites.length(); i++) {
            JSONObject s = sites.optJSONObject(i);
            if (s == null) {
                continue;
            }
            items.add(new String[]{J.str(s, "id"), J.str(s, "name")});
        }
        for (int i = 0; i < items.size(); i++) {
            final String key = items.get(i)[0];
            boolean sel = key.equals(siteFilter);
            TextView chip = Ui.chip(c, (sel ? "● " : "") + items.get(i)[1], false);
            chip.setTextColor(sel ? Ui.FOREST : Ui.INK3);
            chip.setTypeface(sel ? Ui.MEDIUM : Ui.SANS);
            chip.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
            chip.setMinHeight(Ui.dp(c, 30));
            chip.setTag("inbox_site_" + key);
            chip.setBackground(sel
                    ? Ui.round(c, Ui.FOREST_SOFT, 999)
                    : Ui.ripple(c, Ui.round(c, 0x00000000, 999), 999, 0x1A1B2A24));
            chip.setOnClickListener(new View.OnClickListener() {
                @Override
                public void onClick(View v) {
                    siteFilter = key;
                    rebuildSiteChips();
                    renderList();
                }
            });
            LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.WRAP_CONTENT, Ui.dp(c, 30));
            lp.rightMargin = Ui.dp(c, 8);
            siteChips.addView(chip, lp);
        }
    }

    private void updateChips() {
        JSONArray all = AppState.conversations();
        int cAll = 0, cMine = 0, cUnread = 0, cResolved = 0;
        String me = AppState.memberId();
        if (all != null) {
            for (int i = 0; i < all.length(); i++) {
                JSONObject conv = all.optJSONObject(i);
                if (conv == null) {
                    continue;
                }
                if ("resolved".equals(J.str(conv, "status"))) {
                    cResolved++;
                } else {
                    cAll++;
                    if (me.equals(J.str(conv, "assignee"))) {
                        cMine++;
                    }
                    if (J.integer(conv, "unread", 0) > 0) {
                        cUnread++;
                    }
                }
            }
        }
        int[] counts = {cAll, cMine, cUnread, cResolved};
        for (int i = 0; i < 4; i++) {
            TextView chip = chipViews[i];
            if (chip == null) {
                continue;
            }
            boolean sel = FILTER_KEYS[i].equals(filter);
            chip.setText(FILTER_LABELS[i] + " " + counts[i]);
            chip.setTextColor(sel ? Ui.CREAM : Ui.INK2);
            chip.setTypeface(sel ? Ui.MEDIUM : Ui.SANS);
            chip.setBackground(sel
                    ? Ui.ripple(c, Ui.round(c, Ui.FOREST, 999), 999, 0x33FFFFFF)
                    : Ui.rippleStroke(c, Ui.roundStroke(c, Ui.CARD, 999, Ui.LINE, 1), 999, 0x1A1B2A24));
        }
    }

    private void updateLive() {
        if (liveDot == null) {
            return;
        }
        boolean on = MainActivity.realtimeConnected;
        liveDot.setBackground(Ui.round(c, on ? Ui.FOREST : Ui.LINE, 4));
        liveText.setTextColor(on ? Ui.FOREST : Ui.INK3);
        liveText.setText(on ? "实时" : "离线");
    }

    @Override
    public void onShow() {
        ensureBuilt();
        updateChips();
        updateLive();
        renderList();
    }

    @Override
    public void onStateChanged() {
        ensureBuilt();
        updateChips();
        updateLive();
        renderList();
    }

    @Override
    public void onHide() {
        Ui.hideKeyboard(m);
    }

    private void toggleSearch() {
        if (searchOpen) {
            closeSearch();
        } else {
            searchOpen = true;
            searchRow.setVisibility(View.VISIBLE);
            searchEt.requestFocus();
            Ui.showKeyboard(searchEt);
        }
    }

    private void closeSearch() {
        searchOpen = false;
        searchRow.setVisibility(View.GONE);
        query = "";
        if (searchEt.getText().length() > 0) {
            searchEt.setText("");
        }
        Ui.hideKeyboard(m);
        renderList();
    }

    private void refresh() {
        if (refreshing) {
            return;
        }
        refreshing = true;
        spinner.setVisibility(View.VISIBLE);
        Api.get("/api/conversations", new Api.Cb() {
            @Override
            public void ok(JSONObject json) {
                refreshing = false;
                spinner.setVisibility(View.GONE);
                JSONArray list = json == null ? null : json.optJSONArray("conversations");
                if (list != null) {
                    AppState.replaceConversations(list);
                }
                updateChips();
                renderList();
            }

            @Override
            public void fail(Api.ApiError e) {
                refreshing = false;
                spinner.setVisibility(View.GONE);
                Ui.toast(m, e.getMessage(), true);
            }
        });
    }

    // ------------------------------------------------------------------ 过滤

    private JSONArray filtered() {
        JSONArray all = AppState.conversations();
        JSONArray out = new JSONArray();
        if (all == null) {
            return out;
        }
        String me = AppState.memberId();
        String q = query == null ? "" : query.trim().toLowerCase(Locale.ROOT);
        boolean hasSite = siteFilter != null && !siteFilter.isEmpty() && !"all".equals(siteFilter);
        for (int i = 0; i < all.length(); i++) {
            JSONObject conv = all.optJSONObject(i);
            if (conv == null) {
                continue;
            }
            if (hasSite && !siteFilter.equals(J.str(conv, "site_id"))) {
                continue;
            }
            boolean resolved = "resolved".equals(J.str(conv, "status"));
            boolean keep;
            if ("resolved".equals(filter)) {
                keep = resolved;
            } else {
                keep = !resolved;
                if (keep && "mine".equals(filter)) {
                    keep = me.equals(J.str(conv, "assignee"));
                }
                if (keep && "unread".equals(filter)) {
                    keep = J.integer(conv, "unread", 0) > 0;
                }
            }
            if (!keep) {
                continue;
            }
            if (!q.isEmpty() && !matches(conv, q)) {
                continue;
            }
            out.put(conv);
        }
        return out;
    }

    static boolean matches(JSONObject conv, String q) {
        JSONObject contact = J.obj(conv, "contact");
        if (contact != null) {
            if (contains(J.str(contact, "name"), q) || contains(J.str(contact, "email"), q)) {
                return true;
            }
        }
        if (contains(J.str(conv, "subject"), q)) {
            return true;
        }
        JSONObject last = AppState.lastMessage(conv);
        if (last != null && contains(J.str(last, "body"), q)) {
            return true;
        }
        JSONArray tags = conv.optJSONArray("tags");
        if (tags != null) {
            for (int i = 0; i < tags.length(); i++) {
                if (contains(tags.optString(i), q)) {
                    return true;
                }
            }
        }
        return false;
    }

    private static boolean contains(String haystack, String needleLower) {
        return haystack != null && haystack.toLowerCase(Locale.ROOT).contains(needleLower);
    }

    // ------------------------------------------------------------------ 渲染

    private void renderList() {
        if (listBox == null || stateBox == null || scroll == null) {
            return;
        }
        JSONArray list = filtered();
        listBox.removeAllViews();
        if (list.length() == 0) {
            scroll.setVisibility(View.GONE);
            emptyScroll.setVisibility(View.VISIBLE);
            stateBox.removeAllViews();
            stateBox.addView(buildEmpty());
            return;
        }
        scroll.setVisibility(View.VISIBLE);
        emptyScroll.setVisibility(View.GONE);
        long now = System.currentTimeMillis();
        for (int i = 0; i < list.length(); i++) {
            JSONObject conv = list.optJSONObject(i);
            if (conv == null) {
                continue;
            }
            listBox.addView(buildItem(conv, now));
            if (i < list.length() - 1) {
                View d = new View(c);
                d.setBackgroundColor(Ui.LINE_SOFT);
                LinearLayout.LayoutParams dlp = new LinearLayout.LayoutParams(
                        LinearLayout.LayoutParams.MATCH_PARENT, Math.max(1, Ui.dp(c, 1)));
                dlp.leftMargin = Ui.dp(c, 76);
                dlp.rightMargin = Ui.dp(c, 20);
                listBox.addView(d, dlp);
            }
        }
    }

    private View buildEmpty() {
        if (!query.trim().isEmpty()) {
            return Ui.emptyState(c, R.drawable.ic_search, "没有找到相关对话", "换一个关键词，或切换到其他视图看看。",
                    "清空搜索", new Runnable() {
                        @Override
                        public void run() {
                            closeSearch();
                        }
                    });
        }
        if (!siteFilter.isEmpty() && !"all".equals(siteFilter) && "all".equals(filter)) {
            return Ui.emptyState(c, R.drawable.ic_globe, "这个网站还没有对话", "换一个网站筛选，或查看全部网站的对话。",
                    "查看全部网站", new Runnable() {
                        @Override
                        public void run() {
                            siteFilter = "all";
                            rebuildSiteChips();
                            renderList();
                        }
                    });
        }
        String title;
        if ("resolved".equals(filter)) {
            title = "还没有已解决的对话";
        } else if ("mine".equals(filter)) {
            title = "还没有分配给你的对话";
        } else if ("unread".equals(filter)) {
            title = "太棒了，没有未读消息";
        } else {
            title = "收件箱空空的";
        }
        String desc = "新的对话会实时出现在这里。";
        boolean filtered = !"all".equals(filter);
        return Ui.emptyState(c, filtered ? R.drawable.ic_check : R.drawable.ic_inbox, title, desc,
                filtered ? "查看全部" : null, filtered ? new Runnable() {
                    @Override
                    public void run() {
                        filter = "all";
                        renderList();
                    }
                } : null);
    }

    private View buildItem(final JSONObject conv, long now) {
        String id = J.str(conv, "id");
        JSONObject contact = J.obj(conv, "contact");
        String name = contact == null ? "访客" : J.str(contact, "name");
        if (name.isEmpty()) {
            name = "访客";
        }
        String color = contact == null ? "#8A7E6A" : J.str(contact, "avatar_color");
        if (color.isEmpty()) {
            color = "#8A7E6A";
        }
        int unread = J.integer(conv, "unread", 0);
        boolean isUnread = unread > 0;
        String priority = J.str(conv, "priority");
        boolean starred = J.bool(conv, "starred", false);
        String status = J.str(conv, "status");
        String subject = J.str(conv, "subject");
        if (subject.isEmpty()) {
            subject = "新的对话";
        }
        String channel = J.str(conv, "channel");
        JSONObject site = J.obj(conv, "site");
        String siteName = site == null ? "" : J.str(site, "name");

        LinearLayout item = Ui.row(c);
        item.setPadding(Ui.dp(c, 20), Ui.dp(c, 12), Ui.dp(c, 16), Ui.dp(c, 12));
        item.setBackground(Ui.pressable(c, 0x00000000, 0));
        item.setClickable(true);
        item.setFocusable(true);
        item.setTag("conv_item_" + id);
        item.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                Ui.hideKeyboard(m);
                m.openConversation(id);
            }
        });

        // 头像 + 未读角标
        FrameLayout avatarWrap = new FrameLayout(c);
        TextView av = Ui.avatar(c, name, color, 44);
        avatarWrap.addView(av, new FrameLayout.LayoutParams(Ui.dp(c, 44), Ui.dp(c, 44)));
        if (isUnread) {
            TextView b = Ui.text(c, unread > 99 ? "99+" : String.valueOf(unread), 10, 0xFFFFFFFF, Ui.BOLD);
            b.setGravity(Gravity.CENTER);
            b.setIncludeFontPadding(false);
            b.setMinWidth(Ui.dp(c, 18));
            b.setPadding(Ui.dp(c, 4), 0, Ui.dp(c, 4), 0);
            b.setBackground(Ui.roundElevated(c, Ui.CORAL, Ui.dp(c, 9)));
            b.setTag("conv_unread_" + id);
            FrameLayout.LayoutParams blp = new FrameLayout.LayoutParams(
                    FrameLayout.LayoutParams.WRAP_CONTENT, Ui.dp(c, 18));
            blp.gravity = Gravity.TOP | Gravity.END;
            blp.topMargin = -Ui.dp(c, 4);
            blp.rightMargin = -Ui.dp(c, 4);
            avatarWrap.addView(b, blp);
        }
        LinearLayout.LayoutParams awlp = new LinearLayout.LayoutParams(Ui.dp(c, 44), Ui.dp(c, 44));
        awlp.rightMargin = Ui.dp(c, 12);
        item.addView(avatarWrap, awlp);

        LinearLayout col = Ui.column(c);
        col.setLayoutParams(new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f));

        // 第一行：姓名 + 优先级 + 星标 + 时间
        LinearLayout top = Ui.row(c);
        top.setGravity(Gravity.CENTER_VERTICAL);
        TextView nameTv = Ui.text(c, name, 16, Ui.INK, isUnread ? Ui.BOLD : Ui.MEDIUM);
        nameTv.setSingleLine(true);
        nameTv.setEllipsize(android.text.TextUtils.TruncateAt.END);
        nameTv.setMaxWidth(Ui.dp(c, 150));
        top.addView(nameTv);
        if ("urgent".equals(priority) || "high".equals(priority)) {
            boolean urgent = "urgent".equals(priority);
            TextView flag = Ui.text(c, urgent ? "紧急" : "高优", 10, urgent ? Ui.RED : Ui.CORAL, Ui.BOLD);
            flag.setBackground(Ui.round(c, urgent ? Ui.RED_SOFT : Ui.CORAL_SOFT, 6));
            flag.setPadding(Ui.dp(c, 5), Ui.dp(c, 2), Ui.dp(c, 5), Ui.dp(c, 2));
            flag.setIncludeFontPadding(false);
            LinearLayout.LayoutParams flp = new LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT);
            flp.leftMargin = Ui.dp(c, 6);
            top.addView(flag, flp);
        }
        top.addView(new View(c), new LinearLayout.LayoutParams(0, 1, 1f));
        if (starred) {
            ImageView star = Ui.icon(c, R.drawable.ic_star_filled, Ui.GOLD, 13);
            LinearLayout.LayoutParams slp = new LinearLayout.LayoutParams(Ui.dp(c, 13), Ui.dp(c, 13));
            slp.rightMargin = Ui.dp(c, 5);
            top.addView(star, slp);
        }
        TextView timeTv = Ui.text(c, Format.listTime(J.str(conv, "last_message_at"), now), 11, Ui.INK3, Ui.MONO);
        timeTv.setSingleLine(true);
        top.addView(timeTv);
        col.addView(top);

        // 第二行：主题
        TextView subjTv = Ui.text(c, subject, 13, isUnread ? Ui.INK2 : Ui.INK3, Ui.SANS);
        subjTv.setSingleLine(true);
        subjTv.setEllipsize(android.text.TextUtils.TruncateAt.END);
        subjTv.setPadding(0, Ui.dp(c, 3), 0, 0);
        col.addView(subjTv);

        // 第三行：预览
        TextView prevTv = Ui.text(c, previewText(conv), 13, isUnread ? Ui.INK2 : Ui.INK3, Ui.SANS);
        prevTv.setSingleLine(true);
        prevTv.setEllipsize(android.text.TextUtils.TruncateAt.END);
        prevTv.setPadding(0, Ui.dp(c, 3), 0, 0);
        col.addView(prevTv);

        // 第四行：状态 pill + 渠道 + 站点
        LinearLayout meta = Ui.row(c);
        meta.setGravity(Gravity.CENTER_VERTICAL);
        meta.setPadding(0, Ui.dp(c, 7), 0, 0);
        meta.addView(statusPill(status));
        if (!channel.isEmpty()) {
            ImageView chIcon = Ui.icon(c, channelIcon(channel), Ui.INK4, 12);
            LinearLayout.LayoutParams clp = new LinearLayout.LayoutParams(Ui.dp(c, 12), Ui.dp(c, 12));
            clp.leftMargin = Ui.dp(c, 10);
            clp.rightMargin = Ui.dp(c, 4);
            meta.addView(chIcon, clp);
            meta.addView(Ui.text(c, channel, 11, Ui.INK3, Ui.SANS));
        }
        if (!siteName.isEmpty()) {
            TextView siteTv = Ui.text(c, "· " + siteName, 11, Ui.INK4, Ui.SANS);
            siteTv.setSingleLine(true);
            siteTv.setEllipsize(android.text.TextUtils.TruncateAt.END);
            LinearLayout.LayoutParams stlp = new LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT);
            stlp.leftMargin = Ui.dp(c, 8);
            meta.addView(siteTv, stlp);
        }
        col.addView(meta);

        item.addView(col);
        return item;
    }

    private View statusPill(String status) {
        int bg, fg;
        String label;
        if ("resolved".equals(status)) {
            label = STATUS_LABELS[2];
            bg = Ui.OAT;
            fg = Ui.INK3;
        } else if ("pending".equals(status)) {
            label = STATUS_LABELS[1];
            bg = Ui.GOLD_SOFT;
            fg = 0xFF8A6A2A;
        } else {
            label = STATUS_LABELS[0];
            bg = Ui.FOREST_SOFT;
            fg = Ui.FOREST;
        }
        LinearLayout pill = Ui.row(c);
        pill.setGravity(Gravity.CENTER_VERTICAL);
        pill.setBackground(Ui.round(c, bg, 999));
        pill.setPadding(Ui.dp(c, 7), Ui.dp(c, 3), Ui.dp(c, 8), Ui.dp(c, 3));
        View dot = new View(c);
        dot.setBackground(Ui.round(c, fg, 3));
        LinearLayout.LayoutParams dlp = new LinearLayout.LayoutParams(Ui.dp(c, 6), Ui.dp(c, 6));
        dlp.rightMargin = Ui.dp(c, 4);
        pill.addView(dot, dlp);
        pill.addView(Ui.text(c, label, 10, fg, Ui.MEDIUM));
        return pill;
    }

    static int channelIcon(String channel) {
        if (channel == null) {
            return R.drawable.ic_globe;
        }
        String ch = channel.toLowerCase(Locale.ROOT);
        if (ch.contains("邮件") || ch.contains("email") || ch.contains("mail")) {
            return R.drawable.ic_mail;
        }
        if (ch.contains("电话") || ch.contains("phone")) {
            return R.drawable.ic_phone;
        }
        if (ch.contains("微信") || ch.contains("wechat")) {
            return R.drawable.ic_users;
        }
        return R.drawable.ic_globe;
    }

    /** 与网页 previewText 对齐的列表预览文本。 */
    static String previewText(JSONObject conv) {
        JSONObject last = AppState.lastMessage(conv);
        if (last == null) {
            return "还没有消息";
        }
        String body = J.str(last, "body");
        body = body.replaceAll("\\s+", " ").trim();
        if (body.isEmpty()) {
            JSONObject meta = last.optJSONObject("meta");
            JSONArray atts = meta == null ? null : meta.optJSONArray("attachments");
            List<JSONObject> list = new ArrayList<JSONObject>();
            if (atts != null) {
                for (int i = 0; i < atts.length(); i++) {
                    JSONObject a = atts.optJSONObject(i);
                    if (a != null) {
                        list.add(a);
                    }
                }
            }
            if (!list.isEmpty()) {
                int images = 0;
                for (JSONObject a : list) {
                    if (isImageAttachment(a)) {
                        images++;
                    }
                }
                if (images == list.size()) {
                    body = list.size() > 1 ? "[图片] ×" + list.size() : "[图片]";
                } else if (list.size() == 1) {
                    String n = J.str(list.get(0), "name");
                    body = n.isEmpty() ? "[附件]" : "[附件] " + n;
                } else {
                    body = "[附件] ×" + list.size();
                }
            } else if (meta != null && !J.str(meta, "image").isEmpty()) {
                body = "发送了一张图片";
            }
        }
        String authorType = J.str(last, "author_type");
        if ("note".equals(authorType)) {
            return "备注：" + body;
        }
        if ("agent".equals(authorType)) {
            String authorId = J.str(last, "author_id");
            if ("bot".equals(authorId)) {
                return body;
            }
            if (!authorId.isEmpty() && authorId.equals(AppState.memberId())) {
                return "你：" + body;
            }
            String authorName = J.str(last, "author_name");
            return (authorName.isEmpty() ? "客服" : authorName) + "：" + body;
        }
        return body;
    }

    static boolean isImageAttachment(JSONObject a) {
        String kind = J.str(a, "kind");
        String mime = J.str(a, "mime");
        return "image".equals(kind) || (mime != null && mime.startsWith("image/"));
    }
}
