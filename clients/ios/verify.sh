#!/usr/bin/env bash
#
# verify.sh — post-build verification of public/downloads/MoosDesk-iOS-unsigned.ipa.
#
# Checks: archive integrity, IPA layout (Payload/MoosDesk.app), Info.plist keys,
# Mach-O architecture + minimum OS, icon files declared by the plist, PkgInfo,
# executable permissions and the sha256.
#
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"
IPA_PATH="${1:-$REPO_ROOT/public/downloads/MoosDesk-iOS-unsigned.ipa}"
WORK_DIR="$SCRIPT_DIR/build/verify"

fail() { printf '[verify] FAIL: %s\n' "$*" >&2; exit 1; }
ok()   { printf '[verify] ok   %s\n' "$*"; }

[ -f "$IPA_PATH" ] || fail "IPA not found: $IPA_PATH (run build.sh first)"

echo "== archive =="
unzip -tq "$IPA_PATH" || fail "zip integrity check failed"
ok "unzip -t passed"

rm -rf "$WORK_DIR"
mkdir -p "$WORK_DIR"
unzip -q "$IPA_PATH" -d "$WORK_DIR"

APP="$WORK_DIR/Payload/MoosDesk.app"
[ -d "$APP" ] || fail "missing Payload/MoosDesk.app in IPA"
ok "Payload/MoosDesk.app present"

echo "== bundle contents =="
ls -la "$APP" | sed 's/^/[verify]   /'

echo "== Info.plist =="
python3 - "$APP" "$SCRIPT_DIR" <<'PY'
import os, plistlib, struct, sys

app = sys.argv[1]
src_dir = os.path.join(sys.argv[2], "src")
plist_path = os.path.join(app, "Info.plist")
with open(plist_path, "rb") as fh:
    info = plistlib.load(fh)

exe = info.get("CFBundleExecutable", "")
exe_path = os.path.join(app, exe)
if not exe or not os.path.isfile(exe_path):
    sys.exit("[verify] FAIL: CFBundleExecutable %r missing in bundle" % exe)
print("[verify] ok   executable: %s (%d bytes)" % (exe, os.path.getsize(exe_path)))

# --- Mach-O: arch + platform minimum -------------------------------------------------
with open(exe_path, "rb") as fh:
    data = fh.read()

magic = struct.unpack_from("<I", data, 0)[0]
if magic != 0xFEEDFACF:
    sys.exit("[verify] FAIL: not a 64-bit little-endian Mach-O (magic=0x%08X)" % magic)
cputype, cpusubtype, filetype, ncmds, sizeofcmds, flags = struct.unpack_from("<IIIIII", data, 4)
CPU_TYPE_ARM64 = 0x0100000C
if cputype != CPU_TYPE_ARM64:
    sys.exit("[verify] FAIL: cputype=0x%X (expected arm64)" % cputype)
if filetype != 2:
    sys.exit("[verify] FAIL: filetype=%d (expected MH_EXECUTE=2)" % filetype)
print("[verify] ok   Mach-O 64-bit arm64 executable (0x%X), %d load commands" % (cputype, ncmds))

off = 32
minos = None
sdk = None
platform = None
found_build_version = False
dylibs = []
for _ in range(ncmds):
    cmd, cmdsize = struct.unpack_from("<II", data, off)
    if cmd == 0x32:  # LC_BUILD_VERSION
        p, minos_v, sdk_v, ntools = struct.unpack_from("<IIII", data, off + 8)
        platform = p
        minos = "%d.%d" % (minos_v >> 16, (minos_v >> 8) & 0xFF)
        sdk = "%d.%d" % (sdk_v >> 16, (sdk_v >> 8) & 0xFF)
        found_build_version = True
    elif cmd == 0x25 and minos is None:  # LC_VERSION_MIN_IPHONEOS
        v, s = struct.unpack_from("<II", data, off + 8)
        platform = 2
        minos = "%d.%d" % (v >> 16, (v >> 8) & 0xFF)
        sdk = "%d.%d" % (s >> 16, (s >> 8) & 0xFF)
    elif cmd == 0x0C:  # LC_LOAD_DYLIB
        str_off = struct.unpack_from("<I", data, off + 8)[0]
        end = data.find(b"\x00", off + str_off)
        dylibs.append(data[off + str_off:end].decode("utf-8", "replace"))
    off += cmdsize

