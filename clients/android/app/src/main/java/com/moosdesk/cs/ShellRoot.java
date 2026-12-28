package com.moosdesk.cs;

import android.content.Context;
import android.util.AttributeSet;
import android.view.HapticFeedbackConstants;
import android.view.MotionEvent;
import android.view.ViewConfiguration;
import android.widget.FrameLayout;

/**
 * 根布局：在顶部左侧区域长按 600ms 触发「打开设置」。
 * 不拦截事件，只做监听；长按触发后吞掉抬手事件避免误触 WebView 里的按钮。
 */
public class ShellRoot extends FrameLayout {
    public interface OnTitleLongPressListener {
        void onTitleLongPress();
    }

    private OnTitleLongPressListener listener;
    private int zoneHeight;
    private int zoneWidth;
    private int slop;
    private float downX;
    private float downY;
    private boolean tracking;
    private boolean longPressed;

    private final Runnable longPressRunnable = new Runnable() {
        @Override
        public void run() {
            if (tracking && !longPressed && listener != null) {
                tracking = false;
                longPressed = true;
                performHapticFeedback(HapticFeedbackConstants.LONG_PRESS);
                listener.onTitleLongPress();
            }
        }
    };

    public ShellRoot(Context context) {
        super(context);
        init(context);
    }

    public ShellRoot(Context context, AttributeSet attrs) {
        super(context, attrs);
        init(context);
    }

    public ShellRoot(Context context, AttributeSet attrs, int defStyleAttr) {
        super(context, attrs, defStyleAttr);
        init(context);
    }

    private void init(Context context) {
        slop = ViewConfiguration.get(context).getScaledTouchSlop();
        zoneHeight = Math.round(66 * context.getResources().getDisplayMetrics().density);
        zoneWidth = (int) (context.getResources().getDisplayMetrics().widthPixels * 0.7f);
    }

    public void setOnTitleLongPressListener(OnTitleLongPressListener l) {
        listener = l;
    }

    public void setTitleZoneHeightPx(int px) {
        zoneHeight = px;
    }

    @Override
    public boolean dispatchTouchEvent(MotionEvent ev) {
        int action = ev.getActionMasked();
        if (action == MotionEvent.ACTION_DOWN) {
            longPressed = false;
            tracking = listener != null && ev.getY() < zoneHeight && ev.getX() < zoneWidth;
            if (tracking) {
                downX = ev.getX();
                downY = ev.getY();
                removeCallbacks(longPressRunnable);
                postDelayed(longPressRunnable, 600L);
            }
        } else if (action == MotionEvent.ACTION_MOVE) {
            if (tracking && (Math.abs(ev.getX() - downX) > slop || Math.abs(ev.getY() - downY) > slop)) {
                tracking = false;
                removeCallbacks(longPressRunnable);
            }
        } else if (action == MotionEvent.ACTION_POINTER_DOWN) {
            tracking = false;
            removeCallbacks(longPressRunnable);
        } else if (action == MotionEvent.ACTION_UP || action == MotionEvent.ACTION_CANCEL) {
            removeCallbacks(longPressRunnable);
            tracking = false;
            if (longPressed) {
                longPressed = false;
                return true;
            }
        }
        return super.dispatchTouchEvent(ev);
    }
}
