#!/usr/bin/env node
// 本地联调：不真实扣款，让 Ypay 把测试订单标记为已支付并发出 V2 异步通知。
//
// 原理（全部走 Ypay 自带的正规能力，不篡改数据库、不伪造回调）：
//   1. 本机启动回调接收器（config.notifyUrl，默认 http://127.0.0.1:19090/notify），
//      收到通知后按约定回 "success"；
//   2. 用商户私钥签名调用 /api/pay/create 创建 0.01 元订单（notify_url 指向本机）；
//   3. 用后台管理员账号（读自 Ypay runtime/secrets.env，不在脚本里硬编码）登录，
//      调 POST /admin/api/v2/orders/{tradeNo}/confirm —— Ypay 的「人工确认到账」入口
//      （无渠道回调场景：个人收款码、线下转账用），把订单置为已支付；
//   4. Ypay 按商户已上传的 V2 公钥，用平台私钥签名并 GET 回调到本机；
//   5. 本脚本用平台公钥验签、核对字段，再查单确认 status=1；
//   6. 再调 POST /admin/api/v2/orders/{tradeNo}/notify 验证「补发通知」同样可用。
//
// 注意：确认到账会给商户在 Ypay 的账内余额记 0.01 元（测试商户，无真实渠道资金），
// 不涉及真实付款、退款、代付或结算。
//
// 用法：node confirm-test.mjs [--config path] [--gateway url] [--ypay-secrets path] [--no-resend]
import fs from 'node:fs';
import http from 'node:http';
import crypto from 'node:crypto';
import {
  parseArgs, loadConfig, readPrivateKey, readPlatformPublicKey, fingerprint,
  signParams, verifyParams, postForm, newOutTradeNo, readEnvFile,
} from './common.mjs';

const args = parseArgs();
const cfg = loadConfig(args.config);
if (args.gateway) cfg.gateway = String(args.gateway).replace(/\/+$/, '');

const privateKeyPem = readPrivateKey(cfg);
const platformPubKeyPem = readPlatformPublicKey(cfg);
const results = [];
const ok = (label, detail = '') => { results.push({ label, ok: true, detail }); console.log(`  PASS  ${label}${detail ? ' — ' + detail : ''}`); };
const fail = (label, detail = '') => { results.push({ label, ok: false, detail }); console.log(`  FAIL  ${label}${detail ? ' — ' + detail : ''}`); };
const banner = (t) => console.log(`\n== ${t} ==`);

function assert(cond, label, detail = '') { if (cond) ok(label, detail); else fail(label, detail); return !!cond; }

const secretsPath = args['ypay-secrets'] || process.env.YPAY_RUNTIME_SECRETS || cfg.ypaySecretsEnv;
if (!secretsPath || !fs.existsSync(secretsPath)) {
  console.error(`ERROR: 找不到 Ypay runtime secrets 文件（${secretsPath || '未配置'}）。`);
  console.error('       请用 --ypay-secrets 或环境变量 YPAY_RUNTIME_SECRETS 指定，或在 config.json 配置 ypaySecretsEnv。');
  process.exit(1);
}
const secrets = readEnvFile(secretsPath);
const appKey = secrets.YPAY_APP_KEY;
const adminPassword = secrets.YPAY_ADMIN_PASSWORD;
if (!appKey || !adminPassword) {
  console.error('ERROR: runtime secrets 缺少 YPAY_APP_KEY 或 YPAY_ADMIN_PASSWORD');
  process.exit(1);
}
const adminUser = args['admin-user'] || 'admin';

// ---------- 1. 本机回调接收器 ----------
const notifyURL = new URL(cfg.notifyUrl);
const listenHost = args['listen-host'] || notifyURL.hostname || '127.0.0.1';
const listenPort = Number(args['listen-port'] || notifyURL.port || 80);
const callbacks = [];
const callbackWaiters = [];

const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://' + (req.headers.host || '127.0.0.1'));
  if (u.pathname === notifyURL.pathname) {
    const params = Object.fromEntries(u.searchParams.entries());
    const v = verifyParams(params, platformPubKeyPem);
    callbacks.push({ params, verified: v.ok, receivedAt: new Date().toISOString(), ua: req.headers['user-agent'] || '' });
    // Ypay 约定：HTTP 200 且响应体包含 success 视为投递成功。
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('success');
    callbackWaiters.splice(0).forEach((w) => w());
    return;
  }
  if (u.pathname === '/return' || u.pathname === '/') {
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('return ok (no payment performed)');
    return;
  }
  res.writeHead(404, { 'Content-Type': 'text/plain' });
  res.end('not found');
});

await new Promise((resolve, reject) => {
  server.once('error', reject);
  server.listen(listenPort, listenHost, resolve);
});
console.log(`回调接收器已启动：http://${listenHost}:${listenPort}${notifyURL.pathname}（返回 success）`);

function waitForCallbacks(n, timeoutMs = 15000) {
  if (callbacks.length >= n) return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(), timeoutMs);
    const check = () => {
      if (callbacks.length >= n) { clearTimeout(timer); resolve(); }
      else callbackWaiters.push(check);
    };
    callbackWaiters.push(check);
  });
}