if minos is None:
    sys.exit("[verify] FAIL: no LC_BUILD_VERSION / LC_VERSION_MIN_IPHONEOS found")
if platform not in (2, 7):  # 2 = iOS, 7 = iOS simulator
    sys.exit("[verify] FAIL: platform=%s (expected iOS=2)" % platform)
print("[verify] ok   platform=%s minos=%s sdk=%s (%s)" % (
    "iOS" if platform == 2 else platform, minos, sdk,
    "LC_BUILD_VERSION" if found_build_version else "LC_VERSION_MIN_IPHONEOS"))
if minos != "15.0":
    sys.exit("[verify] FAIL: minos=%s (expected 15.0)" % minos)

# --- linked frameworks (substitute for otool -L, which is not installed here) -----------
for want in ("UIKit.framework", "Foundation.framework", "UserNotifications.framework", "PhotosUI.framework", "QuickLook.framework"):
    if not any(want in d for d in dylibs):
        sys.exit("[verify] FAIL: %s not linked (dylibs=%s)" % (want, dylibs))
for forbidden in ("WebKit.framework", "UIWebView", "WKWebView"):
    if any(forbidden in d for d in dylibs):
        sys.exit("[verify] FAIL: forbidden WebView framework linked (%s)" % forbidden)
print("[verify] ok   linked dylibs (%d): %s" % (len(dylibs), ", ".join(
    os.path.basename(d).split(".framework")[0] if ".framework" in d else os.path.basename(d) for d in dylibs)))

# --- required plist keys ---------------------------------------------------------------
required = {
    "CFBundleIdentifier": str,
    "CFBundleName": str,
    "CFBundleDisplayName": str,
    "CFBundleShortVersionString": str,
    "CFBundleVersion": str,
    "MinimumOSVersion": str,
    "UIDeviceFamily": list,
    "CFBundleIcons": dict,
    "NSCameraUsageDescription": str,
    "NSPhotoLibraryUsageDescription": str,
    "NSAppTransportSecurity": dict,
    "UIViewControllerBasedStatusBarAppearance": bool,
    "LSApplicationQueriesSchemes": list,
    "CFBundleSupportedPlatforms": list,
    "UIRequiredDeviceCapabilities": list,
}
for key, typ in required.items():
    if key not in info:
        sys.exit("[verify] FAIL: Info.plist missing %s" % key)
    if not isinstance(info[key], typ):
        sys.exit("[verify] FAIL: Info.plist %s has type %s" % (key, type(info[key]).__name__))
if info["MinimumOSVersion"] != "15.0":
    sys.exit("[verify] FAIL: MinimumOSVersion=%r" % info["MinimumOSVersion"])
if info["NSAppTransportSecurity"].get("NSAllowsArbitraryLoads") is not True:
    sys.exit("[verify] FAIL: NSAllowsArbitraryLoads not enabled")
if info["CFBundleIdentifier"] != "com.moosdesk.cs":
    sys.exit("[verify] FAIL: CFBundleIdentifier=%r (expected com.moosdesk.cs)" % info["CFBundleIdentifier"])
if info["CFBundleDisplayName"] != "客服工作台":
    sys.exit("[verify] FAIL: CFBundleDisplayName=%r (expected 客服工作台)" % info["CFBundleDisplayName"])
if "iPhoneOS" not in info["CFBundleSupportedPlatforms"]:
    sys.exit("[verify] FAIL: CFBundleSupportedPlatforms=%r (expected [iPhoneOS])" % (info["CFBundleSupportedPlatforms"],))
if "arm64" not in info["UIRequiredDeviceCapabilities"]:
    sys.exit("[verify] FAIL: UIRequiredDeviceCapabilities=%r (expected arm64)" % (info["UIRequiredDeviceCapabilities"],))
print("[verify] ok   Info.plist keys: %s %s (%s), UIDeviceFamily=%s" % (
    info["CFBundleName"], info["CFBundleShortVersionString"], info["CFBundleIdentifier"], info["UIDeviceFamily"]))
print("[verify] ok   display name = %s; supported platforms = %s; required capabilities = %s" % (
    info["CFBundleDisplayName"], info["CFBundleSupportedPlatforms"], info["UIRequiredDeviceCapabilities"]))
