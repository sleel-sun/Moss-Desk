# Moss Desk 升级协作契约（v1）

> 目标：把现有单租户演示客服系统升级为可真实使用的多租户客服 SaaS：真实登录鉴权、多租户隔离、消息附件上传、真实支付、外部邮件、大模型调用。保留现有视觉与交互品质，不引入新的前端依赖。

## 0. 通用规则

- 项目根：`/vol1/@appshare/fn-deepseek-harness/客服`。所有路径相对项目根。
- ESM。Node 24。后端只能使用 Node 内置模块 + `server/node_modules/nodemailer`（已安装 `nodemailer@11`，`server/package.json` 已设 `type: module`）。不要安装其它依赖，不要修改根 `node_modules` 软链。
- 严禁修改他人拥有的文件。需要的公共文件改动，发消息给 lead（root agent），不要自己动。
- 不要启动/重启 4310 端口服务；不要执行 `npm run build`（会并发写 `dist`）。模块自测用 `node` 直接跑独立脚本，测试文件放 `server/tests/`，数据库用临时路径，不污染 `server/data`。
- 既有演示数据：租户 slug `wildway`，演示登录账号 `lin@wildway.coffee` / 密码 `wildway123`（lead 负责写入种子）。
- 后端响应：错误统一 `{ error: '中文消息', code?: '...' }`，HTTP 状态合适。管理端 API 需登录 cookie；公共 API 见下。
- 现有代码里旧表字段（如 `conversations.assignee`、`messages.author_name`）会被 lead 迁移为规范化结构。前端一律使用下面“序列化形状”。
- 如果契约确实无法满足实现，优先保持**接口路径与字段名**不变；可在自己的模块内加字段（向后兼容），并告诉 lead。

## 1. 多租户数据与序列化形状（lead 负责 DB/API）

核心表：`tenants`、`users`、`tenant_members`、`sessions`、`auth_tokens`、`contacts`、`conversations`、`messages`、`articles`、`automations`、`canned`、`stats`、`settings`（`tenant_id,key` 复合主键）、`attachments`、`orders`、`email_outbox`、`ai_events`。所有业务表带 `tenant_id`。

- 当前登录用户：`auth.user = { id, name, email }`；`auth.tenant = { id, name, slug, plan, description }`；`auth.tenants = [{ id, name, slug, plan, role }]`；`auth.member = { id, name, role, email, color, online, status, userId }`（`tenant_members` 行）。
- `bootstrap` 新增 `auth` 字段；`currentUser` 仍为当前用户对应的团队成员合并对象（含 `name/role/color`，前端头像用），没有对应成员时用 `auth.user`。
- `workspace` = `{ id, name, slug, description, plan, color?, accent? }`，`widget` 仍为原有字段。
- 团队成员：`{ id, name, role, email, color, online, status: 'active'|'invited', userId? }`。
- 会话：旧字段保留，`channel` 为中文渠道文案（`网站聊天` / `邮件` / `Instagram` / `WhatsApp`）。`messages` 内每条：`{ id, conversation_id, author_type, author_name, author_id, body, internal, meta, created_at }`（沿用既有命名）。`meta.attachments` 为附件数组，元素 `{ id, name, mime, size, url, kind: 'image'|'file' }`，`url` 形如 `/api/files/<id>?token=<随机 token>`；`meta.image` 兼容保留。
- 会话增加 `email_thread` 相关信息可选；邮件渠道会话的 `contact.email` 必有。

## 2. 认证 API（lead 实现，前端按此调用）

- `POST /api/auth/register` body `{ name, email, password, workspaceName, slug? }` → 201 `{ user, tenant, member, tenants }`，并设置 HttpOnly cookie `moss_session`。创建新租户并写入基础数据。
- `POST /api/auth/login` body `{ email, password }` → 200 `{ user, tenant, member, tenants }` + cookie；错误 401 `邮箱或密码不正确`。
- `POST /api/auth/logout` → `{ ok: true }`，清 cookie。
- `GET /api/auth/me` → `{ user, tenant, member, tenants }`；未登录 401。
- `POST /api/auth/switch-tenant` body `{ tenantId }` → `{ tenant, member }`（更新 session 的 active tenant）。
- `POST /api/auth/change-password` body `{ currentPassword, newPassword }` → `{ ok: true }`。
- `POST /api/tenants` body `{ name, slug?, description? }` → 201 `{ tenant }`，自动添加当前用户为管理员并切到新租户。项目 slug 校验 `[a-z0-9-]{3,32}`。
- 邀请：
  - `GET /api/invites/:token` → 公共，`{ tenantName, tenantSlug, email, role, invitedByName, expiresAt, accountExists }`；不存在/过期 410 或 404。
  - `POST /api/invites/:token/register` body `{ name, password }` → 201 `{ user, tenant, member, tenants }` + cookie；邮箱已有账号返回 409 `{ code: 'ACCOUNT_EXISTS', error: '该邮箱已有账号，请先登录后再接受邀请' }`。
  - `POST /api/invites/:token/accept` → 需要已登录且邮箱匹配；200 `{ tenant, member }`。
