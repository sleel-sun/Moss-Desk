package com.moosdesk.cs;

/**
 * PushProtocol 的纯 JVM 单测（不依赖 Android / JUnit / 外部库）。
 *
 * 运行（见 clients/android/verify/run_push_tests.sh）：
 *   javac -d <out> app/src/main/java/com/moosdesk/cs/PushProtocol.java verify/PushProtocolTest.java
 *   java -cp <out> com.moosdesk.cs.PushProtocolTest
 *
 * 覆盖：SSE 行解析（ping/注释/多行 data/非 push 事件/空行）、seq 去重与决策矩阵、
 * 通知 ID 派生、deviceKey/token 校验、退避、origin 归一化、conversationId 清洗。
 */
public final class PushProtocolTest {
    private static int passed;
    private static int failed;

    private static void check(boolean cond, String name) {
        if (cond) {
            passed++;
        } else {
            failed++;
            System.out.println("FAIL: " + name);
        }
    }

    private static void eq(Object actual, Object expected, String name) {
        boolean ok = expected == null ? actual == null : expected.equals(actual);
        if (ok) {
            passed++;
        } else {
            failed++;
            System.out.println("FAIL: " + name + " (expected=" + expected + ", actual=" + actual + ")");
        }
    }

    private static PushProtocol.Event feedAll(PushProtocol.SseParser p, String... lines) {
        PushProtocol.Event last = null;
        for (String line : lines) {
            PushProtocol.Event ev = p.feed(line);
            if (ev != null) {
                last = ev;
            }
        }
        return last;
    }

    public static void main(String[] args) {
        sseParser();
        decisions();
        notificationIds();
        validators();
        backoffAndSeq();
        originAndSanitize();

        System.out.println("PushProtocolTest: " + passed + " passed, " + failed + " failed");
        if (failed > 0) {
            System.exit(1);
        }
    }

    private static void sseParser() {
        PushProtocol.SseParser p = new PushProtocol.SseParser();

        // 心跳注释与空行不产生事件
        check(feedAll(p, ": ping", "", ": keepalive", "") == null, "ping/comment ignored");

        // 标准 push 事件
        PushProtocol.Event ev = feedAll(p,
                "id: 12",
                "event: push",
                "data: {\"seq\":12,\"title\":\"t\",\"body\":\"b\",\"conversationId\":\"c1\"}",
                "");
        check(ev != null, "standard push event emitted");
        if (ev != null) {
            eq(ev.id, 12L, "id parsed");
            eq(ev.data, "{\"seq\":12,\"title\":\"t\",\"body\":\"b\",\"conversationId\":\"c1\"}", "data parsed");
        }

        // 多行 data 以 \n 拼接
        ev = feedAll(p,
                "id: 13",
                "event: push",
                "data: line1",
                "data: line2",
                "");
        check(ev != null, "multiline data emitted");
        if (ev != null) {
            eq(ev.data, "line1\nline2", "multiline data joined");
        }

        // 非 push 事件（如 ready / hello）忽略，但会重置事件缓存
        check(feedAll(p, "event: ready", "data: {\"ok\":true}", "") == null, "non-push event ignored");

        // data 后没有空行 → 不发射（挂起）
        check(feedAll(p, "event: push", "data: x") == null, "event without blank line not emitted");
        // 随后的空行才结束这个挂起的事件
        PushProtocol.Event pending = p.feed("");
        check(pending != null && "x".equals(pending.data), "pending event emitted once blank line arrives");

        // 空行之后缓存已清空：下一个空行不再重复发射
        check(p.feed("") == null, "blank line after reset emits nothing");

        // 字段无空格（data:xxx）与字段名之外的冒号
        ev = feedAll(p, "event:push", "data:{\"a\":\"x:y\"}", "");
        check(ev != null, "no-space fields accepted");
        if (ev != null) {
            eq(ev.data, "{\"a\":\"x:y\"}", "colon preserved in data");
            eq(ev.id, -1L, "missing id = -1");
        }

        // 非数字 id 忽略（id 保持 -1），但事件仍可发射
        ev = feedAll(p, "id: abc", "event: push", "data: {}", "");
        check(ev != null, "bad id still emits");
        if (ev != null) {
            eq(ev.id, -1L, "non-numeric id ignored");
        }

        // 未知 SSE 字段（retry 等）忽略
        check(feedAll(p, "retry: 3000", "event: push", "data: d", "").data.equals("d"), "unknown field ignored");

        // 只有 event: push 没有 data → 不发射
        check(feedAll(p, "event: push", "") == null, "push without data not emitted");
    }

