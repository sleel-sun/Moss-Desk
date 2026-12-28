package com.moosdesk.cs;

import java.net.URI;
import java.util.Locale;

/**
 * MOSS PUSH v1 客户端侧纯 Java 工具（不依赖 Android API，可用普通 JVM 单测：
 * verify/PushProtocolTest.java）：
 *  - SSE 行解析（event/id/data/空行、注释 ping、多行 data）；
 *  - seq 去重与「是否弹通知 / 前台抑制 / 无通知权限等待」决策；
 *  - startPush 配置字段校验、通知 ID 稳定派生、退避时间计算、origin 归一化。
 */
final class PushProtocol {
    private PushProtocol() {
    }

    static final String EVENT_PUSH = "push";

    /** 消息通知 ID 区间 6000–6999（空 conversationId / 测试通知用 6000）。 */
    static final int NOTIF_ID_TEST = 6000;
    static final int NOTIF_ID_BASE = 6000;
    static final int NOTIF_ID_SPAN = 1000;
    /** 前台服务常驻通知 ID（与消息通知区间分开，避免覆盖）。 */
    static final int FGS_NOTIFICATION_ID = 7001;

    static final long BACKOFF_INITIAL_MS = 2000L;
    static final long BACKOFF_MAX_MS = 30000L;
    /** 无通知权限（或通知被关闭）时的重试间隔。 */
    static final long PERMISSION_RETRY_MS = 25000L;

    /** 事件处理决策。 */
    static final int DECISION_SKIP = 0;            // seq 已处理/回放旧事件：忽略
    static final int DECISION_NOTIFY = 1;          // 弹系统通知并推进 lastSeq
    static final int DECISION_SUPPRESS = 2;        // 前台且 Web 活跃：不弹但推进 lastSeq（Web 会弹）
    static final int DECISION_WAIT_PERMISSION = 3; // 不能弹通知：不推进 lastSeq，稍后重连重试

    /** 解析完成的一条 `event: push`。id 来自 SSE `id:` 行（无则 -1），data 为 data 行拼接。 */
    static final class Event {
        final long id;
        final String data;

        Event(long id, String data) {
            this.id = id;
            this.data = data;
        }
    }

    /**
     * 增量 SSE 解析器：每读一行调用 {@link #feed(String)}；空行结束一个事件，
     * 仅当当前事件名为 {@code push} 且有 data 时返回事件，否则返回 null。
     */
    static final class SseParser {
        private String eventName = "";
        private final StringBuilder data = new StringBuilder();
        private boolean hasData;
        private long id = -1L;

        Event feed(String line) {
            if (line == null) {
                return null;
            }
            if (line.isEmpty()) {
                Event out = null;
                if (EVENT_PUSH.equals(eventName) && hasData) {
                    out = new Event(id, data.toString());
                }
                reset();
                return out;
            }
            char first = line.charAt(0);
            if (first == ':') {
                return null; // 注释 / 心跳（": ping"）
            }
            int colon = line.indexOf(':');
            String field = colon < 0 ? line : line.substring(0, colon);
            String value = colon < 0 ? "" : line.substring(colon + 1);
            if (value.startsWith(" ")) {
                value = value.substring(1);
            }
            if ("event".equals(field)) {
                eventName = value;
            } else if ("data".equals(field)) {
                if (hasData) {
                    data.append('\n');
                }
                data.append(value);
                hasData = true;
            } else if ("id".equals(field)) {
                long v = parseLong(value, -1L);
                if (v >= 0) {
                    id = v;
                }
            }
            return null;
        }

        void reset() {
            eventName = "";
            data.setLength(0);
            hasData = false;
            id = -1L;
        }
    }

    /** 宽松解析非负 long；非法返回 fallback。 */
    static long parseLong(String s, long fallback) {
        if (s == null) {
            return fallback;
        }
        String t = s.trim();
        if (t.isEmpty() || t.length() > 18) {
            return fallback;
        }
        for (int i = 0; i < t.length(); i++) {
            char c = t.charAt(i);
            if (c < '0' || c > '9') {
                return fallback;
            }
        }
        try {
            return Long.parseLong(t);
        } catch (Exception e) {
            return fallback;
        }
    }

