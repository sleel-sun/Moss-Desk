package com.moosdesk.cs;

import android.content.Context;
import android.content.SharedPreferences;
import android.os.Handler;
import android.os.Looper;

import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Moss Desk 原生 HTTP 客户端：Cookie 会话（moss_session）、JSON 请求、文件上传/下载、统一错误文案。
 * 使用 HttpURLConnection（平台自带），不引入任何第三方库。
 */
public final class Api {
    private Api() {
    }

    public static final class ApiError extends Exception {
        public final int status;
        public final String code;

        public ApiError(int status, String code, String message) {
            super(message);
            this.status = status;
            this.code = code;
        }
    }

    public interface Cb {
        void ok(JSONObject json);

        void fail(ApiError e);
    }

    private static final String PREFS = "moss_native";
    private static final String K_SERVER = "server";
    private static final String K_COOKIE = "cookie";
    private static final ExecutorService EXEC = Executors.newFixedThreadPool(4);
    private static final Handler MAIN = new Handler(Looper.getMainLooper());

    private static Context app;
    private static String server = "";
    private static String cookie = "";

    public static void init(Context c) {
        if (app != null) {
            return;
        }
        app = c.getApplicationContext();
        SharedPreferences sp = app.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        server = sp.getString(K_SERVER, "");
        if (server == null || server.isEmpty()) {
            String saved = ServerConfig.load(app);
            server = saved == null ? "" : saved;
        }
        cookie = sp.getString(K_COOKIE, "");
    }

