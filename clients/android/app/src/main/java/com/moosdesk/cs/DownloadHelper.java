package com.moosdesk.cs;

import android.app.DownloadManager;
import android.app.PendingIntent;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.provider.MediaStore;
import android.text.TextUtils;
import android.util.Base64;
import android.util.Log;
import android.webkit.CookieManager;
import android.webkit.MimeTypeMap;
import android.widget.Toast;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * 下载与文件保存：
 *  - http(s) 文件（附件 / APK / CSV 等）交给系统 DownloadManager，带 WebView 的 UA 与 Cookie；
 *  - 页面用 Blob 生成的文件（如前端「导出 CSV」）由 JS 分块 base64 传回，写入系统「下载/MossDesk」（API 29+），
 *    低版本或 MediaStore 失败时回退到应用外部下载目录，并用 LocalFileProvider 提供 content:// URI 打开；
 *  - APK 下载完成后自动拉起安装（处理"安装未知应用"权限，返回应用后自动继续）。
 */
public class DownloadHelper {
    private static final String TAG = "MossDesk";
    public static final String APK_MIME = "application/vnd.android.package-archive";
    private static final int MAX_BLOB_BYTES = 160 * 1024 * 1024;
    private static final int NOTIF_DL_BASE = 4200;

    private final MainActivity activity;
    private final DownloadManager dm;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final ExecutorService io = Executors.newSingleThreadExecutor();
    private final Map<Long, String> downloadMimes = new ConcurrentHashMap<>();
    private final Map<Long, String> downloadNames = new ConcurrentHashMap<>();
    private final Map<Integer, BlobSink> blobs = new ConcurrentHashMap<>();
    private final AtomicInteger nextBlobId = new AtomicInteger(1);

    private volatile Uri pendingInstallUri;
    private volatile boolean shutDown;

    private static final class BlobSink {
        final File tmp;
        final String name;
        final String mime;
        final long expected;
        final FileOutputStream out;
        long written;

        BlobSink(File tmp, String name, String mime, long expected, FileOutputStream out) {
            this.tmp = tmp;
            this.name = name;
            this.mime = mime;
            this.expected = expected;
            this.out = out;
        }
    }

    public DownloadHelper(MainActivity activity) {
        this.activity = activity;
        this.dm = (DownloadManager) activity.getSystemService(Context.DOWNLOAD_SERVICE);
    }

    // ------------------------------------------------------------------
    // 工具方法
    // ------------------------------------------------------------------

