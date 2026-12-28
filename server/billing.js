/**
 * Moss Desk 支付后端模块（server/billing.js）
 *
 * 职责：
 *  - 服务端商品 / 订阅价格目录与订单计价（金额一律以“分”为单位，只信任服务端目录）
 *  - Stripe Checkout Session 创建与查询（原生 fetch，application/x-www-form-urlencoded）
 *  - Stripe Webhook 签名验证（Stripe-Signature: t=..., v1=... 的 HMAC-SHA256 + 时间容差）
 *  - Stripe secret key 校验（GET /v1/account）
 *  - 支付成功状态判定（isStripePaidStatus）
 *
 * 约定：
 *  - 只使用 Node 内置模块（node:crypto）与全局 fetch，不引入第三方依赖。
 *  - 所有网络函数都支持注入 `fetchImpl`（默认 globalThis.fetch），便于单测且不访问真实网络。
 *  - 失败一律抛出带中文说明的 Error；Stripe 上游错误挂在 err.stripeError，HTTP 状态挂在 err.status。
 *  - 金额单位：Stripe `unit_amount` 与本地 priceCents 均为最小货币单位“分”（cny → 1 元 = 100 分）。
 */

import { createHmac, timingSafeEqual } from 'node:crypto';

const STRIPE_API_BASE = 'https://api.stripe.com/v1';
const DEFAULT_CURRENCY = 'cny';
const MIN_QTY = 1;
const MAX_QTY = 99;
const DEFAULT_TIMEOUT_MS = 15_000;
const DEFAULT_WEBHOOK_TOLERANCE = 300;
const ORDER_KINDS = ['store', 'subscription'];

/**
 * 服务端商品与订阅价格目录（单位：分）。
 *  - store: geisha 9800 / dusk 10800 / mist 8800（咖啡豆 200g，免运费）
 *  - subscription: monthly 29800（每 1 月）/ biweekly 16800（每 2 周）
 */
export const PRICE_CATALOG = Object.freeze({
  store: Object.freeze({
    geisha: Object.freeze({ id: 'geisha', name: '歌姬咖啡豆 200g', priceCents: 9800 }),
    dusk: Object.freeze({ id: 'dusk', name: '暮林咖啡豆 200g', priceCents: 10800 }),
    mist: Object.freeze({ id: 'mist', name: '雾岭咖啡豆 200g', priceCents: 8800 }),
  }),
  subscription: Object.freeze({
    monthly: Object.freeze({
      id: 'monthly',
      name: '月度山野家',
      priceCents: 29800,
      interval: 'month',
      intervalCount: 1,
    }),
    biweekly: Object.freeze({
      id: 'biweekly',
      name: '双周尝鲜',
      priceCents: 16800,
      interval: 'week',
      intervalCount: 2,
    }),
  }),
});

/* -------------------------------------------------------------------------- */
/* 内部工具                                                                    */
/* -------------------------------------------------------------------------- */

function normalizeKind(kind) {
  if (typeof kind !== 'string' || !kind.trim()) {
    throw new Error('缺少订单类型（kind 必须为 store 或 subscription）');
  }
  const normalized = kind.trim().toLowerCase();
  if (!ORDER_KINDS.includes(normalized)) {
    throw new Error(`未知订单类型：${kind}`);
  }
  return normalized;
}

function normalizeQty(rawQty, itemName) {
  if (typeof rawQty !== 'number' || !Number.isInteger(rawQty) || rawQty < MIN_QTY || rawQty > MAX_QTY) {
    throw new Error(`商品「${itemName}」数量必须为 ${MIN_QTY}–${MAX_QTY} 的整数`);
  }
  return rawQty;
}

