// 野径客服 Moss Desk — multi-tenant API server
// Auth, workspaces, conversations, knowledge base, automations, billing, uploads, email and AI.
import http from 'node:http';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';

import {
  openDb, ensureSeeded, resetTenantContent, parseJson, getSection, setSection,
  getTenantBySlug, getTenantById, createTenantForUser, SEED_VERSION, DEMO_TENANT_SLUG,
  listWebsites, getWebsiteByKey, getWebsiteById, ensureDefaultWebsite, cleanWebsiteWidget, mergeWidget,
  websiteKeyFromName, WEBSITE_KEY_RE,
} from './db.js';
import {
  SESSION_COOKIE, newId, randomToken, normalizeEmail, isValidEmail, validatePassword, slugify, isValidSlug,
  hashPassword, verifyPassword, parseCookies, sessionCookie, clearSessionCookie, createSession, deleteSession,
  getAuth, authPayload, publicUser, publicTenant, publicMember, listTenantsForUser, findUserByEmail, createUser,
  createInvite, findInvite, inviteInfo, acceptInvite, DEMO_TENANT_ID,
} from './auth.js';
import { encryptSecret, decryptSecret } from './secrets.js';
import {
  generateAiPayload, generateAutoReply, getPublicAiSettings, testAiConnection, getAiConfig,
} from './ai.js';
import { sendSmtp, buildInviteEmail, buildOrderEmail, buildTestEmail } from './mailer.js';
import { saveUpload, readUpload, bindAttachments, parseMultipart, MAX_UPLOAD_BYTES } from './uploads.js';
import {
  priceOrder, createStripeCheckout, retrieveStripeSession, verifyStripeWebhook, testStripeKey, isStripePaidStatus,
} from './billing.js';
import {
  DEFAULT_YPAY_GATEWAY, YpayError, createYpayPayment, queryYpayPayment, verifyYpayCallback,
  fetchPlatformPublicKey, normalizeGateway, publicKeyFingerprint, testYpayConnection,
  validatePrivateKeyPem, validatePublicKeyPem,
} from './ypay.js';
import { chatOrderReturnUrl } from './return.js';
import { AUTOMATION_TEMPLATES } from './seed.js';
import {
  createPushService, buildVisitorPushBody, buildVisitorPushTitle, visitorDisplayName,
} from './push.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIST = path.resolve(__dirname, '..', 'dist');
const PORT = Number(process.env.PORT || 4310);
const HOST = process.env.HOST || '0.0.0.0';
// 公开注册开关：默认开启（本地/测试）；正式部署通过 MOSS_ALLOW_REGISTRATION=0 关闭，仅保留邀请加入。
const REGISTRATION_OPEN = !['0', 'false', 'off', 'no'].includes(
  String(process.env.MOSS_ALLOW_REGISTRATION ?? '1').trim().toLowerCase(),
);
const DEMO_EMAIL = 'lin@wildway.coffee';
const DEMO_PASSWORD = 'wildway123';

const db = openDb();
ensureSeeded(db);
// MOSS PUSH v1 — mobile client push (devices, events, SSE stream, APNs).
const pushService = createPushService({ db });

/** 演示账号仅在库中确实存在且密码仍为初始演示密码时才对外提示。 */
function currentDemoAccount() {
  const user = findUserByEmail(db, DEMO_EMAIL);
  const tenant = getTenantBySlug(db, DEMO_TENANT_SLUG);
  if (!user || !tenant || !verifyPassword(DEMO_PASSWORD, user.password_hash)) return null;
  const member = db.prepare('SELECT 1 AS x FROM tenant_members WHERE tenant_id=? AND user_id=? LIMIT 1').get(tenant.id, user.id);
  if (!member) return null;
  return { email: DEMO_EMAIL, password: DEMO_PASSWORD };
}

/** 登录/注册页底部展示的公开站点路径（首个租户的默认网站）。 */
function currentPublicSitePath() {
  const firstTenant = db.prepare('SELECT * FROM tenants ORDER BY created_at ASC, rowid ASC LIMIT 1').get();
  if (!firstTenant) return null;
  const site = db.prepare('SELECT key FROM websites WHERE tenant_id=? ORDER BY (key=?) DESC, created_at ASC, rowid ASC LIMIT 1')
    .get(firstTenant.id, firstTenant.slug);
  return site ? `/site/${encodeURIComponent(site.key)}` : null;
}

// ---------------------------------------------------------------------------
// Realtime (SSE)
// ---------------------------------------------------------------------------
const sseAdmin = new Map(); // id -> { id, res, tenantId, userId }
const sseWidget = new Map(); // id -> { id, res, tenantId, contactId }

function sseWrite(res, event, data) {
  try {
    if (!res.writableEnded) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  } catch { /* socket closed */ }
}

function emitAdmin(tenantId, event, data) {
  for (const client of sseAdmin.values()) {
    if (client.tenantId === tenantId) sseWrite(client.res, event, data);
  }
}

function emitWidget(tenantId, contactId, event, data) {
  for (const client of sseWidget.values()) {
    if (client.tenantId === tenantId && client.contactId === contactId) sseWrite(client.res, event, data);
  }
}

function openSse(req, res, meta) {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.write(': connected\n\n');
  const client = { ...meta, res };
  const map = meta.kind === 'widget' ? sseWidget : sseAdmin;
  map.set(client.id, client);
  const ping = setInterval(() => {
    try { if (!res.writableEnded) res.write(': ping\n\n'); } catch { /* ignore */ }
  }, 15000);
  ping.unref?.();
  req.on('close', () => {
    clearInterval(ping);
    map.delete(client.id);
  });
}

function handleAdminEvents(req, res) {
  const auth = getAuth(db, req);
  if (!auth) {
    sendJson(res, 401, { error: '请先登录', code: 'UNAUTHENTICATED' });
    return;
  }
  openSse(req, res, { id: newId('sse'), kind: 'admin', tenantId: auth.tenant.id, userId: auth.user.id });
}

function handleWidgetEvents(req, res, slug) {
  const site = resolvePublicSite(slug);
  if (!site) { sendJson(res, 404, { error: '站点不存在' }); return; }
  const { tenant, website } = site;
  if (!isOriginAllowedForWebsite(website, req)) {
    sendJson(res, 403, { error: '该网站未授权使用此客服组件', code: 'DOMAIN_NOT_ALLOWED' });
    return;
  }
  const token = sanitizeWidgetToken(new URL(req.url, 'http://localhost').searchParams.get('token'));
  const contact = token ? findWidgetContact(tenant.id, token) : null;
  if (!contact) { sendJson(res, 403, { error: '会话已失效，请刷新页面重试', code: 'WIDGET_SESSION' }); return; }
  openSse(req, res, { id: newId('sse'), kind: 'widget', tenantId: tenant.id, contactId: contact.id });
  // Catch-up snapshot: the visitor panel may reconnect (or connect late) after the agent already replied.
  // EventSource does not replay missed `message` events, so push the current conversation state on connect.
  // No `message` field → clients merge `conversation.messages` without bumping unread/typing indicators.
  const snapshot = widgetConversationSnapshot(tenant.id, contact.id, website.id);
  if (snapshot) sseWrite(res, 'message', { conversationId: snapshot.id, conversation: snapshot });
}

// ---------------------------------------------------------------------------
// Small utilities
// ---------------------------------------------------------------------------
class HttpError extends Error {
  constructor(status, message, code = null) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function hErr(status, message, code = null) { return new HttpError(status, message, code); }

const nowIso = () => new Date().toISOString();

function cleanText(value, max = 500) {
  return String(value ?? '').replace(/\r\n/g, '\n').replace(/\u0000/g, '').trim().slice(0, max);
}

function requireText(value, label, max = 200) {
  const text = cleanText(value, max);
  if (!text) throw hErr(400, `请填写${label}`, 'VALIDATION_ERROR');
  return text;
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
}

function publicOrigin(req) {
  const proto = String(req.headers['x-forwarded-proto'] || 'http').split(',')[0].trim() || 'http';
  let host = req.headers['x-forwarded-host'] || req.headers.host || `localhost:${PORT}`;
  if (Array.isArray(host)) host = host[0];
  return `${proto}://${host}`;
}

function sanitizeWidgetToken(raw) {
  const t = String(raw || '').trim();
  return /^[a-f0-9]{16,80}$/i.test(t) || /^[A-Za-z0-9_-]{16,80}$/.test(t) ? t : '';
}

const AVATAR_COLORS = ['#2F5D45', '#3E6F8A', '#A3746B', '#C46D45', '#6E8F7A', '#8B7B3E', '#7A5C8E', '#B08968'];
const pickAccent = () => AVATAR_COLORS[Math.floor(Math.random() * AVATAR_COLORS.length)];

const STATUS_SET = new Set(['open', 'pending', 'resolved']);
const PRIORITY_SET = new Set(['low', 'normal', 'high', 'urgent']);
const ROLES = ['管理员', '客服主管', '售前顾问', '售后专员', '内容运营', '客服'];

// ---------------------------------------------------------------------------
// Request/response helpers
// ---------------------------------------------------------------------------
function sendJson(res, status, payload, extra = {}) {
  if (res.writableEnded) return;
  const body = JSON.stringify(payload ?? null);
  const headers = {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(body),
    ...extra,
  };
  res.writeHead(status, headers);
  res.end(body);
}

async function readRawBody(req, maxBytes = 2 * 1024 * 1024) {
  if (req.__mossRaw) return req.__mossRaw;
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > maxBytes) throw hErr(413, '请求内容过大', 'PAYLOAD_TOO_LARGE');
    chunks.push(chunk);
  }
  req.__mossRaw = Buffer.concat(chunks);
  return req.__mossRaw;
}

async function readJsonBody(req) {
  const raw = await readRawBody(req);
  if (!raw.length) return {};
  let parsed;
  try { parsed = JSON.parse(raw.toString('utf8')); } catch { throw hErr(400, '请求格式不正确', 'BAD_JSON'); }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw hErr(400, '请求格式不正确', 'BAD_JSON');
  return parsed;
}

function setCookie(res, cookie) {
  const prev = res.getHeader('Set-Cookie');
  const list = prev ? (Array.isArray(prev) ? [...prev] : [String(prev)]) : [];
  list.push(cookie);
  res.setHeader('Set-Cookie', list);
}

function requireAuth(ctx) {
  if (!ctx.auth) throw hErr(401, '请先登录', 'UNAUTHENTICATED');
  return ctx.auth;
}

function publicBillingSettings(db, tenantId) {
  const raw = getSection(db, tenantId, 'billing');
  const enabled = raw.enabled !== false;
  // Stripe fields are kept for the existing store checkout; chat orders use Ypay.
  const hasStripeSecret = Boolean(raw.secretKeyEnc || process.env.STRIPE_SECRET_KEY);
  const ypayPid = cleanText(raw.ypayPid, 40);
  const ypayGateway = cleanText(raw.ypayGateway, 200) || DEFAULT_YPAY_GATEWAY;
  const ypayPrivateKeySet = Boolean(raw.ypayPrivateKeyEnc);
  const ypayPlatformPublicKey = String(raw.ypayPlatformPublicKey || '').trim();
  const ypayConfigured = Boolean(ypayPid && ypayPrivateKeySet && ypayPlatformPublicKey);
  return {
    enabled,
    provider: 'ypay',
    currency: 'cny',
    ypayConfigured,
    ypayPid,
    ypayGateway,
    ypayMerchantName: cleanText(raw.ypayMerchantName, 80),
    ypayPrivateKeySet,
    ypayPlatformPublicKey,
    ypayPlatformKeyFingerprint: ypayPlatformPublicKey ? publicKeyFingerprint(ypayPlatformPublicKey) : '',
    // Legacy fields: the store storefront still falls back to sandbox when Stripe is absent.
    secretKeySet: Boolean(raw.secretKeyEnc),
    webhookSecretSet: Boolean(raw.webhookSecretEnc),
    sandbox: !enabled || !hasStripeSecret,
    mode: ypayConfigured ? 'ypay' : 'unconfigured',
  };
}

function getYpayConfig(db, tenantId) {
  const raw = getSection(db, tenantId, 'billing');
  let privateKey = '';
  try { privateKey = raw.ypayPrivateKeyEnc ? decryptSecret(raw.ypayPrivateKeyEnc) : ''; } catch { privateKey = ''; }
  return {
    enabled: raw.enabled !== false,
    pid: cleanText(raw.ypayPid, 40),
    gateway: cleanText(raw.ypayGateway, 200) || DEFAULT_YPAY_GATEWAY,
    merchantName: cleanText(raw.ypayMerchantName, 80),
    privateKey,
    platformPublicKey: String(raw.ypayPlatformPublicKey || '').trim(),
  };
}

function isYpayConfigured(config) {
  return Boolean(config.enabled && config.pid && config.privateKey && config.platformPublicKey);
}

/** Map a Ypay client failure to a user-facing HTTP error without leaking keys. */
function ypayHttpError(err, fallback = 'Ypay 支付处理失败，请稍后重试') {
  if (err instanceof YpayError) {
    return hErr(err.status && err.status < 500 ? err.status : 502, err.message || fallback, err.code || 'YPAY_ERROR');
  }
  return hErr(502, fallback, 'YPAY_ERROR');
}

function getStripeConfig(db, tenantId) {
  const raw = getSection(db, tenantId, 'billing');
  let secretKey = '';
  let webhookSecret = '';
  try { secretKey = raw.secretKeyEnc ? decryptSecret(raw.secretKeyEnc) : ''; } catch { secretKey = ''; }
  try { webhookSecret = raw.webhookSecretEnc ? decryptSecret(raw.webhookSecretEnc) : ''; } catch { webhookSecret = ''; }
  if (process.env.STRIPE_SECRET_KEY) secretKey = process.env.STRIPE_SECRET_KEY;
  if (process.env.STRIPE_WEBHOOK_SECRET) webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;
  const enabled = raw.enabled !== false;
  const sandbox = !enabled || !secretKey;
  return { secretKey, webhookSecret, enabled: !sandbox, sandbox, currency: 'cny' };
}

function getEmailSettingsRaw(db, tenantId) {
  return getSection(db, tenantId, 'email');
}

function publicEmailSettings(db, tenantId) {
  const raw = getEmailSettingsRaw(db, tenantId);
  const configured = raw.enabled !== false && Boolean(raw.host) && Boolean(raw.fromEmail);
  return {
    enabled: raw.enabled !== false,
    host: raw.host || '',
    port: Number(raw.port) || 587,
    secure: Boolean(raw.secure),
    user: raw.user || '',
    passSet: Boolean(raw.passEnc),
    fromName: raw.fromName || '',
    fromEmail: raw.fromEmail || '',
    replyTo: raw.replyTo || '',
    inboundToken: raw.inboundToken || '',
    configured,
  };
}

function getEmailConfig(db, tenantId) {
  const raw = getEmailSettingsRaw(db, tenantId);
  let pass = '';
  try { pass = raw.passEnc ? decryptSecret(raw.passEnc) : ''; } catch { pass = ''; }
  return {
    enabled: raw.enabled !== false,
    host: raw.host || '',
    port: Number(raw.port) || 587,
    secure: Boolean(raw.secure),
    user: raw.user || '',
    pass,
    fromName: raw.fromName || '',
    fromEmail: raw.fromEmail || '',
    replyTo: raw.replyTo || '',
  };
}

function isEmailConfigured(config) {
  return Boolean(config && config.enabled !== false && config.host && config.fromEmail);
}

function getWorkspaceMerged(db, tenantId) {
  const tenant = getTenantById(db, tenantId);
  const ws = getSection(db, tenantId, 'workspace');
  if (!tenant) return ws;
  return {
    ...ws,
    id: tenant.id,
    name: tenant.name,
    slug: tenant.slug,
    description: tenant.description || ws.description || '',
    plan: tenant.plan || 'Starter',
    color: tenant.color || '',
    accent: tenant.accent || '',
  };
}

function settingsPayload(db, tenantId) {
  const tenant = getTenantById(db, tenantId);
  const widget = getSection(db, tenantId, 'widget');
  return {
    workspace: getWorkspaceMerged(db, tenantId),
    widget,
    notifications: getSection(db, tenantId, 'notifications'),
    email: publicEmailSettings(db, tenantId),
    ai: getPublicAiSettings(db, tenantId),
    billing: publicBillingSettings(db, tenantId),
  };
}

// ---------------------------------------------------------------------------
// Serializers
// ---------------------------------------------------------------------------
function mapMessage(row) {
  return {
    id: row.id,
    conversation_id: row.conversation_id,
    conversationId: row.conversation_id,
    author_type: row.author_type,
    author_id: row.author_id,
    author_name: row.author_name,
    body: row.body || '',
    internal: Boolean(row.internal),
    created_at: row.created_at,
    read: Boolean(row.read),
    meta: parseJson(row.meta, {}) || {},
  };
}

function teamRows(db, tenantId) {
  return db.prepare('SELECT * FROM tenant_members WHERE tenant_id=? ORDER BY created_at ASC, rowid ASC').all(tenantId).map((r) => ({
    id: r.id,
    userId: r.user_id || null,
    user_id: r.user_id || null,
    name: r.name || '客服成员',
    email: r.email || '',
    role: r.role || '客服',
    color: r.color || '#4F6F5A',
    online: Boolean(r.online),
    status: r.status || 'active',
    created_at: r.created_at,
  }));
}

function teamMap(db, tenantId) {
  return new Map(teamRows(db, tenantId).map((m) => [m.id, m]));
}

function serializeContact(row) {
  if (!row) return null;
  const conversationCount = db.prepare('SELECT COUNT(*) AS n FROM conversations WHERE tenant_id=? AND contact_id=?').get(row.tenant_id, row.id)?.n || 0;
  return {
    id: row.id,
    name: row.name || '网站访客',
    email: row.email || '',
    phone: row.phone || '',
    location: row.location || '',
    company: row.company || '',
    avatar_color: row.avatar_color || '#4F6F5A',
    tags: parseJson(row.tags, []) || [],
    channels: parseJson(row.channels, []) || [],
    created_at: row.created_at,
    last_seen_at: row.last_seen_at,
    note: row.note || '',
    lifetime_value: row.lifetime_value || 0,
    orders: row.orders || 0,
    conversationCount,
    site_id: row.site_id || null,
    site: websiteBrief(row.tenant_id, row.site_id),
  };
}

function contactRows(db, tenantId) {
  return db.prepare('SELECT * FROM contacts WHERE tenant_id=? ORDER BY last_seen_at DESC, rowid DESC').all(tenantId);
}

function getContactRow(tenantId, id) {
  return db.prepare('SELECT * FROM contacts WHERE tenant_id=? AND id=?').get(tenantId, id);
}

function getConversationRow(tenantId, id) {
  return db.prepare('SELECT * FROM conversations WHERE tenant_id=? AND id=?').get(tenantId, id);
}

function messagesFor(tenantId, conversationId) {
  return db.prepare('SELECT * FROM messages WHERE tenant_id=? AND conversation_id=? ORDER BY created_at ASC, rowid ASC').all(tenantId, conversationId);
}

function serializeConversation(row, maps = null) {
  if (!row) return null;
  const tid = row.tenant_id;
  const contactRow = db.prepare('SELECT * FROM contacts WHERE tenant_id=? AND id=?').get(tid, row.contact_id);
  const contact = maps?.contactMap?.get(row.contact_id) || serializeContact(contactRow) || { id: row.contact_id, name: '未知联系人' };
  const messages = messagesFor(tid, row.id).map(mapMessage);
  const lastRow = db.prepare('SELECT * FROM messages WHERE tenant_id=? AND conversation_id=? ORDER BY created_at DESC, rowid DESC LIMIT 1').get(tid, row.id);
  const tm = maps?.teamMap || teamMap(db, tid);
  const unread = messages.filter((m) => m.author_type === 'visitor' && !m.read).length;
  return {
    id: row.id,
    contact_id: row.contact_id,
    contact,
    subject: row.subject || '',
    channel: row.channel || '网站聊天',
    status: row.status || 'open',
    priority: row.priority || 'normal',
    assignee: row.assignee || null,
    assigneeInfo: row.assignee ? (tm.get(row.assignee) || null) : null,
    starred: Boolean(row.starred),
    tags: parseJson(row.tags, []) || [],
    source_page: row.source_page || '',
    created_at: row.created_at,
    updated_at: row.updated_at,
    last_message_at: row.last_message_at,
    resolved_at: row.resolved_at || null,
    site_id: row.site_id || null,
    site: maps?.siteMap?.get(row.site_id) || websiteBrief(tid, row.site_id),
    ai_summary: row.ai_summary || '',
    ai_intent: row.ai_intent || '',
    sentiment: row.sentiment || 'neutral',
    ai_suggestions: parseJson(row.ai_suggestions, []) || [],
    unread,
    lastMessage: lastRow ? mapMessage(lastRow) : null,
    messageCount: messages.length,
    messages,
  };
}

function getConversationPayload(tenantId, id) {
  const row = getConversationRow(tenantId, id);
  if (!row) return null;
  const maps = { teamMap: teamMap(db, tenantId), contactMap: new Map(contactRows(db, tenantId).map((c) => [c.id, serializeContact(c)])) };
  return serializeConversation(row, maps);
}

function serializeAutomation(row) {
  return {
    id: row.id,
    name: row.name,
    description: row.description || '',
    trigger: row.trigger || '',
    steps: parseJson(row.steps, []) || [],
    active: Boolean(row.active),
    runs: row.runs || 0,
    conversion: row.conversion || 0,
    icon: row.icon || 'bolt',
  };
}

