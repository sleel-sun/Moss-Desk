# Moss Desk 原生 APP 端契约（NATIVE APP v1）

> 目标：把 Android APK / iOS IPA 从「WebView 套壳」升级为**完全原生的客服工作台**——所有页面用各自平台原生 UI 绘制，不再加载网页、不再内置 WebView/WebKit 页面。用户已确认要求：「构建完整的 APP 端不沿用网页端的页面」。
>
> 本文件是两个端（Android / iOS）共同遵守的**唯一契约**。实现时如遇到与契约冲突的地方，以服务端实际返回为准，并在交付说明里记录差异。

## 1. 目标与边界

- **原生**：Android 用 Java + Android 原生 View（无 WebView、无 AndroidX、无 Gradle，沿用现有 aapt2/javac/d8 构建链）；iOS 用 Objective-C + UIKit（无 WebView/WKWebView，沿用 Theos clang-ios 交叉编译链）。
- **完整**：覆盖客服工作台的全部一线工作流：登录/工作区、会话、联系人、知识库、自动化、数据洞察、我的/设置、消息推送、快捷回复、AI 辅助、附件上传与查看。
- **不沿用网页端页面**：不加载 `/`、`/inbox` 等任何网页；不再打包 `moos-bridge.js`；不依赖 `window.MossNative` / `window.webkit.messageHandlers.moosApp` 桥接。所有数据直接调用 `/api/*`（Cookie 鉴权）与自建 SSE/推送流。
- **平台原生壳能力保留并迁移**：服务器地址可配置（`ServerConfig`）、消息推送（MOSS PUSH v1，直连 SSE + 本地通知；iOS 沿用 APNs 能力）、相机/相册/文件选择上传、附件保存/打开、通知权限等。

### 非目标（本次不做）
- 管理端重功能：计费/套餐设置（billing）、Stripe、网站嵌入与站点编辑器（website/site）、访客结账（checkout）、注册与邀请接受流程（onboarding/invite）、邮件出件箱管理、群发。
- 访客侧聊天组件（Widget）。
- 深色模式（保持 Moss Desk 暖纸色浅色主题）。平板按「放大版手机」适配即可，不做双栏。

## 2. 功能与页面清单（两端一致）

### 2.1 登录与工作区
- **登录页**：品牌字标（`moss.` 珊瑚点）、标题、服务器地址（可展开/编辑，默认取 `ServerConfig` 默认地址）、邮箱、密码、主按钮「登录工作台」、错误提示（服务端 `error` 文案）、加载态；密码可见切换。
- 登录成功（`POST /api/auth/login`）：保存会话 Cookie；若 `tenants.length > 1` 弹/进「选择工作区」页（列出工作区名、角色、套餐；选中后 `POST /api/auth/switch-tenant`），否则直接进入 `GET /api/bootstrap`。
- 自动登录：启动时若本地存有 Cookie 且服务器地址未变，先 `GET /api/bootstrap` / `GET /api/auth/me`，成功进主页；401 → 回登录页并清会话；网络失败 → 错误页（重试 / 修改服务器地址）。
- 退出登录：`POST /api/auth/logout`，清 Cookie、停止推送并 `POST /api/client/push/unregister`（Bearer 设备 token）、清内存状态、回到登录页。

### 2.2 会话 Inbox（底部 Tab 1，默认页）
- 顶栏：标题「会话」+ 当前工作区名；右侧搜索按钮（点击展开搜索框）与刷新（下拉刷新亦可）。
- 筛选 chips：`全部` / `我的` / `未读` / `已解决`（与网页一致：`resolved` 只看已解决，其余只看未解决；`mine` = `assignee == 当前成员 id`；`unread` = `unread > 0`）。chip 上显示计数。
- 若 `websites.length > 1`：网站筛选（全部网站 + 各站点）。
- 搜索：匹配联系人姓名、主题、最后一条消息正文、标签、邮箱（大小写不敏感）。
- 列表项：头像（首字 + `avatar_color`）、联系人名、主题或渠道、最后消息预览（`你: ` 前缀 / 附件标记）、时间（今天 HH:mm，本年 M/D，跨年 YYYY/M/D）、未读徽标（数字）、状态 pill、优先级标记（urgent/high 用珊瑚/红）、星标、渠道图标。未读优先排序与网页一致：`last_message_at` 倒序（`boot.conversations` 已排好序，按下标保持即可）。
- 空态：无会话 / 无搜索结果（图标 + 一句说明 + 清空筛选动作）。
- 实时：前台维持 `GET /api/events` SSE，收到 `message` / `conversation.updated` 更新对应会话；列表在顶部插入/重排，未读徽标同步；底部 Tab 未读总数角标。
- 下拉刷新：`GET /api/bootstrap` 或 `GET /api/conversations`（轻量）。进入详情前可先用列表里已有数据即时渲染。

