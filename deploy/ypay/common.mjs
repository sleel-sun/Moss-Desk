// Ypay V2 商户对接公共工具（零第三方依赖，Node >= 18）。
// 仅使用内置 crypto / fetch / fs；私钥与密钥只从本地文件/配置读取。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

export const scriptDir = path.dirname(fileURLToPath(import.meta.url));

/** 极简 CLI 参数解析：--key value / --flag / --no-flag */
export function parseArgs(argv = process.argv.slice(2)) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const key = a.slice(2);
      if (key.startsWith('no-')) {
        out[key.slice(3)] = false;
        continue;
      }
      const next = argv[i + 1];
      if (next === undefined || next.startsWith('--')) {
        out[key] = true;
      } else {
        out[key] = next;
        i++;
      }
    } else {
      out._.push(a);
    }
  }
  return out;
}

/** 读取配置；相对路径以配置文件所在目录为基准。 */
export function loadConfig(configArg) {
  const configPath = path.resolve(configArg || path.join(scriptDir, 'config.json'));
  const dir = path.dirname(configPath);
  const raw = JSON.parse(fs.readFileSync(configPath, 'utf8'));
  const cfg = { ...raw, configPath, configDir: dir };
  cfg.gateway = String(raw.gateway || 'http://127.0.0.1:18080').replace(/\/+$/, '');
  cfg.pid = String(raw.pid);
  cfg.privateKeyPath = path.resolve(dir, raw.privateKeyPath || 'merchant_private_key.pem');
  cfg.platformPublicKeyPath = path.resolve(dir, raw.platformPublicKeyPath || 'platform_public_key.pem');
  cfg.credentialsPath = path.resolve(dir, raw.credentialsPath || 'merchant.credentials.json');
  return cfg;
}

export function readPrivateKey(cfg) {
  return fs.readFileSync(cfg.privateKeyPath, 'utf8');
}

export function readPlatformPublicKey(cfg) {
  return fs.readFileSync(cfg.platformPublicKeyPath, 'utf8');
}

/** 与 Ypay payv2.Fingerprint 一致：SHA-256(SPKI DER) 前 16 位 hex。 */
export function fingerprint(publicKeyPem) {
  const key = crypto.createPublicKey(publicKeyPem);
  const der = key.export({ type: 'spki', format: 'der' });
  return crypto.createHash('sha256').update(der).digest('hex').slice(0, 16);
}

/**
 * V2 待签串：剔除 sign / sign_type 与空值，按 key ASCII 升序，k=v 用 & 连接，
 * 值使用原始值、不做 URL 编码。
 */
export function canonical(params) {
  return Object.entries(params)
    .filter(([k, v]) => k !== 'sign' && k !== 'sign_type' && v !== undefined && v !== null && String(v) !== '')
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([k, v]) => `${k}=${v}`)
    .join('&');
}

/** 用商户私钥补 timestamp(秒) + sign_type=RSA + sign（SHA256withRSA/PKCS1v15, base64）。 */
export function signParams(params, privateKeyPem, nowSec = Math.floor(Date.now() / 1000)) {
  const p = { ...params };
  p.timestamp = String(p.timestamp ?? nowSec);
  p.sign_type = 'RSA';
  const sig = crypto.sign('sha256', Buffer.from(canonical(p), 'utf8'), {
    key: privateKeyPem,
    padding: crypto.constants.RSA_PKCS1_PADDING,
  });
  p.sign = sig.toString('base64');
  return p;
}

/** 用平台公钥验签（应答 / 异步通知通用）。返回 { ok, reason?, canonical? }。 */
export function verifyParams(params, publicKeyPem) {
  if (!params || !params.sign) return { ok: false, reason: 'missing sign' };
  const sig = Buffer.from(String(params.sign), 'base64');
  const data = Buffer.from(canonical(params), 'utf8');
  const ok = crypto.verify(
    'sha256',
    data,
    { key: publicKeyPem, padding: crypto.constants.RSA_PKCS1_PADDING },
    sig,
  );
  return { ok, canonical: canonical(params) };
}

/** application/x-www-form-urlencoded POST，返回 { status, json, text }。 */
export async function postForm(url, params, extraHeaders = {}) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', ...extraHeaders },
    body: new URLSearchParams(params).toString(),
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error(`POST ${url} 返回非 JSON（HTTP ${res.status}）：${text.slice(0, 300)}`);
  }
  return { status: res.status, json, text };
}

/** 生成可重复运行且不冲突的商户订单号（允许字符 [a-zA-Z0-9._-|]）。 */
export function newOutTradeNo(prefix = 'moosdesk-test-') {
  const ts = Date.now().toString(36);
  const rand = crypto.randomBytes(3).toString('hex');
  return `${prefix}${ts}-${rand}`;
}

export function today() {
  return new Date().toISOString();
}

/** 解析 KEY=VALUE 形式的环境文件（忽略注释与空行）。 */
export function readEnvFile(file) {
  const env = {};
  const text = fs.readFileSync(file, 'utf8');
  for (const line of text.split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith('#')) continue;
    const i = t.indexOf('=');
    if (i <= 0) continue;
    env[t.slice(0, i).trim()] = t.slice(i + 1).trim();
  }
  return env;
}
