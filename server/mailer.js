// server/mailer.js
// SMTP 发信封装与邮件模板。契约见 docs/UPGRADE_CONTRACT.md §6.2。
//
// 导出：
//   sendSmtp(config, message, opts?)   → { messageId, accepted }
//   verifySmtp(config, opts?)          → true
//   buildInviteEmail({ inviteUrl, tenantName, inviterName, role }) → { subject, html, text }
//   buildOrderEmail({ order, tenantName, siteUrl })                → { subject, html, text }
//   buildTestEmail({ tenantName })                                 → { subject, html, text }
//
// opts 可选注入（用于测试，不访问外网）：
//   { transport }                   直接使用已有 nodemailer transport（不关闭）
//   { createTransport(cfg) }        自定义 transport 工厂（例如 streamTransport；由本模块关闭）
//
// config = { host, port, secure, user, pass, fromName, fromEmail, replyTo? }
// port 为数字（465 → secure true；587 → secure false），超时 10s。

import nodemailer from 'nodemailer';

const SMTP_TIMEOUT_MS = 10_000;
const EMAIL_RE = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;

const ROLE_LABELS = {
  owner: '所有者',
  admin: '管理员',
  agent: '客服成员',
  member: '成员',
  viewer: '只读成员',
};

function mailerError(message, { code = 'MAIL_ERROR', status = 400, cause } = {}) {
  const err = new Error(message);
  err.code = code;
  err.status = status;
  if (cause !== undefined) err.cause = cause;
  return err;
}

