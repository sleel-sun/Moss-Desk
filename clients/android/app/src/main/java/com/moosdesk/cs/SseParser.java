package com.moosdesk.cs;

/**
 * 服务端 /api/events 的 SSE 行解析器（纯 Java，无 Android 依赖，可跑 JVM 单测）。
 *
 * 规则（WHATWG SSE 子集）：
 *  - 以 ':' 开头的是注释行（服务端 `: connected` / `: ping`），忽略；
 *  - `event:` 指定事件名（缺省为 "message"），`data:` 追加数据（多行以 \\n 连接），`id:` 记录事件 id；
 *  - 空行触发一次事件分发；没有 data 的空行只重置事件名。
 */
public final class SseParser {
    public static final String DEFAULT_EVENT = "message";

    public static final class Event {
        public final String name;
        public final String data;
        public final String id;

        public Event(String name, String data, String id) {
            this.name = name == null || name.isEmpty() ? DEFAULT_EVENT : name;
            this.data = data == null ? "" : data;
            this.id = id == null ? "" : id;
        }
    }

    private String name = "";
    private String id = "";
    private StringBuilder data = new StringBuilder();

    /** 喂入一行（不含换行符）。遇到空行且缓冲区有 data 时返回事件，否则返回 null。 */
    public Event feed(String line) {
        if (line == null) {
            return dispatch();
        }
        if (line.isEmpty()) {
            return dispatch();
        }
        if (line.charAt(0) == ':') {
            return null;
        }
        int colon = line.indexOf(':');
        String field;
        String value;
        if (colon < 0) {
            field = line;
            value = "";
        } else {
            field = line.substring(0, colon);
            value = line.substring(colon + 1);
            if (!value.isEmpty() && value.charAt(0) == ' ') {
                value = value.substring(1);
            }
        }
        if ("event".equals(field)) {
            name = value;
        } else if ("data".equals(field)) {
            if (data.length() > 0) {
                data.append('\n');
            }
            data.append(value);
        } else if ("id".equals(field)) {
            id = value;
        }
        // retry / 未知字段忽略
        return null;
    }

    private Event dispatch() {
        Event ev = null;
        if (data.length() > 0) {
            ev = new Event(name, data.toString(), id);
        }
        name = "";
        id = "";
        data = new StringBuilder();
        return ev;
    }

    public void reset() {
        name = "";
        id = "";
        data = new StringBuilder();
    }
}
