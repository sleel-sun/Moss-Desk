# Moss Desk · 多网站部署契约（v2，与 UPGRADE_CONTRACT v1 并存）

> 用户需求（m00001）：「客服系统支持多网站部署不要限定网站」。
> 目标：一个工作区（租户）可以管理多个网站，聊天组件以**通用嵌入脚本**的方式部署到**任意第三方网站**（不限定域名，默认不限制；可选域名白名单），每个网站有独立标识、独立组件文案/配色覆盖、独立会话与访客归属；后台可按网站筛选/识别会话；保留原先内置演示站 `/site/wildway` 与租户 slug 兼容。
> 全局规则仍遵守 `docs/UPGRADE_CONTRACT.md` §0：ESM、Node 24、不装新依赖、不修改根 `node_modules` 软链、错误统一 `{ error, code? }`、中文文案、视觉保持 Moss 现有品质。
> 状态：`server/index.js` 与 `src/App.jsx` 目前还是旧版（v1 升级未集成）。本次把 v1 + v2 一起落地。

## 1. 数据模型（`server/db.js`，backend 负责）

新表 `websites`：

```sql
CREATE TABLE IF NOT EXISTS websites (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  name TEXT NOT NULL,
  key TEXT NOT NULL,              -- 网站标识（公共 URL / 嵌入 data-site 用），全局唯一
  domain TEXT DEFAULT '',         -- 可选：允许嵌入的域名列表，逗号分隔；空字符串 = 不限制网站
  description TEXT DEFAULT '',
  widget TEXT DEFAULT '{}',       -- 该网站的组件覆盖项 JSON（仅覆盖非空字段）
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_websites_key ON websites(key);
```

- `conversations` 增加列 `site_id TEXT DEFAULT NULL`；`contacts` 增加列 `site_id TEXT DEFAULT NULL`（旧库用 `PRAGMA table_info` 检查后 `ALTER TABLE` 补齐）。
- `SEED_VERSION` 升到 `'2026-12-29.2'`；`ensureSeeded` 照旧在版本不一致时重建演示库（现有库只有演示数据，可重建）。
- 每个租户至少一个网站：`ensureDefaultWebsite(db, tenant)`（id 建议 `ws_<tenant.slug>`，无则创建 `{ name: tenant.name + ' 官网', key: tenant.slug, domain: '', widget: '{}' }`，返回行）。demo 租户默认网站：`id:'ws_wildway', tenant_id:'t_wildway', name:'野径咖啡官网', key:'wildway', description:'品牌官网与烘焙商城'`。
- `createTenantForUser` 创建租户时同时 `ensureDefaultWebsite`；`resetTenantContent` 时保留/重建默认网站（非 demo 租户重置后仍要有默认网站，且清掉多余网站）。`seedDemoBase` 写入 demo 默认网站。
- 导出：`ensureDefaultWebsite(db, tenant)`、`listWebsites(db, tenantId)`、`getWebsiteByKey(db, key)`、`getWebsiteById(db, tenantId, id)`。若旧库 `websites` 表缺失/字段缺失，schema 自动建。
- 网站 key 全局唯一，且不得与任何 `tenants.slug` 冲突（公共解析先查 websites 再回退 tenants.slug）。
- `widget` 覆盖字段仅允许：`brandName, color, accent, greeting, introTitle, introText, quickReplies, autoReply, offlineText, showBranding`；字符串 trim 后为空 = 不覆盖（走工作区全局 widget），`quickReplies` 数组空 = 不覆盖。合并函数 `mergeWidget(base, override)`：`{...base, ...非空覆盖}`。

## 2. 后端 API（`server/index.js` + `server/embed.js`，backend 负责）