function priceStoreItems(items) {
  if (!Array.isArray(items)) throw new Error('购物车商品格式不正确（items 必须为数组）');
  if (items.length === 0) throw new Error('购物车不能为空');

  // 重复商品合并数量，避免绕过单条 1..99 的限制。
  const merged = new Map();
  for (const raw of items) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      throw new Error('商品条目格式不正确（应为 { id, qty }）');
    }
    const id = typeof raw.id === 'string' ? raw.id.trim() : '';
    const def = PRICE_CATALOG.store[id];
    if (!def) throw new Error(`未知商品：${id || '（缺少 id）'}`);
    const qty = normalizeQty(raw.qty, def.name);
    merged.set(id, (merged.get(id) || 0) + qty);
  }

  const pricedItems = [];
  let amountCents = 0;
  for (const [id, qty] of merged) {
    const def = PRICE_CATALOG.store[id];
    if (qty > MAX_QTY) {
      throw new Error(`商品「${def.name}」数量合计不能超过 ${MAX_QTY}`);
    }
    pricedItems.push({ id: def.id, name: def.name, priceCents: def.priceCents, qty });
    amountCents += def.priceCents * qty;
  }
  return { items: pricedItems, amountCents };
}

function resolveSubscriptionPlan(itemsOrPlan) {
  let rawId;
  if (typeof itemsOrPlan === 'string') {
    rawId = itemsOrPlan;
  } else if (Array.isArray(itemsOrPlan)) {
    if (itemsOrPlan.length !== 1) throw new Error('订阅计划只能包含 1 个条目');
    const only = itemsOrPlan[0];
    if (!only || typeof only !== 'object' || Array.isArray(only)) {
      throw new Error('订阅计划格式不正确');
    }
    rawId = only.id ?? only.plan;
    if (only.qty !== undefined && only.qty !== 1) {
      throw new Error('订阅计划数量只能为 1');
    }
  } else if (itemsOrPlan && typeof itemsOrPlan === 'object') {
    rawId = itemsOrPlan.plan ?? itemsOrPlan.id;
  }

  const plan = typeof rawId === 'string' ? rawId.trim() : '';
  if (!plan) throw new Error('缺少订阅计划（plan 必须为 monthly 或 biweekly）');
  if (!Object.prototype.hasOwnProperty.call(PRICE_CATALOG.subscription, plan)) {
    throw new Error(`未知订阅计划：${plan}`);
  }
  return PRICE_CATALOG.subscription[plan];
}

function requireSecretKey(secretKey) {
  if (typeof secretKey !== 'string' || !secretKey.trim()) {
    throw new Error('缺少 Stripe 密钥（secretKey）');
  }
  return secretKey.trim();
}

function detectStripeMode(secretKey) {
  const key = String(secretKey || '');
  if (key.startsWith('sk_live_') || key.startsWith('rk_live_')) return 'live';
  if (key.startsWith('sk_test_') || key.startsWith('rk_test_')) return 'test';
  return undefined;
}

function wrapStripeError(prefix, err) {
  const message = err && err.message ? err.message : String(err);
  const wrapped = new Error(`${prefix}：${message}`);
  if (err && err.status) wrapped.status = err.status;
  if (err && err.stripeError) wrapped.stripeError = err.stripeError;
  if (err && err.cause !== undefined) wrapped.cause = err.cause;
  return wrapped;
}

/**
 * 统一的 Stripe API 请求封装。
 * 返回解析后的 JSON；非 2xx 抛出带上游 message 的 Error（err.status / err.stripeError）。
 */