function cannedRows(db, tenantId) {
  return db.prepare('SELECT * FROM canned WHERE tenant_id=? ORDER BY rowid ASC').all(tenantId);
}

function articlesRows(db, tenantId) {
  return db.prepare('SELECT * FROM articles WHERE tenant_id=? ORDER BY updated_at DESC, rowid DESC').all(tenantId);
}

function automationRows(db, tenantId) {
  return db.prepare('SELECT * FROM automations WHERE tenant_id=? ORDER BY rowid ASC').all(tenantId).map(serializeAutomation);
}

function insertMessageRow({ tenantId, conversationId, authorType, authorId, authorName, body, internal, read = 1, meta = null, createdAt = nowIso() }) {
  const id = newId('msg');
  db.prepare(`INSERT INTO messages (id, tenant_id, conversation_id, author_type, author_id, author_name, body, internal, created_at, read, meta)
    VALUES (?,?,?,?,?,?,?,?,?,?,?)`).run(
    id, tenantId, conversationId, authorType, authorId || null, authorName || null, String(body ?? ''), internal ? 1 : 0,
    createdAt, read ? 1 : 0, JSON.stringify(meta || {}),
  );
  return db.prepare('SELECT * FROM messages WHERE id=?').get(id);
}

function touchConversation(id, tenantId, patch) {
  const keys = Object.keys(patch);
  if (!keys.length) return;
  db.prepare(`UPDATE conversations SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id=? AND tenant_id=?`).run(...keys.map((k) => patch[k]), id, tenantId);
}

function emitConversationUpdate(tenantId, id) {
  const conversation = getConversationPayload(tenantId, id);
  if (conversation) emitAdmin(tenantId, 'conversation.updated', { conversationId: id, conversation });
  return conversation;
}

// ---------------------------------------------------------------------------
// Email outbox
// ---------------------------------------------------------------------------
function insertOutbox(db, tenantId, { to, subject, html, text, kind = 'general', refId = null }) {
  const id = newId('em');
  db.prepare(`INSERT INTO email_outbox (id, tenant_id, to_email, subject, html, text, status, error, kind, ref_id, created_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?)`).run(id, tenantId, to, subject, html || '', text || '', 'queued', '', kind, refId, nowIso());
  return db.prepare('SELECT * FROM email_outbox WHERE id=?').get(id);
}

async function deliverOutbox(db, tenantId, row) {
  const config = getEmailConfig(db, tenantId);
  if (!isEmailConfigured(config)) return { id: row.id, status: 'queued', error: null };
  try {
    const info = await sendSmtp(config, {
      to: row.to_email, subject: row.subject, html: row.html, text: row.text,
      replyTo: config.replyTo || undefined,
    });
    db.prepare("UPDATE email_outbox SET status='sent', sent_at=?, error='' WHERE id=?").run(nowIso(), row.id);
    return { id: row.id, status: 'sent', messageId: info?.messageId || null };
  } catch (err) {
    db.prepare("UPDATE email_outbox SET status='failed', error=? WHERE id=?").run(String(err.message || '发送失败').slice(0, 300), row.id);
    return { id: row.id, status: 'failed', error: err.message || '发送失败' };
  }
}

async function sendTenantEmail(db, tenantId, payload) {
  const row = insertOutbox(db, tenantId, payload);
  return deliverOutbox(db, tenantId, row);
}

function buildReplyEmail({ tenantName, agentName, body, subject }) {
  const safe = escapeHtml(body).replace(/\n/g, '<br />');
  const html = `<!DOCTYPE html><html><body style="font-family:-apple-system,'PingFang SC','Microsoft YaHei',sans-serif;background:#f5efe4;padding:28px;color:#3a342d;">
    <div style="max-width:620px;margin:0 auto;background:#fffdf8;border:1px solid #ece3d4;border-radius:14px;padding:28px;">
      <p style="font-size:15px;line-height:1.8;color:#3a342d;">${safe}</p>
      <p style="margin-top:28px;color:#8a7f70;font-size:13px;">—— ${escapeHtml(agentName || '客服伙伴')} · ${escapeHtml(tenantName)}</p>
    </div></body></html>`;
  const text = `${body}\n\n—— ${agentName || '客服伙伴'} · ${tenantName}`;
  return { subject: subject || `Re: ${tenantName} 客服回复`, html, text };
}

// ---------------------------------------------------------------------------
// Widget helpers
// ---------------------------------------------------------------------------
function findWidgetContact(tenantId, token) {
  if (!token) return null;
  return db.prepare('SELECT * FROM contacts WHERE tenant_id=? AND visitor_token=?').get(tenantId, token) || null;
}

function latestWidgetConversation(tenantId, contactId, siteId = null) {
  if (siteId) {
    return db.prepare("SELECT * FROM conversations WHERE tenant_id=? AND contact_id=? AND site_id=? ORDER BY last_message_at DESC, rowid DESC LIMIT 1").get(tenantId, contactId, siteId) || null;
  }
  return db.prepare("SELECT * FROM conversations WHERE tenant_id=? AND contact_id=? ORDER BY last_message_at DESC, rowid DESC LIMIT 1").get(tenantId, contactId) || null;
}

/** Resolve a public site/widget key to a website + tenant pair. Default website keys match the tenant slug. */
function resolvePublicSite(key) {
  const raw = cleanText(key, 80);
  if (!raw) return null;
  const website = getWebsiteByKey(db, raw);
  if (website) {
    const tenant = getTenantById(db, website.tenant_id);
    if (tenant) return { website, tenant };
  }
  const tenant = getTenantBySlug(db, raw);
  if (!tenant) return null;
  return { website: ensureDefaultWebsite(db, tenant), tenant };
}

function websiteBrief(tenantId, siteId) {
  if (!siteId) return null;
  const row = getWebsiteById(db, tenantId, siteId);
  return row ? { id: row.id, key: row.key, name: row.name } : null;
}

function mergedWidgetFor(tenantId, website) {
  const base = getSection(db, tenantId, 'widget');
  const override = website ? (parseJson(website.widget, {}) || {}) : {};
  return mergeWidget(base, override);
}

function serializeWebsite(row, tenant, origin, conversationCount = null) {
  const widget = parseJson(row.widget, {}) || {};
  const count = conversationCount === null
    ? (db.prepare('SELECT COUNT(*) AS n FROM conversations WHERE tenant_id=? AND site_id=?').get(row.tenant_id, row.id)?.n || 0)
    : conversationCount;
  const contacts = db.prepare('SELECT COUNT(*) AS n FROM contacts WHERE tenant_id=? AND site_id=?').get(row.tenant_id, row.id)?.n || 0;
  const isDefault = row.key === tenant.slug;
  const snippet = `<script src="${origin}/embed.js" data-site="${row.key}" async></script>`;
  return {
    id: row.id,
    tenant_id: row.tenant_id,
    name: row.name,
    key: row.key,
    domain: row.domain || '',
    description: row.description || '',
    widget,
    isDefault,
    conversations: count,
    contacts,
    previewPath: `/site/${row.key}`,
    embedPath: '/embed.js',
    embedUrl: `${origin}/embed/${encodeURIComponent(row.key)}`,
    created_at: row.created_at,
    updated_at: row.updated_at,
    createdAt: row.created_at || null,
    updatedAt: row.updated_at || null,
    embedSnippet: snippet,
  };
}

function websiteListFor(tenant, origin) {
  const rows = listWebsites(db, tenant.id);
  // Only conversations created on a website belong to it; conversations from other
  // channels (email / WhatsApp / Instagram) stay unassigned and appear under "全部网站".
  const counts = new Map(db.prepare('SELECT site_id, COUNT(*) AS n FROM conversations WHERE tenant_id=? GROUP BY site_id').all(tenant.id).map((r) => [r.site_id, r.n || 0]));
  return rows.map((row) => serializeWebsite(row, tenant, origin, counts.get(row.id) || 0));
}

function websiteKeyTaken(key, tenantId, excludeId = null) {
  const rows = db.prepare('SELECT id FROM websites WHERE key=?').all(key);
  if (rows.some((r) => r.id !== excludeId)) return true;
  // A website key must never shadow another tenant's slug (public routes fall back to tenant slugs).
  const tenant = getTenantBySlug(db, key);
  return Boolean(tenant && tenant.id !== tenantId);
}

function uniqueWebsiteKey(base, tenantId) {
  let key = String(base || 'site').slice(0, 32);
  let n = 2;
  while (websiteKeyTaken(key, tenantId)) {
    key = `${String(base || 'site').slice(0, 27)}-${n}`;
    n += 1;
  }
  return key;
}

/** PATCH widget overrides: an explicit empty value removes that override (restores the global widget). */
function applyWebsiteWidgetPatch(existingWidget, input) {
  const src = input && typeof input === 'object' && !Array.isArray(input) ? input : {};
  const current = existingWidget && typeof existingWidget === 'object' && !Array.isArray(existingWidget) ? existingWidget : {};
  const next = { ...current };
  for (const key of ['brandName', 'color', 'accent', 'greeting', 'introTitle', 'introText', 'quickReplies', 'autoReply', 'offlineText', 'showBranding']) {
    if (!(key in src)) continue;
    const value = src[key];
    if (value === '' || value === null || value === undefined || (Array.isArray(value) && !value.length)) {
      delete next[key];
    }
  }
  const cleaned = cleanWebsiteWidget(src);
  return { ...next, ...cleaned };
}

function publicWidgetConfig(db, tenant, website) {
  const ws = getSection(db, tenant.id, 'workspace');
  const w = mergedWidgetFor(tenant.id, website);
  const widget = {
    brandName: cleanText(w.brandName, 40) || tenant.name || '在线客服',
    replyTime: ws.replyTime || '通常几分钟内回复',
    color: w.color || '#1F4D3E',
    accent: w.accent || '#E86745',
    greeting: w.greeting || '嗨，需要帮你挑一支豆子吗？',
    introTitle: w.introTitle || '嗨，我们在线',
    introText: w.introText || '在线助手，通常几分钟内回复。',
    quickReplies: Array.isArray(w.quickReplies) ? w.quickReplies : [],
    autoReply: w.autoReply || '',
    offlineText: w.offlineText || '',
    showBranding: w.showBranding !== false,
  };
  return {
    ...widget,
    widget,
    tenant: { name: tenant.name, slug: tenant.slug },
    website: website ? { id: website.id, key: website.key, name: website.name } : null,
    demo: tenant.slug === DEMO_TENANT_SLUG,
  };
}

function widgetSessionPayload(tenantId, contact, token, siteId = null) {
  const latest = latestWidgetConversation(tenantId, contact.id, siteId);
  const conversation = latest && latest.status !== 'resolved' ? latest : null;
  return {
    token,
    contactId: contact.id,
    conversationId: conversation?.id || null,
    messages: conversation ? messagesFor(tenantId, conversation.id).map(mapMessage) : [],
    visitorToken: token,
  };
}

/** Visitor-safe view of the contact's latest widget conversation (drops internal notes/system messages). */
function widgetConversationSnapshot(tenantId, contactId, siteId = null) {
  const row = latestWidgetConversation(tenantId, contactId, siteId);
  if (!row) return null;
  const conversation = serializeConversation(row);
  if (!conversation) return null;
  const visitorSafe = (m) => m && m.author_type !== 'note' && m.author_type !== 'system' && !m.internal;
  const messages = (conversation.messages || []).filter(visitorSafe);
  // Minimal visitor-facing shape: no assignee, AI summary/intent or unread counters.
  return {
    id: conversation.id,
    contact_id: conversation.contact_id,
    status: conversation.status,
    site_id: conversation.site_id,
    created_at: conversation.created_at,
    updated_at: conversation.updated_at,
    messages,
    lastMessage: messages.length ? messages[messages.length - 1] : null,
    messageCount: messages.length,
  };
}

// ---------------------------------------------------------------------------
// Multi-site: origin allowlist (per-website domain whitelist)
// ---------------------------------------------------------------------------
function isValidDomainPattern(pattern) {
  if (!pattern || pattern.length > 200) return false;
  if (pattern.startsWith('*.')) return isValidDomainPattern(pattern.slice(2));
  return /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*(:\d{1,5})?$/.test(pattern);
}

/** Normalize a website's domain field ("a.com, *.b.com" / list / whitespace) into lowercase host patterns. */
function normalizeDomainList(raw, { strict = true } = {}) {
  const text = Array.isArray(raw) ? raw.join(',') : String(raw ?? '');
  const items = text
    .split(/[\s,;]+/)
    .map((item) => item.trim().toLowerCase()
      .replace(/^[a-z][a-z0-9+.-]*:\/\//, '')
      .replace(/\/.*$/, '')
      .replace(/^\.+|\.+$/g, ''))
    .filter(Boolean);
  const valid = items.filter(isValidDomainPattern);
  if (strict && items.length !== valid.length) {
    throw hErr(400, '域名格式不正确，请填写如 shop.example.com 或 *.example.com（多个域名用逗号分隔）', 'INVALID_DOMAIN');
  }
  return [...new Set(valid)];
}

function parseDomainList(raw) {
  return normalizeDomainList(raw, { strict: false });
}

/** The request's effective website origin: Origin wins, Referer is the fallback, null when neither is present. */
function originHostInfo(req) {
  let raw = String(req.headers.origin || '').trim();
  if (!raw || raw === 'null') raw = String(req.headers.referer || '').trim();
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    return { hostname: parsed.hostname.toLowerCase().replace(/\.+$/, ''), port: parsed.port || '' };
  } catch {
    return { hostname: '', port: '' };
  }
}

function hostMatchesDomain(origin, pattern) {
  if (!origin.hostname || !pattern) return false;
  if (pattern.startsWith('*.')) {
    const base = pattern.slice(2);
    return origin.hostname === base || origin.hostname.endsWith(`.${base}`);
  }
  const m = /^([^:]+)(?::(\d+))?$/.exec(pattern);
  if (!m) return false;
  if (origin.hostname !== m[1]) return false;
  return m[2] ? origin.port === m[2] : true;
}

/** Host[:port] this request was addressed to (honours the reverse proxy's X-Forwarded-Host). */
function requestHostInfo(req) {
  let raw = String(req.headers['x-forwarded-host'] || req.headers.host || '').trim();
  if (!raw) return { hostname: '', port: '' };
  raw = raw.split(',')[0].trim();
  try {
    const parsed = new URL(`http://${raw}`);
    return { hostname: parsed.hostname.toLowerCase().replace(/\.+$/, ''), port: parsed.port || '' };
  } catch {
    return { hostname: '', port: '' };
  }
}

/**
 * Requests made by our own pages (/embed/:key iframe, /widget/:key preview, /site/:key) are
 * same-origin with the API: browsers send our own host as Referer, not the host page that
 * embedded the iframe. Those requests are always allowed — the embed page itself is gated
 * by the whitelist below when it is loaded as an iframe from a third-party site.
 */
function isOwnOriginRequest(req, origin) {
  const own = requestHostInfo(req);
  return Boolean(own.hostname && origin.hostname && own.hostname === origin.hostname);
}

/** Empty whitelist = any website may embed; otherwise only listed hosts (and *.wildcard subdomains). */
function isOriginAllowedForWebsite(website, req) {
  const patterns = parseDomainList(website?.domain);
  if (!patterns.length) return true;
  const origin = originHostInfo(req);
  if (!origin) return true;
  if (isOwnOriginRequest(req, origin)) return true;
  return patterns.some((pattern) => hostMatchesDomain(origin, pattern));
}

function requirePublicSite(req, key) {
  const site = resolvePublicSite(key);
  if (!site) throw hErr(404, '站点不存在', 'SITE_NOT_FOUND');
  if (!isOriginAllowedForWebsite(site.website, req)) {
    throw hErr(403, '该网站未授权使用此客服组件', 'DOMAIN_NOT_ALLOWED');
  }
  return site;
}

// ---------------------------------------------------------------------------
// Multi-site: shared public widget handlers
// Used by /api/public/widget/:key/* and the legacy /api/widget/* endpoints.
// ---------------------------------------------------------------------------
function publicSitePayload(ctx, key) {
  const { tenant, website } = requirePublicSite(ctx.req, key);
  const ws = getSection(db, tenant.id, 'workspace');
  const widget = mergedWidgetFor(tenant.id, website);
  const replyTime = ws.replyTime || '通常几分钟内回复';
  const description = website.description || tenant.description || ws.description || '';
  return {
    tenant: { id: tenant.id, name: tenant.name, slug: tenant.slug, plan: tenant.plan || 'Starter', description },
    website: { id: website.id, name: website.name, key: website.key, domain: website.domain || '', description: website.description || '' },
    workspace: { name: tenant.name, description: tenant.description || ws.description || '', replyTime },
    settings: {
      widget: { ...widget, replyTime, brandName: cleanText(widget.brandName, 40) || website.name || tenant.name },
      workspace: { name: tenant.name, description: tenant.description || ws.description || '', replyTime },
    },
    // Only the demo tenant's default website is the demo storefront; partner sites under it are real embeds.
    demo: tenant.slug === DEMO_TENANT_SLUG && website.key === tenant.slug,
  };
}

function widgetConfigResponse(ctx, key) {
  const { tenant, website } = requirePublicSite(ctx.req, key);
  return publicWidgetConfig(db, tenant, website);
}

function widgetSessionResponse(ctx, key) {
  const { tenant, website } = requirePublicSite(ctx.req, key);
  const token = sanitizeWidgetToken(ctx.query.get('token'));
  const contact = token ? findWidgetContact(tenant.id, token) : null;
  if (contact) {
    db.prepare('UPDATE contacts SET last_seen_at=? WHERE id=?').run(nowIso(), contact.id);
    return widgetSessionPayload(tenant.id, contact, token, website.id);
  }
  // A session probe never creates a contact: the visitor may never send anything.
  // Unknown (but well-formed) tokens are echoed back so the first message can adopt them.
  const issued = token || newId('vst');
  return { token: issued, contactId: null, conversationId: null, messages: [], visitorToken: issued };
}

/** Resolve the visitor token to a site-scoped contact, creating the contact on first real interaction. */
function ensureWidgetContact(tenant, website, token, name = '') {
  const now = nowIso();
  const existing = findWidgetContact(tenant.id, token);
  if (existing) {
    const nextName = cleanText(name, 40);
    if (nextName && nextName !== existing.name && (!existing.name || existing.name === '网站访客')) {
      db.prepare('UPDATE contacts SET name=?, last_seen_at=? WHERE id=? AND tenant_id=?').run(nextName, now, existing.id, tenant.id);
    } else {
      db.prepare('UPDATE contacts SET last_seen_at=? WHERE id=?').run(now, existing.id);
    }
    return db.prepare('SELECT * FROM contacts WHERE id=?').get(existing.id);
  }
  const id = newId('ct');
  db.prepare(`INSERT INTO contacts (id, tenant_id, name, email, tags, channels, visitor_token, created_at, last_seen_at, note, site_id, avatar_color)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`).run(
    id, tenant.id, cleanText(name, 40) || '网站访客', '', '[]', JSON.stringify(['网站聊天']), token, now, now, '', website?.id || null, pickAccent(),
  );
  return db.prepare('SELECT * FROM contacts WHERE id=?').get(id);
}

