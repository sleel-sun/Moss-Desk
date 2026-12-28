# 移动客户端消息推送契约（MOSS PUSH v1）

适用范围：`server/`（自托管服务端）、`clients/android`（APK 壳）、`clients/ios`（IPA 壳）、`src/`（工作台 Web 桥接与设置页）。

## 1. 目标与边界

- 访客在工作台网站发出新消息/新会话时，已登录的 Android / iOS 客服客户端收到系统通知；点击通知直接打开对应会话。
- Android：客户端内置前台服务（foreground service，`specialUse`）+ 直连服务端 SSE（`/api/client/push/stream`）发本地通知；不依赖 FCM / Google 服务，自托管可用。
- iOS：APNs 远程通知（ES256 JWT，HTTP/2）；未签名 IPA 无 `aps-environment` 权限，拿不到 APNs device token，此时仅应用前台可见时由 Web 桥接发本地通知兜底；正式使用需用带 Push 权限的 Apple 签名重签，并在服务端配置 APNs 环境变量。
- 设置页「常规设置」提供设备列表、开关、移除、发送测试通知；服务端只存 token 哈希与 APNs token，不返回明文设备 token。
- 设备 token 是长期凭证，与登录会话独立；退出登录时客户端主动调用 `/api/client/push/unregister` 吊销。

## 2. 数据库（server/db.js `SCHEMA` / `ALL_TABLES`）

```sql
CREATE TABLE IF NOT EXISTS push_devices (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  device_key TEXT NOT NULL,
  platform TEXT NOT NULL,            -- 'android' | 'ios'
  device_name TEXT NOT NULL DEFAULT '',
  app_version TEXT NOT NULL DEFAULT '',
  token_hash TEXT NOT NULL,          -- sha256(hex) of opaque device token
  enabled INTEGER NOT NULL DEFAULT 1,
  apns_token TEXT NOT NULL DEFAULT '',
  apns_env TEXT NOT NULL DEFAULT 'sandbox',   -- 'sandbox' | 'production'
  last_seen_at TEXT,
  last_stream_at TEXT,
  last_error TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  revoked_at TEXT,
  UNIQUE (tenant_id, user_id, device_key)
);
CREATE TABLE IF NOT EXISTS push_events (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL,
  user_id TEXT,                      -- NULL = 租户内广播
  actor_user_id TEXT,                -- 触发者，不推给自己
  kind TEXT NOT NULL,                -- 'message.new' | 'conversation.new' | 'test'
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  conversation_id TEXT,
  message_id TEXT,
  data TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_push_events_tenant_seq ON push_events(tenant_id, seq);
```
- 表加入 `ALL_TABLES`；`resetTenantContent` 删除该租户 `push_events`、保留 `push_devices`。
- 每个租户保留 7 天（`MOSS_PUSH_RETENTION_DAYS` 可覆盖），单租户最多 500 条；写入时清理过期与超额旧事件。
- 每用户最多 20 台未吊销设备；超过返回 409 `{ code: 'TOO_MANY_DEVICES' }`。

## 3. 会话鉴权接口（Cookie，`requireAuth(ctx)`，与 401 `{error:'请先登录',code:'UNAUTHENTICATED'}` 约定一致）

1. `POST /api/client/push/devices`
   - 请求 `{ platform: 'android'|'ios', deviceKey, deviceName?, appVersion? }`；`deviceKey` 匹配 `^[A-Za-z0-9._-]{8,80}$`，`deviceName` ≤ 60，`appVersion` ≤ 30；校验失败 400 `{code:'VALIDATION_ERROR'}`。
   - 按 `(tenant_id,user_id,device_key)` upsert：更新平台/名称/版本、清 `revoked_at`、轮换 token（旧 token 立即失效）、`enabled` 恢复为 1；若不存在则新建（上限检查）。
   - 响应 200：`{ device, token, latestSeq, apnsConfigured }`；`token` 为随机 32 字节 base64url 明文，仅在此时返回一次。`latestSeq` = 该租户 `MAX(seq)`（初始订阅从此开始，不重放历史）。
