#!/usr/bin/env node
/**
 * 消息推送服务端契约测试（docs/PUSH_CONTRACT.md 第 6 节）。
 *
 * 设计：
 *   - 全部使用临时端口 + 临时数据目录（MOSS_DATA_DIR / MOSS_DB_PATH），
 *     不访问外网，不触碰 4310 上的线上服务与 server/data。
 *   - APNs 由本地明文 HTTP/2 mock 承担（MOSS_APNS_HOST_SANDBOX / _PRODUCTION
 *     指向 http://127.0.0.1:<port>），mock 校验路径、JWT 签名、headers 与 payload。
 *   - 起 3 个子进程实例：
 *       main   —— 配置完整 APNs（指向 mock）+ MOSS_PUSH_RETENTION_DAYS=3，承担主流程
 *       plain  —— 不配置 APNs（默认 7 天保留），验证降级行为
 *       broken —— APNs 主机指向一个已关闭的端口，验证失败不阻塞访客消息
 *   - 另在测试进程内动态 import server/push.js，做模块级单元检查以及
 *     actor 过滤（需要直接写库造一条 actor=受邀成员的消息事件）。
 *
 * 运行：node server/tests/push.test.mjs
 *       MOSS_TEST_VERBOSE=1 node server/tests/push.test.mjs  # 打印子进程日志
 *       MOSS_TEST_PORT=4391    node server/tests/push.test.mjs  # 固定主实例端口
 *       MOSS_TEST_PING=1       node server/tests/push.test.mjs  # 额外等待 15s ping
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import http2 from 'node:http2';
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..', '..');
const SERVER_ENTRY = path.join(ROOT, 'server', 'index.js');

const VERBOSE = process.env.MOSS_TEST_VERBOSE === '1';
const WANT_PING = process.env.MOSS_TEST_PING === '1';
const TEST_PORT = Number.parseInt(process.env.MOSS_TEST_PORT || '', 10) || 0;

const useColor = process.stdout.isTTY && !process.env.NO_COLOR;
const C = {
  reset: useColor ? '\x1b[0m' : '',
  dim: useColor ? '\x1b[2m' : '',
  green: useColor ? '\x1b[32m' : '',
  red: useColor ? '\x1b[31m' : '',
  yellow: useColor ? '\x1b[33m' : '',
  cyan: useColor ? '\x1b[36m' : '',
  bold: useColor ? '\x1b[1m' : '',
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** @type {{ name: string, ok: boolean, ms: number, err?: Error }[]} */
const results = [];
let currentSection = '';
function section(title) {
  currentSection = title;
  console.log(`\n${C.bold}${C.cyan}── ${title}${C.reset}`);
}
async function check(name, fn) {
  const started = Date.now();
  try {
    await fn();
    results.push({ name, ok: true, ms: Date.now() - started, section: currentSection });
    console.log(`  ${C.green}✓${C.reset} ${name} ${C.dim}(${Date.now() - started}ms)${C.reset}`);
  } catch (err) {
    results.push({ name, ok: false, ms: Date.now() - started, section: currentSection, err });
    console.log(`  ${C.red}✗ ${name}${C.reset}`);
    console.log(`${C.red}${err?.stack || err}${C.reset}`);
  }
}
function failCount() {
  return results.filter((r) => !r.ok).length;
}
function passCount() {
  return results.filter((r) => r.ok).length;
}

// ---------------------------------------------------------------------------
// APNs mock（本地明文 HTTP/2）
// ---------------------------------------------------------------------------
const KEY_ID = 'TESTKEY123';
const TEAM_ID = 'TESTTEAM01';
const BUNDLE_ID = 'com.moosdesk.cs.push.test';
const TOKEN_OK = 'a'.repeat(64); // 200
const TOKEN_UNREG = 'b'.repeat(64); // 410 Unregistered（主实例 A 的 iOS 设备）
const TOKEN_ERR = 'c'.repeat(64); // 500（主实例 A 的另一台 iOS 设备）
const TOKEN_OK2 = 'd'.repeat(64); // 200（B 的 iOS 设备）
const TOKEN_OK3 = 'e'.repeat(64); // 200（主实例 A 第三台 iOS 设备，用于 actor 过滤）
const TOKEN_DIS = 'f'.repeat(64); // 200（停用设备，不应收到）

const apnsKeyPair = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
const apnsPublicKey = apnsKeyPair.publicKey;
const apnsKeyPem = apnsKeyPair.privateKey.export({ type: 'pkcs8', format: 'pem' });
const apnsPrivateKey = apnsKeyPair.privateKey;

/** @type {{ path: string, token: string, headers: Record<string, string>, json: any, raw: string, at: number }[]} */
const mockRequests = [];
let mockServer = null;
let mockPort = 0;
let mockRequestCount = 0;
const mockByToken = new Map([
  [TOKEN_UNREG, { status: 410, body: { reason: 'Unregistered' } }],
  [TOKEN_ERR, { status: 500, body: { reason: 'InternalServerError' } }],
]);

function mockReplyFor(token) {
  return mockByToken.get(token) || { status: 200, body: null };
}

function startMockApns() {
  return new Promise((resolve, reject) => {
    mockServer = http2.createServer();
    mockServer.on('stream', (stream, headers) => {
      const pathStr = String(headers[':path'] || '');
      const match = /^\/3\/device\/([^/]+)$/.exec(pathStr);
      const token = match ? match[1] : '';
      let raw = '';
      stream.on('data', (chunk) => { raw += chunk.toString('utf8'); });
      stream.on('end', () => {
        let json = null;
        try { json = JSON.parse(raw); } catch { json = null; }
        const flatHeaders = {};
        for (const [k, v] of Object.entries(headers)) flatHeaders[String(k).toLowerCase()] = String(v);
        mockRequests.push({ path: pathStr, token, headers: flatHeaders, json, raw, at: Date.now() });
        mockRequestCount += 1;
        const reply = mockReplyFor(token);
        try {
          const out = { ':status': reply.status };
          if (reply.body) out['content-type'] = 'application/json';
          stream.respond(out);
          stream.end(reply.body ? JSON.stringify(reply.body) : '');
        } catch { /* client went away */ }
      });
      stream.on('error', () => { /* ignore */ });
    });
    mockServer.on('error', reject);
    mockServer.listen(0, '127.0.0.1', () => {
      mockPort = mockServer.address().port;
      resolve(mockPort);
    });
  });
}

function closeMockApns() {
  return new Promise((resolve) => {
    if (!mockServer) { resolve(); return; }
    try { mockServer.close(() => resolve()); } catch { resolve(); }
    setTimeout(resolve, 1500).unref?.();
  });
}

// ---------------------------------------------------------------------------
// 实例管理
// ---------------------------------------------------------------------------
const TMP = await fsp.mkdtemp(path.join(os.tmpdir(), 'moss-push-'));
const servers = [];
let cur = null;

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

function dumpLogs(instances) {
  for (const inst of instances) {
    if (!inst) continue;
    console.log(`\n${C.dim}──── ${inst.name} 日志（尾部 4KB）────${C.reset}`);
    console.log(inst.log.slice(-4096) || '(空)');
  }
}

async function waitForHealth(inst, timeoutMs = 25000) {
  const started = Date.now();
  let lastError = '';
  while (Date.now() - started < timeoutMs) {
    if (inst.proc.exitCode !== null) {
      throw new Error(`实例 ${inst.name} 启动即退出（code=${inst.proc.exitCode}, signal=${inst.proc.signalCode}）\n${inst.log.slice(-4096)}`);
    }
    try {
      const res = await fetch(`${inst.base}/api/health`);
      if (res.ok) {
        const body = await res.json().catch(() => null);
        if (body && body.status === 'ok') return;
        lastError = `health 返回异常：${JSON.stringify(body)}`;
      } else {
        lastError = `health HTTP ${res.status}`;
      }
    } catch (err) {
      lastError = err?.message || String(err);
    }
    await sleep(120);
  }
  throw new Error(`实例 ${inst.name} 在 ${timeoutMs}ms 内未就绪（${lastError}）\n${inst.log.slice(-4096)}`);
}

