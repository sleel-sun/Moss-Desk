/**
 * server/billing.js 单元测试
 *
 * 运行：node --test server/tests/billing.test.mjs
 * 约束：不访问真实网络（默认把 globalThis.fetch 替换为抛错桩，所有网络函数注入 mock fetchImpl）。
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';

import {
  PRICE_CATALOG,
  priceOrder,
  createStripeCheckout,
  retrieveStripeSession,
  verifyStripeWebhook,
  testStripeKey,
  isStripePaidStatus,
} from '../billing.js';

/* -------------------------------------------------------------------------- */
/* 测试基础设施                                                                */
/* -------------------------------------------------------------------------- */

const NO_NETWORK_MESSAGE = '测试禁止访问真实网络';

async function noNetworkFetch(url) {
  throw new Error(`${NO_NETWORK_MESSAGE}: ${url}`);
}

// 任何漏传 fetchImpl 的调用都会触发这个桩，确保测试不会访问真实网络。
globalThis.fetch = noNetworkFetch;

const TEST_SECRET_KEY = 'sk_test_mock_key_123';
const LIVE_SECRET_KEY = 'sk_live_mock_key_456';
const WEBHOOK_SECRET = 'whsec_test_secret_789';
const CHECKOUT_URL = 'https://checkout.stripe.com/c/pay/cs_test_abc123';
const SUCCESS_URL = 'http://localhost:4310/pay/MD-20261228-0001?session_id={CHECKOUT_SESSION_ID}';
const CANCEL_URL = 'http://localhost:4310/site/wildway?checkout=cancelled';

function createFetchMock(responder) {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    const call = {
      url: String(url),
      method: init.method || 'GET',
      headers: init.headers || {},
      body: init.body,
      signal: init.signal,
    };
    calls.push(call);
    return responder(call, calls.length - 1);
  };
  fetchImpl.calls = calls;
  return fetchImpl;
}

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function headerValue(headers, name) {
  if (!headers) return undefined;
  const key = Object.keys(headers).find((k) => k.toLowerCase() === name.toLowerCase());
  return key ? headers[key] : undefined;
}

function checkoutSessionPayload(overrides = {}) {
  return {
    id: 'cs_test_abc123',
    object: 'checkout.session',
    url: CHECKOUT_URL,
    ...overrides,
  };
}

function storeOrder(overrides = {}) {
  return {
    orderNo: 'MD-20261228-0001',
    tenantId: 'tenant_wildway',
    kind: 'store',
    items: [
      { id: 'geisha', qty: 2 },
      { id: 'mist', qty: 1 },
    ],
    amountCents: 28400,
    currency: 'cny',
    customer: { email: 'lin@wildway.coffee', name: 'Lin' },
    ...overrides,
  };
}

function subscriptionOrder(overrides = {}) {
  return {
    orderNo: 'MD-20261228-0002',
    tenantId: 'tenant_wildway',
    kind: 'subscription',
    plan: 'monthly',
    items: [{ id: 'monthly', qty: 1 }],
    amountCents: 29800,
    currency: 'cny',
    customer: { email: 'sub@wildway.coffee', name: 'Sub Buyer' },
    ...overrides,
  };
}

function assertCheckoutRequest(call, { key = TEST_SECRET_KEY, idempotencyKey } = {}) {
  assert.equal(call.url, 'https://api.stripe.com/v1/checkout/sessions');
  assert.equal(call.method, 'POST');
  assert.equal(headerValue(call.headers, 'Authorization'), `Bearer ${key}`);
  assert.equal(headerValue(call.headers, 'Content-Type'), 'application/x-www-form-urlencoded');
  assert.equal(typeof call.body, 'string');
  if (idempotencyKey !== null) {
    assert.equal(headerValue(call.headers, 'Idempotency-Key'), idempotencyKey);
  }
  return new URLSearchParams(call.body);
}

async function expectRejects(action, pattern, check) {
  let caught = null;
  try {
    await action();
  } catch (err) {
    caught = err;
  }
  assert.ok(caught, `应当抛出错误（期望匹配 ${pattern}）`);
  assert.ok(caught instanceof Error, '抛出的应当是 Error');
  assert.match(caught.message, pattern);
  if (check) check(caught);
  return caught;
}

function signPayload(payload, secret, timestamp) {
  return createHmac('sha256', secret).update(`${timestamp}.${payload}`).digest('hex');
}

function buildSignatureHeader(payload, { secret = WEBHOOK_SECRET, timestamp, extraV1 = [] } = {}) {
  const signature = signPayload(payload, secret, timestamp);
  return [`t=${timestamp}`, ...extraV1.map((sig) => `v1=${sig}`), `v1=${signature}`].join(',');
}

const WEBHOOK_EVENT = {
  id: 'evt_test_1',
  object: 'event',
  type: 'checkout.session.completed',
  data: {
    object: {
      id: 'cs_test_abc123',
      object: 'checkout.session',
      status: 'complete',
      payment_status: 'paid',
      amount_total: 28400,
      currency: 'cny',
      metadata: { orderNo: 'MD-20261228-0001', tenantId: 'tenant_wildway' },
      client_reference_id: 'MD-20261228-0001',
    },
  },
};
const WEBHOOK_EVENT_JSON = JSON.stringify(WEBHOOK_EVENT);

/* -------------------------------------------------------------------------- */
/* 1. 价格目录与 priceOrder                                                    */
/* -------------------------------------------------------------------------- */

test('PRICE_CATALOG：商品与订阅价格、周期符合契约', () => {
  assert.deepEqual(
    { geisha: PRICE_CATALOG.store.geisha.priceCents, dusk: PRICE_CATALOG.store.dusk.priceCents, mist: PRICE_CATALOG.store.mist.priceCents },
    { geisha: 9800, dusk: 10800, mist: 8800 },
  );
  assert.equal(PRICE_CATALOG.store.geisha.id, 'geisha');
  assert.equal(PRICE_CATALOG.store.dusk.id, 'dusk');
  assert.equal(PRICE_CATALOG.store.mist.id, 'mist');
  for (const id of ['geisha', 'dusk', 'mist']) {
    assert.equal(typeof PRICE_CATALOG.store[id].name, 'string');
    assert.ok(PRICE_CATALOG.store[id].name.length > 0);
  }

  assert.deepEqual(
    {
      monthly: PRICE_CATALOG.subscription.monthly.priceCents,
      monthlyInterval: PRICE_CATALOG.subscription.monthly.interval,
      monthlyCount: PRICE_CATALOG.subscription.monthly.intervalCount,
      biweekly: PRICE_CATALOG.subscription.biweekly.priceCents,
      biweeklyInterval: PRICE_CATALOG.subscription.biweekly.interval,
      biweeklyCount: PRICE_CATALOG.subscription.biweekly.intervalCount,
    },
    {
      monthly: 29800,
      monthlyInterval: 'month',
      monthlyCount: 1,
      biweekly: 16800,
      biweeklyInterval: 'week',
      biweeklyCount: 2,
    },
  );
});

