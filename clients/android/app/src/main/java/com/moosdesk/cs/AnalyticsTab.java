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

import java.util.Calendar;

/** 数据分析 Tab：区间切换、KPI 卡、原生趋势图、渠道 / 话题 / 成员表现。 */
public class AnalyticsTab extends Tab {
    private static final int[] RANGES = {7, 30, 90};
    private static final String[] RANGE_LABELS = {"近 7 天", "近 30 天", "近 90 天"};

    private LinearLayout content;
    private LinearLayout stateBox;
    private ScrollView stateScroll;
    private ScrollView scroll;
    private LinearLayout rangeSeg;
    private TextView updatedTv;

    private int range = 7;
    private JSONObject data;
    private boolean loading;
    private String error;
    private boolean fetchedOnce;
    private int requestSeq;

    public AnalyticsTab(HomeScreen home) {
        super(home);
    }

    @Override
    protected View build() {
        LinearLayout root = Ui.column(c);
        root.setBackgroundColor(Ui.PAPER);

        LinearLayout header = Ui.column(c);
        header.setPadding(Ui.dp(c, 20), Ui.dp(c, 14), Ui.dp(c, 12), 0);
        header.addView(Ui.kicker(c, "数据 / INSIGHTS"));
        header.addView(Ui.space(c, 6));

        LinearLayout titleRow = Ui.row(c);
        titleRow.setGravity(Gravity.CENTER_VERTICAL);
        titleRow.addView(Ui.text(c, "数据分析", 28, Ui.INK, Ui.BOLD));
        titleRow.addView(new View(c), new LinearLayout.LayoutParams(0, 1, 1f));
        FrameLayout refresh = Ui.iconButton(c, R.drawable.ic_refresh, Ui.INK2, 40, 20, new Runnable() {
            @Override
            public void run() {
                load(true);
            }
        });
        refresh.setBackground(Ui.rippleStroke(c, Ui.roundStroke(c, Ui.CARD, 12, Ui.LINE, 1), 12, 0x1A1B2A24));
        refresh.setTag("analytics_refresh");
        refresh.setContentDescription("刷新数据");
        titleRow.addView(refresh);
        titleRow.setPadding(0, 0, Ui.dp(c, 8), 0);
        header.addView(titleRow);

        updatedTv = Ui.text(c, " ", 11, Ui.INK4, Ui.SANS);
        updatedTv.setTag("analytics_updated");
        updatedTv.setPadding(0, Ui.dp(c, 6), 0, 0);
        header.addView(updatedTv);

        rangeSeg = Ui.segmented(c, RANGE_LABELS, 0);
        rangeSeg.setTag("analytics_range");
        LinearLayout.LayoutParams segLp = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, Ui.dp(c, 42));
        segLp.topMargin = Ui.dp(c, 12);
        segLp.rightMargin = Ui.dp(c, 8);
        header.addView(rangeSeg, segLp);
        for (int i = 0; i < RANGES.length; i++) {
            final int idx = i;
            rangeSeg.getChildAt(i).setOnClickListener(new View.OnClickListener() {
                @Override
                public void onClick(View v) {
                    if (range == RANGES[idx]) {
                        return;
                    }
                    range = RANGES[idx];
                    Ui.setSegmented(rangeSeg, idx);
                    load(false);
                }
            });
        }
        header.addView(Ui.space(c, 6));

