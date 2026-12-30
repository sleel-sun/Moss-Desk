package com.moosdesk.cs;

import org.json.JSONObject;

/** 会话状态/优先级/渠道的展示映射（与网页端 src/components/ui.jsx 保持一致）。 */
public final class Conversations {
    private Conversations() {
    }

    public static String statusLabel(String status) {
        if ("open".equals(status)) {
            return "待回复";
        }
        if ("pending".equals(status)) {
            return "等待客户";
        }
        if ("resolved".equals(status)) {
            return "已解决";
        }
        return status == null ? "" : status;
    }

    public static int statusBg(String status) {
        if ("open".equals(status)) {
            return Ui.FOREST_SOFT;
        }
        if ("pending".equals(status)) {
            return Ui.GOLD_SOFT;
        }
        if ("resolved".equals(status)) {
            return Ui.OAT;
        }
        return Ui.OAT;
    }

    public static int statusFg(String status) {
        if ("open".equals(status)) {
            return Ui.FOREST;
        }
        if ("pending".equals(status)) {
            return 0xFF8A6A2A;
        }
        if ("resolved".equals(status)) {
            return Ui.INK3;
        }
        return Ui.INK3;
    }

    public static String priorityLabel(String priority) {
        if ("low".equals(priority)) {
            return "低";
        }
        if ("normal".equals(priority) || priority == null || priority.isEmpty()) {
            return "普通";
        }
        if ("high".equals(priority)) {
            return "高";
        }
        if ("urgent".equals(priority)) {
            return "紧急";
        }
        return priority;
    }

    public static int priorityColor(String priority) {
        if ("urgent".equals(priority)) {
            return Ui.RED;
        }
        if ("high".equals(priority)) {
            return Ui.CORAL;
        }
        if ("low".equals(priority)) {
            return Ui.INK4;
        }
        return Ui.INK3;
    }

    public static int priorityIcon(String priority) {
        if ("urgent".equals(priority)) {
            return R.drawable.ic_bolt;
        }
        if ("high".equals(priority)) {
            return R.drawable.ic_arrow_up;
        }
        if ("low".equals(priority)) {
            return R.drawable.ic_arrow_down;
        }
        return R.drawable.ic_clock;
    }

    /** 渠道 → 图标（网站聊天/邮件/微信等）。 */
    public static int channelIcon(String channel) {
        if (channel == null) {
            return R.drawable.ic_globe;
        }
        if (channel.contains("邮件") || channel.toLowerCase(java.util.Locale.ROOT).contains("mail")) {
            return R.drawable.ic_mail;
        }
        if (channel.contains("电话") || channel.contains("手机") || channel.toLowerCase(java.util.Locale.ROOT).contains("phone")) {
            return R.drawable.ic_phone;
        }
        return R.drawable.ic_globe;
    }

    public static String contactName(JSONObject conv) {
        if (conv == null) {
            return "访客";
        }
        JSONObject contact = J.obj(conv, "contact");
        String name = contact == null ? "" : J.str(contact, "name");
        return name.isEmpty() ? "访客" : name;
    }

    public static String contactColor(JSONObject conv) {
        JSONObject contact = conv == null ? null : J.obj(conv, "contact");
        String color = contact == null ? "" : J.str(contact, "avatar_color");
        return color.isEmpty() ? "#8A7E6A" : color;
    }
}
