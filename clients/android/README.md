# Moss Desk 客服 · Android 原生客户端（NATIVE APP v1）

100% 原生 Java + Android Framework View 客服工作台，遵循 `docs/NATIVE_APP_CONTRACT.md`。所有页面均由原生 View / Activity 绘制，直接调用 `/api/*`（Cookie 鉴权）与 SSE 流；**不含 WebView / WebKit、不加载网页、不使用 JS 桥接**。沿用 aapt2 → javac → d8 → aapt add → zipalign → apksigner 离线构建链，无需 Gradle 或联网。

| 项 | 值 |
| --- | --- |
| 应用名 | Moss Desk 客服 |
| 包名 | `com.moosdesk.cs` |
| 版本 | `1.0.0`（versionCode 1） |
| minSdk / targetSdk / compileSdk | 24 / 35 / 34 |
| 默认站点 | `https://moos.rust.eu.org`（登录页 / 设置页可修改，存 SharedPreferences） |
| 签名 | debug keystore，APK Signature Scheme v2/v3（`apksigner verify` 通过） |
| 产物 | `public/downloads/moos-desk-android.apk`（320,937 bytes） |
| SHA-256 | `c654ff56f7f5636baf28e97e600c519bcb12f792be1ddb25fcc2aff546fe42a4` |
| 许可 | Apache-2.0 |

## 目录结构

```
clients/android/
├── build.sh                       # 纯命令行构建；产物复制至 build/ 与 public/downloads/
├── README.md                      # 本文件
├── LICENSE                        # Apache-2.0
├── app/src/main/
│   ├── AndroidManifest.xml        # 权限、前台推送服务、FileProvider
│   ├── assets/config.properties   # 默认站点 site_url=...
│   ├── java/com/moosdesk/cs/
│   │   ├── MainActivity.java      # 原生根容器：登录 / 工作区选择 / 底部五 Tab 路由 / 深链
│   │   ├── Api.java / J.java / AppState.java / ServerConfig.java   # HTTP、JSON、会话状态、服务器配置
│   │   ├── Realtime.java / SseParser.java / PushService.java / PushStore.java / PushProtocol.java / PushManager.java / Notifications.java
│   │   ├── LoginScreen.java / WorkspacePickerScreen.java / HomeScreen.java / InboxTab.java / ConversationScreen.java
│   │   ├── ContactsTab.java / ContactDetailScreen.java / ContactEditScreen.java
│   │   ├── KnowledgeTab.java / ArticleScreen.java / ArticleEditScreen.java / MarkdownView.java
│   │   ├── AnalyticsTab.java / TrendChartView.java / BarView.java
│   │   ├── MeTab.java / TeamScreen.java / CannedScreen.java / AutomationsScreen.java / AutomationCreateScreen.java
│   │   ├── ProfileEditScreen.java / PasswordScreen.java / ServerScreen.java
│   │   └── Ui.java / Sheet.java / TopBar.java / Files.java / ImageLoader.java / ImageViewer.java / ZoomImageView.java / Links.java / LocalFileProvider.java / Format.java / Screen.java
│   └── res/                       # 自适应图标、颜色、样式、字符串
└── verify/                        # 逻辑单测、推送协议单测、UI dump 与截图、verification.txt
```

## 功能覆盖（契约 §2）

- **登录 / 工作区**：可编辑服务器地址（http(s) 校验）、邮箱密码登录、多工作区 `switch-tenant`、Cookie 自动登录、401 回登录、退出登录并停止推送/注销设备。
- **会话 Inbox**：`全部 / 我的 / 未读 / 已解决` chips + 计数、网站筛选、搜索、下拉刷新、`/api/events` 实时更新与底部角标、空态。
- **会话详情**：访客/客服/内部备注/AI/系统消息气泡、日期分隔、图片缩略图与全屏缩放、附件下载/打开/分享、邮件发送徽标；回复/内部备注模式、附件上传（拍照/相册/文件）、快捷回复、AI 助手 sheet、星标/指派/优先级/标签/解决重开、`read` 标记、SSE 去重追加。
- **联系人**：列表搜索、详情（统计/标签/备注/最近会话）、新建/编辑、发起会话。
- **知识库**：列表、原生 Markdown 渲染详情、新建/编辑/删除。
- **数据洞察**：7/30/90 天 KPI 与环比、原生趋势图/柱状图、渠道/主题/团队数据。
- **我的 / 设置**：资料编辑、密码修改、切换工作区、团队、自动化列表/开关/新建、快捷回复管理、推送开关与测试推送、服务器地址、退出登录。
- **MOSS PUSH v1**：自建 SSE 前台服务（`specialUse`）、本地通知、通知点击深链打开会话、前台抑制重复提醒、指数退避重连。

## 构建与验证

```bash
export JAVA_HOME=/vol1/@appshare/fn-deepseek-harness/pcr532-build/android-build/jdk17
bash clients/android/build.sh
bash clients/android/verify/run_logic_tests.sh      # 纯逻辑单测
bash clients/android/verify/run_push_tests.sh       # 推送协议单测
```

产物同时写入 `clients/android/build/moos-desk-android.apk` 与 `public/downloads/moos-desk-android.apk`；验证断言、badging、权限、哈希与模拟器记录见 `clients/android/verify/verification.txt`。

## 安装与说明

- 直接安装 APK；首次启动允许未知来源即可。默认连接 `https://moos.rust.eu.org`，在登录页或「我的 → 服务器地址」可切到自托管 http(s) 地址。
- 为方便自托管内网部署，`usesCleartextTraffic=true` 允许明文 http；公网部署建议启用 HTTPS。
- 推送不依赖 FCM/Google 服务，通过自建 SSE 长连接与系统通知实现；首次使用需授予通知权限（Android 13+）。
- 相机/相册/文件选择器使用系统 Intent + `LocalFileProvider`；下载附件通过系统下载/分享打开。