    private static SharedPreferences prefs() {
        return app.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    public static String server() {
        return server;
    }

    /** 规范化并保存服务器地址；地址非法返回 null。同步写入 ServerConfig（登录页/设置页/推送同源校验共用）。 */
    public static String setServer(String url) {
        String n = ServerConfig.normalize(url == null ? "" : url);
        if (n == null) {
            return null;
        }
        server = n;
        if (app != null) {
            ServerConfig.save(app, n);
            prefs().edit().putString(K_SERVER, n).apply();
        }
        return n;
    }

    /** 路径段编码（会话/设备 key 等）。 */
    public static String encodePath(String s) {
        if (s == null) {
            return "";
        }
        try {
            return java.net.URLEncoder.encode(s, "UTF-8").replace("+", "%20");
        } catch (Exception e) {
            return s;
        }
    }

    /** Bearer 鉴权请求（推送设备端：注销/查询等），不走 Cookie、不触发 401 登出。 */
    public static JSONObject bearerRequest(String method, String baseUrl, String path, String bearerToken, JSONObject body) throws ApiError {
        String base = baseUrl == null ? "" : baseUrl.trim();
        while (base.endsWith("/")) {
            base = base.substring(0, base.length() - 1);
        }
        HttpURLConnection c = null;
        try {
            c = (HttpURLConnection) new URL(base + path).openConnection();
            c.setRequestMethod(method);
            c.setConnectTimeout(15000);
            c.setReadTimeout(20000);
            c.setUseCaches(false);
            c.setInstanceFollowRedirects(false);
            c.setRequestProperty("Accept", "application/json");
            c.setRequestProperty("Authorization", "Bearer " + bearerToken);
            c.setRequestProperty("User-Agent", "MossDesk-Android/" + MainActivity.VERSION_NAME);
            if (body != null && !"GET".equals(method)) {
                c.setDoOutput(true);
                c.setRequestProperty("Content-Type", "application/json; charset=utf-8");
                byte[] bytes = body.toString().getBytes("UTF-8");
                c.setFixedLengthStreamingMode(bytes.length);
                java.io.OutputStream os = c.getOutputStream();
                os.write(bytes);
                os.flush();
                os.close();
            }
            int status = c.getResponseCode();
            InputStream is = status >= 400 ? c.getErrorStream() : c.getInputStream();
            String text = is == null ? "" : readStream(is);
            if (is != null) {
                is.close();
            }
            JSONObject json = parseObject(text);
            if (status >= 200 && status < 300) {
                return json == null ? new JSONObject() : json;
            }
            throw errorFor(status, json, text, false);
        } catch (ApiError e) {
            throw e;
        } catch (Exception e) {
            throw new ApiError(0, "NETWORK", "无法连接服务器，请检查网络");
        } finally {
            if (c != null) {
                c.disconnect();
            }
        }
    }

    /** 展示用：去掉协议头的服务器地址。 */
    public static String serverLabel() {
        String s = server;
        if (s.startsWith("https://")) {
            return s.substring(8);
        }
        if (s.startsWith("http://")) {
            return s.substring(7);
        }
        return s;
    }

    public static boolean hasSession() {
        return !cookie.isEmpty() && !server.isEmpty();
    }

    public static void clearSession() {
        cookie = "";
        if (app != null) {
            prefs().edit().remove(K_COOKIE).apply();
        }
    }

    public static String cookieHeader() {
        return cookie;
    }

    /** 从 Set-Cookie 响应头里提取 name=value 并持久化。 */
    public static void adoptSetCookie(String header) {
        if (header == null || header.trim().isEmpty()) {
            return;
        }
        String first = header.split(";")[0].trim();
        if (first.isEmpty() || first.indexOf('=') <= 0) {
            return;
        }
        cookie = first;
        if (app != null) {
            prefs().edit().putString(K_COOKIE, cookie).apply();
        }
    }

    public static String absolute(String pathOrUrl) {
        if (pathOrUrl == null) {
            return "";
        }
        String p = pathOrUrl.trim();
        if (p.startsWith("http://") || p.startsWith("https://")) {
            return p;
        }
        return Format.absoluteUrl(server, p);
    }

    private static HttpURLConnection open(String method, String url) throws IOException {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        c.setRequestMethod(method);
        c.setConnectTimeout(10000);
        c.setReadTimeout(30000);
        c.setUseCaches(false);
        c.setInstanceFollowRedirects(true);
        c.setRequestProperty("Accept", "application/json");
        c.setRequestProperty("User-Agent", "MossDesk-Android/" + MainActivity.VERSION_NAME);
        if (!cookie.isEmpty()) {
            c.setRequestProperty("Cookie", cookie);
        }
        return c;
    }

    static String readStream(InputStream is) {
        if (is == null) {
            return "";
        }
        try {
            BufferedReader br = new BufferedReader(new InputStreamReader(is, "UTF-8"));
            StringBuilder sb = new StringBuilder();
            String line;
            while ((line = br.readLine()) != null) {
                sb.append(line).append('\n');
            }
            br.close();
            return sb.toString();
        } catch (Exception e) {
            return "";
        }
    }

    private static JSONObject parseObject(String text) {
        if (text == null) {
            return null;
        }
        String t = text.trim();
        if (t.isEmpty() || t.charAt(0) != '{') {
            return null;
        }
        try {
            return new JSONObject(t);
        } catch (Exception e) {
            return null;
        }
    }

    private static ApiError errorFor(int status, JSONObject json, String raw, boolean upload) {
        String msg = "";
        String code = "";
        if (json != null) {
            msg = J.str(json, "error");
            code = J.str(json, "code");
        }
        if (msg.isEmpty()) {
            if (status == 401) {
                msg = "登录已过期，请重新登录";
            } else if (status == 403) {
                msg = "没有权限执行该操作";
            } else if (status == 404) {
                msg = "内容不存在或已被删除";
            } else if (status == 413) {
                msg = upload ? "附件不能超过 8 MB" : "内容过大";
            } else if (status == 415) {
                msg = "暂不支持这种文件类型";
            } else if (status == 429) {
                msg = upload ? "上传太频繁了，请稍后再试" : "操作太频繁了，请稍后再试";
            } else if (status >= 500) {
                msg = "服务器开小差了，请稍后重试";
            } else if (status == 400) {
                msg = "请求参数有误";
            } else {
                msg = "请求失败（" + status + "）";
            }
        }
        return new ApiError(status, code.isEmpty() ? String.valueOf(status) : code, msg);
    }

    /** 同步 JSON 请求（后台线程调用；主线程请用 get/post/patch/del）。 */
    public static JSONObject request(String method, String path, JSONObject body) throws ApiError {
        if (server.isEmpty()) {
            throw new ApiError(0, "NO_SERVER", "尚未配置服务器地址");
        }
        HttpURLConnection c = null;
        try {
            c = open(method, absolute(path));
            if (body != null && !"GET".equals(method) && !"DELETE".equals(method)) {
                c.setDoOutput(true);
                c.setRequestProperty("Content-Type", "application/json; charset=utf-8");
                byte[] data = body.toString().getBytes("UTF-8");
                c.setFixedLengthStreamingMode(data.length);
                OutputStream os = c.getOutputStream();
                os.write(data);
                os.flush();
                os.close();
            } else if ("DELETE".equals(method)) {
                c.setDoOutput(false);
            }
            int status = c.getResponseCode();
            String setCookie = c.getHeaderField("Set-Cookie");
            if (setCookie != null && !setCookie.isEmpty()) {
                adoptSetCookie(setCookie);
            }
            InputStream is = status >= 400 ? c.getErrorStream() : c.getInputStream();
            String text = readStream(is);
            JSONObject json = parseObject(text);
            if (status >= 200 && status < 300) {
                return json == null ? new JSONObject() : json;
            }
            throw errorFor(status, json, text, false);
        } catch (ApiError e) {
            throw e;
        } catch (Exception e) {
            throw new ApiError(0, "NETWORK", "无法连接服务器，请检查网络或服务器地址");
        } finally {
            if (c != null) {
                c.disconnect();
            }
        }
    }

    private static boolean isCredentialCall(String path) {
        return path.equals("/api/auth/login") || path.equals("/api/auth/change-password");
    }

    public static void call(final String method, final String path, final JSONObject body, final Cb cb) {
        EXEC.execute(new Runnable() {
            @Override
            public void run() {
                try {
                    final JSONObject json = request(method, path, body);
                    MAIN.post(new Runnable() {
                        @Override
                        public void run() {
                            if (cb != null) {
                                cb.ok(json);
                            }
                        }
                    });
                } catch (final ApiError e) {
                    MAIN.post(new Runnable() {
                        @Override
                        public void run() {
                            if (e.status == 401 && !isCredentialCall(path)) {
                                MainActivity.sessionExpired(e.getMessage());
                            }
                            if (cb != null) {
                                cb.fail(e);
                            }
                        }
                    });
                }
            }
        });
    }

    public static void get(String path, Cb cb) {
        call("GET", path, null, cb);
    }

    public static void post(String path, JSONObject body, Cb cb) {
        call("POST", path, body == null ? new JSONObject() : body, cb);
    }

    public static void patch(String path, JSONObject body, Cb cb) {
        call("PATCH", path, body == null ? new JSONObject() : body, cb);
    }

    public static void del(String path, Cb cb) {
        call("DELETE", path, null, cb);
    }

    /** 上传单个文件到 /api/uploads（multipart/form-data，字段名 file）。 */
    public static void upload(final File file, final String mime, final Cb cb) {
        upload(file, mime, file == null ? "" : file.getName(), cb);
    }

    /** 上传附件；fileName 为展示给服务端的原始文件名（缺省用本地文件名）。 */
    public static void upload(final File file, final String mime, final String fileName, final Cb cb) {
        EXEC.execute(new Runnable() {
            @Override
            public void run() {
                try {
                    final JSONObject json = uploadBlocking(file, mime, fileName);
                    MAIN.post(new Runnable() {
                        @Override
                        public void run() {
                            if (cb != null) {
                                cb.ok(json);
                            }
                        }
                    });
                } catch (final ApiError e) {
                    MAIN.post(new Runnable() {
                        @Override
                        public void run() {
                            if (e.status == 401) {
                                MainActivity.sessionExpired(e.getMessage());
                            }
                            if (cb != null) {
                                cb.fail(e);
                            }
                        }
                    });
                }
            }
        });
    }

    private static JSONObject uploadBlocking(File file, String mime, String fileName) throws ApiError {
        if (server.isEmpty()) {
            throw new ApiError(0, "NO_SERVER", "尚未配置服务器地址");
        }
        if (file == null || !file.exists() || file.length() == 0) {
            throw new ApiError(0, "EMPTY", "请选择要上传的文件");
        }
        HttpURLConnection c = null;
        try {
            c = open("POST", absolute("/api/uploads"));
            c.setReadTimeout(90000);
            String boundary = "----MossDeskBoundary" + System.currentTimeMillis();
            c.setDoOutput(true);
            c.setRequestProperty("Content-Type", "multipart/form-data; boundary=" + boundary);
            c.setRequestProperty("Accept", "application/json");
            c.setChunkedStreamingMode(0);
            OutputStream os = c.getOutputStream();
            String rawName = (fileName == null || fileName.trim().isEmpty()) ? file.getName() : fileName;
            String safeName = Format.safeFileName(rawName);
            if (safeName.isEmpty()) {
                safeName = "file";
            }
            safeName = safeName.replace("\"", "_").replace("\r", "").replace("\n", "");
            String head = "--" + boundary + "\r\n"
                    + "Content-Disposition: form-data; name=\"file\"; filename=\"" + safeName + "\"\r\n"
                    + "Content-Type: " + (mime == null || mime.isEmpty() ? "application/octet-stream" : mime) + "\r\n\r\n";
            os.write(head.getBytes("UTF-8"));
            FileInputStream in = new FileInputStream(file);
            byte[] buf = new byte[8192];
            int n;
            while ((n = in.read(buf)) > 0) {
                os.write(buf, 0, n);
            }
            in.close();
            os.write(("\r\n--" + boundary + "--\r\n").getBytes("UTF-8"));
            os.flush();
            os.close();
            int status = c.getResponseCode();
            String setCookie = c.getHeaderField("Set-Cookie");
            if (setCookie != null && !setCookie.isEmpty()) {
                adoptSetCookie(setCookie);
            }
            InputStream is = status >= 400 ? c.getErrorStream() : c.getInputStream();
            String text = readStream(is);
            JSONObject json = parseObject(text);
            if (status >= 200 && status < 300) {
                if (json == null || json.optJSONObject("attachment") == null) {
                    throw new ApiError(status, "BAD_RESPONSE", "上传失败，服务器返回异常");
                }
                return json;
            }
            throw errorFor(status, json, text, true);
        } catch (ApiError e) {
            throw e;
        } catch (Exception e) {
            throw new ApiError(0, "NETWORK", "上传失败，请检查网络后重试");
        } finally {
            if (c != null) {
                c.disconnect();
            }
        }
    }

    /** 同步下载到指定文件（后台线程调用）。 */
    public static File download(String pathOrUrl, File dest) throws ApiError {
        HttpURLConnection c = null;
        try {
            c = open("GET", absolute(pathOrUrl));
            c.setReadTimeout(60000);
            c.setRequestProperty("Accept", "*/*");
            int status = c.getResponseCode();
            if (status < 200 || status >= 300) {
                throw new ApiError(status, "DOWNLOAD", status == 404 ? "附件不存在或已过期" : "下载失败（" + status + "）");
            }
            File parent = dest.getParentFile();
            if (parent != null && !parent.exists()) {
                parent.mkdirs();
            }
            InputStream is = c.getInputStream();
            FileOutputStream fos = new FileOutputStream(dest);
            byte[] buf = new byte[8192];
            int n;
            while ((n = is.read(buf)) > 0) {
                fos.write(buf, 0, n);
            }
            fos.flush();
            fos.close();
            is.close();
            return dest;
        } catch (ApiError e) {
            throw e;
        } catch (Exception e) {
            throw new ApiError(0, "NETWORK", "下载失败，请检查网络后重试");
        } finally {
            if (c != null) {
                c.disconnect();
            }
        }
    }
}
