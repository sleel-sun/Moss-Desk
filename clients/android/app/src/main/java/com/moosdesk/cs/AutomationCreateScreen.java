package com.moosdesk.cs;

import android.text.InputType;
import android.text.TextUtils;
import android.view.Gravity;
import android.view.View;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import org.json.JSONArray;
import org.json.JSONObject;

/** 从模板新建自动化：选择模板 + 自定义名称。 */
public class AutomationCreateScreen extends Screen {
    private final String[] selectedTemplate = {null};
    private EditText nameEt;
    private LinearLayout nameField;
    private LinearLayout templateList;
    private TextView createBtn;
    private boolean saving;
    private final java.util.List<LinearLayout> optionViews = new java.util.ArrayList<>();

    public AutomationCreateScreen(MainActivity m) {
        super(m);
    }

    @Override
    protected View build() {
        LinearLayout root = Ui.column(c);
        root.setBackgroundColor(Ui.PAPER);

        LinearLayout bar = TopBar.create(c, "新建自动化", "选一个模板开始", new Runnable() {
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

        page.addView(Ui.kicker(c, "选择模板 / TEMPLATE"));
        page.addView(Ui.space(c, 10));

        templateList = Ui.column(c);
        templateList.setTag("automation_templates");
        JSONArray templates = AppState.templates();
        if (templates == null || templates.length() == 0) {
            LinearLayout card = Ui.card(c);
            card.addView(Ui.text(c, "当前工作区没有可用的自动化模板，你仍然可以自定义一个流程名称直接创建。", 13, Ui.INK3, Ui.SANS));
            page.addView(card);
        } else {
            for (int i = 0; i < templates.length(); i++) {
                JSONObject tpl = templates.optJSONObject(i);
                if (tpl == null) {
                    continue;
                }
                templateList.addView(option(tpl));
                templateList.addView(Ui.space(c, 10));
            }
            page.addView(templateList);
        }
        page.addView(Ui.space(c, 6));

        page.addView(Ui.kicker(c, "流程名称 / NAME"));
        page.addView(Ui.space(c, 10));
        LinearLayout card = Ui.card(c);
        nameEt = Ui.input(c, "给这条自动化起个名字", InputType.TYPE_CLASS_TEXT);
        nameEt.setTag("automation_name_input");
        nameField = Ui.field(c, "名称 *", nameEt, null);
        card.addView(nameField);
        card.addView(Ui.space(c, 8));
        TextView hint = Ui.text(c, "创建后默认处于启用状态；创建后可随时在列表中暂停。", 11, Ui.INK4, Ui.SANS);
        card.addView(hint);
        page.addView(card);

        page.addView(Ui.space(c, 20));
        createBtn = Ui.button(c, "创建自动化", Ui.BTN_PRIMARY, 48);
        createBtn.setTag("automation_create_btn");
        createBtn.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                submit();
            }
        });
        page.addView(createBtn);

