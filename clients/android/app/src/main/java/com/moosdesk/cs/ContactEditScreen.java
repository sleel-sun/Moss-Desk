package com.moosdesk.cs;

import android.text.TextUtils;
import android.view.View;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ScrollView;

import org.json.JSONArray;
import org.json.JSONObject;

/** 新建 / 编辑联系人表单：姓名*、邮箱、电话、公司、地区、标签、备注。 */
public class ContactEditScreen extends Screen {
    private final String contactId;
    private EditText nameEt;
    private EditText emailEt;
    private EditText phoneEt;
    private EditText companyEt;
    private EditText locationEt;
    private EditText tagsEt;
    private EditText noteEt;
    private LinearLayout nameField;
    private LinearLayout emailField;
    private View saveBtn;
    private boolean saving;

    public ContactEditScreen(MainActivity m, String contactId) {
        super(m);
        this.contactId = contactId;
    }

    private boolean isEdit() {
        return contactId != null && !contactId.isEmpty();
    }

    @Override
    protected View build() {
        LinearLayout root = Ui.column(c);
        root.setBackgroundColor(Ui.PAPER);

        LinearLayout bar = TopBar.create(c, isEdit() ? "编辑联系人" : "新建联系人",
                isEdit() ? "修改后保存即生效" : "填写基本资料，之后可随时补充", new Runnable() {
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
        page.setPadding(Ui.dp(c, 16), Ui.dp(c, 6), Ui.dp(c, 16), Ui.dp(c, 28));
        sv.addView(page, new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT));

        JSONObject existing = isEdit() ? AppState.contact(contactId) : null;

        page.addView(Ui.kicker(c, "基本资料 / PROFILE"));
        page.addView(Ui.space(c, 10));

        LinearLayout card = Ui.card(c);
        nameEt = Ui.input(c, "客户姓名", android.text.InputType.TYPE_CLASS_TEXT | android.text.InputType.TYPE_TEXT_FLAG_CAP_WORDS);
        nameEt.setTag("contact_name");
        nameField = Ui.field(c, "姓名 *", nameEt, null);
        card.addView(nameField);
        card.addView(Ui.space(c, 12));

        emailEt = Ui.input(c, "name@example.com", android.text.InputType.TYPE_CLASS_TEXT | android.text.InputType.TYPE_TEXT_VARIATION_EMAIL_ADDRESS);
        emailEt.setTag("contact_email");
        emailField = Ui.field(c, "邮箱", emailEt, null);
        card.addView(emailField);
        card.addView(Ui.space(c, 12));

        phoneEt = Ui.input(c, "手机号或座机", android.text.InputType.TYPE_CLASS_PHONE);
        phoneEt.setTag("contact_phone");
        card.addView(Ui.field(c, "电话", phoneEt, null));
        card.addView(Ui.space(c, 12));

        companyEt = Ui.input(c, "所在公司 / 组织", android.text.InputType.TYPE_CLASS_TEXT);
        companyEt.setTag("contact_company");
        card.addView(Ui.field(c, "公司", companyEt, null));
        card.addView(Ui.space(c, 12));

        locationEt = Ui.input(c, "城市 / 地区", android.text.InputType.TYPE_CLASS_TEXT);
        locationEt.setTag("contact_location");
        card.addView(Ui.field(c, "地区", locationEt, null));
        page.addView(card);
        page.addView(Ui.space(c, 12));

        page.addView(Ui.kicker(c, "标签与备注 / NOTES"));
        page.addView(Ui.space(c, 10));
        LinearLayout card2 = Ui.card(c);
        tagsEt = Ui.input(c, "例如：会员，高价值", android.text.InputType.TYPE_CLASS_TEXT);
        tagsEt.setTag("contact_tags");
        card2.addView(Ui.field(c, "标签", tagsEt, null));
        android.widget.TextView tagHint = Ui.text(c, "用逗号分隔，最多 8 个标签，单个不超过 20 个字", 11, Ui.INK4, Ui.SANS);
        tagHint.setPadding(Ui.dp(c, 2), Ui.dp(c, 2), 0, 0);
        tagHint.setTag("contact_tags_hint");
        card2.addView(tagHint);
        card2.addView(Ui.space(c, 12));
        noteEt = Ui.textArea(c, "记录偏好、历史问题或沟通注意事项…", 4);
        noteEt.setTag("contact_note");
        card2.addView(Ui.field(c, "备注（仅团队可见）", noteEt, null));
        page.addView(card2);

        page.addView(Ui.space(c, 20));
        saveBtn = Ui.button(c, isEdit() ? "保存修改" : "创建联系人", Ui.BTN_PRIMARY, 48);
        saveBtn.setTag("contact_save");
        saveBtn.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                submit();
            }
        });
        page.addView(saveBtn);

        if (isEdit()) {
            page.addView(Ui.space(c, 10));
            View del = Ui.button(c, "取消编辑", Ui.BTN_GHOST, 44);
            del.setOnClickListener(new View.OnClickListener() {
                @Override
                public void onClick(View v) {
                    Ui.hideKeyboard(m);
                    m.pop();
                }
            });
            page.addView(del);
        }

        if (existing != null) {
            nameEt.setText(J.str(existing, "name"));
            emailEt.setText(J.str(existing, "email"));
            phoneEt.setText(J.str(existing, "phone"));
            companyEt.setText(J.str(existing, "company"));
            locationEt.setText(J.str(existing, "location"));
            noteEt.setText(J.str(existing, "note"));
            JSONArray tags = existing.optJSONArray("tags");
            if (tags != null && tags.length() > 0) {
                StringBuilder sb = new StringBuilder();
                for (int i = 0; i < tags.length(); i++) {
                    String t = tags.optString(i);
                    if (t == null || t.isEmpty()) {
                        continue;
                    }
                    if (sb.length() > 0) {
                        sb.append("，");
                    }
                    sb.append(t);
                }
                tagsEt.setText(sb.toString());
            }
        }

        root.addView(sv, new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, 0, 1f));
        return root;
    }

    private void submit() {
        if (saving) {
            return;
        }
        Ui.setFieldError(nameField, null);
        Ui.setFieldError(emailField, null);
        String name = nameEt.getText().toString().trim();
        String email = emailEt.getText().toString().trim();
        if (name.isEmpty()) {
            Ui.setFieldError(nameField, "请填写联系人姓名");
            nameEt.requestFocus();
            return;
        }
        if (name.length() > 60) {
            Ui.setFieldError(nameField, "姓名最多 60 个字");
            nameEt.requestFocus();
            return;
        }
        if (!email.isEmpty() && !Format.validEmail(email)) {
            Ui.setFieldError(emailField, "邮箱格式不正确，请检查后重试");
            emailEt.requestFocus();
            return;
        }
        java.util.List<String> tagList = Format.parseTags(tagsEt.getText().toString());
        if (tagList.size() > 8) {
            Ui.toast(m, "最多添加 8 个标签", true);
            return;
        }
        JSONObject body = new JSONObject();
        try {
            body.put("name", name);
            body.put("email", email);
            body.put("phone", phoneEt.getText().toString().trim());
            body.put("company", companyEt.getText().toString().trim());
            body.put("location", locationEt.getText().toString().trim());
            JSONArray tags = new JSONArray();
            for (int i = 0; i < tagList.size(); i++) {
                tags.put(tagList.get(i));
            }
            body.put("tags", tags);
            body.put("note", noteEt.getText().toString().trim());
        } catch (Exception ignored) {
        }
        saving = true;
        Ui.setButtonEnabled((android.widget.TextView) saveBtn, false);
        Api.Cb cb = new Api.Cb() {
            @Override
            public void ok(JSONObject json) {
                saving = false;
                Ui.setButtonEnabled((android.widget.TextView) saveBtn, true);
                JSONObject contact = json == null ? null : json.optJSONObject("contact");
                if (contact == null && json != null && json.has("id")) {
                    contact = json;
                }
                if (contact == null) {
                    Ui.toast(m, "保存失败：响应格式异常", true);
                    return;
                }
                AppState.upsertContact(contact);
                AppState.notifyChanged();
                Ui.hideKeyboard(m);
                String cid = J.str(contact, "id");
                if (isEdit()) {
                    Ui.toast(m, "联系人已更新");
                    m.pop();
                } else {
                    Ui.toast(m, "联系人已创建");
                    m.replaceTop(new ContactDetailScreen(m, cid));
                }
            }

            @Override
            public void fail(Api.ApiError e) {
                saving = false;
                Ui.setButtonEnabled((android.widget.TextView) saveBtn, true);
                Ui.toast(m, e.getMessage(), true);
            }
        };
        String path = isEdit() ? "/api/contacts/" + Api.encodePath(contactId) : "/api/contacts";
        Api.call(isEdit() ? "PATCH" : "POST", path, body, cb);
    }
}
