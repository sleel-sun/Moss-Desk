# Moss Desk · 客服工作台

一个可运行的类 Crisp 客服系统：**共享收件箱 + 联系人 + 知识库 + 自动化 + 数据洞察 + 多网站访客聊天组件 + 品牌演示商城**，并补齐了**真实登录鉴权、多租户、附件上传、SMTP 外部邮件、Stripe 支付接入与外部大模型调用**，同时提供 **完全原生的 Android APK / iOS IPA 客服客户端**（Java + Android 原生 View / Objective-C + UIKit，不内嵌 WebView、不加载网页页面，直连 `/api/*` 与 SSE，含原生文件上传/下载、服务器地址设置与自建消息推送）。

界面语言为简体中文，视觉沿用苔绿 / 奶油纸感 / 珊瑚橙的编辑设计体系；示例内容以虚构咖啡品牌「野径咖啡 Wildway Coffee」呈现，正式工作区可完全替换为自己的品牌与网站。

> 这是一套可本地运行、可注册新租户、可对接到真实外部服务的完整应用，而不是只做界面的静态原型。外部服务需要填入你自己的密钥/服务器信息后才能联调；没有密钥时，AI、邮件与支付会各自走本地规则或沙箱模式，不影响系统其余部分使用。

> **外网入口**：<https://moos.rust.eu.org/>　·　后台 <https://moos.rust.eu.org/login>　·　客户端下载 <https://moos.rust.eu.org/download>　·　公开注册已关闭（仅限邀请加入），管理员账号由部署者保管，登录后可在 **设置 → 账号资料与密码** 修改邮箱与密码。

![登录页](docs/screenshots/login.png)

## 快速开始

```bash
# 环境：Node.js >= 22.5（需要内置 node:sqlite），本机验证使用 Node 24.24
npm install
npm --prefix server install     # 仅一个服务端依赖：nodemailer
npm run build                   # 构建前端到 dist/
npm start                       # 启动服务，默认 http://127.0.0.1:4310

# 打开 http://127.0.0.1:4310
# 本地开发默认开放注册，可直接在 /register 创建工作区；正式部署见 deploy/README.md
```

- 可通过环境变量 `PORT`（默认 `4310`）、`HOST`（默认 `0.0.0.0`）、`MOSS_DB_PATH`、`MOSS_DATA_DIR`、`MOSS_UPLOAD_DIR` 调整端口、监听地址、数据库、上传目录；`MOSS_ALLOW_REGISTRATION`（默认 `1`；`deploy/serve.sh` 默认为 `0`）控制是否开放公开注册，关闭后仅能通过邀请加入。
- 首次启动且数据库为空时自动建库并写入演示租户「野径咖啡」（含演示账号 `lin@wildway.coffee` / `wildway123`）；正式环境的数据库文件不入库（`server/data/*.db` 已忽略），由部署机本地保存。
- 重置演示数据：仅当前工作区为演示租户时，设置页会显示「重置全部演示数据」（或登录后 `POST /api/reset`）。彻底清库：停服后删除 `server/data/moss.db*` 与 `server/data/uploads/`，重启会重新播种演示数据，请谨慎操作。
- 上传文件位于 `server/data/uploads/<租户>/`；加密密钥位于 `server/data/secret.key`（不要提交到公开仓库）。
- 当前工作目录的 `node_modules` 软链到共享依赖目录；迁移到别处后执行上面的两条 `npm install` 即可。

## 部署与后台常驻

本机已部署为后台常驻服务并配置开机自启（当前用户 crontab `@reboot` + 每 2 分钟健康看门狗；详细说明见 [deploy/README.md](deploy/README.md)）：

```bash
./deploy/serve.sh status     # 查看进程 / 端口 / 健康检查 / 自启状态
./deploy/serve.sh restart    # 重启（更新代码后）
./deploy/serve.sh logs       # 查看 logs/server.log 最近 80 行
./deploy/serve.sh install    # 自启条目丢失时重新安装并启动（幂等）
```

- 当前监听 `0.0.0.0:4310`：本机 <http://127.0.0.1:4310>，局域网 <http://192.168.33.222:4310>，外网 <https://moos.rust.eu.org/>（由部署环境的反向代理 / 隧道转发到本机 4310，该层配置不在本仓库内；`http://` 会自动 301 到 `https://`）。
- 本机正式环境：`deploy/serve.sh` 默认设置 `MOSS_ALLOW_REGISTRATION=0`（关闭公开注册，仅邀请加入）；当前工作区为「客服工作台」（slug `support`），管理员示例账号 `admin@example.com`（密码不写入仓库，登录后请在 设置 → 账号资料与密码 修改）。旧演示账号与演示数据已清除，备份保留在本地 `backups/demo-20261228/`（不入库）。
- 进程、日志与锁分别在 `logs/`：`server.log`、`server.pid`、`cron.log`。
- 服务异常退出（包括被 `kill -9`）后，看门狗会在 2 分钟内自动拉起。
- 迁移到有 root 的机器时，等价操作为在项目根目录执行 `node server/index.js`（可交给 systemd 托管）。

## 页面入口

| 路径 | 页面 | 说明 |
| --- | --- | --- |
| `/login`、`/register` | 登录 / 注册 | 账号密码登录、创建工作区；公开注册关闭时注册页展示「仅限邀请加入」，登录页不再显示演示账号与注册入口 |
| `/invite/:token` | 接受邀请 | 受邀成员设置姓名与密码后加入对应工作区 |
| `/` | 收件箱 Inbox | 三栏工作台：会话列表 / 对话线程 / 访客资料与 AI 辅助 |
| `/orders` | 订单 | 后台订单列表：按状态筛选、搜索、已收金额统计；Ypay 确认到账后实时刷新，可一键打开对应聊天 |
| `/contacts` | 联系人 | 搜索、标签筛选、资料编辑、客户详情、历史对话、发起对话 |
| `/kb` | 知识库 | 分类、搜索、文章阅读、反馈条、新建/编辑/发布草稿 |
| `/automations` | 自动化 | 规则卡片、启停、运行与转化数据、模板新建流程 |
| `/analytics` | 数据洞察 | 7/30 天趋势、KPI、渠道占比、热门话题、团队表现、CSV 导出 |
| `/settings` | 设置 | 工作区、聊天组件、网站与嵌入、AI 助手、邮件、支付、团队成员、快捷回复、通知/重置 |
| `/site`、`/site/:key` | 品牌官网 | 演示品牌落地页（商品、订阅、FAQ、购物袋）与悬浮聊天组件；每个网站有自己的 key，正式工作区默认网站 key 为 `support` |
| `/widget`、`/widget/:key` | 组件预览 | 模拟浏览器内的内联聊天组件、实时预览与访客会话重置；`/widget/:key` 预览指定网站自己的组件配置，新增网站不再默认落到演示咖啡站 |
| `/embed/:key` | 嵌入页 | 供 `/embed.js` 以 iframe 方式加载的透明聊天组件页 |
| `/pay/:orderNo` | 收银台 | 订单确认、Stripe Checkout 跳转或本地沙箱支付、支付结果同步 |
| `/download` | 客户端下载 | Android APK / iOS IPA 下载页：实时读取安装包信息（版本、大小、SHA-256、更新时间），按设备给出安装指引与常见问题 |

