import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  YpayError, canonicalPayload, centsToMoney, createYpayPayment, moneyToCents, normalizeGateway,
  queryYpayPayment, signParams, testYpayConnection, truncateName, verifySignedParams, verifyYpayCallback,
} from './ypay.js';

function makeKeys() {
  const merchant = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const platform = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  return {
    merchantPrivate: merchant.privateKey.export({ type: 'pkcs8', format: 'pem' }),
    merchantPublic: merchant.publicKey.export({ type: 'spki', format: 'pem' }),
    platformPrivate: platform.privateKey.export({ type: 'pkcs8', format: 'pem' }),
    platformPublic: platform.publicKey.export({ type: 'spki', format: 'pem' }),
  };
}

function signedResponse(platformPrivate, data) {
  const params = {};
  for (const [k, v] of Object.entries(data)) params[k] = String(v);
  return JSON.parse(JSON.stringify(signParams(params, platformPrivate)));
}

function formBody(init) {
  return Object.fromEntries(new URLSearchParams(String(init.body || '')).entries());
}

function verifyRequest(params, merchantPublic) {
  const { sign, sign_type: signType, ...rest } = params;
  assert.equal(signType, 'RSA');
  assert.ok(Math.abs(Number(params.timestamp) - Math.floor(Date.now() / 1000)) < 10);
  const ok = crypto.verify('RSA-SHA256', Buffer.from(canonicalPayload(rest), 'utf8'), crypto.createPublicKey(merchantPublic), Buffer.from(sign, 'base64'));
  assert.equal(ok, true);
}

test('canonicalPayload sorts keys and skips empty, sign, sign_type', () => {
  const out = canonicalPayload({ b: '2', a: '1', sign: 'x', sign_type: 'RSA', empty: '', skip: undefined, c: 0 });
  assert.equal(out, 'a=1&b=2&c=0');
});

test('money conversion is exact', () => {
  assert.equal(centsToMoney(1), '0.01');
  assert.equal(centsToMoney(1990), '19.90');
  assert.equal(centsToMoney(100000), '1000.00');
  assert.equal(moneyToCents('0.01'), 1);
  assert.equal(moneyToCents('19.90'), 1990);
  assert.equal(moneyToCents('10'), 1000);
  assert.equal(moneyToCents('10.001'), null);
  assert.equal(moneyToCents('abc'), null);
  assert.throws(() => centsToMoney(0), YpayError);
  assert.throws(() => centsToMoney(10.5), YpayError);
});

test('normalizeGateway strips trailing slash and api suffix', () => {
  assert.equal(normalizeGateway('https://ypay.rust.eu.org/'), 'https://ypay.rust.eu.org');
  assert.equal(normalizeGateway('https://ypay.rust.eu.org/api/pay/'), 'https://ypay.rust.eu.org');
  assert.equal(normalizeGateway('127.0.0.1:18080'), 'https://127.0.0.1:18080');
});

test('truncateName respects 64-byte limit', () => {
  const name = '这是一个非常非常长的商品名称'.repeat(6);
  const truncated = truncateName(name);
  assert.ok(Buffer.byteLength(truncated, 'utf8') <= 64);
  assert.ok(truncated.length > 0);
});

