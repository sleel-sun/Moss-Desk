package com.moosdesk.cs;

import android.view.View;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import org.json.JSONObject;

/** 修改密码：当前密码、新密码、确认新密码 → POST /api/auth/change-password。 */
public class PasswordScreen extends Screen {
    private EditText currentEt;
    private EditText newEt;
    private EditText confirmEt;
    private LinearLayout currentField;
    private LinearLayout newField;
    private LinearLayout confirmField;
    private TextView saveBtn;
    private boolean saving;

    public PasswordScreen(MainActivity m) {
        super(m);
    }

    @Override
    protected View build() {
        LinearLayout root = Ui.column(c);
        root.setBackgroundColor(Ui.PAPER);

        LinearLayout bar = TopBar.create(c, "修改密码", "修改后其他设备上的登录会失效", new Runnable() {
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

        // 安全提示卡
        LinearLayout tip = Ui.card(c);
        tip.setBackground(Ui.round(c, Ui.FOREST_SOFT, 16));
        LinearLayout tipRow = Ui.row(c);
        tipRow.setGravity(android.view.Gravity.TOP);
        tipRow.addView(Ui.icon(c, R.drawable.ic_lock, Ui.FOREST, 16));
        TextView tipTv = Ui.text(c, " 为了账号安全，修改密码后其他设备上的登录会话会立即失效，当前设备保持登录。", 12, Ui.FOREST, Ui.SANS);
        tipTv.setLineSpacing(Ui.dp(c, 2), 1.35f);
        tipRow.addView(tipTv, new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f));
        tip.addView(tipRow);
        page.addView(tip);
        page.addView(Ui.space(c, 14));

        page.addView(Ui.kicker(c, "密码 / PASSWORD"));
        page.addView(Ui.space(c, 10));

        LinearLayout card = Ui.card(c);
        currentEt = Ui.passwordInput(c, "当前使用的密码");
        currentEt.setTag("password_current");
        currentField = Ui.field(c, "当前密码 *", currentEt, null);
        card.addView(currentField);
        card.addView(Ui.space(c, 12));

        newEt = Ui.passwordInput(c, "至少 8 位字符");
        newEt.setTag("password_new");
        newField = Ui.field(c, "新密码 *", newEt, null);
        card.addView(newField);
        card.addView(Ui.space(c, 12));

        confirmEt = Ui.passwordInput(c, "再次输入新密码");
        confirmEt.setTag("password_confirm");
        confirmField = Ui.field(c, "确认新密码 *", confirmEt, null);
        card.addView(confirmField);
        card.addView(Ui.space(c, 6));
        TextView hint = Ui.text(c, "新密码至少 8 位字符，建议混合字母、数字与符号。", 11, Ui.INK4, Ui.SANS);
        hint.setPadding(Ui.dp(c, 2), 0, 0, 0);
        card.addView(hint);
        page.addView(card);

        page.addView(Ui.space(c, 20));
        saveBtn = Ui.button(c, "确认修改密码", Ui.BTN_PRIMARY, 48);
        saveBtn.setTag("password_save");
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
        Ui.setFieldError(currentField, null);
        Ui.setFieldError(newField, null);
        Ui.setFieldError(confirmField, null);
        String current = currentEt.getText().toString();
        String next = newEt.getText().toString();
        String confirm = confirmEt.getText().toString();
        if (current.isEmpty()) {
            Ui.setFieldError(currentField, "请输入当前密码");
            currentEt.requestFocus();
            return;
        }
        if (next.isEmpty()) {
            Ui.setFieldError(newField, "请输入新密码");
            newEt.requestFocus();
            return;
        }
        if (next.length() < 8) {
            Ui.setFieldError(newField, "密码至少需要 8 位字符");
            newEt.requestFocus();
            return;
        }
        if (!next.equals(confirm)) {
            Ui.setFieldError(confirmField, "两次输入的新密码不一致");
            confirmEt.requestFocus();
            return;
        }
        if (next.equals(current)) {
            Ui.setFieldError(newField, "新密码不能与当前密码相同");
            newEt.requestFocus();
            return;
        }
        JSONObject payload = new JSONObject();
        try {
            payload.put("currentPassword", current);
            payload.put("newPassword", next);
        } catch (Exception ignored) {
        }
        saving = true;
        Ui.setButtonEnabled(saveBtn, false);
        Api.post("/api/auth/change-password", payload, new Api.Cb() {
            @Override
            public void ok(JSONObject json) {
                saving = false;
                Ui.setButtonEnabled(saveBtn, true);
                currentEt.setText("");
                newEt.setText("");
                confirmEt.setText("");
                Ui.hideKeyboard(m);
                Ui.toast(m, "密码已修改，其他设备已下线");
                m.pop();
            }

            @Override
            public void fail(Api.ApiError e) {
                saving = false;
                Ui.setButtonEnabled(saveBtn, true);
                String msg = e.getMessage() == null ? "" : e.getMessage();
                if (msg.contains("当前密码")) {
                    Ui.setFieldError(currentField, msg);
                    currentEt.requestFocus();
                } else if (msg.contains("密码")) {
                    Ui.setFieldError(newField, msg);
                    newEt.requestFocus();
                } else {
                    Ui.toast(m, msg, true);
                }
            }
        });
    }
}