- 前端未登录访问管理页时 `GET /api/bootstrap` 返回 401；前端应跳 `/login`。
- 演示账号：`lin@wildway.coffee` / `wildway123`。

## 3. 团队、邮件、集成 API（lead 实现）

- `POST /api/team` body `{ name, email, role }` → 201 `{ member, inviteUrl, email: { id, status, error? } }`。成员状态 `invited`；发送邀请邮件（SMTP 未配置时 outbox 仍入队 `queued` 并返回链接）。`inviteUrl` 形如 `http://host/invite/<token>`，7 天有效。
- `POST /api/team/:id/resend` → `{ inviteUrl, email }`（仅 invited）。
- `PATCH /api/team/:id` 沿用 `{ role, online }`；`DELETE /api/team/:id` 可选。
- `GET /api/email/outbox?limit=20` → `{ items: [{ id, to, subject, status, error, created_at, sent_at }], configured: boolean }`。
- `PATCH /api/settings/:section`：section ∈ `workspace|widget|notifications|ai|email|billing`。密钥字段加密存库，GET/bootstrap 中只返回 `apiKeySet/passSet/secretKeySet/webhookSecretSet` 等布尔，不回传明文。更新密钥时：传非空字符串覆盖；传 `clearX: true` 清空；不传保持不变。
- `POST /api/integrations/ai/test` → 使用已保存 AI 配置测试（可传 `{ apiKey?, baseUrl?, model?, provider? }` 覆盖临时测试）；成功 `{ ok: true, text, provider, model, latencyMs }`；失败 4xx/5xx `{ error }`。
- `POST /api/integrations/email/test` body `{ to? }` → 发送测试邮件至 `to` 或当前用户邮箱；成功 `{ ok: true, sentTo, messageId? }`；失败 400 `{ error }`。
- `POST /api/integrations/stripe/test` → GET `https://api.stripe.com/v1/account` 验证已保存 secret key；成功 `{ ok: true, accountId, country?, mode }`；失败 `{ error }`。
- 入站邮件 webhook：`POST /api/email/inbound/:inboundToken`，JSON 或 form：`{ from, fromName?, subject?, text, html? }`；创建/复用联系人（按 email 或 from）、新建邮件会话、写入访客消息并广播；返回 `{ ok: true, conversationId }`。`email.inboundToken` 在租户创建时自动生成，可在设置中查看/重置。
- AI 自动回复：`widget` 访客消息入库后，若 `settings.ai.autoReply === true` 且 AI 已配置，异步调用 `generateAutoReply` 写入消息（`author_type: 'agent'`，`author_name: '<AI名字> · 智能回复'`，`meta.automated: true, meta.ai: true`），广播；失败则回退到现有 `widget.autoReply` 默认自动回复（不阻断请求）。未开启 AI 自动回复时保留既有默认自动回复行为。

## 4. 附件 API（lead 路由 + `server/uploads.js`，前端按此调用）

- `POST /api/uploads`（需登录，multipart/form-data，字段名 `file`；可选 `conversationId`）→ 201 `{ attachment: { id, name, mime, size, url, kind } }`。单文件 ≤ 8 MB。支持图片 png/jpeg/webp/gif、PDF、txt、csv、zip；用 magic bytes 校验，不信任扩展名/MIME。
- `POST /api/public/widget/:slug/uploads?token=<visitorToken>`（multipart，`file`）→ 同上；`token` 为空/无效返回 400/403。
- `GET /api/files/:id?token=<attachmentToken>` → 带正确 `Content-Type` 与 `Content-Disposition` 返回文件；token 必须匹配。图片/PDF `inline`，其余 `attachment`。
- 发消息时 body 增加可选 `attachments: [attachmentId...]`（最多 6 个）。服务端校验附件属于当前租户/访客且未绑定，绑定到该消息，写入 `meta.attachments`；返回的会话/消息包含完整附件 URL 数组。
- 邮件渠道回复可选 `sendEmail: true`：将正文+附件链接通过 SMTP 发给联系人邮箱。

