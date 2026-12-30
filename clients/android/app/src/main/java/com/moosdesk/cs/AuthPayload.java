package com.moosdesk.cs;

import org.json.JSONArray;
import org.json.JSONObject;

/** 登录/切换工作区响应（/api/auth/login、/api/auth/switch-tenant）的轻量模型。 */
public final class AuthPayload {
    public String userName = "";
    public String userEmail = "";
    public String currentTenantId = "";
    public String currentTenantName = "";
    public String memberRole = "";
    public JSONArray tenants = new JSONArray();

    public static AuthPayload from(JSONObject json) {
        AuthPayload p = new AuthPayload();
        if (json == null) {
            return p;
        }
        JSONObject user = J.obj(json, "user");
        if (user != null) {
            p.userName = J.str(user, "name");
            p.userEmail = J.str(user, "email");
        }
        JSONObject tenant = J.obj(json, "tenant");
        if (tenant != null) {
            p.currentTenantId = J.str(tenant, "id");
            p.currentTenantName = J.str(tenant, "name");
        }
        JSONObject member = J.obj(json, "member");
        if (member != null) {
            p.memberRole = J.str(member, "role");
        }
        JSONArray ts = J.arr(json, "tenants");
        if (ts != null) {
            p.tenants = ts;
        }
        return p;
    }
}
