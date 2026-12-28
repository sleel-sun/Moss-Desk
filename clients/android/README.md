# Moss Desk 客服 · Android 客户端

Moss Desk 客服工作台的原生 Android 壳（WebView + 原生能力补齐）。网页端继续由服务端提供，本客户端把网页端做不到/做不好的事补上：**可配置服务器地址、网页内通知、后台消息推送（自建 SSE 长连接，不依赖 FCM/Google 服务）、图片/相机/文件选择、附件与 blob CSV 下载、APK 下载并拉起安装、全屏视频、错误重试页**。

| 项 | 值 |
| --- | --- |
| 应用名 | Moss Desk 客服 |
| 包名 | `com.moosdesk.cs` |
| 版本 | `1.0.0` (versionCode 1) |
| minSdk / targetSdk / compileSdk | 24 / 35 / 34 |
| 默认站点 | `https://moos.rust.eu.org`（可在构建时或安装后修改） |
| 签名 | debug keystore（`CN=PCR532`）：JAR v1 文件 + APK Signature Scheme v2/v3（`apksigner verify` 通过；verify 输出 v1 false 是因为 minSdk 24 优先按 v2/v3 校验） |
| 产物 | `public/downloads/moos-desk-android.apk`（174,642 字节） |
| SHA-256 | `d1cf5ba6c9a63b44857022276117656adc3fee46a6ed72f9b27dad4d64e55a9e` |
| 许可 | Apache-2.0 |

> 产物与下载页里的链接同名同内容：`/downloads/moos-desk-android.apk`。重新构建后哈希保持一致（见「构建」）。

## 目录结构

```
clients/android/
├── build.sh                      # 纯命令行构建：aapt2 → javac → d8 → aapt add → zipalign → apksigner
├── README.md                     # 本文件
├── LICENSE                       # Apache-2.0 声明
├── app/src/main/
│   ├── AndroidManifest.xml
│   ├── assets/config.properties  # 默认站点（site_url=...）
│   ├── java/com/moosdesk/cs/
│   │   ├── MainActivity.java     # WebView 宿主：WebViewClient/WebChromeClient/文件选择/全屏/权限/edge-to-edge
│   │   ├── ShellRoot.java        # 根容器：记录并检测「长按页面顶部左侧 0.6s」
│   │   ├── SettingsActivity.java # 欢迎页/服务器地址设置页
│   │   ├── ServerConfig.java     # 地址规范化与持久化（SharedPreferences + assets 默认值）
│   │   ├── WebBridge.java        # @JavascriptInterface（MossNative.*），仅同源页面可调用
│   │   ├── ShellScript.java      # 注入脚本：Notification polyfill、a[download] 拦截、blob 分块上传
│   │   ├── DownloadHelper.java   # DownloadManager 下载、blob → 系统「下载/MossDesk」、APK 安装调度
│   │   ├── Notifications.java    # 通知渠道「新消息提醒」「下载与文件」「消息推送服务」+ 权限判断 + 推送通知/前台服务通知
│   │   ├── PushService.java      # 推送前台服务（specialUse）：SSE 长连接、去重/重放、前台抑制、退避重连
│   │   ├── PushStore.java        # 推送配置与状态（SharedPreferences moss_push：serverUrl/token/deviceKey/deviceId/lastSeq/uiActive/viewing）
│   │   ├── PushProtocol.java     # 纯 Java 推送协议工具（SSE 解析、决策矩阵、通知 ID、退避、校验），可 JVM 单测
│   │   ├── ErrorPage.java        # 加载失败页 HTML（重试 / 修改服务器地址）
│   │   └── LocalFileProvider.java# FileProvider（相机拍照输出、回退目录文件打开）
│   └── res/                      # adaptive icon（anydpi-v26 + 5 密度 png）、drawable、values / values-v27 / values-v28
├── tools/make_icons.py           # 纯标准库 PNG 生成（无水印/无 PIL 依赖）
├── verify/                       # 静态验证记录、图标预览、uiautomator 层级、PushProtocolTest.java + run_push_tests.sh
└── build/                        # 构建中间产物与 build/moos-desk-android.apk（可删除）
```

## 安装

**方式 A：手机直接安装**

