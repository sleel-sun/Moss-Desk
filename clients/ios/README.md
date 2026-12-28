# Moss Desk 客服 · iOS 客户端（WKWebView 壳）

面向客服工作台的 iOS 原生壳：一个全屏 `WKWebView` + 原生顶部栏/配置页/错误页 + 文件上传、下载分享、外部链接处理 + **APNs 推送与前台本地通知兜底**（`UserNotifications`）。
纯 Objective-C（UIKit + WebKit + PhotosUI + UniformTypeIdentifiers + UserNotifications），**不依赖 Swift / Xcode / CocoaPods / 资源目录（Assets.car）**，可在 Linux 上交叉编译出未签名 IPA。

- 包名（Bundle ID）：`com.moosdesk.cs`（与 Android 端 `com.moosdesk.cs` 保持一致）
- 显示名称：`客服工作台`（桌面图标为苔绿色对话气泡 + 叶片；`CFBundleName` 仍为 `MoosDesk` 作为可执行文件名）
- 最低系统：**iOS 15.0**（`LC_BUILD_VERSION minos 15.0`，架构 arm64，iPhone + iPad）
- 默认服务器：`https://moos.rust.eu.org`
- 分发形态：**未签名 IPA**（`public/downloads/MoosDesk-iOS-unsigned.ipa`），仅供自签侧载，非 App Store 分发

### 本次交付包

| 项目 | 值 |
| --- | --- |
| 路径 | `public/downloads/MoosDesk-iOS-unsigned.ipa` |
| 大小 | 140275 bytes（137K）；可执行文件 `MoosDesk` 242992 bytes（含 2048 bytes ad-hoc 签名） |
| sha256 | `6d5c04807cfec997c876f4e77b22fb896dc689afc10f9aa62cb3be60fda1f455` |
| 签名 | `ldid -S` ad-hoc 签名（`ldid -e` 退出码 0；无 entitlements blob）；**未经 Apple 开发者证书签名** |

> 注意：`zip` 会写入当前时间戳，**重新运行 `build.sh` 后 sha256 必然变化**（内容逻辑不变）；以上为本次交付构建的值。若下载页/接口缓存的包与上表不符，请重新执行 `build.sh` 并以日志输出的 sha256 为准。

---

## 1. 目录结构

```
clients/ios/
├── build.sh                  # 一键构建（幂等、可重复）：生成头文件 → 编译链接 → 组装 .app → 打包 IPA
├── verify.sh                 # 产物校验：zip 完整性 / Mach-O 架构与 minos / Info.plist / 图标 / 权限 / sha256
├── README.md                 # 本文件
├── src/
│   ├── main.m                # UIApplicationMain 入口
│   ├── AppDelegate.h/.m      # UIWindow + WebViewController 根控制器；UNUserNotificationCenterDelegate（APNs 注册回调、点击通知入口）
│   ├── MoosCommon.h          # 品牌色、服务器地址校验/归一化、NSUserDefaults key、推送相关 key/工具（纯头文件）
│   ├── WebViewController.h/.m# 核心壳：顶部栏、进度条、错误页、上传/下载/外链/JS 桥、推送桥与 APNs token 上传、KVO
│   └── SettingsViewController.h/.m  # 首次启动欢迎配置页 / 「服务器设置」sheet
├── resources/
│   ├── Info.plist            # 权限文案、ATS、图标声明、URL scheme、方向等
│   ├── moos-bridge.js        # 注入页面的 JS 桥（blob 下载、a[download] 拦截、toast/copy 等）
│   └── Icons/                # 由 tools/gen_icons.py 生成的各尺寸 PNG（1024/180/120/87/80/76/60/58/40/29）
├── tools/
│   ├── gen_icons.py          # 纯 Python（zlib+struct，无 PIL）绘制品牌图标
│   └── embed_js.py           # 把 moos-bridge.js 转成 build/generated/MoosBridgeJS.h（确定性输出）
└── build/                    # 构建产物（可随时删除）：Payload/MoosDesk.app、generated/、verify/、build-summary.env
```