## 5. 支付 API（`server/billing.js` + lead 路由 + 前端）

服务端商品目录（价格以“分”计）：`geisha` 9800、`dusk` 10800、`mist` 8800（咖啡豆 200g，免运费）；订阅计划 `monthly` 29800（每 1 月）、`biweekly` 16800（每 2 周）。金额只信服务端，不采用前端价格。

- 配置：`settings.billing = { enabled, secretKey, webhookSecret, currency: 'cny', sandbox: true? }`，secret 加密。环境变量 `STRIPE_SECRET_KEY`、`STRIPE_WEBHOOK_SECRET` 优先于设置（lead 合并）。无 secret key 时进入 `sandbox` 沙箱支付（明确标识）。
- `POST /api/public/checkout` body `{ slug, kind: 'store'|'subscription', items?: [{ id, qty }], plan?: 'monthly'|'biweekly', customer: { email, name, phone?, address? }, note? }` → 201 `{ orderNo, order, provider: 'stripe'|'sandbox', checkoutUrl }`。
  - sandbox：`checkoutUrl = '/pay/<orderNo>'`。
  - stripe：创建 Stripe Checkout Session（`mode: payment` 或 `subscription`），`success_url = <origin>/pay/<orderNo>?session_id={CHECKOUT_SESSION_ID}`，`cancel_url = <origin>/site/<slug>?checkout=cancelled`；返回 Stripe 的 `url`。
- `GET /api/public/orders/:orderNo` → 公共订单形状 `{ orderNo, status: 'pending'|'paid'|'failed'|'cancelled', provider, amountCents, currency, items: [{ id?, name, priceCents, qty }], kind, plan?, customer: { email, name }, createdAt, paidAt, checkoutUrl? }`。
- `POST /api/public/orders/:orderNo/pay-sandbox` → 仅 sandbox+pending；标记 paid，发确认邮件，广播，返回 `{ order }`。
- `POST /api/public/orders/:orderNo/sync` → stripe 订单在支付成功页调用：用 session_id 或已存 session id 查询 Stripe，若 paid 则标记；返回 `{ order }`。sandbox 直接返回当前订单。
- `POST /api/webhooks/stripe`：原始请求体验证 `stripe-signature`（HMAC-SHA256 + 时间戳容差）；处理 `checkout.session.completed`、`payment_intent.succeeded`（如含订单号则幂等标记 paid），成功后返回 200 `{ received: true }`；签名失败 400。支付成功时（webhook/sandbox/sync 任一路径）幂等：标记订单 paid → 写确认邮件 outbox → 尝试 SMTP → 广播 `order.paid`（租户频道，可选）。
- 支付页：`/pay/:orderNo`，由前端 `Checkout.jsx` 实现（见 §9）。

## 6. 后端模块契约（各自独立文件，agents 实现）

### 6.1 `server/uploads.js`（owner: mail-uploads agent）
导出：
- `saveUpload(db, { tenantId, buffer, filename, mime, uploadedBy, maxBytes = 8 * 1024 * 1024 })` → `{ id, tenantId, name, mime, size, kind, token, storageKey, url, createdAt }`；校验大小/类型（magic bytes）；写入 `server/data/uploads/<tenantId>/<id>.<ext>`（目录自动创建，可注入 `rootDir` 便于测试）；插入 `attachments` 表（`id, tenant_id, filename, mime, size, storage_key, token, uploaded_by, created_at`）。`url` 使用 `/api/files/<id>?token=<token>`。错误抛 `Error`（带中文消息）。
- `readUpload(db, id, token)` → `{ buffer, name, mime }`；token 不匹配或不存在抛错。路径必须防目录穿越。
- `bindAttachments(db, tenantId, attachmentIds, { messageId, conversationId })` → 已绑定附件的公开数组 `[{ id, name, mime, size, url, kind }]`；校验数量 ≤6、属于租户、未绑定；不存在/已绑定抛错。也可用于发送前验证。
- `attachmentById(db, id)` 辅助。
- `parseMultipart(req, { maxBytes, maxFiles = 1 })` → `{ fields: {name: value}, files: [{ field, filename, contentType, buffer }] }`；流式解析，超限抛错（不依赖第三方库）。
- `MAX_UPLOAD_BYTES` 常量。
用临时 DB/rootDir 写单测 `server/tests/uploads.test.mjs`。