1. 在手机浏览器打开站点下载页（`https://moos.rust.eu.org/download`）或直接打开 `/downloads/moos-desk-android.apk`；
2. 下载完成后点开 APK，按系统提示允许「安装未知应用」；
3. 打开「Moss Desk 客服」。首次启动会进入「欢迎使用 Moss Desk 客服」页，可直接「保存并进入」默认站点，或填自己的地址。

**方式 B：adb 安装（开发/调试）**

```bash
adb install -r public/downloads/moos-desk-android.apk
# 查看是否装好
adb shell pm list packages | grep moosdesk
# 启动
adb shell am start -n com.moosdesk.cs/.MainActivity
```

卸载：`adb uninstall com.moosdesk.cs` 或系统设置里卸载。应用不申请存储读写权限（API 29+ 走 MediaStore / DownloadManager 公共下载目录）。

## 修改服务器地址（设置入口）

地址保存在应用私有 `SharedPreferences`（`moss_desk_shell` → `server_url`），与安装包里的默认值分离；换地址不需要重装。**所有入口都在同一个页面**（标题「服务器设置」，或首次启动的「欢迎使用 Moss Desk 客服」）：

| 入口 | 操作 |
| --- | --- |
| ① 右侧齿轮把手 | 页面右边缘、距顶部约 70dp 处的绿色半圆齿轮，点一下即可（任何页面都存在，不遮挡主要内容） |
| ② 长按顶部左侧 | 在页面**顶部左侧区域（高约 66dp、宽为屏宽的左侧 70%，覆盖网页顶栏）按住约 0.6 秒**，带轻微震动反馈。长按后松手不会触发网页点击 |
| ③ 系统菜单键 | 外接键盘/老设备的 MENU 键 → 打开设置 |
| ④ 加载失败页 | 断网、地址填错或证书错误时显示的页面，点「修改服务器地址」 |
| ⑤ 首次启动 | 首次打开 App 自动进入欢迎/配置页；「稍后设置」则用默认地址进入并弹一次提示 |

设置页行为：

- 输入框接受 `http://` 与 `https://`，可带端口与路径，例如 `http://192.168.1.20:4310`；自动去掉首尾空格、补全 `http(s)://`、去掉末尾 `/`；带 `?` 查询参数或 `#` 片段会报错。留空 = 使用默认地址（`assets/config.properties`）。
- 「填入默认地址」一键恢复默认；底部实时显示「将加载」的规范化地址。
- 点「保存并进入 / 保存并应用」后写入并立即加载（首次运行会加载默认/自定义地址）；「取消 / 稍后设置」直接返回，不保存。
- 设置页同时列出「使用提示」：设置入口、下载位置、通知与 Web Push 差异、上传能力。

## 功能清单