test('priceOrder(store)：按服务端目录计算金额并忽略调用方价格', () => {
  const result = priceOrder('store', [
    { id: 'geisha', qty: 2, priceCents: 1, name: '伪造名称' },
    { id: 'dusk', qty: 1 },
    { id: 'mist', qty: 3 },
  ]);

  assert.deepEqual(result, {
    items: [
      { id: 'geisha', name: PRICE_CATALOG.store.geisha.name, priceCents: 9800, qty: 2 },
      { id: 'dusk', name: PRICE_CATALOG.store.dusk.name, priceCents: 10800, qty: 1 },
      { id: 'mist', name: PRICE_CATALOG.store.mist.name, priceCents: 8800, qty: 3 },
    ],
    amountCents: 9800 * 2 + 10800 + 8800 * 3,
    currency: 'cny',
    kind: 'store',
  });
  assert.equal(result.amountCents, 56800);
  assert.ok(result.items[0].name.includes('歌姬'));
});

test('priceOrder(store)：重复商品合并数量，合并后超过 99 拒绝', () => {
  const merged = priceOrder('store', [
    { id: 'geisha', qty: 1 },
    { id: 'mist', qty: 2 },
    { id: 'geisha', qty: 2 },
  ]);
  assert.deepEqual(merged.items, [
    { id: 'geisha', name: PRICE_CATALOG.store.geisha.name, priceCents: 9800, qty: 3 },
    { id: 'mist', name: PRICE_CATALOG.store.mist.name, priceCents: 8800, qty: 2 },
  ]);
  assert.equal(merged.amountCents, 9800 * 3 + 8800 * 2);

  assert.throws(
    () => priceOrder('store', [{ id: 'geisha', qty: 60 }, { id: 'geisha', qty: 40 }]),
    /合计不能超过 99/,
  );
});

test('priceOrder(store)：数量边界 1 与 99 合法', () => {
  const one = priceOrder('store', [{ id: 'mist', qty: 1 }]);
  assert.equal(one.amountCents, 8800);
  assert.equal(one.items[0].qty, 1);

  const max = priceOrder('store', [{ id: 'geisha', qty: 99 }]);
  assert.equal(max.amountCents, 9800 * 99);
  assert.equal(max.items[0].qty, 99);
});

test('priceOrder(store)：非法商品/数量/结构抛出明确中文错误', () => {
  const badCases = [
    [[], /购物车不能为空/],
    [null, /购物车商品格式不正确/],
    ['geisha', /购物车商品格式不正确/],
    [{ id: 'geisha', qty: 1 }, /购物车商品格式不正确/],
    [[null], /商品条目格式不正确/],
    [['geisha'], /商品条目格式不正确/],
    [[{ id: 'latte', qty: 1 }], /未知商品：latte/],
    [[{ id: '', qty: 1 }], /未知商品/],
    [[{ qty: 1 }], /未知商品/],
    [[{ id: 'geisha', qty: 0 }], /数量必须为 1–99 的整数/],
    [[{ id: 'geisha', qty: -2 }], /数量必须为 1–99 的整数/],
    [[{ id: 'geisha', qty: 100 }], /数量必须为 1–99 的整数/],
    [[{ id: 'geisha', qty: 1.5 }], /数量必须为 1–99 的整数/],
    [[{ id: 'geisha', qty: '2' }], /数量必须为 1–99 的整数/],
    [[{ id: 'geisha', qty: NaN }], /数量必须为 1–99 的整数/],
    [[{ id: 'geisha', qty: Infinity }], /数量必须为 1–99 的整数/],
    [[{ id: 'geisha' }], /数量必须为 1–99 的整数/],
  ];
  for (const [items, pattern] of badCases) {
    assert.throws(
      () => priceOrder('store', items),
      (err) => {
        assert.ok(err instanceof Error);
        assert.match(err.message, pattern);
        return true;
      },
      `items=${JSON.stringify(items)}`,
    );
  }
});

test('priceOrder(subscription)：monthly / biweekly 金额与周期字段', () => {
  const monthly = priceOrder('subscription', 'monthly');
  assert.deepEqual(monthly, {
    items: [{ id: 'monthly', name: PRICE_CATALOG.subscription.monthly.name, priceCents: 29800, qty: 1 }],
    amountCents: 29800,
    currency: 'cny',
    kind: 'subscription',
    plan: 'monthly',
  });

  const biweekly = priceOrder('subscription', 'biweekly');
  assert.deepEqual(biweekly, {
    items: [{ id: 'biweekly', name: PRICE_CATALOG.subscription.biweekly.name, priceCents: 16800, qty: 1 }],
    amountCents: 16800,
    currency: 'cny',
    kind: 'subscription',
    plan: 'biweekly',
  });

  // 兼容 { plan } 与 [{ id, qty: 1 }] 形式
  assert.equal(priceOrder('subscription', { plan: 'monthly' }).amountCents, 29800);
  assert.equal(priceOrder('subscription', [{ id: 'biweekly', qty: 1 }]).plan, 'biweekly');
});

test('priceOrder(subscription)：非法计划/数量/类型抛出明确错误', () => {
  assert.throws(() => priceOrder('subscription', 'weekly'), /未知订阅计划：weekly/);
  assert.throws(() => priceOrder('subscription', ''), /缺少订阅计划/);
  assert.throws(() => priceOrder('subscription', null), /缺少订阅计划/);
  assert.throws(() => priceOrder('subscription', undefined), /缺少订阅计划/);
  assert.throws(() => priceOrder('subscription', {}), /缺少订阅计划/);
  assert.throws(() => priceOrder('subscription', []), /订阅计划只能包含 1 个条目/);
  assert.throws(() => priceOrder('subscription', [{ id: 'monthly', qty: 1 }, { id: 'monthly', qty: 1 }]), /订阅计划只能包含 1 个条目/);
  assert.throws(() => priceOrder('subscription', [{ id: 'monthly', qty: 2 }]), /订阅计划数量只能为 1/);
  assert.throws(() => priceOrder('subscription', [{ id: 'monthly', qty: 0 }]), /订阅计划数量只能为 1/);
  assert.throws(() => priceOrder('subscription', [{ id: 'weekly', qty: 1 }]), /未知订阅计划：weekly/);
});