test('createYpayPayment signs request and verifies response', async () => {
  const keys = makeKeys();
  let captured;
  const fetchImpl = async (url, init) => {
    captured = { url, params: formBody(init) };
    verifyRequest(captured.params, keys.merchantPublic);
    assert.equal(url, 'https://ypay.test/api/pay/create');
    const payload = signedResponse(keys.platformPrivate, {
      code: '0', trade_no: 'T123', pay_type: 'jump', pay_info: 'https://ypay.test/cashier.php?trade_no=T123',
    });
    return new Response(JSON.stringify(payload), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  const result = await createYpayPayment({
    gateway: 'https://ypay.test', pid: '2001', privateKey: keys.merchantPrivate,
    platformPublicKey: keys.platformPublic, fetchImpl,
  }, {
    outTradeNo: 'ORD-20261229-ABC123', amountCents: 1990, name: '咖啡豆礼盒',
    notifyUrl: 'https://moss.test/api/webhooks/ypay', returnUrl: 'https://moss.test/pay/ORD-20261229-ABC123?return=1',
  });
  assert.equal(result.tradeNo, 'T123');
  assert.equal(result.payInfo, 'https://ypay.test/cashier.php?trade_no=T123');
  assert.equal(captured.params.pid, '2001');
  assert.equal(captured.params.money, '19.90');
  assert.equal(captured.params.method, 'web');
});

test('createYpayPayment rejects tampered and unsigned error responses', async () => {
  const keys = makeKeys();
  const tampered = async () => new Response(JSON.stringify({
    code: 0, trade_no: 'T1', pay_info: 'https://evil.test/x', timestamp: String(Math.floor(Date.now() / 1000)),
    sign_type: 'RSA', sign: 'invalid',
  }), { status: 200 });
  await assert.rejects(
    createYpayPayment({
      gateway: 'https://ypay.test', pid: '2001', privateKey: keys.merchantPrivate,
      platformPublicKey: keys.platformPublic, fetchImpl: tampered,
    }, {
      outTradeNo: 'X1', amountCents: 1, name: 'x', notifyUrl: 'https://moss.test/notify', returnUrl: 'https://moss.test/ret',
    }),
    (err) => err instanceof YpayError && err.code === 'YPAY_SIGNATURE_INVALID',
  );

  const unsignedError = async () => new Response(JSON.stringify({ code: 1, msg: 'bad' }), { status: 200 });
  await assert.rejects(
    createYpayPayment({
      gateway: 'https://ypay.test', pid: '2001', privateKey: keys.merchantPrivate,
      platformPublicKey: keys.platformPublic, fetchImpl: unsignedError,
    }, {
      outTradeNo: 'X2', amountCents: 1, name: 'x', notifyUrl: 'https://moss.test/notify', returnUrl: 'https://moss.test/ret',
    }),
    (err) => err instanceof YpayError && err.code === 'YPAY_SIGN_MISSING',
  );
});

test('signed business error becomes YpayError with platform message', async () => {
  const keys = makeKeys();
  const fetchImpl = async () => new Response(JSON.stringify(signedResponse(keys.platformPrivate, { code: '-1', msg: '签名验证失败' })), { status: 200 });
  await assert.rejects(
    queryYpayPayment({
      gateway: 'https://ypay.test', pid: '2001', privateKey: keys.merchantPrivate,
      platformPublicKey: keys.platformPublic, fetchImpl,
    }, { outTradeNo: 'X3' }),
    (err) => err instanceof YpayError && err.code === 'YPAY_API_ERROR' && err.message.includes('签名验证失败'),
  );
});

test('queryYpayPayment parses verified query fields', async () => {
  const keys = makeKeys();
  const fetchImpl = async (url, init) => {
    const params = formBody(init);
    verifyRequest(params, keys.merchantPublic);
    assert.equal(url, 'https://ypay.test/api/pay/query');
    assert.equal(params.out_trade_no, 'ORD-1');
    const payload = signedResponse(keys.platformPrivate, {
      code: '0', trade_no: 'T9', out_trade_no: 'ORD-1', status: '1', money: '19.90',
      name: '礼盒', buyer: '张三', api_trade_no: 'A9',
    });
    return new Response(JSON.stringify(payload), { status: 200 });
  };
  const result = await queryYpayPayment({
    gateway: 'https://ypay.test', pid: '2001', privateKey: keys.merchantPrivate,
    platformPublicKey: keys.platformPublic, fetchImpl,
  }, { outTradeNo: 'ORD-1' });
  assert.equal(result.status, 1);
  assert.equal(result.amountCents, 1990);
  assert.equal(result.outTradeNo, 'ORD-1');
  assert.equal(result.tradeNo, 'T9');
});

test('verifyYpayCallback accepts a valid notification and rejects replays/tampering/wrong merchant', () => {
  const keys = makeKeys();
  const config = { pid: '2001', platformPublicKey: keys.platformPublic };
  const now = Math.floor(Date.now() / 1000);
  const base = {
    pid: '2001', trade_no: 'T7', out_trade_no: 'ORD-7', type: 'alipay', name: '礼盒',
    money: '19.90', trade_status: 'TRADE_SUCCESS', buyer: '张三', api_trade_no: 'A7',
    addtime: '2026-12-29 10:00:00', endtime: '2026-12-29 10:01:00', param: '',
  };
  const signed = signParams(base, keys.platformPrivate, { timestamp: now });
  const result = verifyYpayCallback(signed, config, { now });
  assert.equal(result.outTradeNo, 'ORD-7');
  assert.equal(result.amountCents, 1990);
  assert.equal(result.tradeStatus, 'TRADE_SUCCESS');

  assert.throws(() => verifyYpayCallback({ ...signed, money: '0.01' }, config, { now }), (err) => err.code === 'YPAY_SIGNATURE_INVALID');
  assert.throws(() => verifyYpayCallback(signed, config, { now: now + 301 }), (err) => err.code === 'YPAY_TIMESTAMP_INVALID');
  assert.throws(() => verifyYpayCallback(signed, { ...config, pid: '2002' }, { now }), (err) => err.code === 'YPAY_PID_MISMATCH');
  const md5 = { ...base, sign_type: 'MD5', sign: 'abc', timestamp: String(now) };
  assert.throws(() => verifyYpayCallback(md5, config, { now }), (err) => err.code === 'YPAY_SIGN_TYPE_INVALID');
});

test('verifySignedParams rejects missing platform key and bad PEM', () => {
  const keys = makeKeys();
  assert.throws(() => verifySignedParams({}, ''), (err) => err.code === 'YPAY_PLATFORM_KEY_MISSING');
  assert.throws(() => verifySignedParams({}, 'not-a-key'), (err) => err.code === 'YPAY_PLATFORM_KEY_INVALID');
  const signed = signParams({ a: '1' }, keys.platformPrivate);
  assert.equal(verifySignedParams(signed, keys.platformPublic), true);
});

test('testYpayConnection fetches key and distinguishes auth error from missing order', async () => {
  const keys = makeKeys();
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push(url);
    if (String(url).endsWith('/api/pay/pubkey')) return new Response(keys.platformPublic, { status: 200 });
    const params = formBody(init);
    verifyRequest(params, keys.merchantPublic);
    const payload = signedResponse(keys.platformPrivate, { code: '-1', msg: '当前订单不存在！' });
    return new Response(JSON.stringify(payload), { status: 200 });
  };
  const result = await testYpayConnection({
    gateway: 'https://ypay.test', pid: '2001', privateKey: keys.merchantPrivate, fetchImpl,
  });
  assert.equal(result.ok, true);
  assert.equal(result.fetchedPlatformKey, true);
  assert.equal(result.platformKeyFingerprint.length, 16);
  assert.equal(calls.length, 2);

  const authFail = async (url, init) => {
    if (String(url).endsWith('/api/pay/pubkey')) return new Response(keys.platformPublic, { status: 200 });
    const payload = signedResponse(keys.platformPrivate, { code: '-1', msg: '签名验证失败' });
    return new Response(JSON.stringify(payload), { status: 200 });
  };
  await assert.rejects(
    testYpayConnection({ gateway: 'https://ypay.test', pid: '2001', privateKey: keys.merchantPrivate, fetchImpl: authFail }),
    (err) => err instanceof YpayError && err.code === 'YPAY_AUTH_FAILED',
  );
});