2. `GET /api/client/push/status`
   - 响应 `{ devices, apnsConfigured, latestSeq, retentionDays, maxDevices }`；`devices` 为当前用户未吊销设备（created_at DESC），**不含** token_hash / apns_token。设备对象：`{ id, platform, deviceKey, deviceName, appVersion, enabled, apnsRegistered, apnsEnv, lastSeenAt, lastStreamAt, lastError, createdAt, updatedAt }`。
3. `PATCH /api/client/push/devices/:deviceKey`
   - 请求 `{ enabled?: boolean, deviceName?: string }`（至少一项）。404 `{code:'DEVICE_NOT_FOUND'}`（不存在/不属于当前用户/已吊销）。改 `enabled` 时同步 `updated_at`；`enabled=false` 关闭该设备所有打开的 SSE 流。响应 `{ device }`。
4. `DELETE /api/client/push/devices/:deviceKey`
   - 置 `revoked_at`、`enabled=0`，关闭流；响应 `{ ok: true }`。同 deviceKey 重新注册会复活并发新 token。
5. `POST /api/client/push/test`
   - 为当前用户创建 `kind:'test'` 事件：title `Moss Desk 推送测试`，body `如果你看到这条通知，说明消息推送已打通。`，`conversationId:null`；同时 `emitAdmin(tenantId, 'push.test', { event })`（给在线 Web 桥接做前台兜底）。响应 `{ ok:true, event, delivered:{ streams, apns } }`。

## 4. 设备 token 鉴权接口（`Authorization: Bearer <token>`，无 Cookie）

- 查找 `sha256(token)` 命中的未吊销设备，并校验用户仍在 `tenant_members` 中（非 disabled）；否则 401 `{code:'UNAUTHENTICATED'}`。
- 设备 `enabled=0` 时：`stream`、`pending` 返回 403 `{code:'PUSH_DISABLED'}`；`apns-token`、`unregister` 仍允许。
1. `GET /api/client/push/stream?since=<seq>`
   - SSE（`text/event-stream`，`Cache-Control: no-cache, no-transform`，`Connection: keep-alive`，`X-Accel-Buffering: no`）。鉴权失败/停用返回 JSON 错误（非 SSE）。
   - `since` 优先取 query；否则取 `Last-Event-ID` 请求头；都没有则视为当前最新 seq（不重放）。`since` 必须为 ≥0 整数，否则 400。
   - 先按事件过滤条件回放 `seq > since` 的最近最多 50 条（升序），再推实时事件；每条：`id: <seq>\nevent: push\ndata: <JSON>\n\n`。每 15s 发 `: ping\n\n`。
   - 事件 JSON：`{ seq, kind, title, body, conversationId, messageId, createdAt, data }`。
   - 更新 `last_stream_at`、`last_seen_at`；连接关闭清理。`last_error` 仅在 APNs 失败时写（可空）。
2. `GET /api/client/push/pending?since=<seq>&limit=20`
   - 同上过滤与保留期，返回 `{ events: [...], latestSeq }`；`limit` 默认 20、最大 50；`since` 缺省为 0。用于排查/备用。
3. `POST /api/client/push/apns-token`
   - 请求 `{ token, environment? }`；设备必须 `platform='ios'`（否则 400 `NOT_IOS`）；`token` 为 64–200 位十六进制（否则 400）；`environment` ∈ `production|sandbox`，默认 `sandbox` 且不得跨环境切换（若已有不同环境返回 400 `APNS_ENV_MISMATCH`，避免误配）。写入 `apns_token`（小写）、`apns_env`、`last_seen_at`；响应 `{ ok:true, apnsConfigured }`。
4. `POST /api/client/push/unregister`
   - 吊销当前设备（`revoked_at`、`enabled=0`），关闭流；响应 `{ ok:true }`。

### 事件可见性过滤
`tenant_id = ? AND (user_id IS NULL OR user_id = ?) AND (actor_user_id IS NULL OR actor_user_id != ?) AND created_at >= <retention cutoff>`。
广播事件（`user_id NULL`）投递给该租户所有未吊销且 enabled=1 的设备；测试事件只投递给当前用户设备。SSE/APNs 均遵守该过滤，actor 自己的设备不收到。

## 5. 访客消息触发（server/index.js `widgetMessagesResponse`）

