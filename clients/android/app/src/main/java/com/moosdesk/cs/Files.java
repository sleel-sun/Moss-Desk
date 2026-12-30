package com.moosdesk.cs;

import android.app.Activity;
import android.content.ContentResolver;
import android.content.Context;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.provider.OpenableColumns;

import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.Locale;

/**
 * 原生附件/文件工具：系统选择器取文件、下载附件、外部应用打开/分享。
 * 不使用 WebView/DownloadManager 的 WebView 路径；下载走 HttpURLConnection + 本地缓存目录。
 */
public final class Files {
    private Files() {
    }

    public static final long MAX_UPLOAD_BYTES = 8L * 1024L * 1024L;

    public interface DownloadCb {
        void done(File file, String error);
    }

    /** 选好的本地文件（已复制到 cache/upload_tmp）。 */
    public static final class Picked {
        public File file;
        public String name = "";
        public String mime = "application/octet-stream";
        public long size;
        public String error = "";
    }

    /** 用系统文件选择器挑任意文件（ACTION_OPEN_DOCUMENT，无需存储权限）。 */
    public static void pickFile(Activity a, int requestCode) {
        Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        i.addCategory(Intent.CATEGORY_OPENABLE);
        i.setType("*/*");
        i.putExtra(Intent.EXTRA_MIME_TYPES, new String[]{
                "image/*", "application/pdf", "application/zip", "text/plain", "text/csv", "application/json"
        });
        try {
            a.startActivityForResult(i, requestCode);
        } catch (Exception e) {
            Ui.toast(a, "没有可用的文件选择器", true);
        }
    }

    /** 用系统相册选择图片（ACTION_GET_CONTENT image/*）。 */
    public static void pickImage(Activity a, int requestCode) {
        Intent i = new Intent(Intent.ACTION_GET_CONTENT);
        i.setType("image/*");
        i.addCategory(Intent.CATEGORY_OPENABLE);
        try {
            a.startActivityForResult(Intent.createChooser(i, "选择图片"), requestCode);
        } catch (Exception e) {
            Ui.toast(a, "没有可用的相册应用", true);
        }
    }

    /** 解析 onActivityResult 的 data：读取显示名/大小/类型并复制到 cache/upload_tmp。 */
    public static Picked resolve(Activity a, Intent data) {
        Picked p = new Picked();
        if (data == null || data.getData() == null) {
            p.error = "未选择文件";
            return p;
        }
        Uri uri = data.getData();
        ContentResolver cr = a.getContentResolver();
        String name = "";
        long size = -1;
        Cursor cur = null;
        try {
            cur = cr.query(uri, new String[]{OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE}, null, null, null);
            if (cur != null && cur.moveToFirst()) {
                int ni = cur.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                int si = cur.getColumnIndex(OpenableColumns.SIZE);
                if (ni >= 0) {
                    name = cur.getString(ni);
                }
                if (si >= 0 && !cur.isNull(si)) {
                    size = cur.getLong(si);
                }
            }
        } catch (Exception ignored) {
        } finally {
            if (cur != null) {
                cur.close();
            }
        }
        if (name == null || name.trim().isEmpty()) {
            String last = uri.getLastPathSegment();
            name = last == null || last.isEmpty() ? "附件" : last.substring(last.lastIndexOf('/') + 1);
        }
        String mime = cr.getType(uri);
        if (mime == null || mime.isEmpty()) {
            mime = mimeFromName(name);
        }
        if (p.mime == null || p.mime.isEmpty()) {
            p.mime = "application/octet-stream";
        }
        p.mime = mime;
        p.name = name;
        if (size > MAX_UPLOAD_BYTES) {
            p.error = "附件不能超过 8 MB";
            p.size = size;
            return p;
        }
        File dir = new File(a.getCacheDir(), "upload_tmp");
        if (!dir.exists()) {
            dir.mkdirs();
        }
        String safe = Format.safeFileName(name);
        if (safe.isEmpty()) {
            safe = "file";
        }
        File out = new File(dir, System.currentTimeMillis() + "_" + safe);
        InputStream in = null;
        FileOutputStream fos = null;
        try {
            in = cr.openInputStream(uri);
            if (in == null) {
                p.error = "无法读取所选文件";
                return p;
            }
            fos = new FileOutputStream(out);
            byte[] buf = new byte[16384];
            long total = 0;
            int n;
            while ((n = in.read(buf)) > 0) {
                total += n;
                if (total > MAX_UPLOAD_BYTES) {
                    p.error = "附件不能超过 8 MB";
                    out.delete();
                    return p;
                }
                fos.write(buf, 0, n);
            }
            fos.flush();
            p.file = out;
            p.size = total;
            if (p.name.isEmpty()) {
                p.name = safe;
            }
        } catch (Exception e) {
            p.error = "读取文件失败：" + e.getClass().getSimpleName();
            out.delete();
        } finally {
            try {
                if (in != null) {
                    in.close();
                }
            } catch (Exception ignored) {
            }
            try {
                if (fos != null) {
                    fos.close();
                }
            } catch (Exception ignored) {
            }
        }
        return p;
    }

