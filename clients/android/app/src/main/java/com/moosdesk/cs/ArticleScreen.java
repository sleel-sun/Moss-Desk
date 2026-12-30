package com.moosdesk.cs;

import android.content.Context;
import android.text.TextUtils;
import android.view.Gravity;
import android.view.View;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import org.json.JSONObject;

/** 文章详情：元信息 + 原生 Markdown 正文 + 编辑 / 删除。 */
public class ArticleScreen extends Screen {
    private static final int ACTION_EDIT = 1;

    private final String articleId;
    private LinearLayout content;
    private ScrollView scroll;
    private LinearLayout stateBox;
    private String renderedKey;

    public ArticleScreen(MainActivity m, String articleId) {
        super(m);
        this.articleId = articleId;
    }

    @Override
    protected View build() {
        LinearLayout root = Ui.column(c);
        root.setBackgroundColor(Ui.PAPER);

        LinearLayout bar = TopBar.create(c, "文章", "知识库", new Runnable() {
            @Override
            public void run() {
                m.pop();
            }
        });
        View edit = Ui.iconButton(c, R.drawable.ic_edit, Ui.FOREST, 44, 20, new Runnable() {
            @Override
            public void run() {
                m.push(new ArticleEditScreen(m, articleId));
            }
        });
        edit.setTag("article_edit");
        edit.setContentDescription("编辑文章");
        TopBar.addAction(bar, edit);
        root.addView(bar, new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT));

        android.widget.FrameLayout body = new android.widget.FrameLayout(c);
        scroll = new ScrollView(c);
        scroll.setClipToPadding(false);
        scroll.setVerticalScrollBarEnabled(false);
        scroll.setOverScrollMode(View.OVER_SCROLL_NEVER);
        content = Ui.column(c);
        content.setPadding(Ui.dp(c, 20), Ui.dp(c, 6), Ui.dp(c, 20), Ui.dp(c, 32));
        scroll.addView(content, new android.widget.FrameLayout.LayoutParams(
                android.widget.FrameLayout.LayoutParams.MATCH_PARENT,
                android.widget.FrameLayout.LayoutParams.WRAP_CONTENT));
        body.addView(scroll, new android.widget.FrameLayout.LayoutParams(
                android.widget.FrameLayout.LayoutParams.MATCH_PARENT,
                android.widget.FrameLayout.LayoutParams.MATCH_PARENT));

        stateBox = Ui.column(c);
        stateBox.setGravity(Gravity.CENTER_HORIZONTAL);
        stateBox.setPadding(Ui.dp(c, 16), Ui.dp(c, 60), Ui.dp(c, 16), Ui.dp(c, 24));
        body.addView(stateBox, new android.widget.FrameLayout.LayoutParams(
                android.widget.FrameLayout.LayoutParams.MATCH_PARENT,
                android.widget.FrameLayout.LayoutParams.WRAP_CONTENT));