// ---------------------------------------------------------------------------
// HTML 工具
// ---------------------------------------------------------------------------

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function escapeAttr(value) {
  return escapeHtml(value).replace(/`/g, '&#96;');
}

function escapeDisplayName(name) {
  return String(name ?? '').replace(/[\r\n]+/g, ' ').replace(/\\/g, '\\\\').replace(/"/g, '\\"').trim();
}

/** 主题等单行文本：去除换行与控制字符，防止邮件头注入。 */
function oneLine(value) {
  return String(value ?? '').replace(/[\r\n\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();
}

const BRAND = {
  bg: '#f5efe4',
  card: '#fffdf8',
  border: '#ece3d4',
  green: '#1f3a2e',
  greenSoft: '#3f6b55',
  button: '#244c3a',
  coral: '#d97757',
  text: '#3a342d',
  muted: '#8a7f70',
  chipBg: '#f2ece0',
};

function layout({ title, preheader, bodyHtml, footerHtml }) {
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${escapeHtml(title)}</title>
</head>
<body style="margin:0;padding:0;background-color:${BRAND.bg};font-family:-apple-system,BlinkMacSystemFont,'Segoe UI','PingFang SC','Hiragino Sans GB','Microsoft YaHei',Helvetica,Arial,sans-serif;color:${BRAND.text};">
  <div style="display:none;font-size:1px;line-height:1px;max-height:0;max-width:0;opacity:0;overflow:hidden;color:${BRAND.bg};">${escapeHtml(preheader || '')}</div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:${BRAND.bg};padding:32px 16px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;background-color:${BRAND.card};border:1px solid ${BRAND.border};border-radius:16px;overflow:hidden;">
          <tr>
            <td style="padding:28px 32px 0 32px;">
              <div style="font-size:12px;letter-spacing:0.16em;text-transform:uppercase;font-weight:700;color:${BRAND.greenSoft};">MOSS DESK</div>
              <h1 style="margin:12px 0 0 0;font-size:22px;line-height:1.4;font-weight:700;color:${BRAND.green};">${escapeHtml(title)}</h1>
            </td>
          </tr>
          <tr>
            <td style="padding:14px 32px 28px 32px;font-size:15px;line-height:1.75;color:${BRAND.text};">
              ${bodyHtml}
            </td>
          </tr>
          <tr>
            <td style="padding:18px 32px;background-color:#f9f4ea;border-top:1px solid ${BRAND.border};font-size:12px;line-height:1.7;color:${BRAND.muted};">
              ${footerHtml || '本邮件由 Moss Desk 客服工作台自动发送，请勿直接回复。'}
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

function buttonHtml(label, href) {
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:22px 0 18px 0;"><tr><td style="border-radius:10px;background-color:${BRAND.button};"><a href="${escapeAttr(href)}" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:12px 24px;font-size:15px;font-weight:600;line-height:1.2;color:#fffdf8;text-decoration:none;border-radius:10px;">${escapeHtml(label)}</a></td></tr></table>`;
}

function linkFallbackHtml(href) {
  return `<p style="margin:0 0 16px 0;font-size:12px;line-height:1.7;color:${BRAND.muted};">如果按钮无法点击，请复制以下链接到浏览器打开：<br /><span style="color:${BRAND.greenSoft};word-break:break-all;">${escapeHtml(href)}</span></p>`;
}

function brandFooter(tenantName) {
  return `本邮件由 Moss Desk 客服工作台为「${escapeHtml(tenantName || 'Moss Desk')}」自动发送，请勿直接回复。`;
}

// ---------------------------------------------------------------------------
// SMTP 配置 / 消息规范化
// ---------------------------------------------------------------------------

function normalizeSmtpConfig(config) {
  if (!config || typeof config !== 'object') {
    throw mailerError('SMTP 未配置', { code: 'SMTP_NOT_CONFIGURED', status: 400 });
  }
  const host = String(config.host ?? '').trim();
  const fromEmail = String(config.fromEmail ?? '').trim();
  if (!host) {
    throw mailerError('SMTP 未配置：缺少服务器地址（host）', { code: 'SMTP_NOT_CONFIGURED', status: 400 });
  }
  if (!fromEmail) {
    throw mailerError('SMTP 未配置：缺少发件人邮箱（fromEmail）', { code: 'SMTP_NOT_CONFIGURED', status: 400 });
  }
  if (!EMAIL_RE.test(fromEmail)) {
    throw mailerError('发件人邮箱格式不正确', { code: 'SMTP_INVALID_CONFIG', status: 400 });
  }

  const rawPort = config.port;
  let port;
  if (rawPort === undefined || rawPort === null || rawPort === '') {
    port = config.secure ? 465 : 587;
  } else {
    port = Number(rawPort);
  }
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw mailerError('SMTP 端口无效（应为 1–65535 的整数）', { code: 'SMTP_INVALID_CONFIG', status: 400 });
  }

  const secure = config.secure === undefined || config.secure === null
    ? port === 465
    : Boolean(config.secure);

  const user = String(config.user ?? '').trim();
  const pass = typeof config.pass === 'string' ? config.pass : '';
  if (user && !pass) {
    throw mailerError('SMTP 配置不完整：缺少密码', { code: 'SMTP_INVALID_CONFIG', status: 400 });
  }
  if (!user && pass) {
    throw mailerError('SMTP 配置不完整：缺少用户名', { code: 'SMTP_INVALID_CONFIG', status: 400 });
  }

  const fromName = String(config.fromName ?? '').trim();
  const replyTo = String(config.replyTo ?? '').trim();
  if (replyTo && !EMAIL_RE.test(replyTo)) {
    throw mailerError('回复邮箱（replyTo）格式不正确', { code: 'SMTP_INVALID_CONFIG', status: 400 });
  }

  return { host, port, secure, user, pass, fromName, fromEmail, replyTo };
}

function buildTransportOptions(cfg) {
  const options = {
    host: cfg.host,
    port: cfg.port,
    secure: cfg.secure,
    connectionTimeout: SMTP_TIMEOUT_MS,
    greetingTimeout: SMTP_TIMEOUT_MS,
    socketTimeout: SMTP_TIMEOUT_MS,
    pool: false,
    logger: false,
    debug: false,
  };
  if (cfg.user) {
    options.auth = { user: cfg.user, pass: cfg.pass };
  }
  return options;
}

function createSmtpTransport(cfg, opts = {}) {
  const options = opts || {};
  if (typeof options.createTransport === 'function') {
    const transport = options.createTransport(buildTransportOptions(cfg));
    if (!transport || typeof transport.sendMail !== 'function') {
      throw mailerError('邮件传输通道初始化失败', { code: 'SMTP_TRANSPORT_FAILED', status: 500 });
    }
    return { transport, owned: true };
  }
  if (options.transport && typeof options.transport.sendMail === 'function') {
    return { transport: options.transport, owned: false };
  }
  try {
    return { transport: nodemailer.createTransport(buildTransportOptions(cfg)), owned: true };
  } catch (error) {
    throw mailerError(`邮件传输通道初始化失败：${error?.message || error}`, {
      code: 'SMTP_TRANSPORT_FAILED',
      status: 500,
      cause: error,
    });
  }
}

