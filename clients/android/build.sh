#!/bin/bash
# Moss Desk 客服 · Android 原生客户端构建脚本
# 原始工具链（不联网、不依赖 Gradle）：aapt2 → javac → d8 → aapt add → zipalign → apksigner
# 产物：build/moos-desk-android.apk，并发布到 ../../public/downloads/moos-desk-android.apk
#        （可用 NO_PUBLISH=1 关闭发布；用 SITE_URL=... 覆盖默认服务器地址）
set -euo pipefail
cd "$(dirname "$0")"

# ---------------------------------------------------------------- 工具链
JAVA_HOME_DEFAULT="/vol1/@appshare/fn-deepseek-harness/pcr532-build/android-build/jdk17"
SDK_CANDIDATES=(
  "/vol1/@appshare/fn-deepseek-harness/pcr532-build/android-build/sdk"
  "/tmp/atoolchain2/android-sdk"
  "$HOME/Android/Sdk"
)
APK_NAME="moos-desk-android.apk"
TARGET_SDK="${TARGET_SDK:-35}"
MIN_SDK=24
BUILD_TOOLS_PREF=(35.0.0 34.0.0)
PLATFORM_PREF=(android-35 android-34)

JAVA_HOME="${JAVA_HOME:-$JAVA_HOME_DEFAULT}"
if [ ! -x "$JAVA_HOME/bin/javac" ]; then
  echo "找不到 JDK：$JAVA_HOME（可用 JAVA_HOME 环境变量覆盖）" >&2
  exit 1
fi
export JAVA_HOME
export PATH="$JAVA_HOME/bin:$PATH"

SDK="${ANDROID_SDK_ROOT:-}"
if [ -z "$SDK" ]; then
  for candidate in "${SDK_CANDIDATES[@]}"; do
    if [ -d "$candidate/platforms" ]; then
      SDK="$candidate"
      break
    fi
  done
fi
if [ -z "$SDK" ]; then
  echo "找不到 Android SDK（可用 ANDROID_SDK_ROOT 覆盖）" >&2
  exit 1
fi

BT=""
for version in "${BUILD_TOOLS_PREF[@]}"; do
  if [ -x "$SDK/build-tools/$version/aapt2" ]; then
    BT="$SDK/build-tools/$version"
    break
  fi
done
[ -n "$BT" ] || { echo "找不到 build-tools（$SDK/build-tools）" >&2; exit 1; }

PLAT=""
COMPILE_SDK=""
for platform in "${PLATFORM_PREF[@]}"; do
  if [ -f "$SDK/platforms/$platform/android.jar" ]; then
    PLAT="$SDK/platforms/$platform/android.jar"
    COMPILE_SDK="$platform"
    break
  fi
done
[ -n "$PLAT" ] || { echo "找不到 android.jar（$SDK/platforms）" >&2; exit 1; }

KEYSTORE="${MOSS_DEBUG_KEYSTORE:-/vol1/@appshare/fn-deepseek-harness/pcr532-build/android-build/debug.keystore}"
KEY_ALIAS="${MOSS_DEBUG_KEY_ALIAS:-androiddebugkey}"
KEY_PASS="${MOSS_DEBUG_KEY_PASS:-android}"

SRC="app/src/main"
OUT="build"
APK="$OUT/$APK_NAME"
ROOT="$(cd "$SRC/../../../../.." && pwd)"
DEST="$ROOT/public/downloads/$APK_NAME"

echo "工具链: SDK=$SDK"
echo "        build-tools=$BT"
echo "        platform=$PLAT"
echo "        java=$(java -version 2>&1 | head -1)"
echo "        compile-sdk=${COMPILE_SDK:-?} target-sdk=$TARGET_SDK min-sdk=$MIN_SDK"

rm -rf "$OUT"
mkdir -p "$OUT/gen" "$OUT/classes"

# 可选：用 SITE_URL 环境变量覆盖 assets/config.properties 里的默认服务器地址（不改源码）
ASSETS="$SRC/assets"
if [ -n "${SITE_URL:-}" ]; then
  ASSETS="$OUT/assets"
  mkdir -p "$ASSETS"
  cp "$SRC/assets/config.properties" "$ASSETS/config.properties"
  sed -i "s|^site_url=.*|site_url=$SITE_URL|" "$ASSETS/config.properties"
  echo "配置覆盖: SITE_URL=$SITE_URL"