### 2.3 会话详情
- 顶部栏：返回、联系人名 + 渠道/站点、右侧：星标切换、更多菜单。
- 更多菜单（底部 sheet）：`指派给…`（团队列表，含「未指派」+ 当前成员高亮）、`优先级`（低/普通/高/紧急）、`标签`（输入逗号分隔或常用标签 chip 增删）、`标记为已解决` / `重新打开`、`查看联系人`。
- 消息流（时间正序，带日期分隔「今天 / 昨天 / M月D日」）：
  - `visitor`：左侧，头像 + 姓名 + 时间，浅色卡片气泡（`--card` 底、细描边）。
  - `agent`：右侧，深林绿气泡（`#16352b`）+ 米白文字，时间弱化显示。
  - `note`（内部备注，`internal:true`）：居中或左侧金色浅底卡片，标「内部备注 · 仅团队可见」，不使用访客气泡样式。
  - `ai` / `system`：居中弱化的小卡片/胶囊。
  - 附件：图片显示缩略图（异步加载、缓存；点击全屏查看，支持缩放/保存）、文件显示名称/大小/类型卡片（点击下载/打开/分享）。`meta.email` 存在时显示邮件发送结果小徽标（queued/sent/skipped/failed）。
- 打开会话：立即 `POST /api/conversations/:id/read` 清除未读并更新本地状态。
- 实时：SSE `message`（当前会话）追加/去重（按 `message.id`），`conversation.updated` 更新头部/联系人/状态；当前会话消息在底部则自动滚到底。
- 底部输入区（键盘弹起时上移，不遮挡）：
  - 模式切换：`回复` / `内部备注`（分段控件）。内部备注发送 `internal: true`；普通回复发送 `internal:false`（且 `sendEmail:true` 仅当打开了「同时发邮件」）。
  - 多行输入框（自动增高，最多约 5 行），发送按钮（内容非空或有附件时可用；发送中禁用并显示进度）。
  - 按钮行：📎 附件（拍照 / 相册 / 文件三选一）、⚡ 快捷回复（底部 sheet 列出 `canned`，可按标题/内容搜索，点选插入输入框）、✨ AI 助手（底部 sheet：摘要、意图、情绪、2–3 条建议回复，点选填入输入框）。
  - 待发附件：上传中显示进度，成功后成为可移除的 chip（最多 6 个），失败可移除重试提示。
  - 发送：`POST /api/conversations/:id/messages` `{body, attachments:[id], internal, sendEmail?}`；成功后清空输入区、追加返回的 `message`（按 id 去重）、更新会话；失败保留草稿并提示重试。
  - 联系人有邮箱且已配置邮件时，普通回复模式可显示「同时发送邮件」开关（默认关）；未配置时不显示。
- AI 助手数据：`GET /api/conversations/:id/ai` → `{summary, intent, intentKey, sentiment, suggestions:[...], messageCount, provider, model, fallback, generatedBy, generatedAt, error?}`。点击建议可填入输入框。

### 2.4 联系人（Tab 2）
- 顶栏：标题「联系人」+「新建」按钮（+）；搜索框（姓名/邮箱/公司/地区）。
- 列表：头像、姓名、公司/邮箱、标签 chips、最近活跃时间；按 `last_seen_at` 倒序；头部显示总数。
- 联系人详情：头像/姓名/职位公司/邮箱(可点发邮件)/电话/地区、标签、备注、统计（会话数、订单数、LTV）、渠道、来源站点、最近会话列表（点击直达会话）。
  - 操作：「发消息」→ 若有进行中会话则直接打开，否则 `POST /api/conversations {contactId, subject, siteId}` 创建后打开；「编辑」→ 编辑表单。
  - 编辑表单：姓名*、邮箱、电话、公司、地区、标签（逗号分隔）、备注 → `PATCH /api/contacts/:id`。
- 新建联系人表单：姓名*、邮箱、电话、公司、地区、标签、备注 → `POST /api/contacts` → 打开详情。
- 注意：服务端没有删除联系人接口，不提供删除。

