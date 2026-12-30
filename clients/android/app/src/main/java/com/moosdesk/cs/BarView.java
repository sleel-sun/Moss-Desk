package com.moosdesk.cs;

import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.RectF;
import android.view.View;

/** 细圆角进度条：用于渠道占比与话题排行。 */
public class BarView extends View {
    private final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final RectF rect = new RectF();
    private float ratio;
    private int color;
    private int trackColor = Ui.LINE_SOFT;
    private float thicknessDp = 8f;

    public BarView(Context c, float ratio, int color) {
        super(c);
        this.ratio = Math.max(0f, Math.min(1f, ratio));
        this.color = color;
        paint.setStyle(Paint.Style.FILL);
    }

    public void setRatio(float r) {
        this.ratio = Math.max(0f, Math.min(1f, r));
        invalidate();
    }

    public void setColor(int c) {
        this.color = c;
        invalidate();
    }

    public void setThicknessDp(float dp) {
        this.thicknessDp = dp;
        requestLayout();
        invalidate();
    }

    @Override
    protected void onMeasure(int widthMeasureSpec, int heightMeasureSpec) {
        int w = MeasureSpec.getSize(widthMeasureSpec);
        int h = (int) (thicknessDp * getResources().getDisplayMetrics().density + 0.5f);
        setMeasuredDimension(w, h);
    }

    @Override
    protected void onDraw(Canvas canvas) {
        float h = getHeight();
        float r = h / 2f;
        paint.setColor(trackColor);
        rect.set(0, 0, getWidth(), h);
        canvas.drawRoundRect(rect, r, r, paint);
        if (ratio > 0.001f) {
            paint.setColor(color);
            float w = Math.max(h, getWidth() * ratio);
            rect.set(0, 0, Math.min(w, getWidth()), h);
            canvas.drawRoundRect(rect, r, r, paint);
        }
    }
}