- 位置：访客消息插入并 `emitAdmin`/`emitWidget` 之后、自动回复 AI 调用之前，调用一次 `createPushEvent`：
  - `kind`: `created ? 'conversation.new' : 'message.new'`
  - `title`: `created ? '新对话 · <访客名>' : '新消息 · <访客名>'`（`contact.name || '访客'`）
  - `body`: 文本折叠空白截断 140 字；无文本有附件时：全图片 `[图片]`，否则 `[附件] N 个文件`；文本 + 附件时追加 `（附 N 个附件）` 并整体截断 140。
  - `conversationId`、`messageId`、`data: { visitorName }`；`userId:null`；`actorUserId:null`。
- 创建后：写入 DB → 投递匹配的 SSE 流 → 对匹配的 iOS 设备（enabled、未吊销、`apns_token` 非空、租户/用户过滤匹配）异步发 APNs（不阻塞响应）。APNs 载荷：
  ```json
  { "aps": { "alert": { "title": "...", "body": "..." }, "sound": "default", "thread-id": "<conversationId|moss>" },
    "kind": "message.new", "seq": 12, "conversationId": "cv_...", "messageId": "msg_...", "url": "/?c=cv_..." }
  ```
  请求头：`:method POST`、`:path /3/device/<apns_token>`、`authorization: bearer <ES256 JWT>`、`apns-topic: <bundleId>`（默认 `com.moosdesk.cs`）、`apns-push-type: alert`、`apns-priority: 10`、`apns-expiration: <now+3600>`。保留期外的旧事件不推 APNs。

## 6. APNs 实现（server/push.js）

- 环境变量：
  - `MOSS_APNS_KEY_ID`、`MOSS_APNS_TEAM_ID`、`MOSS_APNS_KEY`（PEM 内容，支持把换行写成 `\n`）或 `MOSS_APNS_KEY_PATH`（PEM 文件路径）；三者齐备即 `apnsConfigured=true`，否则 false（不报错、不影响其他功能）。
  - `MOSS_APNS_BUNDLE_ID` 默认 `com.moosdesk.cs`；`MOSS_APNS_ENV` 无（环境由设备决定）。
  - 网关默认 `https://api.push.apple.com` / `https://api.sandbox.push.apple.com`；可用 `MOSS_APNS_HOST_PRODUCTION` / `MOSS_APNS_HOST_SANDBOX` 覆盖（允许 `http://127.0.0.1:port` 以支持本地 mock 测试）。
- JWT：header `{alg:'ES256', kid}`，payload `{iss: teamId, iat: now}`；缓存 40 分钟；签名 `crypto.sign('sha256', Buffer.from(signingInput), { key: privateKey, dsaEncoding: 'ieee-p1363' })`，base64url 无填充。
- HTTP/2：按 host 复用 `http2.connect(origin)` session（带错误处理与重连）；请求超时 10s；失败仅记录日志与非阻塞更新 `last_error`，绝不抛到访客消息响应。返回 `410 Unregistered` 时清空该设备 `apns_token` 并记录 `last_error`。
- 导出便于测试：`isApnsConfigured()`、`buildApnsPayload(...)`、`sendApnsNotification(...)` 等；`send` 返回 `{ ok, status, reason }`。
- 测试文件 `server/tests/push.test.mjs`：spawn 临时端口服务（参考 `multisite.test.mjs` 的临时目录方式），使用 `crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' })` 生成测试 P-256 密钥 + 本地 `http2.createServer` mock APNs，验证：
  - 设备注册/列表/开关/移除/重注册 token 轮换、旧 token 401、disabled 403、20 台上限 409、参数校验 400；
  - SSE 订阅（fetch/undici 或 http.get 读取流）：访客消息触发 `event: push`（含 `id:`、payload 字段与标题/正文/附件摘要），`since` 回放、`pending`、实时流；测试接口 SSE 收到 `kind:'test'`；禁用设备收不到、移除后流关闭；跨用户广播/定向过滤（可通过直接插入第二条用户/设备或 API 创建成员，视现有测试手段）；
  - APNs mock：校验 h2 请求 path/headers/JSON 载荷、200 成功、410 清空 token；未配 APNs（spawn 不带环境变量）时 `apnsConfigured:false` 且 `apns-token` 可正常保存。
  - 不访问真实外网，不改/不重启 4310 服务，不影响现有测试。

## 7. Web 桥接与设置页（src/）

