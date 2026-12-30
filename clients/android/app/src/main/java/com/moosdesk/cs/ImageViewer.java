package com.moosdesk.cs;

import android.app.Activity;
import android.content.ContentValues;
import android.content.Context;
import android.graphics.Bitmap;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.provider.MediaStore;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;

import java.io.File;
import java.io.FileOutputStream;
import java.io.OutputStream;

/**
 * 全屏图片查看器：双指/双击缩放、拖动、下滑关闭、保存到相册（API 29+ MediaStore，旧系统落应用下载目录）。
 */
public final class ImageViewer {
    private ImageViewer() {
    }

    private static FrameLayout current;

    public static boolean isShowing() {
        return current != null && current.getParent() != null;
    }

    public static boolean dismissTop() {
        if (!isShowing()) {
            return false;
        }
        final FrameLayout root = current;
        current = null;
        ViewGroup parent = (ViewGroup) root.getParent();
        if (parent != null) {
            root.animate().alpha(0f).setDuration(150).withEndAction(new Runnable() {
                @Override
                public void run() {
                    ViewGroup p = (ViewGroup) root.getParent();
                    if (p != null) {
                        p.removeView(root);
                    }
                }
            }).start();
        }
        return true;
    }

    public static void show(final Activity a, final String url, final String title) {
        final FrameLayout overlay = MainActivity.overlay();
        if (a == null || a.isFinishing() || overlay == null || url == null || url.isEmpty()) {
            return;
        }
        dismissTop();
        final FrameLayout root = new FrameLayout(a);
        root.setBackgroundColor(0xF210100E);
        root.setClickable(true);
        root.setLayoutParams(new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        final ZoomImageView zoom = new ZoomImageView(a);
        zoom.setLayoutParams(new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        zoom.setPadding(Ui.dp(a, 8), Ui.dp(a, 72), Ui.dp(a, 8), Ui.dp(a, 48));
        root.addView(zoom);

        final ProgressBar pb = new ProgressBar(a);
        pb.setIndeterminate(true);
        FrameLayout.LayoutParams plp = new FrameLayout.LayoutParams(Ui.dp(a, 34), Ui.dp(a, 34), Gravity.CENTER);
        root.addView(pb, plp);
        pb.setIndeterminateTintList(android.content.res.ColorStateList.valueOf(Ui.CREAM));

        final TextView hint = Ui.text(a, "双指或双击放大 · 下滑关闭", 12, 0x99FBF9F4, Ui.SANS);
        hint.setGravity(Gravity.CENTER);
        FrameLayout.LayoutParams hlp = new FrameLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.BOTTOM | Gravity.CENTER_HORIZONTAL);
        hlp.bottomMargin = Ui.dp(a, 22);
        root.addView(hint, hlp);

        final LinearLayout bar = Ui.row(a);
        bar.setPadding(Ui.dp(a, 6), Ui.statusBarHeight(a) + Ui.dp(a, 6), Ui.dp(a, 6), Ui.dp(a, 6));
        FrameLayout close = Ui.iconButton(a, R.drawable.ic_close, Ui.CREAM, 44, 22, new Runnable() {
            @Override
            public void run() {
                dismissTop();
            }
        });
        bar.addView(close);
        TextView t = Ui.text(a, title == null || title.isEmpty() ? "图片" : title, 15, Ui.CREAM, Ui.MEDIUM);
        t.setSingleLine(true);
        t.setEllipsize(android.text.TextUtils.TruncateAt.MIDDLE);
        LinearLayout.LayoutParams tlp = Ui.lp(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f);
        tlp.leftMargin = Ui.dp(a, 4);
        bar.addView(t, tlp);
        final FrameLayout saveBtn = Ui.iconButton(a, R.drawable.ic_download, Ui.CREAM, 44, 22, null);
        saveBtn.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                save(a, url, title);
            }
        });
        bar.addView(saveBtn);
        FrameLayout.LayoutParams blp = new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.TOP);
        root.addView(bar, blp);

        zoom.setOnDismiss(new Runnable() {
            @Override
            public void run() {
                dismissTop();
            }
        });

        overlay.addView(root);
        current = root;
        root.setAlpha(0f);
        root.animate().alpha(1f).setDuration(160).start();

        ImageLoader.load(zoom, Api.absolute(url), 2048, new Runnable() {
            @Override
            public void run() {
                pb.setVisibility(View.GONE);
                zoom.fit();
            }
        }, new ImageLoader.Done() {
            @Override
            public void run(boolean ok) {
                pb.setVisibility(View.GONE);
                if (!ok) {
                    hint.setText("图片加载失败（格式不支持或网络异常）");
                }
            }
        });
    }

    /** 保存图片：API 29+ 写入相册 Pictures/MossDesk；旧系统写入应用下载目录（可在「我的 › 服务器」下载目录查看）。 */
    public static void save(final Activity a, final String url, final String title) {
        final Context ctx = a.getApplicationContext();
        final String baseName = "moss_" + System.currentTimeMillis();
        final Handler main = new Handler(Looper.getMainLooper());
        new Thread(new Runnable() {
            @Override
            public void run() {
                final Bitmap bmp = ImageLoader.fetchBitmap(ctx, Api.absolute(url), 2400);
                if (bmp == null) {
                    main.post(new Runnable() {
                        @Override
                        public void run() {
                            Ui.toast(a, "保存失败：图片无法读取", true);
                        }
                    });
                    return;
                }
                boolean ok = false;
                String where = "";
                try {
                    if (Build.VERSION.SDK_INT >= 29) {
                        ContentValues cv = new ContentValues();
                        cv.put(MediaStore.Images.Media.DISPLAY_NAME, baseName + ".png");
                        cv.put(MediaStore.Images.Media.MIME_TYPE, "image/png");
                        cv.put(MediaStore.Images.Media.RELATIVE_PATH, Environment.DIRECTORY_PICTURES + "/MossDesk");
                        cv.put(MediaStore.Images.Media.IS_PENDING, 1);
                        Uri uri = ctx.getContentResolver().insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, cv);
                        if (uri != null) {
                            OutputStream os = ctx.getContentResolver().openOutputStream(uri);
                            if (os != null) {
                                bmp.compress(Bitmap.CompressFormat.PNG, 100, os);
                                os.flush();
                                os.close();
                                cv.clear();
                                cv.put(MediaStore.Images.Media.IS_PENDING, 0);
                                ctx.getContentResolver().update(uri, cv, null, null);
                                ok = true;
                                where = "相册 Pictures/MossDesk";
                            }
                        }
                    } else {
                        File dir = LocalFileProvider.downloadsDir(ctx);
                        if (!dir.exists()) {
                            dir.mkdirs();
                        }
                        File f = new File(dir, baseName + ".png");
                        FileOutputStream fos = new FileOutputStream(f);
                        bmp.compress(Bitmap.CompressFormat.PNG, 100, fos);
                        fos.flush();
                        fos.close();
                        ok = true;
                        where = "下载/MossDesk";
                    }
                } catch (Throwable t) {
                    ok = false;
                }
                final boolean success = ok;
                final String location = where;
                main.post(new Runnable() {
                    @Override
                    public void run() {
                        Ui.toast(a, success ? "已保存到" + location : "保存失败，请检查存储空间", !success);
                    }
                });
            }
        }, "moss-img-save").start();
    }
}