最终 IPA 输出在仓库根：`public/downloads/MoosDesk-iOS-unsigned.ipa`。

---

## 2. 构建

### 2.1 依赖

Linux 主机（无需 macOS/Xcode），需要：

| 依赖 | 默认路径 / 说明 |
| --- | --- |
| Theos clang 交叉工具链 | `/vol1/@appshare/fn-deepseek-harness/build-area/tc/bin/clang-ios`（python shim，把 `-arch arm64 -miphoneos-version-min=15.0` 翻译为 `-target arm64-apple-ios15.0`），可用环境变量 `MOOS_TC_BIN` 覆盖 |
| iPhoneOS SDK | `/vol1/@appshare/fn-deepseek-harness/build-area/theos-src/sdks/iPhoneOS16.5.sdk`，可用 `MOOS_IOS_SDK` 覆盖 |
| python3 / zip / unzip | 生成图标与内嵌 JS 头文件、打包 IPA、校验 |

```bash
cd clients/ios
./build.sh          # 编译 + 打包，覆盖 public/downloads/MoosDesk-iOS-unsigned.ipa
./verify.sh         # 产物校验（全部通过输出 ALL CHECKS PASSED）
```

### 2.2 构建做了什么

1. `python3 tools/embed_js.py resources/moos-bridge.js build/generated/MoosBridgeJS.h`：把桥接脚本转成 `static const char kMoosBridgeJS[]`，编译进二进制，不在包内散落资源文件。
2. 一次 `clang-ios` 调用编译链接 4 个 `.m`：
   `-fobjc-arc -Os -g0 -isysroot $SDK -miphoneos-version-min=15.0 -arch arm64 -framework UIKit -framework WebKit -framework Foundation -framework PhotosUI -framework UniformTypeIdentifiers -framework CoreGraphics -framework QuartzCore -framework UserNotifications`
   可选：设置环境变量 `MOOS_APNS_PRODUCTION=1` 时追加 `-DMOOS_APNS_PRODUCTION=1`，APNs token 上传时 `environment` 取 `production`（默认 `sandbox`）。
3. 组装 `build/Payload/MoosDesk.app/`：可执行文件 `MoosDesk`（755）、`Info.plist`、`PkgInfo`（`APPL????`）、13 个图标 PNG（644）；权限归一化为 755/644（避免 077 umask 造成安装异常）。
   随后用工具链自带的 **`ldid -S`** 给可执行文件做 ad-hoc 签名（嵌入 `LC_CODE_SIGNATURE` / SuperBlob），越狱/TrollStore 设备可直接安装，重签工具也会干净地替换；`ldid` 缺失时自动跳过并在日志中告警。
4. `zip -qry -X` 打成标准 IPA（顶层 `Payload/MoosDesk.app/...`），写入 `public/downloads/MoosDesk-iOS-unsigned.ipa`（权限 644），并打印大小与 sha256，摘要另存 `build/build-summary.env`。
5. 构建前会 `rm -rf build/`，因此可重复执行且结果一致（zip 记录的时间戳不同，sha256 每次可能不同，属正常现象）。

### 2.3 校验（`verify.sh`）