- `src/lib/clientPush.js`：平台检测 `'android'`（`window.MossNative && typeof window.MossNative.startPush === 'function'`）、`'ios'`（`window.webkit?.messageHandlers?.moosApp`）；`getDeviceKey()` 持久化 localStorage `moss:push:deviceKey`（随机 24 hex）；native 调用封装；`subscribeNativePushState(cb)` 设置 `window.__mossNativePushState`。
- `src/components/ClientPushBridge.jsx`（挂在 `AdminApp` 内、已登录后）：
  - 仅原生壳内运行。注册 `POST /api/client/push/devices`（`platform, deviceKey, deviceName, appVersion`），把 `{token, tenantId, userId, deviceKey, platform}` 记入 sessionStorage `moss:push:reg`；租户/用户切换前先 `POST /api/client/push/unregister` 旧 token；退出登录（`moss:logout` 事件）同样 unregister + native stop + 清 reg。
  - `device.enabled` 为真时 `startPush`：Android `window.MossNative.startPush(JSON.stringify({ serverUrl: location.origin, token, deviceKey, deviceId, latestSeq, enabled }))`；iOS `window.webkit.messageHandlers.moosApp.postMessage({ action:'pushStart', config:{ serverUrl, token, deviceKey, deviceId, latestSeq, enabled, apnsConfigured } })`。`enabled` 为假时 stop。
  - 监听 `moss:push-refresh`（设置页操作后派发）：重新拉 `/api/client/push/status`，根据本机 `deviceKey` 的 `enabled`/是否存在，stop 或 start（start 时传 status 的 `latestSeq`，避免重放旧通知）。
  - 监听 `moss:visitor-message`（App.jsx 在收到访客消息 SSE 时派发，detail `{ conversationId, title, body }`）与 `moss:push-test`（App.jsx 收到 `push.test` 时派发）：仅在 `document.visibilityState === 'visible'` 且原生壳内：Android 直接 `MossNative.pushNotify(title, body, conversationId)`；iOS 仅在 `apnsReady === false` 时调用 `postMessage({ action:'pushForegroundNotify', title, body, conversationId })`。访客消息若当前页面是 `/` 且 `window.__mossViewingConversation === conversationId` 则跳过（正在看该会话）。测试通知总是通知（即使正在看别处）。
  - `setPushUiState`：Android 用 `MossNative.setPushUiState(active, viewingId)` 报告前台 Web 活跃（可见且已登录）；visibilitychange 时更新；iOS 无需。目的：PushService 在 `MainActivity.isForeground && uiActive` 时抑制重复通知，由 Web 桥接发本地通知；App 后台（WebView 不可见 / 暂停）由 PushService 或 APNs 发。
  - `window.mossOpenConversation(id)`：`setPending('conversation', id)`；不在 `/` 则 `navigate('/')`；派发 `moss:open-conversation`；挂载时若 `window.__mossPendingConversation` 存在则消费并打开。`Inbox.jsx` 同步支持 `?c=<id>`：挂载时读取、打开会话并 `history.replaceState` 去掉参数。
  - 监听 `moss:viewing`（Inbox 派发 `{ conversationId }`，或清空）：记录 `window.__mossViewingConversation` 并调用 setPushUiState。
  - `App.jsx`：订阅 `push.test` 事件 → 派发 DOM `moss:push-test`（detail event）；`message` 事件若 `payload.message.author_type === 'visitor'`（以实际字段为准）→ 派发 `moss:visitor-message`（title `新消息 · <访客名>`，body 与服务器同规则简化，conversationId）；`Sidebar` 的 `logout` 在请求 `/api/auth/logout` 前派发 `moss:logout` 事件。
  - `Inbox.jsx`：选中会话/可见性变化时派发 `moss:viewing`；支持 `moss:open-conversation` 已有逻辑与 `?c=`。