### 6.2 `server/mailer.js`（owner: mail-uploads agent）
导出：
- `sendSmtp(config, message)`：`config = { host, port, secure, user, pass, fromName, fromEmail, replyTo? }`，`message = { to, subject, html, text? }`；用 nodemailer `createTransport`；返回 `{ messageId, accepted }`；未配置或发送失败抛错。`port` 数字，`secure` 布尔（465 true，587 false）。超时 10s。
- `verifySmtp(config)`：`transport.verify()`，返回 `true` 或抛错。
- `buildInviteEmail({ inviteUrl, tenantName, inviterName, role })` → `{ subject, html, text }`。
- `buildOrderEmail({ order, tenantName, siteUrl })` → `{ subject, html, text }`（确认已支付、订单号、明细、金额、查看链接）。
- `buildTestEmail({ tenantName })` → `{ subject, html, text }`。
- 邮件 HTML 使用与产品一致的暖色/森林绿品牌调性，带纯文本回退。
单测 `server/tests/mailer.test.mjs`：可用 nodemailer 的 `streamTransport`/`jsonTransport`？不要真的发信；测试 build* 输出与未配置/template 校验；如需测 sendSmtp 可用本地假 SMTP 或注入 transport（可加可选 `transport` 参数或 `createTransport` 注入）。不要打外部网络。

### 6.3 `server/billing.js`（owner: billing agent）
导出：
- `PRICE_CATALOG`（见 §5）与工具 `priceOrder(kind, itemsOrPlan)` → `{ items: [{id,name,priceCents,qty}], amountCents, currency:'cny' }`；校验商品/计划/数量 1..99。
- `createStripeCheckout({ secretKey, order, successUrl, cancelUrl, customerEmail, currency })` → `{ id, url }`；原生 fetch `POST https://api.stripe.com/v1/checkout/sessions`，`application/x-www-form-urlencoded`，Header `Authorization: Bearer <secretKey>`、`Idempotency-Key` 可用订单号；store 模式用 `line_items[0][price_data][currency]` 等；subscription 模式 `mode=subscription` + `price_data[recurring][interval]=week|month`、`interval_count`、`line_items[0][quantity]=1`、`metadata[orderNo]`、`client_reference_id=orderNo`；成功返回 id/url，非 2xx 解析错误消息抛错。
- `retrieveStripeSession({ secretKey, sessionId })` → `{ id, status, payment_status, url?, amount_total }`；GET `https://api.stripe.com/v1/checkout/sessions/<id>`。
- `verifyStripeWebhook({ payload, signatureHeader, webhookSecret, tolerance = 300 })` → event 对象；按 Stripe 规范验证 `t=...`, `v1=...` HMAC-SHA256(`${t}.${payload}`, secret) 并做时间容差；失败抛错。
- `testStripeKey(secretKey)` → GET `/v1/account`，返回 `{ ok: true, accountId, country, mode? }`；失败抛错。
- `isStripePaidStatus(session)` 辅助：`payment_status === 'paid'` 或 `status === 'complete'` + subscription 情况（subscription checkout 的 `payment_status` 可能为 paid/no_payment_required；约定 `paid`/`no_payment_required` 且 status complete 视为已支付）。
- 所有函数允许注入 `fetchImpl` 可选参数便于测试；默认 `globalThis.fetch`。
单测 `server/tests/billing.test.mjs`：用 mock fetch 验证表单字段、签名验证（自行用 crypto 生成签名、过期时间戳失败、篡改失败）、价格目录计算。

