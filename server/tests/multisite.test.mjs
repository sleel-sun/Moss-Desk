#!/usr/bin/env node
// server/tests/multisite.test.mjs
// 多网站（MULTISITE_CONTRACT v2）+ 多租户（UPGRADE_CONTRACT v1）契约验收测试。
//
// 运行：node server/tests/multisite.test.mjs
// 约束：
//   - 不访问外网；不占用 / 不重启 4310；不使用 server/data 下任何现有文件。
//   - 用临时目录作为 MOSS_DATA_DIR / MOSS_DB_PATH / MOSS_UPLOAD_DIR / MOSS_SECRET_KEY_FILE，
//     随机空闲端口 spawn `node server/index.js`，结束后销毁子进程并清理临时目录。
//   - 断言失败只记录并继续（最后一个检查结束后以非零码退出），便于一次看清全部缺口。
//
// 环境变量（可选）：
//   MOSS_TEST_PORT=xxxx  指定端口（默认随机空闲端口）
//   MOSS_TEST_VERBOSE=1  打印服务端 stdout/stderr

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import net from 'node:net';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..', '..');
const SERVER_ENTRY = path.resolve(__dirname, '..', 'index.js');
const DIST_INDEX = path.join(ROOT, 'dist', 'index.html');
const VERBOSE = process.env.MOSS_TEST_VERBOSE === '1';
const SEED_VERSION = '2026-12-29.2';
const DEMO_TENANT_ID = 't_wildway';
const DEMO_EMAIL = 'lin@wildway.coffee';
const DEMO_PASSWORD = 'wildway123';

const C = {
  green: (s) => `\x1b[32m${s}\x1b[0m`,
  red: (s) => `\x1b[31m${s}\x1b[0m`,
  yellow: (s) => `\x1b[33m${s}\x1b[0m`,
  dim: (s) => `\x1b[2m${s}\x1b[0m`,
  bold: (s) => `\x1b[1m${s}\x1b[0m`,
};
const useColor = process.stdout.isTTY;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const results = [];
let failures = 0;
let passes = 0;
let currentSection = '';

function section(title) {
  currentSection = title;
  console.log(`\n${useColor ? C.bold : (s) => s}── ${title} ──${useColor ? '\x1b[0m' : ''}`);
}

async function check(name, fn) {
  try {
    await fn();
    passes += 1;
    results.push({ ok: true, section: currentSection, name });
    console.log(`  ${useColor ? C.green('PASS') : 'PASS'}  ${name}`);
  } catch (err) {
    failures += 1;
    results.push({ ok: false, section: currentSection, name, error: err });
    console.log(`  ${useColor ? C.red('FAIL') : 'FAIL'}  ${name}`);
    const lines = String(err?.stack || err?.message || err).split('\n').slice(0, 5);
    for (const line of lines) console.log(`        ${useColor ? C.dim(line) : line}`);
  }
}

function must(value, message) {
  if (!value) throw new Error(message);
  return value;
}

// ---------------------------------------------------------------------------
// 临时环境 & 服务进程
// ---------------------------------------------------------------------------

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

const TMP = await fsp.mkdtemp(path.join(os.tmpdir(), 'moss-multisite-'));
const PORT = Number(process.env.MOSS_TEST_PORT) || await freePort();
const BASE = `http://127.0.0.1:${PORT}`;

let serverProc = null;
let serverLog = '';
let stopping = false;

function rememberLog(chunk) {
  serverLog += chunk.toString();
  if (serverLog.length > 64 * 1024) serverLog = serverLog.slice(-48 * 1024);
}
function serverDump() {
  return serverLog.slice(-2500) || '（服务端无输出）';
}

function bootServer() {
  const env = {
    ...process.env,
    PORT: String(PORT),
    HOST: '127.0.0.1',
    MOSS_DATA_DIR: TMP,
    MOSS_DB_PATH: path.join(TMP, 'moss.db'),
    MOSS_UPLOAD_DIR: path.join(TMP, 'uploads'),
    MOSS_SECRET_KEY_FILE: path.join(TMP, 'secret.key'),
    // 清掉可能从父进程透传、导致测试访问外网或写真实数据的变量
    STRIPE_SECRET_KEY: '',
    STRIPE_WEBHOOK_SECRET: '',
    AI_API_KEY: '',
    SMTP_URL: '',
    NODE_ENV: 'test',
  };
  serverProc = spawn(process.execPath, [SERVER_ENTRY], {
    cwd: ROOT,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  serverProc.stdout.on('data', (d) => { if (VERBOSE) process.stdout.write(`[srv] ${d}`); rememberLog(d); });
  serverProc.stderr.on('data', (d) => { if (VERBOSE) process.stderr.write(`[srv!] ${d}`); rememberLog(d); });
  serverProc.on('error', (err) => { rememberLog(`spawn error: ${err.message}\n`); });
}

async function waitForHealth(timeoutMs = 25000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (serverProc && serverProc.exitCode !== null) {
      throw new Error(`服务进程提前退出（code ${serverProc.exitCode}）：\n${serverDump()}`);
    }
    try {
      const res = await fetch(`${BASE}/api/health`);
      if (res.ok) {
        const body = await res.json().catch(() => null);
        if (body && body.status === 'ok') return body;
      }
    } catch { /* 还没就绪 */ }
    await sleep(120);
  }
  throw new Error(`等待服务启动超时（${BASE}）：\n${serverDump()}`);
}

async function stopServer() {
  if (stopping) return;
  stopping = true;
  if (serverProc && serverProc.exitCode === null) {
    const exited = once(serverProc, 'exit');
    serverProc.kill('SIGTERM');
    await Promise.race([exited, sleep(4000)]);
    if (serverProc.exitCode === null) {
      serverProc.kill('SIGKILL');
      await Promise.race([once(serverProc, 'exit'), sleep(2000)]);
    }
  }
}

// ---------------------------------------------------------------------------
// HTTP 客户端（自带 cookie 罐）
// ---------------------------------------------------------------------------

class Client {
  constructor(base, label = 'client') {
    this.base = base;
    this.label = label;
    this.cookie = '';
  }

  async fetch(method, pathname, opts = {}) {
    const { body, headers = {}, cookie, origin, referer } = opts;
    const h = { ...headers };
    if (origin !== undefined) h.origin = origin;
    if (referer !== undefined) h.referer = referer;
    const useCookie = cookie !== undefined ? cookie : this.cookie;
    if (useCookie) h.cookie = useCookie;
    let payload;
    if (body !== undefined && body !== null) {
      if (body instanceof FormData || body instanceof Uint8Array || typeof body === 'string') {
        payload = body;
      } else {
        h['content-type'] = 'application/json';
        payload = JSON.stringify(body);
      }
    }
    const res = await fetch(this.base + pathname, { method, headers: h, body: payload, redirect: 'manual' });
    if (cookie === undefined) {
      const setCookies = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
      for (const line of setCookies) {
        const m = /^moss_session=([^;]*)/.exec(line);
        if (!m) continue;
        this.cookie = (!m[1] || /max-age=0/i.test(line)) ? '' : `moss_session=${m[1]}`;
      }
    }
    return res;
  }

  async json(method, pathname, opts = {}) {
    const { expect, ...rest } = opts;
    const res = await this.fetch(method, pathname, rest);
    if (expect !== undefined) {
      const ok = Array.isArray(expect) ? expect.includes(res.status) : res.status === expect;
      if (!ok) {
        const text = await res.text().catch(() => '');
        throw new Error(`${method} ${pathname} 期望 HTTP ${Array.isArray(expect) ? expect.join('/') : expect}，实际 ${res.status}：${text.slice(0, 400)}`);
      }
    }
    const text = await res.text();
    let data = null;
    if (text) {
      try { data = JSON.parse(text); } catch {
        throw new Error(`${method} ${pathname} 响应不是 JSON（HTTP ${res.status}）：${text.slice(0, 240)}`);
      }
    }
    return { res, data, status: res.status };
  }

  get(pathname, opts = {}) { return this.json('GET', pathname, opts); }
  post(pathname, body, opts = {}) { return this.json('POST', pathname, { body, ...opts }); }
  patch(pathname, body, opts = {}) { return this.json('PATCH', pathname, { body, ...opts }); }
  del(pathname, opts = {}) { return this.json('DELETE', pathname, opts); }
}

// ---------------------------------------------------------------------------
// SSE 读取
// ---------------------------------------------------------------------------

async function openSse(pathname, opts = {}) {
  const { cookie = '', origin, referer } = opts;
  const h = { accept: 'text/event-stream' };
  if (cookie) h.cookie = cookie;
  if (origin !== undefined) h.origin = origin;
  if (referer !== undefined) h.referer = referer;
  const controller = new AbortController();
  const res = await fetch(BASE + pathname, { headers: h, signal: controller.signal });
  const events = [];
  if (res.ok && res.body) {
    (async () => {
      const decoder = new TextDecoder();
      let buf = '';
      try {
        for await (const chunk of res.body) {
          buf += decoder.decode(chunk, { stream: true });
          let idx;
          while ((idx = buf.indexOf('\n\n')) >= 0) {
            const block = buf.slice(0, idx);
            buf = buf.slice(idx + 2);
            let event = 'message';
            const dataLines = [];
            for (const line of block.split('\n')) {
              if (line.startsWith('event:')) event = line.slice(6).trim();
              else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
            }
            if (!dataLines.length) continue; // 心跳 / `: connected`
            let data = null;
            const raw = dataLines.join('\n');
            try { data = JSON.parse(raw); } catch { data = raw; }
            events.push({ event, data });
          }
        }
      } catch { /* aborted or socket closed */ }
    })();
  }
  return {
    res,
    events,
    close: () => { try { controller.abort(); } catch { /* ignore */ } },
  };
}

async function waitSse(events, predicate, label, timeoutMs = 6000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const hit = events.find(predicate);
    if (hit) return hit;
    await sleep(40);
  }
  const seen = events.map((e) => e.event).join(', ') || '无';
  throw new Error(`等待 SSE 事件超时：${label}（已收到事件：${seen}）`);
}