function createWidgetConversation(tenant, website, contact, sourcePage = '') {
  const now = nowIso();
  const id = newId('cv');
  db.prepare(`INSERT INTO conversations (id, tenant_id, contact_id, subject, channel, status, priority, assignee, starred, tags, source_page, created_at, updated_at, last_message_at, site_id)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
    id, tenant.id, contact.id, '网站对话', '网站聊天', 'open', 'normal', null, 0, JSON.stringify(['网站访客']), cleanText(sourcePage, 200) || '', now, now, now, website.id,
  );
  return db.prepare('SELECT * FROM conversations WHERE id=?').get(id);
}

function widgetSourcePage(req, website) {
  const ref = String(req.headers.origin || '').trim() || String(req.headers.referer || '').trim();
  if (ref && ref !== 'null') return cleanText(ref, 200);
  return cleanText(website.key, 80);
}

async function widgetMessagesResponse(ctx, key) {
  const { tenant, website } = requirePublicSite(ctx.req, key);
  const body = await readJsonBody(ctx.req);
  const token = sanitizeWidgetToken(body.token);
  if (!token) throw hErr(403, '会话已失效，请刷新页面重试', 'WIDGET_SESSION');
  const rawAttachmentIds = Array.isArray(body.attachments) ? body.attachments : [];
  if (rawAttachmentIds.length > 6) throw hErr(400, '附件数量不能超过 6 个', 'TOO_MANY_ATTACHMENTS');
  const attachmentIds = rawAttachmentIds.filter((x) => typeof x === 'string' && x.trim());
  const text = String(body.body ?? '').trim();
  if (!text && !attachmentIds.length) throw hErr(400, '请输入消息内容', 'VALIDATION_ERROR');
  if (text.length > 6000) throw hErr(400, '消息内容过长（最多 6000 字）', 'VALIDATION_ERROR');
  // Validate attachments before touching the conversation so a bad id never leaves a half-written message.
  if (attachmentIds.length) bindAttachments(db, tenant.id, attachmentIds);
  const contact = ensureWidgetContact(tenant, website, token, body.name);
  let conversation = latestWidgetConversation(tenant.id, contact.id, website.id);
  let created = false;
  if (!conversation || conversation.status === 'resolved') {
    conversation = createWidgetConversation(tenant, website, contact, widgetSourcePage(ctx.req, website));
    created = true;
  }
  const now = nowIso();
  const publicAttachments = attachmentIds.length ? bindAttachments(db, tenant.id, attachmentIds) : [];
  const meta = {};
  if (publicAttachments.length) {
    meta.attachments = publicAttachments;
    const image = publicAttachments.find((a) => String(a.mime || '').startsWith('image/'));
    if (image) meta.image = image.url;
  }
  const message = insertMessageRow({
    tenantId: tenant.id, conversationId: conversation.id, authorType: 'visitor', authorId: contact.id, authorName: contact.name,
    body: text, read: false, meta: Object.keys(meta).length ? meta : null, createdAt: now,
  });
  if (attachmentIds.length) bindAttachments(db, tenant.id, attachmentIds, { messageId: message.id, conversationId: conversation.id });
  touchConversation(conversation.id, tenant.id, { updated_at: now, last_message_at: now, status: 'open', resolved_at: null });

  let adminConversation = getConversationPayload(tenant.id, conversation.id);
  const visitorMap = mapMessage(message);
  emitAdmin(tenant.id, 'message', { conversationId: conversation.id, message: visitorMap, conversation: adminConversation });
  emitAdmin(tenant.id, 'conversation.updated', { conversationId: conversation.id, conversation: adminConversation });
  emitWidget(tenant.id, contact.id, 'message', { conversationId: conversation.id, message: visitorMap, conversation: adminConversation });
  emitWidget(tenant.id, contact.id, 'conversation.updated', { conversationId: conversation.id, conversation: adminConversation });

  // MOSS PUSH v1 — notify logged-in mobile clients (SSE + APNs) about this visitor message.
  // Runs after the admin/widget SSE emits and before the auto reply, so the notification
  // always describes the visitor's message (never the bot reply). Push failures are logged
  // and swallowed: a broken APNs setup must never break the visitor response.
  try {
    const visitorName = visitorDisplayName(contact);
    pushService.createEvent({
      tenantId: tenant.id,
      userId: null,
      actorUserId: null,
      kind: created ? 'conversation.new' : 'message.new',
      title: buildVisitorPushTitle(created, visitorName),
      body: buildVisitorPushBody({ text, attachments: publicAttachments }),
      conversationId: conversation.id,
      messageId: message.id,
      data: { visitorName },
    });
  } catch (err) {
    console.warn(`[push] 创建访客消息推送事件失败（tenant=${tenant.id} conversation=${conversation.id}）：${err?.message || err}`);
  }

  // Auto reply on the first message of a fresh conversation: real model if configured and enabled,
  // otherwise the widget's canned auto reply.
  if (created) {
    const widgetSettings = mergedWidgetFor(tenant.id, website);
    const aiConfig = getAiConfig(db, tenant.id);
    let replyText = '';
    let provider = 'local';
    let model = 'static';
    if (aiConfig.enabled && aiConfig.autoReply && aiConfig.provider !== 'local' && aiConfig.apiKey) {
      try {
        const generated = await generateAutoReply({ db, tenantId: tenant.id, conversationId: conversation.id });
        if (generated?.reply && !generated.fallback) {
          replyText = generated.reply;
          provider = generated.provider || aiConfig.provider;
          model = generated.model || aiConfig.model;
        }
      } catch { /* fall through to the configured static auto reply */ }
    }
    if (!replyText && widgetSettings.autoReply) replyText = widgetSettings.autoReply;
    if (replyText) {
      const autoNow = nowIso();
      const autoName = tenant.slug === DEMO_TENANT_SLUG ? '小野 · 自动回复' : '自动回复';
      const autoMessage = insertMessageRow({
        tenantId: tenant.id, conversationId: conversation.id, authorType: 'agent', authorId: 'ai', authorName: autoName,
        body: replyText, read: true, meta: { automated: true, automated_provider: provider, automated_model: model }, createdAt: autoNow,
      });
      touchConversation(conversation.id, tenant.id, { updated_at: autoNow, last_message_at: autoNow });
      adminConversation = getConversationPayload(tenant.id, conversation.id);
      const autoMap = mapMessage(autoMessage);
      emitAdmin(tenant.id, 'message', { conversationId: conversation.id, message: autoMap, conversation: adminConversation });
      emitWidget(tenant.id, contact.id, 'message', { conversationId: conversation.id, message: autoMap, conversation: adminConversation });
    }
  }

  return { message: visitorMap, conversationId: conversation.id, conversation: adminConversation, visitorToken: token };
}

async function widgetTypingResponse(ctx, key) {
  const { tenant, website } = requirePublicSite(ctx.req, key);
  const body = await readJsonBody(ctx.req);
  const token = sanitizeWidgetToken(body.token);
  const contact = token ? findWidgetContact(tenant.id, token) : null;
  if (!contact) throw hErr(403, '会话已失效，请刷新页面重试', 'WIDGET_SESSION');
  const conversation = latestWidgetConversation(tenant.id, contact.id, website.id);
  if (conversation && conversation.status !== 'resolved') {
    emitAdmin(tenant.id, 'typing', { conversationId: conversation.id, from: 'visitor', name: contact.name || '访客' });
  }
  return { ok: true };
}

async function widgetUploadResponse(ctx, key) {
  const { tenant, website } = requirePublicSite(ctx.req, key);
  const token = sanitizeWidgetToken(ctx.query.get('token'));
  if (!token) throw hErr(403, '会话已失效，请刷新页面重试', 'WIDGET_SESSION');
  const form = await parseMultipart(ctx.req, { maxBytes: MAX_UPLOAD_BYTES, maxFiles: 1 });
  const file = form.files.find((f) => f.field === 'file') || form.files[0];
  if (!file) throw hErr(400, '请选择要上传的文件', 'NO_FILE');
  const contact = ensureWidgetContact(tenant, website, token);
  const saved = saveUpload(db, {
    tenantId: tenant.id, buffer: file.buffer, filename: file.filename, mime: file.contentType, uploadedBy: contact.id,
  });
  ctx.status = 201;
  return { attachment: { id: saved.id, name: saved.name, mime: saved.mime, size: saved.size, url: saved.url, kind: saved.kind } };
}

/** Legacy /api/widget/* endpoints identify the site by ?tenant= / ?site= / body.tenant, falling back to the demo site. */
function legacyWidgetSiteKey(ctx, body = null) {
  const fromBody = body ? cleanText(body.tenant || body.site || body.key, 80) : '';
  return fromBody || cleanText(ctx.query.get('tenant') || ctx.query.get('site') || ctx.query.get('key'), 80) || DEMO_TENANT_SLUG;
}

/** Resolve an optional site id from request input; unknown/foreign ids are dropped instead of trusted. */
function tenantSiteIdOrNull(tenantId, raw) {
  const id = cleanText(raw, 80);
  if (!id) return null;
  return getWebsiteById(db, tenantId, id)?.id || null;
}

// ---------------------------------------------------------------------------
// Orders & payments
// ---------------------------------------------------------------------------
function serializeProduct(row) {
  return {
    id: row.id,
    siteId: row.site_id || null,
    name: row.name || '',
    description: row.description || '',
    priceCents: row.price_cents || 0,
    currency: 'cny',
    imageUrl: row.image_url || '',
    active: Boolean(row.active),
    sort: row.sort || 0,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function productRows(db, tenantId, { activeOnly = false, siteId = null } = {}) {
  const where = ['tenant_id=?'];
  const params = [tenantId];
  if (activeOnly) where.push('active=1');
  if (siteId) { where.push('site_id=?'); params.push(siteId); }
  const rows = db.prepare(`SELECT * FROM products WHERE ${where.join(' AND ')} ORDER BY sort ASC, created_at ASC, rowid ASC`).all(...params);
  return rows.map(serializeProduct);
}

/** A tenant's default website (created on demand); used for legacy rows and site-less chats. */
function defaultWebsiteFor(tenantId) {
  const sites = listWebsites(db, tenantId);
  if (sites.length) return sites[0];
  const tenant = getTenantById(db, tenantId);
  return tenant ? ensureDefaultWebsite(db, tenant) : null;
}

/** The website an order belongs to: conversation → contact → default website. */
function effectiveConversationSiteId(tenantId, convo, contact = null) {
  if (convo?.site_id) {
    const site = getWebsiteById(db, tenantId, convo.site_id);
    if (site) return site.id;
  }
  const c = contact || (convo ? getContactRow(tenantId, convo.contact_id) : null);
  if (c?.site_id) {
    const site = getWebsiteById(db, tenantId, c.site_id);
    if (site) return site.id;
  }
  return defaultWebsiteFor(tenantId)?.id || null;
}

/**
 * Resolve a product's website binding. Products must belong to a website; with a single
 * website (or the tenant default) we can infer it, with multiple websites the caller must
 * choose one, so two websites can keep independent catalogs and prices.
 */
function resolveProductSiteId(tenantId, raw, { fallback = null, required = false } = {}) {
  const rawId = cleanText(raw, 80);
  if (rawId) {
    const site = getWebsiteById(db, tenantId, rawId);
    if (!site) throw hErr(400, '商品所属网站不存在，请重新选择网站', 'SITE_NOT_FOUND');
    return site.id;
  }
  if (fallback) return fallback;
  const sites = listWebsites(db, tenantId);
  if (sites.length === 1) return sites[0].id;
  if (!sites.length) {
    const site = defaultWebsiteFor(tenantId);
    if (site) return site.id;
  }
  if (required) throw hErr(400, '请选择商品所属网站', 'SITE_REQUIRED');
  return null;
}

function normalizeProductInput(body, existing = null) {
  const has = (key) => Object.prototype.hasOwnProperty.call(body, key);
  const next = existing ? {
    name: existing.name, description: existing.description || '', price_cents: existing.price_cents,
    image_url: existing.image_url || '', active: existing.active, sort: existing.sort || 0,
  } : { name: '', description: '', price_cents: 0, image_url: '', active: 1, sort: 0 };

  if (!existing || has('name')) {
    const name = cleanText(body.name, 60);
    if (!name) throw hErr(400, '请填写商品名称', 'VALIDATION_ERROR');
    next.name = name;
  }
  if (has('description')) next.description = cleanText(body.description, 300);
  if (!existing || has('priceCents')) {
    const priceCents = Number(body.priceCents);
    if (!Number.isInteger(priceCents) || priceCents <= 0 || priceCents > 100000000) {
      throw hErr(400, '商品价格需大于 0 且不超过 1,000,000 元', 'VALIDATION_ERROR');
    }
    next.price_cents = priceCents;
  }
  if (has('imageUrl')) {
    const imageUrl = cleanText(body.imageUrl, 500);
    if (imageUrl && !/^(https?:\/\/|\/)/i.test(imageUrl)) {
      throw hErr(400, '商品图片地址需为 http(s) 链接或站内路径', 'VALIDATION_ERROR');
    }
    next.image_url = imageUrl;
  }
  if (has('active')) next.active = body.active === false || body.active === 0 || body.active === '0' ? 0 : 1;
  if (has('sort')) {
    const sort = Number(body.sort);
    if (!Number.isInteger(sort) || sort < 0 || sort > 99999) throw hErr(400, '排序值需为 0 ~ 99999 的整数', 'VALIDATION_ERROR');
    next.sort = sort;
  }
  return next;
}

function formatYuan(cents) {
  const n = Number(cents) || 0;
  return `${Math.floor(n / 100)}.${String(Math.abs(n) % 100).padStart(2, '0')}`;
}

function newOrderNo() {
  const ymd = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  for (let i = 0; i < 8; i += 1) {
    const no = `ORD-${ymd}-${randomBytes(3).toString('hex').toUpperCase()}`;
    if (!db.prepare('SELECT 1 FROM orders WHERE order_no=?').get(no)) return no;
  }
  return `ORD-${ymd}-${randomBytes(5).toString('hex').toUpperCase()}`;
}

function buildPublicOrder(db, row, req, tenant = null) {
  const owner = tenant || getTenantById(db, row.tenant_id);
  const items = parseJson(row.items, []) || [];
  const customer = parseJson(row.customer, {}) || {};
  const outbox = db.prepare("SELECT * FROM email_outbox WHERE tenant_id=? AND kind='order' AND ref_id=? ORDER BY rowid DESC LIMIT 1").get(row.tenant_id, row.order_no);
  const siteRow = row.kind === 'chat' && row.site_key
    ? db.prepare('SELECT domain FROM websites WHERE tenant_id=? AND key=?').get(row.tenant_id, row.site_key)
    : null;
  return {
    id: row.id,
    orderNo: row.order_no,
    status: row.status,
    provider: row.provider,
    kind: row.kind,
    plan: row.plan || null,
    items,
    amountCents: row.amount_cents,
    currency: row.currency || 'cny',
    customer,
    note: row.note || '',
    createdAt: row.created_at,
    paidAt: row.paid_at || null,
    checkoutUrl: row.checkout_url || (row.provider === 'sandbox' ? `/pay/${row.order_no}` : ''),
    stripeSessionId: row.stripe_session_id || '',
    ypayTradeNo: row.ypay_trade_no || '',
    paidVia: row.paid_via || '',
    slug: row.site_key || owner?.slug || '',
    siteKey: row.site_key || '',
    returnUrl: chatOrderReturnUrl({ domainField: siteRow?.domain || '' }),
    emailQueued: Boolean(outbox),
    emailConfigured: isEmailConfigured(getEmailConfig(db, row.tenant_id)),
  };
}

/** Visitor/admin-safe snapshot embedded in an order message card (no customer PII). */
function orderMessageMeta(order) {
  const snapshot = {
    id: order.id,
    orderNo: order.orderNo,
    kind: order.kind,
    provider: order.provider,
    status: order.status,
    amountCents: order.amountCents,
    currency: order.currency || 'cny',
    items: order.items || [],
    createdAt: order.createdAt || null,
    paidAt: order.paidAt || null,
    checkoutUrl: order.checkoutUrl || '',
  };
  return {
    type: 'order',
    orderId: order.id,
    orderNo: order.orderNo,
    status: order.status,
    amountCents: order.amountCents,
    currency: order.currency || 'cny',
    items: order.items || [],
    paidAt: order.paidAt || null,
    payUrl: order.checkoutUrl || '',
    order: snapshot,
  };
}

function findOrderMessageRow(tenantId, orderRow) {
  if (!orderRow?.conversation_id) return null;
  const rows = messagesFor(tenantId, orderRow.conversation_id);
  for (let i = rows.length - 1; i >= 0; i -= 1) {
    const meta = parseJson(rows[i].meta, {}) || {};
    if (meta.type === 'order' && (meta.orderId === orderRow.id || meta.orderNo === orderRow.order_no)) return rows[i];
  }
  return null;
}

/**
 * Refresh the order card's message meta after its state changes, then notify the admin
 * inbox and (for chat orders) the visitor's widget. Returns the updated mapped message.
 */
function syncOrderMessage(tenantId, orderId, { emit = true } = {}) {
  const row = db.prepare('SELECT * FROM orders WHERE tenant_id=? AND id=?').get(tenantId, orderId);
  if (!row || !row.conversation_id) return null;
  const msg = findOrderMessageRow(tenantId, row);
  if (!msg) return null;
  const order = buildPublicOrder(db, row, null);
  const meta = { ...(parseJson(msg.meta, {}) || {}), ...orderMessageMeta(order) };
  db.prepare('UPDATE messages SET meta=? WHERE id=? AND tenant_id=?').run(JSON.stringify(meta), msg.id, tenantId);
  const updated = db.prepare('SELECT * FROM messages WHERE id=?').get(msg.id);
  const mapped = mapMessage(updated);
  if (emit) {
    const conversation = getConversationPayload(tenantId, row.conversation_id);
    if (conversation) {
      emitAdmin(tenantId, 'conversation.updated', { conversationId: row.conversation_id, conversation });
      if (row.contact_id) {
        emitWidget(tenantId, row.contact_id, 'order.updated', { conversationId: row.conversation_id, message: mapped, conversation });
      }
    }
  }
  return mapped;
}

async function markOrderPaid(db, orderRow, req, { via = 'system', ypayTradeNo = '', ypayPid = '' } = {}) {
  if (!orderRow || orderRow.status === 'paid') return orderRow;
  const now = nowIso();
  db.prepare(`UPDATE orders SET status='paid', paid_at=?, updated_at=?, paid_via=?,
      ypay_trade_no=CASE WHEN ?!='' THEN ? ELSE ypay_trade_no END,
      ypay_pid=CASE WHEN ?!='' THEN ? ELSE ypay_pid END
    WHERE id=? AND status!='paid'`).run(
    now, now, via,
    ypayTradeNo || '', ypayTradeNo || '',
    ypayPid || '', ypayPid || '',
    orderRow.id,
  );
  const updated = db.prepare('SELECT * FROM orders WHERE id=?').get(orderRow.id);
  if (orderRow.status === 'paid') return updated;
  try {
    const tenant = getTenantById(db, updated.tenant_id);
    const publicOrder = buildPublicOrder(db, updated, req, tenant);
    const items = parseJson(updated.items, []) || [];
    const mail = buildOrderEmail({
      order: { orderNo: updated.order_no, items, amountCents: updated.amount_cents, currency: updated.currency, customer: parseJson(updated.customer, {}) || {}, paidAt: updated.paid_at },
      tenantName: tenant?.name || 'Moss Desk',
      siteUrl: publicOrigin(req),
    });
    const to = (parseJson(updated.customer, {}) || {}).email || '';
    if (to) {
      const row = insertOutbox(db, updated.tenant_id, { to, ...mail, kind: 'order', refId: updated.order_no });
      await deliverOutbox(db, updated.tenant_id, row);
    }
    emitAdmin(updated.tenant_id, 'order.paid', { order: publicOrder, via });
  } catch (err) {
    console.warn('[order] confirmation email failed:', err.message);
  }
  try {
    syncOrderMessage(updated.tenant_id, updated.id);
  } catch (err) {
    console.warn('[order] message card update failed:', err.message);
  }
  return updated;
}

function getStripeBillingRow(db, tenantId) {
  return getSection(db, tenantId, 'billing');
}

// ---------------------------------------------------------------------------
// Route table
// ---------------------------------------------------------------------------
const routes = [];
function route(method, pattern, handler) {
  routes.push({ method, pattern, handler });
}

// ---- health & auth --------------------------------------------------------
route('GET', /^\/api\/health$/, async () => ({ status: 'ok', time: nowIso(), seed: SEED_VERSION }));

// ---- 移动客户端下载（APK / IPA） -------------------------------------------
const CLIENT_VERSION = (() => {
  try { return JSON.parse(fs.readFileSync(path.resolve(__dirname, '..', 'package.json'), 'utf8')).version || '1.0.0'; } catch { return '1.0.0'; }
})();
const CLIENT_APPS = [
  {
    platform: 'android',
    name: 'Moss Desk 客服 · Android',
    file: 'moos-desk-android.apk',
    min: 'Android 7.0 及以上',
    note: 'APK 安装包 · 可直接安装（首次需允许「安装未知来源应用」）',
  },
  {
    platform: 'ios',
    name: 'Moss Desk 客服 · iOS',
    file: 'MoosDesk-iOS-unsigned.ipa',
    min: 'iOS 15.0 及以上',
    note: '未签名 IPA · 需通过自签工具（AltStore / Sideloadly / 爱思助手 / TrollStore 等）安装',
  },
];
const CLIENT_CACHE = new Map();

async function describeClientApp(app) {
  const filePath = path.join(DIST, 'downloads', app.file);
  let stat;
  try { stat = await fsp.stat(filePath); } catch { return null; }
  if (!stat.isFile()) return null;
  const cacheKey = `${stat.size}:${stat.mtimeMs}`;
  let meta = CLIENT_CACHE.get(app.file);
  if (!meta || meta.cacheKey !== cacheKey) {
    try {
      const buf = await fsp.readFile(filePath);
      meta = {
        cacheKey,
        size: buf.length,
        sha256: createHash('sha256').update(buf).digest('hex'),
        updatedAt: new Date(stat.mtimeMs).toISOString(),
      };
      CLIENT_CACHE.set(app.file, meta);
    } catch { return null; }
  }
  return {
    platform: app.platform,
    name: app.name,
    min: app.min,
    note: app.note,
    available: true,
    url: `/downloads/${app.file}`,
    filename: app.file,
    size: meta.size,
    sha256: meta.sha256,
    updatedAt: meta.updatedAt,
  };
}

route('GET', /^\/api\/public\/clients$/, async () => {
  const apps = [];
  for (const app of CLIENT_APPS) {
    const info = await describeClientApp(app);
    apps.push(info || { platform: app.platform, name: app.name, min: app.min, note: app.note, available: false, url: null, filename: app.file });
  }
  return { version: CLIENT_VERSION, apps };
});

route('GET', /^\/api\/auth\/config$/, async () => ({
  registrationOpen: REGISTRATION_OPEN,
  demoAccount: currentDemoAccount(),
  publicSitePath: currentPublicSitePath(),
}));

route('POST', /^\/api\/auth\/register$/, async (ctx) => {
  if (!REGISTRATION_OPEN) throw hErr(403, '当前站点已关闭公开注册，请通过邀请链接加入', 'REGISTRATION_CLOSED');
  const body = await readJsonBody(ctx.req);
  const name = requireText(body.name, '姓名', 40);
  const email = normalizeEmail(body.email);
  if (!isValidEmail(email)) throw hErr(400, '邮箱格式不正确', 'INVALID_EMAIL');
  const pwErr = validatePassword(body.password);
  if (pwErr) throw hErr(400, pwErr, 'WEAK_PASSWORD');
  if (findUserByEmail(db, email)) throw hErr(409, '该邮箱已注册，请直接登录', 'EMAIL_TAKEN');
  const workspaceName = requireText(body.workspaceName || `${name} 的工作区`, '工作区名称', 40);
  let slug;
  const explicitSlug = cleanText(body.slug, 40).toLowerCase();
  if (explicitSlug) {
    if (!isValidSlug(explicitSlug)) throw hErr(400, '站点标识需为 3–32 位小写字母、数字或连字符', 'INVALID_SLUG');
    if (getTenantBySlug(db, explicitSlug)) throw hErr(409, '该站点标识已被占用，请换一个', 'SLUG_TAKEN');
    slug = explicitSlug;
  } else {
    const base = slugify(workspaceName, 'workspace');
    slug = base;
    let i = 2;
    while (getTenantBySlug(db, slug)) { slug = `${base.slice(0, 28)}-${i}`; i += 1; }
  }
  let user; let created; let token;
  try {
    db.exec('BEGIN IMMEDIATE');
    user = createUser(db, { name, email, password: body.password });
    created = createTenantForUser(db, user.id, { name: workspaceName, slug, description: cleanText(body.description, 200) });
    token = createSession(db, user.id, created.tenant.id);
    db.exec('COMMIT');
  } catch (err) {
    try { db.exec('ROLLBACK'); } catch { /* ignore */ }
    throw err;
  }
  setCookie(ctx.res, sessionCookie(token));
  ctx.status = 201;
  return {
    user: publicUser(user),
    tenant: publicTenant(created.tenant),
    member: publicMember(created.member),
    tenants: listTenantsForUser(db, user.id),
  };
});

route('POST', /^\/api\/auth\/login$/, async (ctx) => {
  const body = await readJsonBody(ctx.req);
  const email = normalizeEmail(body.email);
  if (!email || !body.password) throw hErr(400, '请输入邮箱和密码', 'VALIDATION_ERROR');
  const user = findUserByEmail(db, email);
  if (!user || !verifyPassword(String(body.password), user.password_hash)) {
    throw hErr(401, '邮箱或密码不正确', 'INVALID_CREDENTIALS');
  }
  const memberships = db.prepare("SELECT * FROM tenant_members WHERE user_id=? AND status!='disabled' ORDER BY created_at ASC, rowid ASC").all(user.id);
  if (!memberships.length) throw hErr(403, '该账号尚未加入任何工作区', 'NO_WORKSPACE');
  const memberRow = memberships[0];
  const tenantRow = getTenantById(db, memberRow.tenant_id);
  if (!tenantRow) throw hErr(403, '工作区不存在', 'NO_WORKSPACE');
  const token = createSession(db, user.id, tenantRow.id);
  setCookie(ctx.res, sessionCookie(token));
  return {
    user: publicUser(user),
    tenant: publicTenant(tenantRow),
    member: publicMember(memberRow),
    tenants: listTenantsForUser(db, user.id),
  };
});

route('POST', /^\/api\/auth\/logout$/, async (ctx) => {
  const cookies = parseCookies(ctx.req.headers?.cookie || '');
  const token = cookies[SESSION_COOKIE];
  if (token) deleteSession(db, token);
  setCookie(ctx.res, clearSessionCookie());
  return { ok: true };
});

route('GET', /^\/api\/auth\/me$/, async (ctx) => {
  const auth = requireAuth(ctx);
  return authPayload(auth);
});

route('POST', /^\/api\/auth\/switch-tenant$/, async (ctx) => {
  const auth = requireAuth(ctx);
  const body = await readJsonBody(ctx.req);
  const tenantId = cleanText(body.tenantId, 80);
  if (!tenantId) throw hErr(400, '请选择工作区', 'VALIDATION_ERROR');
  const memberRow = db.prepare('SELECT * FROM tenant_members WHERE tenant_id=? AND user_id=?').get(tenantId, auth.user.id);
  if (!memberRow) throw hErr(403, '你不在这个工作区中', 'FORBIDDEN');
  db.prepare('UPDATE sessions SET tenant_id=? WHERE id=?').run(tenantId, auth.token);
  const fresh = getAuth(db, ctx.req);
  return fresh ? authPayload(fresh) : { ok: true };
});

route('POST', /^\/api\/auth\/change-password$/, async (ctx) => {
  const auth = requireAuth(ctx);
  const body = await readJsonBody(ctx.req);
  const current = String(body.currentPassword ?? '');
  if (!verifyPassword(current, auth.userRow.password_hash)) throw hErr(400, '当前密码不正确', 'INVALID_PASSWORD');
  const pwErr = validatePassword(body.newPassword);
  if (pwErr) throw hErr(400, pwErr, 'WEAK_PASSWORD');
  db.prepare('UPDATE users SET password_hash=? WHERE id=?').run(hashPassword(body.newPassword), auth.user.id);
  // 改密后让其他设备上的旧会话失效，保留当前会话。
  db.prepare('DELETE FROM sessions WHERE user_id=? AND id<>?').run(auth.user.id, auth.token);
  return { ok: true };
});

route('POST', /^\/api\/auth\/profile$/, async (ctx) => {
  const auth = requireAuth(ctx);
  const body = await readJsonBody(ctx.req);
  const name = requireText(body.name, '姓名', 40);
  const email = normalizeEmail(body.email ?? auth.user.email);
  if (!isValidEmail(email)) throw hErr(400, '邮箱格式不正确', 'INVALID_EMAIL');
  if (email !== auth.user.email) {
    const existing = findUserByEmail(db, email);
    if (existing && existing.id !== auth.user.id) throw hErr(409, '该邮箱已被其他账号使用', 'EMAIL_TAKEN');
  }
  db.prepare('UPDATE users SET name=?, email=? WHERE id=?').run(name, email, auth.user.id);
  db.prepare('UPDATE tenant_members SET name=?, email=? WHERE user_id=?').run(name, email, auth.user.id);
  const fresh = getAuth(db, ctx.req);
  return { ok: true, ...(fresh ? authPayload(fresh) : {}) };
});

// ---- invitations ----------------------------------------------------------
route('GET', /^\/api\/invites\/([^/]+)$/, async (ctx) => {
  const info = inviteInfo(db, ctx.params[0]);
  if (!info) throw hErr(404, '邀请链接不存在或已失效', 'INVITE_NOT_FOUND');
  if (info.used) return { ...info.info, accepted: true, status: 'accepted', acceptedAt: info.row.used_at };
  if (info.row.expires_at && info.row.expires_at < nowIso()) throw hErr(410, '邀请链接已过期，请联系管理员重新发送', 'INVITE_EXPIRED');
  return { ...info.info, status: 'pending' };
});

route('POST', /^\/api\/invites\/([^/]+)$/, async (ctx) => {
  // Accepting is also allowed via POST /accept; keep this alias for clients that POST directly.
  return acceptInviteRoute(ctx, ctx.params[0]);
});

route('POST', /^\/api\/invites\/([^/]+)\/register$/, async (ctx) => {
  const info = inviteInfo(db, ctx.params[0]);
  if (!info) throw hErr(404, '邀请链接不存在或已失效', 'INVITE_NOT_FOUND');
  if (info.used) throw hErr(410, '该邀请已被接受，请直接登录', 'INVITE_USED');
  if (info.row.expires_at && info.row.expires_at < nowIso()) throw hErr(410, '邀请链接已过期，请联系管理员重新发送', 'INVITE_EXPIRED');
  const body = await readJsonBody(ctx.req);
  const name = requireText(body.name, '姓名', 40);
  const pwErr = validatePassword(body.password);
  if (pwErr) throw hErr(400, pwErr, 'WEAK_PASSWORD');
  if (findUserByEmail(db, info.row.email)) throw hErr(409, '该邮箱已有账号，请直接登录后接受邀请', 'ACCOUNT_EXISTS');
  let user; let accepted; let token;
  try {
    db.exec('BEGIN IMMEDIATE');
    user = createUser(db, { name, email: info.row.email, password: body.password });
    accepted = acceptInvite(db, { user: publicUser(user), token: '' }, info.row);
    token = createSession(db, user.id, accepted.tenantRow.id);
    db.exec('COMMIT');
  } catch (err) {
    try { db.exec('ROLLBACK'); } catch { /* ignore */ }
    throw err;
  }
  setCookie(ctx.res, sessionCookie(token));
  ctx.status = 201;
  return {
    user: publicUser(user),
    tenant: accepted.tenant,
    member: accepted.member,
    tenants: listTenantsForUser(db, user.id),
  };
});

async function acceptInviteRoute(ctx, token) {
  const auth = requireAuth(ctx);
  const info = inviteInfo(db, token);
  if (!info) throw hErr(404, '邀请链接不存在或已失效', 'INVITE_NOT_FOUND');
  if (info.used) {
    const already = db.prepare('SELECT 1 FROM tenant_members WHERE tenant_id=? AND user_id=?').get(info.row.tenant_id, auth.user.id);
    if (already) {
      const fresh = getAuth(db, ctx.req);
      return { ...authPayload(fresh), already: true };
    }
    throw hErr(410, '该邀请已被接受，请联系管理员重新邀请', 'INVITE_USED');
  }
  if (info.row.expires_at && info.row.expires_at < nowIso()) throw hErr(410, '邀请链接已过期，请联系管理员重新发送', 'INVITE_EXPIRED');
  const accepted = acceptInvite(db, auth, info.row);
  const fresh = getAuth(db, ctx.req);
  return fresh ? { ...authPayload(fresh), accepted: true } : { ok: true, accepted: true, member: accepted.member };
}

route('POST', /^\/api\/invites\/([^/]+)\/accept$/, async (ctx) => acceptInviteRoute(ctx, ctx.params[0]));

// ---- tenants --------------------------------------------------------------
route('POST', /^\/api\/tenants$/, async (ctx) => {
  const auth = requireAuth(ctx);
  const body = await readJsonBody(ctx.req);
  const name = requireText(body.name, '工作区名称', 40);
  let slug;
  const explicitSlug = cleanText(body.slug, 40).toLowerCase();
  if (explicitSlug) {
    if (!isValidSlug(explicitSlug)) throw hErr(400, '站点标识需为 3–32 位小写字母、数字或连字符', 'INVALID_SLUG');
    if (getTenantBySlug(db, explicitSlug)) throw hErr(409, '该站点标识已被占用，请换一个', 'SLUG_TAKEN');
    slug = explicitSlug;
  } else {
    const base = slugify(name, 'workspace');
    slug = base;
    let i = 2;
    while (getTenantBySlug(db, slug)) { slug = `${base.slice(0, 28)}-${i}`; i += 1; }
  }
  const created = createTenantForUser(db, auth.user.id, { name, slug, description: cleanText(body.description, 200) });
  db.prepare('UPDATE sessions SET tenant_id=? WHERE id=?').run(created.tenant.id, auth.token);
  const fresh = getAuth(db, ctx.req);
  ctx.status = 201;
  return fresh ? { ...authPayload(fresh), tenant: publicTenant(created.tenant), member: publicMember(created.member) } : { tenant: publicTenant(created.tenant), member: publicMember(created.member) };
});

// ---- bootstrap & analytics ------------------------------------------------
// ---- products (chat order catalog) ----------------------------------------
route('GET', /^\/api\/products$/, async (ctx) => {
  const auth = requireAuth(ctx);
  const tid = auth.tenant.id;
  let siteId = null;
  const conversationId = cleanText(ctx.query.get('conversationId') || ctx.query.get('conversation_id'), 80);
  if (conversationId) {
    const convo = getConversationRow(tid, conversationId);
    if (!convo) throw hErr(404, '对话不存在', 'CONVERSATION_NOT_FOUND');
    siteId = effectiveConversationSiteId(tid, convo);
  } else {
    const rawSiteId = cleanText(ctx.query.get('siteId') || ctx.query.get('site_id'), 80);
    if (rawSiteId) {
      siteId = tenantSiteIdOrNull(tid, rawSiteId);
      if (!siteId) throw hErr(404, '网站不存在', 'SITE_NOT_FOUND');
    }
  }
  const site = siteId ? getWebsiteById(db, tid, siteId) : null;
  return {
    products: productRows(db, tid, { siteId }),
    currency: 'cny',
    siteId: site?.id || null,
    site: site ? { id: site.id, key: site.key, name: site.name } : null,
  };
});

route('POST', /^\/api\/products$/, async (ctx) => {
  const auth = requireAuth(ctx);
  const tid = auth.tenant.id;
  const body = await readJsonBody(ctx.req);
  const next = normalizeProductInput(body || {});
  const siteId = resolveProductSiteId(tid, body.siteId ?? body.site_id, { required: true });
  const id = newId('prd');
  const now = nowIso();
  db.prepare(`INSERT INTO products (id, tenant_id, site_id, name, description, price_cents, currency, image_url, active, sort, created_at, updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`).run(
    id, tid, siteId, next.name, next.description, next.price_cents, 'cny', next.image_url, next.active, next.sort, now, now,
  );
  const products = productRows(db, tid);
  emitAdmin(tid, 'products.updated', { products });
  ctx.status = 201;
  return { product: products.find((p) => p.id === id), products };
});

route('PATCH', /^\/api\/products\/([^/]+)$/, async (ctx) => {
  const auth = requireAuth(ctx);
  const tid = auth.tenant.id;
  const id = ctx.params[0];
  const existing = db.prepare('SELECT * FROM products WHERE tenant_id=? AND id=?').get(tid, id);
  if (!existing) throw hErr(404, '商品不存在', 'PRODUCT_NOT_FOUND');
  const body = await readJsonBody(ctx.req);
  const next = normalizeProductInput(body || {}, existing);
  const currentSiteId = existing.site_id || defaultWebsiteFor(tid)?.id || null;
  const siteId = (body.siteId !== undefined || body.site_id !== undefined)
    ? resolveProductSiteId(tid, body.siteId ?? body.site_id, { fallback: currentSiteId, required: true })
    : currentSiteId;
  db.prepare(`UPDATE products SET site_id=?, name=?, description=?, price_cents=?, image_url=?, active=?, sort=?, updated_at=?
    WHERE tenant_id=? AND id=?`).run(
    siteId, next.name, next.description, next.price_cents, next.image_url, next.active, next.sort, nowIso(), tid, id,
  );
  const products = productRows(db, tid);
  emitAdmin(tid, 'products.updated', { products });
  return { product: products.find((p) => p.id === id), products };
});

route('DELETE', /^\/api\/products\/([^/]+)$/, async (ctx) => {
  const auth = requireAuth(ctx);
  const tid = auth.tenant.id;
  const id = ctx.params[0];
  const existing = db.prepare('SELECT * FROM products WHERE tenant_id=? AND id=?').get(tid, id);
  if (!existing) throw hErr(404, '商品不存在', 'PRODUCT_NOT_FOUND');
  db.prepare('DELETE FROM products WHERE tenant_id=? AND id=?').run(tid, id);
  const products = productRows(db, tid);
  emitAdmin(tid, 'products.updated', { products });
  return { ok: true, products };
});

// ---- orders (admin view of chat/catalog orders) ---------------------------
route('GET', /^\/api\/orders$/, async (ctx) => {
  const auth = requireAuth(ctx);
  const tid = auth.tenant.id;
  const rawLimit = Number(ctx.query?.get?.('limit') || 50);
  const limit = Number.isFinite(rawLimit) ? Math.min(100, Math.max(1, Math.floor(rawLimit))) : 50;
  const statusFilter = cleanText(ctx.query?.get?.('status'), 20).toLowerCase();
  const rows = db.prepare('SELECT * FROM orders WHERE tenant_id=? ORDER BY created_at DESC, rowid DESC').all(tid);
  const counts = new Map();
  let paidAmountCents = 0;
  for (const row of rows) {
    const key = String(row.status || 'pending').toLowerCase();
    counts.set(key, (counts.get(key) || 0) + 1);
    if (key === 'paid') paidAmountCents += Number(row.amount_cents) || 0;
  }
  const closedCount = [...counts.entries()]
    .filter(([key]) => !['paid', 'pending'].includes(key))
    .reduce((sum, [, count]) => sum + count, 0);
  const summary = {
    total: rows.length,
    paid: counts.get('paid') || 0,
    pending: counts.get('pending') || 0,
    closed: closedCount,
    paidAmountCents,
  };
  const wanted = rows.filter((row) => !statusFilter || String(row.status || '').toLowerCase() === statusFilter);
  const orders = wanted.slice(0, limit).map((row) => {
    const order = buildPublicOrder(db, row, ctx.req, auth.tenant);
    return {
      ...order,
      conversationId: row.conversation_id || '',
      contactId: row.contact_id || '',
      paidVia: row.paid_via || '',
      ypayPid: row.ypay_pid || '',
    };
  });
  return { orders, summary, total: wanted.length, limit };
});

route('GET', /^\/api\/bootstrap$/, async (ctx) => {
  const auth = requireAuth(ctx);
  const tid = auth.tenant.id;
  const websites = websiteListFor(auth.tenant, publicOrigin(ctx.req));
  const maps = {
    teamMap: teamMap(db, tid),
    contactMap: new Map(contactRows(db, tid).map((c) => [c.id, serializeContact(c)])),
    siteMap: new Map(websites.map((w) => [w.id, { id: w.id, key: w.key, name: w.name }])),
  };
  const conversations = db.prepare('SELECT * FROM conversations WHERE tenant_id=? ORDER BY last_message_at DESC, rowid DESC').all(tid)
    .map((row) => serializeConversation(row, maps));
  const workspace = getWorkspaceMerged(db, tid);
  const widget = getSection(db, tid, 'widget');
  return {
    auth: authPayload(auth),
    currentUser: { ...auth.member },
    isDemoTenant: auth.tenant.id === DEMO_TENANT_ID,
    workspace,
    widget,
    settings: settingsPayload(db, tid),
    team: teamRows(db, tid),
    conversations,
    contacts: [...maps.contactMap.values()],
    articles: articlesRows(db, tid),
    automations: automationRows(db, tid),
    automationTemplates: AUTOMATION_TEMPLATES,
    canned: cannedRows(db, tid),
    products: productRows(db, tid),
    websites,
    seedVersion: SEED_VERSION,
  };
});

route('GET', /^\/api\/analytics$/, async (ctx) => {
  const auth = requireAuth(ctx);
  const tid = auth.tenant.id;
  const range = ['30', '90'].includes(String(ctx.query.get('range'))) ? Number(ctx.query.get('range')) : 7;
  let all = db.prepare('SELECT * FROM stats WHERE tenant_id=? ORDER BY date ASC').all(tid);
  if (!all.length) {
    const start = new Date(Date.now() - (range - 1) * 86400000);
    all = Array.from({ length: range }, (_, i) => ({
      date: new Date(start.getTime() + i * 86400000).toISOString().slice(0, 10),
      conversations: 0, resolved: 0, csat: 0, first_response_sec: 0, resolution_sec: 0,
      channels: '{}', topics: '{}',
    }));
  }
  const current = all.slice(-range);
  const previous = all.slice(-range * 2, -range);
  const aggregate = (rows) => {
    if (!rows.length) return null;
    const conversations = rows.reduce((sum, r) => sum + (r.conversations || 0), 0);
    if (!conversations) return { conversations: 0, resolved: 0, resolutionRate: 0, csat: 0, firstResponseSec: 0, resolutionSec: 0 };
    const resolved = rows.reduce((sum, r) => sum + (r.resolved || 0), 0);
    const csat = rows.reduce((sum, r) => sum + (r.csat || 0) * (r.conversations || 0), 0) / conversations;
    const first = rows.reduce((sum, r) => sum + (r.first_response_sec || 0) * (r.conversations || 0), 0) / conversations;
    const resolution = rows.reduce((sum, r) => sum + (r.resolution_sec || 0) * (r.conversations || 0), 0) / conversations;
    return { conversations, resolved, resolutionRate: resolved / conversations, csat, firstResponseSec: Math.round(first), resolutionSec: Math.round(resolution) };
  };
  const totals = aggregate(current);
  const prev = aggregate(previous);
  const delta = (curr, before) => (before ? ((curr - before) / before) * 100 : 0);
  const deltas = prev && prev.conversations ? {
    conversations: delta(totals.conversations, prev.conversations),
    resolutionRate: delta(totals.resolutionRate, prev.resolutionRate),
    csat: delta(totals.csat, prev.csat),
    firstResponseSec: delta(totals.firstResponseSec, prev.firstResponseSec),
    resolutionSec: delta(totals.resolutionSec, prev.resolutionSec),
  } : null;
  const channelLabels = { web: '网站聊天', email: '邮件', instagram: 'Instagram', whatsapp: 'WhatsApp' };
  const channelSums = { web: 0, email: 0, instagram: 0, whatsapp: 0 };
  const topicSums = {};
  for (const row of current) {
    const channels = parseJson(row.channels, {}) || {};
    const topics = parseJson(row.topics, {}) || {};
    for (const key of Object.keys(channelSums)) channelSums[key] += channels[key] || 0;
    for (const [key, value] of Object.entries(topics)) topicSums[key] = (topicSums[key] || 0) + value;
  }
  const channelTotal = Object.values(channelSums).reduce((a, b) => a + b, 0) || 1;
  const channels = Object.entries(channelSums).map(([key, value]) => ({ key, label: channelLabels[key], value, share: value / channelTotal })).sort((a, b) => b.value - a.value);
  const topics = Object.entries(topicSums).map(([label, value]) => ({ label, value })).filter((t) => t.label !== '其他').sort((a, b) => b.value - a.value);
  const team = teamRows(db, tid);
  const demoCounts = range >= 30
    ? { tm_lin: 86, tm_jiang: 74, tm_li: 68, tm_zhou: 31 }
    : { tm_lin: 24, tm_jiang: 19, tm_li: 18, tm_zhou: 7 };
  const demoDetails = range >= 30
    ? { tm_lin: [47, 4.9, 0.93], tm_jiang: [62, 4.8, 0.88], tm_li: [55, 4.7, 0.90], tm_zhou: [90, 4.6, 0.85] }
    : { tm_lin: [44, 4.9, 0.94], tm_jiang: [58, 4.8, 0.90], tm_li: [51, 4.8, 0.91], tm_zhou: [82, 4.6, 0.86] };
  const teamStats = team.map((member) => {
    if (auth.tenant.slug === DEMO_TENANT_SLUG && demoCounts[member.id]) {
      return { id: member.id, handled: demoCounts[member.id], firstResponse: demoDetails[member.id][0], csat: demoDetails[member.id][1], resolution: demoDetails[member.id][2], member };
    }
    return { id: member.id, handled: 0, firstResponse: 0, csat: 0, resolution: 0, member };
  });
  return {
    range,
    totals,
    deltas,
    series: current.map((r) => ({ date: r.date, conversations: r.conversations || 0, resolved: r.resolved || 0, csat: r.csat || 0, firstResponseSec: r.first_response_sec || 0, resolutionSec: r.resolution_sec || 0 })),
    channels,
    topics,
    teamStats,
  };
});

// ---- conversations --------------------------------------------------------
route('GET', /^\/api\/conversations$/, async (ctx) => {
  const auth = requireAuth(ctx);
  const tid = auth.tenant.id;
  const rawSite = ctx.query.get('siteId') ?? ctx.query.get('site_id') ?? ctx.query.get('site');
  let rows;
  if (rawSite !== null && String(rawSite).trim() !== '') {
    const wanted = cleanText(rawSite, 80);
    const site = wanted === 'all' ? null : getWebsiteById(db, tid, wanted);
    rows = wanted === 'all'
      ? db.prepare('SELECT * FROM conversations WHERE tenant_id=? ORDER BY last_message_at DESC, rowid DESC').all(tid)
      : (site ? db.prepare('SELECT * FROM conversations WHERE tenant_id=? AND site_id=? ORDER BY last_message_at DESC, rowid DESC').all(tid, site.id) : []);
  } else {
    rows = db.prepare('SELECT * FROM conversations WHERE tenant_id=? ORDER BY last_message_at DESC, rowid DESC').all(tid);
  }
  const maps = {
    teamMap: teamMap(db, tid),
    contactMap: new Map(contactRows(db, tid).map((c) => [c.id, serializeContact(c)])),
  };
  return { conversations: rows.map((row) => serializeConversation(row, maps)) };
});

route('POST', /^\/api\/conversations$/, async (ctx) => {
  const auth = requireAuth(ctx);
  const tid = auth.tenant.id;
  const body = await readJsonBody(ctx.req);
  const contactId = cleanText(body.contactId, 80);
  const contact = getContactRow(tid, contactId);
  if (!contact) throw hErr(404, '联系人不存在', 'CONTACT_NOT_FOUND');
  const siteId = tenantSiteIdOrNull(tid, body.siteId ?? body.site_id) || contact.site_id || null;
  const id = newId('cv');
  const now = nowIso();
  db.prepare(`INSERT INTO conversations (id, tenant_id, contact_id, subject, channel, status, priority, assignee, starred, tags, source_page, created_at, updated_at, last_message_at, site_id)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
    id, tid, contactId, cleanText(body.subject, 80) || '新对话', '网站聊天', 'open', 'normal', null, 0, '[]', '', now, now, now, siteId,
  );
  const conversation = getConversationPayload(tid, id);
  emitAdmin(tid, 'conversation.updated', { conversationId: id, conversation });
  ctx.status = 201;
  return { conversation };
});

