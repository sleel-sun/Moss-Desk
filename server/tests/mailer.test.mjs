// server/tests/mailer.test.mjs
// 运行：node server/tests/mailer.test.mjs
// 不访问网络、不真实发信：sendSmtp/verifySmtp 使用注入的假 transport 或 nodemailer streamTransport。

import assert from 'node:assert/strict';
import nodemailer from 'nodemailer';

import {
  sendSmtp,
  verifySmtp,
  buildInviteEmail,
  buildOrderEmail,
  buildTestEmail,
} from '../mailer.js';

let passed = 0;
const failures = [];

async function test(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log(`ok - ${name}`);
  } catch (error) {
    failures.push({ name, error });
    console.error(`not ok - ${name}`);
    console.error(error);
  }
}

const BASE_CONFIG = {
  host: 'smtp.example.com',
  port: 587,
  secure: false,
  user: 'mailer@example.com',
  pass: 'secret-pass',
  fromName: 'Moss Desk',
  fromEmail: 'no-reply@example.com',
};

function fakeTransport({ sendResult, sendError, verifyError, verifyResult = true } = {}) {
  const calls = { sendMail: [], verify: 0, close: 0 };
  const transport = {
    async sendMail(mail) {
      calls.sendMail.push(mail);
      if (sendError) throw sendError;
      return sendResult ?? { messageId: '<mock-msg@example.com>', accepted: ['buyer@example.com'] };
    },
    async verify() {
      calls.verify += 1;
      if (verifyError) throw verifyError;
      return verifyResult;
    },
    close() {
      calls.close += 1;
    },
  };
  return { transport, calls };
}

// ---------------------------------------------------------------------------
// 模板
// ---------------------------------------------------------------------------

await test('buildInviteEmail：主题/HTML/纯文本包含邀请信息与品牌调性', () => {
  const mail = buildInviteEmail({
    inviteUrl: 'http://localhost:4310/invite/tok_abc123',
    tenantName: '野径咖啡',
    inviterName: '林晚',
    role: 'admin',
  });
  assert.match(mail.subject, /林晚/);
  assert.match(mail.subject, /野径咖啡/);
  assert.match(mail.subject, /Moss Desk/);
  assert.equal(typeof mail.html, 'string');
  assert.equal(typeof mail.text, 'string');
  // HTML：链接、租户、邀请人、角色中文、品牌色与结构
  assert.ok(mail.html.includes('href="http://localhost:4310/invite/tok_abc123"'));
  assert.ok(mail.html.includes('野径咖啡'));
  assert.ok(mail.html.includes('林晚'));
  assert.ok(mail.html.includes('管理员'));
  assert.ok(mail.html.includes('MOSS DESK'));
  assert.ok(mail.html.includes('#1f3a2e') || mail.html.includes('#244c3a'), '应使用森林绿品牌色');
  assert.ok(mail.html.includes('#f5efe4'), '应使用暖白背景');
  assert.ok(mail.html.includes('7 天内有效'));
  // 纯文本回退
  assert.ok(mail.text.includes('http://localhost:4310/invite/tok_abc123'));
  assert.ok(mail.text.includes('野径咖啡'));
  assert.ok(mail.text.includes('管理员'));
  assert.ok(mail.text.includes('林晚'));
  assert.ok(!mail.text.includes('<html'), '纯文本不应包含 HTML');
});

await test('buildInviteEmail：角色与默认值', () => {
  const mail = buildInviteEmail({ inviteUrl: 'https://moss.example.com/invite/x', role: 'agent' });
  assert.ok(mail.html.includes('客服成员'));
  assert.ok(mail.text.includes('客服成员'));
  assert.ok(mail.html.includes('Moss Desk'));
  assert.ok(mail.html.includes('工作区管理员'));
  // 未知角色原样展示（转义）
  const custom = buildInviteEmail({ inviteUrl: 'https://moss.example.com/invite/x', role: '运营<&>' });
  assert.ok(custom.html.includes('运营&lt;&amp;&gt;'));
  assert.ok(!custom.html.includes('运营<&>'));
});

