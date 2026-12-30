// Ypay V2 merchant client (SHA256withRSA).
//
// Protocol reference: Ypay docs/18-平台V2接口-商户对接.md
// - All non-empty params except sign/sign_type are sorted by ASCII key, joined as k=v&.
// - Requests are signed with the merchant private key; responses and callbacks are
//   verified with the platform public key.
// - `timestamp` is a 10-digit Unix second timestamp and must be within ±5 minutes.
// - Success code is 0 (V1 uses 1); errors still carry a valid platform signature.
//
// This module is deliberately I/O-injectable so it can be unit-tested without a live
// Ypay instance and keeps secrets out of logs/errors.
import crypto from 'node:crypto';

export const DEFAULT_YPAY_GATEWAY = 'https://ypay.rust.eu.org';
export const YPAY_MAX_SKEW_SECONDS = 300;
const DEFAULT_TIMEOUT_MS = 15000;

export class YpayError extends Error {
  constructor(message, { code = 'YPAY_ERROR', status = 502, details = null, cause = null } = {}) {
    super(message);
    this.name = 'YpayError';
    this.code = code;
    this.status = status;
    this.details = details;
    if (cause) this.cause = cause;
  }
}

function oneLine(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

/** Normalize a user-entered gateway URL to a bare origin (no trailing slash/api suffix). */
export function normalizeGateway(raw) {
  let value = oneLine(raw) || DEFAULT_YPAY_GATEWAY;
  if (!/^https?:\/\//i.test(value)) value = `https://${value}`;
  value = value.replace(/\/+$/, '');
  value = value.replace(/\/api\/pay$/i, '').replace(/\/api$/i, '');
  try {
    const url = new URL(value);
    return `${url.protocol}//${url.host}${url.pathname.replace(/\/+$/, '')}`;
  } catch {
    throw new YpayError('Ypay 网关地址格式不正确，请填写 https://域名', { code: 'YPAY_GATEWAY_INVALID', status: 400 });
  }
}

/** Normalize PEM text pasted from a file/portal (supports literal \n and base64-only bodies). */
export function normalizePem(raw, label = 'PUBLIC KEY') {
  let value = String(raw ?? '').trim().replace(/\\n/g, '\n').replace(/\r\n?/g, '\n');
  if (!value) return '';
  if (!value.includes('-----BEGIN')) {
    const body = value.replace(/\s+/g, '').match(/.{1,64}/g)?.join('\n') || value;
    value = `-----BEGIN ${label}-----\n${body}\n-----END ${label}-----`;
  }
  return `${value.trim()}\n`;
}

function privateKeyFromPem(raw) {
  const value = String(raw ?? '').trim();
  if (!value) throw new YpayError('尚未配置 Ypay 商户私钥', { code: 'YPAY_NOT_CONFIGURED', status: 400 });
  const candidates = value.includes('-----BEGIN')
    ? [normalizePem(value)]
    : [normalizePem(value, 'PRIVATE KEY'), normalizePem(value, 'RSA PRIVATE KEY')];
  for (const pem of candidates) {
    try {
      return crypto.createPrivateKey(pem);
    } catch { /* try the next container format */ }
  }
  throw new YpayError('Ypay 商户私钥格式无效，请粘贴完整的 PEM 私钥（-----BEGIN PRIVATE KEY-----）', {
    code: 'YPAY_PRIVATE_KEY_INVALID', status: 400,
  });
}

function publicKeyFromPem(raw) {
  const value = String(raw ?? '').trim();
  if (!value) throw new YpayError('尚未配置 Ypay 平台公钥', { code: 'YPAY_PLATFORM_KEY_MISSING', status: 400 });
  const candidates = value.includes('-----BEGIN')
    ? [normalizePem(value)]
    : [normalizePem(value, 'PUBLIC KEY'), normalizePem(value, 'RSA PUBLIC KEY')];
  for (const pem of candidates) {
    try {
      return crypto.createPublicKey(pem);
    } catch { /* try the next container format */ }
  }
  throw new YpayError('Ypay 平台公钥格式无效，请重新从 Ypay 商户中心复制', {
    code: 'YPAY_PLATFORM_KEY_INVALID', status: 400,
  });
}

/** Validate and normalize a merchant private key PEM; throws a user-facing YpayError. */
export function validatePrivateKeyPem(raw) {
  privateKeyFromPem(raw);
  return normalizePem(raw);
}

/** Validate and normalize a platform public key PEM; throws a user-facing YpayError. */
export function validatePublicKeyPem(raw) {
  publicKeyFromPem(raw);
  return normalizePem(raw);
}

/** SHA-256 fingerprint (first 16 hex chars) of a public key's DER, matching Ypay's portal display. */
export function publicKeyFingerprint(raw) {
  try {
    const key = publicKeyFromPem(raw);
    const der = key.export({ type: 'spki', format: 'der' });
    return crypto.createHash('sha256').update(der).digest('hex').slice(0, 16);
  } catch {
    return '';
  }
}

/** Build the canonical signing string: non-empty params, no sign/sign_type, ASCII key order. */
export function canonicalPayload(params = {}) {
  return Object.keys(params)
    .filter((key) => key !== 'sign' && key !== 'sign_type')
    .filter((key) => params[key] !== undefined && params[key] !== null && String(params[key]) !== '')
    .sort()
    .map((key) => `${key}=${params[key]}`)
    .join('&');
}

/** Sign params in place (returns a copy) with SHA256withRSA. */
export function signParams(params = {}, privateKeyPem, { timestamp = Math.floor(Date.now() / 1000) } = {}) {
  const key = privateKeyFromPem(privateKeyPem);
  const out = {};
  for (const [k, v] of Object.entries(params)) {
    if (k === 'sign' || k === 'sign_type') continue;
    if (v === undefined || v === null || String(v) === '') continue;
    out[k] = String(v);
  }
  out.timestamp = String(timestamp);
  out.sign_type = 'RSA';
  const signature = crypto.sign('RSA-SHA256', Buffer.from(canonicalPayload(out), 'utf8'), key);
  out.sign = signature.toString('base64');
  return out;
}

/**
 * Verify a signed Ypay response/callback. Caller decides how to treat the business
 * `code` after this passes; any tampered or stale payload throws a YpayError.
 */
export function verifySignedParams(params = {}, platformPublicKeyPem, { maxSkewSeconds = YPAY_MAX_SKEW_SECONDS, now = Math.floor(Date.now() / 1000) } = {}) {
  const key = publicKeyFromPem(platformPublicKeyPem);
  const sign = String(params.sign ?? '').trim();
  if (!sign) throw new YpayError('Ypay 应答缺少签名，已拒绝', { code: 'YPAY_SIGN_MISSING', status: 502 });
  if (String(params.sign_type ?? '').toUpperCase() !== 'RSA') {
    throw new YpayError('Ypay 应答签名类型不是 RSA，请确认商户已启用 V2 接口', { code: 'YPAY_SIGN_TYPE_INVALID', status: 502 });
  }
  const ts = Number(params.timestamp);
  if (!Number.isFinite(ts) || Math.abs(now - ts) > maxSkewSeconds) {
    throw new YpayError('Ypay 应答时间戳已过期，请检查服务器时间后重试', { code: 'YPAY_TIMESTAMP_INVALID', status: 502 });
  }
  let ok = false;
  try {
    ok = crypto.verify(
      'RSA-SHA256',
      Buffer.from(canonicalPayload(params), 'utf8'),
      key,
      Buffer.from(sign, 'base64'),
    );
  } catch {
    ok = false;
  }
  if (!ok) throw new YpayError('Ypay 应答验签失败，已拒绝该结果', { code: 'YPAY_SIGNATURE_INVALID', status: 502 });
  return true;
}

/** 10-digit Unix seconds. */
export function unixTimestamp(now = Date.now()) {
  return String(Math.floor(now / 1000));
}

/** Convert integer cents to the two-decimal yuan string Ypay expects. */
export function centsToMoney(cents) {
  const n = Number(cents);
  if (!Number.isInteger(n) || n <= 0) {
    throw new YpayError('订单金额必须大于 0', { code: 'YPAY_AMOUNT_INVALID', status: 400 });
  }
  return `${Math.floor(n / 100)}.${String(n % 100).padStart(2, '0')}`;
}

/** Parse Ypay's two-decimal yuan string to integer cents; returns null when invalid. */
export function moneyToCents(value) {
  const raw = String(value ?? '').trim();
  if (!/^\d+(?:\.\d{1,2})?$/.test(raw)) return null;
  const [whole, fraction = ''] = raw.split('.');
  const cents = Number(whole) * 100 + Number(fraction.padEnd(2, '0').slice(0, 2));
  return Number.isSafeInteger(cents) ? cents : null;
}

/** Truncate a product name to Ypay's 64-byte column limit without splitting a UTF-8 char. */
export function truncateName(value, maxBytes = 64) {
  const text = oneLine(value) || '商品订单';
  if (Buffer.byteLength(text, 'utf8') <= maxBytes) return text;
  let out = '';
  for (const char of text) {
    if (Buffer.byteLength(out + char, 'utf8') > maxBytes) break;
    out += char;
  }
  return out || '商品订单';
}

function resolveFetch(fetchImpl) {
  const fn = fetchImpl || globalThis.fetch;
  if (typeof fn !== 'function') throw new YpayError('当前 Node 运行环境不支持 fetch', { code: 'YPAY_FETCH_UNAVAILABLE', status: 500 });
  return fn;
}

async function requestWithTimeout(url, options, timeoutMs, fetchImpl) {
  const fetchFn = resolveFetch(fetchImpl);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs || DEFAULT_TIMEOUT_MS);
  try {
    return await fetchFn(url, { ...options, signal: controller.signal });
  } catch (err) {
    const timedOut = err?.name === 'AbortError';
    throw new YpayError(timedOut ? 'Ypay 服务响应超时，请稍后重试' : '无法连接 Ypay 服务，请检查网关地址与网络', {
      code: timedOut ? 'YPAY_TIMEOUT' : 'YPAY_NETWORK_ERROR', status: 502, cause: err,
    });
  } finally {
    clearTimeout(timer);
  }
}

async function parseJsonResponse(res, label) {
  const text = await res.text().catch(() => '');
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = null; }
  if (!data || typeof data !== 'object') {
    throw new YpayError(`${label}返回内容不是有效 JSON，请稍后重试`, {
      code: 'YPAY_BAD_RESPONSE', status: 502, details: { httpStatus: res.status },
    });
  }
  return data;
}