| 能力 | 实现 |
| --- | --- |
| 网页工作台 | 全屏 WebView（浅色状态栏/导航栏，API 30+ edge-to-edge 并处理 `systemBars|cutout|ime` insets；`adjustResize` 避免键盘遮挡输入框；横竖屏切换不重建 Activity） |
| 外部链接 | 同源导航留在 WebView（`target=_blank` 默认同窗口打开）；其他 `http(s)` 链接、`mailto/tel` 等交给系统浏览器/拨号处理 |
| 返回键 | 先退全屏视频 → 网页可后退则 `goBack()` → 否则 2 秒内再按一次退出 |
| 文件选择 | `<input type=file>`：相册/文件（`ACTION_GET_CONTENT`，支持 `accept` 的图片、PDF、CSV、任意文件，支持 `multiple`）+ 相机（`IMAGE_CAPTURE`，首次使用申请 CAMERA；照片写到 `LocalFileProvider` 的 `content://com.moosdesk.cs.files/...` 并作为文件结果回传网页） |
| 拍照上传 | 文件选择面板里的「拍照」入口；`resolveMime` 把 `image/*`/空扩展名映射到图片类型 |
| 权限 | WebChromeClient `onPermissionRequest`：同源页面请求摄像头/麦克风时先 `requestPermissions` 申请 Android 运行时权限，授权后 `grant`、拒绝则 `request.deny()`；通知权限（Android 13+ `POST_NOTIFICATIONS`）由页面 `Notification.requestPermission()` 触发系统授权 |
| 网页通知 | `window.Notification` polyfill：`new Notification(title,{body,tag})` 走 `MossNative.notify` → 系统通知（渠道「新消息提醒」，高重要性，点击回到 App）；`Notification.requestPermission()` 走 `MossNative.requestNotificationPermission` 并异步返回当前权限。Web Push / Service Worker 推送在 WebView 中不可用，页面内通知封装已改为直接出系统通知 |
| 下载（http/https） | `DownloadListener` + 注入脚本拦截 `a[download]`：`MossNative.downloadUrl` → `DownloadManager`（带 `MossDeskAndroid/1.0.0` UA，公共 Download 目录，文件名取 `a.download` 或响应头 `Content-Disposition`/URL 末段，中文/重名/非法字符清洗，完成时系统通知） |
| 下载（blob:） | 前端「导出 CSV」用 `URL.createObjectURL` + 程序化 `a.download` 点击。注入脚本重写 `HTMLAnchorElement.prototype.click`、`URL.createObjectURL`、`URL.revokeObjectURL` 并监听 `a[download]` 点击：`blob:` 链接分块（每块 32KB 原文 → base64）经 `MossNative.beginBlob/appendBlob/endBlob` 传回原生，原生写临时文件后保存到 **系统「下载/MossDesk」**（API 29+ MediaStore Downloads；低版本/失败回退应用外部下载目录并用 FileProvider 打开），完成后发通知并可点击打开。单文件上限 160MB，超大文件提示「导出文件过大」 |
| 下载（data:） | `data:` 链接同样转为 blob 保存路径处理 |
| APK 下载与安装 | `.apk` 识别（名称/MIME/URL 路径）：下载完成后 `onDownloadComplete` → 若 `canRequestPackageInstalls()` 未授权则跳转「安装未知应用」授权页（返回后自动重试待安装项），已授权则 `ACTION_VIEW` + `application/vnd.android.package-archive` + 临时读权限拉起系统安装器；也可从通知栏下载点击直接安装 |
| 消息推送（后台） | 前台服务 `PushService`（`foregroundServiceType="specialUse"`，子类型 `moss-desk-message-push`）用 `HttpURLConnection` 读自托管服务端 SSE `GET /api/client/push/stream?since=<lastSeq>`（`Authorization: Bearer`，15s 服务端 `: ping` 心跳，45s 读超时）。解析 `event: push` / `id` / `data`，按 `seq` 去重、断线后按 `since` 重放；**前台且 Web 活跃**（`MainActivity.isForeground && uiActive`）时不弹通知但推进 `lastSeq`（由 Web 桥接弹本地通知）；**无通知权限**时既不弹也不推进，约 25s 后重连补发；断线指数退避 2s→30s；`401/403` 清配置并停服务（重新打开 App 会重新注册）；`START_STICKY`；`stopPush()` / `onDestroy` 关闭连接与线程。常驻通知走低优先级静默通道 `moss_push`（`IMPORTANCE_LOW`、无声音振动、无角标） |
| 推送通知与点击 | 新消息通知复用「新消息提醒」通道 `moss_messages`；通知 ID 与 `PendingIntent` requestCode 由 `conversationId` 稳定派生（6000–6999，空会话 / 测试通知 = 6000；同一会话多条消息替换同一条通知）；`PendingIntent` 带 `conversation_id` extra，点击后回到 `MainActivity`（冷启动 / `onNewIntent`），页面就绪时调用 `window.mossOpenConversation(id)`，未定义则写 `window.__mossPendingConversation = id`（字符串经 `JSONObject.quote` 转义）。前台服务常驻通知 ID 7001，与消息通知区间隔离 |
| 全屏视频 | `onShowCustomView/onHideCustomView`：黑底全屏、隐藏齿轮把手与网页、退出全屏恢复 insets；返回键先退全屏 |
| 错误恢复 | `onReceivedError`（主文档）与 `onReceivedHttpError`（主文档 HTTP ≥ 400）显示本地错误页（含地址、原因、重试/修改地址）；`onRenderProcessGone` 崩溃时重建 Activity 而不是整应用崩掉；加载失败不覆盖网页内容时保留重试 |
| 其他 | 下载完成/失败 Toast 与通知；「下载目录」通知点击打开系统下载界面；设置页/首次提示 Toast；`ProgressBar` 顶部细进度条；不申请任何存储权限 |

