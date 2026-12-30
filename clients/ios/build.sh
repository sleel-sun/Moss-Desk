#!/usr/bin/env bash
#
# build.sh — local, repeatable build of the unsigned Moss Desk iOS client.
#
# Runs entirely on Linux (no Xcode): cross-compiles Objective-C with the Theos
# clang toolchain against the iPhoneOS 16.5 SDK, assembles Payload/MoosDesk.app
# and zips a standard .ipa into public/downloads/MoosDesk-iOS-unsigned.ipa.
#
# The client is fully native (UIKit, programmatic views, no WebView/WebKit).
# Every `src/*.m` file is compiled; re-running is idempotent: the build/
# directory is recreated from scratch and the IPA is overwritten.
#
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"

TC_BIN="${MOOS_TC_BIN:-/vol1/@appshare/fn-deepseek-harness/build-area/tc/bin}"
SDK_PATH="${MOOS_IOS_SDK:-/vol1/@appshare/fn-deepseek-harness/build-area/theos-src/sdks/iPhoneOS16.5.sdk}"
MIN_IOS="15.0"
ARCH="arm64"
APP_NAME="MoosDesk"
BUNDLE_DIR_NAME="MoosDesk.app"

BUILD_DIR="$SCRIPT_DIR/build"
PAYLOAD_DIR="$BUILD_DIR/Payload"
APP_BUNDLE="$PAYLOAD_DIR/$BUNDLE_DIR_NAME"
IPA_DIR="$REPO_ROOT/public/downloads"
IPA_PATH="$IPA_DIR/MoosDesk-iOS-unsigned.ipa"

log()  { printf '[build] %s\n' "$*"; }
fail() { printf '[build] ERROR: %s\n' "$*" >&2; exit 1; }

# ---------------------------------------------------------------- preflight
[ -x "$TC_BIN/clang-ios" ] || fail "clang-ios not found in $TC_BIN (override with MOOS_TC_BIN)"
[ -d "$SDK_PATH/System/Library/Frameworks/UIKit.framework" ] || fail "iPhoneOS SDK not found at $SDK_PATH (override with MOOS_IOS_SDK)"
command -v python3 >/dev/null 2>&1 || fail "python3 is required (plist checks)"
command -v zip     >/dev/null 2>&1 || fail "zip is required"
command -v unzip   >/dev/null 2>&1 || fail "unzip is required"

cli_version() { python3 -c 'import plistlib,sys; print(plistlib.load(open(sys.argv[1],"rb"))["CFBundleShortVersionString"])' "$SCRIPT_DIR/resources/Info.plist"; }

log "clang-ios   : $TC_BIN/clang-ios"
log "SDK         : $SDK_PATH"
log "target      : ${ARCH}-apple-ios${MIN_IOS}"
log "version     : $(cli_version) (build 1)"

# ---------------------------------------------------------------- clean build dir
log "preparing $BUILD_DIR"
rm -rf "$BUILD_DIR"
mkdir -p "$APP_BUNDLE" "$IPA_DIR"

