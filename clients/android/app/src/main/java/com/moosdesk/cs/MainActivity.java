package com.moosdesk.cs;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.content.res.Configuration;
import android.graphics.Color;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.view.WindowManager;
import android.view.animation.DecelerateInterpolator;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;

import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;

/**
 * 唯一 Activity：原生页面栈 + 转场 + 全局 Overlay（底部 Sheet / Toast / 全屏图片）。
 * 无 WebView；启动后根据本地会话进入登录页或直接拉取 /api/bootstrap 进入工作台。
 */
public class MainActivity extends Activity {
    public static final String VERSION_NAME = "1.0.0";
    public static final int VERSION_CODE = 1;
    public static final String EXTRA_CONVERSATION_ID = "conversation_id";
    /** 应用是否处于前台（onResume/onPause 维护）；PushService 前台抑制用。 */
    public static volatile boolean isForeground = false;

    public static final int REQ_NOTIF = 1001;
    public static final int REQ_CAMERA = 1002;
    public static final int REQ_PICK_IMAGE = 1003;
    public static final int REQ_PICK_FILE = 1004;
    public static final int REQ_PHOTO = 1005;

    private static MainActivity instance;

    /** SSE 实时连接状态（供会话列表/详情显示提示）。 */
    public static volatile boolean realtimeConnected = false;

    private final Runnable stateListener = new Runnable() {
        @Override
        public void run() {
            Screen cur = current();
            if (cur != null) {
                cur.onStateChanged();
            }
        }
    };

    private FrameLayout rootFrame;
    private FrameLayout contentHost;
    private FrameLayout overlayHost;
    private final List<Screen> stack = new ArrayList<Screen>();
    private final Handler main = new Handler(Looper.getMainLooper());
    private String pendingConversationId = "";
    private boolean booting = false;
    private boolean loggedOut = false;
    private String pendingServerPrefill = null;
    private boolean pendingExpandServer = false;

    public static MainActivity get() {
        return instance;
    }

    /** 全局 Overlay 容器（Sheet/Toast/图片查看器挂载点）。 */
    public static FrameLayout overlay() {
        return instance == null ? null : instance.overlayHost;
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        instance = this;
        Api.init(this);
        Notifications.ensureChannels(this);
        applyWindow();
        buildRoot();
        setContentView(rootFrame);
        AppState.addListener(stateListener);
        handleIntent(getIntent());
        if (Api.hasSession()) {
            boot();
        } else {
            showLogin(null);
        }
    }