- `unzip -t` 归档完整性；`Payload/MoosDesk.app` 布局
- 可执行文件：`Mach-O 64-bit arm64 executable`、`LC_BUILD_VERSION platform=iOS minos=15.0 sdk=16.5`、可执行位 755；解析 `LC_LOAD_DYLIB` 列出链接框架（UIKit / WebKit / Foundation / PhotosUI / UniformTypeIdentifiers / CoreGraphics / QuartzCore / UserNotifications / libobjc / libSystem / CoreFoundation）
- 签名：二进制中存在 `LC_CODE_SIGNATURE`（`0xFA DE 0C C0` SuperBlob），并以 `ldid -e` 回读（退出码 0；ad-hoc 签名不带 entitlements 时输出为空）
- `Info.plist`（`plistlib` 解析）：必需键与类型、`CFBundleIdentifier=com.moosdesk.cs`、`CFBundleDisplayName=客服工作台`、`CFBundleSupportedPlatforms=[iPhoneOS]`、`UIRequiredDeviceCapabilities=[arm64]`、`MinimumOSVersion=15.0`、ATS 允许任意加载、`UIStatusBarStyle=UIStatusBarStyleDarkContent`
- 图标：`CFBundleIconFiles` 声明的 6 个基名全部能在包内解析到 PNG 且为合法 PNG；`AppIcon60x60@3x.png`（主屏 180×180）存在
- `PkgInfo == APPL????`；二进制内已内嵌桥接 JS（`__MOOS_DESK_NATIVE__` / `moosApp` / `saveBase64`）与默认服务器地址
- 推送标记：二进制内含 `pushStart` / `pushStop` / `pushForegroundNotify` / `__mossNativePushState` / `mossOpenConversation` / `__mossPendingConversation` / `moosPushConfig` / `moosPushPendingConversation` / `/api/client/push/apns-token` / `Authorization` / `Bearer `（并据字符串推断 `apns env` 为 sandbox 或 production）
- 包内权限（可执行 755，其余 644）与 sha256

> 本机工具链 **没有 `actool`、`plutil`、`xcrun simctl`**，因此图标不使用 `Assets.car`（改用经典 `CFBundleIconFiles` 机制，PNG 直接放 `.app` 根目录），`Info.plist` 用 `plistlib` 校验。

---

## 3. 安装（未签名 IPA）

本包**未经 Apple 证书签名**（Linux 上无开发者证书，也没有 `codesign`）；构建时仅用 `ldid -S` 做了 **ad-hoc 签名**。iOS 要求可执行文件带受信任的签名才能安装，因此侧载前仍需要用自签工具重签（TrollStore 等支持 ad-hoc 签名的环境可直接安装）：

- **AltStore / Sidekick**：导入 IPA，用你的 Apple ID 免费签名（7 天有效，可续签）
- **Sideloadly**（Windows/macOS）：拖入 IPA + Apple ID 即可签名安装
- **爱思助手**（Windows）：工具箱 → IPA 签名 / 安装
- **TrollStore**（仅限支持的系统版本）：免签安装，永久有效
- 其他：`ios-deploy`/Xcode 方式需 macOS；如有开发者证书也可用 `codesign -f -s "Apple Development: ..."` 后安装

要求：**iOS 15.0 及以上**、arm64 设备（iPhone/iPad）。

---

## 4. 服务器地址（默认 `https://moos.rust.eu.org`）

入口（三处，文案与界面一致）：

1. **首次启动**自动弹出欢迎配置页：标题「欢迎使用 Moss Desk 客服」，输入框标签「服务器地址」（占位符 `https://moos.rust.eu.org`），主按钮「开始使用」。可下滑关闭，关闭即接受默认地址；右上角「关闭」在首次启动时隐藏。
2. 之后：**顶部栏右上角齿轮按钮 ⚙**（辅助标签「服务器设置」）；或 **长按顶部栏中间的标题**（默认「Moss Desk 客服」）。
3. 加载失败的错误页里有 **「修改服务器地址」** 按钮（另有「重试」「在 Safari 中打开当前地址」）。

设置面板（`UISheetPresentationController`，标题「服务器设置」）：

