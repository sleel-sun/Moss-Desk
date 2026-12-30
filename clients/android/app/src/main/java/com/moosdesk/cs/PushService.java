package com.moosdesk.cs;

import android.app.Notification;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.IBinder;
import android.util.Log;

import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;

/**
 * 消息推送前台服务（specialUse）：直连自托管服务端 SSE（/api/client/push/stream），
 * 收到事件后发本地通知（moss_messages 通道），不依赖 FCM / Google 服务。
 *
 * 行为（PUSH_CONTRACT §8）：
 *  - 低优先级常驻通知通道 moss_push；onStartCommand 立即 startForeground（防 5s 超时）；
 *  - 工作线程读 SSE：解析 event/id/data，仅处理 `event: push`，按 seq 去重；
 *  - 前台抑制：MainActivity.isForeground && uiActive → 不弹通知但推进 lastSeq（Web 会弹）；
 *  - !Notifications.canPost → 不弹且不推进 lastSeq，断开后约 25s 重试（服务端按 since 回放）；
 *  - 断线/超时指数退避 2s→4s→…→30s 重连；401/403 清配置并停止；
 *  - START_STICKY；stopPush()/onDestroy 关闭连接与线程。
 */
public class PushService extends Service {
    private static final String TAG = "MossDeskPush";

    static final String ACTION_START = "com.moosdesk.cs.action.PUSH_START";
    static final String ACTION_RECONNECT = "com.moosdesk.cs.action.PUSH_RECONNECT";
    static final String ACTION_STOP = "com.moosdesk.cs.action.PUSH_STOP";

    private static final int RESULT_OK_EOF = 0;         // 流正常结束（服务端关闭）
    private static final int RESULT_ERROR = -1;         // 网络/协议错误
    private static final int RESULT_WAIT_PERMISSION = -2; // 无通知权限，稍后重试
    private static final int RESULT_RECONNECT = -3;     // 外部要求立即重连（配置/权限变化）

    private static final int CONNECT_TIMEOUT_MS = 15000;
    /** 服务端每 15s 发 `: ping`；45s 无数据视为断线。 */
    private static final int READ_TIMEOUT_MS = 45000;

    private volatile boolean alive;
    /** 供原生设置页展示的轻量状态：idle / connecting / connected / reconnecting / stopped。 */
    static volatile String state = "idle";
    static volatile String lastError = "";

    private volatile boolean reconnectRequested;
    private volatile HttpURLConnection activeConnection;
    private Thread worker;

    // ------------------------------------------------------------------ 静态入口

    /** 启动/更新推送服务（配置已由 PushStore.applyConfig 写入）。 */
    static void start(Context ctx) {
        if (ctx == null || !PushStore.hasConfig(ctx)) {
            return;
        }
        Intent i = new Intent(ctx, PushService.class).setAction(ACTION_START);
        startServiceSafely(ctx, i);
    }

    /** 已运行时立即重连（新 token / 通知权限刚授予），未运行时启动服务。 */
    static void reconnect(Context ctx) {
        if (ctx == null || !PushStore.hasConfig(ctx)) {
            return;
        }
        Intent i = new Intent(ctx, PushService.class).setAction(ACTION_RECONNECT);
        startServiceSafely(ctx, i);
    }

    /** 停止服务（连接与线程在 onDestroy 清理）。 */
    static void stop(Context ctx) {
        if (ctx == null) {
            return;
        }
        try {
            ctx.stopService(new Intent(ctx, PushService.class));
        } catch (Exception e) {
            Log.w(TAG, "stopService failed: " + e.getClass().getSimpleName());
        }
    }

    private static void startServiceSafely(Context ctx, Intent i) {
        try {
            if (Build.VERSION.SDK_INT >= 26) {
                ctx.startForegroundService(i);
            } else {
                ctx.startService(i);
            }
        } catch (Exception e) {
            // Android 12+ 后台启动前台服务限制等：不崩溃；下次进入前台/重新注册时再启动
            Log.w(TAG, "startForegroundService failed: " + e.getClass().getSimpleName());
        }
    }

    // ------------------------------------------------------------------ lifecycle