### 6.4 `server/ai.js`（owner: ai agent）
保留并升级：`buildAiPayload(row, messages, contact)` 同步本地规则（Inbox 依赖 `{ summary, intent, sentiment, suggestions, messageCount }`，sentiment ∈ positive/neutral/attention）。新增：
- `getAiConfig(db, tenantId)`：读取 `settings.ai`，解密 `apiKeyEnc`（用 `server/secrets.js` 的 `decryptSecret`）；缺省回退环境变量 `OPENAI_API_KEY`/`ANTHROPIC_API_KEY`（仅当 provider 对应且无设置 key）；默认 `provider:'local'`, `baseUrl`（openai: `https://api.openai.com/v1`；anthropic: `https://api.anthropic.com`），`model` 默认 `gpt-4o-mini` / `claude-3-5-haiku-latest`（可被配置覆盖），`temperature:0.4`, `maxTokens:500`, `autoReply:false`, `enabled:true`，`systemPrompt` 默认中文客服助手风格。缺少 key 时 provider 视为 local。
- `getPublicAiSettings(db, tenantId)` → 脱敏 `{ enabled, provider, baseUrl, model, systemPrompt, autoReply, temperature, maxTokens, apiKeySet, source: 'settings'|'env'|'none' }`。
- `async testAiConnection({ db, tenantId, overrides })` → `{ ok:true, text, provider, model, latencyMs }`；可用 overrides 的 apiKey/baseUrl/model/provider；抛出带可读中文/上游信息的 Error。
- `async generateReply({ db, tenantId, conversationId, mode = 'suggest' })` → `{ reply, provider, model, fallback, error? }`；上下文包含联系人、最近消息、知识库文章摘要、租户名与 systemPrompt；LLM 失败/未配置 → 本地建议（`fallback: true`），但 `testAiConnection` 必须抛错。
- `async generateAutoReply({ db, tenantId, conversationId })` → 同上（更短更口语化，适合访客）；未配置时抛错或返回 fallback local；lead 在自动回复流程中调用并在失败时回退默认自动回复。
- `async generateAiPayload({ db, tenantId, conversationId })` → `{ summary, intent, sentiment, suggestions, messageCount, provider, model, fallback }`；未配置/失败时退回本地 `buildAiPayload`。`suggestions` 为 2–3 条中文回复建议数组。
- 支持 OpenAI 兼容（`POST {baseUrl}/chat/completions`，Bearer）与 Anthropic（`POST {baseUrl}/messages`，`x-api-key`，`anthropic-version: 2023-06-01`，system 单独字段）。实现超时（默认 25s，AbortController）；日志写入 `ai_events` 表（失败不抛出）。
- 可复用 `server/secrets.js` 的 `decryptSecret`；不要改 `server/secrets.js`。
单测 `server/tests/ai.test.mjs`：mock fetch 验证两种协议请求体/解析、失败回退、`getPublicAiSettings` 脱敏、`buildAiPayload` 回归。不要真实调用外部模型。

### 6.5 `server/secrets.js`（lead 实现，供上述模块使用）
导出 `encryptSecret(plain)` / `decryptSecret(value)`（AES-256-GCM，`enc:v1:` 前缀；密钥来自 `MOSS_SECRET_KEY` 或 `server/data/secret.key` 自动生成）、`isEncrypted(value)`。

## 7. 公共站点 / Widget API（lead 实现，前端按此调用）

- `GET /api/public/site/:slug` → `{ tenant: { name, slug, description, plan }, settings: { widget, workspace }, demo: slug === 'wildway' }`；未知 slug 404。
- `GET /api/public/widget/:slug/config` → `{ tenant: { name, slug }, widget: { brandName, replyTime, color, accent, greeting, introTitle, introText, quickReplies, autoReply, offlineText, showBranding } }`；保留旧 `/api/widget/config` 作为 `?tenant=` 兼容。
- `GET /api/public/widget/:slug/session?token=<visitorToken>` → `{ token, contactId, conversationId, messages: [...] }`；访客 token 不存在则新建匿名会话/联系人，返回空 messages（不落库也可，首次消息落库）；若已存在返回消息。
- `POST /api/public/widget/:slug/messages` body `{ token, name?, body?, attachments?: [ids] }` → `{ message, conversationId, visitorToken? }`；`body` 与附件至少一项；触发默认自动回复/可选 AI 自动回复（异步广播）。
- `POST /api/public/widget/:slug/typing` body `{ token }` → `{ ok: true }`，广播访客正在输入。
- `GET /api/public/widget/:slug/events?token=<visitorToken>` SSE：只推该租户+该访客会话的 `message`（`{ conversationId, message, conversation? }`）、会话状态更新等；心跳；`token` 无效 403。旧 `/api/widget/events` 可保留只按旧方式。
- `POST /api/public/widget/:slug/uploads?token=` 见 §4。
- Widget 前端生成并持久化 `visitorToken`（`crypto.randomUUID()` 可用，回退时间戳+随机），按 `slug` 隔离 localStorage key（建议 `moss.widget.${slug}.${tokenPrefix || 'visitor'}`）。

## 8. 前端路由与公共壳（lead 实现，agents 按此导出）

