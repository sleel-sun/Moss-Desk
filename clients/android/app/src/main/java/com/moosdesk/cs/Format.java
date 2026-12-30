package com.moosdesk.cs;

import java.text.SimpleDateFormat;
import java.util.Calendar;
import java.util.Date;
import java.util.Locale;
import java.util.TimeZone;

/**
 * 纯 Java 的展示格式化工具（JVM 可单测）：时间、文件大小、时长、百分比、URL、首字等。
 * 与网页端 src/lib/format.js 的文案保持一致。
 */
public final class Format {
    private static final long DAY_MS = 24L * 60 * 60 * 1000;

    private Format() {
    }

    // ------------------------------------------------------------------ 时间解析

    /**
     * 解析服务端 ISO-8601 时间串（2026-12-28T17:16:29.915Z / 带 ±08:00 偏移 / 无毫秒）。
     * 解析失败返回 -1。
     */
    public static long parseIso(String iso) {
        if (iso == null) {
            return -1L;
        }
        String s = iso.trim();
        if (s.length() < 19) {
            return -1L;
        }
        try {
            int year = Integer.parseInt(s.substring(0, 4));
            int month = Integer.parseInt(s.substring(5, 7));
            int day = Integer.parseInt(s.substring(8, 10));
            if (s.charAt(4) != '-' || s.charAt(7) != '-' || (s.charAt(10) != 'T' && s.charAt(10) != ' ')) {
                return -1L;
            }
            int hour = Integer.parseInt(s.substring(11, 13));
            int minute = Integer.parseInt(s.substring(14, 16));
            int second = Integer.parseInt(s.substring(17, 19));
            int millis = 0;
            int pos = 19;
            if (pos < s.length() && s.charAt(pos) == '.') {
                int end = pos + 1;
                while (end < s.length() && Character.isDigit(s.charAt(end))) {
                    end++;
                }
                String frac = s.substring(pos + 1, end);
                while (frac.length() < 3) {
                    frac += "0";
                }
                millis = Integer.parseInt(frac.substring(0, 3));
                pos = end;
            }
            int offsetMinutes = 0;
            if (pos < s.length()) {
                char z = s.charAt(pos);
                if (z == 'Z' || z == 'z') {
                    offsetMinutes = 0;
                } else if (z == '+' || z == '-') {
                    String tz = s.substring(pos + 1).replace(":", "");
                    if (tz.length() >= 2) {
                        int hh = Integer.parseInt(tz.substring(0, 2));
                        int mm = tz.length() >= 4 ? Integer.parseInt(tz.substring(2, 4)) : 0;
                        offsetMinutes = hh * 60 + mm;
                        if (z == '-') {
                            offsetMinutes = -offsetMinutes;
                        }
                    }
                }
            }
            Calendar cal = Calendar.getInstance(TimeZone.getTimeZone("UTC"), Locale.US);
            cal.clear();
            cal.set(year, month - 1, day, hour, minute, second);
            cal.set(Calendar.MILLISECOND, millis);
            return cal.getTimeInMillis() - offsetMinutes * 60_000L;
        } catch (Exception e) {
            return -1L;
        }
    }

    private static Calendar local(long epochMs) {
        Calendar cal = Calendar.getInstance();
        cal.setTimeInMillis(epochMs);
        return cal;
    }

    public static boolean sameDay(long a, long b) {
        Calendar ca = local(a);
        Calendar cb = local(b);
        return ca.get(Calendar.YEAR) == cb.get(Calendar.YEAR)
                && ca.get(Calendar.DAY_OF_YEAR) == cb.get(Calendar.DAY_OF_YEAR);
    }

    private static String pad2(int n) {
        return n < 10 ? "0" + n : String.valueOf(n);
    }

