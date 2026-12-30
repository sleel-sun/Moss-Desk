package com.moosdesk.cs;

import android.content.ContentProvider;
import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.net.Uri;
import android.os.Environment;
import android.os.ParcelFileDescriptor;
import android.provider.OpenableColumns;

import java.io.File;
import java.io.FileNotFoundException;
import java.io.IOException;
import java.util.List;
import java.util.Locale;

/**
 * 轻量 ContentProvider：
 *  - content://com.moosdesk.cs.files/incoming/<name>  相机拍照的临时输出（cacheDir/incoming）
 *  - content://com.moosdesk.cs.files/downloads/<name> 回退保存的文件（外部应用专属 Downloads/MossDesk）
 * 仅允许按文件名访问固定目录，拒绝路径穿越。
 */
public class LocalFileProvider extends ContentProvider {
    public static final String AUTHORITY = "com.moosdesk.cs.files";
    private static final String ROOT_INCOMING = "incoming";
    private static final String ROOT_DOWNLOADS = "downloads";

    public static File incomingDir(Context ctx) {
        File d = new File(ctx.getCacheDir(), ROOT_INCOMING);
        if (!d.exists()) {
            //noinspection ResultOfMethodCallIgnored
            d.mkdirs();
        }
        return d;
    }

    public static File downloadsDir(Context ctx) {
        File base = ctx.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS);
        if (base == null) {
            base = new File(ctx.getFilesDir(), "downloads");
        }
        File d = new File(base, "MossDesk");
        if (!d.exists()) {
            //noinspection ResultOfMethodCallIgnored
            d.mkdirs();
        }
        return d;
    }

    public static Uri uriForIncoming(String name) {
        return new Uri.Builder().scheme("content").authority(AUTHORITY)
                .appendPath(ROOT_INCOMING).appendPath(name).build();
    }

    public static Uri uriForDownload(String name) {
        return new Uri.Builder().scheme("content").authority(AUTHORITY)
                .appendPath(ROOT_DOWNLOADS).appendPath(name).build();
    }

    private File resolve(Uri uri) throws FileNotFoundException {
        List<String> segs = uri.getPathSegments();
        if (segs == null || segs.size() != 2) {
            throw new FileNotFoundException("bad uri: " + uri);
        }
        String root = segs.get(0);
        String name = segs.get(1);
        if (name.isEmpty() || name.equals(".") || name.equals("..")
                || name.indexOf('/') >= 0 || name.indexOf('\\') >= 0 || name.indexOf('\0') >= 0) {
            throw new FileNotFoundException("bad name");
        }
        Context ctx = getContext();
        if (ctx == null) {
            throw new FileNotFoundException("no context");
        }
        File dir;
        if (ROOT_INCOMING.equals(root)) {
            dir = incomingDir(ctx);
        } else if (ROOT_DOWNLOADS.equals(root)) {
            dir = downloadsDir(ctx);
        } else {
            throw new FileNotFoundException("bad root: " + root);
        }
        File f = new File(dir, name);
        try {
            String canonicalDir = dir.getCanonicalPath();
            String canonicalFile = f.getCanonicalPath();
            if (!canonicalFile.startsWith(canonicalDir + File.separator)) {
                throw new FileNotFoundException("escape");
            }
        } catch (IOException e) {
            throw new FileNotFoundException("io error");
        }
        return f;
    }

    @Override
    public boolean onCreate() {
        return true;
    }

    @Override
    public String getType(Uri uri) {
        String name = uri == null ? null : uri.getLastPathSegment();
        if (name == null) {
            return "application/octet-stream";
        }
        int dot = name.lastIndexOf('.');
        if (dot >= 0 && dot < name.length() - 1) {
            String ext = name.substring(dot + 1).toLowerCase(Locale.ROOT);
            String mime = mimeForExtension(ext);
            if (mime != null && !mime.isEmpty()) {
                return mime;
            }
        }
        return "application/octet-stream";
    }

    /** 自带扩展名 → MIME 映射（不依赖任何 Web 组件）。 */
    static String mimeForExtension(String ext) {
        if (ext == null) {
            return null;
        }
        switch (ext.toLowerCase(Locale.ROOT)) {
            case "png": return "image/png";
            case "jpg":
            case "jpeg": return "image/jpeg";
            case "webp": return "image/webp";
            case "gif": return "image/gif";
            case "bmp": return "image/bmp";
            case "svg": return "image/svg+xml";
            case "heic": return "image/heic";
            case "pdf": return "application/pdf";
            case "zip": return "application/zip";
            case "txt":
            case "log": return "text/plain";
            case "csv": return "text/csv";
            case "json": return "application/json";
            case "md": return "text/markdown";
            case "mp4": return "video/mp4";
            case "mp3": return "audio/mpeg";
            case "m4a": return "audio/mp4";
            case "doc": return "application/msword";
            case "docx": return "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
            case "xls": return "application/vnd.ms-excel";
            case "xlsx": return "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
            default: return null;
        }
    }

    @Override
    public ParcelFileDescriptor openFile(Uri uri, String mode) throws FileNotFoundException {
        File f = resolve(uri);
        boolean write = mode != null && (mode.contains("w") || mode.contains("t"));
        int pfdMode;
        if (write) {
            pfdMode = ParcelFileDescriptor.MODE_READ_WRITE | ParcelFileDescriptor.MODE_CREATE | ParcelFileDescriptor.MODE_TRUNCATE;
        } else {
            if (!f.exists()) {
                throw new FileNotFoundException("not found: " + uri);
            }
            pfdMode = ParcelFileDescriptor.MODE_READ_ONLY;
        }
        return ParcelFileDescriptor.open(f, pfdMode);
    }

    @Override
    public Cursor query(Uri uri, String[] projection, String selection, String[] selectionArgs, String sortOrder) {
        File f;
        try {
            f = resolve(uri);
        } catch (FileNotFoundException e) {
            return null;
        }
        if (!f.exists()) {
            return null;
        }
        String[] cols = projection != null ? projection : new String[]{OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE};
        MatrixCursor c = new MatrixCursor(cols, 1);
        Object[] row = new Object[cols.length];
        for (int i = 0; i < cols.length; i++) {
            String col = cols[i];
            if (OpenableColumns.DISPLAY_NAME.equals(col)) {
                row[i] = f.getName();
            } else if (OpenableColumns.SIZE.equals(col)) {
                row[i] = f.length();
            } else {
                row[i] = null;
            }
        }
        c.addRow(row);
        return c;
    }

    @Override
    public Uri insert(Uri uri, ContentValues values) {
        return null;
    }

    @Override
    public int delete(Uri uri, String selection, String[] selectionArgs) {
        return 0;
    }

    @Override
    public int update(Uri uri, ContentValues values, String selection, String[] selectionArgs) {
        return 0;
    }
}
