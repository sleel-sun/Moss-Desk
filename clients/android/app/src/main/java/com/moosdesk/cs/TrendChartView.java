package com.moosdesk.cs;

import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.DashPathEffect;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.RectF;
import android.util.TypedValue;
import android.view.View;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;

/** 原生 Canvas 双折线趋势图：会话数（森林绿）与已解决数（金色），带 Y 轴刻度与 X 轴日期。 */
public class TrendChartView extends View {
    private final List<String> labels = new ArrayList<>();
    private final List<Float> seriesA = new ArrayList<>();
    private final List<Float> seriesB = new ArrayList<>();
    private final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint textPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint gridPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Path pathA = new Path();
    private final Path pathB = new Path();
    private final Path fillA = new Path();

    public TrendChartView(Context c) {
        super(c);
        textPaint.setTypeface(Ui.MONO);
        gridPaint.setColor(Ui.LINE_SOFT);
        gridPaint.setStrokeWidth(Ui.dp(c, 1));
        gridPaint.setStyle(Paint.Style.STROKE);
        setLayerType(LAYER_TYPE_SOFTWARE, null);
    }

    public void setSeries(JSONArray series) {
        labels.clear();
        seriesA.clear();
        seriesB.clear();
        if (series != null) {
            for (int i = 0; i < series.length(); i++) {
                JSONObject o = series.optJSONObject(i);
                if (o == null) {
                    continue;
                }
                labels.add(shortDate(J.str(o, "date")));
                seriesA.add((float) J.dbl(o, "conversations", 0));
                seriesB.add((float) J.dbl(o, "resolved", 0));
            }
        }
        invalidate();
    }

    private static String shortDate(String date) {
        if (date == null) {
            return "";
        }
        String[] parts = date.split("-");
        if (parts.length >= 3) {
            try {
                int m = Integer.parseInt(parts[1]);
                int d = Integer.parseInt(parts[2]);
                return m + "/" + d;
            } catch (Exception ignored) {
            }
        }
        return date;
    }

    @Override
    protected void onMeasure(int widthMeasureSpec, int heightMeasureSpec) {
        int w = MeasureSpec.getSize(widthMeasureSpec);
        int h = Ui.dp(getContext(), 208);
        if (MeasureSpec.getMode(heightMeasureSpec) == MeasureSpec.EXACTLY) {
            h = MeasureSpec.getSize(heightMeasureSpec);
        }
        setMeasuredDimension(w, h);
    }

    private float niceMax(float max) {
        if (max <= 4f) {
            return 4f;
        }
        if (max <= 10f) {
            return (float) Math.ceil(max / 2f) * 2f;
        }
        float step = (float) Math.pow(10, Math.floor(Math.log10(max)));
        if (step < 1f) {
            step = 1f;
        }
        float top = (float) (Math.ceil(max / step) * step);
        if (top - max > step * 0.6f && top - step >= max) {
            top -= step;
        }
        return Math.max(top, max);
    }

