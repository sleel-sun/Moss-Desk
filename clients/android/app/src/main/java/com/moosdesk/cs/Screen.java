package com.moosdesk.cs;

import android.content.Context;
import android.content.Intent;
import android.view.View;

/**
 * 原生页面基类：懒构建视图、生命周期回调（onShow/onHide/onBack/onStateChanged）、
 * 以及从 Activity 转发来的权限/结果回调。MainActivity 负责页面栈与转场动画。
 */
public abstract class Screen {
    protected final MainActivity m;
    protected final Context c;
    private View rootView;

    public Screen(MainActivity m) {
        this.m = m;
        this.c = m;
    }

    public final View root() {
        if (rootView == null) {
            rootView = build();
        }
        return rootView;
    }

    public final View rootOrNull() {
        return rootView;
    }

    protected abstract View build();

    /** 页面入栈/回到前台。 */
    public void onShow() {
    }

    /** 页面被覆盖或出栈。 */
    public void onHide() {
    }

    /** 返回键：处理返回 true；否则交回页面栈。 */
    public boolean onBack() {
        return false;
    }

    /** AppState 数据变化（仅栈顶页面收到）。 */
    public void onStateChanged() {
    }

    /** Activity onResume 转发（权限弹窗关闭后回到页面等）。 */
    public void onResumeScreen() {
    }

    public void onActivityResult(int requestCode, int resultCode, Intent data) {
    }

    public void onPermissionResult(int requestCode, String[] permissions, int[] grantResults) {
    }

    public void onDestroy() {
    }
}