- 输入框标签「服务器地址」，支持 `http://` 与 `https://`，也支持内网 IP / `IP:端口` / 带路径前缀（如 `http://192.168.1.10:4310`）；只写主机名时自动补 `https://`；不允许带 `?` 查询串或 `#` 锚点。
- 按钮：**「保存并打开」**（保存后立即重新加载工作台）、**「恢复默认地址」**、**「清除网站数据与缓存」**（清 cookie/本地存储/缓存后重载，用于切换账号或排查登录态）。
- 校验失败时在输入框下方红字提示（如「地址需以 http:// 或 https:// 开头」「地址缺少主机名…」）。

地址保存在 `NSUserDefaults` 键 `MoosDeskServerURL`；`MoosDeskFirstRunDone` 标记首次配置已完成。

---

## 5. 功能清单

### 5.1 壳与导航
- 全屏 `WKWebView`（尺寸贴合安全区，顶部栏顺应刘海/灵动岛，内容不被状态栏遮挡；`underPageBackgroundColor` 与纸色 `#F6F4EF` 对齐，无白闪）
- 原生顶部栏（42pt，纸色底 + 0.5pt 发丝线）：左「返回」圆钮（`canGoBack` 时淡入，否则隐藏）、中间标题（跟随网页 `title`，默认「Moss Desk 客服」，长按打开设置）、右齿轮设置
- **返回手势**：`allowsBackForwardNavigationGestures = YES`（边缘右滑返回上一页）；另有顶部返回按钮
- 加载进度条：KVO `estimatedProgress` 驱动的 2pt 苔绿进度条，完成自动隐藏
- 状态栏浅色（`preferredStatusBarStyle` 返回 `UIStatusBarStyleDarkContent` + `UIViewControllerBasedStatusBarAppearance = YES`）
- 链接预览 `allowsLinkPreview = YES`；内联媒体播放、`javaScriptCanOpenWindowsAutomatically = YES`
- 自定义 User-Agent 追加 `MoosDesk/1.0`（供服务端/日志识别壳）

### 5.2 错误页
- `didFailProvisionalNavigation:` / `didFailNavigation:` / `webViewWebContentProcessDidTerminate:` 触发整页错误态：图标 + 标题 + 中文原因（断网、找不到主机、连接被拒、超时、HTTPS 证书、ATS 阻止等逐项映射）+「当前地址：…」+ **「重试」**、「修改服务器地址」、「在 Safari 中打开当前地址」
- 忽略 `NSURLErrorCancelled` 与 `WebKitErrorDomain/WKErrorDomain 102`（被策略取消或转下载时不会误报错）

### 5.3 文件上传（`input[type=file]`）
- 实现 `webView:runOpenPanelWithParameters:initiatedByFrame:completionHandler:`（`WKOpenPanelParameters` 在 iOS 15–18.3 的 SDK 中是 macOS-only 声明，但 WebKit iOS 运行时自 iOS 8 起就会调用该 delegate 方法；代码用 `NSSelectorFromString(@"allowsMultipleSelection")` + `methodForSelector` 动态读取多选能力，兼容 iOS 15+）
- 弹出原生 ActionSheet「选择上传方式」：
  - **拍照**：`UIImagePickerController`（`sourceType = camera`，真机可用；模拟器/无相机时该选项自动隐藏）→ JPEG 质量 0.9 写入临时目录 `tmp/MoosUploads/photo-<毫秒>.jpg`
  - **从相册选择**：`PHPickerViewController`（images + videos，`selectionLimit` 跟随多选；无需相册权限弹窗）→ `loadFileRepresentation` 复制到 `tmp/MoosUploads/`
  - **选择文件**：`UIDocumentPickerViewController`（`initForOpeningContentTypes:@[UTTypeItem] asCopy:YES`）→ 复制到 `tmp/MoosUploads/`
  - **取消**：回调 `completionHandler(nil)`
- 选完统一回调 `completionHandler(@[url...])`，临时文件带唯一文件名，避免覆盖
- 权限文案：`NSCameraUsageDescription`、`NSPhotoLibraryUsageDescription`、`NSPhotoLibraryAddUsageDescription`、`NSMicrophoneUsageDescription`
- 页面侧用 `fetch`/XHR 提交时，文件以标准 `File` 形式参与表单即可