test('priceOrder：kind 缺失/未知报错，大小写不敏感', () => {
  assert.throws(() => priceOrder(undefined, 'monthly'), /缺少订单类型/);
  assert.throws(() => priceOrder('', 'monthly'), /缺少订单类型/);
  assert.throws(() => priceOrder(42, 'monthly'), /缺少订单类型/);
  assert.throws(() => priceOrder('gift', []), /未知订单类型：gift/);
  assert.equal(priceOrder('STORE', [{ id: 'mist', qty: 1 }]).amountCents, 8800);
  assert.equal(priceOrder(' Subscription ', 'biweekly').amountCents, 16800);
});

/* -------------------------------------------------------------------------- */
/* 2. createStripeCheckout                                                     */
/* -------------------------------------------------------------------------- */

test('createStripeCheckout(store)：POST 表单字段、Header 与幂等键正确', async () => {
  const mock = createFetchMock(() => jsonResponse(checkoutSessionPayload()));
  const result = await createStripeCheckout({
    secretKey: TEST_SECRET_KEY,
    order: storeOrder(),
    successUrl: SUCCESS_URL,
    cancelUrl: CANCEL_URL,
    fetchImpl: mock,
  });

  assert.deepEqual(result, { id: 'cs_test_abc123', url: CHECKOUT_URL });
  assert.equal(mock.calls.length, 1);

  const call = mock.calls[0];
  const form = assertCheckoutRequest(call, { idempotencyKey: 'MD-20261228-0001' });

  assert.equal(form.get('mode'), 'payment');
  assert.equal(form.get('success_url'), SUCCESS_URL);
  assert.equal(form.get('cancel_url'), CANCEL_URL);
  assert.equal(form.get('client_reference_id'), 'MD-20261228-0001');
  assert.equal(form.get('metadata[orderNo]'), 'MD-20261228-0001');
  assert.equal(form.get('metadata[tenantId]'), 'tenant_wildway');
  assert.equal(form.get('customer_email'), 'lin@wildway.coffee');
  assert.equal(form.get('metadata[plan]'), null);

  // 第一项：geisha × 2（9800 分）
  assert.equal(form.get('line_items[0][price_data][currency]'), 'cny');
  assert.equal(form.get('line_items[0][price_data][unit_amount]'), '9800');
  assert.equal(form.get('line_items[0][price_data][product_data][name]'), PRICE_CATALOG.store.geisha.name);
  assert.equal(form.get('line_items[0][quantity]'), '2');
  // 第二项：mist × 1（8800 分）
  assert.equal(form.get('line_items[1][price_data][currency]'), 'cny');
  assert.equal(form.get('line_items[1][price_data][unit_amount]'), '8800');
  assert.equal(form.get('line_items[1][price_data][product_data][name]'), PRICE_CATALOG.store.mist.name);
  assert.equal(form.get('line_items[1][quantity]'), '1');
  // 一次性支付不带 recurring
  assert.equal(form.get('line_items[0][price_data][recurring][interval]'), null);
  assert.equal(form.get('line_items[0][price_data][recurring][interval_count]'), null);
  assert.equal(form.get('subscription_data[metadata][orderNo]'), null);
  // 订单号带到 PaymentIntent，供 payment_intent.succeeded webhook 定位订单
  assert.equal(form.get('payment_intent_data[metadata][orderNo]'), 'MD-20261228-0001');
  assert.equal(form.get('payment_intent_data[metadata][tenantId]'), 'tenant_wildway');

  // 请求体不含金额字段（金额只随 line item 提交）
  assert.equal(form.get('amount_total'), null);
  assert.equal(form.get('amount'), null);
});

test('createStripeCheckout(store)：订单里的伪造价格/名称不生效（只用服务端目录）', async () => {
  const mock = createFetchMock(() => jsonResponse(checkoutSessionPayload()));
  const order = storeOrder({
    items: [{ id: 'dusk', qty: 1, priceCents: 1, name: '伪造商品' }],
    amountCents: 1,
    tenantId: undefined,
    customer: { email: 'tamper@example.com', name: 'Tamper' },
  });

  await createStripeCheckout({
    secretKey: TEST_SECRET_KEY,
    order,
    successUrl: 'https://moss.example.com/pay/X?session_id={CHECKOUT_SESSION_ID}',
    cancelUrl: 'https://moss.example.com/site/wildway?checkout=cancelled',
    fetchImpl: mock,
  });

  const form = assertCheckoutRequest(mock.calls[0], { idempotencyKey: order.orderNo });
  assert.equal(form.get('line_items[0][price_data][unit_amount]'), '10800');
  assert.equal(form.get('line_items[0][price_data][product_data][name]'), PRICE_CATALOG.store.dusk.name);
  assert.equal(form.get('line_items[0][quantity]'), '1');
  assert.equal(form.get('metadata[tenantId]'), null);
  assert.equal(form.get('payment_intent_data[metadata][tenantId]'), null);
});

test('createStripeCheckout(store)：支持 customerEmail / order_no / 自定义幂等键 / 自定义货币', async () => {
  const mock = createFetchMock(() => jsonResponse(checkoutSessionPayload()));
  const order = storeOrder({
    orderNo: undefined,
    order_no: 'MD-LEGACY-0007',
    tenantId: undefined,
    currency: 'CNY',
    customer: {},
  });

  await createStripeCheckout({
    secretKey: TEST_SECRET_KEY,
    order,
    successUrl: SUCCESS_URL,
    cancelUrl: CANCEL_URL,
    customerEmail: 'override@example.com',
    currency: 'USD',
    idempotencyKey: 'idem-custom-001',
    fetchImpl: mock,
  });

  const form = assertCheckoutRequest(mock.calls[0], { idempotencyKey: 'idem-custom-001' });
  assert.equal(form.get('client_reference_id'), 'MD-LEGACY-0007');
  assert.equal(form.get('metadata[orderNo]'), 'MD-LEGACY-0007');
  assert.equal(form.get('customer_email'), 'override@example.com');
  assert.equal(form.get('line_items[0][price_data][currency]'), 'usd');
  assert.equal(form.get('line_items[1][price_data][currency]'), 'usd');
});

