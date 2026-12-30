package com.moosdesk.cs;

import android.content.Context;
import android.graphics.Typeface;
import android.text.SpannableStringBuilder;
import android.text.Spanned;
import android.text.TextPaint;
import android.text.method.LinkMovementMethod;
import android.text.style.BackgroundColorSpan;
import android.text.style.ClickableSpan;
import android.text.style.StyleSpan;
import android.text.style.TypefaceSpan;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.widget.LinearLayout;
import android.widget.TextView;

import java.util.List;

/** 轻量原生 Markdown 渲染：把 MarkdownParser 的块/行内片段画成原生 TextView（不使用 WebView）。 */
public final class MarkdownView {
    private MarkdownView() {
    }

    public static void render(final Context c, LinearLayout host, String markdown) {
        if (host == null) {
            return;
        }
        host.removeAllViews();
        List<MarkdownParser.Block> blocks = MarkdownParser.parse(markdown == null ? "" : markdown);
        if (blocks.isEmpty()) {
            TextView tv = Ui.text(c, "（正文为空）", 14, Ui.INK3, Ui.SANS);
            host.addView(tv);
            return;
        }
        for (int i = 0; i < blocks.size(); i++) {
            MarkdownParser.Block b = blocks.get(i);
            View v = blockView(c, b);
            if (v != null) {
                LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                        LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
                if (i > 0) {
                    lp.topMargin = Ui.dp(c, b.type == MarkdownParser.TYPE_H1 || b.type == MarkdownParser.TYPE_H2
                            ? 14 : 10);
                }
                host.addView(v, lp);
            }
        }
    }