### 5.4 下载与导出
1. **HTTP 附件下载（`WKDownload`）**：`decidePolicyForNavigationResponse:` 对 `Content-Disposition: attachment`、`canShowMIMEType == NO`、或 csv/zip/xls/octet-stream 响应改为 `WKNavigationResponsePolicyDownload`；`navigationResponse:didBecomeDownload:` 接管 `WKDownloadDelegate`，保存到 `Documents/Downloads/`（自动去重命名），完成后弹出 `UIActivityViewController` 分享（存文件 / 发给微信等），同时 toast「已保存：xxx」；在「文件」App 的「我的 iPhone → MoosDesk」也能看到（`UIFileSharingEnabled = YES`）
2. **blob 导出 / `a[download]` 链接**：`resources/moos-bridge.js` 在 documentStart 注入：
   - 收集 `URL.createObjectURL` 产生的 Blob（有界 Map），重写 `HTMLAnchorElement.prototype.click` 并捕获阶段监听带 `download` 属性的点击
   - `blob:` → `FileReader` 读成 base64 → `webkit.messageHandlers.moosApp.postMessage({action:'saveBase64', filename, mime, base64})` → 原生解码写入 `Documents/Downloads/` 并弹出分享面板
   - `http(s):` → `{action:'download', url, filename}` → 原生把 WKWebView 的 cookie 同步到 `NSHTTPCookieStorage` 后用 `NSURLSession` 下载（携带登录态），保存 + 分享；失败时 toast / 错误信息
   - 文件名清洗（非法字符替换、去重、按 MIME 兜底扩展名）
3. **JS 对话框**：`alert` / `confirm` / `prompt` 映射到原生 `UIAlertController`（带页面标题）

### 5.5 外部链接
- `target=_blank` / `window.open`：同源（服务器或当前主机）在当前 WebView 打开（`loadRequest`），其余交 `UIApplication openURL:`（Safari / 对应 App）；`createWebViewWithConfiguration:` 返回 `nil`
- `WKNavigationTypeLinkActivated` 跨域 `http(s)` 链接 → 取消导航并 `openURL:`（外部浏览器）
- 非 http(s) scheme：`tel:`、`mailto:`、`sms:`、`whatsapp:`、`weixin:` 等 → `openURL:`；`LSApplicationQueriesSchemes` 已列 whatsapp / weixin / wechat / tg / dingtalk / feishu / tel / mailto / sms / facetime 等，未安装时 toast「未安装可打开此链接的应用」
- 页面内可用 `window.moosNative.openExternal(url)`
- `iframe` 子框架导航放行；`about:`/`blob:`/`data:`/`javascript:`/`file:` 放行

### 5.6 其他原生桥（`window.moosNative`，事件名 `moosApp`）
- `toast(message)`：底部胶囊提示
- `copy(text)`：写剪贴板 + toast「已复制」
- `openExternal(url)`：系统打开
- `shareFile(base64, filename, mime)`：与 blob 导出同路径（保存 + 分享）
- 页面可读 `window.__MOOS_DESK_NATIVE__ = { version: '1.0', platform: 'ios', hasNativeBridge: true }` 做能力探测
- 摄像头/麦克风采集权限：仅对当前服务器同源 `WKMediaCaptureType` 请求走系统询问（`WKPermissionDecisionPrompt`），其他来源直接拒绝
- 内存警告时清 `NSURLCache`
- 推送相关桥：`pushStart(config)`、`pushStop()`、`pushForegroundNotify({title, body, conversationId})`（详见第 6 节）

---

## 6. 推送（APNs + 前台本地通知兜底）

按 `docs/PUSH_CONTRACT.md` 第 9 节实现：Web 端负责推送开关与业务逻辑，壳负责系统权限、APNs 注册与 token 上传、通知点开后的会话深链；**APNs 不可用时由 Web 调壳发前台本地通知兜底**。

