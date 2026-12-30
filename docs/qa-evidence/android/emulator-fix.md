# Emulator boot-loop fix recipe (AVD `pcr532_avd`, emulator-5554)

Date: 2026-12-29 01:29–01:44 CST. Author: qa-verifier. Scope: evidence only — this file
documents a host/emulator state repair, **no app or server source was modified**.

## Symptom

The AVD `pcr532_avd` (aosp_atd x86_64, Android 14 / API 34) never reached
`sys.boot_completed=1`. It was not "merely slow under TCG": the guest was in a hard
boot loop, visible every ~5 s in `adb logcat`:

```
F linker  : CANNOT LINK EXECUTABLE "/system/bin/netd": library "libnetd_resolv.so" not found: needed by main executable
I init    : Service 'netd' (pid N) exited with status 1
I init    : Command 'restart zygote' action=onrestart (<Service 'netd' onrestart>:1)
I init    : Sending signal 9 to service 'zygote' (pid N) process group...
```

`netd` exits → init's `onrestart` action for netd runs `restart zygote` → zygote is
SIGKILLed every ~5 s → `system_server` never spawns → no `package` / `activity`
services → `adb install` / `pm` fail ("Can't find service: package").

## Root cause

`/apex/apex-info-list.xml` reported 30 of 32 APEX packages active, with these two
inactive and **still not mounted**:

- `com.android.resolv` (versionCode 342090000)
- `com.android.cellbroadcast` (versionCode 342090000)

Both are *compressed* APEX files (`/system/apex/com.android.resolv.capex`), whose
decompressed copies exist on the stale /data partition
(`/data/apex/decompressed/com.android.resolv@342090000.decompressed.apex`,
`.../com.android.cellbroadcast@342090000.decompressed.apex`, dated 2026-11-25).
Because `com.android.resolv` was not mounted at early boot:

1. `/apex/com.android.resolv/lib64/libnetd_resolv.so` did not exist;
2. `/linkerconfig/apex.libraries.config.txt` (generated at 01:17) had no entry for
   `com_android_resolv`, and `/linkerconfig/ld.config.txt` (`[system]` section) therefore
   did not list `/apex/com.android.resolv/${LIB}` in `namespace.default.search.paths`
   (it only had `/system/${LIB}` and `/system_ext/${LIB}`);
3. so every exec of `/system/bin/netd` failed at link time, and the loop closed.

`cmd apexservice activatePackage /system/apex/com.android.resolv.capex` is rejected with
`Cannot directly mount compressed APEX` — the compressed `.capex` must be activated
through its **decompressed** `.apex` artifact.

## Fix (applied online, no reboot)

```bash
ADB=/vol1/@appshare/fn-deepseek-harness/pcr532-build/android-build/sdk/platform-tools/adb
$ADB root                      # adbd restarts as root (uid=0); this sticks until reboot
$ADB wait-for-device

# 1. Confirm which APEX are inactive (expected: cellbroadcast + resolv)
$ADB shell 'grep -o "moduleName=\"com.android.resolv\"[^>]*isActive=\"[a-z]*\"" /apex/apex-info-list.xml'

# 2. Mount the decompressed APEX (no output = success). Both are needed; cellbroadcast
#    has the same problem and will bite later (cell broadcast service crash loop).
$ADB shell 'cmd apexservice activatePackage /data/apex/decompressed/com.android.resolv@342090000.decompressed.apex'
$ADB shell 'cmd apexservice activatePackage /data/apex/decompressed/com.android.cellbroadcast@342090000.decompressed.apex'

# 3. Verify mounts + the library that netd needs
$ADB shell 'ls -la /apex/com.android.resolv/lib64'   # must contain libnetd_resolv.so (2,517,992 B)

# 4. Patch the linker namespace so /system/bin/netd (and friends) can find the resolv libs.
#    NOTE: /tmp on the guest is read-only; use /data/local/tmp for scratch space.
$ADB shell 'cp /linkerconfig/ld.config.txt /data/local/tmp/ld.config.bak'
$ADB shell 'sed -i "0,/namespace.default.search.paths += \/system_ext\/\${LIB}/s|namespace.default.search.paths += /system_ext/\${LIB}|namespace.default.search.paths += /system_ext/\${LIB}\nnamespace.default.search.paths += /apex/com.android.resolv/\${LIB}|" /linkerconfig/ld.config.txt'

# 5. Verify the inserted line inside the [system] section
$ADB shell 'sed -n "26,36p" /linkerconfig/ld.config.txt'

# 6. Wait ~10 s: init retries netd anyway. Expected: netd stays up, zygote is no longer
#    killed, system_server appears.
$ADB shell 'ps -A | grep -E " netd$|zygote|system_server"'
$ADB logcat -d | grep -E "Netd started|SystemServer: Entered|CANNOT LINK" | tail
```

What worked (01:42:59): `netd : Netd started in 4856132us`; `Zygote : Forked child
process` → `SystemServer: Entered the Android system server!`; `init.svc.bootanim=stopped`.
`sys.boot_completed=1` followed over the next minutes (TCG; no KVM).