function normalizeMessage(message, cfg) {
  if (!message || typeof message !== 'object') {
    throw mailerError('邮件内容无效', { code: 'MAIL_INVALID_MESSAGE', status: 400 });
  }
  const toRaw = message.to;
  const recipients = (Array.isArray(toRaw) ? toRaw : [toRaw])
    .map((v) => String(v ?? '').trim())
    .filter(Boolean);
  if (recipients.length === 0) {
    throw mailerError('邮件缺少收件人', { code: 'MAIL_INVALID_MESSAGE', status: 400 });
  }
  for (const recipient of recipients) {
    if (!EMAIL_RE.test(recipient)) {
      throw mailerError(`收件人邮箱格式不正确：${recipient}`, { code: 'MAIL_INVALID_MESSAGE', status: 400 });
    }
  }
  const subject = typeof message.subject === 'string' ? message.subject.replace(/[\r\n]+/g, ' ').trim() : '';
  if (!subject) {
    throw mailerError('邮件缺少主题', { code: 'MAIL_INVALID_MESSAGE', status: 400 });
  }
  const html = typeof message.html === 'string' ? message.html : '';
  const text = typeof message.text === 'string' ? message.text : '';
  if (!html && !text) {
    throw mailerError('邮件缺少正文', { code: 'MAIL_INVALID_MESSAGE', status: 400 });
  }

  const from = cfg.fromName
    ? `"${escapeDisplayName(cfg.fromName)}" <${cfg.fromEmail}>`
    : cfg.fromEmail;
  const mail = {
    from,
    to: recipients.join(', '),
    subject,
  };
  if (text) mail.text = text;
  if (html) mail.html = html;
  if (cfg.replyTo) mail.replyTo = cfg.replyTo;
  return mail;
}

function wrapSmtpError(error) {
  const raw = error && error.message ? String(error.message) : String(error);
  let message = `邮件发送失败：${raw}`;
  if (error?.code === 'ETIMEDOUT' || /timeout|timed out/i.test(raw)) {
    message = `邮件发送超时（${SMTP_TIMEOUT_MS / 1000} 秒）：${raw}`;
  } else if (error?.code === 'EAUTH' || /auth/i.test(raw)) {
    message = `SMTP 认证失败：${raw}`;
  }
  return mailerError(message, {
    code: error?.code || 'SMTP_SEND_FAILED',
    status: 502,
    cause: error,
  });
}

// ---------------------------------------------------------------------------
// 导出：sendSmtp / verifySmtp
// ---------------------------------------------------------------------------

/**
 * 发送邮件。未配置（缺 host/fromEmail 等）或发送失败时抛错。
 * @param {{ host: string, port: number|string, secure?: boolean, user?: string, pass?: string, fromName?: string, fromEmail: string, replyTo?: string }} config
 * @param {{ to: string|string[], subject: string, html?: string, text?: string }} message
 * @param {{ transport?: object, createTransport?: (options: object) => object }} [opts]
 * @returns {Promise<{ messageId: string|null, accepted: string[] }>}
 */
export async function sendSmtp(config, message, opts = {}) {
  const cfg = normalizeSmtpConfig(config);
  const mail = normalizeMessage(message, cfg);
  const { transport, owned } = createSmtpTransport(cfg, opts);
  try {
    const info = await transport.sendMail(mail);
    const messageId = info?.messageId ? String(info.messageId) : null;
    let accepted = [];
    if (Array.isArray(info?.accepted) && info.accepted.length) {
      accepted = info.accepted.map(String);
    } else if (Array.isArray(info?.envelope?.to)) {
      accepted = info.envelope.to.map(String);
    } else if (typeof info?.envelope?.to === 'string' && info.envelope.to) {
      accepted = [info.envelope.to];
    } else {
      accepted = mail.to.split(',').map((s) => s.trim()).filter(Boolean);
    }
    return { messageId, accepted };
  } catch (error) {
    throw wrapSmtpError(error);
  } finally {
    if (owned && typeof transport.close === 'function') {
      try { transport.close(); } catch { /* ignore */ }
    }
  }
}

/**
 * 验证 SMTP 连接；成功返回 true，失败抛错。
 * @returns {Promise<true>}
 */