// ---------------------------------------------------------------------------
// 小工具
// ---------------------------------------------------------------------------

function metaOf(message) {
  const m = message?.meta;
  if (!m) return {};
  if (typeof m === 'string') {
    try { return JSON.parse(m); } catch { return {}; }
  }
  return m;
}
function hasCorsStar(res) {
  return res.headers.get('access-control-allow-origin') === '*';
}
function assertCors(res, label) {
  assert.equal(res.headers.get('access-control-allow-origin'), '*', `${label} 缺少 Access-Control-Allow-Origin: *`);
  const allowHeaders = String(res.headers.get('access-control-allow-headers') || '').toLowerCase();
  assert.ok(allowHeaders.includes('content-type'), `${label} 缺少 Access-Control-Allow-Headers: Content-Type（实际 ${allowHeaders || '空'}）`);
  const allowMethods = String(res.headers.get('access-control-allow-methods') || '').toUpperCase();
  for (const m of ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS']) {
    assert.ok(allowMethods.includes(m), `${label} 缺少 Access-Control-Allow-Methods: ${m}（实际 ${allowMethods || '空'}）`);
  }
}
function addCorsHeaders(run) {
  return {
    'access-control-allow-origin': '*',
    'access-control-allow-headers': 'Content-Type',
    'access-control-allow-methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
    'access-control-request-method': 'GET',
    'access-control-request-headers': 'content-type',
    'content-type': 'application/json',
    ...run,
  };
}

const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);
function pngForm(filename = 'pixel.png') {
  const fd = new FormData();
  fd.append('file', new File([TINY_PNG], filename, { type: 'image/png' }));
  return fd;
}

const state = {};

// ---------------------------------------------------------------------------
// 主流程
// ---------------------------------------------------------------------------

