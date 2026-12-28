package com.moosdesk.cs;

import android.Manifest;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.BroadcastReceiver;
import android.content.ClipData;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;
import android.content.res.ColorStateList;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.SystemClock;
import android.provider.MediaStore;
import android.provider.Settings;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.view.WindowInsets;
import android.view.WindowManager;
import android.webkit.CookieManager;
import android.webkit.DownloadListener;
import android.webkit.PermissionRequest;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.ProgressBar;
import android.widget.Toast;

import org.json.JSONObject;

import java.io.File;
import java.util.ArrayList;
import java.util.List;

/**
 * Moss Desk 客服 — Android 壳。
 *
 * 以 WebView 承载客服工作台，并补齐 Web 端缺少的移动端能力：
 *  - 下载（http 附件 / APK 走 DownloadManager；blob: 导出走 JS 注入 + 分块 base64 落盘）
 *  - APK 下载完成后自动调起系统安装器（含「安装未知应用」授权引导）
 *  - 文件选择（相册 / 拍照 / 任意文件，支持多选）
 *  - 页面内通知权限（Notification 垫片 → 原生通知）与 WebRTC 摄像头/麦克风授权
 *  - 全屏视频、错误页重试、服务器地址设置
 *  - 边缘悬浮齿轮 + 长按顶部左侧 0.6s + 菜单键 三种设置入口
 */
public class MainActivity extends Activity implements ShellRoot.OnTitleLongPressListener {
    public static final String VERSION_NAME = "1.0.0";
    public static final int VERSION_CODE = 1;
    /** 通知/冷启动 Intent：要打开的会话 id（推送通知点击）；页面就绪后转交 JS。 */
    public static final String EXTRA_CONVERSATION_ID = "conversation_id";
    /** 应用是否处于前台（onResume/onPause 维护）；PushService 前台抑制用。 */
    public static volatile boolean isForeground;

    private static final String TAG = "MossDesk";
    private static final String STATE_KEY = "moss_url";
    private static final String PREF_SHELL = "moss_desk_shell";
    private static final String PREF_HINT_SHOWN = "settings_hint_shown";

    private static final int REQ_SETTINGS = 10;
    private static final int REQ_FILE_CHOOSER = 11;
    private static final int REQ_PERM_CHOOSER = 12;
    private static final int REQ_PERM_WEBRTC = 13;
    private static final int REQ_PERM_NOTIF = 14;

    private static final long TITLE_ZONE_DP = 66;
    private static final long HANDLE_TOP_DP = 70;

    private FrameLayout root;
    private ShellRoot shellRoot;
    private WebView webView;
    private ImageView handle;
    private ProgressBar progress;
    /* package */ DownloadHelper downloadHelper;

    private String currentUrl = "";
    private String pageOrigin;
    private boolean pageError;
    private boolean pageReady;
    private String pendingConversationId;
    private boolean settingsLaunched;
    private boolean firstRunLaunch;
    private boolean fullscreen;
    private View fullscreenView;
    private WebChromeClient.CustomViewCallback fullscreenCallback;
    private long lastBackPress;

    private ValueCallback<Uri[]> filePathCallback;
    private Uri cameraUri;
    private String cameraName;

    private PermissionRequest pendingWebRtcRequest;
    private boolean pendingWebRtcVideo;
    private boolean pendingWebRtcAudio;

    private BroadcastReceiver downloadReceiver;

