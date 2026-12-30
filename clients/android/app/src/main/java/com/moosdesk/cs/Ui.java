package com.moosdesk.cs;

import android.app.Activity;
import android.content.Context;
import android.content.res.ColorStateList;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.Drawable;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.RippleDrawable;
import android.text.TextUtils;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.animation.DecelerateInterpolator;
import android.view.inputmethod.InputMethodManager;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.TextView;

/**
 * Moss Desk 原生 UI 套件：颜色令牌、圆角/水波纹背景、文本层级、按钮、卡片、头像、徽标、
 * 图标按钮、输入框、搜索框、空态、加载态、轻提示。全部基于平台 View，无任何 WebView。
 */
public final class Ui {
    private Ui() {
    }

    // ------------------------------------------------------------ 颜色令牌（与 res/values/colors.xml 同步）
    public static final int PAPER = 0xFFFBF9F4;
    public static final int OAT = 0xFFF3F0E8;
    public static final int CARD = 0xFFFFFEFB;
    public static final int INK = 0xFF1B2A24;
    public static final int INK2 = 0xFF3B4A43;
    public static final int INK3 = 0xFF6E7A73;
    public static final int INK4 = 0xFF9AA39C;
    public static final int FOREST = 0xFF16352B;
    public static final int FOREST2 = 0xFF1F4D3E;
    public static final int FOREST_SOFT = 0xFFE5ECE6;
    public static final int CORAL = 0xFFE86745;
    public static final int CORAL_SOFT = 0xFFF8E4DC;
    public static final int LIME = 0xFFDDEB9B;
    public static final int GOLD = 0xFFB98B3E;
    public static final int GOLD_SOFT = 0xFFF5ECD9;
    public static final int RED = 0xFFB8432E;
    public static final int RED_SOFT = 0xFFF6E2DD;
    public static final int LINE = 0xFFDDD6C8;
    public static final int LINE_SOFT = 0xFFECE7DC;
    public static final int WHITE = 0xFFFFFFFF;
    public static final int CREAM = 0xFFFBF9F4;
    public static final int SCRIM = 0x66000000;

    public static final Typeface SANS = Typeface.create("sans-serif", Typeface.NORMAL);
    public static final Typeface MEDIUM = Typeface.create("sans-serif-medium", Typeface.NORMAL);
    public static final Typeface BOLD = Typeface.create("sans-serif", Typeface.BOLD);
    public static final Typeface SERIF_BOLD = Typeface.create("serif", Typeface.BOLD);
    public static final Typeface MONO = Typeface.create("monospace", Typeface.NORMAL);
    public static final Typeface MONO_BOLD = Typeface.create("monospace", Typeface.BOLD);

    // ------------------------------------------------------------ 尺寸 / 工具
    public static int dp(Context c, float v) {
        return Math.round(v * c.getResources().getDisplayMetrics().density);
    }

    public static int dp(View v, float value) {
        return dp(v.getContext(), value);
    }

    public static int screenWidth(Context c) {
        return c.getResources().getDisplayMetrics().widthPixels;
    }

    public static int screenHeight(Context c) {
        return c.getResources().getDisplayMetrics().heightPixels;
    }

    public static int statusBarHeight(Context c) {
        int id = c.getResources().getIdentifier("status_bar_height", "dimen", "android");
        return id > 0 ? c.getResources().getDimensionPixelSize(id) : dp(c, 24);
    }

    public static int color(String hex, int fallback) {
        if (hex == null) {
            return fallback;
        }
        try {
            return Color.parseColor(hex.trim());
        } catch (Exception e) {
            return fallback;
        }
    }

    public static int alpha(int color, float factor) {
        int a = Math.round(Color.alpha(color) * factor);
        return Color.argb(a, Color.red(color), Color.green(color), Color.blue(color));
    }

    public static boolean isDark(int color) {
        double lum = (0.299 * Color.red(color) + 0.587 * Color.green(color) + 0.114 * Color.blue(color)) / 255.0;
        return lum < 0.55;
    }

    public static void hideKeyboard(Activity a) {
        if (a == null) {
            return;
        }
        View focus = a.getCurrentFocus();
        if (focus != null) {
            InputMethodManager imm = (InputMethodManager) a.getSystemService(Context.INPUT_METHOD_SERVICE);
            if (imm != null) {
                imm.hideSoftInputFromWindow(focus.getWindowToken(), 0);
            }
        }
    }

    public static void showKeyboard(View v) {
        if (v == null) {
            return;
        }
        v.requestFocus();
        InputMethodManager imm = (InputMethodManager) v.getContext().getSystemService(Context.INPUT_METHOD_SERVICE);
        if (imm != null) {
            imm.showSoftInput(v, InputMethodManager.SHOW_IMPLICIT);
        }
    }

