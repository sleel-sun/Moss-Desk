package com.moosdesk.cs;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.CopyOnWriteArrayList;

/**
 * 本地数据仓库：包住 /api/bootstrap 返回的 JSON，提供类型化读取、局部更新与变更通知。
 * 所有写操作都在主线程执行；后台线程只通过 Api 回调回到主线程后调用这里。
 */
public final class AppState {
    private AppState() {
    }

    private static JSONObject boot;
    private static final CopyOnWriteArrayList<Runnable> LISTENERS = new CopyOnWriteArrayList<>();

    public static void set(JSONObject b) {
        boot = b == null ? new JSONObject() : b;
        notifyChanged();
    }

    public static JSONObject boot() {
        return boot == null ? new JSONObject() : boot;
    }

    public static boolean hasBoot() {
        return boot != null && boot.length() > 0;
    }

    public static void clear() {
        boot = null;
        notifyChanged();
    }

    public static void addListener(Runnable r) {
        if (r != null && !LISTENERS.contains(r)) {
            LISTENERS.add(r);
        }
    }

    public static void removeListener(Runnable r) {
        LISTENERS.remove(r);
    }

    public static void notifyChanged() {
        List<Runnable> copy = new ArrayList<>(LISTENERS);
        for (Runnable r : copy) {
            try {
                r.run();
            } catch (Exception ignored) {
            }
        }
    }

    public static void touch() {
        notifyChanged();
    }

    // ------------------------------------------------------------ 基础读取
    public static JSONObject obj(String key) {
        return J.obj(boot(), key);
    }

    public static JSONArray arr(String key) {
        return J.arr(boot(), key);
    }

    public static JSONArray mutableArr(String key) {
        JSONObject b = boot();
        JSONArray a = b.optJSONArray(key);
        if (a == null) {
            a = new JSONArray();
            try {
                b.put(key, a);
            } catch (Exception ignored) {
            }
        }
        return a;
    }

    public static JSONArray conversations() {
        return arr("conversations");
    }

    public static JSONArray contacts() {
        return arr("contacts");
    }

    public static JSONArray articles() {
        return arr("articles");
    }

    public static JSONArray automations() {
        return arr("automations");
    }

    public static JSONArray canned() {
        return arr("canned");
    }

    public static JSONArray websites() {
        return arr("websites");
    }

    public static JSONArray templates() {
        return arr("automationTemplates");
    }

    public static JSONArray team() {
        return arr("team");
    }

    public static JSONArray tenants() {
        JSONObject auth = obj("auth");
        JSONArray t = auth.optJSONArray("tenants");
        if (t != null && t.length() > 0) {
            return t;
        }
        return arr("tenants");
    }

    public static JSONObject workspace() {
        JSONObject w = obj("workspace");
        if (w.length() > 0) {
            return w;
        }
        return J.obj(obj("auth"), "tenant");
    }

    public static JSONObject settings() {
        return obj("settings");
    }

    public static boolean emailConfigured() {
        JSONObject email = J.obj(settings(), "email");
        return J.bool(email, "configured", false);
    }

    public static JSONObject currentUser() {
        JSONObject u = obj("currentUser");
        if (u.length() > 0) {
            return u;
        }
        return J.obj(obj("auth"), "member");
    }

    public static String memberId() {
        return J.str(currentUser(), "id");
    }

    public static String workspaceName() {
        return J.str(workspace(), "name");
    }

    public static String workspacePlan() {
        return J.str(workspace(), "plan");
    }

    public static boolean isDemoTenant() {
        return J.bool(boot(), "isDemoTenant", false);
    }

    public static JSONObject find(JSONArray list, String id) {
        if (list == null || id == null || id.isEmpty()) {
            return null;
        }
        for (int i = 0; i < list.length(); i++) {
            JSONObject o = list.optJSONObject(i);
            if (o != null && id.equals(J.str(o, "id"))) {
                return o;
            }
        }
        return null;
    }

    public static JSONObject conversation(String id) {
        return find(conversations(), id);
    }

    public static JSONObject contact(String id) {
        return find(contacts(), id);
    }

    public static JSONObject article(String id) {
        return find(articles(), id);
    }

    public static JSONObject automation(String id) {
        return find(automations(), id);
    }

    public static JSONObject memberById(String id) {
        if (id == null || id.isEmpty()) {
            return null;
        }
        JSONObject m = find(team(), id);
        if (m != null) {
            return m;
        }
        JSONObject me = currentUser();
        if (id.equals(J.str(me, "id"))) {
            return me;
        }
        return null;
    }

    public static String memberName(String id) {
        JSONObject m = memberById(id);
        return m == null ? "" : J.str(m, "name");
    }

