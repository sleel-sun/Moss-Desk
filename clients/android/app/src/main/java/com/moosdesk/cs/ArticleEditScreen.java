package com.moosdesk.cs;

import android.text.InputType;
import android.text.TextUtils;
import android.view.Gravity;
import android.view.View;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.LinkedHashSet;
import java.util.Set;

/** 新建 / 编辑知识库文章。 */
public class ArticleEditScreen extends Screen {
    private final String articleId;
    private EditText titleEt;
    private EditText categoryEt;
    private EditText excerptEt;
    private EditText bodyEt;
    private LinearLayout titleField;
    private LinearLayout statusSeg;
    private LinearLayout catChips;
    private TextView previewToggle;
    private LinearLayout previewBox;
    private TextView saveBtn;
    private boolean saving;
    private String status = "published";
    private boolean previewOn;

    public ArticleEditScreen(MainActivity m, String articleId) {
        super(m);
        this.articleId = articleId;
    }

    private boolean isEdit() {
        return articleId != null && !articleId.isEmpty();
    }

    @Override
    protected View build() {
        LinearLayout root = Ui.column(c);
        root.setBackgroundColor(Ui.PAPER);

        LinearLayout bar = TopBar.create(c, isEdit() ? "编辑文章" : "新建文章",
                isEdit() ? "保存后立即生效" : "写好之后可随时修改", new Runnable() {
                    @Override
                    public void run() {
                        Ui.hideKeyboard(m);
                        m.pop();
                    }
                });
        root.addView(bar, new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT));

