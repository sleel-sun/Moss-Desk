package com.moosdesk.cs;

import android.text.TextUtils;
import android.view.Gravity;
import android.view.View;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.List;

/** 联系人详情：资料、标签、备注、统计、渠道/站点、最近会话；发消息（复用进行中会话或新建）+ 编辑。 */
public class ContactDetailScreen extends Screen {
    private final String contactId;
    private LinearLayout content;
    private boolean sending;
    private String renderedKey = "";

    public ContactDetailScreen(MainActivity m, String contactId) {
        super(m);
        this.contactId = contactId;
    }

    @Override
    protected View build() {
        LinearLayout root = Ui.column(c);
        root.setBackgroundColor(Ui.PAPER);

        LinearLayout bar = TopBar.create(c, "联系人详情", "", new Runnable() {
            @Override
            public void run() {
                m.pop();
            }
        });
        FrameLayout edit = Ui.iconButton(c, R.drawable.ic_edit, Ui.INK, new Runnable() {
            @Override
            public void run() {
                m.push(new ContactEditScreen(m, contactId));
            }
        });
        edit.setTag("contact_edit");
        edit.setContentDescription("编辑联系人");
        TopBar.addAction(bar, edit);
        root.addView(bar, new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT));

        ScrollView sv = new ScrollView(c);
        sv.setClipToPadding(false);
        sv.setVerticalScrollBarEnabled(false);
        sv.setOverScrollMode(View.OVER_SCROLL_NEVER);
        content = Ui.column(c);
        content.setPadding(Ui.dp(c, 16), Ui.dp(c, 4), Ui.dp(c, 16), Ui.dp(c, 28));
        sv.addView(content, new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.WRAP_CONTENT));
        root.addView(sv, new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, 0, 1f));

        render();
        return root;
    }

    @Override
    public void onShow() {
        render();
    }

    @Override
    public void onStateChanged() {
        render();
    }

    private JSONObject contact() {
        return AppState.contact(contactId);
    }

    private String keyOf(JSONObject ct) {
        if (ct == null) {
            return "missing";
        }
        JSONArray convs = AppState.conversationsOfContact(contactId);
        StringBuilder sb = new StringBuilder(ct.toString());
        sb.append('#').append(convs == null ? 0 : convs.length());
        if (convs != null) {
            for (int i = 0; i < convs.length(); i++) {
                JSONObject cv = convs.optJSONObject(i);
                if (cv != null) {
                    sb.append('|').append(J.str(cv, "id")).append(':').append(J.str(cv, "status"))
                            .append(':').append(J.str(cv, "last_message_at"));
                }
            }
        }
        return sb.toString();
    }

    private void render() {
        if (content == null) {
            return;
        }
        JSONObject ct = contact();
        String key = keyOf(ct);
        if (key.equals(renderedKey)) {
            return;
        }
        renderedKey = key;
        content.removeAllViews();
        if (ct == null) {
            content.addView(Ui.emptyState(c, R.drawable.ic_users, "找不到这位联系人", "可能已被其他成员移除，返回列表刷新后再试。",
                    "返回", new Runnable() {
                        @Override
                        public void run() {
                            m.pop();
                        }
                    }));
            return;
        }

        String name = J.str(ct, "name");
        if (name.isEmpty()) {
            name = "未命名联系人";
        }
        String color = J.str(ct, "avatar_color");
        if (color.isEmpty()) {
            color = "#8A7E6A";
        }
        String company = J.str(ct, "company");
        String location = J.str(ct, "location");
        String email = J.str(ct, "email");
        String phone = J.str(ct, "phone");
        String note = J.str(ct, "note");
        JSONObject site = J.obj(ct, "site");
        String siteName = site == null ? "" : J.str(site, "name");

        // 顶部栏副标题
        updateTopSub(titleLine(name, company, location));

        // ---- 资料卡 ----
        LinearLayout hero = Ui.column(c);
        hero.setBackground(Ui.roundElevated(c, Ui.CARD, 18));
        hero.setPadding(Ui.dp(c, 18), Ui.dp(c, 18), Ui.dp(c, 18), Ui.dp(c, 16));

        LinearLayout heroTop = Ui.row(c);
        heroTop.setGravity(Gravity.CENTER_VERTICAL);
        heroTop.addView(Ui.avatar(c, name, color, 62));
        LinearLayout heroCol = Ui.column(c);
        LinearLayout.LayoutParams hclp = new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f);
        hclp.leftMargin = Ui.dp(c, 14);
        TextView nameTv = Ui.text(c, name, 22, Ui.INK, Ui.BOLD);
        nameTv.setTag("contact_detail_name");
        heroCol.addView(nameTv);
        String roleLine = "";
        if (!company.isEmpty()) {
            roleLine = company;
        }
        if (!location.isEmpty()) {
            roleLine = roleLine.isEmpty() ? location : roleLine + " · " + location;
        }
        if (!roleLine.isEmpty()) {
            TextView rl = Ui.text(c, roleLine, 13, Ui.INK3, Ui.SANS);
            rl.setPadding(0, Ui.dp(c, 4), 0, 0);
            heroCol.addView(rl);
        }
        JSONArray tags = ct.optJSONArray("tags");
        if (tags != null && tags.length() > 0) {
            LinearLayout tagRow = Ui.row(c);
            tagRow.setPadding(0, Ui.dp(c, 9), 0, 0);
            for (int i = 0; i < tags.length(); i++) {
                String t = tags.optString(i);
                if (t == null || t.isEmpty()) {
                    continue;
                }
                TextView chip = Ui.pill(c, t, Ui.FOREST_SOFT, Ui.FOREST);
                LinearLayout.LayoutParams tlp = new LinearLayout.LayoutParams(
                        LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT);
                tlp.rightMargin = Ui.dp(c, 5);
                tagRow.addView(chip, tlp);
            }
            heroCol.addView(tagRow);
        }
        heroTop.addView(heroCol);
        hero.addView(heroTop);

        hero.addView(Ui.space(c, 16));

        // 操作按钮
        LinearLayout actions = Ui.row(c);
        TextView sendBtn = Ui.button(c, "发消息", Ui.BTN_PRIMARY, 46);
        sendBtn.setTag("contact_send_msg");
        sendBtn.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                startConversation();
            }
        });
        actions.addView(sendBtn, new LinearLayout.LayoutParams(0, Ui.dp(c, 46), 1f));
        actions.addView(Ui.hSpacer(c, 10));
        TextView editBtn = Ui.button(c, "编辑资料", Ui.BTN_OUTLINE, 46);
        editBtn.setTag("contact_edit_btn");
        editBtn.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                m.push(new ContactEditScreen(m, contactId));
            }
        });
        actions.addView(editBtn, new LinearLayout.LayoutParams(0, Ui.dp(c, 46), 1f));
        hero.addView(actions);
        content.addView(hero);
        content.addView(Ui.space(c, 12));

        // ---- 联系方式 ----
        int shown = 0;
        LinearLayout info = Ui.column(c);
        info.setBackground(Ui.roundStroke(c, Ui.CARD, 16, Ui.LINE, 1));
        info.setPadding(Ui.dp(c, 16), Ui.dp(c, 6), Ui.dp(c, 16), Ui.dp(c, 6));
        if (!email.isEmpty()) {
            info.addView(infoRow(R.drawable.ic_mail, "邮箱", email, "contact_email", new Runnable() {
                @Override
                public void run() {
                    Links.mail(c, email);
                }
            }, true));
            shown++;
        }
        if (!phone.isEmpty()) {
            info.addView(infoRow(R.drawable.ic_phone, "电话", phone, "contact_phone", new Runnable() {
                @Override
                public void run() {
                    Links.tel(c, phone);
                }
            }, true));
            shown++;
        }
        if (!location.isEmpty()) {
            info.addView(infoRow(R.drawable.ic_pin, "地区", location, null, null, false));
            shown++;
        }
        if (!siteName.isEmpty()) {
            info.addView(infoRow(R.drawable.ic_globe, "来源站点", siteName, null, null, false));
            shown++;
        }
        JSONArray channels = ct.optJSONArray("channels");
        if (channels != null && channels.length() > 0) {
            LinearLayout row = Ui.row(c);
            row.setGravity(Gravity.CENTER_VERTICAL);
            row.setPadding(0, Ui.dp(c, 11), 0, Ui.dp(c, 11));
            ImageView ic = Ui.icon(c, R.drawable.ic_bolt, Ui.INK3, 17);
            LinearLayout.LayoutParams ilp = new LinearLayout.LayoutParams(Ui.dp(c, 17), Ui.dp(c, 17));
            ilp.rightMargin = Ui.dp(c, 12);
            row.addView(ic, ilp);
            row.addView(Ui.text(c, "渠道", 13, Ui.INK3, Ui.SANS));
            row.addView(new View(c), new LinearLayout.LayoutParams(0, 1, 1f));
            for (int i = 0; i < channels.length(); i++) {
                String ch = channels.optString(i);
                if (ch == null || ch.isEmpty()) {
                    continue;
                }
                TextView chip = Ui.pill(c, ch, Ui.OAT, Ui.INK2);
                LinearLayout.LayoutParams clp = new LinearLayout.LayoutParams(
                        LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT);
                clp.leftMargin = Ui.dp(c, 5);
                row.addView(chip, clp);
            }
            info.addView(row);
            shown++;
        }
        if (shown > 0) {
            content.addView(info);
            content.addView(Ui.space(c, 12));
        }

        // ---- 统计 ----
        LinearLayout stats = Ui.card(c);
        stats.setTag("contact_stats");
        stats.addView(Ui.kicker(c, "客户价值 / VALUE"));
        stats.addView(Ui.space(c, 10));
        LinearLayout statRow = Ui.row(c);
        int convCount = J.integer(ct, "conversationCount", 0);
        int orders = J.integer(ct, "orders", 0);
        double ltv = J.dbl(ct, "lifetime_value", 0);
        statRow.addView(statCell("会话数", String.valueOf(convCount), "contact_stat_conversations"));
        statRow.addView(statCell("订单数", String.valueOf(orders), "contact_stat_orders"));
        statRow.addView(statCell("LTV", "¥" + Format.number(Math.round(ltv)), "contact_stat_ltv"));
        stats.addView(statRow);
        content.addView(stats);
        content.addView(Ui.space(c, 12));

        // ---- 备注 ----
        if (!note.isEmpty()) {
            LinearLayout noteCard = Ui.column(c);
            noteCard.setBackground(Ui.roundStroke(c, Ui.GOLD_SOFT, 16, Ui.alpha(Ui.GOLD, 0.25f), 1));
            noteCard.setPadding(Ui.dp(c, 16), Ui.dp(c, 14), Ui.dp(c, 16), Ui.dp(c, 14));
            LinearLayout nh = Ui.row(c);
            nh.setGravity(Gravity.CENTER_VERTICAL);
            nh.addView(Ui.icon(c, R.drawable.ic_lock, Ui.GOLD, 13));
            TextView nk = Ui.kicker(c, " 备注 / NOTE");
            nk.setTextColor(Ui.GOLD);
            nh.addView(nk);
            noteCard.addView(nh);
            TextView nt = Ui.text(c, note, 14, Ui.INK2, Ui.SANS);
            nt.setLineSpacing(Ui.dp(c, 3), 1.2f);
            nt.setPadding(0, Ui.dp(c, 7), 0, 0);
            nt.setTag("contact_note");
            noteCard.addView(nt);
            content.addView(noteCard);
            content.addView(Ui.space(c, 12));
        }

        // ---- 最近会话 ----
        JSONArray convs = AppState.conversationsOfContact(contactId);
        List<JSONObject> list = new ArrayList<>();
        if (convs != null) {
            for (int i = 0; i < convs.length(); i++) {
                JSONObject o = convs.optJSONObject(i);
                if (o != null) {
                    list.add(o);
                }
            }
        }
        Collections.sort(list, new Comparator<JSONObject>() {
            @Override
            public int compare(JSONObject a, JSONObject b) {
                return Long.compare(J.ms(b, "last_message_at"), J.ms(a, "last_message_at"));
            }
        });
        LinearLayout convCard = Ui.card(c);
        LinearLayout ch = Ui.row(c);
        ch.setGravity(Gravity.CENTER_VERTICAL);
        ch.addView(Ui.sectionTitle(c, "最近会话"));
        ch.addView(new View(c), new LinearLayout.LayoutParams(0, 1, 1f));
        ch.addView(Ui.text(c, list.size() + " 个", 12, Ui.INK3, Ui.MONO));
        convCard.addView(ch);
        if (list.isEmpty()) {
            TextView none = Ui.text(c, "还没有会话记录。点击「发消息」开始第一次对话。", 13, Ui.INK3, Ui.SANS);
            none.setPadding(0, Ui.dp(c, 10), 0, Ui.dp(c, 2));
            convCard.addView(none);
        } else {
            long now = System.currentTimeMillis();
            for (int i = 0; i < list.size() && i < 6; i++) {
                final JSONObject conv = list.get(i);
                View sep = new View(c);
                sep.setBackgroundColor(Ui.LINE_SOFT);
                LinearLayout.LayoutParams slp = new LinearLayout.LayoutParams(
                        LinearLayout.LayoutParams.MATCH_PARENT, Math.max(1, Ui.dp(c, 1)));
                slp.topMargin = Ui.dp(c, 10);
                slp.bottomMargin = Ui.dp(c, 10);
                convCard.addView(sep, slp);

                LinearLayout row = Ui.row(c);
                row.setGravity(Gravity.CENTER_VERTICAL);
                row.setBackground(Ui.pressable(c, 0x00000000, 8));
                row.setClickable(true);
                row.setFocusable(true);
                row.setTag("contact_conv_" + J.str(conv, "id"));
                row.setOnClickListener(new View.OnClickListener() {
                    @Override
                    public void onClick(View v) {
                        m.openConversation(J.str(conv, "id"));
                    }
                });
                LinearLayout col = Ui.column(c);
                col.setLayoutParams(new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f));
                TextView subj = Ui.text(c, J.str(conv, "subject", "新的对话"), 14, Ui.INK, Ui.MEDIUM);
                subj.setSingleLine(true);
                subj.setEllipsize(TextUtils.TruncateAt.END);
                col.addView(subj);
                String prev = InboxTab.previewText(conv);
                TextView pv = Ui.text(c, prev, 12, Ui.INK3, Ui.SANS);
                pv.setSingleLine(true);
                pv.setEllipsize(TextUtils.TruncateAt.END);
                pv.setPadding(0, Ui.dp(c, 3), 0, 0);
                col.addView(pv);
                row.addView(col);
                LinearLayout right = Ui.column(c);
                right.setGravity(Gravity.END);
                right.addView(Ui.text(c, Format.listTime(J.str(conv, "last_message_at"), now), 11, Ui.INK3, Ui.MONO));
                LinearLayout.LayoutParams plp = new LinearLayout.LayoutParams(
                        LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT);
                plp.topMargin = Ui.dp(c, 5);
                right.addView(Ui.pill(c, Conversations.statusLabel(J.str(conv, "status")),
                        Conversations.statusBg(J.str(conv, "status")), Conversations.statusFg(J.str(conv, "status"))), plp);
                row.addView(right);
                convCard.addView(row);
            }
        }
        content.addView(convCard);
    }

    private String titleLine(String name, String company, String location) {
        StringBuilder sb = new StringBuilder();
        if (!company.isEmpty()) {
            sb.append(company);
        }
        if (!location.isEmpty()) {
            if (sb.length() > 0) {
                sb.append(" · ");
            }
            sb.append(location);
        }
        return sb.length() == 0 ? "客户资料" : sb.toString();
    }

    private void updateTopSub(String sub) {
        View r = rootOrNull();
        if (r == null) {
            return;
        }
        View v = r.findViewWithTag("topbar_sub");
        if (v instanceof TextView) {
            ((TextView) v).setText(sub);
        }
    }

    private View statCell(String label, String value, String tag) {
        LinearLayout col = Ui.column(c);
        col.setLayoutParams(new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f));
        TextView v = Ui.text(c, value, 21, Ui.INK, Ui.MONO_BOLD);
        v.setTag(tag);
        col.addView(v);
        TextView l = Ui.text(c, label, 12, Ui.INK3, Ui.SANS);
        l.setPadding(0, Ui.dp(c, 3), 0, 0);
        col.addView(l);
        return col;
    }

    private View infoRow(int iconRes, String label, String value, String tag, final Runnable onClick, boolean clickable) {
        LinearLayout row = Ui.row(c);
        row.setGravity(Gravity.CENTER_VERTICAL);
        row.setPadding(0, Ui.dp(c, 11), 0, Ui.dp(c, 11));
        if (clickable) {
            row.setBackground(Ui.pressable(c, 0x00000000, 8));
            row.setClickable(true);
            row.setFocusable(true);
            row.setOnClickListener(new View.OnClickListener() {
                @Override
                public void onClick(View v) {
                    if (onClick != null) {
                        onClick.run();
                    }
                }
            });
        }
        ImageView ic = Ui.icon(c, iconRes, clickable ? Ui.FOREST2 : Ui.INK3, 17);
        LinearLayout.LayoutParams ilp = new LinearLayout.LayoutParams(Ui.dp(c, 17), Ui.dp(c, 17));
        ilp.rightMargin = Ui.dp(c, 12);
        row.addView(ic, ilp);
        row.addView(Ui.text(c, label, 13, Ui.INK3, Ui.SANS));
        TextView val = Ui.text(c, value, 14, clickable ? Ui.FOREST2 : Ui.INK, Ui.MEDIUM);
        val.setSingleLine(true);
        val.setEllipsize(TextUtils.TruncateAt.END);
        val.setGravity(Gravity.END);
        if (tag != null) {
            val.setTag(tag);
        }
        LinearLayout.LayoutParams vlp = new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f);
        vlp.leftMargin = Ui.dp(c, 12);
        row.addView(val, vlp);
        if (clickable) {
            row.addView(Ui.icon(c, R.drawable.ic_chevron_right, Ui.INK4, 14));
        }
        return row;
    }

    // ------------------------------------------------------------------ 发消息

    private void startConversation() {
        if (sending) {
            return;
        }
        JSONObject ct = contact();
        if (ct == null) {
            return;
        }
        // 进行中的会话：优先未解决，其次任意非已解决
        JSONArray convs = AppState.conversationsOfContact(contactId);
        if (convs != null) {
            for (int i = 0; i < convs.length(); i++) {
                JSONObject conv = convs.optJSONObject(i);
                if (conv != null && !"resolved".equals(J.str(conv, "status"))) {
                    m.openConversation(J.str(conv, "id"));
                    return;
                }
            }
        }
        sending = true;
        final JSONObject body = new JSONObject();
        try {
            body.put("contactId", contactId);
            String siteId = J.str(ct, "site_id");
            if (!siteId.isEmpty()) {
                body.put("siteId", siteId);
            }
            body.put("subject", "新的对话");
        } catch (Exception ignored) {
        }
        Api.post("/api/conversations", body, new Api.Cb() {
            @Override
            public void ok(JSONObject json) {
                sending = false;
                JSONObject conv = json == null ? null : json.optJSONObject("conversation");
                if (conv == null && json != null && json.has("id")) {
                    conv = json;
                }
                if (conv == null) {
                    Ui.toast(m, "创建会话失败：响应格式异常", true);
                    return;
                }
                AppState.upsertConversation(conv);
                AppState.notifyChanged();
                m.openConversation(J.str(conv, "id"));
            }

            @Override
            public void fail(Api.ApiError e) {
                sending = false;
                Ui.toast(m, e.getMessage(), true);
            }
        });
    }
}
