package com.moosdesk.cs;

import android.content.Context;
import android.content.SharedPreferences;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;

import org.json.JSONArray;
import org.json.JSONObject;

import java.security.SecureRandom;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * 原生推送管理器（MOSS PUSH v1 客户端）：
 *  - 设备注册：GET /api/client/push/status → 复用或 POST /api/client/push/devices 取得 Bearer token；
 *  - 配置写入 PushStore → 启动 PushService 前台流；
 *  - 退出登录 / 切换工作区：停止服务、Bearer 注销旧设备、清除配置（保留 deviceKey）；
 *  - 通知开关：PATCH /api/client/push/devices/:deviceKey {enabled}；
 *  - 测试通知：POST /api/client/push/test。
 * 与 WebView 桥无关；页面状态通过 PushStore.setUiState 由 MainActivity 驱动。
 */
public final class PushManager {
    private static final String TAG = "MossDeskPush";
    private static final String PREFS = "moss_push";
    private static final String K_DEVICE_KEY = "deviceKey";
    private static final String K_ENABLED = "pushEnabled";
    private static final ExecutorService EXEC = Executors.newSingleThreadExecutor();
    private static final Handler MAIN = new Handler(Looper.getMainLooper());

    private PushManager() {
    }

    public interface Cb {
        void done(boolean ok, String message);
    }

    /** 供设置页展示的推送状态快照。 */
    public static final class Status {
        public boolean registered;
        public boolean enabled = true;
        public boolean tokenReady;
        public String serviceState = "idle";
        public String lastError = "";
        public String deviceName = "";
        public String lastSeenAt = "";
        public boolean apnsConfigured;
        public long latestSeq;
        public long lastSeq;
        public long lastSyncAt;
        public String syncError = "";
    }

    private static volatile Status snapshot = new Status();
    private static volatile String viewingConversationId = "";

    public static Status status() {
        return snapshot;
    }

