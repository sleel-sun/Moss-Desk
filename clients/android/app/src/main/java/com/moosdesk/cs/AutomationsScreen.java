package com.moosdesk.cs;

import android.text.TextUtils;
import android.view.Gravity;
import android.view.View;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;

/** 自动化流程：总览、筛选、启停开关、从模板新建。 */
public class AutomationsScreen extends Screen {
    private static final String[] FILTER_KEYS = {"all", "active", "paused"};
    private static final String[] FILTER_LABELS = {"全部", "运行中", "已暂停"};

    private LinearLayout content;
    private final TextView[] filterChips = new TextView[3];
    private String filter = "all";
    private String renderedKey;

    public AutomationsScreen(MainActivity m) {
        super(m);
    }

    @Override
    protected View build() {
        LinearLayout root = Ui.column(c);
        root.setBackgroundColor(Ui.PAPER);

        LinearLayout bar = TopBar.create(c, "自动化", "把重复工作交给流程", new Runnable() {
            @Override
            public void run() {
                m.pop();
            }
        });
        View add = Ui.iconButton(c, R.drawable.ic_plus, Ui.FOREST, 44, 20, new Runnable() {
            @Override
            public void run() {
                m.push(new AutomationCreateScreen(m));
            }
        });
        add.setTag("automation_new");
        add.setContentDescription("新建自动化");
        TopBar.addAction(bar, add);
        root.addView(bar, new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT));

        ScrollView sv = new ScrollView(c);
        sv.setClipToPadding(false);
        sv.setVerticalScrollBarEnabled(false);
        sv.setOverScrollMode(View.OVER_SCROLL_NEVER);
        content = Ui.column(c);
        content.setPadding(Ui.dp(c, 16), Ui.dp(c, 6), Ui.dp(c, 16), Ui.dp(c, 30));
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

    private String key() {
        JSONArray arr = AppState.automations();
        StringBuilder sb = new StringBuilder(filter);
        sb.append('|');
        if (arr != null) {
            for (int i = 0; i < arr.length(); i++) {
                JSONObject o = arr.optJSONObject(i);
                if (o == null) {
                    continue;
                }
                sb.append(J.str(o, "id")).append(':').append(J.bool(o, "active", false)).append(':')
                        .append(J.integer(o, "runs", 0)).append(':').append(J.dbl(o, "conversion", 0)).append(';');
            }
        }
        return sb.toString();
    }

    private List<JSONObject> filtered() {
        List<JSONObject> out = new ArrayList<>();
        JSONArray arr = AppState.automations();
        if (arr == null) {
            return out;
        }
        for (int i = 0; i < arr.length(); i++) {
            JSONObject o = arr.optJSONObject(i);
            if (o == null) {
                continue;
            }
            boolean active = J.bool(o, "active", false);
            if ("active".equals(filter) && !active) {
                continue;
            }
            if ("paused".equals(filter) && active) {
                continue;
            }
            out.add(o);
        }
        return out;
    }