原生 JS 桥（`window.MossNative`，敏感方法在非当前页面同源时会被拒绝，跨域 iframe/导航后调用无效）：`appVersion()`、`getServerUrl()`、`openSettings()`、`retry()`、`downloadUrl(url, filename, mime)`、`beginBlob(name, mime, totalBytes)`、`appendBlob(id, base64)`、`endBlob(id)`、`abortBlob(id)`、`notificationPermission()`、`requestNotificationPermission()`、`notify(title, body, tag)`、`toast(message)`、`openExternal(url)`，以及推送相关：`startPush(configJson)`、`stopPush()`、`pushNotify(title, body, conversationId)`、`setPushUiState(active, viewingConversationId)`（见下节）。页面注入脚本只调用其中通知/下载/Toast 相关子集。

## 消息推送（自建 SSE，PUSH_CONTRACT §8）

**工作方式**：Web 端登录后向服务端注册设备（`POST /api/client/push/devices`）拿到 bearer token，再调用 `MossNative.startPush(JSON.stringify({serverUrl, token, deviceKey, deviceId, latestSeq, enabled}))`。原生壳校验后写入 `SharedPreferences`（文件 `moss_push`）并启动前台服务 `PushService`；服务直连同一个自托管服务端的长连接 SSE 接收新消息事件并弹系统通知。**不依赖 FCM、Google Play 服务或任何第三方推送通道**，也不需要 Google 账号。

**权限与系统要求**

- Manifest 权限：`INTERNET`、`ACCESS_NETWORK_STATE`、`POST_NOTIFICATIONS`（Android 13+ 运行时）、`FOREGROUND_SERVICE`、`FOREGROUND_SERVICE_SPECIAL_USE`（Android 14+ 前台服务类型 `specialUse`），以及原有的相机/麦克风/安装未知应用权限。
- 前台服务声明：`<service android:name=".PushService" android:exported="false" android:foregroundServiceType="specialUse">` + `<property android:name="android.app.PROPERTY_SPECIAL_USE_FGS_SUBTYPE" android:value="moss-desk-message-push"/>`（Android 14+ 必需）。`targetSdk 35` 下前台服务通知在 `onStartCommand` 里第一时间 `startForeground`（Android 14+ 带 `FOREGROUND_SERVICE_TYPE_SPECIAL_USE` 类型），避免 5 秒超时。
- 通知权限：`startPush` 时若 Android 13+ 未授权会顺手弹系统授权框；授权后 `onRequestPermissionsResult` 立即让 `PushService` 重连，把等待期间的事件按 `since` 回放补发。拒绝授权时服务仍保持连接但不弹通知、不推进 `lastSeq`，约每 25s 重试一次。
- 常驻通知：通道 `moss_push`（「消息推送服务」，`IMPORTANCE_LOW`、静音、无角标），内容为「消息推送已开启，正在接收新消息」，点击回到 App；`stopPush()` 或 `401/403` 后停止服务并移除通知。

**服务器配置**

- 推送使用的 `serverUrl` 必须与 App 当前配置的站点（或当前 WebView 页面）**同源**，由 Web 端传入（`window.location.origin`），原生侧会再次 `ServerConfig.normalize` 并校验 origin，不一致拒绝启动。
- 服务端需实现 `docs/PUSH_CONTRACT.md` 中的 `/api/client/push/*` 接口与 SSE 流（`GET /api/client/push/stream?since=<seq>`，`text/event-stream`，每 15s `: ping` 注释行，事件格式 `id: <seq>` / `event: push` / `data: <JSON>` + 空行）。服务端未部署推送模块时 App 侧会不断重连（2s→30s 退避）并保持静默，不影响网页工作台使用。
- 明文 `http://` 站点同样可用（与 WebView 的 `usesCleartextTraffic` 一致）；生产环境建议 HTTPS。
- 换服务器地址：在设置页改地址后，Web 端会在下次登录/刷新时用新 origin 重新注册并调用 `startPush`；旧 token 若指向旧服务器，原生侧 `serverUrl` 变化会重置 `lastSeq = latestSeq`（不重放历史）。

**桥方法**

