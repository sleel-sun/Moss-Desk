package com.moosdesk.cs;

import android.content.Context;
import android.content.Intent;
import android.net.Uri;

/** 系统外部跳转：浏览器、邮件、电话、分享、应用市场等。 */
public final class Links {
    private Links() {
    }

    /** 打开链接（无协议时默认 https）。 */
    public static void open(Context c, String url) {
        if (c == null || url == null) {
            return;
        }
        String target = url.trim();
        if (target.isEmpty()) {
            return;
        }
        if (!Format.isAbsoluteUrl(target)) {
            target = "https://" + target;
        }
        try {
            Intent i = new Intent(Intent.ACTION_VIEW, Uri.parse(target));
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            c.startActivity(i);
        } catch (Exception e) {
            Ui.toast(MainActivity.get(), "无法打开链接：" + target, true);
        }
    }

    /** 发邮件。 */
    public static void mail(Context c, String email) {
        if (c == null || email == null || email.trim().isEmpty()) {
            return;
        }
        try {
            Intent i = new Intent(Intent.ACTION_SENDTO, Uri.parse("mailto:" + Uri.encode(email.trim())));
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            c.startActivity(i);
        } catch (Exception e) {
            Ui.toast(MainActivity.get(), "未找到可用的邮件应用", true);
        }
    }

    /** 拨打电话。 */
    public static void tel(Context c, String phone) {
        if (c == null || phone == null || phone.trim().isEmpty()) {
            return;
        }
        try {
            Intent i = new Intent(Intent.ACTION_DIAL, Uri.parse("tel:" + Uri.encode(phone.trim())));
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            c.startActivity(i);
        } catch (Exception e) {
            Ui.toast(MainActivity.get(), "未找到可用的电话应用", true);
        }
    }
}
