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

/** 快捷回复管理：列表、新建、删除（不支持编辑，与 Web 端一致）。 */
public class CannedScreen extends Screen {
    private LinearLayout content;
    private ScrollView scroll;
    private LinearLayout formCard;
    private EditText titleEt;
    private EditText shortcutEt;
    private EditText categoryEt;
    private EditText bodyEt;
    private LinearLayout titleField;
    private LinearLayout bodyField;
    private TextView saveBtn;
    private boolean formOpen;
    private boolean saving;
    private String renderedKey;

    public CannedScreen(MainActivity m) {
        super(m);
    }

    @Override
    protected View build() {
        LinearLayout root = Ui.column(c);
        root.setBackgroundColor(Ui.PAPER);

        LinearLayout bar = TopBar.create(c, "快捷回复", "常用话术，一键填充到输入框", new Runnable() {
            @Override
            public void run() {
                Ui.hideKeyboard(m);
                m.pop();
            }
        });
        View add = Ui.iconButton(c, R.drawable.ic_plus, Ui.FOREST, 44, 20, new Runnable() {
            @Override
            public void run() {
                toggleForm();
            }
        });
        add.setTag("canned_new");
        add.setContentDescription("新建快捷回复");
        TopBar.addAction(bar, add);
        root.addView(bar, new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT));