### 2.5 知识库（Tab 3）
- 顶栏：标题「知识库」+「新建」按钮；搜索框（标题/摘要/正文/分类）；分类 chips（全部 + 现有分类去重）；状态筛选（全部/已发布/草稿）。
- 列表：标题、摘要（2 行）、分类 pill、状态 badge（已发布/草稿）、浏览/有用数。
- 文章详情：标题、分类/状态/作者/更新时间、轻量原生 Markdown 渲染正文（支持标题 `#`~`###`、无序/有序列表、粗体 `**`、行内代码、代码块、引用、链接（点击打开系统浏览器）、段落/换行；不引入 WebView）、底部「编辑」「删除（确认弹窗）」。
- 新建/编辑文章：标题*、分类、状态（草稿/已发布）、摘要、正文（多行）→ `POST /api/articles` / `PATCH /api/articles/:id`；删除 `DELETE /api/articles/:id`。成功后更新本地 `boot.articles`。

### 2.6 数据洞察（Tab 4）
- 区间分段：近 7 天 / 近 30 天 / 近 90 天 → `GET /api/analytics?range=7|30|90`。
- KPI 卡片：会话总数、解决率（%）、CSAT（xx.x / 5 或数值按返回展示）、首次响应（秒→友好格式）、平均解决时长（同上）；有 `deltas` 时显示相比上周期涨跌（↑/↓ 带颜色，正向绿色、负向珊瑚/红；首次响应/解决时长下降为好）。
- 趋势图：`series` 的 conversations 与 resolved 双折线/柱状（原生 Canvas/CoreGraphics 绘制，带 Y 轴刻度、X 轴日期）、图例。
- 渠道分布：`channels` 横向条形 + 百分比。
- 热点话题：`topics` 排名列表 + 进度条。
- 团队表现：`teamStats` 成员行（成员名、处理数、首次响应、CSAT、解决率）。
- 加载/错误/空数据状态；下拉刷新。

### 2.7 自动化（从「我的」进入）
- 概览：运行中数量、总运行次数、平均转化率。
- 筛选 chips：全部 / 运行中 / 已暂停。
- 列表卡片：图标、名称、描述/触发条件、步骤预览（`trigger` 触发 / `message` 发送消息 / `delay` 等待 / `action` 处理动作 / `tag` 打标签）、运行次数、转化率、开关（`PATCH /api/automations/:id {active}`）。
- 新建：从 `boot.automationTemplates` 选模板 + 自定义名称 → `POST /api/automations {templateId, name}`。
- 服务端不支持改名称/删除，不做。

### 2.8 我的/设置（Tab 5）
- 头部卡片：头像（首字色块）、姓名、邮箱、角色、当前工作区名与套餐。
- 列表分组：
  1. **工作区**：切换工作区（多工作区时）、团队成员（只读列表：头像/姓名/角色/在线状态）、自动化、快捷回复管理。
  2. **通知**：开关「接收新消息通知」→ 注册/启用/停用本机推送（`POST /api/client/push/devices`、`PATCH /api/client/push/devices/:deviceKey`、`GET /api/client/push/status`）；「发送测试通知」→ `POST /api/client/push/test`；展示推送连接/APNs 状态与失败原因。
  3. **账号**：编辑资料（姓名、邮箱 → `POST /api/auth/profile`）、修改密码（当前密码、新密码、确认；新密码规则以服务端为准 → `POST /api/auth/change-password`）、退出登录。
  4. **服务器**：显示当前服务器地址、修改（保存前校验 URL 语法；切换后要求重新登录）、版本号/构建信息、开源许可（Apache-2.0）。
- 快捷回复管理：列表（标题、分类、快捷码、正文摘要）、新增（标题*、快捷码、分类、正文* → `POST /api/canned`）、删除（确认 → `DELETE /api/canned/:id`）；修改接口不存在，不提供编辑。
- 团队成员为只读；邀请/改角色/移除不在 App 端做。

### 2.9 推送与通知（保留 MOSS PUSH v1 契约）
- 登录后自动注册本机设备（`deviceKey` 为本机持久随机串，`^[A-Za-z0-9._-]{8,80}$`；`platform` android/ios；`deviceName` 设备名；`appVersion`）。`GET /api/client/push/status` 找到本机设备，`enabled`（默认 true）时启动推送。
- Android：复用 `PushService`/`PushStore`/`PushProtocol`/`Notifications`：SSE 长连接 `/api/client/push/stream?since=lastSeq`（Bearer），本地通知；前台收到推送时按现有策略（前台可见会话抑制/或不弹）；通知点击打开对应会话（替代原 WebBridge 回调）。`PushStore.setUiState(active, viewingConversationId)` 由原生页面驱动；`uiActive` 仅在 App 前台时为 true。
- iOS：复用现有推送实现（APNs 注册 + push stream/前台提醒 + `UNUserNotificationCenter` 通知点击跳转会话）并在原生架构下重写为 `MoosPushManager`；无 APNs 配置时保持「前台可提醒」的能力，测试通知仍可用。
- 推送测试开关在「我的 → 通知」；退出登录/切换工作区前先 `unregister` 旧设备 token。
- 推送契约细节见 `docs/PUSH_CONTRACT.md`；本次原生端应保持既有服务端行为不变。