async function stripeRequest(
  path,
  { method = 'GET', secretKey, body, headers = {}, fetchImpl, timeoutMs } = {},
) {
  if (fetchImpl !== undefined && fetchImpl !== null && typeof fetchImpl !== 'function') {
    throw new Error('fetchImpl 必须是函数');
  }
  const doFetch = fetchImpl || globalThis.fetch;
  if (typeof doFetch !== 'function') {
    throw new Error('当前运行环境不支持 fetch，无法调用 Stripe');
  }

  const url = `${STRIPE_API_BASE}${path}`;
  const requestHeaders = { Authorization: `Bearer ${secretKey}` };
  let requestBody;

  if (body instanceof URLSearchParams) {
    requestHeaders['Content-Type'] = 'application/x-www-form-urlencoded';
    requestBody = body.toString();
  } else if (typeof body === 'string') {
    requestBody = body;
  } else if (body !== undefined && body !== null) {
    requestHeaders['Content-Type'] = 'application/x-www-form-urlencoded';
    requestBody = new URLSearchParams(body).toString();
  }
  for (const [name, value] of Object.entries(headers || {})) {
    if (value !== undefined && value !== null) requestHeaders[name] = String(value);
  }

  const init = { method: String(method).toUpperCase(), headers: requestHeaders };
  if (requestBody !== undefined) init.body = requestBody;

  const numericTimeout = Number(timeoutMs);
  const timeout = Number.isFinite(numericTimeout) && numericTimeout > 0 ? numericTimeout : DEFAULT_TIMEOUT_MS;
  let timer = null;
  if (typeof AbortController === 'function') {
    const controller = new AbortController();
    init.signal = controller.signal;
    timer = setTimeout(() => controller.abort(), timeout);
    if (typeof timer.unref === 'function') timer.unref();
  }

  let res;
  try {
    res = await doFetch(url, init);
  } catch (err) {
    if (err && (err.name === 'AbortError' || err.name === 'TimeoutError')) {
      throw new Error('Stripe 请求超时，请稍后重试');
    }
    throw new Error(`无法连接 Stripe：${err && err.message ? err.message : String(err)}`);
  } finally {
    if (timer) clearTimeout(timer);
  }

  if (!res || typeof res !== 'object') throw new Error('Stripe 返回了无效的响应');

  let text = '';
  try {
    if (typeof res.text === 'function') text = await res.text();
    else if (typeof res.json === 'function') text = JSON.stringify(await res.json());
  } catch (err) {
    throw new Error(`读取 Stripe 响应失败：${err && err.message ? err.message : String(err)}`);
  }

  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
  }

  const status = typeof res.status === 'number' ? res.status : 0;
  const ok = typeof res.ok === 'boolean' ? res.ok : status >= 200 && status < 300;
  if (!ok) {
    const info = data && typeof data === 'object' ? (data.error || data) : null;
    const message =
      (info && (info.message || info.msg)) ||
      (text ? text.slice(0, 200) : '') ||
      `HTTP ${status || '错误'}`;
    const err = new Error(String(message));
    err.status = status;
    if (data && data.error && typeof data.error === 'object') err.stripeError = data.error;
    throw err;
  }

  if (!text) return {};
  if (data === null) throw new Error('Stripe 返回了无法解析的响应内容');
  return data;
}

/* -------------------------------------------------------------------------- */
/* 价格目录与计价                                                              */
/* -------------------------------------------------------------------------- */

/**
 * 计算订单金额（只信任服务端 PRICE_CATALOG，不使用调用方传入的价格）。
 *
 * @param {'store'|'subscription'} kind 订单类型
 * @param {Array<{id: string, qty: number}>|string|{plan?: string, id?: string}|Array<{id: string, qty?: number}>} itemsOrPlan
 *        store：商品条目数组；subscription：计划 id（'monthly' | 'biweekly'），也兼容 { plan } 或 [{ id, qty: 1 }]
 * @returns {{ items: Array<{id: string, name: string, priceCents: number, qty: number}>, amountCents: number, currency: 'cny', kind: 'store'|'subscription', plan?: string }}
 */
export function priceOrder(kind, itemsOrPlan) {
  const normalizedKind = normalizeKind(kind);

  if (normalizedKind === 'store') {
    const { items, amountCents } = priceStoreItems(itemsOrPlan);
    return { items, amountCents, currency: DEFAULT_CURRENCY, kind: 'store' };
  }

  const def = resolveSubscriptionPlan(itemsOrPlan);
  return {
    items: [{ id: def.id, name: def.name, priceCents: def.priceCents, qty: 1 }],
    amountCents: def.priceCents,
    currency: DEFAULT_CURRENCY,
    kind: 'subscription',
    plan: def.id,
  };
}

/* -------------------------------------------------------------------------- */
/* Stripe Checkout                                                             */
/* -------------------------------------------------------------------------- */