    // ------------------------------------------------------------------ lifecycle

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        currentUrl = ServerConfig.load(this);
        Notifications.ensureChannels(this);
        setupWindow();
        buildUi();
        downloadHelper = new DownloadHelper(this);
        setupWebView();
        registerDownloadReceiver();
        loadPage(currentUrl);
        handleConversationIntent(getIntent());
        maybeShowSettingsHint();
        if (ServerConfig.isFirstRun(this)) {
            root.postDelayed(new Runnable() {
                @Override
                public void run() {
                    openSettings(true);
                }
            }, 450L);
        }
    }

    @Override
    protected void onResume() {
        super.onResume();
        isForeground = true;
        if (webView != null) {
            webView.onResume();
        }
        if (downloadHelper != null) {
            downloadHelper.retryPendingInstall();
        }
    }

    @Override
    protected void onPause() {
        isForeground = false;
        if (webView != null) {
            webView.onPause();
        }
        super.onPause();
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleConversationIntent(intent);
    }

    @Override
    protected void onDestroy() {
        isForeground = false;
        pageReady = false;
        if (downloadReceiver != null) {
            try {
                unregisterReceiver(downloadReceiver);
            } catch (Exception ignored) {
            }
            downloadReceiver = null;
        }
        if (downloadHelper != null) {
            downloadHelper.shutdown();
        }
        if (shellRoot != null && webView != null) {
            shellRoot.removeView(webView);
        }
        if (webView != null) {
            webView.destroy();
            webView = null;
        }
        super.onDestroy();
    }

    @Override
    protected void onSaveInstanceState(Bundle outState) {
        super.onSaveInstanceState(outState);
        if (webView != null && webView.getUrl() != null && webView.getUrl().startsWith("http")) {
            outState.putString(STATE_KEY, webView.getUrl());
        }
    }

    // ------------------------------------------------------------------ window / ui

    private void setupWindow() {
        Window window = getWindow();
        window.addFlags(WindowManager.LayoutParams.FLAG_DRAWS_SYSTEM_BAR_BACKGROUNDS);
        int bg = getColor(R.color.bg);
        if (Build.VERSION.SDK_INT >= 30) {
            window.setDecorFitsSystemWindows(false);
            window.setStatusBarColor(Color.TRANSPARENT);
            window.setNavigationBarColor(bg);
        } else {
            window.setStatusBarColor(bg);
            window.setNavigationBarColor(bg);
        }
    }

    private void buildUi() {
        root = new FrameLayout(this);
        root.setBackgroundColor(getColor(R.color.bg));

        shellRoot = new ShellRoot(this);
        shellRoot.setOnTitleLongPressListener(this);
        shellRoot.setTitleZoneHeightPx(dp(TITLE_ZONE_DP));
        shellRoot.setBackgroundColor(getColor(R.color.bg));

        webView = new WebView(this);
        webView.setBackgroundColor(getColor(R.color.bg));
        webView.setVerticalScrollBarEnabled(true);
        webView.setHorizontalScrollBarEnabled(false);
        webView.setOverScrollMode(View.OVER_SCROLL_IF_CONTENT_SCROLLS);
        shellRoot.addView(webView, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        root.addView(shellRoot, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        progress = new ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal);
        progress.setMax(100);
        progress.setProgressTintList(ColorStateList.valueOf(getColor(R.color.brand)));
        progress.setProgressBackgroundTintList(ColorStateList.valueOf(Color.TRANSPARENT));
        progress.setVisibility(View.GONE);
        FrameLayout.LayoutParams plp = new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, dp(3), Gravity.TOP);
        root.addView(progress, plp);

        handle = new ImageView(this);
        handle.setImageResource(R.drawable.ic_gear);
        handle.setColorFilter(Color.WHITE);
        handle.setScaleType(ImageView.ScaleType.CENTER);
        handle.setPadding(dp(10), dp(10), dp(10), dp(10));
        handle.setBackgroundResource(R.drawable.bg_handle);
        handle.setContentDescription("打开设置");
        handle.setElevation(dp(6));
        handle.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                openSettings(false);
            }
        });
        FrameLayout.LayoutParams hlp = new FrameLayout.LayoutParams(
                dp(44), dp(56), Gravity.TOP | Gravity.END);
        hlp.topMargin = dp(HANDLE_TOP_DP);
        root.addView(handle, hlp);

        if (Build.VERSION.SDK_INT >= 30) {
            root.setOnApplyWindowInsetsListener(new View.OnApplyWindowInsetsListener() {
                @Override
                public WindowInsets onApplyWindowInsets(View v, WindowInsets insets) {
                    if (fullscreen) {
                        v.setPadding(0, 0, 0, 0);
                        return insets;
                    }
                    android.graphics.Insets i = insets.getInsets(
                            WindowInsets.Type.systemBars()
                                    | WindowInsets.Type.displayCutout()
                                    | WindowInsets.Type.ime());
                    v.setPadding(i.left, i.top, i.right, i.bottom);
                    return insets;
                }
            });
            root.requestApplyInsets();
        }

        setContentView(root);
    }

    private void registerDownloadReceiver() {
        downloadReceiver = new BroadcastReceiver() {
            @Override
            public void onReceive(Context context, Intent intent) {
                if (intent == null) {
                    return;
                }
                long id = intent.getLongExtra(android.app.DownloadManager.EXTRA_DOWNLOAD_ID, -1L);
                if (id > 0 && downloadHelper != null) {
                    downloadHelper.onDownloadComplete(id);
                }
            }
        };
        IntentFilter filter = new IntentFilter(android.app.DownloadManager.ACTION_DOWNLOAD_COMPLETE);
        if (Build.VERSION.SDK_INT >= 33) {
            registerReceiver(downloadReceiver, filter, Context.RECEIVER_NOT_EXPORTED);
        } else {
            registerReceiver(downloadReceiver, filter);
        }
    }

    // ------------------------------------------------------------------ webview

    private void setupWebView() {
        WebSettings s = webView.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setJavaScriptCanOpenWindowsAutomatically(true);
        s.setSupportMultipleWindows(false);
        s.setAllowFileAccess(true);
        s.setAllowContentAccess(true);
        s.setLoadWithOverviewMode(true);
        s.setUseWideViewPort(true);
        s.setBuiltInZoomControls(false);
        s.setDisplayZoomControls(false);
        s.setSupportZoom(false);
        s.setTextZoom(100);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE);
        s.setUserAgentString(s.getUserAgentString() + " MossDeskAndroid/" + VERSION_NAME);

        CookieManager cookies = CookieManager.getInstance();
        cookies.setAcceptCookie(true);
        cookies.setAcceptThirdPartyCookies(webView, true);

        if ((getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0) {
            WebView.setWebContentsDebuggingEnabled(true);
        }

        webView.addJavascriptInterface(new WebBridge(this), "MossNative");

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return handleUrl(request.getUrl());
            }

            @Override
            public void onPageStarted(WebView view, String url, android.graphics.Bitmap favicon) {
                pageReady = false;
                if (url != null && (url.startsWith("http://") || url.startsWith("https://"))) {
                    pageOrigin = originOf(url);
                    pageError = false;
                }
                progress.setProgress(8);
                progress.setVisibility(View.VISIBLE);
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                progress.setVisibility(View.GONE);
                if (url == null || !(url.startsWith("http://") || url.startsWith("https://"))) {
                    return;
                }
                if (pageError) {
                    return;
                }
                view.evaluateJavascript(ShellScript.js(), null);
                pageReady = true;
                deliverPendingConversation();
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (request != null && request.isForMainFrame()) {
                    String desc = error == null ? "网络错误" : String.valueOf(error.getDescription());
                    int code = error == null ? 0 : error.getErrorCode();
                    showErrorPage("页面打不开", desc + "（错误码 " + code + "）");
                }
            }

            @Override
            public void onReceivedHttpError(WebView view, WebResourceRequest request,
                                            WebResourceResponse errorResponse) {
                if (request != null && request.isForMainFrame() && errorResponse != null
                        && errorResponse.getStatusCode() >= 400) {
                    showErrorPage("服务器返回错误",
                            "HTTP " + errorResponse.getStatusCode() + " "
                                    + String.valueOf(errorResponse.getReasonPhrase()));
                }
            }

            @Override
            public boolean onRenderProcessGone(WebView view, android.webkit.RenderProcessGoneDetail detail) {
                if (detail != null && detail.didCrash()) {
                    recreate();
                    return true;
                }
                return false;
            }
        });

        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onProgressChanged(WebView view, int newProgress) {
                if (newProgress >= 100) {
                    progress.setVisibility(View.GONE);
                } else {
                    progress.setProgress(Math.max(8, newProgress));
                    progress.setVisibility(View.VISIBLE);
                }
            }

            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback,
                                             FileChooserParams params) {
                return startFileChooser(callback, params);
            }

            @Override
            public void onPermissionRequest(final PermissionRequest request) {
                runOnUiThread(new Runnable() {
                    @Override
                    public void run() {
                        handleWebPermission(request);
                    }
                });
            }

            @Override
            public void onPermissionRequestCanceled(PermissionRequest request) {
                if (pendingWebRtcRequest == request) {
                    pendingWebRtcRequest = null;
                }
            }

            @Override
            public void onShowCustomView(View view, CustomViewCallback callback) {
                if (fullscreenView != null) {
                    callback.onCustomViewHidden();
                    return;
                }
                fullscreen = true;
                fullscreenView = view;
                fullscreenCallback = callback;
                view.setBackgroundColor(Color.BLACK);
                root.addView(view, new FrameLayout.LayoutParams(
                        ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
                shellRoot.setVisibility(View.GONE);
                handle.setVisibility(View.GONE);
                progress.setVisibility(View.GONE);
                root.setPadding(0, 0, 0, 0);
            }

            @Override
            public void onHideCustomView() {
                exitFullscreen(true);
            }
        });

        webView.setDownloadListener(new DownloadListener() {
            @Override
            public void onDownloadStart(String url, String userAgent, String contentDisposition,
                                        String mimetype, long contentLength) {
                if (url == null || url.isEmpty()) {
                    return;
                }
                if (url.startsWith("blob:") || url.startsWith("data:")) {
                    // 页面内 blob 下载（含 JS 导出 CSV）：交给注入脚本读取后走原生保存
                    String js = "window.__mossDeskSaveBlobUrl && window.__mossDeskSaveBlobUrl("
                            + JSONObject.quote(url) + ", null);";
                    webView.evaluateJavascript(js, null);
                    return;
                }
                if (downloadHelper == null) {
                    return;
                }
                String name = DownloadHelper.filenameFromDisposition(contentDisposition);
                downloadHelper.downloadUrl(url, name, mimetype);
            }
        });
    }

    private boolean handleUrl(Uri uri) {
        if (uri == null) {
            return false;
        }
        String scheme = uri.getScheme();
        String url = uri.toString();
        if ("http".equalsIgnoreCase(scheme) || "https".equalsIgnoreCase(scheme)) {
            String origin = originOf(url);
            if (pageOrigin != null && pageOrigin.equals(origin)) {
                return false;
            }
            openExternalUrl(url);
            return true;
        }
        if ("about".equalsIgnoreCase(scheme) || "data".equalsIgnoreCase(scheme)
                || "blob".equalsIgnoreCase(scheme)) {
            return false;
        }
        // mailto: / tel: / 其他外部 scheme 交给系统
        openExternalUrl(url);
        return true;
    }

    // ------------------------------------------------------------------ navigation / error

    private void loadPage(String url) {
        if (url == null || url.trim().isEmpty()) {
            url = ServerConfig.load(this);
        }
        currentUrl = url;
        pageError = false;
        pageOrigin = originOf(url);
        if (webView != null) {
            webView.loadUrl(url);
        }
    }

    private void showErrorPage(String title, String detail) {
        pageError = true;
        pageReady = false;
        pageOrigin = null;
        progress.setVisibility(View.GONE);
        String html = ErrorPage.html(title == null ? "页面打不开" : title,
                detail == null ? "" : detail, currentUrl);
        webView.loadDataWithBaseURL("about:blank", html, "text/html", "utf-8", null);
    }

    /** ErrorPage / 设置页「重试」调用。 */
    public void retryPage() {
        loadPage(currentUrl);
    }

    /** 当前配置的服务器地址。 */
    public String getServerUrl() {
        return currentUrl;
    }

    /** 供 DownloadHelper 取 WebView 的 UA（下载时带上，服务端可识别客户端）。 */
    public String getWebUserAgent() {
        if (webView == null) {
            return "Mozilla/5.0 (Linux; Android " + Build.VERSION.RELEASE + ") MossDeskAndroid/" + VERSION_NAME;
        }
        String ua = webView.getSettings().getUserAgentString();
        return ua == null ? "MossDeskAndroid/" + VERSION_NAME : ua;
    }

    /** 仅允许当前 WebView 顶层页面（同源）调用敏感桥接方法。 */
    public boolean isTrustedCaller() {
        if (webView == null || pageOrigin == null) {
            return false;
        }
        String page = webView.getUrl();
        if (page == null) {
            return false;
        }
        return pageOrigin.equals(originOf(page));
    }

    // ------------------------------------------------------------------ push: conversation deep link

    /** 通知点击（冷启动 / onNewIntent）：取出 conversation_id，页面就绪后交给 JS。 */
    private void handleConversationIntent(Intent intent) {
        if (intent == null) {
            return;
        }
        String id;
        try {
            id = intent.getStringExtra(EXTRA_CONVERSATION_ID);
        } catch (Exception e) {
            id = null;
        }
        if (id == null || id.trim().isEmpty()) {
            return;
        }
        try {
            intent.removeExtra(EXTRA_CONVERSATION_ID);
        } catch (Exception ignored) {
        }
        pendingConversationId = PushProtocol.sanitizeConversationId(id);
        deliverPendingConversation();
    }

    /**
     * 页面已加载（ShellScript 已注入）后把待打开的会话交给 Web：
     * 有 window.mossOpenConversation(id) 就调用它，否则写 window.__mossPendingConversation = id。
     */
    private void deliverPendingConversation() {
        if (pendingConversationId == null || pendingConversationId.isEmpty()) {
            return;
        }
        if (webView == null || !pageReady || pageError) {
            return;
        }
        String id = pendingConversationId;
        pendingConversationId = null;
        String js = "(function(id){try{if(typeof window.mossOpenConversation==='function')"
                + "window.mossOpenConversation(id);"
                + "else window.__mossPendingConversation=id;}catch(e){}})("
                + JSONObject.quote(id) + ");";
        try {
            webView.evaluateJavascript(js, null);
        } catch (Exception e) {
            pendingConversationId = id;
        }
    }

    // ------------------------------------------------------------------ push: JS bridge entry points

    /** JS 桥 startPush(configJson)：校验并保存配置，启动推送前台服务，必要时请求通知权限。 */
    public void startPushFromBridge(String configJson) {
        if (!isTrustedCaller()) {
            return;
        }
        if (!PushStore.applyConfig(this, configJson, pageOrigin)) {
            return;
        }
        Notifications.ensureChannels(this);
        if (Build.VERSION.SDK_INT >= 33
                && checkSelfPermission(Notifications.PERMISSION_POST_NOTIFICATIONS)
                != PackageManager.PERMISSION_GRANTED) {
            // 先启动服务（无权限时服务不弹通知、不推进游标），同时请求授权；授权后重连补发
            PushService.start(this);
            requestNotificationPermission();
            return;
        }
        PushService.start(this);
    }

    /** JS 桥 stopPush()：停止服务并清除推送配置（保留 deviceKey）。 */
    public void stopPushFromBridge() {
        if (!isTrustedCaller()) {
            return;
        }
        PushStore.clearConfig(this);
        PushService.stop(this);
    }

    /** JS 桥 pushNotify(title, body, conversationId)：页面内即时本地通知（Web 前台兜底）。 */
    public void pushNotifyFromBridge(String title, String body, String conversationId) {
        if (!isTrustedCaller()) {
            return;
        }
        try {
            Notifications.showPushMessage(this, title, body, conversationId);
        } catch (Exception ignored) {
        }
    }

    /** JS 桥 setPushUiState(active, viewingConversationId)：记录前台 Web 状态，供推送服务去重。 */
    public void setPushUiStateFromBridge(boolean active, String viewingConversationId) {
        if (!isTrustedCaller()) {
            return;
        }
        PushStore.setUiState(this, active, viewingConversationId);
    }

    // ------------------------------------------------------------------ settings entry

    /** 边缘齿轮 / 长按顶部 / JS 桥 / 菜单键调用。 */
    public void openSettings() {
        openSettings(false);
    }

    private void openSettings(boolean firstRun) {
        if (settingsLaunched) {
            return;
        }
        settingsLaunched = true;
        firstRunLaunch = firstRun;
        Intent intent = new Intent(this, SettingsActivity.class);
        intent.putExtra(SettingsActivity.EXTRA_FIRST_RUN, firstRun);
        try {
            startActivityForResult(intent, REQ_SETTINGS);
        } catch (Exception e) {
            settingsLaunched = false;
            toast("无法打开设置：" + e.getClass().getSimpleName());
        }
    }

    @Override
    public void onTitleLongPress() {
        openSettings(false);
    }

    @Override
    public boolean onKeyDown(int keyCode, KeyEvent event) {
        if (keyCode == KeyEvent.KEYCODE_MENU) {
            openSettings(false);
            return true;
        }
        return super.onKeyDown(keyCode, event);
    }

    private void maybeShowSettingsHint() {
        try {
            android.content.SharedPreferences sp = getSharedPreferences(PREF_SHELL, MODE_PRIVATE);
            if (sp.getBoolean(PREF_HINT_SHOWN, false)) {
                return;
            }
            sp.edit().putBoolean(PREF_HINT_SHOWN, true).apply();
            if (!ServerConfig.isFirstRun(this)) {
                root.postDelayed(new Runnable() {
                    @Override
                    public void run() {
                        toast("右侧齿轮或长按顶部左侧可打开设置");
                    }
                }, 1600L);
            }
        } catch (Exception ignored) {
        }
    }

    // ------------------------------------------------------------------ notifications

    /** JS 桥请求原生通知权限（API 33+ 弹系统授权框；低版本直接可用）。 */
    public void requestNotificationPermission() {
        if (Build.VERSION.SDK_INT >= 33) {
            if (checkSelfPermission(Notifications.PERMISSION_POST_NOTIFICATIONS)
                    == PackageManager.PERMISSION_GRANTED) {
                return;
            }
            Notifications.markAsked(this);
            requestPermissions(new String[]{Notifications.PERMISSION_POST_NOTIFICATIONS}, REQ_PERM_NOTIF);
        } else {
            Notifications.markAsked(this);
        }
    }

    /** 页面内 new Notification(...) 垫片落到系统通知栏；返回是否成功发出。 */
    public boolean postPageNotification(String title, String body, String tag) {
        String t = title == null ? "" : title.trim();
        if (t.isEmpty()) {
            t = "Moss Desk 客服";
        }
        String b = body == null ? "" : body;
        if (!Notifications.canPost(this)) {
            return false;
        }
        int id = 5000 + (tag == null || tag.isEmpty() ? 0 : Math.abs(tag.hashCode()) % 800);
        try {
            Notifications.showMessage(this, id, t, b, Notifications.appIntent(this, id));
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    // ------------------------------------------------------------------ file chooser / camera

    private boolean startFileChooser(final ValueCallback<Uri[]> callback, WebChromeClient.FileChooserParams params) {
        if (filePathCallback != null) {
            filePathCallback.onReceiveValue(null);
        }
        filePathCallback = callback;
        cameraUri = null;
        cameraName = null;

        String[] accept = params == null ? null : params.getAcceptTypes();
        boolean multiple = params != null && params.getMode() == WebChromeClient.FileChooserParams.MODE_OPEN_MULTIPLE;
        String mime = resolveMime(accept, params);
        boolean wantsImage = "*/*".equals(mime) || mime.startsWith("image/");

        // 声明了 CAMERA 权限：使用系统相机前先确保运行时权限（WebRTC 同样需要）
        if (wantsImage && checkSelfPermission(Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) {
            pendingChooserParams = new ChooserArgs(mime, multiple, true);
            requestPermissions(new String[]{Manifest.permission.CAMERA}, REQ_PERM_CHOOSER);
            return true;
        }
        launchChooser(new ChooserArgs(mime, multiple, wantsImage));
        return true;
    }

    private static final class ChooserArgs {
        final String mime;
        final boolean multiple;
        final boolean withCamera;

        ChooserArgs(String mime, boolean multiple, boolean withCamera) {
            this.mime = mime;
            this.multiple = multiple;
            this.withCamera = withCamera;
        }
    }

    private ChooserArgs pendingChooserParams;

    private void launchChooser(ChooserArgs args) {
        if (filePathCallback == null || args == null) {
            return;
        }
        try {
            Intent content = new Intent(Intent.ACTION_GET_CONTENT);
            content.addCategory(Intent.CATEGORY_OPENABLE);
            content.setType(args.mime);
            if (args.multiple) {
                content.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
            }
            Intent chooser = Intent.createChooser(content, "选择文件");
            if (args.withCamera && args.mime.startsWith("image/") || args.withCamera && "*/*".equals(args.mime)) {
                File dir = LocalFileProvider.incomingDir(this);
                if (!dir.exists()) {
                    dir.mkdirs();
                }
                String name = "capture_" + System.currentTimeMillis() + ".jpg";
                Uri photoUri = LocalFileProvider.uriForIncoming(name);
                cameraName = name;
                cameraUri = photoUri;

                Intent capture = new Intent(MediaStore.ACTION_IMAGE_CAPTURE);
                capture.putExtra(MediaStore.EXTRA_OUTPUT, photoUri);
                capture.setClipData(ClipData.newRawUri("capture", photoUri));
                capture.addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION
                        | Intent.FLAG_GRANT_READ_URI_PERMISSION);
                chooser.putExtra(Intent.EXTRA_INITIAL_INTENTS, new Intent[]{capture});
            }
            startActivityForResult(chooser, REQ_FILE_CHOOSER);
        } catch (ActivityNotFoundException e) {
            resolveFileChooser(null);
            toast("没有可用的文件选择器");
        } catch (Exception e) {
            resolveFileChooser(null);
            toast("无法打开文件选择器：" + e.getClass().getSimpleName());
        }
    }

    private static String resolveMime(String[] acceptTypes, WebChromeClient.FileChooserParams params) {
        List<String> types = new ArrayList<>();
        if (acceptTypes != null) {
            for (String a : acceptTypes) {
                if (a == null) {
                    continue;
                }
                for (String part : a.trim().toLowerCase().split(",")) {
                    String p = part.trim();
                    if (!p.isEmpty()) {
                        types.add(p);
                    }
                }
            }
        }
        if (types.isEmpty()) {
            return "*/*";
        }
        if (types.size() == 1 && types.get(0).contains("/") && !types.get(0).startsWith("*/*")) {
            return types.get(0);
        }
        boolean image = false, video = false, audio = false, any = false;
        for (String t : types) {
            if (t.startsWith("image/") || t.matches("\\.(jpe?g|png|gif|webp|bmp|heic|heif)$")) {
                image = true;
            } else if (t.startsWith("video/") || t.matches("\\.(mp4|mov|mkv|webm|3gp|m4v)$")) {
                video = true;
            } else if (t.startsWith("audio/") || t.matches("\\.(mp3|wav|m4a|aac|ogg|amr)$")) {
                audio = true;
            } else {
                any = true;
            }
        }
        if (!any) {
            if (image && !video && !audio) {
                return "image/*";
            }
            if (video && !image && !audio) {
                return "video/*";
            }
            if (audio && !image && !video) {
                return "audio/*";
            }
            if (types.size() == 1 && types.get(0).matches("\\.(pdf|docx?|xlsx?|pptx?|txt|csv|zip)$")) {
                return "*/*";
            }
        }
        return "*/*";
    }

    private void resolveFileChooser(Uri[] results) {
        ValueCallback<Uri[]> cb = filePathCallback;
        filePathCallback = null;
        if (cb != null) {
            cb.onReceiveValue(results);
        }
    }

    private boolean cameraCaptureHasFile() {
        if (cameraName == null) {
            return false;
        }
        File f = new File(LocalFileProvider.incomingDir(this), cameraName);
        return f.exists() && f.length() > 0;
    }

    // ------------------------------------------------------------------ runtime permissions

    private void handleWebPermission(PermissionRequest request) {
        if (request == null) {
            return;
        }
        String[] resources = request.getResources();
        boolean wantVideo = false, wantAudio = false;
        if (resources != null) {
            for (String r : resources) {
                if (PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(r)) {
                    wantVideo = true;
                } else if (PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(r)) {
                    wantAudio = true;
                }
            }
        }
        List<String> need = new ArrayList<>();
        if (wantVideo && checkSelfPermission(Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) {
            need.add(Manifest.permission.CAMERA);
        }
        if (wantAudio && checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            need.add(Manifest.permission.RECORD_AUDIO);
        }
        if (!need.isEmpty()) {
            pendingWebRtcRequest = request;
            pendingWebRtcVideo = wantVideo;
            pendingWebRtcAudio = wantAudio;
            requestPermissions(need.toArray(new String[0]), REQ_PERM_WEBRTC);
            return;
        }
        grantWebPermission(request, wantVideo, wantAudio);
    }

    private void grantWebPermission(PermissionRequest request, boolean wantVideo, boolean wantAudio) {
        if (request == null) {
            return;
        }
        try {
            List<String> grants = new ArrayList<>();
            if (wantVideo && checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) {
                grants.add(PermissionRequest.RESOURCE_VIDEO_CAPTURE);
            }
            if (wantAudio && checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) {
                grants.add(PermissionRequest.RESOURCE_AUDIO_CAPTURE);
            }
            if (grants.isEmpty()) {
                request.deny();
            } else {
                request.grant(grants.toArray(new String[0]));
            }
        } catch (Exception ignored) {
        }
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        boolean granted = grantResults != null && grantResults.length > 0
                && grantResults[0] == PackageManager.PERMISSION_GRANTED;
        switch (requestCode) {
            case REQ_PERM_CHOOSER: {
                ChooserArgs args = pendingChooserParams;
                pendingChooserParams = null;
                if (args == null) {
                    args = new ChooserArgs("*/*", false, false);
                }
                // 即使拒绝相机权限也继续提供「文件/相册」选择，只是不附加拍照入口
                launchChooser(new ChooserArgs(args.mime, args.multiple, args.withCamera && granted));
                break;
            }
            case REQ_PERM_WEBRTC: {
                PermissionRequest req = pendingWebRtcRequest;
                boolean video = pendingWebRtcVideo;
                boolean audio = pendingWebRtcAudio;
                pendingWebRtcRequest = null;
                if (req != null) {
                    grantWebPermission(req, video, audio);
                }
                break;
            }
            case REQ_PERM_NOTIF:
                Notifications.markAsked(this);
                if (granted && PushStore.hasConfig(this)) {
                    // 权限刚授予：让推送服务立即重连，服务端按 since 回放期间未弹出的消息
                    PushService.reconnect(this);
                }
                break;
            default:
                break;
        }
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == REQ_SETTINGS) {
            settingsLaunched = false;
            boolean wasFirstRun = firstRunLaunch;
            firstRunLaunch = false;
            String url = (resultCode == RESULT_OK && data != null)
                    ? data.getStringExtra(SettingsActivity.EXTRA_URL) : null;
            if (url != null) {
                if (!url.equals(currentUrl) || pageError) {
                    loadPage(url);
                }
            } else if (wasFirstRun && ServerConfig.isFirstRun(this)) {
                // 首次启动直接返回：仍以当前（默认）地址加载，下次启动会再提示
                if (pageError) {
                    loadPage(currentUrl);
                }
            }
            return;
        }
        if (requestCode == REQ_FILE_CHOOSER) {
            if (filePathCallback == null) {
                return;
            }
            Uri[] results = null;
            if (resultCode == RESULT_OK) {
                if (data == null
                        || (data.getData() == null && data.getClipData() == null)) {
                    if (cameraCaptureHasFile() && cameraUri != null) {
                        results = new Uri[]{cameraUri};
                    }
                } else if (data.getClipData() != null) {
                    ClipData clip = data.getClipData();
                    List<Uri> list = new ArrayList<>();
                    for (int i = 0; i < clip.getItemCount(); i++) {
                        Uri u = clip.getItemAt(i).getUri();
                        if (u != null) {
                            list.add(u);
                        }
                    }
                    if (!list.isEmpty()) {
                        results = list.toArray(new Uri[0]);
                    }
                } else if (data.getData() != null) {
                    results = new Uri[]{data.getData()};
                }
            }
            cameraUri = null;
            cameraName = null;
            resolveFileChooser(results);
            return;
        }
    }

    // ------------------------------------------------------------------ downloads / install

    /**
     * 调起系统安装器安装 APK；返回 false 表示未成功调起（例如尚未授权「安装未知应用」）。
     * DownloadHelper 成功后会把结果汇报给页面（Toast / 通知）。
     */
    public boolean installApk(final Uri uri) {
        if (uri == null) {
            return false;
        }
        if (Build.VERSION.SDK_INT >= 26 && !getPackageManager().canRequestPackageInstalls()) {
            toast("请在系统设置中允许「Moss Desk 客服」安装应用，然后重试");
            try {
                Intent i = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                        Uri.parse("package:" + getPackageName()));
                i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                startActivity(i);
            } catch (Exception e) {
                toast("无法打开安装权限设置");
            }
            return false;
        }
        try {
            Intent i = new Intent(Intent.ACTION_VIEW);
            i.setDataAndType(uri, DownloadHelper.APK_MIME);
            i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivity(i);
            return true;
        } catch (Exception e) {
            toast("无法调起系统安装器，请到「下载」中手动安装");
            return false;
        }
    }

    // ------------------------------------------------------------------ misc helpers

    public void toast(final String message) {
        if (message == null || message.isEmpty()) {
            return;
        }
        runOnUiThread(new Runnable() {
            @Override
            public void run() {
                try {
                    Toast.makeText(MainActivity.this, message, Toast.LENGTH_SHORT).show();
                } catch (Exception ignored) {
                }
            }
        });
    }

    public void openExternalUrl(String url) {
        if (url == null || url.trim().isEmpty()) {
            return;
        }
        try {
            Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivity(intent);
        } catch (Exception e) {
            toast("无法打开链接");
        }
    }

    @Override
    public void onBackPressed() {
        if (fullscreenView != null) {
            exitFullscreen(true);
            return;
        }
        if (!pageError && webView != null && webView.canGoBack()) {
            webView.goBack();
            return;
        }
        long now = SystemClock.uptimeMillis();
        if (now - lastBackPress < 2000L) {
            super.onBackPressed();
        } else {
            lastBackPress = now;
            toast("再按一次返回键退出");
        }
    }

    private void exitFullscreen(boolean notifyWebView) {
        if (fullscreenView == null) {
            return;
        }
        View v = fullscreenView;
        WebChromeClient.CustomViewCallback cb = fullscreenCallback;
        fullscreenView = null;
        fullscreenCallback = null;
        fullscreen = false;
        try {
            root.removeView(v);
        } catch (Exception ignored) {
        }
        shellRoot.setVisibility(View.VISIBLE);
        handle.setVisibility(View.VISIBLE);
        if (Build.VERSION.SDK_INT >= 30) {
            root.requestApplyInsets();
        }
        if (notifyWebView && cb != null) {
            try {
                cb.onCustomViewHidden();
            } catch (Exception ignored) {
            }
        }
    }

    private static String originOf(String url) {
        if (url == null) {
            return null;
        }
        try {
            Uri u = Uri.parse(url);
            String scheme = u.getScheme();
            String host = u.getHost();
            if (scheme == null || host == null) {
                return null;
            }
            int port = u.getPort();
            if (port == -1) {
                port = "https".equalsIgnoreCase(scheme) ? 443 : ("http".equalsIgnoreCase(scheme) ? 80 : -1);
            }
            return scheme.toLowerCase() + "://" + host.toLowerCase() + ":" + port;
        } catch (Exception e) {
            return null;
        }
    }

    private int dp(long value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }
}