/**
 * POST a signed form to Ypay and verify the signed JSON response.
 * Returns the parsed response after signature verification.
 */
async function callSigned({ gateway, path, params, privateKey, platformPublicKey, timeoutMs, fetchImpl, label }) {
  const base = normalizeGateway(gateway);
  const signed = signParams(params, privateKey);
  const body = new URLSearchParams(signed).toString();
  const res = await requestWithTimeout(`${base}${path}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded; charset=utf-8',
      Accept: 'application/json',
    },
    body,
  }, timeoutMs, fetchImpl);
  const data = await parseJsonResponse(res, label);
  const flat = {};
  for (const [k, v] of Object.entries(data)) if (v !== undefined && v !== null) flat[k] = typeof v === 'object' ? JSON.stringify(v) : String(v);
  // Verify even error responses: Ypay signs them too, so an unsigned/forged error is not trusted.
  verifySignedParams(flat, platformPublicKey);
  if (Number(flat.code) !== 0) {
    throw new YpayError(oneLine(flat.msg) || `${label}失败，请稍后重试`, {
      code: 'YPAY_API_ERROR', status: 502, details: { ypayCode: flat.code, ypayMessage: oneLine(flat.msg) || '' },
    });
  }
  return flat;
}

/** Fetch the platform public key PEM from Ypay (text/plain). */
export async function fetchPlatformPublicKey(gateway, { timeoutMs = DEFAULT_TIMEOUT_MS, fetchImpl = null } = {}) {
  const base = normalizeGateway(gateway);
  const res = await requestWithTimeout(`${base}/api/pay/pubkey`, { method: 'GET', headers: { Accept: 'text/plain' } }, timeoutMs, fetchImpl);
  const text = await res.text().catch(() => '');
  if (!res.ok) {
    throw new YpayError('获取 Ypay 平台公钥失败，请检查网关地址', { code: 'YPAY_PLATFORM_KEY_FETCH_FAILED', status: 502, details: { httpStatus: res.status } });
  }
  const pem = normalizePem(text);
  publicKeyFromPem(pem);
  return pem;
}

/**
 * Create a Ypay order with method=web. Returns the cashier URL and Ypay trade number.
 * Caller must have already created/persisted the local order number; out_trade_no is
 * also Ypay's idempotency key within its short window.
 */
export async function createYpayPayment(config = {}, input = {}) {
  const gateway = normalizeGateway(config.gateway);
  const pid = oneLine(config.pid);
  if (!pid) throw new YpayError('尚未配置 Ypay 商户号', { code: 'YPAY_NOT_CONFIGURED', status: 400 });
  const privateKey = config.privateKey;
  const platformPublicKey = config.platformPublicKey;
  privateKeyFromPem(privateKey);
  publicKeyFromPem(platformPublicKey);

  const outTradeNo = oneLine(input.outTradeNo);
  if (!outTradeNo) throw new YpayError('缺少订单号，无法创建 Ypay 支付', { code: 'YPAY_VALIDATION_ERROR', status: 400 });
  const money = centsToMoney(input.amountCents);
  const name = truncateName(input.name);
  const notifyUrl = oneLine(input.notifyUrl);
  const returnUrl = oneLine(input.returnUrl);
  if (!notifyUrl || !returnUrl) throw new YpayError('缺少异步通知或同步回跳地址', { code: 'YPAY_VALIDATION_ERROR', status: 400 });

  const params = {
    pid,
    out_trade_no: outTradeNo,
    notify_url: notifyUrl,
    return_url: returnUrl,
    name,
    money,
    method: 'web',
  };
  if (input.type) params.type = oneLine(input.type);

  const data = await callSigned({
    gateway,
    path: '/api/pay/create',
    params,
    privateKey,
    platformPublicKey,
    timeoutMs: config.timeoutMs,
    fetchImpl: config.fetchImpl,
    label: 'Ypay 下单',
  });
  const payInfo = oneLine(data.pay_info);
  const tradeNo = oneLine(data.trade_no);
  if (!payInfo || !tradeNo) {
    throw new YpayError('Ypay 下单成功但未返回收银台地址，请稍后重试', { code: 'YPAY_BAD_RESPONSE', status: 502 });
  }
  return { tradeNo, payType: oneLine(data.pay_type) || 'jump', payInfo, raw: data };
}

/** Query a Ypay order by local out_trade_no (or Ypay trade_no). Returns verified fields. */
export async function queryYpayPayment(config = {}, { outTradeNo = '', tradeNo = '' } = {}) {
  const gateway = normalizeGateway(config.gateway);
  const pid = oneLine(config.pid);
  if (!pid) throw new YpayError('尚未配置 Ypay 商户号', { code: 'YPAY_NOT_CONFIGURED', status: 400 });
  const params = { pid };
  if (tradeNo) params.trade_no = oneLine(tradeNo);
  else if (outTradeNo) params.out_trade_no = oneLine(outTradeNo);
  else throw new YpayError('缺少订单号，无法查询 Ypay 订单', { code: 'YPAY_VALIDATION_ERROR', status: 400 });

  const data = await callSigned({
    gateway,
    path: '/api/pay/query',
    params,
    privateKey: config.privateKey,
    platformPublicKey: config.platformPublicKey,
    timeoutMs: config.timeoutMs,
    fetchImpl: config.fetchImpl,
    label: 'Ypay 查单',
  });
  const status = Number(data.status);
  return {
    tradeNo: oneLine(data.trade_no),
    outTradeNo: oneLine(data.out_trade_no),
    apiTradeNo: oneLine(data.api_trade_no),
    status: Number.isFinite(status) ? status : -1,
    money: oneLine(data.money),
    amountCents: moneyToCents(data.money),
    type: oneLine(data.type),
    name: oneLine(data.name),
    buyer: oneLine(data.buyer),
    endTime: oneLine(data.endtime),
    raw: data,
  };
}

/**
 * Verify an incoming async notification (GET query params) or return_url params.
 * Throws on signature/timestamp/type errors; returns the normalized fields on success.
 */
export function verifyYpayCallback(params = {}, config = {}, { now = Math.floor(Date.now() / 1000) } = {}) {
  const clean = {};
  for (const [k, v] of Object.entries(params || {})) {
    if (v === undefined || v === null) continue;
    clean[k] = Array.isArray(v) ? v[0] : String(v);
  }
  verifySignedParams(clean, config.platformPublicKey, { now });
  const pid = oneLine(clean.pid);
  if (pid && oneLine(config.pid) && pid !== oneLine(config.pid)) {
    throw new YpayError('Ypay 通知的商户号与当前配置不一致', { code: 'YPAY_PID_MISMATCH', status: 400 });
  }
  if (!clean.out_trade_no || !clean.trade_no) {
    throw new YpayError('Ypay 通知缺少订单号', { code: 'YPAY_VALIDATION_ERROR', status: 400 });
  }
  if (!clean.trade_status) {
    throw new YpayError('Ypay 通知缺少交易状态', { code: 'YPAY_VALIDATION_ERROR', status: 400 });
  }
  return {
    pid,
    tradeNo: oneLine(clean.trade_no),
    outTradeNo: oneLine(clean.out_trade_no),
    tradeStatus: oneLine(clean.trade_status),
    money: oneLine(clean.money),
    amountCents: moneyToCents(clean.money),
    name: oneLine(clean.name),
    type: oneLine(clean.type),
    buyer: oneLine(clean.buyer),
    apiTradeNo: oneLine(clean.api_trade_no),
    param: oneLine(clean.param),
    raw: clean,
  };
}

/**
 * Probe the configured merchant: fetch/pin the platform key and verify the key pair by
 * querying a non-existent order. A valid merchant signature yields a signed "order not
 * found" reply, while bad keys/merchant ids fail auth with a different message.
 */
export async function testYpayConnection(config = {}) {
  const gateway = normalizeGateway(config.gateway);
  const pid = oneLine(config.pid);
  if (!pid) throw new YpayError('请先填写 Ypay 商户号', { code: 'YPAY_NOT_CONFIGURED', status: 400 });
  privateKeyFromPem(config.privateKey);
  let platformPublicKey = config.platformPublicKey;
  let fetchedPlatformKey = false;
  if (!platformPublicKey) {
    platformPublicKey = await fetchPlatformPublicKey(gateway, { timeoutMs: config.timeoutMs, fetchImpl: config.fetchImpl });
    fetchedPlatformKey = true;
  }
  const probeNo = `moss-probe-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`;
  let authOk = true;
  let probeMessage = '';
  try {
    await queryYpayPayment({ ...config, gateway, pid, platformPublicKey, privateKey: config.privateKey }, { outTradeNo: probeNo });
  } catch (err) {
    if (err instanceof YpayError && err.code === 'YPAY_API_ERROR') {
      const message = String(err.details?.ypayMessage || err.message || '');
      // Auth/key failures mean the credentials are not usable; "order not found" means the
      // signature was accepted and the merchant connection works.
      if (/签名|公钥|商户|权限|禁用|未配置|不存在该商户|密钥/.test(message)) {
        authOk = false;
        probeMessage = message;
      } else {
        probeMessage = message || '查单接口已响应';
      }
    } else {
      throw err;
    }
  }
  if (!authOk) {
    throw new YpayError(`Ypay 商户鉴权失败：${probeMessage || '请检查商户号、私钥与平台公钥'}`, {
      code: 'YPAY_AUTH_FAILED', status: 400, details: { ypayMessage: probeMessage },
    });
  }
  return {
    ok: true,
    pid,
    gateway,
    platformPublicKey,
    fetchedPlatformKey,
    platformKeyFingerprint: publicKeyFingerprint(platformPublicKey),
    probeMessage,
  };
}
