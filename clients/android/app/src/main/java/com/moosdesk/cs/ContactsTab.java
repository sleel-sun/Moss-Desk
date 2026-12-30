package com.moosdesk.cs;

import android.text.Editable;
import android.text.TextUtils;
import android.text.TextWatcher;
import android.view.Gravity;
import android.view.View;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.List;

/** 联系人 Tab：搜索（姓名/邮箱/公司/地区）、按最近活跃倒序、总数、新建入口。 */
public class ContactsTab extends Tab {
    private EditText searchEt;
    private TextView countTv;
    private LinearLayout listBox;
    private LinearLayout stateBox;
    private ScrollView stateScroll;
    private ScrollView scroll;

    private String query = "";

    public ContactsTab(HomeScreen home) {
        super(home);
    }

    @Override
    protected View build() {
        LinearLayout root = Ui.column(c);
        root.setBackgroundColor(Ui.PAPER);

        LinearLayout header = Ui.column(c);
        header.setPadding(Ui.dp(c, 20), Ui.dp(c, 14), Ui.dp(c, 12), 0);

        LinearLayout kickerRow = Ui.row(c);
        kickerRow.setGravity(Gravity.CENTER_VERTICAL);
        kickerRow.addView(Ui.kicker(c, "通讯录 / CONTACTS"));
        header.addView(kickerRow);
        header.addView(Ui.space(c, 6));

        LinearLayout titleRow = Ui.row(c);
        titleRow.setGravity(Gravity.CENTER_VERTICAL);
        titleRow.addView(Ui.text(c, "联系人", 28, Ui.INK, Ui.BOLD));
        titleRow.addView(Ui.hSpacer(c, 10));
        countTv = Ui.pill(c, "0 位", Ui.OAT, Ui.INK2);
        countTv.setTag("contacts_count");
        titleRow.addView(countTv);
        titleRow.addView(new View(c), new LinearLayout.LayoutParams(0, 1, 1f));
        FrameLayout add = Ui.iconButton(c, R.drawable.ic_plus, Ui.CREAM, 38, 20, new Runnable() {
            @Override
            public void run() {
                Ui.hideKeyboard(m);
                m.push(new ContactEditScreen(m, null));
            }
        });
        // 新建按钮：森林绿实心圆角方块
        add.setBackground(Ui.ripple(c, Ui.roundElevated(c, Ui.FOREST, 12), 12, 0x33FFFFFF));
        add.setTag("contacts_new");
        add.setContentDescription("新建联系人");
        titleRow.addView(add);
        header.addView(titleRow);

        // 搜索框
        LinearLayout searchWrap = Ui.row(c);
        searchWrap.setGravity(Gravity.CENTER_VERTICAL);
        searchWrap.setPadding(0, Ui.dp(c, 10), Ui.dp(c, 8), 0);
        searchEt = Ui.searchInput(c, "搜索姓名、邮箱、公司、地区");
        searchEt.setTag("contacts_search");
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
        searchWrap.addView(searchEt, new LinearLayout.LayoutParams(0, Ui.dp(c, 44), 1f));
        searchWrap.addView(Ui.iconButton(c, R.drawable.ic_close, Ui.INK3, new Runnable() {
            @Override
            public void run() {
                searchEt.setText("");
                Ui.hideKeyboard(m);
            }
        }));
        header.addView(searchWrap);
        header.addView(Ui.space(c, 8));

        root.addView(header, new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT));

