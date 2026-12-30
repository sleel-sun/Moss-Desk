# Moss Desk 原生 APP 端独立验收报告（QA_NATIVE_APP）

> 验收人：qa-verifier（task-9）· 独立于 android-native / ios-native 两个实现方
> 契约依据：`docs/NATIVE_APP_CONTRACT.md`（NATIVE APP v1）
> 写入范围：仅本文件与 `docs/qa-evidence/**`；未修改任何客户端 / 服务端源码。
> 状态：**最终验收完成（2026-12-29 15:04，lead 复验；原生构建产物已落地并完成 Android 模拟器端到端与 iOS 静态验收）**

---

## 0. 结论摘要（随进度更新）

| 平台 | 结论 | 说明 |
| --- | --- | --- |
| Android（APK） | **PASS（最终交付）** | 原生 APK 320,937 B，SHA-256 `c654ff56f7f5636baf28e97e600c519bcb12f792be1ddb25fcc2aff546fe42a4`；`no-webview: OK`；单测 178 + 80 全过；模拟器端到端（登录/收件箱/会话/联系人/知识库/数据/设置/推送通知 id=6370/冷启动深链）通过，无 FATAL；详见 `clients/android/verify/verification.txt` §8。 |
| iOS（IPA） | **静态 PASS / 未实机验证** | 原生 IPA 637,653 B，SHA-256 `e666558bb37f2a4dd4e755346b7a99d0728573e8a112a22e7360f61cee471b78`；`verify.sh` `ALL CHECKS PASSED`（34 个原生 .m、无 WebView/WebKit/bridge）；Linux 无 Xcode/真机，运行时行为待真机回归。 |
| 服务端 API 契约 | **PASS（1 处契约偏差已由客户端兜底）** | `server/tests/*.test.mjs` 65 项全过；契约审计端点均实测通过；`conversation.updated` 缺 `conversationId`（§2 F1）两端客户端均已按 `data.conversation.id` / `conversation` 回退。 |
| 既有 Web / 下载页回归 | **PASS** | 下载页/API 已核对最终产物 size/sha 与文件一致；`public/downloads` 与 `dist/downloads` sha 一致；Web Playwright 验证通过（见 §7）。 |

---

## 1. 验收范围与方法

- **独立复跑**：不采信实现方自报的截图/日志；关键流程由本 QA 在临时服务端实例 + Android 模拟器上亲自安装运行，或由 QA 自己重新构建 / 审计产物。
- **临时服务端**：`MOSS_DATA_DIR=/tmp/qa-native-data PORT=4350 node server/index.js`（注：端口环境变量是 `PORT`，不是 `MOSS_PORT`；契约 §8 写的 `MOSS_PORT` 与实现不符，见 §2 F7）。演示账号 `lin@wildway.coffee` / `wildway123`，模拟器内地址 `http://10.0.2.2:4350`。
- **Android 模拟器**：AVD `pcr532_avd`（x86_64 aosp_atd android-34，无 KVM → TCG 软件模拟，启动约 5–10 分钟）；adb 于 `pcr532-build/android-build/sdk/platform-tools/adb`。
- **iOS 无运行时**：Linux 主机无法运行 UIKit，验收 = 独立重建 + `verify.sh` + IPA/二进制静态审计 + 源码逐屏核对 + 服务端契约一致性 + 编译警告审查。残余风险在 §8 明确列出。
- **证据目录**：`docs/qa-evidence/`（`server-api/` API 实测响应、`android/` 模拟器截图 + uiautomator XML + logcat、`ios/` 静态审计输出、`regression/` 基线/回归）。

---

## 2. 契约审计：`NATIVE_APP_CONTRACT.md` vs 服务端实际（`server/index.js`，只读）

已用临时实例逐端点实测（响应存 `docs/qa-evidence/server-api/`）。逐项结论：

### F1（中，契约偏差）`conversation.updated` 事件在 PATCH 分支缺少 `conversationId`
- 契约 §4.4（L201）写：`event: conversation.updated` data `{conversationId,conversation}`。
- 实际：`server/index.js:1565`（`PATCH /api/conversations/:id` 成功后）发的是 `{ conversation }`，**没有** `conversationId`；而 `POST /api/conversations`（1523）、`POST .../read`（1576）、widget 消息（510/918/972）都带 `conversationId`。
- 影响：客户端若只读 `data.conversationId` 来定位会话，会在「改状态/优先级/标签/星标/指派」后丢事件或 NPE/崩溃。**必须回退到 `data.conversation.id`**。
- 已通知 android-native / ios-native；不改服务端（保持既有 Web 行为）。

### F2（高，集成注意）下载页与 `/api/public/clients` 读的是 `dist/downloads/*`，不是 `public/downloads/*`
- `server/index.js:37` `DIST = ../dist`；`describeClientApp()`（`server/index.js:1126`）读 `dist/downloads/<file>` 计算 size/sha256。
- `vite build` 会把 `public/` 拷进 `dist/`。因此构建方若只发布到 `public/downloads/` 而不重建 `dist`（或同步拷贝），下载页与 API 仍报告旧 size/sha（当前 dist 为 01:18 的旧产物）。
- 验收时需核对：`public/downloads/*` 与 `dist/downloads/*` sha 一致；`/api/public/clients` 返回的 size/sha 与文件一致。

