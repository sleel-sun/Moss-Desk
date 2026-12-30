#!/usr/bin/env node
// Ypay V2 商户接口探测：只做「下单 + 查单」，不付款、不退款、不调用任何资金操作。
//
// 用法：
//   node probe.mjs                      # 创建一个 0.01 元 web 订单并查询
//   node probe.mjs --query <trade_no|out_trade_no>   # 只查已有订单
//   node probe.mjs --config path/to/config.json --gateway http://127.0.0.1:18080
// 所有商户 ID / 私钥 / 网关 / 金额均来自 config.json，脚本内不硬编码敏感值。
import fs from 'node:fs';
import path from 'node:path';
import {
  scriptDir, parseArgs, loadConfig, readPrivateKey, readPlatformPublicKey,
  fingerprint, signParams, verifyParams, postForm, newOutTradeNo,
} from './common.mjs';

const args = parseArgs();
const cfg = loadConfig(args.config);
if (args.gateway) cfg.gateway = String(args.gateway).replace(/\/+$/, '');

const privateKeyPem = readPrivateKey(cfg);
const platformPubKeyPem = readPlatformPublicKey(cfg);
const results = [];
const ok = (label, detail = '') => { results.push({ label, ok: true, detail }); console.log(`  PASS  ${label}${detail ? ' — ' + detail : ''}`); };
const fail = (label, detail = '') => { results.push({ label, ok: false, detail }); console.log(`  FAIL  ${label}${detail ? ' — ' + detail : ''}`); };

function banner(t) { console.log(`\n== ${t} ==`); }

async function verifyResponse(json, label) {
  const v = verifyParams(json, platformPubKeyPem);
  if (!v.ok) { fail(`${label} 响应验签`, v.reason || '签名不匹配'); return false; }
  ok(`${label} 响应验签`, 'RSA/SHA256 通过');
  return true;
}

async function checkPlatformKey() {
  banner('平台公钥');
  // 该端点按约定返回 text/plain 的 PEM 原文（不是 JSON），方便 curl 直存 .pem。
  const res = await fetch(`${cfg.gateway}/api/pay/pubkey`);
  const body = await res.text();
  if (res.status !== 200) { fail('GET /api/pay/pubkey', `HTTP ${res.status}`); return; }
  if (!body.includes('BEGIN PUBLIC KEY')) { fail('GET /api/pay/pubkey', `响应不像 PEM：${body.slice(0, 120)}`); return; }
  ok('GET /api/pay/pubkey 返回 PEM', `Content-Type=${res.headers.get('content-type') || ''}`);
  const localFp = fingerprint(platformPubKeyPem);
  const remoteFp = fingerprint(body);
  if (localFp === remoteFp) ok('平台公钥与本地保存一致', `fingerprint=${remoteFp}`);
  else fail('平台公钥与本地保存不一致', `local=${localFp} remote=${remoteFp}`);
}

async function createOrder() {
  banner('创建订单 POST /api/pay/create（method=web，不付款）');
  const outTradeNo = newOutTradeNo(cfg.outTradeNoPrefix || 'moosdesk-test-');
  const money = String(args.money || cfg.money || '0.01');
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
  console.log(`  HTTP ${status}  code=${json.code}  msg=${json.msg ?? ''}`);
  const signed = await verifyResponse(json, 'create');
  if (!signed || json.code !== 0) { fail('create 业务成功', `code=${json.code} msg=${json.msg ?? ''}`); return null; }

  const { code, msg, sign, sign_type, ...payload } = json;
  if (!payload.trade_no) { fail('create 返回 trade_no', JSON.stringify(payload).slice(0, 200)); return null; }
  ok('create 返回 trade_no', payload.trade_no);
  // 注意：create 成功应答只含 trade_no / pay_type / pay_info 三个字段
  //（不回 out_trade_no 与 money；这两项由 /api/pay/query 确认）。
  const createFields = Object.keys(payload).sort();
  ok('create 应答字段', createFields.join(','));
  if (payload.out_trade_no !== undefined) ok('create 额外返回 out_trade_no', payload.out_trade_no);
  else console.log('  INFO  create 未返回 out_trade_no / money（符合当前实现，查单时核对）');

  // 确认 pay_info 形态：web 方式应为可跳转 URL（收银台）或 HTML 表单。
  const payInfo = payload.pay_info;
  if (!payInfo) {
    fail('create 返回 pay_info', '缺失');
  } else if (/^\s*</.test(String(payInfo))) {
    ok('pay_info 形态', 'HTML 表单/片段');
  } else if (/^https?:\/\//i.test(String(payInfo))) {
    ok('pay_info 形态', `URL（pay_type=${payload.pay_type ?? '?'}）`);
    console.log(`        pay_info = ${String(payInfo).slice(0, 180)}`);
    const tradeInUrl = String(payInfo).includes(payload.trade_no);
    if (tradeInUrl) ok('pay_info URL 含 trade_no', payload.trade_no);
    else fail('pay_info URL 含 trade_no', '未包含 trade_no');

    // 仅 GET 收银台页面确认可达（不下单、不付款）；失败不影响主流程。
    if (args['no-fetch-cashier'] !== true) {
      try {
        const r = await fetch(String(payInfo), { redirect: 'follow' });
        const html = await r.text();
        const title = (html.match(/<title>([^<]*)<\/title>/i) || [])[1] || '';
        ok('收银台页面可达（仅查看）', `HTTP ${r.status} ${r.headers.get('content-type') || ''}${title ? ` title="${title.trim()}"` : ''}`);
      } catch (e) {
        console.log(`  INFO  收银台页面本机未能直接访问：${e.message}`);
      }
    }
  } else {
    ok('pay_info 形态', `其他（长度 ${String(payInfo).length}）`);
  }

  const order = { trade_no: payload.trade_no, out_trade_no: outTradeNo, money, created_at: new Date().toISOString() };
  // 记录最近订单，方便后续只查单（不含任何敏感信息）。
  try {
    fs.writeFileSync(path.join(cfg.configDir, 'last-order.json'), JSON.stringify(order, null, 2) + '\n', { mode: 0o600 });
  } catch { /* 写失败不影响主流程 */ }
  return order;
}