test('createStripeCheckout(subscription)：monthly 为 subscription 模式 + 月付 × 1', async () => {
  const mock = createFetchMock(() => jsonResponse(checkoutSessionPayload({ id: 'cs_sub_monthly' })));
  const result = await createStripeCheckout({
    secretKey: TEST_SECRET_KEY,
    order: subscriptionOrder(),
    successUrl: 'http://localhost:4310/pay/MD-20261228-0002?session_id={CHECKOUT_SESSION_ID}',
    cancelUrl: CANCEL_URL,
    fetchImpl: mock,
  });

  assert.deepEqual(result, { id: 'cs_sub_monthly', url: CHECKOUT_URL });
  const form = assertCheckoutRequest(mock.calls[0], { idempotencyKey: 'MD-20261228-0002' });

  assert.equal(form.get('mode'), 'subscription');
  assert.equal(form.get('client_reference_id'), 'MD-20261228-0002');
  assert.equal(form.get('metadata[orderNo]'), 'MD-20261228-0002');
  assert.equal(form.get('metadata[plan]'), 'monthly');
  assert.equal(form.get('metadata[tenantId]'), 'tenant_wildway');
  assert.equal(form.get('customer_email'), 'sub@wildway.coffee');

  assert.equal(form.get('line_items[0][price_data][currency]'), 'cny');
  assert.equal(form.get('line_items[0][price_data][unit_amount]'), '29800');
  assert.equal(form.get('line_items[0][price_data][product_data][name]'), PRICE_CATALOG.subscription.monthly.name);
  assert.equal(form.get('line_items[0][price_data][recurring][interval]'), 'month');
  assert.equal(form.get('line_items[0][price_data][recurring][interval_count]'), '1');
  assert.equal(form.get('line_items[0][quantity]'), '1');

  assert.equal(form.get('line_items[1][price_data][unit_amount]'), null);
  assert.equal(form.get('payment_intent_data[metadata][orderNo]'), null);
  assert.equal(form.get('subscription_data[metadata][orderNo]'), 'MD-20261228-0002');
  assert.equal(form.get('subscription_data[metadata][tenantId]'), 'tenant_wildway');
});

test('createStripeCheckout(subscription)：biweekly 为 week × 2，且可从 items 推导 plan', async () => {
  const mock = createFetchMock(() => jsonResponse(checkoutSessionPayload({ id: 'cs_sub_biweekly' })));
  const order = subscriptionOrder({
    orderNo: 'MD-20261228-0003',
    plan: undefined,
    items: [{ id: 'biweekly', qty: 1 }],
    amountCents: 16800,
  });

  await createStripeCheckout({
    secretKey: TEST_SECRET_KEY,
    order,
    successUrl: 'http://localhost:4310/pay/MD-20261228-0003?session_id={CHECKOUT_SESSION_ID}',
    cancelUrl: CANCEL_URL,
    fetchImpl: mock,
  });

  const form = assertCheckoutRequest(mock.calls[0], { idempotencyKey: 'MD-20261228-0003' });
  assert.equal(form.get('mode'), 'subscription');
  assert.equal(form.get('metadata[plan]'), 'biweekly');
  assert.equal(form.get('line_items[0][price_data][unit_amount]'), '16800');
  assert.equal(form.get('line_items[0][price_data][recurring][interval]'), 'week');
  assert.equal(form.get('line_items[0][price_data][recurring][interval_count]'), '2');
  assert.equal(form.get('line_items[0][quantity]'), '1');
});

test('createStripeCheckout：缺少必要参数时不发请求', async () => {
  const mock = createFetchMock(() => jsonResponse(checkoutSessionPayload()));
  const base = {
    secretKey: TEST_SECRET_KEY,
    order: storeOrder(),
    successUrl: SUCCESS_URL,
    cancelUrl: CANCEL_URL,
    fetchImpl: mock,
  };

  await expectRejects(() => createStripeCheckout({ ...base, secretKey: '' }), /缺少 Stripe 密钥/);
  await expectRejects(() => createStripeCheckout({ ...base, secretKey: undefined }), /缺少 Stripe 密钥/);
  await expectRejects(() => createStripeCheckout({ ...base, order: null }), /缺少订单信息/);
  await expectRejects(() => createStripeCheckout({ ...base, order: storeOrder({ orderNo: undefined }) }), /订单缺少订单号/);
  await expectRejects(() => createStripeCheckout({ ...base, successUrl: '' }), /缺少支付成功回跳地址/);
  await expectRejects(() => createStripeCheckout({ ...base, cancelUrl: undefined }), /缺少支付取消回跳地址/);
  await expectRejects(() => createStripeCheckout({ ...base, currency: 'yuan' }), /货币代码不合法/);
  await expectRejects(() => createStripeCheckout({ ...base, currency: 'c1a' }), /货币代码不合法/);
  await expectRejects(
    () => createStripeCheckout({ ...base, order: storeOrder({ items: [] }) }),
    /购物车不能为空/,
  );
  await expectRejects(
    () => createStripeCheckout({ ...base, order: storeOrder({ items: [{ id: 'geisha', qty: 999 }] }) }),
    /数量必须为 1–99 的整数/,
  );
  await expectRejects(
    () => createStripeCheckout({ ...base, order: subscriptionOrder({ plan: 'weekly' }) }),
    /未知订阅计划/,
  );
  await expectRejects(
    () => createStripeCheckout({ ...base, order: storeOrder({ kind: 'gift' }) }),
    /未知订单类型/,
  );
  await expectRejects(
    () => createStripeCheckout({ ...base, idempotencyKey: 'x'.repeat(256) }),
    /Idempotency-Key 长度/,
  );

  assert.equal(mock.calls.length, 0, '参数校验失败时不应调用 Stripe');
});

test('createStripeCheckout：fetchImpl 非函数 / 网络异常 / 超时中断均抛出中文错误', async () => {
  await expectRejects(
    () => createStripeCheckout({
      secretKey: TEST_SECRET_KEY,
      order: storeOrder(),
      successUrl: SUCCESS_URL,
      cancelUrl: CANCEL_URL,
      fetchImpl: {},
    }),
    /创建 Stripe 支付会话失败：fetchImpl 必须是函数/,
  );

  const failing = createFetchMock(async () => {
    throw new Error('socket hang up');
  });
  const networkErr = await expectRejects(
    () => createStripeCheckout({
      secretKey: TEST_SECRET_KEY,
      order: storeOrder(),
      successUrl: SUCCESS_URL,
      cancelUrl: CANCEL_URL,
      fetchImpl: failing,
    }),
    /创建 Stripe 支付会话失败：无法连接 Stripe：socket hang up/,
  );
  assert.equal(failing.calls.length, 1);
  assert.equal(networkErr.status, undefined);

  const aborting = createFetchMock(async () => {
    const err = new Error('This operation was aborted');
    err.name = 'AbortError';
    throw err;
  });
  await expectRejects(
    () => createStripeCheckout({
      secretKey: TEST_SECRET_KEY,
      order: storeOrder(),
      successUrl: SUCCESS_URL,
      cancelUrl: CANCEL_URL,
      fetchImpl: aborting,
    }),
    /创建 Stripe 支付会话失败：Stripe 请求超时/,
  );
});