### 2.1 公共解析与 CORS
- `resolvePublicSite(db, key)`：先按 `websites.key` 找（tenant 取 `website.tenant_id`），找不到再按 `tenants.slug` 找并 `ensureDefaultWebsite`。返回 `{ tenantRow, websiteRow }` 或 null。
- 下面所有 `:key` 路径参数都指“网站 key 或租户 slug”（兼容旧 `/site/<tenant-slug>`）。
- CORS：`/api/public/*`、`/api/files/*`、`/embed.js`、`/api/widget/*` 响应 `Access-Control-Allow-Origin: *`（`Vary: Origin` 亦可）+ `Access-Control-Allow-Headers: Content-Type` + `Access-Control-Allow-Methods: GET,POST,PUT,PATCH,DELETE,OPTIONS`，`OPTIONS` 直接 204；`/api/public/widget/:key/uploads` 同理。管理端 API 不需要跨域。`GET /api/files/:id?token=` 也要带 CORS。
- **域名白名单**：网站 `domain` 为空 → 任意网站可嵌入（默认）。非空时：解析逗号分隔条目（可写 `example.com`、`*.example.com`、`https://shop.example.com`、`localhost:4321`；大小写不敏感，去掉协议/路径/末尾斜杠）；对公共请求取 `Origin`（优先）或 `Referer` 的 host（含端口）；若请求带 Origin/Referer 且 host 不匹配 → 403 `{ error: '该网站未授权使用此客服组件', code: 'DOMAIN_NOT_ALLOWED' }`。不带 Origin/Referer 的直接访问（浏览器地址栏、curl）放行。规则：`*.example.com` 匹配子域名与 apex `example.com`；条目指定端口时同时比较端口。
- 站点 key 无效 → 404 `{ error: '站点不存在' }`。

### 2.2 网站管理（需登录）
网站序列化 `serializeWebsite(row, { db, tenant, origin, counts })`：

```json
{ "id":"ws_xxx", "name":"野径咖啡官网", "key":"wildway", "domain":"", "description":"",
  "widget": {"greeting":"...","color":"#..."},
  "isDefault": true,
  "conversations": 3, "contacts": 2,
  "previewPath": "/site/wildway",
  "embedPath": "/embed.js",
  "embedSnippet": "<script src=\"http://host/embed.js\" data-site=\"wildway\" async></script>",
  "createdAt": "...", "updatedAt": "..." }
```
`origin` 由请求头推导（`x-forwarded-proto`/`host`，fallback `http://localhost:4310`）。`isDefault` = `key === tenant.slug`。

- `GET /api/websites` → `{ items: [serializeWebsite...] }`（按创建时间/默认在前排序）。
- `POST /api/websites` body `{ name, key?, domain?, description?, widget? }`：
  - `name` 必填 ≤60；`key` 可省略（由 name 经 slugify 生成，中文名可能为空 → 用 `site-<随机4位>`；规范 `^[a-z0-9][a-z0-9-]{1,31}$`），与 websites.key/tenants.slug 冲突 → 409 `{ error: '网站标识已被占用', code: 'KEY_TAKEN' }`；`domain` ≤ 300；`description` ≤ 200；`widget` 仅接受允许字段并清洗（`color`/`accent` 需 `#RRGGBB` 或空；`quickReplies` ≤4 条、每条 ≤24 字；`showBranding` 布尔）。
  - 201 `{ website }`；广播 SSE `websites.updated`（payload `{ tenantId }`）。
- `PATCH /api/websites/:id`（仅当前租户）body 任意字段（`name,key,domain,description,widget`）；改 key 时同样唯一性校验（不能与其它 website 或任意 tenant.slug 冲突）；返回 `{ website }`；广播 `websites.updated`。id 不属于当前租户 → 404。
- `DELETE /api/websites/:id`：租户仅剩 1 个网站 → 400 `{ error: '至少需要保留一个网站' }`；该网站下仍有会话（`conversations.site_id = id`）→ 409 `{ error: '该网站下已有会话记录，无法删除；可先将其保留或改作他用', code: 'SITE_IN_USE' }`；成功 `{ ok: true }` 并广播 `websites.updated`。
- `GET /api/bootstrap` 新增 `websites: [serializeWebsite...]`（顺序稳定），`auth: authPayload(auth)`，`currentUser` 见 v1 契约；其余字段保持旧 bootstrap 结构（含 `workspace, widget, settings, team, conversations, contacts, articles, automations, automationTemplates, canned, seedVersion`）。
- 会话序列化新增 `site_id` 与 `site: { id, name, key } | null`（按 site_id 查 websites，找不到 null）；联系人序列化新增 `site_id`（可空）。
- `POST /api/reset` 后 `websites.updated` + `reset` 广播（或只 reset，前端会重载）。

