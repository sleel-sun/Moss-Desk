#!/usr/bin/env bash
# QA independent IPA audit (qa-verifier). Read-only w.r.t. the repo; extracts to a temp dir.
# Usage: bash docs/qa-evidence/ios/audit_ipa.sh [path/to.ipa]
set -uo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$HERE/../../.." && pwd)"
IPA="${1:-$ROOT/public/downloads/MoosDesk-iOS-unsigned.ipa}"
LDID="${MOOS_TC_BIN:-/vol1/@appshare/fn-deepseek-harness/build-area/tc/bin}/ldid"
WORK="$(mktemp -d /tmp/qa-ios-audit.XXXXXX)"

fail=0
ok()   { printf 'ok    %s\n' "$*"; }
bad()  { printf 'FAIL  %s\n' "$*"; fail=$((fail+1)); }
note() { printf 'note  %s\n' "$*"; }

echo "== IPA: $IPA =="
[ -f "$IPA" ] || { bad "IPA not found"; exit 1; }
ls -l "$IPA"
sha256sum "$IPA"
note "mtime: $(stat -c %y "$IPA")"
echo

echo "== zip integrity / listing =="
unzip -tq "$IPA" || bad "zip integrity"
unzip -l "$IPA" | awk 'NR>3 {print}' | sed -n '1,60p'
echo
echo "-- non-standard file types in IPA --"
unzip -Z1 "$IPA" | grep -Ei '\.(js|mjs|html?|css|map|ts|tsx)$' | head -20 || true
notes="$(unzip -Z1 "$IPA" | grep -Ei '\.(js|mjs|html?|css|map|ts|tsx)$' | wc -l)"
if [ "$notes" -gt 0 ]; then bad "IPA contains web assets: $notes file(s)"; else ok "no .js/.html/.css web assets in IPA"; fi
echo

unzip -q "$IPA" -d "$WORK" || { bad "unzip failed"; exit 1; }
APP="$WORK/Payload/MoosDesk.app"
[ -d "$APP" ] || { bad "Payload/MoosDesk.app missing"; exit 1; }
EXE="$APP/MoosDesk"
[ -f "$EXE" ] || { bad "executable Payload/MoosDesk.app/MoosDesk missing"; exit 1; }
echo "== bundle contents =="
ls -l "$APP"
echo

echo "== Info.plist =="
python3 - "$APP" <<'PY'
import plistlib, sys, os
app = sys.argv[1]
info = plistlib.load(open(os.path.join(app, "Info.plist"), "rb"))
for k in ("CFBundleIdentifier","CFBundleName","CFBundleDisplayName","CFBundleShortVersionString","CFBundleVersion","MinimumOSVersion","CFBundleSupportedPlatforms","UIRequiredDeviceCapabilities","UIDeviceFamily"):
    print("  %-32s %r" % (k, info.get(k)))
print("  %-32s %r" % ("NSAppTransportSecurity", info.get("NSAppTransportSecurity")))
for k in sorted(info):
    if k.startswith("NS") and k.endswith("UsageDescription"):
        print("  %-32s %r" % (k, info.get(k)))
print("  %-32s %r" % ("LSApplicationQueriesSchemes", info.get("LSApplicationQueriesSchemes")))
print("  %-32s %r" % ("UIBackgroundModes", info.get("UIBackgroundModes")))
print("  %-32s %r" % ("CFBundleIcons bases", list(info.get("CFBundleIcons",{}).get("CFBundlePrimaryIcon",{}).get("CFBundleIconFiles",[]))))
# QA assertions
errs = []
if info.get("CFBundleIdentifier") != "com.moosdesk.cs": errs.append("bundle id != com.moosdesk.cs")
if info.get("CFBundleDisplayName") != "客服工作台": errs.append("display name != 客服工作台")
if info.get("MinimumOSVersion") != "15.0": errs.append("MinimumOSVersion != 15.0")
if info.get("NSAppTransportSecurity",{}).get("NSAllowsArbitraryLoads") is not True: errs.append("ATS arbitrary loads not enabled")
for k in ("NSPhotoLibraryUsageDescription","NSCameraUsageDescription"):
    if not info.get(k): errs.append("missing %s" % k)
if errs:
    for e in errs: print("FAIL  plist: "+e)
    sys.exit(3)
print("ok    Info.plist QA assertions passed")
PY
[ $? -eq 0 ] || fail=$((fail+1))
echo

