package com.moosdesk.cs;

import android.app.Activity;
import android.content.Context;
import android.text.TextUtils;
import android.view.Gravity;
import android.view.View;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import org.json.JSONArray;
import org.json.JSONObject;

/** 我的 / 设置 Tab：工作区、通知与推送、账号、服务器。 */
public class MeTab extends Tab {
    private ScrollView scroll;
    private LinearLayout content;
    private String renderedKey;

    public MeTab(HomeScreen home) {
        super(home);
    }

    @Override
    protected View build() {
        LinearLayout root = Ui.column(c);
        root.setBackgroundColor(Ui.PAPER);

        scroll = new ScrollView(c);
        scroll.setClipToPadding(false);
        scroll.setVerticalScrollBarEnabled(false);
        scroll.setOverScrollMode(View.OVER_SCROLL_NEVER);
        content = Ui.column(c);
        content.setPadding(Ui.dp(c, 16), Ui.dp(c, 12), Ui.dp(c, 16), Ui.dp(c, 30));
        scroll.addView(content, new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT));
        root.addView(scroll, new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, 0, 1f));
        return root;
    }

    @Override
    public void onShow() {
        ensureBuilt();
        renderedKey = null;
        render();
        PushManager.refreshSnapshot(c);
    }

    @Override
    public void onStateChanged() {
        ensureBuilt();
        render();
    }

    @Override
    public void onHide() {
    }

    private void render() {
        JSONObject user = AppState.currentUser();
        JSONObject ws = AppState.workspace();
        PushManager.Status st = PushManager.status();
        String key = J.str(user, "name") + "|" + J.str(user, "email") + "|" + J.str(user, "role") + "|"
                + J.str(ws, "name") + "|" + st.registered + "," + st.enabled + "," + st.tokenReady + ","
                + st.serviceState + "," + st.lastError + "," + st.deviceName + "," + st.apnsConfigured + ","
                + st.latestSeq + "," + st.lastSeq + "," + st.lastSyncAt + "," + st.syncError + "|"
                + MainActivity.realtimeConnected + "|" + AppState.tenants().length() + "|"
                + AppState.team().length() + "|" + AppState.canned().length() + "|" + Api.server();
        if (key.equals(renderedKey)) {
            return;
        }
        renderedKey = key;
        content.removeAllViews();

        String name = J.str(user, "name", "客服");
        String email = J.str(user, "email");
        String role = J.str(user, "role", "客服");
        String color = J.str(user, "color", "#2F5D43");

        // 头部名片
        LinearLayout hero = Ui.column(c);
        hero.setBackground(Ui.ripple(c, Ui.roundElevated(c, Ui.FOREST, 20), 20, 0x22FFFFFF));
        hero.setPadding(Ui.dp(c, 18), Ui.dp(c, 18), Ui.dp(c, 18), Ui.dp(c, 18));
        LinearLayout heroTop = Ui.row(c);
        heroTop.setGravity(Gravity.CENTER_VERTICAL);
        FrameLayout av = new FrameLayout(c);
        av.setBackground(Ui.round(c, 0xFFF3F0E8, 999));
        av.addView(Ui.avatar(c, name, color, 58), new FrameLayout.LayoutParams(Ui.dp(c, 58), Ui.dp(c, 58)));
        heroTop.addView(av);
        heroTop.addView(Ui.hSpacer(c, 14));
        LinearLayout info = Ui.column(c);
        TextView nameTv = Ui.text(c, name, 19, Ui.CREAM, Ui.BOLD);
        nameTv.setTag("me_name");
        info.addView(nameTv);
        info.addView(Ui.space(c, 3));
        TextView roleTv = Ui.pill(c, role, 0x33FFFFFF, Ui.CREAM);
        roleTv.setTag("me_role");
        LinearLayout roleRow = Ui.row(c);
        roleRow.addView(roleTv);
        info.addView(roleRow);
        if (!email.isEmpty()) {
            TextView emailTv = Ui.text(c, email, 12, 0xCCF7F2E4, Ui.SANS);
            emailTv.setPadding(0, Ui.dp(c, 6), 0, 0);
            emailTv.setTag("me_email");
            info.addView(emailTv);
        }
        heroTop.addView(info, new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f));
        hero.addView(heroTop);
        hero.addView(Ui.space(c, 14));
        // 工作区条
        LinearLayout wsRow = Ui.row(c);
        wsRow.setGravity(Gravity.CENTER_VERTICAL);
        wsRow.setBackground(Ui.round(c, 0x22FFFFFF, 12));
        wsRow.setPadding(Ui.dp(c, 12), Ui.dp(c, 9), Ui.dp(c, 12), Ui.dp(c, 9));
        wsRow.addView(Ui.icon(c, R.drawable.ic_globe, 0xCCF7F2E4, 15));
        wsRow.addView(Ui.hSpacer(c, 8));
        TextView wsTv = Ui.text(c, AppState.workspaceName() + " · " + AppState.workspacePlan(), 12, Ui.CREAM, Ui.MEDIUM);
        wsTv.setTag("me_workspace");
        wsTv.setSingleLine(true);
        wsTv.setEllipsize(TextUtils.TruncateAt.END);
        wsRow.addView(wsTv, new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f));
        if (AppState.isDemoTenant()) {
            wsRow.addView(Ui.pill(c, "演示", 0x33FFFFFF, Ui.LIME));
        }
        hero.addView(wsRow);
        content.addView(hero);
        content.addView(Ui.space(c, 18));

        // ---------------- 工作区
        sectionHeader("工作区", "WORKSPACE");
        LinearLayout wsCard = Ui.cardFlush(c);
        int count = 0;
        boolean multi = AppState.tenants().length() > 1;
        if (multi) {
            wsCard.addView(meRow(R.drawable.ic_globe, "切换工作区", "当前：" + AppState.workspaceName(), "me_switch_workspace", new Runnable() {
                @Override
                public void run() {
                    AuthPayload payload = new AuthPayload();
                    JSONObject u = AppState.currentUser();
                    payload.userName = J.str(u, "name");
                    payload.userEmail = J.str(u, "email");
                    payload.currentTenantId = J.str(AppState.workspace(), "id");
                    payload.currentTenantName = AppState.workspaceName();
                    payload.memberRole = J.str(u, "role");
                    payload.tenants = AppState.tenants();
                    m.push(new WorkspacePickerScreen(m, payload));
                }
            }));
            count++;
        }
        final int teamCount = AppState.team().length();
        wsCard.addView(meRow(R.drawable.ic_users, "团队成员", teamCount + " 位成员 · 只读", "me_team", new Runnable() {
            @Override
            public void run() {
                m.push(new TeamScreen(m));
            }
        }));
        count++;
        final int autoCount = AppState.automations().length();
        wsCard.addView(meRow(R.drawable.ic_bolt, "自动化", autoCount + " 条自动化流程", "me_automations", new Runnable() {
            @Override
            public void run() {
                m.push(new AutomationsScreen(m));
            }
        }));
        count++;
        final int cannedCount = AppState.canned().length();
        wsCard.addView(meRow(R.drawable.ic_send, "快捷回复管理", cannedCount + " 条快捷回复", "me_canned", new Runnable() {
            @Override
            public void run() {
                m.push(new CannedScreen(m));
            }
        }));
        count++;
        content.addView(wsCard);
        content.addView(Ui.space(c, 18));

        // ---------------- 通知
        sectionHeader("通知", "NOTIFICATIONS");
        LinearLayout notifCard = Ui.cardFlush(c);

        // 推送开关
        LinearLayout toggleRow = Ui.row(c);
        toggleRow.setGravity(Gravity.CENTER_VERTICAL);
        toggleRow.setPadding(Ui.dp(c, 16), Ui.dp(c, 12), Ui.dp(c, 14), Ui.dp(c, 12));
        LinearLayout tl = Ui.column(c);
        tl.addView(Ui.text(c, "接收新消息通知", 15, Ui.INK, Ui.MEDIUM));
        tl.addView(Ui.space(c, 2));
        TextView tdesc = Ui.text(c, "开启后，新消息和对话更新会通过系统通知提醒你。", 12, Ui.INK3, Ui.SANS);
        tdesc.setLineSpacing(0, 1.25f);
        tl.addView(tdesc);
        toggleRow.addView(tl, new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f));
        toggleRow.addView(Ui.hSpacer(c, 10));
        final FrameLayout toggle = Ui.toggle(c, st.enabled);
        toggle.setTag("me_push_toggle");
        toggle.setContentDescription("接收新消息通知开关");
        toggle.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                final boolean next = !PushManager.enabled(c);
                Ui.setToggle(toggle, next);
                PushManager.setEnabled(c, next, new PushManager.Cb() {
                    @Override
                    public void done(boolean ok, String message) {
                        renderedKey = null;
                        render();
                        if (!ok && !TextUtils.isEmpty(message)) {
                            Ui.toast(m, message, true);
                        } else if (ok && !TextUtils.isEmpty(message)) {
                            Ui.toast(m, message);
                        }
                    }
                });
            }
        });
        toggleRow.addView(toggle);
        notifCard.addView(toggleRow);

        // 状态面板
        notifCard.addView(Ui.divider(c));
        LinearLayout statusBox = Ui.column(c);
        statusBox.setPadding(Ui.dp(c, 16), Ui.dp(c, 12), Ui.dp(c, 16), Ui.dp(c, 12));
        LinearLayout stLine = Ui.row(c);
        stLine.setGravity(Gravity.CENTER_VERTICAL);
        boolean connected = st.serviceState != null && st.serviceState.contains("running");
        View dot = new View(c);
        dot.setBackground(Ui.round(c, st.enabled ? (connected ? Ui.FOREST : Ui.GOLD) : Ui.INK4, 999));
        stLine.addView(dot, new LinearLayout.LayoutParams(Ui.dp(c, 8), Ui.dp(c, 8)));
        stLine.addView(Ui.hSpacer(c, 8));
        TextView stTv = Ui.text(c, pushStateText(st) + " · " + (st.enabled ? "通知已开启" : "通知已关闭"), 13, Ui.INK, Ui.MEDIUM);
        stTv.setTag("me_push_status");
        stLine.addView(stTv, new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f));
        statusBox.addView(stLine);

        String detail = pushDetail(st);
        if (!TextUtils.isEmpty(detail)) {
            TextView dt = Ui.text(c, detail, 12, Ui.INK3, Ui.SANS);
            dt.setTag("me_push_detail");
            dt.setLineSpacing(Ui.dp(c, 1), 1.3f);
            dt.setPadding(0, Ui.dp(c, 6), 0, 0);
            statusBox.addView(dt);
        }
        String err = !TextUtils.isEmpty(st.lastError) ? st.lastError : st.syncError;
        if (!TextUtils.isEmpty(err)) {
            LinearLayout warn = Ui.row(c);
            warn.setGravity(Gravity.TOP);
            warn.setBackground(Ui.round(c, Ui.RED_SOFT, 10));
            warn.setPadding(Ui.dp(c, 10), Ui.dp(c, 8), Ui.dp(c, 10), Ui.dp(c, 8));
            warn.setTag("me_push_error");
            warn.addView(Ui.icon(c, R.drawable.ic_warning, Ui.RED, 14));
            TextView wt = Ui.text(c, " " + err, 12, Ui.RED, Ui.SANS);
            wt.setLineSpacing(Ui.dp(c, 1), 1.25f);
            warn.addView(wt, new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f));
            LinearLayout.LayoutParams wlp = new LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
            wlp.topMargin = Ui.dp(c, 8);
            statusBox.addView(warn, wlp);
        }
        notifCard.addView(statusBox);

        notifCard.addView(Ui.divider(c));
        notifCard.addView(meRow(R.drawable.ic_bell, "发送测试通知", "立即验证系统通知是否可达", "me_push_test", new Runnable() {
            @Override
            public void run() {
                PushManager.sendTest(c, new PushManager.Cb() {
                    @Override
                    public void done(boolean ok, String message) {
                        renderedKey = null;
                        render();
                        Ui.toast(m, TextUtils.isEmpty(message) ? (ok ? "测试通知已发送" : "发送失败") : message, !ok);
                    }
                });
            }
        }));
        notifCard.addView(Ui.divider(c));
        notifCard.addView(meRow(R.drawable.ic_refresh, "重新连接推送", "重新同步设备状态并启动推送连接", "me_push_reconnect", new Runnable() {
            @Override
            public void run() {
                PushManager.sync(c, new PushManager.Cb() {
                    @Override
                    public void done(boolean ok, String message) {
                        renderedKey = null;
                        render();
                        Ui.toast(m, ok ? "推送已重新连接" : (TextUtils.isEmpty(message) ? "推送连接失败" : message), !ok);
                    }
                });
            }
        }));
        content.addView(notifCard);
        content.addView(Ui.space(c, 18));

        // ---------------- 账号
        sectionHeader("账号", "ACCOUNT");
        LinearLayout accCard = Ui.cardFlush(c);
        accCard.addView(meRow(R.drawable.ic_edit, "编辑资料", "修改姓名与登录邮箱", "me_profile_edit", new Runnable() {
            @Override
            public void run() {
                m.push(new ProfileEditScreen(m));
            }
        }));
        accCard.addView(Ui.divider(c));
        accCard.addView(meRow(R.drawable.ic_lock, "修改密码", "更新当前账号的登录密码", "me_password", new Runnable() {
            @Override
            public void run() {
                m.push(new PasswordScreen(m));
            }
        }));
        accCard.addView(Ui.divider(c));
        accCard.addView(meRow(R.drawable.ic_logout, "退出登录", "退出后需重新输入账号密码", "me_logout", new Runnable() {
            @Override
            public void run() {
                confirmLogout();
            }
        }));
        content.addView(accCard);
        content.addView(Ui.space(c, 18));

        // ---------------- 服务器
        sectionHeader("服务器", "SERVER");
        LinearLayout srvCard = Ui.cardFlush(c);
        srvCard.addView(meRow(R.drawable.ic_server, "服务器地址", Api.server().replace("https://", "").replace("http://", ""), "me_server", new Runnable() {
            @Override
            public void run() {
                m.push(new ServerScreen(m));
            }
        }));
        srvCard.addView(Ui.divider(c));
        srvCard.addView(meRow(R.drawable.ic_globe, "应用版本", "Moss Desk 客服 v" + MainActivity.VERSION_NAME + "（" + MainActivity.VERSION_CODE + "）", "me_version", null));
        srvCard.addView(Ui.divider(c));
        srvCard.addView(meRow(R.drawable.ic_book, "开源许可", "Apache License 2.0", "me_license", new Runnable() {
            @Override
            public void run() {
                showLicense();
            }
        }));
        content.addView(srvCard);
        content.addView(Ui.space(c, 16));
        TextView foot = Ui.text(c, "Moss Desk · 原生 Android 客户端", 11, Ui.INK4, Ui.SANS);
        foot.setGravity(Gravity.CENTER);
        content.addView(foot);
    }

    private static String pushStateText(PushManager.Status st) {
        String s = st.serviceState == null ? "" : st.serviceState;
        if (!st.enabled) {
            return "推送已关闭";
        }
        if (s.contains("running") || s.contains("connected") || s.contains("streaming")) {
            return "推送连接正常";
        }
        if (s.contains("connecting") || s.contains("backoff") || s.contains("retry") || s.contains("waiting")) {
            return "推送连接中…";
        }
        if (!st.registered) {
            return "尚未注册推送设备";
        }
        if (s.isEmpty() || "idle".equals(s)) {
            return "推送未启动";
        }
        if (s.contains("error") || s.contains("fail") || s.contains("unauthorized") || s.contains("offline")) {
            return "推送连接异常";
        }
        return "推送状态：" + s;
    }

    private static String pushDetail(PushManager.Status st) {
        StringBuilder sb = new StringBuilder();
        if (st.deviceName != null && !st.deviceName.isEmpty()) {
            sb.append("设备：").append(st.deviceName);
        }
        if (st.lastSyncAt > 0) {
            if (sb.length() > 0) {
                sb.append(" · ");
            }
            sb.append("上次同步 ").append(Format.relativeTime(
                    Format.formatIso(st.lastSyncAt, java.util.TimeZone.getDefault().getID()),
                    System.currentTimeMillis()));
        }
        if (st.latestSeq > 0) {
            if (sb.length() > 0) {
                sb.append(" · ");
            }
            sb.append("消息序号 #").append(st.latestSeq);
        }
        if (!st.tokenReady) {
            if (sb.length() > 0) {
                sb.append("\n");
            }
            sb.append("推送令牌缺失，请点击「重新连接推送」重新获取。");
        }
        return sb.toString();
    }

    private void sectionHeader(String zh, String en) {
        LinearLayout row = Ui.row(c);
        row.setGravity(Gravity.CENTER_VERTICAL);
        row.setPadding(Ui.dp(c, 4), 0, Ui.dp(c, 4), Ui.dp(c, 8));
        row.addView(Ui.text(c, zh, 14, Ui.INK, Ui.MEDIUM));
        row.addView(Ui.hSpacer(c, 8));
        row.addView(Ui.kicker(c, en));
        content.addView(row);
    }

    private View meRow(int iconRes, String title, String subtitle, String tag, final Runnable onClick) {
        LinearLayout row = Ui.row(c);
        row.setGravity(Gravity.CENTER_VERTICAL);
        row.setPadding(Ui.dp(c, 16), Ui.dp(c, 13), Ui.dp(c, 14), Ui.dp(c, 13));
        row.setTag(tag);
        if (onClick != null) {
            row.setClickable(true);
            row.setFocusable(true);
            row.setBackground(Ui.ripple(c, Ui.round(c, 0x00000000, 0), 0, 0x1A1B2A24));
            row.setOnClickListener(new View.OnClickListener() {
                @Override
                public void onClick(View v) {
                    Ui.hideKeyboard(m);
                    onClick.run();
                }
            });
        }
        FrameLayout iconWrap = new FrameLayout(c);
        iconWrap.setBackground(Ui.round(c, Ui.OAT, 10));
        int s = Ui.dp(c, 34);
        android.widget.ImageView iv = Ui.icon(c, iconRes, Ui.FOREST, 17);
        FrameLayout.LayoutParams ilp = new FrameLayout.LayoutParams(Ui.dp(c, 17), Ui.dp(c, 17));
        ilp.gravity = Gravity.CENTER;
        iconWrap.addView(iv, ilp);
        row.addView(iconWrap, new LinearLayout.LayoutParams(s, s));
        row.addView(Ui.hSpacer(c, 12));
        LinearLayout col = Ui.column(c);
        col.addView(Ui.text(c, title, 15, Ui.INK, Ui.MEDIUM));
        if (!TextUtils.isEmpty(subtitle)) {
            TextView sub = Ui.text(c, subtitle, 12, Ui.INK3, Ui.SANS);
            sub.setPadding(0, Ui.dp(c, 2), 0, 0);
            sub.setSingleLine(true);
            sub.setEllipsize(TextUtils.TruncateAt.END);
            col.addView(sub);
        }
        row.addView(col, new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f));
        if (onClick != null) {
            row.addView(Ui.icon(c, R.drawable.ic_chevron_right, Ui.INK4, 16));
        }
        return row;
    }

    private void confirmLogout() {
        Ui.confirm(m, "退出登录", "退出后将停止接收消息推送，需要重新登录才能继续使用。", "退出登录", true, new Ui.Action() {
            @Override
            public void run() {
                m.logout();
            }
        });
    }

    private void showLicense() {
        Ui.confirm(m, "Moss Desk 客服 v" + MainActivity.VERSION_NAME,
                "本应用以 Apache License 2.0 开源。\n\n你可以在遵守许可条款的前提下使用、修改与分发本软件。\n\n© Moss Desk", "知道了", false, null);
    }
}