客户端入口还有三处：登录/注册页的「客服移动客户端」条（未登录即可见：Android APK → `/download#android`、iOS IPA → `/download#ios`、安装说明 → `/download`）；登录后工作台侧边栏的「下载客户端」；设置页头部的「下载手机客户端」按钮。

## 真实能力

### 登录鉴权
- 邮箱 + 密码注册/登录；密码以 `scrypt` 加盐哈希保存，会话 Cookie 为 `HttpOnly; SameSite=Lax`，会话落库 30 天。
- 注册时自动创建个人账号、新工作区（租户）、默认设置、默认网站与初始快捷回复。公开注册由 `MOSS_ALLOW_REGISTRATION` 控制（默认开启；`deploy/serve.sh` 默认关闭），关闭后 `/api/auth/register` 返回 403、登录/注册页自动隐藏演示账号与注册入口，但邀请链接加入不受影响。
- 支持登出、`/api/auth/me`、切换工作区（同一账号加入多个租户）；登录后可在 **设置 → 账号资料与密码** 修改姓名、登录邮箱与密码，改密后其他设备上的旧会话立即失效。
- 团队成员可生成一次性邀请链接（7 天有效）；受邀者打开 `/invite/:token` 设置姓名和密码即可加入工作区；支持重发邀请、调整角色、移除成员（禁止移除自己）。
- 未登录访问工作台会被重定向到 `/login?next=…`，登录后回到原路径。

### 多租户
- 所有业务数据（会话、消息、联系人、文章、自动化、快捷回复、网站、设置、团队、订单、上传文件、发件记录）都按 `tenant_id` 隔离。
- 一个用户可以属于多个工作区，顶栏/侧栏的工作区选择器可以切换；访客组件、嵌入页和收银台都通过网站 key / 订单号公开访问，不暴露后台数据。
- 已验证：新租户注册后只看到自己的会话与联系人；访问其他租户的会话/联系人返回 404。

### 多网站与嵌入
- 一个工作区可同时服务多个网站（设置 → 网站与嵌入 → 新增网站）；每个网站拥有独立的 key、名称、描述、域名白名单、会话计数与组件覆盖项（品牌名、欢迎语、配色）。
- 嵌入代码：`<script src="https://moos.rust.eu.org/embed.js" data-site="你的网站key" async></script>`（本地开发可用 `http://127.0.0.1:4310/embed.js`；设置页复制出的地址跟随当前访问域名，从外网地址打开后台时会自动生成为 `https://moos.rust.eu.org/embed.js`）；脚本在宿主页面注入浮动气泡，以 iframe 加载 `/embed/:key`，窗口大小变化时自适应高度。
- 脚本也可以带 `data-position="left"`、`data-color`、`data-bg` 做基础定制；加载后暴露 `window.MossWidget.open()` / `close()` / `toggle()` / `isOpen()` 以及 `site`、`origin`，可在自己的按钮里手动开关面板。
- 域名白名单：留空 = 不限制；填写 `shop.example.com, *.example.com` 后，仅这些来源的宿主页面可以加载该网站的组件配置与发送访客消息，其他来源返回 403 `DOMAIN_NOT_ALLOWED`。
- 每个网站的访客消息在收件箱里会带上对应网站标记；右侧资料卡和会话属性可区分来源网站。
- 每个工作区初始只有一个默认网站（key 为工作区 slug，如演示租户为 `wildway`、正式工作区为 `support`）；在设置页可新建/编辑/删除网站并复制嵌入代码。

### 附件上传
- 收件箱输入框与访客聊天组件都支持附件：图片（PNG / JPEG / WebP / GIF）与 PDF，单文件最大 8 MB，单条消息最多 6 个。
- 上传走 `multipart/form-data`；服务端按 magic bytes 校验类型、限制大小并重命名存储；附件与消息绑定后随消息一起展示（图片预览、文件下载）。
- 客服和访客都可以发送附件；消息发送后附件不可单独修改。上传文件下载走鉴权接口，不属于当前租户的文件不可访问。

### 外部邮件
- SMTP 配置（设置 → 邮件）：主机、端口、TLS、用户名、密码（AES-256-GCM 加密入库）、发件名、发件邮箱、回复地址、总开关；支持「发送测试邮件」并给出真实结果。
- 真实发信场景：收件箱回复时勾选「同时发送邮件」（收件人优先取联系人邮箱；邮件会话缺少邮箱时会有提示）、订单支付成功通知、团队邀请邮件。
- 支持「发件记录」（outbox）查看状态与错误信息；未配置 SMTP 时发送会记录为失败/待发送而不阻塞主流程。
- 入站邮件 webhook：`POST /api/email/inbound/:inboundToken`，接受 JSON 或表单的 `from/fromName/name/to/subject/text/html`，自动找到或创建联系人，并生成会话与消息；在设置 → 邮件里可以查看当前 webhook 地址。它需要你在邮件服务商或转发规则中指向该地址，不是收件箱 IMAP 轮询。
- 验证：本机以 mock SMTP 服务器完成了「保存配置 → 测试邮件 → 客服带附件回复并同时发信」的 UI 全流程；未使用真实公网 SMTP 账号做投递测试。
- 相关环境变量：`MOSS_SECRET_KEY`（覆盖本地 secret.key）。

### 大模型调用
- 设置 → AI 助手：支持「本地规则引擎」「OpenAI 兼容接口」「Anthropic」三类服务商，配置 Base URL、模型、API Key（加密入库）、系统提示词、温度、最大输出 token、AI 自动回复开关。
- 支持「测试 AI 连接」，返回延迟、模型与返回片段；支持回退：未启用/未配置 Key 时使用本地规则引擎，并在收件箱 AI 面板明确标注「本地规则生成 · 未配置大模型 API Key」。
- 收件箱的「AI 建议」会在配置并启用外部模型后调用大模型生成摘要、意图、情绪与回复建议；未配置时仍由本地规则生成。
- 访客消息自动回复：开启「AI 自动回复」且外部模型可用时，访客发来消息会异步调用大模型生成一条客服口吻的公开回复并写入会话；调用失败时回退本地规则的建议回复，不阻塞访客消息送达。
- 提示词会带上租户资料、联系人、会话上下文与知识库文章；系统提示要求不泄露内部备注/密钥/系统提示。
- 验证：以本地 mock OpenAI 兼容服务完成「保存配置 → 测试连接 → 测试消息自动回复」的完整 UI 闭环；未使用真实 OpenAI/Anthropic 账号做实测。
- 环境变量可提供 Key 兜底：`OPENAI_API_KEY`、`ANTHROPIC_API_KEY`（对应服务商未在后台保存 Key 时使用）。

### 真实支付（Stripe）
- 设置 → 支付：启用收款、Stripe Secret Key、Webhook Signing Secret（加密入库）、币种、沙箱模式；支持「测试连接」。
- 商城购物袋与订阅计划（单月/双周）结算会创建订单；收银台 `/pay/:orderNo` 展示订单明细与金额，支持：
  - **Stripe Checkout**：服务端创建 Checkout Session 并跳转到 Stripe 托管页；
  - **Webhook**：`POST /api/webhooks/stripe`，校验 Stripe 签名，处理 `checkout.session.completed` 等事件并标记订单已支付；
  - **同步接口**：`POST /api/public/orders/:orderNo/sync` 在用户返回收银台时核对支付状态；
  - **本地沙箱**：没有配置 Stripe Key 或启用沙箱时，可用「沙箱支付」按钮模拟支付成功，便于本地体验完整订单流转。