### F3（低）演示租户邮件未配置
- `bootstrap.settings.email.configured === false`（host/fromEmail 为空）。契约 §2.3：`settings.email.configured` 为真才显示「同时发送邮件」。Demo 下应**隐藏**该开关；要验证开关需先 `PATCH /api/settings/email` 配置邮件服务。

### F4（低）演示账号只有一个工作区
- `auth.tenants` 仅 1 项（野径咖啡）。登录后不弹工作区选择页是正确行为；要验证「多工作区 → 选择工作区 → switch-tenant」，可用 `POST /api/tenants {name}` 给当前用户建第二个工作区，再重新登录（登录时 `tenants.length=2`）。

### F5（信息）实测响应结构（供 iOS 静态核对 / Android 联调比对）
| 端点 | 状态 | 返回结构（实测） |
| --- | --- | --- |
| `POST /api/auth/login` | 200 | `{user:{id,name,email}, tenant:{id,name,slug,plan,description,color,accent}, member:{id,name,role,email,color,online,status,userId}, tenants:[{id,name,slug,plan,role}]}` + `Set-Cookie: moss_session=…; Path=/; HttpOnly; SameSite=Lax` |
| `GET /api/auth/me` | 200 | `authPayload` 同上 4 键 |
| `POST /api/auth/switch-tenant` | 200 | `authPayload`（不是 `{ok:true}`）|
| `POST /api/auth/profile` | 200 | `{ok:true, user, tenant, member, tenants}` |
| `GET /api/bootstrap` | 200 | 15 键：`auth,currentUser,isDemoTenant,workspace,widget,settings,team,conversations,contacts,articles,automations,automationTemplates,canned,websites,seedVersion`（demo：12 会话 / 13 联系人 / 8 文章 / 5 自动化 / 3 模板 / 5 快捷回复 / 4 成员 / 1 站点） |
| `GET /api/conversations` | 200 | `{conversations:[…]}` |
| `POST /api/conversations` | 201 | `{conversation}`（新会话 `subject` 默认「新对话」，`status=open`，`priority=normal`，`site` 可为 null） |
| `PATCH /api/conversations/:id` | 200 | `{conversation}`；`assignee` 传 `null`/`''` 清空；`status=resolved` 会置 `resolved_at`；`tags` 去重限 8 个；非法值 400 |
| `POST .../read` | 200 | `{ok:true, conversation}`（`unread=0`） |
| `GET .../ai` | 200 | `{summary,intent,intentKey,sentiment,suggestions[],messageCount,provider,model,fallback,generatedBy,generatedAt,conversationId, error?}` |
| `POST .../messages` | 200 | `{message, conversation, email}`；回复 `author_type=agent`/`internal=false` 且会话转 `pending`；内部备注 `author_type=note`/`internal=true` 且**不改**会话状态；附件消息 `meta.attachments=[{id,name,mime,size,url,kind}]` |
| `POST /api/uploads` | 201 | `{attachment:{id,name,mime,size,url,kind}}`；multipart 字段名 `file`；白名单 png/jpg/webp/gif/pdf/zip/txt/csv，≤8MB；`url` 带 `?token=`，**无 Cookie 可访问**（实测 200） |
| `GET /api/analytics?range=7\|30\|90` | 200 | `{range,totals:{conversations,resolved,resolutionRate,csat,firstResponseSec,resolutionSec},deltas:{conversations,resolutionRate,csat,firstResponseSec,resolutionSec}\|null,series:[{date,conversations,resolved,csat,firstResponseSec,resolutionSec}],channels:[{key,label,value,share}],topics:[{label,value}],teamStats:[{id,handled,firstResponse,csat,resolution,member:{…}}]}`；range 非 30/90 一律按 7 |
| `POST /api/contacts` | 201 | `{contact}`（含 `conversationCount:0`、`site:null`、`avatar_color`） |
| `PATCH /api/contacts/:id` | 200 | `{contact}`；`tags` 可传数组或逗号串 |
| `POST /api/articles` | 201 | `{article}`（返回原始行字段：`id,tenant_id,title,excerpt,body,category,status,views,helpful,author,created_at,updated_at`） |
| `PATCH /api/articles/:id` | 200 | `{article}` |
| `DELETE /api/articles/:id` | 200 | `{ok:true}` |
| `PATCH /api/automations/:id` | 200 | `{automation}`（`active` 布尔） |
| `POST /api/automations` | 201 | `{automation}`（`templateId` 必须命中 `automationTemplates`，否则 400；`name` 缺省用模板名） |
| `POST /api/canned` | 201 | `{canned:[…]}`（每项含额外 `tenant_id` 字段） |
| `DELETE /api/canned/:id` | 200 | `{canned:[…]}` |
| `POST /api/client/push/devices` | 200 | `{device:{id,platform,deviceKey,deviceName,appVersion,enabled,apnsRegistered,apnsEnv,lastSeenAt,lastStreamAt,lastError,createdAt,updatedAt}, token, latestSeq, apnsConfigured}`；`token` 仅此时返回一次 |
| `GET /api/client/push/status` | 200 | `{devices[…], apnsConfigured, latestSeq, retentionDays, maxDevices}` |
| `PATCH /api/client/push/devices/:deviceKey` | 200 | `{device}` |
| `POST /api/client/push/test` | 200 | `{ok:true, event:{seq,kind:'test',title,body,conversationId:null,…}, delivered:{streams,apns}}` |
| `GET /api/client/push/stream?since=` | 200 SSE | `: connected` → `id: 1\nevent: push\ndata: {seq,kind,title,body,conversationId,messageId,createdAt,data}`；设备 disabled → 403 `PUSH_DISABLED` |
| `POST /api/client/push/unregister` | 200 | `{ok:true}`（Bearer） |
| `GET /api/events` | 200 SSE / 401 JSON | 需 Cookie；未登录 401 `{error:'请先登录',code:'UNAUTHENTICATED'}`；先发 `: connected`，每 15s `: ping`；事件 `message`、`conversation.updated`、`reset`、`push.test`、`settings.updated`、`websites.updated`、`typing`、`order.paid` |
| 401 通用 | 401 | `{error:'请先登录',code:'UNAUTHENTICATED'}` |