    private static SharedPreferences prefs(Context ctx) {
        Context app = ctx.getApplicationContext();
        return (app == null ? ctx : app).getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    public static String deviceKey(Context ctx) {
        SharedPreferences sp = prefs(ctx);
        String k = sp.getString(K_DEVICE_KEY, "");
        if (!PushProtocol.validDeviceKey(k)) {
            k = randomDeviceKey();
            sp.edit().putString(K_DEVICE_KEY, k).apply();
        }
        return k;
    }

    private static String randomDeviceKey() {
        byte[] b = new byte[12];
        new SecureRandom().nextBytes(b);
        StringBuilder sb = new StringBuilder();
        for (byte x : b) {
            sb.append(String.format("%02x", x));
        }
        return "and-" + sb;
    }

    public static boolean enabled(Context ctx) {
        return prefs(ctx).getBoolean(K_ENABLED, true);
    }

    public static String deviceName() {
        String model = Build.MODEL == null ? "Android" : Build.MODEL.trim();
        if (model.isEmpty()) {
            model = "Android";
        }
        return model.length() > 48 ? model.substring(0, 48) : model;
    }

    /** 登录/启动后同步推送：确保设备已注册且服务运行。失败不抛出，仅记录 syncError。 */
    public static void sync(final Context ctx) {
        sync(ctx, null);
    }

    public static void sync(final Context ctx, final Cb cb) {
        if (ctx == null) {
            return;
        }
        final Context app = ctx.getApplicationContext();
        if (!Api.hasSession() || Api.server().isEmpty()) {
            if (cb != null) {
                MAIN.post(new Runnable() {
                    @Override
                    public void run() {
                        cb.done(false, "尚未登录");
                    }
                });
            }
            return;
        }
        final boolean wantEnabled = enabled(app);
        EXEC.execute(new Runnable() {
            @Override
            public void run() {
                String err = "";
                boolean ok = false;
                try {
                    String key = deviceKey(app);
                    JSONObject statusRes = Api.request("GET", "/api/client/push/status", null);
                    JSONArray devices = J.arr(statusRes, "devices");
                    JSONObject device = null;
                    for (int i = 0; i < devices.length(); i++) {
                        JSONObject d = J.item(devices, i);
                        if (d != null && "android".equals(J.str(d, "platform")) && key.equals(J.str(d, "deviceKey"))) {
                            device = d;
                            break;
                        }
                    }
                    Status st = new Status();
                    st.enabled = wantEnabled;
                    st.apnsConfigured = J.bool(statusRes, "apnsConfigured", false);
                    st.latestSeq = J.lng(statusRes, "latestSeq", 0);
                    st.deviceName = deviceName();
                    if (!wantEnabled) {
                        if (device != null && J.bool(device, "enabled", false)) {
                            try {
                                JSONObject pr = Api.request("PATCH", "/api/client/push/devices/" + Api.encodePath(key),
                                        J.map("enabled", false));
                                JSONObject pd = J.obj(pr, "device");
                                if (pd != null) {
                                    device = pd;
                                }
                            } catch (Api.ApiError pe) {
                                // 设备不存在也算停用成功
                                if (pe.status != 404) {
                                    throw pe;
                                }
                            }
                        }
                        PushStore.clearConfig(app);
                        PushService.stop(app);
                        PushService.state = "stopped";
                        PushService.lastError = "";
                        st.registered = device != null;
                        st.tokenReady = false;
                        st.serviceState = "stopped";
                        st.deviceName = device != null ? J.str(device, "deviceName", st.deviceName) : st.deviceName;
                        st.lastSeenAt = device != null ? J.str(device, "lastSeenAt") : "";
                        st.lastError = device != null ? J.str(device, "lastError") : "";
                        st.lastSeq = 0;
                        st.lastSyncAt = System.currentTimeMillis();
                        snapshot = st;
                        ok = true;
                    } else {
                        String storedToken = PushStore.token(app);
                        String storedServer = PushStore.serverUrl(app);
                        String storedKey = PushStore.deviceKey(app);
                        String curServer = Api.server();
                        boolean reusable = PushStore.hasConfig(app) && PushProtocol.validToken(storedToken)
                                && key.equals(storedKey) && sameServer(storedServer, curServer);
                        String token;
                        long latestSeq = J.lng(statusRes, "latestSeq", 0);
                        if (device == null || !reusable) {
                            JSONObject reg = Api.request("POST", "/api/client/push/devices",
                                    J.map("platform", "android", "deviceKey", key, "deviceName", deviceName(),
                                            "appVersion", MainActivity.VERSION_NAME));
                            JSONObject rd = J.obj(reg, "device");
                            if (rd != null) {
                                device = rd;
                            }
                            token = J.str(reg, "token");
                            latestSeq = J.lng(reg, "latestSeq", latestSeq);
                            if (token.isEmpty()) {
                                throw new Api.ApiError(500, "推送注册未返回凭证", "NO_TOKEN");
                            }
                        } else {
                            token = storedToken;
                            if (!J.bool(device, "enabled", true)) {
                                try {
                                    JSONObject pr = Api.request("PATCH", "/api/client/push/devices/" + Api.encodePath(key),
                                            J.map("enabled", true, "deviceName", deviceName(), "appVersion", MainActivity.VERSION_NAME));
                                    JSONObject pd = J.obj(pr, "device");
                                    if (pd != null) {
                                        device = pd;
                                    }
                                } catch (Api.ApiError pe) {
                                    if (pe.status == 404) {
                                        // 服务端设备已删除：重新注册
                                        JSONObject reg = Api.request("POST", "/api/client/push/devices",
                                                J.map("platform", "android", "deviceKey", key, "deviceName", deviceName(),
                                                        "appVersion", MainActivity.VERSION_NAME));
                                        JSONObject rd = J.obj(reg, "device");
                                        if (rd != null) {
                                            device = rd;
                                        }
                                        token = J.str(reg, "token");
                                        latestSeq = J.lng(reg, "latestSeq", latestSeq);
                                        if (token.isEmpty()) {
                                            throw new Api.ApiError(500, "推送注册未返回凭证", "NO_TOKEN");
                                        }
                                    } else {
                                        throw pe;
                                    }
                                }
                            }
                        }
                        JSONObject config = new JSONObject();
                        config.put("serverUrl", curServer);
                        config.put("token", token);
                        config.put("deviceKey", key);
                        config.put("deviceId", device != null ? J.str(device, "id") : "");
                        config.put("latestSeq", latestSeq);
                        boolean applied = PushStore.applyConfig(app, config.toString(), null);
                        if (!applied) {
                            throw new Api.ApiError(500, "推送配置校验未通过", "CONFIG_REJECTED");
                        }
                        PushService.state = "connecting";
                        PushService.lastError = "";
                        PushService.start(app);
                        st.registered = device != null;
                        st.tokenReady = true;
                        st.serviceState = PushService.state;
                        st.deviceName = device != null ? J.str(device, "deviceName", st.deviceName) : st.deviceName;
                        st.lastSeenAt = device != null ? J.str(device, "lastSeenAt") : "";
                        st.lastError = device != null ? J.str(device, "lastError") : "";
                        st.lastSeq = PushStore.lastSeq(app);
                        st.lastSyncAt = System.currentTimeMillis();
                        snapshot = st;
                        ok = true;
                    }
                } catch (Api.ApiError ae) {
                    err = ae.getMessage() == null ? "推送同步失败" : ae.getMessage();
                    if (ae.status == 401 || ae.status == 403) {
                        err = "登录状态已失效，推送未启用";
                    }
                } catch (Throwable t) {
                    err = "推送同步失败：" + t.getClass().getSimpleName();
                }
                if (!ok) {
                    Status st = snapshot;
                    st.syncError = err;
                    st.lastError = err;
                    st.serviceState = PushService.state;
                    st.lastSyncAt = System.currentTimeMillis();
                    st.enabled = wantEnabled;
                    st.tokenReady = PushStore.hasConfig(app);
                    st.deviceName = deviceName();
                    st.lastSeq = PushStore.lastSeq(app);
                    snapshot = st;
                    Log.w(TAG, "push sync failed: " + err);
                }
                final boolean fok = ok;
                final String ferr = err;
                if (cb != null) {
                    MAIN.post(new Runnable() {
                        @Override
                        public void run() {
                            cb.done(fok, ferr);
                        }
                    });
                }
            }
        });
    }

    /** 开关通知：开启则注册设备并启动推送服务；关闭则停用设备、停止服务并清配置。 */
    public static void setEnabled(final Context ctx, final boolean on, final Cb cb) {
        if (ctx == null) {
            return;
        }
        final Context app = ctx.getApplicationContext();
        prefs(app).edit().putBoolean(K_ENABLED, on).apply();
        snapshot.enabled = on;
        sync(app, cb);
    }

    /** 发送测试推送（POST /api/client/push/test）：返回 message 供 toast 展示。 */
    public static void sendTest(final Context ctx, final Cb cb) {
        if (ctx == null) {
            return;
        }
        final Context app = ctx.getApplicationContext();
        EXEC.execute(new Runnable() {
            @Override
            public void run() {
                boolean ok = false;
                String msg = "";
                try {
                    JSONObject res = Api.request("POST", "/api/client/push/test", null);
                    ok = true;
                    boolean delivered = J.bool(res, "delivered", false);
                    String evId = "";
                    JSONObject ev = J.obj(res, "event");
                    if (ev != null) {
                        evId = J.str(ev, "id");
                    }
                    int seq = J.integer(res, "seq", 0);
                    if (ev != null) {
                        seq = J.integer(ev, "seq", seq);
                    }
                    msg = delivered
                            ? "测试通知已下发（已排队通过推送通道）"
                            : "测试事件已创建" + (seq > 0 ? "（#seq " + seq + "）" : "") + "，通知将在数秒内出现在通知栏";
                    if (evId.isEmpty() && ev != null) {
                        // 无 id 字段时用 seq 描述即可
                    }
                } catch (Api.ApiError ae) {
                    msg = ae.getMessage() == null ? "测试通知发送失败" : ae.getMessage();
                } catch (Throwable t) {
                    msg = "测试通知发送失败：" + t.getClass().getSimpleName();
                }
                final boolean fok = ok;
                final String fmsg = msg;
                if (cb != null) {
                    MAIN.post(new Runnable() {
                        @Override
                        public void run() {
                            cb.done(fok, fmsg);
                        }
                    });
                }
            }
        });
    }

    /**
     * 停用并注销当前设备（退出登录 / 切换工作区时调用）。
     * 先停服务、清配置；旧 Bearer token 仍可注销服务端设备记录（失败忽略，服务端 401 会正常清配置）。
     */
    public static void unregister(final Context ctx, final Runnable done) {
        if (ctx == null) {
            if (done != null) {
                done.run();
            }
            return;
        }
        final Context app = ctx.getApplicationContext();
        final String token = PushStore.token(app);
        final String server = PushStore.serverUrl(app);
        final String key = deviceKey(app);
        PushStore.setUiState(app, false, "");
        viewingConversationId = "";
        PushService.stop(app);
        PushService.state = "stopped";
        PushService.lastError = "";
        PushStore.clearConfig(app);
        Status st = new Status();
        st.enabled = enabled(app);
        st.deviceName = deviceName();
        st.serviceState = "stopped";
        st.lastSyncAt = System.currentTimeMillis();
        snapshot = st;
        if (token == null || token.isEmpty() || server == null || server.isEmpty()) {
            if (done != null) {
                MAIN.post(done);
            }
            return;
        }
        EXEC.execute(new Runnable() {
            @Override
            public void run() {
                try {
                    Api.bearerRequest("POST", server, "/api/client/push/unregister", token, J.map("deviceKey", key));
                } catch (Throwable t) {
                    Log.w(TAG, "push unregister failed: " + t.getClass().getSimpleName());
                }
                if (done != null) {
                    MAIN.post(done);
                }
            }
        });
    }

    /** 前台/后台切换：仅在前台且已登录时 uiActive=true。 */
    public static void setForeground(Context ctx, boolean foreground) {
        if (ctx == null) {
            return;
        }
        Context app = ctx.getApplicationContext();
        if (foreground) {
            boolean loggedIn = Api.hasSession();
            PushStore.setUiState(app, loggedIn, loggedIn ? viewingConversationId : "");
        } else {
            PushStore.setUiState(app, false, viewingConversationId);
        }
    }

    /** 当前查看的会话（原生会话页进入/退出时调用）。 */
    public static void setViewing(Context ctx, String conversationId) {
        if (ctx == null) {
            return;
        }
        Context app = ctx.getApplicationContext();
        viewingConversationId = conversationId == null ? "" : conversationId;
        PushStore.setUiState(app, Api.hasSession() && MainActivity.isForeground, viewingConversationId);
    }

    /** 新消息/会话更新后刷新服务端配置的 lastError 等展示字段。 */
    public static void refreshSnapshot(Context ctx) {
        Status st = snapshot;
        st.enabled = enabled(ctx);
        st.serviceState = PushService.state;
        st.lastError = PushService.lastError == null || PushService.lastError.isEmpty() ? st.syncError : PushService.lastError;
        st.tokenReady = PushStore.hasConfig(ctx);
        st.lastSeq = PushStore.lastSeq(ctx);
        st.deviceName = deviceName();
        snapshot = st;
    }

    private static boolean sameServer(String a, String b) {
        String na = ServerConfig.normalize(a == null ? "" : a);
        String nb = ServerConfig.normalize(b == null ? "" : b);
        return na != null && na.equals(nb);
    }
}