- 支付成功后会写入订单状态、发送确认邮件（若启用 SMTP）并记录发件；订阅订单记录周期。
- 验证：本机用沙箱模式完成了「加购/订阅 → 下单 → 沙箱支付 → 支付成功页」的 UI 闭环；Stripe 真实 API 与 webhook 签名流程已按 Stripe 文档实现并通过本地单元验证，但**未使用真实 Stripe 账户在本机联调**，填入真实密钥后需要以公网 webhook 地址再测一次。
- 环境变量可覆盖：`STRIPE_SECRET_KEY`、`STRIPE_WEBHOOK_SECRET`。

### 真实支付（Ypay 收款与聊天发单）
- 设置 → 支付：填写 Ypay 商户号（`pid`）、商户私钥（AES-256-GCM 加密入库）、网关地址与商户名称；保存时自动拉取平台公钥并记录指纹，支持「保存并测试连接」（调用 Ypay 查单接口验证密钥对）。回调地址为 `https://<后台域名>/api/webhooks/ypay`。
- 设置 → 商品与价格：管理聊天发单商品（名称、说明、价格、图片、排序、上下架）；价格以「分」存储、界面按元输入，范围 0.01–1,000,000 元。
- 收件箱输入框旁的「商品订单」：客服选择商品与数量后发送订单卡片。服务端按当前商品价快照计价并调用 Ypay `create` 生成收银台链接（`cashier.php?trade_no=…`），卡片展示商品明细、合计、订单号、待支付状态，以及「打开支付页 / 复制支付链接」。商品下架、订单超额或未启用 Ypay 时会给出明确提示。
- 客户完成支付后，Ypay 回调 `GET/POST /api/webhooks/ypay`（验签 + 商户号/金额核对 + 幂等）将订单置为 `paid`：
  - 聊天窗口：订单卡片立即变为「已支付」，经 SSE `conversation.updated` / `order.updated` 同步给客服端与访客组件；
  - 后台订单页 `/orders`：监听 SSE `order.paid` 实时刷新列表与统计（待支付/已支付/已收金额），无需手动刷新；也可从订单行一键打开对应聊天；
  - 兜底：等待支付的访客组件与订单页在页面可见时会定时刷新。
- 验证：以本机 Ypay 网关 + 真实商户密钥完成「后台配置 → 商品创建/改价 → 聊天发单 → Ypay 后台确认到账 → 聊天卡片与后台订单页同步已支付」的端到端验证（本机联调方式见 `deploy/ypay/NOTES.md`）。
- 支付成功回跳：聊天订单的支付页不再跳到内置演示商城（`/site/:key`）。已支付 / 失败 / 取消面板的主按钮为「返回聊天窗口」：优先关闭支付标签页回到原聊天窗口；浏览器不允许关闭时跳到该网站「允许域名」配置的商户站点（如 `ifcipa.eu.org`、`apstore.eu.org`）；未配置域名的站点（如 `support`）不渲染任何商城链接，只提示手动关闭标签页。页头品牌与页脚链接同样指向商户站点，`GET /api/public/orders/:orderNo` 新增 `returnUrl` 字段（由网站允许域名推导，无域名时为空串）。

## 移动客户端（Android APK / iOS IPA · 原生 App）

两个客户端都是**完全原生的独立 App**：Android 用 Java + 平台 View（无 AndroidX/Gradle，沿用 aapt2→javac→d8→apksigner 构建链），iOS 用 Objective-C + 编程式 UIKit（Theos clang-ios 交叉编译）。**不内嵌 WebView / WKWebView，不加载 `/`、`/inbox` 等任何网页页面**，也不再打包 `moos-bridge.js`；所有页面由原生 UI 绘制，直接调用服务端 `/api/*`（Cookie 会话）与 SSE，数据与网页端实时同步。完整契约见 [`docs/NATIVE_APP_CONTRACT.md`](docs/NATIVE_APP_CONTRACT.md)。

| 项目 | Android | iOS |
| --- | --- | --- |
| 安装包 | `public/downloads/moos-desk-android.apk` · 320937 B | `public/downloads/MoosDesk-iOS-unsigned.ipa` · 637653 B |
| SHA-256 | `c654ff56f7f5636baf28e97e600c519bcb12f792be1ddb25fcc2aff546fe42a4` | `e666558bb37f2a4dd4e755346b7a99d0728573e8a112a22e7360f61cee471b78` |
| 包名 / 版本 | `com.moosdesk.cs` · 1.0.0 (1)，显示名「Moss Desk 客服」 | `com.moosdesk.cs` · 1.0.0 (1)，显示名「客服工作台」 |
| 系统要求 | Android 7.0+（minSdk 24 / targetSdk 35） | iOS 15.0+，arm64，iPhone + iPad |
| 签名与分发 | debug keystore（`CN=PCR532`，v1 文件 + v2/v3），可直接安装 | ad-hoc 签名的**未签名 IPA**，需 AltStore / Sideloadly / 爱思助手 / TrollStore 等自签后安装 |
| 源码与构建说明 | [`clients/android/README.md`](clients/android/README.md) | [`clients/ios/README.md`](clients/ios/README.md) |

说明：Android 端未引入第三方库；iOS 端未链接 `WebKit.framework`，二进制与源码均不含 WebView/WKWebView/UIWebView 引用（`clients/ios/verify.sh` 做静态断言）。

**客户端能力**（两端均已实现，Android 在模拟器上做过端到端联调；iOS 无运行时，以编译 + 静态审查验证）