## 3. 设计系统（两端共享）

对着 Postman/网页端设计语言，但在原生里独立实现「暖纸编辑部」风格：

### 3.1 颜色（与 `src/styles/base.css` 一致）
| Token | 值 | 用途 |
| --- | --- | --- |
| paper | `#FBF9F4` | 页面主背景（与 oat 交替） |
| oat | `#F3F0E8` | 页面/分组背景 |
| card | `#FFFEFB` | 卡片、列表底 |
| ink | `#1B2A24` | 主文字 |
| ink2 | `#3B4A43` | 次文字 |
| ink3 | `#6E7A73` | 弱文字/说明 |
| forest | `#16352B` | 品牌深绿、主按钮、客服气泡 |
| forest2 | `#1F4D3E` | 主按钮 hover/按下、强调 |
| forestSoft | `#E5ECE6` | 浅绿底（选中/soft 按钮） |
| coral | `#E86745` | 品牌点、未读/紧急、强调按钮、发送 |
| coralSoft | `#F8E4DC` | 珊瑚浅底 |
| lime | `#DDEB9B` | 高亮/数据强调（sparingly） |
| gold / goldSoft | `#B98B3E` / `#F5ECD9` | 内部备注、草稿/PENDING |
| red / redSoft | `#B8432E` / `#F6E2DD` | 错误、紧急/危险 |
| line | `#DDD6C8` | 描边/分隔 |
| lineSoft | `#ECE7DC` | 轻分隔 |

状态色：open/normal 森林绿；pending 金色；resolved 灰绿；priority urgent 红、high 珊瑚、normal ink3、low ink4。

### 3.2 字体与排版
- 字体：系统字体（Android `sans-serif` / iOS `-apple-system` / `PingFang SC`）；等宽仅用于 kicker/统计数字（Android `monospace`，iOS `Menlo`）。
- 品牌字标：`moss.`（serif 感可用系统 serif：Android `serif`，iOS `Georgia`，粗体；点珊瑚色）+ 小号大写 `DESK` 灰色字距。用于登录页、启动页、我的页。
- 标题：页面大标题 26–28pt 粗体；区块标题 17–18pt 半粗；正文 15pt；辅助 13pt；kicker/标签 11pt 大写+字距；列表主行 16pt、次行 13pt。
- 圆角：卡片 16pt、输入框 12pt、chip/pill 999、按钮 14pt、头像圆形。
- 间距：页面边距 16pt；卡片内边距 16pt；列表行上下 12pt；8pt 基准网格。
- 阴影：卡片用细描边 `line` + 极轻阴影（Android elevation 1–2dp；iOS shadow opacity 0.06 radius 10 y2）。
- 触控目标 ≥ 44–48pt；Android Material 风格 ripple/状态反馈，iOS 使用原生高亮/highlight。
- 图标：Android 使用自绘矢量 drawable（24dp，线宽 1.8，`?attr/colorControlNormal` 或 tint）；iOS 使用 SF Symbols（`systemImageNamed:`，weight medium）。需要覆盖：会话、联系人、知识库、数据、我的、搜索、发送、回形针、相机、图片、文件、星标（空心/实心）、返回、更多、关闭、勾选、加号、删除、编辑、闪电、铃铛、服务器、锁、退出、筛选、箭头、邮件、电话、地点、时钟、刷新、AI 星芒、警告。**禁止 emoji 充当图标**。

### 3.3 通用组件（两端同名同行为）
- 顶部栏：安全区适配；返回按钮 44pt；标题/副标题。
- 底部 Tab 栏：5 项（会话/联系人/知识库/数据/我的），图标 + 11pt 标签，选中为森林绿并在图标底加浅绿胶囊或指示条；未读角标珊瑚底白字。
- FilterChip 行：横向滚动，选中为森林绿底米白字，未选为卡片底 + 描边。
- SearchField：圆角 12，前导搜索图标，清除按钮；可在列表内或展开态。
- 卡片/列表项：按压态明显（opacity/ripple）；分隔线用 `lineSoft`。
- Button：primary（forest 底米白字）、accent（coral 底白字）、outline（card 底描边）、ghost、danger、soft；尺寸 48（大）/40（中）/32（小）。
- 输入框：纸色/白底、`line` 描边、聚焦森林绿描边；错误提示红字；标签在上。
- 底部 Sheet：圆角 20 顶部、拖拽条、标题、关闭；半透明遮罩；键盘避让。
- Toast/Snackbar：底部浮现，成功森林绿/失败红，2.5s 自动消失。
- 空态：线稿图标 + 标题 + 一句说明 + 可选按钮。
- 加载：列表首载用骨架/居中 spinner；按钮内嵌 spinner；下拉刷新。
- 对话框：确认删除/退出等用原生样式对话框（圆角卡片）。