/**
 * 创建 Stripe Checkout Session。
 *
 * 请求：POST https://api.stripe.com/v1/checkout/sessions
 *  - application/x-www-form-urlencoded
 *  - Authorization: Bearer <secretKey>
 *  - Idempotency-Key: 默认使用订单号
 *  - store：mode=payment，逐项 price_data（金额重新取自 PRICE_CATALOG）
 *  - subscription：mode=subscription，recurring interval week/month + interval_count 2/1，quantity=1
 *  - metadata[orderNo]、client_reference_id、metadata[tenantId]（如有）、metadata[plan]（订阅）
 *  - payment_intent_data[metadata][orderNo]（store）/ subscription_data[metadata][orderNo]（订阅）
 *    便于随后 payment_intent.succeeded 等事件直接拿到订单号
 *
 * @param {object} params
 * @param {string} params.secretKey Stripe secret key
 * @param {object} params.order 订单对象，至少包含 { orderNo | order_no, kind, items? , plan?, tenantId?, customer?: { email }, currency? }
 * @param {string} params.successUrl 支付成功回跳地址（可含 {CHECKOUT_SESSION_ID}）
 * @param {string} params.cancelUrl 支付取消回跳地址
 * @param {string} [params.customerEmail] 客户邮箱（默认取 order.customer.email）
 * @param {string} [params.currency] 货币代码（默认取 order.currency，再默认 cny，规范为小写）
 * @param {string} [params.idempotencyKey] 幂等键（默认使用订单号）
 * @param {Function} [params.fetchImpl] 测试注入的 fetch 实现（默认 globalThis.fetch）
 * @param {number} [params.timeoutMs] 请求超时（默认 15s）
 * @returns {Promise<{ id: string, url: string }>}
 */
export async function createStripeCheckout({
  secretKey,
  order,
  successUrl,
  cancelUrl,
  customerEmail,
  currency,
  idempotencyKey,
  fetchImpl,
  timeoutMs,
} = {}) {
  const key = requireSecretKey(secretKey);

  if (!order || typeof order !== 'object' || Array.isArray(order)) {
    throw new Error('缺少订单信息（order）');
  }
  const orderNo = String(order.orderNo ?? order.order_no ?? '').trim();
  if (!orderNo) throw new Error('订单缺少订单号（orderNo）');
  if (typeof successUrl !== 'string' || !successUrl.trim()) {
    throw new Error('缺少支付成功回跳地址（successUrl）');
  }
  if (typeof cancelUrl !== 'string' || !cancelUrl.trim()) {
    throw new Error('缺少支付取消回跳地址（cancelUrl）');
  }

  const kind = order.kind != null
    ? normalizeKind(order.kind)
    : (order.plan ? 'subscription' : 'store');

  let priced;
  let planDef = null;
  let plan = null;
  if (kind === 'subscription') {
    const candidatePlan = order.plan ?? (
      Array.isArray(order.items) && order.items.length === 1 ? order.items[0]?.id : undefined
    );
    priced = priceOrder('subscription', candidatePlan);
    plan = priced.plan;
    planDef = PRICE_CATALOG.subscription[plan];
  } else {
    priced = priceOrder('store', order.items);
  }

  const rawCurrency = currency ?? order.currency ?? DEFAULT_CURRENCY;
  const normalizedCurrency = String(rawCurrency ?? '').trim().toLowerCase();
  if (!/^[a-z]{3}$/.test(normalizedCurrency)) {
    throw new Error(`货币代码不合法（应为 3 位字母代码）：${rawCurrency}`);
  }

  const email = String(customerEmail ?? order.customer?.email ?? order.customerEmail ?? '').trim();
  const tenantId = order.tenantId ?? order.tenant_id ?? null;
  const mode = kind === 'subscription' ? 'subscription' : 'payment';

  const params = new URLSearchParams();
  params.set('mode', mode);
  params.set('success_url', successUrl.trim());
  params.set('cancel_url', cancelUrl.trim());
  params.set('client_reference_id', orderNo);
  params.set('metadata[orderNo]', orderNo);
  if (tenantId) params.set('metadata[tenantId]', String(tenantId));
  if (kind === 'subscription') params.set('metadata[plan]', plan);
  if (email) params.set('customer_email', email);

  priced.items.forEach((item, index) => {
    const prefix = `line_items[${index}]`;
    params.set(`${prefix}[price_data][currency]`, normalizedCurrency);
    params.set(`${prefix}[price_data][unit_amount]`, String(item.priceCents));
    params.set(`${prefix}[price_data][product_data][name]`, item.name);
    params.set(`${prefix}[quantity]`, String(kind === 'subscription' ? 1 : item.qty));
    if (kind === 'subscription') {
      params.set(`${prefix}[price_data][recurring][interval]`, planDef.interval);
      params.set(`${prefix}[price_data][recurring][interval_count]`, String(planDef.intervalCount));
    }
  });

  // 把订单号带到 PaymentIntent / Subscription 上，webhook 的 payment_intent.succeeded 才能定位订单。
  if (kind === 'subscription') {
    params.set('subscription_data[metadata][orderNo]', orderNo);
    if (tenantId) params.set('subscription_data[metadata][tenantId]', String(tenantId));
  } else {
    params.set('payment_intent_data[metadata][orderNo]', orderNo);
    if (tenantId) params.set('payment_intent_data[metadata][tenantId]', String(tenantId));
  }

  const idem = String(idempotencyKey ?? orderNo).trim() || orderNo;
  if (idem.length > 255) throw new Error('Idempotency-Key 长度不能超过 255 个字符');

  let data;
  try {
    data = await stripeRequest('/checkout/sessions', {
      method: 'POST',
      secretKey: key,
      body: params,
      headers: { 'Idempotency-Key': idem },
      fetchImpl,
      timeoutMs,
    });
  } catch (err) {
    throw wrapStripeError('创建 Stripe 支付会话失败', err);
  }

  if (!data || typeof data !== 'object' || !data.id) {
    throw new Error('创建 Stripe 支付会话失败：Stripe 返回数据缺少会话 ID');
  }
  if (typeof data.url !== 'string' || !data.url) {
    throw new Error('创建 Stripe 支付会话失败：Stripe 未返回支付跳转链接');
  }
  return { id: data.id, url: data.url };
}