route('PATCH', /^\/api\/conversations\/([^/]+)$/, async (ctx) => {
  const auth = requireAuth(ctx);
  const tid = auth.tenant.id;
  const id = ctx.params[0];
  const row = getConversationRow(tid, id);
  if (!row) throw hErr(404, '对话不存在', 'CONVERSATION_NOT_FOUND');
  const body = await readJsonBody(ctx.req);
  const patch = { updated_at: nowIso() };
  if (body.status !== undefined) {
    if (!STATUS_SET.has(body.status)) throw hErr(400, '无效的对话状态', 'VALIDATION_ERROR');
    patch.status = body.status;
    if (body.status === 'resolved') {
      patch.resolved_at = nowIso();
      db.prepare("UPDATE messages SET read=1 WHERE tenant_id=? AND conversation_id=? AND author_type='visitor'").run(tid, id);
    } else {
      patch.resolved_at = null;
    }
  }
  if (body.priority !== undefined) {
    if (!PRIORITY_SET.has(body.priority)) throw hErr(400, '无效的优先级', 'VALIDATION_ERROR');
    patch.priority = body.priority;
  }
  if (body.assignee !== undefined) {
    if (body.assignee === null || body.assignee === '') patch.assignee = null;
    else {
      const member = db.prepare('SELECT id FROM tenant_members WHERE tenant_id=? AND id=?').get(tid, body.assignee);
      if (!member) throw hErr(400, '客服成员不存在', 'VALIDATION_ERROR');
      patch.assignee = body.assignee;
    }
  }
  if (body.tags !== undefined) {
    if (!Array.isArray(body.tags)) throw hErr(400, '标签格式不正确', 'VALIDATION_ERROR');
    patch.tags = JSON.stringify([...new Set(body.tags.map((t) => cleanText(t, 24)).filter(Boolean))].slice(0, 8));
  }
  if (body.starred !== undefined) patch.starred = body.starred ? 1 : 0;
  touchConversation(id, tid, patch);
  const conversation = getConversationPayload(tid, id);
  emitAdmin(tid, 'conversation.updated', { conversation });
  return { conversation };
});