    private void render() {
        String k = key();
        if (k.equals(renderedKey)) {
            return;
        }
        renderedKey = k;
        content.removeAllViews();

        JSONArray all = AppState.automations();
        int total = all == null ? 0 : all.length();
        int activeCount = 0;
        long runs = 0;
        double convSum = 0;
        for (int i = 0; i < total; i++) {
            JSONObject o = all.optJSONObject(i);
            if (o == null) {
                continue;
            }
            if (J.bool(o, "active", false)) {
                activeCount++;
            }
            runs += J.integer(o, "runs", 0);
            convSum += J.dbl(o, "conversion", 0);
        }
        double avgConv = total == 0 ? 0 : convSum / total;

        content.addView(Ui.kicker(c, "自动化 / AUTOMATIONS"));
        content.addView(Ui.space(c, 10));

        // 总览卡
        LinearLayout overview = Ui.row(c);
        overview.setBackground(Ui.roundElevated(c, Ui.FOREST, 18));
        overview.setPadding(Ui.dp(c, 8), Ui.dp(c, 16), Ui.dp(c, 8), Ui.dp(c, 16));
        overview.addView(overviewStat("运行中", activeCount + " / " + total, "automation_ov_active", true));
        overview.addView(vline());
        overview.addView(overviewStat("总运行次数", Format.number(runs), "automation_ov_runs", false));
        overview.addView(vline());
        overview.addView(overviewStat("平均转化率", Format.percent(avgConv, 1), "automation_ov_conv", false));
        content.addView(overview);
        content.addView(Ui.space(c, 14));

        // 筛选 chips
        LinearLayout chips = Ui.row(c);
        for (int i = 0; i < 3; i++) {
            final int idx = i;
            TextView chip = Ui.chip(c, FILTER_LABELS[i], FILTER_KEYS[i].equals(filter));
            chip.setTag("automation_filter_" + FILTER_KEYS[i]);
            chip.setOnClickListener(new View.OnClickListener() {
                @Override
                public void onClick(View v) {
                    filter = FILTER_KEYS[idx];
                    renderedKey = null;
                    render();
                }
            });
            LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.WRAP_CONTENT, Ui.dp(c, 34));
            lp.rightMargin = Ui.dp(c, 8);
            chips.addView(chip, lp);
            filterChips[i] = chip;
        }
        content.addView(chips);
        content.addView(Ui.space(c, 12));

        List<JSONObject> list = filtered();
        if (list.isEmpty()) {
            String msg = "all".equals(filter) ? "还没有自动化流程" : ("active".equals(filter) ? "没有运行中的流程" : "没有已暂停的流程");
            String desc = "all".equals(filter) ? "从模板创建一个自动化，让常见跟进自动发生。" : "切换筛选查看其它流程。";
            content.addView(Ui.emptyState(c, R.drawable.ic_bolt, msg, desc,
                    "all".equals(filter) ? "从模板新建" : "查看全部", new Runnable() {
                        @Override
                        public void run() {
                            if ("all".equals(filter)) {
                                m.push(new AutomationCreateScreen(m));
                            } else {
                                filter = "all";
                                renderedKey = null;
                                render();
                            }
                        }
                    }));
            return;
        }