# ---------------------------------------------------------------- compile + link
# Every Objective-C source under src/ is part of the app (glob, so new screens
# are picked up automatically). There is no JavaScript bridge and no WebView.
shopt -s nullglob
SOURCES=("$SCRIPT_DIR"/src/*.m)
shopt -u nullglob
[ "${#SOURCES[@]}" -gt 0 ] || fail "no sources found under $SCRIPT_DIR/src"
log "sources     : ${#SOURCES[@]} files"

# Native frameworks only: UIKit/Foundation for the UI and networking,
# PhotosUI + UniformTypeIdentifiers for attachments, UserNotifications for
# MOSS PUSH/APNs, CoreGraphics/QuartzCore for charts and cards, QuickLook for
# attachment previews. WebKit is deliberately NOT linked.
FRAMEWORKS=(
  UIKit Foundation PhotosUI UniformTypeIdentifiers CoreGraphics QuartzCore UserNotifications QuickLook
)
FRAMEWORK_FLAGS=()
for framework in "${FRAMEWORKS[@]}"; do
  FRAMEWORK_FLAGS+=(-framework "$framework")
done

# Push environment baked into the binary (MOSS PUSH v1): the APNs token upload
# reports "sandbox" by default; set MOOS_APNS_PRODUCTION=1 for a build signed
# with a production (App Store / Ad Hoc distribution) provisioning profile.
APNS_ENV="sandbox"
EXTRA_CFLAGS=()
if [ "${MOOS_APNS_PRODUCTION:-0}" = "1" ]; then
  EXTRA_CFLAGS+=(-DMOOS_APNS_PRODUCTION=1)
  APNS_ENV="production"
fi
log "apns env    : $APNS_ENV (MOOS_APNS_PRODUCTION=${MOOS_APNS_PRODUCTION:-0})"

log "compiling ${#SOURCES[@]} translation units -> $APP_BUNDLE/$APP_NAME"
"$TC_BIN/clang-ios" \
  -fobjc-arc -Os -g0 \
  -Wall -Wno-unused-parameter \
  -isysroot "$SDK_PATH" \
  -miphoneos-version-min="$MIN_IOS" \
  -arch "$ARCH" \
  -I "$SCRIPT_DIR/src" \
  ${EXTRA_CFLAGS[@]+"${EXTRA_CFLAGS[@]}"} \
  "${FRAMEWORK_FLAGS[@]}" \
  "${SOURCES[@]}" \
  -o "$APP_BUNDLE/$APP_NAME"

chmod 755 "$APP_BUNDLE/$APP_NAME"

# ---------------------------------------------------------------- bundle resources
log "assembling bundle resources"
cp "$SCRIPT_DIR/resources/Info.plist" "$APP_BUNDLE/Info.plist"
printf 'APPL????' > "$APP_BUNDLE/PkgInfo"

# Icons referenced by CFBundleIconFiles (classic names, PNGs in the bundle root).
ICON_FILES=(
  AppIcon60x60.png AppIcon60x60@2x.png AppIcon60x60@3x.png
  AppIcon76x76.png AppIcon76x76@2x~ipad.png
  AppIcon83.5x83.5@2x~ipad.png
  AppIcon40x40@2x.png AppIcon40x40@3x.png
  AppIcon29x29.png AppIcon29x29@2x.png AppIcon29x29@3x.png
  AppIcon20x20@2x.png AppIcon20x20@3x.png
)
for icon in "${ICON_FILES[@]}"; do
  [ -f "$SCRIPT_DIR/resources/Icons/$icon" ] || fail "missing icon resources/Icons/$icon (run tools/gen_icons.py)"
  cp "$SCRIPT_DIR/resources/Icons/$icon" "$APP_BUNDLE/$icon"
done
# Marketing icon kept next to the app bundle for reference / store use.
mkdir -p "$BUILD_DIR/artwork"
cp "$SCRIPT_DIR/resources/Icons/AppIcon-1024.png" "$BUILD_DIR/artwork/AppIcon-1024.png"

# PkgInfo + Info.plist sanity check before zipping.
python3 - "$APP_BUNDLE/Info.plist" <<'PY'
import plistlib, sys
with open(sys.argv[1], "rb") as fh:
    info = plistlib.load(fh)
required = [
    "CFBundleExecutable", "CFBundleIdentifier", "CFBundleName", "CFBundleShortVersionString",
    "CFBundleVersion", "MinimumOSVersion", "CFBundleIcons", "NSCameraUsageDescription",
    "NSPhotoLibraryUsageDescription", "NSAppTransportSecurity",
]
missing = [k for k in required if k not in info]
if missing:
    sys.exit("Info.plist missing keys: %s" % ", ".join(missing))
print("[build] Info.plist OK: %s %s (%s), min iOS %s" % (
    info["CFBundleName"], info["CFBundleShortVersionString"], info["CFBundleIdentifier"], info["MinimumOSVersion"]))
PY

# ---------------------------------------------------------------- normalise permissions
# The host umask can be 077; installers expect the usual 755 dirs / 644 files
# (and 755 for the main executable) inside the payload.
find "$PAYLOAD_DIR" -type d -exec chmod 755 {} +
find "$PAYLOAD_DIR" -type f -exec chmod 644 {} +
chmod 755 "$APP_BUNDLE/$APP_NAME"

# ---------------------------------------------------------------- ad-hoc signature (ldid)
# Even an "unsigned" IPA is better off with an ad-hoc signature: ldid embeds a
# SHA-1 code-directory blob (LC_CODE_SIGNATURE) that jailbroken / TrollStore
# devices accept directly, and every re-signing tool replaces it cleanly.
LDID_BIN="$TC_BIN/ldid"
if [ -x "$LDID_BIN" ]; then
    "$LDID_BIN" -S "$APP_BUNDLE/$APP_NAME"
    log "ad-hoc signed with ldid (LC_CODE_SIGNATURE embedded)"
else
    log "WARN: ldid not found at $LDID_BIN - packaging without ad-hoc signature"
fi

# ---------------------------------------------------------------- package IPA
log "packaging IPA -> $IPA_PATH"
rm -f "$IPA_PATH"
( cd "$BUILD_DIR" && zip -qry -X "$IPA_PATH" Payload )
chmod 644 "$IPA_PATH"

# ---------------------------------------------------------------- summary
SIZE_BYTES="$(wc -c < "$IPA_PATH" | tr -d ' ')"
SIZE_HUMAN="$(du -h "$IPA_PATH" | cut -f1 | tr -d ' ')"
SHA256="$(sha256sum "$IPA_PATH" | cut -d' ' -f1)"

log "done"
log "  ipa    : $IPA_PATH"
log "  size   : $SIZE_HUMAN ($SIZE_BYTES bytes)"
log "  sha256 : $SHA256"
log "  binary : $(du -h "$APP_BUNDLE/$APP_NAME" | cut -f1 | tr -d ' ')  ($(file -b "$APP_BUNDLE/$APP_NAME"))"

# Machine-readable summary for the CI/log reader.
{
  echo "IPA_PATH=$IPA_PATH"
  echo "IPA_SIZE_BYTES=$SIZE_BYTES"
  echo "IPA_SHA256=$SHA256"
  echo "APP_BINARY=$APP_BUNDLE/$APP_NAME"
  echo "APNS_ENV=$APNS_ENV"
} > "$BUILD_DIR/build-summary.env"
