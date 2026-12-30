#!/usr/bin/env bash
# QA Android UI helper (qa-verifier). Usage:
#   qa.sh dump            -> print visible text nodes with bounds + content-desc
#   qa.sh tap "<text>"    -> tap center of first node whose text/content-desc contains <text>
#   qa.sh tapid "<resid>" -> tap center of node with resource-id contains <resid>
#   qa.sh tapxy x y
#   qa.sh type "<ascii>"  -> focus assumed; input text (spaces as %s)
#   qa.sh key <keycode>
#   qa.sh shot <name>     -> screenshots/<name>.png
#   qa.sh xml <name>      -> xml/<name>.xml
#   qa.sh swipe up|down|left|right
#   qa.sh back
set -uo pipefail
ADB="${ADB:-/vol1/@appshare/fn-deepseek-harness/pcr532-build/android-build/sdk/platform-tools/adb}"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SHOT_DIR="$HERE/screenshots"; XML_DIR="$HERE/xml"
mkdir -p "$SHOT_DIR" "$XML_DIR"
CMD="${1:-}"; shift || true
dump_xml() {
  "$ADB" shell uiautomator dump /sdcard/qa_ui.xml >/dev/null 2>&1
  "$ADB" exec-out cat /sdcard/qa_ui.xml
}
bounds_center() { # input "x1,y1][x2,y2"
  local b="$1"; local a="${b#\[}"; a="${a%\]}"; local x1="${a%%,*}"; local rest="${a#*,}"; local y1="${rest%%\]*}"; local r2="${b#*\]\[}"; local x2="${r2%%,*}"; local y2="${r2#*,}"; echo "$(( (x1+x2)/2 )) $(( (y1+y2)/2 ))"
}
case "$CMD" in
  dump)
    dump_xml > /tmp/qa_ui.xml
    python3 - "$HERE/../.." <<'PY'
import re,sys
x=open('/tmp/qa_ui.xml',encoding='utf-8',errors='replace').read()
for m in re.finditer(r'<node\b[^>]*>', x):
    s=m.group(0)
    def g(k):
        mm=re.search(k+r'="([^"]*)"', s)
        return mm.group(1) if mm else ''
    t=g('text'); d=g('content-desc'); rid=g('resource-id'); b=g('bounds'); cls=g('class'); clk=g('clickable'); en=g('enabled'); fcs=g('focused')
    if t or d or rid:
        print('%s | %s | text=%r desc=%r rid=%s | click=%s enabled=%s focus=%s' % (b, cls.split('.')[-1], t, d, rid, clk, en, fcs))
PY
    ;;
  tap)
    dump_xml > /tmp/qa_ui.xml
    read -r X Y < <(python3 - "$1" <<'PY'
import re,sys
needle=sys.argv[1]
x=open('/tmp/qa_ui.xml',encoding='utf-8',errors='replace').read()
for m in re.finditer(r'<node\b[^>]*>', x):
    s=m.group(0)
    def g(k):
        mm=re.search(k+r'="([^"]*)"', s)
        return mm.group(1) if mm else ''
    t=g('text'); d=g('content-desc'); b=g('bounds')
    if needle in t or needle in d:
        mm=re.match(r'\[(\d+),(\d+)\]\[(\d+),(\d+)\]', b)
        x1,y1,x2,y2=map(int,mm.groups())
        print((x1+x2)//2,(y1+y2)//2); break
else:
    print("0 0")
PY
)
    if [ "$X" = "0" ] && [ "$Y" = "0" ]; then echo "NOT FOUND: $1"; exit 2; fi
    echo "tap $1 -> $X $Y"; "$ADB" shell input tap "$X" "$Y"
    ;;
  tapid)
    dump_xml > /tmp/qa_ui.xml
    read -r X Y < <(python3 - "$1" <<'PY'
import re,sys
needle=sys.argv[1]
x=open('/tmp/qa_ui.xml',encoding='utf-8',errors='replace').read()
for m in re.finditer(r'<node\b[^>]*>', x):
    s=m.group(0)
    def g(k):
        mm=re.search(k+r'="([^"]*)"', s)
        return mm.group(1) if mm else ''
    rid=g('resource-id'); b=g('bounds')
    if needle in rid:
        mm=re.match(r'\[(\d+),(\d+)\]\[(\d+),(\d+)\]', b)
        x1,y1,x2,y2=map(int,mm.groups())
        print((x1+x2)//2,(y1+y2)//2); break
else:
    print("0 0")
PY
)
    if [ "$X" = "0" ] && [ "$Y" = "0" ]; then echo "NOT FOUND rid: $1"; exit 2; fi
    echo "tap rid $1 -> $X $Y"; "$ADB" shell input tap "$X" "$Y"
    ;;
  tapxy) "$ADB" shell input tap "$1" "$2" ;;
  type) "$ADB" shell input text "$(printf '%s' "$1" | sed 's/ /%s/g')" ;;
  key) "$ADB" shell input keyevent "$1" ;;
  back) "$ADB" shell input keyevent 4 ;;
  shot)
    "$ADB" exec-out screencap -p > "$SHOT_DIR/$1.png"
    ls -l "$SHOT_DIR/$1.png" | awk '{print "shot", $9, $5"B"}'
    ;;
  xml) dump_xml > "$XML_DIR/$1.xml"; echo "xml $XML_DIR/$1.xml $(wc -c < "$XML_DIR/$1.xml")B" ;;
  swipe)
    case "${1:-up}" in
      up) "$ADB" shell input swipe 540 1800 540 600 300 ;;
      down) "$ADB" shell input swipe 540 600 540 1800 300 ;;
      left) "$ADB" shell input swipe 900 1000 200 1000 250 ;;
      right) "$ADB" shell input swipe 200 1000 900 1000 250 ;;
    esac ;;
  *) echo "unknown cmd $CMD"; exit 1 ;;
esac