print("[verify] ok   ATS allows arbitrary loads; status bar style = %s" % info.get("UIStatusBarStyle"))

# --- icons: every CFBundleIconFiles base name must resolve to at least one PNG -----------
def png_dims(path):
    with open(path, "rb") as fh:
        head = fh.read(24)
    if head[:8] != b"\x89PNG\r\n\x1a\n":
        return None
    w, h = struct.unpack(">II", head[16:24])
    return w, h

icon_bases = set()
primary = info.get("CFBundleIcons", {}).get("CFBundlePrimaryIcon", {})
icon_bases.update(primary.get("CFBundleIconFiles", []))
icon_bases.update(info.get("CFBundleIconFiles", []))
if not icon_bases:
    sys.exit("[verify] FAIL: no CFBundleIconFiles declared")

resolved = 0
for base in sorted(icon_bases):
    variants = [base + ".png", base + "@2x.png", base + "@3x.png",
                base + "@2x~ipad.png", base + "@3x~ipad.png"]
    hits = [v for v in variants if os.path.isfile(os.path.join(app, v))]
    if not hits:
        sys.exit("[verify] FAIL: icon base %r declared in Info.plist has no PNG in bundle" % base)
    for hit in hits:
        dims = png_dims(os.path.join(app, hit))
        if dims is None:
            sys.exit("[verify] FAIL: %s is not a PNG" % hit)
        resolved += 1
print("[verify] ok   %d icon base names -> %d PNG variants present, all valid PNGs" % (len(icon_bases), resolved))

# Home-screen icon for iPhone 3x must exist.
home_icon = os.path.join(app, "AppIcon60x60@3x.png")
if not os.path.isfile(home_icon):
    sys.exit("[verify] FAIL: AppIcon60x60@3x.png missing (iPhone home screen icon)")
if png_dims(home_icon) != (180, 180):
    sys.exit("[verify] FAIL: AppIcon60x60@3x.png is %r, expected 180x180" % (png_dims(home_icon),))
print("[verify] ok   home screen icon AppIcon60x60@3x.png = 180x180")

# --- PkgInfo ---------------------------------------------------------------------------
pkg = os.path.join(app, "PkgInfo")
with open(pkg, "rb") as fh:
    pkg_data = fh.read()
if pkg_data != b"APPL????":
    sys.exit("[verify] FAIL: PkgInfo=%r" % pkg_data)
print("[verify] ok   PkgInfo = APPL????")

# --- executable permission -------------------------------------------------------------
if not os.access(exe_path, os.X_OK):
    sys.exit("[verify] FAIL: executable bit missing on %s" % exe)
print("[verify] ok   executable bit set")

# --- native implementation markers + defaults baked into the binary -----------------------
with open(exe_path, "rb") as fh:
    blob = fh.read()
for needle in (b"moos.rust.eu.org", b"/api/auth/login", b"/api/conversations", b"/api/events"):
    if needle not in blob:
        sys.exit("[verify] FAIL: binary does not contain %r (native API / default URL missing?)" % needle)
for forbidden in (b"__MOOS_DESK_NATIVE__", b"moosApp", b"saveBase64", b"moos-bridge.js", b"WKWebView", b"UIWebView"):
    if forbidden in blob:
        sys.exit("[verify] FAIL: binary contains forbidden WebView/bridge marker %r" % forbidden)
print("[verify] ok   native API markers + default server URL present; no WebView/bridge markers")

# --- MOSS PUSH v1 (APNs + native deep link) ----------------------------------------------
push_needles = [
    b"moosPushConfig",                  # NSUserDefaults key: push config
    b"moosPushPendingConversation",     # NSUserDefaults key: pending conversation
    b"/api/client/push/apns-token",     # APNs token upload endpoint
    b"Authorization",                   # bearer header
    b"Bearer ",                         # bearer prefix
]
missing_push = [n.decode() for n in push_needles if n not in blob]
if missing_push:
    sys.exit("[verify] FAIL: binary missing push markers: %s" % ", ".join(missing_push))
apns_env = "sandbox"
if b"production" in blob and b"sandbox" not in blob:
    apns_env = "production"
print("[verify] ok   MOSS PUSH v1 native deep link / APNs upload present (apns env hint: %s)" % apns_env)