    @Override
    protected void onDraw(Canvas canvas) {
        super.onDraw(canvas);
        int w = getWidth();
        int h = getHeight();
        Context c = getContext();
        float left = Ui.dp(c, 34);
        float right = Ui.dp(c, 8);
        float top = Ui.dp(c, 10);
        float bottom = Ui.dp(c, 24);
        float plotW = w - left - right;
        float plotH = h - top - bottom;
        int n = labels.size();
        if (n == 0 || plotW <= 0 || plotH <= 0) {
            textPaint.setColor(Ui.INK3);
            textPaint.setTextSize(sp(c, 12));
            textPaint.setTextAlign(Paint.Align.CENTER);
            canvas.drawText("暂无趋势数据", w / 2f, h / 2f, textPaint);
            return;
        }

        float maxV = 1f;
        for (int i = 0; i < n; i++) {
            maxV = Math.max(maxV, Math.max(seriesA.get(i), seriesB.get(i)));
        }
        maxV = niceMax(maxV);

        // 网格 + Y 轴刻度
        textPaint.setTextSize(sp(c, 9.5f));
        textPaint.setColor(Ui.INK3);
        textPaint.setTextAlign(Paint.Align.RIGHT);
        int ticks = 4;
        for (int i = 0; i <= ticks; i++) {
            float y = top + plotH * i / ticks;
            float v = maxV * (ticks - i) / ticks;
            if (i > 0) {
                canvas.drawLine(left, y, w - right, y, gridPaint);
            }
            String label = v >= 1000f ? String.format(java.util.Locale.ROOT, "%.1fk", v / 1000f)
                    : String.valueOf(Math.round(v));
            canvas.drawText(label, left - Ui.dp(c, 6), y + Ui.dp(c, 3.2f), textPaint);
        }

        float stepX = n > 1 ? plotW / (n - 1) : 0f;
        float[] xs = new float[n];
        for (int i = 0; i < n; i++) {
            xs[i] = n > 1 ? left + stepX * i : left + plotW / 2f;
        }

        // 折线路径
        pathA.reset();
        pathB.reset();
        fillA.reset();
        float[] ya = new float[n];
        float[] yb = new float[n];
        for (int i = 0; i < n; i++) {
            ya[i] = top + plotH - (seriesA.get(i) / maxV) * plotH;
            yb[i] = top + plotH - (seriesB.get(i) / maxV) * plotH;
            if (i == 0) {
                pathA.moveTo(xs[i], ya[i]);
                pathB.moveTo(xs[i], yb[i]);
                fillA.moveTo(xs[i], top + plotH);
                fillA.lineTo(xs[i], ya[i]);
            } else {
                float midX = (xs[i - 1] + xs[i]) / 2f;
                float midY = (ya[i - 1] + ya[i]) / 2f;
                pathA.cubicTo(midX, ya[i - 1], midX, ya[i], xs[i], ya[i]);
                float midYb = (yb[i - 1] + yb[i]) / 2f;
                pathB.cubicTo(midX, yb[i - 1], midX, yb[i], xs[i], yb[i]);
                fillA.lineTo(xs[i], ya[i]);
            }
        }
        fillA.lineTo(xs[n - 1], top + plotH);
        fillA.close();

        // 会话数下方轻渐变填充（用低透明度纯色近似）
        paint.setStyle(Paint.Style.FILL);
        paint.setColor(Ui.alpha(Ui.FOREST, 0.07f));
        canvas.drawPath(fillA, paint);

        // 已解决：金色虚线
        paint.setStyle(Paint.Style.STROKE);
        paint.setStrokeWidth(Ui.dp(c, 2f));
        paint.setStrokeCap(Paint.Cap.ROUND);
        paint.setStrokeJoin(Paint.Join.ROUND);
        paint.setColor(Ui.GOLD);
        paint.setPathEffect(new DashPathEffect(new float[]{Ui.dp(c, 5), Ui.dp(c, 4)}, 0));
        canvas.drawPath(pathB, paint);

        // 会话数：森林绿实线
        paint.setPathEffect(null);
        paint.setColor(Ui.FOREST);
        paint.setStrokeWidth(Ui.dp(c, 2.4f));
        canvas.drawPath(pathA, paint);

        paint.setStyle(Paint.Style.FILL);
        boolean dots = n <= 16;
        for (int i = 0; i < n; i++) {
            if (dots) {
                paint.setColor(Ui.CARD);
                canvas.drawCircle(xs[i], ya[i], Ui.dp(c, 3.6f), paint);
                paint.setColor(Ui.FOREST);
                canvas.drawCircle(xs[i], ya[i], Ui.dp(c, 2.4f), paint);
                paint.setColor(Ui.CARD);
                canvas.drawCircle(xs[i], yb[i], Ui.dp(c, 3.2f), paint);
                paint.setColor(Ui.GOLD);
                canvas.drawCircle(xs[i], yb[i], Ui.dp(c, 2f), paint);
            }
        }

        // X 轴日期标签：最多 6 个
        textPaint.setColor(Ui.INK3);
        textPaint.setTextAlign(Paint.Align.CENTER);
        int maxLabels = n <= 7 ? n : 6;
        int stride = Math.max(1, (int) Math.ceil(n / (float) maxLabels));
        for (int i = 0; i < n; i += stride) {
            float x = xs[i];
            String label = labels.get(i);
            float tw = textPaint.measureText(label);
            if (x - tw / 2 < left - Ui.dp(c, 4)) {
                x = left + tw / 2 - Ui.dp(c, 2);
            } else if (x + tw / 2 > w - right) {
                x = w - right - tw / 2;
            }
            canvas.drawText(label, x, h - Ui.dp(c, 6), textPaint);
        }
        // 保证最后一个日期也有标签（当步长跳过末尾时）
        if ((n - 1) % stride != 0) {
            String last = labels.get(n - 1);
            float tw = textPaint.measureText(last);
            float x = xs[n - 1];
            if (x + tw / 2 > w - right) {
                x = w - right - tw / 2;
            }
            if (xs[n - 1] - (xs[Math.max(0, n - 1 - stride)]) > tw + Ui.dp(c, 10)) {
                canvas.drawText(last, x, h - Ui.dp(c, 6), textPaint);
            }
        }
    }

    private static float sp(Context c, float v) {
        return TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_SP, v, c.getResources().getDisplayMetrics());
    }
}