### 6.1 桥接协议（事件名 `moosApp`）

| 动作 | 入参 | 壳行为 |
| --- | --- | --- |
| `pushStart` | `{ config: { serverUrl, token, deviceKey, deviceId, latestSeq, enabled, apnsConfigured } }` | 规范化后以 JSON 存 `NSUserDefaults` 键 `moosPushConfig`；`enabled=false` 直接上报 `{apnsReady:false}`。`enabled=true` 时请求 `UNAuthorizationOptionAlert|Sound|Badge`；未授权上报 `{apnsReady:false, error}`；授权后若 `apnsConfigured=false` 上报 `{apnsReady:false, error:"服务端未配置 APNs"}`（走本地兜底）；若为真在主线程 `registerForRemoteNotifications` 等待 APNs 回调 |
| `pushStop` | 无 | 清除 `moosPushConfig` 与 `moosPushPendingConversation`，`unregisterForRemoteNotifications`，上报 `{apnsReady:false}` |
| `pushForegroundNotify` | `{ title, body, conversationId }` | 立即投递本地通知（`UNMutableNotificationContent` + `trigger:nil`，声音默认，`userInfo.conversationId`）；若当前 `apnsReady=true` 则忽略（避免与前台 APNs 通知重复） |

- 状态上报统一走 `evaluateJavaScript("window.__mossNativePushState && window.__mossNativePushState({...})")`：`{apnsReady: true}` 或 `{apnsReady: false, error: "..."}`；页面（重新）加载完成后若已有状态会重发一次。
- **APNs token 上传**：`AppDelegate` 收到 device token 后转 hex 字符串，通知 `WebViewController`；若 `config.enabled` 且 `config.apnsConfigured` 为真，`POST <serverUrl>/api/client/push/apns-token`，头 `Authorization: Bearer <config.token>`、`Content-Type: application/json`，体 `{"token":"<hex>","environment":"sandbox"|"production"}`。HTTP 200 → 上报 `{apnsReady:true}`；网络失败 / 非 200（解析 `error`/`code` 拼入消息）/ `apnsConfigured=false` / `didFailToRegisterForRemoteNotificationsWithError` → 上报 `{apnsReady:false, error:"..."}`。`pushStop` 或更换设备凭证后，过期的上传结果会被丢弃。
- **前台展示**：`UNUserNotificationCenterDelegate` 的 `willPresentNotification` 固定返回 `Banner | List | Sound`；因此前台 APNs 通知始终显示，Web 仅在 `apnsReady === false` 时调用 `pushForegroundNotify`。
- **深链打开会话**：点通知（`didReceiveNotificationResponse:`）或冷启动（`UIApplicationLaunchOptionsRemoteNotificationKey`）时提取 `userInfo[@"conversationId"]`，调用 `openConversation:` 执行：
  `(function(id){ if (typeof window.mossOpenConversation === 'function') window.mossOpenConversation(id); else window.__mossPendingConversation = id; })('escaped')`
  页面尚未加载完成时把会话 ID 暂存 `NSUserDefaults` 键 `moosPushPendingConversation`，在 `didFinishNavigation:` 投递后清除。

### 6.2 环境与签名要求