/**
 * 查询 Stripe Checkout Session。
 * GET https://api.stripe.com/v1/checkout/sessions/<sessionId>
 *
 * @param {object} params
 * @param {string} params.secretKey
 * @param {string} params.sessionId
 * @param {Function} [params.fetchImpl]
 * @param {number} [params.timeoutMs]
 * @returns {Promise<{ id: string, status: string|null, payment_status: string|null, url: string|null, amount_total: number|null, currency: string|null, mode: string|null, metadata: object, client_reference_id: string|null }>}
 */
export async function retrieveStripeSession({ secretKey, sessionId, fetchImpl, timeoutMs } = {}) {
  const key = requireSecretKey(secretKey);
  if (typeof sessionId !== 'string' || !sessionId.trim()) {
    throw new Error('缺少 Stripe 支付会话 ID（sessionId）');
  }
  const id = sessionId.trim();

  let data;
  try {
    data = await stripeRequest(`/checkout/sessions/${encodeURIComponent(id)}`, {
      method: 'GET',
      secretKey: key,
      fetchImpl,
      timeoutMs,
    });
  } catch (err) {
    if (err && err.status === 404) {
      const notFound = new Error('没有找到该 Stripe 支付会话，可能已过期或订单不匹配');
      notFound.status = 404;
      throw notFound;
    }
    throw wrapStripeError('查询 Stripe 支付会话失败', err);
  }

  if (!data || typeof data !== 'object' || !data.id) {
    throw new Error('查询 Stripe 支付会话失败：Stripe 返回数据缺少会话 ID');
  }
  return {
    id: data.id,
    status: data.status ?? null,
    payment_status: data.payment_status ?? null,
    url: data.url ?? null,
    amount_total: data.amount_total ?? null,
    currency: data.currency ?? null,
    mode: data.mode ?? null,
    metadata: data.metadata && typeof data.metadata === 'object' ? data.metadata : {},
    client_reference_id: data.client_reference_id ?? null,
  };
}

/* -------------------------------------------------------------------------- */
/* Webhook 签名验证                                                           */
/* -------------------------------------------------------------------------- */

