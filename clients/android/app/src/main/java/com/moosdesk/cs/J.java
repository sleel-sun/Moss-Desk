package com.moosdesk.cs;

import org.json.JSONArray;
import org.json.JSONObject;

/**
 * JSON 小工具：安全读取（org.json 的 optString 对 JSON null 会返回字面量 "null"，这里统一兜底）。
 */
public final class J {
    private J() {
    }

    public static String str(JSONObject o, String key) {
        if (o == null || o.isNull(key)) {
            return "";
        }
        String v = o.optString(key, "");
        return "null".equals(v) ? "" : v;
    }

    public static String str(JSONObject o, String key, String fallback) {
        String v = str(o, key);
        return v.isEmpty() ? fallback : v;
    }

    public static int integer(JSONObject o, String key, int fallback) {
        if (o == null || o.isNull(key)) {
            return fallback;
        }
        return o.optInt(key, fallback);
    }

    public static long lng(JSONObject o, String key, long fallback) {
        if (o == null || o.isNull(key)) {
            return fallback;
        }
        return o.optLong(key, fallback);
    }

    public static double dbl(JSONObject o, String key, double fallback) {
        if (o == null || o.isNull(key)) {
            return fallback;
        }
        return o.optDouble(key, fallback);
    }

    public static boolean bool(JSONObject o, String key, boolean fallback) {
        if (o == null || o.isNull(key)) {
            return fallback;
        }
        return o.optBoolean(key, fallback);
    }

    public static JSONObject obj(JSONObject o, String key) {
        if (o == null) {
            return new JSONObject();
        }
        JSONObject v = o.optJSONObject(key);
        return v == null ? new JSONObject() : v;
    }

    public static JSONArray arr(JSONObject o, String key) {
        if (o == null) {
            return new JSONArray();
        }
        JSONArray v = o.optJSONArray(key);
        return v == null ? new JSONArray() : v;
    }

    public static JSONObject item(JSONArray arr, int index) {
        if (arr == null || index < 0 || index >= arr.length()) {
            return new JSONObject();
        }
        JSONObject v = arr.optJSONObject(index);
        return v == null ? new JSONObject() : v;
    }

    public static String arrStr(JSONArray arr, int index) {
        if (arr == null || index < 0 || index >= arr.length() || arr.isNull(index)) {
            return "";
        }
        String v = arr.optString(index, "");
        return "null".equals(v) ? "" : v;
    }

    /** 构造 JSON 对象：J.map("a", 1, "b", "x")。 */
    public static JSONObject map(Object... kv) {
        JSONObject o = new JSONObject();
        for (int i = 0; i + 1 < kv.length; i += 2) {
            try {
                o.put(String.valueOf(kv[i]), kv[i + 1] == null ? JSONObject.NULL : kv[i + 1]);
            } catch (Exception ignored) {
            }
        }
        return o;
    }

    public static JSONArray list(Object... items) {
        JSONArray a = new JSONArray();
        for (Object it : items) {
            a.put(it == null ? JSONObject.NULL : it);
        }
        return a;
    }

    /** 毫秒时间戳（解析 ISO 失败返回 0）。 */
    public static long ms(JSONObject o, String key) {
        long t = Format.parseIso(str(o, key));
        return t < 0 ? 0L : t;
    }

    public static boolean has(JSONObject o, String key) {
        return o != null && o.has(key) && !o.isNull(key);
    }
}