fi

echo "[1/7] 编译资源"
"$BT/aapt2" compile --dir "$SRC/res" -o "$OUT/res.zip"

echo "[2/7] 链接资源与 Manifest（含 assets）"
"$BT/aapt2" link \
  -o "$OUT/base.apk" \
  -I "$PLAT" \
  --manifest "$SRC/AndroidManifest.xml" \
  -A "$ASSETS" \
  -R "$OUT/res.zip" \
  --auto-add-overlay \
  --java "$OUT/gen" \
  --min-sdk-version "$MIN_SDK" \
  --target-sdk-version "$TARGET_SDK"

echo "[3/7] 编译 Java"
mapfile -t JAVA_FILES < <(find "$SRC/java" "$OUT/gen" -name '*.java')
javac -nowarn -source 17 -target 17 -encoding UTF-8 \
  -classpath "$PLAT" \
  -d "$OUT/classes" \
  "${JAVA_FILES[@]}"

echo "[4/7] dex 转换"
mapfile -t CLASS_FILES < <(find "$OUT/classes" -name '*.class')
"$BT/d8" --lib "$PLAT" --min-api "$MIN_SDK" --output "$OUT" "${CLASS_FILES[@]}"

echo "[5/7] 打包 APK"
cp "$OUT/base.apk" "$OUT/unsigned.apk"
(cd "$OUT" && "$BT/aapt" add unsigned.apk classes.dex >/dev/null)
"$BT/zipalign" -f -p 4 "$OUT/unsigned.apk" "$OUT/aligned.apk"

echo "[6/7] 签名"
if [ ! -f "$KEYSTORE" ]; then
  echo "未找到调试密钥 $KEYSTORE，改为在 build/ 下生成一个"
  KEYSTORE="$OUT/debug.keystore"
  keytool -genkeypair -keystore "$KEYSTORE" -storepass "$KEY_PASS" -keypass "$KEY_PASS" \
    -keyalg RSA -keysize 2048 -alias "$KEY_ALIAS" \
    -dname "CN=Moss Desk Debug, OU=Dev, O=Moss Desk, L=NA, S=NA, C=CN" -validity 10000 >/dev/null
fi
"$BT/apksigner" sign \
  --ks "$KEYSTORE" --ks-pass "pass:$KEY_PASS" --key-pass "pass:$KEY_PASS" --ks-key-alias "$KEY_ALIAS" \
  --v1-signing-enabled true --v2-signing-enabled true \
  --out "$APK" "$OUT/aligned.apk"

echo "[7/7] 校验"
"$BT/apksigner" verify --verbose --print-certs "$APK" | grep -E "Verifies|Verified using|Signer #1 certificate DN" | sed 's/^/  /'
"$BT/aapt2" dump badging "$APK" | grep -E "^(package|sdkVersion|targetSdkVersion|application-label:|launchable-activity)" | sed 's/^/  /'

# 硬性断言：APK 中不得出现任何 WebView / WebKit 引用（本应用为纯原生实现）
if "$BT/dexdump" -f "$OUT/classes.dex" 2>/dev/null | grep -qiE "android/webkit|WebView|WebBridge|addJavascriptInterface"; then
  echo "断言失败：classes.dex 中发现 WebView/WebKit 引用" >&2
  exit 1
fi
if unzip -l "$APK" | grep -q "classes2.dex"; then
  echo "断言失败：出现多个 dex，请检查是否引入额外依赖" >&2
  exit 1
fi
echo "  no-webview: OK（classes.dex 无 android.webkit / WebView / JS 桥引用）"

rm -f "$OUT/unsigned.apk" "$OUT/aligned.apk"

if [ "${NO_PUBLISH:-0}" != "1" ]; then
  mkdir -p "$(dirname "$DEST")"
  cp -f "$APK" "$DEST"
  echo "已发布: $DEST"
fi
echo "完成: $APK"
ls -lh "$APK"
sha256sum "$APK"