## 4. 接口契约（两端一致）

基址 = 服务器地址（`http(s)://host[:port]`，无尾斜杠）。所有请求 `Accept: application/json`；有 body 时 `Content-Type: application/json`；鉴权用 `Cookie: moss_session=<token>`（登录响应 `Set-Cookie`）。网络层必须自动保存、回送、清理该 Cookie；收到 401 时回登录页。错误响应统一为 `{ error: string, code?: string }`（HTTP 状态码有意义；5xx 的 `error` 是「服务器内部错误，请稍后再试」等通用文案）。

### 4.1 认证与首屏
| 方法 | 路径 | 请求 | 响应要点 |
| --- | --- | --- | --- |
| POST | `/api/auth/login` | `{email,password}` | `{user,tenant,member,tenants}` + Set-Cookie |
| GET | `/api/auth/me` | — | `authPayload`（含 user/tenant/member/tenants） |
| POST | `/api/auth/switch-tenant` | `{tenantId}` | 新 authPayload；Cookie 会话切租户 |
| POST | `/api/auth/logout` | — | `{ok:true}`，清 Cookie |
| POST | `/api/auth/profile` | `{name,email}` | `{ok:true,...authPayload}` |
| POST | `/api/auth/change-password` | `{currentPassword,newPassword}` | `{ok:true}`；新密码规则见服务端 |
| GET | `/api/bootstrap` | — | `{auth:{user,tenant,member,tenants}, currentUser, isDemoTenant, workspace, widget, settings:{workspace,widget,notifications,email,ai,billing}, team[], conversations[], contacts[], articles[], automations[], automationTemplates[], canned[], websites[], seedVersion}` |

- `conversation`（bootstrap/conversations/events）：`{id, contact_id, contact, subject, channel, status, priority, assignee, assigneeInfo, starred, tags[], source_page, created_at, updated_at, last_message_at, resolved_at, site_id, site, ai_summary, ai_intent, sentiment, ai_suggestions[], unread, lastMessage, messageCount, messages[]}`。`status∈{open,pending,resolved}`，`priority∈{low,normal,high,urgent}`。
- `message`：`{id, conversationId, author_type: visitor|agent|note|ai|system, author_id, author_name, body, internal, created_at, read, meta:{attachments?:[{id,name,mime,size,url,kind}], email?:{status,id,error}}}`。
- `contact`：`{id,name,email,phone,location,company,avatar_color,tags[],channels[],created_at,last_seen_at,note,lifetime_value,orders,conversationCount,site_id,site}`。
- `team` 成员：`{id,userId,name,email,role,color,online,status,created_at}`。
- `article`：`{id,title,excerpt,body,category,status: draft|published,views,helpful,author,created_at,updated_at}`。
- `automation`：`{id,name,description,trigger,steps[{type,label?,...}],active,runs,conversion,icon}`；`automationTemplates` 同构。
- `canned`：`{id,title,shortcut,body,category}`。
- `websites`：`{id, name/domain...}`（用于会话站点筛选/显示）。
- `settings.email` 用于判断是否显示「同时发送邮件」：若 `settings.email` 中存在已配置的邮件服务（以 web 端 Settings.jsx 的判断为准，例如 `configured` 字段）才显示。