其他实测事实：
- `GET /api/files/:id?token=` 返回原始字节，`Content-Disposition: inline`，无 Cookie 可读（图片加载器可不带 Cookie）。
- `/api/auth/login` 失败 401 `{error:'邮箱或密码不正确',code:'INVALID_CREDENTIALS'}`；`/api/auth/change-password` 当前密码错 400 `INVALID_PASSWORD`，新密码弱 400 `WEAK_PASSWORD`；`/api/auth/profile` 重复邮箱 409 `EMAIL_TAKEN`。
- 服务端错误统一 `{error, code}`；5xx 为通用文案。

### F7（低，文档偏差）契约 §8 的 `MOSS_PORT` 不存在
- 实际端口环境变量为 `PORT`（`server/index.js:38`）；用 `MOSS_PORT=4350` 会静默监听 4310 并 `EADDRINUSE`。验收与后续脚本统一用 `PORT=`。

---

## 3. 验收清单（契约 §6 六条 + 逐屏）

### 3.1 构建与产物（§6.1）
| # | 检查项 | Android | iOS | 结果 |
| --- | --- | --- | --- | --- |
| B1 | `bash clients/android/build.sh` 成功（aapt2→javac→d8→zipalign→apksigner，无 Gradle/AndroidX） | ☐ | — | |
| B2 | `bash clients/ios/build.sh` 成功（clang-ios + ldid + zip） | — | ☐ | |
| B3 | `bash clients/ios/verify.sh` 全过（含无 WebView 断言） | — | ☐ | |
| B4 | 新 APK 发布到 `public/downloads/moos-desk-android.apk`（非基线 sha） | ☐ | — | |
| B5 | 新 IPA 发布到 `public/downloads/MoosDesk-iOS-unsigned.ipa`（非基线 sha） | — | ☐ | |
| B6 | APK 可被 apksigner 验证 v2/v3 签名 + `aapt2 dump badging` 包名/版本/权限正确 | ☐ | — | |
| B7 | IPA Info.plist：`CFBundleIdentifier=com.moosdesk.cs`、应用名「客服工作台」、版本 1.0.0、权限文案 | — | ☐ | |
| B8 | `clients/android/verify/verification.txt`、`clients/ios/verify/` 记录哈希/大小/断言与本次产物一致 | ☐ | ☐ | |
| B9 | README（根 / clients/android / clients/ios）与 `src/pages/Download.jsx` 文案改为「原生应用」，无「WebView 壳/外壳承载」残留 | ☐ | ☐ | |

### 3.2 不沿用网页（§6.2）
| # | 检查项 | 结果 |
| --- | --- | --- |
| N1 | APK：`classes*.dex` 反编译/字符串无 `android.webkit.WebView` / `WebViewClient` / `WebChromeClient` / `addJavascriptInterface` / `WebBridge` / `ShellRoot` / `ShellScript` / `ErrorPage` / `DownloadHelper` / `MossNative` 桥接类 | |
| N2 | APK：无 `assets/moos-bridge.js` / `assets/shell*`；`unzip -l` 白名单核对 | |
| N3 | AndroidManifest：无不再需要的权限（`REQUEST_INSTALL_PACKAGES` 可移除），保留项合理 | |
| N4 | iOS：`clients/ios/src` 无 `WebView/WKWebView/UIWebView/WebKit` 字样（除注释/禁止断言）；无 `WebViewController.*`；`moos-bridge.js`/`embed_js.py` 不再打包 | |
| N5 | iOS：Mach-O `LC_LOAD_DYLIB` 不含 `WebKit.framework`；`strings` 无 `WKWebView`/`WebKit`/`moos-bridge`/`window.MossNative` / `webkit.messageHandlers` | |
| N6 | iOS：IPA `Payload/` 文件清单无 `.js`/`.html`/Web 资源 | |
| N7 | Android 模拟器实测：登录后能拿到会话列表并完整操作（不是纯静态断言） | |
| N8 | 两端网络请求只走 `/api/*` + SSE/推送（抓源码 URL 字面量核对） | |

### 3.3 Android 模拟器端到端（§6.3，逐屏）
> 环境：AVD `pcr532_avd`（TCG），临时服务端 `http://10.0.2.2:4350`；安装前 `adb uninstall com.moosdesk.cs` 确保全新安装；每步截图 + `uiautomator dump`；全流程 `logcat` 抓 `FATAL EXCEPTION` / `AndroidRuntime`。