    private static void decisions() {
        // 去重：seq <= lastSeq 跳过
        eq(PushProtocol.decide(5, 5, true, false, false), PushProtocol.DECISION_SKIP, "seq == lastSeq skip");
        eq(PushProtocol.decide(4, 5, true, false, false), PushProtocol.DECISION_SKIP, "seq < lastSeq skip");
        eq(PushProtocol.decide(-1, 0, true, false, false), PushProtocol.DECISION_SKIP, "invalid seq skip");

        // 无通知权限优先于前台抑制：不弹也不推进
        eq(PushProtocol.decide(6, 5, false, true, true), PushProtocol.DECISION_WAIT_PERMISSION,
                "!canPost wins over foreground suppress");
        eq(PushProtocol.decide(6, 5, false, false, false), PushProtocol.DECISION_WAIT_PERMISSION,
                "!canPost in background waits");

        // 前台且 Web 活跃 → 抑制（推进 lastSeq，由 Web 弹）
        eq(PushProtocol.decide(6, 5, true, true, true), PushProtocol.DECISION_SUPPRESS, "fg + uiActive suppress");
        // 前台但 Web 未活跃（未登录/不可见）→ 正常弹
        eq(PushProtocol.decide(6, 5, true, true, false), PushProtocol.DECISION_NOTIFY, "fg + !uiActive notify");
        // 后台 → 正常弹
        eq(PushProtocol.decide(6, 5, true, false, true), PushProtocol.DECISION_NOTIFY, "background notify");
        eq(PushProtocol.decide(6, 5, true, false, false), PushProtocol.DECISION_NOTIFY, "background !ui notify");
        // 推进后的下一条
        eq(PushProtocol.decide(7, 6, true, false, false), PushProtocol.DECISION_NOTIFY, "next seq notify");
    }

    private static void notificationIds() {
        eq(PushProtocol.notificationIdFor(""), PushProtocol.NOTIF_ID_TEST, "empty conversationId = test id");
        eq(PushProtocol.notificationIdFor(null), PushProtocol.NOTIF_ID_TEST, "null conversationId = test id");
        eq(PushProtocol.notificationIdFor("   "), PushProtocol.NOTIF_ID_TEST, "blank conversationId = test id");

        int a1 = PushProtocol.notificationIdFor("conv-abc-123");
        int a2 = PushProtocol.notificationIdFor("conv-abc-123");
        eq(a1, a2, "notification id stable for same conversation");
        check(a1 >= PushProtocol.NOTIF_ID_BASE && a1 < PushProtocol.NOTIF_ID_BASE + PushProtocol.NOTIF_ID_SPAN,
                "notification id inside 6000-6999");

        int b = PushProtocol.notificationIdFor("conv-xyz-999");
        check(a1 != b, "different conversations get different ids (likely)");

        // 与其它通知区间不重叠：< 6000 的不会由本函数产生
        check(PushProtocol.NOTIF_ID_BASE > 5799, "message push ids don't collide with page notifications");
        check(PushProtocol.FGS_NOTIFICATION_ID == 7001, "FGS notification id fixed 7001");
        check(PushProtocol.FGS_NOTIFICATION_ID >= PushProtocol.NOTIF_ID_BASE + PushProtocol.NOTIF_ID_SPAN,
                "FGS id outside message range");
    }