### 4.2 会话
| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/conversations?siteId=` | 列表（可选站点过滤）；返回结构按现状（数组或 `{conversations}`，以实测为准；优先用 bootstrap） |
| POST | `/api/conversations` | `{contactId, subject?, siteId?}` → `{conversation,...}` |
| PATCH | `/api/conversations/:id` | `{status?,priority?,assignee?,tags?,starred?}` → `{conversation}` |
| POST | `/api/conversations/:id/read` | → `{ok, conversation}` |
| GET | `/api/conversations/:id/ai` | AI 摘要/意图/情绪/建议 |
| POST | `/api/conversations/:id/messages` | `{body, attachments:[id], internal, sendEmail?}` → `{message, conversation, email}` |
| POST | `/api/uploads` | multipart 字段 `file`，单文件 ≤8MB；→ `{attachment}`；附件白名单以服务端为准（图片/PDF 等） |

### 4.3 联系人 / 知识库 / 自动化 / 快捷回复 / 团队 / 设置
- `POST /api/contacts`、`PATCH /api/contacts/:id`（字段：name/email/phone/location/company/tags/note）。
- `POST /api/articles`、`PATCH /api/articles/:id`、`DELETE /api/articles/:id`（字段：title/excerpt/body/category/status）。
- `POST /api/automations {templateId,name}`、`PATCH /api/automations/:id {active}`。
- `POST /api/canned {title,shortcut,body,category}`、`DELETE /api/canned/:id`（均返回 `{canned:[...]}`）。
- `GET /api/team`、`POST /api/team`、`PATCH /api/team/:id`、`DELETE /api/team/:id`（App 只用 GET/bootstrap）。
- `PATCH /api/settings/notifications`（若做服务端通知偏好；可选）。
- `GET /api/analytics?range=7|30|90` → `{range,totals:{conversations,resolved,resolutionRate,csat,firstResponseSec,resolutionSec},deltas,series[],channels[],topics[],teamStats[]}`。

### 4.4 实时与推送
- 后台实时：`GET /api/events`（Cookie；SSE）。事件：`event: message` data `{conversationId,message,conversation}`；`event: conversation.updated` data `{conversationId,conversation}`；`event: reset`；`event: push.test`；心跳 `: ping` 约 15s。断线重连指数退避（1s 起，上限 30s），重连后刷新 bootstrap/conversations。前台连接即可，退到后台可断开（推送服务负责通知）。
- 推送：严格遵循 `docs/PUSH_CONTRACT.md` 的服务端接口；`deviceKey` 本机持久化；登录后自动注册并启用；状态展示与测试通知见 2.9。

## 5. 平台实现要求

### 5.1 Android（`clients/android/`）
- 保留：包名/应用名/版本 1.0.0（versionCode 1）、`build.sh` 管线（aapt2→javac→d8→aapt add→zipalign→apksigner，无 Gradle）、`ServerConfig`、`PushProtocol`/`PushService`/`PushStore`/`Notifications`、`LocalFileProvider`、`assets/config.properties`、图标生成脚本、签名。
- 移除/替换 WebView 相关：`MainActivity` 的 WebView 逻辑、`WebBridge`、`ShellRoot`、`ShellScript`、`ErrorPage`、`DownloadHelper`（可删或改写为原生下载/保存工具）、`WebView` 依赖的一切资源；`PushService` 中引用 `MainActivity.VERSION_NAME/pageOrigin/handlePushOpen` 的地方迁移到原生入口（如 `NativeApp` / `MainActivity` 的新静态方法）。
- 构建断言（可在 build.sh 或验证脚本里）：APK 中不得包含 `android.webkit.WebView` 相关类引用（`dexdump`/`strings` 检查）；`AndroidManifest.xml` 权限按需保留（INTERNET、ACCESS_NETWORK_STATE、POST_NOTIFICATIONS、FOREGROUND_SERVICE、FOREGROUND_SERVICE_SPECIAL_USE、CAMERA、READ_MEDIA_IMAGES / READ_EXTERNAL_STORAGE(≤32)、REQUEST_INSTALL_PACKAGES 可移除）。
- 架构建议（不强制命名）：
  - `MainActivity`：单 Activity，根 `FrameLayout` + `ScreenStack` 管理页面（登录/主页 Tab/详情/全屏图片等），`onBackPressed` 处理返回；`WindowInsets`/`imePadding` 键盘避让（API 30+ 用 `WindowInsetsController`/`setDecorFitsSystemWindows(false)`；低版本用 `adjustResize` + 兼容）。
  - `Api`（HttpURLConnection + JSON + Cookie 管理 + 错误映射 + 401 回调）、`AppState`/`Store`（bootstrap 数据 + 更新/持久化）、`RealtimeClient`（SSE）、`SseParser`（纯 Java，可单测）、`Ui`（dp/sp/颜色/tint/圆角背景/ripple/图标工具）、`Icons`（vector drawable 资源）。
  - 屏幕类：`LoginScreen`, `WorkspaceScreen`, `InboxScreen`, `ConversationScreen`, `ContactsScreen`, `ContactDetailScreen`, `ContactEditScreen`, `KnowledgeScreen`, `ArticleScreen`, `ArticleEditScreen`, `AnalyticsScreen`, `MeScreen`, `AutomationsScreen`, `CannedScreen`, `TeamScreen`, `ProfileEditScreen`, `PasswordScreen`, `ServerScreen`, `ImageViewerScreen`, `PushSettingsScreen` 等，均可拆成 Screen 类 + View 工厂。
  - 图片加载：线程池 + 内存缓存（LruCache）+ 磁盘缓存（cacheDir），占位/失败态。
  - 列表：平台 `ListView` + 自定义 `BaseAdapter` 或 `ScrollView`+LinearLayout（会话/联系人量小可用后者，但长列表需考虑性能；知识库/消息可用 LinearLayout）。消息列表用 `ListView`（stackFromBottom 或手动滚动）或 `LinearLayout`。
  - 附件选择：`ActivityResult`-less 方式：`startActivityForResult`（`onActivityResult`）+ 系统 `ACTION_GET_CONTENT`/`ACTION_OPEN_DOCUMENT`（文件）、`ACTION_IMAGE_CAPTURE`（相机 + LocalFileProvider）、相册选择（`ACTION_PICK` 或 `ACTION_GET_CONTENT image/*`，多选可用 `EXTRA_ALLOW_MULTIPLE`）。
  - 下拉刷新：原生 `SwipeRefreshLayout` 不在平台 SDK（AndroidX），自己实现或不用下拉（用刷新按钮/自动刷新即可）。允许用简单手势实现；若时间紧，至少提供明确的刷新入口与列表自动刷新。
- JVM 可测纯逻辑：SSE 解析、筛选/搜索/排序、时间/文件大小格式化、URL 规范化、错误映射、Markdown 解析可放纯 Java 类并沿用 `verify/` 单测风格（不依赖 org.json；可用自行实现的轻量 JSON 或只在 Android 端用 org.json —— org.json 是 `android.jar` 一部分，JVM 单测无法直接跑，若需测解析可考虑加极简 JSON 工具类；不强制）。

### 5.2 iOS（`clients/ios/`）
- 保留：bundle id `com.moosdesk.cs`、应用名「客服工作台」、版本 1.0.0、`build.sh`（Theos clang-ios 交叉编译 + ldid + zip IPA）、`verify.sh`、图标资源与 Info.plist 基本键。
- 移除/替换 WebView 相关：`WebViewController`（及 `WebKit` 框架链接与 `moos-bridge.js`/`embed_js.py` 的打包）；改为原生控制器体系。`SettingsViewController` 重写为原生「我的」及子页（或拆分为多个控制器）。`AppDelegate` 负责 window + 根控制器切换（登录/主页）+ 推送初始化。
- 构建断言：`verify.sh` 增加检查——源码不得出现 `WebView`/`WKWebView`/`UIWebView`/`WebKit`；Mach-O 依赖不得包含 `WebKit.framework`；`Payload` 中不得有 `moos-bridge.js`。现有检查（plist、图标、架构、ldid 等）保留并更新。
- 架构建议：
  - `MoosTheme`（颜色/字体/间距/圆角）、`MoosUI`（按钮、卡片、chip、头像、输入框、空态、toast、底部 sheet、导航栏、图标 helper 走 SF Symbols）。
  - `MoosApi`（NSURLSession、Cookie 手动管理：`NSHTTPCookieStorage` + 显式 Cookie header；JSON；multipart 上传；错误映射/401 通知）；`MoosStore`（单例状态 + 通知广播 + 数据更新方法）；`MoosSSE`（`NSURLSessionDataDelegate` 流式解析 SSE）；`MoosPushManager`（迁移现有推送/APNs 逻辑）；`MoosMarkdown`（NSAttributedString 渲染）；`MoosChartView`（CoreGraphics 图表）；`MoosImageLoader`（NSCache + 磁盘缓存）。
  - 控制器：`LoginViewController`, `WorkspacePickerViewController`, `MainTabBarController`（5 个 `UINavigationController` + 自定义 tab bar 或系统 UITabBar 外观）、`InboxViewController`, `ConversationViewController`, `ContactsViewController`, `ContactDetailViewController`, `ContactEditViewController`, `KnowledgeViewController`, `ArticleViewController`, `ArticleEditViewController`, `AnalyticsViewController`, `MeViewController`, `AutomationsViewController`, `CannedViewController`, `TeamViewController`, `ProfileEditViewController`, `PasswordViewController`, `ServerViewController`, `ImageViewerViewController` 等。
  - 键盘避让：UIScrollView keyboardInset / 约束动画；iPad 允许放大布局。
  - 附件：`UIImagePickerController`（相机/相册）、`UIDocumentPickerViewController`；图片保存到相册（`UIImageWriteToSavedPhotosAlbum`）；文件用 `QLPreviewController` 或 `UIDocumentInteractionController`/分享面板。
- 无运行时 → 必须保证**编译零警告/零错误** + `verify.sh` 全过 + 对拍照/相册/文件/推送/APNs/Info.plist 的静态审查；另写 `clients/ios/verify/` 记录（可参考 Android 的 verification.txt 形式：构建摘要、框架列表、符号/字符串抽查、源码审查清单）。

## 6. 验收标准（两个端各自满足）

1. **构建**：`bash clients/android/build.sh` 产出新 APK 并发布到 `public/downloads/moos-desk-android.apk`；`bash clients/ios/build.sh` 产出新 IPA 并发布到 `public/downloads/MoosDesk-iOS-unsigned.ipa`；`clients/ios/verify.sh` 通过（含新增无 WebView 断言）。
2. **不沿用网页**：两端源码与产物都不含 WebView/WebKit 页面加载；无 `moos-bridge.js`；所有请求只走 `/api/*` 与服务端 SSE/推送。Android 需用 emulator 实测：登录后能拿到会话列表；不能只做静态断言。
3. **功能完整**：第 2 节所有页面/操作可用且与真实服务端联调通过（Android 在模拟器 + 临时服务端实例上验证；iOS 编译+静态审查+对相同端点契约的一致性检查）。
4. **质量**：加载/错误/空态齐全；401 回登录；发送失败草稿保留；重复消息去重；键盘不遮挡输入框；通知权限请求时机合理；退出登录清理会话与推送；服务器地址切换后重新登录；无崩溃、无未捕获异常（emulator logcat 检查）。
5. **文档**：更新 `clients/android/README.md`、`clients/ios/README.md`（不再写「WebView 壳」，改为原生 App 架构、功能、构建、验证记录）；根 `README.md` 与 `src/pages/Download.jsx` 的客户端文案同步改为「原生应用」（去掉「原生外壳承载 Moss Desk」这类表述）。验证记录文件（`clients/android/verify/verification.txt` 等）更新为本次构建的 APK 哈希/大小/断言结果。
6. **不破坏既有功能**：推送协议测试（`clients/android/verify/run_push_tests.sh` 若保留）、服务端测试、Web 端不受影响（仅下载页文案/哈希/大小随产物更新）。

## 7. 分工与写入范围（避免冲突）
| 角色 | 写入范围 | 任务 |
| --- | --- | --- |
| lead | `docs/`、根 `README.md`、`src/pages/Download.jsx`、`public/downloads/*` 发布集成、最终集成验证 | 本契约、服务端必要改动（尽量零改动）、下载页文案、最终验证 |
| android-dev | `clients/android/**`（除 `public/downloads` 由构建脚本发布） | 原生 Android App 全部实现、构建、单测、emulator 联调、README/验证记录 |
| ios-dev | `clients/ios/**` | 原生 iOS App 全部实现、构建、静态验证记录、README |
| qa-verifier | 只读 + `docs/QA_NATIVE_APP.md` | 独立验收：构建产物检查、Android emulator 端到端回归、功能清单逐项核对、缺陷清单；不改源码 |

> 冲突规则：`public/downloads/` 由两端构建脚本写入（各自产物不同名）；若要同时重建，先通知 lead。服务端如需改动，先告知 lead，由 lead 改。

## 8. 快速事实（避免踩坑）
- 正式 4310 服务由 `bash deploy/serve.sh restart` 管理；临时测试用 `MOSS_DATA_DIR=/tmp/... PORT=43xx node server/index.js`，演示账号 `lin@wildway.coffee` / `wildway123`（seed 数据）；测试后关闭临时实例并清理。
- 演示租户 slug 为 `wildway`；种子数据有大量会话/联系人/文章/自动化/模板/快捷回复/团队。
- Android 工具链：JDK `pcr532-build/android-build/jdk17`、SDK `/vol1/@appshare/fn-deepseek-harness/pcr532-build/android-build/sdk`（build-tools 34/35、platforms android-34/35）、AVD `pcr532_avd`（x86_64 aosp_atd android-34；无 KVM，软件模拟，启动慢；adb 用 `sdk/platform-tools/adb`）。
- iOS 工具链：`/vol1/@appshare/fn-deepseek-harness/build-area/tc/bin/clang-ios`、SDK `/vol1/@appshare/fn-deepseek-harness/build-area/theos-src/sdks/iPhoneOS16.5.sdk`、`ldid`。
- 当前产物（会被本次替换）：APK 174,642 B（sha `d1cf5ba6…`）、IPA 140,275 B（sha `6d5c0480…`）。
- 登录 Cookie 名 `moss_session`；`GET /api/events` 需 Cookie；推送流用 `Authorization: Bearer <device token>`。
- 网页端只作数据模型参考，不要复用其组件/页面结构。