    /** 会话列表时间：今天 HH:mm，本年 M/D，跨年 YYYY/M/D。 */
    public static String listTime(String iso, long nowMs) {
        long t = parseIso(iso);
        if (t < 0) {
            return "";
        }
        Calendar c = local(t);
        Calendar now = local(nowMs);
        if (sameDay(t, nowMs)) {
            return pad2(c.get(Calendar.HOUR_OF_DAY)) + ":" + pad2(c.get(Calendar.MINUTE));
        }
        if (c.get(Calendar.YEAR) == now.get(Calendar.YEAR)) {
            return (c.get(Calendar.MONTH) + 1) + "/" + c.get(Calendar.DAY_OF_MONTH);
        }
        return c.get(Calendar.YEAR) + "/" + (c.get(Calendar.MONTH) + 1) + "/" + c.get(Calendar.DAY_OF_MONTH);
    }

    /** 气泡与详情里的时钟：HH:mm。 */
    public static String clock(String iso) {
        long t = parseIso(iso);
        if (t < 0) {
            return "";
        }
        Calendar c = local(t);
        return pad2(c.get(Calendar.HOUR_OF_DAY)) + ":" + pad2(c.get(Calendar.MINUTE));
    }

    /** 消息流日期分隔：今天 / 昨天 / M月D日 / YYYY年M月D日。 */
    public static String dayDivider(String iso, long nowMs) {
        long t = parseIso(iso);
        if (t < 0) {
            return "";
        }
        long diffDays = dayDiff(t, nowMs);
        if (diffDays == 0) {
            return "今天";
        }
        if (diffDays == 1) {
            return "昨天";
        }
        Calendar c = local(t);
        Calendar now = local(nowMs);
        String base = (c.get(Calendar.MONTH) + 1) + "月" + c.get(Calendar.DAY_OF_MONTH) + "日";
        return c.get(Calendar.YEAR) == now.get(Calendar.YEAR) ? base : c.get(Calendar.YEAR) + "年" + base;
    }

    /** 以本地日历日为单位的天数差（今天为 0，昨天为 1）。 */
    public static long dayDiff(long thenMs, long nowMs) {
        Calendar a = local(thenMs);
        Calendar b = local(nowMs);
        a.set(Calendar.HOUR_OF_DAY, 0);
        a.set(Calendar.MINUTE, 0);
        a.set(Calendar.SECOND, 0);
        a.set(Calendar.MILLISECOND, 0);
        b.set(Calendar.HOUR_OF_DAY, 0);
        b.set(Calendar.MINUTE, 0);
        b.set(Calendar.SECOND, 0);
        b.set(Calendar.MILLISECOND, 0);
        return Math.round((b.getTimeInMillis() - a.getTimeInMillis()) / (double) DAY_MS);
    }

    /** 完整时间：YYYY年M月D日 HH:mm。 */
    public static String fullDate(String iso) {
        long t = parseIso(iso);
        if (t < 0) {
            return "";
        }
        Calendar c = local(t);
        return c.get(Calendar.YEAR) + "年" + (c.get(Calendar.MONTH) + 1) + "月" + c.get(Calendar.DAY_OF_MONTH)
                + "日 " + pad2(c.get(Calendar.HOUR_OF_DAY)) + ":" + pad2(c.get(Calendar.MINUTE));
    }

    /** 相对时间：刚刚 / N 分钟前 / N 小时前 / 昨天 / N 天前 / M月D日 / YYYY年M月D日。 */
    public static String relativeTime(String iso, long nowMs) {
        long t = parseIso(iso);
        if (t < 0) {
            return "";
        }
        long diff = nowMs - t;
        long minutes = diff / 60000L;
        if (minutes < 1) {
            return "刚刚";
        }
        if (minutes < 60) {
            return minutes + " 分钟前";
        }
        long hours = minutes / 60;
        if (hours < 24) {
            return hours + " 小时前";
        }
        long days = hours / 24;
        if (days == 1) {
            return "昨天";
        }
        if (days < 7) {
            return days + " 天前";
        }
        Calendar c = local(t);
        Calendar now = local(nowMs);
        String base = (c.get(Calendar.MONTH) + 1) + "月" + c.get(Calendar.DAY_OF_MONTH) + "日";
        return c.get(Calendar.YEAR) == now.get(Calendar.YEAR) ? base : c.get(Calendar.YEAR) + "年" + base;
    }