    private static void validators() {
        check(PushProtocol.validDeviceKey("abcdefgh"), "deviceKey 8 chars ok");
        check(PushProtocol.validDeviceKey("aB0._-xyz"), "deviceKey allowed punct ok");
        check(!PushProtocol.validDeviceKey("short"), "deviceKey too short rejected");
        check(!PushProtocol.validDeviceKey("has space 123"), "deviceKey space rejected");
        check(!PushProtocol.validDeviceKey("bad/slash123"), "deviceKey slash rejected");
        check(!PushProtocol.validDeviceKey(null), "deviceKey null rejected");
        StringBuilder longKey = new StringBuilder();
        for (int i = 0; i < 81; i++) {
            longKey.append('a');
        }
        check(!PushProtocol.validDeviceKey(longKey.toString()), "deviceKey >80 rejected");
        check(PushProtocol.validDeviceKey(longKey.substring(0, 80)), "deviceKey 80 ok");

        check(PushProtocol.validToken("0123456789abcdef"), "token 16 chars ok");
        check(PushProtocol.validToken("Ab0-_=.0123456789abcdef"), "token allowed chars ok");
        check(!PushProtocol.validToken("short123"), "token too short rejected");
        check(!PushProtocol.validToken("0123456789abcde!"), "token bad char rejected");
        StringBuilder longTok = new StringBuilder();
        for (int i = 0; i < 257; i++) {
            longTok.append('A');
        }
        check(!PushProtocol.validToken(longTok.toString()), "token >256 rejected");
        check(PushProtocol.validToken(longTok.substring(0, 256)), "token 256 ok");
        check(!PushProtocol.validToken(null), "token null rejected");
    }

    private static void backoffAndSeq() {
        eq(PushProtocol.nextBackoff(0), 2000L, "backoff from 0 = 2000");
        eq(PushProtocol.nextBackoff(1000), 2000L, "backoff below initial = 2000");
        eq(PushProtocol.nextBackoff(2000), 4000L, "backoff 2000→4000");
        eq(PushProtocol.nextBackoff(4000), 8000L, "backoff 4000→8000");
        eq(PushProtocol.nextBackoff(8000), 16000L, "backoff 8000→16000");
        eq(PushProtocol.nextBackoff(16000), 30000L, "backoff 16000→30000 (cap)");
        eq(PushProtocol.nextBackoff(30000), 30000L, "backoff capped at 30000");
        eq(PushProtocol.nextBackoff(29000), 30000L, "backoff 29000→30000");

        check(PushProtocol.isProcessable(1, 0), "seq 1 > 0 processable");
        check(!PushProtocol.isProcessable(0, 0), "seq 0 not processable");
        check(!PushProtocol.isProcessable(-5, 0), "negative seq not processable");
        check(PushProtocol.isProcessable(100, 99), "seq 100 > 99 processable");

        eq(PushProtocol.parseLong("12", -1L), 12L, "parseLong plain");
        eq(PushProtocol.parseLong(" 7 ", -1L), 7L, "parseLong trimmed");
        eq(PushProtocol.parseLong("abc", -1L), -1L, "parseLong non-numeric");
        eq(PushProtocol.parseLong("-3", -1L), -1L, "parseLong negative rejected");
        eq(PushProtocol.parseLong("", -1L), -1L, "parseLong empty");
        eq(PushProtocol.parseLong(null, -1L), -1L, "parseLong null");
    }

    private static void originAndSanitize() {
        eq(PushProtocol.originOf("https://Example.COM"), "https://example.com:443", "origin https default port");
        eq(PushProtocol.originOf("http://127.0.0.1:4310/app?x=1#f"), "http://127.0.0.1:4310",
                "origin http with port and path");
        eq(PushProtocol.originOf("http://host.local"), "http://host.local:80", "origin http default 80");
        eq(PushProtocol.originOf("https://moos.rust.eu.org/"), "https://moos.rust.eu.org:443", "origin trailing slash");
        check(PushProtocol.originOf("ftp://example.com") == null, "origin non-http null");
        check(PushProtocol.originOf("not a url") == null, "origin malformed null");
        check(PushProtocol.originOf(null) == null, "origin null");

        eq(PushProtocol.sanitizeConversationId("  conv-1  "), "conv-1", "sanitize trim");
        eq(PushProtocol.sanitizeConversationId("a\u0000b\u0007c"), "abc", "sanitize strips control chars");
        eq(PushProtocol.sanitizeConversationId(null), "", "sanitize null");
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < 300; i++) {
            sb.append('x');
        }
        eq(PushProtocol.sanitizeConversationId(sb.toString()).length(), 128, "sanitize max 128");
    }
}
