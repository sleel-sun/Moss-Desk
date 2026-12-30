package com.moosdesk.cs;

import java.util.ArrayList;
import java.util.List;

/**
 * 轻量 Markdown 解析器（纯 Java，可 JVM 单测），供原生知识库阅读页渲染。
 *
 * 支持：标题 # ~ ###、无序列表（- / *）、有序列表（1.）、代码块（```）、引用（>）、
 * 段落与换行；行内支持 **粗体**、`行内代码`、[链接](https://...)。
 * 不引入 WebView —— 渲染由 MarkdownView 用 TextView + Spannable 完成。
 */
public final class MarkdownParser {
    public static final int TYPE_PARAGRAPH = 0;
    public static final int TYPE_H1 = 1;
    public static final int TYPE_H2 = 2;
    public static final int TYPE_H3 = 3;
    public static final int TYPE_UL = 4;
    public static final int TYPE_OL = 5;
    public static final int TYPE_CODE = 6;
    public static final int TYPE_QUOTE = 7;

    public static final int SPAN_BOLD = 0;
    public static final int SPAN_CODE = 1;
    public static final int SPAN_LINK = 2;

    public static final class Block {
        public final int type;
        public final String text;
        /** 有序列表项的序号（其余类型为 0）。 */
        public final int order;

        Block(int type, String text, int order) {
            this.type = type;
            this.text = text == null ? "" : text;
            this.order = order;
        }
    }

    public static final class Span {
        public final int kind;
        public final int start;
        public final int end;
        public final String url;

        Span(int kind, int start, int end, String url) {
            this.kind = kind;
            this.start = start;
            this.end = end;
            this.url = url == null ? "" : url;
        }
    }

    private MarkdownParser() {
    }

    public static List<Block> parse(String md) {
        List<Block> out = new ArrayList<>();
        if (md == null || md.isEmpty()) {
            return out;
        }
        String[] lines = md.replace("\r\n", "\n").replace('\r', '\n').split("\n", -1);
        StringBuilder para = new StringBuilder();
        StringBuilder code = null;
        StringBuilder quote = null;

        for (int i = 0; i < lines.length; i++) {
            String line = lines[i];
            String trimmed = line.trim();

            if (code != null) {
                if (trimmed.startsWith("```")) {
                    out.add(new Block(TYPE_CODE, code.toString(), 0));
                    code = null;
                } else {
                    if (code.length() > 0) {
                        code.append('\n');
                    }
                    code.append(line);
                }
                continue;
            }
            if (trimmed.startsWith("```")) {
                flushPara(out, para);
                flushQuote(out, quote);
                quote = null;
                code = new StringBuilder();
                continue;
            }
            if (trimmed.isEmpty()) {
                flushPara(out, para);
                flushQuote(out, quote);
                quote = null;
                continue;
            }
            if (trimmed.startsWith(">")) {
                flushPara(out, para);
                String q = trimmed.substring(1);
                if (q.startsWith(" ")) {
                    q = q.substring(1);
                }
                if (quote == null) {
                    quote = new StringBuilder(q);
                } else {
                    quote.append('\n').append(q);
                }
                continue;
            }
            flushQuote(out, quote);
            quote = null;

            if (trimmed.startsWith("### ")) {
                flushPara(out, para);
                out.add(new Block(TYPE_H3, trimmed.substring(4).trim(), 0));
                continue;
            }
            if (trimmed.startsWith("## ")) {
                flushPara(out, para);
                out.add(new Block(TYPE_H2, trimmed.substring(3).trim(), 0));
                continue;
            }
            if (trimmed.startsWith("# ")) {
                flushPara(out, para);
                out.add(new Block(TYPE_H1, trimmed.substring(2).trim(), 0));
                continue;
            }
            if (trimmed.startsWith("- ") || trimmed.startsWith("* ") || trimmed.startsWith("+ ")) {
                flushPara(out, para);
                out.add(new Block(TYPE_UL, trimmed.substring(2).trim(), 0));
                continue;
            }
            int ordered = orderedPrefix(trimmed);
            if (ordered > 0) {
                flushPara(out, para);
                int dot = trimmed.indexOf('.');
                out.add(new Block(TYPE_OL, trimmed.substring(dot + 1).trim(), ordered));
                continue;
            }
            if (para.length() > 0) {
                para.append('\n');
            }
            para.append(trimmed);
        }
        if (code != null) {
            out.add(new Block(TYPE_CODE, code.toString(), 0));
        }
        flushPara(out, para);
        flushQuote(out, quote);
        return out;
    }

    private static void flushPara(List<Block> out, StringBuilder para) {
        if (para.length() > 0) {
            out.add(new Block(TYPE_PARAGRAPH, para.toString(), 0));
            para.setLength(0);
        }
    }

    private static void flushQuote(List<Block> out, StringBuilder quote) {
        if (quote != null && quote.length() > 0) {
            out.add(new Block(TYPE_QUOTE, quote.toString(), 0));
            quote.setLength(0);
        }
    }

    /** "12. xxx" → 12；否则 0。仅接受 1–3 位数字。 */
    private static int orderedPrefix(String trimmed) {
        int dot = trimmed.indexOf('.');
        if (dot <= 0 || dot > 3 || dot + 1 >= trimmed.length() || trimmed.charAt(dot + 1) != ' ') {
            return 0;
        }
        int n = 0;
        for (int i = 0; i < dot; i++) {
            char c = trimmed.charAt(i);
            if (c < '0' || c > '9') {
                return 0;
            }
            n = n * 10 + (c - '0');
        }
        return n <= 0 ? 0 : n;
    }

    /**
     * 解析行内标记：**粗体**、`代码`、[文本](url)。返回按 start 升序、互不重叠的 span 列表；
     * 未闭合的标记按字面量处理。
     */
    public static List<Span> inline(String text) {
        List<Span> out = new ArrayList<>();
        if (text == null || text.isEmpty()) {
            return out;
        }
        int i = 0;
        int n = text.length();
        int literal = 0;
        while (i < n) {
            char c = text.charAt(i);
            if (c == '`') {
                int close = text.indexOf('`', i + 1);
                if (close > i + 1) {
                    out.add(new Span(SPAN_CODE, i + 1, close, ""));
                    i = close + 1;
                    literal = i;
                    continue;
                }
            } else if (c == '*' && i + 1 < n && text.charAt(i + 1) == '*') {
                int close = text.indexOf("**", i + 2);
                if (close > i + 2) {
                    out.add(new Span(SPAN_BOLD, i + 2, close, ""));
                    i = close + 2;
                    literal = i;
                    continue;
                }
            } else if (c == '[') {
                int rb = text.indexOf(']', i + 1);
                if (rb > i + 1 && rb + 1 < n && text.charAt(rb + 1) == '(') {
                    int rp = text.indexOf(')', rb + 2);
                    if (rp > rb + 2) {
                        String url = text.substring(rb + 2, rp).trim();
                        if (!url.isEmpty()) {
                            out.add(new Span(SPAN_LINK, i + 1, rb, url));
                            i = rp + 1;
                            literal = i;
                            continue;
                        }
                    }
                }
            }
            i++;
        }
        // literal 仅用于可读性（保留给后续扩展），避免未使用告警
        if (literal < 0) {
            out.clear();
        }
        return out;
    }
}