`src/lib/router.jsx` 将升级为 `{ path, search, navigate, params? }`；`Link` 兼容。App 路由：
- 公共：`/login`、`/register`、`/invite/:token`、`/site/:slug`、`/widget/:slug`（可重定向到 Admin 预览或只读预览；lead 处理）、`/pay/:orderNo`。
- 管理端（需登录）：`/`、`/contacts`、`/kb`、`/automations`、`/analytics`、`/settings`、`/widget`（WidgetPreview，登录态）、`/onboarding`（登录态，新建工作区）。
- `Site` 组件接收 `slug` prop：`<Site slug={...} />`；`WidgetPreview` 无参（内部读 bootstrap）；`CheckoutPage` 接收 `orderNo`；Auth 页面导出 `LoginPage`、`RegisterPage`、`InvitePage({ token })`、`OnboardingPage`。所有 Auth/Onboarding 组件不接收额外 props，成功后自行 `window.location.assign('/')`（登录/注册/创建）或按 invite 逻辑处理；失败通过 toast 或页面内提示。
- 管理端 `bootstrap.auth` 提供当前用户/租户；lead 负责 App 壳、侧边栏切换、退出登录、跳转。Agent 页面内部不要直接 `fetch('/api/auth/...')` 之外去操作整页。
- 新增全局 CSS 由页面自身 `import '../styles/xxx.css'`（Vite 支持），不要改 `main.jsx`。

## 9. 前端页面/组件约定（agents 实现）

### 9.1 Auth / Onboarding（owner: frontend-auth agent）
- 新建 `src/pages/Auth.jsx`，导出 `LoginPage`、`RegisterPage`、`InvitePage`；新建 `src/pages/Onboarding.jsx`，导出 `OnboardingPage`；新建 `src/styles/auth.css`（在 Auth.jsx/Onboarding.jsx 内 import）。
- 视觉：与现有 Moss 暖白/森林绿/珊瑚色编辑风一致，精致双栏或单卡，不使用 CSS 框架/新图标库；可用现有 `Icon`、`Logo`、`ui.jsx` 的组件。登录页展示演示账号提示与一键填入；注册页含姓名/邮箱/密码/工作区名（可选 slug，实时预览站点地址）；邀请页读 `GET /api/invites/:token`，无账号显示注册表单（姓名+密码）→ `POST /register`；已有账号提示去登录（`/login?next=/invite/<token>` 可选，但登录后能回到邀请页更好：LoginPage 读取 URL `next` 参数并登录后跳转，白名单仅站内路径）；已登录且邮箱匹配时点击“接受邀请”调用 `accept`；Onboarding 新建工作区（表单 name/slug/description），成功后跳 `/`。请求用 `api`，cookie 自动携带（lead 升级 api.js 默认 `credentials: 'include'` 可选，默认 same-origin 即可）。
- 错误展示中文；密码至少 8 位；按钮 loading 状态；响应式。

### 9.2 Site / WidgetPreview / ChatWidget（owner: frontend-site agent）
- `Site({ slug = 'wildway' })`：从 `GET /api/public/site/:slug` 读取租户与 widget；保留现有着陆页设计与所有 section；品牌文案以租户为准（demo 租户仍显示野径咖啡/WILDWAY；其它租户用 `tenant.name` 与 slug 生成的品牌标识，不出现“野径咖啡”硬编码在非 demo 场景——至少导航/页脚/聊天欢迎词）。`ChatWidget` 传 `tenantSlug={slug}`，`variant="floating"`。
- 购物车/结账：购物袋“去结算”改为打开结账表单（收货邮箱、姓名、电话/地址可选、备注），提交 `POST /api/public/checkout` `{ slug, kind:'store', items:[{id,qty}], customer }`，成功后 `window.location.assign(checkoutUrl)`。订阅计划按钮 `PLANS`: 增加“立即订阅”动作调用 `{kind:'subscription', plan}` 结账（同样需要邮箱/姓名表单；可复用结账弹层）。错误 toast 中文。保留“咨询客服”按钮/事件 `moss:open-chat`。`?checkout=cancelled` 时 toast 提示。
- `WidgetPreview`：保留预览页，`tenant` 从 `GET /api/bootstrap` 的 `auth?.tenant || workspace` 取 slug；`<ChatWidget tenantSlug={slug} ... />`；顶部链接/页脚 `/site/${slug}`；页脚收件箱链接保持 `/`。若 `/api/bootstrap` 401（未登录），跳 `/login`（或显示提示）；该页面在管理端内由 lead 路由保护，可不单独处理。
- `ChatWidget({ tenantSlug = 'wildway', variant = 'floating'|'inline', tokenKey, tokenPrefix = 'visitor', ...})`：所有接口改为 `/api/public/widget/${tenantSlug}/...`；localStorage key 含 slug；session 拉取；SSE 按租户+token；支持附件上传（`POST /api/public/widget/:slug/uploads?token=`，multipart 字段 `file`），发送 `{token, body, attachments}`；渲染 `meta.attachments`（图片缩略，文件下载 chip）；保留发送中/typing/未读/事件监听 `moss:open-chat`；颜色/文案从公共 config 读取。不要硬编码 `/api/widget/*`。保留暗色/森林绿视觉与动画；移动端全屏适配由 site.css/chat-widget.css 处理。
- 修改 `src/styles/site-landing.css`、`chat-widget.css`、`widget-preview.css` 以适配新增结账表单/附件/多租户文案；不要破坏现有响应式（已有 1020/760/560 断点）。站点 CSS 已有 `.site-plan` 等；结账弹层请使用独立类名（如 `.site-checkout*`）并写进 `site-landing.css` 或新建 `site-checkout.css` 由 Site.jsx import。