        for (int i = 0; i < list.size(); i++) {
            content.addView(buildCard(list.get(i)));
            content.addView(Ui.space(c, 12));
        }
        content.addView(Ui.space(c, 4));
        TextView note = Ui.text(c, "自动化仅支持启用 / 暂停与从模板新建，重命名与删除请在 Web 管理端操作。", 11, Ui.INK4, Ui.SANS);
        note.setGravity(Gravity.CENTER);
        note.setLineSpacing(0, 1.3f);
        content.addView(note);
    }

    private View overviewStat(String label, String value, String tag, boolean primary) {
        LinearLayout col = Ui.column(c);
        col.setGravity(Gravity.CENTER_HORIZONTAL);
        col.setPadding(Ui.dp(c, 4), Ui.dp(c, 2), Ui.dp(c, 4), Ui.dp(c, 2));
        TextView v = Ui.text(c, value, primary ? 20 : 17, Ui.CREAM, Ui.MONO_BOLD);
        v.setTag(tag);
        v.setSingleLine(true);
        col.addView(v);
        col.addView(Ui.space(c, 4));
        TextView l = Ui.text(c, label, 11, 0xCCF7F2E4, Ui.SANS);
        col.addView(l);
        return col;
    }

    private View vline() {
        View v = new View(c);
        v.setBackgroundColor(0x33FFFFFF);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(Ui.dp(c, 1), Ui.dp(c, 30));
        v.setLayoutParams(lp);
        return v;
    }

    private View buildCard(final JSONObject o) {
        final String id = J.str(o, "id");
        boolean active = J.bool(o, "active", false);
        LinearLayout card = Ui.column(c);
        card.setBackground(Ui.roundStroke(c, Ui.CARD, 16, Ui.LINE, 1));
        card.setElevation(Ui.dp(c, 1));
        card.setPadding(Ui.dp(c, 16), Ui.dp(c, 14), Ui.dp(c, 12), Ui.dp(c, 14));
        card.setTag("automation_item_" + id);

        LinearLayout top = Ui.row(c);
        top.setGravity(Gravity.CENTER_VERTICAL);
        FrameLayout iconWrap = new FrameLayout(c);
        iconWrap.setBackground(Ui.round(c, active ? Ui.FOREST_SOFT : Ui.OAT, 12));
        int s = Ui.dp(c, 40);
        android.widget.ImageView iv = Ui.icon(c, automationIcon(J.str(o, "icon")), active ? Ui.FOREST : Ui.INK3, 19);
        FrameLayout.LayoutParams ilp = new FrameLayout.LayoutParams(Ui.dp(c, 19), Ui.dp(c, 19));
        ilp.gravity = Gravity.CENTER;
        iconWrap.addView(iv, ilp);
        top.addView(iconWrap, new LinearLayout.LayoutParams(s, s));
        top.addView(Ui.hSpacer(c, 12));

        LinearLayout titleCol = Ui.column(c);
        TextView name = Ui.text(c, J.str(o, "name"), 16, Ui.INK, Ui.MEDIUM);
        name.setSingleLine(true);
        name.setEllipsize(TextUtils.TruncateAt.END);
        titleCol.addView(name);
        TextView state = Ui.text(c, active ? "运行中" : "已暂停", 12, active ? Ui.FOREST : Ui.INK3, Ui.MEDIUM);
        state.setPadding(0, Ui.dp(c, 3), 0, 0);
        titleCol.addView(state);
        top.addView(titleCol, new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f));

        final FrameLayout toggle = Ui.toggle(c, active);
        toggle.setTag("automation_toggle_" + id);
        toggle.setContentDescription((active ? "暂停" : "启用") + J.str(o, "name"));
        toggle.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                boolean next = !J.bool(o, "active", false);
                Ui.setToggle(toggle, next);
                setActive(o, next, toggle);
            }
        });
        top.addView(toggle);
        card.addView(top);

        String desc = J.str(o, "description");
        if (!desc.isEmpty()) {
            TextView dv = Ui.text(c, desc, 13, Ui.INK2, Ui.SANS);
            dv.setLineSpacing(Ui.dp(c, 2), 1.35f);
            dv.setPadding(0, Ui.dp(c, 10), Ui.dp(c, 4), 0);
            card.addView(dv);
        }

        // 触发条件
        LinearLayout trig = Ui.row(c);
        trig.setGravity(Gravity.CENTER_VERTICAL);
        trig.setBackground(Ui.round(c, Ui.FOREST_SOFT, 10));
        trig.setPadding(Ui.dp(c, 10), Ui.dp(c, 7), Ui.dp(c, 10), Ui.dp(c, 7));
        trig.addView(Ui.icon(c, R.drawable.ic_bolt, Ui.FOREST, 13));
        trig.addView(Ui.hSpacer(c, 6));
        TextView tv = Ui.text(c, "当 " + J.str(o, "trigger") + " 时触发", 12, Ui.FOREST, Ui.MEDIUM);
        tv.setLineSpacing(Ui.dp(c, 1), 1.25f);
        trig.addView(tv, new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f));
        LinearLayout.LayoutParams tlp = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        tlp.topMargin = Ui.dp(c, 10);
        tlp.rightMargin = Ui.dp(c, 4);
        card.addView(trig, tlp);

        // 步骤
        JSONArray steps = o.optJSONArray("steps");
        if (steps != null && steps.length() > 0) {
            LinearLayout stepsBox = Ui.column(c);
            stepsBox.setPadding(0, Ui.dp(c, 10), Ui.dp(c, 4), 0);
            for (int i = 0; i < steps.length(); i++) {
                JSONObject st = steps.optJSONObject(i);
                if (st == null) {
                    continue;
                }
                String type = J.str(st, "type");
                LinearLayout row = Ui.row(c);
                row.setGravity(Gravity.CENTER_VERTICAL);
                row.setPadding(0, Ui.dp(c, 3), 0, Ui.dp(c, 3));
                // 步骤序号
                TextView idx = Ui.text(c, String.valueOf(i + 1), 10, Ui.INK3, Ui.MONO);
                idx.setGravity(Gravity.CENTER);
                idx.setBackground(Ui.round(c, Ui.OAT, 999));
                row.addView(idx, new LinearLayout.LayoutParams(Ui.dp(c, 20), Ui.dp(c, 20)));
                row.addView(Ui.hSpacer(c, 8));
                row.addView(Ui.icon(c, stepIcon(type), Ui.INK3, 14));
                row.addView(Ui.hSpacer(c, 6));
                TextView lb = Ui.text(c, J.str(st, "label"), 12, Ui.INK2, Ui.SANS);
                row.addView(lb, new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f));
                row.addView(Ui.text(c, stepTypeLabel(type), 10, Ui.INK4, Ui.SANS));
                stepsBox.addView(row);
            }
            card.addView(stepsBox);
        }

        // 数据行
        LinearLayout stats = Ui.row(c);
        stats.setGravity(Gravity.CENTER_VERTICAL);
        stats.setPadding(0, Ui.dp(c, 10), Ui.dp(c, 4), 0);
        stats.addView(Ui.icon(c, R.drawable.ic_refresh, Ui.INK4, 12));
        stats.addView(Ui.text(c, " 运行 " + Format.number(J.integer(o, "runs", 0)) + " 次", 11, Ui.INK3, Ui.MONO));
        stats.addView(Ui.hSpacer(c, 12));
        stats.addView(Ui.icon(c, R.drawable.ic_arrow_up, Ui.INK4, 12));
        stats.addView(Ui.text(c, " 转化 " + Format.percent(J.dbl(o, "conversion", 0), 0), 11, Ui.INK3, Ui.MONO));
        stats.addView(new View(c), new LinearLayout.LayoutParams(0, 1, 1f));
        stats.addView(Ui.pill(c, active ? "运行中" : "已暂停", active ? Ui.LIME : Ui.OAT, active ? Ui.FOREST : Ui.INK3));
        card.addView(stats);

        return card;
    }

    private void setActive(final JSONObject o, final boolean next, final FrameLayout toggle) {
        final String id = J.str(o, "id");
        JSONObject body = new JSONObject();
        try {
            body.put("active", next);
        } catch (Exception ignored) {
        }
        Api.patch("/api/automations/" + Api.encodePath(id), body, new Api.Cb() {
            @Override
            public void ok(JSONObject json) {
                JSONObject updated = json == null ? null : json.optJSONObject("automation");
                if (updated == null && json != null && json.has("id")) {
                    updated = json;
                }
                if (updated != null) {
                    AppState.upsertAutomation(updated);
                } else {
                    try {
                        o.put("active", next);
                    } catch (Exception ignored) {
                    }
                }
                AppState.notifyChanged();
                renderedKey = null;
                render();
                Ui.toast(m, next ? "已启用「" + J.str(o, "name") + "」" : "已暂停「" + J.str(o, "name") + "」");
            }

            @Override
            public void fail(Api.ApiError e) {
                Ui.setToggle(toggle, !next);
                Ui.toast(m, e.getMessage(), true);
                renderedKey = null;
                render();
            }
        });
    }

    static int automationIcon(String icon) {
        switch (icon == null ? "" : icon) {
            case "moon":
                return R.drawable.ic_moon;
            case "crown":
                return R.drawable.ic_crown;
            case "clock":
                return R.drawable.ic_clock;
            case "heart":
                return R.drawable.ic_heart;
            case "bell":
                return R.drawable.ic_bell;
            case "bolt":
                return R.drawable.ic_bolt;
            default:
                return R.drawable.ic_sparkle;
        }
    }

    private static int stepIcon(String type) {
        switch (type == null ? "" : type) {
            case "trigger":
                return R.drawable.ic_bolt;
            case "message":
                return R.drawable.ic_send;
            case "delay":
                return R.drawable.ic_clock;
            case "tag":
                return R.drawable.ic_tag;
            case "action":
            default:
                return R.drawable.ic_check;
        }
    }

    private static String stepTypeLabel(String type) {
        switch (type == null ? "" : type) {
            case "trigger":
                return "触发";
            case "message":
                return "发送消息";
            case "delay":
                return "等待";
            case "tag":
                return "打标签";
            case "action":
            default:
                return "处理动作";
        }
    }
}