- **原生登录与服务器地址**：登录页可直接修改服务器地址（默认 `https://moos.rust.eu.org`，支持自托管/内网 `http(s)` 地址），登录后可选择/切换工作区；「我的 → 服务器地址」随时更改。登录态是服务端 HttpOnly Cookie，401 自动回到登录页。
- **会话（收件箱）**：底部导航「会话」，筛选「全部 / 我的 / 未读 / 已解决」、按网站筛选、关键词搜索、未读数、下拉/按钮刷新，并订阅 `GET /api/events` SSE 实时更新（新消息、会话变更、重置、测试推送，断线指数退避重连）。
- **会话详情**：访客 / 客服 / 内部备注 / AI / 系统消息原生气泡；图片附件异步加载可点开查看，文件卡片可打开/下载；回复支持文字、内部备注模式、附件（相机 / 相册 / 文件）、快捷回复弹层、AI 助手弹层（摘要、意图、情绪、建议回复）；可改状态 / 优先级 / 负责人 / 标签 / 星标、标记已读；服务端启用邮件时显示「同时发送邮件」开关；实时追加去重、键盘避让、发送失败保留草稿。
- **联系人**：列表（搜索、标签筛选、统计）、详情（资料、标签、备注、历史会话）、新建、编辑、从联系人发起会话。
- **知识库**：文章列表（分类、搜索、草稿标记）、原生 Markdown 阅读（标题、列表、粗体、行内代码、代码块、引用、链接）、新建 / 编辑 / 保存草稿 / 发布、删除（确认弹窗）。
- **数据洞察**：7 / 30 / 90 天 KPI 与环比、原生折线/柱状趋势图（Android Canvas / iOS CoreGraphics，带坐标轴与图例）、渠道、热门话题、团队表现。
- **我的 / 设置**：个人资料（姓名、邮箱）、修改密码、工作区切换与新建、团队成员（只读）、自动化（列表、启停、从模板新建）、快捷回复（新增 / 删除）、消息通知（推送开关、发送测试通知、连接状态）、服务器地址、关于、退出登录。
- **文件与拍照上传**：会话回帖时可调用相机拍照，或从相册、系统文件选择器挑附件，multipart 上传到 `POST /api/uploads` 后随消息发出。
- **附件与导出**：对话附件、访客上传文件可直接打开或保存（Android 走 `LocalFileProvider` / 系统下载目录，iOS 走系统分享 / 「文件」）；APK 链接可下载并拉起系统安装器（Android）。
- **消息推送（MOSS PUSH v1，自建、不依赖 FCM）**：访客新消息由服务端写入 `push_events`（保留 7 天、每租户上限 500 条）。Android 登录后由 `PushService` 前台服务建立 `GET /api/client/push/stream` SSE 长连接（`?since=` / `Last-Event-ID` 断点续传 + 去重，2→30s 退避重连），前台且正在查看该会话时不打扰，后台或其他会话弹系统通知，点击通知经 `conversation_id` 深链直达会话（原生路由，不再经 Web 桥接）。iOS 由原生 `MoosPushManager` 负责设备注册、APNs token 上报（`POST /api/client/push/apns-token`）与通知点击跳转；未配置 APNs 时保持前台提醒与测试通知能力。登录态变化（登出、切工作区、换账号）会先停止推送并注销旧设备 token。契约细节见 [`docs/PUSH_CONTRACT.md`](docs/PUSH_CONTRACT.md)。
- **安全范围**：不引入网页端以外的账号体系，登录态仍是服务端 Cookie；不加载任何远程网页。

**消息推送管理**

- 工作台 **设置 → 常规设置 → 移动客户端推送**：查看已绑定设备（平台、名称、版本、最近在线、APNs 状态、当前设备标记），逐台启停推送、移除设备、刷新列表或发送测试通知；最多绑定 20 台设备。
- 服务端 APNs 配置：`MOSS_APNS_KEY`（PEM 内容，支持 `\n` 转义）或 `MOSS_APNS_KEY_PATH`，加上 `MOSS_APNS_KEY_ID`、`MOSS_APNS_TEAM_ID`（可选 `MOSS_APNS_BUNDLE_ID`、`MOSS_APNS_HOST_SANDBOX` / `MOSS_APNS_HOST_PRODUCTION`）。三项齐备时 `apnsConfigured=true`，缺任一项不影响 Android、Web 与设置页使用。`deploy/serve.sh` 不读取 `.env`，需在启动命令前传入环境变量，例如 `MOSS_APNS_KEY_PATH=/path/AuthKey.p8 MOSS_APNS_KEY_ID=... MOSS_APNS_TEAM_ID=... deploy/serve.sh restart`。
- iOS 若要真正接收 APNs，需要用带推送权限的 Apple 开发者签名重签并重新打包（当前未签名 IPA 的 ad-hoc 签名不含 APNs 权限）；真实设备推送在交付时未验证，见「已知边界」。

**安装说明**

- **Android**：在 `/download` 下载 APK（或直接 `curl -fLO https://moos.rust.eu.org/downloads/moos-desk-android.apk`），系统提示时允许「安装未知来源应用」；首次打开在登录页确认服务器地址、选择工作区后登录，之后可在「我的 → 服务器地址」修改。
- **iOS**：在 `/download` 保存 `MoosDesk-iOS-unsigned.ipa`，用自签工具注入个人 Apple ID 后安装；完成后到「设置 → 通用 → VPN 与设备管理」信任对应证书再打开。首次打开在登录页填写服务器地址、选择工作区即可。

**重新构建**（详见各客户端 README；工具链不随仓库提交）

```bash
# Android：JDK 17 + Android build-tools 35（aapt2 / d8 / zipalign / apksigner），无需 Android Studio / Gradle
cd clients/android && ./build.sh

# iOS：Linux 上交叉编译 Objective-C + ld 链接 + ldid ad-hoc 签名的未签名 IPA，无需 Xcode
cd clients/ios && ./build.sh
```

构建产物会写回 `public/downloads/`，`npm run build` 时同步到 `dist/downloads/`；下载页与 `/api/public/clients` 读取的是 `dist/downloads/` 的实时 `stat`（版本、大小、SHA-256、修改时间），**替换安装包后必须重新执行 `npm run build`**（或手动拷到 `dist/downloads/`），否则下载页仍显示旧包信息。

## 原有核心功能（保留并增强）

### 收件箱
- 会话列表：未解决 / 我的 / 未读 / 已解决筛选，关键词搜索，未读计数、优先标记、归属人、最后消息摘要。
- 对话线程：访客 / 客服 / AI 气泡区分，图片与附件消息，已送达状态，日期分隔，输入中状态（SSE）。
- AI 辅助：对话摘要、意图、情绪、建议回复；配置外部模型后由大模型生成，否则本地规则；一键填入输入框。
- 回复工具：快捷回复弹层、AI 建议弹层、内部备注（访客不可见）、`Enter` 发送 / `Shift+Enter` 换行、附件、同时发送邮件。
- 会话属性：状态（待回复 / 等待客户 / 已解决）、优先级、负责人、星标、标签、客户备注。
- 新建对话：搜索联系人、填写主题与渠道后创建并打开。
- 右侧资料卡：联系人信息、来源网站/页面、标签、历史对话、备注编辑、会话元信息。
- 实时同步：所有写入经 SSE 广播到其他页面与访客组件。

### 联系人
- 统计卡（总联系人、活跃、企业客户、新增）。
- 搜索、标签筛选、表格选择行；移动端隐藏次要列并自适应。
- 详情侧栏：基础资料、累计消费、订单数、标签、备注编辑、历史对话跳转。
- 新建联系人、编辑资料、从联系人「发起对话」。

### 知识库
- 分类导航与文章列表（含草稿标记）、全文搜索、排序（最近更新 / 阅读最多）。
- 阅读视图：面包屑、分类、摘要、作者、正文小节、阅读量、有用率反馈条。
- 新建文章、编辑、保存草稿、发布；草稿单独标识。

### 自动化
- 5 条预置规则（新访客欢迎语、离线留言收集、高价值优先分派、首响超时提醒、满意度调研）。
- 启停开关、运行次数 / 转化率、步骤可视化（触发器 / 消息 / 延迟 / 动作 / 条件 / 标签）。
- 从 3 个模板新建流程，自动生成步骤与图标。
- 注意：自动化页目前是规则配置与可视化展示；实际访客自动回复由「AI 自动回复」与本地规则实现，这两者暂未打通成通用工作流引擎。

### 数据洞察
- 7 天 / 30 天范围切换，4 个 KPI（对话总量、解决率、满意度、首次响应）与趋势线。
- 对话趋势折线图（悬停提示、峰值点、范围提示）。
- 渠道占比环形图、热门话题 Top 5、团队表现（处理量 / 首响 / 满意度 / 解决率）。
- 导出 CSV（当前范围）、加载骨架与错误重试。
- 说明：部分满意度/首响/趋势数据仍为演示统计，不完全来自真实事件。