- **未签名 IPA（本包）**：没有 `aps-environment` entitlement，`registerForRemoteNotifications` 会以 `didFailToRegister…` 失败（或拿不到 token），壳会上报 `{apnsReady:false, error}`，Web 自动退回**前台本地通知兜底**（App 在前台时，有新消息可弹本地通知；App 退后台或被杀则**收不到**系统推送，需 Android 端或桌面浏览器通知）。
- **要真正收到后台 APNs 推送**：需要用带 **Push Notifications** 能力的 Apple 开发者签名（重签时注入含 `aps-environment` = `development` 或 `production` 的 provisioning profile；AltStore 免费 Apple ID 签名通常不支持推送），并在服务端配置 APNs Key（见下）。重签会改变 Bundle ID 时还需同步服务端 `MOSS_APNS_BUNDLE_ID` 与 Web 端配置。
- **服务端环境变量**（由 `server/` 读取，详见 `docs/PUSH_CONTRACT.md` 与 `server/README`）：
  - `MOSS_APNS_KEY_ID`、`MOSS_APNS_TEAM_ID`、`MOSS_APNS_KEY`（PEM 内容，换行可写 `\n`）或 `MOSS_APNS_KEY_PATH`（PEM 文件路径）——三者齐备即 `apnsConfigured=true`；缺任意一项为 `false`（不报错、不影响其他功能）。
  - `MOSS_APNS_BUNDLE_ID` 默认 `com.moosdesk.cs`。
  - `MOSS_APNS_HOST_PRODUCTION` / `MOSS_APNS_HOST_SANDBOX` 可覆盖网关（默认 `https://api.push.apple.com` / `https://api.sandbox.push.apple.com`；允许 `http://127.0.0.1:port` 做本地 mock）。
  - 设备侧环境由客户端上传的 `environment` 决定（`sandbox` / `production`），且服务端不允许同一设备跨环境切换（400 `APNS_ENV_MISMATCH`）。
- **sandbox / production 切换**：默认按 `sandbox` 构建（Xcode 开发签名 / Debug 安装的 device token 属 sandbox）；若使用 Ad Hoc / App Store 分发版（Production profile），构建时执行 `MOOS_APNS_PRODUCTION=1 ./build.sh`（追加 `-DMOOS_APNS_PRODUCTION=1`，上传 `environment:"production"`）。构建日志与 `build/build-summary.env` 的 `APNS_ENV` 会记录当前取值。**环境必须与签名 profile 匹配**，否则 APNs 会拒绝 token 或收不到通知。
- 所需 Xcode/重签能力（本仓库 Linux 构建机无法完成）：`codesign` + `Xcode` 或在 Sideloadly/爱思助手中给 IPA 注入带推送权限的 profile，并开启 Push Notifications capability；宿主机需装 Apple 开发者账号与 APNs Auth Key(.p8)。

### 6.3 本地快速验证（无真机时）

- `bash verify.sh` 校验二进制包含全部推送动作/深链/token 上传标记与 `UserNotifications` 链接（见 2.3）。
- 服务端可用 `MOSS_APNS_HOST_SANDBOX=http://127.0.0.1:<mock端口>` 指向 mock APNs 网关联调（见 `docs/PUSH_CONTRACT.md`）。
- 真机行为（权限弹窗、APNs token 获取、点击通知冷启动/热启动进会话、前台 banner、本地兜底通知）需在带推送签名的 macOS/真机环境验证，本仓库未能执行。

---

## 7. 已知限制