function parseSignatureHeader(headerValue) {
  let timestamp = null;
  const signatures = [];

  for (const rawPart of headerValue.split(',')) {
    const part = rawPart.trim();
    if (!part) continue;
    const sep = part.indexOf('=');
    if (sep <= 0) continue;
    const name = part.slice(0, sep).trim();
    const value = part.slice(sep + 1).trim();
    if (name === 't') {
      if (timestamp === null) timestamp = value;
    } else if (name === 'v1') {
      // 忽略空的 v1=，视为缺失签名而不是“签名不匹配”
      if (value) signatures.push(value);
    }
  }
  return { timestamp, signatures };
}

/**
 * 验证 Stripe Webhook 签名并返回事件对象。
 *
 * 规范：
 *  - Header：`t=<unix 秒>,v1=<hex sig>[,v1=<hex sig>...]`
 *  - 签名：HMAC-SHA256(`${t}.${rawPayload}`, webhookSecret) 的十六进制
 *  - 时间容差：|now - t| <= tolerance（秒），默认 300 秒
 *  - 使用 crypto.timingSafeEqual 逐个比对 v1 签名（允许密钥轮换期间存在多个 v1）
 *  - payload 必须是原始请求体字符串或 Buffer，不能传已解析对象（否则无法保证签名一致）
 *
 * @param {object} params
 * @param {string|Buffer} params.payload 原始请求体
 * @param {string} params.signatureHeader 请求头 stripe-signature
 * @param {string} params.webhookSecret Webhook 签名密钥（whsec_...）
 * @param {number} [params.tolerance=300] 时间容差（秒）
 * @param {number|Date} [params.now] 当前时间（毫秒时间戳或 Date，默认 Date.now()，便于测试注入）
 * @returns {object} 解析后的 Stripe Event 对象
 */
export function verifyStripeWebhook({
  payload,
  signatureHeader,
  webhookSecret,
  tolerance = DEFAULT_WEBHOOK_TOLERANCE,
  now,
} = {}) {
  const secretBuf = Buffer.isBuffer(webhookSecret)
    ? webhookSecret
    : typeof webhookSecret === 'string'
      ? Buffer.from(webhookSecret, 'utf8')
      : null;
  if (!secretBuf || secretBuf.length === 0) {
    throw new Error('缺少 Stripe Webhook 签名密钥（webhookSecret）');
  }

  let payloadBuf;
  if (Buffer.isBuffer(payload)) {
    payloadBuf = payload;
  } else if (typeof payload === 'string') {
    payloadBuf = Buffer.from(payload, 'utf8');
  } else {
    throw new Error('缺少 Webhook 请求体（payload 必须为原始请求体字符串或 Buffer）');
  }

  const rawHeader = Array.isArray(signatureHeader) ? signatureHeader.join(',') : signatureHeader;
  if (typeof rawHeader !== 'string' || !rawHeader.trim()) {
    throw new Error('缺少 stripe-signature 请求头');
  }

  const { timestamp, signatures } = parseSignatureHeader(rawHeader);
  if (!timestamp || !/^\d+$/.test(timestamp)) {
    throw new Error('stripe-signature 缺少有效的 t 时间戳');
  }
  if (signatures.length === 0) {
    throw new Error('stripe-signature 缺少 v1 签名');
  }

  const nowMs = now === undefined || now === null
    ? Date.now()
    : (now instanceof Date ? now.getTime() : Number(now));
  if (!Number.isFinite(nowMs)) {
    throw new Error('Webhook 验签的 now 参数无效');
  }

  const toleranceNumber = tolerance === undefined || tolerance === null ? DEFAULT_WEBHOOK_TOLERANCE : Number(tolerance);
  const toleranceSec = Number.isFinite(toleranceNumber) && toleranceNumber >= 0
    ? toleranceNumber
    : DEFAULT_WEBHOOK_TOLERANCE;

  const timestampSec = Number(timestamp);
  const driftSec = Math.abs(nowMs / 1000 - timestampSec);
  if (driftSec > toleranceSec) {
    throw new Error(`Webhook 时间戳超出容差（偏差 ${Math.round(driftSec)}s，允许 ${toleranceSec}s）`);
  }

  const signedPayload = Buffer.concat([Buffer.from(`${timestamp}.`, 'utf8'), payloadBuf]);
  const expected = createHmac('sha256', secretBuf).update(signedPayload).digest();

  let matched = false;
  for (const candidateHex of signatures) {
    if (!/^[0-9a-fA-F]{64}$/.test(candidateHex)) continue;
    const candidate = Buffer.from(candidateHex, 'hex');
    if (candidate.length === expected.length && timingSafeEqual(candidate, expected)) {
      matched = true;
      break;
    }
  }
  if (!matched) throw new Error('Webhook 签名验证失败');

  let event;
  try {
    event = JSON.parse(payloadBuf.toString('utf8'));
  } catch {
    throw new Error('Webhook 请求体不是合法的 JSON');
  }
  if (!event || typeof event !== 'object' || Array.isArray(event)) {
    throw new Error('Webhook 事件格式不正确（应为 JSON 对象）');
  }
  return event;
}