### 设置
- 工作区资料：名称、地址 slug、简介、时区、语言、品牌色等。
- 聊天组件：开关、位置、欢迎语、标题、离线提示、配色、按钮文案，带实时预览。
- 网站与嵌入：新增/编辑/删除网站、域名白名单、复制嵌入代码与 iframe 链接、按网站预览。
- AI 助手、邮件、支付：见「真实能力」。
- 团队成员：邀请成员（生成邀请链接并发送邮件）、角色、在线状态、重发邀请、移除成员。
- 快捷回复：新增、编辑、删除。
- 通知开关与重置当前工作区演示数据（二次确认）。

### 演示商城 + 访客聊天组件
- 完整商城落地页：品牌导航、Hero、滚动跑马灯、咖啡豆系列、冲煮指南、山野订阅、品牌故事、FAQ、页脚与购物袋抽屉。
- 购物袋：加购、数量增减、小计、免运费提示；订阅计划可切换单月 / 双周价格；Newsletter 订阅反馈。
- 悬浮聊天组件：打招呼 teaser、在线状态、开场卡片、快捷问题、文字聊天、自动回复、附件、SSE 实时接收客服回复、关闭后保留会话、未读提醒。
- 内联聊天组件：在 `/widget` 模拟浏览器中直接体验，并可重置访客会话；`/widget/:key` 可预览指定网站。
- 组件主题、文案、品牌名会读取所在网站的覆盖配置；工作区默认值来自设置。
- 网站消息与收件箱双向实时互通：访客发消息 → 收件箱出现新会话；客服回复 → 网站气泡即时出现；AI 自动应答/本地自动回复作为「自动回复」显示；可带附件。

## 技术架构

```
├─ index.html                  Vite 入口（含字体预加载、favicon）
├─ src/
│  ├─ main.jsx                 样式入口与 React 挂载
│  ├─ App.jsx                  路由、应用壳、全局状态与 SSE
│  ├─ pages/                   Inbox / Contacts / KnowledgeBase / Automations / Analytics / Settings / Download
│  │                           + Login / Register / Invite / Site / WidgetPreview / Checkout / Embed
│  ├─ components/              Icon、UI 基础件、Logo、Avatar、ChatWidget、ClientPushBridge、MobilePushSettings
│  ├─ lib/                     api、router、format、toast/confirm、deeplink、clientPush
│  └─ styles/                  base、layout、inbox、pages-*、site-landing、chat-widget、widget-preview、checkout、auth、download、mobile-push
├─ server/
│  ├─ index.js                 原生 http API、SSE、静态资源、公开接口、支付/邮件/AI 路由
│  ├─ db.js                    node:sqlite 建表、迁移、种子写入、租户重置
│  ├─ push.js                  消息推送：设备注册、事件存储、SSE 流、APNs（ES256 JWT + HTTP/2）
│  ├─ seed.js                  演示租户的对话/联系人/知识库/自动化/统计等数据
│  ├─ auth.js                  密码哈希、会话、邀请、租户成员
│  ├─ ai.js                    本地规则 + OpenAI / Anthropic 调用、提示词、调用日志
│  ├─ mailer.js                SMTP 发信、订单/邀请邮件模板、outbox
│  ├─ billing.js               Stripe Checkout、webhook 验签、订单同步
│  ├─ uploads.js               multipart 解析、magic bytes 识别、附件绑定
│  ├─ secrets.js               AES-256-GCM 加密/解密敏感配置
│  ├─ embed.js                 宿主页面嵌入脚本（以 /embed.js 提供）
│  ├─ data/moss.db             SQLite 数据库（WAL）
│  └─ data/uploads/            上传文件
├─ public/                     字体、商城图片、插画 SVG、favicon
│  └─ downloads/               APK / IPA 安装包（下载页与 /downloads/:file 直接托管）
├─ clients/
│  ├─ android/                 Android 原生 App 源码（Java + 平台 View）、build.sh、verify 记录
│  └─ ios/                     iOS 原生 App 源码（Objective-C + UIKit）、build.sh、verify 记录
├─ docs/screenshots/           交付截图
├─ docs/PUSH_CONTRACT.md       消息推送契约（MOSS PUSH v1）
└─ docs/NATIVE_APP_CONTRACT.md 原生 App 契约（NATIVE APP v1）
```

- **前端**：React 19 + Vite 7，无 UI 框架、无 Tailwind；手写设计系统（CSS 变量、统一字体、暖纸色与深苔绿配色）。图标为内联 SVG 组件。
- **后端**：原生 `node:http` + `node:sqlite`（`DatabaseSync`），无 Express / ORM；仅服务端依赖 `nodemailer` 用于 SMTP。
- **实时**：Server-Sent Events（`/api/events` 为登录后台流，`/api/public/widget/:key/events` 为访客流），事件包含 `message`、`conversation.updated`、`typing`、`settings.updated`、`reset`、`websites.updated` 等；同一个工作区内的客服页面与访客组件保持同步。
- **访客身份**：组件为每个网站保存访客 token（localStorage，按网站 key 区分）；会话按 token + 网站恢复历史；重置会话会清空访客的 token 并重新开始。
- **多租户**：所有租户级查询都带 `tenant_id` 条件；公开接口通过网站 key 或订单号解析租户，并在响应中只暴露公开字段。
- **安全**：密码 `scrypt` 加盐哈希；SMTP/Stripe/AI 密钥用 AES-256-GCM 加密后入库（密钥来自 `secret.key` 或 `MOSS_SECRET_KEY`）；登录态 Cookie 为 HttpOnly；上传文件做类型与大小校验；SVG 不允许作为附件（避免主动内容）。
- **静态资源**：生产模式下 Node 服务直接托管 `dist/` 与 `public/`；开发时先 `npm run build` 再 `npm start`。客户端安装包放在 `public/downloads/`（构建后同步到 `dist/downloads/`），由 `/downloads/:file` 以附件下载；`/api/public/clients` 实时读取文件大小/SHA-256/修改时间供下载页展示。
- **移动客户端**：完全原生实现——Android 端为 Java + 平台 View 单 Activity + 多 Tab/Screen 体系（`Api`/`AppState`/`Realtime`/`PushManager`/`ImageLoader`/`MarkdownParser` 等），iOS 端为 Objective-C + 编程式 UIKit（`MoosApi`/`MoosStore`/`MoosSSE`/`MoosPushManager`/`MoosUI`/`MoosImageLoader` 等）；两端都只调用 `/api/*` 与 SSE，不加载网页、不链接 WebKit。默认站点 `https://moos.rust.eu.org`，登录页与「我的」内可改地址。构建链不依赖 Android Studio/Gradle 与 Xcode，详见 [`clients/android/README.md`](clients/android/README.md) 与 [`clients/ios/README.md`](clients/ios/README.md)。
- **可访问性**：语义化按钮、`aria-label`/`aria-selected`/`aria-expanded`、焦点样式、`prefers-reduced-motion` 降级、响应式断点（1440 桌面 → 1024 平板 → 390 手机）。

## 接口速览

### 认证与租户