### 2.3 公共站点 / Widget（按网站 key）
- `GET /api/public/site/:key` → `{ tenant: { name, slug, description, plan }, website: { id, name, key, domain, description }, settings: { widget: mergedWidget, workspace }, demo: tenant.slug === 'wildway' }`。（保留旧字段，追加 `website`。）
- `GET /api/public/widget/:key/config` → `{ tenant: { name, slug }, website: { id, name, key }, widget: mergedWidgetPublic }`，`widget` 字段：`brandName`（覆盖 > workspace.name > 默认）、`replyTime`（workspace.replyTime 或默认）、`color, accent, greeting, introTitle, introText, quickReplies, autoReply, offlineText, showBranding`。
- 访客会话/消息/typing/events/uploads 全部按 `{tenant, website}` 作用域：
  - 联系人按 `(tenant_id, visitor_token)` 查找；创建时写 `site_id = website.id`，已有联系人 `site_id` 为空则补写；`channels` 含 `网站聊天`；`avatar_color` 随机。
  - 会话 `site_id = website.id`；`source_page` 记录请求 Origin（没有则 Referer host，再没有则 `website.key`）；`channel='网站聊天'`；新会话 `tags` 含 `网站访客`（如旧逻辑）。
  - 会话选择：该联系人在该网站下最近一条未解决会话；没有则新建（`subject: '网站对话 · ' + contact.name` 或旧文案）。
  - `GET /api/public/widget/:key/session?token=` → `{ token, contactId, conversationId, messages }`（无 token 时返回新生成 token 与空 messages，不落库；有 token 但查无联系人同样返回空+原 token；已有则更新 last_seen_at 并返回 `conversation.messages`，消息形状同 v1）。
  - `POST /api/public/widget/:key/messages` body `{ token, name?, body?, attachments?: [attachmentId] }` → `{ message, conversationId, visitorToken? }`，并返回 `conversation` 可选；`body` 与附件至少一项；附件走 `bindAttachments(db, tenantId, ids, { messageId, conversationId })`（最多 6 个，越权/已绑定报错中文）；写 `meta.attachments`，若有图片同时 `meta.image`=第一张图 url（兼容）。广播 admin `message` + `conversation.updated`，以及访客 SSE `message`。自动回复：新会话时若 `settings.ai.autoReply===true` 且 AI 已配置（`getAiConfig` 非 local）→ 异步 `generateAutoReply`（作者 `'<AI名 or 小野>' + ' · 智能回复'`，`meta.automated:true, meta.ai:true`），失败回退 `mergedWidget.autoReply` 默认自动回复；否则若 `mergedWidget.autoReply` 非空且为新会话 → 默认自动回复（`author_type:'agent', author_id:'bot', author_name:'小野 · 自动回复'`，`meta.automated:true`，延迟 ~600ms 落库并广播）。返回前不需要等待 AI；默认自动回复可同步/异步（旧实现同请求内插入，保留亦可）。
  - `POST /api/public/widget/:key/typing` body `{ token }` → `{ ok: true }`，广播 `typing`（payload `{ conversationId, token, author_type:'visitor' }`，admin 侧 Inbox 已监听）。
  - `GET /api/public/widget/:key/events?token=` SSE：访客 token 必须能解析到该站点联系人（否则 403）；只推该会话的 `message`（`{ conversationId, message, conversation? }`）、`typing`、`reset`；心跳 20s；`text/event-stream` 无缓冲 + CORS。
  - `POST /api/public/widget/:key/uploads?token=` → 同 v1 上传（`uploaded_by:'visitor'`，`tenantId` 用租户；token 无效 403）。校验 token 属于该站点联系人。