await test('buildInviteEmail：HTML 转义且主题不注入换行', () => {
  const mail = buildInviteEmail({
    inviteUrl: 'https://moss.example.com/invite/x?a=1&b=2',
    tenantName: 'A&B <script>alert(1)</script>',
    inviterName: '<img src=x onerror=alert(1)>\r\nBcc: evil@example.com',
    role: 'admin',
  });
  assert.ok(!mail.html.includes('<script>'));
  assert.ok(!mail.html.includes('<img'));
  assert.ok(mail.html.includes('&lt;script&gt;'));
  assert.ok(mail.html.includes('A&amp;B'));
  assert.ok(mail.html.includes('href="https://moss.example.com/invite/x?a=1&amp;b=2"'));
  assert.ok(!/[\r\n]/.test(mail.subject), '主题不得包含换行');
  assert.ok(!/Bcc:\s*evil@example\.com/i.test(mail.subject.replace('Bcc: evil@example.com', '')) || !mail.subject.includes('\r\n'));
  // 文本中使用原始字符，但链接与内容完整
  assert.ok(mail.text.includes('https://moss.example.com/invite/x?a=1&b=2'));
});

await test('buildInviteEmail：参数校验（缺失/非法邀请链接）', () => {
  assert.throws(() => buildInviteEmail({}), /邀请链接/);
  assert.throws(() => buildInviteEmail(), /邀请链接/);
  assert.throws(() => buildInviteEmail({ inviteUrl: '   ' }), /邀请链接/);
  assert.throws(() => buildInviteEmail({ inviteUrl: 'javascript:alert(1)' }), /http/);
  assert.throws(() => buildInviteEmail({ inviteUrl: 'ftp://example.com/invite/x' }), /http/);
  assert.throws(() => buildInviteEmail({ inviteUrl: 'not a url' }), /邀请链接/);
  for (const fn of [
    () => buildInviteEmail({}),
    () => buildInviteEmail({ inviteUrl: 'javascript:alert(1)' }),
  ]) {
    try {
      fn();
      assert.fail('应当抛错');
    } catch (error) {
      assert.equal(error.code, 'MAIL_INVALID_TEMPLATE');
    }
  }
});

await test('buildOrderEmail：订单号、明细、金额、支付状态、查看链接', () => {
  const order = {
    orderNo: 'MOSS-20261228-0001',
    status: 'paid',
    items: [
      { id: 'geisha', name: '瑰夏 200g', priceCents: 9800, qty: 1 },
      { id: 'dusk', name: '暮色拼配 200g', priceCents: 10800, qty: 2 },
    ],
    amountCents: 31400,
    currency: 'cny',
    customer: { name: '陈默', email: 'chen@example.com' },
    paidAt: '2026-12-28T08:45:00.000Z',
  };
  const mail = buildOrderEmail({ order, tenantName: '野径咖啡', siteUrl: 'https://shop.example.com' });
  assert.match(mail.subject, /MOSS-20261228-0001/);
  assert.match(mail.subject, /野径咖啡/);
  assert.match(mail.subject, /订单/);

  for (const body of [mail.html, mail.text]) {
    assert.ok(body.includes('MOSS-20261228-0001'));
    assert.ok(body.includes('瑰夏 200g'));
    assert.ok(body.includes('暮色拼配 200g'));
    assert.ok(body.includes('¥98.00'), '单价/小计 ¥98.00');
    assert.ok(body.includes('¥216.00'), '小计 ¥216.00');
    assert.ok(body.includes('¥314.00'), '合计 ¥314.00');
    assert.ok(body.includes('已支付'));
    assert.ok(body.includes('陈默'));
    assert.ok(body.includes('2026-12-28 16:45'), '支付时间按北京时间格式化');
    assert.ok(body.includes('https://shop.example.com/pay/MOSS-20261228-0001'));
  }
  assert.ok(mail.html.includes('href="https://shop.example.com/pay/MOSS-20261228-0001"'));
  assert.ok(mail.html.includes('MOSS DESK'));
  assert.ok(mail.html.includes('#f5efe4'));
});