test('createStripeCheckout：Stripe 非 2xx 解析错误消息抛错（保留 status 与 stripeError）', async () => {
  const mock = createFetchMock(() => jsonResponse({
    error: {
      type: 'card_error',
      code: 'card_declined',
      message: 'Your card was declined.',
    },
  }, 402));

  const err = await expectRejects(
    () => createStripeCheckout({
      secretKey: TEST_SECRET_KEY,
      order: storeOrder(),
      successUrl: SUCCESS_URL,
      cancelUrl: CANCEL_URL,
      fetchImpl: mock,
    }),
    /创建 Stripe 支付会话失败：Your card was declined\./,
  );
  assert.equal(err.status, 402);
  assert.equal(err.stripeError.code, 'card_declined');
  assert.equal(mock.calls.length, 1);
});

test('createStripeCheckout：Stripe 返回缺少 id/url 或无法解析时抛错', async () => {
  const noUrl = createFetchMock(() => jsonResponse({ id: 'cs_1' }));
  await expectRejects(
    () => createStripeCheckout({
      secretKey: TEST_SECRET_KEY,
      order: storeOrder(),
      successUrl: SUCCESS_URL,
      cancelUrl: CANCEL_URL,
      fetchImpl: noUrl,
    }),
    /Stripe 未返回支付跳转链接/,
  );

  const noId = createFetchMock(() => jsonResponse({ url: CHECKOUT_URL }));
  await expectRejects(
    () => createStripeCheckout({
      secretKey: TEST_SECRET_KEY,
      order: storeOrder(),
      successUrl: SUCCESS_URL,
      cancelUrl: CANCEL_URL,
      fetchImpl: noId,
    }),
    /Stripe 返回数据缺少会话 ID/,
  );

  const badJson = createFetchMock(() => new Response('<html>gateway</html>', { status: 200 }));
  await expectRejects(
    () => createStripeCheckout({
      secretKey: TEST_SECRET_KEY,
      order: storeOrder(),
      successUrl: SUCCESS_URL,
      cancelUrl: CANCEL_URL,
      fetchImpl: badJson,
    }),
    /Stripe 返回了无法解析的响应内容/,
  );

  const serverError = createFetchMock(() => new Response('', { status: 500 }));
  const err = await expectRejects(
    () => createStripeCheckout({
      secretKey: TEST_SECRET_KEY,
      order: storeOrder(),
      successUrl: SUCCESS_URL,
      cancelUrl: CANCEL_URL,
      fetchImpl: serverError,
    }),
    /创建 Stripe 支付会话失败：HTTP 500/,
  );
  assert.equal(err.status, 500);
});

test('createStripeCheckout：未注入 fetchImpl 时回退 globalThis.fetch（仍为本地 mock）', async () => {
  const mock = createFetchMock(() => jsonResponse(checkoutSessionPayload()));
  const original = globalThis.fetch;
  globalThis.fetch = mock;
  try {
    const result = await createStripeCheckout({
      secretKey: TEST_SECRET_KEY,
      order: storeOrder(),
      successUrl: SUCCESS_URL,
      cancelUrl: CANCEL_URL,
    });
    assert.deepEqual(result, { id: 'cs_test_abc123', url: CHECKOUT_URL });
    assert.equal(mock.calls.length, 1);
    assert.equal(mock.calls[0].url, 'https://api.stripe.com/v1/checkout/sessions');
  } finally {
    globalThis.fetch = original;
  }
});

test('createStripeCheckout：未注入 fetchImpl 且默认全局 fetch 被禁用时抛出网络错误（不触网）', async () => {
  await expectRejects(
    () => createStripeCheckout({
      secretKey: TEST_SECRET_KEY,
      order: storeOrder(),
      successUrl: SUCCESS_URL,
      cancelUrl: CANCEL_URL,
    }),
    new RegExp(`创建 Stripe 支付会话失败：无法连接 Stripe：${NO_NETWORK_MESSAGE}`),
  );
});

/* -------------------------------------------------------------------------- */
/* 3. retrieveStripeSession                                                    */
/* -------------------------------------------------------------------------- */

function sessionPayload(overrides = {}) {
  return {
    id: 'cs_test_abc123',
    object: 'checkout.session',
    status: 'complete',
    payment_status: 'paid',
    url: CHECKOUT_URL,
    amount_total: 29800,
    currency: 'cny',
    mode: 'subscription',
    metadata: { orderNo: 'MD-20261228-0002' },
    client_reference_id: 'MD-20261228-0002',
    ...overrides,
  };
}

test('retrieveStripeSession：GET 会话 URL/Header 正确并返回字段', async () => {
  const mock = createFetchMock(() => jsonResponse(sessionPayload()));

  const session = await retrieveStripeSession({
    secretKey: TEST_SECRET_KEY,
    sessionId: 'cs_test_abc123',
    fetchImpl: mock,
  });

  assert.equal(mock.calls.length, 1);
  const call = mock.calls[0];
  assert.equal(call.url, 'https://api.stripe.com/v1/checkout/sessions/cs_test_abc123');
  assert.equal(call.method, 'GET');
  assert.equal(headerValue(call.headers, 'Authorization'), `Bearer ${TEST_SECRET_KEY}`);
  assert.equal(headerValue(call.headers, 'Content-Type'), undefined);
  assert.equal(headerValue(call.headers, 'Idempotency-Key'), undefined);
  assert.equal(call.body, undefined);

  assert.deepEqual(session, {
    id: 'cs_test_abc123',
    status: 'complete',
    payment_status: 'paid',
    url: CHECKOUT_URL,
    amount_total: 29800,
    currency: 'cny',
    mode: 'subscription',
    metadata: { orderNo: 'MD-20261228-0002' },
    client_reference_id: 'MD-20261228-0002',
  });
  assert.equal(isStripePaidStatus(session), true);
});