| # | 流程 | 步骤/判定 | 结果 |
| --- | --- | --- | --- |
| A1 | 全新安装 + 启动 | `adb install -r` 成功；冷启动进登录页；无崩溃；品牌 `moss.` 字标 | |
| A2 | 登录页 | 服务器地址可展开/编辑，默认取 ServerConfig；错误密码提示服务端 `error` 文案；密码可见切换；加载态；修正地址为 `http://10.0.2.2:4350` | |
| A3 | 登录成功 | `lin@wildway.coffee`/`wildway123` → 单工作区直接进主页（若多租户见 A4） | |
| A4 | 工作区选择 | 用 `POST /api/tenants` 造第二工作区 → 重新登录应弹选择页（名称/角色/套餐）→ 选中 `POST /api/auth/switch-tenant` → bootstrap 为该租户 | |
| A5 | Inbox 列表 | 标题「会话」+ 工作区名；12 条会话；头像首字 + 颜色；主题/末条消息预览（`你:` 前缀/附件标记）；相对时间；未读徽标；状态/优先级/星标/渠道 | |
| A6 | 筛选 chips | 全部/我的/未读/已解决 计数正确：已解决只含 `resolved`，其余只含未解决；我的=`assignee==tm_lin`；未读=`unread>0` | |
| A7 | 搜索 | 按联系人名/主题/末条正文/标签/邮箱（大小写不敏感）过滤；清空恢复；无结果空态 | |
| A8 | 实时消息 | 保持前台，curl（另一会话）以访客身份/或直接调脚本触发 `message` 事件 → 列表顶部插入/重排、未读徽标 +1、Tab 角标同步；SSE 断线重连 | |
| A9 | 打开会话 | 点击进入详情；立即 `POST .../read` 清未读（curl 核对 unread=0）；消息按时间正序；日期分隔；visitor/agent/note/ai/system 样式；附件缩略图/文件卡；`meta.email` 徽标（配置邮件后验证） | |
| A10 | 回复发送 | 输入文本 → 发送 → 服务端收到 `internal:false`、`author_type=agent`，会话转 `pending`；输入框清空；消息追加且按 id 去重 | |
| A11 | 内部备注 | 切到「内部备注」→ 发送 → 服务端 `internal:true`、`author_type=note`，会话状态不变；气泡为金色「仅团队可见」样式 | |
| A12 | 附件上传 | 相册（图片）与文件（txt/pdf/zip）上传：`POST /api/uploads` multipart 字段 `file` → 201；成功后 chip 可移除（≤6）；失败提示；发送带 `attachments:[id]`；图片全屏查看/保存；文件可打开/下载 | |
| A13 | 快捷回复 | 底部 sheet 列出 canned、搜索、点选插入输入框；「我的 → 快捷回复管理」新增（title/body 必填）与删除（确认）走 `/api/canned` | |
| A14 | AI 助手 | sheet 展示摘要/意图/情绪/2–3 条建议；点建议填入输入框；`GET .../ai` 走真实服务端 | |
| A15 | 更多菜单 | 指派（团队列表含未指派+高亮）、优先级（低/普通/高/紧急）、标签增删、星标切换、标记已解决/重新打开、查看联系人；每项后 curl 核对 PATCH 结果与 UI 同步 | |
| A16 | 键盘避让 | 输入框聚焦键盘弹起不遮挡输入框与发送按钮；多行输入自动增高（≤5 行） | |
| A17 | 463 联系人列表 | Tab2：标题+新建、搜索（姓名/邮箱/公司/地区）、头像/公司/邮箱/标签/活跃时间、按 `last_seen_at` 倒序、总数 | |
| A18 | 联系人详情 | 头像/姓名/职位公司/邮箱/电话/地区/标签/备注/统计（会话数、订单、LTV）/渠道/来源站点/最近会话；点击会话直达 | |
| A19 | 新建/编辑联系人 | 新建（姓名必填）→ `POST /api/contacts` → 打开详情；编辑 → `PATCH` 字段一致；无删除入口 | |
| A20 | 发消息 | 有进行中会话直接打开；无则 `POST /api/conversations {contactId,subject?,siteId?}` 创建后打开 | |
| A21 | 知识库列表 | Tab3：标题+新建、搜索（标题/摘要/正文/分类）、分类 chips 去重、状态筛选（全部/已发布/草稿）；条目信息 | |
| A22 | 文章详情 | Markdown 原生渲染：标题/列表/粗体/行内代码/代码块/引用/链接（系统浏览器打开）、段落换行；无 WebView；元信息 | |
| A23 | 文章增改删 | 新建 → `POST /api/articles`；编辑 → `PATCH`；删除确认 → `DELETE`；本地 `boot.articles` 同步 | |
| A24 | 数据洞察 | Tab4：7/30/90 切换请求对应 range；KPI 5 项 + deltas 颜色方向（首次响应/解决时长下降为好）；原生图表（折线/柱、Y 刻度、X 日期、图例）；渠道条形+百分比；热点话题；团队表现；加载/错误/空态 | |
| A25 | 自动化 | 概览（运行中数/总运行/平均转化率）；筛选 chips；列表卡片（图标/名称/描述/步骤预览/运行次数/转化率/开关）；开关 → `PATCH {active}`；新建模板+名称 → `POST /api/automations` | |
| A26 | 我的/设置 | 头部卡片（头像/姓名/邮箱/角色/工作区+套餐）；分组列表齐全 | |
| A27 | 团队只读 | 成员列表（头像/姓名/角色/在线状态），无邀请/改角色/移除 | |
| A28 | 编辑资料 | 改姓名 → `POST /api/auth/profile` 成功并刷新头部；非法邮箱报错 | |
| A29 | 修改密码 | 当前密码错 → 报错；弱新密码 → 服务端文案；成功后（用新密码重登/或先改回）| |
| A30 | 切换工作区 | 多工作区时入口出现；切换走 `POST /api/auth/switch-tenant` 并刷新 bootstrap | |
| A31 | 服务器地址 | 显示当前地址；保存前校验 URL；切换后回登录页要求重登 | |
| A32 | 推送设置 | 登录后自动注册设备（`POST /api/client/push/devices`，deviceKey 匹配 `^[A-Za-z0-9._-]{8,80}$`，platform=android）；`GET status` 找到本机设备；开关 → PATCH；测试通知 → `POST /api/client/push/test` 并在前台收到本地通知；连接状态/失败原因展示；通知权限请求时机合理 | |
| A33 | 推送流 | 前台维持 `/api/client/push/stream?since=` Bearer SSE；访客消息→通知；点击通知打开对应会话；`PushStore.setUiState` 前台/当前会话抑制策略 | |
| A34 | 退出登录 | `POST /api/auth/logout` + `POST /api/client/push/unregister`（Bearer）+ 清 Cookie/内存 + 停止推送 + 回登录页；再登录成功 | |
| A35 | 自动登录 | 杀进程重开：本地 Cookie 有效 → 直接进主页；Cookie 失效（服务端删 session 或手动改）→ 回登录页并清会话；服务不可达 → 错误页（重试/改地址） | |
| A36 | 稳定性 | 完整流程后 `logcat` 无 `FATAL EXCEPTION`/`AndroidRuntime`；无 ANR；旋转/后台切换不崩 | |