await test('buildOrderEmail：amountCents 优先、货币、末尾斜杠、无 siteUrl 时回退 checkoutUrl/相对链接', () => {
  const base = {
    orderNo: 'ORD-2',
    items: [{ name: 'Mist', priceCents: 8800, qty: 1 }],
    amountCents: 100,
    currency: 'usd',
    customer: { name: 'Alice' },
  };
  const withSite = buildOrderEmail({ order: base, tenantName: 'T', siteUrl: 'https://shop.example.com///' });
  assert.ok(withSite.text.includes('$1.00'), '使用 amountCents=100 → $1.00');
  assert.ok(withSite.text.includes('https://shop.example.com/pay/ORD-2'));
  assert.ok(!withSite.text.includes('shop.example.com///pay'));

  const withCheckout = buildOrderEmail({ order: { ...base, checkoutUrl: 'https://checkout.stripe.com/c/pay/cs_test_1' }, tenantName: 'T' });
  assert.ok(withCheckout.text.includes('https://checkout.stripe.com/c/pay/cs_test_1'));

  const relative = buildOrderEmail({ order: { ...base, checkoutUrl: '/pay/ORD-2' }, tenantName: 'T' });
  assert.ok(relative.text.includes('/pay/ORD-2'));
  assert.ok(!relative.text.includes('undefined'));

  const noCustomer = buildOrderEmail({ order: { orderNo: 'ORD-3', items: [], currency: 'cny' }, tenantName: 'T' });
  assert.ok(noCustomer.text.includes('ORD-3'));
  assert.ok(noCustomer.text.includes('订单明细'));
  assert.ok(!noCustomer.text.includes('undefined'));
});

