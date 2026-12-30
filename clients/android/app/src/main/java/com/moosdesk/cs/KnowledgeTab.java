package com.moosdesk.cs;

import android.text.Editable;
import android.text.TextUtils;
import android.text.TextWatcher;
import android.view.Gravity;
import android.view.View;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.HorizontalScrollView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;

/** 知识库 Tab：搜索、分类 chips、状态筛选、文章列表、新建入口。 */
public class KnowledgeTab extends Tab {
    private static final String[] STATUS_KEYS = {"all", "published", "draft"};
    private static final String[] STATUS_LABELS = {"全部", "已发布", "草稿"};

    private EditText searchEt;
    private LinearLayout catRow;
    private final TextView[] statusChips = new TextView[3];
    private LinearLayout listBox;
    private LinearLayout stateBox;
    private ScrollView stateScroll;
    private ScrollView scroll;
    private TextView countTv;

    private String query = "";
    private String category = "";
    private String statusFilter = "all";

    public KnowledgeTab(HomeScreen home) {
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
        kickerRow.addView(Ui.kicker(c, "知识库 / KNOWLEDGE"));
        header.addView(kickerRow);
        header.addView(Ui.space(c, 6));

        LinearLayout titleRow = Ui.row(c);
        titleRow.setGravity(Gravity.CENTER_VERTICAL);
        titleRow.addView(Ui.text(c, "知识库", 28, Ui.INK, Ui.BOLD));
        titleRow.addView(Ui.hSpacer(c, 10));
        countTv = Ui.pill(c, "0 篇", Ui.OAT, Ui.INK2);
        countTv.setTag("kb_count");
        titleRow.addView(countTv);
        titleRow.addView(new View(c), new LinearLayout.LayoutParams(0, 1, 1f));
        FrameLayout add = Ui.iconButton(c, R.drawable.ic_plus, Ui.CREAM, 38, 20, new Runnable() {
            @Override
            public void run() {
                Ui.hideKeyboard(m);
                m.push(new ArticleEditScreen(m, null));
            }
        });
        add.setBackground(Ui.ripple(c, Ui.roundElevated(c, Ui.FOREST, 12), 12, 0x33FFFFFF));
        add.setTag("kb_new");
        add.setContentDescription("新建文章");
        titleRow.addView(add);
        header.addView(titleRow);

        LinearLayout searchWrap = Ui.row(c);
        searchWrap.setGravity(Gravity.CENTER_VERTICAL);
        searchWrap.setPadding(0, Ui.dp(c, 10), Ui.dp(c, 8), 0);
        searchEt = Ui.searchInput(c, "搜索标题、摘要、正文、分类");
        searchEt.setTag("kb_search");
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

        // 分类 chips
        HorizontalScrollView catScroll = new HorizontalScrollView(c);
        catScroll.setHorizontalScrollBarEnabled(false);
        catScroll.setOverScrollMode(View.OVER_SCROLL_NEVER);
        catScroll.setClipToPadding(false);
        catScroll.setPadding(0, Ui.dp(c, 8), 0, Ui.dp(c, 2));
        catRow = Ui.row(c);
        catRow.setPadding(Ui.dp(c, 20), 0, Ui.dp(c, 20), 0);
        catScroll.addView(catRow);
        header.addView(catScroll);

        // 状态 chips
        HorizontalScrollView stScroll = new HorizontalScrollView(c);
        stScroll.setHorizontalScrollBarEnabled(false);
        stScroll.setOverScrollMode(View.OVER_SCROLL_NEVER);
        stScroll.setClipToPadding(false);
        stScroll.setPadding(0, Ui.dp(c, 2), 0, Ui.dp(c, 6));
        LinearLayout stRow = Ui.row(c);
        stRow.setPadding(Ui.dp(c, 20), 0, Ui.dp(c, 20), 0);
        for (int i = 0; i < 3; i++) {
            final int idx = i;
            TextView chip = Ui.chip(c, STATUS_LABELS[i], false);
            chip.setTag("kb_status_" + STATUS_KEYS[i]);
            chip.setOnClickListener(new View.OnClickListener() {
                @Override
                public void onClick(View v) {
                    statusFilter = STATUS_KEYS[idx];
                    renderList();
                }
            });
            LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.WRAP_CONTENT, Ui.dp(c, 30));
            lp.rightMargin = Ui.dp(c, 8);
            stRow.addView(chip, lp);
            statusChips[i] = chip;
        }
        stScroll.addView(stRow);
        header.addView(stScroll);

