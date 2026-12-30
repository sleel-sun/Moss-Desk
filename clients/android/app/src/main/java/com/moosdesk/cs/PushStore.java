package com.moosdesk.cs;

import android.content.Context;
import android.content.SharedPreferences;
import android.util.Log;

import org.json.JSONObject;

/**
 * 推送配置与状态持久化（SharedPreferences `moss_push`）：
 *  serverUrl / token / deviceKey / deviceId / lastSeq / uiActive / viewing。
 *
 * 由原生 {@link PushManager} 写入（见 {@link #applyConfig}），
 * PushService 读取并推进 lastSeq；退出登录/停用通知时清配置但保留 deviceKey（下次注册复用）。
 */
final class PushStore {
    static final String PREFS = "moss_push";
    private static final String TAG = "MossDeskPush";

    private static final String K_SERVER = "serverUrl";
    private static final String K_TOKEN = "token";
    private static final String K_DEVICE_KEY = "deviceKey";
    private static final String K_DEVICE_ID = "deviceId";
    private static final String K_LAST_SEQ = "lastSeq";
    private static final String K_UI_ACTIVE = "uiActive";
    private static final String K_VIEWING = "viewing";

    private PushStore() {
    }

    private static SharedPreferences prefs(Context ctx) {
        Context app = ctx.getApplicationContext();
        return (app == null ? ctx : app).getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    /** 是否有可用的推送配置（serverUrl + token 都非空）。 */
    static boolean hasConfig(Context ctx) {
        SharedPreferences sp = prefs(ctx);
        String server = sp.getString(K_SERVER, "");
        String token = sp.getString(K_TOKEN, "");
        return server != null && !server.isEmpty() && token != null && !token.isEmpty();
    }

    static String serverUrl(Context ctx) {
        return prefs(ctx).getString(K_SERVER, "");
    }

    static String token(Context ctx) {
        return prefs(ctx).getString(K_TOKEN, "");
    }

    static String deviceKey(Context ctx) {
        return prefs(ctx).getString(K_DEVICE_KEY, "");
    }

    static String deviceId(Context ctx) {
        return prefs(ctx).getString(K_DEVICE_ID, "");
    }

    static long lastSeq(Context ctx) {
        return prefs(ctx).getLong(K_LAST_SEQ, 0L);
    }

    /** 持久化已处理游标（工作线程调用，用 commit 确保进程被杀前落盘，避免重复通知）。 */
    static void setLastSeq(Context ctx, long seq) {
        if (seq < 0) {
            return;
        }
        try {
            prefs(ctx).edit().putLong(K_LAST_SEQ, seq).commit();
        } catch (Exception e) {
            Log.w(TAG, "persist lastSeq failed", e);
        }
    }

    static boolean uiActive(Context ctx) {
        return prefs(ctx).getBoolean(K_UI_ACTIVE, false);
    }

    static String viewing(Context ctx) {
        return prefs(ctx).getString(K_VIEWING, "");
    }

    /** Web 前台状态：页面可见且已登录（uiActive）与当前查看的会话（viewing）。 */
    static void setUiState(Context ctx, boolean active, String viewing) {
        String v = PushProtocol.sanitizeConversationId(viewing);
        prefs(ctx).edit()
                .putBoolean(K_UI_ACTIVE, active)
                .putString(K_VIEWING, v)
                .apply();
    }

    /** 清除推送配置与状态，保留 deviceKey 与通知开关（stopPush / 401/403 后不再重试）。 */
    static void clearConfig(Context ctx) {
        SharedPreferences sp = prefs(ctx);
        String keepKey = sp.getString(K_DEVICE_KEY, "");
        // PushManager 的 pushEnabled 也存在同一个 moss_push 文件里：clear() 会连开关一起抹掉，
        // 导致关闭通知后再点开关读到默认值 true 而无法重新开启，这里必须一并保留。
        boolean keepEnabled = sp.getBoolean("pushEnabled", true);
        sp.edit().clear().putString(K_DEVICE_KEY, keepKey).putBoolean("pushEnabled", keepEnabled).apply();
    }

    /**
     * 解析并校验 `startPush(configJson)`，通过后写入 moss_push。
     *
     * configJson：{ serverUrl, token, deviceKey, deviceId, latestSeq }（PUSH_CONTRACT §8）。
     *  - serverUrl 经 ServerConfig.normalize；必须与当前页面或当前服务器同源；
     *  - token / deviceKey 按服务端校验规则检查；
     *  - token 或 serverUrl 变化（新注册/轮换）→ lastSeq = latestSeq（不重放历史）；
     *    相同则保留已存 lastSeq（避免重复通知/丢通知）。
     *
     * @param pageOrigin 当前页面 origin（MainActivity.pageOrigin），可为 null。
     * @return 是否接受并已保存。
     */
    static boolean applyConfig(Context ctx, String configJson, String pageOrigin) {
        if (configJson == null || configJson.length() > 16384) {
            return false;
        }
        JSONObject o;
        try {
            o = new JSONObject(configJson);
        } catch (Exception e) {
            Log.w(TAG, "startPush: invalid config JSON");
            return false;
        }
        String serverUrl = ServerConfig.normalize(o.optString("serverUrl", ""));
        if (serverUrl == null) {
            Log.w(TAG, "startPush: invalid serverUrl");
            return false;
        }
        String serverOrigin = PushProtocol.originOf(serverUrl);
        if (serverOrigin == null) {
            return false;
        }
        String configuredOrigin = PushProtocol.originOf(ServerConfig.load(ctx));
        boolean sameOrigin = (pageOrigin != null && pageOrigin.equals(serverOrigin))
                || (configuredOrigin != null && configuredOrigin.equals(serverOrigin));
        if (!sameOrigin) {
            Log.w(TAG, "startPush: server origin mismatch");
            return false;
        }
        String token = o.optString("token", "").trim();
        if (!PushProtocol.validToken(token)) {
            Log.w(TAG, "startPush: invalid token");
            return false;
        }
        String deviceKey = o.optString("deviceKey", "").trim();
        if (!PushProtocol.validDeviceKey(deviceKey)) {
            Log.w(TAG, "startPush: invalid deviceKey");
            return false;
        }
        String deviceId = o.isNull("deviceId") ? "" : o.optString("deviceId", "").trim();
        if (deviceId.length() > 80) {
            deviceId = deviceId.substring(0, 80);
        }
        long latestSeq = o.optLong("latestSeq", 0L);
        if (latestSeq < 0L) {
            latestSeq = 0L;
        }

        SharedPreferences sp = prefs(ctx);
        String oldToken = sp.getString(K_TOKEN, "");
        String oldServer = sp.getString(K_SERVER, "");
        long oldSeq = sp.getLong(K_LAST_SEQ, -1L);
        boolean sameCredential = !oldToken.isEmpty() && oldToken.equals(token) && oldServer.equals(serverUrl);
        long seq = (sameCredential && oldSeq >= 0L) ? oldSeq : latestSeq;

        sp.edit()
                .putString(K_SERVER, serverUrl)
                .putString(K_TOKEN, token)
                .putString(K_DEVICE_KEY, deviceKey)
                .putString(K_DEVICE_ID, deviceId)
                .putLong(K_LAST_SEQ, seq)
                .apply();
        return true;
    }
}
