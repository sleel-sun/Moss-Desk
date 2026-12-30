package com.moosdesk.cs;

import java.util.List;
import java.util.TimeZone;

/**
 * 纯 Java 逻辑单测（不依赖 Android / JUnit / 外部库）：
 * SseParser（/api/events 事件流解析）、Format（时间/数字/头像/URL/标签 等格式化）、
 * MarkdownParser（知识库原生 Markdown 解析）。
 *
 * 运行（见 clients/android/verify/run_logic_tests.sh）：
 *   javac -d <out> app/src/main/java/com/moosdesk/cs/{SseParser,Format,MarkdownParser}.java verify/LogicTest.java
 *   java -cp <out> com.moosdesk.cs.LogicTest
 */
public final class LogicTest {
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

    public static void main(String[] args) {
        TimeZone.setDefault(TimeZone.getTimeZone("Asia/Shanghai"));
        sse();
        markdown();
        markdownInline();
        formatTime();
        formatNumbers();
        formatText();
        formatUrlAndTags();
        System.out.println("LogicTest: " + passed + " passed, " + failed + " failed");
        if (failed > 0) {
            System.exit(1);
        }
    }

    // ------------------------------------------------------------------ SSE
    private static void sse() {
        SseParser p = new SseParser();
        check(p.feed(": connected") == null, "sse comment ignored");
        check(p.feed(": ping") == null, "sse ping ignored");
        check(p.feed("") == null, "sse blank with no data -> null");

        check(p.feed("event: conversation.updated") == null, "sse event line buffered");
        check(p.feed("data: {\"id\":\"c1\"}") == null, "sse data line buffered");
        check(p.feed("id: 42") == null, "sse id line buffered");
        SseParser.Event ev = p.feed("");
        check(ev != null, "sse dispatch on blank line");
        if (ev != null) {
            eq(ev.name, "conversation.updated", "sse event name");
            eq(ev.data, "{\"id\":\"c1\"}", "sse data single line");
            eq(ev.id, "42", "sse id captured");
        }
        // 事件分发后状态重置
        check(p.feed("event: message") == null, "sse next event buffered");
        check(p.feed("data: hi") == null, "sse next data buffered");
        SseParser.Event ev2 = p.feed("");
        check(ev2 != null && "message".equals(ev2.name) && "hi".equals(ev2.data) && "".equals(ev2.id),
                "sse state reset after dispatch");

        // 默认事件名 = message
        SseParser p2 = new SseParser();
        p2.feed("data: hello");
        SseParser.Event e3 = p2.feed("");
        check(e3 != null && "message".equals(e3.name), "sse default event name message");

        // 多行 data 以 \n 连接
        SseParser p3 = new SseParser();
        p3.feed("data: line1");
        p3.feed("data: line2");
        p3.feed("data: line3");
        SseParser.Event e4 = p3.feed("");
        eq(e4 == null ? null : e4.data, "line1\nline2\nline3", "sse multiline data joined");

        // 冒号后只去掉一个空格；无冒号字段按空值处理
        SseParser p4 = new SseParser();
        p4.feed("data:  two spaces");
        SseParser.Event e5 = p4.feed("");
        eq(e5 == null ? null : e5.data, " two spaces", "sse strips one leading space only");

        // 仅 event 行 + 空行：没有 data 不分发
        SseParser p5 = new SseParser();
        p5.feed("event: message");
        check(p5.feed("") == null, "sse event without data not dispatched");

        // reset 清空缓冲
        SseParser p6 = new SseParser();
        p6.feed("data: stale");
        p6.reset();
        check(p6.feed("") == null, "sse reset clears buffered data");

        // feed(null) 触发一次分发
        SseParser p7 = new SseParser();
        p7.feed("event: message");
        p7.feed("data: {\"x\":1}");
        SseParser.Event e6 = p7.feed(null);
        check(e6 != null && "{\"x\":1}".equals(e6.data), "sse feed(null) dispatches");

        // 未知字段 / retry 忽略
        SseParser p8 = new SseParser();
        p8.feed("retry: 5000");
        p8.feed("foo: bar");
        p8.feed("data: ok");
        SseParser.Event e7 = p8.feed("");
        check(e7 != null && "ok".equals(e7.data), "sse unknown fields ignored");
    }