    private static View blockView(Context c, MarkdownParser.Block b) {
        switch (b.type) {
            case MarkdownParser.TYPE_H1:
                return heading(c, b.text, 22, 26);
            case MarkdownParser.TYPE_H2:
                return heading(c, b.text, 18, 20);
            case MarkdownParser.TYPE_H3:
                return heading(c, b.text, 16, 16);
            case MarkdownParser.TYPE_UL: {
                LinearLayout row = Ui.row(c);
                TextView dot = Ui.text(c, "•", 15, Ui.FOREST, Ui.BOLD);
                dot.setPadding(0, Ui.dp(c, 1), 0, 0);
                LinearLayout.LayoutParams dlp = new LinearLayout.LayoutParams(
                        LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT);
                dlp.rightMargin = Ui.dp(c, 8);
                dlp.leftMargin = Ui.dp(c, 2);
                row.addView(dot, dlp);
                TextView body = inlineText(c, b.text, 15, Ui.INK2, 1.55f);
                row.addView(body, new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f));
                return row;
            }
            case MarkdownParser.TYPE_OL: {
                LinearLayout row = Ui.row(c);
                TextView num = Ui.text(c, b.order + ".", 14, Ui.FOREST, Ui.MONO_BOLD);
                num.setPadding(0, Ui.dp(c, 2), 0, 0);
                LinearLayout.LayoutParams nlp = new LinearLayout.LayoutParams(
                        LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT);
                nlp.rightMargin = Ui.dp(c, 8);
                nlp.leftMargin = Ui.dp(c, 2);
                row.addView(num, nlp);
                TextView body = inlineText(c, b.text, 15, Ui.INK2, 1.55f);
                row.addView(body, new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f));
                return row;
            }
            case MarkdownParser.TYPE_CODE: {
                TextView code = Ui.text(c, b.text == null ? "" : b.text, 13, Ui.INK2, Ui.MONO);
                code.setLineSpacing(Ui.dp(c, 3), 1.15f);
                code.setBackground(Ui.roundStroke(c, Ui.OAT, 12, Ui.LINE_SOFT, 1));
                code.setPadding(Ui.dp(c, 14), Ui.dp(c, 12), Ui.dp(c, 14), Ui.dp(c, 12));
                code.setTextIsSelectable(true);
                return code;
            }
            case MarkdownParser.TYPE_QUOTE: {
                LinearLayout row = Ui.row(c);
                View bar = new View(c);
                bar.setBackground(Ui.round(c, Ui.GOLD, Ui.dp(c, 2)));
                LinearLayout.LayoutParams blp = new LinearLayout.LayoutParams(Ui.dp(c, 3),
                        LinearLayout.LayoutParams.MATCH_PARENT);
                blp.rightMargin = Ui.dp(c, 12);
                row.addView(bar, blp);
                TextView quote = inlineText(c, b.text, 14, Ui.INK3, 1.55f);
                quote.setTypeface(Ui.SANS, Typeface.ITALIC);
                row.addView(quote, new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f));
                return row;
            }
            default: {
                if (b.text == null || b.text.trim().isEmpty()) {
                    return null;
                }
                return inlineText(c, b.text, 15, Ui.INK2, 1.65f);
            }
        }
    }

    private static View heading(Context c, String text, float size, int topPad) {
        TextView tv = inlineText(c, text, size, Ui.INK, 1.35f);
        tv.setTypeface(Ui.BOLD);
        return tv;
    }

    /** 构建带行内样式（粗体/行内代码/链接）的 TextView。 */
    private static TextView inlineText(final Context c, String text, float sizeSp, int color, float lineMult) {
        SpannableStringBuilder sb = new SpannableStringBuilder();
        String src = text == null ? "" : text;
        List<MarkdownParser.Span> spans = MarkdownParser.inline(src);
        int cursor = 0;
        for (int i = 0; i < spans.size(); i++) {
            MarkdownParser.Span sp = spans.get(i);
            if (sp.start < cursor || sp.end > src.length() || sp.start >= sp.end) {
                continue;
            }
            // 跳过原始文本中的标记符（** / ` / [ … ](url)），只保留标记内部的内容
            int openLen = sp.kind == MarkdownParser.SPAN_BOLD ? 2 : 1;
            int plainEnd = sp.start - openLen;
            if (plainEnd >= cursor) {
                if (plainEnd > cursor) {
                    sb.append(src.substring(cursor, plainEnd));
                }
            } else if (sp.start > cursor) {
                sb.append(src.substring(cursor, sp.start));
            }
            int s = sb.length();
            String chunk = src.substring(sp.start, sp.end);
            sb.append(chunk);
            int e = sb.length();
            if (sp.kind == MarkdownParser.SPAN_BOLD) {
                sb.setSpan(new StyleSpan(Typeface.BOLD), s, e, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
            } else if (sp.kind == MarkdownParser.SPAN_CODE) {
                sb.setSpan(new TypefaceSpan("monospace"), s, e, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
                sb.setSpan(new BackgroundColorSpan(Ui.alpha(Ui.GOLD_SOFT, 1f)), s, e, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
            } else if (sp.kind == MarkdownParser.SPAN_LINK) {
                final String url = sp.url == null ? "" : sp.url;
                sb.setSpan(new ClickableSpan() {
                    @Override
                    public void onClick(View widget) {
                        Links.open(c, url);
                    }

                    @Override
                    public void updateDrawState(TextPaint ds) {
                        ds.setColor(Ui.FOREST2);
                        ds.setUnderlineText(true);
                        ds.setTypeface(Ui.MEDIUM);
                    }
                }, s, e, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
            }
            if (sp.kind == MarkdownParser.SPAN_LINK) {
                int rp = src.indexOf(')', sp.end + 1);
                cursor = rp > sp.end ? rp + 1 : sp.end;
            } else {
                cursor = Math.min(src.length(), sp.end + openLen);
            }
        }
        if (cursor < src.length()) {
            sb.append(src.substring(cursor));
        }

        TextView tv = new TextView(c);
        tv.setText(sb);
        tv.setTextSize(TypedValue.COMPLEX_UNIT_SP, sizeSp);
        tv.setTextColor(color);
        tv.setTypeface(Ui.SANS);
        tv.setLineSpacing(0, lineMult);
        tv.setIncludeFontPadding(false);
        if (sb.getSpans(0, sb.length(), ClickableSpan.class).length > 0) {
            tv.setMovementMethod(LinkMovementMethod.getInstance());
            tv.setHighlightColor(0x00000000);
        }
        return tv;
    }
}