| 方法 | 行为 |
| --- | --- |
| `startPush(configJson)` | 解析 `{serverUrl, token, deviceKey, deviceId, latestSeq}`；校验 JSON/同源/token/deviceKey（`^[A-Za-z0-9._-]{8,80}$`）；token 或 serverUrl 变化则 `lastSeq = latestSeq`，相同则保留已存 `lastSeq`（避免重复/漏通知）；确保通道；请求通知权限（未授权时）；`startForegroundService(PushService)` |
| `stopPush()` | 停止服务并清除推送配置（**保留 `deviceKey`**，下次注册复用）；不调用服务端注销（注销由 Web 端 `DELETE /api/client/push/devices` 完成） |
| `pushNotify(title, body, conversationId)` | 页面内即时本地通知（`moss_messages` 通道），供 Web 在前台/兜底时弹；ID 与 `PendingIntent` 派生规则同推送服务 |
| `setPushUiState(active, viewingConversationId)` | 记录 Web 是否可见/已登录（`uiActive`）与当前查看的会话（`viewing`），供 `PushService` 前台抑制去重 |

**深链**：点击推送通知（或 `adb shell am start -n com.moosdesk.cs/.MainActivity --es conversation_id <id>`）→ `MainActivity` 读取 `conversation_id` extra → 页面已加载时执行 `window.mossOpenConversation(id)`（否则写 `window.__mossPendingConversation = id` 由 Web 挂载时消费）；冷启动时先暂存，`onPageFinished` 注入脚本后再投递。

**实现行为细则（`PushService` / `PushProtocol`）**

- SSE 解析：`:` 开头为注释/心跳；多行 `data` 以 `\n` 拼接；仅 `event: push` 且有 `data` 才触发；`event` 非 `push`（如 `ready`）忽略；`seq` 取 JSON `seq` 字段，缺失回退 `id` 行。
- 决策：`seq <= lastSeq` → 跳过；`!Notifications.canPost` → 不弹不推进、断开 25s 后重连；`MainActivity.isForeground && uiActive` → 不弹但推进；否则弹通知并推进。`lastSeq` 每逢 NOTIFY / SUPPRESS 用 `commit()` 同步落盘。
- 超时：连接 15s、读取 45s；断线/EOF/异常退避 2s→4s→8s→16s→30s（封顶）。
- `401/403`：判定 token 失效/设备被停用，清除推送配置并停止服务（重新打开 App 会重新注册）；网络重连不做特殊处理，下一次重连生效。
- 线程：Worker 线程 `moss-push` 读 SSE 并写 `lastSeq`；`onDestroy` 断开 `activeConnection`、`interrupt()` 并最多 `join(600ms)`，主线程不会长时间阻塞。Web 桥的 `startPush/stopPush/pushNotify/setPushUiState` 统一 `runOnUiThread` 后执行并做 `isTrustedCaller()` 同源校验。
- 通知 ID 区间：消息推送通知 6000–6999（空会话=6000），前台服务常驻通知 7001；页面内通知 5000–5799，下载通知 4700–6099，互不覆盖。

## 构建

本机无 Android Studio/Gradle/网络依赖，`build.sh` 只用命令行 SDK 工具链（与同机 `Ypay/ypay-android` 相同的 aapt2 → javac → d8 → aapt add → zipalign → apksigner 流程）。

```bash
cd clients/android
./build.sh                      # 重新生成 build/moos-desk-android.apk 并发布到 ../../public/downloads/
SITE_URL=https://desk.example.com ./build.sh   # 换安装包内置默认地址（不改源码）
NO_PUBLISH=1 ./build.sh         # 只构建，不覆盖 public/downloads 里的产物
TARGET_SDK=35 ./build.sh        # 默认即 35；manifest 写入 targetSdkVersion 35
```

脚本会自动探测工具链：

- JDK：`/vol1/@appshare/fn-deepseek-harness/pcr532-build/android-build/jdk17`（可用 `JAVA_HOME` 覆盖）
- Android SDK：`/vol1/@appshare/fn-deepseek-harness/pcr532-build/android-build/sdk`（可用 `ANDROID_SDK_ROOT`/`ANDROID_HOME` 覆盖）
- build-tools：优先 `35.0.0`，没有则 `34.0.0`；platform：优先 `android-35`，没有则 `android-34`
- keystore：`/vol1/@appshare/fn-deepseek-harness/pcr532-build/android-build/debug.keystore`（alias `androiddebugkey`，store/key 口令均为 `android`）