/* -------------------------------------------------------------------------- */
/* Stripe 密钥校验                                                             */
/* -------------------------------------------------------------------------- */

/**
 * 使用 GET /v1/account 校验 Stripe secret key。
 *
 * 兼容两种调用方式：
 *  - testStripeKey(secretKey, fetchImpl?)
 *  - testStripeKey({ secretKey, fetchImpl?, timeoutMs? })
 *
 * @returns {Promise<{ ok: true, accountId: string, country: string|null, mode: 'test'|'live'|undefined }>}
 */
export async function testStripeKey(secretKeyOrOptions, fetchImplOrOptions) {
  let secretKey;
  let fetchImpl;
  let timeoutMs;

  if (secretKeyOrOptions && typeof secretKeyOrOptions === 'object') {
    ({ secretKey, fetchImpl, timeoutMs } = secretKeyOrOptions);
  } else {
    secretKey = secretKeyOrOptions;
    if (typeof fetchImplOrOptions === 'function') {
      fetchImpl = fetchImplOrOptions;
    } else if (fetchImplOrOptions && typeof fetchImplOrOptions === 'object') {
      ({ fetchImpl, timeoutMs } = fetchImplOrOptions);
    }
  }

  const key = requireSecretKey(secretKey);

  let data;
  try {
    data = await stripeRequest('/account', { method: 'GET', secretKey: key, fetchImpl, timeoutMs });
  } catch (err) {
    throw wrapStripeError('Stripe 密钥验证失败', err);
  }

  if (!data || typeof data !== 'object' || !data.id) {
    throw new Error('Stripe 密钥验证失败：Stripe 返回数据缺少账号 ID');
  }
  return {
    ok: true,
    accountId: data.id,
    country: data.country ?? null,
    mode: detectStripeMode(key),
  };
}

/* -------------------------------------------------------------------------- */
/* 支付状态判定                                                                */
/* -------------------------------------------------------------------------- */

/**
 * 判断 Stripe Checkout Session 是否已支付。
 *
 * 约定：
 *  - payment_status === 'paid' → 已支付（无论是否订阅）
 *  - status === 'complete' 且 payment_status 为 'no_payment_required'（如 100% 优惠、试用期）→ 视为已支付
 *  - 订阅 Checkout 的 payment_status 可能为 paid / no_payment_required，因此同样覆盖
 *  - 其它情况（open/unpaid/expired 等）返回 false
 *
 * @param {object|null|undefined} session Stripe Checkout Session 对象（retrieveStripeSession 或 webhook data.object）
 * @returns {boolean}
 */
export function isStripePaidStatus(session) {
  if (!session || typeof session !== 'object') return false;
  const paymentStatus = session.payment_status;
  const status = session.status;
  if (paymentStatus === 'paid') return true;
  if (status === 'complete' && paymentStatus === 'no_payment_required') return true;
  // payment_intent.succeeded 等事件里的 PaymentIntent：其已支付状态是 status === 'succeeded'
  if ((session.object === 'payment_intent' || session.object === 'setup_intent') && status === 'succeeded') return true;
  return false;
}