        ScrollView sv = new ScrollView(c);
        sv.setClipToPadding(false);
        sv.setVerticalScrollBarEnabled(false);
        sv.setOverScrollMode(View.OVER_SCROLL_NEVER);
        LinearLayout page = Ui.column(c);
        page.setPadding(Ui.dp(c, 16), Ui.dp(c, 6), Ui.dp(c, 16), Ui.dp(c, 30));
        sv.addView(page, new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT));

        page.addView(Ui.kicker(c, "内容 / CONTENT"));
        page.addView(Ui.space(c, 10));

        LinearLayout card = Ui.card(c);
        titleEt = Ui.input(c, "给文章起个清楚的标题", InputType.TYPE_CLASS_TEXT);
        titleEt.setTag("article_title_input");
        titleField = Ui.field(c, "标题 *", titleEt, null);
        card.addView(titleField);
        card.addView(Ui.space(c, 14));

        categoryEt = Ui.input(c, "例如：订单与物流", InputType.TYPE_CLASS_TEXT);
        categoryEt.setTag("article_category_input");
        card.addView(Ui.field(c, "分类", categoryEt, null));
        card.addView(Ui.space(c, 8));

        // 已有分类快捷选择
        Set<String> cats = new LinkedHashSet<>();
        JSONArray all = AppState.articles();
        if (all != null) {
            for (int i = 0; i < all.length(); i++) {
                JSONObject a = all.optJSONObject(i);
                String ct = a == null ? "" : J.str(a, "category");
                if (!ct.isEmpty()) {
                    cats.add(ct);
                }
            }
        }
        if (!cats.isEmpty()) {
            catChips = Ui.row(c);
            catChips.setTag("article_category_chips");
            for (final String ct : cats) {
                TextView ch = Ui.chip(c, ct, false);
                ch.setBackground(Ui.rippleStroke(c, Ui.roundStroke(c, Ui.OAT, 999, Ui.LINE, 1), 999, 0x1A1B2A24));
                ch.setTextColor(Ui.INK2);
                ch.setOnClickListener(new View.OnClickListener() {
                    @Override
                    public void onClick(View v) {
                        categoryEt.setText(ct);
                        categoryEt.setSelection(ct.length());
                    }
                });
                LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                        LinearLayout.LayoutParams.WRAP_CONTENT, Ui.dp(c, 30));
                lp.rightMargin = Ui.dp(c, 6);
                lp.topMargin = Ui.dp(c, 2);
                catChips.addView(ch, lp);
            }
            card.addView(catChips);
            card.addView(Ui.space(c, 8));
        }

        card.addView(Ui.space(c, 6));
        LinearLayout statusLabel = Ui.column(c);
        TextView sl = Ui.text(c, "状态", 12, Ui.INK3, Ui.MEDIUM);
        sl.setPadding(0, 0, 0, Ui.dp(c, 6));
        statusLabel.addView(sl);
        statusSeg = Ui.segmented(c, new String[]{"草稿", "已发布"}, 1);
        statusSeg.setTag("article_status_seg");
        statusLabel.addView(statusSeg);
        card.addView(statusLabel);
        page.addView(card);
        page.addView(Ui.space(c, 12));

        page.addView(Ui.kicker(c, "摘要与正文 / BODY"));
        page.addView(Ui.space(c, 10));
        LinearLayout card2 = Ui.card(c);
        excerptEt = Ui.textArea(c, "一两句话概括文章要点（列表中展示）", 2);
        excerptEt.setTag("article_excerpt_input");
        card2.addView(Ui.field(c, "摘要", excerptEt, null));
        card2.addView(Ui.space(c, 14));

        LinearLayout bodyHeader = Ui.row(c);
        bodyHeader.setGravity(Gravity.CENTER_VERTICAL);
        bodyHeader.addView(Ui.text(c, "正文（支持 Markdown）", 12, Ui.INK3, Ui.MEDIUM),
                new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f));
        previewToggle = Ui.smallButton(c, "预览", Ui.BTN_SOFT);
        previewToggle.setTag("article_preview_toggle");
        previewToggle.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                previewOn = !previewOn;
                previewToggle.setText(previewOn ? "继续编辑" : "预览");
                renderPreview();
            }
        });
        bodyHeader.addView(previewToggle);
        card2.addView(bodyHeader);
        card2.addView(Ui.space(c, 8));

        bodyEt = Ui.textArea(c, "正文内容…\n\n支持 # 标题、- 列表、> 引用、``` 代码块、**加粗**、[链接](https://…)", 12);
        bodyEt.setTag("article_body_input");
        bodyEt.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_MULTI_LINE | InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS);
        bodyEt.setMinLines(12);
        card2.addView(bodyEt);

        previewBox = Ui.column(c);
        previewBox.setTag("article_preview_box");
        previewBox.setBackground(Ui.roundStroke(c, Ui.PAPER, 12, Ui.LINE_SOFT, 1));
        previewBox.setPadding(Ui.dp(c, 14), Ui.dp(c, 12), Ui.dp(c, 14), Ui.dp(c, 12));
        previewBox.setVisibility(View.GONE);
        card2.addView(previewBox);
        page.addView(card2);

        page.addView(Ui.space(c, 20));
        saveBtn = Ui.button(c, isEdit() ? "保存修改" : "发布文章", Ui.BTN_PRIMARY, 48);
        saveBtn.setTag("article_save");
        saveBtn.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                submit();
            }
        });
        page.addView(saveBtn);

        root.addView(sv, new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, 0, 1f));

        if (isEdit()) {
            JSONObject a = AppState.article(articleId);
            if (a != null) {
                titleEt.setText(J.str(a, "title"));
                categoryEt.setText(J.str(a, "category"));
                excerptEt.setText(J.str(a, "excerpt"));
                bodyEt.setText(J.str(a, "body"));
                status = "draft".equals(J.str(a, "status")) ? "draft" : "published";
                applyStatus();
            }
        } else {
            status = "published";
            applyStatus();
        }
        statusSeg.getChildAt(0).setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                status = "draft";
                applyStatus();
            }
        });
        statusSeg.getChildAt(1).setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                status = "published";
                applyStatus();
            }
        });

        return root;
    }

    private void applyStatus() {
        Ui.setSegmented(statusSeg, "draft".equals(status) ? 0 : 1);
        if (saveBtn != null) {
            saveBtn.setText(isEdit() ? "保存修改" : ("draft".equals(status) ? "保存草稿" : "发布文章"));
        }
    }

    private void renderPreview() {
        previewBox.removeAllViews();
        if (!previewOn) {
            previewBox.setVisibility(View.GONE);
            bodyEt.setVisibility(View.VISIBLE);
            return;
        }
        String body = bodyEt.getText().toString();
        if (TextUtils.isEmpty(body.trim())) {
            TextView empty = Ui.text(c, "还没有可预览的内容，先写一点正文吧。", 13, Ui.INK3, Ui.SANS);
            previewBox.addView(empty);
        } else {
            MarkdownView.render(c, previewBox, body);
        }
        bodyEt.setVisibility(View.GONE);
        previewBox.setVisibility(View.VISIBLE);
    }

    private void submit() {
        if (saving) {
            return;
        }
        Ui.setFieldError(titleField, null);
        String title = titleEt.getText().toString().trim();
        String body = bodyEt.getText().toString().trim();
        if (title.isEmpty()) {
            Ui.setFieldError(titleField, "请填写文章标题");
            titleEt.requestFocus();
            return;
        }
        if (title.length() > 120) {
            Ui.setFieldError(titleField, "标题最多 120 个字");
            titleEt.requestFocus();
            return;
        }
        if (body.isEmpty()) {
            Ui.toast(m, "正文内容不能为空", true);
            bodyEt.requestFocus();
            return;
        }
        String excerpt = excerptEt.getText().toString().trim();
        if (excerpt.isEmpty()) {
            excerpt = Format.snippet(body, 90);
        }
        JSONObject payload = new JSONObject();
        try {
            payload.put("title", title);
            payload.put("category", categoryEt.getText().toString().trim());
            payload.put("status", status);
            payload.put("excerpt", excerpt);
            payload.put("body", body);
        } catch (Exception ignored) {
        }
        saving = true;
        Ui.setButtonEnabled(saveBtn, false);
        Api.Cb cb = new Api.Cb() {
            @Override
            public void ok(JSONObject json) {
                saving = false;
                Ui.setButtonEnabled(saveBtn, true);
                JSONObject article = json == null ? null : json.optJSONObject("article");
                if (article == null && json != null && json.has("id")) {
                    article = json;
                }
                if (article == null) {
                    Ui.toast(m, "保存失败：响应格式异常", true);
                    return;
                }
                AppState.upsertArticle(article);
                AppState.notifyChanged();
                Ui.hideKeyboard(m);
                String id = J.str(article, "id");
                if (isEdit()) {
                    Ui.toast(m, "文章已更新");
                    m.pop();
                } else {
                    Ui.toast(m, "文章已创建");
                    m.replaceTop(new ArticleScreen(m, id));
                }
            }

            @Override
            public void fail(Api.ApiError e) {
                saving = false;
                Ui.setButtonEnabled(saveBtn, true);
                Ui.toast(m, e.getMessage(), true);
            }
        };
        if (isEdit()) {
            Api.patch("/api/articles/" + Api.encodePath(articleId), payload, cb);
        } else {
            Api.post("/api/articles", payload, cb);
        }
    }
}
