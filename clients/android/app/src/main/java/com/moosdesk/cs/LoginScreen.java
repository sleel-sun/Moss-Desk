package com.moosdesk.cs;

import android.text.InputType;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.inputmethod.EditorInfo;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import org.json.JSONArray;
import org.json.JSONObject;

/**
 * 登录页：品牌字标 + 工作区登录表单 + 可折叠服务器地址 + 演示账号提示。
 * 登录成功且账号属于多个工作区时进入工作区选择页，否则直接拉取 bootstrap 进入工作台。
 */
public class LoginScreen extends Screen {
    private final String notice;

    private EditText emailEt;
    private EditText passwordEt;
    private EditText serverEt;
    private LinearLayout emailField;
    private LinearLayout passwordField;
    private LinearLayout serverField;
    private LinearLayout serverSection;
    private LinearLayout serverRow;
    private TextView serverValue;
    private TextView formError;
    private TextView loginBtn;
    private ScrollView scroll;
    private boolean loading = false;
    private boolean serverExpanded = false;

    private static final String DEMO_EMAIL = "lin@wildway.coffee";
    private static final String DEMO_PASSWORD = "wildway123";

    public LoginScreen(MainActivity m, String notice) {
        super(m);
        this.notice = notice;
    }

    @Override
    protected View build() {
        FrameLayout root = new FrameLayout(c);
        root.setBackgroundColor(Ui.PAPER);

        scroll = new ScrollView(c);
        scroll.setFillViewport(true);
        scroll.setOverScrollMode(View.OVER_SCROLL_IF_CONTENT_SCROLLS);
        scroll.setLayoutParams(new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        scroll.setClipToPadding(false);

        LinearLayout col = Ui.column(c);
        int pad = Ui.dp(c, 24);
        col.setPadding(pad, Ui.dp(c, 30), pad, Ui.dp(c, 30));

        // 品牌字标
        LinearLayout brand = Ui.row(c);
        brand.setGravity(Gravity.CENTER_VERTICAL);
        TextView w1 = Ui.text(c, "moss", 40, Ui.INK, Ui.SERIF_BOLD);
        w1.setLetterSpacing(-0.02f);
        TextView dot = Ui.text(c, ".", 40, Ui.CORAL, Ui.SERIF_BOLD);
        TextView desk = Ui.text(c, "DESK", 12, Ui.INK3, Ui.MONO_BOLD);
        desk.setLetterSpacing(0.32f);
        LinearLayout.LayoutParams dlp = Ui.lp(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        dlp.leftMargin = Ui.dp(c, 8);
        dlp.topMargin = Ui.dp(c, 16);
        brand.addView(w1);
        brand.addView(dot);
        brand.addView(desk, dlp);
        col.addView(brand);

        // 顶部装饰条：forest 细条 + lime 小段
        LinearLayout accent = Ui.row(c);
        View a1 = new View(c);
        a1.setBackground(Ui.round(c, Ui.FOREST, 2));
        accent.addView(a1, Ui.lp(0, Ui.dp(c, 4), 1f));
        View a2 = new View(c);
        a2.setBackground(Ui.round(c, Ui.LIME, 2));
        LinearLayout.LayoutParams a2lp = Ui.lp(Ui.dp(c, 34), Ui.dp(c, 4));
        a2lp.leftMargin = Ui.dp(c, 6);
        accent.addView(a2, a2lp);
        LinearLayout.LayoutParams accLp = Ui.match();
        accLp.topMargin = Ui.dp(c, 18);
        col.addView(accent, accLp);

        TextView title = Ui.text(c, "登录工作台", 28, Ui.INK, Ui.BOLD);
        LinearLayout.LayoutParams tlp = Ui.match();
        tlp.topMargin = Ui.dp(c, 22);
        col.addView(title, tlp);

        TextView sub = Ui.text(c, "用你的 Moss Desk 账号继续", 15, Ui.INK3, Ui.SANS);
        LinearLayout.LayoutParams slp = Ui.match();
        slp.topMargin = Ui.dp(c, 6);
        col.addView(sub, slp);

        if (notice != null && !notice.isEmpty()) {
            LinearLayout banner = Ui.row(c);
            banner.setGravity(Gravity.CENTER_VERTICAL);
            banner.setBackground(Ui.round(c, Ui.CORAL_SOFT, 12));
            banner.setPadding(Ui.dp(c, 12), Ui.dp(c, 10), Ui.dp(c, 12), Ui.dp(c, 10));
            banner.addView(Ui.icon(c, R.drawable.ic_warning, Ui.RED, 18));
            TextView bt = Ui.text(c, notice, 13, Ui.RED, Ui.MEDIUM);
            LinearLayout.LayoutParams blp = Ui.lp(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f);
            blp.leftMargin = Ui.dp(c, 8);
            banner.addView(bt, blp);
            LinearLayout.LayoutParams mlp = Ui.match();
            mlp.topMargin = Ui.dp(c, 16);
            col.addView(banner, mlp);
        }

        // 服务器地址（折叠）
        serverRow = Ui.row(c);
        serverRow.setGravity(Gravity.CENTER_VERTICAL);
        serverRow.setBackground(Ui.pressableCard(c));
        serverRow.setPadding(Ui.dp(c, 14), Ui.dp(c, 12), Ui.dp(c, 12), Ui.dp(c, 12));
        serverRow.addView(Ui.icon(c, R.drawable.ic_server, Ui.INK3, 20));
        LinearLayout srvCol = Ui.column(c);
        TextView srvK = Ui.kicker(c, "服务器地址");
        srvK.setTextColor(Ui.INK3);
        srvCol.addView(srvK);
        serverValue = Ui.text(c, "", 13, Ui.INK, Ui.MONO);
        serverValue.setSingleLine(true);
        serverValue.setEllipsize(android.text.TextUtils.TruncateAt.MIDDLE);
        LinearLayout.LayoutParams svlp = Ui.match();
        svlp.topMargin = Ui.dp(c, 2);
        srvCol.addView(serverValue, svlp);
        LinearLayout.LayoutParams sclp = Ui.lp(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f);
        sclp.leftMargin = Ui.dp(c, 10);
        serverRow.addView(srvCol, sclp);
        ImageView chevron = Ui.icon(c, R.drawable.ic_chevron_down, Ui.INK3, 20);
        chevron.setTag("server_chevron");
        serverRow.addView(chevron);
        LinearLayout.LayoutParams srlp = Ui.match();
        srlp.topMargin = Ui.dp(c, 22);
        col.addView(serverRow, srlp);

        serverSection = Ui.column(c);
        serverSection.setVisibility(View.GONE);
        serverEt = Ui.input(c, "https://moos.rust.eu.org", InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        serverEt.setTypeface(Ui.MONO);
        serverEt.setTextSize(android.util.TypedValue.COMPLEX_UNIT_SP, 13);
        serverField = Ui.field(c, "自定义服务器地址", serverEt, "");
        serverSection.addView(serverField);
        TextView srvHint = Ui.text(c, "默认使用官方站点；自托管可改成自己的地址，如 https://your-host。会自动补全 https://。", 12, Ui.INK3, Ui.SANS);
        LinearLayout.LayoutParams shlp = Ui.match();
        shlp.topMargin = Ui.dp(c, 6);
        serverSection.addView(srvHint, shlp);
        LinearLayout.LayoutParams sslp = Ui.match();
        sslp.topMargin = Ui.dp(c, 10);
        col.addView(serverSection, sslp);

        // 邮箱
        emailEt = Ui.input(c, "name@example.com", InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_EMAIL_ADDRESS);
        emailEt.setImeOptions(EditorInfo.IME_ACTION_NEXT);
        emailField = Ui.field(c, "邮箱", emailEt, "");
        LinearLayout.LayoutParams elp = Ui.match();
        elp.topMargin = Ui.dp(c, 18);
        col.addView(emailField, elp);

        // 密码
        passwordEt = Ui.passwordInput(c, "输入密码");
        passwordEt.setImeOptions(EditorInfo.IME_ACTION_DONE);
        passwordEt.setOnEditorActionListener(new TextView.OnEditorActionListener() {
            @Override
            public boolean onEditorAction(TextView v, int actionId, android.view.KeyEvent event) {
                if (actionId == EditorInfo.IME_ACTION_DONE || (event != null && event.getKeyCode() == android.view.KeyEvent.KEYCODE_ENTER && event.getAction() == android.view.KeyEvent.ACTION_DOWN)) {
                    submit();
                    return true;
                }
                return false;
            }
        });
        passwordField = Ui.field(c, "密码", passwordEt, "");
        LinearLayout.LayoutParams plp = Ui.match();
        plp.topMargin = Ui.dp(c, 14);
        col.addView(passwordField, plp);

        formError = Ui.errorText(c, "");
        formError.setVisibility(View.GONE);
        formError.setPadding(Ui.dp(c, 2), Ui.dp(c, 10), 0, 0);
        col.addView(formError);

        loginBtn = Ui.button(c, "登录工作台", Ui.BTN_PRIMARY, 50);
        LinearLayout.LayoutParams blp2 = Ui.match();
        blp2.topMargin = Ui.dp(c, 22);
        col.addView(loginBtn, blp2);
        loginBtn.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                submit();
            }
        });

        // 演示账号提示卡
        LinearLayout demo = Ui.row(c);
        demo.setGravity(Gravity.CENTER_VERTICAL);
        demo.setBackground(Ui.pressableStroke(c, Ui.GOLD_SOFT, 14, 0x33B98B3E, 1));
        demo.setPadding(Ui.dp(c, 14), Ui.dp(c, 12), Ui.dp(c, 12), Ui.dp(c, 12));
        LinearLayout demoCol = Ui.column(c);
        TextView demoK = Ui.kicker(c, "演示工作区");
        demoK.setTextColor(Ui.GOLD);
        demoCol.addView(demoK);
        TextView demoN = Ui.text(c, "林可 · 野径咖啡", 14, Ui.INK, Ui.MEDIUM);
        LinearLayout.LayoutParams dn = Ui.match();
        dn.topMargin = Ui.dp(c, 4);
        demoCol.addView(demoN, dn);
        TextView demoC = Ui.text(c, DEMO_EMAIL + " / " + DEMO_PASSWORD, 12, Ui.INK2, Ui.MONO);
        LinearLayout.LayoutParams dc = Ui.match();
        dc.topMargin = Ui.dp(c, 3);
        demoCol.addView(demoC, dc);
        LinearLayout.LayoutParams dclp = Ui.lp(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f);
        demo.addView(demoCol, dclp);
        TextView fill = Ui.pill(c, "填入账号", Ui.GOLD, Ui.WHITE);
        fill.setTextSize(android.util.TypedValue.COMPLEX_UNIT_SP, 12);
        fill.setPadding(Ui.dp(c, 10), Ui.dp(c, 5), Ui.dp(c, 10), Ui.dp(c, 5));
        demo.addView(fill);
        demo.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                emailEt.setText(DEMO_EMAIL);
                passwordEt.setText(DEMO_PASSWORD);
                formError.setVisibility(View.GONE);
                Ui.setFieldError(emailField, "");
                Ui.setFieldError(passwordField, "");
                passwordEt.requestFocus();
                passwordEt.setSelection(passwordEt.getText().length());
            }
        });
        LinearLayout.LayoutParams demodlp = Ui.match();
        demodlp.topMargin = Ui.dp(c, 22);
        col.addView(demo, demodlp);

        // 页脚
        TextView footK = Ui.kicker(c, "NATIVE ANDROID CLIENT");
        footK.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams flp = Ui.match();
        flp.topMargin = Ui.dp(c, 34);
        col.addView(footK, flp);
        TextView foot = Ui.text(c, "Moss Desk 客服 · v" + MainActivity.VERSION_NAME, 12, Ui.INK4, Ui.MONO);
        foot.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams flp2 = Ui.match();
        flp2.topMargin = Ui.dp(c, 6);
        col.addView(foot, flp2);

        scroll.addView(col, new ScrollView.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        root.addView(scroll);
        bindServerRow(root);
        return root;
    }

    @Override
    public void onShow() {
        if (emailEt == null) {
            return;
        }
        String prefill = m.pendingServerPrefill();
        boolean expand = m.pendingExpandServer() || prefill != null;
        String current = prefill != null ? prefill : (Api.server().isEmpty() ? ServerConfig.defaultUrl(c) : Api.server());
        serverEt.setText(current);
        serverValue.setText(Api.server().isEmpty() ? ServerConfig.defaultUrl(c) : Api.serverLabel());
        setServerExpanded(expand);
        m.clearPendingServerPrefill();
        emailEt.requestFocus();
    }

    private void setServerExpanded(boolean expanded) {
        serverExpanded = expanded;
        serverSection.setVisibility(expanded ? View.VISIBLE : View.GONE);
        View chev = serverRow.findViewWithTag("server_chevron");
        if (chev instanceof ImageView) {
            ((ImageView) chev).setImageResource(expanded ? R.drawable.ic_chevron_down : R.drawable.ic_chevron_right);
        }
        serverValue.setVisibility(expanded ? View.GONE : View.VISIBLE);
    }

    private void bindServerRow(final View root) {
        serverRow.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                if (serverExpanded) {
                    String s = serverEt.getText().toString().trim();
                    String n = Api.setServer(s);
                    if (n == null) {
                        Ui.setFieldError(serverField, "服务器地址格式不正确，例如 https://moos.rust.eu.org");
                        return;
                    }
                    Ui.setFieldError(serverField, "");
                    serverValue.setText(Api.serverLabel());
                    setServerExpanded(false);
                } else {
                    serverEt.setText(Api.server().isEmpty() ? ServerConfig.defaultUrl(c) : Api.server());
                    Ui.setFieldError(serverField, "");
                    setServerExpanded(true);
                    serverEt.requestFocus();
                }
            }
        });
    }

    private void submit() {
        if (loading) {
            return;
        }
        Ui.hideKeyboard(m);
        String email = emailEt.getText().toString().trim();
        String pw = passwordEt.getText().toString();
        Ui.setFieldError(emailField, "");
        Ui.setFieldError(passwordField, "");
        Ui.setFieldError(serverField, "");
        formError.setVisibility(View.GONE);
        boolean bad = false;
        if (email.isEmpty()) {
            Ui.setFieldError(emailField, "请输入邮箱");
            bad = true;
        } else if (!Format.validEmail(email)) {
            Ui.setFieldError(emailField, "邮箱格式不正确");
            bad = true;
        }
        if (pw.isEmpty()) {
            Ui.setFieldError(passwordField, "请输入密码");
            bad = true;
        }
        if (bad) {
            return;
        }
        String serverInput = serverExpanded ? serverEt.getText().toString().trim() : (Api.server().isEmpty() ? ServerConfig.defaultUrl(c) : Api.server());
        String normalized = Api.setServer(serverInput);
        if (normalized == null) {
            setServerExpanded(true);
            Ui.setFieldError(serverField, "服务器地址格式不正确，例如 https://moos.rust.eu.org");
            return;
        }
        serverValue.setText(Api.serverLabel());
        Api.clearSession();
        setLoading(true);
        Api.post("/api/auth/login", J.map("email", email, "password", pw), new Api.Cb() {
            @Override
            public void ok(JSONObject json) {
                setLoading(false);
                if (m.isFinishing()) {
                    return;
                }
                AuthPayload payload = AuthPayload.from(json);
                if (payload.tenants != null && payload.tenants.length() > 1) {
                    m.push(new WorkspacePickerScreen(m, payload));
                } else {
                    m.boot();
                }
            }

            @Override
            public void fail(Api.ApiError e) {
                setLoading(false);
                if (m.isFinishing()) {
                    return;
                }
                String msg = e.getMessage() == null || e.getMessage().isEmpty() ? "登录失败，请稍后重试" : e.getMessage();
                formError.setText(msg);
                formError.setVisibility(View.VISIBLE);
                if (e.status == 401) {
                    Ui.setFieldError(passwordField, "邮箱或密码不正确");
                } else if (e.status == 0) {
                    Ui.setFieldError(serverField, "无法连接服务器，请检查地址或网络");
                }
            }
        });
    }

    private void setLoading(boolean on) {
        loading = on;
        Ui.setButtonEnabled(loginBtn, !on);
        loginBtn.setText(on ? "正在登录…" : "登录工作台");
        emailEt.setEnabled(!on);
        passwordEt.setEnabled(!on);
        serverEt.setEnabled(!on);
        serverRow.setEnabled(!on);
    }

    @Override
    public boolean onBack() {
        return false;
    }

    @Override
    public void onHide() {
        Ui.hideKeyboard(m);
    }
}