- 设置页 `src/components/MobilePushSettings.jsx` + `src/styles/mobile-push.css`，挂在 `Settings.jsx` general tab「通知偏好」卡片之后：
  - 拉取 `/api/client/push/status`；标题「移动客户端推送」；说明文字；空态提示（在 APK/IPA 客户端登录后自动出现）。
  - 设备行：平台图标/标签、`deviceName`/`appVersion`、当前设备标记（deviceKey 与本机一致且处于原生壳）、最近在线时间、状态；`Toggle` 启用/停用 → PATCH；移除按钮（`confirmDialog`）→ DELETE；操作后 `moss:push-refresh` + 刷新列表 + toast。
  - 「发送测试通知」按钮 → `POST /api/client/push/test`，toast `已发送测试通知（N 台设备在线/总计）`，派发 `moss:push-refresh` 无需；`apnsConfigured === false` 时显示提示：iOS 需在服务端配置 APNs 后重签才可后台推送，未配置时仅前台可提醒。移动端与窄屏适配。

## 8. Android 原生契约（clients/android）

- `window.MossNative` 新增（`@JavascriptInterface`，保持 `isTrustedCaller()` 校验）：
  - `startPush(configJson)`：解析 `{ serverUrl, token, deviceKey, deviceId, latestSeq }` 校验 origin/字段；存 SharedPreferences `moss_push`（serverUrl、token、deviceKey、deviceId、lastSeq；若 token 与已存不同则 `lastSeq = latestSeq`，相同则保留已存 `lastSeq`）；确保通道；API 33+ 未授权时请求 `POST_NOTIFICATIONS`；`startForegroundService(PushService)`。
  - `stopPush()`：停服务并清除推送配置（保留 deviceKey）。
  - `pushNotify(title, body, conversationId)`：即时本地通知（`moss_messages` 通道，ID 由 conversationId 派生，PendingIntent 带 `conversation_id` extra，requestCode 唯一）；供 Web 前台兜底。
  - `setPushUiState(active, viewingConversationId)`：存 `uiActive`、`viewing`，供 PushService 前台去重。
- `PushService`：前台服务（`android:foregroundServiceType="specialUse"` + `<property android:name="android.app.PROPERTY_SPECIAL_USE_FGS_SUBTYPE" android:value="moss-desk-message-push"/>`；Manifest 加 `FOREGROUND_SERVICE`、`FOREGROUND_SERVICE_SPECIAL_USE`），低优先级通道 `moss_push`；`onStartCommand` 立即 `startForeground` 后启动工作线程：
  - `HttpURLConnection GET <serverUrl>/api/client/push/stream?since=<lastSeq>`，`Authorization: Bearer <token>`，`Accept: text/event-stream`；按行解析 `id:`/`data:`/空行；仅处理 `event: push`（维护当前事件名）；JSON 字段 `seq, kind, title, body, conversationId`。
  - 去重：`seq <= lastSeq` 忽略；`lastSeq` 在成功处理/跳过（前台抑制、或 !canPost 时**不**推进）后持久化。前台抑制条件：`MainActivity.isForeground && uiActive` → 不弹通知但推进 `lastSeq`（Web 会弹）。`!Notifications.canPost` → 不弹且不推进 `lastSeq`，稍后重连重试（例如 20–30s，避免死循环）。其余情况弹通知：`moss_messages` 通道，`title`/`body`，`conversationId` 决定 ID 与 PendingIntent（测试通知 conversationId 为空，用固定 ID 与普通打开 intent）。
  - 断线/超时：指数退避（2s→4s→…→30s）重连，心跳 ping 行忽略；`401`/`403` 停止服务（保留/清除配置由实现定，重新打开 App 会重新注册）；`stopPush`/`onDestroy` 关连接与线程；网络切换后下次重连生效即可（可选注册 ConnectivityManager 立即重连）。
  - 系统杀进程后 `START_STICKY` 重启；配置为空则 `stopSelf`。
- `MainActivity`：静态 `volatile boolean isForeground`（`onResume` true、`onPause` false）；处理启动 Intent / `onNewIntent` 的 `conversation_id` extra（待页面就绪后调用 JS：`(function(id){ if (typeof window.mossOpenConversation === 'function') window.mossOpenConversation(id); else window.__mossPendingConversation = id; })('<escaped>')`；在 `onPageFinished` 与页面已加载的 `onNewIntent` 时投递并清空）；`onRequestPermissionsResult` 授权成功后通知/重启 PushService 重连以补发（若实现为等待重试即可不强制）。
- 重建 APK 并更新 `clients/android/README.md`（功能、权限、推送说明、新 sha256/大小）。

## 9. iOS 原生契约（clients/ios）

