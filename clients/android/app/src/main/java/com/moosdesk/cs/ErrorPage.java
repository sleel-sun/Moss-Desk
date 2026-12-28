package com.moosdesk.cs;

/**
 * 加载失败时的离线错误页（浅色 Moss 风格），提供「重新加载」与「修改服务器地址」。
 * 通过 MossNative 桥调用原生能力，桥不可用时回退到 location.reload()。
 */
public final class ErrorPage {
    private ErrorPage() {
    }

    public static String escape(String s) {
        if (s == null) {
            return "";
        }
        StringBuilder b = new StringBuilder(s.length() + 16);
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            switch (c) {
                case '&':
                    b.append("&amp;");
                    break;
                case '<':
                    b.append("&lt;");
                    break;
                case '>':
                    b.append("&gt;");
                    break;
                case '"':
                    b.append("&quot;");
                    break;
                case '\'':
                    b.append("&#39;");
                    break;
                default:
                    b.append(c);
            }
        }
        return b.toString();
    }

    public static String html(String title, String detail, String url) {
        return "<!DOCTYPE html><html lang=\"zh-CN\"><head><meta charset=\"utf-8\">"
                + "<meta name=\"viewport\" content=\"width=device-width,initial-scale=1,viewport-fit=cover\">"
                + "<title>" + escape(title) + "</title><style>"
                + ":root{color-scheme:light}"
                + "*{box-sizing:border-box;-webkit-tap-highlight-color:transparent}"
                + "html,body{margin:0;height:100%}"
                + "body{background:#f6f4ef;color:#1b2a24;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,'PingFang SC','Noto Sans SC','Microsoft YaHei',sans-serif;"
                + "display:flex;align-items:center;justify-content:center;padding:28px 20px}"
                + ".card{width:100%;max-width:380px;background:#fff;border:1px solid #e4e0d6;border-radius:22px;padding:28px 24px 22px;"
                + "box-shadow:0 10px 30px rgba(27,42,36,.06)}"
                + ".logo{width:56px;height:56px;border-radius:16px;background:#2f5d43;display:flex;align-items:center;justify-content:center;margin-bottom:18px}"
                + "h1{font-size:20px;line-height:1.35;margin:0 0 8px;letter-spacing:.2px}"
                + "p{margin:0 0 10px;font-size:14px;line-height:1.65;color:#4c5a53;word-break:break-word}"
                + ".url{margin:14px 0 18px;padding:10px 12px;border-radius:12px;background:#f6f4ef;border:1px solid #e9e5da;"
                + "font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:12px;color:#5b6a62;word-break:break-all}"
                + ".detail{font-size:13px;color:#7a8780;margin:0 0 6px;word-break:break-word}"
                + ".actions{display:flex;flex-direction:column;gap:10px;margin-top:6px}"
                + "button{appearance:none;border:0;border-radius:14px;height:48px;font-size:15px;font-weight:600;letter-spacing:.3px;cursor:pointer;font-family:inherit}"
                + ".primary{background:#2f5d43;color:#fff}"
                + ".primary:active{background:#254c37}"
                + ".ghost{background:#fff;color:#2f5d43;border:1px solid #c9d6cc}"
                + ".ghost:active{background:#f1f6f2}"
                + ".foot{margin:16px 0 0;font-size:12px;color:#8a958f;text-align:center}"
                + "</style></head><body><main class=\"card\">"
                + "<div class=\"logo\"><svg width=\"30\" height=\"30\" viewBox=\"0 0 24 24\" fill=\"none\" aria-hidden=\"true\">"
                + "<path d=\"M4 4h16a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H9l-5 4v-4H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z\" fill=\"#f7f4ec\"/>"
                + "<path d=\"M8.2 13.4c3.6-4.6 7.2-5.4 8.6-5.2c.2 1.6-.4 5.4-4.6 7.2c-1.4.6-3 .5-4-0.2l-1.6 1.3l0.8-2.2c-0.2-0.3-0.11-0.6 0.8-0.9z\" fill=\"#2f5d43\"/>"
                + "<circle cx=\"18.2\" cy=\"5.8\" r=\"2.4\" fill=\"#e86745\"/></svg></div>"
                + "<h1>" + escape(title) + "</h1>"
                + (detail == null || detail.isEmpty() ? "" : "<p class=\"detail\">" + escape(detail) + "</p>")
                + "<p>请检查网络连接，或确认服务器地址是否正确、服务是否已启动。</p>"
                + (url == null || url.isEmpty() ? "" : "<div class=\"url\">" + escape(url) + "</div>")
                + "<div class=\"actions\">"
                + "<button class=\"primary\" id=\"retry\" type=\"button\">重新加载</button>"
                + "<button class=\"ghost\" id=\"settings\" type=\"button\">修改服务器地址</button>"
                + "</div>"
                + "<p class=\"foot\">Moss Desk 客服 · Android 客户端</p>"
                + "</main><script>"
                + "function r(){try{if(window.MossNative){window.MossNative.retry();}else{location.reload();}}catch(e){location.reload();}}"
                + "function s(){try{if(window.MossNative){window.MossNative.openSettings();}}catch(e){}}"
                + "document.getElementById('retry').addEventListener('click',r);"
                + "document.getElementById('settings').addEventListener('click',s);"
                + "</script></body></html>";
    }
}
