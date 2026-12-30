package com.moosdesk.cs;

import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import org.json.JSONArray;
import org.json.JSONObject;

/** 多工作区账号登录后的选择页：原生列表，标记当前工作区；选择其它工作区先注销旧推送再切换。 */
public class WorkspacePickerScreen extends Screen {
    private final AuthPayload payload;
    private boolean switching = false;
    private LinearLayout listBox;
    private TextView loadingTv;

    public WorkspacePickerScreen(MainActivity m, AuthPayload payload) {
        super(m);
        this.payload = payload;
    }

    @Override
    protected View build() {
        FrameLayout root = new FrameLayout(c);
        root.setBackgroundColor(Ui.PAPER);

        ScrollView scroll = new ScrollView(c);
        scroll.setFillViewport(true);
        scroll.setLayoutParams(new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        LinearLayout col = Ui.column(c);
        col.setPadding(Ui.dp(c, 24), Ui.dp(c, 28), Ui.dp(c, 24), Ui.dp(c, 28));

        LinearLayout brand = Ui.row(c);
        brand.setGravity(Gravity.CENTER_VERTICAL);
        TextView w1 = Ui.text(c, "moss", 30, Ui.INK, Ui.SERIF_BOLD);
        w1.setLetterSpacing(-0.02f);
        TextView dot = Ui.text(c, ".", 30, Ui.CORAL, Ui.SERIF_BOLD);
        TextView desk = Ui.text(c, "DESK", 11, Ui.INK3, Ui.MONO_BOLD);
        desk.setLetterSpacing(0.32f);
        LinearLayout.LayoutParams dlp = Ui.lp(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        dlp.leftMargin = Ui.dp(c, 7);
        dlp.topMargin = Ui.dp(c, 12);
        brand.addView(w1);
        brand.addView(dot);
        brand.addView(desk, dlp);
        col.addView(brand);

        TextView title = Ui.text(c, "选择工作区", 26, Ui.INK, Ui.BOLD);
        LinearLayout.LayoutParams tlp = Ui.match();
        tlp.topMargin = Ui.dp(c, 20);
        col.addView(title, tlp);
        TextView sub = Ui.text(c, payload.userName + " · " + payload.userEmail, 14, Ui.INK3, Ui.SANS);
        LinearLayout.LayoutParams slp = Ui.match();
        slp.topMargin = Ui.dp(c, 6);
        col.addView(sub, slp);

        TextView hint = Ui.text(c, "这个账号加入了多个工作区，请选择要进入的一个。", 13, Ui.INK3, Ui.SANS);
        LinearLayout.LayoutParams hlp = Ui.match();
        hlp.topMargin = Ui.dp(c, 10);
        col.addView(hint, hlp);

        listBox = Ui.column(c);
        LinearLayout.LayoutParams llp = Ui.match();
        llp.topMargin = Ui.dp(c, 20);
        col.addView(listBox, llp);
        renderList();

        loadingTv = Ui.text(c, "", 13, Ui.INK3, Ui.MONO);
        loadingTv.setGravity(Gravity.CENTER);
        loadingTv.setVisibility(View.GONE);
        LinearLayout.LayoutParams ldlp = Ui.match();
        ldlp.topMargin = Ui.dp(c, 14);
        col.addView(loadingTv, ldlp);

        TextView other = Ui.button(c, "换个账号登录", Ui.BTN_GHOST, 44);
        LinearLayout.LayoutParams olp = Ui.match();
        olp.topMargin = Ui.dp(c, 16);
        col.addView(other, olp);
        other.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                if (switching) {
                    return;
                }
                Api.clearSession();
                m.replaceRoot(new LoginScreen(m, null));
            }
        });

        scroll.addView(col, new ScrollView.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        root.addView(scroll);
        return root;
    }