    // ------------------------------------------------------------ 圆角 / 水波纹背景
    public static GradientDrawable round(Context c, int fill, float radiusDp) {
        GradientDrawable g = new GradientDrawable();
        g.setShape(GradientDrawable.RECTANGLE);
        g.setColor(fill);
        g.setCornerRadius(dp(c, radiusDp));
        return g;
    }

    public static GradientDrawable roundStroke(Context c, int fill, float radiusDp, int strokeColor, float strokeDp) {
        GradientDrawable g = round(c, fill, radiusDp);
        g.setStroke(Math.max(1, dp(c, strokeDp)), strokeColor);
        return g;
    }

    /** 模拟 Material 按钮阴影（elevation 生效需要 outline；圆角背景自动提供）。 */
    public static GradientDrawable roundElevated(Context c, int fill, float radiusDp) {
        GradientDrawable g = round(c, fill, radiusDp);
        return g;
    }

    public static GradientDrawable topRound(Context c, int fill, float radiusDp) {
        GradientDrawable g = new GradientDrawable();
        g.setShape(GradientDrawable.RECTANGLE);
        g.setColor(fill);
        float r = dp(c, radiusDp);
        g.setCornerRadii(new float[]{r, r, r, r, 0, 0, 0, 0});
        return g;
    }

    /** 带水波纹的可点击背景；mask 与内容同圆角，避免波纹溢出。 */
    public static Drawable ripple(Context c, Drawable content, float radiusDp, int rippleColor) {
        GradientDrawable mask = new GradientDrawable();
        mask.setShape(GradientDrawable.RECTANGLE);
        mask.setColor(0xFFFFFFFF);
        mask.setCornerRadius(dp(c, radiusDp));
        return new RippleDrawable(ColorStateList.valueOf(rippleColor), content, mask);
    }

    public static Drawable rippleCircle(Context c, Drawable content, int rippleColor) {
        GradientDrawable mask = new GradientDrawable();
        mask.setShape(GradientDrawable.OVAL);
        mask.setColor(0xFFFFFFFF);
        return new RippleDrawable(ColorStateList.valueOf(rippleColor), content, mask);
    }

    public static Drawable pressable(Context c, int fill, float radiusDp) {
        int pressed = isDark(fill) ? 0x33FFFFFF : 0x1F16352B;
        return ripple(c, round(c, fill, radiusDp), radiusDp, pressed);
    }

    public static Drawable pressableStroke(Context c, int fill, float radiusDp, int strokeColor, float strokeDp) {
        int pressed = isDark(fill) ? 0x33FFFFFF : 0x1F16352B;
        return ripple(c, roundStroke(c, fill, radiusDp, strokeColor, strokeDp), radiusDp, pressed);
    }

    public static Drawable pressableCard(Context c) {
        GradientDrawable content = roundStroke(c, CARD, 16, LINE, 1);
        return ripple(c, content, 16, 0x1416352B);
    }

    // ------------------------------------------------------------ 文本
    public static TextView text(Context c, CharSequence value, float sizeSp, int color, Typeface tf) {
        TextView tv = new TextView(c);
        tv.setText(value);
        tv.setTextSize(TypedValue.COMPLEX_UNIT_SP, sizeSp);
        tv.setTextColor(color);
        tv.setTypeface(tf);
        tv.setIncludeFontPadding(false);
        tv.setLineSpacing(0f, 1.18f);
        tv.setTextIsSelectable(false);
        return tv;
    }

    /** 正文 15sp */
    public static TextView body(Context c, CharSequence value) {
        return text(c, value, 15, INK, SANS);
    }

    /** 列表主标题 16sp medium */
    public static TextView title(Context c, CharSequence value) {
        return text(c, value, 16, INK, MEDIUM);
    }

    /** 次级说明 13sp */
    public static TextView sub(Context c, CharSequence value) {
        return text(c, value, 13, INK3, SANS);
    }

    /** 小号大写标签（kicker）11sp，字距 0.14em，等宽。 */
    public static TextView kicker(Context c, CharSequence value) {
        TextView tv = text(c, value, 11, INK3, MONO);
        tv.setLetterSpacing(0.14f);
        tv.setAllCaps(true);
        return tv;
    }

    public static TextView sectionTitle(Context c, CharSequence value) {
        return text(c, value, 17, INK, BOLD);
    }

    public static TextView errorText(Context c, CharSequence value) {
        TextView tv = text(c, value, 13, RED, SANS);
        tv.setVisibility(TextUtils.isEmpty(value) ? View.GONE : View.VISIBLE);
        return tv;
    }

    // ------------------------------------------------------------ 间距 / 线条
    public static View space(Context c, float heightDp) {
        View v = new View(c);
        v.setLayoutParams(new LinearLayout.LayoutParams(1, dp(c, heightDp)));
        return v;
    }