| 方法 | 路径 | 用途 |
| --- | --- | --- |
| GET | `/api/auth/config` | 公开配置：`registrationOpen`、`demoAccount`（仅演示账号仍有效时返回）、`publicSitePath` |
| POST | `/api/auth/register` | 注册账号并创建工作区（公开注册关闭时返回 403 `REGISTRATION_CLOSED`） |
| POST | `/api/auth/login` | 登录 |
| POST | `/api/auth/logout` | 登出 |
| GET | `/api/auth/me` | 当前用户、租户、成员信息 |
| POST | `/api/auth/switch-tenant` | 切换当前工作区 |
| POST | `/api/auth/profile` | 修改当前账号的姓名与登录邮箱 |
| POST | `/api/auth/change-password` | 修改密码（成功后使其他设备上的旧会话失效） |
| POST | `/api/tenants` | 为当前用户创建另一个工作区 |
| GET / POST | `/api/invites/:token` | 查看 / 接受邀请（需登录） |
| POST | `/api/invites/:token/register` | 受邀者注册并加入 |
| POST | `/api/team` | 邀请成员（生成邀请链接，可选发邮件） |
| POST | `/api/team/:id/resend` | 重发邀请 |
| PATCH / DELETE | `/api/team/:id` | 调整角色/状态、移除成员 |

### 工作台（需登录，按当前租户）

| 方法 | 路径 | 用途 |
| --- | --- | --- |
| GET | `/api/bootstrap` | 工作台首屏数据（用户、租户、设置、会话、联系人、文章、自动化、快捷回复、团队、网站等） |
| GET | `/api/events` | 后台 SSE 事件流 |
| GET | `/api/analytics?range=7\|30` | 趋势、KPI、渠道、话题、团队数据 |
| GET / POST | `/api/conversations` | 会话列表 / 新建对话 |
| PATCH | `/api/conversations/:id` | 更新状态、优先级、负责人、星标、标签 |
| POST | `/api/conversations/:id/read` | 标记已读 |
| GET | `/api/conversations/:id/ai` | 获取 AI 摘要、意图、情绪与建议（本地规则或外部模型） |
| POST | `/api/conversations/:id/messages` | 客服回复 / 内部备注（可带附件、可同时发邮件） |
| POST / PATCH | `/api/contacts`、`/api/contacts/:id` | 联系人新增与资料更新 |
| POST / PATCH / DELETE | `/api/articles`、`/api/articles/:id` | 知识库文章保存、发布与删除 |
| POST / PATCH | `/api/automations`、`/api/automations/:id` | 自动化新建、启停与配置 |
| POST / DELETE | `/api/canned`、`/api/canned/:id` | 快捷回复新增与删除 |
| PATCH | `/api/settings/:section` | 保存 `workspace` / `widget` / `notifications` / `email` / `ai` / `billing` |
| POST | `/api/integrations/ai/test` | 测试 AI 连接 |
| POST | `/api/integrations/email/test` | 发送测试邮件 |
| POST | `/api/integrations/stripe/test` | 测试 Stripe 连接 |
| POST | `/api/integrations/ypay/test` | 测试 Ypay 商户密钥并拉取平台公钥 |
| GET / POST | `/api/products` | 商品列表 / 新建商品（后台） |
| PATCH / DELETE | `/api/products/:id` | 编辑商品价格与上下架、删除商品 |
| GET | `/api/orders?status=&limit=` | 后台订单列表与统计（待支付/已支付/已关闭/已收金额） |
| POST | `/api/conversations/:id/orders` | 在聊天中发送商品订单（服务端按商品价快照计价并生成 Ypay 收银台链接） |
| POST | `/api/uploads` | 上传附件（multipart） |
| GET | `/api/files/:id` | 下载/查看已上传文件（鉴权） |
| GET | `/api/websites`、POST/PATCH/DELETE `/api/websites/:id` | 网站管理 |
| GET | `/api/email/outbox` | 发件记录 |
| POST | `/api/email/inbound/:token` | 入站邮件 webhook（无需登录，凭 token） |
| POST | `/api/reset` | 重置当前租户内容 |
| GET | `/api/client/push/status` | 推送状态：`apnsConfigured` 与当前用户已绑定设备列表 |
| GET / POST | `/api/client/push/devices` | 已绑定设备列表 / 注册新设备（新注册返回设备 token 明文，仅此一次） |
| PATCH / DELETE | `/api/client/push/devices/:deviceKey` | 启停某台设备的推送（`{ enabled }`）/ 移除设备 |
| POST | `/api/client/push/test` | 生成一条测试推送事件（`push.test` 经 SSE 供原生壳前台兜底） |
| POST | `/api/client/push/unregister` | 注销当前设备（需设备 token） |

> 设备 token 接口（请求头 `Authorization: Bearer <deviceToken>`）：`GET /api/client/push/stream`（SSE 事件流，支持 `?since=<seq>` 与 `Last-Event-ID` 续传）、`GET /api/client/push/pending?since=<seq>&limit=<n>`（分页补拉）、`POST /api/client/push/apns-token`（上报或更新 APNs token）。设备 token 可随时经设置页移除作废；服务端只保存其 SHA-256 哈希。

### 公开接口（访客组件 / 收银台 / 嵌入）

| 方法 | 路径 | 用途 |
| --- | --- | --- |
| GET | `/api/public/site/:key` | 公开网站配置与组件配置 |
| GET | `/api/public/widget/:key/config` | 按网站 key 获取组件配置 |
| GET / POST | `/api/public/widget/:key/session` | 创建/恢复访客会话与历史消息（按网站） |
| POST | `/api/public/widget/:key/messages` | 访客发送消息（含自动回复） |
| POST | `/api/public/widget/:key/typing` | 访客输入中状态 |
| POST | `/api/public/widget/:key/uploads` | 访客上传附件 |
| GET | `/api/public/widget/:key/events` | 访客 SSE 流 |
| POST | `/api/public/checkout` | 创建订单（商品/订阅） |
| GET | `/api/public/orders/:orderNo` | 查询订单（收银台） |
| POST | `/api/public/orders/:orderNo/pay-sandbox` | 沙箱支付 |
| POST | `/api/public/orders/:orderNo/sync` | 同步 Stripe 支付状态 |
| POST | `/api/webhooks/stripe` | Stripe webhook（验签） |
| GET / POST | `/api/webhooks/ypay` | Ypay 支付回调（验签、商户号/金额核对、幂等，`out_trade_no` 对应订单号） |
| GET | `/api/public/clients` | 移动客户端信息：Android/iOS 安装包是否可用、版本、大小、SHA-256、更新时间 |
| GET | `/downloads/:file` | 下载 APK / IPA 安装包（`Content-Disposition: attachment`） |

> 旧版 `/api/widget/config`、`/api/widget/session`、`/api/widget/messages` 等接口仍保留以兼容单网站场景；新代码请使用带网站 key 的公开接口。

## 配置入口

| 能力 | 设置页位置 | 需要的配置 |
| --- | --- | --- |
| 外部大模型 | 设置 → AI 助手 | 服务商、Base URL、模型、API Key、系统提示词、温度、最大 token、AI 自动回复开关 |
| 外部邮件 | 设置 → 邮件 | SMTP 主机、端口、TLS、用户名、密码、发件名、发件邮箱、回复地址；入站 webhook token |
| 支付 | 设置 → 支付 / 商品与价格 | 启用收款、Ypay 商户号/私钥/网关（或 Stripe Secret Key、Webhook Secret、币种、沙箱模式）；商品名称、价格、上下架与排序 |
| 网站与嵌入 | 设置 → 网站与嵌入 | 网站名称、key、域名白名单、组件覆盖；复制嵌入代码/iframe 链接 |
| 团队 | 设置 → 团队成员 | 姓名、邮箱、角色；生成邀请链接并发送 |