    private void applyWindow() {
        Window w = getWindow();
        w.setStatusBarColor(Ui.PAPER);
        w.setNavigationBarColor(Ui.PAPER);
        w.addFlags(WindowManager.LayoutParams.FLAG_DRAWS_SYSTEM_BAR_BACKGROUNDS);
        int flags = w.getDecorView().getSystemUiVisibility();
        flags |= View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR;
        if (Build.VERSION.SDK_INT >= 26) {
            flags |= View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
        }
        w.getDecorView().setSystemUiVisibility(flags);
        w.setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE | WindowManager.LayoutParams.SOFT_INPUT_STATE_UNSPECIFIED);
    }

    private void buildRoot() {
        rootFrame = new FrameLayout(this);
        rootFrame.setBackgroundColor(Ui.PAPER);
        rootFrame.setLayoutParams(new ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        contentHost = new FrameLayout(this);
        contentHost.setLayoutParams(new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        overlayHost = new FrameLayout(this);
        overlayHost.setLayoutParams(new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        overlayHost.setClickable(false);
        rootFrame.addView(contentHost);
        rootFrame.addView(overlayHost);
    }

    // ------------------------------------------------------------------ 页面栈与转场

    public Screen current() {
        return stack.isEmpty() ? null : stack.get(stack.size() - 1);
    }

    public int stackSize() {
        return stack.size();
    }

    public boolean isHomeTop() {
        Screen cur = current();
        return cur instanceof HomeScreen;
    }

    private void commitRoot(Screen s) {
        contentHost.removeAllViews();
        for (Screen old : stack) {
            old.onHide();
            old.onDestroy();
        }
        stack.clear();
        stack.add(s);
        View v = s.root();
        contentHost.addView(v, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        v.setAlpha(0f);
        v.animate().alpha(1f).setDuration(180).start();
        s.onShow();
    }

    /** 根页面替换（登录 ⇄ 工作台），无返回栈。 */
    public void replaceRoot(Screen s) {
        dismissOverlays();
        commitRoot(s);
    }

    /** 入栈（滑动进入）。 */
    public void push(Screen s) {
        Screen old = current();
        View v = s.root();
        if (old != null) {
            old.onHide();
            final View ov = old.root();
            float w = ov.getWidth() > 0 ? ov.getWidth() : Ui.screenWidth(this);
            ov.animate().translationX(-w * 0.26f).alpha(0.72f).setDuration(240).setInterpolator(new DecelerateInterpolator()).start();
        }
        stack.add(s);
        contentHost.addView(v, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        float w = contentHost.getWidth() > 0 ? contentHost.getWidth() : Ui.screenWidth(this);
        if (w <= 0) {
            w = 1080;
        }
        v.setTranslationX(w);
        v.animate().translationX(0f).setDuration(260).setInterpolator(new DecelerateInterpolator()).start();
        s.onShow();
    }

    /** 出栈（返回）。 */
    public void pop() {
        if (stack.size() <= 1) {
            return;
        }
        final Screen top = stack.remove(stack.size() - 1);
        top.onHide();
        top.onDestroy();
        final View v = top.root();
        top.onHide();
        float w = contentHost.getWidth() > 0 ? contentHost.getWidth() : 1080;
        v.animate().translationX(w).setDuration(200).setInterpolator(new DecelerateInterpolator()).withEndAction(new Runnable() {
            @Override
            public void run() {
                contentHost.removeView(v);
            }
        }).start();
        Screen now = current();
        if (now != null) {
            View nv = now.root();
            nv.setVisibility(View.VISIBLE);
            nv.animate().translationX(0f).alpha(1f).setDuration(230).setInterpolator(new DecelerateInterpolator()).start();
            now.onShow();
        }
    }

    /** Tab 切换：替换当前根页面（仅 HomeScreen 内部使用效果等价）。 */
    public void replace(Screen s) {
        Screen old = current();
        if (old != null) {
            old.onHide();
            old.onDestroy();
        }
        stack.clear();
        stack.add(s);
        contentHost.removeAllViews();
        View v = s.root();
        contentHost.addView(v, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        v.setAlpha(0f);
        v.animate().alpha(1f).setDuration(140).start();
        s.onShow();
    }

    /** 用新页面替换栈顶（保留返回栈），用于「新建成功 → 进入详情」。 */
    public void replaceTop(Screen s) {
        if (stack.isEmpty()) {
            replace(s);
            return;
        }
        Screen top = stack.remove(stack.size() - 1);
        top.onHide();
        top.onDestroy();
        contentHost.removeView(top.root());
        push(s);
    }

    public void popToRoot() {
        while (stack.size() > 1) {
            Screen top = stack.remove(stack.size() - 1);
            top.onHide();
            top.onDestroy();
        }
        contentHost.removeAllViews();
        Screen now = current();
        if (now != null) {
            View v = now.root();
            contentHost.addView(v, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
            v.setTranslationX(0f);
            v.setAlpha(1f);
            now.onShow();
        }
    }

    public void dismissOverlays() {
        ImageViewer.dismissTop();
        Sheet.dismissAll();
        Ui.hideKeyboard(this);
    }

    // ------------------------------------------------------------------ 登录 / 启动

    public void showLogin(String notice) {
        showLogin(notice, null, false);
    }

    public void showLogin(String notice, String serverPrefill, boolean expandServer) {
        pendingServerPrefill = serverPrefill;
        pendingExpandServer = expandServer;
        loggedOut = true;
        replaceRoot(new LoginScreen(this, notice));
    }

    /** 自动登录：拉取 /api/bootstrap；失败进入原生错误页（重试/改服务器地址）。 */
    public void boot() {
        if (booting) {
            return;
        }
        if (!Api.hasSession()) {
            showLogin(null);
            return;
        }
        booting = true;
        loggedOut = false;
        replaceRoot(new BootScreen(this));
        Api.get("/api/bootstrap", new Api.Cb() {
            @Override
            public void ok(JSONObject json) {
                booting = false;
                AppState.set(json);
                if (current() instanceof BootScreen) {
                    enterHome();
                }
            }

            @Override
            public void fail(Api.ApiError e) {
                booting = false;
                if (e.status == 401) {
                    return; // sessionExpired 已处理
                }
                if (current() instanceof BootScreen) {
                    ((BootScreen) current()).showError(e.getMessage() == null ? "无法连接服务器" : e.getMessage());
                }
            }
        });
    }

    public void enterHome() {
        loggedOut = false;
        PushManager.setForeground(this, isForeground);
        PushManager.sync(this);
        startRealtime();
        replaceRoot(new HomeScreen(this));
        final String pending = pendingConversationId;
        pendingConversationId = "";
        if (pending != null && !pending.isEmpty()) {
            main.postDelayed(new Runnable() {
                @Override
                public void run() {
                    openConversation(pending);
                }
            }, 120);
        }
    }

    public String pendingServerPrefill() {
        return pendingServerPrefill;
    }

    public boolean pendingExpandServer() {
        return pendingExpandServer;
    }

    public void clearPendingServerPrefill() {
        pendingServerPrefill = null;
        pendingExpandServer = false;
    }

    public boolean isLoggedOut() {
        return loggedOut;
    }

    /** 任意 API 401：清会话、停推送、回登录页（原生替代旧 Web 壳的会话失效处理）。 */
    public static void sessionExpired(final String message) {
        final MainActivity a = instance;
        if (a == null || a.isFinishing()) {
            return;
        }
        a.main.post(new Runnable() {
            @Override
            public void run() {
                if (a.loggedOut) {
                    return;
                }
                a.handleSessionExpired(message);
            }
        });
    }

    private void handleSessionExpired(String message) {
        if (loggedOut) {
            return;
        }
        loggedOut = true;
        booting = false;
        Api.clearSession();
        AppState.clear();
        Realtime.stop();
        PushManager.unregister(this, null);
        dismissOverlays();
        Ui.toast(this, message == null || message.isEmpty() ? "登录已过期，请重新登录" : message, true);
        showLogin("登录已过期，请重新登录");
    }

    /** 退出登录（设置页调用）：服务端注销会话、停推送并注销设备、清状态回登录页。 */
    public void logout() {
        loggedOut = true;
        Realtime.stop();
        PushManager.unregister(this, null);
        dismissOverlays();
        Api.post("/api/auth/logout", new JSONObject(), new Api.Cb() {
            @Override
            public void ok(JSONObject json) {
                finishLogout();
            }

            @Override
            public void fail(Api.ApiError e) {
                finishLogout();
            }
        });
    }

    private void finishLogout() {
        Api.clearSession();
        AppState.clear();
        ImageLoader.clearMemory();
        showLogin(null);
    }

    /**
     * 设置页「修改服务器地址」：校验并保存新地址，停掉旧服务器的实时与推送连接、清会话与状态，
     * 回到登录页并预填新地址（需重新登录）。
     */
    public void changeServer(String rawUrl) {
        String n = ServerConfig.save(this, rawUrl);
        if (n == null) {
            return;
        }
        loggedOut = true;
        booting = false;
        Realtime.stop();
        PushManager.unregister(this, null);
        Api.clearSession();
        AppState.clear();
        ImageLoader.clearMemory();
        Api.setServer(n);
        dismissOverlays();
        showLogin("服务器地址已更新，请重新登录", n, false);
    }

    /** 供设置页判断当前是否已有登录会话。 */
    public boolean hasSession() {
        return Api.hasSession();
    }

    /** 通知点击/深链：打开指定会话。 */
    public void openConversation(String id) {
        if (id == null || id.trim().isEmpty()) {
            return;
        }
        if (!AppState.hasBoot()) {
            pendingConversationId = id;
            return;
        }
        if (stack.isEmpty()) {
            return;
        }
        if (current() instanceof ConversationScreen) {
            String cur = ((ConversationScreen) current()).conversationId();
            if (id.equals(cur)) {
                return;
            }
        }
        push(new ConversationScreen(this, id));
    }

    private void handleIntent(Intent intent) {
        if (intent == null) {
            return;
        }
        String cid = intent.getStringExtra(EXTRA_CONVERSATION_ID);
        if (cid != null && !cid.trim().isEmpty()) {
            pendingConversationId = cid.trim();
            intent.removeExtra(EXTRA_CONVERSATION_ID);
            if (AppState.hasBoot() && !stack.isEmpty()) {
                final String id = pendingConversationId;
                pendingConversationId = "";
                main.post(new Runnable() {
                    @Override
                    public void run() {
                        if (!(current() instanceof HomeScreen)) {
                            dismissOverlays();
                            popToRoot();
                        }
                        openConversation(id);
                    }
                });
            }
        }
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleIntent(intent);
    }

    /** 启动前台 SSE 实时通道（仅登录后、仅前台）。 */
    public void startRealtime() {
        if (!AppState.hasBoot() || loggedOut) {
            return;
        }
        Realtime.start(new Realtime.Listener() {
            @Override
            public void onEvent(String event, JSONObject data) {
                AppState.applyRealtimeEvent(event, data);
            }

            @Override
            public void onStatus(boolean connected) {
                realtimeConnected = connected;
                stateListener.run();
            }
        });
    }

    // ------------------------------------------------------------------ 生命周期

    @Override
    protected void onResume() {
        super.onResume();
        isForeground = true;
        if (AppState.hasBoot()) {
            PushManager.setForeground(this, true);
            startRealtime();
        }
        Screen cur = current();
        if (cur != null) {
            cur.onResumeScreen();
        }
    }

    @Override
    protected void onPause() {
        isForeground = false;
        PushManager.setForeground(this, false);
        Realtime.stop();
        realtimeConnected = false;
        Screen cur = current();
        if (cur != null) {
            cur.onHide();
        }
        super.onPause();
    }

    @Override
    protected void onDestroy() {
        AppState.removeListener(stateListener);
        Realtime.stop();
        if (instance == this) {
            instance = null;
        }
        for (Screen s : stack) {
            s.onDestroy();
        }
        super.onDestroy();
    }

    @Override
    public void onConfigurationChanged(Configuration newConfig) {
        super.onConfigurationChanged(newConfig);
    }

    @Override
    public void onBackPressed() {
        if (ImageViewer.dismissTop()) {
            return;
        }
        if (Sheet.hasOpen()) {
            Sheet.dismissTop();
            return;
        }
        Ui.hideKeyboard(this);
        Screen cur = current();
        if (cur != null && cur.onBack()) {
            return;
        }
        if (stack.size() > 1) {
            pop();
            return;
        }
        if (isHomeTop()) {
            moveTaskToBack(true);
        } else {
            super.onBackPressed();
        }
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        for (int i = stack.size() - 1; i >= 0; i--) {
            stack.get(i).onPermissionResult(requestCode, permissions, grantResults);
        }
        if (requestCode == REQ_NOTIF) {
            PushManager.sync(this);
            Screen cur = current();
            if (cur != null) {
                cur.onStateChanged();
            }
        }
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (stack.isEmpty()) {
            return;
        }
        current().onActivityResult(requestCode, resultCode, data);
    }

    /** 进入工作台后请求通知权限（Android 13+，仅首次）。 */
    public void maybeAskNotificationPermission() {
        if (Build.VERSION.SDK_INT >= 33 && !Notifications.canPost(this) && "default".equals(Notifications.permissionState(this))) {
            Notifications.markAsked(this);
            requestPermissions(new String[]{Notifications.PERMISSION_POST_NOTIFICATIONS}, REQ_NOTIF);
        }
    }

    public boolean ensureCameraPermission() {
        if (checkSelfPermission(android.Manifest.permission.CAMERA) == android.content.pm.PackageManager.PERMISSION_GRANTED) {
            return true;
        }
        requestPermissions(new String[]{android.Manifest.permission.CAMERA}, REQ_CAMERA);
        return false;
    }

    /** 最近一次拍照的输出文件（launchCamera 设置，onActivityResult 读取）。 */
    public java.io.File lastCameraFile;

    /** 启动系统相机拍照到 incoming 目录，返回输出 Uri；不可用时返回 null。 */
    public android.net.Uri launchCamera(int requestCode) {
        try {
            String name = "shot_" + System.currentTimeMillis() + ".jpg";
            android.net.Uri uri = LocalFileProvider.uriForIncoming(name);
            java.io.File f = new java.io.File(LocalFileProvider.incomingDir(this), name);
            lastCameraFile = f;
            Intent i = new Intent(android.provider.MediaStore.ACTION_IMAGE_CAPTURE);
            i.putExtra(android.provider.MediaStore.EXTRA_OUTPUT, uri);
            i.addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION | Intent.FLAG_GRANT_READ_URI_PERMISSION);
            if (i.resolveActivity(getPackageManager()) == null) {
                Ui.toast(this, "没有可用的相机应用", true);
                f.delete();
                return null;
            }
            startActivityForResult(i, requestCode);
            return uri;
        } catch (Exception e) {
            Ui.toast(this, "无法启动相机：" + e.getClass().getSimpleName(), true);
            return null;
        }
    }

    public static Context appContext() {
        return instance == null ? null : instance.getApplicationContext();
    }

    /** 展示一个轻量的启动加载占位（Boot 失败重试用）。 */
    static View simpleMessage(Context c, String title, String desc, String actionLabel, View.OnClickListener action) {
        LinearLayout box = Ui.column(c);
        box.setGravity(Gravity.CENTER);
        box.setPadding(Ui.dp(c, 24), Ui.dp(c, 24), Ui.dp(c, 24), Ui.dp(c, 24));
        View icon = Ui.icon(c, R.drawable.ic_server, Ui.INK3, 40);
        box.addView(icon, new LinearLayout.LayoutParams(Ui.dp(c, 40), Ui.dp(c, 40)));
        TextView t = Ui.title(c, title);
        t.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams tlp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        tlp.topMargin = Ui.dp(c, 16);
        box.addView(t, tlp);
        TextView d = Ui.body(c, desc);
        d.setGravity(Gravity.CENTER);
        d.setTextColor(Ui.INK3);
        LinearLayout.LayoutParams dlp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        dlp.topMargin = Ui.dp(c, 8);
        box.addView(d, dlp);
        if (actionLabel != null && action != null) {
            TextView b = Ui.button(c, actionLabel, Ui.BTN_PRIMARY, 46);
            LinearLayout.LayoutParams blp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, Ui.dp(c, 46));
            blp.topMargin = Ui.dp(c, 22);
            box.addView(b, blp);
            b.setOnClickListener(action);
        }
        return box;
    }

    /** 启动加载页。 */
    private static final class BootScreen extends Screen {
        private LinearLayout errorBox;
        private LinearLayout loadBox;

        BootScreen(MainActivity m) {
            super(m);
        }

        @Override
        protected View build() {
            FrameLayout root = new FrameLayout(c);
            root.setBackgroundColor(Ui.PAPER);

            loadBox = new LinearLayout(c);
            loadBox.setOrientation(LinearLayout.VERTICAL);
            loadBox.setGravity(Gravity.CENTER);
            loadBox.setLayoutParams(new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
            loadBox.setPadding(Ui.dp(c, 32), 0, Ui.dp(c, 32), Ui.dp(c, 48));

            LinearLayout brand = new LinearLayout(c);
            brand.setOrientation(LinearLayout.HORIZONTAL);
            brand.setGravity(Gravity.CENTER);
            TextView w1 = Ui.text(c, "moss", 40, Ui.INK, Ui.SERIF_BOLD);
            w1.setLetterSpacing(-0.02f);
            TextView dot = Ui.text(c, ".", 40, Ui.CORAL, Ui.SERIF_BOLD);
            TextView desk = Ui.text(c, "DESK", 12, Ui.INK3, Ui.MONO_BOLD);
            desk.setLetterSpacing(0.32f);
            LinearLayout.LayoutParams dlp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
            dlp.leftMargin = Ui.dp(c, 8);
            dlp.topMargin = Ui.dp(c, 14);
            brand.addView(w1);
            brand.addView(dot);
            brand.addView(desk, dlp);
            loadBox.addView(brand);

            ProgressBar pb = new ProgressBar(c);
            pb.setIndeterminate(true);
            pb.setIndeterminateTintList(android.content.res.ColorStateList.valueOf(Ui.FOREST));
            LinearLayout.LayoutParams plp = new LinearLayout.LayoutParams(Ui.dp(c, 28), Ui.dp(c, 28));
            plp.topMargin = Ui.dp(c, 30);
            loadBox.addView(pb, plp);

            TextView tip = Ui.body(c, "正在进入工作台…");
            tip.setTextColor(Ui.INK3);
            tip.setGravity(Gravity.CENTER);
            LinearLayout.LayoutParams tlp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
            tlp.topMargin = Ui.dp(c, 14);
            loadBox.addView(tip, tlp);

            root.addView(loadBox);

            errorBox = new LinearLayout(c);
            errorBox.setOrientation(LinearLayout.VERTICAL);
            errorBox.setGravity(Gravity.CENTER);
            errorBox.setLayoutParams(new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
            errorBox.setPadding(Ui.dp(c, 28), Ui.dp(c, 24), Ui.dp(c, 28), Ui.dp(c, 48));
            errorBox.setVisibility(View.GONE);
            root.addView(errorBox);
            return root;
        }

        void showError(String message) {
            loadBox.setVisibility(View.GONE);
            errorBox.setVisibility(View.VISIBLE);
            errorBox.removeAllViews();
            errorBox.addView(Ui.icon(c, R.drawable.ic_warning, Ui.CORAL, 40), new LinearLayout.LayoutParams(Ui.dp(c, 40), Ui.dp(c, 40)));
            TextView t = Ui.title(c, "无法连接到工作区");
            t.setGravity(Gravity.CENTER);
            LinearLayout.LayoutParams tlp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
            tlp.topMargin = Ui.dp(c, 14);
            errorBox.addView(t, tlp);
            TextView d = Ui.body(c, message + "\n服务器：" + Api.serverLabel());
            d.setTextColor(Ui.INK3);
            d.setGravity(Gravity.CENTER);
            LinearLayout.LayoutParams dlp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
            dlp.topMargin = Ui.dp(c, 8);
            errorBox.addView(d, dlp);
            TextView retry = Ui.button(c, "重试", Ui.BTN_PRIMARY, 48);
            LinearLayout.LayoutParams rlp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, Ui.dp(c, 48));
            rlp.topMargin = Ui.dp(c, 24);
            errorBox.addView(retry, rlp);
            retry.setOnClickListener(new View.OnClickListener() {
                @Override
                public void onClick(View v) {
                    m.boot();
                }
            });
            TextView server = Ui.button(c, "修改服务器地址", Ui.BTN_OUTLINE, 46);
            LinearLayout.LayoutParams slp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, Ui.dp(c, 46));
            slp.topMargin = Ui.dp(c, 10);
            errorBox.addView(server, slp);
            server.setOnClickListener(new View.OnClickListener() {
                @Override
                public void onClick(View v) {
                    Api.clearSession();
                    m.showLogin(null, Api.server(), true);
                }
            });
            TextView logout = Ui.button(c, "退出登录", Ui.BTN_GHOST, 44);
            LinearLayout.LayoutParams llp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, Ui.dp(c, 44));
            llp.topMargin = Ui.dp(c, 4);
            errorBox.addView(logout, llp);
            logout.setOnClickListener(new View.OnClickListener() {
                @Override
                public void onClick(View v) {
                    Api.clearSession();
                    m.showLogin(null);
                }
            });
        }
    }
}
