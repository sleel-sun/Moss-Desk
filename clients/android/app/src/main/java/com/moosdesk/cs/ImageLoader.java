package com.moosdesk.cs;

import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.os.Handler;
import android.os.Looper;
import android.util.LruCache;
import android.widget.ImageView;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * 轻量图片加载器：内存 LruCache + 磁盘缓存 + 3 线程解码，自动按目标尺寸降采样。
 * 用于消息附件缩略图、头像图片、大图预览；不使用任何第三方图片库。
 */
public final class ImageLoader {
    private ImageLoader() {
    }

    public interface Done {
        void run(boolean ok);
    }

    private static final LruCache<String, Bitmap> CACHE = new LruCache<String, Bitmap>(24 * 1024 * 1024) {
        @Override
        protected int sizeOf(String key, Bitmap value) {
            return value == null ? 0 : value.getByteCount();
        }
    };
    private static final ExecutorService POOL = Executors.newFixedThreadPool(3);
    private static final Handler MAIN = new Handler(Looper.getMainLooper());

    public static void load(final ImageView target, final String url) {
        load(target, url, 1080, null, null);
    }

    public static void load(final ImageView target, final String url, final Done done) {
        load(target, url, 1080, null, done);
    }

    public static void load(final ImageView target, final String url, final int maxPx, final Runnable onSuccess, final Done done) {
        if (target == null) {
            return;
        }
        if (url == null || url.trim().isEmpty()) {
            target.setTag(R.id.tag_image_url, null);
            target.setImageDrawable(null);
            if (done != null) {
                done.run(false);
            }
            return;
        }
        final String key = url + "#" + maxPx;
        target.setTag(R.id.tag_image_url, key);
        Bitmap cached = CACHE.get(key);
        if (cached != null) {
            target.setImageBitmap(cached);
            if (onSuccess != null) {
                onSuccess.run();
            }
            if (done != null) {
                done.run(true);
            }
            return;
        }
        final Context ctx = target.getContext().getApplicationContext();
        final Context appCtx = ctx;
        POOL.execute(new Runnable() {
            @Override
            public void run() {
                final Bitmap bmp = fetchBitmap(appCtx, url, maxPx);
                if (bmp != null) {
                    CACHE.put(key, bmp);
                }
                MAIN.post(new Runnable() {
                    @Override
                    public void run() {
                        if (key.equals(target.getTag(R.id.tag_image_url))) {
                            if (bmp != null) {
                                target.setImageBitmap(bmp);
                                if (onSuccess != null) {
                                    onSuccess.run();
                                }
                            }
                        }
                        if (done != null) {
                            done.run(bmp != null);
                        }
                    }
                });
            }
        });
    }

    /** 同步取图（后台线程）。 */
    public static Bitmap fetchBitmap(Context ctx, String url, int maxPx) {
        try {
            File f = fetchFile(ctx, url);
            if (f == null) {
                return null;
            }
            BitmapFactory.Options bounds = new BitmapFactory.Options();
            bounds.inJustDecodeBounds = true;
            BitmapFactory.decodeFile(f.getAbsolutePath(), bounds);
            if (bounds.outWidth <= 0 || bounds.outHeight <= 0) {
                return null;
            }
            int sample = 1;
            int limit = Math.max(240, maxPx);
            while (bounds.outWidth / (sample * 2) >= limit && bounds.outHeight / (sample * 2) >= limit) {
                sample *= 2;
            }
            BitmapFactory.Options opts = new BitmapFactory.Options();
            opts.inSampleSize = sample;
            opts.inPreferredConfig = Bitmap.Config.ARGB_8888;
            return BitmapFactory.decodeFile(f.getAbsolutePath(), opts);
        } catch (Throwable t) {
            return null;
        }
    }

    /** 同步下载到磁盘缓存并返回文件（后台线程）。 */
    public static File fetchFile(Context ctx, String url) {
        try {
            String full = Api.absolute(url);
            if (full.isEmpty()) {
                return null;
            }
            File dir = new File(ctx.getCacheDir(), "img");
            if (!dir.exists()) {
                dir.mkdirs();
            }
            File f = new File(dir, sha1(full));
            if (f.exists() && f.length() > 0) {
                return f;
            }
            HttpURLConnection c = (HttpURLConnection) new URL(full).openConnection();
            c.setConnectTimeout(10000);
            c.setReadTimeout(30000);
            c.setInstanceFollowRedirects(true);
            c.setRequestProperty("Accept", "image/*,*/*");
            if (!Api.cookieHeader().isEmpty()) {
                c.setRequestProperty("Cookie", Api.cookieHeader());
            }
            int status = c.getResponseCode();
            if (status < 200 || status >= 300) {
                c.disconnect();
                return null;
            }
            String ct = c.getContentType();
            if (ct != null && ct.toLowerCase().contains("svg")) {
                c.disconnect();
                return null;
            }
            File tmp = new File(dir, sha1(full) + ".tmp");
            InputStream is = c.getInputStream();
            FileOutputStream fos = new FileOutputStream(tmp);
            byte[] buf = new byte[8192];
            int n;
            while ((n = is.read(buf)) > 0) {
                fos.write(buf, 0, n);
            }
            fos.flush();
            fos.close();
            is.close();
            c.disconnect();
            if (tmp.length() < 8 || !tmp.renameTo(f)) {
                tmp.delete();
                return f.exists() ? f : null;
            }
            return f;
        } catch (Throwable t) {
            return null;
        }
    }

    public static void evict(String url) {
        if (url == null) {
            return;
        }
        CACHE.remove(url + "#1080");
        CACHE.remove(url + "#2048");
        CACHE.remove(url + "#480");
    }

    public static void clearMemory() {
        CACHE.evictAll();
    }

    private static String sha1(String s) {
        try {
            MessageDigest md = MessageDigest.getInstance("SHA-1");
            byte[] d = md.digest(s.getBytes("UTF-8"));
            StringBuilder sb = new StringBuilder();
            for (byte b : d) {
                sb.append(String.format("%02x", b));
            }
            return sb.toString();
        } catch (Exception e) {
            return String.valueOf(s.hashCode());
        }
    }
}