        root.addView(header, new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT));

        FrameLayout body = new FrameLayout(c);
        scroll = new ScrollView(c);
        scroll.setClipToPadding(false);
        scroll.setVerticalScrollBarEnabled(false);
        scroll.setOverScrollMode(View.OVER_SCROLL_NEVER);
        content = Ui.column(c);
        content.setPadding(Ui.dp(c, 16), Ui.dp(c, 8), Ui.dp(c, 16), Ui.dp(c, 28));
        scroll.addView(content, new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.WRAP_CONTENT));
        body.addView(scroll, new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));

        stateScroll = new ScrollView(c);
        stateScroll.setFillViewport(true);
        stateBox = Ui.column(c);
        stateBox.setGravity(Gravity.CENTER_HORIZONTAL);
        stateBox.setPadding(Ui.dp(c, 16), Ui.dp(c, 26), Ui.dp(c, 16), Ui.dp(c, 24));
        stateScroll.addView(stateBox, new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.WRAP_CONTENT));
        body.addView(stateScroll, new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));
        stateScroll.setVisibility(View.GONE);

        root.addView(body, new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, 0, 1f));
        return root;
    }

    @Override
    public void onShow() {
        ensureBuilt();
        if (!fetchedOnce && !loading) {
            load(false);
        } else {
            render();
        }
    }

    @Override
    public void onHide() {
    }

    private void load(boolean force) {
        if (loading && !force) {
            return;
        }
        loading = true;
        error = null;
        final int seq = ++requestSeq;
        final int requestedRange = range;
        if (data == null) {
            render();
        }
        Api.get("/api/analytics?range=" + requestedRange, new Api.Cb() {
            @Override
            public void ok(JSONObject json) {
                if (seq != requestSeq) {
                    return;
                }
                loading = false;
                fetchedOnce = true;
                data = json == null ? new JSONObject() : json;
                error = null;
                Calendar now = Calendar.getInstance();
                updatedTv.setText("更新于 " + two(now.get(Calendar.HOUR_OF_DAY)) + ":" + two(now.get(Calendar.MINUTE))
                        + " · 近 " + requestedRange + " 天");
                render();
            }

            @Override
            public void fail(Api.ApiError e) {
                if (seq != requestSeq) {
                    return;
                }
                loading = false;
                error = e.getMessage();
                render();
            }
        });
    }

    private static String two(int n) {
        return n < 10 ? "0" + n : String.valueOf(n);
    }

    private void render() {
        if (error != null && data == null) {
            scroll.setVisibility(View.GONE);
            stateScroll.setVisibility(View.VISIBLE);
            stateBox.removeAllViews();
            stateBox.addView(Ui.errorState(c, error, new Runnable() {
                @Override
                public void run() {
                    load(true);
                }
            }));
            return;
        }
        if (data == null) {
            scroll.setVisibility(View.GONE);
            stateScroll.setVisibility(View.VISIBLE);
            stateBox.removeAllViews();
            stateBox.addView(Ui.loadingState(c, "正在加载数据…"));
            return;
        }
        scroll.setVisibility(View.VISIBLE);
        stateScroll.setVisibility(View.GONE);
        content.removeAllViews();

        if (error != null) {
            LinearLayout errBanner = Ui.row(c);
            errBanner.setGravity(Gravity.CENTER_VERTICAL);
            errBanner.setBackground(Ui.roundStroke(c, Ui.RED_SOFT, 12, 0x33B8432E, 1));
            errBanner.setPadding(Ui.dp(c, 12), Ui.dp(c, 10), Ui.dp(c, 12), Ui.dp(c, 10));
            errBanner.addView(Ui.icon(c, R.drawable.ic_warning, Ui.RED, 16));
            TextView et = Ui.text(c, " 刷新失败：" + error, 12, Ui.RED, Ui.SANS);
            et.setTag("analytics_error");
            errBanner.addView(et, new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f));
            TextView retry = Ui.smallButton(c, "重试", Ui.BTN_SOFT);
            retry.setOnClickListener(new View.OnClickListener() {
                @Override
                public void onClick(View v) {
                    load(true);
                }
            });
            errBanner.addView(retry);
            content.addView(errBanner);
            content.addView(Ui.space(c, 10));
        }

        JSONObject totals = data.optJSONObject("totals");
        JSONObject deltas = data.optJSONObject("deltas");
        if (totals == null) {
            totals = new JSONObject();
        }
        if (deltas == null) {
            deltas = new JSONObject();
        }

        // KPI 卡片：两列布局
        content.addView(kpiRow(
                kpi("会话总数", Format.number(J.integer(totals, "conversations", 0)), "kpi_total",
                        J.dbl(deltas, "conversations", 0), true, R.drawable.ic_inbox),
                kpi("解决率", Format.percent(J.dbl(totals, "resolutionRate", 0), 1), "kpi_resolution",
                        J.dbl(deltas, "resolutionRate", 0), true, R.drawable.ic_check)));
        content.addView(Ui.space(c, 10));
        content.addView(kpiRow(
                kpi("CSAT 满意度", Format.csat(J.dbl(totals, "csat", 0)), "kpi_csat",
                        J.dbl(deltas, "csat", 0), true, R.drawable.ic_heart),
                kpi("首次响应", Format.duration(J.dbl(totals, "firstResponseSec", 0)), "kpi_first_response",
                        J.dbl(deltas, "firstResponseSec", 0), false, R.drawable.ic_clock)));
        content.addView(Ui.space(c, 10));
        content.addView(kpiRow(
                kpi("平均解决时长", Format.duration(J.dbl(totals, "resolutionSec", 0)), "kpi_resolution_time",
                        J.dbl(deltas, "resolutionSec", 0), false, R.drawable.ic_clock),
                null));
        content.addView(Ui.space(c, 14));

        // 趋势图卡片
        JSONArray series = data.optJSONArray("series");
        LinearLayout chartCard = Ui.card(c);
        LinearLayout chartHead = Ui.row(c);
        chartHead.setGravity(Gravity.CENTER_VERTICAL);
        chartHead.addView(Ui.text(c, "会话趋势", 15, Ui.INK, Ui.MEDIUM));
        chartHead.addView(new View(c), new LinearLayout.LayoutParams(0, 1, 1f));
        chartHead.addView(dot(c, Ui.FOREST));
        chartHead.addView(Ui.text(c, " 会话", 11, Ui.INK3, Ui.SANS));
        chartHead.addView(Ui.hSpacer(c, 10));
        chartHead.addView(dot(c, Ui.GOLD));
        chartHead.addView(Ui.text(c, " 已解决", 11, Ui.INK3, Ui.SANS));
        chartCard.addView(chartHead);
        chartCard.addView(Ui.space(c, 12));
        TrendChartView chart = new TrendChartView(c);
        chart.setTag("analytics_chart");
        chart.setSeries(series);
        chartCard.addView(chart, new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, Ui.dp(c, 208)));
        content.addView(chartCard);
        content.addView(Ui.space(c, 12));

        // 渠道分布
        JSONArray channels = data.optJSONArray("channels");
        if (channels != null && channels.length() > 0) {
            LinearLayout chCard = Ui.card(c);
            chCard.setTag("analytics_channels");
            chCard.addView(Ui.text(c, "渠道分布", 15, Ui.INK, Ui.MEDIUM));
            chCard.addView(Ui.space(c, 4));
            double max = 0;
            for (int i = 0; i < channels.length(); i++) {
                JSONObject o = channels.optJSONObject(i);
                if (o != null) {
                    max = Math.max(max, J.dbl(o, "value", 0));
                }
            }
            int[] palette = {Ui.FOREST, Ui.CORAL, Ui.GOLD, Ui.FOREST2, Ui.INK3};
            for (int i = 0; i < channels.length(); i++) {
                JSONObject o = channels.optJSONObject(i);
                if (o == null) {
                    continue;
                }
                if (i > 0) {
                    chCard.addView(Ui.space(c, 12));
                }
                LinearLayout row = Ui.row(c);
                row.setGravity(Gravity.CENTER_VERTICAL);
                double val = J.dbl(o, "value", 0);
                double share = J.dbl(o, "share", 0);
                row.addView(Ui.text(c, J.str(o, "label"), 13, Ui.INK, Ui.MEDIUM),
                        new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f));
                row.addView(Ui.text(c, Format.number((int) Math.round(val)) + " · " + Format.percent(share, 1),
                        12, Ui.INK3, Ui.MONO));
                chCard.addView(row);
                chCard.addView(Ui.space(c, 6));
                BarView bar = new BarView(c, (float) (max <= 0 ? 0 : val / max), palette[i % palette.length]);
                chCard.addView(bar, new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT,
                        Ui.dp(c, 8)));
            }
            content.addView(chCard);
            content.addView(Ui.space(c, 12));
        }

        // 热门话题
        JSONArray topics = data.optJSONArray("topics");
        if (topics != null && topics.length() > 0) {
            LinearLayout tpCard = Ui.card(c);
            tpCard.setTag("analytics_topics");
            tpCard.addView(Ui.text(c, "热门话题", 15, Ui.INK, Ui.MEDIUM));
            tpCard.addView(Ui.space(c, 4));
            int maxT = 1;
            for (int i = 0; i < topics.length(); i++) {
                JSONObject o = topics.optJSONObject(i);
                if (o != null) {
                    maxT = Math.max(maxT, J.integer(o, "value", 0));
                }
            }
            for (int i = 0; i < topics.length(); i++) {
                JSONObject o = topics.optJSONObject(i);
                if (o == null) {
                    continue;
                }
                if (i > 0) {
                    tpCard.addView(Ui.space(c, 12));
                }
                LinearLayout row = Ui.row(c);
                row.setGravity(Gravity.CENTER_VERTICAL);
                TextView rank = Ui.text(c, (i + 1) + "", 11, Ui.INK4, Ui.MONO);
                rank.setGravity(Gravity.CENTER);
                rank.setBackground(Ui.round(c, Ui.OAT, 8));
                row.addView(rank, new LinearLayout.LayoutParams(Ui.dp(c, 22), Ui.dp(c, 22)));
                row.addView(Ui.hSpacer(c, 8));
                row.addView(Ui.text(c, J.str(o, "label"), 13, Ui.INK, i < 3 ? Ui.MEDIUM : Ui.SANS),
                        new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f));
                row.addView(Ui.text(c, Format.number(J.integer(o, "value", 0)), 12, Ui.INK3, Ui.MONO));
                tpCard.addView(row);
                tpCard.addView(Ui.space(c, 6));
                BarView bar = new BarView(c, J.integer(o, "value", 0) / (float) maxT, i == 0 ? Ui.CORAL : Ui.FOREST);
                tpCard.addView(bar, new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT,
                        Ui.dp(c, 6)));
            }
            content.addView(tpCard);
            content.addView(Ui.space(c, 12));
        }

        // 成员表现
        JSONArray teamStats = data.optJSONArray("teamStats");
        if (teamStats != null && teamStats.length() > 0) {
            LinearLayout tmCard = Ui.card(c);
            tmCard.setTag("analytics_team");
            tmCard.addView(Ui.text(c, "成员表现", 15, Ui.INK, Ui.MEDIUM));
            tmCard.addView(Ui.space(c, 4));
            for (int i = 0; i < teamStats.length(); i++) {
                JSONObject o = teamStats.optJSONObject(i);
                if (o == null) {
                    continue;
                }
                JSONObject member = o.optJSONObject("member");
                String name = member == null ? "客服" : J.str(member, "name");
                String color = member == null ? "#2F5D43" : J.str(member, "color");
                if (i > 0) {
                    tmCard.addView(Ui.divider(c));
                }
                LinearLayout row = Ui.row(c);
                row.setGravity(Gravity.CENTER_VERTICAL);
                row.setPadding(0, Ui.dp(c, 11), 0, Ui.dp(c, 11));
                row.addView(Ui.avatar(c, name, color, 36));
                row.addView(Ui.hSpacer(c, 10));
                LinearLayout col = Ui.column(c);
                col.addView(Ui.text(c, name, 14, Ui.INK, Ui.MEDIUM));
                String role = member == null ? "" : J.str(member, "role");
                col.addView(Ui.text(c, (TextUtils.isEmpty(role) ? "客服" : role) + " · 处理 " + J.integer(o, "handled", 0) + " 次",
                        12, Ui.INK3, Ui.SANS));
                row.addView(col, new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f));
                LinearLayout metrics = Ui.column(c);
                metrics.setGravity(Gravity.END);
                metrics.addView(Ui.text(c, "CSAT " + Format.csat(J.dbl(o, "csat", 0)), 12, Ui.INK, Ui.MONO));
                metrics.addView(Ui.text(c, "首响 " + Format.duration(J.dbl(o, "firstResponse", 0)), 11, Ui.INK3, Ui.MONO));
                row.addView(metrics);
                tmCard.addView(row);
            }
            content.addView(tmCard);
        }

        content.addView(Ui.space(c, 14));
        TextView note = Ui.text(c, "数据口径：近 " + range + " 天工作区内全部会话，每小时更新。", 11, Ui.INK4, Ui.SANS);
        note.setGravity(Gravity.CENTER);
        content.addView(note);
    }

    private View dot(android.content.Context c, int color) {
        View v = new View(c);
        v.setBackground(Ui.round(c, color, 999));
        v.setLayoutParams(new LinearLayout.LayoutParams(Ui.dp(c, 8), Ui.dp(c, 8)));
        return v;
    }

    private LinearLayout kpiRow(LinearLayout left, LinearLayout right) {
        LinearLayout row = Ui.row(c);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f);
        if (right != null) {
            lp.rightMargin = Ui.dp(c, 10);
        }
        row.addView(left, lp);
        if (right != null) {
            row.addView(right, new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f));
        }
        return row;
    }

    private LinearLayout kpi(String label, String value, String tag, double delta, boolean upIsGood, int iconRes) {
        LinearLayout card = Ui.column(c);
        card.setBackground(Ui.roundStroke(c, Ui.CARD, 16, Ui.LINE, 1));
        card.setElevation(Ui.dp(c, 1));
        card.setPadding(Ui.dp(c, 14), Ui.dp(c, 12), Ui.dp(c, 14), Ui.dp(c, 12));

        LinearLayout top = Ui.row(c);
        top.setGravity(Gravity.CENTER_VERTICAL);
        top.addView(Ui.icon(c, iconRes, Ui.INK4, 14));
        top.addView(Ui.text(c, " " + label, 11, Ui.INK3, Ui.MEDIUM));
        card.addView(top);
        card.addView(Ui.space(c, 8));

        TextView val = Ui.text(c, value, 22, Ui.INK, Ui.MONO_BOLD);
        val.setTag(tag);
        val.setSingleLine(true);
        val.setEllipsize(TextUtils.TruncateAt.END);
        card.addView(val);
        card.addView(Ui.space(c, 8));

        boolean up = delta >= 0;
        boolean good = (up == upIsGood);
        int color = good ? Ui.FOREST : Ui.RED;
        int bg = good ? Ui.FOREST_SOFT : Ui.RED_SOFT;
        if (Math.abs(delta) < 0.0005) {
            color = Ui.INK3;
            bg = Ui.OAT;
        }
        LinearLayout deltaRow = Ui.row(c);
        deltaRow.setGravity(Gravity.CENTER_VERTICAL);
        TextView pill = Ui.pill(c, (Math.abs(delta) < 0.0005 ? "持平" : (up ? "↑ " : "↓ ") + Format.percent(Math.abs(delta), 1)),
                bg, color);
        pill.setTag(tag + "_delta");
        deltaRow.addView(pill);
        deltaRow.addView(Ui.text(c, " 环比", 10, Ui.INK4, Ui.SANS));
        card.addView(deltaRow);
        return card;
    }
}
