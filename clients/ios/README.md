# Moss Desk 客服 · iOS 原生客户端（NATIVE APP v1）

100% 原生 Objective-C + UIKit 客服工作台，遵循 `docs/NATIVE_APP_CONTRACT.md`。所有页面由原生 View / ViewController 绘制，直接调用 `/api/*`（Cookie 鉴权）与 SSE 流；**不含 WebView / WKWebView / WebKit、不加载网页、不打包 `moos-bridge.js`**。可在 Linux 上用 Theos 交叉工具链离线编译出 arm64 未签名 IPA。

- Bundle ID：`com.moosdesk.cs`（与 Android 端一致）
- 显示名：`客服工作台`（图标为莫斯绿底 + 对话气泡与叶片；可执行文件名 `MoosDesk`）
- 最低系统：**iOS 15.0**，arm64（iPhone + iPad）
- 默认服务器：`https://moos.rust.eu.org`（登录页可修改并持久化 `NSUserDefaults`）
- 分发形态：**未签名 IPA**（`public/downloads/MoosDesk-iOS-unsigned.ipa`），`ldid -S` ad-hoc 签名，需自签侧载，非 App Store 分发

## 交付产物

| 项 | 值 |
| --- | --- |
| 路径 | `public/downloads/MoosDesk-iOS-unsigned.ipa` |
| 大小 | 637,653 bytes（624K）；可执行文件 1,515,456 bytes |
| SHA-256 | `e666558bb37f2a4dd4e755346b7a99d0728573e8a112a22e7360f61cee471b78` |
| 架构 / 最低版本 | Mach-O 64-bit arm64 / iOS 15.0（SDK 16.5） |
| 签名 | `ldid -S` ad-hoc，无 entitlements blob，**未经 Apple 开发者证书签名** |

> `zip` 会写入当前时间，重新构建后 sha256 会变化；以 `build.sh` / `verify.sh` 输出为准。

## 架构与目录

```
clients/ios/
├── build.sh                       # 生成图标 → clang-ios 编译链接 → .app → ldid -S → IPA
├── verify.sh                      # 归档、Mach-O、plist、图标、权限、无 WebView 审计、sha256
├── README.md                      # 本文件
├── resources/Info.plist           # 权限、ATS、图标、UILaunchScreen
├── tools/gen_icons.py             # 无 PIL 依赖生成 13 个图标 PNG
└── src/                           # 34 个 .m + 对应 .h，纯 UIKit 原生实现
    ├── main.m / AppDelegate.*     # 入口、窗口、登录/主页切换、通知 delegate、深链路由
    ├── MoosApi.* / MoosStore.*    # Cookie 会话、HTTP/multipart、全局状态与缓存
    ├── MoosSSE.* / MoosPushManager.*  # /api/events 流解析、MOSS PUSH v1、APNs token 上报
    ├── MoosCommon.* / MoosTheme.* / MoosUI.* / MoosImageLoader.* / MoosMarkdown.* / MoosChartView.*
    ├── MainTabBarController.*     # 会话 / 联系人 / 知识库 / 数据洞察 / 我的
    ├── LoginViewController.* / LaunchViewController.* / ServerViewController.* / TenantPickerViewController.*
    ├── InboxViewController.* / ConversationViewController.* / MoosMessageCell.* / ImageViewerViewController.*
    ├── ContactsViewController.* / ContactDetailViewController.* / ContactEditViewController.*
    ├── KnowledgeViewController.* / ArticleViewController.* / ArticleEditViewController.*
    ├── AnalyticsViewController.* / MeViewController.* / TeamViewController.* / CannedViewController.*
    └── AutomationsViewController.* / ProfileEditViewController.* / PasswordViewController.*
```

## 功能覆盖（契约 §2）

- **登录 / 工作区**：可编辑服务器地址与 http(s) 校验、邮箱密码登录、密码可见切换、多工作区 `switch-tenant`、Cookie 自动登录、401 回登录页、退出时停止推送并 `unregister`。
- **会话 Inbox**：`全部 / 我的 / 未读 / 已解决` chips + 计数、站点筛选、搜索、下拉刷新、`/api/events` 实时更新、Tab 未读角标、空态。
- **会话详情**：访客/客服/内部备注/AI/系统气泡、日期分隔、图片缩略图与全屏查看器、附件文件卡片下载/分享、邮件徽标；回复/内部备注模式、附件上传（拍照/相册/文件）、快捷回复、AI 助手 sheet、星标/指派/优先级/标签/解决重开、`read` 标记、SSE 去重追加。
- **联系人**：列表搜索、详情（标签/备注/统计/最近会话）、新建与编辑、发起会话。
- **知识库**：列表、原生 `NSAttributedString` Markdown 渲染详情、新建/编辑/删除。
- **数据洞察**：7/30/90 天 KPI 与环比、CoreGraphics 趋势图、渠道/主题/团队数据。
- **我的 / 设置**：资料编辑、修改密码、切换工作区、团队只读、自动化列表/开关/新建、快捷回复管理、推送开关与测试推送、服务器地址、关于、退出登录。
- **消息推送（MOSS PUSH v1）**：设备注册/注销、SSE 长连接 + 通知、通知点击打开对应会话、APNs token 上报（`MOOS_APNS_PRODUCTION=1` 切 production）。

## 构建与验证

```bash
bash clients/ios/build.sh    # 输出 IPA 路径、大小、sha256
bash clients/ios/verify.sh   # 归档/plist/Mach-O/图标/无 WebView 审计/签名/sha256
```

链接框架：`UIKit`、`Foundation`、`PhotosUI`、`UniformTypeIdentifiers`、`CoreGraphics`、`QuartzCore`、`UserNotifications`、`QuickLook`（**不含 WebKit**）。`verify.sh` 同时检查二进制、源码与包内无 WebView/bridge 引用。

## 安装与限制

- 未签名 IPA，需 AltStore / Sideloadly / 爱思助手 / TrollStore 等自签工具使用自己的 Apple ID 签名安装；仅 iOS 15+ 设备。
- APNs 需要 Apple 开发者证书、对应 Bundle ID 与推送能力；自签侧载的 APNs 通常不可用，应用会自动使用自建 SSE + 本地通知兜底。
- App Store 正式分发需 macOS + Xcode + 付费开发者账号签名与审核。
- Linux 环境无法运行 iOS 模拟器/真机，功能通过编译、静态与契约核对验证，未做设备端运行时测试；网络允许 http 自托管地址（`NSAllowsArbitraryLoads=true`）。
