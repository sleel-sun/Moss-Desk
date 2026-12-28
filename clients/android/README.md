# Moss Desk 客服 · Android 客户端

Moss Desk 客服工作台的原生 Android 壳（WebView + 原生能力补齐）。网页端继续由服务端提供，本客户端把网页端做不到/做不好的事补上：**可配置服务器地址、网页内通知、图片/相机/文件选择、附件与 blob CSV 下载、APK 下载并拉起安装、全屏视频、错误重试页**。

| 项 | 值 |
| --- | --- |
| 应用名 | Moss Desk 客服 |
| 包名 | `com.moosdesk.cs` |
| 版本 | `1.0.0` (versionCode 1) |
| minSdk / targetSdk / compileSdk | 24 / 35 / 34 |
| 默认站点 | `https://moos.rust.eu.org`（可在构建时或安装后修改） |
| 签名 | debug keystore（`CN=PCR532`）：JAR v1 文件 + APK Signature Scheme v2/v3（`apksigner verify` 通过；verify 输出 v1 false 是因为 minSdk 24 优先按 v2/v3 校验） |
| 产物 | `public/downloads/moos-desk-android.apk`（166,450 字节） |
| SHA-256 | `6154b6b8baa79b5082417f92b246d0cea7dd6ec4b3617ec73ca841d821c64cdc` |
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
│   │   ├── Notifications.java    # 通知渠道「新消息提醒」「下载与文件」+ 权限判断
│   │   ├── ErrorPage.java        # 加载失败页 HTML（重试 / 修改服务器地址）
│   │   └── LocalFileProvider.java# FileProvider（相机拍照输出、回退目录文件打开）
│   └── res/                      # adaptive icon（anydpi-v26 + 5 密度 png）、drawable、values / values-v27 / values-v28
├── tools/make_icons.py           # 纯标准库 PNG 生成（无水印/无 PIL 依赖）
├── verify/                       # 静态验证记录与图标预览、uiautomator 层级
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
| 全屏视频 | `onShowCustomView/onHideCustomView`：黑底全屏、隐藏齿轮把手与网页、退出全屏恢复 insets；返回键先退全屏 |
| 错误恢复 | `onReceivedError`（主文档）与 `onReceivedHttpError`（主文档 HTTP ≥ 400）显示本地错误页（含地址、原因、重试/修改地址）；`onRenderProcessGone` 崩溃时重建 Activity 而不是整应用崩掉；加载失败不覆盖网页内容时保留重试 |
| 其他 | 下载完成/失败 Toast 与通知；「下载目录」通知点击打开系统下载界面；设置页/首次提示 Toast；`ProgressBar` 顶部细进度条；不申请任何存储权限 |

原生 JS 桥（`window.MossNative`，敏感方法在非当前页面同源时会被拒绝，跨域 iframe/导航后调用无效）：`appVersion()`、`getServerUrl()`、`openSettings()`、`retry()`、`downloadUrl(url, filename, mime)`、`beginBlob(name, mime, totalBytes)`、`appendBlob(id, base64)`、`endBlob(id)`、`abortBlob(id)`、`notificationPermission()`、`requestNotificationPermission()`、`notify(title, body, tag)`、`toast(message)`、`openExternal(url)`。页面注入脚本只调用其中通知/下载/Toast 相关子集。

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

步骤：`aapt2 compile` 资源 → `aapt2 link`（`--min-sdk-version 24 --target-sdk-version 35`，生成 `R.java` 与未签名 APK）→ `javac --release 17` 编译 10 个 Java 类 → `d8 --min-api 24 --lib android.jar` 生成 `classes.dex` → `aapt add` 打进 dex → `zipalign -p 4` → `apksigner sign`（v1+v2，默认附带 v3，debug keystore）→ `apksigner verify` + `aapt2 dump badging` 自检 → 发布到 `public/downloads/moos-desk-android.apk`。

**幂等性**：去构建目录后重跑 `build.sh`，产物字节完全一致（同一 SHA-256：`6154b6b8…64cdc`）。若改动源码/资源/默认地址，请以新产物的 `sha256sum` 为准并同步下载页说明。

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

1. **没有推送服务（FCM/厂商推送）**：Web Push 在 WebView 不可用；页面内 `new Notification(...)` 通知仅在网页处于打开/前台（或短时后台仍存活）时由页面 JS 触发。App 被系统杀死/长时间后台后收不到新消息提醒，需要打开 App 后由页面轮询/SSE 刷新。
2. **下载文件名**：部分服务器未给 `Content-Disposition` 且 URL 无扩展名时，文件名会回退为 `download_<时间>`；下载完成后可在「下载」里重命名。
3. **blob 下载走内存缓冲**：单文件上限 160MB，且受页面内存限制；更大的导出可能失败并 Toast 提示。
4. **拍照**：依赖设备相机与系统相机应用；无相机或拒绝权限时仍可选择相册/文件。部分定制系统（MIUI/EMUI/ColorOS 等）可能要求在系统设置里额外允许「相机/安装未知应用」，否则相机/安装器不会出现。
5. **APK 安装**：需要用户授予「安装未知应用」；Android 14+ 可能还需允许「受限设置」；每次系统升级后该授权可能被重置。
6. **长按入口区域**：仅顶部约 66dp 高、左侧 70% 宽；横屏时区域高度不变，网页顶栏较高时可正常长按；若页面在顶部放了可长按控件（如文本选择），长按 0.6s 会优先触发设置入口。
7. **通知权限**：Android 13+ 首次 `Notification.requestPermission()` 会弹系统授权；拒绝后需到系统设置里打开「通知」。低版本默认开启。
8. **系统 WebView 版本**：功能（尤其 `Notification` polyfill、fetch/SSE、上传）依赖设备 WebView 内核，过旧 WebView（< Chrome 90）可能表现异常；建议保持系统 WebView 更新。
9. **无内建更新检查**：新版本需从下载页重新下载安装（同包名同签名可直接覆盖，签名不同需先卸载）。
10. **无平板/折叠屏专属布局**：横屏时按全宽渲染网页，页面自身响应式布局生效。

## 验证记录

`verify/verification.txt` 收录了：`aapt2 dump badging`、`aapt2 dump permissions`、`apksigner verify --verbose --print-certs`、`unzip -l`、`dexdump` 统计、keystore 证书、构建环境版本。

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
