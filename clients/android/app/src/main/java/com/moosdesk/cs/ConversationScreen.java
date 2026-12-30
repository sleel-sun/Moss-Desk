package com.moosdesk.cs;

import android.content.Intent;
import android.graphics.PorterDuff;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.os.Handler;
import android.os.Looper;
import android.text.Editable;
import android.text.InputType;
import android.text.TextUtils;
import android.text.TextWatcher;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.GridLayout;
import android.widget.HorizontalScrollView;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.ScrollView;
import android.widget.TextView;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Date;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

/**
 * 原生对话详情页：消息流（回复/内部备注/AI/系统 + 图片与文件附件）、实时更新、
 * 回复与内部备注输入区（附件上传、快捷回复、AI 助手、同时发送邮件）、
 * 顶栏星标与更多操作（状态/指派/优先级/标签/查看联系人）。
 */
public class ConversationScreen extends Screen {
    private static final int MATCH = ViewGroup.LayoutParams.MATCH_PARENT;
    private static final int WRAP = ViewGroup.LayoutParams.WRAP_CONTENT;
    private static final int MAX_ATTACHMENTS = 6;
    private static final int MAX_BODY = 6000;

    private final String convId;
    private final Handler ui = new Handler(Looper.getMainLooper());

    private ScrollView scroll;
    private LinearLayout stream;
    private FrameLayout stateBox;
    private FrameLayout contactAvatarSlot;
    private TextView nameTv;
    private LinearLayout subRow;
    private FrameLayout starBtn;
    private FrameLayout moreBtn;

    private HorizontalScrollView pendingScroll;
    private LinearLayout pendingRow;
    private LinearLayout seg;
    private EditText input;
    private FrameLayout sendBtn;
    private ProgressBar sendProgress;
    private ImageView sendIcon;
    private FrameLayout attachBtn;
    private FrameLayout cannedBtn;
    private FrameLayout aiBtn;
    private LinearLayout emailRow;
    private FrameLayout emailToggle;
    private boolean emailOn = false;

    private final List<Pending> pending = new ArrayList<Pending>();

    private static final class Pending {
        File file;
        String name = "";
        String mime = "";
        long size;
        boolean image;
        boolean uploading;
        String attachmentId = "";
        String url = "";
        String error = "";
    }

    private int mode = 0; // 0 = 回复访客, 1 = 内部备注
    private boolean sending = false;
    private boolean starBusy = false;
    private boolean atBottom = true;
    private boolean loaded = false;
    private boolean shownOnce = false;
    private String renderKey = "";
    private JSONObject aiData;
    private boolean aiLoading = false;
    private String aiError = "";

    /** 当前会话 id（供 MainActivity 判断重复打开同一会话）。 */
    public String conversationId() {
        return convId;
    }

    public ConversationScreen(MainActivity m, String conversationId) {
        super(m);
        this.convId = conversationId == null ? "" : conversationId;
    }