- AppDelegate：`@import UserNotifications;`（或 `#import`）；`didFinishLaunchingWithOptions` 中设置 `[UNUserNotificationCenter currentNotificationCenter].delegate = self` 并调用 `registerForRemoteNotifications` 的时机放在 Web 下发 `pushStart` 之后（AppDelegate 暴露 `- (void)registerPush` 或在 WebViewController 里调用 `[[UIApplication sharedApplication] registerForRemoteNotifications]` 即可，前提是 delegate 已设置）。实现 `didRegisterForRemoteNotificationsWithDeviceToken:`（十六进制字符串 → NSNotification/回调给 WebViewController）、`didFailToRegisterForRemoteNotificationsWithError:`、`willPresentNotification`（`UNNotificationPresentationOptionBanner | Sound | List`）、`didReceiveNotificationResponse`（取 `conversationId` → 通过 WebViewController 打开会话；冷启动/页面未就绪先存 `NSUserDefaults` key `moosPushPendingConversation`）。`didFinishLaunchingWithOptions[UIApplicationLaunchOptionsRemoteNotificationKey]` 也提取 `conversationId` 存 pending。
- `WebViewController`（桥 `moosApp`）新增动作：
  - `pushStart`：`config = { serverUrl, token, deviceKey, deviceId, latestSeq, enabled, apnsConfigured }` 存 `NSUserDefaults`（key `moosPushConfig` 或分字段 JSON）；若 enabled：请求 `UNUserNotificationCenter` 授权（alert/sound/badge），granted 后主线程 `registerForRemoteNotifications`；否则上报 `__mossNativePushState({apnsReady:false})`；默认环境 sandbox。
  - `pushStop`：清除配置与 pending、`unregisterForRemoteNotifications`、上报未就绪。
  - `pushForegroundNotify`：仅当 APNs 不可用（`apnsReady===false`）时由 Web 调用，发本地通知（`UNMutableNotificationContent`：title/body/userInfo conversationId；`trigger nil` 立即）。
  - 收到 APNs device token 后：若 `config.apnsConfigured` 为真，`POST <serverUrl>/api/client/push/apns-token`（`Authorization: Bearer <config.token>`，body `{ token:<hex>, environment: 'sandbox'|'production' }`，`MOOS_APNS_PRODUCTION=1` 编译宏切 production），成功上报 `__mossNativePushState({apnsReady:true})`；失败或 `apnsConfigured=false`/`didFailToRegister` 上报 `{apnsReady:false, error}`。JS 回调统一：`evaluateJavaScript("window.__mossNativePushState && window.__mossNativePushState({...})")`。
  - 收到通知点击：`evaluateJavaScript` 投递 `window.mossOpenConversation(id)`；若未定义则设 `window.__mossPendingConversation = id`（同 Android）；页面加载完成（`didFinishNavigation`）时投递 pending 并清除。
  - 前台兜底去重：`willPresentNotification` 总是展示 APNs 通知；Web 仅 `apnsReady===false` 时发本地兜底，故签名正常时不重复。
- `build.sh`：`SOURCES` 依实现增文件（或仅在现有文件内实现），`FRAMEWORKS` 加 `UserNotifications`；可选 `MOOS_APNS_PRODUCTION=1` 环境变量加 `-DMOOS_APNS_PRODUCTION=1`。
- 重建 IPA 并更新 `clients/ios/README.md`（推送说明：签名要求、APNs 服务端配置、环境切换、新 sha256/大小）。

## 10. 验收要点

- 现有测试全绿（`node server/tests/api.test.mjs` 等）；新增 `node server/tests/push.test.mjs` 全绿。
- Web 构建 `npm run build`（产物 `dist/` 由现有脚本/README 流程生成，不破坏服务端静态托管）；设置页与桥接在 4310 实测无控制台报错。
- Android 壳离线构建成功（`bash clients/android/build.sh`），APK 内 manifest 含 foreground service 权限/类型与服务声明；`public/downloads/moos-desk-android.apk` 更新且哈希同步到 README。
- iOS 壳离线构建成功（`bash clients/ios/build.sh`），IPA 更新、哈希同步。
- 服务端与客户端重启后推送仍工作；退出登录后设备失效（SSE 401、通知不再到达）。