echo "== Mach-O =="
python3 - "$EXE" <<'PY'
import struct, sys, os
p = sys.argv[1]
d = open(p, "rb").read()
print("  size = %d bytes" % len(d))
magic = struct.unpack_from("<I", d, 0)[0]
assert magic == 0xFEEDFACF, hex(magic)
cputype, cpusubtype, ft, ncmds, sizeofcmds, flags = struct.unpack_from("<IIIIII", d, 4)
print("  cputype=0x%X filetype=%d ncmds=%d" % (cputype, ft, ncmds))
off = 32
dylibs = []
minos = None
rpaths = []
for _ in range(ncmds):
    cmd, sz = struct.unpack_from("<II", d, off)
    if cmd == 0x0C or cmd == 0x8000001F:  # LC_LOAD_DYLIB / LC_LOAD_WEAK_DYLIB
        so = struct.unpack_from("<I", d, off + 8)[0]
        end = d.find(b"\x00", off + so)
        dylibs.append(("weak " if cmd == 0x8000001F else "") + d[off+so:end].decode())
    elif cmd == 0x32:
        pl, mv, sv, n = struct.unpack_from("<IIII", d, off + 8)
        minos = "%d.%d" % (mv >> 16, (mv >> 8) & 0xFF)
    elif cmd == 0x8000001C:
        so = struct.unpack_from("<I", d, off + 8)[0]
        end = d.find(b"\x00", off + so)
        rpaths.append(d[off+so:end].decode())
    off += sz
print("  minos=%s" % minos)
print("  LC_LOAD_DYLIB / weak (%d):" % len(dylibs))
for x in dylibs: print("    -", x)
print("  LC_RPATH:", rpaths)
bad = [x for x in dylibs if "WebKit" in x or "WebCore" in x or "JavaScriptCore" in x]
if bad:
    print("FAIL  WebKit-related dylib linked:", bad)
    sys.exit(3)
print("ok    no WebKit/WebCore/JavaScriptCore dylib linked")
sys.exit(0)
PY
[ $? -eq 0 ] || fail=$((fail+1))
echo

echo "== strings audit (binary) =="
STR="$(strings -a "$EXE" 2>/dev/null)"
echo "$STR" > "$WORK/binary-strings.txt"
echo "-- forbidden WebView/WebKit markers (case-insensitive) --"
echo "$STR" | grep -Eic 'WKWebView|UIWebView|WebKit|WebCore|javascript|evaluateJavaScript|addScriptMessageHandler|messageHandlers|window\.MossNative|moos-bridge|__MOOS_DESK_NATIVE__|moosApp\.|MossBridge|loadHTMLString|loadRequest' || true
echo "$STR" | grep -Ein 'WKWebView|UIWebView|WebKit|WebCore|evaluateJavaScript|addScriptMessageHandler|messageHandlers|window\.MossNative|moos-bridge|__MOOS_DESK_NATIVE__|moosApp\.|MossBridge|loadHTMLString' | head -20
hits="$(echo "$STR" | grep -Eic 'WKWebView|UIWebView|WebKit|WebCore|evaluateJavaScript|addScriptMessageHandler|messageHandlers|window\.MossNative|moos-bridge|__MOOS_DESK_NATIVE__|moosApp\.|MossBridge|loadHTMLString')"
if [ "$hits" -gt 0 ]; then bad "binary contains WebView/bridge markers: $hits line(s)"; else ok "binary strings: no WebView/WebKit/bridge markers"; fi
echo "-- expected native/api markers --"
for n in 'moss_session' '/api/auth/login' '/api/bootstrap' '/api/conversations' '/api/events' '/api/client/push' 'apns-token' 'http' 'moss.rust'; do
  c="$(echo "$STR" | grep -Fc -- "$n" || true)"
  printf '  %-28s %s\n' "$n" "$c"
done
echo

echo "== ldid signature =="
if [ -x "$LDID" ]; then
  if "$LDID" -e "$EXE" >/dev/null 2>&1; then ok "ldid -e readable: ad-hoc/embedded signature present"; else bad "ldid -e failed: no embedded signature"; fi
else
  note "ldid not found at $LDID"
fi
echo

echo "== file =="
file "$EXE"
echo
echo "== summary: failures=$fail =="
echo "workdir: $WORK"
exit $([ "$fail" -eq 0 ] && echo 0 || echo 1)