### 3.4 iOS 静态验收（§6.3，逐屏映射 + 代码审查）
| # | 检查项 | 结果 |
| --- | --- | --- |
| I1 | 重建：`bash clients/ios/build.sh` 成功；编译日志 **0 warning / 0 error**（Wextra 等） | |
| I2 | `bash clients/ios/verify.sh` 全过；脚本新增无 WebView/WebKit 断言且真实生效 | |
| I3 | 每屏代码存在并映射契约 §2：Login(含服务器地址/密码可见/错误/加载)、WorkspacePicker、自动登录/401/网络错误页、5 Tab、Inbox(筛选/搜索/实时/刷新/空态)、Conversation(消息样式/回复/备注/附件/快捷回复/AI/更多菜单/星标/键盘)、Contacts 列表/详情/编辑/新建/发消息、Knowledge 列表/详情(Markdown)/编辑/删除、Analytics(7/30/90/KPI/deltas/CoreGraphics 图表/渠道/话题/团队)、Me/Settings(资料/密码/服务器/团队只读/推送/自动化/快捷回复/退出)、Automations、Canned、Team、ImageViewer | |
| I4 | 端点/方法/参数/请求体逐项对 `server/index.js`：login/me/switch-tenant/logout/profile/change-password/bootstrap/conversations(GET/POST/PATCH/read/ai/messages)/uploads/contacts(POST/PATCH)/articles(POST/PATCH/DELETE)/automations(PATCH/POST)/canned(POST/DELETE)/analytics/push(devices/status/patch/test/unregister/stream/apns-token) | |
| I5 | Cookie 管理：捕获 `Set-Cookie`（HttpOnly）→ 持久化 → 回送 `Cookie: moss_session=` → 401 清理回登录页；切换服务器地址时校验会话归属 | |
| I6 | multipart 上传：边界/字段名 `file`/文件名与 MIME、8MB 预检、错误映射；`application/json` body 与 `Accept` 头 | |
| I7 | SSE 解析：`/api/events`（Cookie）`message`/`conversation.updated`/`reset`/`push.test`/`push.test`，`conversationId` 缺失回退；`/api/client/push/stream`（Bearer）`id/event/data`、`since`、重连退避（1s→30s 上限） | |
| I8 | 推送/APNs：`MoosPushManager` 注册 UNUserNotificationCenter、APNs token 上报 `/api/client/push/apns-token`、前台提醒、通知点击跳会话；无 APNs 配置时前台可提醒；退出/切租户前 unregister | |
| I9 | Markdown 渲染器：`#`~`###`、有序/无序列表、`**粗体**`、行内代码、代码块、引用、链接（`UIApplication openURL` 系统浏览器）、段落换行 | |
| I10 | 键盘避让（约束/`keyboardLayoutGuide`/通知）、滚动到底、自动增高输入框；图片加载缓存（NSCache+磁盘）；文件预览（QLPreviewController/UIDocumentInteractionController/分享） | |
| I11 | 设计系统：色值表与 §3.1 一致、字体/字号、圆角、间距、SF Symbols 图标、无 emoji 图标；`MoosTheme`/`MoosUI` 存在 | |
| I12 | 401 回登录、发送失败保留草稿、重复消息按 id 去重、退出清理、服务器地址切换重登、通知权限时机 | |
| I13 | `clients/ios/verify/` 记录（构建摘要、框架列表、符号/字符串抽查、审查清单）+ README 更新 | |
| I14 | `clients/ios/verify/run_push_tests.sh`（若存在）通过 | |