- 旧 `/api/widget/config?tenant=`、`/api/widget/session|messages|typing`（无租户路径）保留兼容：按 `tenant` query（slug）或默认 `wildway` 解析站点，行为同上（可内部转发同一实现）。
- `GET /embed.js` → 返回 `server/embed.js` 文件内容，`Content-Type: application/javascript; charset=utf-8`，CORS，缓存 `public, max-age=300`。注意必须在 SPA fallback 之前处理；`/embed/<key>` 走 SPA（返回 dist/index.html）。
- `/api/files/:id?token=` 按 v1（uploads.readUpload），带 CORS；图片可跨站 <img> 加载。

### 2.4 `server/embed.js`（通用嵌入脚本，纯浏览器 IIFE，无构建、无依赖）
被任意第三方页面以 `<script src="<origin>/embed.js" data-site="<key>" async></script>` 引入：
- 找到当前 script（`document.currentScript` 或 `script[src*="/embed.js"][data-site]`），读 `data-site`（必需；缺失则 console.warn 并退出）、可选 `data-position="left"`、`data-color`、`data-bg`。
- 计算自身 origin：`new URL(script.src).origin`；接口 `${origin}/api/public/widget/${encodeURIComponent(site)}/config`。
- 用 Shadow DOM 宿主（`div#moss-embed-root`，`position:fixed; z-index:2147483000; inset:0; pointer-events:none`，shadow 内元素 pointer-events:auto）隔离宿主样式；**不污染宿主全局 CSS**，除 `window.MossWidget`。
- 拉 config 成功（200）后创建：右下（或左下）圆形启动按钮（56px，`config.color || '#1F4D3E'`，白色对话气泡内联 SVG，在线小绿点，可选未读角标）；2.5s 后展示问候气泡（`config.greeting`，点击打开；带关闭 x，本地记住本次会话已关闭）；点击按钮打开面板。
- 面板是一个 iframe：`src = ${origin}/embed/${encodeURIComponent(site)}`，桌面宽 400px、高 `min(660px, calc(100vh - 110px))`，距底 94px、右 20px，圆角 22px + 阴影；`max-width: calc(100vw - 32px)`；移动端（`max-width: 560px`）全屏 `inset:0; width:100vw; height:100dvh; border-radius:0`。隐藏态 `visibility:hidden; opacity:0; transform: translateY(10px); pointer-events:none`；打开态可见并有过渡。
- iframe 首次点击才设置 src（懒加载）；iframe 加载完成后 postMessage `{type:'moss:embed:visibility', visible:true|false}` 给 iframe（`iframe.contentWindow.postMessage(msg, origin)`）；打开/关闭时都发。监听 `window.message`：`e.source === iframe.contentWindow` 且 `e.data.type === 'moss:widget:state'`（`{open, unread, ready}`）→ 更新未读角标（launcher 上显示，`9+` 封顶），打开时清除；`e.data.type === 'moss:widget:close'` → 关闭。
- 公开 API：`window.MossWidget = { open(), close(), toggle(), isOpen() }`；`Escape` 键关闭（仅在打开时）。config 拉取失败（如域名未授权 403/网络错误）→ 不渲染或仅 console.warn，页面不报错。重复引入幂等。
- 不依赖框架；ES5/ES2017 语法均可（现代浏览器）。文件放 `server/embed.js`，由后端读取返回。脚本自身不要用 `document.write`。