export async function verifySmtp(config, opts = {}) {
  const cfg = normalizeSmtpConfig(config);
  const { transport, owned } = createSmtpTransport(cfg, opts);
  try {
    await transport.verify();
    return true;
  } catch (error) {
    const raw = error && error.message ? String(error.message) : String(error);
    throw mailerError(`SMTP 连接验证失败：${raw}`, {
      code: error?.code || 'SMTP_VERIFY_FAILED',
      status: 502,
      cause: error,
    });
  } finally {
    if (owned && typeof transport.close === 'function') {
      try { transport.close(); } catch { /* ignore */ }
    }
  }
}

// ---------------------------------------------------------------------------
// 导出：模板构建
// ---------------------------------------------------------------------------

function requireHref(value, label) {
  const raw = typeof value === 'string' ? value.trim() : '';
  if (!raw) throw mailerError(`${label}不能为空`, { code: 'MAIL_INVALID_TEMPLATE', status: 400 });
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    throw mailerError(`${label}格式不正确`, { code: 'MAIL_INVALID_TEMPLATE', status: 400 });
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw mailerError(`${label}仅支持 http/https 链接`, { code: 'MAIL_INVALID_TEMPLATE', status: 400 });
  }
  return raw;
}

function roleLabel(role) {
  const key = String(role ?? '').trim().toLowerCase();
  if (!key) return ROLE_LABELS.agent;
  return ROLE_LABELS[key] || String(role).trim();
}

function formatMoney(cents, currency = 'cny') {
  const cur = String(currency || 'cny').toLowerCase();
  const amount = (Number(cents) || 0) / 100;
  let symbol;
  if (cur === 'cny' || cur === 'rmb') symbol = '¥';
  else if (cur === 'usd') symbol = '$';
  else if (cur === 'eur') symbol = '€';
  else if (cur === 'gbp') symbol = '£';
  else symbol = `${cur.toUpperCase()} `;
  return `${symbol}${amount.toFixed(2)}`;
}

function formatDateTime(value) {
  if (!value) return '';
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  // 固定按北京时间（UTC+8）格式化，避免服务器时区差异
  const shifted = new Date(date.getTime() + 8 * 60 * 60 * 1000);
  const iso = shifted.toISOString();
  return `${iso.slice(0, 10)} ${iso.slice(11, 16)}`;
}

/**
 * 邀请成员邮件。
 * @param {{ inviteUrl: string, tenantName?: string, inviterName?: string, role?: string }} params
 * @returns {{ subject: string, html: string, text: string }}
 */
export function buildInviteEmail(params = {}) {
  const { inviteUrl, tenantName, inviterName, role } = params || {};
  const url = requireHref(inviteUrl, '邀请链接');
  const tenant = String(tenantName ?? '').trim() || 'Moss Desk';
  const inviter = String(inviterName ?? '').trim() || '工作区管理员';
  const roleText = roleLabel(role);

  const subject = `【Moss Desk】${oneLine(inviter)} 邀请你加入「${oneLine(tenant)}」`;
  const text = [
    '你好，',
    '',
    `${inviter} 邀请你以「${roleText}」身份加入「${tenant}」的 Moss Desk 客服工作区。`,
    '',
    '点击下方链接设置密码并接受邀请（链接 7 天内有效）：',
    url,
    '',
    '如果这不是你预期的邮件，请忽略本邮件。',
    '',
    '— Moss Desk',
  ].join('\n');

  const bodyHtml = `
    <p style="margin:0 0 14px 0;">你好，</p>
    <p style="margin:0 0 14px 0;"><strong style="color:${BRAND.green};">${escapeHtml(inviter)}</strong> 邀请你以
      <span style="display:inline-block;padding:2px 10px;border-radius:999px;background-color:${BRAND.chipBg};color:${BRAND.greenSoft};font-size:13px;font-weight:600;">${escapeHtml(roleText)}</span>
      身份加入「<strong style="color:${BRAND.green};">${escapeHtml(tenant)}</strong>」的 Moss Desk 客服工作区。
    </p>
    <p style="margin:0 0 4px 0;">接受邀请后，你可以一起处理客户对话、查看知识库与团队协作。</p>
    ${buttonHtml('接受邀请', url)}
    ${linkFallbackHtml(url)}
    <p style="margin:0;font-size:13px;color:${BRAND.muted};">邀请链接 7 天内有效；如果这不是你预期的邮件，请忽略本邮件。</p>
  `;

  const html = layout({
    title: `加入「${tenant}」`,
    preheader: `${inviter} 邀请你加入「${tenant}」的 Moss Desk 工作区（${roleText}）`,
    bodyHtml,
    footerHtml: brandFooter(tenant),
  });

  return { subject, html, text };
}