        root.addView(sv, new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, 0, 1f));

        // 默认选中第一个模板
        if (templates != null && templates.length() > 0) {
            JSONObject first = templates.optJSONObject(0);
            if (first != null) {
                select(0, first);
            }
        }
        return root;
    }

    private View option(final JSONObject tpl) {
        final int index = optionViews.size();
        final LinearLayout box = Ui.column(c);
        box.setBackground(Ui.pressableStroke(c, Ui.CARD, 16, Ui.LINE, 1));
        box.setPadding(Ui.dp(c, 14), Ui.dp(c, 12), Ui.dp(c, 14), Ui.dp(c, 12));
        box.setClickable(true);
        box.setFocusable(true);
        box.setTag("automation_tpl_" + J.str(tpl, "id"));
        box.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                select(index, tpl);
            }
        });

        LinearLayout top = Ui.row(c);
        top.setGravity(Gravity.CENTER_VERTICAL);
        FrameLayout iconWrap = new FrameLayout(c);
        iconWrap.setBackground(Ui.round(c, Ui.FOREST_SOFT, 10));
        int s = Ui.dp(c, 36);
        android.widget.ImageView iv = Ui.icon(c, AutomationsScreen.automationIcon(J.str(tpl, "icon")), Ui.FOREST, 17);
        FrameLayout.LayoutParams ilp = new FrameLayout.LayoutParams(Ui.dp(c, 17), Ui.dp(c, 17));
        ilp.gravity = Gravity.CENTER;
        iconWrap.addView(iv, ilp);
        top.addView(iconWrap, new LinearLayout.LayoutParams(s, s));
        top.addView(Ui.hSpacer(c, 10));
        top.addView(Ui.text(c, J.str(tpl, "name"), 15, Ui.INK, Ui.MEDIUM),
                new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f));
        FrameLayout check = new FrameLayout(c);
        check.setTag(R.id.tag_check_bg);
        check.setBackground(Ui.roundStroke(c, Ui.CARD, 999, Ui.LINE, 2));
        android.widget.ImageView tick = Ui.icon(c, R.drawable.ic_check, Ui.CREAM, 12);
        FrameLayout.LayoutParams tlp = new FrameLayout.LayoutParams(Ui.dp(c, 12), Ui.dp(c, 12));
        tlp.gravity = Gravity.CENTER;
        check.addView(tick, tlp);
        check.setTag(R.id.tag_check_bg, tick);
        top.addView(check, new LinearLayout.LayoutParams(Ui.dp(c, 22), Ui.dp(c, 22)));
        box.addView(top);

        String desc = J.str(tpl, "description");
        if (!desc.isEmpty()) {
            TextView dv = Ui.text(c, desc, 12, Ui.INK3, Ui.SANS);
            dv.setLineSpacing(Ui.dp(c, 1), 1.3f);
            dv.setPadding(0, Ui.dp(c, 8), 0, 0);
            box.addView(dv);
        }
        String trigger = J.str(tpl, "trigger");
        if (!trigger.isEmpty()) {
            LinearLayout trig = Ui.row(c);
            trig.setGravity(Gravity.CENTER_VERTICAL);
            trig.setPadding(0, Ui.dp(c, 8), 0, 0);
            trig.addView(Ui.icon(c, R.drawable.ic_bolt, Ui.FOREST, 12));
            trig.addView(Ui.text(c, " " + trigger, 11, Ui.FOREST, Ui.MEDIUM));
            box.addView(trig);
        }
        optionViews.add(box);
        return box;
    }

    private void select(int index, JSONObject tpl) {
        selectedTemplate[0] = J.str(tpl, "id");
        for (int i = 0; i < optionViews.size(); i++) {
            LinearLayout box = optionViews.get(i);
            boolean sel = i == index;
            box.setBackground(sel
                    ? Ui.rippleStroke(c, Ui.roundStroke(c, Ui.FOREST_SOFT, 16, Ui.FOREST, 2), 16, 0x1A1B2A24)
                    : Ui.rippleStroke(c, Ui.roundStroke(c, Ui.CARD, 16, Ui.LINE, 1), 16, 0x1A1B2A24));
            // 勾选圆点
            android.view.ViewGroup topRow = (android.view.ViewGroup) box.getChildAt(0);
            android.view.View check = topRow.getChildAt(topRow.getChildCount() - 1);
            Object tag = check.getTag(R.id.tag_check_bg);
            if (tag instanceof android.widget.ImageView) {
                ((android.widget.ImageView) tag).setColorFilter(sel ? Ui.CREAM : Ui.CARD);
            }
            check.setBackground(sel
                    ? Ui.round(c, Ui.FOREST, 999)
                    : Ui.roundStroke(c, Ui.CARD, 999, Ui.LINE, 2));
        }
        String name = J.str(tpl, "name");
        if (nameEt != null && (nameEt.getText().length() == 0 || nameEt.getTag(R.id.tag_auto_name) != null)) {
            nameEt.setText(name);
            nameEt.setSelection(name.length());
            nameEt.setTag(R.id.tag_auto_name, Boolean.TRUE);
        }
    }

    @Override
    public boolean onBack() {
        if (m.stackSize() <= 1) {
            return false;
        }
        Ui.hideKeyboard(m);
        m.pop();
        return true;
    }

    private void submit() {
        if (saving) {
            return;
        }
        Ui.setFieldError(nameField, null);
        String name = nameEt.getText().toString().trim();
        if (name.isEmpty()) {
            Ui.setFieldError(nameField, "请填写流程名称");
            nameEt.requestFocus();
            return;
        }
        if (name.length() > 60) {
            Ui.setFieldError(nameField, "名称最多 60 个字");
            nameEt.requestFocus();
            return;
        }
        JSONObject payload = new JSONObject();
        try {
            payload.put("name", name);
            if (!TextUtils.isEmpty(selectedTemplate[0])) {
                payload.put("templateId", selectedTemplate[0]);
            }
        } catch (Exception ignored) {
        }
        saving = true;
        Ui.setButtonEnabled(createBtn, false);
        Api.post("/api/automations", payload, new Api.Cb() {
            @Override
            public void ok(JSONObject json) {
                saving = false;
                Ui.setButtonEnabled(createBtn, true);
                JSONObject created = json == null ? null : json.optJSONObject("automation");
                if (created == null && json != null && json.has("id")) {
                    created = json;
                }
                if (created == null) {
                    Ui.toast(m, "创建失败：响应格式异常", true);
                    return;
                }
                AppState.upsertAutomation(created);
                AppState.notifyChanged();
                Ui.hideKeyboard(m);
                Ui.toast(m, "自动化已创建并启用");
                m.pop();
            }

            @Override
            public void fail(Api.ApiError e) {
                saving = false;
                Ui.setButtonEnabled(createBtn, true);
                Ui.toast(m, e.getMessage(), true);
            }
        });
    }
}