        root.addView(body, new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, 0, 1f));
        return root;
    }

    @Override
    public boolean onBack() {
        if (m.stackSize() <= 1) {
            return false;
        }
        m.pop();
        return true;
    }

    @Override
    public void onShow() {
        render();
    }

    @Override
    public void onStateChanged() {
        render();
    }

    private void render() {
        JSONObject a = AppState.article(articleId);
        if (a == null) {
            scroll.setVisibility(View.GONE);
            stateBox.setVisibility(View.VISIBLE);
            stateBox.removeAllViews();
            stateBox.addView(Ui.errorState(c, "文章不存在或已被删除。", new Runnable() {
                @Override
                public void run() {
                    m.pop();
                }
            }));
            return;
        }
        String key = J.str(a, "id") + "|" + J.str(a, "updated_at") + "|" + J.str(a, "title") + "|" + J.str(a, "body");
        if (key.equals(renderedKey)) {
            return;
        }
        renderedKey = key;
        scroll.setVisibility(View.VISIBLE);
        stateBox.setVisibility(View.GONE);
        content.removeAllViews();

        TextView sub = (TextView) root().findViewWithTag("topbar_sub");
        if (sub != null) {
            sub.setText(J.str(a, "category").isEmpty() ? "知识库" : J.str(a, "category"));
        }
        TextView titleTv = (TextView) root().findViewWithTag("topbar_title");
        if (titleTv != null) {
            titleTv.setText("文章");
        }

        String status = J.str(a, "status");
        boolean published = !"draft".equals(status);

        // 元信息行
        LinearLayout metaTop = Ui.row(c);
        metaTop.setGravity(Gravity.CENTER_VERTICAL);
        String cat = J.str(a, "category");
        if (!cat.isEmpty()) {
            metaTop.addView(Ui.pill(c, cat, Ui.FOREST_SOFT, Ui.FOREST));
        }
        LinearLayout.LayoutParams slp = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        slp.leftMargin = cat.isEmpty() ? 0 : Ui.dp(c, 6);
        TextView st = Ui.pill(c, published ? "已发布" : "草稿", published ? Ui.LIME : Ui.GOLD_SOFT,
                published ? Ui.FOREST : 0xFF8A6A2A);
        st.setTag("article_status");
        metaTop.addView(st, slp);
        content.addView(metaTop);
        content.addView(Ui.space(c, 12));

        TextView title = Ui.text(c, J.str(a, "title"), 24, Ui.INK, Ui.BOLD);
        title.setLineSpacing(Ui.dp(c, 3), 1.15f);
        title.setTag("article_title");
        content.addView(title);

        // 作者 / 时间 / 数据
        String author = J.str(a, "author");
        String updated = J.str(a, "updated_at").isEmpty() ? J.str(a, "created_at") : J.str(a, "updated_at");
        StringBuilder by = new StringBuilder();
        if (!author.isEmpty()) {
            by.append(author);
            by.append(" · ");
        }
        by.append("更新于 ").append(Format.fullDate(updated));
        TextView byTv = Ui.text(c, by.toString(), 12, Ui.INK3, Ui.SANS);
        byTv.setPadding(0, Ui.dp(c, 8), 0, 0);
        content.addView(byTv);

        LinearLayout stats = Ui.row(c);
        stats.setGravity(Gravity.CENTER_VERTICAL);
        stats.setPadding(0, Ui.dp(c, 8), 0, 0);
        stats.addView(Ui.icon(c, R.drawable.ic_eye, Ui.INK4, 13));
        stats.addView(Ui.text(c, " " + J.integer(a, "views", 0) + " 次阅读", 12, Ui.INK3, Ui.MONO));
        stats.addView(Ui.hSpacer(c, 14));
        stats.addView(Ui.icon(c, R.drawable.ic_heart, Ui.INK4, 13));
        stats.addView(Ui.text(c, " " + J.integer(a, "helpful", 0) + " 人觉得有用", 12, Ui.INK3, Ui.MONO));
        content.addView(stats);

        content.addView(Ui.space(c, 14));
        content.addView(Ui.divider(c));
        content.addView(Ui.space(c, 16));

        // 正文
        LinearLayout bodyBox = Ui.column(c);
        bodyBox.setTag("article_body");
        String body = J.str(a, "body");
        if (TextUtils.isEmpty(body.trim())) {
            bodyBox.addView(Ui.body(c, "这篇文章还没有正文内容。"));
        } else {
            MarkdownView.render(c, bodyBox, body);
        }
        content.addView(bodyBox);

        content.addView(Ui.space(c, 24));

        // 底部操作
        LinearLayout actions = Ui.row(c);
        TextView editBtn = Ui.button(c, "编辑文章", Ui.BTN_PRIMARY, 48);
        editBtn.setTag("article_edit_btn");
        editBtn.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                m.push(new ArticleEditScreen(m, articleId));
            }
        });
        LinearLayout.LayoutParams elp = new LinearLayout.LayoutParams(0, Ui.dp(c, 48), 1f);
        elp.rightMargin = Ui.dp(c, 8);
        actions.addView(editBtn, elp);
        TextView delBtn = Ui.button(c, "删除", Ui.BTN_DANGER, 48);
        delBtn.setTag("article_delete");
        delBtn.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                confirmDelete();
            }
        });
        actions.addView(delBtn, new LinearLayout.LayoutParams(0, Ui.dp(c, 48), 1f));
        content.addView(actions);

        content.addView(Ui.space(c, 14));
        TextView updatedNote = Ui.text(c, "文章内容会同步用于客服快捷参考与 AI 回复建议。", 11, Ui.INK4, Ui.SANS);
        updatedNote.setGravity(Gravity.CENTER);
        content.addView(updatedNote);
    }

    private void confirmDelete() {
        final JSONObject a = AppState.article(articleId);
        if (a == null) {
            return;
        }
        Ui.confirm(m, "删除这篇文章？", "「" + J.str(a, "title") + "」删除后无法恢复。", "删除", true, new Ui.Action() {
            @Override
            public void run() {
                doDelete();
            }
        });
    }

    private void doDelete() {
        Api.del("/api/articles/" + Api.encodePath(articleId), new Api.Cb() {
            @Override
            public void ok(JSONObject json) {
                AppState.removeArticle(articleId);
                AppState.notifyChanged();
                Ui.toast(m, "文章已删除");
                m.pop();
            }

            @Override
            public void fail(Api.ApiError e) {
                Ui.toast(m, e.getMessage(), true);
            }
        });
    }
}