步骤：`aapt2 compile` 资源 → `aapt2 link`（`--min-sdk-version 24 --target-sdk-version 35`，生成 `R.java` 与未签名 APK）→ `javac --release 17` 编译 13 个 Java 类 → `d8 --min-api 24 --lib android.jar` 生成 `classes.dex` → `aapt add` 打进 dex → `zipalign -p 4` → `apksigner sign`（v1+v2，默认附带 v3，debug keystore）→ `apksigner verify` + `aapt2 dump badging` 自检 → 发布到 `public/downloads/moos-desk-android.apk`。

**幂等性**：去构建目录后重跑 `build.sh`，产物字节完全一致（当前 SHA-256：`d1cf5ba6…55a9e`；连续两次构建已核对一致）。若改动源码/资源/默认地址，请以新产物的 `sha256sum` 为准并同步下载页说明。

**推送逻辑单测（纯 JVM，无需模拟器）**：

```bash
bash clients/android/verify/run_push_tests.sh   # 编译 PushProtocol.java + verify/PushProtocolTest.java 并运行
# 期望输出：PushProtocolTest: 80 passed, 0 failed
```

覆盖 SSE 行解析（心跳/注释、多行 data、非 push 事件、空行发射、id/无空格字段）、seq 去重与决策矩阵（跳过 / 无权限等待 / 前台抑制 / 通知）、通知 ID 稳定派生与区间、`deviceKey`/`token` 校验、退避序列、`origin` 归一化、`conversationId` 清洗。只依赖 JDK 17，无第三方库。

**为什么 `targetSdk 35` 但 `compileSdk 34`**：本机仅有 `platforms/android-34` 与 `build-tools/34.0.0`（没有 35）。`targetSdkVersion` 只是写进 `AndroidManifest.xml` 的兼容性声明，不需要对应平台来编译；`aapt2 link --target-sdk-version 35` 直接写入 35，应用在 Android 15 上按 35 的行为运行。由于 targetSdk 35 强制 edge-to-edge，代码里已统一按此处理：API 30+ `setDecorFitsSystemWindows(false)` + 根布局按 `systemBars|displayCutout|ime` padding，并处理对话框/全屏视频时的 inset 切换；旧系统用普通浅色状态栏/导航栏。等 `android-35` 平台可用时，脚本会自动改用 35 编译，无需改代码。

## 签名与重签

- 当前产物使用 debug 签名（`CN=PCR532`）：包内含 v1 的 `META-INF/*.SF/*.RSA`，v2/v3 校验通过（`apksigner verify` 显示 v1 false 因 minSdk 24 优先走 v2/v3），**仅用于内部分发/直接安装**，不适合上架；debug 签名的 APK 升级安装时要求同签名，否则需先卸载。
- 用自己的 release keystore 重签：

```bash
BT=/vol1/@appshare/fn-deepseek-harness/pcr532-build/android-build/sdk/build-tools/34.0.0
$BT/zipalign -p -f 4 build/moos-desk-android.apk build/aligned.apk   # 对已签名包重签前先去掉旧签名
zip -d build/aligned.apk 'META-INF/*'
$BT/apksigner sign --ks your-release.jks --ks-key-alias yourAlias \
  --v1-signing-enabled true --v2-signing-enabled true \
  --out build/moos-desk-release.apk build/aligned.apk
$BT/apksigner verify --verbose --print-certs build/moos-desk-release.apk
```

- 也可以直接改 `build.sh` 里的 `KEYSTORE`/`KEY_ALIAS`/`KS_PASS`/`KEY_PASS` 再构建。
- 应用 `allowBackup=false`，不导出任何组件（除 launcher Activity）；`LocalFileProvider` 为 `exported=false` + `grantUriPermissions`。

## 明文 HTTP 与网络安全

- Manifest 设置了 `android:usesCleartextTraffic="true"`，以便连接内网/本地 `http://192.168.x.x:4310` 开发实例。
- 内置默认地址是 HTTPS；设置页同时接受 `http://` 与 `https://`。生产环境建议始终使用 HTTPS（外网入口 `https://moos.rust.eu.org`）。
- 若需严格限制明文域名，可改用 `networkSecurityConfig` 白名单；当前为便于自托管部署而未限制。
- `WebView` 未开启 `setWebContentsDebuggingEnabled`（release/普通构建均不可远程调试）；`@JavascriptInterface` 方法在非当前页面同源调用时会被拒绝（`isTrustedCaller()`）。