    /** 今天 / 昨天 / M月D日（用于联系人最近活跃）。 */
    public static String recentDay(String iso, long nowMs) {
        long t = parseIso(iso);
        if (t < 0) {
            return "";
        }
        long diffDays = dayDiff(t, nowMs);
        if (diffDays == 0) {
            return "今天";
        }
        if (diffDays == 1) {
            return "昨天";
        }
        Calendar c = local(t);
        Calendar now = local(nowMs);
        String base = (c.get(Calendar.MONTH) + 1) + "月" + c.get(Calendar.DAY_OF_MONTH) + "日";
        return c.get(Calendar.YEAR) == now.get(Calendar.YEAR) ? base : c.get(Calendar.YEAR) + "年" + base;
    }

    // ------------------------------------------------------------------ 数字与文案

    /** 文件大小：860 B / 12.4 KB / 3.2 MB。 */
    public static String fileSize(long bytes) {
        if (bytes <= 0) {
            return "";
        }
        if (bytes < 1024) {
            return bytes + " B";
        }
        if (bytes < 1024 * 1024) {
            double kb = bytes / 1024.0;
            return (kb < 10 ? String.format(Locale.US, "%.1f", kb) : String.valueOf(Math.round(kb))) + " KB";
        }
        return String.format(Locale.US, "%.1f MB", bytes / 1024.0 / 1024.0);
    }

    /** 时长（秒 → 友好格式）：45 秒 / 3 分 20 秒 / 2 小时 5 分。 */
    public static String duration(double seconds) {
        long total = Math.max(0L, Math.round(seconds));
        if (total < 60) {
            return total + " 秒";
        }
        long mins = total / 60;
        long secs = total % 60;
        if (mins < 60) {
            return secs > 0 ? mins + " 分 " + secs + " 秒" : mins + " 分钟";
        }
        long hours = mins / 60;
        long rest = mins % 60;
        return rest > 0 ? hours + " 小时 " + rest + " 分" : hours + " 小时";
    }

    /** 百分比：0.8487 → 84.9%（digits 默认 0）。 */
    public static String percent(double ratio, int digits) {
        return String.format(Locale.US, "%." + Math.max(0, digits) + "f%%", ratio * 100.0);
    }

    /** 涨跌百分比：0.054 → +5.4%；-0.003 → -0.3%。 */
    public static String deltaPercent(double delta) {
        double v = delta * 100.0;
        String sign = v > 0 ? "+" : (v < 0 ? "-" : "");
        return sign + String.format(Locale.US, "%.1f%%", Math.abs(v));
    }

    /** CSAT：4.642 → 4.6。 */
    public static String csat(double value) {
        return String.format(Locale.US, "%.1f", value);
    }

    /** 紧凑数字：1284 → 1,284；12840 → 1.3 万（用于大数）。 */
    public static String number(long value) {
        if (value >= 100000) {
            return String.format(Locale.US, "%.1f 万", value / 10000.0);
        }
        StringBuilder sb = new StringBuilder();
        String s = String.valueOf(value);
        for (int i = 0; i < s.length(); i++) {
            if (i > 0 && (s.length() - i) % 3 == 0) {
                sb.append(',');
            }
            sb.append(s.charAt(i));
        }
        return sb.toString();
    }

    /** 头像首字：中文取末两字（≤2），英文取首字母。 */
    public static String initials(String name) {
        String text = name == null ? "" : name.trim();
        if (text.isEmpty()) {
            return "客";
        }
        if (containsCjk(text)) {
            StringBuilder cjk = new StringBuilder();
            for (int i = 0; i < text.length(); i++) {
                char c = text.charAt(i);
                if (Character.isWhitespace(c)) {
                    continue;
                }
                cjk.append(c);
            }
            if (cjk.length() == 0) {
                return "客";
            }
            return cjk.substring(0, 1);
        }
        String[] parts = text.split("\\s+");
        if (parts.length == 1) {
            return parts[0].substring(0, Math.min(2, parts[0].length())).toUpperCase(Locale.ROOT);
        }
        return (parts[0].substring(0, 1) + parts[parts.length - 1].substring(0, 1)).toUpperCase(Locale.ROOT);
    }