    public static String mimeFromName(String name) {
        if (name == null) {
            return "application/octet-stream";
        }
        int dot = name.lastIndexOf('.');
        if (dot >= 0 && dot < name.length() - 1) {
            String ext = name.substring(dot + 1).toLowerCase(Locale.ROOT);
            String m = LocalFileProvider.mimeForExtension(ext);
            if (m != null) {
                return m;
            }
        }
        return "application/octet-stream";
    }

    /** 附件 JSON → 下载到应用下载目录（后台线程），完成后回调。 */
    public static void download(final Activity a, final JSONObject att, final DownloadCb cb) {
        final Context app = a.getApplicationContext();
        final String url = Api.absolute(J.str(att, "url"));
        final String name = Format.safeFileName(J.str(att, "name", "附件"));
        final String mime = J.str(att, "mime", "application/octet-stream");
        if (url.isEmpty()) {
            if (cb != null) {
                cb.done(null, "附件地址无效");
            }
            return;
        }
        new Thread(new Runnable() {
            @Override
            public void run() {
                final File dir = LocalFileProvider.downloadsDir(app);
                if (!dir.exists()) {
                    dir.mkdirs();
                }
                final File out = new File(dir, name.isEmpty() ? ("moss_" + System.currentTimeMillis()) : name);
                final String err = downloadBlocking(app, url, out);
                new android.os.Handler(android.os.Looper.getMainLooper()).post(new Runnable() {
                    @Override
                    public void run() {
                        if (err != null) {
                            Ui.toast(a, "下载失败：" + err, true);
                            if (cb != null) {
                                cb.done(null, err);
                            }
                        } else {
                            Ui.toast(a, "已保存到 下载/MossDesk/" + out.getName(), false);
                            if (cb != null) {
                                cb.done(out, null);
                            }
                        }
                    }
                });
            }
        }, "moss-file-download").start();
        if (mime.isEmpty()) {
            // no-op
        }
    }

    public static String downloadBlocking(Context app, String url, File out) {
        java.net.HttpURLConnection c = null;
        try {
            c = (java.net.HttpURLConnection) new java.net.URL(url).openConnection();
            c.setConnectTimeout(10000);
            c.setReadTimeout(60000);
            c.setInstanceFollowRedirects(true);
            if (!Api.cookieHeader().isEmpty()) {
                c.setRequestProperty("Cookie", Api.cookieHeader());
            }
            int status = c.getResponseCode();
            if (status < 200 || status >= 300) {
                return "HTTP " + status;
            }
            InputStream in = c.getInputStream();
            OutputStream fos = new FileOutputStream(out);
            byte[] buf = new byte[16384];
            int n;
            while ((n = in.read(buf)) > 0) {
                fos.write(buf, 0, n);
            }
            fos.flush();
            fos.close();
            in.close();
            return null;
        } catch (Exception e) {
            return e.getClass().getSimpleName();
        } finally {
            if (c != null) {
                c.disconnect();
            }
        }
    }

    /** 下载后交给外部应用打开（带 FileProvider URI 与读权限）。 */
    public static void openAttachment(final Activity a, final JSONObject att) {
        final String mime = J.str(att, "mime", "application/octet-stream");
        download(a, att, new DownloadCb() {
            @Override
            public void done(File file, String error) {
                if (file != null) {
                    openFile(a, file, mime);
                }
            }
        });
    }

    public static void shareAttachment(final Activity a, final JSONObject att) {
        final String mime = J.str(att, "mime", "application/octet-stream");
        download(a, att, new DownloadCb() {
            @Override
            public void done(File file, String error) {
                if (file != null) {
                    shareFile(a, file, mime);
                }
            }
        });
    }

    public static void openFile(Activity a, File file, String mime) {
        try {
            Uri uri = LocalFileProvider.uriForDownload(file.getName());
            Intent i = new Intent(Intent.ACTION_VIEW);
            i.setDataAndType(uri, mime == null || mime.isEmpty() ? "application/octet-stream" : mime);
            i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            a.startActivity(Intent.createChooser(i, "打开方式"));
        } catch (Exception e) {
            Ui.toast(a, "没有可打开该文件的应用", true);
        }
    }

    public static void shareFile(Activity a, File file, String mime) {
        try {
            Uri uri = LocalFileProvider.uriForDownload(file.getName());
            Intent i = new Intent(Intent.ACTION_SEND);
            i.setType(mime == null || mime.isEmpty() ? "application/octet-stream" : mime);
            i.putExtra(Intent.EXTRA_STREAM, uri);
            i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            a.startActivity(Intent.createChooser(i, "分享文件"));
        } catch (Exception e) {
            Ui.toast(a, "没有可分享该文件的应用", true);
        }
    }

    public static boolean isImage(String mime) {
        return mime != null && mime.toLowerCase(Locale.ROOT).startsWith("image/");
    }
}