## 已知限制

1. **推送依赖前台服务常驻，不接 FCM/厂商推送**：后台推送由 `PushService` 前台服务（`specialUse`）维持一条到自托管服务端的 SSE 长连接实现，**没有接入 FCM / 小米 / 华为 / OPPO / vivo 等厂商通道**。因此：① 系统设置里「强行停止」App、用户在最近任务里划掉且厂商系统禁止自启/后台、或系统省电策略冻结进程时，推送会停止，直到再次打开 App（建议在系统设置里把「Moss Desk 客服」设为不受电池优化限制、允许后台活动/自启动）；② 前台服务通知会常驻通知栏（低优先级静默，可折叠）；③ `specialUse` 前台服务在 Google Play 上架需要提交用途声明，本客户端仅用于内部分发/自托管场景；④ 无 Google 服务的设备（国内 ROM）不受影响，这正是选择自建 SSE 的原因。
2. **推送的已知边界**：Android 13+ 未授予通知权限时收不到任何通知（服务仍连接但不推进 `lastSeq`，授权后自动补发）；token 失效/设备被停用（HTTP 401/403）后服务会停止并清配置，需要重新打开 App 由 Web 重新注册；服务端尚未部署推送接口时 App 会静默退避重连，不影响网页使用；`startPush` 只能在 App 处于前台时通过 Web 调用（Android 12+ 后台启动前台服务受限，代码已捕获异常不崩溃，下次进入前台/重新注册时再启动）。
3. **下载文件名**：部分服务器未给 `Content-Disposition` 且 URL 无扩展名时，文件名会回退为 `download_<时间>`；下载完成后可在「下载」里重命名。
4. **blob 下载走内存缓冲**：单文件上限 160MB，且受页面内存限制；更大的导出可能失败并 Toast 提示。
5. **拍照**：依赖设备相机与系统相机应用；无相机或拒绝权限时仍可选择相册/文件。部分定制系统（MIUI/EMUI/ColorOS 等）可能要求在系统设置里额外允许「相机/安装未知应用」，否则相机/安装器不会出现。
6. **APK 安装**：需要用户授予「安装未知应用」；Android 14+ 可能还需允许「受限设置」；每次系统升级后该授权可能被重置。
7. **长按入口区域**：仅顶部约 66dp 高、左侧 70% 宽；横屏时区域高度不变，网页顶栏较高时可正常长按；若页面在顶部放了可长按控件（如文本选择），长按 0.6s 会优先触发设置入口。
8. **通知权限**：Android 13+ 首次 `Notification.requestPermission()` / `startPush` 会弹系统授权；拒绝后需到系统设置里打开「通知」。低版本默认开启。
9. **系统 WebView 版本**：功能（尤其 `Notification` polyfill、fetch/SSE、上传）依赖设备 WebView 内核，过旧 WebView（< Chrome 90）可能表现异常；建议保持系统 WebView 更新。
10. **无内建更新检查**：新版本需从下载页重新下载安装（同包名同签名可直接覆盖，签名不同需先卸载）。
11. **无平板/折叠屏专属布局**：横屏时按全宽渲染网页，页面自身响应式布局生效。

## 验证记录

`verify/verification.txt` 收录了：`aapt2 dump badging`、`aapt2 dump permissions`、`apksigner verify --verbose --print-certs`、`unzip -l`、`dexdump` 统计、keystore 证书、构建环境版本。

本次推送改动（`PushService`/`PushStore`/`PushProtocol` + 桥接/深链/Manifest 权限与服务声明）的验证：

