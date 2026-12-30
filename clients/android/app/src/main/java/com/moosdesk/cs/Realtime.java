package com.moosdesk.cs;

import android.os.Handler;
import android.os.Looper;

import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;

/**
 * 原生 SSE 实时通道（GET /api/events，Cookie 会话）：消息与会话变更即时推到界面。
 * 断线后自动重连；会话失效（401）时静默等待，由 Api 侧统一处理跳转登录。
 */
public final class Realtime {
    private Realtime() {
    }

    public interface Listener {
        void onEvent(String event, JSONObject data);

        void onStatus(boolean connected);
    }

    private static final Handler MAIN = new Handler(Looper.getMainLooper());
    private static volatile boolean running;
    private static volatile Listener listener;
    private static volatile HttpURLConnection conn;
    private static Thread thread;

    public static void start(Listener l) {
        listener = l;
        stopThread();
        running = true;
        thread = new Thread(new Runnable() {
            @Override
            public void run() {
                loop();
            }
        }, "moss-sse");
        thread.setDaemon(true);
        thread.start();
    }

    public static void stop() {
        running = false;
        listener = null;
        HttpURLConnection c = conn;
        if (c != null) {
            try {
                c.disconnect();
            } catch (Exception ignored) {
            }
        }
    }

    private static void stopThread() {
        running = false;
        HttpURLConnection c = conn;
        if (c != null) {
            try {
                c.disconnect();
            } catch (Exception ignored) {
            }
        }
        Thread t = thread;
        if (t != null && t != Thread.currentThread()) {
            try {
                t.join(300);
            } catch (InterruptedException ignored) {
            }
        }
        thread = null;
    }

    public static boolean isRunning() {
        return running;
    }

    private static void sleep(long ms) {
        try {
            Thread.sleep(ms);
        } catch (InterruptedException ignored) {
        }
    }

    private static void notifyStatus(final boolean connected) {
        MAIN.post(new Runnable() {
            @Override
            public void run() {
                Listener l = listener;
                if (l != null) {
                    l.onStatus(connected);
                }
            }
        });
    }

    private static void loop() {
        while (running) {
            HttpURLConnection c = null;
            try {
                final String base = Api.server();
                String cookie = Api.cookieHeader();
                if (base.isEmpty() || cookie.isEmpty()) {
                    sleep(1500);
                    continue;
                }
                c = (HttpURLConnection) new URL(Format.absoluteUrl(base, "/api/events")).openConnection();
                conn = c;
                c.setRequestMethod("GET");
                c.setConnectTimeout(10000);
                c.setReadTimeout(0);
                c.setUseCaches(false);
                c.setRequestProperty("Accept", "text/event-stream");
                c.setRequestProperty("Cache-Control", "no-cache");
                c.setRequestProperty("Cookie", cookie);
                c.setRequestProperty("User-Agent", "MossDesk-Android/" + MainActivity.VERSION_NAME);
                int status = c.getResponseCode();
                if (status != 200) {
                    c.disconnect();
                    if (running) {
                        notifyStatus(false);
                        sleep(3000);
                    }
                    continue;
                }
                notifyStatus(true);
                BufferedReader br = new BufferedReader(new InputStreamReader(c.getInputStream(), "UTF-8"));
                SseParser parser = new SseParser();
                String line;
                while (running && (line = br.readLine()) != null) {
                    SseParser.Event ev = parser.feed(line);
                    if (ev != null) {
                        dispatch(ev);
                    }
                }
                if (running) {
                    notifyStatus(false);
                }
            } catch (Exception e) {
                if (running) {
                    notifyStatus(false);
                    sleep(2000);
                }
            } finally {
                if (c != null) {
                    try {
                        c.disconnect();
                    } catch (Exception ignored) {
                    }
                }
                conn = null;
            }
        }
    }

    private static void dispatch(final SseParser.Event ev) {
        if (ev.name == null || "ping".equals(ev.name) || "connected".equals(ev.name)) {
            return;
        }
        final String eventName = ev.name;
        JSONObject data = null;
        if (ev.data != null && !ev.data.trim().isEmpty()) {
            try {
                data = new JSONObject(ev.data);
            } catch (Exception ignored) {
            }
        }
        final JSONObject payload = data == null ? new JSONObject() : data;
        MAIN.post(new Runnable() {
            @Override
            public void run() {
                Listener l = listener;
                if (l != null) {
                    l.onEvent(eventName, payload);
                }
            }
        });
    }
}