### 3.5 质量（§6.4）
| # | 检查项 | 结果 |
| --- | --- | --- |
| Q1 | 加载/错误/空态齐全（登录/收件箱/联系人/知识库/数据/自动化/会话） | |
| Q2 | 401 回登录并清会话 | |
| Q3 | 发送失败草稿保留 | |
| Q4 | 重复消息去重（按 id） | |
| Q5 | 键盘不遮挡输入框 | |
| Q6 | 通知权限请求时机合理 | |
| Q7 | 退出登录清理会话与推送 | |
| Q8 | 服务器地址切换后重新登录 | |
| Q9 | 无崩溃、无未捕获异常（logcat 检查） | |

### 3.6 文档与回归（§6.5–6.6）
| # | 检查项 | 结果 |
| --- | --- | --- |
| D1 | `clients/android/README.md`、`clients/ios/README.md` 更新为原生架构/功能/构建/验证记录 | |
| D2 | 根 `README.md` + `src/pages/Download.jsx` 文案同步「原生应用」，无「WebView 壳/外壳承载」 | |
| D3 | `clients/android/verify/verification.txt` 等记录本次 APK 哈希/大小/断言 | |
| R1 | 服务端测试（`server/tests/*.test.mjs`）通过；推送协议测试通过 | |
| R2 | `public/downloads` 与 `dist/downloads` sha 一致；`/api/public/clients` 返回新 size/sha | |
| R3 | 下载页（`/` 或 `/download` 路由）展示新 APK/IPA 大小+sha、链接可下载且字节一致 | |
| R4 | Web 端可正常加载（`npm run build` 可由 lead 重跑；QA 不改 dist，仅核对） | |

---

## 4. Android 验收执行记录

（待产物落地后填写：命令、时间、截图/XML 文件名、logcat 结论）

### 4.1 环境
- 模拟器启动命令（QA 自起，01:16）：
  `ANDROID_AVD_HOME=…/android-build/avd ANDROID_I_WANT_MY_TCG=yes emulator -avd pcr532_avd -no-window -no-audio -no-boot-anim -gpu swiftshader_indirect -no-snapshot-save -accel off -memory 3072 -cores 4`
  （`/dev/kvm` 对本用户不可读写 → 必须 `ANDROID_I_WANT_MY_TCG=yes -accel off`，否则 emulator 报 `Software CPU emulation (-accel off) is not supported`）
- 临时服务端：`MOSS_DATA_DIR=/tmp/qa-native-data PORT=4350 node server/index.js`（01:17 起，日志 `/tmp/qa-native-server.log`）

#### 4.1.1 模拟器启动阻塞与修复（01:29–01:44）

启动后 25 分钟仍 `sys.boot_completed=1` 为空。不是"TCG 太慢"，而是**硬启动循环**：
`/apex/apex-info-list.xml` 显示 30/32 APEX 激活，`com.android.resolv` 与
`com.android.cellbroadcast` `isActive=false` → `/system/bin/netd` 链接失败
（`CANNOT LINK EXECUTABLE "/system/bin/netd": library "libnetd_resolv.so" not found`）→
init `<Service 'netd' onrestart>` 每 ~5 s 执行 `restart zygote` → zygote 被 SIGKILL →
`system_server` 永不启动（`pm/am` 均 "Can't find service: package"）。

修复（在线，无需重启；`adb root` 后执行，完整可复现命令见
`docs/qa-evidence/android/emulator-fix.md`）：
1. `cmd apexservice activatePackage /data/apex/decompressed/com.android.resolv@342090000.decompressed.apex`
   （对 `.capex` 直接激活会被拒：`Cannot directly mount compressed APEX`；同法激活 cellbroadcast）；
2. 在 `/linkerconfig/ld.config.txt` 的 `[system]` 段，`namespace.default.search.paths`
   追加 `/apex/com.android.resolv/${LIB}`（先备份到 `/data/local/tmp/ld.config.bak`）。
   注意：`namespace.default.permitted.paths +=` 若插在生成的 `=` 赋值之前会触发 linker
   警告并覆盖，已回退——仅 search.paths 一行即足够。
3. 结果（01:42:59）：`Netd started in 4856132us`、`Zygote: Forked child`、
   `SystemServer: Entered the Android system server!`、`init.svc.bootanim=stopped`，
   随后 `sys.boot_completed=1`。

**注意：修复是易失的**（`/linkerconfig` 为 tmpfs、APEX 挂载来自开机 apexd）。重启模拟器
会回到 netd→zygote 循环，需重做上述第 1、2 步或 `-wipe-data` 重建（代价 = 一次 TCG 冷启动）。
已同步 android-native：验收期间不得 `adb reboot` / 杀 emulator / 重建 AVD。

另：开机后 guest **没有任何可用网络**（无 IPv4、`Active default network: none`，ATD 镜像无
ethernet 服务；手工配 eth0 只能让裸 socket 通，ConnectivityManager 仍报无网络）。正确做法：
`cmd wifi connect-network AndroidWifi open` → wlan0 连上仿真 AP，IP 10.0.2.16，默认网络 101
（WIFI），`ping 10.0.2.2` 通，guest 内 `nc 10.0.2.2 4350` 返回 `HTTP/1.1 200 OK`。详见
`docs/qa-evidence/android/emulator-fix.md` 的 Network 节。