route('POST', /^\/api\/conversations\/([^/]+)\/read$/, async (ctx) => {
  const auth = requireAuth(ctx);
  const tid = auth.tenant.id;
  const id = ctx.params[0];
  if (!getConversationRow(tid, id)) throw hErr(404, '对话不存在', 'CONVERSATION_NOT_FOUND');
  db.prepare("UPDATE messages SET read=1 WHERE tenant_id=? AND conversation_id=? AND author_type='visitor'").run(tid, id);
  const conversation = getConversationPayload(tid, id);
  emitAdmin(tid, 'conversation.updated', { conversation });
  return { ok: true, conversation };
});

route('GET', /^\/api\/conversations\/([^/]+)\/ai$/, async (ctx) => {
  const auth = requireAuth(ctx);
  const tid = auth.tenant.id;
  const id = ctx.params[0];
  if (!getConversationRow(tid, id)) throw hErr(404, '对话不存在', 'CONVERSATION_NOT_FOUND');
  const payload = await generateAiPayload({ db, tenantId: tid, conversationId: id });
  return { ...payload, conversationId: id };
});

route('POST', /^\/api\/conversations\/([^/]+)\/messages$/, async (ctx) => {
  const auth = requireAuth(ctx);
  const tid = auth.tenant.id;
  const id = ctx.params[0];
  const convo = getConversationRow(tid, id);
  if (!convo) throw hErr(404, '对话不存在', 'CONVERSATION_NOT_FOUND');
  const body = await readJsonBody(ctx.req);
  const internal = Boolean(body.internal);
  const text = String(body.body ?? '').trim();
  const attachmentIds = Array.isArray(body.attachments) ? body.attachments.filter((x) => typeof x === 'string' && x.trim()) : [];
  if (!text && !attachmentIds.length) throw hErr(400, '消息内容不能为空', 'VALIDATION_ERROR');
  if (text.length > 6000) throw hErr(400, '消息内容过长（最多 6000 字）', 'VALIDATION_ERROR');
  let publicAttachments = [];
  if (attachmentIds.length) publicAttachments = bindAttachments(db, tid, attachmentIds, { conversationId: id });

  const now = nowIso();
  const message = insertMessageRow({
    tenantId: tid, conversationId: id, authorType: internal ? 'note' : 'agent',
    authorId: auth.member.id, authorName: auth.member.name || auth.user.name || '客服伙伴',
    body: text, internal, read: true, meta: publicAttachments.length ? { attachments: publicAttachments } : null, createdAt: now,
  });
  if (attachmentIds.length) bindAttachments(db, tid, attachmentIds, { messageId: message.id, conversationId: id });

  const patch = { updated_at: now, last_message_at: now };
  if (!internal) {
    patch.status = 'pending';
    patch.resolved_at = null;
    db.prepare("UPDATE messages SET read=1 WHERE tenant_id=? AND conversation_id=? AND author_type='visitor'").run(tid, id);
  }
  touchConversation(id, tid, patch);

  let emailMeta = null;
  if (!internal && body.sendEmail) {
    const contact = getContactRow(tid, convo.contact_id);
    if (contact?.email) {
      const tenant = getTenantById(db, tid);
      try {
        const mail = buildReplyEmail({ tenantName: tenant?.name || 'Moss Desk', agentName: auth.member.name || auth.user.name, body: text, subject: convo.subject ? `Re: ${convo.subject}` : undefined });
        const result = await sendTenantEmail(db, tid, { to: contact.email, ...mail, kind: 'reply', refId: message.id });
        emailMeta = { status: result.status, id: result.id, error: result.error || null };
      } catch (err) {
        emailMeta = { status: 'failed', error: err.message || '邮件发送失败' };
      }
      if (emailMeta) {
        const freshMeta = { ...(parseJson(message.meta, {}) || {}), email: emailMeta };
        db.prepare('UPDATE messages SET meta=? WHERE id=?').run(JSON.stringify(freshMeta), message.id);
      }
    } else {
      emailMeta = { status: 'skipped', error: '联系人没有邮箱' };
      const freshMeta = { ...(parseJson(message.meta, {}) || {}), email: emailMeta };
      db.prepare('UPDATE messages SET meta=? WHERE id=?').run(JSON.stringify(freshMeta), message.id);
    }
  }

  const fresh = db.prepare('SELECT * FROM messages WHERE id=?').get(message.id);
  const map = mapMessage(fresh);
  const conversation = getConversationPayload(tid, id);
  emitAdmin(tid, 'message', { conversationId: id, message: map, conversation });
  if (!internal) emitWidget(tid, convo.contact_id, 'message', { conversationId: id, message: map, conversation });

  return { message: map, conversation, email: emailMeta };
});

// ---- chat product orders (Ypay) -------------------------------------------
route('POST', /^\/api\/conversations\/([^/]+)\/orders$/, async (ctx) => {
  const auth = requireAuth(ctx);
  const tid = auth.tenant.id;
  const cid = ctx.params[0];
  const convo = getConversationRow(tid, cid);
  if (!convo) throw hErr(404, '对话不存在', 'CONVERSATION_NOT_FOUND');
  const contact = getContactRow(tid, convo.contact_id);
  if (!contact) throw hErr(400, '该对话缺少联系人，无法发送商品订单', 'CONTACT_NOT_FOUND');
  // Products are bound to websites: a chat can only order from the catalog of the
  // website the conversation belongs to (falling back to the tenant's default website).
  const siteId = effectiveConversationSiteId(tid, convo, contact);
  const body = await readJsonBody(ctx.req);
  const rawItems = Array.isArray(body.items) ? body.items : [];
  if (!rawItems.length) throw hErr(400, '请选择至少一件商品', 'VALIDATION_ERROR');
  if (rawItems.length > 20) throw hErr(400, '一笔订单最多选择 20 种商品', 'VALIDATION_ERROR');

  const config = getYpayConfig(db, tid);
  if (!config.enabled) throw hErr(400, '在线收款已关闭，请先在「设置 → 支付」中启用', 'YPAY_DISABLED');
  if (!isYpayConfigured(config)) {
    throw hErr(400, '尚未完成 Ypay 收款配置，请先在「设置 → 支付」填写商户号、私钥并测试连接', 'YPAY_NOT_CONFIGURED');
  }

  // Read current prices server-side and snapshot them into the order; never trust a
  // price sent by the browser, and keep history stable if the product is edited later.
  const quantities = new Map();
  for (const raw of rawItems) {
    const productId = cleanText(raw?.productId ?? raw?.product_id ?? raw?.id, 80);
    if (!productId) throw hErr(400, '商品条目缺少商品编号', 'VALIDATION_ERROR');
    const qty = Number(raw?.qty ?? raw?.quantity ?? 1);
    if (!Number.isInteger(qty) || qty < 1 || qty > 99) throw hErr(400, '商品数量需为 1 ~ 99 的整数', 'VALIDATION_ERROR');
    quantities.set(productId, (quantities.get(productId) || 0) + qty);
  }
  const items = [];
  for (const [productId, qty] of quantities.entries()) {
    const product = db.prepare('SELECT * FROM products WHERE tenant_id=? AND id=?').get(tid, productId);
    if (!product) throw hErr(404, '商品不存在或已被删除', 'PRODUCT_NOT_FOUND');
    if (!product.active) throw hErr(400, `商品「${product.name}」已下架，请重新选择`, 'PRODUCT_INACTIVE');
    const productSiteId = product.site_id || defaultWebsiteFor(tid)?.id || null;
    if (siteId && productSiteId && productSiteId !== siteId) {
      throw hErr(400, `商品「${product.name}」不属于当前对话所在的网站，请重新选择`, 'PRODUCT_SITE_MISMATCH');
    }
    if (qty > 99) throw hErr(400, '同一商品数量最多 99 件', 'VALIDATION_ERROR');
    items.push({
      id: product.id, name: product.name, priceCents: product.price_cents, qty,
      currency: 'cny', imageUrl: product.image_url || '',
    });
  }
  const total = items.reduce((sum, item) => sum + item.priceCents * item.qty, 0);
  if (!Number.isSafeInteger(total) || total <= 0 || total > 100000000) {
    throw hErr(400, '订单金额超出在线支付限额，请调整商品数量', 'VALIDATION_ERROR');
  }

  const orderNo = newOrderNo();
  const id = newId('ord');
  const now = nowIso();
  const website = siteId ? getWebsiteById(db, tid, siteId) : null;
  const siteKey = website?.key || auth.tenant.slug || '';
  const customer = {
    name: contact.name || '客户',
    email: contact.email || '',
    phone: contact.phone || '',
  };
  db.prepare(`INSERT INTO orders (id, tenant_id, site_key, order_no, kind, plan, items, amount_cents, currency, status, provider,
      customer, note, conversation_id, contact_id, ypay_pid, created_at, updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
    id, tid, siteKey, orderNo, 'chat', null, JSON.stringify(items), total, 'cny', 'pending', 'ypay',
    JSON.stringify(customer), '', cid, convo.contact_id, config.pid, now, now,
  );

  const origin = publicOrigin(ctx.req);
  let payment;
  try {
    payment = await createYpayPayment(config, {
      outTradeNo: orderNo,
      amountCents: total,
      name: items.length > 1 ? `${items[0].name} 等${items.length}件` : items[0].name,
      notifyUrl: `${origin}/api/webhooks/ypay`,
      returnUrl: `${origin}/pay/${orderNo}?return=1`,
    });
  } catch (err) {
    db.prepare('DELETE FROM orders WHERE id=?').run(id);
    throw ypayHttpError(err, '创建 Ypay 支付失败，请稍后重试');
  }
  db.prepare('UPDATE orders SET checkout_url=?, ypay_trade_no=?, updated_at=? WHERE id=?')
    .run(payment.payInfo, payment.tradeNo, nowIso(), id);
  const row = db.prepare('SELECT * FROM orders WHERE id=?').get(id);
  const order = buildPublicOrder(db, row, ctx.req, getTenantById(db, tid));
  const summary = items.map((item) => `${item.name} × ${item.qty}`).join('、');
  const text = `商品订单 ${orderNo}\n${summary}\n合计 ¥${formatYuan(total)}`;
  const messageRow = insertMessageRow({
    tenantId: tid, conversationId: cid, authorType: 'agent',
    authorId: auth.member.id, authorName: auth.member.name || auth.user.name || '客服伙伴',
    body: text, internal: false, read: true, meta: orderMessageMeta(order), createdAt: nowIso(),
  });
  const sentAt = messageRow.created_at;
  touchConversation(cid, tid, { updated_at: sentAt, last_message_at: sentAt, status: 'pending', resolved_at: null });
  db.prepare("UPDATE messages SET read=1 WHERE tenant_id=? AND conversation_id=? AND author_type='visitor'").run(tid, cid);
  const conversation = getConversationPayload(tid, cid);
  const mapped = mapMessage(messageRow);
  emitAdmin(tid, 'message', { conversationId: cid, message: mapped, conversation });
  emitWidget(tid, convo.contact_id, 'message', { conversationId: cid, message: mapped, conversation });
  ctx.status = 201;
  return { orderNo, order, message: mapped, conversation };
});

// ---- contacts -------------------------------------------------------------
route('POST', /^\/api\/contacts$/, async (ctx) => {
  const auth = requireAuth(ctx);
  const tid = auth.tenant.id;
  const body = await readJsonBody(ctx.req);
  const name = requireText(body.name, '姓名', 40);
  const email = cleanText(body.email, 120);
  if (email && !isValidEmail(email)) throw hErr(400, '邮箱格式不正确', 'INVALID_EMAIL');
  const tags = Array.isArray(body.tags) ? body.tags : String(body.tags || '').split(/[,，]/);
  const cleanTags = [...new Set(tags.map((t) => cleanText(t, 20)).filter(Boolean))].slice(0, 8);
  const id = newId('ct');
  const now = nowIso();
  const siteId = tenantSiteIdOrNull(tid, body.siteId ?? body.site_id);
  db.prepare(`INSERT INTO contacts (id, tenant_id, name, email, phone, location, company, avatar_color, tags, channels, created_at, last_seen_at, note, site_id)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
    id, tid, name, normalizeEmail(email), cleanText(body.phone, 40), cleanText(body.location, 40), cleanText(body.company, 60),
    pickAccent(), JSON.stringify(cleanTags), JSON.stringify(['网站聊天']), now, now, cleanText(body.note, 500), siteId,
  );
  const contact = serializeContact(getContactRow(tid, id));
  ctx.status = 201;
  return { contact };
});

route('PATCH', /^\/api\/contacts\/([^/]+)$/, async (ctx) => {
  const auth = requireAuth(ctx);
  const tid = auth.tenant.id;
  const id = ctx.params[0];
  if (!getContactRow(tid, id)) throw hErr(404, '联系人不存在', 'CONTACT_NOT_FOUND');
  const body = await readJsonBody(ctx.req);
  const patch = {};
  if (body.note !== undefined) patch.note = cleanText(body.note, 500);
  if (body.name !== undefined) patch.name = requireText(body.name, '姓名', 40);
  if (body.email !== undefined) {
    const email = cleanText(body.email, 120);
    if (email && !isValidEmail(email)) throw hErr(400, '邮箱格式不正确', 'INVALID_EMAIL');
    patch.email = normalizeEmail(email);
  }
  if (body.phone !== undefined) patch.phone = cleanText(body.phone, 40);
  if (body.location !== undefined) patch.location = cleanText(body.location, 40);
  if (body.company !== undefined) patch.company = cleanText(body.company, 60);
  if (body.tags !== undefined) {
    const tags = Array.isArray(body.tags) ? body.tags : String(body.tags || '').split(/[,，]/);
    patch.tags = JSON.stringify([...new Set(tags.map((t) => cleanText(t, 20)).filter(Boolean))].slice(0, 8));
  }
  const keys = Object.keys(patch);
  if (keys.length) {
    db.prepare(`UPDATE contacts SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id=? AND tenant_id=?`).run(...keys.map((k) => patch[k]), id, tid);
  }
  return { contact: serializeContact(getContactRow(tid, id)) };
});

// ---- articles -------------------------------------------------------------
route('POST', /^\/api\/articles$/, async (ctx) => {
  const auth = requireAuth(ctx);
  const tid = auth.tenant.id;
  const body = await readJsonBody(ctx.req);
  const title = requireText(body.title, '文章标题', 80);
  const now = nowIso();
  const id = newId('art');
  db.prepare(`INSERT INTO articles (id, tenant_id, title, excerpt, body, category, status, views, helpful, author, created_at, updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`).run(
    id, tid, title, cleanText(body.excerpt, 240), cleanText(body.body, 12000), cleanText(body.category, 20) || '使用帮助',
    body.status === 'published' ? 'published' : 'draft', 0, 0, auth.member.name || auth.user.name || '客服伙伴', now, now,
  );
  ctx.status = 201;
  return { article: db.prepare('SELECT * FROM articles WHERE id=? AND tenant_id=?').get(id, tid) };
});

route('PATCH', /^\/api\/articles\/([^/]+)$/, async (ctx) => {
  const auth = requireAuth(ctx);
  const tid = auth.tenant.id;
  const id = ctx.params[0];
  const existing = db.prepare('SELECT * FROM articles WHERE tenant_id=? AND id=?').get(tid, id);
  if (!existing) throw hErr(404, '文章不存在', 'ARTICLE_NOT_FOUND');
  const body = await readJsonBody(ctx.req);
  const patch = { updated_at: nowIso() };
  if (body.title !== undefined) patch.title = requireText(body.title, '文章标题', 80);
  if (body.excerpt !== undefined) patch.excerpt = cleanText(body.excerpt, 240);
  if (body.body !== undefined) patch.body = cleanText(body.body, 12000);
  if (body.category !== undefined) patch.category = cleanText(body.category, 24);
  if (body.status !== undefined) patch.status = body.status === 'published' ? 'published' : 'draft';
  const keys = Object.keys(patch);
  db.prepare(`UPDATE articles SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id=? AND tenant_id=?`).run(...keys.map((k) => patch[k]), id, tid);
  return { article: db.prepare('SELECT * FROM articles WHERE id=? AND tenant_id=?').get(id, tid) };
});