### Do NOT add `namespace.default.permitted.paths += /apex/com.android.resolv/${LIB}`

A first attempt inserted that line **before** the generated `namespace.default.permitted.paths = ...`
assignment. The linker treated it as an assignment and then warned on every process launch:

```
WARNING: linker: /linkerconfig/ld.config.txt:33: warning: appending to undefined property "namespace.default.permitted.paths" (treating as assignment)
WARNING: linker: /linkerconfig/ld.config.txt:34: warning: redefining property "namespace.default.permitted.paths" (overriding previous value)
```

The search-path line alone is sufficient for linking netd; the `permitted.paths` addition
was reverted (restored from `/data/local/tmp/ld.config.bak`, then only the search-path line
re-inserted). Resulting file has no linker warnings.

## Important: the fix is volatile

`/linkerconfig` is a tmpfs; `/apex` mounts come from apexd at boot. **A reboot or emulator
restart loses the patch and brings the netd → zygote loop back.** Until the final QA runs are
finished:

- do **not** `adb reboot`, `kill`/restart the emulator process, or recreate the AVD;
- do not delete `/data/local/tmp/ld.config.bak` or
  `/data/apex/decompressed/com.android.{resolv,cellbroadcast}@342090000.decompressed.apex`.

If a restart becomes unavoidable, the durable options are:
(a) boot once more and immediately re-run steps 2 and 4 after `adbd` is up (the loop starts
before that, but the patch takes effect as soon as step 4 lands), or
(b) wipe the data partition (`-wipe-data`, or delete
`avd/pcr532_avd.avd/userdata-qemu.img*` and `.../userdata-qemu.img.qcow2`) so apexd
decompresses + activates all capex on a fresh first boot (worked at AVD creation on
2026-11-25 00:23–00:29); this costs a full cold boot under TCG.

## Other state notes

- `adb root` was used; adbd on emulator-5554 is currently running as root. This does not
  affect `adb install` / `pm` behaviour.
- Emulator launch flags used by qa-verifier (TCG, no KVM):
  `emulator -avd pcr532_avd -no-window -no-audio -no-boot-anim -gpu swiftshader_indirect -no-snapshot-save -accel off -memory 3072 -cores 4`
  (log: `/tmp/qa-emu/emulator.log`).
- `hardware-qemu.ini` points at `userdata-qemu.img` (persisted from 2026-11-25), while
  `config.ini` has `disk.dataPartition.path=<temp>`; the persisted image is what the
  emulator actually uses, and its stale APEX state is what triggered the loop.

## Network: after boot there is NO working network until Wi-Fi is connected

Right after `sys.boot_completed=1` the guest had **no IPv4 connectivity and no default network**:

```
$ adb shell 'ip -o addr'                  # only lo + dummy0 (+ link-local ipv6); eth0/wlan0 had no address
$ adb shell 'dumpsys connectivity | grep "Active default network"'   # Active default network: none
$ adb shell '... | toybox nc 10.0.2.2 4350'                          # nc: connect: Network is unreachable
```

`wlan0` existed but was `NO-CARRIER / DISCONNECTED`; `eth0` (slirp 52:54:00:12:34:56) was DOWN, there is **no `ethernet` service** in the ATD image (`dumpsys ethernet` → `Can't find service: ethernet`), and the image has no DHCP client for eth0. Bringing eth0 up manually plus hand-adding `10.0.2.15/24` and a `default via 10.0.2.2` route in table `local_network` did make raw shell sockets work, but `ConnectivityManager` still reported no default network — apps that check connectivity would still see "offline". Correct fix: connect the emulator's virtual Wi-Fi AP:

```bash
$ADB shell 'cmd wifi start-scan'            # ~6 s
$ADB shell 'cmd wifi list-scan-results'     # shows SSID AndroidWifi (BSSID 02:15:b2:00:00:01)
$ADB shell 'cmd wifi connect-network AndroidWifi open'
$ADB shell 'cmd wifi status'                # -> Wifi is connected to "AndroidWifi", IP /10.0.2.16
$ADB shell 'dumpsys connectivity | grep "Active default network"'   # -> 101  (WIFI)
```

After that: `ping 10.0.2.2` OK (37 ms), and from the guest shell
`(printf 'GET /api/public/clients HTTP/1.0\r\nHost: 10.0.2.2\r\n\r\n'; sleep 1) | toybox nc 10.0.2.2 4350`
returned `HTTP/1.1 200 OK` with the JSON body. **`10.0.2.2:<host port>` is the host loopback**; with the app's
server address set to `http://10.0.2.2:4350` (or `:4340`, android-native's instance) the guest reaches the
host temp servers. The temporary manual eth0 address/routes were removed again; eth0 is DOWN and unused.

Volatility: the Wi-Fi connection is runtime state (not tmpfs), so it survives an `adb` reconnect but not a
reboot — and a reboot is already discouraged (see above). If `cmd wifi status` says not connected, re-run
`cmd wifi connect-network AndroidWifi open`.