### 2.5 v1 契约其余部分（都要实现）
- 认证 `/api/auth/*`、`/api/tenants`、`/api/invites/*`（§2）；团队/邮箱/集成/设置/入站邮件/AI 自动回复（§3）；上传/附件/文件（§4）；支付/Stripe/webhook/订单（§5）；`/api/bootstrap`、会话/联系人/文章/自动化/快捷回复/团队/设置/重置/analytics/SSE（旧 v1 既有功能，全部改为租户作用域 + 登录鉴权）。前端 `src/pages/*.jsx` 已按 v1 契约调用，务必逐页核对请求路径与 body/响应字段（尤其 `Settings.jsx` 的 ai/email/billing/team 保存字段、`Inbox.jsx` 的消息/附件/发送邮件字段、`Checkout.jsx` / `Site.jsx` 的公共订单字段、`Auth.jsx` 的登录注册/邀请字段）。
- AI：`GET /api/conversations/:id/ai` 调用 `generateAiPayload`（异步），失败退回本地；`POST /api/conversations/:id/ai` 支持 `{ mode:'suggest' }` 调 `generateReply` 可选。
- 邮件回复：`POST /api/conversations/:id/messages` `sendEmail:true` 时用租户 email 配置（解密 pass）`sendSmtp` 发给联系人邮箱（正文+附件链接），写 outbox；消息 `meta.email = 'sent' | 'failed' | 'queued'`（前端兼容字符串或 `{status}` 对象；建议失败时 `{ status:'failed', error }`，成功 `'sent'`）；无 SMTP 配置时 `'failed'` 但消息仍入库成功。
- 团队邀请：`createInvite` + `sendSmtp`/outbox；返回 `inviteUrl` 绝对地址 `${origin}/invite/<token>`；`email:{id,status,error?}`（status 为 outbox 状态 `queued|sent|failed`）。
- 设置：`PATCH /api/settings/:section` 返回 `{ value: publicValue }`；secret 字段加密；`ai` 用 `getPublicAiSettings`；`email` 脱敏（`passSet`，`inboundToken` 保留）；`billing` 脱敏（`secretKeySet/webhookSecretSet`，保留 `currency/enabled/sandbox`）；`workspace` 更新 tenants 行与 settings.workspace 并返回 workspace 形状；`widget` 校验颜色/quickReplies 等并返回完整 widget。
- `GET /api/health` 公共 `{ status:'ok', time, seed: SEED_VERSION }`。
- 服务可测试：`server/index.js` 导出 `createApp`/`startServer`（或等价），仅作为主模块运行时 `listen`；`server/tests/api.test.mjs` 用临时 DB（`MOSS_DB_PATH` 或传入 dbPath 环境）+ 随机端口启动，用 `fetch` 覆盖：健康检查、注册/登录/me、bootstrap 形状与 401、网站 CRUD + key 冲突 + 删除限制、公共站点/组件 config（网站覆盖合并）、访客会话/消息/SSE（tokens）、CORS/域名白名单 403、`/embed.js` 200 且含 MossWidget、租户隔离（B 租户不能访问 A 的会话/网站）、旧 `/site/wildway` 兼容。测试不访问外网；使用临时目录并在结束关闭 DB/服务、清理临时文件。
- 端口检测：不要占用 4310（若 4310 被占测试用随机端口 `0`）。

## 3. 前端路由与壳（`src/App.jsx` 等，frontend-shell 负责）
- 路由（`useRouter()` 返回 `{ path, search, navigate }`；如需参数可自行从 path 正则提取，不要改 router.jsx，除非必要——如改，先告知 lead）：
  - 公共：`/login`→`<LoginPage/>`，`/register`→`<RegisterPage/>`，`/invite/:token`→`<InvitePage token={token}/>`，`/site`→`<Site slug="wildway"/>`，`/site/:key`→`<Site slug={key}/>`，`/pay/:orderNo`→`<CheckoutPage orderNo={orderNo}/>`，`/embed/:key`→`<EmbedPage siteKey={key}/>`（新文件 `src/pages/Embed.jsx`），`/widget/:key`→ 重定向到 `/site/:key`。
  - 独立登录态页：`/widget`→`<WidgetPreview/>`（内部读 bootstrap；401 时跳 `/login?next=/widget`，修改 `WidgetPreview.jsx` 的 catch：err.status===401 → `window.location.assign('/login?next=%2Fwidget')`，不要静默显示空数据）；`/onboarding`→`<OnboardingPage/>`。
  - 管理端（需登录）：`/`、`/contacts`、`/kb`、`/automations`、`/analytics`、`/settings`（含 `boot.websites`）。`AdminApp` 调 `GET /api/bootstrap`；401（`err.status === 401`）→ `window.location.assign('/login?next=' + encodeURIComponent(path + search))`，不要渲染旧演示数据。