async function queryOrder(tradeNo, outTradeNo, label = '查单 POST /api/pay/query') {
  banner(label);
  const params = signParams({
    pid: cfg.pid,
    ...(tradeNo ? { trade_no: tradeNo } : { out_trade_no: outTradeNo }),
  }, privateKeyPem);

  const { status, json } = await postForm(`${cfg.gateway}/api/pay/query`, params);
  console.log(`  HTTP ${status}  code=${json.code}  msg=${json.msg ?? ''}`);
  const signed = await verifyResponse(json, 'query');
  if (!signed || json.code !== 0) { fail('query 业务成功', `code=${json.code} msg=${json.msg ?? ''}`); return null; }

  const { code, msg, sign, sign_type, ...payload } = json;
  ok('query 返回 trade_no', payload.trade_no || '(空)');
  if (payload.trade_no && payload.trade_no !== tradeNo) fail('query trade_no 匹配', `${payload.trade_no} != ${tradeNo}`);
  else if (tradeNo) ok('query trade_no 匹配');
  if (outTradeNo && payload.out_trade_no !== outTradeNo) fail('query out_trade_no 匹配', `${payload.out_trade_no} != ${outTradeNo}`);
  else if (outTradeNo) ok('query out_trade_no 匹配');

  const statusMap = { '0': '未支付', '1': '已支付', '2': '已退款', '3': '已冻结', '4': '已关闭' };
  ok('query 订单状态', `status=${payload.status}（${statusMap[String(payload.status)] || '未知'}）`);
  console.log(`        money=${payload.money}  name=${payload.name ?? ''}  buyer=${payload.buyer ?? ''}  addtime=${payload.addtime ?? ''}  endtime=${payload.endtime ?? ''}`);
  return payload;
}

async function main() {
  console.log('Ypay V2 探测（仅下单/查单，不付款、不退款）');
  console.log(`  网关=${cfg.gateway}  pid=${cfg.pid}  私钥=${cfg.privateKeyPath}`);
  if (!fs.existsSync(cfg.privateKeyPath)) throw new Error(`私钥不存在：${cfg.privateKeyPath}`);
  if (!fs.existsSync(cfg.platformPublicKeyPath)) throw new Error(`平台公钥不存在：${cfg.platformPublicKeyPath}`);

  await checkPlatformKey();

  let order = null;
  let queried = null;
  if (args.query) {
    // 只查单：参数可能是 trade_no 或 out_trade_no。
    const q = String(args.query);
    // trade_no 为纯数字（如 2026122916152828758）；out_trade_no 为商户自定义单号。
    const isTradeNo = /^\d{12,}$/.test(q);
    queried = await queryOrder(isTradeNo ? q : undefined, isTradeNo ? undefined : q, '查单 POST /api/pay/query（已有订单）');
    if (queried) {
      if (String(queried.status) === '0') ok('未支付状态断言', 'status=0');
      else fail('未支付状态断言', `status=${queried.status}`);
    }
  } else {
    order = await createOrder();
    if (order) {
      queried = await queryOrder(order.trade_no, order.out_trade_no);
      if (queried) {
        if (String(queried.status) === '0') ok('未支付状态断言', 'status=0');
        else fail('未支付状态断言', `status=${queried.status}`);
        if (queried.money === order.money) ok('未支付金额与下单一致', `${queried.money} 元`);
        else fail('未支付金额与下单一致', `${queried.money} != ${order.money}`);
        if (queried.out_trade_no === order.out_trade_no) ok('out_trade_no 一致');
        else fail('out_trade_no 一致');
      }
    }
  }

  const failed = results.filter((r) => !r.ok);
  console.log(`\nRESULT: ${failed.length === 0 ? 'PASS' : 'FAIL'}（${results.length - failed.length}/${results.length} 项通过）`);
  if (failed.length) {
    for (const f of failed) console.log(`  - ${f.label}: ${f.detail}`);
    process.exitCode = 1;
  }
}

main().catch((e) => { console.error('ERROR:', e.message); process.exitCode = 1; });