    // ------------------------------------------------------------------ Markdown 块
    private static void markdown() {
        check(MarkdownParser.parse(null).isEmpty(), "md null -> empty");
        check(MarkdownParser.parse("").isEmpty(), "md empty -> empty");

        List<MarkdownParser.Block> b = MarkdownParser.parse("# 标题\n\n## 二级\n\n### 三级\n\n正文一段。");
        eq(b.size(), 4, "md heading+para block count");
        eq(b.get(0).type, MarkdownParser.TYPE_H1, "md h1 type");
        eq(b.get(0).text, "标题", "md h1 text");
        eq(b.get(1).type, MarkdownParser.TYPE_H2, "md h2 type");
        eq(b.get(1).text, "二级", "md h2 text");
        eq(b.get(2).type, MarkdownParser.TYPE_H3, "md h3 type");
        eq(b.get(2).text, "三级", "md h3 text");
        eq(b.get(3).type, MarkdownParser.TYPE_PARAGRAPH, "md paragraph type");
        eq(b.get(3).text, "正文一段。", "md paragraph text");

        // 段落内保留软换行；空行分段
        List<MarkdownParser.Block> p2 = MarkdownParser.parse("第一行\n第二行\n\n第二段");
        eq(p2.size(), 2, "md soft break vs blank line");
        eq(p2.get(0).text, "第一行\n第二行", "md soft break kept");
        eq(p2.get(1).text, "第二段", "md second paragraph");

        // 无序列表（-/星号/+）
        List<MarkdownParser.Block> ul = MarkdownParser.parse("- 甲\n- 乙\n\n* 丙\n\n+ 丁");
        eq(ul.size(), 4, "md ul count");
        eq(ul.get(0).type, MarkdownParser.TYPE_UL, "md ul type");
        eq(ul.get(0).text, "甲", "md ul item");
        eq(ul.get(3).text, "丁", "md ul plus item");

        // 有序列表：记录序号
        List<MarkdownParser.Block> ol = MarkdownParser.parse("1. 第一步\n2. 第二步\n12. 第十二步");
        eq(ol.size(), 3, "md ol count");
        eq(ol.get(0).type, MarkdownParser.TYPE_OL, "md ol type");
        eq(ol.get(0).order, 1, "md ol order 1");
        eq(ol.get(1).text, "第二步", "md ol text");
        eq(ol.get(2).order, 12, "md ol order 12");
        eq(ol.get(2).text, "第十二步", "md ol order-12 text");

        // 2026. 不是有序列表（超过 3 位数字）
        List<MarkdownParser.Block> notOl = MarkdownParser.parse("2026. 年度计划");
        eq(notOl.get(0).type, MarkdownParser.TYPE_PARAGRAPH, "md 4-digit not ordered");

        // 代码块（含未闭合围栏）
        List<MarkdownParser.Block> code = MarkdownParser.parse("前文\n\n```\nline1\nline2\n```\n\n后文");
        eq(code.size(), 3, "md code block count");
        eq(code.get(1).type, MarkdownParser.TYPE_CODE, "md code type");
        eq(code.get(1).text, "line1\nline2", "md code body");
        List<MarkdownParser.Block> unclosed = MarkdownParser.parse("```\nno end");
        eq(unclosed.size(), 1, "md unclosed fence count");
        eq(unclosed.get(0).type, MarkdownParser.TYPE_CODE, "md unclosed fence still code");
        eq(unclosed.get(0).text, "no end", "md unclosed fence body");

        // 引用块（多行合并）
        List<MarkdownParser.Block> q = MarkdownParser.parse("> 引用一\n> 引用二");
        eq(q.size(), 1, "md quote count");
        eq(q.get(0).type, MarkdownParser.TYPE_QUOTE, "md quote type");
        eq(q.get(0).text, "引用一\n引用二", "md quote multiline");

        // CRLF 归一化
        List<MarkdownParser.Block> crlf = MarkdownParser.parse("# A\r\n\r\nB");
        eq(crlf.size(), 2, "md crlf blocks");
        eq(crlf.get(0).text, "A", "md crlf heading");
        eq(crlf.get(1).text, "B", "md crlf paragraph");
    }