function resolveOrderLink(order, siteUrl) {
  const orderNo = String(order.orderNo ?? '').trim();
  const encoded = encodeURIComponent(orderNo);
  const base = String(siteUrl ?? '').trim();
  if (base && /^https?:\/\//i.test(base)) {
    return `${base.replace(/\/+$/, '')}/pay/${encoded}`;
  }
  if (typeof order.checkoutUrl === 'string' && /^https?:\/\//i.test(order.checkoutUrl.trim())) {
    return order.checkoutUrl.trim();
  }
  if (base) return `${base.replace(/\/+$/, '')}/pay/${encoded}`;
  return `/pay/${encoded}`;
}

/**
 * 订单支付成功确认邮件。
 * @param {{ order: { orderNo: string, items?: Array<{name: string, priceCents: number, qty: number}>, amountCents?: number, currency?: string, customer?: {name?: string, email?: string}, paidAt?: string, createdAt?: string, checkoutUrl?: string }, tenantName?: string, siteUrl?: string }} params
 * @returns {{ subject: string, html: string, text: string }}
 */
export function buildOrderEmail(params = {}) {
  const { order, tenantName, siteUrl } = params || {};
  if (!order || typeof order !== 'object') {
    throw mailerError('订单信息不完整', { code: 'MAIL_INVALID_TEMPLATE', status: 400 });
  }
  const orderNo = String(order.orderNo ?? '').trim();
  if (!orderNo) {
    throw mailerError('订单信息不完整：缺少订单号', { code: 'MAIL_INVALID_TEMPLATE', status: 400 });
  }
  const tenant = String(tenantName ?? '').trim() || 'Moss Desk';
  const items = Array.isArray(order.items) ? order.items : [];
  const normalizedItems = items.map((item) => ({
    name: String(item?.name ?? '商品').trim() || '商品',
    qty: Math.max(1, Math.floor(Number(item?.qty) || 1)),
    priceCents: Number.isFinite(Number(item?.priceCents)) ? Math.round(Number(item.priceCents)) : 0,
  }));
  const computedTotal = normalizedItems.reduce((sum, item) => sum + item.priceCents * item.qty, 0);
  const amountCents = Number.isFinite(Number(order.amountCents)) ? Math.round(Number(order.amountCents)) : computedTotal;
  const currency = String(order.currency ?? 'cny').toLowerCase();
  const totalText = formatMoney(amountCents, currency);
  const customer = order.customer && typeof order.customer === 'object' ? order.customer : {};
  const customerName = String(customer.name ?? '').trim();
  const greeting = customerName ? `${customerName}，你好：` : '你好：';
  const paidAt = formatDateTime(order.paidAt || order.createdAt);
  const link = resolveOrderLink(order, siteUrl);

  const subject = `订单确认 · ${oneLine(orderNo)} · ${oneLine(tenant)}`;

  const textLines = [
    greeting,
    '',
    `感谢你在「${tenant}」下单，我们已收到你的付款。`,
    '',
    `订单号：${orderNo}`,
    '支付状态：已支付',
    ...(paidAt ? [`支付时间：${paidAt}（北京时间）`] : []),
    '',
    '订单明细：',
    ...(normalizedItems.length
      ? normalizedItems.map((item) => `- ${item.name} × ${item.qty}  ${formatMoney(item.priceCents * item.qty, currency)}`)
      : ['- （无明细）']),
    '',
    `合计：${totalText}`,
    '',
    `查看订单详情：${link}`,
    '',
    '— Moss Desk',
  ];
  const text = textLines.join('\n');

  const itemRowsHtml = normalizedItems.length
    ? normalizedItems.map((item) => `
        <tr>
          <td style="padding:10px 0;border-bottom:1px solid ${BRAND.border};font-size:14px;color:${BRAND.text};">${escapeHtml(item.name)} <span style="color:${BRAND.muted};">× ${item.qty}</span></td>
          <td align="right" style="padding:10px 0;border-bottom:1px solid ${BRAND.border};font-size:14px;color:${BRAND.text};white-space:nowrap;">${escapeHtml(formatMoney(item.priceCents * item.qty, currency))}</td>
        </tr>`).join('')
    : `<tr><td style="padding:10px 0;border-bottom:1px solid ${BRAND.border};font-size:14px;color:${BRAND.muted};">（无明细）</td><td></td></tr>`;

  const bodyHtml = `
    <p style="margin:0 0 14px 0;">${escapeHtml(greeting)}</p>
    <p style="margin:0 0 18px 0;">感谢你在「<strong style="color:${BRAND.green};">${escapeHtml(tenant)}</strong>」下单，我们已收到你的付款。以下是订单确认信息：</p>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 18px 0;background-color:#f9f4ea;border:1px solid ${BRAND.border};border-radius:12px;">
      <tr>
        <td style="padding:14px 18px;font-size:13px;line-height:1.8;color:${BRAND.text};">
          <div>订单号：<strong style="color:${BRAND.green};">${escapeHtml(orderNo)}</strong></div>
          <div>支付状态：<span style="display:inline-block;padding:1px 8px;border-radius:999px;background-color:#e5f0e8;color:${BRAND.greenSoft};font-size:12px;font-weight:600;">已支付</span></div>
          ${paidAt ? `<div>支付时间：${escapeHtml(paidAt)}（北京时间）</div>` : ''}
        </td>
      </tr>
    </table>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 8px 0;">
      <tr>
        <td style="padding:0 0 6px 0;font-size:12px;letter-spacing:0.08em;text-transform:uppercase;color:${BRAND.muted};">订单明细</td>
        <td align="right" style="padding:0 0 6px 0;font-size:12px;letter-spacing:0.08em;text-transform:uppercase;color:${BRAND.muted};">小计</td>
      </tr>
      ${itemRowsHtml}
      <tr>
        <td style="padding:12px 0 0 0;font-size:15px;font-weight:700;color:${BRAND.green};">合计</td>
        <td align="right" style="padding:12px 0 0 0;font-size:16px;font-weight:700;color:${BRAND.green};white-space:nowrap;">${escapeHtml(totalText)}</td>
      </tr>
    </table>
    ${buttonHtml('查看订单详情', link)}
    ${linkFallbackHtml(link)}
    <p style="margin:0;font-size:13px;color:${BRAND.muted};">如有任何疑问，直接回复本邮件或通过站点客服联系我们。</p>
  `;

  const html = layout({
    title: '订单已支付，感谢你的支持',
    preheader: `订单 ${orderNo} 已支付成功，合计 ${totalText}`,
    bodyHtml,
    footerHtml: brandFooter(tenant),
  });

  return { subject, html, text };
}