    /** seq 有效且大于已处理游标才处理（去重 + 回放旧事件忽略）。 */
    static boolean isProcessable(long seq, long lastSeq) {
        return seq >= 0 && seq > lastSeq;
    }

    /**
     * 事件处理决策（PUSH_CONTRACT §8）：
     *  - seq <= lastSeq → SKIP；
     *  - !canPost → WAIT_PERMISSION（不推进 lastSeq，稍后重连重试）；
     *  - MainActivity.isForeground && uiActive → SUPPRESS（不弹但推进，Web 会弹）；
     *  - 其余 → NOTIFY。
     */
    static int decide(long seq, long lastSeq, boolean canPost, boolean appForeground, boolean uiActive) {
        if (!isProcessable(seq, lastSeq)) {
            return DECISION_SKIP;
        }
        if (!canPost) {
            return DECISION_WAIT_PERMISSION;
        }
        if (appForeground && uiActive) {
            return DECISION_SUPPRESS;
        }
        return DECISION_NOTIFY;
    }

    /** 通知 ID：由 conversationId 稳定派生（6000–6999）；空串（测试通知）固定 6000。 */
    static int notificationIdFor(String conversationId) {
        String c = sanitizeConversationId(conversationId);
        if (c.isEmpty()) {
            return NOTIF_ID_TEST;
        }
        int h = c.hashCode() & 0x7fffffff;
        return NOTIF_ID_BASE + (h % NOTIF_ID_SPAN);
    }

    /** 清洗 conversationId：去首尾空白、去控制字符、限长 128。 */
    static String sanitizeConversationId(String raw) {
        if (raw == null) {
            return "";
        }
        StringBuilder sb = new StringBuilder(Math.min(raw.length(), 128));
        for (int i = 0; i < raw.length() && sb.length() < 128; i++) {
            char c = raw.charAt(i);
            if (c >= 0x20 && c != 0x7f) {
                sb.append(c);
            }
        }
        return sb.toString().trim();
    }

    /** deviceKey 校验：^[A-Za-z0-9._-]{8,80}$（与服务端 /api/client/push/devices 一致）。 */
    static boolean validDeviceKey(String key) {
        if (key == null) {
            return false;
        }
        int n = key.length();
        if (n < 8 || n > 80) {
            return false;
        }
        for (int i = 0; i < n; i++) {
            char c = key.charAt(i);
            boolean ok = (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z')
                    || (c >= '0' && c <= '9') || c == '.' || c == '_' || c == '-';
            if (!ok) {
                return false;
            }
        }
        return true;
    }

    /** 设备 token 校验：base64url 风格不透明串（16–256 位）。 */
    static boolean validToken(String token) {
        if (token == null) {
            return false;
        }
        int n = token.length();
        if (n < 16 || n > 256) {
            return false;
        }
        for (int i = 0; i < n; i++) {
            char c = token.charAt(i);
            boolean ok = (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z')
                    || (c >= '0' && c <= '9') || c == '-' || c == '_' || c == '.' || c == '=';
            if (!ok) {
                return false;
            }
        }
        return true;
    }

    /** 指数退避：2s → 4s → … → 30s（封顶）。 */
    static long nextBackoff(long current) {
        if (current < BACKOFF_INITIAL_MS) {
            return BACKOFF_INITIAL_MS;
        }
        long next = current * 2L;
        return Math.min(next, BACKOFF_MAX_MS);
    }

    /** origin 归一化：scheme://host:port（默认端口补全，小写）；非法返回 null。 */
    static String originOf(String url) {
        if (url == null) {
            return null;
        }
        try {
            URI u = new URI(url.trim());
            String scheme = u.getScheme();
            String host = u.getHost();
            if (scheme == null || host == null || host.isEmpty()) {
                return null;
            }
            scheme = scheme.toLowerCase(Locale.ROOT);
            host = host.toLowerCase(Locale.ROOT);
            int port = u.getPort();
            if (port == -1) {
                if ("https".equals(scheme)) {
                    port = 443;
                } else if ("http".equals(scheme)) {
                    port = 80;
                } else {
                    return null;
                }
            }
            if (port <= 0 || port > 65535) {
                return null;
            }
            return scheme + "://" + host + ":" + port;
        } catch (Exception e) {
            return null;
        }
    }
}