- 侧边栏 / 顶栏改造（保留现有视觉与 class 体系，新增样式放 `src/styles/app-shell.css` 并在 `App.jsx` import）：
  - 侧边栏：显示当前租户名称/plan（来自 `boot.auth.tenant` / `boot.workspace`），不再硬编码「Wildway Coffee / 野径咖啡」；点击工作区卡片展开/切换租户（`boot.auth.tenants` 列表；切换 `POST /api/auth/switch-tenant {tenantId}` 成功后 `window.location.reload()`；「+ 新建工作区」→ `/onboarding`）；显示当前用户（`boot.currentUser` / `boot.auth.user`）与退出登录按钮（`POST /api/auth/logout` 后 `window.location.assign('/login')`）；原「打开网站」/ side-promo 链接指向默认网站 `const siteKey = boot.websites?.find(w => w.isDefault)?.key || boot.auth?.tenant?.slug || boot.workspace?.slug || 'wildway'` → `/site/${siteKey}`；可加一个「网站与嵌入」入口指向 `/settings?tab=websites`（Settings 支持读取 `?tab=` 初始 tab，可选）。
  - 顶栏：显示租户名（`boot.workspace.name` / `boot.auth.tenant.name`），链接 `/site/<siteKey>`，不再硬编码野径咖啡。
  - SSE：`subscribeEvents` 增加 `websites.updated` → 重新 `load()` bootstrap；保留 `reset`→load、`message`/`conversation.updated`→upsert、`settings.updated` 更新 boot。
- `src/pages/Embed.jsx`（新）+ `src/styles/embed.css`（新）：读 `siteKey`；`<div className="embed-page"><ChatWidget tenantSlug={siteKey} variant="inline" embedded /></div>`；`embed.css`：`html, body, #root { background: transparent !important; }`（仅当 `body.is-embed` 时生效，避免污染其他页面：Root 在 `/embed/*` 给 `document.body.classList.add('is-embed')`，离开移除；其它 standalone 仍用 `is-site`）；`.embed-page { position: fixed; inset: 0; display: flex; }`，`.embed-page .cw { width:100%; height:100%; }`，`.embed-page .cw-panel { border-radius: 0 !important; box-shadow: none !important; }`。`ChatWidget` 的 embedded 模式由 frontend-inbox 负责，本任务只需传 `embedded` prop（若该 prop 尚未落地，构建前先确认）。ToastHost 可不需要。
- `Site.jsx` 仅需小改（属于 frontend-shell 吗？不：由 frontend-inbox 负责，可选）：`website` 字段可用可不用；不改行为。
- `WidgetPreview.jsx`：补 401 跳转（见上）；若 `boot.websites` 有默认网站且与租户 slug 不同，`siteHref` 用默认网站 key。