    @Override
    public void onCreate() {
        super.onCreate();
        Notifications.ensureChannels(this);
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        String action = intent == null ? ACTION_START : intent.getAction();
        if (ACTION_STOP.equals(action)) {
            alive = false;
            state = "stopped";
            stopForegroundCompat();
            stopSelf();
            return START_NOT_STICKY;
        }
        // 先进入前台：startForegroundService 启动后 5 秒内必须调用，否则系统 ANR/崩溃
        if (!enterForeground()) {
            stopSelf();
            return START_NOT_STICKY;
        }
        if (!PushStore.hasConfig(this)) {
            // 配置为空（stopPush 后 / 被清除）：直接停止
            stopSelf();
            return START_NOT_STICKY;
        }
        alive = true;
        Thread t = worker;
        if (t == null || !t.isAlive()) {
            worker = new Thread(new Runnable() {
                @Override
                public void run() {
                    workerLoop();
                }
            }, "moss-push");
            worker.setDaemon(true);
            worker.start();
        } else {
            // 已在运行：配置可能已更新（token 轮换/服务器变化）或权限刚授予 → 立即重连
            requestReconnect();
        }
        return START_STICKY;
    }

    @Override
    public void onDestroy() {
        alive = false;
        reconnectRequested = false;
        HttpURLConnection c = activeConnection;
        activeConnection = null;
        if (c != null) {
            try {
                c.disconnect();
            } catch (Exception ignored) {
            }
        }
        Thread t = worker;
        worker = null;
        if (t != null) {
            t.interrupt();
            if (t != Thread.currentThread()) {
                try {
                    t.join(600L);
                } catch (InterruptedException ignored) {
                    Thread.currentThread().interrupt();
                }
            }
        }
        stopForegroundCompat();
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    // ------------------------------------------------------------------ foreground

    private boolean enterForeground() {
        try {
            Notification n = Notifications.buildForegroundNotification(this);
            if (Build.VERSION.SDK_INT >= 34) {
                startForeground(PushProtocol.FGS_NOTIFICATION_ID, n,
                        ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE);
            } else {
                startForeground(PushProtocol.FGS_NOTIFICATION_ID, n);
            }
            return true;
        } catch (Exception e) {
            // 缺权限 / 后台启动受限 / 类型未声明等：不崩溃，停止服务
            Log.w(TAG, "startForeground failed: " + e.getClass().getSimpleName());
            return false;
        }
    }

    private void stopForegroundCompat() {
        try {
            stopForeground(Service.STOP_FOREGROUND_REMOVE);
        } catch (Exception ignored) {
        }
    }

    private void requestReconnect() {
        reconnectRequested = true;
        HttpURLConnection c = activeConnection;
        if (c != null) {
            try {
                c.disconnect();
            } catch (Exception ignored) {
            }
        }
        Thread t = worker;
        if (t != null) {
            t.interrupt();
        }
    }

    // ------------------------------------------------------------------ worker

    private void workerLoop() {
        long backoff = PushProtocol.BACKOFF_INITIAL_MS;
        while (alive) {
            if (!PushStore.hasConfig(this)) {
                stopSelf();
                return;
            }
            reconnectRequested = false;
            int code = streamOnce();
            if (!alive) {
                break;
            }
            if (code == 401 || code == 403) {
                // token 失效 / 设备被停用 / 用户被移除：清配置并停止（重新打开 App 会重新注册）
                state = "stopped";
                lastError = "推送凭证已失效（HTTP " + code + "）";
                Log.w(TAG, "push stream rejected HTTP " + code + ", stop push");
                PushStore.clearConfig(this);
                alive = false;
                stopSelf();
                break;
            }
            long delay;
            if (reconnectRequested) {
                delay = 0L;
                backoff = PushProtocol.BACKOFF_INITIAL_MS;
            } else if (code == RESULT_WAIT_PERMISSION) {
                // 无通知权限：不推进游标，约 25s 后重连补发（避免死循环）
                delay = PushProtocol.PERMISSION_RETRY_MS;
            } else if (code == RESULT_OK_EOF) {
                backoff = PushProtocol.BACKOFF_INITIAL_MS;
                delay = backoff;
            } else {
                delay = backoff;
                backoff = PushProtocol.nextBackoff(backoff);
            }
            if (delay > 0L) {
                try {
                    Thread.sleep(delay);
                } catch (InterruptedException e) {
                    // 被 reconnect/销毁唤醒：回到循环顶部重新判断
                }
            }
        }
    }

    /**
     * 建立一次 SSE 连接并读取事件，返回结束原因（HTTP 状态码 401/403 或 RESULT_*）。
     */
    private int streamOnce() {
        String base = PushStore.serverUrl(this);
        String token = PushStore.token(this);
        long since = PushStore.lastSeq(this);
        if (base == null || base.isEmpty() || token == null || token.isEmpty()) {
            return RESULT_ERROR;
        }
        HttpURLConnection conn = null;
        BufferedReader reader = null;
        try {
            state = "connecting";
            URL url = new URL(base + "/api/client/push/stream?since=" + since);
            conn = (HttpURLConnection) url.openConnection();
            activeConnection = conn;
            conn.setRequestMethod("GET");
            conn.setConnectTimeout(CONNECT_TIMEOUT_MS);
            conn.setReadTimeout(READ_TIMEOUT_MS);
            conn.setUseCaches(false);
            conn.setDoInput(true);
            conn.setInstanceFollowRedirects(false);
            conn.setRequestProperty("Accept", "text/event-stream");
            conn.setRequestProperty("Cache-Control", "no-cache");
            conn.setRequestProperty("Authorization", "Bearer " + token);
            conn.setRequestProperty("Last-Event-ID", String.valueOf(since));
            conn.setRequestProperty("User-Agent", "MossDeskAndroid/" + MainActivity.VERSION_NAME);

            int code = conn.getResponseCode();
            if (code == 401 || code == 403) {
                drainQuietly(conn);
                return code;
            }
            if (code != 200) {
                state = "reconnecting";
                lastError = "推送流 HTTP " + code;
                Log.w(TAG, "push stream HTTP " + code);
                drainQuietly(conn);
                return RESULT_ERROR;
            }
            state = "connected";
            lastError = "";
            reader = new BufferedReader(new InputStreamReader(conn.getInputStream(), StandardCharsets.UTF_8));
            PushProtocol.SseParser parser = new PushProtocol.SseParser();
            String line;
            while (alive && !reconnectRequested && (line = reader.readLine()) != null) {
                PushProtocol.Event ev = parser.feed(line);
                if (ev == null) {
                    continue;
                }
                int r = handleEvent(ev);
                if (r == RESULT_WAIT_PERMISSION) {
                    return RESULT_WAIT_PERMISSION;
                }
            }
            if (reconnectRequested) {
                return RESULT_RECONNECT;
            }
            return alive ? RESULT_OK_EOF : RESULT_ERROR;
        } catch (Exception e) {
            if (reconnectRequested && alive) {
                return RESULT_RECONNECT;
            }
            if (alive) {
                state = "reconnecting";
                lastError = "推送连接中断：" + e.getClass().getSimpleName();
                Log.w(TAG, "push stream error: " + e.getClass().getSimpleName()
                        + (e.getMessage() == null ? "" : (": " + e.getMessage())));
            }
            return RESULT_ERROR;
        } finally {
            if (reader != null) {
                try {
                    reader.close();
                } catch (Exception ignored) {
                }
            }
            if (conn != null) {
                if (activeConnection == conn) {
                    activeConnection = null;
                }
                try {
                    conn.disconnect();
                } catch (Exception ignored) {
                }
            }
        }
    }

    /** 处理一条 `event: push`；返回 0 继续读取，或 RESULT_WAIT_PERMISSION 断开重试。 */
    private int handleEvent(PushProtocol.Event ev) {
        if (ev == null || ev.data == null || ev.data.isEmpty()) {
            return 0;
        }
        JSONObject obj;
        try {
            obj = new JSONObject(ev.data);
        } catch (Exception e) {
            Log.w(TAG, "bad push event JSON");
            return 0;
        }
        long seq = obj.optLong("seq", -1L);
        if (seq < 0L) {
            seq = ev.id;
        }
        if (seq < 0L) {
            return 0;
        }
        int decision = PushProtocol.decide(seq, PushStore.lastSeq(this),
                Notifications.canPost(this), MainActivity.isForeground, PushStore.uiActive(this));
        if (decision == PushProtocol.DECISION_SKIP) {
            return 0;
        }
        if (decision == PushProtocol.DECISION_WAIT_PERMISSION) {
            // 不能弹通知：不推进 lastSeq，断开后稍后重连，由服务端按 since 回放
            return RESULT_WAIT_PERMISSION;
        }
        if (decision == PushProtocol.DECISION_NOTIFY) {
            String title = obj.isNull("title") ? "" : obj.optString("title", "");
            String body = obj.isNull("body") ? "" : obj.optString("body", "");
            String conversationId = obj.isNull("conversationId") ? "" : obj.optString("conversationId", "");
            Notifications.showPushMessage(this, title, body, conversationId);
        }
        // NOTIFY 与 SUPPRESS 均推进并持久化 lastSeq
        PushStore.setLastSeq(this, seq);
        return 0;
    }

    private static void drainQuietly(HttpURLConnection conn) {
        try {
            InputStream es = conn.getErrorStream();
            if (es != null) {
                byte[] buf = new byte[512];
                int total = 0;
                int r;
                while (total < 4096 && (r = es.read(buf)) > 0) {
                    total += r;
                }
                es.close();
            }
        } catch (Exception ignored) {
        }
    }
}