    /** 清理文件名：去路径/控制字符/非法字符，限制长度，防目录穿越。 */
    public static String sanitizeName(String raw) {
        if (raw == null) {
            return "";
        }
        String s = raw.trim();
        int q = s.indexOf('?');
        if (q >= 0) {
            s = s.substring(0, q);
        }
        int h = s.indexOf('#');
        if (h >= 0) {
            s = s.substring(0, h);
        }
        int slash = Math.max(s.lastIndexOf('/'), s.lastIndexOf('\\'));
        if (slash >= 0) {
            s = s.substring(slash + 1);
        }
        StringBuilder sb = new StringBuilder(s.length());
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            if (c < 0x20 || c == 0x7f) {
                continue;
            }
            if (c == '\\' || c == '/' || c == ':' || c == '*' || c == '?' || c == '"' || c == '<' || c == '>' || c == '|') {
                sb.append('_');
            } else {
                sb.append(c);
            }
        }
        s = sb.toString().trim();
        while (s.startsWith(".")) {
            s = s.substring(1);
        }
        if (s.isEmpty()) {
            return "";
        }
        if (s.length() > 100) {
            int dot = s.lastIndexOf('.');
            String ext = (dot > 0 && s.length() - dot <= 12) ? s.substring(dot) : "";
            s = s.substring(0, 100 - ext.length()) + ext;
        }
        return s.trim();
    }

    public static String extensionOf(String name) {
        if (name == null) {
            return "";
        }
        int dot = name.lastIndexOf('.');
        if (dot < 0 || dot >= name.length() - 1) {
            return "";
        }
        String ext = name.substring(dot + 1).toLowerCase(Locale.ROOT);
        if (ext.length() > 10) {
            return "";
        }
        for (int i = 0; i < ext.length(); i++) {
            char c = ext.charAt(i);
            if (!((c >= 'a' && c <= 'z') || (c >= '0' && c <= '9'))) {
                return "";
            }
        }
        return ext;
    }

    public static String guessMime(String hint, String name, String url) {
        String h = hint == null ? "" : hint.trim().toLowerCase(Locale.ROOT);
        int semi = h.indexOf(';');
        if (semi >= 0) {
            h = h.substring(0, semi).trim();
        }
        if (h.equals("application/octet-stream")) {
            h = "";
        }
        if (!h.isEmpty() && h.contains("/")) {
            return h;
        }
        String ext = extensionOf(name);
        if (ext.isEmpty() && url != null) {
            ext = extensionOf(Uri.parse(url).getLastPathSegment());
        }
        if (ext.equals("apk")) {
            return APK_MIME;
        }
        if (ext.equals("csv")) {
            return "text/csv";
        }
        if (ext.equals("md")) {
            return "text/markdown";
        }
        if (ext.equals("ics")) {
            return "text/calendar";
        }
        if (ext.equals("json")) {
            return "application/json";
        }
        if (ext.equals("ipa")) {
            return "application/octet-stream";
        }
        if (!ext.isEmpty()) {
            String m = MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext);
            if (m != null && !m.isEmpty()) {
                return m;
            }
        }
        return "application/octet-stream";
    }

    public static boolean isApk(String name, String mime) {
        return (name != null && name.toLowerCase(Locale.ROOT).endsWith(".apk")) || APK_MIME.equals(mime);
    }

    /** 从 Content-Disposition 中解析文件名（优先 RFC 5987 filename*）。 */
    public static String filenameFromDisposition(String cd) {
        if (cd == null || cd.isEmpty()) {
            return null;
        }
        String lower = cd.toLowerCase(Locale.ROOT);
        int i = lower.indexOf("filename*=");
        if (i >= 0) {
            String v = cd.substring(i + 10);
            int semi = v.indexOf(';');
            if (semi >= 0) {
                v = v.substring(0, semi);
            }
            v = v.trim();
            int q = v.indexOf("''");
            if (q >= 0) {
                v = v.substring(q + 2);
            }
            try {
                return java.net.URLDecoder.decode(v, "UTF-8");
            } catch (Exception e) {
                return v;
            }
        }
        i = lower.indexOf("filename=");
        if (i >= 0) {
            String v = cd.substring(i + 9);
            int semi = v.indexOf(';');
            if (semi >= 0) {
                v = v.substring(0, semi);
            }
            v = v.trim();
            if (v.length() >= 2 && v.startsWith("\"") && v.endsWith("\"")) {
                v = v.substring(1, v.length() - 1);
            }
            return v;
        }
        return null;
    }

    public String toUserAgent() {
        try {
            String ua = activity.getWebUserAgent();
            return ua == null ? "" : ua;
        } catch (Exception e) {
            return "";
        }
    }

    public String getPendingInstallUriString() {
        Uri u = pendingInstallUri;
        return u == null ? null : u.toString();
    }

    // ------------------------------------------------------------------
    // http(s) 下载（DownloadManager）
    // ------------------------------------------------------------------

    public void downloadUrl(String url, String filename, String mime) {
        if (url == null || url.trim().isEmpty()) {
            return;
        }
        Uri uri;
        try {
            uri = Uri.parse(url.trim());
        } catch (Exception e) {
            toast("下载地址无效");
            return;
        }
        String scheme = uri.getScheme() == null ? "" : uri.getScheme().toLowerCase(Locale.ROOT);
        if (!scheme.equals("http") && !scheme.equals("https")) {
            toast("仅支持下载 http/https 链接");
            return;
        }
        if (dm == null) {
            toast("系统下载服务不可用");
            return;
        }
        String name = sanitizeName(filename);
        if (name.isEmpty()) {
            String seg = uri.getLastPathSegment();
            name = sanitizeName(seg == null ? "" : seg);
        }
        if (name.isEmpty()) {
            name = "download";
        }
        String m = guessMime(mime, name, url);
        if (APK_MIME.equals(m) && !name.toLowerCase(Locale.ROOT).endsWith(".apk")) {
            name = name + ".apk";
        }
        try {
            DownloadManager.Request req = new DownloadManager.Request(uri);
            req.setMimeType(m);
            req.setTitle(name);
            req.setDescription("Moss Desk 下载");
            req.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
            req.setAllowedOverMetered(true);
            req.setAllowedOverRoaming(true);
            if (Build.VERSION.SDK_INT >= 29) {
                req.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, name);
            } else {
                req.setDestinationInExternalFilesDir(activity, Environment.DIRECTORY_DOWNLOADS, "MossDesk/" + name);
            }
            String ua = toUserAgent();
            if (!ua.isEmpty()) {
                req.addRequestHeader("User-Agent", ua);
            }
            req.addRequestHeader("Accept", "*/*");
            try {
                String cookie = CookieManager.getInstance().getCookie(uri.toString());
                if (!TextUtils.isEmpty(cookie)) {
                    req.addRequestHeader("Cookie", cookie);
                }
            } catch (Exception ignored) {
            }
            long id = dm.enqueue(req);
            downloadMimes.put(id, m);
            downloadNames.put(id, name);
            toast("开始下载：" + name);
        } catch (Exception e) {
            Log.w(TAG, "downloadUrl failed", e);
            toast("下载失败：" + e.getClass().getSimpleName());
        }
    }

    /** DownloadManager 下载完成回调（广播触发）。 */
    public void onDownloadComplete(final long id) {
        if (id <= 0 || dm == null) {
            return;
        }
        final String knownMime = downloadMimes.remove(id);
        final String knownName = downloadNames.remove(id);
        io.execute(new Runnable() {
            @Override
            public void run() {
                handleDownloadComplete(id, knownName, knownMime);
            }
        });
    }

    private void handleDownloadComplete(long id, String knownName, String knownMime) {
        int status = -1;
        String mime = null;
        String title = null;
        String localUri = null;
        DownloadManager.Query q = new DownloadManager.Query().setFilterById(id);
        Cursor c = null;
        try {
            c = dm.query(q);
            if (c != null && c.moveToFirst()) {
                int si = c.getColumnIndex(DownloadManager.COLUMN_STATUS);
                int mi = c.getColumnIndex(DownloadManager.COLUMN_MEDIA_TYPE);
                int ti = c.getColumnIndex(DownloadManager.COLUMN_TITLE);
                int li = c.getColumnIndex(DownloadManager.COLUMN_LOCAL_URI);
                if (si >= 0) {
                    status = c.getInt(si);
                }
                if (mi >= 0) {
                    mime = c.getString(mi);
                }
                if (ti >= 0) {
                    title = c.getString(ti);
                }
                if (li >= 0) {
                    localUri = c.getString(li);
                }
            }
        } catch (Exception e) {
            Log.w(TAG, "query download failed", e);
        } finally {
            if (c != null) {
                try {
                    c.close();
                } catch (Exception ignored) {
                }
            }
        }
        if (status != DownloadManager.STATUS_SUCCESSFUL) {
            if (status == DownloadManager.STATUS_FAILED) {
                toastOnMain("下载失败：" + (title != null ? title : "未知错误"));
            }
            return;
        }
        String name = knownName != null && !knownName.isEmpty() ? knownName : (title != null ? title : "");
        name = sanitizeName(name);
        if (name.isEmpty()) {
            name = "download";
        }
        String m = knownMime != null && !knownMime.isEmpty() ? knownMime : (mime != null ? mime : guessMime(null, name, null));
        Uri contentUri = null;
        try {
            contentUri = dm.getUriForDownloadedFile(id);
        } catch (Exception e) {
            Log.w(TAG, "getUriForDownloadedFile failed", e);
        }
        boolean apk = isApk(name, m);
        String savedMsg = (Build.VERSION.SDK_INT >= 29 ? "下载完成，已保存到「下载」：" : "下载完成：") + name;
        if (apk) {
            if (contentUri != null) {
                final Uri u = contentUri;
                pendingInstallUri = u;
                main.post(new Runnable() {
                    @Override
                    public void run() {
                        if (activity.installApk(u)) {
                            pendingInstallUri = null;
                        }
                    }
                });
            } else {
                toastOnMain("APK 已下载，请在系统「下载」中点击安装");
                main.post(new Runnable() {
                    @Override
                    public void run() {
                        openSystemDownloads();
                    }
                });
            }
        } else {
            toastOnMain(savedMsg);
            if (contentUri != null) {
                final int notifId = NOTIF_DL_BASE + (int) (Math.abs(id) % 500) + 500;
                try {
                    PendingIntent pi = Notifications.viewIntent(activity, notifId, contentUri, m);
                    Notifications.show(activity, notifId, Notifications.CHANNEL_DOWNLOADS, "下载完成", savedMsg, pi);
                } catch (Exception ignored) {
                }
            } else if (localUri != null) {
                Log.d(TAG, "downloaded local uri: " + localUri);
            }
        }
    }

    /** 回到应用时若已获得「安装未知应用」权限则继续安装。 */
    public void retryPendingInstall() {
        final Uri u = pendingInstallUri;
        if (u == null) {
            return;
        }
        if (Build.VERSION.SDK_INT >= 26 && !activity.getPackageManager().canRequestPackageInstalls()) {
            return;
        }
        pendingInstallUri = null;
        main.post(new Runnable() {
            @Override
            public void run() {
                if (!activity.installApk(u)) {
                    pendingInstallUri = u;
                }
            }
        });
    }

    // ------------------------------------------------------------------
    // Blob（页面内生成文件）分块保存
    // ------------------------------------------------------------------

    public int beginBlob(String name, String mime, int totalBytes) {
        if (shutDown || totalBytes <= 0 || totalBytes > MAX_BLOB_BYTES) {
            return -1;
        }
        String n = sanitizeName(name);
        if (n.isEmpty()) {
            n = "download";
        }
        String m = guessMime(mime, n, null);
        if (APK_MIME.equals(m) && !n.toLowerCase(Locale.ROOT).endsWith(".apk")) {
            n = n + ".apk";
        }
        try {
            File dir = new File(activity.getCacheDir(), "blob");
            if (!dir.exists()) {
                //noinspection ResultOfMethodCallIgnored
                dir.mkdirs();
            }
            File tmp = File.createTempFile("blob_", ".part", dir);
            FileOutputStream out = new FileOutputStream(tmp);
            int id = nextBlobId.getAndIncrement();
            blobs.put(id, new BlobSink(tmp, n, m, totalBytes, out));
            return id;
        } catch (Exception e) {
            Log.w(TAG, "beginBlob failed", e);
            return -1;
        }
    }

    public boolean appendBlob(int id, String base64Chunk) {
        BlobSink s = blobs.get(id);
        if (s == null || base64Chunk == null) {
            return false;
        }
        try {
            byte[] data = Base64.decode(base64Chunk, Base64.DEFAULT);
            synchronized (s) {
                if (s.written + data.length > s.expected) {
                    return false;
                }
                s.out.write(data);
                s.written += data.length;
            }
            return true;
        } catch (Exception e) {
            abortBlob(id);
            return false;
        }
    }

    public void endBlob(final int id) {
        final BlobSink s = blobs.remove(id);
        if (s == null) {
            return;
        }
        try {
            s.out.flush();
            s.out.close();
        } catch (Exception ignored) {
        }
        if (s.written != s.expected) {
            //noinspection ResultOfMethodCallIgnored
            s.tmp.delete();
            toastOnMain("保存失败：文件数据不完整");
            return;
        }
        if (shutDown) {
            //noinspection ResultOfMethodCallIgnored
            s.tmp.delete();
            return;
        }
        io.execute(new Runnable() {
            @Override
            public void run() {
                publishBlob(s.tmp, s.name, s.mime);
            }
        });
    }

    public void abortBlob(int id) {
        BlobSink s = blobs.remove(id);
        if (s == null) {
            return;
        }
        try {
            s.out.close();
        } catch (Exception ignored) {
        }
        //noinspection ResultOfMethodCallIgnored
        s.tmp.delete();
    }

    private void publishBlob(File tmp, String name, String mime) {
        Uri uri = null;
        String where = null;
        boolean savedToMediaStore = false;
        if (Build.VERSION.SDK_INT >= 29) {
            try {
                uri = saveToMediaStore(tmp, name, mime);
                if (uri != null) {
                    savedToMediaStore = true;
                    where = "已保存到「下载/MossDesk」：" + name;
                }
            } catch (Exception e) {
                Log.w(TAG, "MediaStore save failed, fallback to app dir", e);
                uri = null;
            }
        }
        if (uri == null) {
            try {
                File dir = LocalFileProvider.downloadsDir(activity);
                File dest = uniqueFile(dir, name);
                copyFile(tmp, dest);
                uri = LocalFileProvider.uriForDownload(dest.getName());
                where = "已保存到应用下载目录：" + dest.getName();
            } catch (Exception e) {
                Log.w(TAG, "fallback save failed", e);
                //noinspection ResultOfMethodCallIgnored
                tmp.delete();
                toastOnMain("保存失败，请重试");
                return;
            }
        }
        //noinspection ResultOfMethodCallIgnored
        tmp.delete();
        final Uri finalUri = uri;
        final String finalWhere = where;
        final String finalName = name;
        if (finalUri == null) {
            return;
        }
        toastOnMain(finalWhere);
        if (isApk(finalName, mime)) {
            pendingInstallUri = finalUri;
            main.post(new Runnable() {
                @Override
                public void run() {
                    if (activity.installApk(finalUri)) {
                        pendingInstallUri = null;
                    }
                }
            });
            return;
        }
        try {
            int notifId = NOTIF_DL_BASE + (Math.abs(finalName.hashCode()) % 900) + 1000;
            PendingIntent pi = Notifications.viewIntent(activity, notifId, finalUri, mime);
            String title = savedToMediaStore ? "已保存到「下载」" : "文件已保存";
            Notifications.show(activity, notifId, Notifications.CHANNEL_DOWNLOADS, title, finalWhere, pi);
        } catch (Exception e) {
            Log.w(TAG, "notify saved file failed", e);
        }
    }

    private Uri saveToMediaStore(File tmp, String name, String mime) throws IOException {
        ContentResolver cr = activity.getContentResolver();
        ContentValues v = new ContentValues();
        v.put(MediaStore.Downloads.DISPLAY_NAME, name);
        v.put(MediaStore.Downloads.MIME_TYPE, mime);
        v.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/MossDesk");
        v.put(MediaStore.Downloads.IS_PENDING, 1);
        Uri item = cr.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, v);
        if (item == null) {
            throw new IOException("MediaStore insert returned null");
        }
        boolean ok = false;
        try {
            OutputStream os = cr.openOutputStream(item, "w");
            if (os == null) {
                throw new IOException("openOutputStream returned null");
            }
            try {
                InputStream is = new FileInputStream(tmp);
                try {
                    copyStream(is, os);
                } finally {
                    try {
                        is.close();
                    } catch (Exception ignored) {
                    }
                }
            } finally {
                try {
                    os.close();
                } catch (Exception ignored) {
                }
            }
            ContentValues done = new ContentValues();
            done.put(MediaStore.Downloads.IS_PENDING, 0);
            cr.update(item, done, null, null);
            ok = true;
            return item;
        } catch (Exception e) {
            Log.w(TAG, "write MediaStore item failed", e);
            try {
                cr.delete(item, null, null);
            } catch (Exception ignored) {
            }
            if (e instanceof IOException) {
                throw (IOException) e;
            }
            throw new IOException(e);
        } finally {
            if (!ok) {
                // item 已在 catch 中删除
            }
        }
    }

    private static File uniqueFile(File dir, String name) {
        File f = new File(dir, name);
        if (!f.exists()) {
            return f;
        }
        String base = name;
        String ext = "";
        int dot = name.lastIndexOf('.');
        if (dot > 0) {
            base = name.substring(0, dot);
            ext = name.substring(dot);
        }
        for (int i = 1; i < 1000; i++) {
            File c = new File(dir, base + " (" + i + ")" + ext);
            if (!c.exists()) {
                return c;
            }
        }
        return new File(dir, base + "_" + System.currentTimeMillis() + ext);
    }

    private static void copyFile(File src, File dest) throws IOException {
        InputStream is = new FileInputStream(src);
        try {
            OutputStream os = new FileOutputStream(dest);
            try {
                copyStream(is, os);
            } finally {
                try {
                    os.close();
                } catch (Exception ignored) {
                }
            }
        } finally {
            try {
                is.close();
            } catch (Exception ignored) {
            }
        }
    }

    private static void copyStream(InputStream is, OutputStream os) throws IOException {
        byte[] buf = new byte[64 * 1024];
        int n;
        while ((n = is.read(buf)) != -1) {
            os.write(buf, 0, n);
        }
        os.flush();
    }

    public void openSystemDownloads() {
        try {
            Intent i = new Intent(DownloadManager.ACTION_VIEW_DOWNLOADS);
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            activity.startActivity(i);
        } catch (Exception e) {
            toastOnMain("请在系统「下载」中查看文件");
        }
    }

    private void toastOnMain(final String msg) {
        main.post(new Runnable() {
            @Override
            public void run() {
                try {
                    Toast.makeText(activity, msg, Toast.LENGTH_SHORT).show();
                } catch (Exception ignored) {
                }
            }
        });
    }

    private void toast(String msg) {
        toastOnMain(msg);
    }

    public void shutdown() {
        shutDown = true;
        for (Integer id : blobs.keySet()) {
            abortBlob(id);
        }
        blobs.clear();
        io.shutdownNow();
    }
}
