#!/usr/bin/env node
// server/tests/api.test.mjs
//
// 契约 §2.5 约定的验收测试文件名（`server/tests/api.test.mjs`）。
// 实际的多网站 + 多租户验收套件写在 `server/tests/multisite.test.mjs`
// （包含健康检查、注册/登录/me、bootstrap 形状、网站 CRUD + key 冲突 + 删除限制、
//   公共站点/组件 config 覆盖合并、访客会话/消息/SSE、CORS/域名白名单 403、
//   /embed.js、租户隔离、旧 /api/widget 兼容、多工作区切换与登出）。
//
// 直接运行：node server/tests/api.test.mjs
// （本文件只是别名入口，避免两处维护同一套断言。）
import './multisite.test.mjs';