## 4. 设置页「网站」tab（`src/pages/Settings.jsx` + 新 `src/styles/settings-websites.css`，frontend-settings 负责）
- `TABS` 增加 `{ key:'websites', label:'网站', ... }`（放在「聊天组件」之后；图标可用现有 `globe`/`layers`/`link`；先看 TABS 现有对象结构）。内容标题「网站与嵌入 / Websites」。
- 数据来自 `boot.websites`（数组，形状见 §2.2）。操作后更新 `boot.websites`（`setBoot`）或重新 `GET /api/websites`；接口失败 toast 中文错误。
- 页面内容（精致卡片、与现有设置页风格一致、响应式）：
  1. 顶部说明：一个工作区可服务多个网站；把脚本贴到任意网站即可（默认不限制域名；填写域名列表则仅这些网站可用）。
  2. 网站卡片列表：名称、`key`（等宽 chip）、默认标记（`isDefault`）、域名（空显示「不限制网站」）、描述、会话数 `conversations`、编辑/删除按钮、操作：复制嵌入代码（`embedSnippet`）、打开预览 `/site/<key>`（新窗口）、复制嵌入页链接 `${origin}/embed/<key>`。
  3. 「新增网站」表单（可折叠/弹层）：名称（必填）、网站标识 key（可选，留空自动生成；`[a-z0-9-]`，2-32 位；提示用于 `data-site`）、允许域名（可选，逗号分隔，`*.example.com`；留空不限制）、描述、组件覆盖（可选：品牌名、主色、强调色、欢迎语 greeting、标题 introTitle、简介 introText；留空沿用全局「聊天组件」设置）。提交 `POST /api/websites`，成功 toast 并刷新列表。颜色用现有 color input/文本校验 `#RRGGBB`。
  4. 编辑（与新增同表单或行内展开）：`PATCH /api/websites/:id`；key 可改（提示会影响已部署的嵌入代码）；清空某覆盖字段即恢复全局（提交 `widget` 时把空字段设 `''`/省略；服务端以非空为覆盖；要清除已有覆盖可传 `''` → 服务端把该覆盖从 widget JSON 删除）。**后端约定**：PATCH `widget` 时，值为 `''`/null 的字段从覆盖 JSON 中移除。
  5. 删除：确认弹窗（可用 `ui.jsx` 的 `ConfirmHost`/现有确认模式或 `window.confirm` 也可，保持体验）；`DELETE /api/websites/:id`；处理 400/409 错误文案。
  6. 接入代码展示：对每个网站给出 `<script src="${origin}/embed.js" data-site="${key}" async></script>` 代码块 + 复制按钮（`navigator.clipboard.writeText`，失败 fallback `document.execCommand` 或 toast 提示手动复制）；说明 `window.MossWidget.open()/close()/toggle()` 可编程打开；说明预览 `/embed/<key>` 可直接 iframe 嵌入。
- 不改 Settings 其它 tab 行为；不引入新依赖。修改后确保 `boot.websites` 不存在时（旧 bootstrap）优雅降级为空数组。

## 5. 收件箱与 ChatWidget 嵌入模式（`src/pages/Inbox.jsx`、`src/components/ChatWidget.jsx`，frontend-inbox 负责）
- Inbox：
  - 从 `boot.websites`（缺省 `[]`）与 `conversation.site` / `conversation.site_id` 识别来源网站。
  - 对话列表头部（现有 tabs 与 search 之间或 search 下方）加网站筛选：`<select className="select select--sm inbox__site-filter">`，选项「全部网站」+ 每个网站（`boot.websites`）；选中后过滤 `filtered`（`c.site_id === siteFilter`），与现有 filter/search 叠加；当 `boot.websites.length <= 1` 时可不显示筛选但保留布局不突兀。搜索匹配里加入网站名称。
  - 对话列表项 meta 行（channel 旁）在会话有 `site` 时显示小徽章（`Icon name="globe" size={11}` + `c.site.name`，类 `conv-item__site`）；当只有一个网站且无 `site` 时不显示。thread 头部 subject 行同样追加 `· <site.name>`。
  - 新样式放 `src/styles/inbox-sites.css`（Inbox.jsx import），或追加到已有 inbox css（优先新文件，避免冲突）。移动端不溢出。
  - 现有功能不回退（附件、邮件、AI、搜索、过滤）。`Inbox` 拿到的 `boot` 已含 `websites`。