test('retrieveStripeSession：sessionId 做 URL 编码，缺省字段归为 null/空对象', async () => {
  const mock = createFetchMock(() => jsonResponse({ id: 'cs_min', status: 'open', payment_status: 'unpaid' }));

  const session = await retrieveStripeSession({
    secretKey: TEST_SECRET_KEY,
    sessionId: 'cs test/1',
    fetchImpl: mock,
  });

  assert.equal(mock.calls[0].url, 'https://api.stripe.com/v1/checkout/sessions/cs%20test%2F1');
  assert.deepEqual(session, {
    id: 'cs_min',
    status: 'open',
    payment_status: 'unpaid',
    url: null,
    amount_total: null,
    currency: null,
    mode: null,
    metadata: {},
    client_reference_id: null,
  });
  assert.equal(isStripePaidStatus(session), false);
});

test('retrieveStripeSession：404 映射为中文未找到，其它错误与参数校验', async () => {
  const notFoundMock = createFetchMock(() => jsonResponse({
    error: { type: 'invalid_request_error', message: 'No such checkout.session: cs_bad' },
  }, 404));
  const notFound = await expectRejects(
    () => retrieveStripeSession({ secretKey: TEST_SECRET_KEY, sessionId: 'cs_bad', fetchImpl: notFoundMock }),
    /没有找到该 Stripe 支付会话/,
  );
  assert.equal(notFound.status, 404);
  assert.equal(notFoundMock.calls.length, 1);

  const serverMock = createFetchMock(() => jsonResponse({
    error: { type: 'api_error', message: 'Internal server error' },
  }, 500));
  const serverErr = await expectRejects(
    () => retrieveStripeSession({ secretKey: TEST_SECRET_KEY, sessionId: 'cs_1', fetchImpl: serverMock }),
    /查询 Stripe 支付会话失败：Internal server error/,
  );
  assert.equal(serverErr.status, 500);

  const unusedMock = createFetchMock(() => jsonResponse(sessionPayload()));
  await expectRejects(
    () => retrieveStripeSession({ secretKey: '', sessionId: 'cs_1', fetchImpl: unusedMock }),
    /缺少 Stripe 密钥/,
  );
  await expectRejects(
    () => retrieveStripeSession({ secretKey: TEST_SECRET_KEY, sessionId: '', fetchImpl: unusedMock }),
    /缺少 Stripe 支付会话 ID/,
  );
  assert.equal(unusedMock.calls.length, 0);

  const noIdMock = createFetchMock(() => jsonResponse({ status: 'open', payment_status: 'unpaid' }));
  await expectRejects(
    () => retrieveStripeSession({ secretKey: TEST_SECRET_KEY, sessionId: 'cs_1', fetchImpl: noIdMock }),
    /查询 Stripe 支付会话失败：Stripe 返回数据缺少会话 ID/,
  );
  assert.equal(noIdMock.calls.length, 1);
});

/* -------------------------------------------------------------------------- */
/* 4. verifyStripeWebhook                                                      */
/* -------------------------------------------------------------------------- */

test('verifyStripeWebhook：合法签名验证通过并返回事件对象（默认当前时间）', () => {
  const timestamp = Math.floor(Date.now() / 1000);
  const header = buildSignatureHeader(WEBHOOK_EVENT_JSON, { timestamp });
  const event = verifyStripeWebhook({
    payload: WEBHOOK_EVENT_JSON,
    signatureHeader: header,
    webhookSecret: WEBHOOK_SECRET,
  });
  assert.deepEqual(event, WEBHOOK_EVENT);
  assert.equal(isStripePaidStatus(event.data.object), true);
});

test('verifyStripeWebhook：支持 Buffer payload、多个 v1 与带空格的 Header', () => {
  const timestamp = Math.floor(Date.now() / 1000);
  const correct = signPayload(WEBHOOK_EVENT_JSON, WEBHOOK_SECRET, timestamp);
  const wrong = 'a'.repeat(64);
  const header = ` t=${timestamp} , v1=${wrong} , v1=${correct} `;

  const fromBuffer = verifyStripeWebhook({
    payload: Buffer.from(WEBHOOK_EVENT_JSON, 'utf8'),
    signatureHeader: header,
    webhookSecret: WEBHOOK_SECRET,
  });
  assert.deepEqual(fromBuffer, WEBHOOK_EVENT);

  // signatureHeader 以数组传入（Node 多值 header 场景）
  const fromArrayHeader = verifyStripeWebhook({
    payload: WEBHOOK_EVENT_JSON,
    signatureHeader: [header],
    webhookSecret: WEBHOOK_SECRET,
  });
  assert.deepEqual(fromArrayHeader, WEBHOOK_EVENT);
});

test('verifyStripeWebhook：时间容差（过期/过未来拒绝，边界内通过）', () => {
  const nowMs = 1_700_000_000_000;
  const baseSec = nowMs / 1000;

  const at = (timestamp, options = {}) => verifyStripeWebhook({
    payload: WEBHOOK_EVENT_JSON,
    signatureHeader: buildSignatureHeader(WEBHOOK_EVENT_JSON, { timestamp }),
    webhookSecret: WEBHOOK_SECRET,
    now: nowMs,
    ...options,
  });

  // 默认容差 300 秒
  assert.deepEqual(at(baseSec), WEBHOOK_EVENT);
  assert.deepEqual(at(baseSec - 300), WEBHOOK_EVENT);
  assert.deepEqual(at(baseSec + 300), WEBHOOK_EVENT);
  assert.throws(() => at(baseSec - 301), /Webhook 时间戳超出容差/);
  assert.throws(() => at(baseSec + 301), /Webhook 时间戳超出容差/);

  // 自定义容差 10 秒
  assert.deepEqual(at(baseSec - 10, { tolerance: 10 }), WEBHOOK_EVENT);
  assert.throws(() => at(baseSec - 11, { tolerance: 10 }), /Webhook 时间戳超出容差/);
  assert.throws(() => at(baseSec + 11, { tolerance: 10 }), /Webhook 时间戳超出容差/);

  // tolerance=0：只接受同一秒
  assert.deepEqual(at(baseSec, { tolerance: 0 }), WEBHOOK_EVENT);
  assert.throws(() => at(baseSec - 1, { tolerance: 0 }), /Webhook 时间戳超出容差/);

  // now 传 Date 对象也可
  const evt = verifyStripeWebhook({
    payload: WEBHOOK_EVENT_JSON,
    signatureHeader: buildSignatureHeader(WEBHOOK_EVENT_JSON, { timestamp: baseSec }),
    webhookSecret: WEBHOOK_SECRET,
    now: new Date(nowMs),
  });
  assert.deepEqual(evt, WEBHOOK_EVENT);
});