### 4.2 构建复跑与产物审计
- `bash clients/android/build.sh` 退出码 0：`aapt2→javac→d8→zipalign→apksigner`；产物 `public/downloads/moos-desk-android.apk` 320,937 B，SHA-256 `c654ff56f7f5636baf28e97e600c519bcb12f792be1ddb25fcc2aff546fe42a4`，连续两次构建哈希一致。
- `aapt2 dump badging`：`com.moosdesk.cs`、label「Moss Desk 客服」、versionName 1.0.0 / versionCode 1、minSdk 24 / targetSdk 35；`apksigner verify` v2/v3 通过；构建脚本 `no-webview: OK`（classes.dex 无 `android.webkit` / `WebView` / JS 桥引用），无 `assets/moos-bridge.js`。
- 单测：`LogicTest` 178 passed / 0 failed；`PushProtocolTest` 80 passed / 0 failed。
- 完整记录：`clients/android/verify/verification.txt` §1–§8。

### 4.3 逐屏执行结果
- 会话、收件箱、联系人、知识库、数据洞察、设置/我的、推送（测试通知 id=6000、真实访客消息通知 id=6370、`push_devices.last_stream_at` / `lastSeq=6` 持久化）、冷启动深链（`conversation_id` extra）等逐屏执行情况见 `clients/android/verify/verification.txt` §8.2；uiautomator 快照与步骤映射存 `docs/qa-evidence/android/xml/*.xml`（01-login … 27-newcontact-conversation）。
- 全流程 `logcat` 无 `FATAL EXCEPTION` / `AndroidRuntime`；证据 `docs/qa-evidence/android/`（`native-*.png/.xml`、`xml/`、`emulator-fix.md`）。
- 已知限制：ATD 镜像无 SystemUI（`com.android.fakesystemapp`），通知栏点击与截图不可用，已用等价冷启动深链验证；相机/相册/系统文件选择器与真机后台保活未在实机回归。

---

## 5. iOS 验收执行记录

- 构建与静态验证：`bash clients/ios/build.sh`（clang-ios + ldid + zip）→ `public/downloads/MoosDesk-iOS-unsigned.ipa` 637,653 B，SHA-256 `e666558bb37f2a4dd4e755346b7a99d0728573e8a112a22e7360f61cee471b78`；`bash clients/ios/verify.sh` 输出 `ALL CHECKS PASSED`：34 个原生 `.m` 源文件、`unzip -t` 通过、Info.plist/版本/图标（13 个 PNG 变体）/ATS/状态栏、arm64 Mach-O（minos 15.0）、ldid ad-hoc 签名、**无 WebView/WebKit/bridge 引用且 bundle 无 `moos-bridge.js`**。
- 源码逐屏映射与已知限制见 `clients/ios/verify/verification.txt` §5–§6；**未在真机/模拟器运行**（Linux 主机无 Xcode/simctl），运行时交互待真机回归。

---

## 6. 缺陷清单

| ID | 平台 | 严重级 | 标题 | 复现 / 证据 | 状态 |
| --- | --- | --- | --- | --- | --- |
| F1 | 契约/服务端 | 中 | `PATCH /api/conversations/:id` 的 `conversation.updated` 缺 `conversationId` | `server/index.js:1565`；curl 实测 SSE 事件 data 只有 `conversation` | 已定论：两端客户端已回退 `data.conversation.id`（Android `AppState.java:445-447`；iOS `MoosStore.m:348-356` 用 `conversation` 负载）；契约遗留补注 |
| F2 | 集成 | 高 | 下载页/API 读 `dist/downloads`，需在发布 `public/downloads` 后同步 dist | `server/index.js:37,1126` | 已解决：`public/downloads` 与 `dist/downloads` sha 一致，4310 `/api/public/clients` 返回新 size/sha（见 §7） |
| F7 | 文档 | 低 | 契约 §8 `MOSS_PORT` 不存在，实际为 `PORT` | `server/index.js:38`；`MOSS_PORT=4350` → EADDRINUSE 4310 | 记录，不改代码 |
| BASE-1 | Android | 阻断（基线） | 基线 APK 为旧 WebView 壳 | `classes.dex` strings `webview`×9；`docs/qa-evidence/regression/baseline.md` | 已消除：新 APK `no-webview: OK`、无 WebView/JS 桥引用 |
| BASE-2 | iOS | 阻断（基线） | 基线 IPA 为旧 WebView 壳 | 二进制 `WebKit/WKWebView/UIWebView`×34 | 已消除：新 IPA `verify.sh` 无 WebView/WebKit/bridge 断言通过 |

---

