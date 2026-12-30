package com.moosdesk.cs;

import android.view.View;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

/** 服务器设置：查看与修改服务器地址（修改后清会话回登录页）、版本与开源许可。 */
public class ServerScreen extends Screen {
    private EditText urlEt;
    private LinearLayout field;
    private TextView saveBtn;
    private TextView currentTv;

    public ServerScreen(MainActivity m) {
        super(m);
    }

    @Override
    protected View build() {
        LinearLayout root = Ui.column(c);
        root.setBackgroundColor(Ui.PAPER);

        LinearLayout bar = TopBar.create(c, "服务器", "连接地址与版本信息", new Runnable() {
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

        // 当前连接卡片
        LinearLayout card = Ui.card(c);
        page.addView(Ui.kicker(c, "当前连接 / SERVER"));
        page.addView(Ui.space(c, 10));
        LinearLayout head = Ui.row(c);
        head.setGravity(android.view.Gravity.CENTER_VERTICAL);
        LinearLayout icWrap = Ui.center(c, 40);
        icWrap.setBackground(Ui.round(c, Ui.FOREST_SOFT, 12));
        icWrap.addView(Ui.icon(c, R.drawable.ic_server, Ui.FOREST, 20));
        head.addView(icWrap);
        LinearLayout txt = Ui.column(c);
        txt.setPadding(Ui.dp(c, 12), 0, 0, 0);
        txt.addView(Ui.text(c, "Moss Desk 服务端", 13, Ui.INK2, Ui.MEDIUM));
        currentTv = Ui.text(c, Api.server(), 12, Ui.INK3, Ui.MONO);
        currentTv.setTag("server_current");
        currentTv.setLineSpacing(Ui.dp(c, 1), 1.25f);
        txt.addView(currentTv);
        head.addView(txt, new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f));
        card.addView(head);
        page.addView(card);

        page.addView(Ui.space(c, 16));
        page.addView(Ui.kicker(c, "修改地址 / CHANGE SERVER"));
        page.addView(Ui.space(c, 10));
        LinearLayout form = Ui.card(c);
        urlEt = Ui.input(c, "https://support.example.com", android.text.InputType.TYPE_CLASS_TEXT
                | android.text.InputType.TYPE_TEXT_VARIATION_URI);
        urlEt.setTag("server_input");
        urlEt.setSingleLine(true);
        field = Ui.field(c, "服务器地址", urlEt, null);
        form.addView(field);
        TextView hint = Ui.text(c, "请输入以 http:// 或 https:// 开头的完整地址（可带端口或子路径）。修改后将退出当前登录并连接新服务器，需要使用新服务器上的账号重新登录。", 12, Ui.INK3, Ui.SANS);
        hint.setLineSpacing(Ui.dp(c, 2), 1.4f);
        hint.setPadding(Ui.dp(c, 2), Ui.dp(c, 8), 0, 0);
        form.addView(hint);
        form.addView(Ui.space(c, 14));
        saveBtn = Ui.button(c, "保存并重新登录", Ui.BTN_PRIMARY, 48);
        saveBtn.setTag("server_save");
        saveBtn.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                submit();
            }
        });
        form.addView(saveBtn);
        addGhost(form, "恢复默认地址", new Runnable() {
            @Override
            public void run() {
                urlEt.setText(ServerConfig.DEFAULT_URL);
                urlEt.setSelection(urlEt.getText().length());
            }
        });
        addGhost(form, "取消", new Runnable() {
            @Override
            public void run() {
                Ui.hideKeyboard(m);
                m.pop();
            }
        });
        page.addView(form);

        page.addView(Ui.space(c, 16));
        page.addView(Ui.kicker(c, "关于 / ABOUT"));
        page.addView(Ui.space(c, 10));
        LinearLayout about = Ui.card(c);
        addInfo(about, R.drawable.ic_server, "应用版本", MainActivity.VERSION_NAME + "（" + MainActivity.VERSION_CODE + "）");
        addInfo(about, R.drawable.ic_lock, "开源许可", "Apache License 2.0");
        addInfo(about, R.drawable.ic_globe, "服务端地址", Api.server());
        page.addView(about);

        root.addView(sv, new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, 0, 1f));

        urlEt.setText(Api.server().isEmpty() ? ServerConfig.load(c) : Api.server());
        return root;
    }

    private void addGhost(LinearLayout parent, String label, final Runnable onClick) {
        TextView b = Ui.button(c, label, Ui.BTN_GHOST, 42);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT);
        lp.topMargin = Ui.dp(c, 6);
        b.setLayoutParams(lp);
        b.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                onClick.run();
            }
        });
        parent.addView(b);
    }

    private void addInfo(LinearLayout parent, int icon, String label, String value) {
        LinearLayout row = Ui.row(c);
        row.setGravity(android.view.Gravity.CENTER_VERTICAL);
        row.setPadding(0, Ui.dp(c, 8), 0, Ui.dp(c, 8));
        row.addView(Ui.icon(c, icon, Ui.INK3, 18));
        TextView l = Ui.text(c, label, 13, Ui.INK3, Ui.SANS);
        l.setPadding(Ui.dp(c, 10), 0, 0, 0);
        row.addView(l, new LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT,
                LinearLayout.LayoutParams.WRAP_CONTENT));
        TextView v = Ui.text(c, value, 13, Ui.INK, Ui.MEDIUM);
        v.setGravity(android.view.Gravity.END);
        v.setSingleLine(true);
        v.setEllipsize(android.text.TextUtils.TruncateAt.MIDDLE);
        v.setPadding(Ui.dp(c, 10), 0, 0, 0);
        row.addView(v, new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f));
        parent.addView(row);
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
        Ui.setFieldError(field, null);
        final String raw = urlEt.getText().toString().trim();
        final String normalized = ServerConfig.normalize(raw);
        if (normalized == null) {
            Ui.setFieldError(field, "服务器地址格式不正确，请输入 http:// 或 https:// 开头的完整地址");
            urlEt.requestFocus();
            return;
        }
        if (normalized.equals(Api.server())) {
            Ui.hideKeyboard(m);
            ServerConfig.markConfigured(c);
            Ui.toast(m, "服务器地址未变化");
            return;
        }
        Ui.hideKeyboard(m);
        Ui.confirm(m, "修改服务器地址", "将连接到 " + normalized + " 并退出当前登录，需要使用新服务器上的账号重新登录。", "保存并重新登录", false, new Ui.Action() {
            @Override
            public void run() {
                String saved = ServerConfig.save(c, raw);
                if (saved == null) {
                    Ui.setFieldError(field, "服务器地址格式不正确，请输入 http:// 或 https:// 开头的完整地址");
                    return;
                }
                m.changeServer(saved);
            }
        });
    }
}
