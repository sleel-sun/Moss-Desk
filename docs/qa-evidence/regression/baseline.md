# Baseline artifacts (pre-native-rebuild) — recorded 2026-12-29 01:16–01:20 (+08:00)

| Artifact | Size | sha256 | mtime | WebView evidence |
| --- | --- | --- | --- | --- |
| public/downloads/moos-desk-android.apk | 174,642 | d1cf5ba6c9a63b44857022276117656adc3fee46a6ed72f9b27dad4d64e55a9e | 00:26:17 | `unzip -p ... classes.dex | strings | grep -ci webview` = 9 → OLD WebView shell, NOT acceptable |
| public/downloads/MoosDesk-iOS-unsigned.ipa (01:16 rebuild) | 140,275 | f2349d11101f6f254a9faf894246307edfc04a9ff202c5115ed9d0dfbc14b45f | 01:16:59 | `strings Payload/MoosDesk.app/MoosDesk | grep -ci 'WebKit\|WKWebView\|UIWebView'` = 34 → OLD WebView shell, NOT acceptable |
| public/downloads/MoosDesk-iOS-unsigned.ipa (original, before 01:16) | 140,275 | 6d5c04807cfec997c876f4e77b22fb896dc689afc10f9aa62cb3be60fda1f455 | 00:25:20 | contract §8 baseline |

Notes:
- `source clients/android/app/src/main/java/com/moosdesk/cs/` at 01:19 still contained the old WebView files (MainActivity/WebBridge/ShellRoot/ShellScript/ErrorPage/DownloadHelper). `clients/ios/src/` still had WebViewController.m + SettingsViewController.m.
- IPA was rebuilt at 01:16:59 from the OLD WebView source (same size 140275, different sha because zip timestamps) — so mtime alone is not proof of the native rebuild; content audit is required.
- Server `/api/public/clients` reads `dist/downloads/*` (server/index.js:37,1126), NOT `public/downloads/*`. `vite build` copies `public/` → `dist/`. After new artifacts are published to `public/downloads/`, `dist/downloads/` must be refreshed (npm run build or copy) or download page + API will keep reporting old size/sha.
- Baseline `/api/public/clients` on temp server (port 4350, data /tmp/qa-native-data) reported APK size 174642 sha d1cf5ba6…, IPA size 140275 sha 6d5c0480… (dist copy pre-01:16).