    @Override
    protected View build() {
        LinearLayout root = Ui.column(c);
        root.setBackgroundColor(Ui.PAPER);
        root.setFocusableInTouchMode(true);

        // ---------------- 顶栏
        LinearLayout top = Ui.column(c);
        top.setBackgroundColor(Ui.PAPER);
        top.setPadding(Ui.dp(c, 4), Ui.dp(c, 6), Ui.dp(c, 4), Ui.dp(c, 7));

        LinearLayout row1 = Ui.row(c);
        row1.setGravity(Gravity.CENTER_VERTICAL);
        FrameLayout back = Ui.iconButton(c, R.drawable.ic_back, Ui.INK, new Runnable() {
            @Override
            public void run() {
                m.pop();
            }
        });
        back.setTag("conv_back");
        back.setContentDescription("返回");
        row1.addView(back);

        contactAvatarSlot = new FrameLayout(c);
        LinearLayout.LayoutParams avlp = new LinearLayout.LayoutParams(Ui.dp(c, 36), Ui.dp(c, 36));
        avlp.leftMargin = Ui.dp(c, 2);
        row1.addView(contactAvatarSlot, avlp);

        LinearLayout nameCol = Ui.column(c);
        nameTv = Ui.text(c, "对话", 16, Ui.INK, Ui.MEDIUM);
        nameTv.setSingleLine(true);
        nameTv.setEllipsize(TextUtils.TruncateAt.END);
        nameTv.setTag("conv_title");
        nameCol.addView(nameTv);
        subRow = Ui.row(c);
        subRow.setGravity(Gravity.CENTER_VERTICAL);
        subRow.setPadding(0, Ui.dp(c, 3), 0, 0);
        nameCol.addView(subRow);
        LinearLayout.LayoutParams nclp = new LinearLayout.LayoutParams(0, WRAP, 1f);
        nclp.leftMargin = Ui.dp(c, 9);
        row1.addView(nameCol, nclp);

        starBtn = Ui.iconButton(c, R.drawable.ic_star, Ui.INK3, 40, 19, new Runnable() {
            @Override
            public void run() {
                toggleStar();
            }
        });
        starBtn.setTag("conv_star");
        starBtn.setContentDescription("星标");
        row1.addView(starBtn);

        moreBtn = Ui.iconButton(c, R.drawable.ic_more, Ui.INK, 40, 20, new Runnable() {
            @Override
            public void run() {
                openMoreSheet();
            }
        });
        moreBtn.setTag("conv_more");
        moreBtn.setContentDescription("更多操作");
        row1.addView(moreBtn);
        top.addView(row1, Ui.match());
        root.addView(top, Ui.match());

        View topLine = new View(c);
        topLine.setBackgroundColor(Ui.LINE_SOFT);
        root.addView(topLine, new LinearLayout.LayoutParams(MATCH, Math.max(1, Ui.dp(c, 0.8f))));

        // ---------------- 消息区
        FrameLayout body = new FrameLayout(c);
        root.addView(body, new LinearLayout.LayoutParams(MATCH, 0, 1f));

        scroll = new ScrollView(c);
        scroll.setFillViewport(true);
        scroll.setVerticalScrollBarEnabled(false);
        scroll.setClipToPadding(false);
        scroll.setPadding(0, Ui.dp(c, 6), 0, Ui.dp(c, 12));
        scroll.setOverScrollMode(View.OVER_SCROLL_IF_CONTENT_SCROLLS);
        scroll.setTag("conv_scroll");
        stream = Ui.column(c);
        scroll.addView(stream, new FrameLayout.LayoutParams(MATCH, WRAP));
        body.addView(scroll, new FrameLayout.LayoutParams(MATCH, MATCH));

        stateBox = new FrameLayout(c);
        stateBox.setVisibility(View.GONE);
        body.addView(stateBox, new FrameLayout.LayoutParams(MATCH, MATCH));

        scroll.setOnScrollChangeListener(new View.OnScrollChangeListener() {
            @Override
            public void onScrollChange(View v, int sx, int sy, int oldSx, int oldSy) {
                View child = scroll.getChildAt(0);
                if (child == null) {
                    return;
                }
                int distance = child.getBottom() - scroll.getHeight() - scroll.getScrollY() - scroll.getPaddingBottom() + scroll.getPaddingTop();
                atBottom = distance <= Ui.dp(c, 56);
            }
        });

        // ---------------- 输入区
        LinearLayout composer = Ui.column(c);
        composer.setBackgroundColor(Ui.CARD);
        View cLine = new View(c);
        cLine.setBackgroundColor(Ui.LINE_SOFT);
        composer.addView(cLine, new LinearLayout.LayoutParams(MATCH, Math.max(1, Ui.dp(c, 0.8f))));

        pendingRow = Ui.row(c);
        pendingRow.setGravity(Gravity.CENTER_VERTICAL);
        pendingRow.setPadding(Ui.dp(c, 12), Ui.dp(c, 8), Ui.dp(c, 12), 0);
        pendingScroll = new HorizontalScrollView(c);
        pendingScroll.setHorizontalScrollBarEnabled(false);
        pendingScroll.setVisibility(View.GONE);
        pendingScroll.addView(pendingRow);
        composer.addView(pendingScroll, new LinearLayout.LayoutParams(MATCH, WRAP));

        seg = Ui.segmented(c, new String[]{"回复", "内部备注"}, 0);
        seg.setTag("conv_mode");
        seg.getChildAt(0).setTag("conv_mode_reply");
        seg.getChildAt(1).setTag("conv_mode_note");
        seg.getChildAt(0).setContentDescription("回复访客");
        seg.getChildAt(1).setContentDescription("内部备注");
        ((TextView) seg.getChildAt(0)).setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                setMode(0);
            }
        });
        ((TextView) seg.getChildAt(1)).setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                setMode(1);
            }
        });
        LinearLayout segWrap = Ui.row(c);
        segWrap.setPadding(Ui.dp(c, 12), Ui.dp(c, 8), Ui.dp(c, 12), Ui.dp(c, 4));
        segWrap.addView(seg, new LinearLayout.LayoutParams(MATCH, WRAP));
        composer.addView(segWrap, Ui.match());

        emailRow = Ui.row(c);
        emailRow.setGravity(Gravity.CENTER_VERTICAL);
        emailRow.setPadding(Ui.dp(c, 12), Ui.dp(c, 2), Ui.dp(c, 12), Ui.dp(c, 6));
        emailRow.setVisibility(View.GONE);
        emailToggle = Ui.toggle(c, false);
        emailToggle.setTag("conv_email_toggle");
        emailToggle.setContentDescription("同时发送邮件");
        emailToggle.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                emailOn = !emailOn;
                Ui.setToggle(emailToggle, emailOn);
            }
        });
        emailRow.addView(emailToggle, new LinearLayout.LayoutParams(Ui.dp(c, 42), Ui.dp(c, 24)));
        LinearLayout emailText = Ui.column(c);
        TextView emailLbl = Ui.text(c, "同时发送邮件", 12.5f, Ui.INK2, Ui.MEDIUM);
        emailText.addView(emailLbl);
        TextView emailHint = Ui.text(c, "回复将同时发到客户邮箱", 11, Ui.INK3, Ui.SANS);
        emailText.addView(emailHint);
        LinearLayout.LayoutParams etlp = new LinearLayout.LayoutParams(0, WRAP, 1f);
        etlp.leftMargin = Ui.dp(c, 10);
        emailRow.addView(emailText, etlp);
        composer.addView(emailRow, Ui.match());

        LinearLayout inputRow = Ui.row(c);
        inputRow.setGravity(Gravity.BOTTOM);
        inputRow.setPadding(Ui.dp(c, 8), Ui.dp(c, 2), Ui.dp(c, 8), Ui.dp(c, 8));

        attachBtn = Ui.iconButton(c, R.drawable.ic_attach, Ui.INK2, 40, 21, new Runnable() {
            @Override
            public void run() {
                openAttachSheet();
            }
        });
        attachBtn.setTag("conv_attach");
        attachBtn.setContentDescription("添加附件");
        inputRow.addView(attachBtn);

        input = new EditText(c);
        input.setHint("回复访客…");
        input.setTextSize(15);
        input.setTextColor(Ui.INK);
        input.setHintTextColor(Ui.INK4);
        input.setTypeface(Ui.SANS);
        input.setIncludeFontPadding(false);
        input.setGravity(Gravity.TOP | Gravity.START);
        input.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_MULTI_LINE | InputType.TYPE_TEXT_FLAG_CAP_SENTENCES);
        input.setMaxLines(5);
        input.setMinLines(1);
        input.setPadding(Ui.dp(c, 12), Ui.dp(c, 10), Ui.dp(c, 12), Ui.dp(c, 10));
        input.setBackground(Ui.roundStroke(c, Ui.WHITE, 14, Ui.LINE, 1));
        input.setTag("conv_input");
        input.setContentDescription("消息输入框");
        input.addTextChangedListener(new TextWatcher() {
            @Override
            public void beforeTextChanged(CharSequence s, int start, int count, int after) {
            }

            @Override
            public void onTextChanged(CharSequence s, int start, int before, int count) {
            }

            @Override
            public void afterTextChanged(Editable s) {
                updateSendState();
            }
        });
        LinearLayout.LayoutParams ilp = new LinearLayout.LayoutParams(0, WRAP, 1f);
        ilp.leftMargin = Ui.dp(c, 2);
        ilp.rightMargin = Ui.dp(c, 6);
        inputRow.addView(input, ilp);

        sendBtn = new FrameLayout(c);
        sendBtn.setTag("conv_send");
        sendBtn.setContentDescription("发送");
        sendBtn.setClickable(true);
        sendBtn.setFocusable(true);
        sendBtn.setBackground(Ui.rippleCircle(c, Ui.round(c, Ui.FOREST, 21), 0x33FFFFFF));
        sendIcon = Ui.icon(c, R.drawable.ic_send, Ui.CREAM, 19);
        FrameLayout.LayoutParams silp = new FrameLayout.LayoutParams(Ui.dp(c, 19), Ui.dp(c, 19));
        silp.gravity = Gravity.CENTER;
        sendBtn.addView(sendIcon, silp);
        sendProgress = new ProgressBar(c, null, android.R.attr.progressBarStyleSmall);
        sendProgress.setIndeterminate(true);
        sendProgress.setVisibility(View.GONE);
        try {
            sendProgress.getIndeterminateDrawable().setColorFilter(Ui.CREAM, PorterDuff.Mode.SRC_IN);
        } catch (Exception ignored) {
        }
        FrameLayout.LayoutParams plp = new FrameLayout.LayoutParams(Ui.dp(c, 18), Ui.dp(c, 18));
        plp.gravity = Gravity.CENTER;
        sendBtn.addView(sendProgress, plp);
        sendBtn.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                send();
            }
        });
        LinearLayout.LayoutParams sblp = new LinearLayout.LayoutParams(Ui.dp(c, 42), Ui.dp(c, 42));
        sblp.bottomMargin = Ui.dp(c, 2);
        inputRow.addView(sendBtn, sblp);
        composer.addView(inputRow, Ui.match());

        LinearLayout actionRow = Ui.row(c);
        actionRow.setGravity(Gravity.CENTER_VERTICAL);
        actionRow.setPadding(Ui.dp(c, 12), 0, Ui.dp(c, 12), Ui.dp(c, 9));
        cannedBtn = Ui.iconButton(c, R.drawable.ic_bolt, Ui.INK2, 40, 19, new Runnable() {
            @Override
            public void run() {
                openCannedSheet();
            }
        });
        cannedBtn.setTag("conv_canned");
        cannedBtn.setContentDescription("快捷回复");
        actionRow.addView(cannedBtn);
        TextView cannedLbl = Ui.text(c, "快捷回复", 12, Ui.INK3, Ui.MEDIUM);
        actionRow.addView(cannedLbl);
        LinearLayout.LayoutParams aip = new LinearLayout.LayoutParams(0, Math.max(1, Ui.dp(c, 1)), 1f);
        actionRow.addView(new View(c), aip);
        TextView aiLbl = Ui.text(c, "AI 助手", 12, Ui.FOREST, Ui.MEDIUM);
        aiBtn = Ui.iconButton(c, R.drawable.ic_sparkle, Ui.FOREST, 40, 19, new Runnable() {
            @Override
            public void run() {
                openAiSheet();
            }
        });
        aiBtn.setTag("conv_ai");
        aiBtn.setContentDescription("AI 助手");
        actionRow.addView(aiLbl);
        actionRow.addView(aiBtn);
        composer.addView(actionRow, Ui.match());

        root.addView(composer, Ui.match());
        return root;
    }

    // ------------------------------------------------------------------ 生命周期

    @Override
    public void onShow() {
        loaded = true;
        m.startRealtime();
        if (AppState.conversation(convId) == null) {
            ensureLoaded();
            return;
        }
        if (!shownOnce) {
            shownOnce = true;
            atBottom = true;
        }
        renderAll();
        markRead();
    }

    @Override
    public void onHide() {
        Ui.hideKeyboard(m);
    }

    @Override
    public void onStateChanged() {
        if (!loaded || AppState.conversation(convId) == null) {
            return;
        }
        refreshHeader();
        String key = messageKey();
        if (!key.equals(renderKey)) {
            renderMessages();
        }
        updateEmailRow();
    }

    @Override
    public void onResumeScreen() {
        if (loaded && AppState.conversation(convId) != null) {
            onStateChanged();
        }
    }

    @Override
    public void onDestroy() {
        ui.removeCallbacksAndMessages(null);
    }

    @Override
    public void onPermissionResult(int requestCode, String[] permissions, int[] grantResults) {
        if (requestCode == MainActivity.REQ_CAMERA) {
            boolean granted = grantResults != null && grantResults.length > 0
                    && grantResults[0] == android.content.pm.PackageManager.PERMISSION_GRANTED;
            if (granted) {
                m.launchCamera(MainActivity.REQ_PHOTO);
            } else {
                Ui.toast(m, "需要相机权限才能拍照", true);
            }
        }
    }

    @Override
    public void onActivityResult(int requestCode, int resultCode, Intent data) {
        if (requestCode == MainActivity.REQ_PHOTO) {
            File f = m.lastCameraFile;
            m.lastCameraFile = null;
            if (resultCode == android.app.Activity.RESULT_OK && f != null && f.exists() && f.length() > 0) {
                if (f.length() > Files.MAX_UPLOAD_BYTES) {
                    Ui.toast(m, "照片超过 8 MB，请重拍或从相册选择", true);
                    return;
                }
                Files.Picked p = new Files.Picked();
                p.file = f;
                p.size = f.length();
                p.mime = "image/jpeg";
                p.name = "照片_" + new SimpleDateFormat("yyyyMMdd_HHmmss", Locale.ROOT).format(new Date()) + ".jpg";
                startUpload(p);
            }
            return;
        }
        if (requestCode == MainActivity.REQ_PICK_IMAGE || requestCode == MainActivity.REQ_PICK_FILE) {
            if (resultCode != android.app.Activity.RESULT_OK) {
                return;
            }
            Files.Picked p = Files.resolve(m, data);
            if (p == null) {
                Ui.toast(m, "无法读取所选文件", true);
                return;
            }
            if (!p.error.isEmpty()) {
                Ui.toast(m, p.error, true);
                return;
            }
            if (p.file == null) {
                Ui.toast(m, "无法读取所选文件", true);
                return;
            }
            startUpload(p);
        }
    }

    // ------------------------------------------------------------------ 加载

    private void ensureLoaded() {
        showState(Ui.loadingState(c, "正在加载对话…"));
        Api.get("/api/bootstrap", new Api.Cb() {
            @Override
            public void ok(JSONObject json) {
                if (AppState.conversation(convId) == null) {
                    AppState.set(json);
                }
                if (AppState.conversation(convId) == null) {
                    showMissing();
                    refreshHeader();
                    return;
                }
                atBottom = true;
                renderAll();
                markRead();
            }

            @Override
            public void fail(Api.ApiError e) {
                showErrorState(e == null || e.getMessage() == null || e.getMessage().isEmpty() ? "加载失败，请检查网络" : e.getMessage());
                refreshHeader();
            }
        });
    }

    private void showState(View v) {
        stateBox.removeAllViews();
        stateBox.addView(v, new FrameLayout.LayoutParams(MATCH, WRAP, Gravity.CENTER));
        stateBox.setVisibility(View.VISIBLE);
        scroll.setVisibility(View.GONE);
    }

    private void showMissing() {
        showState(Ui.emptyState(c, R.drawable.ic_inbox, "对话不存在", "它可能已被删除，或不属于当前工作区。", "返回会话列表", new Runnable() {
            @Override
            public void run() {
                m.pop();
            }
        }));
    }

    private void showErrorState(final String message) {
        showState(Ui.errorState(c, message, new Runnable() {
            @Override
            public void run() {
                ensureLoaded();
            }
        }));
    }

    private void renderAll() {
        refreshHeader();
        renderMessages();
        updateEmailRow();
        updateSendState();
    }

    private String messageKey() {
        JSONObject conv = AppState.conversation(convId);
        if (conv == null) {
            return "none";
        }
        JSONArray arr = AppState.messages(conv);
        int n = arr == null ? 0 : arr.length();
        String lastId = "";
        if (n > 0) {
            JSONObject last = arr.optJSONObject(n - 1);
            if (last != null) {
                lastId = J.str(last, "id");
            }
        }
        JSONObject contact = J.obj(conv, "contact");
        return n + ":" + lastId + ":" + J.str(contact, "name") + ":" + J.str(contact, "avatar_color");
    }

    // ------------------------------------------------------------------ 顶栏

    private static TextView statusPillFor(android.content.Context c, String status) {
        String label;
        int bg;
        int fg;
        if ("pending".equals(status)) {
            label = "等待客户";
            bg = Ui.GOLD_SOFT;
            fg = 0xFF8A6A2A;
        } else if ("resolved".equals(status)) {
            label = "已解决";
            bg = Ui.OAT;
            fg = Ui.INK3;
        } else {
            label = "待回复";
            bg = Ui.FOREST_SOFT;
            fg = Ui.FOREST;
        }
        TextView pill = Ui.pill(c, label, bg, fg);
        pill.setPadding(Ui.dp(c, 7), Ui.dp(c, 2), Ui.dp(c, 8), Ui.dp(c, 2));
        return pill;
    }

    private void refreshHeader() {
        JSONObject conv = AppState.conversation(convId);
        if (conv == null) {
            nameTv.setText("对话");
            return;
        }
        JSONObject contact = J.obj(conv, "contact");
        String name = J.str(contact, "name", "访客");
        if (name.isEmpty()) {
            name = "访客";
        }
        nameTv.setText(name);
        String color = J.str(contact, "avatar_color", "#8A7E6A");
        contactAvatarSlot.removeAllViews();
        contactAvatarSlot.addView(Ui.avatar(c, name, color, 36), new FrameLayout.LayoutParams(Ui.dp(c, 36), Ui.dp(c, 36)));

        boolean starred = J.bool(conv, "starred", false);
        Ui.setIcon(starBtn, starred ? R.drawable.ic_star_filled : R.drawable.ic_star);
        Ui.setIconColor(starBtn, starred ? Ui.GOLD : Ui.INK3);
        starBtn.setContentDescription(starred ? "取消星标" : "星标");

        subRow.removeAllViews();
        String status = J.str(conv, "status", "open");
        subRow.addView(statusPillFor(c, status));
        String channel = J.str(conv, "channel", "网站聊天");
        ImageView ci = Ui.icon(c, InboxTab.channelIcon(channel), Ui.INK3, 13);
        LinearLayout.LayoutParams cilp = new LinearLayout.LayoutParams(Ui.dp(c, 13), Ui.dp(c, 13));
        cilp.leftMargin = Ui.dp(c, 8);
        subRow.addView(ci, cilp);
        TextView ct = Ui.text(c, channel, 12, Ui.INK3, Ui.SANS);
        ct.setSingleLine(true);
        LinearLayout.LayoutParams ctlp = new LinearLayout.LayoutParams(WRAP, WRAP);
        ctlp.leftMargin = Ui.dp(c, 4);
        subRow.addView(ct, ctlp);
        JSONObject site = J.obj(conv, "site");
        String siteName = J.str(site, "name");
        if (!siteName.isEmpty()) {
            TextView st = Ui.text(c, " · " + siteName, 12, Ui.INK3, Ui.SANS);
            st.setSingleLine(true);
            st.setEllipsize(TextUtils.TruncateAt.END);
            subRow.addView(st, new LinearLayout.LayoutParams(WRAP, WRAP));
        }
    }

    private void toggleStar() {
        final JSONObject conv = AppState.conversation(convId);
        if (conv == null || starBusy) {
            return;
        }
        final boolean next = !J.bool(conv, "starred", false);
        starBusy = true;
        JSONObject body = new JSONObject();
        try {
            body.put("starred", next);
        } catch (Exception ignored) {
        }
        Api.patch("/api/conversations/" + Api.encodePath(convId), body, new Api.Cb() {
            @Override
            public void ok(JSONObject json) {
                starBusy = false;
                JSONObject c2 = json.optJSONObject("conversation");
                if (c2 != null) {
                    AppState.mergeConversation(c2);
                    AppState.notifyChanged();
                }
                Ui.toast(m, next ? "已加星标" : "已取消星标");
            }

            @Override
            public void fail(Api.ApiError e) {
                starBusy = false;
                Ui.toast(m, e == null || e.getMessage() == null || e.getMessage().isEmpty() ? "操作失败，请重试" : e.getMessage(), true);
            }
        });
    }

    private void patchConversation(JSONObject body, final String okMsg) {
        Api.patch("/api/conversations/" + Api.encodePath(convId), body, new Api.Cb() {
            @Override
            public void ok(JSONObject json) {
                JSONObject c2 = json.optJSONObject("conversation");
                if (c2 != null) {
                    AppState.mergeConversation(c2);
                    AppState.notifyChanged();
                }
                if (okMsg != null && !okMsg.isEmpty()) {
                    Ui.toast(m, okMsg);
                }
            }

            @Override
            public void fail(Api.ApiError e) {
                Ui.toast(m, e == null || e.getMessage() == null || e.getMessage().isEmpty() ? "操作失败，请重试" : e.getMessage(), true);
            }
        });
    }

    private void markRead() {
        JSONObject conv = AppState.conversation(convId);
        if (conv == null) {
            return;
        }
        if (J.integer(conv, "unread", 0) <= 0) {
            return;
        }
        try {
            conv.put("unread", 0);
        } catch (Exception ignored) {
        }
        AppState.notifyChanged();
        Api.post("/api/conversations/" + Api.encodePath(convId) + "/read", new JSONObject(), new Api.Cb() {
            @Override
            public void ok(JSONObject json) {
                JSONObject c2 = json.optJSONObject("conversation");
                if (c2 != null) {
                    AppState.mergeConversation(c2);
                    AppState.notifyChanged();
                }
            }

            @Override
            public void fail(Api.ApiError e) {
            }
        });
    }

    // ------------------------------------------------------------------ 消息流

    private int bubbleMaxWidth() {
        return Math.min(Ui.screenWidth(c) - Ui.dp(c, 96), Ui.dp(c, 300));
    }

    private void renderMessages() {
        JSONObject conv = AppState.conversation(convId);
        if (conv == null) {
            return;
        }
        renderKey = messageKey();
        boolean wasAtBottom = atBottom;
        int prevY = scroll.getScrollY();
        stream.removeAllViews();
        JSONArray msgs = AppState.messages(conv);
        if (msgs == null || msgs.length() == 0) {
            stateBox.removeAllViews();
            stateBox.addView(Ui.emptyState(c, R.drawable.ic_inbox, "还没有消息", "发送第一条回复，或使用快捷回复开始对话。", null, null),
                    new FrameLayout.LayoutParams(MATCH, WRAP, Gravity.CENTER));
            stateBox.setVisibility(View.VISIBLE);
            scroll.setVisibility(View.GONE);
            atBottom = true;
            return;
        }
        stateBox.setVisibility(View.GONE);
        scroll.setVisibility(View.VISIBLE);
        JSONObject contact = J.obj(conv, "contact");
        String contactName = J.str(contact, "name", "访客");
        if (contactName.isEmpty()) {
            contactName = "访客";
        }
        String contactColor = J.str(contact, "avatar_color", "#8A7E6A");
        long now = System.currentTimeMillis();
        String prevDay = null;
        for (int i = 0; i < msgs.length(); i++) {
            JSONObject msg = msgs.optJSONObject(i);
            if (msg == null) {
                continue;
            }
            String day = Format.dayDivider(J.str(msg, "created_at"), now);
            if (!day.equals(prevDay)) {
                View d = Ui.dayDivider(c, day);
                LinearLayout.LayoutParams dlp = new LinearLayout.LayoutParams(MATCH, WRAP);
                dlp.leftMargin = Ui.dp(c, 22);
                dlp.rightMargin = Ui.dp(c, 22);
                dlp.topMargin = Ui.dp(c, 10);
                dlp.bottomMargin = Ui.dp(c, 4);
                stream.addView(d, dlp);
                prevDay = day;
            }
            String type = J.str(msg, "author_type");
            boolean internal = J.bool(msg, "internal", false);
            View row;
            if (internal || "note".equals(type)) {
                row = buildNoteMessage(msg);
            } else if ("agent".equals(type)) {
                row = buildAgentMessage(msg);
            } else if ("ai".equals(type) || "system".equals(type)) {
                row = buildCenteredMessage(msg, type);
            } else {
                row = buildVisitorMessage(msg, contactName, contactColor);
            }
            stream.addView(row, Ui.match());
        }
        final boolean targetBottom = wasAtBottom;
        final int targetY = prevY;
        scroll.post(new Runnable() {
            @Override
            public void run() {
                if (targetBottom) {
                    scroll.fullScroll(View.FOCUS_DOWN);
                } else {
                    scroll.scrollTo(0, targetY);
                }
            }
        });
    }

    private LinearLayout buildBubble(JSONObject msg, boolean mine) {
        LinearLayout bubble = Ui.column(c);
        String msgId = J.str(msg, "id");
        bubble.setTag("msg_bubble_" + msgId);
        int maxW = bubbleMaxWidth();
        String body = J.str(msg, "body");
        JSONObject meta = msg.optJSONObject("meta");
        boolean mediaOnly = body.trim().isEmpty();
        if (mediaOnly) {
            if (meta == null) {
                mediaOnly = false;
            } else {
                JSONArray arr = meta.optJSONArray("attachments");
                if (arr != null && arr.length() > 0) {
                    for (int i = 0; i < arr.length(); i++) {
                        JSONObject a = arr.optJSONObject(i);
                        if (a == null || !InboxTab.isImageAttachment(a)) {
                            mediaOnly = false;
                            break;
                        }
                    }
                } else {
                    mediaOnly = meta.optString("image", "").isEmpty();
                }
            }
        }
        int pad = mediaOnly ? Ui.dp(c, 4) : Ui.dp(c, 12);
        int padV = mediaOnly ? Ui.dp(c, 4) : Ui.dp(c, 10);
        bubble.setPadding(pad, padV, pad, padV);
        GradientDrawable gd = new GradientDrawable();
        float r = Ui.dp(c, 16);
        float tail = Ui.dp(c, 5);
        if (mine) {
            gd.setColor(Ui.FOREST);
            gd.setCornerRadii(new float[]{r, r, r, r, tail, tail, r, r});
        } else {
            gd.setColor(Ui.CARD);
            gd.setStroke(Math.max(1, Ui.dp(c, 1)), Ui.LINE);
            gd.setCornerRadii(new float[]{r, r, r, r, r, r, tail, tail});
        }
        bubble.setBackground(gd);
        String trimmed = body.trim();
        if (!trimmed.isEmpty()) {
            TextView tv = Ui.text(c, body, 15, mine ? Ui.CREAM : Ui.INK, Ui.SANS);
            tv.setLineSpacing(Ui.dp(c, 4), 1f);
            tv.setMaxWidth(maxW - 2 * pad);
            tv.setTag("msg_text_" + msgId);
            bubble.addView(tv);
        }
        addAttachments(bubble, msg, mine, Math.max(Ui.dp(c, 120), maxW - 2 * pad), trimmed.isEmpty());
        return bubble;
    }

    private View buildAgentMessage(JSONObject msg) {
        LinearLayout row = Ui.row(c);
        row.setGravity(Gravity.END);
        row.setPadding(Ui.dp(c, 48), Ui.dp(c, 5), Ui.dp(c, 14), Ui.dp(c, 5));
        LinearLayout col = Ui.column(c);
        col.setGravity(Gravity.END);
        col.addView(buildBubble(msg, true));
        LinearLayout metaRow = Ui.row(c);
        metaRow.setGravity(Gravity.CENTER_VERTICAL);
        metaRow.setPadding(0, Ui.dp(c, 4), Ui.dp(c, 2), 0);
        addEmailBadge(metaRow, msg);
        TextView time = Ui.text(c, Format.clock(J.str(msg, "created_at")), 10, Ui.INK4, Ui.MONO);
        LinearLayout.LayoutParams tlp = new LinearLayout.LayoutParams(WRAP, WRAP);
        tlp.leftMargin = Ui.dp(c, 7);
        metaRow.addView(time, tlp);
        col.addView(metaRow);
        row.addView(col);
        return row;
    }

    private View buildVisitorMessage(JSONObject msg, String contactName, String contactColor) {
        LinearLayout row = Ui.row(c);
        row.setPadding(Ui.dp(c, 14), Ui.dp(c, 6), Ui.dp(c, 48), Ui.dp(c, 6));
        LinearLayout.LayoutParams avlp = new LinearLayout.LayoutParams(Ui.dp(c, 30), Ui.dp(c, 30));
        avlp.topMargin = Ui.dp(c, 3);
        row.addView(Ui.avatar(c, contactName, contactColor, 30), avlp);
        LinearLayout col = Ui.column(c);
        LinearLayout.LayoutParams clp = new LinearLayout.LayoutParams(0, WRAP, 1f);
        clp.leftMargin = Ui.dp(c, 8);
        row.addView(col, clp);
        LinearLayout head = Ui.row(c);
        head.setGravity(Gravity.CENTER_VERTICAL);
        TextView nt = Ui.text(c, contactName, 12, Ui.INK2, Ui.MEDIUM);
        nt.setSingleLine(true);
        nt.setEllipsize(TextUtils.TruncateAt.END);
        head.addView(nt, new LinearLayout.LayoutParams(WRAP, WRAP));
        TextView tt = Ui.text(c, Format.clock(J.str(msg, "created_at")), 10, Ui.INK4, Ui.MONO);
        LinearLayout.LayoutParams tlp = new LinearLayout.LayoutParams(WRAP, WRAP);
        tlp.leftMargin = Ui.dp(c, 6);
        head.addView(tt, tlp);
        col.addView(head);
        LinearLayout bubble = buildBubble(msg, false);
        LinearLayout.LayoutParams blp = new LinearLayout.LayoutParams(WRAP, WRAP);
        blp.topMargin = Ui.dp(c, 4);
        blp.gravity = Gravity.START;
        col.addView(bubble, blp);
        return row;
    }

    private View buildNoteMessage(JSONObject msg) {
        LinearLayout outer = Ui.row(c);
        outer.setGravity(Gravity.CENTER_HORIZONTAL);
        outer.setPadding(Ui.dp(c, 28), Ui.dp(c, 6), Ui.dp(c, 28), Ui.dp(c, 6));
        LinearLayout card = Ui.column(c);
        card.setBackground(Ui.roundStroke(c, Ui.GOLD_SOFT, 14, 0x66B98B3E, 1));
        card.setPadding(Ui.dp(c, 12), Ui.dp(c, 9), Ui.dp(c, 12), Ui.dp(c, 9));
        card.setTag("msg_note_" + J.str(msg, "id"));
        LinearLayout head = Ui.row(c);
        head.setGravity(Gravity.CENTER_VERTICAL);
        head.addView(Ui.icon(c, R.drawable.ic_lock, Ui.GOLD, 12));
        TextView ht = Ui.text(c, "内部备注 · 仅团队可见", 10.5f, 0xFF8A6A2A, Ui.BOLD);
        ht.setLetterSpacing(0.06f);
        LinearLayout.LayoutParams hlp = new LinearLayout.LayoutParams(WRAP, WRAP);
        hlp.leftMargin = Ui.dp(c, 5);
        head.addView(ht, hlp);
        card.addView(head);
        String body = J.str(msg, "body");
        int maxW = Math.min(Ui.screenWidth(c) - Ui.dp(c, 96), Ui.dp(c, 300));
        if (!body.trim().isEmpty()) {
            TextView tv = Ui.text(c, body, 14, Ui.INK2, Ui.SANS);
            tv.setLineSpacing(Ui.dp(c, 4), 1f);
            tv.setMaxWidth(maxW);
            LinearLayout.LayoutParams blp = new LinearLayout.LayoutParams(WRAP, WRAP);
            blp.topMargin = Ui.dp(c, 5);
            card.addView(tv, blp);
        }
        addAttachments(card, msg, false, maxW, body.trim().isEmpty());
        String author = J.str(msg, "author_name");
        if (author.isEmpty()) {
            author = "团队";
        }
        TextView ft = Ui.text(c, author + " · " + Format.clock(J.str(msg, "created_at")), 10, Ui.INK4, Ui.MONO);
        LinearLayout.LayoutParams flp = new LinearLayout.LayoutParams(WRAP, WRAP);
        flp.topMargin = Ui.dp(c, 5);
        card.addView(ft, flp);
        outer.addView(card);
        return outer;
    }

    private View buildCenteredMessage(JSONObject msg, String type) {
        LinearLayout row = Ui.row(c);
        row.setGravity(Gravity.CENTER_HORIZONTAL);
        row.setPadding(Ui.dp(c, 36), Ui.dp(c, 6), Ui.dp(c, 36), Ui.dp(c, 6));
        boolean ai = "ai".equals(type);
        LinearLayout pill = Ui.column(c);
        pill.setGravity(Gravity.CENTER_HORIZONTAL);
        pill.setBackground(Ui.round(c, Ui.OAT, 12));
        pill.setPadding(Ui.dp(c, 12), Ui.dp(c, 7), Ui.dp(c, 12), Ui.dp(c, 8));
        pill.setTag("msg_center_" + J.str(msg, "id"));
        String label = (ai ? "AI 自动回复 · " : "") + Format.clock(J.str(msg, "created_at"));
        TextView lbl = Ui.text(c, label, 10, ai ? Ui.FOREST : Ui.INK4, Ui.MONO);
        pill.addView(lbl);
        String body = J.str(msg, "body");
        if (!body.trim().isEmpty()) {
            TextView tv = Ui.text(c, body, 12.5f, Ui.INK2, Ui.SANS);
            tv.setGravity(Gravity.CENTER);
            tv.setLineSpacing(Ui.dp(c, 3), 1f);
            tv.setMaxWidth(Ui.screenWidth(c) - Ui.dp(c, 120));
            LinearLayout.LayoutParams blp = new LinearLayout.LayoutParams(WRAP, WRAP);
            blp.topMargin = Ui.dp(c, 3);
            pill.addView(tv, blp);
        }
        addAttachments(pill, msg, false, Math.min(Ui.screenWidth(c) - Ui.dp(c, 120), Ui.dp(c, 240)), body.trim().isEmpty());
        row.addView(pill);
        return row;
    }

    private void addEmailBadge(LinearLayout row, JSONObject msg) {
        JSONObject meta = msg.optJSONObject("meta");
        JSONObject email = meta == null ? null : meta.optJSONObject("email");
        if (email == null) {
            return;
        }
        String status = J.str(email, "status");
        String label;
        int bg;
        int fg;
        if ("sent".equals(status)) {
            label = "邮件已发送";
            bg = Ui.FOREST_SOFT;
            fg = Ui.FOREST;
        } else if ("queued".equals(status)) {
            label = "邮件排队中";
            bg = Ui.GOLD_SOFT;
            fg = 0xFF8A6A2A;
        } else if ("skipped".equals(status)) {
            label = "已跳过邮件";
            bg = Ui.OAT;
            fg = Ui.INK3;
        } else {
            label = "邮件发送失败";
            bg = Ui.RED_SOFT;
            fg = Ui.RED;
        }
        LinearLayout badge = Ui.row(c);
        badge.setGravity(Gravity.CENTER_VERTICAL);
        badge.setBackground(Ui.round(c, bg, 999));
        badge.setPadding(Ui.dp(c, 6), Ui.dp(c, 2), Ui.dp(c, 8), Ui.dp(c, 2));
        badge.setTag("msg_email_" + status);
        badge.addView(Ui.icon(c, R.drawable.ic_mail, fg, 11));
        TextView t = Ui.text(c, label, 10, fg, Ui.MEDIUM);
        LinearLayout.LayoutParams tlp = new LinearLayout.LayoutParams(WRAP, WRAP);
        tlp.leftMargin = Ui.dp(c, 4);
        badge.addView(t, tlp);
        row.addView(badge);
    }

    // ------------------------------------------------------------------ 消息附件

    private void addAttachments(LinearLayout parent, JSONObject msg, boolean dark, int availW, boolean bodyEmpty) {
        JSONObject meta = msg.optJSONObject("meta");
        List<JSONObject> atts = new ArrayList<JSONObject>();
        if (meta != null) {
            JSONArray arr = meta.optJSONArray("attachments");
            if (arr != null) {
                for (int i = 0; i < arr.length(); i++) {
                    JSONObject a = arr.optJSONObject(i);
                    if (a != null) {
                        atts.add(a);
                    }
                }
            }
            if (atts.isEmpty()) {
                String legacy = J.str(meta, "image");
                if (!legacy.isEmpty()) {
                    try {
                        JSONObject a = new JSONObject();
                        a.put("url", legacy);
                        String alt = J.str(meta, "imageAlt");
                        a.put("name", alt.isEmpty() ? "图片" : alt);
                        a.put("kind", "image");
                        a.put("mime", "image/*");
                        atts.add(a);
                    } catch (Exception ignored) {
                    }
                }
            }
        }
        for (int i = 0; i < atts.size(); i++) {
            final JSONObject att = atts.get(i);
            View v = InboxTab.isImageAttachment(att) ? buildImageAttachment(att, availW) : buildFileAttachment(att, dark, availW);
            LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(WRAP, WRAP);
            if (i > 0 || !bodyEmpty) {
                lp.topMargin = Ui.dp(c, 7);
            }
            parent.addView(v, lp);
        }
    }

    private View buildImageAttachment(final JSONObject att, int availW) {
        final String url = J.str(att, "url");
        final String name = J.str(att, "name", "图片");
        int w = Math.min(availW, Ui.dp(c, 214));
        int h = Math.round(w * 0.72f);
        final FrameLayout box = new FrameLayout(c);
        box.setLayoutParams(new LinearLayout.LayoutParams(w, h));
        box.setBackground(Ui.roundStroke(c, Ui.OAT, 12, Ui.LINE_SOFT, 1));
        box.setClipToOutline(true);
        box.setTag("msg_image");
        box.setContentDescription("图片 " + name);
        final ImageView iv = new ImageView(c);
        iv.setScaleType(ImageView.ScaleType.CENTER_CROP);
        box.addView(iv, new FrameLayout.LayoutParams(MATCH, MATCH));
        final LinearLayout fallback = Ui.column(c);
        fallback.setGravity(Gravity.CENTER);
        fallback.addView(Ui.icon(c, R.drawable.ic_image, Ui.INK3, 26));
        TextView fn = Ui.text(c, name, 11, Ui.INK3, Ui.MEDIUM);
        fn.setGravity(Gravity.CENTER);
        fn.setMaxWidth(w - Ui.dp(c, 20));
        fn.setPadding(Ui.dp(c, 8), Ui.dp(c, 6), Ui.dp(c, 8), 0);
        fallback.addView(fn);
        fallback.setVisibility(View.GONE);
        box.addView(fallback, new FrameLayout.LayoutParams(MATCH, MATCH));
        String lower = url.toLowerCase(Locale.ROOT);
        final boolean isSvg = lower.endsWith(".svg") || lower.contains(".svg?");
        if (isSvg || url.isEmpty()) {
            fallback.setVisibility(View.VISIBLE);
        } else {
            ImageLoader.load(iv, url, 1080, null, new ImageLoader.Done() {
                @Override
                public void run(boolean ok) {
                    if (ok) {
                        fallback.setVisibility(View.GONE);
                        iv.setVisibility(View.VISIBLE);
                    } else {
                        iv.setVisibility(View.GONE);
                        fallback.setVisibility(View.VISIBLE);
                    }
                }
            });
        }
        box.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                if (isSvg || url.isEmpty()) {
                    openAttachSheetForImageFallback(url, name);
                } else {
                    ImageViewer.show(m, url, name);
                }
            }
        });
        return box;
    }

    private void openAttachSheetForImageFallback(final String url, final String name) {
        if (url.isEmpty()) {
            return;
        }
        LinearLayout content = Ui.column(c);
        content.setPadding(0, Ui.dp(c, 4), 0, Ui.dp(c, 6));
        content.addView(Sheet.noteBox(m, "该图片为矢量图（SVG）或暂时无法预览，可在浏览器中打开或下载。", Ui.OAT, Ui.INK2), padded());
        content.addView(Sheet.menuRow(m, R.drawable.ic_globe, "在浏览器中打开", url, false, Ui.INK3, new Runnable() {
            @Override
            public void run() {
                Sheet.dismissTop();
                try {
                    m.startActivity(new Intent(Intent.ACTION_VIEW, android.net.Uri.parse(Api.absolute(url))));
                } catch (Exception e) {
                    Ui.toast(m, "没有可用的浏览器", true);
                }
            }
        }), Ui.match());
        Sheet.show(m, name, content);
    }

    private LinearLayout.LayoutParams padded() {
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(MATCH, WRAP);
        lp.leftMargin = Ui.dp(c, 20);
        lp.rightMargin = Ui.dp(c, 20);
        lp.topMargin = Ui.dp(c, 8);
        lp.bottomMargin = Ui.dp(c, 6);
        return lp;
    }

    private View buildFileAttachment(final JSONObject att, boolean dark, int availW) {
        final LinearLayout card = Ui.row(c);
        card.setGravity(Gravity.CENTER_VERTICAL);
        card.setBackground(Ui.pressableStroke(c, dark ? Ui.FOREST2 : Ui.OAT, 10, dark ? 0x3316352B : Ui.LINE_SOFT, 1));
        card.setPadding(Ui.dp(c, 10), Ui.dp(c, 9), Ui.dp(c, 10), Ui.dp(c, 9));
        card.setTag("msg_file");
        String name = J.str(att, "name", "附件");
        card.setContentDescription("附件 " + name);
        card.setMinimumWidth(Math.min(availW, Ui.dp(c, 190)));
        card.addView(Ui.icon(c, R.drawable.ic_file, dark ? Ui.LIME : Ui.FOREST, 20));
        LinearLayout col = Ui.column(c);
        LinearLayout.LayoutParams clp = new LinearLayout.LayoutParams(0, WRAP, 1f);
        clp.leftMargin = Ui.dp(c, 9);
        card.addView(col, clp);
        TextView nt = Ui.text(c, name, 13, dark ? Ui.CREAM : Ui.INK, Ui.MEDIUM);
        nt.setSingleLine(true);
        nt.setEllipsize(TextUtils.TruncateAt.MIDDLE);
        col.addView(nt);
        String ext = Format.extension(name).toUpperCase(Locale.ROOT);
        String size = Format.fileSize(J.lng(att, "size", 0));
        StringBuilder sb = new StringBuilder();
        if (!ext.isEmpty()) {
            sb.append(ext).append(" · ");
        }
        sb.append(size);
        TextView sub = Ui.text(c, sb.toString(), 11, dark ? 0xB3FBF9F4 : Ui.INK3, Ui.MONO);
        LinearLayout.LayoutParams slp = new LinearLayout.LayoutParams(WRAP, WRAP);
        slp.topMargin = Ui.dp(c, 2);
        col.addView(sub, slp);
        card.addView(Ui.icon(c, R.drawable.ic_download, dark ? Ui.CREAM : Ui.INK3, 16));
        card.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                openFileSheet(att);
            }
        });
        return card;
    }

    private void openFileSheet(final JSONObject att) {
        final String name = J.str(att, "name", "附件");
        final String url = J.str(att, "url");
        LinearLayout content = Ui.column(c);
        content.setPadding(Ui.dp(c, 4), Ui.dp(c, 4), Ui.dp(c, 4), Ui.dp(c, 6));
        LinearLayout info = Ui.column(c);
        info.setBackground(Ui.round(c, Ui.OAT, 14));
        info.setPadding(Ui.dp(c, 14), Ui.dp(c, 12), Ui.dp(c, 14), Ui.dp(c, 12));
        info.addView(Ui.text(c, name, 14, Ui.INK, Ui.MEDIUM));
        String ext = Format.extension(name).toUpperCase(Locale.ROOT);
        info.addView(Ui.text(c, (ext.isEmpty() ? "文件" : ext) + " · " + Format.fileSize(J.lng(att, "size", 0)) + " · " + J.str(att, "mime", "application/octet-stream"), 12, Ui.INK3, Ui.MONO));
        LinearLayout.LayoutParams ilp = new LinearLayout.LayoutParams(MATCH, WRAP);
        ilp.leftMargin = Ui.dp(c, 20);
        ilp.rightMargin = Ui.dp(c, 20);
        ilp.topMargin = Ui.dp(c, 8);
        content.addView(info, ilp);
        content.addView(Sheet.menuRow(m, R.drawable.ic_download, "下载并打开", "保存到应用下载目录后用外部应用打开", false, Ui.FOREST, new Runnable() {
            @Override
            public void run() {
                Sheet.dismissTop();
                downloadAndOpen(att, true);
            }
        }), Ui.match());
        content.addView(Sheet.menuRow(m, R.drawable.ic_share, "分享给其他应用", "通过系统分享面板发送文件", false, Ui.INK2, new Runnable() {
            @Override
            public void run() {
                Sheet.dismissTop();
                shareAttachment(att);
            }
        }), Ui.match());
        if (!url.isEmpty()) {
            content.addView(Sheet.menuRow(m, R.drawable.ic_globe, "在浏览器中打开", Api.absolute(url), false, Ui.INK3, new Runnable() {
                @Override
                public void run() {
                    Sheet.dismissTop();
                    try {
                        m.startActivity(new Intent(Intent.ACTION_VIEW, android.net.Uri.parse(Api.absolute(url))));
                    } catch (Exception e) {
                        Ui.toast(m, "没有可用的浏览器", true);
                    }
                }
            }), Ui.match());
        }
        Sheet.show(m, "附件", content);
    }

    private void downloadAndOpen(final JSONObject att, final boolean open) {
        final String name = J.str(att, "name", "附件");
        Ui.toast(m, "开始下载 " + name);
        Files.download(m, att, new Files.DownloadCb() {
            @Override
            public void done(File file, String error) {
                if (error != null && !error.isEmpty()) {
                    Ui.toast(m, error, true);
                    return;
                }
                if (open && file != null) {
                    Files.openAttachment(m, att);
                }
            }
        });
    }

    private void shareAttachment(final JSONObject att) {
        final String name = J.str(att, "name", "附件");
        Ui.toast(m, "正在准备分享 " + name);
        Files.download(m, att, new Files.DownloadCb() {
            @Override
            public void done(File file, String error) {
                if (error != null && !error.isEmpty()) {
                    Ui.toast(m, error, true);
                    return;
                }
                Files.shareAttachment(m, att);
            }
        });
    }

    // ------------------------------------------------------------------ 输入区

    private void setMode(int newMode) {
        if (mode == newMode) {
            return;
        }
        mode = newMode;
        Ui.setSegmented(seg, mode);
        seg.setBackground(Ui.roundStroke(c, mode == 1 ? Ui.GOLD_SOFT : Ui.OAT, 12, mode == 1 ? 0x66B98B3E : Ui.LINE, 1));
        input.setHint(mode == 1 ? "写一条内部备注，仅团队可见…" : "回复访客…");
        input.setBackground(mode == 1 ? Ui.roundStroke(c, 0xFFFDF8EC, 14, 0x66B98B3E, 1) : Ui.roundStroke(c, Ui.WHITE, 14, Ui.LINE, 1));
        if (mode == 1) {
            emailOn = false;
        }
        updateEmailRow();
        updateSendState();
    }

    private void updateEmailRow() {
        JSONObject conv = AppState.conversation(convId);
        boolean hasEmail = false;
        if (conv != null) {
            JSONObject contact = J.obj(conv, "contact");
            hasEmail = !J.str(contact, "email").isEmpty();
        }
        boolean show = hasEmail && AppState.emailConfigured() && mode == 0;
        emailRow.setVisibility(show ? View.VISIBLE : View.GONE);
        if (!show) {
            emailOn = false;
        }
        Ui.setToggle(emailToggle, emailOn);
    }

    private void updateSendState() {
        boolean hasContent = input != null && !input.getText().toString().trim().isEmpty();
        int ready = 0;
        boolean uploading = false;
        for (Pending p : pending) {
            if (p.uploading) {
                uploading = true;
            } else if (p.error.isEmpty() && !p.attachmentId.isEmpty()) {
                ready++;
            }
        }
        boolean can = !sending && !uploading && (hasContent || ready > 0);
        boolean active = can || sending;
        sendIcon.setVisibility(sending ? View.GONE : View.VISIBLE);
        sendProgress.setVisibility(sending ? View.VISIBLE : View.GONE);
        sendBtn.setBackground(Ui.rippleCircle(c, Ui.round(c, active ? Ui.FOREST : Ui.OAT, 21), 0x33FFFFFF));
        sendIcon.setColorFilter(active ? Ui.CREAM : Ui.INK4);
        sendBtn.setAlpha(active ? 1f : 0.92f);
        sendBtn.setContentDescription(sending ? "发送中" : "发送");
        sendBtn.setClickable(true);
    }

    private void renderPending() {
        pendingRow.removeAllViews();
        pendingScroll.setVisibility(pending.isEmpty() ? View.GONE : View.VISIBLE);
        for (int i = 0; i < pending.size(); i++) {
            final Pending p = pending.get(i);
            final boolean err = !p.error.isEmpty();
            LinearLayout chip = Ui.row(c);
            chip.setGravity(Gravity.CENTER_VERTICAL);
            chip.setBackground(Ui.roundStroke(c, err ? Ui.RED_SOFT : Ui.OAT, 999, err ? 0x55B8432E : Ui.LINE, 1));
            chip.setPadding(Ui.dp(c, 10), Ui.dp(c, 4), Ui.dp(c, 2), Ui.dp(c, 4));
            chip.setTag("pending_" + i);
            chip.setContentDescription("待发附件 " + p.name + (p.uploading ? " 上传中" : err ? " 上传失败，点击重试" : " 已就绪"));
            chip.addView(Ui.icon(c, p.image ? R.drawable.ic_image : R.drawable.ic_file, err ? Ui.RED : Ui.INK3, 14));
            String label = p.name.length() > 16 ? p.name.substring(0, 14) + "…" : p.name;
            if (p.uploading) {
                label += " 上传中";
            } else if (err) {
                label += " 失败·重试";
            }
            TextView name = Ui.text(c, label, 11.5f, err ? Ui.RED : Ui.INK2, Ui.MEDIUM);
            LinearLayout.LayoutParams nlp = new LinearLayout.LayoutParams(WRAP, WRAP);
            nlp.leftMargin = Ui.dp(c, 5);
            nlp.rightMargin = Ui.dp(c, 2);
            chip.addView(name, nlp);
            if (p.uploading) {
                ProgressBar pb = new ProgressBar(c, null, android.R.attr.progressBarStyleSmall);
                pb.setIndeterminate(true);
                LinearLayout.LayoutParams plp = new LinearLayout.LayoutParams(Ui.dp(c, 14), Ui.dp(c, 14));
                plp.leftMargin = Ui.dp(c, 2);
                chip.addView(pb, plp);
            }
            FrameLayout x = Ui.iconButton(c, R.drawable.ic_close, err ? Ui.RED : Ui.INK3, 28, 12, new Runnable() {
                @Override
                public void run() {
                    pending.remove(p);
                    renderPending();
                    updateSendState();
                }
            });
            x.setContentDescription("移除附件 " + p.name);
            chip.addView(x);
            if (err) {
                chip.setClickable(true);
                chip.setOnClickListener(new View.OnClickListener() {
                    @Override
                    public void onClick(View v) {
                        uploadPending(p);
                    }
                });
            }
            LinearLayout.LayoutParams clp = new LinearLayout.LayoutParams(WRAP, Ui.dp(c, 34));
            clp.rightMargin = Ui.dp(c, 6);
            pendingRow.addView(chip, clp);
        }
    }

    private void openAttachSheet() {
        LinearLayout content = Ui.column(c);
        content.setPadding(0, Ui.dp(c, 2), 0, Ui.dp(c, 8));
        content.addView(Sheet.menuRow(m, R.drawable.ic_camera, "拍照", "用相机拍一张照片并发送", false, Ui.FOREST, new Runnable() {
            @Override
            public void run() {
                Sheet.dismissTop();
                if (m.ensureCameraPermission()) {
                    m.launchCamera(MainActivity.REQ_PHOTO);
                }
            }
        }), Ui.match());
        content.addView(Sheet.menuRow(m, R.drawable.ic_image, "从相册选择", "发送相册中的图片", false, Ui.FOREST, new Runnable() {
            @Override
            public void run() {
                Sheet.dismissTop();
                Files.pickImage(m, MainActivity.REQ_PICK_IMAGE);
            }
        }), Ui.match());
        content.addView(Sheet.menuRow(m, R.drawable.ic_file, "选择文件", "图片、PDF、压缩包、文本，最大 8 MB", false, Ui.INK2, new Runnable() {
            @Override
            public void run() {
                Sheet.dismissTop();
                Files.pickFile(m, MainActivity.REQ_PICK_FILE);
            }
        }), Ui.match());
        content.addView(Sheet.noteBox(m, "最多同时添加 " + MAX_ATTACHMENTS + " 个附件，单个不超过 8 MB。", Ui.OAT, Ui.INK3), padded());
        Sheet.show(m, "添加附件", content);
    }

    private void startUpload(Files.Picked picked) {
        if (pending.size() >= MAX_ATTACHMENTS) {
            Ui.toast(m, "最多同时添加 " + MAX_ATTACHMENTS + " 个附件", true);
            return;
        }
        Pending item = new Pending();
        item.file = picked.file;
        item.name = picked.name == null || picked.name.isEmpty() ? "附件" : picked.name;
        item.mime = picked.mime == null || picked.mime.isEmpty() ? "application/octet-stream" : picked.mime;
        item.size = picked.size;
        item.image = Files.isImage(item.mime) || item.mime.startsWith("image/");
        pending.add(item);
        uploadPending(item);
    }

    private void uploadPending(final Pending item) {
        item.uploading = true;
        item.error = "";
        item.attachmentId = "";
        renderPending();
        updateSendState();
        Api.upload(item.file, item.mime, item.name, new Api.Cb() {
            @Override
            public void ok(JSONObject json) {
                item.uploading = false;
                JSONObject att = J.obj(json, "attachment");
                item.attachmentId = J.str(att, "id");
                item.url = J.str(att, "url");
                String n = J.str(att, "name");
                if (!n.isEmpty()) {
                    item.name = n;
                }
                String mm = J.str(att, "mime");
                if (!mm.isEmpty()) {
                    item.mime = mm;
                    item.image = Files.isImage(mm) || mm.startsWith("image/");
                }
                if (item.attachmentId.isEmpty()) {
                    item.error = "上传失败";
                }
                renderPending();
                updateSendState();
            }

            @Override
            public void fail(Api.ApiError e) {
                item.uploading = false;
                String msg = e == null || e.getMessage() == null || e.getMessage().isEmpty() ? "上传失败" : e.getMessage();
                item.error = msg;
                renderPending();
                updateSendState();
                Ui.toast(m, "附件上传失败：" + msg, true);
            }
        });
    }

    private void send() {
        if (sending) {
            return;
        }
        for (Pending p : pending) {
            if (p.uploading) {
                Ui.toast(m, "附件上传中，请稍候…", false);
                return;
            }
        }
        final String text = input.getText().toString().trim();
        List<String> ids = new ArrayList<String>();
        for (Pending p : pending) {
            if (p.error.isEmpty() && !p.attachmentId.isEmpty()) {
                ids.add(p.attachmentId);
            }
        }
        if (text.isEmpty() && ids.isEmpty()) {
            Ui.toast(m, "请输入消息内容或添加附件", false);
            return;
        }
        if (text.length() > MAX_BODY) {
            Ui.toast(m, "消息内容过长（最多 6000 字）", true);
            return;
        }
        final boolean internal = mode == 1;
        final boolean emailWanted = !internal && emailOn && AppState.emailConfigured();
        JSONObject body = new JSONObject();
        try {
            body.put("body", text);
            JSONArray arr = new JSONArray();
            for (String id : ids) {
                arr.put(id);
            }
            body.put("attachments", arr);
            body.put("internal", internal);
            if (emailWanted) {
                body.put("sendEmail", true);
            }
        } catch (Exception ignored) {
        }
        sending = true;
        updateSendState();
        Api.post("/api/conversations/" + Api.encodePath(convId) + "/messages", body, new Api.Cb() {
            @Override
            public void ok(JSONObject json) {
                sending = false;
                JSONObject message = J.obj(json, "message");
                JSONObject conv = json.optJSONObject("conversation");
                input.setText("");
                pending.clear();
                renderPending();
                if (conv != null) {
                    AppState.mergeConversation(conv);
                }
                if (message.length() > 0) {
                    AppState.appendMessage(convId, message);
                }
                atBottom = true;
                AppState.notifyChanged();
                renderAll();
                JSONObject email = json.optJSONObject("email");
                String status = "";
                if (email != null) {
                    status = J.str(email, "status");
                }
                if (emailWanted) {
                    if ("sent".equals(status)) {
                        Ui.toast(m, "回复已发送，邮件已发出");
                    } else if ("failed".equals(status)) {
                        Ui.toast(m, "回复已发送，但邮件发送失败", true);
                    } else if ("queued".equals(status)) {
                        Ui.toast(m, "回复已发送，邮件排队中");
                    } else if ("skipped".equals(status)) {
                        Ui.toast(m, "回复已发送（邮件已跳过）");
                    }
                } else if (internal) {
                    Ui.toast(m, "内部备注已保存");
                }
            }

            @Override
            public void fail(Api.ApiError e) {
                sending = false;
                updateSendState();
                Ui.toast(m, e == null || e.getMessage() == null || e.getMessage().isEmpty() ? "发送失败，请重试" : e.getMessage(), true);
            }
        });
    }

    // ------------------------------------------------------------------ 快捷回复

    private void openCannedSheet() {
        final Sheet[] holder = new Sheet[1];
        final LinearLayout content = Ui.column(c);
        content.setPadding(Ui.dp(c, 16), Ui.dp(c, 2), Ui.dp(c, 16), Ui.dp(c, 8));
        final EditText search = Ui.searchInput(c, "搜索快捷回复");
        search.setTag("canned_search");
        content.addView(search, Ui.match());
        final LinearLayout list = Ui.column(c);
        LinearLayout.LayoutParams llp = new LinearLayout.LayoutParams(MATCH, WRAP);
        llp.topMargin = Ui.dp(c, 8);
        content.addView(list, llp);
        holder[0] = Sheet.show(m, "快捷回复", content, true);
        final JSONArray canned = AppState.canned();
        final Runnable[] render = new Runnable[1];
        render[0] = new Runnable() {
            @Override
            public void run() {
                list.removeAllViews();
                String q = search.getText().toString().trim().toLowerCase(Locale.ROOT);
                int shown = 0;
                for (int i = 0; i < (canned == null ? 0 : canned.length()); i++) {
                    JSONObject item = canned.optJSONObject(i);
                    if (item == null) {
                        continue;
                    }
                    String title = J.str(item, "title").toLowerCase(Locale.ROOT);
                    String body = J.str(item, "body").toLowerCase(Locale.ROOT);
                    if (!q.isEmpty() && !title.contains(q) && !body.contains(q)) {
                        continue;
                    }
                    LinearLayout.LayoutParams rlp = new LinearLayout.LayoutParams(MATCH, WRAP);
                    rlp.topMargin = Ui.dp(c, 8);
                    list.addView(buildCannedRow(item, holder[0]), rlp);
                    shown++;
                }
                if (shown == 0) {
                    list.addView(Ui.emptyState(c, R.drawable.ic_bolt,
                            q.isEmpty() ? "还没有快捷回复" : "没有匹配的快捷回复",
                            q.isEmpty() ? "在「我的 › 快捷回复管理」中添加常用话术。" : "换个关键词试试。", null, null),
                            new LinearLayout.LayoutParams(MATCH, WRAP));
                }
            }
        };
        search.addTextChangedListener(new TextWatcher() {
            @Override
            public void beforeTextChanged(CharSequence s, int start, int count, int after) {
            }

            @Override
            public void onTextChanged(CharSequence s, int start, int before, int count) {
            }

            @Override
            public void afterTextChanged(Editable s) {
                render[0].run();
            }
        });
        render[0].run();
    }

    private View buildCannedRow(final JSONObject item, final Sheet sheet) {
        LinearLayout card = Ui.column(c);
        card.setBackground(Ui.pressableStroke(c, Ui.CARD, 14, Ui.LINE, 1));
        card.setPadding(Ui.dp(c, 12), Ui.dp(c, 10), Ui.dp(c, 12), Ui.dp(c, 10));
        card.setTag("canned_item_" + J.str(item, "id"));
        card.setContentDescription("快捷回复 " + J.str(item, "title"));
        LinearLayout head = Ui.row(c);
        head.setGravity(Gravity.CENTER_VERTICAL);
        TextView t = Ui.text(c, J.str(item, "title", "快捷回复"), 14, Ui.INK, Ui.MEDIUM);
        t.setSingleLine(true);
        t.setEllipsize(TextUtils.TruncateAt.END);
        head.addView(t, new LinearLayout.LayoutParams(0, WRAP, 1f));
        String sc = J.str(item, "shortcut");
        if (!sc.isEmpty()) {
            TextView sl = Ui.text(c, "/" + sc, 10, Ui.INK3, Ui.MONO);
            LinearLayout.LayoutParams slp = new LinearLayout.LayoutParams(WRAP, WRAP);
            slp.leftMargin = Ui.dp(c, 6);
            head.addView(sl, slp);
        }
        card.addView(head);
        TextView b = Ui.text(c, J.str(item, "body"), 13, Ui.INK2, Ui.SANS);
        b.setMaxLines(3);
        b.setEllipsize(TextUtils.TruncateAt.END);
        b.setLineSpacing(Ui.dp(c, 3), 1f);
        LinearLayout.LayoutParams blp = new LinearLayout.LayoutParams(MATCH, WRAP);
        blp.topMargin = Ui.dp(c, 4);
        card.addView(b, blp);
        card.setClickable(true);
        card.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                final String body = J.str(item, "body");
                if (mode == 1) {
                    setMode(0);
                }
                String cur = input.getText().toString();
                if (cur.trim().isEmpty()) {
                    input.setText(body);
                    input.setSelection(body.length());
                } else {
                    int start = Math.max(0, input.getSelectionStart());
                    if (start > cur.length()) {
                        start = cur.length();
                    }
                    String before = cur.substring(0, start);
                    String after = cur.substring(start);
                    String ins = (before.endsWith("\n") || before.isEmpty() ? "" : "\n") + body;
                    String out = before + ins + after;
                    input.setText(out);
                    input.setSelection((before + ins).length());
                }
                if (sheet != null) {
                    sheet.dismiss();
                }
                ui.postDelayed(new Runnable() {
                    @Override
                    public void run() {
                        input.requestFocus();
                        Ui.showKeyboard(input);
                    }
                }, 260);
            }
        });
        return card;
    }

    // ------------------------------------------------------------------ AI 助手

    private void openAiSheet() {
        final Sheet[] holder = new Sheet[1];
        aiData = null;
        aiError = "";
        aiLoading = false;
        final LinearLayout content = Ui.column(c);
        content.setPadding(Ui.dp(c, 20), Ui.dp(c, 0), Ui.dp(c, 20), Ui.dp(c, 22));
        LinearLayout head = Ui.row(c);
        head.setGravity(Gravity.CENTER_VERTICAL);
        head.addView(Ui.icon(c, R.drawable.ic_sparkle, Ui.FOREST, 20));
        TextView title = Ui.text(c, "AI 助手", 18, Ui.INK, Ui.BOLD);
        LinearLayout.LayoutParams tlp = new LinearLayout.LayoutParams(0, WRAP, 1f);
        tlp.leftMargin = Ui.dp(c, 8);
        head.addView(title, tlp);
        final LinearLayout bodyHost = Ui.column(c);
        head.addView(Ui.iconButton(c, R.drawable.ic_refresh, Ui.INK3, 36, 18, new Runnable() {
            @Override
            public void run() {
                if (holder[0] != null && !holder[0].isClosed()) {
                    loadAi(bodyHost, holder[0]);
                }
            }
        }));
        content.addView(head, Ui.match());
        content.addView(Ui.space(c, 6));
        content.addView(Ui.text(c, "根据对话内容生成的摘要与回复建议，仅供参考；点选建议即可填入输入框。", 12, Ui.INK3, Ui.SANS));
        content.addView(Ui.space(c, 12));
        content.addView(bodyHost, Ui.match());
        holder[0] = Sheet.raw(m, content, true);
        loadAi(bodyHost, holder[0]);
    }

    private void loadAi(final LinearLayout host, final Sheet sheet) {
        aiLoading = true;
        aiError = "";
        renderAiBody(host, sheet);
        Api.get("/api/conversations/" + Api.encodePath(convId) + "/ai", new Api.Cb() {
            @Override
            public void ok(JSONObject json) {
                aiLoading = false;
                aiData = json;
                aiError = "";
                if (sheet != null && !sheet.isClosed()) {
                    renderAiBody(host, sheet);
                }
            }

            @Override
            public void fail(Api.ApiError e) {
                aiLoading = false;
                aiError = e == null || e.getMessage() == null || e.getMessage().isEmpty() ? "AI 助手暂时不可用" : e.getMessage();
                if (sheet != null && !sheet.isClosed()) {
                    renderAiBody(host, sheet);
                }
            }
        });
    }

    private void renderAiBody(final LinearLayout host, final Sheet sheet) {
        host.removeAllViews();
        if (aiLoading) {
            host.addView(Ui.loadingState(c, "正在生成摘要与建议…"), new LinearLayout.LayoutParams(MATCH, WRAP));
            return;
        }
        if (!aiError.isEmpty()) {
            LinearLayout err = Ui.errorState(c, aiError, new Runnable() {
                @Override
                public void run() {
                    loadAi(host, sheet);
                }
            });
            host.addView(err, new LinearLayout.LayoutParams(MATCH, WRAP));
            return;
        }
        if (aiData == null) {
            return;
        }
        String summary = J.str(aiData, "summary");
        if (!summary.isEmpty()) {
            TextView k = Ui.kicker(c, "对话摘要");
            host.addView(k);
            LinearLayout box = Ui.column(c);
            box.setBackground(Ui.round(c, Ui.OAT, 14));
            box.setPadding(Ui.dp(c, 14), Ui.dp(c, 12), Ui.dp(c, 14), Ui.dp(c, 12));
            TextView t = Ui.text(c, summary, 14, Ui.INK2, Ui.SANS);
            t.setLineSpacing(Ui.dp(c, 4), 1f);
            box.addView(t);
            LinearLayout.LayoutParams blp = new LinearLayout.LayoutParams(MATCH, WRAP);
            blp.topMargin = Ui.dp(c, 8);
            host.addView(box, blp);
        }
        String intent = J.str(aiData, "intent");
        String sentiment = J.str(aiData, "sentiment");
        if (!intent.isEmpty() || !sentiment.isEmpty()) {
            LinearLayout row = Ui.row(c);
            row.setGravity(Gravity.CENTER_VERTICAL);
            row.setPadding(0, Ui.dp(c, 12), 0, 0);
            if (!intent.isEmpty()) {
                row.addView(Ui.pill(c, "意图 · " + intent, Ui.FOREST_SOFT, Ui.FOREST));
            }
            if (!sentiment.isEmpty()) {
                boolean neg = sentiment.contains("负") || sentiment.contains("不满") || sentiment.contains("急");
                boolean pos = sentiment.contains("正") || sentiment.contains("满意") || sentiment.contains("积极");
                LinearLayout.LayoutParams slp = new LinearLayout.LayoutParams(WRAP, WRAP);
                slp.leftMargin = Ui.dp(c, 6);
                row.addView(Ui.pill(c, "情绪 · " + sentiment, neg ? Ui.RED_SOFT : pos ? Ui.FOREST_SOFT : Ui.OAT, neg ? Ui.RED : pos ? Ui.FOREST : Ui.INK3), slp);
            }
            host.addView(row, new LinearLayout.LayoutParams(MATCH, WRAP));
        }
        JSONArray sugs = aiData.optJSONArray("suggestions");
        List<String> list = new ArrayList<String>();
        if (sugs != null) {
            for (int i = 0; i < sugs.length(); i++) {
                String s = sugs.optString(i, "");
                if (!s.trim().isEmpty()) {
                    list.add(s.trim());
                }
            }
        }
        TextView k2 = Ui.kicker(c, "回复建议");
        k2.setPadding(0, Ui.dp(c, 14), 0, 0);
        host.addView(k2);
        if (list.isEmpty()) {
            TextView t = Ui.text(c, "这次没有生成可用的回复建议，可以直接在输入框中回复。", 13, Ui.INK3, Ui.SANS);
            LinearLayout.LayoutParams tlp = new LinearLayout.LayoutParams(MATCH, WRAP);
            tlp.topMargin = Ui.dp(c, 8);
            host.addView(t, tlp);
        }
        for (int i = 0; i < list.size(); i++) {
            final String text = list.get(i);
            LinearLayout card = Ui.row(c);
            card.setGravity(Gravity.CENTER_VERTICAL);
            card.setBackground(Ui.pressableStroke(c, Ui.CARD, 14, Ui.LINE, 1));
            card.setPadding(Ui.dp(c, 14), Ui.dp(c, 12), Ui.dp(c, 10), Ui.dp(c, 12));
            card.setTag("ai_suggestion_" + i);
            card.setContentDescription("使用建议 " + (i + 1));
            TextView tv = Ui.text(c, text, 14, Ui.INK, Ui.SANS);
            tv.setLineSpacing(Ui.dp(c, 3), 1f);
            card.addView(tv, new LinearLayout.LayoutParams(0, WRAP, 1f));
            ImageView arrow = Ui.icon(c, R.drawable.ic_chevron_right, Ui.INK4, 16);
            LinearLayout.LayoutParams alp = new LinearLayout.LayoutParams(Ui.dp(c, 16), Ui.dp(c, 16));
            alp.leftMargin = Ui.dp(c, 8);
            card.addView(arrow, alp);
            card.setOnClickListener(new View.OnClickListener() {
                @Override
                public void onClick(View v) {
                    if (mode == 1) {
                        setMode(0);
                    }
                    input.setText(text);
                    input.setSelection(text.length());
                    if (sheet != null) {
                        sheet.dismiss();
                    }
                    ui.postDelayed(new Runnable() {
                        @Override
                        public void run() {
                            input.requestFocus();
                            Ui.showKeyboard(input);
                        }
                    }, 260);
                }
            });
            LinearLayout.LayoutParams clp = new LinearLayout.LayoutParams(MATCH, WRAP);
            clp.topMargin = Ui.dp(c, 8);
            host.addView(card, clp);
        }
        String meta;
        if (J.bool(aiData, "fallback", false)) {
            meta = "离线规则生成";
        } else {
            meta = (J.str(aiData, "provider") + " " + J.str(aiData, "model")).trim();
        }
        if (!meta.isEmpty()) {
            TextView t = Ui.text(c, meta, 11, Ui.INK4, Ui.MONO);
            t.setPadding(0, Ui.dp(c, 12), 0, 0);
            host.addView(t);
        }
    }

    // ------------------------------------------------------------------ 更多操作

    private static String priorityLabel(String p) {
        if ("low".equals(p)) {
            return "低";
        }
        if ("high".equals(p)) {
            return "高";
        }
        if ("urgent".equals(p)) {
            return "紧急";
        }
        return "普通";
    }

    private void openMoreSheet() {
        final JSONObject conv = AppState.conversation(convId);
        if (conv == null) {
            return;
        }
        final LinearLayout content = Ui.column(c);
        content.setPadding(0, Ui.dp(c, 2), 0, Ui.dp(c, 10));

        final String status = J.str(conv, "status", "open");
        String assignee = J.str(conv, "assignee");
        final String priority = J.str(conv, "priority", "normal");
        final String contactId = J.str(conv, "contact_id");

        // 状态
        content.addView(Sheet.groupLabel(m, "状态"), Ui.match());
        if ("resolved".equals(status)) {
            content.addView(Sheet.menuRow(m, R.drawable.ic_refresh, "重新打开对话", "改为待回复，继续跟进", false, Ui.FOREST, new Runnable() {
                @Override
                public void run() {
                    Sheet.dismissTop();
                    JSONObject b = new JSONObject();
                    try {
                        b.put("status", "open");
                    } catch (Exception ignored) {
                    }
                    patchConversation(b, "对话已重新打开");
                }
            }), Ui.match());
        } else {
            content.addView(Sheet.menuRow(m, R.drawable.ic_check, "标记为已解决", "解决后从未解决列表移出", false, Ui.FOREST, new Runnable() {
                @Override
                public void run() {
                    Sheet.dismissTop();
                    JSONObject b = new JSONObject();
                    try {
                        b.put("status", "resolved");
                    } catch (Exception ignored) {
                    }
                    patchConversation(b, "已标记为已解决");
                }
            }), Ui.match());
        }

        // 指派
        content.addView(Sheet.groupLabel(m, "指派给"), Ui.match());
        content.addView(Sheet.menuRow(m, R.drawable.ic_user, "未指派", "不指定客服", assignee.isEmpty(), Ui.INK3, new Runnable() {
            @Override
            public void run() {
                Sheet.dismissTop();
                JSONObject b = new JSONObject();
                try {
                    b.put("assignee", JSONObject.NULL);
                } catch (Exception ignored) {
                }
                patchConversation(b, "已取消指派");
            }
        }), Ui.match());
        JSONArray team = AppState.team();
        for (int i = 0; i < (team == null ? 0 : team.length()); i++) {
            final JSONObject member = team.optJSONObject(i);
            if (member == null) {
                continue;
            }
            final String mid = J.str(member, "id");
            String role = J.str(member, "role");
            if (role.isEmpty()) {
                role = "客服";
            }
            int tint = Ui.color(J.str(member, "color", ""), Ui.INK2);
            content.addView(Sheet.menuRow(m, R.drawable.ic_user, J.str(member, "name", "客服"), role, mid.equals(assignee), tint, new Runnable() {
                @Override
                public void run() {
                    Sheet.dismissTop();
                    JSONObject b = new JSONObject();
                    try {
                        b.put("assignee", mid);
                    } catch (Exception ignored) {
                    }
                    patchConversation(b, "已指派给 " + J.str(member, "name", "客服"));
                }
            }), Ui.match());
        }

        // 优先级
        content.addView(Sheet.groupLabel(m, "优先级"), Ui.match());
        final String[] pkeys = {"low", "normal", "high", "urgent"};
        final String[] plabels = {"低", "普通", "高", "紧急"};
        final String[] psubs = {"可以稍后处理", "默认优先级", "尽快回复", "需要立刻处理"};
        final int[] picons = {R.drawable.ic_arrow_down, R.drawable.ic_clock, R.drawable.ic_arrow_up, R.drawable.ic_bolt};
        final int[] ptints = {Ui.INK3, Ui.INK3, Ui.CORAL, Ui.RED};
        for (int i = 0; i < pkeys.length; i++) {
            final String key = pkeys[i];
            content.addView(Sheet.menuRow(m, picons[i], plabels[i], psubs[i], key.equals(priority), ptints[i], new Runnable() {
                @Override
                public void run() {
                    Sheet.dismissTop();
                    JSONObject b = new JSONObject();
                    try {
                        b.put("priority", key);
                    } catch (Exception ignored) {
                    }
                    patchConversation(b, "优先级已改为「" + priorityLabel(key) + "」");
                }
            }), Ui.match());
        }

        // 标签
        content.addView(Sheet.groupLabel(m, "标签"), Ui.match());
        final EditText tagInput = Ui.input(c, "用逗号分隔，例如：订单，物流", InputType.TYPE_CLASS_TEXT);
        tagInput.setTag("conv_tags_input");
        final List<String> curTags = new ArrayList<String>();
        JSONArray tagArr = conv.optJSONArray("tags");
        if (tagArr != null) {
            for (int i = 0; i < tagArr.length(); i++) {
                String t = tagArr.optString(i, "").trim();
                if (!t.isEmpty()) {
                    curTags.add(t);
                }
            }
        }
        tagInput.setText(TextUtils.join("，", curTags));
        final LinearLayout tagField = Ui.field(c, "标签（逗号分隔）", tagInput, "");
        final GridLayout chipGrid = new GridLayout(c);
        chipGrid.setColumnCount(3);
        final List<String> common = commonTags(conv, curTags);
        final Runnable[] rebuild = new Runnable[1];
        rebuild[0] = new Runnable() {
            @Override
            public void run() {
                chipGrid.removeAllViews();
                Set<String> now = new HashSet<String>(Format.parseTags(tagInput.getText().toString()));
                int col = 0;
                for (int i = 0; i < common.size(); i++) {
                    final String tag = common.get(i);
                    TextView chip = Ui.chip(c, tag, now.contains(tag));
                    chip.setTag("conv_tag_chip_" + tag);
                    chip.setOnClickListener(new View.OnClickListener() {
                        @Override
                        public void onClick(View v) {
                            List<String> list = Format.parseTags(tagInput.getText().toString());
                            if (list.contains(tag)) {
                                list.remove(tag);
                            } else {
                                if (list.size() >= 8) {
                                    Ui.toast(m, "最多添加 8 个标签", true);
                                    return;
                                }
                                list.add(tag);
                            }
                            tagInput.setText(TextUtils.join("，", list));
                            tagInput.setSelection(tagInput.getText().length());
                        }
                    });
                    GridLayout.LayoutParams glp = new GridLayout.LayoutParams();
                    glp.columnSpec = GridLayout.spec(col % 3, 1f);
                    glp.width = 0;
                    glp.setMargins(Ui.dp(c, 0), Ui.dp(c, 0), Ui.dp(c, 8), Ui.dp(c, 8));
                    chip.setLayoutParams(glp);
                    chipGrid.addView(chip);
                    col++;
                }
            }
        };
        tagInput.addTextChangedListener(new TextWatcher() {
            @Override
            public void beforeTextChanged(CharSequence s, int start, int count, int after) {
            }

            @Override
            public void onTextChanged(CharSequence s, int start, int before, int count) {
            }

            @Override
            public void afterTextChanged(Editable s) {
                rebuild[0].run();
            }
        });
        LinearLayout tagWrap = Ui.column(c);
        tagWrap.setPadding(Ui.dp(c, 20), 0, Ui.dp(c, 12), 0);
        tagWrap.addView(chipGrid, new LinearLayout.LayoutParams(MATCH, WRAP));
        tagWrap.addView(tagField, new LinearLayout.LayoutParams(MATCH, WRAP));
        TextView saveTags = Ui.smallButton(c, "保存标签", Ui.BTN_SOFT);
        saveTags.setTag("conv_tags_save");
        saveTags.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                String raw = tagInput.getText().toString();
                List<String> parsed = Format.parseTags(raw);
                List<String> rawParts = new ArrayList<String>();
                for (String part : raw.split("[,，]")) {
                    if (!part.trim().isEmpty()) {
                        rawParts.add(part.trim());
                    }
                }
                for (String part : rawParts) {
                    if (part.length() > 20) {
                        Ui.setFieldError(tagField, "单个标签最多 20 个字");
                        return;
                    }
                }
                if (parsed.size() > 8 || rawParts.size() > 8) {
                    Ui.setFieldError(tagField, "最多添加 8 个标签");
                    return;
                }
                Ui.setFieldError(tagField, "");
                JSONObject b = new JSONObject();
                try {
                    JSONArray arr = new JSONArray();
                    for (String t : parsed) {
                        arr.put(t);
                    }
                    b.put("tags", arr);
                } catch (Exception ignored) {
                }
                Sheet.dismissTop();
                patchConversation(b, "标签已更新");
            }
        });
        LinearLayout.LayoutParams stlp = new LinearLayout.LayoutParams(WRAP, WRAP);
        stlp.leftMargin = Ui.dp(c, 20);
        stlp.topMargin = Ui.dp(c, 6);
        tagWrap.addView(saveTags, stlp);
        content.addView(tagWrap, Ui.match());
        rebuild[0].run();

        // 联系人
        content.addView(Sheet.groupLabel(m, "联系人"), Ui.match());
        JSONObject contact = J.obj(conv, "contact");
        content.addView(Sheet.menuRow(m, R.drawable.ic_user, "查看联系人", J.str(contact, "email", "查看资料与历史会话"), false, Ui.INK3, new Runnable() {
            @Override
            public void run() {
                Sheet.dismissTop();
                if (!contactId.isEmpty()) {
                    m.push(new ContactDetailScreen(m, contactId));
                }
            }
        }), Ui.match());

        Sheet.show(m, "对话操作", content, true);
    }

    private List<String> commonTags(JSONObject conv, List<String> selected) {
        final String[] defaults = {"订单", "物流", "售后", "团购", "会员", "发票", "高价值", "新客", "退货", "换货", "缺货", "地址修改"};
        Map<String, Integer> freq = new HashMap<String, Integer>();
        JSONArray all = AppState.conversations();
        for (int i = 0; i < (all == null ? 0 : all.length()); i++) {
            JSONObject cv = all.optJSONObject(i);
            if (cv == null) {
                continue;
            }
            JSONArray tags = cv.optJSONArray("tags");
            if (tags == null) {
                continue;
            }
            for (int j = 0; j < tags.length(); j++) {
                String t = tags.optString(j, "").trim();
                if (t.isEmpty()) {
                    continue;
                }
                Integer n = freq.get(t);
                freq.put(t, n == null ? 1 : n + 1);
            }
        }
        List<String> out = new ArrayList<String>();
        for (String t : selected) {
            if (!out.contains(t)) {
                out.add(t);
            }
        }
        List<Map.Entry<String, Integer>> entries = new ArrayList<Map.Entry<String, Integer>>(freq.entrySet());
        java.util.Collections.sort(entries, new java.util.Comparator<Map.Entry<String, Integer>>() {
            @Override
            public int compare(Map.Entry<String, Integer> a, Map.Entry<String, Integer> b) {
                return b.getValue().compareTo(a.getValue());
            }
        });
        for (Map.Entry<String, Integer> e : entries) {
            if (out.size() >= 12) {
                break;
            }
            if (!out.contains(e.getKey())) {
                out.add(e.getKey());
            }
        }
        for (String d : defaults) {
            if (out.size() >= 12) {
                break;
            }
            if (!out.contains(d)) {
                out.add(d);
            }
        }
        return out;
    }
}
