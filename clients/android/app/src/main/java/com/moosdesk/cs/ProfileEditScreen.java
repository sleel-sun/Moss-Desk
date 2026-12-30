package com.moosdesk.cs;

import android.text.InputType;
import android.view.Gravity;
import android.view.View;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import org.json.JSONObject;

/** 编辑资料：姓名、登录邮箱 → POST /api/auth/profile。 */
public class ProfileEditScreen extends Screen {
    private EditText nameEt;
    private EditText emailEt;
    private LinearLayout nameField;
    private LinearLayout emailField;
    private TextView saveBtn;
    private boolean saving;

    public ProfileEditScreen(MainActivity m) {
        super(m);
    }

    @Override
    protected View build() {
        LinearLayout root = Ui.column(c);
        root.setBackgroundColor(Ui.PAPER);

        LinearLayout bar = TopBar.create(c, "编辑资料", "修改姓名与登录邮箱", new Runnable() {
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

        JSONObject user = AppState.currentUser();

        // 头像预览
        LinearLayout hero = Ui.column(c);
        hero.setGravity(Gravity.CENTER_HORIZONTAL);
        hero.setPadding(0, Ui.dp(c, 6), 0, Ui.dp(c, 14));
        hero.addView(Ui.avatar(c, J.str(user, "name", "客服"), J.str(user, "color", "#2F5D43"), 64));
        hero.addView(Ui.space(c, 8));
        hero.addView(Ui.text(c, J.str(user, "role", "客服") + " · " + AppState.workspaceName(), 12, Ui.INK3, Ui.SANS));
        page.addView(hero);

        page.addView(Ui.kicker(c, "账号信息 / PROFILE"));
        page.addView(Ui.space(c, 10));
        LinearLayout card = Ui.card(c);

        nameEt = Ui.input(c, "你的姓名", InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_CAP_WORDS);
        nameEt.setTag("profile_name");
        nameField = Ui.field(c, "姓名 *", nameEt, null);
        card.addView(nameField);
        card.addView(Ui.space(c, 12));

        emailEt = Ui.input(c, "name@example.com", InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_EMAIL_ADDRESS);
        emailEt.setTag("profile_email");
        emailField = Ui.field(c, "登录邮箱", emailEt, null);
        card.addView(emailField);
        TextView emailHint = Ui.text(c, "邮箱用于登录与接收通知，修改后请使用新邮箱登录。", 11, Ui.INK4, Ui.SANS);
        emailHint.setPadding(Ui.dp(c, 2), 0, 0, 0);
        card.addView(emailHint);
        page.addView(card);

        page.addView(Ui.space(c, 20));
        saveBtn = Ui.button(c, "保存资料", Ui.BTN_PRIMARY, 48);
        saveBtn.setTag("profile_save");
        saveBtn.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                submit();
            }
        });
        page.addView(saveBtn);

        page.addView(Ui.space(c, 10));
        View cancel = Ui.button(c, "取消", Ui.BTN_GHOST, 44);
        cancel.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                Ui.hideKeyboard(m);
                m.pop();
            }
        });
        page.addView(cancel);

        root.addView(sv, new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, 0, 1f));

        nameEt.setText(J.str(user, "name"));
        emailEt.setText(J.str(user, "email"));
        return root;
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
        Ui.setFieldError(emailField, null);
        final String name = nameEt.getText().toString().trim();
        final String email = emailEt.getText().toString().trim();
        if (name.isEmpty()) {
            Ui.setFieldError(nameField, "请填写姓名");
            nameEt.requestFocus();
            return;
        }
        if (name.length() > 40) {
            Ui.setFieldError(nameField, "姓名最多 40 个字");
            nameEt.requestFocus();
            return;
        }
        if (!email.isEmpty() && !Format.validEmail(email)) {
            Ui.setFieldError(emailField, "邮箱格式不正确，请检查后重试");
            emailEt.requestFocus();
            return;
        }
        JSONObject payload = new JSONObject();
        try {
            payload.put("name", name);
            payload.put("email", email);
        } catch (Exception ignored) {
        }
        saving = true;
        Ui.setButtonEnabled(saveBtn, false);
        Api.post("/api/auth/profile", payload, new Api.Cb() {
            @Override
            public void ok(JSONObject json) {
                saving = false;
                Ui.setButtonEnabled(saveBtn, true);
                AppState.patchCurrentUser(name, email);
                AppState.notifyChanged();
                Ui.hideKeyboard(m);
                Ui.toast(m, "资料已更新");
                m.pop();
            }

            @Override
            public void fail(Api.ApiError e) {
                saving = false;
                Ui.setButtonEnabled(saveBtn, true);
                if (e.status == 409) {
                    Ui.setFieldError(emailField, e.getMessage());
                    emailEt.requestFocus();
                } else if (e.getMessage() != null && e.getMessage().contains("邮箱")) {
                    Ui.setFieldError(emailField, e.getMessage());
                } else if (e.getMessage() != null && e.getMessage().contains("姓名")) {
                    Ui.setFieldError(nameField, e.getMessage());
                } else {
                    Ui.toast(m, e.getMessage(), true);
                }
            }
        });
    }
}