// ---------- 2. 后台登录 + CSRF ----------
async function adminLogin() {
  const res = await fetch(`${cfg.gateway}/admin/login`, {
    method: 'POST',
    redirect: 'manual',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ username: adminUser, password: adminPassword, remember: '1' }).toString(),
  });
  const setCookies = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [res.headers.get('set-cookie') || ''];
  const raw = setCookies.join('\n');
  const m = raw.match(/ypay_admin=([^;\s]+)/);
  if (!m) throw new Error(`后台登录失败：HTTP ${res.status}，未拿到 ypay_admin 会话（检查账号密码/验证码设置）`);
  return m[1];
}

function adminCsrf(token) {
  return crypto.createHmac('sha256', appKey).update('csrf|' + token).digest('base64url');
}

async function adminPost(path, token, csrf) {
  const res = await fetch(`${cfg.gateway}${path}`, {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/x-www-form-urlencoded',
      Cookie: `ypay_admin=${token}`,
      'X-CSRF-Token': csrf,
    },
    body: '',
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* ignore */ }
  return { status: res.status, json, text };
}

async function signedCreate(outTradeNo, money) {
  const params = signParams({
    pid: cfg.pid,
    out_trade_no: outTradeNo,
    notify_url: cfg.notifyUrl,
    return_url: cfg.returnUrl,
    name: cfg.productName || '客服系统联调测试',
    money,
    method: cfg.method || 'web',
  }, privateKeyPem);
  const { status, json } = await postForm(`${cfg.gateway}/api/pay/create`, params);
  return { status, json };
}

async function signedQuery(tradeNo) {
  const params = signParams({ pid: cfg.pid, trade_no: tradeNo }, privateKeyPem);
  const { status, json } = await postForm(`${cfg.gateway}/api/pay/query`, params);
  return { status, json };
}

function checkCallback(cb, index, expect) {
  const p = cb.params;
  assert(cb.verified, `通知 #${index} 平台签名验签`, cb.verified ? 'RSA/SHA256 通过' : '签名不匹配（用 platform_public_key.pem 验签失败）');
  assert(p.sign_type === 'RSA', `通知 #${index} sign_type`, p.sign_type || '(空)');
  assert(p.pid === cfg.pid, `通知 #${index} pid`, p.pid || '(空)');
  assert(p.trade_no === expect.tradeNo, `通知 #${index} trade_no`, p.trade_no || '(空)');
  assert(p.out_trade_no === expect.outTradeNo, `通知 #${index} out_trade_no`, p.out_trade_no || '(空)');
  assert(p.money === expect.money, `通知 #${index} money`, p.money || '(空)');
  assert(p.trade_status === 'TRADE_SUCCESS', `通知 #${index} trade_status`, p.trade_status || '(空)');
  assert(p.trade_status === 'TRADE_SUCCESS' && !!p.timestamp, `通知 #${index} 含 timestamp`, p.timestamp || '(空)');
  const ts = Number(p.timestamp);
  if (Number.isFinite(ts)) assert(Math.abs(Math.floor(Date.now() / 1000) - ts) < 600, `通知 #${index} timestamp 新鲜`, `${p.timestamp}`);
  console.log(`        通知 #${index} 字段：type=${p.type ?? ''} name=${p.name ?? ''} addtime=${p.addtime ?? ''} endtime=${p.endtime ?? ''} buyer=${p.buyer ?? ''} ua=${cb.ua}`);
}

