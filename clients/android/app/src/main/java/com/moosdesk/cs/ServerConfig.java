package com.moosdesk.cs;

import android.content.Context;
import android.content.SharedPreferences;
import android.net.Uri;

import java.io.InputStream;
import java.util.Locale;
import java.util.Properties;

/**
 * 服务器地址配置：SharedPreferences 覆盖 > assets/config.properties > 内置默认值。
 */
public final class ServerConfig {
    public static final String DEFAULT_URL = "https://moos.rust.eu.org";
    public static final String PREFS = "moss_desk_shell";

    private static final String KEY_URL = "server_url";
    private static final String KEY_CONFIGURED = "configured";

    private ServerConfig() {
    }

    /** 默认地址（assets/config.properties 的 site_url，构建时可注入）。 */
    public static String defaultUrl(Context ctx) {
        String fromAssets = readAssetDefault(ctx);
        String normalized = normalize(fromAssets);
        return normalized != null ? normalized : DEFAULT_URL;
    }

    private static String readAssetDefault(Context ctx) {
        try (InputStream in = ctx.getAssets().open("config.properties")) {
            Properties p = new Properties();
            p.load(in);
            return p.getProperty("site_url");
        } catch (Exception e) {
            return null;
        }
    }

    /** 当前生效的服务器地址。 */
    public static String load(Context ctx) {
        SharedPreferences sp = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        String saved = sp.getString(KEY_URL, null);
        if (saved != null) {
            String n = normalize(saved);
            if (n != null) {
                return n;
            }
        }
        return defaultUrl(ctx);
    }

    /** 是否首次启动（尚未在本机确认/保存过服务器地址）。 */
    public static boolean isFirstRun(Context ctx) {
        return !ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getBoolean(KEY_CONFIGURED, false);
    }

    public static void markConfigured(Context ctx) {
        ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
                .edit().putBoolean(KEY_CONFIGURED, true).apply();
    }

    /** 保存地址；格式非法返回 null。 */
    public static String save(Context ctx, String raw) {
        String n = normalize(raw);
        if (n == null) {
            return null;
        }
        ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
                .edit().putString(KEY_URL, n).putBoolean(KEY_CONFIGURED, true).apply();
        return n;
    }

    /**
     * 归一化并校验服务器地址：仅允许 http/https；拒绝空白、控制字符、userinfo、query、fragment；
     * 去掉末尾多余斜杠；缺少协议时补 https://。
     *
     * @return 归一化后的地址；非法返回 null。
     */
    public static String normalize(String raw) {
        if (raw == null) {
            return null;
        }
        String s = raw.trim();
        if (s.isEmpty() || s.length() > 2048) {
            return null;
        }
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            if (c <= 0x20 || c == 0x7f || c == '\\' || c == '"' || c == '<' || c == '>') {
                return null;
            }
        }
        String lower = s.toLowerCase(Locale.ROOT);
        if (!lower.startsWith("http://") && !lower.startsWith("https://")) {
            if (lower.contains("://")) {
                return null; // 其它协议（如 ftp://、javascript:）直接拒绝
            }
            s = "https://" + s;
        }
        Uri uri;
        try {
            uri = Uri.parse(s);
        } catch (Exception e) {
            return null;
        }
        String scheme = uri.getScheme();
        if (scheme == null) {
            return null;
        }
        scheme = scheme.toLowerCase(Locale.ROOT);
        if (!scheme.equals("http") && !scheme.equals("https")) {
            return null;
        }
        String host = uri.getHost();
        if (host == null || host.isEmpty()) {
            return null;
        }
        String authority = uri.getEncodedAuthority();
        if (authority == null || authority.isEmpty() || authority.indexOf('@') >= 0) {
            return null; // 禁止 userinfo
        }
        if (uri.getQuery() != null || uri.getFragment() != null) {
            return null;
        }
        int port = uri.getPort();
        if (port == 0 || port > 65535) {
            return null;
        }
        String path = uri.getEncodedPath();
        if (path == null) {
            path = "";
        }
        while (path.endsWith("/")) {
            path = path.substring(0, path.length() - 1);
        }
        StringBuilder sb = new StringBuilder();
        sb.append(scheme).append("://").append(authority);
        if (!path.isEmpty()) {
            sb.append(path);
        }
        return sb.toString();
    }
}