test('verifyStripeWebhook：篡改请求体/签名/密钥均失败', () => {
  const nowMs = 1_700_000_000_000;
  const timestamp = nowMs / 1000;
  const header = buildSignatureHeader(WEBHOOK_EVENT_JSON, { timestamp });
  const verify = (overrides = {}) => verifyStripeWebhook({
    payload: WEBHOOK_EVENT_JSON,
    signatureHeader: header,
    webhookSecret: WEBHOOK_SECRET,
    now: nowMs,
    ...overrides,
  });

  // 篡改请求体（哪怕只改一个字段）
  const tamperedPayload = WEBHOOK_EVENT_JSON.replace('paid', 'unpaid');
  assert.throws(() => verify({ payload: tamperedPayload }), /Webhook 签名验证失败/);

  // 错误密钥
  assert.throws(() => verify({ webhookSecret: 'whsec_wrong_secret' }), /Webhook 签名验证失败/);

  // 篡改签名（翻转一个 hex 字符）
  const correctSig = signPayload(WEBHOOK_EVENT_JSON, WEBHOOK_SECRET, timestamp);
  const flipped = `${correctSig[0] === 'a' ? 'b' : 'a'}${correctSig.slice(1)}`;
  assert.throws(
    () => verify({ signatureHeader: `t=${timestamp},v1=${flipped}` }),
    /Webhook 签名验证失败/,
  );

  // 签名长度/格式不对也不能让 timingSafeEqual 抛错
  assert.throws(
    () => verify({ signatureHeader: `t=${timestamp},v1=abcd` }),
    /Webhook 签名验证失败/,
  );
  assert.throws(
    () => verify({ signatureHeader: `t=${timestamp},v1=${'z'.repeat(64)}` }),
    /Webhook 签名验证失败/,
  );

  // 用旧时间戳签一个篡改后的请求体也不应通过
  const oldHeader = buildSignatureHeader(tamperedPayload, { timestamp: timestamp - 1000 });
  assert.throws(
    () => verify({ payload: tamperedPayload, signatureHeader: oldHeader }),
    /时间戳超出容差/,
  );
});

test('verifyStripeWebhook：Header/密钥/请求体缺失或格式错误', () => {
  const timestamp = Math.floor(Date.now() / 1000);
  const header = buildSignatureHeader(WEBHOOK_EVENT_JSON, { timestamp });
  const verify = (overrides = {}) => verifyStripeWebhook({
    payload: WEBHOOK_EVENT_JSON,
    signatureHeader: header,
    webhookSecret: WEBHOOK_SECRET,
    ...overrides,
  });

  assert.throws(() => verify({ webhookSecret: '' }), /缺少 Stripe Webhook 签名密钥/);
  assert.throws(() => verify({ webhookSecret: undefined }), /缺少 Stripe Webhook 签名密钥/);

  assert.throws(() => verify({ payload: undefined }), /缺少 Webhook 请求体/);
  assert.throws(() => verify({ payload: null }), /缺少 Webhook 请求体/);
  assert.throws(() => verify({ payload: JSON.parse(WEBHOOK_EVENT_JSON) }), /原始请求体字符串或 Buffer/);

  assert.throws(() => verify({ signatureHeader: undefined }), /缺少 stripe-signature 请求头/);
  assert.throws(() => verify({ signatureHeader: '' }), /缺少 stripe-signature 请求头/);
  assert.throws(() => verify({ signatureHeader: '   ' }), /缺少 stripe-signature 请求头/);
  assert.throws(() => verify({ signatureHeader: `v1=${signPayload(WEBHOOK_EVENT_JSON, WEBHOOK_SECRET, timestamp)}` }), /缺少有效的 t 时间戳/);
  assert.throws(() => verify({ signatureHeader: 't=abc,v1=deadbeef' }), /缺少有效的 t 时间戳/);
  assert.throws(() => verify({ signatureHeader: `t=${timestamp}` }), /缺少 v1 签名/);
  assert.throws(() => verify({ signatureHeader: `t=${timestamp},v1=` }), /缺少 v1 签名/);

  // 合法签名但请求体不是 JSON / 不是 JSON 对象
  const notJson = 'not-a-json-body';
  const notJsonHeader = buildSignatureHeader(notJson, { timestamp });
  assert.throws(
    () => verify({ payload: notJson, signatureHeader: notJsonHeader }),
    /Webhook 请求体不是合法的 JSON/,
  );
  for (const raw of ['null', '[]', '"text"', '123']) {
    const rawHeader = buildSignatureHeader(raw, { timestamp });
    assert.throws(
      () => verify({ payload: raw, signatureHeader: rawHeader }),
      /Webhook 事件格式不正确/,
      `payload=${raw}`,
    );
  }
});

/* -------------------------------------------------------------------------- */
/* 5. testStripeKey                                                            */
/* -------------------------------------------------------------------------- */

test('testStripeKey：GET /v1/account，返回 ok/accountId/country/mode', async () => {
  const mock = createFetchMock(() => jsonResponse({
    id: 'acct_test_123',
    object: 'account',
    country: 'CN',
    email: 'owner@wildway.coffee',
  }));

  const result = await testStripeKey(TEST_SECRET_KEY, mock);
  assert.deepEqual(result, {
    ok: true,
    accountId: 'acct_test_123',
    country: 'CN',
    mode: 'test',
  });
  assert.equal(mock.calls.length, 1);
  const call = mock.calls[0];
  assert.equal(call.url, 'https://api.stripe.com/v1/account');
  assert.equal(call.method, 'GET');
  assert.equal(headerValue(call.headers, 'Authorization'), `Bearer ${TEST_SECRET_KEY}`);
  assert.equal(headerValue(call.headers, 'Content-Type'), undefined);
  assert.equal(headerValue(call.headers, 'Idempotency-Key'), undefined);
  assert.equal(call.body, undefined);

  // live / restricted key 的 mode 识别
  const liveMock = createFetchMock(() => jsonResponse({ id: 'acct_live_1', country: 'CN' }));
  const live = await testStripeKey(LIVE_SECRET_KEY, liveMock);
  assert.equal(live.mode, 'live');
  assert.equal(headerValue(liveMock.calls[0].headers, 'Authorization'), `Bearer ${LIVE_SECRET_KEY}`);

  const rkTest = await testStripeKey('rk_test_abc', createFetchMock(() => jsonResponse({ id: 'acct_rk', country: 'US' })));
  assert.equal(rkTest.mode, 'test');
  const rkLive = await testStripeKey('rk_live_abc', createFetchMock(() => jsonResponse({ id: 'acct_rk2', country: 'US' })));
  assert.equal(rkLive.mode, 'live');

  const unknown = await testStripeKey('custom_key_value', createFetchMock(() => jsonResponse({ id: 'acct_x' })));
  assert.equal(unknown.ok, true);
  assert.equal(unknown.accountId, 'acct_x');
  assert.equal(unknown.country, null);
  assert.equal(unknown.mode, undefined);
});