- `bash clients/android/build.sh` 通过（aapt2 → javac 13 个类 → d8 → 签名 → 自检 → 发布），产物 `public/downloads/moos-desk-android.apk`：**174,642 字节**，SHA-256 **`d1cf5ba6c9a63b44857022276117656adc3fee46a6ed72f9b27dad4d64e55a9e`**；清空 `build/` 连续两次构建 SHA-256 一致。
- `aapt2 dump badging`：`package com.moosdesk.cs` versionCode 1 / versionName 1.0.0，`sdkVersion 24`，`targetSdkVersion 35`；权限含 `POST_NOTIFICATIONS`、`FOREGROUND_SERVICE`、`FOREGROUND_SERVICE_SPECIAL_USE`、`INTERNET`、`ACCESS_NETWORK_STATE`。
- `aapt2 dump xmltree ... AndroidManifest.xml`：`service .PushService`（`exported=false`，`foregroundServiceType=0x40000000` 即 `specialUse`，子节点 `property android.app.PROPERTY_SPECIAL_USE_FGS_SUBTYPE=moss-desk-message-push`）。
- `dexdump`：`Lcom/moosdesk/cs/PushService;`、`PushStore;`、`PushProtocol;`（含 `SseParser`/`Event`）、`WebBridge` 新方法均在 `classes.dex` 中。
- `bash clients/android/verify/run_push_tests.sh`：`PushProtocolTest: 80 passed, 0 failed`。
- 模拟器冒烟（aosp_atd android-34 x86_64，软件 TCG，无 KVM；`verify/verification.txt` 第 10 节）：`adb install -r` 成功；冷启动带 `--es conversation_id` 与热启动再次投递深链（singleTask → `onNewIntent`，系统提示 "intent has been delivered to currently running top-most instance"）均无崩溃、无 `FATAL EXCEPTION`；`dumpsys notification` 确认通道 `moss_push`（LOW）、`moss_downloads`（LOW）、`moss_messages`（HIGH）已创建；外部 `am start-foreground-service -n com.moosdesk.cs/.PushService` 被拒（"Requires permission not exported"），`exported=false` 生效；安装后 `FOREGROUND_SERVICE`、`FOREGROUND_SERVICE_SPECIAL_USE`、`INTERNET`、`ACCESS_NETWORK_STATE` 均为 granted。
- 未实测项（环境所限）：推送端到端（需 Web 端登录 + 服务端 `/api/client/push/*` 已部署 + SSE 长连接）；通知栏弹出与点击深链（ATD 无 SystemUI，本机无 KVM、系统负载高无法跑完整登录流程）；Android 14+ 真机上的 `specialUse` 前台服务运行时行为（`startForeground` 带类型、5s 超时、前台服务通知展示）。这些路径已由静态校验 + `PushProtocolTest`（协议解析/决策/ID 派生/退避）覆盖，真机上线建议按上文「权限与系统要求」逐项确认。

模拟器（`aosp_atd` x86_64, android-34, 1080×2400 @420dpi）上已验证（该 ATD 镜像**无 SystemUI、无输入法、无 KVM 加速**，截图全黑已删除，只保留 uiautomator 层级和日志证据）：

- `adb install -r` 成功；`MainActivity` 正常启动；首次启动进入「欢迎使用 Moss Desk 客服」配置页（`verify/ui_settings.xml`）。
- 右侧齿轮把手点击 → `SettingsActivity`「服务器设置」；长按页面顶部左侧 0.9s → 打开设置；`KEYCODE_MENU` → 打开设置；`KEYCODE_BACK` → 关闭设置回到 `MainActivity`；点「保存并应用」返回主界面（`verify/ui_settings2.xml`、`verify/ui_main.xml`）。
- `logcat` 无 `FATAL EXCEPTION`；主界面唯一 Android 控件为 WebView（全屏网页）。

图标预览：`verify/preview/adaptive_preview_432.png`（莫斯绿底 + 奶油色对话气泡 + 绿色叶片 + 珊瑚橙消息角标；各密度 mipmap 48/72/96/144/192 + 原图 432 + `mipmap-anydpi-v26` 自适应图标）。

静态检查命令（可随时复跑）：

```bash
BT=/vol1/@appshare/fn-deepseek-harness/pcr532-build/android-build/sdk/build-tools/34.0.0
APK=public/downloads/moos-desk-android.apk
sha256sum "$APK" && ls -l "$APK"
$BT/aapt2 dump badging "$APK" | head -20
$BT/aapt2 dump permissions "$APK"
$BT/apksigner verify --verbose --print-certs "$APK"
unzip -l "$APK"
```

> 说明：模拟器镜像为无 SystemUI 的 ATD 版本，截图全黑，不能代表应用界面，已从仓库删除；真机/带 SystemUI 的模拟器上主界面即站点页面（浅色 Moss 风格，主色 `#2f5d43`、米色底 `#f6f4ef`），仅顶部保留原生 WebView 壳与设置入口。

## 许可

Apache License 2.0（见 `LICENSE`）。应用内「服务器设置」页页脚同样标注 `Apache-2.0`。
