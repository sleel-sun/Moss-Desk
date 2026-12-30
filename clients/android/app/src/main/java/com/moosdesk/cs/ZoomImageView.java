package com.moosdesk.cs;

import android.content.Context;
import android.graphics.Matrix;
import android.graphics.PointF;
import android.view.GestureDetector;
import android.view.MotionEvent;
import android.view.ScaleGestureDetector;
import android.widget.ImageView;

/**
 * 支持双指缩放、双击放大、拖动平移的 ImageView（大图预览用），纯平台手势 API。
 */
public class ZoomImageView extends ImageView {
    private final Matrix matrix = new Matrix();
    private final float[] values = new float[9];
    private float scale = 1f;
    private float baseScale = 1f;
    private float lastX, lastY;
    private int mode = 0;
    private static final int MODE_NONE = 0, MODE_DRAG = 1, MODE_ZOOM = 2;
    private final ScaleGestureDetector scaleDetector;
    private final GestureDetector gestureDetector;
    private boolean hasImage = false;
    private Runnable onDismiss;

    public ZoomImageView(Context c) {
        super(c);
        setScaleType(ScaleType.MATRIX);
        scaleDetector = new ScaleGestureDetector(c, new ScaleGestureDetector.SimpleOnScaleGestureListener() {
            @Override
            public boolean onScale(ScaleGestureDetector detector) {
                float factor = detector.getScaleFactor();
                float next = clamp(scale * factor);
                factor = next / scale;
                scale = next;
                matrix.postScale(factor, factor, detector.getFocusX(), detector.getFocusY());
                fixBounds();
                setImageMatrix(matrix);
                return true;
            }

            @Override
            public boolean onScaleBegin(ScaleGestureDetector detector) {
                mode = MODE_ZOOM;
                return true;
            }

            @Override
            public void onScaleEnd(ScaleGestureDetector detector) {
                mode = MODE_NONE;
            }
        });
        gestureDetector = new GestureDetector(c, new GestureDetector.SimpleOnGestureListener() {
            @Override
            public boolean onDoubleTap(MotionEvent e) {
                if (!hasImage) {
                    return false;
                }
                if (scale > 1.2f) {
                    reset();
                } else {
                    zoomTo(2.2f, e.getX(), e.getY());
                }
                return true;
            }

            @Override
            public boolean onFling(MotionEvent e1, MotionEvent e2, float vx, float vy) {
                if (hasImage && scale <= 1.05f && e2 != null && e1 != null) {
                    float dy = e2.getY() - e1.getY();
                    if (Math.abs(dy) > 140 && Math.abs(vy) > 800) {
                        if (onDismiss != null) {
                            onDismiss.run();
                        }
                        return true;
                    }
                }
                return false;
            }
        });
        setOnTouchListener(null);
    }

    public void setOnDismiss(Runnable r) {
        this.onDismiss = r;
    }

    public void prepareForImage(int viewW, int viewH, int bmpW, int bmpH) {
        if (viewW <= 0 || viewH <= 0 || bmpW <= 0 || bmpH <= 0) {
            return;
        }
        float sx = viewW / (float) bmpW;
        float sy = viewH / (float) bmpH;
        baseScale = Math.min(sx, sy);
        matrix.reset();
        matrix.postScale(baseScale, baseScale);
        float dx = (viewW - bmpW * baseScale) / 2f;
        float dy = (viewH - bmpH * baseScale) / 2f;
        matrix.postTranslate(dx, dy);
        scale = 1f;
        hasImage = true;
        setImageMatrix(matrix);
    }

    @Override
    protected void onSizeChanged(int w, int h, int oldw, int oldh) {
        super.onSizeChanged(w, h, oldw, oldh);
        if (getDrawable() != null && !hasImage) {
            prepareForImage(w, h, getDrawable().getIntrinsicWidth(), getDrawable().getIntrinsicHeight());
        }
    }

    @Override
    public boolean onTouchEvent(MotionEvent event) {
        if (!hasImage) {
            return true;
        }
        scaleDetector.onTouchEvent(event);
        gestureDetector.onTouchEvent(event);
        switch (event.getActionMasked()) {
            case MotionEvent.ACTION_DOWN:
                lastX = event.getX();
                lastY = event.getY();
                mode = MODE_DRAG;
                if (getParent() != null) {
                    getParent().requestDisallowInterceptTouchEvent(true);
                }
                break;
            case MotionEvent.ACTION_MOVE:
                if (mode == MODE_DRAG && scale > 1.02f) {
                    float dx = event.getX() - lastX;
                    float dy = event.getY() - lastY;
                    matrix.postTranslate(dx, dy);
                    fixBounds();
                    setImageMatrix(matrix);
                    lastX = event.getX();
                    lastY = event.getY();
                }
                break;
            case MotionEvent.ACTION_UP:
            case MotionEvent.ACTION_CANCEL:
                mode = MODE_NONE;
                break;
            default:
                break;
        }
        return true;
    }

    private float clamp(float next) {
        return Math.max(1f, Math.min(next, 5f));
    }

    private void zoomTo(float target, float fx, float fy) {
        float factor = target / scale;
        scale = target;
        matrix.postScale(factor, factor, fx, fy);
        fixBounds();
        setImageMatrix(matrix);
    }

    /** 图片设置后调用：等待完成布局再按视图尺寸适配。 */
    public void fit() {
        hasImage = false;
        if (getWidth() > 0 && getHeight() > 0) {
            android.graphics.drawable.Drawable d = getDrawable();
            if (d != null) {
                prepareForImage(getWidth(), getHeight(), d.getIntrinsicWidth(), d.getIntrinsicHeight());
            }
        } else {
            post(new Runnable() {
                @Override
                public void run() {
                    android.graphics.drawable.Drawable d = getDrawable();
                    if (d != null && getWidth() > 0) {
                        prepareForImage(getWidth(), getHeight(), d.getIntrinsicWidth(), d.getIntrinsicHeight());
                    }
                }
            });
        }
    }

    public void reset() {
        if (!hasImage) {
            return;
        }
        float dw = getWidth();
        float dh = getHeight();
        android.graphics.drawable.Drawable d = getDrawable();
        if (d == null) {
            return;
        }
        prepareForImage((int) dw, (int) dh, d.getIntrinsicWidth(), d.getIntrinsicHeight());
    }

    private void fixBounds() {
        matrix.getValues(values);
        float curScale = values[Matrix.MSCALE_X];
        float transX = values[Matrix.MTRANS_X];
        float transY = values[Matrix.MTRANS_Y];
        float drawW = values[Matrix.MSCALE_X] * 0 + (getDrawable() == null ? 0 : 0);
        android.graphics.drawable.Drawable d = getDrawable();
        if (d == null) {
            return;
        }
        float w = d.getIntrinsicWidth() * curScale;
        float h = d.getIntrinsicHeight() * curScale;
        float viewW = getWidth();
        float viewH = getHeight();
        float dx = 0, dy = 0;
        if (w <= viewW) {
            dx = (viewW - w) / 2f - transX;
        } else {
            if (transX + w < viewW) {
                dx = viewW - (transX + w);
            } else if (transX > 0) {
                dx = -transX;
            }
        }
        if (h <= viewH) {
            dy = (viewH - h) / 2f - transY;
        } else {
            if (transY + h < viewH) {
                dy = viewH - (transY + h);
            } else if (transY > 0) {
                dy = -transY;
            }
        }
        if (dx != 0 || dy != 0) {
            matrix.postTranslate(dx, dy);
        }
        if (drawW < 0) {
            // no-op
        }
    }

    public boolean isZoomed() {
        return scale > 1.05f;
    }
}
