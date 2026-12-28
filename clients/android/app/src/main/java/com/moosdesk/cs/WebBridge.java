package com.moosdesk.cs;

import android.webkit.JavascriptInterface;

/**
 * 注入到 WebView 的 JS 桥（window.MossNative）。
 * 仅对本站页面（以及以本站为 baseUrl 的错误页）放行下载/保存等敏感操作。
 */
public final class WebBridge {
    private final MainActivity activity;

    WebBridge(MainActivity activity) {
        this.activity = activity;
    }

    @JavascriptInterface
    public String appVersion() {
        return MainActivity.VERSION_NAME + " (Android)";
    }

    @JavascriptInterface
    public String getServerUrl() {
        return activity.getServerUrl();
    }

    @JavascriptInterface
    public void openSettings() {
        activity.runOnUiThread(new Runnable() {
            @Override
            public void run() {
                activity.openSettings();
            }
        });
    }

    @JavascriptInterface
    public void retry() {
        activity.runOnUiThread(new Runnable() {
            @Override
            public void run() {
                activity.retryPage();
            }
        });
    }

    /** 用系统 DownloadManager 下载 http(s) 文件（附件 / APK / CSV 等）。 */
    @JavascriptInterface
    public void downloadUrl(final String url, final String filename, final String mime) {
        activity.runOnUiThread(new Runnable() {
            @Override
            public void run() {
                if (!activity.isTrustedCaller()) {
                    return;
                }
                activity.downloadHelper.downloadUrl(url, filename, mime);
            }
        });
    }

    /** 开始保存一个由页面内 blob 构造的文件，返回句柄（<0 表示失败）。 */
    @JavascriptInterface
    public int beginBlob(final String name, final String mime, final int totalBytes) {
        if (!activity.isTrustedCaller()) {
            return -1;
        }
        return activity.downloadHelper.beginBlob(name, mime, totalBytes);
    }

    /** 追加一个 base64 分块；返回 false 表示失败（应调用 abortBlob）。 */
    @JavascriptInterface
    public boolean appendBlob(final int id, final String base64Chunk) {
        if (!activity.isTrustedCaller()) {
            return false;
        }
        return activity.downloadHelper.appendBlob(id, base64Chunk);
    }

    /** 结束并发布文件到系统「下载」目录。 */
    @JavascriptInterface
    public void endBlob(final int id) {
        if (!activity.isTrustedCaller()) {
            return;
        }
        activity.downloadHelper.endBlob(id);
    }

    @JavascriptInterface
    public void abortBlob(final int id) {
        activity.downloadHelper.abortBlob(id);
    }

    @JavascriptInterface
    public String notificationPermission() {
        return Notifications.permissionState(activity);
    }

    @JavascriptInterface
    public void requestNotificationPermission() {
        activity.runOnUiThread(new Runnable() {
            @Override
            public void run() {
                activity.requestNotificationPermission();
            }
        });
    }

    /** 页面内直接弹系统通知（Notification polyfill 使用）；返回是否已发出。 */
    @JavascriptInterface
    public boolean notify(final String title, final String body, final String tag) {
        return activity.postPageNotification(title, body, tag);
    }

    @JavascriptInterface
    public void toast(final String message) {
        activity.runOnUiThread(new Runnable() {
            @Override
            public void run() {
                activity.toast(message);
            }
        });
    }

    @JavascriptInterface
    public void openExternal(final String url) {
        activity.runOnUiThread(new Runnable() {
            @Override
            public void run() {
                activity.openExternalUrl(url);
            }
        });
    }

    // ------------------------------------------------------------------ 消息推送（PUSH_CONTRACT §8）

    /** 开启后台推送：configJson = {serverUrl, token, deviceKey, deviceId, latestSeq, enabled}。 */
    @JavascriptInterface
    public void startPush(final String configJson) {
        activity.runOnUiThread(new Runnable() {
            @Override
            public void run() {
                activity.startPushFromBridge(configJson);
            }
        });
    }

    @JavascriptInterface
    public void stopPush() {
        activity.runOnUiThread(new Runnable() {
            @Override
            public void run() {
                activity.stopPushFromBridge();
            }
        });
    }

    /** 页面内即时本地通知（重载/未连上 SSE 时的兜底），与推送服务共用通知派生规则。 */
    @JavascriptInterface
    public void pushNotify(final String title, final String body, final String conversationId) {
        activity.runOnUiThread(new Runnable() {
            @Override
            public void run() {
                activity.pushNotifyFromBridge(title, body, conversationId);
            }
        });
    }

    /** 页面可见状态：active + 当前查看的会话（前台抑制判断）。 */
    @JavascriptInterface
    public void setPushUiState(final boolean active, final String viewingConversationId) {
        activity.runOnUiThread(new Runnable() {
            @Override
            public void run() {
                activity.setPushUiStateFromBridge(active, viewingConversationId);
            }
        });
    }
}