    // ------------------------------------------------------------------ Markdown 行内
    private static void markdownInline() {
        check(MarkdownParser.inline("").isEmpty(), "md inline empty");
        check(MarkdownParser.inline("plain text").isEmpty(), "md inline plain no spans");

        String bold = "a **bold** b";
        List<MarkdownParser.Span> s1 = MarkdownParser.inline(bold);
        eq(s1.size(), 1, "md bold span count");
        eq(s1.get(0).kind, MarkdownParser.SPAN_BOLD, "md bold kind");
        eq(bold.substring(s1.get(0).start, s1.get(0).end), "bold", "md bold content range");

        String code = "use `mvn test` here";
        List<MarkdownParser.Span> s2 = MarkdownParser.inline(code);
        eq(s2.size(), 1, "md code span count");
        eq(s2.get(0).kind, MarkdownParser.SPAN_CODE, "md code kind");
        eq(code.substring(s2.get(0).start, s2.get(0).end), "mvn test", "md code content range");

        String link = "see [文档](https://example.com/a) now";
        List<MarkdownParser.Span> s3 = MarkdownParser.inline(link);
        eq(s3.size(), 1, "md link span count");
        eq(s3.get(0).kind, MarkdownParser.SPAN_LINK, "md link kind");
        eq(link.substring(s3.get(0).start, s3.get(0).end), "文档", "md link label range");
        eq(s3.get(0).url, "https://example.com/a", "md link url");

        // 多个 span 按出现顺序
        String mixed = "**粗** 和 `码` 与 [链](https://x.test)";
        List<MarkdownParser.Span> s4 = MarkdownParser.inline(mixed);
        eq(s4.size(), 3, "md mixed span count");
        eq(s4.get(0).kind, MarkdownParser.SPAN_BOLD, "md mixed 0 bold");
        eq(s4.get(1).kind, MarkdownParser.SPAN_CODE, "md mixed 1 code");
        eq(s4.get(2).kind, MarkdownParser.SPAN_LINK, "md mixed 2 link");
        eq(s4.get(0).start < s4.get(1).start && s4.get(1).start < s4.get(2).start, true, "md spans ordered");

        // 未闭合标记按字面量（不产生 span）
        check(MarkdownParser.inline("**未闭合").isEmpty(), "md unclosed bold no span");
        check(MarkdownParser.inline("`未闭合").isEmpty(), "md unclosed code no span");
        check(MarkdownParser.inline("[无链接]( )").isEmpty(), "md empty url no link span");
        check(MarkdownParser.inline("[文本]").isEmpty(), "md bracket without url no span");

        // 标记间为空（**** / ``）不产生 span
        check(MarkdownParser.inline("****").isEmpty(), "md empty bold no span");
        check(MarkdownParser.inline("``").isEmpty(), "md empty code no span");
    }