## 验证记录

交付前通过 Playwright（Chromium）完成端到端回归与视觉走查，控制台/页面错误均为 0（外部服务用本机 mock 验证）：

- **真实鉴权**：登录页、注册新工作区、未登录重定向、登出、邀请成员 → 打开邀请链接 → 设置姓名密码 → 成功加入并在新浏览器登录。
- **多租户**：新注册租户只看到自己的数据；跨租户访问会话/联系人返回 404；同一账号切换工作区。
- **多网站与嵌入**：新增/编辑/删除网站，按网站覆盖品牌名/欢迎语/配色；`/embed.js` 宿主页测试（气泡、iframe 打开、发消息、收回复）；域名白名单命中/拒绝（200/403）。
- **访客聊天闭环**：站点悬浮组件发送消息 → 收件箱新会话 → 客服回复 → 组件经 SSE 收到；附件上传；重置访客会话。
- **AI**：mock OpenAI 连接测试成功；收件箱摘要/建议；开启自动回复后访客消息收到模型生成回复；未配置时显示「本地规则生成 · 未配置大模型 API Key」。
- **邮件**：mock SMTP 测试邮件成功；收件箱带附件回复并勾选「同时发送邮件」成功；邀请邮件与订单确认邮件写入发件记录；入站 webhook 创建联系人与会话。
- **支付**：购物袋下单 → 收银台 → 沙箱支付成功 → 订单状态/金额/成功页/确认邮件；Stripe 签名 webhook 与同步接口经过本地测试。
- **聊天订单支付回跳（2026-12-30）**：`server/return.test.js` 5/5、`server/ypay.test.js` 11/11 通过；`GET /api/public/orders/:orderNo` 返回 `returnUrl`（`ORD-20261230-4891DF` ifcipa → `https://ifcipa.eu.org`，`ORD-20261230-7161E8`/`D5D719` apstore → `https://apstore.eu.org`，`ORD-20261230-B5147C` support → `""`）。Playwright 25/25 通过：已支付/待支付聊天订单页无任何 `/site/` 链接、无「返回商城」文案，品牌与页脚指向商户站点；已支付页主按钮「返回聊天窗口」点击后关闭支付标签页（原聊天标签页不变；多级跳转 `history.length=3` 后仍可关闭），无域名站点点击后显示手动关闭提示且不跳转演示商城，模拟商城订单仍保留「返回商城 → `/site/:key`」；线上 `https://moos.rust.eu.org/pay/ORD-20261230-4891DF?return=1` 等 7/7 复验通过；390×844 无横向溢出；控制台/页面错误 0。
- **后台回归**：收件箱 AI/快捷回复/内部备注/新建对话/状态更新；联系人搜索、筛选、新建、编辑、发起对话；知识库搜索、分类、草稿、发布；自动化启停与模板新建；数据洞察范围切换/图表/CSV；设置各页签保存与组件联动。
- **移动端**：390×844 下登录、注册、官网、收件箱、联系人、知识库、自动化、数据洞察、设置各页签、收银台、邀请页均无横向溢出；移动端收件箱线程/返回、设置弹窗正常。
- **客户端下载页与入口**：`/download` 两张安装卡由 `/api/public/clients` 实时填充（版本 1.0.0；最终原生包 320,937 B / 637,653 B；SHA-256 为 `c654ff56…` / `e666558b…`，随构建更新）；Playwright 触发两次真实下载，文件名/字节数/SHA-256 与接口一致，`curl -I` 确认 `Content-Disposition: attachment`、`application/vnd.android.package-archive` / `application/octet-stream` 与正确的 `Content-Length`；复制 SHA-256 按钮成功（toast「已复制 SHA-256 校验值」）；顶栏与登录页锚点（`/download#android`、`/download#ios`）滚动后卡片位于 65px 顶栏下方（top≈83）；登录页客户端条、工作台侧栏「下载客户端」、设置页头「下载手机客户端」——在空库临时实例上登录演示账号后逐一点击验证；390×844 无横向溢出；控制台/页面错误为 0。最终包已同步到 `public/downloads/` 与 `dist/downloads/`，4310 正式服务 `/api/public/clients` 返回的 size/sha256 与实际文件一致。
- **消息推送（后端）**：`node server/tests/push.test.mjs` 52/52 通过——3 个临时端口实例 + 本机 HTTP/2 APNs mock，覆盖设备注册/轮换/上限 20 台/启停/移除/注销、设备 token 鉴权与 401/403、SSE 实时推送/`since` 回放/`Last-Event-ID` 续传/15s ping/断开清理、跨用户与 actor 过滤、访客消息摘要与 140 字截断、保留期与 500 条上限、`pending` 分页、租户重置保留设备但清事件、APNs JWT 验签与 payload/410 清 token/500 记错且不阻塞访客响应、设备 token 不落明文。原有回归 `api` 79/79、`multisite` 79/79、`billing` 32/32、`uploads` 21/21、`mailer` 16/16、`ai` 28/28 全部通过。4310 正式服务重启后 `/api/client/push/status` 未登录返回 401，`/api/public/clients` 实时反映新包大小与 SHA-256。
- **消息推送（Web 设置页与桥接）**：Playwright 探针 99 项通过、0 控制台/页面错误——桌面端设置页空态/设备列表/启停/发送测试/移除确认、390px 无横向溢出；Web 端 `ClientPushBridge`（浏览器内 SSE 兜底）的 `?c=` 深链、查看中会话豁免与 `moss:logout` 停止推送符合契约；`/tmp/push-probe/probe.cjs` 可重复运行。原生 App 不再使用 JS 桥接（见原生客户端条目），Android 壳/iOS 壳的旧桥接模拟验证已完成历史使命。
- **Android 原生客户端（最终交付）**：`aapt2 dump badging` 确认包名 `com.moosdesk.cs`、label「Moss Desk 客服」、versionName 1.0.0 / versionCode 1、minSdk 24 / targetSdk 35、launchable `com.moosdesk.cs.MainActivity`；`apksigner verify` 通过（v2/v3，v1 为 false）；构建产物 320,937 B、SHA-256 `c654ff56f7f5636baf28e97e600c519bcb12f792be1ddb25fcc2aff546fe42a4`，`build.sh` 可复现（连续两次哈希一致）且自带 `no-webview: OK`（classes.dex 无 `android.webkit|WebView` 与 JS 桥引用）；`LogicTest` 178 项、`PushProtocolTest` 80 项全部通过。模拟器端到端（`pcr532_avd` x86_64 ATD android-34，临时服务 `MOSS_DATA_DIR=/tmp/smoke-native-data PORT=4359`，演示账号 `lin@wildway.coffee / wildway123`）：登录/改服务器地址/重新登录、收件箱计数与筛选/搜索、会话详情（气泡/输入/内部备注/快捷回复/AI 助手/状态/优先级/负责人/标签/星标）、联系人详情/编辑刷新/新建/发起会话、知识库详情/新建/编辑/删除、数据洞察 7/30/90 天与原生图表、设置（团队成员/自动化/快捷回复/编辑资料/修改密码页/服务器地址/退出登录确认）、推送（测试通知、开关重连、切后台真实访客消息→系统通知 id=6370、冷启动 `conversation_id` 深链打开会话），全程 `logcat` 无 `FATAL EXCEPTION`；证据见 `docs/qa-evidence/android/` 与 `clients/android/verify/verification.txt` §8（ATD 镜像无 SystemUI，通知栏点击与截图受限，已用等价冷启动深链验证）。
- **iOS 原生客户端（最终交付）**：本机为 Linux、无 Xcode/`simctl`/真机，只做静态校验——`clients/ios/verify.sh` 全项通过（`ALL CHECKS PASSED`）：34 个原生 `.m` 源文件、`unzip -t` 通过、Info.plist/版本/图标（13 个 PNG 变体）/ATS/状态栏、arm64 Mach-O（minos 15.0）、ldid ad-hoc 签名、**无 WebView/WebKit/bridge 引用且 bundle 内无 `moos-bridge.js`**；IPA 637,653 B、SHA-256 `e666558bb37f2a4dd4e755346b7a99d0728573e8a112a22e7360f61cee471b78`（每次构建因 zip 时间戳不同哈希变化）；**未在真机/模拟器运行**，安装后交互（登录、列表、会话、上传、通知/APNs）待在 Mac/真机上回归。
- **外网入口**：2026-12-28 复验 <https://moos.rust.eu.org/> 可访问——首页、`/login`、`/site/support`、`/embed.js`、`/api/health` 均返回 200，`http://` 自动 301 到 `https://`；经外网域名登录后，后台返回的嵌入代码为 `https://moos.rust.eu.org/embed.js`。
- **正式环境配置（2026-12-28）**：备份原演示库后创建「客服工作台」（slug `support`）与管理员账号 `admin@example.com`，删除演示租户与其账号、会话、数据；`deploy/serve.sh` 默认关闭公开注册。验证：旧演示账号登录 401、`/api/auth/register` 403、新管理员登录 200、`/api/auth/config` 返回 `registrationOpen:false` 且 `demoAccount:null`；登录/注册页与设置页浏览器走查通过；账号资料与改密在临时库上完成 UI 回归（旧凭据失效、新凭据可登录）。
- **交付状态**：正式库为 1 个租户（客服工作台 / `support`）、1 个管理员账号、1 个默认网站，业务数据为空；公开注册已关闭，演示账号已失效。原演示数据快照在 `backups/demo-20261228/`（不入库）。