test('testStripeKey：支持对象参数形式 { secretKey, fetchImpl }', async () => {
  const mock = createFetchMock(() => jsonResponse({ id: 'acct_obj_1', country: 'SG' }));
  const result = await testStripeKey({ secretKey: TEST_SECRET_KEY, fetchImpl: mock });
  assert.deepEqual(result, {
    ok: true,
    accountId: 'acct_obj_1',
    country: 'SG',
    mode: 'test',
  });
  assert.equal(mock.calls.length, 1);
});

test('testStripeKey：401/网络错误/缺字段/缺密钥均抛中文错误且不触网', async () => {
  const unauthorized = createFetchMock(() => jsonResponse({
    error: {
      type: 'invalid_request_error',
      code: 'api_key_invalid',
      message: 'Invalid API Key provided: sk_test_***',
    },
  }, 401));

  const authErr = await expectRejects(
    () => testStripeKey(TEST_SECRET_KEY, unauthorized),
    /Stripe 密钥验证失败：Invalid API Key provided/,
  );
  assert.equal(authErr.status, 401);
  assert.equal(authErr.stripeError.code, 'api_key_invalid');
  assert.equal(unauthorized.calls.length, 1);

  const networkFail = createFetchMock(async () => {
    throw new Error('connect ECONNREFUSED');
  });
  await expectRejects(
    () => testStripeKey(TEST_SECRET_KEY, networkFail),
    /Stripe 密钥验证失败：无法连接 Stripe：connect ECONNREFUSED/,
  );

  const noId = createFetchMock(() => jsonResponse({ object: 'account', country: 'CN' }));
  await expectRejects(
    () => testStripeKey(TEST_SECRET_KEY, noId),
    /Stripe 密钥验证失败：Stripe 返回数据缺少账号 ID/,
  );

  const unused = createFetchMock(() => jsonResponse({ id: 'acct_never' }));
  await expectRejects(() => testStripeKey('', unused), /缺少 Stripe 密钥/);
  await expectRejects(() => testStripeKey(undefined, unused), /缺少 Stripe 密钥/);
  assert.equal(unused.calls.length, 0);
});

/* -------------------------------------------------------------------------- */
/* 6. isStripePaidStatus                                                       */
/* -------------------------------------------------------------------------- */

test('isStripePaidStatus：已支付/无须支付/未支付/异常输入', () => {
  const cases = [
    [null, false],
    [undefined, false],
    ['paid', false],
    [123, false],
    [[], false],
    [{}, false],
    [{ status: 'complete', payment_status: 'paid' }, true],
    [{ status: 'complete', payment_status: 'no_payment_required', mode: 'subscription' }, true],
    [{ status: 'complete', payment_status: 'no_payment_required' }, true],
    [{ status: 'complete', payment_status: 'paid', mode: 'subscription' }, true],
    [{ payment_status: 'paid' }, true],
    [{ payment_status: 'paid', status: 'open' }, true],
    [{ status: 'complete', payment_status: 'unpaid' }, false],
    [{ status: 'open', payment_status: 'unpaid' }, false],
    [{ status: 'open', payment_status: 'no_payment_required' }, false],
    [{ status: 'expired', payment_status: 'unpaid' }, false],
    [{ status: 'complete' }, false],
    [{ status: 'complete', payment_status: 'processing' }, false],
    [{ mode: 'subscription', status: 'open', payment_status: 'unpaid' }, false],
    // PaymentIntent（payment_intent.succeeded 事件）
    [{ object: 'payment_intent', status: 'succeeded', amount: 28400 }, true],
    [{ object: 'payment_intent', status: 'succeeded', amount_received: 28400 }, true],
    [{ object: 'payment_intent', status: 'requires_payment_method' }, false],
    [{ object: 'payment_intent', status: 'processing' }, false],
    [{ object: 'payment_intent', status: 'canceled' }, false],
    [{ object: 'payment_intent' }, false],
    [{ object: 'setup_intent', status: 'succeeded' }, true],
    [{ object: 'setup_intent', status: 'requires_payment_method' }, false],
    // object 不是 payment_intent 时，status='succeeded' 不应被误判
    [{ status: 'succeeded' }, false],
  ];
  for (const [session, expected] of cases) {
    assert.equal(isStripePaidStatus(session), expected, `session=${JSON.stringify(session)}`);
  }
});

/* -------------------------------------------------------------------------- */
/* 7. 端到端（本地模拟）：验签 → 解析事件 → 判定支付 → 查询会话                  */
/* -------------------------------------------------------------------------- */

test('端到端：webhook 事件验签后 data.object 判定为已支付，retrieve 返回同状态', async () => {
  const timestamp = Math.floor(Date.now() / 1000);
  const event = verifyStripeWebhook({
    payload: WEBHOOK_EVENT_JSON,
    signatureHeader: buildSignatureHeader(WEBHOOK_EVENT_JSON, { timestamp }),
    webhookSecret: WEBHOOK_SECRET,
  });

  assert.equal(event.type, 'checkout.session.completed');
  assert.equal(event.data.object.metadata.orderNo, 'MD-20261228-0001');
  assert.equal(isStripePaidStatus(event.data.object), true);

  const mock = createFetchMock(() => jsonResponse({
    id: event.data.object.id,
    object: 'checkout.session',
    status: 'complete',
    payment_status: 'paid',
    url: CHECKOUT_URL,
    amount_total: 28400,
    currency: 'cny',
    mode: 'payment',
    metadata: event.data.object.metadata,
    client_reference_id: 'MD-20261228-0001',
  }));

  const session = await retrieveStripeSession({
    secretKey: TEST_SECRET_KEY,
    sessionId: event.data.object.id,
    fetchImpl: mock,
  });
  assert.equal(session.id, 'cs_test_abc123');
  assert.equal(session.amount_total, 28400);
  assert.equal(session.metadata.orderNo, 'MD-20261228-0001');
  assert.equal(isStripePaidStatus(session), true);
});