async function startServer(name, envOverrides = {}) {
  const dir = path.join(TMP, name);
  await fsp.mkdir(dir, { recursive: true });
  const port = name === 'main' && TEST_PORT ? TEST_PORT : await freePort();
  const env = {
    ...process.env,
    PORT: String(port),
    HOST: '127.0.0.1',
    MOSS_DATA_DIR: dir,
    MOSS_DB_PATH: path.join(dir, 'moss.db'),
    MOSS_UPLOAD_DIR: path.join(dir, 'uploads'),
    MOSS_SECRET_KEY_FILE: path.join(dir, 'secret.key'),
    STRIPE_SECRET_KEY: '',
    STRIPE_WEBHOOK_SECRET: '',
    AI_API_KEY: '',
    SMTP_URL: '',
    NODE_ENV: 'test',
    // 默认明确关闭所有 APNs 配置 / 保留期覆盖，避免继承宿主环境变量造成干扰
    MOSS_APNS_KEY_ID: '',
    MOSS_APNS_TEAM_ID: '',
    MOSS_APNS_KEY: '',
    MOSS_APNS_KEY_PATH: '',
    MOSS_APNS_BUNDLE_ID: '',
    MOSS_APNS_HOST_PRODUCTION: '',
    MOSS_APNS_HOST_SANDBOX: '',
    MOSS_PUSH_RETENTION_DAYS: '',
    ...envOverrides,
  };
  const proc = spawn(process.execPath, [SERVER_ENTRY], {
    cwd: ROOT,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const inst = { name, proc, base: `http://127.0.0.1:${port}`, port, dir, dbPath: env.MOSS_DB_PATH, log: '', env };
  const remember = (chunk) => {
    inst.log += chunk.toString('utf8');
    if (inst.log.length > 96 * 1024) inst.log = inst.log.slice(-64 * 1024);
  };
  proc.stdout.on('data', (chunk) => { if (VERBOSE) process.stdout.write(`[${name}] ${chunk}`); remember(chunk); });
  proc.stderr.on('data', (chunk) => { if (VERBOSE) process.stderr.write(`[${name}!] ${chunk}`); remember(chunk); });
  proc.on('error', (err) => { remember(`spawn error: ${err.message}\n`); });
  servers.push(inst);
  cur = inst;
  await waitForHealth(inst);
  return inst;
}

function stopServer(inst) {
  return new Promise((resolve) => {
    if (!inst || !inst.proc || inst.proc.exitCode !== null) { resolve(); return; }
    let done = false;
    const finish = () => { if (!done) { done = true; resolve(); } };
    inst.proc.once('exit', finish);
    try { inst.proc.kill('SIGTERM'); } catch { /* ignore */ }
    setTimeout(() => {
      try { if (inst.proc.exitCode === null) inst.proc.kill('SIGKILL'); } catch { /* ignore */ }
      setTimeout(finish, 400);
    }, 4000).unref?.();
  });
}

async function stopAll() {
  await Promise.all(servers.map((inst) => stopServer(inst)));
}

// ---------------------------------------------------------------------------
// HTTP / SSE 客户端
// ---------------------------------------------------------------------------
class Client {
  constructor(base, label) {
    this.base = base;
    this.label = label;
    this.cookie = '';
  }

  request(method, pathname, { body, headers, cookie, origin, referer } = {}) {
    const hdrs = { ...(headers || {}) };
    const useCookie = cookie !== undefined ? cookie : this.cookie;
    if (useCookie) hdrs.cookie = `moss_session=${useCookie}`;
    if (origin) hdrs.origin = origin;
    if (referer) hdrs.referer = referer;
    const init = { method, headers: hdrs };
    if (body !== undefined) {
      hdrs['content-type'] = hdrs['content-type'] || 'application/json';
      init.body = JSON.stringify(body);
    }
    return fetch(`${this.base}${pathname}`, init);
  }

  storeCookie(res) {
    const list = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
    for (const raw of list) {
      const first = String(raw).split(';')[0];
      const idx = first.indexOf('=');
      if (idx < 0) continue;
      const key = first.slice(0, idx).trim();
      const value = first.slice(idx + 1).trim();
      if (key === 'moss_session') this.cookie = value;
    }
  }

  async fetch(method, pathname, { body, headers, cookie, origin, referer } = {}) {
    const res = await this.request(method, pathname, { body, headers, cookie, origin, referer });
    this.storeCookie(res);
    return res;
  }

  async json(method, pathname, opts = {}) {
    const res = await this.fetch(method, pathname, opts);
    const text = await res.text();
    let data;
    let parseError = null;
    try { data = JSON.parse(text); } catch (err) { parseError = err; }
    const { expect } = opts;
    const status = res.status;
    if (expect !== undefined) {
      const expected = Array.isArray(expect) ? expect : [expect];
      if (!expected.includes(status)) {
        const err = new Error(`${this.label} ${method} ${pathname} 期望 HTTP ${expected.join('/')}，实际 ${status}：${text.slice(0, 400)}`);
        err.res = res;
        err.text = text;
        err.data = data;
        throw err;
      }
    }
    if (parseError && !opts.allowText) {
      const err = new Error(`${this.label} ${method} ${pathname} 响应不是 JSON（HTTP ${status}）：${text.slice(0, 200)}`);
      err.res = res;
      err.text = text;
      throw err;
    }
    return { res, data, status, text };
  }

  get(pathname, opts = {}) { return this.json('GET', pathname, opts); }
  post(pathname, body, opts = {}) { return this.json('POST', pathname, { ...opts, body }); }
  patch(pathname, body, opts = {}) { return this.json('PATCH', pathname, { ...opts, body }); }
  del(pathname, opts = {}) { return this.json('DELETE', pathname, opts); }
}

function parseSseBlock(block, stream) {
  const event = { id: null, event: 'message', data: null, raw: block };
  let hasData = false;
  for (const line of block.split('\n')) {
    if (!line) continue;
    if (line.startsWith(':')) { stream.comments.push(line.slice(1).trim()); continue; }
    const idx = line.indexOf(':');
    const field = idx < 0 ? line : line.slice(0, idx);
    let value = idx < 0 ? '' : line.slice(idx + 1);
    if (value.startsWith(' ')) value = value.slice(1);
    if (field === 'id') event.id = value;
    else if (field === 'event') event.event = value;
    else if (field === 'data') {
      hasData = true;
      event.data = event.data === null ? value : `${event.data}\n${value}`;
    }
  }
  if (!hasData) return;
  try { event.json = JSON.parse(event.data); } catch { event.json = null; }
  stream.events.push(event);
}

/**
 * 打开一条 SSE 连接。返回对象含：res（fetch Response，非 200 时可直接 .json()）、
 * events（解析后的 { id, event, data, json }）、comments（如 'connected' / 'ping'）、
 * ended（流是否已结束）、ready（Promise<Response>）、close()。
 */
function openSse(pathname, { authorization, cookie, headers } = {}) {
  const controller = new AbortController();
  const hdrs = { ...(headers || {}) };
  if (authorization) hdrs.authorization = `Bearer ${authorization}`;
  if (cookie) hdrs.cookie = `moss_session=${cookie}`;
  const stream = {
    res: null,
    events: [],
    comments: [],
    error: null,
    ended: false,
    close() {
      try { controller.abort(); } catch { /* ignore */ }
    },
  };
  stream.ready = (async () => {
    try {
      stream.res = await fetch(`${cur.base}${pathname}`, { headers: hdrs, signal: controller.signal });
      if (!stream.res.ok) return stream.res;
      const reader = stream.res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      (async () => {
        try {
          for (;;) {
            const { value, done } = await reader.read();
            if (done) break;
            buffer += decoder.decode(value, { stream: true });
            let idx;
            while ((idx = buffer.indexOf('\n\n')) >= 0) {
              const block = buffer.slice(0, idx);
              buffer = buffer.slice(idx + 2);
              parseSseBlock(block, stream);
            }
          }
        } catch (err) {
          if (err?.name !== 'AbortError') stream.error = err;
        } finally {
          stream.ended = true;
        }
      })();
      return stream.res;
    } catch (err) {
      stream.error = err;
      stream.ended = true;
      return null;
    }
  })();
  return stream;
}

async function waitUntil(fn, label, timeoutMs = 8000, interval = 40) {
  const started = Date.now();
  for (;;) {
    const value = await fn();
    if (value) return value;
    if (Date.now() - started > timeoutMs) throw new Error(`等待超时：${label}`);
    await sleep(interval);
  }
}

function waitSseEvent(stream, predicate, label, timeoutMs = 8000) {
  return waitUntil(() => stream.events.find((event) => predicate(event)), `SSE 事件「${label}」`, timeoutMs);
}

function waitSseEnded(stream, label = 'SSE 流关闭', timeoutMs = 8000) {
  return waitUntil(() => stream.ended, label, timeoutMs);
}

async function waitSseConnected(stream, timeoutMs = 8000) {
  await waitUntil(() => stream.comments.some((c) => c.startsWith('connected')), 'SSE connected 注释', timeoutMs);
  return stream;
}

// ---------------------------------------------------------------------------
// 其它小工具
// ---------------------------------------------------------------------------
const TINY_PNG_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const TINY_PNG = Buffer.from(TINY_PNG_B64, 'base64');

function pngForm(filename = 'dot.png') {
  const form = new FormData();
  form.append('file', new Blob([TINY_PNG], { type: 'image/png' }), filename);
  return form;
}

function txtForm(filename = 'note.txt', content = 'hello push') {
  const form = new FormData();
  form.append('file', new Blob([Buffer.from(content, 'utf8')], { type: 'text/plain' }), filename);
  return form;
}

let mainDb = null;
function openMainDb() {
  return new DatabaseSync(path.join(TMP, 'main', 'moss.db'));
}
function insertEventRow(db, {
  tenantId, userId = null, actorUserId = null, kind = 'message.new', title = '', body = '',
  conversationId = null, messageId = null, data = {}, createdAt = new Date().toISOString(),
}) {
  const info = db.prepare(`INSERT INTO push_events (tenant_id, user_id, actor_user_id, kind, title, body, conversation_id, message_id, data, created_at)
    VALUES (?,?,?,?,?,?,?,?,?,?)`).run(
    tenantId, userId, actorUserId, kind, title, body, conversationId, messageId, JSON.stringify(data), createdAt,
  );
  return Number(info.lastInsertRowid);
}
const hoursAgo = (n) => new Date(Date.now() - n * 3600 * 1000).toISOString();
const daysAgo = (n) => new Date(Date.now() - n * 86400 * 1000).toISOString();

const state = {};

// 当前测试进程使用的 push.js 模块（延迟 import）
let pushMod = null;
const MAIN_DEMO_EMAIL = 'lin@wildway.coffee';
const MAIN_DEMO_PASSWORD = 'wildway123';

async function bodyText(res) {
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* ignore */ }
  return { text, json };
}

// ---------------------------------------------------------------------------
// 主流程
// ---------------------------------------------------------------------------
async function main() {
  await startMockApns();
  const mockBase = `http://127.0.0.1:${mockPort}`;

  // 测试进程自身也需要 APNs 环境变量（模块级单元测试 + 直接调用 createPushService）。
  process.env.MOSS_APNS_KEY_ID = KEY_ID;
  process.env.MOSS_APNS_TEAM_ID = TEAM_ID;
  process.env.MOSS_APNS_KEY = apnsKeyPem;
  process.env.MOSS_APNS_BUNDLE_ID = BUNDLE_ID;
  process.env.MOSS_APNS_HOST_SANDBOX = mockBase;
  process.env.MOSS_APNS_HOST_PRODUCTION = mockBase;

  const mainInst = await startServer('main', {
    MOSS_APNS_KEY_ID: KEY_ID,
    MOSS_APNS_TEAM_ID: TEAM_ID,
    // 故意用转义 \n 的单行形式，覆盖 MOSS_APNS_KEY 的换行还原逻辑
    MOSS_APNS_KEY: apnsKeyPem.replace(/\n/g, '\\n'),
    MOSS_APNS_BUNDLE_ID: BUNDLE_ID,
    MOSS_APNS_HOST_PRODUCTION: mockBase,
    MOSS_APNS_HOST_SANDBOX: mockBase,
    MOSS_PUSH_RETENTION_DAYS: '3',
  });
  mainDb = openMainDb();
  mainDb.exec('PRAGMA busy_timeout = 4000');

  const A = new Client(mainInst.base, 'A');
  const ANON = new Client(mainInst.base, 'anon');

  // =========================================================================
  section('1. 鉴权：推送达标鉴权，401 必须返回 JSON 而非 SSE');

  await check('未登录访问 /api/client/push/status、/devices、/test → 401 JSON { error, code=UNAUTHENTICATED }', async () => {
    const cases = [
      ['GET', '/api/client/push/status', undefined],
      ['POST', '/api/client/push/devices', { platform: 'android', deviceKey: 'valid-key-01' }],
      ['POST', '/api/client/push/test', {}],
    ];
    for (const [method, pathname, body] of cases) {
      const { res, data } = await ANON.json(method, pathname, { body, expect: 401 });
      assert.match(res.headers.get('content-type') || '', /application\/json/);
      assert.equal(data.code, 'UNAUTHENTICATED');
      assert.equal(data.error, '请先登录');
    }
  });

  await check('未登录 / 无效 Bearer 访问 stream、pending、apns-token、unregister → 401 JSON（不是 SSE）', async () => {
    const noAuthStream = await fetch(`${mainInst.base}/api/client/push/stream`);
    assert.equal(noAuthStream.status, 401);
    assert.match(noAuthStream.headers.get('content-type') || '', /application\/json/);
    assert.equal((await noAuthStream.json()).code, 'UNAUTHENTICATED');

    const bad = { authorization: 'Bearer not-a-real-device-token' };
    const pending = await fetch(`${mainInst.base}/api/client/push/pending`, { headers: bad });
    assert.equal(pending.status, 401);
    assert.equal((await pending.json()).code, 'UNAUTHENTICATED');

    const badStream = await fetch(`${mainInst.base}/api/client/push/stream`, { headers: bad });
    assert.equal(badStream.status, 401);
    assert.match(badStream.headers.get('content-type') || '', /application\/json/);
    const badStreamBody = await badStream.json();
    assert.equal(badStreamBody.code, 'UNAUTHENTICATED');

    const badApns = await fetch(`${mainInst.base}/api/client/push/apns-token`, {
      method: 'POST', headers: { ...bad, 'content-type': 'application/json' }, body: JSON.stringify({ token: TOKEN_OK }),
    });
    assert.equal(badApns.status, 401);
    assert.equal((await badApns.json()).code, 'UNAUTHENTICATED');

    const badUnreg = await fetch(`${mainInst.base}/api/client/push/unregister`, { method: 'POST', headers: bad });
    assert.equal(badUnreg.status, 401);
    assert.equal((await badUnreg.json()).code, 'UNAUTHENTICATED');
  });

  await check('未登录访问 /api/events（管理端 SSE）→ 401 JSON', async () => {
    const res = await fetch(`${mainInst.base}/api/events`);
    assert.equal(res.status, 401);
    assert.match(res.headers.get('content-type') || '', /application\/json/);
    assert.equal((await res.json()).code, 'UNAUTHENTICATED');
  });

  // =========================================================================
  section('2. 设备管理（Cookie 会话）：注册 / 列表 / 开关 / 移除 / 重注册 / 上限');

  await check('演示账号登录成功并建立会话 cookie', async () => {
    const { data } = await A.post('/api/auth/login', { email: MAIN_DEMO_EMAIL, password: MAIN_DEMO_PASSWORD }, { expect: 200 });
    assert.ok(A.cookie.length > 0, '登录后应写入 moss_session cookie');
    state.aUserId = data.user.id;
    state.demoTenantId = data.tenant.id;
  });

  await check('GET /status 初始：devices=[]、apnsConfigured=true、retentionDays=3、maxDevices=20、latestSeq=0', async () => {
    const { data } = await A.get('/api/client/push/status', { expect: 200 });
    assert.deepEqual(data.devices, []);
    assert.equal(data.apnsConfigured, true);
    assert.equal(data.retentionDays, 3);
    assert.equal(data.maxDevices, 20);
    assert.equal(data.latestSeq, 0);
  });

  await check('POST /devices（Android）→ 200 返回 device + token + latestSeq + apnsConfigured，且不泄露敏感字段', async () => {
    const { data } = await A.post('/api/client/push/devices', {
      platform: 'android', deviceKey: 'push-test-and1', deviceName: '测试安卓', appVersion: '1.0.0',
    }, { expect: 200 });
    const d = data.device;
    assert.equal(typeof d.id, 'string');
    assert.ok(d.id.length > 0);
    assert.equal(d.platform, 'android');
    assert.equal(d.deviceKey, 'push-test-and1');
    assert.equal(d.deviceName, '测试安卓');
    assert.equal(d.appVersion, '1.0.0');
    assert.equal(d.enabled, true);
    assert.equal(d.apnsRegistered, false);
    assert.equal(d.apnsEnv, 'sandbox');
    assert.equal(d.lastStreamAt, null);
    assert.equal(d.lastError, '');
    assert.ok(typeof d.lastSeenAt === 'string' && !Number.isNaN(Date.parse(d.lastSeenAt)));
    assert.ok(typeof d.createdAt === 'string' && typeof d.updatedAt === 'string');
    assert.equal(data.apnsConfigured, true);
    assert.equal(typeof data.token, 'string');
    assert.equal(data.token.length, 43, 'device token 应为 32 字节 base64url（43 字符）');
    assert.equal(typeof data.latestSeq, 'number');
    // 列表接口不返回 token / hash / apnsToken
    const status = await A.get('/api/client/push/status', { expect: 200 });
    assert.equal(status.data.devices.length, 1);
    const listed = status.data.devices[0];
    assert.equal(listed.id, d.id);
    const listedJson = JSON.stringify(status.data);
    assert.ok(!listedJson.includes(data.token), 'status 不得返回设备 token 明文');
    assert.equal(listed.token, undefined);
    assert.equal(listed.tokenHash, undefined);
    assert.equal(listed.token_hash, undefined);
    assert.equal(listed.apnsToken, undefined);
    assert.equal(listed.apns_token, undefined);
    state.aAndroidToken = data.token;
    state.aAndroidDeviceId = d.id;
    state.aAndroidKey = 'push-test-and1';
  });

  await check('同 deviceKey 重注册：id 不变、token 轮换（旧 token 立即 401）、enabled 恢复 1、名称/版本更新', async () => {
    const oldToken = state.aAndroidToken;
    const oldId = state.aAndroidDeviceId;
    const off = await A.patch(`/api/client/push/devices/${state.aAndroidKey}`, { enabled: false }, { expect: 200 });
    assert.equal(off.data.device.enabled, false);
    const { data } = await A.post('/api/client/push/devices', {
      platform: 'android', deviceKey: state.aAndroidKey, deviceName: '测试安卓二代', appVersion: '1.1.0',
    }, { expect: 200 });
    assert.equal(data.device.id, oldId, '同 deviceKey 重注册应沿用设备 id');
    assert.equal(data.device.enabled, true, '重注册应把 enabled 恢复为 true');
    assert.equal(data.device.deviceName, '测试安卓二代');
    assert.equal(data.device.appVersion, '1.1.0');
    assert.notEqual(data.token, oldToken);
    const oldPending = await fetch(`${mainInst.base}/api/client/push/pending`, { headers: { authorization: `Bearer ${oldToken}` } });
    assert.equal(oldPending.status, 401, '旧 device token 应立即失效');
    const freshPending = await fetch(`${mainInst.base}/api/client/push/pending`, { headers: { authorization: `Bearer ${data.token}` } });
    assert.equal(freshPending.status, 200);
    state.aAndroidToken = data.token;
  });

  await check('注册参数校验：platform/deviceKey/deviceName/appVersion 非法 → 400 VALIDATION_ERROR 且不落库', async () => {
    const cases = [
      { platform: 'windows', deviceKey: 'valid-key-01' },
      { deviceKey: 'valid-key-02' },
      { platform: 'android', deviceKey: 'short' },
      { platform: 'android', deviceKey: 'bad key!!' },
      { platform: 'android', deviceKey: 'x'.repeat(81) },
      { platform: 'android', deviceKey: 'valid-key-03', deviceName: '名'.repeat(61) },
      { platform: 'android', deviceKey: 'valid-key-04', appVersion: 'v'.repeat(31) },
      { platform: 'android', deviceKey: 'valid-key-05', deviceName: 123 },
      { platform: 'android', deviceKey: 'valid-key-06', appVersion: { v: 1 } },
    ];
    for (const body of cases) {
      const { data } = await A.post('/api/client/push/devices', body, { expect: 400 });
      assert.equal(data.code, 'VALIDATION_ERROR', `应返回 VALIDATION_ERROR：${JSON.stringify(body).slice(0, 100)}`);
      assert.ok(typeof data.error === 'string' && data.error.length > 0);
    }
    const status = await A.get('/api/client/push/status', { expect: 200 });
    assert.equal(status.data.devices.length, 1, '校验失败不应写入设备');
  });

  await check('PATCH 校验与开关：空 body/非法类型 → 400；不存在 → 404；停用后 pending 403 PUSH_DISABLED；重新启用恢复；改名生效', async () => {
    const key = state.aAndroidKey;
    const url = `/api/client/push/devices/${key}`;
    for (const body of [{}, { enabled: 'yes' }, { enabled: 1 }, { deviceName: 123 }, { deviceName: '长'.repeat(61) }]) {
      const { data } = await A.patch(url, body, { expect: 400 });
      assert.equal(data.code, 'VALIDATION_ERROR', `PATCH ${JSON.stringify(body).slice(0, 60)} 应 400 VALIDATION_ERROR`);
    }
    const missing = await A.patch('/api/client/push/devices/no-such-device-key', { enabled: false }, { expect: 404 });
    assert.equal(missing.data.code, 'DEVICE_NOT_FOUND');

    const off = await A.patch(url, { enabled: false }, { expect: 200 });
    assert.equal(off.data.device.enabled, false);
    const pendingOff = await fetch(`${mainInst.base}/api/client/push/pending`, { headers: { authorization: `Bearer ${state.aAndroidToken}` } });
    assert.equal(pendingOff.status, 403);
    assert.equal((await pendingOff.json()).code, 'PUSH_DISABLED');
    const streamOff = await fetch(`${mainInst.base}/api/client/push/stream`, { headers: { authorization: `Bearer ${state.aAndroidToken}` } });
    assert.equal(streamOff.status, 403);
    assert.equal((await streamOff.json()).code, 'PUSH_DISABLED');

    const on = await A.patch(url, { enabled: true, deviceName: '测试安卓三号' }, { expect: 200 });
    assert.equal(on.data.device.enabled, true);
    assert.equal(on.data.device.deviceName, '测试安卓三号');
    const pendingOn = await fetch(`${mainInst.base}/api/client/push/pending`, { headers: { authorization: `Bearer ${state.aAndroidToken}` } });
    assert.equal(pendingOn.status, 200);
  });

  await check('DELETE 设备：404 / { ok:true } / token 立即 401（含 stream 返回 JSON）/ 再次 DELETE 404 / 重注册复活且 id 不变', async () => {
    const missing = await A.del('/api/client/push/devices/no-such-key-01', { expect: 404 });
    assert.equal(missing.data.code, 'DEVICE_NOT_FOUND');
    const del = await A.del(`/api/client/push/devices/${state.aAndroidKey}`, { expect: 200 });
    assert.deepEqual(del.data, { ok: true });
    const pending = await fetch(`${mainInst.base}/api/client/push/pending`, { headers: { authorization: `Bearer ${state.aAndroidToken}` } });
    assert.equal(pending.status, 401, 'DELETE 后 token 应 401');
    const stream = await fetch(`${mainInst.base}/api/client/push/stream`, { headers: { authorization: `Bearer ${state.aAndroidToken}` } });
    assert.equal(stream.status, 401);
    assert.match(stream.headers.get('content-type') || '', /application\/json/);
    assert.equal((await stream.json()).code, 'UNAUTHENTICATED');
    const status = await A.get('/api/client/push/status', { expect: 200 });
    assert.equal(status.data.devices.length, 0);
    const again = await A.del(`/api/client/push/devices/${state.aAndroidKey}`, { expect: 404 });
    assert.equal(again.data.code, 'DEVICE_NOT_FOUND');

    const oldId = state.aAndroidDeviceId;
    const { data } = await A.post('/api/client/push/devices', {
      platform: 'android', deviceKey: state.aAndroidKey, deviceName: '测试安卓复活', appVersion: '1.2.0',
    }, { expect: 200 });
    assert.equal(data.device.id, oldId, '删除后同 deviceKey 重注册应复活同一设备 id');
    assert.equal(data.device.enabled, true);
    assert.notEqual(data.token, state.aAndroidToken, '复活应轮换 token');
    const revived = await fetch(`${mainInst.base}/api/client/push/pending`, { headers: { authorization: `Bearer ${data.token}` } });
    assert.equal(revived.status, 200);
    state.aAndroidToken = data.token;
  });

  await check('Android 设备上报 APNs token → 400 NOT_IOS（不写入）', async () => {
    const r = await fetch(`${mainInst.base}/api/client/push/apns-token`, {
      method: 'POST', headers: { authorization: `Bearer ${state.aAndroidToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ token: TOKEN_OK }),
    });
    assert.equal(r.status, 400);
    assert.equal((await r.json()).code, 'NOT_IOS');
    const row = mainDb.prepare('SELECT apns_token FROM push_devices WHERE id=?').get(state.aAndroidDeviceId);
    assert.equal(row.apns_token, '');
  });

  await check('停用状态下 unregister 仍允许（200 {ok:true}、token 失效、设备从列表消失），重复 unregister → 401', async () => {
    const tmp = await A.post('/api/client/push/devices', {
      platform: 'android', deviceKey: 'push-test-unreg-01', deviceName: '临时设备',
    }, { expect: 200 });
    const tmpToken = tmp.data.token;
    const off = await A.patch('/api/client/push/devices/push-test-unreg-01', { enabled: false }, { expect: 200 });
    assert.equal(off.data.device.enabled, false);
    const unreg = await fetch(`${mainInst.base}/api/client/push/unregister`, {
      method: 'POST', headers: { authorization: `Bearer ${tmpToken}` },
    });
    assert.equal(unreg.status, 200);
    assert.deepEqual(await unreg.json(), { ok: true });
    const after = await fetch(`${mainInst.base}/api/client/push/pending`, { headers: { authorization: `Bearer ${tmpToken}` } });
    assert.equal(after.status, 401);
    const again = await fetch(`${mainInst.base}/api/client/push/unregister`, {
      method: 'POST', headers: { authorization: `Bearer ${tmpToken}` },
    });
    assert.equal(again.status, 401);
    const status = await A.get('/api/client/push/status', { expect: 200 });
    assert.equal(status.data.devices.length, 1, '仅 push-test-and1 仍在列表中');
    assert.equal(status.data.devices[0].deviceKey, state.aAndroidKey);
  });

  await check('每用户最多 20 台未吊销设备：第 21 台 409 TOO_MANY_DEVICES；删除一台后可再注册', async () => {
    const CClient = new Client(mainInst.base, 'C');
    const stamp = String(Date.now()).slice(-5);
    const slug = `push-c-${stamp}`;
    const { data: reg } = await CClient.post('/api/auth/register', {
      name: '测试丙', email: `push-c-${Date.now()}@example.com`, password: 'PushC12345678',
      workspaceName: 'C 工作区', slug,
    }, { expect: 201 });
    assert.equal(reg.tenant.slug, slug);
    state.c = { slug, tenantId: reg.tenant.id, userId: reg.user.id, client: CClient, tokens: {} };
    for (let i = 1; i <= 20; i += 1) {
      const key = `c-dev-${String(i).padStart(4, '0')}`;
      const { data } = await CClient.post('/api/client/push/devices', {
        platform: 'android', deviceKey: key, deviceName: `C 设备 ${i}`,
      }, { expect: 200 });
      state.c.tokens[key] = data.token;
    }
    const status = await CClient.get('/api/client/push/status', { expect: 200 });
    assert.equal(status.data.devices.length, 20);
    assert.equal(status.data.maxDevices, 20);

    const over = await CClient.post('/api/client/push/devices', { platform: 'android', deviceKey: 'c-dev-0021' }, { expect: 409 });
    assert.equal(over.data.code, 'TOO_MANY_DEVICES');
    const overAgain = await CClient.post('/api/client/push/devices', { platform: 'android', deviceKey: 'c-dev-0001' }, { expect: 200 });
    assert.equal(overAgain.data.device.deviceKey, 'c-dev-0001', '已有设备重注册不应触发上限');
    state.c.tokens['c-dev-0001'] = overAgain.data.token;

    await CClient.del('/api/client/push/devices/c-dev-0020', { expect: 200 });
    const ok = await CClient.post('/api/client/push/devices', { platform: 'android', deviceKey: 'c-dev-0021' }, { expect: 200 });
    assert.equal(ok.data.device.deviceKey, 'c-dev-0021');
    state.c.tokens['c-dev-0021'] = ok.data.token;
    const status2 = await CClient.get('/api/client/push/status', { expect: 200 });
    assert.equal(status2.data.devices.length, 20);
    state.c.primaryToken = state.c.tokens['c-dev-0001'];
  });

  // =========================================================================
  section('3. 设备 Bearer 接口：APNs token / pending / 参数校验');

  await check('注册 iOS 设备并上报 APNs token：默认 sandbox、入库小写、status 显示 apnsRegistered=true', async () => {
    const { data } = await A.post('/api/client/push/devices', {
      platform: 'ios', deviceKey: 'push-test-ios1', deviceName: '测试 iPhone', appVersion: '1.0.0',
    }, { expect: 200 });
    assert.equal(data.device.platform, 'ios');
    assert.equal(data.device.apnsRegistered, false);
    assert.equal(data.device.apnsEnv, 'sandbox');
    state.aIosToken = data.token;
    state.aIosDeviceId = data.device.id;
    state.aIosKey = 'push-test-ios1';

    const saved = await fetch(`${mainInst.base}/api/client/push/apns-token`, {
      method: 'POST', headers: { authorization: `Bearer ${state.aIosToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ token: TOKEN_OK.toUpperCase() }),
    });
    assert.equal(saved.status, 200);
    assert.deepEqual(await saved.json(), { ok: true, apnsConfigured: true });

    const status = await A.get('/api/client/push/status', { expect: 200 });
    const dev = status.data.devices.find((d) => d.id === state.aIosDeviceId);
    assert.equal(dev.apnsRegistered, true);
    assert.equal(dev.apnsEnv, 'sandbox');
    const row = mainDb.prepare('SELECT apns_token, apns_env FROM push_devices WHERE id=?').get(state.aIosDeviceId);
    assert.equal(row.apns_token, TOKEN_OK, 'apns_token 应以小写十六进制保存');
    assert.equal(row.apns_env, 'sandbox');
  });

  await check('apns-token 校验：token/environment 非法 → 400；跨环境切换 → 400 APNS_ENV_MISMATCH；同环境再次上报 200', async () => {
    const postApns = (bearer, body) => fetch(`${mainInst.base}/api/client/push/apns-token`, {
      method: 'POST', headers: { authorization: `Bearer ${bearer}`, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    for (const bad of [{}, { token: 'a'.repeat(63) }, { token: 'a'.repeat(201) }, { token: 'g'.repeat(64) }, { token: 123 }]) {
      const r = await postApns(state.aIosToken, bad);
      assert.equal(r.status, 400, `非法 token 应 400：${JSON.stringify(bad).slice(0, 50)}`);
      assert.equal((await r.json()).code, 'VALIDATION_ERROR');
    }
    const badEnv = await postApns(state.aIosToken, { token: TOKEN_OK, environment: 'staging' });
    assert.equal(badEnv.status, 400);
    assert.equal((await badEnv.json()).code, 'VALIDATION_ERROR');
    const mismatch = await postApns(state.aIosToken, { token: TOKEN_OK, environment: 'production' });
    assert.equal(mismatch.status, 400);
    const mismatchJson = await mismatch.json();
    assert.equal(mismatchJson.code, 'APNS_ENV_MISMATCH');
    assert.ok(typeof mismatchJson.error === 'string' && mismatchJson.error.length > 0);
    const same = await postApns(state.aIosToken, { token: TOKEN_OK, environment: 'sandbox' });
    assert.equal(same.status, 200);
    assert.deepEqual(await same.json(), { ok: true, apnsConfigured: true });
  });

  await check('pending：默认 since=0 返回 { events:[], latestSeq:0 }；since/limit 非法 → 400 VALIDATION_ERROR', async () => {
    const getPending = (bearer, qs) => fetch(`${mainInst.base}/api/client/push/pending${qs}`, {
      headers: { authorization: `Bearer ${bearer}` },
    });
    const ok = await getPending(state.aIosToken, '');
    assert.equal(ok.status, 200);
    const okJson = await ok.json();
    assert.deepEqual(okJson.events, []);
    assert.equal(okJson.latestSeq, 0);
    for (const qs of ['?since=-1', '?since=abc', '?since=1.5', '?limit=0', '?limit=abc', '?limit=-2']) {
      const r = await getPending(state.aIosToken, qs);
      assert.equal(r.status, 400, `${qs} 应 400`);
      assert.equal((await r.json()).code, 'VALIDATION_ERROR');
    }
  });

  // =========================================================================
  section('4. 访客消息推送事件：SSE 实时 / 事件字段 / 附件摘要 / 测试事件');

  await check('准备：获取访客会话 token，打开 A 的 Android SSE（无 since 不重放历史、响应头符合契约）', async () => {
    const sess = await ANON.get('/api/public/widget/wildway/session', { expect: 200 });
    state.widgetToken = sess.data.token;
    assert.ok(typeof state.widgetToken === 'string' && state.widgetToken.length > 0);

    state.aStream = openSse('/api/client/push/stream', { authorization: state.aAndroidToken });
    const res = await state.aStream.ready;
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type') || '', /^text\/event-stream/);
    assert.equal(res.headers.get('cache-control'), 'no-cache, no-transform');
    assert.equal(res.headers.get('connection'), 'keep-alive');
    assert.equal(res.headers.get('x-accel-buffering'), 'no');
    await waitSseConnected(state.aStream);
    await sleep(200);
    assert.equal(state.aStream.events.length, 0, '无 since/Last-Event-ID 时不应重放历史事件');
    const st = await A.get('/api/client/push/status', { expect: 200 });
    const dev = st.data.devices.find((d) => d.id === state.aAndroidDeviceId);
    assert.ok(dev.lastStreamAt, '建立 SSE 后 lastStreamAt 应写入');
    await sleep(50);
  });

  await check('访客首条消息：产生 conversation.new 事件（SSE id=<seq>、event=push、标题「新对话 · 王小明」、空白折叠、DB 字段正确）', async () => {
    const send = await ANON.post('/api/public/widget/wildway/messages', {
      token: state.widgetToken,
      name: '王小明',
      body: '你好，我想咨询一下  这款咖啡豆的\n\n烘焙日期和价格',
    }, { expect: [200, 201] });
    state.visitorConversationId = send.data.conversationId;
    state.firstMessageId = send.data.message?.id;
    assert.ok(state.visitorConversationId, '应返回 conversationId');
    const ev = await waitSseEvent(state.aStream, (e) => e.json && e.json.kind === 'conversation.new', 'conversation.new');
    assert.equal(ev.event, 'push');
    assert.equal(ev.id, String(ev.json.seq), 'SSE id 行应等于事件 seq');
    const p = ev.json;
    assert.equal(p.kind, 'conversation.new');
    assert.equal(p.title, '新对话 · 王小明');
    assert.equal(p.body, '你好，我想咨询一下 这款咖啡豆的 烘焙日期和价格');
    assert.equal(p.conversationId, state.visitorConversationId);
    assert.equal(p.messageId, state.firstMessageId);
    assert.ok(typeof p.createdAt === 'string' && !Number.isNaN(Date.parse(p.createdAt)));
    assert.equal(p.seq, 1);
    assert.deepEqual(Object.keys(p).sort(), ['body', 'conversationId', 'createdAt', 'data', 'kind', 'messageId', 'seq', 'title'].sort());

    const row = mainDb.prepare('SELECT * FROM push_events WHERE seq=?').get(p.seq);
    assert.equal(row.tenant_id, state.demoTenantId);
    assert.equal(row.user_id, null);
    assert.equal(row.actor_user_id, null);
    assert.equal(row.kind, 'conversation.new');
    assert.equal(row.title, '新对话 · 王小明');
    assert.equal(row.body, '你好，我想咨询一下 这款咖啡豆的 烘焙日期和价格');
    assert.equal(row.conversation_id, state.visitorConversationId);
    assert.equal(row.message_id, state.firstMessageId);
    const data = JSON.parse(row.data);
    assert.equal(data.visitorName, '王小明');
    const count = mainDb.prepare('SELECT COUNT(*) AS c FROM push_events WHERE tenant_id=?').get(state.demoTenantId).c;
    assert.equal(count, 1, '每条访客消息只产生 1 条推送事件（自动回复不产生）');
  });

  await check('访客第二条消息：message.new 事件「新消息 · 王小明」，不复用首条事件；SSE 顺序递增', async () => {
    const send = await ANON.post('/api/public/widget/wildway/messages', {
      token: state.widgetToken, name: '王小明', body: '  ',
    }, { expect: 400 });
    assert.ok(send.data.error);
    const before = state.aStream.events.length;
    await ANON.post('/api/public/widget/wildway/messages', {
      token: state.widgetToken, name: '王小明', body: '顺便问一下有现货吗？',
    }, { expect: [200, 201] });
    const ev = await waitSseEvent(state.aStream, (e) => e.json && e.json.kind === 'message.new' && e.json.messageId !== state.firstMessageId, 'message.new');
    const p = ev.json;
    assert.equal(p.kind, 'message.new');
    assert.equal(p.title, '新消息 · 王小明');
    assert.equal(p.body, '顺便问一下有现货吗？');
    assert.equal(p.conversationId, state.visitorConversationId);
    assert.equal(p.seq, 2);
    assert.equal(ev.id, '2');
    assert.equal(state.aStream.events[before].json.kind, 'message.new', '第二条消息应只追加 1 条新事件');
    const count = mainDb.prepare('SELECT COUNT(*) AS c FROM push_events WHERE tenant_id=?').get(state.demoTenantId).c;
    assert.equal(count, 2);
  });

  await check('附件摘要：纯图片 →「[图片]」；多个文件 →「[附件] N 个文件」；文字+附件 → 文字（附 N 个附件）', async () => {
    const upload = async (form) => {
      const res = await fetch(`${mainInst.base}/api/public/widget/wildway/uploads?token=${encodeURIComponent(state.widgetToken)}`, {
        method: 'POST', body: form,
      });
      const raw = await res.text();
      assert.equal(res.status, 201, `上传应 201：${raw}`);
      return JSON.parse(raw).attachment;
    };
    const img1 = await upload(pngForm('shot-1.png'));
    const img2 = await upload(pngForm('shot-2.png'));
    const txt1 = await upload(txtForm('note-1.txt'));
    const txt2 = await upload(txtForm('note-2.txt'));
    const txt3 = await upload(txtForm('note-3.txt'));
    const txt4 = await upload(txtForm('note-4.txt'));

    const msg1 = await ANON.post('/api/public/widget/wildway/messages', {
      token: state.widgetToken, name: '王小明', body: '', attachments: [img1.id, img2.id],
    }, { expect: [200, 201] });
    const ev1 = await waitSseEvent(state.aStream, (e) => e.json && e.json.messageId === msg1.data.message?.id, '纯图片消息事件');
    assert.equal(ev1.json.body, '[图片]');

    const msg2 = await ANON.post('/api/public/widget/wildway/messages', {
      token: state.widgetToken, name: '王小明', body: '两份文件', attachments: [txt1.id, txt2.id],
    }, { expect: [200, 201] });
    const ev2 = await waitSseEvent(state.aStream, (e) => e.json && e.json.messageId === msg2.data.message?.id, '多文件消息事件');
    assert.equal(ev2.json.body, '两份文件（附 2 个附件）');

    const msg3 = await ANON.post('/api/public/widget/wildway/messages', {
      token: state.widgetToken, name: '王小明', body: '', attachments: [txt3.id],
    }, { expect: [200, 201] });
    const ev3 = await waitSseEvent(state.aStream, (e) => e.json && e.json.messageId === msg3.data.message?.id, '单文件消息事件');
    assert.equal(ev3.json.body, '[附件] 1 个文件');

    // 140 字符截断：132 个汉字 + 1 个附件 → 原文 132 + 「（附 1 个附件）」(9) = 141 → 截掉最后 1 字符
    const longText = '字'.repeat(132);
    const msg4 = await ANON.post('/api/public/widget/wildway/messages', {
      token: state.widgetToken, name: '王小明', body: longText, attachments: [txt4.id],
    }, { expect: [200, 201] });
    const ev4 = await waitSseEvent(state.aStream, (e) => e.json && e.json.messageId === msg4.data.message?.id, '长文本消息事件');
    assert.equal(Array.from(ev4.json.body).length, 140);
    assert.equal(ev4.json.body, `${longText}（附 1 个附件`);

    // 超长纯文本也截到 140
    const msg5 = await ANON.post('/api/public/widget/wildway/messages', {
      token: state.widgetToken, name: '王小明', body: '长'.repeat(200),
    }, { expect: [200, 201] });
    const ev5 = await waitSseEvent(state.aStream, (e) => e.json && e.json.messageId === msg5.data.message?.id, '超长纯文本事件');
    assert.equal(ev5.json.body, '长'.repeat(140));

    // SSE 回放/DB 里的 body 与实时一致
    const row = mainDb.prepare('SELECT body FROM push_events WHERE message_id=?').get(msg4.data.message?.id);
    assert.equal(row.body, `${longText}（附 1 个附件`);
  });

  await check('POST /test：返回 { ok:true, event, delivered } 且 event 经 SSE 推送；管理端 /api/events 收到 push.test', async () => {
    const adminStream = openSse('/api/events', { cookie: A.cookie });
    const adminRes = await adminStream.ready;
    assert.equal(adminRes.status, 200);
    await waitSseConnected(adminStream);

    const before = mockRequests.length;
    const { data } = await A.post('/api/client/push/test', {}, { expect: 200 });
    assert.equal(data.ok, true);
    assert.equal(data.event.kind, 'test');
    assert.equal(data.event.title, 'Moss Desk 推送测试');
    assert.equal(data.event.body, '如果你看到这条通知，说明消息推送已打通。');
    assert.equal(data.event.conversationId, null);
    assert.equal(data.event.messageId, null);
    assert.equal(data.event.userId, undefined, 'event 序列化不应包含 userId');
    assert.ok(data.delivered && typeof data.delivered === 'object');
    assert.equal(data.delivered.streams, 1, 'A 当前有 1 条 SSE 流（Android）');
    assert.equal(data.delivered.apns, 1, 'A 当前有 1 台可用 iOS 设备（TOKEN_OK）');

    const ev = await waitSseEvent(state.aStream, (e) => e.json && e.json.seq === data.event.seq, 'test 事件');
    assert.equal(ev.id, String(data.event.seq));
    assert.equal(ev.json.kind, 'test');
    assert.equal(ev.json.title, 'Moss Desk 推送测试');
    assert.equal(ev.json.body, '如果你看到这条通知，说明消息推送已打通。');
    assert.equal(ev.json.conversationId, null);
    assert.equal(ev.json.messageId, null);
    assert.deepEqual(ev.json.data, {});

    const adminEv = await waitSseEvent(adminStream, (e) => e.event === 'push.test', 'push.test 管理端事件');
    assert.equal(adminEv.json.event.kind, 'test');
    assert.equal(adminEv.json.event.seq, data.event.seq);
    assert.equal(adminEv.json.event.title, 'Moss Desk 推送测试');
    await sleep(200);
    assert.equal(mockRequests.length, before + 1, 'A 的 1 台 iOS 设备应收到 1 次 APNs 请求');
    adminStream.close();
    state.testEventSeq = data.event.seq;
    state.testEventSeqFirst = data.event.seq;
  });

  await check('管理端 /api/events 收到访客消息的 message 事件（Web 桥接据此派发 moss:visitor-message），对应 push 事件同步写入并推送 SSE', async () => {
    const adminStream = openSse('/api/events', { cookie: A.cookie });
    const adminRes = await adminStream.ready;
    assert.equal(adminRes.status, 200);
    await waitSseConnected(adminStream);
    const send = await ANON.post('/api/public/widget/wildway/messages', {
      token: state.widgetToken, name: '王小明', body: '再补一句：支持七天无理由吗？',
    }, { expect: [200, 201] });
    const adminEv = await waitSseEvent(adminStream, (e) => e.event === 'message' && e.json?.message?.author_type === 'visitor', '管理端 message 事件');
    assert.equal(adminEv.json.message.author_type, 'visitor');
    assert.equal(adminEv.json.message.body, '再补一句：支持七天无理由吗？');
    // 对应 push 事件：管理端推送流（A 的 Android）收到 kind=message.new、标题/正文正确的事件
    const msgId = send.data.message?.id || adminEv.json.message.id;
    const pushEv = await waitSseEvent(state.aStream, (e) => e.json && e.json.messageId === msgId, '再补一句的 push 事件');
    assert.equal(pushEv.event, 'push');
    assert.equal(pushEv.json.kind, 'message.new');
    assert.equal(pushEv.json.title, '新消息 · 王小明');
    assert.equal(pushEv.json.body, '再补一句：支持七天无理由吗？');
    adminStream.close();
  });

  // =========================================================================
  section('5. 租户隔离与用户定向：同租户成员互不收到对方定向事件；访客消息广播；actor 过滤；过期事件排除');

  await check('准备：A 邀请 B 加入演示租户；B 注册 Android + iOS（TOKEN_OK2）并各自建立 SSE', async () => {
    const inviteEmail = `push-b-${Date.now()}@example.com`;
    const { data: team } = await A.post('/api/team', { name: '测试乙', email: inviteEmail, role: '客服' }, { expect: 201 });
    assert.ok(team.inviteUrl && team.inviteUrl.includes('/invite/'));
    const inviteToken = team.inviteUrl.split('/invite/')[1];
    const BClient = new Client(mainInst.base, 'B');
    const { data: joined } = await BClient.post(`/api/invites/${inviteToken}/register`, {
      name: '测试乙', password: 'PushB12345678',
    }, { expect: 201 });
    state.bUserId = joined.user.id;
    state.bClient = BClient;

    const and = await BClient.post('/api/client/push/devices', {
      platform: 'android', deviceKey: 'push-test-b-and1', deviceName: 'B 安卓',
    }, { expect: 200 });
    state.bAndroidToken = and.data.token;
    state.bAndroidDeviceId = and.data.device.id;
    const ios = await BClient.post('/api/client/push/devices', {
      platform: 'ios', deviceKey: 'push-test-b-ios1', deviceName: 'B iPhone',
    }, { expect: 200 });
    state.bIosToken = ios.data.token;
    state.bIosDeviceId = ios.data.device.id;
    const saved = await fetch(`${mainInst.base}/api/client/push/apns-token`, {
      method: 'POST', headers: { authorization: `Bearer ${state.bIosToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ token: TOKEN_OK2 }),
    });
    assert.equal(saved.status, 200);
    assert.deepEqual(await saved.json(), { ok: true, apnsConfigured: true });

    state.bStream = openSse('/api/client/push/stream', { authorization: state.bAndroidToken });
    const res = await state.bStream.ready;
    assert.equal(res.status, 200);
    await waitSseConnected(state.bStream);
  });

  await check('B 的 /test：只进 B 的 SSE / B 的 APNs，A 的 SSE 与 pending 不包含；delivered.apns=1', async () => {
    const aBefore = state.aStream.events.length;
    const before = mockRequests.length;
    const { data } = await state.bClient.post('/api/client/push/test', {}, { expect: 200 });
    assert.equal(data.delivered.streams, 1);
    assert.equal(data.delivered.apns, 1);
    const bEv = await waitSseEvent(state.bStream, (e) => e.json && e.json.seq === data.event.seq && e.json.kind === 'test', 'B test 事件');
    assert.equal(bEv.json.kind, 'test');
    await sleep(350);
    assert.ok(!state.aStream.events.some((e) => e.json && e.json.seq === data.event.seq), 'B 的定向 test 事件不应推给 A 的 SSE');
    assert.equal(state.aStream.events.length, aBefore);
    const aPending = await fetch(`${mainInst.base}/api/client/push/pending?since=0`, { headers: { authorization: `Bearer ${state.aAndroidToken}` } });
    const aPendingJson = await aPending.json();
    assert.ok(!aPendingJson.events.some((e) => e.seq === data.event.seq), 'A 的 pending 不应包含 B 的定向事件');
    const bPending = await fetch(`${mainInst.base}/api/client/push/pending?since=0`, { headers: { authorization: `Bearer ${state.bAndroidToken}` } });
    const bPendingJson = await bPending.json();
    assert.ok(bPendingJson.events.every((e) => e.userId === undefined), '事件序列化不应暴露 userId');
    assert.ok(bPendingJson.events.some((e) => e.seq === data.event.seq));
    assert.ok(bPendingJson.events.every((e) => e.kind === 'test' || e.kind === 'message.new' || e.kind === 'conversation.new'));

    const apnsNew = mockRequests.slice(before);
    assert.equal(apnsNew.length, 1, 'B 的 test 只应触发 1 次 APNs（B 的 iOS 设备）');
    assert.equal(apnsNew[0].token, TOKEN_OK2);
    state.bTestSeq = data.event.seq;
  });

  await check('A 的 /test：只进 A 的 SSE / A 的 APNs（TOKEN_OK），B 的 SSE 与 pending 不包含', async () => {
    const bBefore = state.bStream.events.length;
    const before = mockRequests.length;
    const { data } = await A.post('/api/client/push/test', {}, { expect: 200 });
    assert.equal(data.delivered.streams, 1);
    assert.equal(data.delivered.apns, 1);
    const aEv = await waitSseEvent(state.aStream, (e) => e.json && e.json.seq === data.event.seq && e.json.kind === 'test', 'A test 事件');
    assert.equal(aEv.json.body, '如果你看到这条通知，说明消息推送已打通。');
    await sleep(350);
    assert.equal(state.bStream.events.length, bBefore, 'A 的定向 test 事件不应推给 B 的 SSE');
    const bPending = await fetch(`${mainInst.base}/api/client/push/pending?since=0`, { headers: { authorization: `Bearer ${state.bAndroidToken}` } });
    const bPendingJson = await bPending.json();
    assert.ok(!bPendingJson.events.some((e) => e.seq === data.event.seq));
    const apnsNew = mockRequests.slice(before);
    assert.equal(apnsNew.length, 1);
    assert.equal(apnsNew[0].token, TOKEN_OK);
    state.secondTestSeq = data.event.seq;
  });

  await check('访客消息按租户广播：A、B 的 SSE 都收到；两台 iOS 设备（A TOKEN_OK + B TOKEN_OK2）各收到一次；A Android 不触发 APNs', async () => {
    const before = mockRequests.length;
    const send = await ANON.post('/api/public/widget/wildway/messages', {
      token: state.widgetToken, name: '王小明', body: '请问可以开发票吗？',
    }, { expect: [200, 201] });
    const msgId = send.data.message?.id;
    const [aEv, bEv] = await Promise.all([
      waitSseEvent(state.aStream, (e) => e.json && e.json.messageId === msgId, 'A 收到访客消息事件'),
      waitSseEvent(state.bStream, (e) => e.json && e.json.messageId === msgId, 'B 收到访客消息事件'),
    ]);
    assert.equal(aEv.json.seq, bEv.json.seq);
    assert.equal(aEv.json.title, '新消息 · 王小明');
    assert.equal(bEv.json.body, '请问可以开发票吗？');

    await waitUntil(() => mockRequests.length >= before + 2, '两台 iOS 设备收到 APNs 请求');
    await sleep(350);
    const apnsNew = mockRequests.slice(before);
    assert.equal(apnsNew.length, 2, '访客消息应只推给 2 台启用且带 token 的 iOS 设备');
    const tokens = apnsNew.map((r) => r.token).sort();
    assert.deepEqual(tokens, [TOKEN_OK, TOKEN_OK2].sort());
    const pendingA = await (await fetch(`${mainInst.base}/api/client/push/pending?since=0`, { headers: { authorization: `Bearer ${state.aAndroidToken}` } })).json();
    const pendingB = await (await fetch(`${mainInst.base}/api/client/push/pending?since=0`, { headers: { authorization: `Bearer ${state.bAndroidToken}` } })).json();
    assert.ok(pendingA.events.some((e) => e.seq === aEv.json.seq));
    assert.ok(pendingB.events.some((e) => e.seq === aEv.json.seq));
    state.visitorEventSeq = aEv.json.seq;
    state.visitorEventMessageId = msgId;
  });

  await check('actor 过滤：actor=受邀成员 B 的事件，A（普通成员）可见且收 APNs，B 自己不可见且不收 APNs', async () => {
    pushMod = await import('../../server/push.js');
    assert.equal(pushMod.isApnsConfigured(), true, '测试进程 APNs 配置应生效');
    const svc = pushMod.createPushService({ db: mainDb });
    const third = await A.post('/api/client/push/devices', {
      platform: 'ios', deviceKey: 'push-test-ios3', deviceName: 'A 第三台 iOS',
    }, { expect: 200 });
    state.aIos3Token = third.data.token;
    state.aIos3DeviceId = third.data.device.id;
    const saved3 = await fetch(`${mainInst.base}/api/client/push/apns-token`, {
      method: 'POST', headers: { authorization: `Bearer ${state.aIos3Token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ token: TOKEN_OK3 }),
    });
    assert.equal(saved3.status, 200);

    const before = mockRequests.length;
    const result = await svc.createEvent({
      tenantId: state.demoTenantId,
      userId: null,
      actorUserId: state.bUserId,
      kind: 'message.new',
      title: '新消息 · 王小明',
      body: '客服成员 B 在后台回复了访客',
      conversationId: state.visitorConversationId,
      messageId: 'msg-actor-filter-test',
      data: { visitorName: '王小明' },
    }, { awaitApns: true });
    const seq = result.event.seq;
    assert.ok(Number.isInteger(seq) && seq > 0);
    assert.equal(result.event.body, '客服成员 B 在后台回复了访客');
    // 该事件由测试进程直接写入并派发 APNs（SSE 流表在各自进程内，不跨进程断言 SSE）；
    // 可见性通过读取同一 SQLite 文件的 pending 接口验证。
    const pendingA = await (await fetch(`${mainInst.base}/api/client/push/pending?since=0`, { headers: { authorization: `Bearer ${state.aAndroidToken}` } })).json();
    const pendingB = await (await fetch(`${mainInst.base}/api/client/push/pending?since=0`, { headers: { authorization: `Bearer ${state.bAndroidToken}` } })).json();
    assert.ok(pendingA.events.some((e) => e.seq === seq), 'A 的 pending 应包含 actor=B 的事件');
    assert.ok(!pendingB.events.some((e) => e.seq === seq), 'B 的 pending 不应包含 actor=B 的事件');

    const apnsNew = mockRequests.slice(before);
    assert.equal(apnsNew.length, 2, 'APNs 应发给 A 的 2 台 iOS 设备（TOKEN_OK、TOKEN_OK3）');
    const tokens = apnsNew.map((r) => r.token).sort();
    assert.deepEqual(tokens, [TOKEN_OK, TOKEN_OK3].sort());
    assert.ok(!tokens.includes(TOKEN_OK2), 'actor=B 的事件不应发给 B 的 iOS 设备');
    state.actorEventSeq = seq;
  });

  await check('过期事件排除：直接写入 4 天前的旧事件（主实例保留 3 天），pending 与 SSE 回放均不包含', async () => {
    const oldSeq = insertEventRow(mainDb, {
      tenantId: state.demoTenantId, kind: 'message.new', title: '新消息 · 旧事件', body: '这条事件早于保留期',
      conversationId: 'conv-old', messageId: 'msg-old', data: {}, createdAt: daysAgo(4),
    });
    const pending = await (await fetch(`${mainInst.base}/api/client/push/pending?since=0&limit=50`, { headers: { authorization: `Bearer ${state.aAndroidToken}` } })).json();
    assert.ok(!pending.events.some((e) => e.seq === oldSeq), 'pending 不应返回超过保留期的事件');
    assert.ok(pending.latestSeq >= oldSeq);

    const replay = openSse('/api/client/push/stream?since=0', { authorization: state.aAndroidToken });
    assert.equal((await replay.ready).status, 200);
    await waitSseConnected(replay);
    await sleep(350);
    assert.ok(!replay.events.some((e) => e.json && e.json.seq === oldSeq), 'SSE 回放不应包含超过保留期的事件');
    assert.ok(replay.events.length > 0, 'SSE 回放应包含保留期内事件');
    replay.close();
  });

  // =========================================================================
  section('6. SSE 语义：Last-Event-ID / since 优先级 / 参数校验 / last_seen_at / 关流');

  await check('Last-Event-ID 回放：只回放 seq > Last-Event-ID 的事件，且升序、带 id 行', async () => {
    const baseSeq = state.bTestSeq ?? 1;
    const stream = openSse('/api/client/push/stream', {
      authorization: state.aAndroidToken, headers: { 'last-event-id': String(baseSeq) },
    });
    assert.equal((await stream.ready).status, 200);
    await waitSseConnected(stream);
    await sleep(350);
    assert.ok(stream.events.length > 0, 'Last-Event-ID 应触发回放');
    for (const ev of stream.events) {
      assert.ok(ev.json.seq > baseSeq, `回放事件 seq(${ev.json.seq}) 应大于 Last-Event-ID(${baseSeq})`);
      assert.equal(ev.id, String(ev.json.seq));
      assert.equal(ev.event, 'push');
    }
    for (let i = 1; i < stream.events.length; i += 1) {
      assert.ok(stream.events[i].json.seq > stream.events[i - 1].json.seq, '回放应按 seq 升序');
    }
    stream.close();
  });

  await check('?since= 优先于 Last-Event-ID；参数非法 → 400 JSON VALIDATION_ERROR（不是 SSE）', async () => {
    const stream = openSse(`/api/client/push/stream?since=${state.secondTestSeq}`, {
      authorization: state.aAndroidToken, headers: { 'last-event-id': '0' },
    });
    assert.equal((await stream.ready).status, 200);
    await waitSseConnected(stream);
    await sleep(350);
    assert.ok(stream.events.length > 0, 'since 应触发回放');
    assert.ok(stream.events[0].json.seq > state.secondTestSeq, `since=${state.secondTestSeq} 应只回放更新的数据，实际首条 seq=${stream.events[0].json.seq}`);
    stream.close();

    for (const qs of ['?since=-1', '?since=abc', '?since=1.5']) {
      const bad = openSse(`/api/client/push/stream${qs}`, { authorization: state.aAndroidToken });
      const res = await bad.ready;
      assert.equal(res.status, 400, `${qs} 应 400`);
      assert.match(res.headers.get('content-type') || '', /application\/json/);
      const json = await res.json();
      assert.equal(json.code, 'VALIDATION_ERROR');
      assert.ok(typeof json.error === 'string' && json.error.length > 0);
    }
    const badHeader = openSse('/api/client/push/stream', { authorization: state.aAndroidToken, headers: { 'last-event-id': 'abc' } });
    const badRes = await badHeader.ready;
    assert.equal(badRes.status, 400);
    assert.equal((await badRes.json()).code, 'VALIDATION_ERROR');
  });

  await check('无 since / Last-Event-ID 的新连接不重放历史；last_stream_at 更新；15s ping 只在等待后出现', async () => {
    const stream = openSse('/api/client/push/stream', { authorization: state.aAndroidToken });
    assert.equal((await stream.ready).status, 200);
    await waitSseConnected(stream);
    await sleep(400);
    assert.equal(stream.events.length, 0, '新连接不应重放历史事件（只从当前最新 seq 之后开始）');
    const row = mainDb.prepare('SELECT last_stream_at, last_seen_at FROM push_devices WHERE id=?').get(state.aAndroidDeviceId);
    assert.ok(row.last_stream_at && !Number.isNaN(Date.parse(row.last_stream_at)), 'last_stream_at 应更新');
    assert.ok(row.last_seen_at && !Number.isNaN(Date.parse(row.last_seen_at)));
    if (WANT_PING) {
      await waitUntil(() => stream.comments.some((c) => c === 'ping'), 'SSE ping 注释', 18000);
    } else {
      assert.ok(!stream.comments.includes('ping') || WANT_PING, '未等待 15s 时不应出现 ping（可选 MOSS_TEST_PING=1 验证）');
    }
    stream.close();
  });

  await check('PATCH enabled=false 主动关闭该设备 SSE；重新启用后可重建', async () => {
    const stream = openSse('/api/client/push/stream', { authorization: state.aAndroidToken });
    assert.equal((await stream.ready).status, 200);
    await waitSseConnected(stream);
    const off = await A.patch(`/api/client/push/devices/${state.aAndroidKey}`, { enabled: false }, { expect: 200 });
    assert.equal(off.data.device.enabled, false);
    await waitSseEnded(stream, 'PATCH 停用后 SSE 流应被主动关闭');
    const pendingOff = await fetch(`${mainInst.base}/api/client/push/pending`, { headers: { authorization: `Bearer ${state.aAndroidToken}` } });
    assert.equal(pendingOff.status, 403);
    assert.equal((await pendingOff.json()).code, 'PUSH_DISABLED');
    await A.patch(`/api/client/push/devices/${state.aAndroidKey}`, { enabled: true }, { expect: 200 });
    const re = openSse('/api/client/push/stream', { authorization: state.aAndroidToken });
    assert.equal((await re.ready).status, 200);
    await waitSseConnected(re);
    re.close();
  });

  await check('DELETE 设备主动关闭其 SSE；旧 token 立即 401（不可重连）；重注册后恢复', async () => {
    const stream = openSse('/api/client/push/stream', { authorization: state.aAndroidToken });
    assert.equal((await stream.ready).status, 200);
    await waitSseConnected(stream);
    await A.del(`/api/client/push/devices/${state.aAndroidKey}`, { expect: 200 });
    await waitSseEnded(stream, 'DELETE 后 SSE 流应被主动关闭');
    const reconnect = openSse('/api/client/push/stream', { authorization: state.aAndroidToken });
    const res = await reconnect.ready;
    assert.equal(res.status, 401);
    assert.equal((await res.json()).code, 'UNAUTHENTICATED');

    const { data } = await A.post('/api/client/push/devices', {
      platform: 'android', deviceKey: state.aAndroidKey, deviceName: '测试安卓（重注册）', appVersion: '1.3.0',
    }, { expect: 200 });
    state.aAndroidToken = data.token;
    state.aAndroidDeviceId = data.device.id;
    const fresh = openSse('/api/client/push/stream', { authorization: state.aAndroidToken });
    assert.equal((await fresh.ready).status, 200);
    await waitSseConnected(fresh);
    fresh.close();
  });

  await check('unregister 主动关闭该设备 SSE；之后 stream 返回 401 JSON', async () => {
    const stream = openSse('/api/client/push/stream', { authorization: state.aAndroidToken });
    assert.equal((await stream.ready).status, 200);
    await waitSseConnected(stream);
    const unreg = await fetch(`${mainInst.base}/api/client/push/unregister`, {
      method: 'POST', headers: { authorization: `Bearer ${state.aAndroidToken}` },
    });
    assert.equal(unreg.status, 200);
    await waitSseEnded(stream, 'unregister 后 SSE 流应被主动关闭');
    const res = openSse('/api/client/push/stream', { authorization: state.aAndroidToken });
    const bad = await res.ready;
    assert.equal(bad.status, 401);
    assert.match(bad.headers.get('content-type') || '', /application\/json/);
    assert.equal((await bad.json()).code, 'UNAUTHENTICATED');
    const { data } = await A.post('/api/client/push/devices', {
      platform: 'android', deviceKey: state.aAndroidKey, deviceName: '测试安卓（二次复活）', appVersion: '1.4.0',
    }, { expect: 200 });
    state.aAndroidToken = data.token;
    state.aAndroidDeviceId = data.device.id;
  });

  // =========================================================================
  section('7. APNs：JWT / headers / payload / 410 清理 / 失败处理 / 停用与 token 清空');

  await check('APNs 请求头：POST /3/device/<token>、authorization=bearer <ES256 JWT>、apns-topic、push-type=alert、priority=10、expiration、content-type', async () => {
    // 触发一次访客消息，检查最新 APNs 请求
    const before = mockRequests.length;
    const send = await ANON.post('/api/public/widget/wildway/messages', {
      token: state.widgetToken, name: '王小明', body: 'APNs 头校验消息',
    }, { expect: [200, 201] });
    const msgId = send.data.message?.id;
    await waitUntil(() => mockRequests.length >= before + 3, '3 台 iOS 设备的 APNs 请求', 9000);
    const fresh = mockRequests.slice(before);
    assert.equal(fresh.length, 3);
    const expectedSeq = mainDb.prepare('SELECT seq FROM push_events WHERE message_id=?').get(msgId).seq;
    for (const req of fresh) {
      assert.match(req.path, /^\/3\/device\/[0-9a-f]{64}$/, 'APNs 路径应为 /3/device/<hex token>');
      assert.equal(req.headers[':method'], 'POST');
      assert.equal(req.headers['content-type'], 'application/json');
      assert.equal(req.headers['apns-topic'], BUNDLE_ID);
      assert.equal(req.headers['apns-push-type'], 'alert');
      assert.equal(req.headers['apns-priority'], '10');
      assert.ok(/^\d+$/.test(req.headers['apns-expiration'] || ''), 'apns-expiration 应为秒级时间戳');
      assert.match(req.headers.authorization || '', /^bearer [A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/, 'authorization 应为 bearer <JWT>');
      assert.ok(req.json && typeof req.json === 'object');
      assert.equal(req.json.kind, 'message.new');
      assert.equal(req.json.seq, expectedSeq, 'APNs 负载中的 seq 应对应刚创建的推送事件');
      assert.equal(req.json.messageId, msgId);
      assert.equal(req.json.conversationId, state.visitorConversationId);
      assert.equal(req.json.url, `/?c=${encodeURIComponent(state.visitorConversationId)}`);
      assert.equal(req.json.aps.alert.title, '新消息 · 王小明');
      assert.equal(req.json.aps.alert.body, 'APNs 头校验消息');
      assert.equal(req.json.aps.sound, 'default');
      assert.equal(req.json.aps['thread-id'], state.visitorConversationId);
    }
    const expiration = Number(fresh[0].headers['apns-expiration']);
    const nowSec = Math.floor(Date.now() / 1000);
    assert.ok(expiration > nowSec && expiration <= nowSec + 3700, 'apns-expiration 应约为当前时间 + 3600s');
  });

  await check('APNs JWT 校验：ES256 签名可用公钥验证；header alg/kid、payload iss/iat 正确；同一进程内复用同一 JWT', async () => {
    const fresh = mockRequests.slice().reverse();
    assert.ok(fresh.length >= 3);
    const seen = new Set();
    for (const req of fresh.slice(0, 3)) {
      const jwt = String(req.headers.authorization || '').replace(/^bearer\s+/i, '');
      const parts = jwt.split('.');
      assert.equal(parts.length, 3, 'JWT 应为三段式');
      const [headerB64, payloadB64, sigB64] = parts;
      const header = JSON.parse(Buffer.from(headerB64, 'base64url').toString('utf8'));
      const payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
      assert.equal(header.alg, 'ES256');
      assert.equal(header.kid, KEY_ID);
      assert.equal(payload.iss, TEAM_ID);
      assert.ok(Number.isInteger(payload.iat));
      const nowSec = Math.floor(Date.now() / 1000);
      assert.ok(Math.abs(payload.iat - nowSec) < 120, `iat(${payload.iat}) 应接近当前时间(${nowSec})`);
      const ok = crypto.verify('sha256', Buffer.from(`${headerB64}.${payloadB64}`), {
        key: apnsPublicKey, dsaEncoding: 'ieee-p1363',
      }, Buffer.from(sigB64, 'base64url'));
      assert.equal(ok, true, 'JWT 签名应可用对应公钥验证通过');
      seen.add(jwt);
    }
    assert.equal(seen.size, 1, '同一进程内多次请求应复用缓存 JWT');
  });

  await check('APNs payload：访客事件（thread-id=会话、url=/?c=…）与 /test（thread-id=moss、url=/、conversationId=null）', async () => {
    const before = mockRequests.length;
    const { data } = await A.post('/api/client/push/test', {}, { expect: 200 });
    await waitUntil(() => mockRequests.length >= before + 2, 'test 的 APNs 请求', 9000);
    const fresh = mockRequests.slice(before);
    assert.equal(fresh.length, 2, 'A 的 2 台 iOS 设备（TOKEN_OK、TOKEN_OK3）');
    const okReq = fresh.find((r) => r.token === TOKEN_OK);
    assert.ok(okReq, '应有发给 TOKEN_OK 的请求');
    assert.equal(okReq.json.kind, 'test');
    assert.equal(okReq.json.aps.alert.title, 'Moss Desk 推送测试');
    assert.equal(okReq.json.aps.alert.body, '如果你看到这条通知，说明消息推送已打通。');
    assert.equal(okReq.json.seq, data.event.seq);
    assert.equal(okReq.json.conversationId, null);
    assert.equal(okReq.json.messageId, null);
    assert.equal(okReq.json.url, '/');
    assert.equal(okReq.json.aps['thread-id'], 'moss');
    assert.equal(okReq.json.aps.alert.title, 'Moss Desk 推送测试');
    assert.equal(okReq.json.aps.alert.body, '如果你看到这条通知，说明消息推送已打通。');
    state.lastTestEventSeq = data.event.seq;
  });

  await check('410 Unregistered：清空该设备 apns_token、last_error 记录「HTTP 410 Unregistered」，后续事件不再向它发送', async () => {
    // 注册第三台 A 的 iOS 设备并上报会被 APNs 返回 410 Unregistered 的 token
    const unregDev = await A.post('/api/client/push/devices', {
      platform: 'ios', deviceKey: 'push-test-ios-410', deviceName: '410 iPhone',
    }, { expect: 200 });
    state.aIos410Token = unregDev.data.token;
    state.aIos410DeviceId = unregDev.data.device.id;
    const saved = await fetch(`${mainInst.base}/api/client/push/apns-token`, {
      method: 'POST', headers: { authorization: `Bearer ${state.aIos410Token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ token: TOKEN_UNREG }),
    });
    assert.equal(saved.status, 200);
    const before = mockRequests.length;
    await A.post('/api/client/push/test', {}, { expect: 200 });
    // A 的 iOS 设备：TOKEN_OK、TOKEN_OK3、TOKEN_UNREG → 3 次请求
    await waitUntil(() => mockRequests.length >= before + 3, '含 410 设备的 APNs 请求', 9000);
    await sleep(300);
    const fresh = mockRequests.slice(before);
    assert.equal(fresh.length, 3);
    assert.ok(fresh.some((r) => r.token === TOKEN_UNREG), '应尝试向 TOKEN_UNREG 发送');
    const row = mainDb.prepare('SELECT apns_token, apns_env, last_error FROM push_devices WHERE id=?').get(state.aIos410DeviceId);
    assert.equal(row.apns_token, '', '410 后应清空 apns_token');
    assert.equal(row.apns_env, 'sandbox');
    assert.match(row.last_error, /410/);
    assert.match(row.last_error, /Unregistered/);
    const status = await A.get('/api/client/push/status', { expect: 200 });
    const dev = status.data.devices.find((d) => d.id === state.aIos410DeviceId);
    assert.equal(dev.apnsRegistered, false, '410 后 apnsRegistered 应为 false');
    assert.ok(dev.lastError.includes('Unregistered'));

    const before2 = mockRequests.length;
    await A.post('/api/client/push/test', {}, { expect: 200 });
    await waitUntil(() => mockRequests.length >= before2 + 2, '清空 token 后的 APNs 请求', 9000);
    await sleep(350);
    const fresh2 = mockRequests.slice(before2);
    assert.equal(fresh2.length, 2, '清空 token 的设备不应再收到 APNs 请求');
    assert.ok(!fresh2.some((r) => r.token === TOKEN_UNREG));
  });

  await check('500 失败：保留 apns_token、last_error 记录「HTTP 500 InternalServerError」；再次上报可用 token 后成功且 last_error 清空', async () => {
    // 注册第二台 A 的 iOS 设备（TOKEN_ERR），触发 /test → 500
    const errDev = await A.post('/api/client/push/devices', {
      platform: 'ios', deviceKey: 'push-test-ios-err', deviceName: '会失败的 iPhone',
    }, { expect: 200 });
    state.aIosErrToken = errDev.data.token;
    state.aIosErrDeviceId = errDev.data.device.id;
    const saved = await fetch(`${mainInst.base}/api/client/push/apns-token`, {
      method: 'POST', headers: { authorization: `Bearer ${state.aIosErrToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ token: TOKEN_ERR }),
    });
    assert.equal(saved.status, 200);
    const before = mockRequests.length;
    const { data } = await A.post('/api/client/push/test', {}, { expect: 200 });
    await waitUntil(() => mockRequests.length >= before + 3, '含 500 设备的 APNs 请求', 9000);
    await sleep(300);
    let row = mainDb.prepare('SELECT apns_token, last_error FROM push_devices WHERE id=?').get(state.aIosErrDeviceId);
    assert.equal(row.apns_token, TOKEN_ERR, '500 不应清空 apns_token');
    assert.match(row.last_error, /500/);
    assert.match(row.last_error, /InternalServerError/);

    // 410 设备状态仍保留；A 的 status 里能看到 lastError
    const status = await A.get('/api/client/push/status', { expect: 200 });
    const errView = status.data.devices.find((d) => d.id === state.aIosErrDeviceId);
    assert.equal(errView.apnsRegistered, true);
    assert.ok(errView.lastError.includes('InternalServerError'));

    // 更换为可用 token 后成功，last_error 清空
    const resaved = await fetch(`${mainInst.base}/api/client/push/apns-token`, {
      method: 'POST', headers: { authorization: `Bearer ${state.aIosErrToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ token: TOKEN_OK3 }),
    });
    assert.equal(resaved.status, 200);
    const before2 = mockRequests.length;
    await A.post('/api/client/push/test', {}, { expect: 200 });
    await waitUntil(() => {
      const r = mainDb.prepare('SELECT last_error FROM push_devices WHERE id=?').get(state.aIosErrDeviceId);
      return r && r.last_error === '';
    }, 'APNs 成功推送后 last_error 清空', 9000);
    await waitUntil(() => mockRequests.length >= before2 + 3, '更换 token 后的 APNs 请求', 9000);
    await sleep(300);
    row = mainDb.prepare('SELECT apns_token, last_error FROM push_devices WHERE id=?').get(state.aIosErrDeviceId);
    assert.equal(row.apns_token, TOKEN_OK3);
    assert.equal(row.last_error, '', 'APNs 成功推送后应清空 last_error');
  });

  await check('停用中的 iOS 设备（禁用前已上报 TOKEN_DIS）不会收到 APNs；对访客消息/测试事件均无请求', async () => {
    const dis = await A.post('/api/client/push/devices', {
      platform: 'ios', deviceKey: 'push-test-ios-disabled', deviceName: '已停用 iPhone',
    }, { expect: 200 });
    state.aIosDisToken = dis.data.token;
    state.aIosDisDeviceId = dis.data.device.id;
    const saved = await fetch(`${mainInst.base}/api/client/push/apns-token`, {
      method: 'POST', headers: { authorization: `Bearer ${state.aIosDisToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ token: TOKEN_DIS }),
    });
    assert.equal(saved.status, 200);
    await A.patch('/api/client/push/devices/push-test-ios-disabled', { enabled: false }, { expect: 200 });
    const before = mockRequests.length;
    await A.post('/api/client/push/test', {}, { expect: 200 });
    await ANON.post('/api/public/widget/wildway/messages', {
      token: state.widgetToken, name: '王小明', body: '停用设备不应收到通知',
    }, { expect: [200, 201] });
    await sleep(700);
    const fresh = mockRequests.slice(before);
    assert.ok(!fresh.some((r) => r.token === TOKEN_DIS), '停用设备不应收到任何 APNs 请求');
    const row = mainDb.prepare('SELECT apns_token, enabled FROM push_devices WHERE id=?').get(state.aIosDisDeviceId);
    assert.equal(row.enabled, 0);
    assert.equal(row.apns_token, TOKEN_DIS, '停用设备保留已上报 token');
  });

  // =========================================================================
  section('8. 保留期 / 事件上限 / 分页 / 回放上限 50 / reset 清理');

  await check('C 租户造数：1 条 10 天前事件 + 505 条批量事件；访客消息触发清理后剩 500 条（最旧被删、过期被删）', async () => {
    const { client: CClient, tenantId, slug } = state.c;
    const oldSeq = insertEventRow(mainDb, {
      tenantId, kind: 'message.new', title: '过期', body: '10 天前', createdAt: daysAgo(10),
    });
    mainDb.exec('BEGIN');
    const stmt = mainDb.prepare('INSERT INTO push_events (tenant_id, user_id, actor_user_id, kind, title, body, conversation_id, message_id, data, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)');
    const baseRow = { userId: null, actorUserId: null, kind: 'message.new' };
    const nowIsoStr = new Date().toISOString();
    for (let i = 1; i <= 505; i += 1) {
      stmt.run(tenantId, baseRow.userId, baseRow.actorUserId, baseRow.kind, `批量 ${String(i).padStart(3, '0')}`, `bulk-${i}`, 'conv-bulk', `msg-bulk-${i}`, '{}', nowIsoStr);
    }
    mainDb.exec('COMMIT');
    assert.equal(mainDb.prepare('SELECT COUNT(*) AS c FROM push_events WHERE tenant_id=?').get(tenantId).c, 506);

    // 通过 C 默认网站发一条访客消息 → 产生事件 → 触发 cleanupEvents
    const sess = await CClient.get(`/api/public/widget/${slug}/session`, { expect: 200 });
    state.c.visitorToken = sess.data.token;
    const send = await CClient.post(`/api/public/widget/${slug}/messages`, {
      token: state.c.visitorToken, name: '丙访客', body: '触发清理',
    }, { expect: [200, 201] });
    state.c.visitorMessageId = send.data.message?.id;
    state.c.visitorSeq = mainDb.prepare('SELECT MAX(seq) AS seq FROM push_events WHERE tenant_id=?').get(tenantId).seq;

    const count = mainDb.prepare('SELECT COUNT(*) AS c FROM push_events WHERE tenant_id=?').get(tenantId).c;
    assert.equal(count, 500, '清理后应保留 500 条事件');
    assert.ok(!mainDb.prepare('SELECT 1 FROM push_events WHERE seq=?').get(oldSeq), '超过保留期的事件应被删除');
    const minSeq = mainDb.prepare('SELECT MIN(seq) AS s FROM push_events WHERE tenant_id=?').get(tenantId).s;
    assert.ok(minSeq > oldSeq + 1, '最旧的批量事件应被裁掉，最小 seq 应大于旧事件之后的起点');
    const newest = mainDb.prepare('SELECT seq, kind FROM push_events WHERE tenant_id=? ORDER BY seq DESC LIMIT 1').get(tenantId);
    assert.equal(newest.kind, 'conversation.new');
    assert.equal(newest.seq, state.c.visitorSeq);
  });

  await check('C 租户 pending 分页：默认 20 条升序；limit=50 取 50；limit=999 截到 50；since 过滤生效', async () => {
    const { primaryToken, visitorSeq } = state.c;
    const getPending = async (qs) => {
      const r = await fetch(`${mainInst.base}/api/client/push/pending${qs}`, { headers: { authorization: `Bearer ${primaryToken}` } });
      assert.equal(r.status, 200);
      return r.json();
    };
    const def = await getPending('');
    assert.equal(def.events.length, 20);
    assert.equal(def.latestSeq, visitorSeq);
    for (let i = 1; i < def.events.length; i += 1) assert.ok(def.events[i].seq > def.events[i - 1].seq);
    assert.ok(def.events.every((e) => e.seq > 0));

    const fifty = await getPending('?limit=50');
    assert.equal(fifty.events.length, 50);
    assert.ok(fifty.events.every((e) => e.kind !== 'test'), 'C 的 pending 不应包含 A/B 的事件');

    const capped = await getPending('?limit=999');
    assert.equal(capped.events.length, 50);
    assert.equal(capped.events[capped.events.length - 1].seq, visitorSeq);

    const since = await getPending(`?since=${visitorSeq - 5}&limit=50`);
    assert.equal(since.events.length, 5);
    assert.ok(since.events.every((e) => e.seq > visitorSeq - 5));
    assert.equal(since.events[since.events.length - 1].seq, visitorSeq);

    const none = await getPending(`?since=${visitorSeq}`);
    assert.equal(none.events.length, 0);
    assert.equal(none.latestSeq, visitorSeq);
  });

  await check('C 租户 SSE 回放上限：?since=0 恰好回放 50 条（最早的被截掉、最新一条在末尾、首条 seq=bulkStart+5）', async () => {
    const { slug, primaryToken, visitorSeq } = state.c;
    const replay = openSse('/api/client/push/stream?since=0', { authorization: primaryToken });
    assert.equal((await replay.ready).status, 200);
    await waitSseConnected(replay);
    await waitUntil(() => replay.events.length >= 50, '50 条回放事件', 9000);
    await sleep(350);
    assert.equal(replay.events.length, 50, 'SSE 回放最多 50 条');
    for (let i = 1; i < replay.events.length; i += 1) assert.ok(replay.events[i].json.seq > replay.events[i - 1].json.seq);
    assert.equal(replay.events[49].json.seq, visitorSeq);
    assert.equal(replay.events[49].json.kind, 'conversation.new');
    assert.equal(replay.events[49].json.messageId, state.c.visitorMessageId);
    assert.equal(replay.events[49].json.title, '新对话 · 丙访客');
    assert.equal(replay.events[49].json.body, '触发清理');
    const minReplaySeq = replay.events[0].json.seq;
    assert.equal(minReplaySeq, visitorSeq - 49, '回放取的是最新 50 条（最早 5 条被截掉）');
    const live = openSse('/api/client/push/stream', { authorization: primaryToken });
    assert.equal((await live.ready).status, 200);
    await waitSseConnected(live);
    await sleep(300);
    assert.equal(live.events.length, 0, '无 since 的新连接不应回放');
    live.close();
    replay.close();
    assert.ok(slug.length > 0);
  });

  await check('POST /api/reset 清空 push_events 但保留 push_devices；Cookie 会话保持有效，设备可继续使用', async () => {
    const { payload, client: CClient, primaryToken, tenantId } = state.c;
    const beforeDevices = mainDb.prepare('SELECT COUNT(*) AS c FROM push_devices WHERE tenant_id=? AND revoked_at IS NULL').get(tenantId).c;
    assert.equal(beforeDevices, 20);
    assert.equal(mainDb.prepare('SELECT COUNT(*) AS c FROM push_devices WHERE tenant_id=?').get(tenantId).c, 21, '含 1 台已吊销设备');
    await CClient.post('/api/reset', {}, { expect: 200 });
    const events = mainDb.prepare('SELECT COUNT(*) AS c FROM push_events WHERE tenant_id=?').get(tenantId).c;
    assert.equal(events, 0, 'reset 应清空 push_events');
    const devices = mainDb.prepare('SELECT COUNT(*) AS c FROM push_devices WHERE tenant_id=? AND revoked_at IS NULL').get(tenantId).c;
    assert.equal(devices, 20, 'reset 应保留 push_devices');
    const status = await CClient.get('/api/client/push/status', { expect: 200 });
    assert.equal(status.data.devices.length, 20);
    assert.equal(status.data.latestSeq, 0);
    const pending = await (await fetch(`${mainInst.base}/api/client/push/pending?since=0`, { headers: { authorization: `Bearer ${primaryToken}` } })).json();
    assert.deepEqual(pending.events, []);
    assert.equal(pending.latestSeq, 0);
    // 设备 token 仍有效（未吊销/未停用）
    const stream = openSse('/api/client/push/stream', { authorization: primaryToken });
    assert.equal((await stream.ready).status, 200);
    await waitSseConnected(stream);
    stream.close();
    assert.ok(payload === undefined);
  });

  // =========================================================================
  section('9. push.js 模块级单元检查（直接 import，不经过 HTTP）');

  await check('保留期 / 文本折叠与截断 / 标题 / payload / JWT 缓存', async () => {
    assert.ok(pushMod, 'push.js 应已加载');
    const { buildVisitorPushBody, truncatePushText, buildVisitorPushTitle, buildApnsPayload, getApnsJwt, resetApnsJwtCache, getApnsConfig, foldPushText, visitorDisplayName, PUSH_EVENT_BODY_MAX } = pushMod;
    assert.equal(PUSH_EVENT_BODY_MAX, 140);
    assert.equal(foldPushText('  a \n\n b\t c  '), 'a b c');
    assert.equal(truncatePushText('一二三', 2), '一二');
    assert.equal(truncatePushText('😀😀😀', 2), '😀😀', '截断应按 code point 而不是 UTF-16 码元');
    assert.equal(Array.from(truncatePushText('😀'.repeat(200))).length, 140);

    assert.equal(buildVisitorPushBody({ text: '', attachments: [] }), '');
    assert.equal(buildVisitorPushBody({ text: '  你好  ', attachments: [] }), '你好');
    assert.equal(buildVisitorPushBody({ text: '', attachments: [{ mime: 'image/png', kind: 'image' }] }), '[图片]');
    assert.equal(buildVisitorPushBody({ text: '', attachments: [{ mime: 'image/png' }, { kind: 'image' }] }), '[图片]');
    assert.equal(buildVisitorPushBody({ text: '', attachments: [{ mime: 'text/plain' }, { mime: 'application/pdf' }] }), '[附件] 2 个文件');
    assert.equal(buildVisitorPushBody({ text: '', attachments: [{ mime: 'text/plain' }, { mime: 'image/png' }] }), '[附件] 2 个文件', '混合附件按文件计数');
    assert.equal(buildVisitorPushBody({ text: '你好', attachments: [{ mime: 'image/png' }] }), '你好（附 1 个附件）');
    assert.equal(buildVisitorPushBody({ text: '字'.repeat(131), attachments: [{ mime: 'text/plain' }] }), `${'字'.repeat(131)}（附 1 个附件）`, '正好 140 不截断');
    assert.equal(buildVisitorPushBody({ text: '字'.repeat(132), attachments: [{ mime: 'text/plain' }] }), `${'字'.repeat(132)}（附 1 个附件`, '141 截到 140');
    assert.equal(buildVisitorPushBody({ text: 'x'.repeat(300), attachments: [] }), 'x'.repeat(140));

    assert.equal(buildVisitorPushTitle(true, '王小明'), '新对话 · 王小明');
    assert.equal(buildVisitorPushTitle(false, '王小明'), '新消息 · 王小明');
    assert.equal(buildVisitorPushTitle(false, ''), '新消息 · 访客');
    assert.equal(buildVisitorPushTitle(true, ''), '新对话 · 访客');
    assert.equal(visitorDisplayName({ name: '  王小明  ' }), '王小明');
    assert.equal(visitorDisplayName({ name: '网站访客' }), '网站访客');
    assert.equal(visitorDisplayName({ name: '   ' }), '访客');
    assert.equal(visitorDisplayName(null), '访客');

    const payload = buildApnsPayload({ seq: 7, kind: 'message.new', title: 'T', body: 'B', conversationId: 'c 1', messageId: 'm1' });
    assert.deepEqual(payload, {
      aps: { alert: { title: 'T', body: 'B' }, sound: 'default', 'thread-id': 'c 1' },
      kind: 'message.new', seq: 7, conversationId: 'c 1', messageId: 'm1', url: '/?c=c%201',
    });
    assert.deepEqual(buildApnsPayload({ seq: 1, kind: 'test', title: 'T', body: 'B' }), {
      aps: { alert: { title: 'T', body: 'B' }, sound: 'default', 'thread-id': 'moss' },
      kind: 'test', seq: 1, conversationId: null, messageId: null, url: '/',
    });

    const config = getApnsConfig();
    assert.ok(config, '测试进程应能读取 APNs 配置');
    assert.equal(config.bundleId, BUNDLE_ID);
    resetApnsJwtCache();
    const t0 = 1_700_000_000_000;
    const jwt1 = getApnsJwt(config, t0);
    const jwt2 = getApnsJwt(config, t0 + 60_000);
    assert.equal(jwt1, jwt2, '40 分钟窗口内应复用同一 JWT');
    const jwt3 = getApnsJwt(config, t0 + 41 * 60_000);
    assert.notEqual(jwt1, jwt3, '超过 40 分钟后应重新签发 JWT');
    const parts = jwt3.split('.');
    const h = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8'));
    const p = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
    assert.deepEqual(h, { alg: 'ES256', kid: KEY_ID });
    assert.equal(p.iss, TEAM_ID);
    assert.equal(p.iat, Math.floor((t0 + 41 * 60_000) / 1000));
    assert.equal(crypto.verify('sha256', Buffer.from(`${parts[0]}.${parts[1]}`), { key: apnsPublicKey, dsaEncoding: 'ieee-p1363' }, Buffer.from(parts[2], 'base64url')), true);
  });

  await check('sendApnsNotification：200 / 410 / 500 / TOKEN_MISSING / 未配置 的返回形状（永不抛）', async () => {
    const { sendApnsNotification, getApnsConfig } = pushMod;
    const config = getApnsConfig();
    assert.ok(config);
    const ok = await sendApnsNotification({ apnsToken: TOKEN_OK, environment: 'sandbox', payload: { aps: { alert: { title: 't', body: 'b' } }, kind: 'test', seq: 1 } });
    assert.equal(ok.ok, true);
    assert.equal(ok.status, 200);
    const gone = await sendApnsNotification({ apnsToken: TOKEN_UNREG, environment: 'sandbox', payload: { aps: { alert: { title: 't', body: 'b' } }, kind: 'test', seq: 1 } });
    assert.equal(gone.ok, false);
    assert.equal(gone.status, 410);
    assert.equal(gone.reason, 'Unregistered');
    const err = await sendApnsNotification({ apnsToken: TOKEN_ERR, environment: 'sandbox', payload: { aps: { alert: { title: 't', body: 'b' } }, kind: 'test', seq: 1 } });
    assert.equal(err.ok, false);
    assert.equal(err.status, 500);
    assert.equal(err.reason, 'InternalServerError');
    const missing = await sendApnsNotification({ apnsToken: '', environment: 'sandbox', payload: { aps: { alert: { title: 't', body: 'b' } }, kind: 'test', seq: 1 } });
    assert.equal(missing.ok, false);
    assert.equal(missing.reason, 'APNS_TOKEN_MISSING');

    const savedEnv = { ...process.env };
    const savedKey = process.env.MOSS_APNS_KEY;
    const savedPath = process.env.MOSS_APNS_KEY_PATH;
    try {
      process.env.MOSS_APNS_KEY_ID = '';
      process.env.MOSS_APNS_TEAM_ID = '';
      process.env.MOSS_APNS_KEY = '';
      process.env.MOSS_APNS_KEY_PATH = '';
      const unconf = await sendApnsNotification({ apnsToken: TOKEN_OK, environment: 'sandbox', payload: { aps: { alert: { title: 't', body: 'b' } } } });
      assert.equal(unconf.ok, false);
      assert.equal(unconf.status, 0);
      assert.equal(unconf.reason, 'APNS_NOT_CONFIGURED');
    } finally {
      process.env.MOSS_APNS_KEY_ID = savedEnv.MOSS_APNS_KEY_ID || '';
      process.env.MOSS_APNS_TEAM_ID = savedEnv.MOSS_APNS_TEAM_ID || '';
      process.env.MOSS_APNS_KEY = savedKey || '';
      process.env.MOSS_APNS_KEY_PATH = savedPath || '';
    }
  });

  // =========================================================================
  section('10. 未配置 APNs 的实例（plain）：apnsConfigured=false、默认 7 天保留、SSE 与测试接口正常');

  await check('plain 实例：status.apnsConfigured=false、retentionDays=7；apns-token 可保存但 apnsConfigured=false；/test 不产生 APNs 请求', async () => {
    const plainInst = await startServer('plain', {});
    const PA = new Client(plainInst.base, 'PA');
    const PAN = new Client(plainInst.base, 'PANON');
    await PA.post('/api/auth/login', { email: MAIN_DEMO_EMAIL, password: MAIN_DEMO_PASSWORD }, { expect: 200 });
    const status = await PA.get('/api/client/push/status', { expect: 200 });
    assert.equal(status.data.apnsConfigured, false);
    assert.equal(status.data.retentionDays, 7);

    const dev = await PA.post('/api/client/push/devices', { platform: 'ios', deviceKey: 'plain-ios-01', deviceName: 'plain iPhone' }, { expect: 200 });
    assert.equal(dev.data.apnsConfigured, false);
    state.plainIosToken = dev.data.token;
    const saved = await fetch(`${plainInst.base}/api/client/push/apns-token`, {
      method: 'POST', headers: { authorization: `Bearer ${state.plainIosToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ token: TOKEN_OK3 }),
    });
    assert.equal(saved.status, 200);
    assert.deepEqual(await saved.json(), { ok: true, apnsConfigured: false });

    const stream = openSse('/api/client/push/stream', { authorization: state.plainIosToken });
    // 注意：openSse 使用 cur.base，此处 cur 已切到 plain 实例
    assert.equal((await stream.ready).status, 200);
    await waitSseConnected(stream);

    const sess = await PAN.get('/api/public/widget/wildway/session', { expect: 200 });
    const send = await PAN.post('/api/public/widget/wildway/messages', {
      token: sess.data.token, name: '普通访客', body: '未配置 APNs 时的访客消息',
    }, { expect: [200, 201] });
    const ev = await waitSseEvent(stream, (e) => e.json && e.json.kind === 'conversation.new', 'plain 实例访客事件');
    assert.equal(ev.json.title, '新对话 · 普通访客');
    assert.equal(ev.json.body, '未配置 APNs 时的访客消息');

    const before = mockRequests.length;
    const t = await PA.post('/api/client/push/test', {}, { expect: 200 });
    assert.equal(t.data.ok, true);
    assert.equal(t.data.delivered.streams, 1);
    assert.equal(t.data.delivered.apns, 0, 'APNs 未配置时 delivered.apns 应为 0');
    await sleep(400);
    assert.equal(mockRequests.length, before, '未配置 APNs 的实例不应发起任何 APNs 请求');
    stream.close();
    state.plainInst = plainInst;
  });

  await check('plain 实例默认 7 天保留：4 天前事件保留、8 天前事件被排除并随后清理', async () => {
    const plainDb = new DatabaseSync(path.join(TMP, 'plain', 'moss.db'));
    plainDb.exec('PRAGMA busy_timeout = 4000');
    try {
      const tenantId = plainDb.prepare("SELECT id FROM tenants WHERE slug='wildway'").get().id;
      const keepSeq = insertEventRow(plainDb, {
        tenantId, kind: 'message.new', title: '4 天前', body: '保留期内', createdAt: daysAgo(4),
      });
      const staleSeq = insertEventRow(plainDb, {
        tenantId, kind: 'message.new', title: '8 天前', body: '已过期', createdAt: daysAgo(8),
      });
      const getPending = async (qs) => {
        const r = await fetch(`${state.plainInst.base}/api/client/push/pending${qs}`, { headers: { authorization: `Bearer ${state.plainIosToken}` } });
        assert.equal(r.status, 200);
        return r.json();
      };
      const pending = await getPending('?since=0&limit=50');
      assert.ok(pending.events.some((e) => e.seq === keepSeq), '4 天前事件应在 7 天保留期内可见');
      assert.ok(!pending.events.some((e) => e.seq === staleSeq), '8 天前事件不应出现在 pending');

      // 触发一次访客消息 → cleanupEvents
      const stream = openSse('/api/client/push/stream', { authorization: state.plainIosToken });
      assert.equal((await stream.ready).status, 200);
      await waitSseConnected(stream);
      const sess = await new Client(state.plainInst.base, 'PAN2').get('/api/public/widget/wildway/session', { expect: 200 });
      await fetch(`${state.plainInst.base}/api/public/widget/wildway/messages`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ token: sess.data.token, name: '普通访客', body: '触发 plain 清理' }),
      });
      await waitUntil(() => !plainDb.prepare('SELECT 1 FROM push_events WHERE seq=?').get(staleSeq), '8 天前事件被清理');
      assert.ok(plainDb.prepare('SELECT 1 FROM push_events WHERE seq=?').get(keepSeq), '4 天前事件应保留');
      stream.close();
    } finally {
      plainDb.close();
    }
  });

  // =========================================================================
  section('11. APNs 不可达的实例（broken）：推送失败不阻塞访客消息，错误写入 last_error');

  await check('broken 实例：访客消息响应 < 2s 且成功、SSE 实时到达；APNs 连接失败写入 last_error 且保留 token', async () => {
    const deadPort = await freePort();
    // 先写 key 文件（MOSS_APNS_KEY_PATH 路径），再启动实例，避免启动瞬间读取不到
    await fsp.writeFile(path.join(TMP, 'apns-key.pem'), apnsKeyPem);
    const brokenInst = await startServer('broken', {
      MOSS_APNS_KEY_ID: KEY_ID,
      MOSS_APNS_TEAM_ID: TEAM_ID,
      MOSS_APNS_KEY_PATH: path.join(TMP, 'apns-key.pem'),
      MOSS_APNS_BUNDLE_ID: BUNDLE_ID,
      MOSS_APNS_HOST_SANDBOX: `http://127.0.0.1:${deadPort}`,
      MOSS_APNS_HOST_PRODUCTION: `http://127.0.0.1:${deadPort}`,
    });
    const BA = new Client(brokenInst.base, 'BA');
    const BAN = new Client(brokenInst.base, 'BANON');
    await BA.post('/api/auth/login', { email: MAIN_DEMO_EMAIL, password: MAIN_DEMO_PASSWORD }, { expect: 200 });
    const dev = await BA.post('/api/client/push/devices', { platform: 'ios', deviceKey: 'broken-ios-01', deviceName: 'broken iPhone' }, { expect: 200 });
    assert.equal(dev.data.apnsConfigured, true, 'broken 实例 APNs 配置齐全（仅主机不可达）');
    state.brokenIosToken = dev.data.token;
    state.brokenIosDeviceId = dev.data.device.id;
    const saved = await fetch(`${brokenInst.base}/api/client/push/apns-token`, {
      method: 'POST', headers: { authorization: `Bearer ${state.brokenIosToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ token: TOKEN_OK }),
    });
    assert.equal(saved.status, 200);

    const stream = openSse('/api/client/push/stream', { authorization: state.brokenIosToken });
    assert.equal((await stream.ready).status, 200);
    await waitSseConnected(stream);

    const sess = await BAN.get('/api/public/widget/wildway/session', { expect: 200 });
    const started = Date.now();
    const send = await BAN.post('/api/public/widget/wildway/messages', {
      token: sess.data.token, name: '故障访客', body: 'APNs 不可达时的消息',
    }, { expect: [200, 201] });
    const elapsed = Date.now() - started;
    assert.ok(elapsed < 2000, `访客消息响应不应被 APNs 超时阻塞，实际耗时 ${elapsed}ms`);
    assert.ok(send.data.conversationId);
    const ev = await waitSseEvent(stream, (e) => e.json && e.json.kind === 'conversation.new', 'broken 实例访客事件', 4000);
    assert.equal(ev.json.body, 'APNs 不可达时的消息');

    const brokenDb = new DatabaseSync(path.join(TMP, 'broken', 'moss.db'));
    brokenDb.exec('PRAGMA busy_timeout = 4000');
    try {
      const row = await waitUntil(() => {
        const r = brokenDb.prepare('SELECT apns_token, last_error FROM push_devices WHERE id=?').get(state.brokenIosDeviceId);
        return r && r.last_error ? r : null;
      }, 'APNs 连接失败写入 last_error', 9000);
      assert.equal(row.apns_token, TOKEN_OK, '连接失败不应清空 apns_token');
      assert.ok(/APNS/i.test(row.last_error), `last_error 应包含 APNS 错误：${row.last_error}`);
    } finally {
      brokenDb.close();
    }

    // /test 仍 200；delivered.apns 为 0（全部失败）
    const t = await BA.post('/api/client/push/test', {}, { expect: 200 });
    assert.equal(t.data.ok, true);
    assert.equal(t.data.delivered.apns, 0);
    stream.close();
    state.brokenInst = brokenInst;
    cur = mainInst;
  });

  // =========================================================================
  section('12. 其它一致性细节');

  await check('订阅鉴权头大小写不敏感：Authorization: Bearer <token> 可用；Cookie 会话不可用于设备接口', async () => {
    const r = await fetch(`${mainInst.base}/api/client/push/pending`, {
      headers: { Authorization: `Bearer ${state.aIosErrToken}` },
    });
    assert.equal(r.status, 200);
    const byCookie = await fetch(`${mainInst.base}/api/client/push/pending`, { headers: { cookie: `moss_session=${A.cookie}` } });
    assert.equal(byCookie.status, 401, '设备接口只接受设备 Bearer token，Cookie 会话应 401');
    assert.equal((await byCookie.json()).code, 'UNAUTHENTICATED');
  });

  await check('设备 token 不落库明文：DB 中只有 64 位 sha256 hash，无明文 token', async () => {
    const row = mainDb.prepare('SELECT token_hash FROM push_devices WHERE id=?').get(state.aAndroidDeviceId);
    assert.match(row.token_hash, /^[0-9a-f]{64}$/);
    assert.notEqual(row.token_hash, state.aAndroidToken);
    const raw = JSON.stringify(mainDb.prepare('SELECT * FROM push_devices WHERE id=?').get(state.aAndroidDeviceId));
    assert.ok(!raw.includes(state.aAndroidToken), 'DB 行不得包含设备 token 明文');
  });

  await check('GET /api/client/push/devices/:deviceKey 不存在（非契约接口）→ 404；方法不匹配同样走 JSON 错误', async () => {
    const res = await fetch(`${mainInst.base}/api/client/push/devices/push-test-ios1`, { headers: { cookie: `moss_session=${A.cookie}` } });
    // 该路径契约没有 GET，服务端应回 JSON 404/405
    assert.ok([404, 405].includes(res.status), `实际状态 ${res.status}`);
    assert.match(res.headers.get('content-type') || '', /application\/json/);
  });
}

// ---------------------------------------------------------------------------
// 入口：断言收集 + 退出码
// ---------------------------------------------------------------------------
let fatalError = null;
let success = false;
try {
  await main();
  success = true;
} catch (err) {
  fatalError = err;
  console.error(`\n${C.red}${C.bold}致命错误（流程中断）：${err?.stack || err}${C.reset}`);
} finally {
  for (const key of ['aStream', 'bStream']) {
    try { state[key]?.close?.(); } catch { /* ignore */ }
  }
  try { mainDb?.close?.(); } catch { /* ignore */ }
  try { await stopAll(); } catch { /* ignore */ }
  try { await closeMockApns(); } catch { /* ignore */ }
  try {
    const { closeApnsSessions } = await import('../../server/push.js');
    closeApnsSessions();
  } catch { /* ignore */ }

  const failed = results.filter((r) => !r.ok);
  const totalMs = results.reduce((sum, r) => sum + r.ms, 0);
  console.log(`\n${C.bold}════════ 推送契约测试汇总 ════════${C.reset}`);
  console.log(`  ${C.green}通过 ${passCount()}${C.reset} / ${C.red}失败 ${failed.length}${C.reset} / 共 ${results.length} 项（累计 ${totalMs}ms）`);
  if (failed.length) {
    console.log(`\n${C.red}失败项：${C.reset}`);
    for (const r of failed) console.log(`  ${C.red}✗${C.reset} [${r.section}] ${r.name}\n     ${String(r.err?.message || r.err).split('\n')[0]}`);
  }
  if (fatalError) console.log(`\n${C.red}存在致命错误，见上方输出。${C.reset}`);

  if (failed.length || !success) {
    dumpLogs(servers);
    console.log(`\n${C.yellow}临时目录保留用于排查：${TMP}${C.reset}`);
  } else {
    try { await fsp.rm(TMP, { recursive: true, force: true }); } catch { /* ignore */ }
  }
  process.exitCode = (failed.length || !success) ? 1 : 0;
}