    public static JSONArray conversationsOfContact(String contactId) {
        JSONArray out = new JSONArray();
        JSONArray all = conversations();
        for (int i = 0; i < all.length(); i++) {
            JSONObject c = all.optJSONObject(i);
            if (c != null && contactId.equals(J.str(c, "contact_id"))) {
                out.put(c);
            }
        }
        return out;
    }

    // ------------------------------------------------------------ 写操作
    private static void upsert(String key, JSONObject item, boolean insertTop) {
        if (item == null) {
            return;
        }
        String id = J.str(item, "id");
        if (id.isEmpty()) {
            return;
        }
        JSONArray list = mutableArr(key);
        for (int i = 0; i < list.length(); i++) {
            JSONObject o = list.optJSONObject(i);
            if (o != null && id.equals(J.str(o, "id"))) {
                try {
                    list.put(i, item);
                } catch (Exception ignored) {
                }
                notifyChanged();
                return;
            }
        }
        JSONArray next = new JSONArray();
        if (insertTop) {
            next.put(item);
        }
        for (int i = 0; i < list.length(); i++) {
            next.put(list.opt(i));
        }
        if (!insertTop) {
            next.put(item);
        }
        try {
            boot().put(key, next);
        } catch (Exception ignored) {
        }
        notifyChanged();
    }

    public static void upsertConversation(JSONObject conv) {
        upsert("conversations", conv, true);
    }

    public static void upsertContact(JSONObject contact) {
        upsert("contacts", contact, true);
    }

    public static void upsertArticle(JSONObject article) {
        upsert("articles", article, true);
    }

    public static void upsertAutomation(JSONObject automation) {
        upsert("automations", automation, false);
    }

    public static void removeArticle(String id) {
        removeById("articles", id);
    }

    public static void removeById(String key, String id) {
        JSONArray list = mutableArr(key);
        JSONArray next = new JSONArray();
        for (int i = 0; i < list.length(); i++) {
            JSONObject o = list.optJSONObject(i);
            if (o != null && id.equals(J.str(o, "id"))) {
                continue;
            }
            next.put(list.opt(i));
        }
        try {
            boot().put(key, next);
        } catch (Exception ignored) {
        }
        notifyChanged();
    }

    public static void setCanned(JSONArray canned) {
        try {
            boot().put("canned", canned == null ? new JSONArray() : canned);
        } catch (Exception ignored) {
        }
        notifyChanged();
    }

    public static void patchCurrentUser(String name, String email) {
        JSONObject me = currentUser();
        try {
            if (name != null) {
                me.put("name", name);
            }
            if (email != null) {
                me.put("email", email);
            }
            if (boot() != null) {
                boot().put("currentUser", me);
                JSONObject auth = J.obj(boot(), "auth");
                if (auth.length() > 0) {
                    auth.put("member", me);
                    JSONObject user = J.obj(auth, "user");
                    if (user.length() > 0) {
                        if (email != null) {
                            user.put("email", email);
                        }
                        auth.put("user", user);
                    }
                    boot().put("auth", auth);
                }
                JSONArray team = mutableArr("team");
                for (int i = 0; i < team.length(); i++) {
                    JSONObject m = team.optJSONObject(i);
                    if (m != null && J.str(m, "id").equals(J.str(me, "id"))) {
                        if (name != null) {
                            m.put("name", name);
                        }
                        if (email != null) {
                            m.put("email", email);
                        }
                    }
                }
            }
        } catch (Exception ignored) {
        }
        notifyChanged();
    }

    // ------------------------------------------------------------ 消息
    public static JSONArray messages(JSONObject conv) {
        return J.arr(conv, "messages");
    }

    /** 最后一条消息（对象形态；服务端 lastMessage 为消息对象）。 */
    public static JSONObject lastMessage(JSONObject conv) {
        if (conv == null) {
            return new JSONObject();
        }
        Object raw = conv.opt("lastMessage");
        if (raw instanceof JSONObject) {
            return (JSONObject) raw;
        }
        JSONArray msgs = J.arr(conv, "messages");
        if (msgs.length() > 0) {
            JSONObject m = msgs.optJSONObject(msgs.length() - 1);
            if (m != null) {
                return m;
            }
        }
        if (raw instanceof String) {
            return J.map("body", raw, "author_type", "visitor", "created_at", J.str(conv, "last_message_at"));
        }
        return new JSONObject();
    }

