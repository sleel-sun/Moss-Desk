package com.moosdesk.cs;

import android.view.Gravity;
import android.view.View;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import org.json.JSONArray;
import org.json.JSONObject;

/** 团队成员（只读）：头像、姓名、角色、在线状态、邮箱。 */
public class TeamScreen extends Screen {
    private LinearLayout content;

    public TeamScreen(MainActivity m) {
        super(m);
    }

    @Override
    protected View build() {
        LinearLayout root = Ui.column(c);
        root.setBackgroundColor(Ui.PAPER);

        LinearLayout bar = TopBar.create(c, "团队成员", "只读列表 · 由管理员在 Web 端维护", new Runnable() {
            @Override
            public void run() {
                m.pop();
            }
        });
        root.addView(bar, new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT));

        ScrollView sv = new ScrollView(c);
        sv.setClipToPadding(false);
        sv.setVerticalScrollBarEnabled(false);
        sv.setOverScrollMode(View.OVER_SCROLL_NEVER);
        content = Ui.column(c);
        content.setPadding(Ui.dp(c, 16), Ui.dp(c, 6), Ui.dp(c, 16), Ui.dp(c, 28));
        sv.addView(content, new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT));
        root.addView(sv, new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, 0, 1f));
        return root;
    }

    @Override
    public boolean onBack() {
        if (m.stackSize() <= 1) {
            return false;
        }
        m.pop();
        return true;
    }

    @Override
    public void onShow() {
        render();
    }

    @Override
    public void onStateChanged() {
        render();
    }

    private void render() {
        content.removeAllViews();
        JSONArray team = AppState.team();
        content.addView(Ui.kicker(c, "成员 / TEAM"));
        content.addView(Ui.space(c, 8));
        LinearLayout summary = Ui.row(c);
        summary.setGravity(Gravity.CENTER_VERTICAL);
        summary.addView(Ui.text(c, "共 " + team.length() + " 位成员", 13, Ui.INK2, Ui.MEDIUM));
        summary.addView(new View(c), new LinearLayout.LayoutParams(0, 1, 1f));
        int online = 0;
        for (int i = 0; i < team.length(); i++) {
            JSONObject mb = team.optJSONObject(i);
            if (mb != null && J.bool(mb, "online", false)) {
                online++;
            }
        }
        summary.addView(Ui.pill(c, online + " 人在线", Ui.FOREST_SOFT, Ui.FOREST));
        content.addView(summary);
        content.addView(Ui.space(c, 12));

        if (team.length() == 0) {
            content.addView(Ui.emptyState(c, R.drawable.ic_users, "还没有团队成员", "邀请成员加入工作区后，会显示在这里。", null, null));
            return;
        }

        LinearLayout card = Ui.cardFlush(c);
        card.setTag("team_list");
        for (int i = 0; i < team.length(); i++) {
            JSONObject mb = team.optJSONObject(i);
            if (mb == null) {
                continue;
            }
            if (i > 0) {
                card.addView(Ui.divider(c));
            }
            card.addView(memberRow(mb));
        }
        content.addView(card);
        content.addView(Ui.space(c, 12));
        TextView note = Ui.text(c, "成员的角色与权限需要在 Web 管理端调整；客服客户端仅支持查看。", 11, Ui.INK4, Ui.SANS);
        note.setGravity(Gravity.CENTER);
        note.setLineSpacing(0, 1.3f);
        content.addView(note);
    }

    private View memberRow(JSONObject mb) {
        String name = J.str(mb, "name", "客服");
        boolean online = J.bool(mb, "online", false);
        String role = J.str(mb, "role", "客服");
        String email = J.str(mb, "email");
        boolean me = J.str(mb, "id").equals(AppState.memberId());

        LinearLayout row = Ui.row(c);
        row.setGravity(Gravity.CENTER_VERTICAL);
        row.setPadding(Ui.dp(c, 16), Ui.dp(c, 13), Ui.dp(c, 16), Ui.dp(c, 13));
        row.setTag("team_member_" + J.str(mb, "id"));

        android.widget.FrameLayout avWrap = new android.widget.FrameLayout(c);
        avWrap.addView(Ui.avatar(c, name, J.str(mb, "color", "#2F5D43"), 44));
        View dot = new View(c);
        dot.setBackground(Ui.roundStroke(c, online ? Ui.FOREST : Ui.INK4, 999, Ui.CARD, 2));
        android.widget.FrameLayout.LayoutParams dlp = new android.widget.FrameLayout.LayoutParams(
                Ui.dp(c, 12), Ui.dp(c, 12));
        dlp.gravity = Gravity.BOTTOM | Gravity.END;
        avWrap.addView(dot, dlp);
        row.addView(avWrap, new LinearLayout.LayoutParams(Ui.dp(c, 44), Ui.dp(c, 44)));
        row.addView(Ui.hSpacer(c, 12));

        LinearLayout col = Ui.column(c);
        LinearLayout nameRow = Ui.row(c);
        nameRow.setGravity(Gravity.CENTER_VERTICAL);
        nameRow.addView(Ui.text(c, name, 15, Ui.INK, Ui.MEDIUM));
        if (me) {
            nameRow.addView(Ui.hSpacer(c, 6));
            nameRow.addView(Ui.pill(c, "我", Ui.LIME, Ui.FOREST));
        }
        col.addView(nameRow);
        col.addView(Ui.text(c, role + (online ? " · 在线" : " · 离线"), 12, Ui.INK3, Ui.SANS));
        if (!email.isEmpty()) {
            col.addView(Ui.text(c, email, 11, Ui.INK4, Ui.MONO));
        }
        row.addView(col, new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f));
        return row;
    }
}