async function main() {
  console.log(`临时目录：${TMP}`);
  console.log(`服务地址：${BASE}（随机端口，不触碰 4310）`);
  bootServer();
  const health = await waitForHealth();
  console.log(`服务已就绪：seed=${health.seed}`);

  const A = new Client(BASE, 'A'); // 演示租户 wildway
  const B = new Client(BASE, 'B'); // 新注册租户 tenant-b
  const ANON = new Client(BASE, 'anon');

  // =========================================================================
  section('1. 健康检查与基础鉴权');
  // =========================================================================

  await check('GET /api/health 返回 { status: ok, time, seed: 2026-12-29.2 }', async () => {
    const { res, data } = await A.get('/api/health', { expect: 200 });
    assert.equal(data.status, 'ok');
    assert.equal(data.seed, SEED_VERSION);
    assert.ok(!Number.isNaN(Date.parse(data.time)), `time 不是合法时间：${data.time}`);
    assert.ok(res.headers.get('content-type')?.includes('application/json'));
  });

  await check('未登录 GET /api/bootstrap 返回 401 + { error }', async () => {
    const { res, data } = await ANON.get('/api/bootstrap', { expect: 401 });
    assert.ok(typeof data?.error === 'string' && data.error.length > 0, '应返回中文 error');
    assert.ok(res.headers.get('content-type')?.includes('application/json'));
  });

  await check('未登录 GET /api/websites 返回 401', async () => {
    const { data } = await ANON.get('/api/websites', { expect: 401 });
    assert.ok(typeof data?.error === 'string' && data.error.length > 0);
  });

  await check('未登录 POST /api/websites 返回 401', async () => {
    const { data } = await ANON.post('/api/websites', { name: '未授权站点' }, { expect: 401 });
    assert.ok(typeof data?.error === 'string' && data.error.length > 0);
  });

  // =========================================================================
  section('2. 认证：登录 / me / bootstrap / 注册新租户');
  // =========================================================================

  await check('错误密码登录返回 401 + 邮箱或密码不正确', async () => {
    const { data } = await ANON.post('/api/auth/login', { email: DEMO_EMAIL, password: 'wrong-password-123' }, { expect: 401 });
    assert.equal(data.error, '邮箱或密码不正确');
  });

  await check('演示账号登录成功：200 + HttpOnly cookie + { user, tenant, member, tenants }', async () => {
    const res = await A.fetch('POST', '/api/auth/login', { body: { email: DEMO_EMAIL, password: DEMO_PASSWORD } });
    assert.equal(res.status, 200, `登录失败：HTTP ${res.status}`);
    const setCookies = res.headers.getSetCookie();
    const sessionLine = setCookies.find((c) => c.startsWith('moss_session='));
    assert.ok(sessionLine, '登录应设置 moss_session cookie');
    assert.match(sessionLine, /HttpOnly/i, '会话 cookie 必须是 HttpOnly');
    assert.ok(A.cookie.startsWith('moss_session='), '客户端应保存会话 cookie');
    const data = await res.json();
    assert.equal(data.user?.email, DEMO_EMAIL);
    assert.equal(data.tenant?.slug, 'wildway');
    assert.equal(data.tenant?.id, DEMO_TENANT_ID);
    assert.ok(data.member && typeof data.member.id === 'string' && data.member.name);
    assert.ok(Array.isArray(data.tenants) && data.tenants.some((t) => t.slug === 'wildway'));
  });

  await check('GET /api/auth/me 返回当前用户与租户', async () => {
    const { data } = await A.get('/api/auth/me', { expect: 200 });
    assert.equal(data.user?.email, DEMO_EMAIL);
    assert.equal(data.tenant?.slug, 'wildway');
    assert.ok(Array.isArray(data.tenants));
    assert.ok(data.member && data.member.id);
  });

  await check('GET /api/bootstrap 形状：auth / currentUser / websites / 旧字段齐全', async () => {
    const { data } = await A.get('/api/bootstrap', { expect: 200 });
    for (const key of ['auth', 'currentUser', 'workspace', 'widget', 'settings', 'team', 'conversations', 'contacts', 'articles', 'automations', 'automationTemplates', 'canned', 'websites', 'seedVersion']) {
      assert.ok(key in data, `bootstrap 缺少字段 ${key}`);
    }
    assert.equal(data.auth?.user?.email, DEMO_EMAIL);
    assert.equal(data.auth?.tenant?.slug, 'wildway');
    assert.equal(data.auth?.tenant?.id, DEMO_TENANT_ID);
    assert.equal(data.currentUser?.name, data.member?.name ?? data.currentUser?.name);
    assert.ok(typeof data.currentUser?.name === 'string' && data.currentUser.name.length > 0);
    assert.equal(data.seedVersion, SEED_VERSION);
    assert.ok(Array.isArray(data.websites) && data.websites.length >= 1, 'bootstrap.websites 应为非空数组');
    assert.ok(Array.isArray(data.conversations) && data.conversations.length > 0, '演示租户应有种子会话');
    assert.ok(Array.isArray(data.contacts) && data.contacts.length > 0, '演示租户应有种子联系人');
    assert.equal(data.workspace?.slug, 'wildway');
    state.demoContactCount = data.contacts.length;
    state.demoConversations = data.conversations;
  });

  await check('bootstrap.websites 含默认网站 ws_wildway（isDefault / previewPath / embedSnippet）', async () => {
    const { data } = await A.get('/api/bootstrap', { expect: 200 });
    const def = state.defaultWebsite = data.websites.find((w) => w.key === 'wildway');
    must(def, 'bootstrap.websites 里找不到默认网站 key=wildway');
    assert.equal(def.id, 'ws_wildway');
    assert.equal(def.tenant_id, DEMO_TENANT_ID, '应带 tenant_id 兼容字段');
    assert.equal(def.name, '野径咖啡官网');
    assert.equal(def.domain, '');
    assert.equal(def.isDefault, true);
    assert.equal(def.previewPath, '/site/wildway');
    assert.equal(def.embedPath, '/embed.js');
    assert.ok(def.embedSnippet.includes(`${BASE}/embed.js`), `embedSnippet 应含请求来源推导出的 origin：${def.embedSnippet}`);
    assert.ok(def.embedSnippet.includes('data-site="wildway"'), `embedSnippet 应含 data-site="wildway"：${def.embedSnippet}`);
    assert.ok(typeof def.createdAt === 'string' && def.createdAt.length > 0);
    assert.ok(typeof def.updatedAt === 'string' && def.updatedAt.length > 0);
    assert.ok(typeof def.conversations === 'number');
    assert.ok(typeof def.contacts === 'number');
  });

  await check('注册新租户 B：201 + cookie，自动创建默认网站（key=租户 slug）', async () => {
    const payload = {
      name: '测试乙',
      email: `tenant-b-${Date.now()}@example.com`,
      password: 'TenantB12345',
      workspaceName: 'B 工作区',
      slug: 'tenant-b',
    };
    const res = await B.fetch('POST', '/api/auth/register', { body: payload });
    if (res.status !== 201) {
      const text = await res.text().catch(() => '');
      throw new Error(`注册应返回 201，实际 ${res.status}：${text.slice(0, 400)}`);
    }
    const data = await res.json();
    assert.equal(data.tenant?.slug, 'tenant-b');
    assert.ok(B.cookie.startsWith('moss_session='), '注册应设置会话 cookie');
    state.tenantB = data.tenant;
    state.tenantBEmail = payload.email;
    const { data: boot } = await B.get('/api/bootstrap', { expect: 200 });
    assert.equal(boot.auth?.tenant?.slug, 'tenant-b');
    assert.ok(Array.isArray(boot.websites) && boot.websites.length === 1, `新租户应恰好有 1 个默认网站，实际 ${boot.websites?.length}`);
    const def = boot.websites[0];
    assert.equal(def.key, 'tenant-b');
    assert.equal(def.isDefault, true);
    assert.equal(def.domain, '');
    assert.equal(def.name, `${data.tenant.name} 官网`);
    assert.equal(def.previewPath, '/site/tenant-b');
    state.tenantBWebsite = def;
    assert.equal(boot.conversations.length, 0, '新租户不应看到演示租户的会话');
    assert.equal(boot.contacts.length, 0, '新租户不应看到演示租户的联系人');
  });

  await check('重复邮箱注册 → 409；短密码 → 400', async () => {
    // 独立于前一个用例：先用全新邮箱成功注册一个账号，再用同邮箱重复注册。
    const email = `dup-check-${Date.now()}@example.com`;
    const first = await ANON.post('/api/auth/register', {
      name: '占位用户', email, password: 'Another12345', workspaceName: '占位工作区', slug: `dup-check-${Date.now() % 100000}`,
    }, { expect: 201 });
    assert.ok(first.data?.tenant?.slug);
    const dup = await ANON.post('/api/auth/register', {
      name: '重复', email, password: 'Another12345', workspaceName: '重复工作区', slug: 'tenant-b2',
    }, { expect: 409 });
    assert.ok(typeof dup.data?.error === 'string' && dup.data.error.length > 0);
    const short = await ANON.post('/api/auth/register', {
      name: '短密码', email: `short-${Date.now()}@example.com`, password: '123', workspaceName: '短密码工作区', slug: 'tenant-short',
    }, { expect: 400 });
    assert.ok(typeof short.data?.error === 'string' && short.data.error.length > 0);
  });

  // =========================================================================
  section('3. 网站管理 CRUD（/api/websites）');
  // =========================================================================

  await check('GET /api/websites → { items }，默认网站排最前且字段完整', async () => {
    const { data } = await A.get('/api/websites', { expect: 200 });
    assert.ok(Array.isArray(data.items), '应返回 { items: [...] }');
    assert.ok(data.items.length >= 1);
    const first = data.items[0];
    assert.equal(first.key, 'wildway', '默认网站应排在最前');
    for (const key of ['id', 'name', 'key', 'domain', 'description', 'widget', 'isDefault', 'conversations', 'contacts', 'previewPath', 'embedPath', 'embedSnippet', 'createdAt', 'updatedAt']) {
      assert.ok(key in first, `serializeWebsite 缺少字段 ${key}`);
    }
    assert.ok(first.embedSnippet.includes('data-site="wildway"'));
  });

  await check('POST /api/websites 省略 key 时自动生成合法 key', async () => {
    const { data } = await A.post('/api/websites', { name: '合作伙伴官网' }, { expect: 201 });
    const w = must(data.website, 'POST 应返回 { website }');
    assert.match(w.key, /^[a-z0-9][a-z0-9-]{1,31}$/, `自动生成的 key 不合规：${w.key}`);
    assert.equal(w.name, '合作伙伴官网');
    assert.equal(w.isDefault, false);
    assert.equal(w.previewPath, `/site/${w.key}`);
    assert.equal(w.embedPath, '/embed.js');
    state.autoSite = w;
    const { data: list } = await A.get('/api/websites', { expect: 200 });
    assert.ok(list.items.some((x) => x.id === w.id && x.key === w.key), '新网站应出现在列表中');
  });

  await check('POST /api/websites 显式 key=partner-a → 201 { website }', async () => {
    const { data } = await A.post('/api/websites', {
      name: '合作方 A 站点', key: 'partner-a', domain: '', description: '嵌入测试站点',
    }, { expect: 201 });
    const w = must(data.website, 'POST 应返回 { website }');
    assert.equal(w.key, 'partner-a');
    assert.equal(w.name, '合作方 A 站点');
    assert.equal(w.description, '嵌入测试站点');
    assert.equal(w.isDefault, false);
    assert.ok(w.embedSnippet.includes('data-site="partner-a"'));
    state.partnerA = w;
    state.partnerAName = w.name;
  });

  await check('key 冲突（与其它网站 key / 默认站 key 重复）→ 409 KEY_TAKEN', async () => {
    for (const key of ['partner-a', 'wildway']) {
      const { res, data } = await A.post('/api/websites', { name: '冲突站点', key }, { expect: 409 });
      assert.equal(data.error, '网站标识已被占用', `key=${key} 的错误文案不符：${data.error}`);
      assert.equal(data.code, 'KEY_TAKEN');
      assert.ok(res.status === 409);
    }
  });

  await check('key 与其它租户 slug 冲突 → 409 KEY_TAKEN', async () => {
    const { data } = await A.post('/api/websites', { name: '占用租户 slug', key: 'tenant-b' }, { expect: 409 });
    assert.equal(data.code, 'KEY_TAKEN');
    assert.equal(data.error, '网站标识已被占用');
  });

  await check('非法 key / 非法字段校验 → 400 + 中文 error', async () => {
    const cases = [
      [{ name: '坏 key', key: 'Bad Key!' }, '非法 key'],
      [{ name: '' }, '缺少 name'],
      [{ name: 'x'.repeat(61) }, 'name 超长'],
      [{ name: '长域名', domain: 'a'.repeat(301) }, 'domain 超长'],
      [{ name: '长描述', description: 'd'.repeat(201) }, 'description 超长'],
      [{ name: '坏颜色', widget: { color: 'red' } }, '非法颜色'],
      [{ name: '坏强调色', widget: { accent: '#12' } }, '非法强调色'],
    ];
    for (const [body, label] of cases) {
      const { res, data } = await A.post('/api/websites', body, { expect: 400 });
      assert.ok(typeof data?.error === 'string' && data.error.length > 0, `${label} 应返回中文 error`);
      assert.equal(res.status, 400, `${label} 应返回 400`);
    }
  });

  await check('PATCH /api/websites/:id 更新名称/域名/描述/组件覆盖 → 200 { website }', async () => {
    const id = must(state.partnerA, 'partner-a 未创建').id;
    const widget = { greeting: '你好，这里是合作方 A', color: '#123456', accent: '#ABCDEF', quickReplies: ['报价', '试用'] };
    const { data } = await A.patch(`/api/websites/${id}`, {
      name: '合作方 A 站点（改）', domain: 'allowed.example', description: '已更新', widget,
    }, { expect: 200 });
    const w = must(data.website, 'PATCH 应返回 { website }');
    assert.equal(w.id, id);
    assert.equal(w.name, '合作方 A 站点（改）');
    assert.equal(w.domain, 'allowed.example');
    assert.equal(w.description, '已更新');
    assert.equal(w.widget?.greeting, '你好，这里是合作方 A');
    assert.equal(w.widget?.color, '#123456');
    assert.equal(w.widget?.accent, '#ABCDEF');
    assert.deepEqual(w.widget?.quickReplies, ['报价', '试用']);
    state.partnerAName = w.name;
    state.partnerA = { ...state.partnerA, ...w };
    // 默认站不受影响
    const { data: list } = await A.get('/api/websites', { expect: 200 });
    const def = list.items.find((x) => x.key === 'wildway');
    assert.equal(def.domain, '', '默认站的 domain 不应被改动');
    assert.equal(def.name, '野径咖啡官网');
  });

  await check('公共 config 合并网站覆盖（greeting/color/accent/quickReplies，brandName 回退）', async () => {
    must(state.partnerA, 'partner-a 未创建');
    const { data: baseCfg } = await A.get('/api/public/widget/wildway/config', { expect: 200 });
    state.defaults = {
      greeting: baseCfg.widget?.greeting ?? baseCfg.greeting,
      color: baseCfg.widget?.color ?? baseCfg.color,
      accent: baseCfg.widget?.accent ?? baseCfg.accent,
      quickReplies: baseCfg.widget?.quickReplies ?? baseCfg.quickReplies,
      brandName: baseCfg.widget?.brandName,
      autoReply: baseCfg.widget?.autoReply,
    };
    const { data } = await A.get('/api/public/widget/partner-a/config', { expect: 200 });
    assert.equal(data.website?.key, 'partner-a');
    assert.equal(data.website?.id, state.partnerA.id);
    assert.equal(data.tenant?.slug, 'wildway');
    assert.equal(data.widget?.greeting, '你好，这里是合作方 A');
    assert.equal(data.widget?.color, '#123456');
    assert.equal(data.widget?.accent, '#ABCDEF');
    assert.deepEqual(data.widget?.quickReplies, ['报价', '试用']);
    assert.equal(data.widget?.brandName, state.defaults.brandName, '未覆盖的 brandName 应回退到工作区全局值');
    // 顶层兼容字段（ChatWidget 读 config.color / config.greeting）
    assert.equal(data.color, '#123456');
    assert.equal(data.greeting, '你好，这里是合作方 A');
    // 公共站点接口的 settings.widget 也应为合并后的组件
    const { data: site } = await A.get('/api/public/site/partner-a', { expect: 200 });
    assert.equal(site.website?.key, 'partner-a');
    assert.equal(site.settings?.widget?.greeting, '你好，这里是合作方 A');
    assert.equal(site.settings?.widget?.color, '#123456');
  });

  await check('PATCH 组件覆盖为空串/空数组 = 移除覆盖（回退默认）', async () => {
    must(state.partnerA, 'partner-a 未创建');
    assert.ok(state.defaults, '缺少默认值快照');
    const id = state.partnerA.id;
    const { data } = await A.patch(`/api/websites/${id}`, {
      widget: { greeting: '', color: '', accent: '', quickReplies: [] },
    }, { expect: 200 });
    const w = data.website;
    assert.ok(!w.widget?.greeting, `空串应移除 greeting 覆盖，实际：${JSON.stringify(w.widget?.greeting)}`);
    assert.ok(!w.widget?.color, `空串应移除 color 覆盖，实际：${JSON.stringify(w.widget?.color)}`);
    assert.ok(!w.widget?.accent, `空串应移除 accent 覆盖，实际：${JSON.stringify(w.widget?.accent)}`);
    assert.ok(!(w.widget?.quickReplies?.length), '空数组应移除 quickReplies 覆盖');
    const { data: cfg } = await A.get('/api/public/widget/partner-a/config', { expect: 200 });
    assert.equal(cfg.widget?.greeting, state.defaults.greeting, 'greeting 应回退到默认/工作区值');
    assert.equal(cfg.widget?.color, state.defaults.color, 'color 应回退到默认值');
    assert.equal(cfg.widget?.accent, state.defaults.accent, 'accent 应回退到默认值');
    assert.deepEqual(cfg.widget?.quickReplies, state.defaults.quickReplies, 'quickReplies 应回退到默认值');
  });

  await check('PATCH domain 为空白 → 规范化为空（= 不限制网站）', async () => {
    must(state.partnerA, 'partner-a 未创建');
    const { data } = await A.patch(`/api/websites/${state.partnerA.id}`, { domain: '   ' }, { expect: 200 });
    assert.equal(data.website?.domain, '');
  });

  await check('PATCH 修改 key：新 key 可公共解析、旧 key 404，再改回 partner-a', async () => {
    const id = must(state.partnerA, 'partner-a 未创建').id;
    const { data: changed } = await A.patch(`/api/websites/${id}`, { key: 'partner-a2' }, { expect: 200 });
    state.partnerA.key = changed.website.key;
    assert.equal(changed.website.key, 'partner-a2');
    const { data: cfg } = await A.get('/api/public/widget/partner-a2/config', { expect: 200 });
    assert.equal(cfg.website?.key, 'partner-a2');
    const { data: oldCfg } = await A.get('/api/public/widget/partner-a/config', { expect: 404 });
    assert.equal(oldCfg.error, '站点不存在');
    const { data: back } = await A.patch(`/api/websites/${id}`, { key: 'partner-a' }, { expect: 200 });
    assert.equal(back.website.key, 'partner-a');
    state.partnerA.key = 'partner-a';
    const { data: cfg2 } = await A.get('/api/public/widget/partner-a/config', { expect: 200 });
    assert.equal(cfg2.website?.key, 'partner-a');
  });

  await check('PATCH /api/websites/不存在 → 404；DELETE 不存在 → 404', async () => {
    await A.patch('/api/websites/ws_does_not_exist', { name: 'x' }, { expect: 404 });
    await A.del('/api/websites/ws_does_not_exist', { expect: 404 });
  });

  // =========================================================================
  section('4. 公共站点 / widget config / 旧兼容 / embed.js');
  // =========================================================================

  await check('GET /api/public/site/wildway（旧 slug 兼容）：200 + website + widget + demo', async () => {
    const { data } = await A.get('/api/public/site/wildway', { expect: 200 });
    assert.equal(data.tenant?.slug, 'wildway');
    assert.equal(data.demo, true);
    assert.equal(data.website?.key, 'wildway');
    assert.equal(data.website?.id, 'ws_wildway');
    assert.equal(data.website?.name, '野径咖啡官网');
    assert.equal(data.website?.domain, '');
    assert.ok(typeof data.settings?.widget?.brandName === 'string' && data.settings.widget.brandName.length > 0);
    assert.ok(typeof data.settings?.widget?.replyTime === 'string' && data.settings.widget.replyTime.length > 0);
    assert.ok(data.tenant?.name && data.tenant?.description !== undefined);
  });

  await check('GET /api/public/site/partner-a：demo=false；不存在 key → 404 站点不存在', async () => {
    const { data } = await A.get('/api/public/site/partner-a', { expect: 200 });
    assert.equal(data.demo, false);
    assert.equal(data.website?.key, 'partner-a');
    assert.equal(data.website?.id, state.partnerA.id);
    const { data: nf } = await A.get('/api/public/site/no-such-site-xyz', { expect: 404 });
    assert.equal(nf.error, '站点不存在');
  });

  await check('GET /api/public/widget/wildway/config：形状 + CORS * + 顶层兼容字段', async () => {
    const { res, data } = await A.get('/api/public/widget/wildway/config', { expect: 200 });
    assertCors(res, 'widget config');
    assert.equal(data.tenant?.slug, 'wildway');
    assert.equal(data.website?.key, 'wildway');
    assert.equal(data.website?.id, 'ws_wildway');
    const w = must(data.widget, 'config 缺少 widget');
    for (const key of ['brandName', 'replyTime', 'color', 'accent', 'greeting', 'introTitle', 'introText', 'quickReplies', 'autoReply', 'offlineText', 'showBranding']) {
      assert.ok(key in w, `config.widget 缺少字段 ${key}`);
    }
    assert.ok(Array.isArray(w.quickReplies), 'quickReplies 应为数组');
    assert.equal(typeof w.showBranding, 'boolean');
    assert.match(w.color, /^#[0-9a-fA-F]{6}$/);
    assert.match(w.accent, /^#[0-9a-fA-F]{6}$/);
    assert.equal(data.color, w.color, '顶层 color 应与 widget.color 一致（ChatWidget 兼容）');
    assert.equal(data.greeting, w.greeting, '顶层 greeting 应与 widget.greeting 一致');
    assert.equal(data.accent, w.accent, '顶层 accent 应与 widget.accent 一致');
    assert.equal(data.brandName, w.brandName, '顶层 brandName 应与 widget.brandName 一致');
    assert.ok(data.tenant?.name);
  });

  await check('默认不限制网站：带任意 Origin 拉 config 均 200（wildway）', async () => {
    const { res, data } = await A.get('/api/public/widget/wildway/config', {
      expect: 200, headers: { origin: 'https://totally-random-site.example' },
    });
    assert.equal(data.website?.key, 'wildway');
    assertCors(res, '默认全放行 config');
  });

  await check('未知站点 key → 404 站点不存在；非法 token 的公开接口行为', async () => {
    const { data } = await A.get('/api/public/widget/no-such-site-xyz/config', { expect: 404 });
    assert.equal(data.error, '站点不存在');
  });

  await check('session 无 token：返回新 token + 空 messages，且不落库创建联系人', async () => {
    const { data: bootBefore } = await A.get('/api/bootstrap', { expect: 200 });
    const contactsBefore = bootBefore.contacts.length;
    const { data } = await A.get('/api/public/widget/partner-a/session', { expect: 200 });
    assert.ok(typeof data.token === 'string' && data.token.length >= 16, `应返回新生成 token，实际：${JSON.stringify(data.token)}`);
    assert.deepEqual(data.messages, [], '无 token 时 messages 应为空数组');
    state.widgetToken = data.token;
    const { data: bootAfter } = await A.get('/api/bootstrap', { expect: 200 });
    assert.equal(bootAfter.contacts.length, contactsBefore, '无 token 的 session 请求不应创建联系人');
  });

  await check('session 未知 token：返回空 messages + 原 token', async () => {
    const unknown = 'unknowntoken1234567890';
    const { data } = await A.get(`/api/public/widget/partner-a/session?token=${unknown}`, { expect: 200 });
    assert.equal(data.token, unknown, '应原样返回传入的 token');
    assert.deepEqual(data.messages, [], '未知 token 应返回空 messages');
  });

  await check('旧兼容 /api/widget/config?tenant=wildway 与 /api/widget/wildway/config 均可用', async () => {
    const q = await A.get('/api/widget/config?tenant=wildway', { expect: 200 });
    assertCors(q.res, '/api/widget/config');
    assert.equal(q.data.tenant?.slug, 'wildway');
    assert.equal(q.data.website?.key, 'wildway');
    assert.ok(q.data.widget?.greeting);
    const p = await A.get('/api/widget/wildway/config', { expect: 200 });
    assert.equal(p.data.tenant?.slug, 'wildway');
    assert.equal(p.data.website?.key, 'wildway');
    const p2 = await A.get('/api/widget/partner-a/config', { expect: 200 });
    assert.equal(p2.data.website?.key, 'partner-a');
  });

  await check('旧兼容 /api/widget/session | messages | typing（query tenant）', async () => {
    const { data: s } = await A.get('/api/widget/session?tenant=partner-a', { expect: 200 });
    assert.ok(typeof s.token === 'string' && s.token.length >= 16, '旧 session 应返回 token');
    assert.deepEqual(s.messages, []);
    const legacyToken = s.token;
    const msg = await A.post('/api/widget/messages', { tenant: 'partner-a', token: legacyToken, name: '旧接口访客', body: '旧接口消息' }, { expect: [200, 201] });
    assert.equal(msg.data.message?.body, '旧接口消息');
    assert.ok(msg.data.conversationId, '旧 messages 应返回 conversationId');
    const { data: sess } = await A.get(`/api/widget/session?tenant=partner-a&token=${legacyToken}`, { expect: 200 });
    assert.ok(sess.messages.some((m) => m.body === '旧接口消息'), '旧 session 应能读到刚发的消息');
    const typing = await A.post('/api/widget/typing', { tenant: 'partner-a', token: legacyToken }, { expect: 200 });
    assert.equal(typing.data.ok, true);
    state.legacyConversationId = msg.data.conversationId;
  });

  await check('GET /embed.js：200、application/javascript、CORS、缓存头、含 MossWidget/data-site', async () => {
    const res = await fetch(`${BASE}/embed.js`, { headers: { origin: 'https://third-party.example' } });
    assert.equal(res.status, 200, `GET /embed.js 应返回 200，实际 ${res.status}`);
    assert.match(String(res.headers.get('content-type')), /^application\/javascript/i);
    assertCors(res, '/embed.js');
    assert.match(String(res.headers.get('cache-control')), /max-age=300/i);
    const js = await res.text();
    assert.ok(js.includes('MossWidget'), 'embed.js 应暴露 window.MossWidget');
    assert.ok(js.includes('data-site'), 'embed.js 应读取 data-site');
    assert.ok(js.includes('moss-embed-root'), 'embed.js 应创建 Shadow DOM 宿主 #moss-embed-root');
    assert.ok(js.includes('moss:embed:visibility'), 'embed.js 应实现 postMessage 协议 moss:embed:visibility');
    assert.ok(js.includes('moss:widget:state'), 'embed.js 应处理 moss:widget:state');
    assert.ok(!js.includes('document.write'), 'embed.js 不应使用 document.write');
  });

  await check('SPA 回退：/embed/<key> 与 /site/<key> 返回 index.html（不被 API 404 拦截）', async () => {
    if (!fs.existsSync(DIST_INDEX)) {
      console.log('        （dist/index.html 不存在，跳过；构建后再重跑）');
      return;
    }
    for (const p of ['/embed/wildway', '/site/partner-a', '/widget/wildway']) {
      const res = await fetch(`${BASE}${p}`);
      const text = await res.text();
      assert.equal(res.status, 200, `${p} 应返回 200，实际 ${res.status}`);
      assert.match(String(res.headers.get('content-type')), /text\/html/i, `${p} 应返回 HTML`);
      assert.ok(text.includes('id="root"') || /<!doctype html/i.test(text), `${p} 应返回 SPA 的 index.html`);
    }
  });

  // =========================================================================
  section('5. 访客消息、自动回复与后台归属');
  // =========================================================================

  await check('POST 访客消息（新 token 自动建联系人）→ 200/201 + message + conversationId', async () => {
    const token = must(state.widgetToken, '缺少访客 token');
    state.visitorName = '测试访客';
    const { res, data } = await A.post('/api/public/widget/partner-a/messages', {
      token, name: state.visitorName, body: '你好，我想了解合作',
    }, { expect: [200, 201], origin: 'https://shop.example' });
    assertCors(res, 'widget messages');
    const msg = must(data.message, 'POST messages 应返回 message');
    assert.equal(msg.body, '你好，我想了解合作');
    assert.equal(msg.author_type, 'visitor');
    assert.ok(typeof msg.author_name === 'string' && msg.author_name.length > 0, '访客消息应有 author_name');
    assert.ok(typeof msg.id === 'string' && msg.id.length > 0);
    assert.ok(typeof msg.created_at === 'string');
    assert.ok(data.conversationId, '应返回 conversationId');
    assert.equal(msg.conversation_id, data.conversationId);
    if (data.visitorToken !== undefined) assert.equal(data.visitorToken, token);
    state.widgetConversationId = data.conversationId;
    state.visitorMessageId = msg.id;
  });

  await check('GET session?token=：返回 contactId / conversationId / messages（含刚发消息）', async () => {
    const token = must(state.widgetToken, '缺少访客 token');
    const { res, data } = await A.get(`/api/public/widget/partner-a/session?token=${token}`, { expect: 200 });
    assertCors(res, 'widget session');
    assert.equal(data.token, token);
    assert.ok(data.contactId, '已建联系人后 session 应返回 contactId');
    assert.equal(data.conversationId, state.widgetConversationId);
    assert.ok(Array.isArray(data.messages) && data.messages.length >= 1);
    const mine = data.messages.find((m) => m.id === state.visitorMessageId);
    assert.ok(mine, 'session.messages 应包含刚发送的访客消息');
    assert.equal(mine.body, '你好，我想了解合作');
    assert.equal(mine.author_type, 'visitor');
    state.widgetContactId = data.contactId;
  });

  await check('新会话自动回复：合并后的 widget.autoReply 生效（作者 agent / meta.automated）', async () => {
    const token = must(state.widgetToken, '缺少访客 token');
    if (!state.defaults?.autoReply) {
      console.log('        （默认 autoReply 为空，跳过自动回复断言）');
      return;
    }
    const start = Date.now();
    let found = null;
    while (Date.now() - start < 4000) {
      const { data } = await A.get(`/api/public/widget/partner-a/session?token=${token}`, { expect: 200 });
      found = (data.messages || []).find((m) => m.author_type === 'agent' && (metaOf(m).automated === true));
      if (found) break;
      await sleep(150);
    }
    assert.ok(found, '新会话应出现自动回复（author_type=agent 且 meta.automated=true）');
    assert.ok(typeof found.body === 'string' && found.body.length > 0);
    assert.ok(found.meta && (metaOf(found).automated === true));
  });

  await check('第二条访客消息复用同一会话（conversationId 不变）', async () => {
    const token = must(state.widgetToken, '缺少访客 token');
    const { data } = await A.post('/api/public/widget/partner-a/messages', {
      token, body: '第二条消息：想了解报价',
    }, { expect: [200, 201] });
    assert.equal(data.conversationId, state.widgetConversationId, '同一联系人在同一网站下应复用未解决会话');
    const { data: sess } = await A.get(`/api/public/widget/partner-a/session?token=${token}`, { expect: 200 });
    const bodies = sess.messages.map((m) => m.body);
    assert.ok(bodies.includes('第二条消息：想了解报价'));
    assert.ok(bodies.includes('你好，我想了解合作'));
  });

  await check('消息校验：空 body → 400；非法 token → 403；超长 → 400', async () => {
    const token = must(state.widgetToken, '缺少访客 token');
    const empty = await A.post('/api/public/widget/partner-a/messages', { token, body: '   ' }, { expect: 400 });
    assert.ok(empty.data?.error);
    // 注意：格式合法但未知的 token 会被首次发消息自动认领（ChatWidget 首条消息即带客户端生成的 token）；
    // 这里用格式非法的 token 验证「拒绝」路径。
    const badToken = await A.post('/api/public/widget/partner-a/messages', {
      token: 'bad token!', body: '越权消息',
    }, { expect: 403 });
    assert.ok(badToken.data?.error);
    const tooLong = await A.post('/api/public/widget/partner-a/messages', { token, body: 'x'.repeat(6001) }, { expect: 400 });
    assert.ok(tooLong.data?.error);
  });

  await check('访客 typing → { ok: true }', async () => {
    const token = must(state.widgetToken, '缺少访客 token');
    const { data } = await A.post('/api/public/widget/partner-a/typing', { token }, { expect: 200 });
    assert.equal(data.ok, true);
  });

  await check('后台 bootstrap：会话带 site_id / site / channel / tags / source_page', async () => {
    const { data } = await A.get('/api/bootstrap', { expect: 200 });
    const conv = data.conversations.find((c) => c.id === state.widgetConversationId);
    must(conv, 'bootstrap.conversations 里找不到访客会话');
    assert.equal(conv.site_id, state.partnerA.id);
    assert.deepEqual(conv.site, { id: state.partnerA.id, name: state.partnerAName, key: 'partner-a' });
    assert.equal(conv.channel, '网站聊天');
    assert.ok(JSON.stringify(conv.tags || []).includes('网站访客'), `tags 应含 网站访客：${JSON.stringify(conv.tags)}`);
    assert.equal(conv.source_page, 'https://shop.example', 'source_page 应记录请求 Origin');
    assert.equal(conv.contact_id, state.widgetContactId);
    assert.ok(Array.isArray(conv.messages) && conv.messages.some((m) => m.id === state.visitorMessageId));
    state.bootstrapAfterVisitor = data;
  });

  await check('后台 bootstrap：访客联系人带 site_id', async () => {
    const contact = state.bootstrapAfterVisitor.contacts.find((c) => c.id === state.widgetContactId);
    must(contact, 'bootstrap.contacts 里找不到访客联系人');
    assert.equal(contact.site_id, state.partnerA.id);
    assert.equal(contact.name, '测试访客');
    assert.ok(Array.isArray(contact.channels) && contact.channels.includes('网站聊天'), `channels 应含 网站聊天：${JSON.stringify(contact.channels)}`);
  });

  await check('GET /api/conversations?siteId= 按网站过滤', async () => {
    const pid = must(state.partnerA, 'partner-a 未创建').id;
    const { data } = await A.get(`/api/conversations?siteId=${pid}`, { expect: 200 });
    const items = Array.isArray(data?.conversations) ? data.conversations : (Array.isArray(data) ? data : null);
    assert.ok(items, `GET /api/conversations 应返回会话列表，实际：${JSON.stringify(data).slice(0, 160)}`);
    assert.ok(items.length >= 1, 'partner-a 下应至少有 1 条会话');
    assert.ok(items.every((c) => c.site_id === pid), '过滤结果应全部属于 partner-a');
    assert.ok(items.some((c) => c.id === state.widgetConversationId));
    // 所有会话（不带过滤）应同时含默认站与 partner-a 的会话
    const { data: all } = await A.get('/api/conversations', { expect: 200 });
    const allItems = Array.isArray(all?.conversations) ? all.conversations : (Array.isArray(all) ? all : []);
    assert.ok(allItems.some((c) => c.site_id === 'ws_wildway'), '不带过滤应含默认站会话');
    assert.ok(allItems.some((c) => c.site_id === pid), '不带过滤应含 partner-a 会话');
    // 过滤某个无会话网站 → 空列表
    const autoId = must(state.autoSite, 'autoSite 未创建').id;
    const { data: emptySite } = await A.get(`/api/conversations?siteId=${autoId}`, { expect: 200 });
    const emptyItems = Array.isArray(emptySite?.conversations) ? emptySite.conversations : (Array.isArray(emptySite) ? emptySite : []);
    assert.equal(emptyItems.length, 0, '无会话的网站过滤结果应为空');
  });

  // =========================================================================
  section('6. 附件上传 / 文件下载 / 消息附件');
  // =========================================================================

  await check('访客上传图片 → 201 { attachment } + CORS（token 有效）', async () => {
    const token = must(state.widgetToken, '缺少访客 token');
    const { res, data } = await A.post(`/api/public/widget/partner-a/uploads?token=${token}`, pngForm('pixel.png'), {
      expect: 201, origin: 'https://shop.example',
    });
    assertCors(res, 'widget uploads');
    const att = must(data.attachment, '上传应返回 { attachment }');
    assert.ok(att.id);
    assert.equal(att.kind, 'image');
    assert.equal(att.mime, 'image/png');
    assert.ok(att.size > 0);
    assert.match(att.url, new RegExp(`^/api/files/${att.id}\\?token=`), `附件 url 形如 /api/files/<id>?token=…，实际 ${att.url}`);
    state.upload = att;
  });

  await check('访客上传：无效 token → 403', async () => {
    const { data } = await A.post('/api/public/widget/partner-a/uploads?token=bad%20token%21', pngForm(), { expect: 403 });
    assert.ok(data?.error);
  });

  await check('GET /api/files/:id?token= → 200 图片 + CORS *；错误 token → 4xx', async () => {
    const att = must(state.upload, '缺少上传附件');
    const res = await fetch(`${BASE}${att.url}`, { headers: { origin: 'https://shop.example' } });
    assert.equal(res.status, 200, `文件下载应 200，实际 ${res.status}`);
    assert.match(String(res.headers.get('content-type')), /^image\/png/i);
    assertCors(res, '/api/files');
    const bytes = Buffer.from(await res.arrayBuffer());
    assert.ok(bytes.length === TINY_PNG.length, `文件内容长度应一致：${bytes.length} vs ${TINY_PNG.length}`);
    const wrong = await fetch(`${BASE}/api/files/${att.id}?token=wrong-token`);
    assert.ok(wrong.status >= 400 && wrong.status < 500, `错误 token 应 4xx，实际 ${wrong.status}`);
  });

  await check('带附件发消息：meta.attachments 与 meta.image；空 body 允许', async () => {
    const token = must(state.widgetToken, '缺少访客 token');
    const att = must(state.upload, '缺少上传附件');
    const { data } = await A.post('/api/public/widget/partner-a/messages', {
      token, body: '', attachments: [att.id],
    }, { expect: [200, 201] });
    const msg = must(data.message, '应返回 message');
    const meta = metaOf(msg);
    assert.ok(Array.isArray(meta.attachments) && meta.attachments.length === 1, `meta.attachments 应含 1 个附件：${JSON.stringify(meta)}`);
    assert.equal(meta.attachments[0].id, att.id);
    assert.equal(meta.image, att.url, '图片附件应同时写 meta.image（兼容旧前端）');
  });

  await check('附件数量上限 6 个：超过 → 400', async () => {
    const token = must(state.widgetToken, '缺少访客 token');
    const att = must(state.upload, '缺少上传附件');
    const ids = Array.from({ length: 7 }, () => att.id);
    const { data } = await A.post('/api/public/widget/partner-a/messages', {
      token, body: '太多附件', attachments: ids,
    }, { expect: 400 });
    assert.ok(typeof data?.error === 'string' && data.error.length > 0);
  });

  // =========================================================================
  section('7. SSE：管理员频道与访客频道');
  // =========================================================================

  await check('GET /api/events 未登录 → 401 JSON', async () => {
    const res = await fetch(`${BASE}/api/events`, { headers: { accept: 'text/event-stream' } });
    assert.equal(res.status, 401, `未登录 /api/events 应 401，实际 ${res.status}`);
    const text = await res.text();
    assert.ok(text.includes('error'), `401 响应应为 JSON 错误：${text.slice(0, 120)}`);
  });

  await check('管理员 SSE 收到 websites.updated 广播（payload { tenantId }）', async () => {
    const sse = await openSse('/api/events', { cookie: A.cookie, origin: BASE });
    assert.equal(sse.res.status, 200, `管理员 SSE 应 200，实际 ${sse.res.status}`);
    assert.match(String(sse.res.headers.get('content-type')), /text\/event-stream/i);
    await sleep(150);
    const { data } = await A.post('/api/websites', { name: 'SSE 监听站点', key: 'sse-site' }, { expect: 201 });
    state.sseSite = data.website;
    try {
      const evt = await waitSse(sse.events, (e) => e.event === 'websites.updated' && e.data?.tenantId === DEMO_TENANT_ID, 'websites.updated');
      assert.equal(evt.data.tenantId, DEMO_TENANT_ID);
    } finally {
      sse.close();
    }
  });

  await check('websites.updated 只广播给同租户（B 收不到 A 的广播）', async () => {
    const sseB = await openSse('/api/events', { cookie: B.cookie, origin: BASE });
    assert.equal(sseB.res.status, 200, `B 管理员 SSE 应 200，实际 ${sseB.res.status}`);
    await sleep(150);
    try {
      await A.post('/api/websites', { name: '仅 A 可见的站点', key: 'a-only-site' }, { expect: 201 });
      await sleep(500);
      const leaked = sseB.events.find((e) => e.event === 'websites.updated' && e.data?.tenantId === DEMO_TENANT_ID);
      assert.ok(!leaked, 'B 不应收到 A 租户的 websites.updated');
      assert.ok(!sseB.events.some((e) => e.event === 'websites.updated'), 'B 不应收到任何 websites.updated');
    } finally {
      sseB.close();
    }
  });

  await check('管理员 SSE 收到访客消息：message + conversation.updated', async () => {
    const token = must(state.widgetToken, '缺少访客 token');
    const sse = await openSse('/api/events', { cookie: A.cookie, origin: BASE });
    await sleep(150);
    try {
      const body = 'SSE 实时消息测试';
      const { data } = await A.post('/api/public/widget/partner-a/messages', { token, body }, { expect: [200, 201] });
      const evt = await waitSse(sse.events, (e) => e.event === 'message' && e.data?.conversationId === state.widgetConversationId && e.data?.message?.body === body, 'admin message');
      assert.equal(evt.data.message.author_type, 'visitor');
      assert.ok(evt.data.message.id);
      const upd = await waitSse(sse.events, (e) => e.event === 'conversation.updated' && e.data?.conversationId === state.widgetConversationId || (e.event === 'conversation.updated' && e.data?.id === state.widgetConversationId), 'conversation.updated');
      assert.ok(upd.data);
      state.visitorMessageForReply = data.message?.id;
    } finally {
      sse.close();
    }
  });

  await check('访客 SSE：无效 token → 403', async () => {
    const res = await fetch(`${BASE}/api/public/widget/partner-a/events?token=unknowntoken1234567890`, {
      headers: { accept: 'text/event-stream' },
    });
    assert.equal(res.status, 403, `无效 token 的访客 SSE 应 403，实际 ${res.status}`);
    const text = await res.text();
    assert.ok(text.includes('error'), '应返回 JSON 错误');
  });

  await check('访客 SSE：收到客服回复 message 事件（管理员回复 → 访客端实时收到）', async () => {
    const token = must(state.widgetToken, '缺少访客 token');
    const cid = must(state.widgetConversationId, '缺少会话 id');
    const sse = await openSse(`/api/public/widget/partner-a/events?token=${token}`, { origin: 'https://shop.example' });
    assert.equal(sse.res.status, 200, `访客 SSE 应 200，实际 ${sse.res.status}`);
    assert.match(String(sse.res.headers.get('content-type')), /text\/event-stream/i);
    assertCors(sse.res, 'widget events');
    await sleep(150);
    const replyBody = '您好，已收到您的咨询，稍后为您详细解答。';
    try {
      const { data: sent } = await A.post(`/api/conversations/${cid}/messages`, { body: replyBody, internal: false }, { expect: 200 });
      assert.equal(sent.message?.body, replyBody);
      state.replyMessageId = sent.message?.id;
      const evt = await waitSse(sse.events, (e) => e.event === 'message' && e.data?.conversationId === cid && e.data?.message?.body === replyBody, 'widget message');
      assert.equal(evt.data.message.author_type, 'agent');
      assert.ok(evt.data.message.author_name);
    } finally {
      sse.close();
    }
  });

  // =========================================================================
  section('8. CORS 预检与域名白名单');
  // =========================================================================

  await check('OPTIONS 预检：/api/public/widget/<key>/config 与 /uploads → 204 + CORS *', async () => {
    for (const p of ['/api/public/widget/partner-a/config', '/api/public/widget/partner-a/uploads', '/api/public/widget/wildway/session', '/embed.js', '/api/widget/config', '/api/files/whatever']) {
      const res = await fetch(`${BASE}${p}`, { method: 'OPTIONS', headers: addCorsHeaders({ origin: 'https://evil.example' }) });
      assert.equal(res.status, 204, `OPTIONS ${p} 应 204，实际 ${res.status}`);
      assertCors(res, `OPTIONS ${p}`);
    }
  });

  await check('管理端 API 不返回 Access-Control-Allow-Origin: *', async () => {
    const res = await A.fetch('GET', '/api/websites', { headers: { origin: 'https://evil.example' } });
    assert.equal(res.status, 200);
    assert.notEqual(res.headers.get('access-control-allow-origin'), '*', '管理端 API 不应回显 *（否则任意站点可带凭据跨域读取）');
  });

  await check('PATCH 设置域名白名单：条目规范化保存', async () => {
    const id = must(state.partnerA, 'partner-a 未创建').id;
    const { data } = await A.patch(`/api/websites/${id}`, {
      domain: 'Allowed.Example, *.Sub.Example, localhost:4321',
    }, { expect: 200 });
    const parts = String(data.website?.domain || '').split(',').map((s) => s.trim()).filter(Boolean);
    assert.deepEqual(parts, ['allowed.example', '*.sub.example', 'localhost:4321'], `域名条目应规范化（小写/去空格），实际：${JSON.stringify(data.website?.domain)}`);
    state.partnerA.domain = data.website.domain;
  });

  await check('白名单：允许的 Origin 正常返回 200', async () => {
    const allowed = [
      'https://allowed.example',
      'http://allowed.example',
      'https://allowed.example:8443',
      'https://sub.sub.example',
      'https://sub.example',
      'http://localhost:4321',
    ];
    for (const origin of allowed) {
      const { data } = await A.get('/api/public/widget/partner-a/config', { expect: 200, headers: { origin } });
      assert.equal(data.website?.key, 'partner-a', `Origin ${origin} 应被允许`);
    }
  });

  await check('白名单：未授权 Origin → 403 DOMAIN_NOT_ALLOWED + 中文文案', async () => {
    const denied = [
      'https://evil.example',
      'https://shop.allowed.example',
      'https://allowed.example.evil.com',
      'https://sub.example.evil.com',
      'https://notsub.example',
      'http://localhost:9999',
      'https://other-sub.sub.example.evil.com',
    ];
    for (const origin of denied) {
      const { data } = await A.get('/api/public/widget/partner-a/config', { expect: 403, headers: { origin } });
      assert.equal(data.error, '该网站未授权使用此客服组件', `Origin ${origin} 的错误文案不符：${data.error}`);
      assert.equal(data.code, 'DOMAIN_NOT_ALLOWED', `Origin ${origin} 应返回 code DOMAIN_NOT_ALLOWED`);
    }
  });

  await check('白名单：无 Origin/Referer 放行（地址栏/curl）', async () => {
    const { data } = await A.get('/api/public/widget/partner-a/config', { expect: 200 });
    assert.equal(data.website?.key, 'partner-a');
  });

  await check('白名单：同源请求（/embed/:key iframe、组件预览）不受白名单限制', async () => {
    // iframe 内的页面由本站提供，浏览器 Referer 是本站 /embed/<key>，不是宿主站点；
    // 此类同源请求必须放行，否则白名单站点嵌入后 iframe 内所有 API 都会 403。
    const viaReferer = await A.get('/api/public/widget/partner-a/config', { expect: 200, headers: { referer: `${BASE}/embed/partner-a` } });
    assert.equal(viaReferer.data.website?.key, 'partner-a', '本站 Referer 的配置请求应放行');
    const viaOrigin = await A.get('/api/public/widget/partner-a/config', { expect: 200, headers: { origin: BASE, referer: 'https://evil.example/' } });
    assert.equal(viaOrigin.data.website?.key, 'partner-a', '本站 Origin 的配置请求应放行');
    // 但来自第三方未授权站点的 /embed/:key 页面加载（直接 iframe 嵌入）必须拒绝。
    const denied = await fetch(`${BASE}/embed/partner-a`, { headers: { referer: 'https://evil.example/' } });
    assert.equal(denied.status, 403, `未授权站点直接 iframe 嵌入 /embed/:key 应 403，实际 ${denied.status}`);
    const allowed = await fetch(`${BASE}/embed/partner-a`, { headers: { referer: 'https://allowed.example/page' } });
    assert.equal(allowed.status, 200, `白名单站点 iframe 嵌入 /embed/:key 应 200，实际 ${allowed.status}`);
    const self = await fetch(`${BASE}/embed/partner-a`, { headers: { referer: `${BASE}/widget/partner-a` } });
    assert.equal(self.status, 200, `本站页面 iframe 嵌入 /embed/:key 应 200，实际 ${self.status}`);
  });

  await check('白名单：Referer 回退，且 Origin 优先于 Referer', async () => {
    const okRef = await A.get('/api/public/widget/partner-a/config', { expect: 200, headers: { referer: 'https://allowed.example/page/x' } });
    assert.equal(okRef.data.website?.key, 'partner-a');
    const badRef = await A.get('/api/public/widget/partner-a/config', { expect: 403, headers: { referer: 'https://evil.example/page' } });
    assert.equal(badRef.data.code, 'DOMAIN_NOT_ALLOWED');
    // Origin 优先：Origin 允许 + Referer 拒绝 → 允许
    const originWins = await A.get('/api/public/widget/partner-a/config', {
      expect: 200, headers: { origin: 'https://allowed.example', referer: 'https://evil.example/' },
    });
    assert.equal(originWins.data.website?.key, 'partner-a');
    // Origin 拒绝 + Referer 允许 → 拒绝
    const originDenies = await A.get('/api/public/widget/partner-a/config', {
      expect: 403, headers: { origin: 'https://evil.example', referer: 'https://allowed.example/' },
    });
    assert.equal(originDenies.data.code, 'DOMAIN_NOT_ALLOWED');
  });

  await check('白名单：公共站点接口 /api/public/site/:key 也生效', async () => {
    const ok = await A.get('/api/public/site/partner-a', { expect: 200, headers: { origin: 'https://allowed.example' } });
    assert.equal(ok.data.website?.key, 'partner-a');
    const bad = await A.get('/api/public/site/partner-a', { expect: 403, headers: { origin: 'https://evil.example' } });
    assert.equal(bad.data.code, 'DOMAIN_NOT_ALLOWED');
  });

  await check('白名单：messages / typing / uploads / events 对未授权 Origin 返回 403，且不产生消息', async () => {
    const token = must(state.widgetToken, '缺少访客 token');
    const evil = { origin: 'https://evil.example' };
    const m = await A.post('/api/public/widget/partner-a/messages', { token, body: '不应出现的越权消息' }, { expect: 403, ...evil });
    assert.equal(m.data.code, 'DOMAIN_NOT_ALLOWED');
    const t = await A.post('/api/public/widget/partner-a/typing', { token }, { expect: 403, ...evil });
    assert.equal(t.data.code, 'DOMAIN_NOT_ALLOWED');
    const u = await A.post(`/api/public/widget/partner-a/uploads?token=${token}`, pngForm(), { expect: 403, ...evil });
    assert.equal(u.data.code, 'DOMAIN_NOT_ALLOWED');
    const ev = await fetch(`${BASE}/api/public/widget/partner-a/events?token=${token}`, { headers: { accept: 'text/event-stream', origin: 'https://evil.example' } });
    assert.equal(ev.status, 403, `未授权 Origin 的访客 SSE 应 403，实际 ${ev.status}`);
    const evText = await ev.text();
    assert.ok(evText.includes('DOMAIN_NOT_ALLOWED'), `SSE 403 应返回 DOMAIN_NOT_ALLOWED：${evText.slice(0, 150)}`);
    const { data: sess } = await A.get(`/api/public/widget/partner-a/session?token=${token}`, { expect: 200 });
    assert.ok(!(sess.messages || []).some((x) => x.body === '不应出现的越权消息'), '被拒绝的请求不应写入消息');
  });

  await check('CORS 预检不受白名单影响：未授权 Origin 的 OPTIONS 仍 204 + *', async () => {
    const res = await fetch(`${BASE}/api/public/widget/partner-a/config`, { method: 'OPTIONS', headers: addCorsHeaders({ origin: 'https://evil.example' }) });
    assert.equal(res.status, 204);
    assertCors(res, 'OPTIONS 白名单站点');
  });

  await check('白名单生效时正常 Origin 可继续发消息', async () => {
    const token = must(state.widgetToken, '缺少访客 token');
    const { data } = await A.post('/api/public/widget/partner-a/messages', { token, body: '白名单内消息' }, {
      expect: [200, 201], origin: 'https://allowed.example',
    });
    assert.equal(data.message?.body, '白名单内消息');
  });

  await check('清空 domain 后恢复为不限制网站（任意 Origin 200）', async () => {
    const id = must(state.partnerA, 'partner-a 未创建').id;
    const { data } = await A.patch(`/api/websites/${id}`, { domain: '' }, { expect: 200 });
    assert.equal(data.website?.domain, '');
    state.partnerA.domain = '';
    const cfg = await A.get('/api/public/widget/partner-a/config', { expect: 200, headers: { origin: 'https://any-third-party.example' } });
    assert.equal(cfg.data.website?.key, 'partner-a');
    const msg = await A.post('/api/public/widget/partner-a/messages', { token: must(state.widgetToken, '缺少访客 token'), body: '清空白名单后的消息' }, {
      expect: [200, 201], origin: 'https://any-third-party.example',
    });
    assert.equal(msg.data.message?.body, '清空白名单后的消息');
  });

  // =========================================================================
  section('9. 租户隔离');
  // =========================================================================

  await check('B 的 /api/websites 只含自身网站，看不到 A 的网站', async () => {
    const { data } = await B.get('/api/websites', { expect: 200 });
    assert.ok(Array.isArray(data.items));
    assert.equal(data.items.length, 1, `B 应只有 1 个网站，实际 ${data.items.length}`);
    assert.equal(data.items[0].key, 'tenant-b');
    assert.ok(!data.items.some((w) => ['wildway', 'partner-a', 'sse-site', 'a-only-site'].includes(w.key)));
  });

  await check('B 不能 PATCH / DELETE A 的网站 → 404', async () => {
    const pid = must(state.partnerA, 'partner-a 未创建').id;
    await B.patch(`/api/websites/${pid}`, { name: '越权改名' }, { expect: 404 });
    await B.del(`/api/websites/${pid}`, { expect: 404 });
    // A 的网站未被改动
    const { data: list } = await A.get('/api/websites', { expect: 200 });
    const mine = list.items.find((w) => w.id === pid);
    assert.equal(mine.name, state.partnerAName, 'A 的网站不应被 B 修改');
    // A 也不能改 B 的网站
    const bId = must(state.tenantBWebsite, 'B 默认网站缺失').id;
    await A.patch(`/api/websites/${bId}`, { name: '越权改名' }, { expect: 404 });
  });

  await check('B 无法读写 A 的会话（消息 / AI / PATCH → 4xx；不产生新消息）', async () => {
    const cid = must(state.widgetConversationId, '缺少访客会话');
    const bMsg = await B.post(`/api/conversations/${cid}/messages`, { body: 'B 越权消息' }, { expect: [403, 404] });
    assert.ok(bMsg.data?.error);
    await B.patch(`/api/conversations/${cid}`, { status: 'resolved' }, { expect: [403, 404] });
    await B.get(`/api/conversations/${cid}/ai`, { expect: [403, 404] });
    const { data: bootB } = await B.get('/api/bootstrap', { expect: 200 });
    assert.ok(!bootB.conversations.some((c) => c.id === cid), 'B 的 bootstrap 不应包含 A 的会话');
    assert.ok(!bootB.contacts.some((c) => c.id === state.widgetContactId), 'B 的 bootstrap 不应包含 A 的联系人');
    // A 的会话未被 B 的越权消息污染
    const { data: bootA } = await A.get('/api/bootstrap', { expect: 200 });
    const conv = bootA.conversations.find((c) => c.id === cid);
    assert.ok(conv, 'A 仍能看到自己的会话');
    assert.ok(!conv.messages.some((m) => m.body === 'B 越权消息'), 'A 的会话不应出现 B 的越权消息');
  });

  await check('B 按 siteId=A 的网站筛选会话：不返回 A 的会话', async () => {
    const pid = must(state.partnerA, 'partner-a 未创建').id;
    const res = await B.fetch('GET', `/api/conversations?siteId=${pid}`);
    if (res.status === 200) {
      const data = await res.json();
      const items = Array.isArray(data?.conversations) ? data.conversations : (Array.isArray(data) ? data : []);
      assert.ok(!items.some((c) => c.site_id === pid), 'B 不应取到 A 网站的会话');
      assert.ok(!items.some((c) => c.id === state.widgetConversationId));
    } else {
      assert.ok([403, 404].includes(res.status), `跨租户 siteId 过滤应返回空或 4xx，实际 ${res.status}`);
    }
  });

  await check('跨租户附件：B 上传的附件不能被 A 的访客消息绑定', async () => {
    const bUp = await B.post('/api/uploads', pngForm('b-only.png'), { expect: 201 });
    const bAtt = must(bUp.data.attachment, 'B 上传应返回 attachment');
    const token = must(state.widgetToken, '缺少访客 token');
    const res = await A.post('/api/public/widget/partner-a/messages', {
      token, body: '盗用附件', attachments: [bAtt.id],
    });
    assert.ok(res.status >= 400 && res.status < 500, `跨租户附件应拒绝（4xx），实际 ${res.status}`);
    assert.ok(res.data?.error, '应返回中文错误');
  });

  await check('B 的默认网站可通过公共接口访问（key=tenant-b，/site/<slug> 兼容）', async () => {
    const { data: cfg } = await B.get('/api/public/widget/tenant-b/config', { expect: 200 });
    assert.equal(cfg.tenant?.slug, 'tenant-b');
    assert.equal(cfg.website?.key, 'tenant-b');
    const { data: site } = await B.get('/api/public/site/tenant-b', { expect: 200 });
    assert.equal(site.tenant?.slug, 'tenant-b');
    assert.equal(site.website?.key, 'tenant-b');
    assert.equal(site.demo, false);
  });

  await check('B 的访客会话归属 B 的默认网站，A 看不到', async () => {
    const bSite = must(state.tenantBWebsite, 'B 默认网站缺失');
    const { data: s } = await B.get('/api/public/widget/tenant-b/session', { expect: 200 });
    assert.ok(typeof s.token === 'string' && s.token.length >= 16);
    const { data: msg } = await B.post('/api/public/widget/tenant-b/messages', {
      token: s.token, name: 'B 访客', body: 'B 站点的访客消息',
    }, { expect: [200, 201] });
    assert.ok(msg.conversationId);
    const { data: bootB } = await B.get('/api/bootstrap', { expect: 200 });
    const conv = bootB.conversations.find((c) => c.id === msg.conversationId);
    must(conv, 'B 的 bootstrap 应能看到自己的访客会话');
    assert.equal(conv.site_id, bSite.id);
    assert.equal(conv.site?.key, 'tenant-b');
    const contact = bootB.contacts.find((c) => c.id === conv.contact_id);
    assert.equal(contact?.site_id, bSite.id, 'B 访客联系人应归属 tenant-b 网站');
    const { data: bootA } = await A.get('/api/bootstrap', { expect: 200 });
    assert.ok(!bootA.conversations.some((c) => c.id === msg.conversationId), 'A 不应看到 B 的会话');
    assert.ok(!bootA.contacts.some((c) => c.site_id === bSite.id), 'A 不应看到 B 的联系人');
  });

  // =========================================================================
  section('10. 删除限制');
  // =========================================================================

  await check('删除有会话的网站 → 409 SITE_IN_USE + 约定文案', async () => {
    const pid = must(state.partnerA, 'partner-a 未创建').id;
    const { data } = await A.del(`/api/websites/${pid}`, { expect: 409 });
    assert.equal(data.code, 'SITE_IN_USE');
    assert.equal(data.error, '该网站下已有会话记录，无法删除；可先将其保留或改作他用');
  });

  await check('删除无会话的网站 → 200 { ok: true }，列表移除、公共解析 404', async () => {
    const { data: created } = await A.post('/api/websites', { name: '待删除站点', key: 'tmp-del' }, { expect: 201 });
    const id = created.website.id;
    const { data } = await A.del(`/api/websites/${id}`, { expect: 200 });
    assert.equal(data.ok, true);
    const { data: list } = await A.get('/api/websites', { expect: 200 });
    assert.ok(!list.items.some((w) => w.id === id), '已删除的网站不应出现在列表');
    const nf = await A.get('/api/public/widget/tmp-del/config', { expect: 404 });
    assert.equal(nf.data.error, '站点不存在');
  });

  await check('删除租户仅剩的（默认）网站 → 400 至少需要保留一个网站', async () => {
    const bId = must(state.tenantBWebsite, 'B 默认网站缺失').id;
    const { data } = await B.del(`/api/websites/${bId}`, { expect: 400 });
    assert.equal(data.error, '至少需要保留一个网站');
    const { data: boot } = await B.get('/api/bootstrap', { expect: 200 });
    assert.ok(boot.websites.some((w) => w.id === bId), '默认网站应仍然存在');
  });

  // =========================================================================
  section('11. 多工作区切换与登出');
  // =========================================================================

  await check('POST /api/tenants 创建第二工作区：201 + 自动默认网站 + 自动切换', async () => {
    const { data } = await A.post('/api/tenants', { name: '林可的第二工作区', slug: 'lin-second', description: '第二工作区' }, { expect: 201 });
    assert.equal(data.tenant?.slug, 'lin-second');
    state.secondTenant = data.tenant;
    const { data: boot } = await A.get('/api/bootstrap', { expect: 200 });
    assert.equal(boot.auth?.tenant?.slug, 'lin-second', '创建新工作区后应自动切换');
    assert.ok(Array.isArray(boot.websites) && boot.websites.length === 1, '新工作区应自动有 1 个默认网站');
    assert.equal(boot.websites[0].key, 'lin-second');
    assert.equal(boot.websites[0].isDefault, true);
    assert.equal(boot.websites[0].name, '林可的第二工作区 官网');
    assert.equal(boot.conversations.length, 0);
  });

  await check('POST /api/auth/switch-tenant 切回 wildway：{ tenant, member } + bootstrap 反映', async () => {
    const { data } = await A.post('/api/auth/switch-tenant', { tenantId: DEMO_TENANT_ID }, { expect: 200 });
    assert.equal(data.tenant?.slug, 'wildway');
    assert.ok(data.member && data.member.id);
    const { data: boot } = await A.get('/api/bootstrap', { expect: 200 });
    assert.equal(boot.auth?.tenant?.slug, 'wildway');
    assert.ok(boot.websites.some((w) => w.key === 'wildway'));
    assert.ok(boot.websites.every((w) => w.key !== 'lin-second'), '切回后不应看到另一工作区的网站');
    // 另一工作区的网站不串到 wildway
    const { data: list } = await A.get('/api/websites', { expect: 200 });
    assert.ok(list.items.every((w) => w.id !== `ws_lin-second` && w.key !== 'lin-second'));
  });

  await check('登出：{ ok: true } + 清 cookie + /api/auth/me 401；重新登录成功', async () => {
    const { data } = await A.post('/api/auth/logout', {}, { expect: 200 });
    assert.equal(data.ok, true);
    assert.equal(A.cookie, '', '登出后应清除本地 cookie');
    const me = await A.get('/api/auth/me', { expect: 401 });
    assert.ok(me.data?.error);
    const boot = await A.get('/api/bootstrap', { expect: 401 });
    assert.ok(boot.data?.error);
    const relogin = await A.post('/api/auth/login', { email: DEMO_EMAIL, password: DEMO_PASSWORD }, { expect: 200 });
    assert.equal(relogin.data.tenant?.slug, 'wildway');
    const me2 = await A.get('/api/auth/me', { expect: 200 });
    assert.equal(me2.data.user?.email, DEMO_EMAIL);
  });
}

// ---------------------------------------------------------------------------
// 运行 & 收尾
// ---------------------------------------------------------------------------

let exitCode = 0;
try {
  await main();
} catch (err) {
  failures += 1;
  console.error(`\n${useColor ? C.red('测试运行中断') : '测试运行中断'}：${err?.stack || err}`);
  console.error(`服务端日志（末尾）：\n${serverDump()}`);
} finally {
  await stopServer();
  await fsp.rm(TMP, { recursive: true, force: true }).catch(() => {});
}

console.log(`\n${'─'.repeat(64)}`);
console.log(`多网站验收测试：${passes} 通过，${failures} 失败，共 ${passes + failures} 项`);
if (failures > 0) {
  console.log(`\n失败项：`);
  for (const r of results.filter((x) => !x.ok)) {
    console.log(`  - [${r.section}] ${r.name}`);
    console.log(`    ${String(r.error?.message || r.error).split('\n')[0]}`);
  }
  exitCode = 1;
}
console.log(exitCode === 0 ? (useColor ? C.green('全部通过 ✔') : '全部通过 ✔') : (useColor ? C.red('存在失败项 ✘') : '存在失败项 ✘'));
process.exit(exitCode);