    private void renderList() {
        listBox.removeAllViews();
        JSONArray ts = payload.tenants == null ? new JSONArray() : payload.tenants;
        for (int i = 0; i < ts.length(); i++) {
            JSONObject t = J.item(ts, i);
            if (t == null) {
                continue;
            }
            final String id = J.str(t, "id");
            final String name = J.str(t, "name", "工作区");
            boolean current = id.equals(payload.currentTenantId);
            LinearLayout card = Ui.row(c);
            card.setGravity(Gravity.CENTER_VERTICAL);
            card.setBackground(Ui.pressableStroke(c, current ? Ui.FOREST_SOFT : Ui.CARD, 16, current ? 0x00000000 : Ui.LINE, 1));
            card.setPadding(Ui.dp(c, 14), Ui.dp(c, 14), Ui.dp(c, 12), Ui.dp(c, 14));
            card.addView(Ui.avatar(c, name, J.str(t, "color", "#2F5D43"), 44));
            LinearLayout mid = Ui.column(c);
            TextView nm = Ui.text(c, name, 16, Ui.INK, Ui.MEDIUM);
            mid.addView(nm);
            String plan = J.str(t, "plan");
            String slug = J.str(t, "slug");
            StringBuilder meta = new StringBuilder();
            if (!slug.isEmpty()) {
                meta.append("@").append(slug);
            }
            if (!plan.isEmpty()) {
                if (meta.length() > 0) {
                    meta.append(" · ");
                }
                meta.append(plan);
            }
            TextView mt = Ui.text(c, meta.toString(), 12, Ui.INK3, Ui.MONO);
            LinearLayout.LayoutParams mlp = Ui.match();
            mlp.topMargin = Ui.dp(c, 3);
            mid.addView(mt, mlp);
            String role = J.str(t, "role");
            if (!role.isEmpty()) {
                TextView rl = Ui.text(c, "角色：" + role, 12, Ui.INK3, Ui.SANS);
                LinearLayout.LayoutParams rlp = Ui.match();
                rlp.topMargin = Ui.dp(c, 3);
                mid.addView(rl, rlp);
            }
            LinearLayout.LayoutParams midlp = Ui.lp(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f);
            midlp.leftMargin = Ui.dp(c, 12);
            card.addView(mid, midlp);
            if (current) {
                card.addView(Ui.pill(c, "当前", Ui.FOREST, Ui.CREAM));
            } else {
                card.addView(Ui.icon(c, R.drawable.ic_chevron_right, Ui.INK3, 20));
            }
            LinearLayout.LayoutParams clp = Ui.match();
            clp.bottomMargin = Ui.dp(c, 10);
            listBox.addView(card, clp);
            card.setOnClickListener(new View.OnClickListener() {
                @Override
                public void onClick(View v) {
                    if (switching) {
                        return;
                    }
                    if (id.equals(payload.currentTenantId)) {
                        m.boot();
                    } else {
                        switchTo(id);
                    }
                }
            });
        }
    }

    private void switchTo(final String tenantId) {
        switching = true;
        loadingTv.setText("正在切换工作区…");
        loadingTv.setVisibility(View.VISIBLE);
        setListEnabled(false);
        PushManager.unregister(m, new Runnable() {
            @Override
            public void run() {
                Api.post("/api/auth/switch-tenant", J.map("tenantId", tenantId), new Api.Cb() {
                    @Override
                    public void ok(JSONObject json) {
                        switching = false;
                        m.boot();
                    }

                    @Override
                    public void fail(Api.ApiError e) {
                        switching = false;
                        loadingTv.setVisibility(View.GONE);
                        setListEnabled(true);
                        if (e.status != 401) {
                            Ui.toast(m, e.getMessage() == null ? "切换失败，请重试" : e.getMessage(), true);
                        }
                    }
                });
            }
        });
    }

    private void setListEnabled(boolean enabled) {
        for (int i = 0; i < listBox.getChildCount(); i++) {
            listBox.getChildAt(i).setEnabled(enabled);
        }
    }

    @Override
    public void onHide() {
        switching = false;
    }
}