/**
 * 邮件配置测试模板。
 * @param {{ tenantName?: string }} [params]
 * @returns {{ subject: string, html: string, text: string }}
 */
export function buildTestEmail(params = {}) {
  const tenant = String(params?.tenantName ?? '').trim() || 'Moss Desk';
  const subject = `【Moss Desk】邮件配置测试 · ${oneLine(tenant)}`;
  const text = [
    '你好，',
    '',
    `这是一封来自「${tenant}」的 Moss Desk 邮件配置测试邮件。`,
    '如果你收到这封邮件，说明 SMTP 发信配置已经生效，邀请、订单确认等通知将可以正常送达。',
    '',
    '— Moss Desk',
  ].join('\n');

  const bodyHtml = `
    <p style="margin:0 0 14px 0;">你好，</p>
    <p style="margin:0 0 14px 0;">这是一封来自「<strong style="color:${BRAND.green};">${escapeHtml(tenant)}</strong>」的 Moss Desk 邮件配置测试邮件。</p>
    <p style="margin:0 0 4px 0;">如果你收到这封邮件，说明 SMTP 发信配置已经生效，邀请、订单确认等通知将可以正常送达。</p>
    <p style="margin:18px 0 0 0;font-size:13px;color:${BRAND.muted};">— 此邮件由设置页的「发送测试邮件」触发，无需回复。</p>
  `;

  const html = layout({
    title: '邮件配置测试成功',
    preheader: `「${tenant}」的 Moss Desk SMTP 测试邮件`,
    bodyHtml,
    footerHtml: brandFooter(tenant),
  });

  return { subject, html, text };
}