- ChatWidget：
  - 新增 prop `embedded = false`。`inline` 仍保持现有预览用途（始终打开、无启动器）；`embedded` 时：初始 `open=false`（面板不渲染，但仍加载 config/session/SSE），监听 `window.message`（`e.source === window.parent`）：
    - `{ type:'moss:embed:visibility', visible:true }` → `setOpen(true); setUnread(0); setTeaser(false)`；`visible:false` → `setOpen(false)`。
    - `{ type:'moss:embed:close' }` → `setOpen(false)`。
    - 状态变化（`open`、`unread`、`config` 就绪）时向 `window.parent` 发送 `{ type:'moss:widget:state', open, unread, ready: Boolean(config) }`（仅当 `window.parent !== window`）。`ready` 可表示 config 已加载（父页面可据此显示启动器；不过 embed.js 自己拉 config，不依赖）。
    - `closeChat` 在 embedded 下：`setOpen(false)` 并 post `{type:'moss:widget:close'}`。
  - 非 embedded/inline 行为保持不变（站点悬浮、预览内联、`moss:open-chat` 事件）。
  - embedded 时若 `open` 初始为 false，`unread` 初始应为 0（避免误报 1）；收到新 agent 消息且 `!open` 时 `unread++`（现有逻辑基于 `openRef`，保持即可）。
  - `tokenKey`：嵌入页 `localStorage` key 含 site key（现有 `moss.widget.${tenant}.${tokenPrefix}` 已满足）；嵌入 iframe 与源站 `/site/<key>` 共用同源 localStorage（同一 origin）——可接受；如避免与源站访客串号，`Embed.jsx` 可传 `tokenPrefix="embed"`（由 frontend-shell 与 frontend-inbox 对齐：**约定 Embed.jsx 传 `tokenPrefix="embed"`**，ChatWidget 已支持）。这样同一浏览器同一网站 key 的嵌入访客与站点页访客各自独立 token，但都归属同一网站。
  - `embedded` 模式下 CSS：`.cw--inline` 已 `width/height:100%`，无需大改；可加 `.cw--embedded .cw-head__close { display: inline-flex }` 如需关闭按钮（可选；父页面点击启动器即可关闭，保持简单可不加）。

## 6. 交付与验收（全部）
- Lead 负责：最终构建 `npm run build`、重启 4310 服务、Playwright E2E、文档（README + `docs/MULTISITE_CONTRACT.md` 保留 + 验收记录）、验收截图可选。
- 后端自测：`node server/tests/api.test.mjs`（临时 DB，随机端口，不占 4310）。既有 `server/tests/*.test.mjs` 仍须通过（ai/billing/mailer/uploads）。
- 前端各自至少 `npx vite build --outDir /tmp/moss-build-<name> --emptyOutDir`（构建到 /tmp，不写项目 dist）验证 JSX/import 无错；不要执行 `npm run build` 写 dist；不要重启 4310 服务（lead 统一做）。
- 完成后 `team_task_update` complete + 给 lead 发消息：改动文件、接口假设、未完成/风险、自测结果。
- 多网站验收清单：A. 注册新租户自动有默认网站，`/site/<slug>` 可访问；B. Settings「网站」新增第二个网站（自定义 key/域名/覆盖文案/颜色），列表出现；C. 打开 `/site/<新key>` 聊天，消息进入 Inbox 且会话带该网站徽章，网站筛选生效；D. 第三方页面（`http://127.0.0.1:4321`，跨源）通过 `/embed.js` 加载组件，可打开、发消息、收到客服回复（SSE）；E. 域名白名单设为 `other.example` 后，跨源 4321 请求返回 403/组件不显示；清空后恢复；F. 删除有会话的网站 409、删除只剩一个的网站 400；G. 租户隔离：另一租户看不到网站/会话；H. 旧演示数据与 `/site/wildway` 回归正常。