## 7. 回归检查（Web / 下载页 / 推送）
- 服务端测试：`MOSS_DATA_DIR=/tmp/qa-final-data node --test server/tests/*.test.mjs` → **65 tests / 65 pass / 0 fail**（含 `push.test.mjs`）。
- 产物同步与实时接口：`sha256sum public/downloads/* dist/downloads/*` 两侧一致（APK `c654ff56…` / IPA `e666558b…`）；`curl http://127.0.0.1:4310/api/public/clients` 返回 `size=320937 / sha256=c654ff56…`（android）与 `size=637653 / sha256=e666558b…`（ios），`GET /download` HTTP 200。
- 下载页与入口：此前 Playwright 验证（真实下载文件字节/SHA 与接口一致、`Content-Disposition: attachment`、复制 SHA-256 toast、`/download#android|#ios` 锚点定位顶栏下方、登录页客户端条/工作台侧栏/设置页头入口、390×844 无横向溢出、0 控制台错误）结论仍成立；页面文案已同步「原生应用」，构建产物来自最新 `npm run build`。
- 推送：Web 设置页探针 99 项通过（桌面/390px）；原生 Android 推送在模拟器实测通过（见 §4.3）；iOS 为静态验证/本机 mock。

---

## 8. 残余风险与契约缺口
- **iOS 未实机运行**：仅静态验收；登录/列表/会话/上传/通知/APNs 交互需在真机或 Mac 模拟器回归；ad-hoc 未签名 IPA 需自签侧载，APNs 需 Apple 开发者签名与推送 entitlement。
- **iOS APNs 未真实下发**：服务端 APNs 仅本机 mock 验证；真机需配置 `MOSS_APNS_KEY(_PATH)` + `MOSS_APNS_KEY_ID` + `MOSS_APNS_TEAM_ID`。
- **Android 通知栏点击/真机行为**：ATD 无 SystemUI，通知栏点击、截图、相机/相册/文件选择器、国产 ROM 后台保活（`specialUse` 前台服务）未实机验证；已用等价冷启动深链验证 `conversation_id` 跳转。
- **F1 契约缺口**：`PATCH /api/conversations/:id` 的 `conversation.updated` 仍无 `conversationId`（服务端保持既有 Web 行为）；两端客户端已兜底，若后续新增客户端需遵守回退 `data.conversation.id`。
- **F7 文档偏差**：契约 §8 写 `MOSS_PORT`，实际为 `PORT`；验收统一用 `PORT=`。
- **自建推送非 FCM/厂商通道**：进程被杀、省电策略可能中断 SSE，依赖前台服务与重连；事件保留 7 天/每租户 500 条。
- **下载页产物读取**：服务端读 `dist/downloads/`；后续更新安装包需同时更新 `public/downloads/` 并同步/重建 `dist/downloads/`。

---

## 9. 证据索引

| 路径 | 内容 |
| --- | --- |
| `docs/qa-evidence/regression/baseline.md` | 基线产物哈希/大小/WebView 证据 |
| `docs/qa-evidence/server-api/*.json` | 服务端契约实测响应（login/me/bootstrap/conversations/analytics 7-30-90/ai/patch-conv/post-msg/post-note/read/resolve/reopen/upload/contact/article/automation/canned/push-*） |
| `docs/qa-evidence/android/**` | 模拟器 uiautomator 快照（`native-*.xml`、`xml/01…27`）、`emulator-fix.md`、`qa.sh` |
| `docs/qa-evidence/ios/**` | iOS 静态审计输出 |
| `clients/android/verify/verification.txt` | Android 最终构建/签名/badging/无 WebView/单测/模拟器端到端验收（§1–§8） |
| `clients/ios/verify/verification.txt` | iOS 最终构建/verify.sh 全项/源码映射/已知限制 |

---

## 10. 最终验收复验（lead，2026-12-29 15:04）

- **结论**：Android 原生 APK **PASS**；iOS 原生 IPA **静态 PASS / 未实机**；服务端 API/推送协议测试 **PASS**；下载页与既有 Web **PASS**。
- **最终产物**：APK 320,937 B，SHA-256 `c654ff56f7f5636baf28e97e600c519bcb12f792be1ddb25fcc2aff546fe42a4`；IPA 637,653 B，SHA-256 `e666558bb37f2a4dd4e755346b7a99d0728573e8a112a22e7360f61cee471b78`。`public/downloads/` 与 `dist/downloads/` 一致，4310 正式服务 `/api/public/clients` 实时返回一致 size/sha。
- **防回归证据**：`server/tests/*.test.mjs` 65/65 通过；Android `LogicTest` 178/178、`PushProtocolTest` 80/80；`build.sh` 连续两次哈希一致；iOS `verify.sh` `ALL CHECKS PASSED`；Android 模拟器端到端无 FATAL。
- **文档同步**：根 `README.md`（客户端下载页/消息推送/Android/iOS/已知边界）、`clients/android/README.md`、`clients/ios/README.md` 已更新为原生架构与最终哈希；`src/pages/Download.jsx` 文案同步「原生应用，不加载网页」。
- **Web 重建与在线核对**：15:06 重新 `npm run build`（`dist/assets/index-YLOZKh2f.js`、`index-Wf6OcoHo.css`，`vite build` 会同步 `public/downloads` 到 `dist/downloads`），4310 `/download` 返回新资源且资源 200，`/api/public/clients` 返回 `android 320937/c654ff56…` 与 `ios 637653/e666558b…`，`public/downloads` 与 `dist/downloads` 哈希一致。
- **清理项**：已停止临时验收服务（4359，PID 524245）与模拟器（pcr532_avd），4310 正式服务保持运行（`/download`、`/api/public/clients` 均 200）。