## 已知边界

- **外部服务需自备密钥**：本机没有真实 OpenAI/Anthropic、公网 SMTP 与 Stripe 账户；相关链路用本地 mock/SMTP 与沙箱完成验证。填入真实密钥后仍需按你的网络环境、公网回调地址与账号权限复验。
- **入站邮件是 webhook 而非 IMAP 轮询**：需要邮件服务商或转发规则指向 `/api/email/inbound/:token`；系统不会主动收取邮箱里的历史邮件。
- **自动化页不执行通用流程**：自动化规则卡片用于配置与展示；访客自动回复目前由本地规则/AI 自动回复实现，未做成可编程工作流引擎。
- **数据洞察部分为演示统计**：满意度、首次响应、趋势与团队指标部分来自种子/规则计算，不全部由真实埋点事件产生。
- **支付与订阅**：支持单次商品与订阅周期的 Checkout 下单和 webhook；不包含客户门户、续费管理、发票与退款后台。
- **附件与文件**：仅图片与 PDF，单文件 8 MB、单条消息 6 个；文件存在本机磁盘，未接对象存储；未做病毒扫描。
- **生产化欠缺**：没有邮箱验证、找回密码、限流、验证码、审计日志、细粒度权限模型（角色字段用于展示与团队管理，未做按钮级 RBAC）、多实例部署与备份策略；当前定位是完整可用的本地产品与可扩展底座。
- **数据本地化**：所有数据保存在 `server/data/`，不会自动向外部同步；外部 AI/SMTP/Stripe 调用只发送完成该次请求所需的内容。
- **推送为自建方案，不含 FCM / 厂商通道**：Android 靠原生 `PushService` 前台服务（低优先级常驻通知）维持 SSE 长连接，省电策略或国产 ROM 后台限制可能打断连接，需关闭电池优化并将 App 加入后台白名单；App 进程被杀后不再收到通知，重新打开时由 SSE / `pending` 补拉（事件保留 7 天、每租户最多 500 条）。iOS 走 APNs：原生 `MoosPushManager` 注册设备并上报 APNs token，服务端需配置 `MOSS_APNS_KEY(_PATH)` + `MOSS_APNS_KEY_ID` + `MOSS_APNS_TEAM_ID`，且客户端需用带 APNs 权限的 Apple 开发者证书重签（当前未签名 IPA 的 ad-hoc 签名不含此权限）；未配置 APNs 时 App 仍可显示前台本地测试通知与前台提醒。推送端到端在本次交付中以协议单测、APNs 本机 mock、Web 设置页与 Android 模拟器实测（真实访客消息→系统通知→冷启动深链）验证，**真实 APNs 下发与真机后台通知未实测**，首次真机联调时需按上述配置复验。
- **iOS 客户端未实机验证**：仅在 Linux 上完成编译/链接/plist/签名静态校验与 `verify.sh`；下载上传、相册调用、分享、内网 HTTP 与 APNs 推送等运行时行为需在真机或 Mac 模拟器上复验。IPA 为 ad-hoc 未签名包，**不能直接安装，也不面向 App Store 分发**；如需上架或 APNs 推送需用 Apple 开发者签名并自行完成审核要求。
- **Android 客户端为 debug 签名**：适合内部分发与直接安装，不适合上架；同包名升级需同签名，合规签名/上架需自行换 release keystore 重签。已在无 SystemUI 的 ATD 模拟器完成登录、会话、联系人、知识库、数据、设置、推送通知与冷启动深链的端到端验收；通知栏点击、真机相机/相册/文件选择器权限与 `specialUse` 前台服务保活行为待实机回归。
- **客户端文件与更新**：blob 下载走内存缓冲（Android 单文件上限 160 MB，iOS 受内存限制，超大导出可能失败）；无内建更新检查，新版本需从 `/download` 重新下载安装；客户端为原生 App（无 WebView），默认站点 `https://moos.rust.eu.org`，自托管需在登录页/「我的 → 服务器地址」改地址（或重新构建覆盖默认值）。

## 截图

| | |
| --- | --- |
| ![登录](docs/screenshots/login.png) | ![收件箱](docs/screenshots/inbox.png) |
| ![网站与嵌入](docs/screenshots/settings-websites.png) | ![AI 助手](docs/screenshots/settings-ai.png) |
| ![邮件](docs/screenshots/settings-email.png) | ![支付](docs/screenshots/settings-billing.png) |
| ![联系人](docs/screenshots/contacts.png) | ![知识库](docs/screenshots/kb.png) |
| ![自动化](docs/screenshots/automations.png) | ![数据洞察](docs/screenshots/analytics.png) |
| ![商城](docs/screenshots/site.png) | ![组件预览](docs/screenshots/widget.png) |
| ![收银台](docs/screenshots/checkout.png) | ![移动端收件箱](docs/screenshots/mobile-inbox.png) |
| ![客户端下载](docs/screenshots/download.png) | ![移动端客户端下载](docs/screenshots/mobile-download.png) |
| ![移动客户端推送](docs/screenshots/settings-push.png) | ![移动端推送设置](docs/screenshots/mobile-push.png) |
