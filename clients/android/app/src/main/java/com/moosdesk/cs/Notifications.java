package com.moosdesk.cs;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;

/**
 * 系统通知：新消息提醒（页面内 Notification polyfill 触发）与文件保存完成。
 * Android 13+ 需要运行时 POST_NOTIFICATIONS 权限；低版本用 areNotificationsEnabled 判断。
 */
public final class Notifications {
    public static final String CHANNEL_MESSAGES = "moss_messages";
    public static final String CHANNEL_DOWNLOADS = "moss_downloads";
    public static final String PERMISSION_POST_NOTIFICATIONS = "android.permission.POST_NOTIFICATIONS";
    private static final int FLAGS = PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE;

    private Notifications() {
    }

    public static void ensureChannels(Context ctx) {
        if (Build.VERSION.SDK_INT < 26) {
            return;
        }
        NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) {
            return;
        }
        NotificationChannel msg = new NotificationChannel(CHANNEL_MESSAGES, "新消息提醒", NotificationManager.IMPORTANCE_HIGH);
        msg.setDescription("客服工作台的新消息、待办提醒");
        msg.enableVibration(true);
        msg.setShowBadge(true);
        nm.createNotificationChannel(msg);

        NotificationChannel dl = new NotificationChannel(CHANNEL_DOWNLOADS, "下载与文件", NotificationManager.IMPORTANCE_LOW);
        dl.setDescription("文件保存完成、安装包下载");
        dl.setShowBadge(false);
        nm.createNotificationChannel(dl);
    }

    /** 权限状态："granted" | "denied" | "default"（仅 Android 13+ 可能为 default）。 */
    public static String permissionState(Context ctx) {
        if (Build.VERSION.SDK_INT >= 33) {
            int granted = ctx.checkSelfPermission(PERMISSION_POST_NOTIFICATIONS);
            if (granted == PackageManager.PERMISSION_GRANTED) {
                return "granted";
            }
            // 用户是否还能看到系统授权弹窗（大致判断：之前是否请求过）
            boolean asked = ctx.getSharedPreferences(ServerConfig.PREFS, Context.MODE_PRIVATE)
                    .getBoolean("notif_perm_asked", false);
            return asked ? "denied" : "default";
        }
        return canPost(ctx) ? "granted" : "denied";
    }

    public static boolean canPost(Context ctx) {
        if (Build.VERSION.SDK_INT >= 33) {
            return ctx.checkSelfPermission(PERMISSION_POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED;
        }
        NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        return nm == null || nm.areNotificationsEnabled();
    }

    public static void markAsked(Context ctx) {
        ctx.getSharedPreferences(ServerConfig.PREFS, Context.MODE_PRIVATE)
                .edit().putBoolean("notif_perm_asked", true).apply();
    }

    public static void showMessage(Context ctx, int id, String title, String body, PendingIntent contentIntent) {
        show(ctx, id, CHANNEL_MESSAGES, title, body, contentIntent);
    }

    public static void show(Context ctx, int id, String channel, String title, String body, PendingIntent contentIntent) {
        NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null || !canPost(ctx)) {
            return;
        }
        ensureChannels(ctx);
        try {
            Notification.Builder b;
            if (Build.VERSION.SDK_INT >= 26) {
                b = new Notification.Builder(ctx, channel);
            } else {
                //noinspection deprecation
                b = new Notification.Builder(ctx);
            }
            b.setSmallIcon(R.drawable.ic_stat_leaf);
            b.setContentTitle(title == null || title.isEmpty() ? "Moss Desk 客服" : title);
            b.setContentText(body == null ? "" : body);
            b.setStyle(new Notification.BigTextStyle().bigText(body == null ? "" : body));
            b.setAutoCancel(true);
            b.setShowWhen(true);
            b.setWhen(System.currentTimeMillis());
            b.setColor(0xFF2F5D43);
            if (contentIntent != null) {
                b.setContentIntent(contentIntent);
            }
            nm.notify(id, b.build());
        } catch (Exception e) {
            // 通知失败不影响主流程
        }
    }

    /** 点击通知回到应用。 */
    public static PendingIntent appIntent(Context ctx, int requestCode) {
        Intent i = new Intent(ctx, MainActivity.class);
        i.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        return PendingIntent.getActivity(ctx, requestCode, i, FLAGS);
    }

    /** 点击通知用外部应用打开保存的文件。 */
    public static PendingIntent viewIntent(Context ctx, int requestCode, Uri uri, String mime) {
        Intent i = new Intent(Intent.ACTION_VIEW);
        i.setDataAndType(uri, mime == null || mime.isEmpty() ? "*/*" : mime);
        i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
        return PendingIntent.getActivity(ctx, requestCode, i, FLAGS);
    }
}