        FrameLayout body = new FrameLayout(c);
        scroll = new ScrollView(c);
        scroll.setClipToPadding(false);
        scroll.setVerticalScrollBarEnabled(false);
        scroll.setOverScrollMode(View.OVER_SCROLL_NEVER);
        listBox = Ui.column(c);
        listBox.setPadding(Ui.dp(c, 16), 0, Ui.dp(c, 16), Ui.dp(c, 24));
        scroll.addView(listBox, new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.WRAP_CONTENT));
        body.addView(scroll, new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));

        stateScroll = new ScrollView(c);
        stateScroll.setFillViewport(true);
        stateScroll.setVerticalScrollBarEnabled(false);
        stateBox = Ui.column(c);
        stateBox.setGravity(Gravity.CENTER_HORIZONTAL);
        stateBox.setPadding(Ui.dp(c, 16), Ui.dp(c, 30), Ui.dp(c, 16), Ui.dp(c, 24));
        stateScroll.addView(stateBox, new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.WRAP_CONTENT));
        body.addView(stateScroll, new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));
        stateScroll.setVisibility(View.GONE);

        root.addView(body, new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, 0, 1f));
        return root;
    }

    @Override
    public void onShow() {
        ensureBuilt();
        renderList();
    }

    @Override
    public void onStateChanged() {
        ensureBuilt();
        renderList();
    }

    @Override
    public void onHide() {
        Ui.hideKeyboard(m);
    }

    private List<JSONObject> filtered() {
        List<JSONObject> out = new ArrayList<>();
        JSONArray all = AppState.contacts();
        if (all == null) {
            return out;
        }
        String q = query == null ? "" : query.trim().toLowerCase(java.util.Locale.ROOT);
        for (int i = 0; i < all.length(); i++) {
            JSONObject ct = all.optJSONObject(i);
            if (ct == null) {
                continue;
            }
            if (!q.isEmpty()) {
                String hay = (J.str(ct, "name") + " " + J.str(ct, "email") + " " + J.str(ct, "company") + " "
                        + J.str(ct, "location") + " " + J.str(ct, "phone")).toLowerCase(java.util.Locale.ROOT);
                if (!hay.contains(q)) {
                    continue;
                }
            }
            out.add(ct);
        }
        Collections.sort(out, new Comparator<JSONObject>() {
            @Override
            public int compare(JSONObject a, JSONObject b) {
                long ta = J.ms(a, "last_seen_at");
                long tb = J.ms(b, "last_seen_at");
                return Long.compare(tb, ta);
            }
        });
        return out;
    }

    private void renderList() {
        List<JSONObject> list = filtered();
        JSONArray all = AppState.contacts();
        int total = all == null ? 0 : all.length();
        countTv.setText(total + " 位");
        listBox.removeAllViews();
        if (list.isEmpty()) {
            scroll.setVisibility(View.GONE);
            stateScroll.setVisibility(View.VISIBLE);
            stateBox.removeAllViews();
            if (!query.trim().isEmpty()) {
                stateBox.addView(Ui.emptyState(c, R.drawable.ic_search, "没有找到联系人", "换一个关键词，或清空搜索查看全部联系人。",
                        "清空搜索", new Runnable() {
                            @Override
                            public void run() {
                                searchEt.setText("");
                            }
                        }));
            } else {
                stateBox.addView(Ui.emptyState(c, R.drawable.ic_users, "还没有联系人", "新建第一位联系人，或等待访客在网站上发起对话。",
                        "新建联系人", new Runnable() {
                            @Override
                            public void run() {
                                m.push(new ContactEditScreen(m, null));
                            }
                        }));
            }
            return;
        }
        scroll.setVisibility(View.VISIBLE);
        stateScroll.setVisibility(View.GONE);
        long now = System.currentTimeMillis();
        for (int i = 0; i < list.size(); i++) {
            JSONObject ct = list.get(i);
            listBox.addView(buildCard(ct, now));
            if (i < list.size() - 1) {
                listBox.addView(Ui.space(c, 10));
            }
        }
    }

    private View buildCard(final JSONObject ct, long now) {
        final String id = J.str(ct, "id");
        String name = J.str(ct, "name");
        if (name.isEmpty()) {
            name = "未命名联系人";
        }
        String color = J.str(ct, "avatar_color");
        if (color.isEmpty()) {
            color = "#8A7E6A";
        }
        String company = J.str(ct, "company");
        String email = J.str(ct, "email");
        String location = J.str(ct, "location");
        String lastSeen = J.str(ct, "last_seen_at");
        int convCount = J.integer(ct, "conversationCount", 0);

        LinearLayout card = Ui.row(c);
        card.setBackground(Ui.pressableStroke(c, Ui.CARD, 16, Ui.LINE, 1));
        card.setPadding(Ui.dp(c, 14), Ui.dp(c, 13), Ui.dp(c, 14), Ui.dp(c, 13));
        card.setClickable(true);
        card.setFocusable(true);
        card.setTag("contact_item_" + id);
        card.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                Ui.hideKeyboard(m);
                m.push(new ContactDetailScreen(m, id));
            }
        });

        LinearLayout.LayoutParams alp = new LinearLayout.LayoutParams(Ui.dp(c, 44), Ui.dp(c, 44));
        alp.rightMargin = Ui.dp(c, 12);
        alp.topMargin = Ui.dp(c, 1);
        card.addView(Ui.avatar(c, name, color, 44), alp);

        LinearLayout col = Ui.column(c);
        col.setLayoutParams(new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f));

        LinearLayout top = Ui.row(c);
        top.setGravity(Gravity.CENTER_VERTICAL);
        TextView nameTv = Ui.text(c, name, 16, Ui.INK, Ui.MEDIUM);
        nameTv.setSingleLine(true);
        nameTv.setEllipsize(TextUtils.TruncateAt.END);
        top.addView(nameTv);
        top.addView(new View(c), new LinearLayout.LayoutParams(0, 1, 1f));
        long seen = Format.parseIso(lastSeen);
        if (seen > 0) {
            top.addView(Ui.text(c, Format.recentDay(lastSeen, now), 11, Ui.INK3, Ui.MONO));
        }
        col.addView(top);

        String line2 = "";
        if (!company.isEmpty()) {
            line2 = company;
        }
        if (!email.isEmpty()) {
            line2 = line2.isEmpty() ? email : line2 + " · " + email;
        }
        if (line2.isEmpty() && !location.isEmpty()) {
            line2 = location;
        }
        if (!line2.isEmpty()) {
            TextView sub = Ui.text(c, line2, 13, Ui.INK3, Ui.SANS);
            sub.setSingleLine(true);
            sub.setEllipsize(TextUtils.TruncateAt.END);
            sub.setPadding(0, Ui.dp(c, 3), 0, 0);
            col.addView(sub);
        }

        // 标签 + 会话数
        JSONArray tags = ct.optJSONArray("tags");
        LinearLayout tagRow = Ui.row(c);
        tagRow.setGravity(Gravity.CENTER_VERTICAL);
        tagRow.setPadding(0, Ui.dp(c, 7), 0, 0);
        boolean hasTag = false;
        if (tags != null) {
            for (int i = 0; i < tags.length() && i < 3; i++) {
                String t = tags.optString(i);
                if (t == null || t.isEmpty()) {
                    continue;
                }
                TextView chip = Ui.pill(c, t, Ui.FOREST_SOFT, Ui.FOREST);
                LinearLayout.LayoutParams tlp = new LinearLayout.LayoutParams(
                        LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT);
                tlp.rightMargin = Ui.dp(c, 5);
                tagRow.addView(chip, tlp);
                hasTag = true;
            }
            if (tags.length() > 3) {
                tagRow.addView(Ui.text(c, "+" + (tags.length() - 3), 11, Ui.INK3, Ui.MONO));
                hasTag = true;
            }
        }
        if (convCount > 0) {
            if (hasTag) {
                tagRow.addView(new View(c), new LinearLayout.LayoutParams(0, 1, 1f));
            }
            ImageView ic = Ui.icon(c, R.drawable.ic_inbox, Ui.INK4, 11);
            LinearLayout.LayoutParams ilp = new LinearLayout.LayoutParams(Ui.dp(c, 11), Ui.dp(c, 11));
            ilp.rightMargin = Ui.dp(c, 4);
            tagRow.addView(ic, ilp);
            tagRow.addView(Ui.text(c, convCount + " 个会话", 11, Ui.INK3, Ui.SANS));
        }
        if (hasTag || convCount > 0) {
            col.addView(tagRow);
        }

        card.addView(col);
        return card;
    }
}