route('DELETE', /^\/api\/articles\/([^/]+)$/, async (ctx) => {
  const auth = requireAuth(ctx);
  const tid = auth.tenant.id;
  const id = ctx.params[0];
  const res = db.prepare('DELETE FROM articles WHERE tenant_id=? AND id=?').run(tid, id);
  if (!res.changes) throw hErr(404, '文章不存在', 'ARTICLE_NOT_FOUND');
  return { ok: true };
});

// ---- automations ----------------------------------------------------------
route('PATCH', /^\/api\/automations\/([^/]+)$/, async (ctx) => {
  const auth = requireAuth(ctx);
  const tid = auth.tenant.id;
  const id = ctx.params[0];
  const row = db.prepare('SELECT * FROM automations WHERE tenant_id=? AND id=?').get(tid, id);
  if (!row) throw hErr(404, '自动化不存在', 'AUTOMATION_NOT_FOUND');
  const body = await readJsonBody(ctx.req);
  if (body.active !== undefined) {
    db.prepare('UPDATE automations SET active=? WHERE tenant_id=? AND id=?').run(body.active ? 1 : 0, tid, id);
  }
  return { automation: serializeAutomation(db.prepare('SELECT * FROM automations WHERE tenant_id=? AND id=?').get(tid, id)) };
});

route('POST', /^\/api\/automations$/, async (ctx) => {
  const auth = requireAuth(ctx);
  const tid = auth.tenant.id;
  const body = await readJsonBody(ctx.req);
  const template = AUTOMATION_TEMPLATES.find((t) => t.id === body.templateId);
  if (!template) throw hErr(400, '自动化模板不存在', 'VALIDATION_ERROR');
  const name = cleanText(body.name, 60) || template.name;
  const id = newId('au');
  db.prepare(`INSERT INTO automations (id, tenant_id, name, description, trigger, steps, active, runs, conversion, icon)
    VALUES (?,?,?,?,?,?,?,?,?,?)`).run(id, tid, name, template.description || '', template.trigger || '', JSON.stringify(template.steps || []), 1, 0, 0, template.icon || 'bolt');
  ctx.status = 201;
  return { automation: serializeAutomation(db.prepare('SELECT * FROM automations WHERE tenant_id=? AND id=?').get(tid, id)) };
});

// ---- canned ---------------------------------------------------------------
route('POST', /^\/api\/canned$/, async (ctx) => {
  const auth = requireAuth(ctx);
  const tid = auth.tenant.id;
  const body = await readJsonBody(ctx.req);
  const title = requireText(body.title, '快捷回复标题', 40);
  const text = requireText(body.body, '回复内容', 2000);
  db.prepare('INSERT INTO canned (id, tenant_id, title, shortcut, body, category) VALUES (?,?,?,?,?,?)').run(
    newId('can'), tid, title, cleanText(body.shortcut, 20), text, cleanText(body.category, 20) || '通用',
  );
  ctx.status = 201;
  return { canned: cannedRows(db, tid) };
});

route('DELETE', /^\/api\/canned\/([^/]+)$/, async (ctx) => {
  const auth = requireAuth(ctx);
  const tid = auth.tenant.id;
  const res = db.prepare('DELETE FROM canned WHERE tenant_id=? AND id=?').run(tid, ctx.params[0]);
  if (!res.changes) throw hErr(404, '快捷回复不存在', 'CANNED_NOT_FOUND');
  return { canned: cannedRows(db, tid) };
});

// ---- reset ----------------------------------------------------------------
route('POST', /^\/api\/reset$/, async (ctx) => {
  const auth = requireAuth(ctx);
  const tid = auth.tenant.id;
  resetTenantContent(db, tid);
  emitAdmin(tid, 'reset', {});
  for (const client of sseWidget.values()) {
    if (client.tenantId === tid) sseWrite(client.res, 'reset', {});
  }
  return { ok: true };
});