        scroll = new ScrollView(c);
        scroll.setClipToPadding(false);
        scroll.setVerticalScrollBarEnabled(false);
        scroll.setOverScrollMode(View.OVER_SCROLL_NEVER);
        content = Ui.column(c);
        content.setPadding(Ui.dp(c, 16), Ui.dp(c, 6), Ui.dp(c, 16), Ui.dp(c, 28));
        scroll.addView(content, new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT));
        root.addView(scroll, new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, 0, 1f));

        // 新建表单（默认收起）
        formCard = Ui.column(c);
        formCard.setBackground(Ui.roundStroke(c, Ui.CARD, 16, Ui.FOREST, 1));
        formCard.setPadding(Ui.dp(c, 16), Ui.dp(c, 14), Ui.dp(c, 16), Ui.dp(c, 16));
        formCard.setTag("canned_form");
        LinearLayout formHead = Ui.row(c);
        formHead.setGravity(Gravity.CENTER_VERTICAL);
        formHead.addView(Ui.text(c, "新建快捷回复", 15, Ui.INK, Ui.MEDIUM),
                new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f));
        View closeForm = Ui.iconButton(c, R.drawable.ic_close, Ui.INK3, new Runnable() {
            @Override
            public void run() {
                toggleForm();
            }
        });
        formHead.addView(closeForm);
        formCard.addView(formHead);
        formCard.addView(Ui.space(c, 10));

        titleEt = Ui.input(c, "例如：物流延迟安抚", InputType.TYPE_CLASS_TEXT);
        titleEt.setTag("canned_title");
        titleField = Ui.field(c, "标题 *", titleEt, null);
        formCard.addView(titleField);
        formCard.addView(Ui.space(c, 10));

        LinearLayout two = Ui.row(c);
        shortcutEt = Ui.input(c, "例如：/delay", InputType.TYPE_CLASS_TEXT);
        shortcutEt.setTag("canned_shortcut");
        LinearLayout scField = Ui.field(c, "快捷指令", shortcutEt, null);
        categoryEt = Ui.input(c, "例如：售后", InputType.TYPE_CLASS_TEXT);
        categoryEt.setTag("canned_category");
        LinearLayout catField = Ui.field(c, "分类", categoryEt, null);
        LinearLayout.LayoutParams lp1 = new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f);
        lp1.rightMargin = Ui.dp(c, 10);
        two.addView(scField, lp1);
        two.addView(catField, new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f));
        formCard.addView(two);
        formCard.addView(Ui.space(c, 10));

        bodyEt = Ui.textArea(c, "回复内容…", 4);
        bodyEt.setTag("canned_body");
        bodyField = Ui.field(c, "内容 *", bodyEt, null);
        formCard.addView(bodyField);
        formCard.addView(Ui.space(c, 14));

        saveBtn = Ui.button(c, "保存快捷回复", Ui.BTN_PRIMARY, 46);
        saveBtn.setTag("canned_save");
        saveBtn.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                submit();
            }
        });
        formCard.addView(saveBtn);
        formCard.setVisibility(View.GONE);
        return root;
    }

    @Override
    public boolean onBack() {
        if (formOpen) {
            toggleForm();
            return true;
        }
        if (m.stackSize() <= 1) {
            return false;
        }
        Ui.hideKeyboard(m);
        m.pop();
        return true;
    }

    @Override
    public void onShow() {
        renderedKey = null;
        render();
    }

    @Override
    public void onStateChanged() {
        render();
    }

    @Override
    public void onHide() {
        Ui.hideKeyboard(m);
    }

    private void toggleForm() {
        formOpen = !formOpen;
        formCard.setVisibility(formOpen ? View.VISIBLE : View.GONE);
        if (formOpen) {
            content.removeView(formCard);
            content.addView(formCard, 0);
            scroll.post(new Runnable() {
                @Override
                public void run() {
                    scroll.smoothScrollTo(0, 0);
                }
            });
            titleEt.requestFocus();
        } else {
            Ui.hideKeyboard(m);
        }
    }

    private void render() {
        JSONArray canned = AppState.canned();
        String key = canned == null ? "0" : String.valueOf(canned.length());
        if (key.equals(renderedKey)) {
            return;
        }
        renderedKey = key;
        content.removeAllViews();
        if (formOpen) {
            content.addView(formCard, 0);
        }

        content.addView(Ui.kicker(c, "快捷回复 / CANNED REPLIES"));
        content.addView(Ui.space(c, 8));
        LinearLayout summary = Ui.row(c);
        summary.setGravity(Gravity.CENTER_VERTICAL);
        summary.addView(Ui.text(c, "共 " + (canned == null ? 0 : canned.length()) + " 条快捷回复", 13, Ui.INK2, Ui.MEDIUM));
        summary.addView(new View(c), new LinearLayout.LayoutParams(0, 1, 1f));
        summary.addView(Ui.pill(c, "对话页可用", Ui.FOREST_SOFT, Ui.FOREST));
        content.addView(summary);
        content.addView(Ui.space(c, 12));

        if (canned == null || canned.length() == 0) {
            content.addView(Ui.emptyState(c, R.drawable.ic_send, "还没有快捷回复", "把高频问题的标准回答存成快捷回复，对话中一键填充。",
                    "新建快捷回复", new Runnable() {
                        @Override
                        public void run() {
                            if (!formOpen) {
                                toggleForm();
                            }
                        }
                    }));
            return;
        }

        for (int i = 0; i < canned.length(); i++) {
            JSONObject o = canned.optJSONObject(i);
            if (o == null) {
                continue;
            }
            content.addView(buildCard(o));
            content.addView(Ui.space(c, 10));
        }
        TextView note = Ui.text(c, "快捷回复不支持修改，如需调整可删除后重新创建。", 11, Ui.INK4, Ui.SANS);
        note.setGravity(Gravity.CENTER);
        content.addView(note);
    }

    private View buildCard(final JSONObject o) {
        final String id = J.str(o, "id");
        LinearLayout card = Ui.column(c);
        card.setBackground(Ui.roundStroke(c, Ui.CARD, 16, Ui.LINE, 1));
        card.setPadding(Ui.dp(c, 16), Ui.dp(c, 13), Ui.dp(c, 8), Ui.dp(c, 13));
        card.setTag("canned_item_" + id);

        LinearLayout top = Ui.row(c);
        top.setGravity(Gravity.CENTER_VERTICAL);
        String title = J.str(o, "title");
        TextView tt = Ui.text(c, title, 15, Ui.INK, Ui.MEDIUM);
        tt.setSingleLine(true);
        tt.setEllipsize(TextUtils.TruncateAt.END);
        top.addView(tt, new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f));
        top.addView(Ui.hSpacer(c, 8));
        View del = Ui.iconButton(c, R.drawable.ic_trash, Ui.INK3, 40, 18, new Runnable() {
            @Override
            public void run() {
                confirmDelete(o);
            }
        });
        del.setTag("canned_delete_" + id);
        del.setContentDescription("删除快捷回复");
        top.addView(del);
        card.addView(top);

        LinearLayout meta = Ui.row(c);
        meta.setGravity(Gravity.CENTER_VERTICAL);
        String shortcut = J.str(o, "shortcut");
        if (!shortcut.isEmpty()) {
            TextView sc = Ui.text(c, shortcut, 11, Ui.FOREST, Ui.MONO);
            sc.setBackground(Ui.round(c, Ui.FOREST_SOFT, 6));
            sc.setPadding(Ui.dp(c, 6), Ui.dp(c, 2), Ui.dp(c, 6), Ui.dp(c, 2));
            meta.addView(sc);
            meta.addView(Ui.hSpacer(c, 6));
        }
        String cat = J.str(o, "category");
        if (!cat.isEmpty()) {
            meta.addView(Ui.pill(c, cat, Ui.OAT, Ui.INK2));
        }
        card.addView(meta);

        String body = J.str(o, "body");
        TextView bv = Ui.text(c, body, 13, Ui.INK3, Ui.SANS);
        bv.setMaxLines(3);
        bv.setEllipsize(TextUtils.TruncateAt.END);
        bv.setLineSpacing(Ui.dp(c, 2), 1.3f);
        bv.setPadding(0, Ui.dp(c, 8), Ui.dp(c, 8), 0);
        card.addView(bv);
        return card;
    }

    private void confirmDelete(final JSONObject o) {
        Ui.confirm(m, "删除快捷回复？", "「" + J.str(o, "title") + "」删除后无法恢复。", "删除", true, new Ui.Action() {
            @Override
            public void run() {
                delete(o);
            }
        });
    }

    private void delete(JSONObject o) {
        String id = J.str(o, "id");
        Api.del("/api/canned/" + Api.encodePath(id), new Api.Cb() {
            @Override
            public void ok(JSONObject json) {
                if (json != null && json.optJSONArray("canned") != null) {
                    AppState.setCanned(json.optJSONArray("canned"));
                }
                AppState.notifyChanged();
                renderedKey = null;
                render();
                Ui.toast(m, "快捷回复已删除");
            }

            @Override
            public void fail(Api.ApiError e) {
                Ui.toast(m, e.getMessage(), true);
            }
        });
    }

    private void submit() {
        if (saving) {
            return;
        }
        Ui.setFieldError(titleField, null);
        Ui.setFieldError(bodyField, null);
        String title = titleEt.getText().toString().trim();
        String body = bodyEt.getText().toString().trim();
        if (title.isEmpty()) {
            Ui.setFieldError(titleField, "请填写标题");
            titleEt.requestFocus();
            return;
        }
        if (body.isEmpty()) {
            Ui.setFieldError(bodyField, "请填写回复内容");
            bodyEt.requestFocus();
            return;
        }
        JSONObject payload = new JSONObject();
        try {
            payload.put("title", title);
            payload.put("shortcut", shortcutEt.getText().toString().trim());
            payload.put("category", categoryEt.getText().toString().trim());
            payload.put("body", body);
        } catch (Exception ignored) {
        }
        saving = true;
        Ui.setButtonEnabled(saveBtn, false);
        Api.post("/api/canned", payload, new Api.Cb() {
            @Override
            public void ok(JSONObject json) {
                saving = false;
                Ui.setButtonEnabled(saveBtn, true);
                if (json != null && json.optJSONArray("canned") != null) {
                    AppState.setCanned(json.optJSONArray("canned"));
                }
                AppState.notifyChanged();
                Ui.hideKeyboard(m);
                titleEt.setText("");
                shortcutEt.setText("");
                categoryEt.setText("");
                bodyEt.setText("");
                formOpen = false;
                formCard.setVisibility(View.GONE);
                renderedKey = null;
                render();
                Ui.toast(m, "快捷回复已保存");
            }

            @Override
            public void fail(Api.ApiError e) {
                saving = false;
                Ui.setButtonEnabled(saveBtn, true);
                Ui.toast(m, e.getMessage(), true);
            }
        });
    }
}