    public static View divider(Context c) {
        View v = new View(c);
        v.setBackgroundColor(LINE_SOFT);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, Math.max(1, dp(c, 0.8f)));
        v.setLayoutParams(lp);
        return v;
    }

    public static View hSpacer(Context c, float widthDp) {
        View v = new View(c);
        v.setLayoutParams(new LinearLayout.LayoutParams(dp(c, widthDp), 1));
        return v;
    }

    public static LinearLayout row(Context c) {
        LinearLayout row = new LinearLayout(c);
        row.setOrientation(LinearLayout.HORIZONTAL);
        row.setGravity(Gravity.CENTER_VERTICAL);
        return row;
    }

    public static LinearLayout column(Context c) {
        LinearLayout col = new LinearLayout(c);
        col.setOrientation(LinearLayout.VERTICAL);
        return col;
    }

    public static LinearLayout.LayoutParams lp(int w, int h) {
        return new LinearLayout.LayoutParams(w, h);
    }

    public static LinearLayout.LayoutParams lp(int w, int h, float weight) {
        return new LinearLayout.LayoutParams(w, h, weight);
    }

    public static LinearLayout.LayoutParams match() {
        return new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
    }

    public static LinearLayout.LayoutParams matchWeight(float weight) {
        return new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, weight);
    }

    // ------------------------------------------------------------ 按钮
    public static final int BTN_PRIMARY = 0;
    public static final int BTN_ACCENT = 1;
    public static final int BTN_OUTLINE = 2;
    public static final int BTN_SOFT = 3;
    public static final int BTN_GHOST = 4;
    public static final int BTN_DANGER = 5;
    public static final int BTN_DANGER_SOLID = 6;

    public static TextView button(Context c, String label, int style) {
        return button(c, label, style, 48);
    }

    public static TextView button(Context c, String label, int style, float heightDp) {
        TextView b = new TextView(c);
        b.setText(label);
        b.setTextSize(TypedValue.COMPLEX_UNIT_SP, 15);
        b.setTypeface(MEDIUM);
        b.setGravity(Gravity.CENTER);
        b.setSingleLine(true);
        b.setEllipsize(TextUtils.TruncateAt.END);
        b.setIncludeFontPadding(false);
        int h = dp(c, heightDp);
        b.setLayoutParams(new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, h));
        b.setPadding(dp(c, 16), 0, dp(c, 16), 0);
        switch (style) {
            case BTN_ACCENT:
                b.setTextColor(CREAM);
                b.setBackground(pressable(c, CORAL, 14));
                b.setElevation(dp(c, 2));
                break;
            case BTN_OUTLINE:
                b.setTextColor(INK);
                b.setBackground(pressableStroke(c, CARD, 14, LINE, 1));
                break;
            case BTN_SOFT:
                b.setTextColor(FOREST);
                b.setBackground(pressable(c, FOREST_SOFT, 14));
                break;
            case BTN_GHOST:
                b.setTextColor(FOREST);
                b.setBackground(ripple(c, round(c, 0x00000000, 14), 14, 0x1F16352B));
                break;
            case BTN_DANGER:
                b.setTextColor(RED);
                b.setBackground(pressable(c, RED_SOFT, 14));
                break;
            case BTN_DANGER_SOLID:
                b.setTextColor(WHITE);
                b.setBackground(pressable(c, RED, 14));
                break;
            case BTN_PRIMARY:
            default:
                b.setTextColor(CREAM);
                b.setBackground(pressable(c, FOREST, 14));
                b.setElevation(dp(c, 2));
                break;
        }
        b.setClickable(true);
        b.setFocusable(true);
        return b;
    }

    /** 小号按钮（32dp 高，用于卡片内操作）。 */
    public static TextView smallButton(Context c, String label, int style) {
        TextView b = button(c, label, style, 34);
        b.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
        b.setPadding(dp(c, 12), 0, dp(c, 12), 0);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(c, 34));
        b.setLayoutParams(lp);
        return b;
    }

    public static void setButtonEnabled(TextView b, boolean enabled) {
        b.setEnabled(enabled);
        b.setAlpha(enabled ? 1f : 0.42f);
        b.setClickable(enabled);
    }

    // ------------------------------------------------------------ 卡片 / 容器
    /** 居中容器（固定尺寸的正方形/圆形图标底座等）。 */
    public static LinearLayout center(Context c, int sizeDp) {
        LinearLayout l = new LinearLayout(c);
        l.setOrientation(LinearLayout.VERTICAL);
        l.setGravity(Gravity.CENTER);
        int s = dp(c, sizeDp);
        l.setLayoutParams(new LinearLayout.LayoutParams(s, s));
        return l;
    }

    public static LinearLayout card(Context c) {
        LinearLayout box = new LinearLayout(c);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setBackground(roundStroke(c, CARD, 16, LINE, 1));
        box.setPadding(dp(c, 16), dp(c, 14), dp(c, 16), dp(c, 14));
        box.setElevation(dp(c, 1));
        return box;
    }

    public static LinearLayout cardFlush(Context c) {
        LinearLayout box = new LinearLayout(c);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setBackground(roundStroke(c, CARD, 16, LINE, 1));
        box.setElevation(dp(c, 1));
        box.setClipToOutline(true);
        return box;
    }

    // ------------------------------------------------------------ 头像 / 徽标 / 药丸
    /** 圆形头像：底色 avatar_color（或回退森林浅色），文字取首字，按底色明暗自适应。 */
    public static TextView avatar(Context c, String name, String colorHex, float sizeDp) {
        int size = dp(c, sizeDp);
        TextView tv = new TextView(c);
        tv.setText(Format.initials(name));
        int bg = color(colorHex, 0xFFE5ECE6);
        // 极浅的底色加深一点，保证头像有存在感
        if (!isDark(bg)) {
            bg = blend(bg, 0xFF16352B, 0.08f);
            tv.setTextColor(INK);
        } else {
            tv.setTextColor(CREAM);
        }
        GradientDrawable circle = new GradientDrawable();
        circle.setShape(GradientDrawable.OVAL);
        circle.setColor(bg);
        tv.setBackground(circle);
        tv.setGravity(Gravity.CENTER);
        tv.setTypeface(MEDIUM);
        tv.setTextSize(TypedValue.COMPLEX_UNIT_SP, sizeDp * (Format.initials(name).length() > 1 ? 0.34f : 0.42f));
        tv.setIncludeFontPadding(false);
        tv.setLayoutParams(new LinearLayout.LayoutParams(size, size));
        if (sizeDp >= 64) {
            circle.setStroke(dp(c, 3), CARD);
        }
        return tv;
    }

    public static int blend(int a, int b, float t) {
        return Color.argb(
                Math.round(Color.alpha(a) + (Color.alpha(b) - Color.alpha(a)) * t),
                Math.round(Color.red(a) + (Color.red(b) - Color.red(a)) * t),
                Math.round(Color.green(a) + (Color.green(b) - Color.green(a)) * t),
                Math.round(Color.blue(a) + (Color.blue(b) - Color.blue(a)) * t));
    }

    public static TextView pill(Context c, CharSequence label, int bg, int fg) {
        TextView tv = new TextView(c);
        tv.setText(label);
        tv.setTextSize(TypedValue.COMPLEX_UNIT_SP, 11);
        tv.setTypeface(MEDIUM);
        tv.setTextColor(fg);
        tv.setBackground(round(c, bg, 999));
        tv.setPadding(dp(c, 9), dp(c, 4), dp(c, 9), dp(c, 4));
        tv.setIncludeFontPadding(false);
        tv.setSingleLine(true);
        tv.setGravity(Gravity.CENTER);
        return tv;
    }

    /** 消息流里的日期分隔：两侧细线 + 中间小字。 */
    public static LinearLayout dayDivider(Context c, String label) {
        LinearLayout row = row(c);
        View l = new View(c);
        l.setBackgroundColor(LINE_SOFT);
        View r = new View(c);
        r.setBackgroundColor(LINE_SOFT);
        TextView tv = text(c, label, 11, INK3, MONO);
        tv.setLetterSpacing(0.08f);
        tv.setPadding(dp(c, 12), 0, dp(c, 12), 0);
        row.addView(l, new LinearLayout.LayoutParams(0, Math.max(1, dp(c, 0.8f)), 1));
        row.addView(tv);
        row.addView(r, new LinearLayout.LayoutParams(0, Math.max(1, dp(c, 0.8f)), 1));
        return row;
    }

    // ------------------------------------------------------------ 图标
    public static ImageView icon(Context c, int resId, int color, float sizeDp) {
        ImageView iv = new ImageView(c);
        iv.setImageResource(resId);
        iv.setColorFilter(color);
        int s = dp(c, sizeDp);
        iv.setLayoutParams(new LinearLayout.LayoutParams(s, s));
        iv.setScaleType(ImageView.ScaleType.FIT_CENTER);
        return iv;
    }

    /** 44dp 可点击图标按钮（圆形水波纹）。返回 FrameLayout，子 View 0 为 ImageView。 */
    public static FrameLayout iconButton(Context c, int resId, int color, Runnable onClick) {
        return iconButton(c, resId, color, 44, 22, onClick);
    }

    public static FrameLayout iconButton(Context c, int resId, int color, float boxDp, float iconDp, final Runnable onClick) {
        FrameLayout box = new FrameLayout(c);
        int s = dp(c, boxDp);
        box.setLayoutParams(new LinearLayout.LayoutParams(s, s));
        box.setBackground(rippleCircle(c, round(c, 0x00000000, 999), 0x1F16352B));
        box.setClickable(true);
        box.setFocusable(true);
        ImageView iv = icon(c, resId, color, iconDp);
        FrameLayout.LayoutParams lp = new FrameLayout.LayoutParams(dp(c, iconDp), dp(c, iconDp));
        lp.gravity = Gravity.CENTER;
        box.addView(iv, lp);
        if (onClick != null) {
            box.setOnClickListener(new View.OnClickListener() {
                @Override
                public void onClick(View v) {
                    onClick.run();
                }
            });
        }
        return box;
    }

    public static void setIcon(FrameLayout button, int resId) {
        if (button != null && button.getChildCount() > 0 && button.getChildAt(0) instanceof ImageView) {
            ((ImageView) button.getChildAt(0)).setImageResource(resId);
        }
    }

    public static void setIconColor(FrameLayout button, int color) {
        if (button != null && button.getChildCount() > 0 && button.getChildAt(0) instanceof ImageView) {
            ((ImageView) button.getChildAt(0)).setColorFilter(color);
        }
    }

    // ------------------------------------------------------------ 输入框
    public static Drawable inputBackground(Context c) {
        GradientDrawable focused = roundStroke(c, CARD, 12, FOREST, 1.6f);
        GradientDrawable normal = roundStroke(c, CARD, 12, LINE, 1);
        android.graphics.drawable.StateListDrawable sl = new android.graphics.drawable.StateListDrawable();
        sl.addState(new int[]{android.R.attr.state_focused}, focused);
        sl.addState(new int[]{}, normal);
        return sl;
    }

    public static Drawable inputBackgroundError(Context c) {
        android.graphics.drawable.StateListDrawable sl = new android.graphics.drawable.StateListDrawable();
        sl.addState(new int[]{android.R.attr.state_focused}, roundStroke(c, CARD, 12, RED, 1.6f));
        sl.addState(new int[]{}, roundStroke(c, CARD, 12, RED, 1.4f));
        return sl;
    }

    public static EditText input(Context c, String hint, int inputType) {
        EditText et = new EditText(c);
        et.setHint(hint);
        et.setHintTextColor(INK4);
        et.setTextColor(INK);
        et.setTextSize(TypedValue.COMPLEX_UNIT_SP, 15);
        et.setTypeface(SANS);
        et.setBackground(inputBackground(c));
        et.setPadding(dp(c, 14), dp(c, 12), dp(c, 14), dp(c, 12));
        et.setInputType(inputType);
        et.setSingleLine(true);
        et.setSelectAllOnFocus(false);
        et.setHighlightColor(0x33E86745);
        et.setLayoutParams(new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        return et;
    }

    public static EditText textArea(Context c, String hint, int minLines) {
        EditText et = input(c, hint, android.text.InputType.TYPE_CLASS_TEXT | android.text.InputType.TYPE_TEXT_FLAG_MULTI_LINE | android.text.InputType.TYPE_TEXT_FLAG_CAP_SENTENCES);
        et.setSingleLine(false);
        et.setMinLines(minLines);
        et.setMaxLines(Math.max(minLines, 6));
        et.setGravity(Gravity.TOP | Gravity.START);
        et.setInputType(android.text.InputType.TYPE_CLASS_TEXT | android.text.InputType.TYPE_TEXT_FLAG_MULTI_LINE | android.text.InputType.TYPE_TEXT_FLAG_CAP_SENTENCES);
        et.setHorizontallyScrolling(false);
        return et;
    }

    /** 带放大镜的搜索框（高 44dp，圆角 12）。 */
    public static EditText searchInput(Context c, String hint) {
        EditText et = input(c, hint, android.text.InputType.TYPE_CLASS_TEXT);
        et.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14);
        int h = dp(c, 44);
        et.setLayoutParams(new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, h));
        et.setPadding(dp(c, 12), 0, dp(c, 40), 0);
        et.setGravity(Gravity.CENTER_VERTICAL);
        Drawable d = c.getResources().getDrawable(R.drawable.ic_search, c.getTheme()).mutate();
        d.setTint(INK3);
        int s = dp(c, 18);
        d.setBounds(0, 0, s, s);
        et.setCompoundDrawablesRelative(d, null, null, null);
        et.setCompoundDrawablePadding(dp(c, 8));
        return et;
    }

    /** 密码输入框（右侧眼睛图标切换明文/密文）。 */
    public static EditText passwordInput(Context c, String hint) {
        final EditText et = input(c, hint, android.text.InputType.TYPE_CLASS_TEXT | android.text.InputType.TYPE_TEXT_VARIATION_PASSWORD);
        et.setPadding(dp(c, 14), dp(c, 12), dp(c, 6), dp(c, 12));
        final boolean[] visible = {false};
        applyPwIcon(c, et, false);
        et.setOnTouchListener(new View.OnTouchListener() {
            @Override
            public boolean onTouch(View v, android.view.MotionEvent ev) {
                if (ev.getAction() == android.view.MotionEvent.ACTION_UP) {
                    Drawable d = et.getCompoundDrawablesRelative()[2];
                    if (d != null) {
                        int area = d.getBounds().width() + dp(et, 20);
                        if (ev.getX() >= et.getWidth() - area) {
                            visible[0] = !visible[0];
                            et.setTransformationMethod(visible[0] ? null : android.text.method.PasswordTransformationMethod.getInstance());
                            applyPwIcon(c, et, visible[0]);
                            try {
                                et.setSelection(et.getText().length());
                            } catch (Exception ignored) {
                            }
                            return true;
                        }
                    }
                }
                return false;
            }
        });
        return et;
    }

    private static void applyPwIcon(Context c, EditText et, boolean visible) {
        Drawable d = c.getResources().getDrawable(visible ? R.drawable.ic_eye : R.drawable.ic_eye_off, c.getTheme()).mutate();
        d.setTint(INK3);
        int s = dp(c, 20);
        d.setBounds(0, 0, s, s);
        et.setCompoundDrawablesRelative(null, null, d, null);
        et.setCompoundDrawablePadding(dp(c, 6));
    }

    /** 胶囊筛选芯片（高度 34dp；选中 forest 底奶油字，未选卡片底+线框）。 */
    public static TextView chip(Context c, String label, boolean selected) {
        TextView t = text(c, label, 13, selected ? CREAM : INK2, selected ? MEDIUM : SANS);
        t.setGravity(Gravity.CENTER);
        t.setSingleLine(true);
        int ph = dp(c, 14);
        t.setPadding(ph, 0, ph, 0);
        t.setMinHeight(dp(c, 34));
        t.setBackground(selected
                ? ripple(c, round(c, FOREST, 999), 999, 0x33FFFFFF)
                : rippleStroke(c, roundStroke(c, CARD, 999, LINE, 1), 999, 0x1A1B2A24));
        t.setClickable(true);
        t.setFocusable(true);
        t.setTag(label);
        return t;
    }

    public static Drawable rippleStroke(Context c, GradientDrawable content, float radiusDp, int rippleColor) {
        android.graphics.drawable.RippleDrawable rd = new android.graphics.drawable.RippleDrawable(
                android.content.res.ColorStateList.valueOf(rippleColor), content, null);
        if (radiusDp > 0) {
            // content 已带圆角
        }
        return rd;
    }

    /** 分段控件（回复/内部备注、时间范围）：返回容器，调用方按索引取子项设置选中态。 */
    public static LinearLayout segmented(Context c, String[] labels, int selectedIndex) {
        LinearLayout wrap = row(c);
        wrap.setBackground(roundStroke(c, OAT, 12, LINE, 1));
        wrap.setPadding(dp(c, 3), dp(c, 3), dp(c, 3), dp(c, 3));
        for (int i = 0; i < labels.length; i++) {
            TextView t = text(c, labels[i], 13, i == selectedIndex ? INK : INK3, i == selectedIndex ? MEDIUM : SANS);
            t.setGravity(Gravity.CENTER);
            t.setSingleLine(true);
            t.setPadding(dp(c, 10), 0, dp(c, 10), 0);
            t.setMinHeight(dp(c, 34));
            t.setBackground(i == selectedIndex ? roundElevated(c, CARD, 9) : ripple(c, round(c, 0x00000000, 9), 9, 0x1A1B2A24));
            t.setClickable(true);
            t.setTag(i);
            wrap.addView(t, new LinearLayout.LayoutParams(0, dp(c, 34), 1f));
        }
        return wrap;
    }

    /** 开关（42×24dp，返回 FrameLayout；用 setToggle 更新状态，回调由调用方设置）。 */
    public static FrameLayout toggle(Context c, boolean checked) {
        FrameLayout t = new FrameLayout(c);
        int w = dp(c, 42);
        int h = dp(c, 24);
        t.setLayoutParams(new LinearLayout.LayoutParams(w, h));
        View thumb = new View(c);
        thumb.setTag("moss_toggle_thumb");
        FrameLayout.LayoutParams lp = new FrameLayout.LayoutParams(dp(c, 18), dp(c, 18));
        lp.gravity = Gravity.CENTER_VERTICAL | Gravity.START;
        lp.leftMargin = dp(c, 3);
        t.addView(thumb, lp);
        setToggle(t, checked);
        t.setClickable(true);
        t.setFocusable(true);
        return t;
    }

    public static void setToggle(FrameLayout t, boolean checked) {
        if (t == null) {
            return;
        }
        Context c = t.getContext();
        t.setBackground(ripple(c, round(c, checked ? FOREST : LINE, 999), 999, 0x33FFFFFF));
        View thumb = t.findViewWithTag("moss_toggle_thumb");
        if (thumb != null) {
            thumb.setBackground(roundElevated(c, checked ? CREAM : CARD, 999));
            FrameLayout.LayoutParams lp = (FrameLayout.LayoutParams) thumb.getLayoutParams();
            lp.gravity = Gravity.CENTER_VERTICAL | (checked ? Gravity.END : Gravity.START);
            lp.leftMargin = checked ? 0 : dp(c, 3);
            lp.rightMargin = checked ? dp(c, 3) : 0;
            thumb.setLayoutParams(lp);
        }
    }

    /** 图标 + 文字的小胶囊按钮（34dp 高，OAT 底）。返回 LinearLayout，tag 为 label。 */
    public static LinearLayout actionPill(Context c, int iconRes, String label, final Runnable onClick) {
        LinearLayout pill = row(c);
        pill.setGravity(Gravity.CENTER_VERTICAL);
        pill.setBackground(ripple(c, roundStroke(c, CARD, 999, LINE, 1), 999, 0x1A1B2A24));
        pill.setPadding(dp(c, 10), 0, dp(c, 12), 0);
        pill.setMinimumHeight(dp(c, 34));
        pill.setClickable(true);
        pill.setFocusable(true);
        pill.setTag(label);
        pill.setContentDescription(label);
        ImageView iv = icon(c, iconRes, INK2, 15);
        pill.addView(iv);
        TextView tv = text(c, label, 12, INK2, MEDIUM);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        lp.leftMargin = dp(c, 5);
        pill.addView(tv, lp);
        if (onClick != null) {
            pill.setOnClickListener(new View.OnClickListener() {
                @Override
                public void onClick(View v) {
                    onClick.run();
                }
            });
        }
        return pill;
    }

    /** 更新分段控件选中项。 */
    public static void setSegmented(LinearLayout seg, int selectedIndex) {
        Context c = seg.getContext();
        for (int i = 0; i < seg.getChildCount(); i++) {
            View v = seg.getChildAt(i);
            if (v instanceof TextView) {
                TextView t = (TextView) v;
                boolean sel = i == selectedIndex;
                t.setTextColor(sel ? INK : INK3);
                t.setTypeface(sel ? MEDIUM : SANS);
                t.setBackground(sel ? roundElevated(c, CARD, 9) : ripple(c, round(c, 0x00000000, 9), 9, 0x1A1B2A24));
            }
        }
    }

    /** 表单字段：上方小标签 + 输入控件 + 可选错误行。返回容器（tag 存 error TextView 便于操作）。 */
    public static LinearLayout field(Context c, String label, EditText input, String error) {
        LinearLayout box = column(c);
        TextView l = text(c, label, 12, INK3, MEDIUM);
        l.setPadding(0, 0, 0, dp(c, 6));
        box.addView(l);
        box.addView(input);
        TextView err = errorText(c, error == null ? "" : error);
        err.setPadding(dp(c, 2), dp(c, 6), 0, 0);
        box.addView(err);
        box.setTag(R.id.tag_error_view, err);
        return box;
    }

    public static void setFieldError(LinearLayout fieldBox, String message) {
        Object tag = fieldBox.getTag(R.id.tag_error_view);
        boolean has = message != null && !message.isEmpty();
        if (tag instanceof TextView) {
            TextView tv = (TextView) tag;
            tv.setText(has ? message : "");
            tv.setVisibility(has ? View.VISIBLE : View.GONE);
        }
        View input = fieldBox.getChildCount() > 1 ? fieldBox.getChildAt(1) : null;
        if (input instanceof EditText) {
            Context c = input.getContext();
            ((EditText) input).setBackground(has ? inputBackgroundError(c) : inputBackground(c));
        }
    }

    // ------------------------------------------------------------ 状态块
    public static LinearLayout emptyState(Context c, int iconRes, String title, String desc, String actionLabel, final Runnable action) {
        LinearLayout box = column(c);
        box.setGravity(Gravity.CENTER_HORIZONTAL);
        box.setPadding(dp(c, 24), dp(c, 44), dp(c, 24), dp(c, 36));
        FrameLayout iconWrap = new FrameLayout(c);
        iconWrap.setBackground(round(c, OAT, 999));
        int s = dp(c, 64);
        iconWrap.setLayoutParams(new LinearLayout.LayoutParams(s, s));
        ImageView iv = icon(c, iconRes, INK3, 28);
        FrameLayout.LayoutParams ilp = new FrameLayout.LayoutParams(dp(c, 28), dp(c, 28));
        ilp.gravity = Gravity.CENTER;
        iconWrap.addView(iv, ilp);
        box.addView(iconWrap);
        box.addView(space(c, 16));
        TextView t = text(c, title, 16, INK, MEDIUM);
        t.setGravity(Gravity.CENTER);
        box.addView(t);
        if (!TextUtils.isEmpty(desc)) {
            box.addView(space(c, 6));
            TextView d = text(c, desc, 13, INK3, SANS);
            d.setGravity(Gravity.CENTER);
            d.setLineSpacing(0f, 1.35f);
            box.addView(d);
        }
        if (!TextUtils.isEmpty(actionLabel) && action != null) {
            box.addView(space(c, 18));
            TextView b = smallButton(c, actionLabel, BTN_SOFT);
            b.setOnClickListener(new View.OnClickListener() {
                @Override
                public void onClick(View v) {
                    action.run();
                }
            });
            box.addView(b);
        }
        return box;
    }

    public static LinearLayout loadingState(Context c, String label) {
        LinearLayout box = row(c);
        box.setGravity(Gravity.CENTER);
        box.setPadding(0, dp(c, 40), 0, dp(c, 40));
        android.widget.ProgressBar pb = new android.widget.ProgressBar(c);
        pb.setIndeterminate(true);
        int s = dp(c, 22);
        pb.setLayoutParams(new LinearLayout.LayoutParams(s, s));
        pb.setIndeterminateTintList(ColorStateList.valueOf(FOREST));
        box.addView(pb);
        if (!TextUtils.isEmpty(label)) {
            box.addView(hSpacer(c, 10));
            box.addView(text(c, label, 14, INK3, SANS));
        }
        return box;
    }

    public static LinearLayout errorState(Context c, String message, final Runnable retry) {
        return emptyState(c, R.drawable.ic_warning, "出了点问题", message == null ? "" : message, retry == null ? null : "重试", retry);
    }

    // ------------------------------------------------------------ 轻提示
    public static void toast(final Activity a, final String message, final boolean error) {
        if (a == null || a.isFinishing()) {
            return;
        }
        final ViewGroup root = a.findViewById(android.R.id.content);
        if (root == null || TextUtils.isEmpty(message)) {
            return;
        }
        View old = root.findViewWithTag("moss_toast");
        if (old != null) {
            root.removeView(old);
        }
        TextView tv = new TextView(a);
        tv.setTag("moss_toast");
        tv.setText(message);
        tv.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14);
        tv.setTypeface(MEDIUM);
        tv.setTextColor(CREAM);
        tv.setBackground(round(a, error ? RED : FOREST, 14));
        tv.setPadding(dp(a, 18), dp(a, 12), dp(a, 18), dp(a, 12));
        tv.setElevation(dp(a, 8));
        tv.setMaxLines(3);
        tv.setEllipsize(TextUtils.TruncateAt.END);
        tv.setGravity(Gravity.CENTER);
        FrameLayout.LayoutParams lp = new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT,
                Gravity.BOTTOM | Gravity.CENTER_HORIZONTAL);
        lp.bottomMargin = dp(a, 108);
        lp.leftMargin = dp(a, 28);
        lp.rightMargin = dp(a, 28);
        root.addView(tv, lp);
        tv.setAlpha(0f);
        tv.setTranslationY(dp(a, 14));
        tv.animate().alpha(1f).translationY(0f).setDuration(180).setInterpolator(new DecelerateInterpolator()).start();
        tv.postDelayed(new Runnable() {
            @Override
            public void run() {
                tv.animate().alpha(0f).translationY(dp(a, 8)).setDuration(200).withEndAction(new Runnable() {
                    @Override
                    public void run() {
                        root.removeView(tv);
                    }
                }).start();
            }
        }, 2400);
    }

    public static void toast(Activity a, String message) {
        toast(a, message, false);
    }

    // ------------------------------------------------------------ 系统确认框
    public interface Action {
        void run();
    }

    public static void confirm(Activity a, String title, String message, String positive, boolean danger, final Action onConfirm) {
        if (a == null || a.isFinishing()) {
            return;
        }
        android.app.AlertDialog.Builder b = new android.app.AlertDialog.Builder(a, R.style.MossDialog);
        b.setTitle(title);
        if (!TextUtils.isEmpty(message)) {
            b.setMessage(message);
        }
        b.setNegativeButton("取消", null);
        b.setPositiveButton(positive, new android.content.DialogInterface.OnClickListener() {
            @Override
            public void onClick(android.content.DialogInterface dialog, int which) {
                if (onConfirm != null) {
                    onConfirm.run();
                }
            }
        });
        android.app.AlertDialog d = b.create();
        d.show();
        if (danger) {
            d.getButton(android.app.AlertDialog.BUTTON_POSITIVE).setTextColor(RED);
        } else {
            d.getButton(android.app.AlertDialog.BUTTON_POSITIVE).setTextColor(FOREST);
        }
    }
}