// ---- settings -------------------------------------------------------------
route('PATCH', /^\/api\/settings\/(workspace|widget|notifications|email|ai|billing)$/, async (ctx) => {
  const auth = requireAuth(ctx);
  const tid = auth.tenant.id;
  const section = ctx.params[0];
  const body = await readJsonBody(ctx.req);
  const tenant = getTenantById(db, tid);

  if (section === 'workspace') {
    const prev = getSection(db, tid, 'workspace');
    const next = { ...prev };
    if (body.name !== undefined) next.name = requireText(body.name, '工作区名称', 40);
    if (body.description !== undefined) next.description = cleanText(body.description, 200);
    if (body.timezone !== undefined) next.timezone = cleanText(body.timezone, 60) || 'Asia/Shanghai';
    if (body.language !== undefined) next.language = cleanText(body.language, 20) || '简体中文';
    if (body.replyTime !== undefined) next.replyTime = cleanText(body.replyTime, 60);
    let newSlug = tenant.slug;
    if (body.slug !== undefined) {
      const s = cleanText(body.slug, 40).toLowerCase();
      if (!isValidSlug(s)) throw hErr(400, '站点标识需为 3–32 位小写字母、数字或连字符', 'INVALID_SLUG');
      const holder = getTenantBySlug(db, s);
      if (holder && holder.id !== tid) throw hErr(409, '该站点标识已被占用，请换一个', 'SLUG_TAKEN');
      newSlug = s;
    }
    next.slug = newSlug; next.name = next.name || tenant.name;
    setSection(db, tid, 'workspace', next);
    db.prepare('UPDATE tenants SET name=?, slug=?, description=? WHERE id=?').run(next.name, newSlug, next.description || '', tid);
    const value = getWorkspaceMerged(db, tid);
    emitAdmin(tid, 'settings.updated', { section, value });
    return { section, value };
  }

  if (section === 'widget') {
    const prev = getSection(db, tid, 'widget');
    const next = { ...prev };
    for (const key of ['color', 'accent']) {
      if (body[key] !== undefined) {
        const v = String(body[key] || '').trim();
        if (!/^#[0-9a-fA-F]{6}$/.test(v)) throw hErr(400, '颜色需为 #RRGGBB 格式', 'VALIDATION_ERROR');
        next[key] = v;
      }
    }
    for (const key of ['greeting', 'introTitle', 'introText', 'autoReply', 'offlineText']) {
      if (body[key] !== undefined) next[key] = cleanText(body[key], 500);
    }
    if (body.quickReplies !== undefined) {
      const list = Array.isArray(body.quickReplies) ? body.quickReplies : [];
      next.quickReplies = list.map((t) => cleanText(t, 40)).filter(Boolean).slice(0, 8);
    }
    if (body.showBranding !== undefined) next.showBranding = Boolean(body.showBranding);
    setSection(db, tid, 'widget', next);
    emitAdmin(tid, 'settings.updated', { section, value: next });
    return { section, value: next };
  }

  if (section === 'notifications') {
    const prev = getSection(db, tid, 'notifications');
    const next = { ...prev };
    if (body.desktop !== undefined) next.desktop = Boolean(body.desktop);
    if (body.emailDigest !== undefined) next.emailDigest = Boolean(body.emailDigest);
    setSection(db, tid, 'notifications', next);
    emitAdmin(tid, 'settings.updated', { section, value: next });
    return { section, value: next };
  }

  if (section === 'email') {
    const prev = getEmailSettingsRaw(db, tid);
    const next = { ...prev };
    if (body.enabled !== undefined) next.enabled = Boolean(body.enabled);
    if (body.host !== undefined) next.host = cleanText(body.host, 200);
    if (body.port !== undefined) {
      const port = Number(body.port);
      if (!Number.isInteger(port) || port < 1 || port > 65535) throw hErr(400, 'SMTP 端口需为 1 ~ 65535 之间的整数', 'VALIDATION_ERROR');
      next.port = port;
    }
    if (body.secure !== undefined) next.secure = Boolean(body.secure);
    if (body.user !== undefined) next.user = cleanText(body.user, 200);
    if (body.fromName !== undefined) next.fromName = cleanText(body.fromName, 80);
    if (body.fromEmail !== undefined) {
      const fe = cleanText(body.fromEmail, 120);
      if (fe && !isValidEmail(fe)) throw hErr(400, '发件人邮箱格式不正确', 'VALIDATION_ERROR');
      next.fromEmail = fe;
    }
    if (body.replyTo !== undefined) {
      const rt = cleanText(body.replyTo, 120);
      if (rt && !isValidEmail(rt)) throw hErr(400, '回复地址格式不正确', 'VALIDATION_ERROR');
      next.replyTo = rt;
    }
    if (body.clearPass) next.passEnc = '';
    else if (typeof body.pass === 'string' && body.pass.trim()) next.passEnc = encryptSecret(body.pass);
    if (!next.inboundToken) next.inboundToken = randomToken(16);
    setSection(db, tid, 'email', next);
    const value = publicEmailSettings(db, tid);
    return { section, value };
  }

  if (section === 'ai') {
    const prev = getSection(db, tid, 'ai');
    const next = { ...prev };
    if (body.enabled !== undefined) next.enabled = Boolean(body.enabled);
    if (body.provider !== undefined) {
      if (!['local', 'openai', 'anthropic'].includes(body.provider)) throw hErr(400, 'AI 服务商不受支持', 'VALIDATION_ERROR');
      next.provider = body.provider;
    }
    if (body.baseUrl !== undefined) next.baseUrl = cleanText(body.baseUrl, 300);
    if (body.model !== undefined) next.model = cleanText(body.model, 120);
    if (body.systemPrompt !== undefined) next.systemPrompt = cleanText(body.systemPrompt, 4000);
    if (body.autoReply !== undefined) next.autoReply = Boolean(body.autoReply);
    if (body.temperature !== undefined) {
      const t = Number(body.temperature);
      if (!Number.isFinite(t) || t < 0 || t > 2) throw hErr(400, 'temperature 需在 0 ~ 2 之间', 'VALIDATION_ERROR');
      next.temperature = t;
    }
    if (body.maxTokens !== undefined) {
      const n = Number(body.maxTokens);
      if (!Number.isInteger(n) || n < 64 || n > 8192) throw hErr(400, 'maxTokens 需为 64 ~ 8192 之间的整数', 'VALIDATION_ERROR');
      next.maxTokens = n;
    }
    if (body.clearApiKey) next.apiKeyEnc = '';
    else if (typeof body.apiKey === 'string' && body.apiKey.trim()) next.apiKeyEnc = encryptSecret(body.apiKey.trim());
    setSection(db, tid, 'ai', next);
    const value = getPublicAiSettings(db, tid);
    emitAdmin(tid, 'settings.updated', { section, value });
    return { section, value };
  }

  // billing: Ypay merchant config. Stripe fields stay intact for the legacy store checkout.
  const prev = getBillingStore(db, tid);
  const next = { ...prev };
  if (body.enabled !== undefined) next.enabled = Boolean(body.enabled);
  next.currency = 'cny';
  next.provider = 'ypay';
  if (body.ypayPid !== undefined) {
    const pid = cleanText(body.ypayPid, 40);
    if (pid && !/^[A-Za-z0-9_-]{1,40}$/.test(pid)) throw hErr(400, 'Ypay 商户号格式不正确', 'VALIDATION_ERROR');
    next.ypayPid = pid;
  }
  if (body.ypayMerchantName !== undefined) next.ypayMerchantName = cleanText(body.ypayMerchantName, 80);
  if (body.ypayGateway !== undefined) {
    try { next.ypayGateway = normalizeGateway(body.ypayGateway || DEFAULT_YPAY_GATEWAY); }
    catch (err) { throw ypayHttpError(err, 'Ypay 网关地址格式不正确'); }
  }
  if (body.clearYpayPrivateKey) next.ypayPrivateKeyEnc = '';
  else if (typeof body.ypayPrivateKey === 'string' && body.ypayPrivateKey.trim()) {
    try { next.ypayPrivateKeyEnc = encryptSecret(validatePrivateKeyPem(body.ypayPrivateKey)); }
    catch (err) { throw ypayHttpError(err, 'Ypay 商户私钥格式无效'); }
  }
  if (body.clearYpayPlatformKey) next.ypayPlatformPublicKey = '';
  else if (typeof body.ypayPlatformPublicKey === 'string' && body.ypayPlatformPublicKey.trim()) {
    try { next.ypayPlatformPublicKey = validatePublicKeyPem(body.ypayPlatformPublicKey); }
    catch (err) { throw ypayHttpError(err, 'Ypay 平台公钥格式无效'); }
  }
  // Keep accepting legacy Stripe secrets so existing storefront integrations keep working.
  if (body.clearSecretKey) next.secretKeyEnc = '';
  else if (typeof body.secretKey === 'string' && body.secretKey.trim()) next.secretKeyEnc = encryptSecret(body.secretKey.trim());
  if (body.clearWebhookSecret) next.webhookSecretEnc = '';
  else if (typeof body.webhookSecret === 'string' && body.webhookSecret.trim()) next.webhookSecretEnc = encryptSecret(body.webhookSecret.trim());
  // Fetch the platform public key on demand. A missing key is auto-filled after saving
  // credentials so non-technical admins never need to copy a PEM by hand.
  let platformKeyWarning = '';
  const wantsRefresh = Boolean(body.refreshPlatformKey);
  if (wantsRefresh || (!next.ypayPlatformPublicKey && next.ypayPid && next.ypayPrivateKeyEnc)) {
    try {
      next.ypayPlatformPublicKey = await fetchPlatformPublicKey(next.ypayGateway || DEFAULT_YPAY_GATEWAY);
    } catch (err) {
      if (wantsRefresh) throw ypayHttpError(err, '获取 Ypay 平台公钥失败，请稍后重试');
      platformKeyWarning = err.message || '获取 Ypay 平台公钥失败，请稍后点击「测试连接」重试';
    }
  }
  setSection(db, tid, 'billing', next);
  const value = publicBillingSettings(db, tid);
  emitAdmin(tid, 'settings.updated', { section, value });
  return platformKeyWarning ? { section, value, platformKeyWarning } : { section, value };
});

function getBillingStore(db, tenantId) {
  return getSection(db, tenantId, 'billing');
}

// ---- integrations ---------------------------------------------------------
route('POST', /^\/api\/integrations\/ai\/test$/, async (ctx) => {
  const auth = requireAuth(ctx);
  const tid = auth.tenant.id;
  const body = await readJsonBody(ctx.req);
  const overrides = {};
  for (const key of ['provider', 'baseUrl', 'model', 'apiKey', 'temperature', 'maxTokens', 'systemPrompt']) {
    if (body[key] !== undefined && body[key] !== '') overrides[key] = body[key];
  }
  try {
    const result = await testAiConnection({ db, tenantId: tid, overrides });
    return { ok: true, ...result };
  } catch (err) {
    if (err.code === 'AI_NOT_CONFIGURED') throw hErr(400, err.message, err.code);
    throw hErr(err.status && err.status < 500 ? err.status : 502, err.message || 'AI 连接测试失败', err.code || 'AI_TEST_FAILED');
  }
});

route('POST', /^\/api\/integrations\/email\/test$/, async (ctx) => {
  const auth = requireAuth(ctx);
  const tid = auth.tenant.id;
  const body = await readJsonBody(ctx.req);
  const config = getEmailConfig(db, tid);
  if (!isEmailConfigured(config)) throw hErr(400, '尚未配置 SMTP 发信服务（需填写服务器、发件人邮箱并启用）', 'SMTP_NOT_CONFIGURED');
  const to = cleanText(body.to, 120) || auth.user.email;
  if (!isValidEmail(to)) throw hErr(400, '收件人邮箱格式不正确', 'VALIDATION_ERROR');
  const tenant = getTenantById(db, tid);
  const mail = buildTestEmail({ tenantName: tenant?.name || 'Moss Desk' });
  try {
    const info = await sendSmtp(config, { to, ...mail });
    return { ok: true, sentTo: to, messageId: info?.messageId || null };
  } catch (err) {
    throw hErr(err.status && err.status < 500 ? err.status : 502, err.message || '测试邮件发送失败', err.code || 'SMTP_FAILED');
  }
});

route('POST', /^\/api\/integrations\/stripe\/test$/, async (ctx) => {
  const auth = requireAuth(ctx);
  const tid = auth.tenant.id;
  const config = getStripeConfig(db, tid);
  if (!config.secretKey) throw hErr(400, '尚未配置 Stripe Secret Key', 'STRIPE_NOT_CONFIGURED');
  try {
    const result = await testStripeKey(config.secretKey);
    return { ok: true, ...result, mode: config.sandbox ? 'sandbox' : 'stripe' };
  } catch (err) {
    throw hErr(err.status && err.status < 500 ? err.status : 502, err.message || 'Stripe 连接测试失败', err.code || 'STRIPE_TEST_FAILED');
  }
});

route('POST', /^\/api\/integrations\/ypay\/test$/, async (ctx) => {
  const auth = requireAuth(ctx);
  const tid = auth.tenant.id;
  const config = getYpayConfig(db, tid);
  if (!config.pid) throw hErr(400, '请先填写 Ypay 商户号', 'YPAY_NOT_CONFIGURED');
  if (!config.privateKey) throw hErr(400, '请先填写 Ypay 商户私钥', 'YPAY_NOT_CONFIGURED');
  try {
    const result = await testYpayConnection(config);
    if (result.fetchedPlatformKey || result.platformPublicKey !== config.platformPublicKey) {
      const raw = getSection(db, tid, 'billing');
      setSection(db, tid, 'billing', { ...raw, ypayPlatformPublicKey: result.platformPublicKey, provider: 'ypay' });
      emitAdmin(tid, 'settings.updated', { section: 'billing', value: publicBillingSettings(db, tid) });
    }
    return {
      ok: true,
      pid: result.pid,
      gateway: result.gateway,
      fetchedPlatformKey: result.fetchedPlatformKey,
      platformKeyFingerprint: result.platformKeyFingerprint,
      probeMessage: result.probeMessage,
    };
  } catch (err) {
    throw ypayHttpError(err, 'Ypay 连接测试失败');
  }
});

// ---- team & invitations ---------------------------------------------------
route('GET', /^\/api\/team$/, async (ctx) => {
  const auth = requireAuth(ctx);
  return { team: teamRows(db, auth.tenant.id) };
});

route('POST', /^\/api\/team$/, async (ctx) => {
  const auth = requireAuth(ctx);
  const tid = auth.tenant.id;
  const body = await readJsonBody(ctx.req);
  const name = requireText(body.name, '成员姓名', 40);
  const email = normalizeEmail(body.email);
  if (!isValidEmail(email)) throw hErr(400, '邮箱格式不正确', 'INVALID_EMAIL');
  const role = ROLES.includes(body.role) ? body.role : '客服';
  if (db.prepare("SELECT 1 FROM tenant_members WHERE tenant_id=? AND lower(email)=lower(?) AND status!='removed'").get(tid, email)) {
    throw hErr(409, '该邮箱已在团队中', 'TEAM_MEMBER_EXISTS');
  }
  const tenant = getTenantById(db, tid);
  const existingUser = findUserByEmail(db, email);
  const id = newId('tm');
  const now = nowIso();
  db.prepare(`INSERT INTO tenant_members (id, tenant_id, user_id, name, email, role, color, online, status, created_at)
    VALUES (?,?,?,?,?,?,?,?,?,?)`).run(id, tid, existingUser?.id || null, name, email, role, pickAccent(), 0, 'invited', now);
  const invite = createInvite(db, { tenantId: tid, email, name, role, invitedBy: auth.member.id, userId: existingUser?.id || null });
  const inviteUrl = `${publicOrigin(ctx.req)}/invite/${invite.token}`;
  let emailResult = { status: 'queued', error: null };
  try {
    const mail = buildInviteEmail({ inviteUrl, tenantName: tenant?.name || 'Moss Desk', inviterName: auth.member.name || auth.user.name, role });
    emailResult = await sendTenantEmail(db, tid, { to: email, ...mail, kind: 'invite', refId: invite.token });
  } catch (err) {
    emailResult = { status: 'failed', error: err.message };
  }
  const team = teamRows(db, tid);
  ctx.status = 201;
  return { team, member: team.find((m) => m.id === id), inviteUrl, email: emailResult };
});

route('PATCH', /^\/api\/team\/([^/]+)$/, async (ctx) => {
  const auth = requireAuth(ctx);
  const tid = auth.tenant.id;
  const id = ctx.params[0];
  const row = db.prepare('SELECT * FROM tenant_members WHERE tenant_id=? AND id=?').get(tid, id);
  if (!row) throw hErr(404, '团队成员不存在', 'TEAM_MEMBER_NOT_FOUND');
  const body = await readJsonBody(ctx.req);
  if (body.role !== undefined) {
    if (!ROLES.includes(body.role)) throw hErr(400, '无效的成员角色', 'VALIDATION_ERROR');
    db.prepare('UPDATE tenant_members SET role=? WHERE tenant_id=? AND id=?').run(body.role, tid, id);
  }
  if (body.online !== undefined) {
    db.prepare('UPDATE tenant_members SET online=? WHERE tenant_id=? AND id=?').run(body.online ? 1 : 0, tid, id);
  }
  const team = teamRows(db, tid);
  return { team, member: team.find((m) => m.id === id) };
});

route('POST', /^\/api\/team\/([^/]+)\/resend$/, async (ctx) => {
  const auth = requireAuth(ctx);
  const tid = auth.tenant.id;
  const id = ctx.params[0];
  const row = db.prepare('SELECT * FROM tenant_members WHERE tenant_id=? AND id=?').get(tid, id);
  if (!row) throw hErr(404, '团队成员不存在', 'TEAM_MEMBER_NOT_FOUND');
  if (row.status !== 'invited') throw hErr(400, '该成员已接受邀请，无需重新发送', 'NOT_INVITED');
  const tenant = getTenantById(db, tid);
  db.prepare("UPDATE auth_tokens SET used_at=? WHERE kind='invite' AND tenant_id=? AND lower(email)=lower(?) AND used_at IS NULL").run(nowIso(), tid, row.email);
  const invite = createInvite(db, { tenantId: tid, email: row.email, name: row.name, role: row.role, invitedBy: auth.member.id, userId: row.user_id || null });
  const inviteUrl = `${publicOrigin(ctx.req)}/invite/${invite.token}`;
  let emailResult = { status: 'queued', error: null };
  try {
    const mail = buildInviteEmail({ inviteUrl, tenantName: tenant?.name || 'Moss Desk', inviterName: auth.member.name || auth.user.name, role: row.role });
    emailResult = await sendTenantEmail(db, tid, { to: row.email, ...mail, kind: 'invite', refId: invite.token });
  } catch (err) {
    emailResult = { status: 'failed', error: err.message };
  }
  const team = teamRows(db, tid);
  return { team, member: team.find((m) => m.id === id), inviteUrl, email: emailResult };
});

route('DELETE', /^\/api\/team\/([^/]+)$/, async (ctx) => {
  const auth = requireAuth(ctx);
  const tid = auth.tenant.id;
  const id = ctx.params[0];
  if (id === auth.member.id) throw hErr(400, '不能移除当前登录的自己', 'CANNOT_REMOVE_SELF');
  const row = db.prepare('SELECT * FROM tenant_members WHERE tenant_id=? AND id=?').get(tid, id);
  if (!row) throw hErr(404, '团队成员不存在', 'TEAM_MEMBER_NOT_FOUND');
  db.prepare("UPDATE conversations SET assignee=NULL WHERE tenant_id=? AND assignee=?").run(tid, id);
  db.prepare('DELETE FROM tenant_members WHERE tenant_id=? AND id=?').run(tid, id);
  return { team: teamRows(db, tid) };
});

route('GET', /^\/api\/email\/outbox$/, async (ctx) => {
  const auth = requireAuth(ctx);
  const tid = auth.tenant.id;
  const limit = Math.min(50, Math.max(1, Number(ctx.query.get('limit')) || 20));
  const rows = db.prepare('SELECT * FROM email_outbox WHERE tenant_id=? ORDER BY rowid DESC LIMIT ?').all(tid, limit);
  return {
    configured: isEmailConfigured(getEmailConfig(db, tid)),
    items: rows.map((r) => ({
      id: r.id, to: r.to_email, subject: r.subject, status: r.status, error: r.error || '',
      kind: r.kind || 'general', created_at: r.created_at, sent_at: r.sent_at || null,
    })),
  };
});

// ---- uploads --------------------------------------------------------------
route('POST', /^\/api\/uploads$/, async (ctx) => {
  const auth = requireAuth(ctx);
  const tid = auth.tenant.id;
  const form = await parseMultipart(ctx.req, { maxBytes: MAX_UPLOAD_BYTES, maxFiles: 1 });
  const file = form.files.find((f) => f.field === 'file') || form.files[0];
  if (!file) throw hErr(400, '请选择要上传的文件', 'NO_FILE');
  const saved = saveUpload(db, {
    tenantId: tid, buffer: file.buffer, filename: file.filename, mime: file.contentType,
    uploadedBy: auth.member.id,
  });
  ctx.status = 201;
  return { attachment: { id: saved.id, name: saved.name, mime: saved.mime, size: saved.size, url: saved.url, kind: saved.kind } };
});

route('GET', /^\/api\/files\/([^/]+)$/, async (ctx) => {
  const id = ctx.params[0];
  const token = ctx.query.get('token') || '';
  const file = readUpload(db, id, token);
  const encoded = encodeURIComponent(file.name || 'file');
  ctx.res.writeHead(200, {
    'Content-Type': file.mime || 'application/octet-stream',
    'Content-Length': file.buffer.length,
    'Content-Disposition': `inline; filename*=UTF-8''${encoded}`,
    'Cache-Control': 'private, max-age=3600',
    'X-Content-Type-Options': 'nosniff',
  });
  ctx.res.end(ctx.req.method === 'HEAD' ? undefined : file.buffer);
  ctx.handled = true;
  return undefined;
});

// ---- inbound email --------------------------------------------------------
route('POST', /^\/api\/email\/inbound\/([^/]+)$/, async (ctx) => {
  const inboundToken = ctx.params[0];
  let tenantId = null;
  const rows = db.prepare("SELECT tenant_id, value FROM settings WHERE key='email'").all();
  for (const row of rows) {
    const parsed = parseJson(row.value, {}) || {};
    if (parsed.inboundToken && parsed.inboundToken === inboundToken) { tenantId = row.tenant_id; break; }
  }
  if (!tenantId) throw hErr(404, '入站地址无效', 'INBOUND_NOT_FOUND');
  const raw = await readRawBody(ctx.req, 1024 * 1024);
  const contentType = String(ctx.req.headers['content-type'] || '').toLowerCase();
  let data = {};
  if (contentType.includes('application/json')) {
    try { data = JSON.parse(raw.toString('utf8') || '{}'); } catch { throw hErr(400, '请求格式不正确', 'BAD_JSON'); }
  } else {
    data = Object.fromEntries(new URLSearchParams(raw.toString('utf8')));
  }
  const fromRaw = cleanText(data.from || data.sender || data.email || '', 200);
  const emailMatch = fromRaw.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i);
  const fromEmail = normalizeEmail(emailMatch ? emailMatch[0] : fromRaw);
  if (!isValidEmail(fromEmail)) throw hErr(400, '缺少有效的发件人邮箱', 'VALIDATION_ERROR');
  const fromName = cleanText(data.name || data.fromName || (emailMatch ? fromRaw.replace(/<.*?>/g, '').replace(/"/g, '').trim() : ''), 60) || fromEmail.split('@')[0];
  const subject = cleanText(data.subject, 120) || '邮件咨询';
  let text = cleanText(data.text || data.body || data['body-plain'] || '', 6000);
  if (!text && (data.html || data['body-html'])) {
    text = cleanText(String(data.html || data['body-html']).replace(/<style[\s\S]*?<\/style>/gi, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' '), 6000);
  }
  if (!text) text = '（客户发送了一封空邮件）';
  const now = nowIso();
  let contact = db.prepare('SELECT * FROM contacts WHERE tenant_id=? AND lower(email)=lower(?)').get(tenantId, fromEmail);
  if (!contact) {
    const cid = newId('ct');
    db.prepare(`INSERT INTO contacts (id, tenant_id, name, email, tags, channels, created_at, last_seen_at, note)
      VALUES (?,?,?,?,?,?,?,?,?)`).run(cid, tenantId, fromName, fromEmail, '[]', JSON.stringify(['邮件']), now, now, '');
    contact = db.prepare('SELECT * FROM contacts WHERE id=?').get(cid);
  } else {
    db.prepare('UPDATE contacts SET last_seen_at=? WHERE id=?').run(now, contact.id);
  }
  let convo = db.prepare("SELECT * FROM conversations WHERE tenant_id=? AND contact_id=? AND channel='邮件' AND status!='resolved' ORDER BY last_message_at DESC LIMIT 1").get(tenantId, contact.id);
  if (!convo) {
    const cvid = newId('cv');
    db.prepare(`INSERT INTO conversations (id, tenant_id, contact_id, subject, channel, status, priority, assignee, starred, tags, source_page, created_at, updated_at, last_message_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(cvid, tenantId, contact.id, subject, '邮件', 'open', 'normal', null, 0, '[]', '邮件收件', now, now, now);
    convo = db.prepare('SELECT * FROM conversations WHERE id=?').get(cvid);
  }
  const message = insertMessageRow({ tenantId, conversationId: convo.id, authorType: 'visitor', authorName: contact.name, body: text, read: false, meta: { email: { inbound: true, subject } }, createdAt: now });
  touchConversation(convo.id, tenantId, { updated_at: now, last_message_at: now, status: 'open', resolved_at: null });
  const conversation = getConversationPayload(tenantId, convo.id);
  emitAdmin(tenantId, 'message', { conversationId: convo.id, message: mapMessage(message), conversation });
  return { ok: true, conversationId: convo.id, messageId: message.id };
});

// ---- websites (multi-site) ------------------------------------------------
route('GET', /^\/api\/websites$/, async (ctx) => {
  const auth = requireAuth(ctx);
  return { items: websiteListFor(auth.tenant, publicOrigin(ctx.req)) };
});

route('POST', /^\/api\/websites$/, async (ctx) => {
  const auth = requireAuth(ctx);
  const tid = auth.tenant.id;
  const body = await readJsonBody(ctx.req);
  const name = requireText(body.name, '网站名称', 60);
  if (String(body.name ?? '').trim().length > 60) throw hErr(400, '网站名称最多 60 个字符', 'VALIDATION_ERROR');
  const domain = normalizeDomainList(body.domain).join(', ');
  if (String(body.description ?? '').trim().length > 200) throw hErr(400, '网站描述最多 200 个字符', 'VALIDATION_ERROR');
  const description = cleanText(body.description, 200);
  let key = cleanText(body.key, 32).toLowerCase();
  if (key) {
    if (!WEBSITE_KEY_RE.test(key)) throw hErr(400, '网站标识需为 2–32 位小写字母、数字或连字符，且以字母或数字开头', 'INVALID_SITE_KEY');
    if (websiteKeyTaken(key, tid)) throw hErr(409, '网站标识已被占用', 'KEY_TAKEN');
  } else {
    key = uniqueWebsiteKey(websiteKeyFromName(name), tid);
  }
  let widget;
  try { widget = cleanWebsiteWidget(body.widget || {}); } catch (err) {
    throw hErr(400, err.message || '组件配置格式不正确', err.code || 'INVALID_WIDGET');
  }
  const id = newId('ws');
  const now = nowIso();
  db.prepare(`INSERT INTO websites (id, tenant_id, name, key, domain, description, widget, created_at, updated_at)
    VALUES (?,?,?,?,?,?,?,?,?)`).run(id, tid, name, key, domain, description, JSON.stringify(widget), now, now);
  emitAdmin(tid, 'websites.updated', { tenantId: tid });
  ctx.status = 201;
  return { website: serializeWebsite(getWebsiteById(db, tid, id), auth.tenant, publicOrigin(ctx.req)) };
});

route('PATCH', /^\/api\/websites\/([^/]+)$/, async (ctx) => {
  const auth = requireAuth(ctx);
  const tid = auth.tenant.id;
  const row = getWebsiteById(db, tid, ctx.params[0]);
  if (!row) throw hErr(404, '网站不存在', 'SITE_NOT_FOUND');
  const body = await readJsonBody(ctx.req);
  let nextKey = row.key;
  if (body.key !== undefined) {
    nextKey = cleanText(body.key, 32).toLowerCase();
    if (!nextKey) throw hErr(400, '网站标识不能为空', 'INVALID_SITE_KEY');
    if (nextKey !== row.key) {
      if (!WEBSITE_KEY_RE.test(nextKey)) throw hErr(400, '网站标识需为 2–32 位小写字母、数字或连字符，且以字母或数字开头', 'INVALID_SITE_KEY');
      if (websiteKeyTaken(nextKey, tid, row.id)) throw hErr(409, '网站标识已被占用', 'KEY_TAKEN');
    }
  }
  const name = body.name !== undefined ? requireText(body.name, '网站名称', 60) : row.name;
  if (body.name !== undefined && String(body.name ?? '').trim().length > 60) throw hErr(400, '网站名称最多 60 个字符', 'VALIDATION_ERROR');
  const domain = body.domain !== undefined ? normalizeDomainList(body.domain).join(', ') : (row.domain || '');
  if (body.description !== undefined && String(body.description ?? '').trim().length > 200) throw hErr(400, '网站描述最多 200 个字符', 'VALIDATION_ERROR');
  const description = body.description !== undefined ? cleanText(body.description, 200) : (row.description || '');
  let widget = parseJson(row.widget, {}) || {};
  if (body.widget !== undefined) {
    try { widget = applyWebsiteWidgetPatch(widget, body.widget); } catch (err) {
      throw hErr(400, err.message || '组件配置格式不正确', err.code || 'INVALID_WIDGET');
    }
  }
  db.prepare('UPDATE websites SET name=?, key=?, domain=?, description=?, widget=?, updated_at=? WHERE id=? AND tenant_id=?')
    .run(name, nextKey, domain, description, JSON.stringify(widget), nowIso(), row.id, tid);
  emitAdmin(tid, 'websites.updated', { tenantId: tid });
  return { website: serializeWebsite(getWebsiteById(db, tid, row.id), auth.tenant, publicOrigin(ctx.req)) };
});

route('DELETE', /^\/api\/websites\/([^/]+)$/, async (ctx) => {
  const auth = requireAuth(ctx);
  const tid = auth.tenant.id;
  const row = getWebsiteById(db, tid, ctx.params[0]);
  if (!row) throw hErr(404, '网站不存在', 'SITE_NOT_FOUND');
  const total = db.prepare('SELECT COUNT(*) AS n FROM websites WHERE tenant_id=?').get(tid)?.n || 0;
  if (total <= 1) throw hErr(400, '至少需要保留一个网站', 'LAST_SITE_LOCKED');
  if (row.key === auth.tenant.slug) throw hErr(400, '默认网站不可删除，请保留它用于主站和默认嵌入', 'DEFAULT_SITE_LOCKED');
  const count = db.prepare('SELECT COUNT(*) AS n FROM conversations WHERE tenant_id=? AND site_id=?').get(tid, row.id)?.n || 0;
  if (count > 0) throw hErr(409, '该网站下已有会话记录，无法删除；可先将其保留或改作他用', 'SITE_IN_USE');
  const productCount = db.prepare('SELECT COUNT(*) AS n FROM products WHERE tenant_id=? AND site_id=?').get(tid, row.id)?.n || 0;
  if (productCount > 0) {
    throw hErr(409, `该网站下还有 ${productCount} 个商品，请先在「设置 → 商品与价格」删除商品或改绑到其他网站`, 'SITE_HAS_PRODUCTS');
  }
  db.prepare('DELETE FROM websites WHERE id=? AND tenant_id=?').run(row.id, tid);
  db.prepare('UPDATE contacts SET site_id=NULL WHERE tenant_id=? AND site_id=?').run(tid, row.id);
  emitAdmin(tid, 'websites.updated', { tenantId: tid });
  return { ok: true };
});

// ---- public site & widget -------------------------------------------------
route('GET', /^\/api\/public\/site\/([^/]+)$/, async (ctx) => {
  return publicSitePayload(ctx, ctx.params[0]);
});

route('GET', /^\/api\/public\/widget\/([^/]+)\/config$/, async (ctx) => {
  return widgetConfigResponse(ctx, ctx.params[0]);
});

route('GET', /^\/api\/public\/widget\/([^/]+)\/session$/, async (ctx) => {
  return widgetSessionResponse(ctx, ctx.params[0]);
});

route('POST', /^\/api\/public\/widget\/([^/]+)\/messages$/, async (ctx) => {
  return widgetMessagesResponse(ctx, ctx.params[0]);
});

route('POST', /^\/api\/public\/widget\/([^/]+)\/typing$/, async (ctx) => {
  return widgetTypingResponse(ctx, ctx.params[0]);
});

route('POST', /^\/api\/public\/widget\/([^/]+)\/uploads$/, async (ctx) => {
  return widgetUploadResponse(ctx, ctx.params[0]);
});

// ---- legacy widget API (single-tenant era, kept for old embeds/script tags) ----
// The site key resolves exactly like a public site key: websites.key first, then tenants.slug.
route('GET', /^\/api\/widget\/config$/, async (ctx) => widgetConfigResponse(ctx, legacyWidgetSiteKey(ctx)));
route('GET', /^\/api\/widget\/([^/]+)\/config$/, async (ctx) => widgetConfigResponse(ctx, ctx.params[0]));
route('GET', /^\/api\/widget\/session$/, async (ctx) => widgetSessionResponse(ctx, legacyWidgetSiteKey(ctx)));
route('POST', /^\/api\/widget\/messages$/, async (ctx) => {
  const body = await readJsonBody(ctx.req);
  return widgetMessagesResponse(ctx, legacyWidgetSiteKey(ctx, body));
});
route('POST', /^\/api\/widget\/typing$/, async (ctx) => {
  const body = await readJsonBody(ctx.req);
  return widgetTypingResponse(ctx, legacyWidgetSiteKey(ctx, body));
});
route('POST', /^\/api\/widget\/uploads$/, async (ctx) => widgetUploadResponse(ctx, legacyWidgetSiteKey(ctx)));

// ---- public checkout & orders ---------------------------------------------
function sendPlainText(res, status, text) {
  if (res.writableEnded) return;
  const body = String(text ?? '');
  res.writeHead(status, {
    'Content-Type': 'text/plain; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(body),
  });
  res.end(body);
}

/**
 * Ypay async notification. Ypay expects the literal text `success` (anything else is
 * retried) and signs GET query parameters; we verify the signature, merchant id and
 * amount before marking the local order paid. Idempotent: repeated notices just ack.
 */
async function handleYpayWebhook(ctx) {
  const res = ctx.res;
  ctx.handled = true;
  const ack = (text = 'success', status = 200) => { try { sendPlainText(res, status, text); } catch { /* closed */ } };
  try {
    const params = {};
    for (const [k, v] of ctx.query.entries()) params[k] = v;
    if (ctx.req.method === 'POST') {
      const raw = await readRawBody(ctx.req, 64 * 1024);
      for (const [k, v] of new URLSearchParams(raw.toString('utf8')).entries()) params[k] = v;
    }
    const pid = cleanText(params.pid, 40);
    if (!pid) { ack('fail', 400); return; }
    const candidates = [];
    for (const row of db.prepare("SELECT tenant_id, value FROM settings WHERE key='billing'").all()) {
      let raw;
      try { raw = parseJson(row.value, {}) || {}; } catch { continue; }
      if (cleanText(raw.ypayPid, 40) !== pid) continue;
      const config = getYpayConfig(db, row.tenant_id);
      if (config.platformPublicKey) candidates.push({ tenantId: row.tenant_id, config });
    }
    if (!candidates.length) {
      console.warn(`[ypay] callback ignored: no configured workspace for pid=${pid}`);
      ack('fail', 404);
      return;
    }
    let verified = null;
    let tenantId = null;
    let lastErr = null;
    for (const candidate of candidates) {
      try {
        verified = verifyYpayCallback(params, candidate.config);
        tenantId = candidate.tenantId;
        break;
      } catch (err) { lastErr = err; }
    }
    if (!verified) {
      console.warn(`[ypay] callback rejected: ${lastErr?.message || 'signature verification failed'}`);
      ack('fail', 400);
      return;
    }
    const row = db.prepare('SELECT * FROM orders WHERE order_no=?').get(verified.outTradeNo);
    if (!row || row.tenant_id !== tenantId || row.provider !== 'ypay') {
      console.warn(`[ypay] callback ignored: order not found/mismatch out_trade_no=${verified.outTradeNo}`);
      ack('fail', 404);
      return;
    }
    if (row.status === 'paid') { ack('success'); return; }
    if (verified.tradeStatus !== 'TRADE_SUCCESS') { ack('success'); return; }
    if (verified.amountCents === null || verified.amountCents !== Number(row.amount_cents)) {
      console.warn(`[ypay] callback amount mismatch order=${row.order_no} expected=${row.amount_cents} got=${verified.money}`);
      ack('fail', 409);
      return;
    }
    await markOrderPaid(db, row, ctx.req, {
      via: 'ypay-notify', ypayTradeNo: verified.tradeNo, ypayPid: verified.pid,
    });
    ack('success');
  } catch (err) {
    console.error('[ypay] webhook error:', err?.message || err);
    ack('fail', 500);
  }
}

route('POST', /^\/api\/public\/checkout$/, async (ctx) => {
  const body = await readJsonBody(ctx.req);
  const site = resolvePublicSite(cleanText(body.slug, 60).toLowerCase());
  if (!site) throw hErr(404, '站点不存在', 'SITE_NOT_FOUND');
  const { tenant, website } = site;
  const kind = body.kind === 'subscription' ? 'subscription' : body.kind === 'store' ? 'store' : '';
  if (!kind) throw hErr(400, '订单类型不正确', 'VALIDATION_ERROR');
  const customer = body.customer && typeof body.customer === 'object' ? body.customer : {};
  const email = normalizeEmail(customer.email);
  if (!isValidEmail(email)) throw hErr(400, '请填写正确的邮箱地址', 'INVALID_EMAIL');
  const name = cleanText(customer.name, 60) || '客户';
  let priced;
  try {
    priced = kind === 'subscription' ? priceOrder('subscription', body.plan) : priceOrder('store', body.items);
  } catch (err) {
    throw hErr(400, err.message || '订单金额计算失败', 'INVALID_ORDER');
  }
  const orderNo = newOrderNo();
  const id = newId('ord');
  const now = nowIso();
  const cleanCustomer = {
    email, name,
    phone: cleanText(customer.phone, 40), address: cleanText(customer.address, 200),
  };
  const billing = getStripeConfig(db, tenant.id);
  const provider = billing.sandbox ? 'sandbox' : 'stripe';
  const stripeIdempotency = orderNo;
  db.prepare(`INSERT INTO orders (id, tenant_id, site_key, order_no, kind, plan, items, amount_cents, currency, status, provider, customer, note, created_at, updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
    id, tenant.id, website.key, orderNo, kind, priced.plan || null, JSON.stringify(priced.items), priced.amountCents, priced.currency || 'cny',
    'pending', provider, JSON.stringify(cleanCustomer), cleanText(body.note, 300), now, now,
  );
  let checkoutUrl = `/pay/${orderNo}`;
  let stripeSessionId = null;
  if (provider === 'stripe') {
    try {
      const session = await createStripeCheckout({
        secretKey: billing.secretKey,
        order: {
          orderNo, kind, items: priced.items, plan: priced.plan, tenantId: tenant.id, currency: 'cny',
          customer: cleanCustomer,
        },
        successUrl: `${publicOrigin(ctx.req)}/pay/${orderNo}?session_id={CHECKOUT_SESSION_ID}`,
        cancelUrl: `${publicOrigin(ctx.req)}/site/${encodeURIComponent(website.key)}?checkout=cancelled`,
        customerEmail: email,
        idempotencyKey: `moss-${stripeIdempotency}`,
      });
      checkoutUrl = session.url;
      stripeSessionId = session.id;
      db.prepare('UPDATE orders SET checkout_url=?, stripe_session_id=?, updated_at=? WHERE id=?').run(checkoutUrl, stripeSessionId, nowIso(), id);
    } catch (err) {
      db.prepare('DELETE FROM orders WHERE id=?').run(id);
      throw hErr(err.status && err.status < 500 ? err.status : 502, err.message || '支付链接创建失败，请稍后再试', err.code || 'STRIPE_CHECKOUT_FAILED');
    }
  } else {
    db.prepare('UPDATE orders SET checkout_url=? WHERE id=?').run(checkoutUrl, id);
  }
  const row = db.prepare('SELECT * FROM orders WHERE id=?').get(id);
  ctx.status = 201;
  const order = buildPublicOrder(db, row, ctx.req, tenant);
  return { orderNo, order, provider: row.provider, checkoutUrl, sandbox: provider === 'sandbox' };
});

route('GET', /^\/api\/public\/orders\/([^/]+)$/, async (ctx) => {
  const orderNo = cleanText(ctx.params[0], 80);
  const row = db.prepare('SELECT * FROM orders WHERE order_no=?').get(orderNo);
  if (!row) throw hErr(404, '没有找到这笔订单', 'ORDER_NOT_FOUND');
  return { order: buildPublicOrder(db, row, ctx.req) };
});

route('POST', /^\/api\/public\/orders\/([^/]+)\/pay-sandbox$/, async (ctx) => {
  const orderNo = cleanText(ctx.params[0], 80);
  const row = db.prepare('SELECT * FROM orders WHERE order_no=?').get(orderNo);
  if (!row) throw hErr(404, '没有找到这笔订单', 'ORDER_NOT_FOUND');
  if (row.provider !== 'sandbox') throw hErr(400, '该订单需通过 Stripe 完成支付', 'STRIPE_REQUIRED');
  if (row.status === 'paid') return { order: buildPublicOrder(db, row, ctx.req) };
  if (row.status !== 'pending') throw hErr(409, '当前订单状态不可支付', 'ORDER_NOT_PAYABLE');
  const updated = await markOrderPaid(db, row, ctx.req, { via: 'sandbox' });
  return { order: buildPublicOrder(db, updated, ctx.req) };
});

route('POST', /^\/api\/public\/orders\/([^/]+)\/sync$/, async (ctx) => {
  const orderNo = cleanText(ctx.params[0], 80);
  const body = await readJsonBody(ctx.req);
  const row = db.prepare('SELECT * FROM orders WHERE order_no=?').get(orderNo);
  if (!row) throw hErr(404, '没有找到这笔订单', 'ORDER_NOT_FOUND');
  if (row.status === 'paid') return { order: buildPublicOrder(db, row, ctx.req) };
  if (row.provider === 'sandbox') return { order: buildPublicOrder(db, row, ctx.req), paid: false };
  if (row.provider === 'ypay') {
    const config = getYpayConfig(db, row.tenant_id);
    if (!isYpayConfigured(config)) throw hErr(400, '尚未完成 Ypay 收款配置', 'YPAY_NOT_CONFIGURED');
    let result;
    try {
      result = await queryYpayPayment(config, { outTradeNo: row.order_no });
    } catch (err) {
      throw ypayHttpError(err, '查询 Ypay 支付状态失败，请稍后重试');
    }
    if (result.outTradeNo && result.outTradeNo !== row.order_no) {
      throw hErr(409, 'Ypay 订单与本地订单不匹配', 'ORDER_MISMATCH');
    }
    if (result.status !== 1) return { order: buildPublicOrder(db, row, ctx.req), paid: false };
    if (result.amountCents === null || result.amountCents !== Number(row.amount_cents)) {
      throw hErr(409, '支付金额与订单金额不一致', 'AMOUNT_MISMATCH');
    }
    const updated = await markOrderPaid(db, row, ctx.req, {
      via: 'ypay-sync', ypayTradeNo: result.tradeNo, ypayPid: config.pid,
    });
    return { order: buildPublicOrder(db, updated, ctx.req), paid: true };
  }
  const billing = getStripeConfig(db, row.tenant_id);
  if (!billing.secretKey) throw hErr(400, '尚未配置 Stripe Secret Key', 'STRIPE_NOT_CONFIGURED');
  const sessionId = cleanText(body.sessionId || body.session_id, 200) || row.stripe_session_id || '';
  if (!sessionId) throw hErr(400, '缺少 Stripe 支付会话信息', 'VALIDATION_ERROR');
  let session;
  try {
    session = await retrieveStripeSession({ secretKey: billing.secretKey, sessionId });
  } catch (err) {
    throw hErr(err.status && err.status < 500 ? err.status : 502, err.message || '查询支付状态失败', err.code || 'STRIPE_SYNC_FAILED');
  }
  if (!isStripePaidStatus(session)) return { order: buildPublicOrder(db, row, ctx.req), paid: false };
  if (session.metadata?.orderNo && session.metadata.orderNo !== row.order_no) {
    throw hErr(409, '支付会话与订单不匹配', 'ORDER_MISMATCH');
  }
  if (Number.isFinite(Number(session.amount_total)) && Number(session.amount_total) !== Number(row.amount_cents)) {
    throw hErr(409, '支付金额与订单金额不一致', 'AMOUNT_MISMATCH');
  }
  const updated = await markOrderPaid(db, row, ctx.req, { via: 'stripe-sync' });
  return { order: buildPublicOrder(db, updated, ctx.req), paid: true };
});

route('GET', /^\/api\/webhooks\/ypay$/, handleYpayWebhook);
route('POST', /^\/api\/webhooks\/ypay$/, handleYpayWebhook);

route('POST', /^\/api\/webhooks\/stripe$/, async (ctx) => {
  const raw = await readRawBody(ctx.req, 1024 * 1024);
  const header = ctx.req.headers['stripe-signature'] || '';
  let tenantId = null;
  let webhookSecret = process.env.STRIPE_WEBHOOK_SECRET || '';
  // Webhook secret is per-workspace; find the workspace whose secret verifies this signature.
  const candidates = db.prepare("SELECT tenant_id, value FROM settings WHERE key='billing'").all();
  let event = null;
  const secrets = [];
  for (const c of candidates) {
    try {
      const parsed = parseJson(c.value, {}) || {};
      if (parsed.webhookSecretEnc && !process.env.STRIPE_WEBHOOK_SECRET) {
        const dec = decryptSecret(parsed.webhookSecretEnc);
        if (dec) secrets.push({ tenantId: c.tenant_id, secret: dec });
      }
    } catch { /* skip malformed secret */ }
  }
  if (process.env.STRIPE_WEBHOOK_SECRET) secrets.push({ tenantId: null, secret: process.env.STRIPE_WEBHOOK_SECRET });
  if (!secrets.length) throw hErr(400, '尚未配置 Stripe Webhook Secret', 'STRIPE_WEBHOOK_NOT_CONFIGURED');
  if (!header) throw hErr(400, '缺少 Stripe 签名', 'STRIPE_SIGNATURE_MISSING');
  let lastErr = null;
  for (const candidate of secrets) {
    try {
      event = verifyStripeWebhook({ payload: raw, signatureHeader: header, webhookSecret: candidate.secret });
      tenantId = candidate.tenantId;
      webhookSecret = candidate.secret;
      break;
    } catch (err) { lastErr = err; }
  }
  if (!event) throw hErr(400, lastErr?.message || 'Webhook 签名验证失败', 'STRIPE_SIGNATURE_INVALID');
  const type = event.type;
  const object = event.data?.object || {};
  let orderNo = '';
  if (type === 'checkout.session.completed') {
    if (!isStripePaidStatus(object)) return { received: true, ignored: true };
    orderNo = object.metadata?.orderNo || object.client_reference_id || '';
  } else if (type === 'payment_intent.succeeded') {
    orderNo = object.metadata?.orderNo || '';
  } else {
    return { received: true, ignored: true };
  }
  if (!orderNo) return { received: true, ignored: true };
  const row = db.prepare('SELECT * FROM orders WHERE order_no=?').get(String(orderNo));
  if (!row) return { received: true, ignored: true };
  if (tenantId && row.tenant_id !== tenantId) {
    // The signing secret belongs to another workspace; never cross-update.
    return { received: true, ignored: true };
  }
  if (type === 'checkout.session.completed' && Number.isFinite(Number(object.amount_total)) && Number(object.amount_total) !== Number(row.amount_cents)) {
    return { received: true, ignored: true, reason: 'amount_mismatch' };
  }
  try {
    if (row.status !== 'paid') await markOrderPaid(db, row, ctx.req, { via: 'stripe-webhook' });
    return { received: true };
  } catch (err) {
    throw hErr(500, '订单确认失败，请稍后重试', 'ORDER_UPDATE_FAILED');
  }
});

// ---- client push (MOSS PUSH v1) -------------------------------------------
// Cookie-authenticated device management + test notification.
route('GET', /^\/api\/client\/push\/status$/, async (ctx) => {
  const auth = requireAuth(ctx);
  return pushService.getStatus(auth);
});

route('POST', /^\/api\/client\/push\/devices$/, async (ctx) => {
  const auth = requireAuth(ctx);
  const body = await readJsonBody(ctx.req);
  return pushService.registerDevice(auth, body);
});

route('PATCH', /^\/api\/client\/push\/devices\/([^/]+)$/, async (ctx) => {
  const auth = requireAuth(ctx);
  const body = await readJsonBody(ctx.req);
  return pushService.patchDevice(auth, ctx.params[0], body);
});

route('DELETE', /^\/api\/client\/push\/devices\/([^/]+)$/, async (ctx) => {
  const auth = requireAuth(ctx);
  return pushService.deleteDevice(auth, ctx.params[0]);
});

route('POST', /^\/api\/client\/push\/test$/, async (ctx) => {
  const auth = requireAuth(ctx);
  const result = await pushService.testEvent(auth);
  // Foreground fallback for the Web bridge (App.jsx listens for `push.test`).
  emitAdmin(auth.tenant.id, 'push.test', { event: result.event });
  return result;
});

// Bearer-authenticated device endpoints (no cookie).
// NOTE: the stream endpoint must be registered here (not in the special-case block
// above handleRequest) so auth/validation failures are returned as JSON errors.
route('GET', /^\/api\/client\/push\/stream$/, async (ctx) => {
  const device = pushService.authenticateDevice(ctx.req);
  pushService.requireEnabled(device);
  // openStream writes headers + replay synchronously; mark handled so no JSON is sent.
  pushService.openStream(ctx.req, ctx.res, device, ctx.query);
  ctx.handled = true;
  return undefined;
});

route('GET', /^\/api\/client\/push\/pending$/, async (ctx) => {
  const device = pushService.authenticateDevice(ctx.req);
  return pushService.pending(device, ctx.query);
});

route('POST', /^\/api\/client\/push\/apns-token$/, async (ctx) => {
  const device = pushService.authenticateDevice(ctx.req);
  const body = await readJsonBody(ctx.req);
  return pushService.setApnsToken(device, body);
});

route('POST', /^\/api\/client\/push\/unregister$/, async (ctx) => {
  const device = pushService.authenticateDevice(ctx.req);
  return pushService.unregisterDevice(device);
});

// ---------------------------------------------------------------------------
// Static file serving
// ---------------------------------------------------------------------------
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif',
  '.ico': 'image/x-icon', '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.otf': 'font/otf',
  '.mp3': 'audio/mpeg', '.mp4': 'video/mp4', '.txt': 'text/plain; charset=utf-8', '.pdf': 'application/pdf',
  '.zip': 'application/zip', '.csv': 'text/csv; charset=utf-8', '.xml': 'application/xml; charset=utf-8',
  '.apk': 'application/vnd.android.package-archive', '.ipa': 'application/octet-stream',
};

async function serveStatic(req, res, pathname) {
  if (req.method !== 'GET' && req.method !== 'HEAD') { sendJson(res, 405, { error: '不支持的请求方法' }); return; }
  // The embed page is loaded inside an iframe on third-party sites. Check the embedding
  // site's origin here so a direct <iframe src=".../embed/<key>"> from an unauthorised
  // site is rejected, even though the API calls made *inside* the iframe are same-origin.
  const embedMatch = /^\/embed\/([^/]+)\/?$/.exec(pathname);
  if (embedMatch) {
    let key = embedMatch[1];
    try { key = decodeURIComponent(key); } catch { /* keep raw */ }
    const site = resolvePublicSite(key);
    if (site && !isOriginAllowedForWebsite(site.website, req)) {
      const html = '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>未授权</title></head>'
        + '<body style="margin:0;padding:24px;font:14px/1.6 system-ui,sans-serif;color:#3a3a35;background:#faf8f3">'
        + '该网站未授权使用此客服组件</body></html>';
      res.writeHead(403, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(html);
      return;
    }
  }
  let rel;
  try { rel = decodeURIComponent(pathname); } catch { rel = pathname; }
  if (rel === '/') rel = '/index.html';
  const resolved = path.resolve(DIST, `.${rel.startsWith('/') ? rel : `/${rel}`}`);
  if (resolved !== DIST && !resolved.startsWith(`${DIST}${path.sep}`)) {
    sendJson(res, 404, { error: '页面不存在' }); return;
  }
  let filePath = resolved;
  try {
    const stat = await fsp.stat(filePath);
    if (stat.isDirectory()) filePath = path.join(filePath, 'index.html');
  } catch { filePath = ''; }
  if (!filePath) {
    // SPA fallback for client routes (/login, /site/:slug, /pay/:orderNo, ...) but not missing assets.
    if (path.extname(rel)) { sendJson(res, 404, { error: '资源不存在' }); return; }
    filePath = path.join(DIST, 'index.html');
  }
  try {
    const data = await fsp.readFile(filePath);
    const stat = await fsp.stat(filePath);
    const ext = path.extname(filePath).toLowerCase();
    const isHtml = ext === '.html';
    const isDownload = rel.startsWith('/downloads/') && ext !== '.html';
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Content-Length': data.length,
      'Cache-Control': isHtml ? 'no-cache' : (rel.startsWith('/assets/') ? 'public, max-age=3600' : 'public, max-age=300'),
      'X-Content-Type-Options': 'nosniff',
      ...(isDownload ? { 'Content-Disposition': `attachment; filename="${path.basename(filePath)}"` } : {}),
    });
    res.end(req.method === 'HEAD' ? undefined : data);
  } catch {
    if (!path.extname(rel)) {
      try {
        const html = await fsp.readFile(path.join(DIST, 'index.html'));
        res.writeHead(200, { 'Content-Type': MIME['.html'], 'Content-Length': html.length, 'Cache-Control': 'no-cache' });
        res.end(req.method === 'HEAD' ? undefined : html);
      } catch { sendJson(res, 404, { error: '页面不存在' }); }
    } else {
      sendJson(res, 404, { error: '资源不存在' });
    }
  }
}

// ---------------------------------------------------------------------------
// Request dispatcher
// ---------------------------------------------------------------------------
async function handleRequest(req, res) {
  const url = new URL(req.url, `http://${req.headers.host || `localhost:${PORT}`}`);
  let pathname;
  try { pathname = decodeURIComponent(url.pathname); } catch { pathname = url.pathname; }
  const method = (req.method || 'GET').toUpperCase();

  const publicCors = pathname.startsWith('/api/public/')
    || pathname.startsWith('/api/widget/')
    || pathname.startsWith('/api/files/')
    || pathname === '/embed.js'
    || pathname.startsWith('/embed/');
  const CORS_METHODS = 'GET,POST,PUT,PATCH,DELETE,OPTIONS';
  if (publicCors) {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', CORS_METHODS);
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  }

  if (method === 'OPTIONS') {
    res.writeHead(204, publicCors ? {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': CORS_METHODS,
      'Access-Control-Allow-Headers': 'Content-Type',
      'Access-Control-Max-Age': '86400',
    } : {
      'Access-Control-Allow-Origin': publicOrigin(req),
      'Access-Control-Allow-Credentials': 'true',
      'Access-Control-Allow-Methods': CORS_METHODS,
      'Access-Control-Allow-Headers': 'Content-Type',
      Vary: 'Origin',
    });
    res.end();
    return;
  }

  if (pathname === '/embed.js' && (method === 'GET' || method === 'HEAD')) {
    try {
      const js = await fsp.readFile(path.join(__dirname, 'embed.js'));
      res.writeHead(200, {
        'Content-Type': 'application/javascript; charset=utf-8',
        'Content-Length': js.length,
        'Cache-Control': 'public, max-age=300',
        'Access-Control-Allow-Origin': '*',
      });
      res.end(method === 'HEAD' ? undefined : js);
    } catch (err) {
      console.error('[embed] failed to read embed.js:', err);
      sendJson(res, 404, { error: '嵌入脚本不存在' });
    }
    return;
  }

  if (pathname === '/api/events' && method === 'GET') { handleAdminEvents(req, res); return; }
  const widgetEvents = pathname.match(/^\/api\/public\/widget\/([^/]+)\/events$/);
  if (widgetEvents && method === 'GET') {
    let slug; try { slug = decodeURIComponent(widgetEvents[1]); } catch { slug = widgetEvents[1]; }
    handleWidgetEvents(req, res, slug);
    return;
  }
  // Legacy single-tenant visitor SSE endpoint: /api/widget/events?tenant=<key>&token=<token>
  if (pathname === '/api/widget/events' && method === 'GET') {
    handleWidgetEvents(req, res, `${url.searchParams.get('tenant') || url.searchParams.get('site') || DEMO_TENANT_SLUG}`);
    return;
  }

  if (pathname.startsWith('/api/')) {
    try {
      for (const r of routes) {
        const match = r.pattern.exec(pathname);
        if (!match || r.method !== method) continue;
        let params;
        try { params = match.slice(1).map((p) => (p === undefined ? '' : decodeURIComponent(p))); } catch { params = match.slice(1); }
        const ctx = {
          req, res, pathname, query: url.searchParams, params, auth: getAuth(db, req),
          status: 200, handled: false,
        };
        const result = await r.handler(ctx);
        if (ctx.handled || res.writableEnded) return;
        if (ctx.res.headersSent) return;
        sendJson(res, ctx.status || 200, result === undefined ? { ok: true } : result);
        return;
      }
      sendJson(res, 404, { error: '接口不存在', code: 'NOT_FOUND' });
    } catch (err) {
      if (res.headersSent) { try { res.end(); } catch { /* ignore */ } return; }
      const status = Number(err?.status);
      const safeStatus = Number.isInteger(status) && status >= 400 && status < 600 ? status : 500;
      if (safeStatus >= 500) console.error(`[api] ${method} ${pathname}`, err);
      else console.warn(`[api] ${method} ${pathname} -> ${safeStatus}: ${err.message}`);
      sendJson(res, safeStatus, {
        error: safeStatus >= 500 && !err?.status ? '服务器内部错误，请稍后再试' : (err?.message || '请求失败'),
        code: err?.code || null,
      });
    }
    return;
  }

  // Anything else is static.
  await serveStatic(req, res, pathname).catch((err) => {
    console.error('[static]', err);
    if (!res.headersSent) sendJson(res, 500, { error: '页面加载失败，请稍后再试' });
  });
}

export function createApp() {
  return http.createServer((req, res) => {
    handleRequest(req, res).catch((err) => {
      console.error('[server] unhandled:', err);
      if (!res.headersSent) {
        try { sendJson(res, 500, { error: '服务器内部错误，请稍后再试' }); } catch { /* ignore */ }
      } else {
        try { res.end(); } catch { /* ignore */ }
      }
    });
  });
}

export function startServer({ port = PORT, host = HOST } = {}) {
  const server = createApp();
  server.listen(port, host, () => {
    const actual = server.address();
    const shownPort = actual && typeof actual === 'object' ? actual.port : port;
    console.log(`[Moss Desk] listening on http://${host === '0.0.0.0' ? 'localhost' : host}:${shownPort}`);
    console.log(`[Moss Desk] seed ${SEED_VERSION} · multi-tenant API ready`);
  });
  return server;
}

const isMainModule = Boolean(process.argv[1]) && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMainModule) {
  const server = startServer();
  process.on('SIGTERM', () => { try { server.close(); } catch { /* ignore */ } process.exit(0); });
  process.on('SIGINT', () => { try { server.close(); } catch { /* ignore */ } process.exit(0); });
  process.on('unhandledRejection', (err) => { console.error('[server] unhandledRejection:', err); });
}
