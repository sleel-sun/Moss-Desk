package com.moosdesk.cs;

import android.content.Context;
import android.view.View;

/** 底部 Tab 页面基类：懒构建 root，回到前台时 onShow 刷新。 */
public abstract class Tab {
    protected final HomeScreen home;
    protected final MainActivity m;
    protected final Context c;
    private View rootView;

    protected Tab(HomeScreen home) {
        this.home = home;
        this.m = home.m;
        this.c = home.c;
    }

    public final View root() {
        if (rootView == null) {
            rootView = build();
        }
        return rootView;
    }

    /** 确保 build() 已执行；tab 的回调可能在 root() 首次调用前到达。 */
    protected final void ensureBuilt() {
        root();
    }

    protected abstract View build();

    /** 页面显示/回到前台（幂等、轻量）。 */
    public void onShow() {
    }

    public void onHide() {
    }

    /** 全局状态（会话/联系人等）变化时回调。 */
    public void onStateChanged() {
    }
}
