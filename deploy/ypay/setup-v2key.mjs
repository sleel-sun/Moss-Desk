#!/usr/bin/env node
// 为客服专用商户上传 V2 公钥（幂等；重复执行覆盖为同一把公钥）。
//
// 步骤：
//   1. 读取 config.json（商户 ID / 网关）与 merchant.credentials.json（通讯密钥）；
//   2. 用「商户ID + 通讯密钥」登录门户，拿移动端 Bearer 令牌（不走浏览器 Cookie，免 CSRF）；
//   3. GET  /user/api/v2/merchant/v2key 查看平台公钥与当前公钥状态；
//   4. POST /user/api/v2/merchant/v2key 上传 merchant_public_key.pem；
//   5. 重新 GET 确认 has_key=true 且回显公钥指纹一致。
// 不会打印通讯密钥、密码或令牌。
import fs from 'node:fs';
import {
  parseArgs, loadConfig, readPrivateKey, fingerprint,
} from './common.mjs';

const args = parseArgs();
const cfg = loadConfig(args.config);
if (args.gateway) cfg.gateway = String(args.gateway).replace(/\/+$/, '');

const creds = JSON.parse(fs.readFileSync(cfg.credentialsPath, 'utf8'));
const merchantPubPem = fs.readFileSync(cfg.privateKeyPath.replace(/private_key\.pem$/, 'public_key.pem'), 'utf8');
const localFp = fingerprint(merchantPubPem);

function fail(msg) { console.error(`FAIL  ${msg}`); process.exitCode = 1; }

async function login() {
  const body = new URLSearchParams({
    mode: 'key', uid: String(cfg.pid), key: String(creds.key), remember: '1',
  }).toString();
  const res = await fetch(`${cfg.gateway}/user/login`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'application/json',
      'X-Ypay-Client': 'mobile',
    },
    body,
  });
  const text = await res.text();
  let json;
  try { json = JSON.parse(text); } catch { throw new Error(`登录返回非 JSON HTTP ${res.status}: ${text.slice(0, 200)}`); }
  if (json.code !== 0 || !json.data || !json.data.token) {
    throw new Error(`门户密钥登录失败：code=${json.code} msg=${json.msg}`);
  }
  return { token: json.data.token, csrf: json.data.csrf, uid: json.data.uid, username: json.data.username };
}

async function api(method, path, token, body) {
  const res = await fetch(`${cfg.gateway}${path}`, {
    method,
    headers: {
      Accept: 'application/json',
      Authorization: `Bearer ${token}`,
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  let json;
  try { json = JSON.parse(text); } catch { throw new Error(`${method} ${path} 非 JSON HTTP ${res.status}: ${text.slice(0, 200)}`); }
  return json;
}

async function main() {
  console.log(`Ypay V2 公钥上传：网关=${cfg.gateway} pid=${cfg.pid} 商户公钥指纹=${localFp}`);

  const sess = await login();
  console.log(`  门户登录成功：uid=${sess.uid} username=${sess.username}（Bearer 令牌已获取，不打印）`);

  const before = await api('GET', '/user/api/v2/merchant/v2key', sess.token);
  if (before.code !== 0) return fail(`读取 V2 密钥状态失败：${before.msg}`);
  console.log(`  平台 V2 就绪=${before.data.ready}  上传前 has_key=${before.data.has_key}`);
  const platformFp = before.data.platform_public_key ? fingerprint(before.data.platform_public_key) : '(空)';
  console.log(`  平台公钥指纹=${platformFp}`);

  const saved = await api('POST', '/user/api/v2/merchant/v2key', sess.token, { public_key: merchantPubPem });
  if (saved.code !== 0) return fail(`上传商户公钥失败：${saved.msg}`);

  const after = await api('GET', '/user/api/v2/merchant/v2key', sess.token);
  if (after.code !== 0) return fail(`上传后读取状态失败：${after.msg}`);
  console.log(`  上传后 has_key=${after.data.has_key}`);

  const echoedFp = after.data.merchant_public_key ? fingerprint(after.data.merchant_public_key) : '';
  if (after.data.has_key && echoedFp === localFp) {
    console.log(`PASS  商户公钥已生效，平台回显指纹=${echoedFp} 与本地一致`);
    console.log(`      接口地址：create=${after.data.create_url}  query=${after.data.query_url}  pubkey=${after.data.pubkey_url}`);
    // 保存平台公钥（若与本地不同则更新提示；不自动覆盖，避免误改）。
    if (after.data.platform_public_key) {
      const fpNow = fingerprint(after.data.platform_public_key);
      console.log(`      平台公钥指纹核对：${fpNow === platformFp ? '一致' : '已变化，请更新 platform_public_key.pem'}`);
    }
  } else {
    fail(`公钥校验不一致：has_key=${after.data.has_key} 回显指纹=${echoedFp || '(空)'} 本地=${localFp}`);
  }
}

main().catch((e) => { console.error('ERROR:', e.message); process.exitCode = 1; });