    // ------------------------------------------------------------------ 时间格式化
    private static void formatTime() {
        check(Format.parseIso(null) < 0, "iso null -> -1");
        check(Format.parseIso("") < 0, "iso empty -> -1");
        check(Format.parseIso("2026-12-29") < 0, "iso date-only -> -1");
        check(Format.parseIso("2026-12-29T10:00:00Z") > 0, "iso Z parsed");
        eq(Format.parseIso("2026-12-29T18:00:00+08:00"), Format.parseIso("2026-12-29T10:00:00Z"),
                "iso +08:00 equals Z");
        eq(Format.parseIso("2026-12-29T10:00:00.500Z") - Format.parseIso("2026-12-29T10:00:00Z"), 500L,
                "iso millis parsed");
        eq(Format.parseIso("2026-12-29T10:00:00-05:00"), Format.parseIso("2026-12-29T15:00:00Z"),
                "iso negative offset");

        // 固定 now：2026-12-29 10:00 +08:00（周二）
        long now = Format.parseIso("2026-12-29T10:00:00+08:00");
        eq(Format.listTime("2026-12-29T09:05:00+08:00", now), "09:05", "listTime today HH:mm");
        eq(Format.listTime("2026-12-20T09:05:00+08:00", now), "12/20", "listTime same year M/D");
        eq(Format.listTime("2025-12-20T09:05:00+08:00", now), "2025/12/20", "listTime other year Y/M/D");
        eq(Format.listTime("bad", now), "", "listTime invalid -> empty");

        eq(Format.clock("2026-12-29T09:05:00+08:00"), "09:05", "clock HH:mm");
        eq(Format.clock("bad"), "", "clock invalid -> empty");

        eq(Format.dayDivider("2026-12-29T00:01:00+08:00", now), "今天", "dayDivider today");
        eq(Format.dayDivider("2026-12-28T23:59:00+08:00", now), "昨天", "dayDivider yesterday");
        eq(Format.dayDivider("2026-12-20T09:05:00+08:00", now), "12月20日", "dayDivider same year");
        eq(Format.dayDivider("2025-12-20T09:05:00+08:00", now), "2025年12月20日", "dayDivider other year");
        eq(Format.dayDivider("bad", now), "", "dayDivider invalid -> empty");

        eq(Format.dayDiff(now, now), 0L, "dayDiff same instant");
        eq(Format.dayDiff(Format.parseIso("2026-12-28T23:59:00+08:00"), now), 1L, "dayDiff yesterday");
        eq(Format.dayDiff(Format.parseIso("2026-12-29T00:00:00+08:00"), now), 0L, "dayDiff same day start");

        eq(Format.relativeTime("2026-12-29T09:59:30+08:00", now), "刚刚", "relative 30s ago");
        eq(Format.relativeTime("2026-12-29T09:55:00+08:00", now), "5 分钟前", "relative 5 min ago");
        eq(Format.relativeTime("2026-12-29T07:00:00+08:00", now), "3 小时前", "relative 3 hours ago");
        eq(Format.relativeTime("2026-12-28T10:00:00+08:00", now), "昨天", "relative 1 day ago");
        eq(Format.relativeTime("2026-12-26T10:00:00+08:00", now), "3 天前", "relative 3 days ago");
        eq(Format.relativeTime("2026-12-19T10:00:00+08:00", now), "12月19日", "relative same year date");
        eq(Format.relativeTime("2025-11-24T10:00:00+08:00", now), "2025年11月24日", "relative other year date");

        eq(Format.recentDay("2026-12-29T00:00:00+08:00", now), "今天", "recentDay today");
        eq(Format.recentDay("2026-12-28T08:00:00+08:00", now), "昨天", "recentDay yesterday");
        eq(Format.recentDay("2026-12-20T08:00:00+08:00", now), "12月20日", "recentDay earlier");

        eq(Format.fullDate("2026-12-29T09:05:00+08:00"), "2026年12月29日 09:05", "fullDate format");
        eq(Format.formatIso(Format.parseIso("2026-12-29T10:00:00.500Z"), "UTC"), "2026-12-29T10:00:00.500Z",
                "formatIso roundtrip UTC");
    }

    // ------------------------------------------------------------------ 数字/统计文案
    private static void formatNumbers() {
        eq(Format.fileSize(0), "", "fileSize 0 -> empty");
        eq(Format.fileSize(860), "860 B", "fileSize bytes");
        eq(Format.fileSize(1024), "1.0 KB", "fileSize 1 KB");
        eq(Format.fileSize(5 * 1024), "5.0 KB", "fileSize 5 KB");
        eq(Format.fileSize(12700), "12 KB", "fileSize >=10KB rounds");
        eq(Format.fileSize(3L * 1024 * 1024), "3.0 MB", "fileSize MB");

        eq(Format.duration(45), "45 秒", "duration seconds");
        eq(Format.duration(200), "3 分 20 秒", "duration minutes+seconds");
        eq(Format.duration(120), "2 分钟", "duration whole minutes");
        eq(Format.duration(7500), "2 小时 5 分", "duration hours+minutes");
        eq(Format.duration(7200), "2 小时", "duration whole hours");
        eq(Format.duration(-5), "0 秒", "duration negative clamps 0");

        eq(Format.percent(0.8487, 1), "84.9%", "percent 1 digit");
        eq(Format.percent(1.0, 0), "100%", "percent 0 digits");
        eq(Format.deltaPercent(0.054), "+5.4%", "deltaPercent positive");
        eq(Format.deltaPercent(-0.003), "-0.3%", "deltaPercent negative");
        eq(Format.deltaPercent(0.0), "0.0%", "deltaPercent zero");
        eq(Format.csat(4.642), "4.6", "csat 1 digit");

        eq(Format.number(0), "0", "number zero");
        eq(Format.number(1284), "1,284", "number thousands");
        eq(Format.number(12840), "12,840", "number ten-thousands");
        eq(Format.number(128400), "12.8 万", "number compact wan");
    }