async function main() {
  console.log('Ypay 本地联调：人工确认到账 + V2 异步通知（不真实扣款）');
  console.log(`  网关=${cfg.gateway}  pid=${cfg.pid}  本地通知=${cfg.notifyUrl}`);
  console.log(`  平台公钥指纹=${fingerprint(platformPubKeyPem)}`);

  // 2. 后台登录
  banner('后台管理员登录（凭据来自 runtime secrets，不打印）');
  const adminToken = await adminLogin();
  const csrf = adminCsrf(adminToken);
  ok('管理员登录成功', `user=${adminUser}，已获取 ypay_admin 会话与 CSRF`);
  // 验证会话可用：读一个需要鉴权的端点。
  const probeRes = await fetch(`${cfg.gateway}/admin/api/v2/orders?page=1&pageSize=1`, { headers: { Accept: 'application/json', Cookie: `ypay_admin=${adminToken}` } });
  assert(probeRes.status === 200, '后台会话可用（GET /admin/api/v2/orders）', `HTTP ${probeRes.status}`);

  // 3. 创建订单
  banner('创建 0.01 元测试订单（notify_url 指向本机）');
  const outTradeNo = newOutTradeNo(cfg.outTradeNoPrefix || 'moosdesk-test-');
  const money = String(args.money || cfg.money || '0.01');
  const { json: createJson } = await signedCreate(outTradeNo, money);
  assert(createJson.code === 0, 'create 成功', `code=${createJson.code}`);
  assert(verifyParams(createJson, platformPubKeyPem).ok, 'create 响应验签');
  const tradeNo = createJson.trade_no;
  assert(!!tradeNo, 'create 返回 trade_no', tradeNo || '(空)');
  if (!tradeNo) throw new Error('create 失败，无法继续');
  console.log(`        trade_no=${tradeNo}  out_trade_no=${outTradeNo}  pay_info=${String(createJson.pay_info || '').slice(0, 120)}`);

  // 4. 确认前查单
  banner('确认到账前查单');
  let q = await signedQuery(tradeNo);
  assert(q.json.code === 0 && verifyParams(q.json, platformPubKeyPem).ok, 'query 成功且验签通过');
  assert(String(q.json.status) === '0', '订单初始状态为未支付', `status=${q.json.status}（0=未支付）`);
  assert(q.json.money === money, '订单金额与预期一致', q.json.money);

  // 5. 后台人工确认到账
  banner('后台人工确认到账 POST /admin/api/v2/orders/{tradeNo}/confirm');
  const confirmRes = await adminPost(`/admin/api/v2/orders/${tradeNo}/confirm`, adminToken, csrf);
  const cj = confirmRes.json;
  assert(confirmRes.status === 200 && cj && cj.code === 0, 'confirm 接口成功', cj ? `code=${cj.code} msg=${cj.msg}` : `HTTP ${confirmRes.status} ${confirmRes.text.slice(0, 120)}`);
  if (cj && cj.data) {
    assert(cj.data.paid === true, '订单已标记为已支付（data.paid=true）');
    assert(cj.data.recovered === true, '本次完成入账（data.recovered=true）', `state=${cj.data.state} status=${cj.data.status}`);
    console.log(`        msg=${cj.data.msg}`);
  }

  // 6. 等待异步通知
  banner('等待 Ypay 异步通知（GET 到本机，回 success）');
  await waitForCallbacks(1);
  assert(callbacks.length >= 1, '收到异步通知 #1', callbacks.length ? `于 ${callbacks[0].receivedAt}` : '超时未收到');
  if (callbacks.length >= 1) checkCallback(callbacks[0], 1, { tradeNo, outTradeNo, money });

  // 7. 确认后查单
  banner('确认到账后查单');
  q = await signedQuery(tradeNo);
  assert(q.json.code === 0 && verifyParams(q.json, platformPubKeyPem).ok, 'query 成功且验签通过');
  assert(String(q.json.status) === '1', '订单状态变为已支付', `status=${q.json.status}（1=已支付）`);
  assert(!!q.json.endtime, '订单已写入 endtime', q.json.endtime || '(空)');
  assert(String(q.json.buyer || '').startsWith('后台确认'), '付款人标记为后台确认', q.json.buyer || '(空)');
  console.log(`        money=${q.json.money}  endtime=${q.json.endtime}  buyer=${q.json.buyer}`);

  // 8. 补发通知（验证可重复投递）
  if (args.resend !== false) {
    banner('后台补发通知 POST /admin/api/v2/orders/{tradeNo}/notify');
    const before = callbacks.length;
    const nres = await adminPost(`/admin/api/v2/orders/${tradeNo}/notify`, adminToken, csrf);
    const nj = nres.json;
    assert(nres.status === 200 && nj && nj.code === 0, 'notify 接口成功', nj ? `code=${nj.code} msg=${nj.msg}` : `HTTP ${nres.status}`);
    if (nj && nj.data) assert(nj.data.notified === true, '补发通知已成功投递（notified=true）');
    await waitForCallbacks(before + 1);
    assert(callbacks.length >= before + 1, '收到补发的异步通知', `共收到 ${callbacks.length} 条通知`);
    if (callbacks.length >= before + 1) checkCallback(callbacks[before], before + 1, { tradeNo, outTradeNo, money });
  }

  // 记录测试结果（不含敏感信息）
  const summary = {
    tested_at: new Date().toISOString(),
    pid: cfg.pid,
    gateway: cfg.gateway,
    trade_no: tradeNo,
    out_trade_no: outTradeNo,
    money,
    confirmed: true,
    notify_received: callbacks.length,
    notify_all_signatures_valid: callbacks.every((c) => c.verified),
    result: results.every((r) => r.ok) ? 'PASS' : 'FAIL',
  };
  try {
    fs.writeFileSync(new URL('./last-confirm-test.json', import.meta.url), JSON.stringify(summary, null, 2) + '\n', { mode: 0o600 });
  } catch { /* ignore */ }

  const failed = results.filter((r) => !r.ok);
  banner('结果');
  console.log(`RESULT: ${failed.length === 0 ? 'PASS' : 'FAIL'}（${results.length - failed.length}/${results.length} 项通过）`);
  if (failed.length) {
    for (const f of failed) console.log(`  - ${f.label}: ${f.detail}`);
    process.exitCode = 1;
  }
}

try {
  await main();
} catch (e) {
  console.error('ERROR:', e.message);
  process.exitCode = 1;
} finally {
  server.close();
}