### 9.3 支付页（owner: frontend-checkout agent）
- 新建 `src/pages/Checkout.jsx`，导出 `CheckoutPage({ orderNo })`；新建 `src/styles/checkout.css` 并在 Checkout.jsx import。
- 页面独立全屏（不用管理端壳）；暖白/森林绿品牌风，展示订单号、状态徽章、商品明细、合计、支付方式（Stripe / 本地沙箱）、邮箱。加载 `GET /api/public/orders/:orderNo`。
- pending + sandbox：显示“沙箱支付”说明与按钮 `POST .../pay-sandbox`（loading、成功后刷新为 paid）；pending + stripe：显示跳转 Stripe 的按钮（`order.checkoutUrl` 或初始化时返回的 URL：GET 订单需含 `checkoutUrl` 可选；若没有，可通过 URL 的 `session_id` 调 `/sync`；lead 会在公共订单 GET 中尽量返回 Stripe 的 checkoutUrl 字段）；同时提供“我已完成支付，刷新状态”调用 `/sync`；每 3–4 秒轮询订单（页面可见时）直到 paid。paid：成功状态 + 订单明细 + 邮件确认提示（若 outbox 未配置 SMTP 提示“已记录，配置 SMTP 后可在设置中查看”，由 lead 返回 `emailQueued` 可选）。failed/cancelled：说明与返回商城按钮 `/site/<slug>`；订单中保留 `slug` 字段便于返回。
- 响应式、错误/404 状态；使用现有 `Icon`、`Logo` 可选；toast 用 `ui.jsx` 的 ToastHost 或页面内消息（若用 ToastHost 需在页面内渲染）。`POST /api/public/orders/:orderNo/sync` 与 `GET` 返回形状见 §5。

### 9.4 Settings（owner: frontend-settings agent）
- 修改 `src/pages/Settings.jsx`：保留现有 tabs（general/widget/team/canned）与所有功能；新增 tabs：`ai`（AI 助手）、`email`（邮件）、`billing`（支付）——或用“集成”分组呈现，但必须能配置并测试全部集成。更新 `TABS` 常量与内容渲染。
- AI：provider 选择 `local|openai|anthropic`、baseUrl、model、API Key（密码输入；已保存时 placeholder 显示掩码/“已保存”，留空不覆盖，可清除）、systemPrompt、autoReply 开关、temperature/maxTokens 可选。保存 PATCH `/api/settings/ai`；测试按钮 POST `/api/integrations/ai/test` 展示返回文本/延迟/模型或错误。说明未配置时回退本地规则。
- 邮件：SMTP host/port/secure/user/pass/fromName/fromEmail/replyTo、enabled；`passSet`、清除密码；保存 PATCH `/api/settings/email`；测试发信 POST `/api/integrations/email/test` {to}；展示入站 webhook 地址（`POST /api/email/inbound/<inboundToken>`，token 来自 bootstrap settings.email.inboundToken，可复制），以及最近 outbox（GET `/api/email/outbox`，状态 queued/sent/failed、错误信息、重试可用 `POST /api/team/:id/resend` 不适用于 outbox；只需展示）。提示未配置 SMTP 时邮件入 outbox 不会真实送达。
- 支付：Stripe secretKey（掩码）、webhookSecret（掩码）、currency 显示 CNY、enabled；`secretKeySet/webhookSecretSet`；保存 PATCH `/api/settings/billing`；测试 POST `/api/integrations/stripe/test`；说明 webhook 地址 `POST /api/webhooks/stripe` 与沙箱回退（未填 key 时订单走本地沙箱，可在 `/pay/<orderNo>` 模拟支付）。不要在前端出现明文密钥回显。
- 团队（team）：邀请成员 `POST /api/team` 返回 `{member, inviteUrl, email}`；成功后显示 toast + 可复制的邀请链接（SMTP 未配置/发送失败时特别提示“邮件未发出，请复制邀请链接”）；成员列表显示 `待接受` 状态（`member.status === 'invited'`），提供“重新发送邀请”按钮 POST `/api/team/:id/resend`；保留角色/在线切换（仅 active 成员）；不能把 invited 成员算作在线。admin 账号自身成员显示“我”。更新 team 计数/空状态。
- 现有 `pages-settings.css` 可追加新样式（或新建 `settings-integrations.css` 在 Settings.jsx import）；保持响应式。Settings 依赖 `boot.auth`（当前用户/租户）显示当前账号与租户 slug；保留工作区设置中 slug 字段编辑。
- 不修改其它文件；如需要在 Inbox 展示 AI 状态，不改 Inbox（由 lead 处理）。

