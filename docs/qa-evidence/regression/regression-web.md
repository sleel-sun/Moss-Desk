# 回归检查：服务端测试 / 下载页 / 产物一致性

执行人：qa-verifier；时间：2026-12-29 01:24–01:25（产物落地前基线；产物落地后 §4 再跑一遍）

## 1. 服务端契约测试（既有测试套件，独立复跑）
| 套件 | 命令 | 结果 | 日志 |
| --- | --- | --- | --- |
| push 契约（docs/PUSH_CONTRACT.md §6） | `node server/tests/push.test.mjs` | **52 通过 / 0 失败**（11086ms） | `server-test-push.log` |
| 多网站 API 验收 | `node server/tests/api.test.mjs` | **79 通过 / 0 失败**，全部通过 ✔ | `server-test-api.log` |

注：两者均使用临时端口 + 临时数据目录，不触碰线上服务与 `server/data`。

## 2. 产物一致性（`public/downloads` vs `dist/downloads` vs `/api/public/clients` vs HTTP 下载）
临时服务端 `http://127.0.0.1:4350`（`PORT=4350`，`MOSS_DATA_DIR=/tmp/qa-native-data`）。

| 项 | 值 |
| --- | --- |
| `public/downloads/moos-desk-android.apk` sha256 | `d1cf5ba6c9a63b44857022276117656adc3fee46a6ed72f9b27dad4d64e55a9e`（174,642 B） |
| `dist/downloads/moos-desk-android.apk` sha256 | 同上（一致） |
| `GET /api/public/clients` android size/sha256 | `174642` / `d1cf5ba6…`（一致） |
| `GET /downloads/moos-desk-android.apk` | 200，174,642 B，sha 一致 |
| `public/downloads/MoosDesk-iOS-unsigned.ipa` sha256 | `f2349d11101f6f254a9faf894246307edfc04a9ff202c5115ed9d0dfbc14b45f`（140,275 B） |
| `dist/downloads/MoosDesk-iOS-unsigned.ipa` sha256 | 同上（一致） |
| `GET /api/public/clients` ios size/sha256 | `140275` / `f2349d11…`（一致） |
| `GET /downloads/MoosDesk-iOS-unsigned.ipa` | 200，140,275 B，sha 一致 |
| `GET /` | 200（916 B，SPA index；`/download` 亦为 SPA 回退） |

原始响应：`public-clients-before.json`。以上为**旧 WebView 产物**的基线；新产物发布后需复核（见下）。

## 3. 新产物发布后的复核（待填）
- [ ] `public/downloads/*` == `dist/downloads/*`（sha256）
- [ ] `/api/public/clients` 返回新 size/sha256 且 `updatedAt` 更新
- [ ] `GET /downloads/*` 下载字节 sha == 本地文件
- [ ] 下载页文案无「WebView / 外壳承载」，为原生描述
- [ ] 线上 4310 是否已重启加载新 dist（由 lead 部署）