    /** 追加一条消息（按 id 去重），并同步 lastMessage / last_message_at / messageCount。返回是否新增。 */
    public static boolean appendMessage(String convId, JSONObject message) {
        JSONObject conv = conversation(convId);
        if (conv == null || message == null) {
            return false;
        }
        String mid = J.str(message, "id");
        JSONArray msgs = conv.optJSONArray("messages");
        if (msgs == null) {
            msgs = new JSONArray();
            try {
                conv.put("messages", msgs);
            } catch (Exception ignored) {
            }
        }
        if (!mid.isEmpty()) {
            for (int i = 0; i < msgs.length(); i++) {
                JSONObject m = msgs.optJSONObject(i);
                if (m != null && mid.equals(J.str(m, "id"))) {
                    return false;
                }
            }
        }
        msgs.put(message);
        try {
            conv.put("lastMessage", message);
            conv.put("last_message_at", J.str(message, "created_at"));
            conv.put("messageCount", msgs.length());
        } catch (Exception ignored) {
        }
        notifyChanged();
        return true;
    }

    /** 实时事件：conversation.updated 携带完整会话（可能不含 messages），合并时保留本地消息列表。 */
    public static void mergeConversation(JSONObject incoming) {
        if (incoming == null) {
            return;
        }
        String id = J.str(incoming, "id");
        if (id.isEmpty()) {
            return;
        }
        JSONObject existing = conversation(id);
        if (existing != null && !incoming.has("messages")) {
            JSONArray msgs = existing.optJSONArray("messages");
            try {
                if (msgs != null) {
                    incoming.put("messages", msgs);
                }
                // 保留已有的 contact 详情（若事件里没有）
                if (!incoming.has("contact") && existing.has("contact")) {
                    incoming.put("contact", existing.opt("contact"));
                }
            } catch (Exception ignored) {
            }
        }
        upsertConversation(incoming);
    }

    /** 实时事件（SSE message / conversation.updated）落到本地状态并通知界面。 */
    public static void applyRealtimeEvent(String event, JSONObject data) {
        if (data == null) {
            return;
        }
        JSONObject conv = J.obj(data, "conversation");
        String cid = J.str(data, "conversationId");
        if (cid.isEmpty() && conv != null) {
            cid = J.str(conv, "id");
        }
        if ("message".equals(event)) {
            if (conv != null && !cid.isEmpty()) {
                if (J.str(conv, "id").isEmpty()) {
                    try {
                        conv.put("id", cid);
                    } catch (Exception ignored) {
                    }
                }
                mergeConversation(conv);
            }
            JSONObject msg = J.obj(data, "message");
            if (msg != null && !cid.isEmpty()) {
                appendMessage(cid, msg);
            }
            notifyChanged();
        } else if ("conversation.updated".equals(event)) {
            if (conv != null) {
                if (!cid.isEmpty() && J.str(conv, "id").isEmpty()) {
                    try {
                        conv.put("id", cid);
                    } catch (Exception ignored) {
                    }
                }
                mergeConversation(conv);
            }
        }
    }

    /** 拉取 /api/conversations 后整体替换列表（保留本地已加载的消息与联系人详情）。 */
    public static void replaceConversations(JSONArray incoming) {
        if (incoming == null) {
            return;
        }
        JSONArray next = new JSONArray();
        for (int i = 0; i < incoming.length(); i++) {
            JSONObject c = incoming.optJSONObject(i);
            if (c == null) {
                continue;
            }
            JSONObject old = conversation(J.str(c, "id"));
            if (old != null) {
                try {
                    if (!c.has("messages") && old.optJSONArray("messages") != null) {
                        c.put("messages", old.optJSONArray("messages"));
                    }
                    if (!c.has("contact") && old.has("contact")) {
                        c.put("contact", old.opt("contact"));
                    }
                } catch (Exception ignored) {
                }
            }
            next.put(c);
        }
        try {
            boot().put("conversations", next);
        } catch (Exception ignored) {
        }
        notifyChanged();
    }

    public static void replaceContacts(JSONArray incoming) {
        if (incoming == null) {
            return;
        }
        try {
            boot().put("contacts", incoming);
        } catch (Exception ignored) {
        }
        notifyChanged();
    }

    public static int totalUnread() {
        int total = 0;
        JSONArray all = conversations();
        for (int i = 0; i < all.length(); i++) {
            JSONObject c = all.optJSONObject(i);
            if (c != null && !"resolved".equals(J.str(c, "status"))) {
                total += Math.max(0, J.integer(c, "unread", 0));
            }
        }
        return total;
    }

    public static int countByStatus(String status) {
        int n = 0;
        JSONArray all = conversations();
        for (int i = 0; i < all.length(); i++) {
            JSONObject c = all.optJSONObject(i);
            if (c != null && status.equals(J.str(c, "status"))) {
                n++;
            }
        }
        return n;
    }
}