    // ------------------------------------------------------------------ 文本/头像
    private static void formatText() {
        eq(Format.initials("林可"), "林", "initials CJK first char");
        eq(Format.initials("  "), "客", "initials blank fallback");
        eq(Format.initials(null), "客", "initials null fallback");
        eq(Format.initials("Alice Wang"), "AW", "initials two words");
        eq(Format.initials("lin"), "LI", "initials single word");
        eq(Format.initials("野径咖啡客服"), "野", "initials CJK longer");

        eq(Format.snippet("abcdefghij", 5), "abcde…", "snippet truncates");
        eq(Format.snippet("abc", 10), "abc", "snippet fits");
        eq(Format.snippet("hello   world\n foo", 0), "hello world foo", "snippet collapses whitespace");
        eq(Format.snippet(null, 5), "", "snippet null -> empty");
    }

    // ------------------------------------------------------------------ URL / 文件 / 标签
    private static void formatUrlAndTags() {
        check(Format.isAbsoluteUrl("https://a.test"), "isAbsoluteUrl https");
        check(Format.isAbsoluteUrl(" HTTP://a.test "), "isAbsoluteUrl case-insensitive http");
        check(!Format.isAbsoluteUrl("/api/files/1"), "isAbsoluteUrl relative false");
        check(!Format.isAbsoluteUrl(null), "isAbsoluteUrl null false");

        eq(Format.absoluteUrl("https://x.test/", "/api/files/1"), "https://x.test/api/files/1", "absoluteUrl joins slash");
        eq(Format.absoluteUrl("https://x.test", "assets/a.svg"), "https://x.test/assets/a.svg", "absoluteUrl adds slash");
        eq(Format.absoluteUrl("https://x.test", "https://y.test/z"), "https://y.test/z", "absoluteUrl absolute kept");
        eq(Format.absoluteUrl("https://x.test", "data:image/png;base64,AAA"), "data:image/png;base64,AAA",
                "absoluteUrl data kept");
        eq(Format.absoluteUrl("", "/x"), "/x", "absoluteUrl no base");
        eq(Format.absoluteUrl("https://x.test", ""), "", "absoluteUrl empty url");

        eq(Format.extension("photo.JPG"), "jpg", "extension lowercase");
        eq(Format.extension("a.b/c"), "", "extension path segment no ext");
        eq(Format.extension("noext"), "", "extension none");
        eq(Format.extension("file."), "", "extension trailing dot");
        eq(Format.extension(null), "", "extension null");

        eq(Format.safeFileName("a/b\\c"), "a_b_c", "safeFileName separators");
        eq(Format.safeFileName("..hidden"), "hidden", "safeFileName leading dots stripped");
        eq(Format.safeFileName(""), "file", "safeFileName empty fallback");
        eq(Format.safeFileName(null), "file", "safeFileName null fallback");
        eq(Format.safeFileName("report\u0000.pdf"), "report.pdf", "safeFileName control chars");
        StringBuilder longName = new StringBuilder();
        for (int i = 0; i < 120; i++) {
            longName.append('a');
        }
        eq(Format.safeFileName(longName.toString()).length(), 80, "safeFileName max 80");

        check(Format.validEmail("lin@wildway.coffee"), "validEmail normal");
        check(!Format.validEmail("a@b"), "validEmail domain without dot false");
        check(!Format.validEmail("@b.com"), "validEmail missing local false");
        check(!Format.validEmail("a@b."), "validEmail trailing dot domain false");
        check(!Format.validEmail("a b@c.com"), "validEmail space false");
        check(!Format.validEmail("a@@b.com"), "validEmail double at false");
        check(!Format.validEmail(null), "validEmail null false");

        eq(Format.parseTags("咖啡, 手冲，咖啡 ,  礼盒"), java.util.Arrays.asList("咖啡", "手冲", "礼盒"),
                "parseTags split/dedupe");
        check(Format.parseTags("").isEmpty(), "parseTags empty");
        check(Format.parseTags(null).isEmpty(), "parseTags null");
        List<String> many = Format.parseTags("a,b,c,d,e,f,g,h,i,j,k");
        eq(many.size(), 8, "parseTags max 8");
        StringBuilder tag = new StringBuilder();
        for (int i = 0; i < 30; i++) {
            tag.append('t');
        }
        eq(Format.parseTags(tag.toString()).get(0).length(), 20, "parseTags tag max 20");
    }
}