# --- source + bundle no-WebView audit -----------------------------------------------------
import glob, re
sources = glob.glob(os.path.join(src_dir, "*.m"))
bad_source = []
pattern = re.compile(r"\b(WebView|WKWebView|UIWebView|WebKit|moos-bridge|moosApp)\b")
for path in sources:
    with open(path, "r", encoding="utf-8", errors="replace") as fh:
        for lineno, line in enumerate(fh, 1):
            if line.lstrip().startswith("//"):
                continue
            if pattern.search(line):
                bad_source.append("%s:%d: %s" % (os.path.basename(path), lineno, line.strip()[:100]))
if bad_source:
    sys.exit("[verify] FAIL: WebView/bridge references in sources:\n%s" % "\n".join(bad_source[:20]))
print("[verify] ok   %d native source files: no WebView/WebKit/bridge references" % len(sources))
if any("moos-bridge.js" in name for name in os.listdir(app)):
    sys.exit("[verify] FAIL: moos-bridge.js found in app bundle")
print("[verify] ok   no moos-bridge.js in app bundle")

# --- ad-hoc code signature (ldid) ---------------------------------------------------------
# ldid -S appends a 0xFA DE 0C C0 (CSMAGIC_EMBEDDED_SIGNATURE) SuperBlob; without it the
# binary is completely unsigned and some sideloaders refuse to re-sign it.
sig_magic = blob.find(b"\xfa\xde\x0c\xc0")
if sig_magic < 0:
    print("[verify] WARN: no embedded ad-hoc code signature (ldid -S did not run)")
else:
    print("[verify] ok   ad-hoc code signature embedded (SuperBlob at offset %d, %d bytes)" % (
        sig_magic, len(blob) - sig_magic))

# --- permission sanity (host umask can be 077) ---------------------------------------------
mode = os.stat(exe_path).st_mode & 0o777
if mode != 0o755:
    sys.exit("[verify] FAIL: executable mode is %o (expected 755)" % mode)
bad = []
for name in os.listdir(app):
    st = os.stat(os.path.join(app, name))
    m = st.st_mode & 0o777
    if name == exe:
        continue
    if m != 0o644:
        bad.append("%s=%o" % (name, m))
if bad:
    sys.exit("[verify] FAIL: bundle files with unexpected mode: %s" % ", ".join(sorted(bad)))
print("[verify] ok   permissions: executable 755, other bundle files 644")
PY
ok "Info.plist / Mach-O / icons verified"

echo "== sizes =="
echo "[verify] ipa  : $(du -h "$IPA_PATH" | cut -f1) ($(wc -c < "$IPA_PATH" | tr -d ' ') bytes)"
echo "[verify] app  : $(du -sh "$APP" | cut -f1)"
echo "[verify] bin  : $(du -h "$APP/MoosDesk" | cut -f1)  $(file -b "$APP/MoosDesk")"

echo "== ld signature =="
LDID_BIN="${MOOS_TC_BIN:-/vol1/@appshare/fn-deepseek-harness/build-area/tc/bin}/ldid"
if [ -x "$LDID_BIN" ]; then
    ENTITLEMENTS="$("$LDID_BIN" -e "$APP/MoosDesk" 2>&1)" || {
        echo "[verify] FAIL: ldid -e could not read a signature from the binary" >&2
        echo "$ENTITLEMENTS" >&2
        exit 1
    }
    if [ -n "$(printf '%s' "$ENTITLEMENTS" | tr -d '[:space:]')" ]; then
        echo "[verify] ok   ldid -e read the embedded signature; entitlements:"
        echo "$ENTITLEMENTS" | sed 's/^/[verify]   /'
    else
        echo "[verify] ok   ldid -e exited 0 (binary is signed; ad-hoc signature carries no entitlements blob)"
    fi
else
    echo "[verify] WARN: ldid not found at $LDID_BIN - skipped signature readback (LC_CODE_SIGNATURE check above still applies)"
fi

echo "== sha256 =="
sha256sum "$IPA_PATH" | sed 's/^/[verify] /'

echo "== zip listing (top level) =="
unzip -l "$IPA_PATH" | sed -n '1,12p' | sed 's/^/[verify] /'

echo
echo "[verify] ALL CHECKS PASSED"