await test('buildOrderEmail：HTML 转义与参数校验', () => {
  const mail = buildOrderEmail({
    order: {
      orderNo: 'ORD-<x>',
      items: [{ name: '<b>豆</b>&"', priceCents: 100, qty: 1 }],
      amountCents: 100,
      currency: 'cny',
      customer: { name: '<script>alert(1)</script>' },
    },
    tenantName: 'A<B>',
    siteUrl: 'https://shop.example.com',
  });
  assert.ok(!mail.html.includes('<script>'));
  assert.ok(!mail.html.includes('<b>豆</b>'));
  assert.ok(mail.html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
  assert.ok(mail.html.includes('&lt;b&gt;豆&lt;/b&gt;&amp;&quot;'));
  assert.ok(mail.html.includes('A&lt;B&gt;'));
  assert.ok(mail.html.includes('ORD-&lt;x&gt;'));

  assert.throws(() => buildOrderEmail({}), /订单/);
  assert.throws(() => buildOrderEmail({ order: {} }), /订单号/);
  assert.throws(() => buildOrderEmail({ order: { orderNo: '   ' } }), /订单号/);
  try {
    buildOrderEmail({ order: null });
    assert.fail('应当抛错');
  } catch (error) {
    assert.equal(error.code, 'MAIL_INVALID_TEMPLATE');
  }
});

await test('buildTestEmail：租户名与默认值', () => {
  const mail = buildTestEmail({ tenantName: '野径咖啡' });
  assert.match(mail.subject, /测试/);
  assert.ok(mail.subject.includes('野径咖啡'));
  assert.ok(mail.html.includes('野径咖啡'));
  assert.ok(mail.text.includes('野径咖啡'));
  assert.ok(mail.html.includes('MOSS DESK'));
  assert.ok(mail.html.includes('#f5efe4'));
  assert.ok(mail.text.includes('SMTP'));

  const fallback = buildTestEmail();
  assert.ok(fallback.subject.includes('Moss Desk'));
  assert.ok(fallback.html.includes('Moss Desk'));
  assert.equal(typeof buildTestEmail({}).text, 'string');
});

// ---------------------------------------------------------------------------
// sendSmtp
// ---------------------------------------------------------------------------

await test('sendSmtp：未配置或配置不完整时抛错', async () => {
  const cases = [
    [null, (e) => e.code === 'SMTP_NOT_CONFIGURED' && /未配置/.test(e.message)],
    [undefined, (e) => e.code === 'SMTP_NOT_CONFIGURED'],
    [{}, (e) => e.code === 'SMTP_NOT_CONFIGURED'],
    [{ fromEmail: 'a@b.co' }, (e) => e.code === 'SMTP_NOT_CONFIGURED' && /服务器地址/.test(e.message)],
    [{ host: 'smtp.example.com' }, (e) => e.code === 'SMTP_NOT_CONFIGURED' && /发件人/.test(e.message)],
    [{ host: 'smtp.example.com', fromEmail: 'not-an-email' }, (e) => e.code === 'SMTP_INVALID_CONFIG' && /发件人邮箱/.test(e.message)],
    [{ ...BASE_CONFIG, port: 0 }, (e) => e.code === 'SMTP_INVALID_CONFIG' && /端口/.test(e.message)],
    [{ ...BASE_CONFIG, port: 70000 }, (e) => e.code === 'SMTP_INVALID_CONFIG' && /端口/.test(e.message)],
    [{ ...BASE_CONFIG, port: 'abc' }, (e) => e.code === 'SMTP_INVALID_CONFIG' && /端口/.test(e.message)],
    [{ ...BASE_CONFIG, pass: '' }, (e) => e.code === 'SMTP_INVALID_CONFIG' && /密码/.test(e.message)],
    [{ ...BASE_CONFIG, user: '', pass: 'x' }, (e) => e.code === 'SMTP_INVALID_CONFIG' && /用户名/.test(e.message)],
    [{ ...BASE_CONFIG, replyTo: 'bad' }, (e) => e.code === 'SMTP_INVALID_CONFIG' && /replyTo/.test(e.message)],
  ];
  for (const [config, check] of cases) {
    await assert.rejects(
      sendSmtp(config, { to: 'buyer@example.com', subject: 's', html: '<p>x</p>' }, { transport: fakeTransport().transport }),
      (error) => {
        assert.ok(check(error), `unexpected error: ${error.code} ${error.message}`);
        return true;
      },
    );
  }
});

await test('sendSmtp：消息字段校验', async () => {
  const { transport, calls } = fakeTransport();
  const badMessages = [
    [null, /邮件内容无效/],
    [{ subject: 's', html: 'x' }, /收件人/],
    [{ to: '', subject: 's', html: 'x' }, /收件人/],
    [{ to: 'not-email', subject: 's', html: 'x' }, /收件人邮箱/],
    [{ to: 'a@b.co' }, /主题/],
    [{ to: 'a@b.co', subject: '   ', html: 'x' }, /主题/],
    [{ to: 'a@b.co', subject: 's' }, /正文/],
  ];
  for (const [message, pattern] of badMessages) {
    await assert.rejects(sendSmtp(BASE_CONFIG, message, { transport }), pattern);
  }
  assert.equal(calls.sendMail.length, 0, '校验失败不应调用 transport');
});

await test('sendSmtp：通过注入 transport 发送并规范化邮件字段（不访问网络）', async () => {
  const { transport, calls } = fakeTransport();
  const result = await sendSmtp(
    { ...BASE_CONFIG, replyTo: 'support@example.com' },
    {
      to: 'buyer@example.com',
      subject: ' 订单确认\r\nBcc: evil@example.com ',
      html: '<p>你好</p>',
      text: '你好',
    },
    { transport },
  );
  assert.deepEqual(result, { messageId: '<mock-msg@example.com>', accepted: ['buyer@example.com'] });
  assert.equal(calls.sendMail.length, 1);
  const mail = calls.sendMail[0];
  assert.equal(mail.from, '"Moss Desk" <no-reply@example.com>');
  assert.equal(mail.to, 'buyer@example.com');
  assert.equal(mail.subject, '订单确认 Bcc: evil@example.com');
  assert.ok(!/[\r\n]/.test(mail.subject), '主题中的换行被清理');
  assert.equal(mail.html, '<p>你好</p>');
  assert.equal(mail.text, '你好');
  assert.equal(mail.replyTo, 'support@example.com');
  assert.equal(calls.close, 0, '注入的 transport 不应被关闭');
});

await test('sendSmtp：多个收件人、无 fromName、仅 text、accepted 回退 envelope', async () => {
  const { transport, calls } = fakeTransport({
    sendResult: { messageId: '<x@y>', envelope: { from: 'a@b.co', to: ['one@example.com', 'two@example.com'] } },
  });
  const result = await sendSmtp(
    { host: 'smtp.example.com', port: 25, secure: false, fromEmail: 'a@b.co' },
    { to: ['one@example.com', 'two@example.com'], subject: 'S', text: 'plain only' },
    { transport },
  );
  assert.deepEqual(result.accepted, ['one@example.com', 'two@example.com']);
  assert.equal(result.messageId, '<x@y>');
  assert.equal(calls.sendMail[0].from, 'a@b.co');
  assert.equal(calls.sendMail[0].to, 'one@example.com, two@example.com');
  assert.equal(calls.sendMail[0].text, 'plain only');
  assert.equal(calls.sendMail[0].html, undefined);
  assert.equal(calls.sendMail[0].replyTo, undefined);

  // 结果里既无 accepted 也无 envelope 时回退到收件人列表
  const other = fakeTransport({ sendResult: { messageId: null } });
  const res2 = await sendSmtp(BASE_CONFIG, { to: 'solo@example.com', subject: 'S', html: 'h' }, { transport: other.transport });
  assert.deepEqual(res2, { messageId: null, accepted: ['solo@example.com'] });
});

await test('sendSmtp：createTransport 注入用于校验传输配置（超时 10s / secure / auth / 回收 close）', async () => {
  const captured = [];
  const { transport, calls } = fakeTransport();
  const createTransport = (options) => {
    captured.push(options);
    return transport;
  };
  await sendSmtp(
    { host: 'smtp.example.com', port: 465, secure: true, user: 'u@example.com', pass: 'p', fromName: 'M', fromEmail: 'm@example.com' },
    { to: 'x@example.com', subject: 'S', html: 'h' },
    { createTransport },
  );
  assert.equal(captured.length, 1);
  const opts = captured[0];
  assert.equal(opts.host, 'smtp.example.com');
  assert.equal(opts.port, 465);
  assert.equal(opts.secure, true);
  assert.deepEqual(opts.auth, { user: 'u@example.com', pass: 'p' });
  assert.equal(opts.connectionTimeout, 10000);
  assert.equal(opts.greetingTimeout, 10000);
  assert.equal(opts.socketTimeout, 10000);
  assert.equal(calls.close, 1, 'createTransport 创建的 transport 应被关闭');

  // port 465 未显式传 secure → secure=true；port 587 → secure=false；无 user → 无 auth
  const captured2 = [];
  await sendSmtp(
    { host: 'smtp.example.com', port: 465, fromEmail: 'a@b.co' },
    { to: 'x@example.com', subject: 'S', html: 'h' },
    { createTransport: (o) => { captured2.push(o); return fakeTransport().transport; } },
  );
  await sendSmtp(
    { host: 'smtp.example.com', port: 587, fromEmail: 'a@b.co' },
    { to: 'x@example.com', subject: 'S', html: 'h' },
    { createTransport: (o) => { captured2.push(o); return fakeTransport().transport; } },
  );
  assert.equal(captured2[0].secure, true);
  assert.equal(captured2[1].secure, false);
  assert.equal(captured2[0].auth, undefined);
  assert.equal(captured2[1].auth, undefined);
});

await test('sendSmtp：使用 nodemailer streamTransport 真实构建 MIME（本地，不发信）', async () => {
  let closed = 0;
  const result = await sendSmtp(
    BASE_CONFIG,
    { to: 'buyer@example.com', subject: 'Hello Stream', html: '<p>Hi there</p>', text: 'Hi there' },
    {
      createTransport: () => {
        const t = nodemailer.createTransport({ streamTransport: true, buffer: true, newline: 'unix' });
        const origClose = t.close?.bind(t);
        t.close = () => { closed += 1; try { origClose?.(); } catch { /* ignore */ } };
        return t;
      },
    },
  );
  assert.ok(result.messageId, '应返回 messageId');
  assert.deepEqual(result.accepted, ['buyer@example.com']);
  assert.equal(closed, 1);
});

await test('sendSmtp：发送失败包装为中文错误并保留 code/cause', async () => {
  const authErr = Object.assign(new Error('Invalid login: 535 5.7.8 Authentication failed'), { code: 'EAUTH' });
  const { transport } = fakeTransport({ sendError: authErr });
  await assert.rejects(
    sendSmtp(BASE_CONFIG, { to: 'x@example.com', subject: 'S', html: 'h' }, { transport }),
    (error) => {
      assert.match(error.message, /SMTP 认证失败/);
      assert.match(error.message, /535/);
      assert.equal(error.code, 'EAUTH');
      assert.equal(error.cause, authErr);
      return true;
    },
  );

  const timeoutErr = Object.assign(new Error('Connection timeout'), { code: 'ETIMEDOUT' });
  const second = fakeTransport({ sendError: timeoutErr });
  await assert.rejects(
    sendSmtp(BASE_CONFIG, { to: 'x@example.com', subject: 'S', html: 'h' }, { transport: second.transport }),
    (error) => {
      assert.match(error.message, /超时/);
      assert.equal(error.code, 'ETIMEDOUT');
      return true;
    },
  );

  const genericErr = new Error('550 mailbox unavailable');
  const third = fakeTransport({ sendError: genericErr });
  await assert.rejects(
    sendSmtp(BASE_CONFIG, { to: 'x@example.com', subject: 'S', html: 'h' }, { transport: third.transport }),
    (error) => {
      assert.match(error.message, /邮件发送失败/);
      assert.match(error.message, /550 mailbox unavailable/);
      assert.equal(error.code, 'SMTP_SEND_FAILED');
      return true;
    },
  );
});

// ---------------------------------------------------------------------------
// verifySmtp
// ---------------------------------------------------------------------------

await test('verifySmtp：成功返回 true，失败抛中文错误，未配置抛错', async () => {
  const ok = fakeTransport();
  const result = await verifySmtp(BASE_CONFIG, { transport: ok.transport });
  assert.equal(result, true);
  assert.equal(ok.calls.verify, 1);
  assert.equal(ok.calls.close, 0);

  const bad = fakeTransport({ verifyError: Object.assign(new Error('getaddrinfo ENOTFOUND smtp.example.com'), { code: 'ENOTFOUND' }) });
  await assert.rejects(
    verifySmtp(BASE_CONFIG, { transport: bad.transport }),
    (error) => {
      assert.match(error.message, /SMTP 连接验证失败/);
      assert.match(error.message, /ENOTFOUND/);
      assert.equal(error.code, 'ENOTFOUND');
      return true;
    },
  );

  await assert.rejects(verifySmtp({}, { transport: ok.transport }), (error) => error.code === 'SMTP_NOT_CONFIGURED');
  await assert.rejects(verifySmtp(null, { transport: ok.transport }), (error) => error.code === 'SMTP_NOT_CONFIGURED');

  // createTransport 创建的 transport 验证后关闭
  const created = fakeTransport();
  const captured = [];
  await verifySmtp(BASE_CONFIG, {
    createTransport: (opts) => {
      captured.push(opts);
      return created.transport;
    },
  });
  assert.equal(captured.length, 1);
  assert.equal(captured[0].connectionTimeout, 10000);
  assert.equal(captured[0].socketTimeout, 10000);
  assert.equal(created.calls.verify, 1);
  assert.equal(created.calls.close, 1);
});

// ---------------------------------------------------------------------------

if (failures.length) {
  console.error(`\n${failures.length} 个测试失败，${passed} 个通过`);
  process.exitCode = 1;
} else {
  console.log(`\n全部 ${passed} 个测试通过`);
}