### 9.5 Inbox（owner: frontend-inbox agent）
- 修改 `src/pages/Inbox.jsx` + `src/styles/inbox.css`（如需新增 `src/styles/inbox-attachments.css` 可自行 import）。
- 附件：composer 增加回形针按钮（`Icon name="paperclip"`）与隐藏 `<input type="file" multiple accept="image/*,.pdf,.txt,.csv,.zip">`；选择后立即上传到 `POST /api/uploads`（用 lead 升级后的 `api.js`，支持 `api(path, {method:'POST', body: FormData})` 不做 JSON 序列化；或自行使用 fetch + `credentials:'same-origin'`）；显示上传中/失败/待发送附件 chips（可移除），单次最多 6 个、每个 ≤8MB；发送时 body 加 `attachments: [ids]`；发送中禁用；消息气泡渲染 `meta.attachments`（图片网格/文件下载 chip；若同时有 `meta.image` 兼容旧数据）；访客消息中的附件同样展示。回形针在 note 模式下可禁用或允许（内部备注也可带附件，允许即可）。上传失败 toast 中文。
- 邮件渠道：当 `conversation.channel === '邮件'` 或 `contact.email` 存在时，composer 增加“通过邮件发送”选项（默认对邮件会话开启；对网站聊天可选开启并附提示）；发送 body 加 `sendEmail: true`；成功 toast 提示“已发送邮件”（后端返回的 message.meta.email 可显示状态）；AI 建议/备注模式不发送邮件（note 强制 internal，不带 sendEmail）。
- 会话列表/侧栏：处理 `channel === '邮件'` 的展示（`ChannelIcon` 的 name 传 `email` 或现有映射；`ui.jsx` 已支持 email 则直接用）；AI card 元信息将“规则引擎不上传对话内容”改为按返回 provider/model 显示（`ai.provider && ai.provider !== 'local'` → “由 <model> 生成”），保持旧字段兼容；若 AI 接口返回 fallback/error 用现有提示。
- 保持现有 1000+ 行功能不回退；纯增量修改；构建前仔细检查 JSX/括号。不要改 `ui.jsx`/`Icon.jsx`；需要新图标用已有名称（paperclip、upload 暂无 upload？lead 已补 upload/ logout/key/creditCard/receipt 等，使用前检查 Icon.jsx）。

## 10. 测试与交付

- 每个后端 agent：`server/tests/<module>.test.mjs` 用 `node:assert/strict` + 临时文件，不访问外网（fetch 注入 mock），报告运行命令与结果。
- 前端 agent：提交前用 `node --check` 不适用于 JSX；可运行 `npx vite build --outDir /tmp/build-<name> --emptyOutDir false`？不要；lead 统一构建。至少自查 import/导出名、未闭合 JSX、依赖的 API 路径与字段。
- 完成后 `team_task_update` complete，并给 lead 发消息：改动文件、接口假设、未完成/风险、自测结果。
- 验收：登录注册与租户隔离；多工作区切换；邀请/接受邀请/重发；SMTP 测试（mock 或真实配置时）；附件上传/发送/下载（图片+文件，越权 token 拒绝）；Widget 访客聊天+附件+SSE；Site 下单 → 沙箱支付/Stripe 测试 → 支付成功页 → 订单邮件 outbox；AI 配置测试与 Inbox AI 建议（无 key 回退本地）；Inbox 邮件渠道回复；移动端不溢出；构建成功；演示数据重置。