        root.addView(header, new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT));

        FrameLayout body = new FrameLayout(c);
        scroll = new ScrollView(c);
        scroll.setClipToPadding(false);
        scroll.setVerticalScrollBarEnabled(false);
        scroll.setOverScrollMode(View.OVER_SCROLL_NEVER);
        listBox = Ui.column(c);
        listBox.setPadding(Ui.dp(c, 16), Ui.dp(c, 4), Ui.dp(c, 16), Ui.dp(c, 24));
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

    private List<String> categories() {
        Set<String> set = new LinkedHashSet<>();
        JSONArray all = AppState.articles();
        if (all != null) {
            for (int i = 0; i < all.length(); i++) {
                JSONObject a = all.optJSONObject(i);
                if (a == null) {
                    continue;
                }
                String cat = J.str(a, "category");
                if (!cat.isEmpty()) {
                    set.add(cat);
                }
            }
        }
        return new ArrayList<>(set);
    }

    private void updateChips() {
        // 分类
        catRow.removeAllViews();
        TextView allChip = Ui.chip(c, "全部", category.isEmpty());
        allChip.setTag("kb_cat_all");
        allChip.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                category = "";
                renderList();
            }
        });
        LinearLayout.LayoutParams lp0 = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT, Ui.dp(c, 34));
        lp0.rightMargin = Ui.dp(c, 8);
        catRow.addView(allChip, lp0);
        List<String> cats = categories();
        for (int i = 0; i < cats.size(); i++) {
            final String cat = cats.get(i);
            TextView chip = Ui.chip(c, cat, cat.equals(category));
            chip.setTag("kb_cat_" + cat);
            chip.setOnClickListener(new View.OnClickListener() {
                @Override
                public void onClick(View v) {
                    category = cat.equals(category) ? "" : cat;
                    renderList();
                }
            });
            LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.WRAP_CONTENT, Ui.dp(c, 34));
            lp.rightMargin = Ui.dp(c, 8);
            catRow.addView(chip, lp);
        }
        // 状态
        for (int i = 0; i < 3; i++) {
            boolean sel = STATUS_KEYS[i].equals(statusFilter);
            TextView chip = statusChips[i];
            if (chip == null) {
                continue;
            }
            chip.setTextColor(sel ? Ui.CREAM : Ui.INK2);
            chip.setTypeface(sel ? Ui.MEDIUM : Ui.SANS);
            chip.setBackground(sel
                    ? Ui.ripple(c, Ui.round(c, Ui.FOREST, 999), 999, 0x33FFFFFF)
                    : Ui.rippleStroke(c, Ui.roundStroke(c, Ui.CARD, 999, Ui.LINE, 1), 999, 0x1A1B2A24));
        }
    }

    private List<JSONObject> filtered() {
        List<JSONObject> out = new ArrayList<>();
        JSONArray all = AppState.articles();
        if (all == null) {
            return out;
        }
        String q = query == null ? "" : query.trim().toLowerCase(Locale.ROOT);
        for (int i = 0; i < all.length(); i++) {
            JSONObject a = all.optJSONObject(i);
            if (a == null) {
                continue;
            }
            if (!category.isEmpty() && !category.equals(J.str(a, "category"))) {
                continue;
            }
            if (!"all".equals(statusFilter) && !statusFilter.equals(J.str(a, "status"))) {
                continue;
            }
            if (!q.isEmpty()) {
                String hay = (J.str(a, "title") + "\n" + J.str(a, "excerpt") + "\n" + J.str(a, "body") + "\n"
                        + J.str(a, "category")).toLowerCase(Locale.ROOT);
                if (!hay.contains(q)) {
                    continue;
                }
            }
            out.add(a);
        }
        return out;
    }

    private void renderList() {
        updateChips();
        List<JSONObject> list = filtered();
        JSONArray all = AppState.articles();
        countTv.setText((all == null ? 0 : all.length()) + " 篇");
        listBox.removeAllViews();
        if (list.isEmpty()) {
            scroll.setVisibility(View.GONE);
            stateScroll.setVisibility(View.VISIBLE);
            stateBox.removeAllViews();
            boolean filtering = !query.trim().isEmpty() || !category.isEmpty() || !"all".equals(statusFilter);
            if (filtering) {
                stateBox.addView(Ui.emptyState(c, R.drawable.ic_search, "没有找到文章", "换一个关键词或筛选条件，或清空筛选查看全部文章。",
                        "清空筛选", new Runnable() {
                            @Override
                            public void run() {
                                query = "";
                                category = "";
                                statusFilter = "all";
                                if (searchEt.getText().length() > 0) {
                                    searchEt.setText("");
                                }
                                renderList();
                            }
                        }));
            } else {
                stateBox.addView(Ui.emptyState(c, R.drawable.ic_book, "知识库还是空的", "把常见问题写成文章，客服和 AI 都能用得上。",
                        "写第一篇文章", new Runnable() {
                            @Override
                            public void run() {
                                m.push(new ArticleEditScreen(m, null));
                            }
                        }));
            }
            return;
        }
        scroll.setVisibility(View.VISIBLE);
        stateScroll.setVisibility(View.GONE);
        for (int i = 0; i < list.size(); i++) {
            listBox.addView(buildCard(list.get(i)));
            if (i < list.size() - 1) {
                listBox.addView(Ui.space(c, 10));
            }
        }
    }

    private View buildCard(final JSONObject a) {
        final String id = J.str(a, "id");
        String title = J.str(a, "title");
        String excerpt = J.str(a, "excerpt");
        String category = J.str(a, "category");
        String status = J.str(a, "status");
        int views = J.integer(a, "views", 0);
        int helpful = J.integer(a, "helpful", 0);
        boolean published = !"draft".equals(status);

        LinearLayout card = Ui.column(c);
        card.setBackground(Ui.pressableStroke(c, Ui.CARD, 16, Ui.LINE, 1));
        card.setPadding(Ui.dp(c, 16), Ui.dp(c, 14), Ui.dp(c, 16), Ui.dp(c, 14));
        card.setClickable(true);
        card.setFocusable(true);
        card.setTag("kb_item_" + id);
        card.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                Ui.hideKeyboard(m);
                m.push(new ArticleScreen(m, id));
            }
        });

        LinearLayout top = Ui.row(c);
        top.setGravity(Gravity.CENTER_VERTICAL);
        TextView titleTv = Ui.text(c, title, 16, Ui.INK, Ui.MEDIUM);
        titleTv.setMaxLines(2);
        titleTv.setEllipsize(TextUtils.TruncateAt.END);
        titleTv.setLineSpacing(Ui.dp(c, 2), 1.15f);
        top.addView(titleTv, new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f));
        card.addView(top);

        if (!excerpt.isEmpty()) {
            TextView ex = Ui.text(c, excerpt, 13, Ui.INK3, Ui.SANS);
            ex.setMaxLines(2);
            ex.setEllipsize(TextUtils.TruncateAt.END);
            ex.setLineSpacing(Ui.dp(c, 2), 1.2f);
            ex.setPadding(0, Ui.dp(c, 6), 0, 0);
            card.addView(ex);
        }

        LinearLayout meta = Ui.row(c);
        meta.setGravity(Gravity.CENTER_VERTICAL);
        meta.setPadding(0, Ui.dp(c, 10), 0, 0);
        if (!category.isEmpty()) {
            meta.addView(Ui.pill(c, category, Ui.FOREST_SOFT, Ui.FOREST));
        }
        LinearLayout.LayoutParams slp = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        slp.leftMargin = category.isEmpty() ? 0 : Ui.dp(c, 6);
        meta.addView(Ui.pill(c, published ? "已发布" : "草稿", published ? Ui.LIME : Ui.GOLD_SOFT,
                published ? Ui.FOREST : 0xFF8A6A2A), slp);
        meta.addView(new View(c), new LinearLayout.LayoutParams(0, 1, 1f));
        meta.addView(Ui.icon(c, R.drawable.ic_eye, Ui.INK4, 12));
        TextView v = Ui.text(c, " " + views, 11, Ui.INK3, Ui.MONO);
        v.setPadding(0, 0, Ui.dp(c, 8), 0);
        meta.addView(v);
        meta.addView(Ui.icon(c, R.drawable.ic_heart, Ui.INK4, 12));
        meta.addView(Ui.text(c, " " + helpful, 11, Ui.INK3, Ui.MONO));
        card.addView(meta);

        return card;
    }
}