    private static boolean containsCjk(String s) {
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            if (c >= 0x3400 && c <= 0x9fff) {
                return true;
            }
        }
        return false;
    }

    /** 截断文本并加省略号（按字符数）。 */
    public static String snippet(String text, int max) {
        if (text == null) {
            return "";
        }
        String oneLine = text.replaceAll("\\s+", " ").trim();
        if (max <= 0 || oneLine.length() <= max) {
            return oneLine;
        }
        return oneLine.substring(0, max).trim() + "…";
    }

    // ------------------------------------------------------------------ URL

    public static boolean isAbsoluteUrl(String url) {
        if (url == null) {
            return false;
        }
        String u = url.trim().toLowerCase(Locale.ROOT);
        return u.startsWith("http://") || u.startsWith("https://");
    }

    /** 把服务端返回的相对地址（/api/files/x、/assets/x.svg）拼成绝对地址。 */
    public static String absoluteUrl(String base, String url) {
        if (url == null || url.isEmpty()) {
            return "";
        }
        String u = url.trim();
        if (isAbsoluteUrl(u) || u.startsWith("data:")) {
            return u;
        }
        if (base == null || base.isEmpty()) {
            return u;
        }
        String b = base.trim();
        while (b.endsWith("/")) {
            b = b.substring(0, b.length() - 1);
        }
        if (!u.startsWith("/")) {
            u = "/" + u;
        }
        return b + u;
    }

    /** 取文件扩展名（小写，不含点）；没有返回空串。 */
    public static String extension(String name) {
        if (name == null) {
            return "";
        }
        int slash = Math.max(name.lastIndexOf('/'), name.lastIndexOf('\\'));
        int dot = name.lastIndexOf('.');
        if (dot <= slash || dot == name.length() - 1) {
            return "";
        }
        return name.substring(dot + 1).toLowerCase(Locale.ROOT);
    }

    /** 安全文件名（去掉路径分隔符与控制字符）。 */
    public static String safeFileName(String name) {
        if (name == null) {
            return "file";
        }
        String s = name.replace('\\', '_').replace('/', '_').replace("\0", "").trim();
        s = s.replaceAll("[\\p{Cntrl}]", "");
        while (s.startsWith(".")) {
            s = s.substring(1);
        }
        if (s.isEmpty()) {
            return "file";
        }
        return s.length() > 80 ? s.substring(s.length() - 80) : s;
    }

    /** 邮箱语法校验（服务端同规则：本地@域名）。 */
    public static boolean validEmail(String email) {
        if (email == null) {
            return false;
        }
        String e = email.trim();
        int at = e.indexOf('@');
        if (at <= 0 || at != e.lastIndexOf('@') || at == e.length() - 1) {
            return false;
        }
        String domain = e.substring(at + 1);
        return !domain.startsWith(".") && !domain.endsWith(".") && domain.indexOf('.') > 0 && e.indexOf(' ') < 0;
    }

    /** 解析逗号分隔标签：去空、去重、最多 8 个。 */
    public static java.util.List<String> parseTags(String raw) {
        java.util.List<String> out = new java.util.ArrayList<>();
        if (raw == null) {
            return out;
        }
        String[] parts = raw.split("[,，]");
        for (String p : parts) {
            String t = p.trim();
            if (t.isEmpty()) {
                continue;
            }
            if (t.length() > 20) {
                t = t.substring(0, 20);
            }
            if (!out.contains(t)) {
                out.add(t);
            }
            if (out.size() >= 8) {
                break;
            }
        }
        return out;
    }

    /** ISO 时间整形（测试/日志用）。 */
    public static String formatIso(long epochMs, String timeZoneId) {
        SimpleDateFormat f = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US);
        f.setTimeZone(TimeZone.getTimeZone(timeZoneId == null ? "UTC" : timeZoneId));
        return f.format(new Date(epochMs));
    }
}