- **未用 Apple 证书签名（仅 ldid ad-hoc 签名）**：不能直接安装，需按第 3 节自签；无 `com.apple.developer.*` entitlements：**未签名包无法获得真 APNs 推送（仅前台本地通知兜底）**，无 Background Modes、无 iCloud；后台 APNs 需按第 6.2 节用带推送能力的开发者签名重签并配置服务端 `MOSS_APNS_*`
- **未在真机/模拟器上运行验证**：构建主机是 Linux，无 Xcode/`simctl`，因此运行时行为（布局、上传/下载交互）未经实机回归，仅做了编译/链接/产物静态校验；若在真机遇到问题请回报，按版本修复
- **无 `Assets.car`**：图标走经典 `CFBundleIconFiles`（iOS 15 正常显示主屏/设置/Spotlight 图标；不写 `CFBundleIconName` 以避免因缺少资源目录而找不到图标）；iPad 图标（152/167）也已提供
- **无 LaunchScreen storyboard**：`UILaunchScreen` 为空字典，启动瞬间为系统底色（随后由 `WebViewController` 纸色接管）
- **blob 下载走 base64**：受内存限制，超大导出（数百 MB）可能较慢或失败；此时可改用 http(s) 下载地址或「在 Safari 中打开」；`a[download]` 的 http 直链走 `NSURLSession`，也会受 cookie 同步时机影响（已做同步后再请求）
- **`runOpenPanelWithParameters:` 属未在 iOS 16.5 SDK 头文件公开的协议方法**（iOS 18.4 才公开声明）：实现方式为同签名 selector + 运行时读取 `allowsMultipleSelection`；在旧系统上如果 `allowsMultipleSelection` 取不到，将按单选处理（仍可上传），不影响功能
- **拍照** 依赖真机相机；模拟器/无相机设备自动不显示「拍照」选项；相册用系统 `PHPicker`（不触发相册权限弹窗，因此 `NSPhotoLibraryUsageDescription` 仅作备用文案）
- **`target=_blank` 不新开窗口**：同源在当前 WebView 内打开，跨域交系统浏览器；没有多标签/多窗口
- **无 URL Scheme / Universal Link 深链**：本 App 不支持被其他 App 唤起（避免与 Web 站冲突）；推送通知点击后的会话跳转走 Web 端 `window.mossOpenConversation(id)` 协议（壳内注入，见第 6 节），不依赖系统深链
- **ATS 全放开**（`NSAllowsArbitraryLoads`）：为支持内网 `http://` 自建服务器；正式上架 App Store 需改为 HTTPS + 例外域名
- **App Store 分发**：本包仅限自签侧载。上架需在 macOS + Xcode 中用开发者证书签名、配置 `Assets.car`/LaunchScreen、补隐私清单与审核（且苹果对纯 WebView 壳有 4.2 最低功能要求）
- 构建机 `zip` 写入当前时间戳，**重复构建 sha256 会变化**；需要固定校验值请以交付时 `build/verify.sh` 输出为准

---

## 8. 常见修改点

| 修改 | 位置 |
| --- | --- |
| 默认服务器地址 | `src/MoosCommon.h` → `MOOS_DEFAULT_SERVER_URL` |
| 顶部栏标题/品牌色 | `src/WebViewController.m`（`kMoosBarTitleDefault`）与 `src/MoosCommon.h`（`kMoos*` 调色板） |
| 壳版本号 / Bundle ID / 显示名 / 权限文案 | `resources/Info.plist`（`CFBundleShortVersionString`、`CFBundleIdentifier`、`CFBundleDisplayName`、`NS*UsageDescription`） |
| 桥接 JS（下载拦截逻辑、`moosNative` API） | `resources/moos-bridge.js`（改完重跑 `./build.sh` 即重新内嵌） |
| 允许的外部 App scheme | `resources/Info.plist` → `LSApplicationQueriesSchemes` |
| 应用图标 | `tools/gen_icons.py` 调整绘制 → 运行生成 `resources/Icons/*.png` → `./build.sh` |
| 推送 APNs 环境（sandbox/production） | 构建环境变量 `MOOS_APNS_PRODUCTION=1 ./build.sh`（`build.sh` 中 `APNS_ENV`） |
| 推送桥动作 / APNs token 上传 / 深链 | `src/WebViewController.m`（`handlePushStartWithBody:`、`pushDeviceTokenReceived:`、`openConversation:` 等）与 `src/AppDelegate.m`（`UNUserNotificationCenterDelegate` 回调） |
| 推送相关 NSUserDefaults 键 | `src/MoosCommon.h`（`MOOS_PUSH_CONFIG_KEY`、`MOOS_PUSH_PENDING_CONVERSATION_KEY`） |

图标绘制（无 PIL 依赖）：

```bash
python3 tools/gen_icons.py --out resources/Icons   # 或直接 python3 tools/gen_icons.py
```
