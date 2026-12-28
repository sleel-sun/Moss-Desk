// MOSS PUSH v1 — mobile push core (device tokens, push events, SSE delivery, APNs).
// Server-side implementation of docs/PUSH_CONTRACT.md §2–§6.
//
// This module owns:
//   - push_devices / push_events persistence + visibility filtering
//   - visitor push event text rules (title / body / attachments summary)
//   - bearer device authentication and the SSE stream / pending polling endpoints
//   - APNs delivery (ES256 JWT over HTTP/2) with a reusable session per origin
//
// It intentionally has no top-level side effects so it can be unit-tested.
import crypto from 'node:crypto';
import fs from 'node:fs';
import http2 from 'node:http2';

import { newId } from './auth.js';

export const MAX_DEVICES_PER_USER = 20;
export const MAX_EVENTS_PER_TENANT = 500;
export const DEFAULT_RETENTION_DAYS = 7;
export const DEFAULT_APNS_BUNDLE_ID = 'com.moosdesk.cs';
export const APNS_PRODUCTION_HOST = 'https://api.push.apple.com';
export const APNS_SANDBOX_HOST = 'https://api.sandbox.push.apple.com';
export const PUSH_STREAM_PING_MS = 15000;
export const PUSH_EVENT_BODY_MAX = 140;
export const PUSH_EVENT_REPLAY_LIMIT = 50;
export const PUSH_PENDING_DEFAULT_LIMIT = 20;
export const PUSH_PENDING_MAX_LIMIT = 50;
export const PUSH_TEST_TITLE = 'Moss Desk 推送测试';
export const PUSH_TEST_BODY = '如果你看到这条通知，说明消息推送已打通。';
export const DEFAULT_VISITOR_NAME = '访客';

const DEVICE_KEY_RE = /^[A-Za-z0-9._-]{8,80}$/;
const APNS_TOKEN_RE = /^[0-9a-fA-F]{64,200}$/;
const APNS_JWT_TTL_MS = 40 * 60 * 1000;
const APNS_REQUEST_TIMEOUT_MS = 10 * 1000;
const APNS_EXPIRATION_SECONDS = 3600;
const DEVICE_NAME_MAX = 60;
const APP_VERSION_MAX = 30;
const DEVICE_TOKEN_BYTES = 32;
const MAX_REASON_LENGTH = 240;

// ---------------------------------------------------------------------------
// Small shared helpers
// ---------------------------------------------------------------------------

function hErr(status, message, code = null) {
  return Object.assign(new Error(message), { status, code });
}

function nowIso() {
  return new Date().toISOString();
}

function trimEnv(name) {
  return String(process.env[name] ?? '').trim();
}

function errorText(err) {
  if (!err) return '';
  return String(err.message || err);
}

function clampReason(text) {
  const value = String(text ?? '').replace(/\s+/g, ' ').trim();
  if (value.length <= MAX_REASON_LENGTH) return value;
  return `${value.slice(0, MAX_REASON_LENGTH - 1)}…`;
}

/** sha256(hex) of an opaque device token; only the hash is ever stored. */
export function hashDeviceToken(token) {
  return crypto.createHash('sha256').update(String(token), 'utf8').digest('hex');
}

/** 32 random bytes, base64url without padding — returned exactly once at registration. */
export function newDeviceToken() {
  return crypto.randomBytes(DEVICE_TOKEN_BYTES).toString('base64url');
}

/** `MOSS_PUSH_RETENTION_DAYS` (integer >= 1) or the 7 day default. */
export function pushRetentionDays() {
  const raw = trimEnv('MOSS_PUSH_RETENTION_DAYS');
  if (!raw) return DEFAULT_RETENTION_DAYS;
  if (!/^\d+$/.test(raw)) return DEFAULT_RETENTION_DAYS;
  const days = Number(raw);
  if (!Number.isSafeInteger(days) || days < 1) return DEFAULT_RETENTION_DAYS;
  return days;
}

/** ISO timestamp before which push events are expired. */
export function retentionCutoffIso(nowMs = Date.now()) {
  return new Date(nowMs - pushRetentionDays() * 24 * 60 * 60 * 1000).toISOString();
}

// ---------------------------------------------------------------------------
// Push event text rules (contract §5)
// ---------------------------------------------------------------------------

/** Collapse all whitespace runs into single spaces and trim. */
export function foldPushText(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

/** Truncate by code point so emoji / surrogate pairs are never split. */
export function truncatePushText(value, max = PUSH_EVENT_BODY_MAX) {
  const chars = Array.from(String(value ?? ''));
  if (chars.length <= max) return chars.join('');
  return chars.slice(0, max).join('');
}

function isImageAttachment(attachment) {
  const mime = String(attachment?.mime || '').toLowerCase();
  if (mime) return mime.startsWith('image/');
  return attachment?.kind === 'image';
}

/**
 * Visitor message push body:
 *   - folded text truncated to 140 chars
 *   - no text + attachments: `[图片]` when all images, else `[附件] N 个文件`
 *   - text + attachments: `<text>（附 N 个附件）` then truncate the whole thing to 140
 */
export function buildVisitorPushBody({ text, attachments } = {}) {
  const list = Array.isArray(attachments) ? attachments : [];
  const folded = foldPushText(text);
  if (!folded) {
    if (!list.length) return '';
    const allImages = list.every((item) => isImageAttachment(item));
    return allImages ? '[图片]' : `[附件] ${list.length} 个文件`;
  }
  if (list.length) {
    return truncatePushText(`${folded}（附 ${list.length} 个附件）`, PUSH_EVENT_BODY_MAX);
  }
  return truncatePushText(folded, PUSH_EVENT_BODY_MAX);
}

export function visitorDisplayName(contact) {
  const name = foldPushText(contact?.name);
  return name || DEFAULT_VISITOR_NAME;
}

export function buildVisitorPushTitle(created, visitorName) {
  const name = foldPushText(visitorName) || DEFAULT_VISITOR_NAME;
  return created ? `新对话 · ${name}` : `新消息 · ${name}`;
}

// ---------------------------------------------------------------------------
// Row serialization
// ---------------------------------------------------------------------------

function parseEventData(raw) {
  if (!raw) return {};
  try {
    const value = JSON.parse(raw);
    if (value && typeof value === 'object' && !Array.isArray(value)) return value;
  } catch { /* ignore malformed data */ }
  return {};
}

/** Wire shape of an event (SSE `data:` / pending / `push.test` admin payload). */
export function serializePushEvent(row) {
  if (!row) return null;
  return {
    seq: Number(row.seq),
    kind: row.kind,
    title: row.title,
    body: row.body,
    conversationId: row.conversation_id ?? null,
    messageId: row.message_id ?? null,
    createdAt: row.created_at,
    data: parseEventData(row.data),
  };
}

/** Public device shape: never leaks token_hash or the APNs token. */
export function serializePushDevice(row) {
  if (!row) return null;
  return {
    id: row.id,
    platform: row.platform,
    deviceKey: row.device_key,
    deviceName: row.device_name || '',
    appVersion: row.app_version || '',
    enabled: Boolean(row.enabled),
    apnsRegistered: Boolean(row.apns_token),
    apnsEnv: row.apns_env || 'sandbox',
    lastSeenAt: row.last_seen_at || null,
    lastStreamAt: row.last_stream_at || null,
    lastError: row.last_error || '',
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

// ---------------------------------------------------------------------------
// APNs configuration (contract §6)
// ---------------------------------------------------------------------------

const privateKeyCache = new Map(); // pem -> KeyObject (or null when invalid)
let warnedBadKey = false;

function loadApnsKeyPem() {
  const inline = trimEnv('MOSS_APNS_KEY');
  if (inline) return inline.replace(/\\n/g, '\n').trim();
  const keyPath = trimEnv('MOSS_APNS_KEY_PATH');
  if (keyPath) {
    try {
      return fs.readFileSync(keyPath, 'utf8').trim();
    } catch (err) {
      if (!warnedBadKey) {
        warnedBadKey = true;
        console.warn(`[push] 无法读取 MOSS_APNS_KEY_PATH（${keyPath}）：${errorText(err)}`);
      }
      return '';
    }
  }
  return '';
}

function parsePrivateKey(pem) {
  if (privateKeyCache.has(pem)) return privateKeyCache.get(pem);
  let key = null;
  try {
    key = crypto.createPrivateKey(pem);
  } catch (err) {
    if (!warnedBadKey) {
      warnedBadKey = true;
      console.warn(`[push] MOSS_APNS_KEY 不是有效的私钥 PEM：${errorText(err)}`);
    }
    key = null;
  }
  if (privateKeyCache.size > 8) privateKeyCache.clear();
  privateKeyCache.set(pem, key);
  return key;
}

/**
 * Resolve APNs settings from the environment. Returns null unless key id, team id
 * and a parseable private key are all present (contract: apnsConfigured=false).
 */
export function getApnsConfig() {
  const keyId = trimEnv('MOSS_APNS_KEY_ID');
  const teamId = trimEnv('MOSS_APNS_TEAM_ID');
  if (!keyId || !teamId) return null;
  const pem = loadApnsKeyPem();
  if (!pem) return null;
  const privateKey = parsePrivateKey(pem);
  if (!privateKey) return null;
  return {
    keyId,
    teamId,
    bundleId: trimEnv('MOSS_APNS_BUNDLE_ID') || DEFAULT_APNS_BUNDLE_ID,
    privateKey,
    hosts: {
      production: trimEnv('MOSS_APNS_HOST_PRODUCTION') || APNS_PRODUCTION_HOST,
      sandbox: trimEnv('MOSS_APNS_HOST_SANDBOX') || APNS_SANDBOX_HOST,
    },
  };
}

/** `apnsConfigured` flag exposed to settings / registration responses. */
export function isApnsConfigured() {
  return Boolean(getApnsConfig());
}

export function normalizeApnsEnv(value) {
  return String(value ?? '').trim().toLowerCase() === 'production' ? 'production' : 'sandbox';
}

function base64url(value) {
  return Buffer.from(value).toString('base64url');
}

/** Build an ES256 APNs provider token: header {alg, kid}, payload {iss, iat}. */
export function buildApnsJwt(config, nowMs = Date.now()) {
  const iat = Math.floor(nowMs / 1000);
  const header = base64url(JSON.stringify({ alg: 'ES256', kid: config.keyId }));
  const payload = base64url(JSON.stringify({ iss: config.teamId, iat }));
  const signingInput = `${header}.${payload}`;
  const signature = crypto.sign('sha256', Buffer.from(signingInput, 'utf8'), {
    key: config.privateKey,
    dsaEncoding: 'ieee-p1363',
  });
  return `${signingInput}.${signature.toString('base64url')}`;
}

let jwtCache = null; // { keyId, teamId, privateKey, issuedAt, token }

/** APNs provider tokens must be refreshed at least every 60 min; cache for 40. */
export function getApnsJwt(config, nowMs = Date.now()) {
  if (
    jwtCache
    && jwtCache.keyId === config.keyId
    && jwtCache.teamId === config.teamId
    && jwtCache.privateKey === config.privateKey
    && nowMs - jwtCache.issuedAt >= 0
    && nowMs - jwtCache.issuedAt < APNS_JWT_TTL_MS
  ) {
    return jwtCache.token;
  }
  const token = buildApnsJwt(config, nowMs);
  jwtCache = {
    keyId: config.keyId,
    teamId: config.teamId,
    privateKey: config.privateKey,
    issuedAt: nowMs,
    token,
  };
  return token;
}

/** Testing / key rotation helper. */
export function resetApnsJwtCache() {
  jwtCache = null;
}

/** Notification payload for an event (contract §5). */
export function buildApnsPayload(event = {}) {
  const pick = (camel, snake) => (event?.[camel] !== undefined ? event[camel] : event?.[snake]);
  const kind = String(pick('kind', 'kind') ?? 'message.new');
  const title = String(pick('title', 'title') ?? '');
  const body = String(pick('body', 'body') ?? '');
  const conversationId = pick('conversationId', 'conversation_id') ?? null;
  const messageId = pick('messageId', 'message_id') ?? null;
  const rawSeq = pick('seq', 'seq');
  const seq = Number.isFinite(Number(rawSeq)) ? Number(rawSeq) : 0;
  return {
    aps: {
      alert: { title, body },
      sound: 'default',
      'thread-id': conversationId ? String(conversationId) : 'moss',
    },
    kind,
    seq,
    conversationId: conversationId ? String(conversationId) : null,
    messageId: messageId ? String(messageId) : null,
    url: conversationId ? `/?c=${encodeURIComponent(String(conversationId))}` : '/',
  };
}

// --- HTTP/2 session pool ---------------------------------------------------

const apnsSessions = new Map(); // origin -> ClientHttp2Session

function dropApnsSession(origin) {
  const session = apnsSessions.get(origin);
  if (session) apnsSessions.delete(origin);
  if (session && !session.closed && !session.destroyed) {
    try { session.destroy(); } catch { /* ignore */ }
  }
}

function getApnsSession(origin) {
  const existing = apnsSessions.get(origin);
  if (existing && !existing.closed && !existing.destroyed) return existing;
  if (existing) apnsSessions.delete(origin);
  const session = http2.connect(origin);
  apnsSessions.set(origin, session);
  const onGone = () => {
    if (apnsSessions.get(origin) === session) apnsSessions.delete(origin);
  };
  session.on('error', (err) => {
    onGone();
    console.warn(`[push] APNs 连接错误（${origin}）：${errorText(err)}`);
    try { session.destroy(); } catch { /* ignore */ }
  });
  session.on('goaway', () => {
    onGone();
    try { session.close(); } catch { /* ignore */ }
  });
  session.on('close', onGone);
  return session;
}

/** Close pooled APNs sessions (tests / graceful shutdown). */
export function closeApnsSessions() {
  for (const [origin, session] of [...apnsSessions.entries()]) {
    apnsSessions.delete(origin);
    try { session.close(); } catch { /* ignore */ }
    try { session.destroy(); } catch { /* ignore */ }
  }
}

function resolveApnsOrigin(host) {
  const raw = String(host || '').trim();
  if (!raw) throw new Error('APNs host 未配置');
  const url = new URL(raw);
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new Error(`APNs host 协议不支持：${url.protocol}`);
  }
  return url.origin;
}

function oneApnsRequest({ origin, deviceToken, jwt, topic, body, expiration, timeoutMs }) {
  return new Promise((resolve) => {
    let settled = false;
    let timer = null;
    let status = 0;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      resolve(result);
    };
    let req;
    try {
      const session = getApnsSession(origin);
      req = session.request({
        ':method': 'POST',
        ':path': `/3/device/${deviceToken}`,
        authorization: `bearer ${jwt}`,
        'apns-topic': topic,
        'apns-push-type': 'alert',
        'apns-priority': '10',
        'apns-expiration': String(expiration),
        'content-type': 'application/json',
      });
    } catch (err) {
      finish({ ok: false, status: 0, reason: `APNS_REQUEST_ERROR: ${errorText(err)}`, retryable: true });
      return;
    }
    let responseBody = '';
    timer = setTimeout(() => {
      try { req.destroy(new Error('APNs 请求超时')); } catch { /* ignore */ }
      finish({ ok: false, status, reason: 'APNS_TIMEOUT', retryable: false });
    }, timeoutMs);
    if (typeof timer.unref === 'function') timer.unref();
    req.setEncoding('utf8');
    req.on('response', (headers) => {
      status = Number(headers[':status']) || 0;
    });
    req.on('data', (chunk) => {
      if (responseBody.length < 2048) responseBody += chunk;
    });
    req.on('end', () => {
      if (status >= 200 && status < 300) {
        finish({ ok: true, status, reason: '' });
        return;
      }
      let reason = '';
      try {
        const parsed = JSON.parse(responseBody);
        if (parsed && typeof parsed.reason === 'string') reason = parsed.reason;
      } catch { /* non-JSON error body */ }
      if (!reason) reason = responseBody.trim().slice(0, MAX_REASON_LENGTH) || `APNs HTTP ${status}`;
      finish({ ok: false, status, reason, retryable: status === 0 });
    });
    req.on('error', (err) => {
      finish({
        ok: false,
        status,
        reason: status ? `APNS_ERROR: ${errorText(err)}` : `APNS_CONNECTION_ERROR: ${errorText(err)}`,
        retryable: status === 0,
      });
    });
    req.on('aborted', () => {
      finish({ ok: false, status, reason: 'APNS_ABORTED', retryable: status === 0 });
    });
    try {
      req.end(body);
    } catch (err) {
      finish({ ok: false, status: 0, reason: `APNS_REQUEST_ERROR: ${errorText(err)}`, retryable: false });
    }
  });
}

/**
 * Send one APNs notification. Never throws: returns `{ ok, status, reason }`.
 * Input accepts `{ token | apnsToken | apns_token, environment, payload?, event?,
 * topic?, nowMs?, expiration?, timeoutMs? }` (or `device` row for token/env).
 */
export async function sendApnsNotification(input = {}) {
  try {
    const config = getApnsConfig();
    if (!config) return { ok: false, status: 0, reason: 'APNS_NOT_CONFIGURED' };
    const device = input.device || {};
    const deviceToken = String(
      input.apnsToken ?? input.apns_token ?? input.token ?? device.apns_token ?? device.apnsToken ?? '',
    ).trim();
    if (!deviceToken) return { ok: false, status: 0, reason: 'APNS_TOKEN_MISSING' };
    const environment = normalizeApnsEnv(input.environment ?? device.apns_env ?? device.apnsEnv);
    const payload = input.payload !== undefined
      ? input.payload
      : buildApnsPayload(input.event || input);
    const body = JSON.stringify(payload);
    const topic = String(input.topic || config.bundleId);
    const nowMs = Number.isFinite(input.nowMs) ? input.nowMs : Date.now();
    const expiration = Number.isFinite(input.expiration)
      ? input.expiration
      : Math.floor(nowMs / 1000) + APNS_EXPIRATION_SECONDS;
    const timeoutMs = Number.isFinite(input.timeoutMs) && input.timeoutMs > 0
      ? input.timeoutMs
      : APNS_REQUEST_TIMEOUT_MS;
    let origin;
    try {
      origin = resolveApnsOrigin(config.hosts[environment]);
    } catch (err) {
      return { ok: false, status: 0, reason: `APNS_HOST_INVALID: ${errorText(err)}` };
    }
    const jwt = getApnsJwt(config, nowMs);
    const request = { origin, deviceToken, jwt, topic, body, expiration, timeoutMs };
    let result = await oneApnsRequest(request);
    // A pooled session can be closed by the peer between requests; reconnect once.
    if (!result.ok && result.retryable) {
      dropApnsSession(origin);
      result = await oneApnsRequest(request);
    }
    return { ok: Boolean(result.ok), status: result.status || 0, reason: result.reason || '' };
  } catch (err) {
    return { ok: false, status: 0, reason: `APNS_SEND_ERROR: ${errorText(err)}` };
  }
}

// ---------------------------------------------------------------------------
// Push service (device tokens, events, SSE streams, APNs dispatch)
// ---------------------------------------------------------------------------

const VISIBLE_EVENT_WHERE = 'tenant_id = ? AND (user_id IS NULL OR user_id = ?) AND (actor_user_id IS NULL OR actor_user_id != ?) AND created_at >= ?';

function parseSinceText(raw, { field = 'since' } = {}) {
  const text = String(raw ?? '').trim();
  if (!/^\d+$/.test(text)) {
    throw hErr(400, `${field} 参数必须为不小于 0 的整数`, 'VALIDATION_ERROR');
  }
  const value = Number(text);
  if (!Number.isSafeInteger(value) || value < 0) {
    throw hErr(400, `${field} 参数必须为不小于 0 的整数`, 'VALIDATION_ERROR');
  }
  return value;
}

function normalizeDeviceNameInput(value) {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'string') throw hErr(400, 'deviceName 必须为字符串', 'VALIDATION_ERROR');
  const trimmed = value.trim();
  if (Array.from(trimmed).length > DEVICE_NAME_MAX) {
    throw hErr(400, `deviceName 不能超过 ${DEVICE_NAME_MAX} 个字符`, 'VALIDATION_ERROR');
  }
  return trimmed;
}

function normalizeAppVersionInput(value) {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string') throw hErr(400, 'appVersion 必须为字符串', 'VALIDATION_ERROR');
  const trimmed = value.trim();
  if (Array.from(trimmed).length > APP_VERSION_MAX) {
    throw hErr(400, `appVersion 不能超过 ${APP_VERSION_MAX} 个字符`, 'VALIDATION_ERROR');
  }
  return trimmed;
}

export function createPushService({ db }) {
  const streams = new Map(); // streamId -> { id, res, tenantId, userId, deviceId, deviceKey, ping, closed }

  // --- DB queries ----------------------------------------------------------

  function latestSeqForTenant(tenantId) {
    const row = db.prepare('SELECT COALESCE(MAX(seq), 0) AS seq FROM push_events WHERE tenant_id=?').get(tenantId);
    return Number(row?.seq || 0);
  }

  function findDeviceByToken(token) {
    const hash = hashDeviceToken(token);
    const row = db.prepare('SELECT * FROM push_devices WHERE token_hash=? AND revoked_at IS NULL LIMIT 1').get(hash);
    if (!row) return null;
    const member = db.prepare(
      "SELECT 1 AS x FROM tenant_members WHERE tenant_id=? AND user_id=? AND COALESCE(status, 'active') != 'disabled' LIMIT 1",
    ).get(row.tenant_id, row.user_id);
    if (!member) return null;
    return row;
  }

  function findActiveDeviceByKey(tenantId, userId, deviceKey) {
    return db.prepare(
      'SELECT * FROM push_devices WHERE tenant_id=? AND user_id=? AND device_key=? AND revoked_at IS NULL LIMIT 1',
    ).get(tenantId, userId, deviceKey);
  }

  /** Authenticate an `Authorization: Bearer <token>` request. Throws 401. */
  function authenticateDevice(req) {
    const header = String(req?.headers?.authorization || '');
    const match = /^Bearer\s+(.+)$/i.exec(header.trim());
    const token = match ? match[1].trim() : '';
    const device = token ? findDeviceByToken(token) : null;
    if (!device) throw hErr(401, '请先登录', 'UNAUTHENTICATED');
    return device;
  }

  function requireEnabled(device) {
    if (!device.enabled) throw hErr(403, '推送已停用', 'PUSH_DISABLED');
    return device;
  }

  function queryVisibleEvents({ tenantId, userId, sinceSeq, limit, cutoff = retentionCutoffIso() }) {
    const rows = db.prepare(
      `SELECT * FROM push_events WHERE ${VISIBLE_EVENT_WHERE} AND seq > ? ORDER BY seq DESC LIMIT ?`,
    ).all(tenantId, userId, userId, cutoff, sinceSeq, limit);
    return rows.reverse().map(serializePushEvent);
  }

  function rowVisibleToUser(row, userId, cutoff) {
    if (row.user_id !== null && row.user_id !== undefined && row.user_id !== userId) return false;
    if (row.actor_user_id !== null && row.actor_user_id !== undefined && row.actor_user_id === userId) return false;
    return String(row.created_at) >= cutoff;
  }

  function cleanupEvents(tenantId) {
    const cutoff = retentionCutoffIso();
    db.prepare('DELETE FROM push_events WHERE tenant_id=? AND created_at < ?').run(tenantId, cutoff);
    const threshold = db.prepare(
      'SELECT seq FROM push_events WHERE tenant_id=? ORDER BY seq DESC LIMIT 1 OFFSET ?',
    ).get(tenantId, MAX_EVENTS_PER_TENANT - 1);
    if (threshold && threshold.seq !== undefined && threshold.seq !== null) {
      db.prepare('DELETE FROM push_events WHERE tenant_id=? AND seq < ?').run(tenantId, threshold.seq);
    }
  }

  // --- SSE streams ---------------------------------------------------------

  function removeStream(stream) {
    if (streams.get(stream.id) === stream) streams.delete(stream.id);
    stream.closed = true;
    if (stream.ping) {
      clearInterval(stream.ping);
      stream.ping = null;
    }
  }

  function closeStream(stream, { end = true } = {}) {
    if (!stream) return;
    const wasOpen = !stream.closed;
    removeStream(stream);
    if (end && wasOpen) {
      try {
        if (!stream.res.writableEnded && !stream.res.destroyed) stream.res.end();
      } catch { /* socket already gone */ }
    }
  }

  function closeDeviceStreams(deviceId) {
    for (const stream of [...streams.values()]) {
      if (stream.deviceId === deviceId) closeStream(stream);
    }
  }

  function closeAllStreams() {
    for (const stream of [...streams.values()]) closeStream(stream);
  }

  function writeStreamChunk(stream, chunk) {
    const { res } = stream;
    if (stream.closed || res.writableEnded || res.destroyed) return false;
    try {
      // Note: `res.write` returning false only signals backpressure; keep the
      // stream open and let Node buffer the chunk.
      res.write(chunk);
      return true;
    } catch {
      closeStream(stream, { end: false });
      return false;
    }
  }

  function writeStreamEvent(stream, event) {
    return writeStreamChunk(stream, `id: ${event.seq}\nevent: push\ndata: ${JSON.stringify(event)}\n\n`);
  }

  function touchStreamSeen(deviceId) {
    try {
      db.prepare('UPDATE push_devices SET last_seen_at=? WHERE id=?').run(nowIso(), deviceId);
    } catch { /* best effort */ }
  }

  /**
   * Open an SSE push stream for an authenticated, enabled device.
   * Replay (up to 50 events, ascending) is written synchronously before returning,
   * so callers can mark the response as handled immediately.
   */
  function openStream(req, res, device, query) {
    let since;
    const rawQuerySince = query?.get ? query.get('since') : null;
    if (rawQuerySince !== null && rawQuerySince !== undefined && String(rawQuerySince).trim() !== '') {
      since = parseSinceText(rawQuerySince);
    } else {
      const rawHeader = req?.headers?.['last-event-id'];
      const headerValue = Array.isArray(rawHeader) ? rawHeader[0] : rawHeader;
      if (headerValue !== undefined && headerValue !== null && String(headerValue).trim() !== '') {
        since = parseSinceText(String(headerValue), { field: 'Last-Event-ID' });
      } else {
        since = latestSeqForTenant(device.tenant_id);
      }
    }

    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    if (typeof res.flushHeaders === 'function') res.flushHeaders();

    const stream = {
      id: newId('psse'),
      res,
      tenantId: device.tenant_id,
      userId: device.user_id,
      deviceId: device.id,
      deviceKey: device.device_key,
      ping: null,
      closed: false,
    };
    streams.set(stream.id, stream);

    const connectedAt = nowIso();
    try {
      db.prepare('UPDATE push_devices SET last_stream_at=?, last_seen_at=? WHERE id=?')
        .run(connectedAt, connectedAt, device.id);
    } catch (err) {
      console.warn(`[push] 更新设备在线状态失败（device=${device.id}）：${errorText(err)}`);
    }

    res.on('close', () => closeStream(stream, { end: false }));
    res.on('error', () => closeStream(stream, { end: false }));
    if (req && typeof req.on === 'function') {
      req.on('close', () => closeStream(stream, { end: false }));
      req.on('error', () => closeStream(stream, { end: false }));
    }

    writeStreamChunk(stream, ': connected\n\n');

    // Replay before any live event can interleave: this method is synchronous.
    const cutoff = retentionCutoffIso();
    const replay = queryVisibleEvents({
      tenantId: device.tenant_id,
      userId: device.user_id,
      sinceSeq: since,
      limit: PUSH_EVENT_REPLAY_LIMIT,
      cutoff,
    });
    for (const event of replay) {
      if (!writeStreamEvent(stream, event)) break;
    }

    stream.ping = setInterval(() => {
      if (stream.closed) return;
      if (!writeStreamChunk(stream, ': ping\n\n')) {
        closeStream(stream, { end: false });
        return;
      }
      touchStreamSeen(device.id);
    }, PUSH_STREAM_PING_MS);
    if (typeof stream.ping.unref === 'function') stream.ping.unref();

    return stream;
  }

  // --- APNs dispatch -------------------------------------------------------

  function selectApnsTargets(row) {
    return db.prepare(
      `SELECT d.* FROM push_devices d
        WHERE d.tenant_id = ?
          AND d.revoked_at IS NULL
          AND d.enabled = 1
          AND d.platform = 'ios'
          AND d.apns_token IS NOT NULL
          AND d.apns_token != ''
          AND (? IS NULL OR d.user_id = ?)
          AND (? IS NULL OR d.user_id != ?)
          AND EXISTS (
            SELECT 1 FROM tenant_members m
             WHERE m.tenant_id = d.tenant_id AND m.user_id = d.user_id
               AND COALESCE(m.status, 'active') != 'disabled'
          )
        ORDER BY d.created_at ASC, d.rowid ASC`,
    ).all(
      row.tenant_id,
      row.user_id ?? null,
      row.user_id ?? null,
      row.actor_user_id ?? null,
      row.actor_user_id ?? null,
    );
  }

  function recordApnsFailure(deviceId, result) {
    const now = nowIso();
    const status = Number(result?.status || 0);
    const reason = clampReason(`${status ? `HTTP ${status} ` : ''}${result?.reason || 'APNs 推送失败'}`);
    if (status === 410) {
      // Unregistered: the APNs token is dead, drop it so we stop targeting this device.
      db.prepare("UPDATE push_devices SET apns_token='', last_error=?, updated_at=? WHERE id=?")
        .run(reason, now, deviceId);
    } else {
      db.prepare('UPDATE push_devices SET last_error=?, updated_at=? WHERE id=?').run(reason, now, deviceId);
    }
  }

  function recordApnsSuccess(deviceId) {
    const row = db.prepare('SELECT last_error FROM push_devices WHERE id=?').get(deviceId);
    if (row && row.last_error) {
      db.prepare("UPDATE push_devices SET last_error='', updated_at=? WHERE id=?").run(nowIso(), deviceId);
    }
  }

  async function dispatchApns(row, event, cutoff) {
    try {
      if (String(row.created_at) < cutoff) return 0;
      if (!isApnsConfigured()) return 0;
      const targets = selectApnsTargets(row);
      if (!targets.length) return 0;
      const payload = buildApnsPayload(event);
      let okCount = 0;
      await Promise.all(targets.map(async (device) => {
        let result;
        try {
          result = await sendApnsNotification({
            apnsToken: device.apns_token,
            environment: device.apns_env || 'sandbox',
            payload,
          });
        } catch (err) {
          result = { ok: false, status: 0, reason: `APNS_SEND_ERROR: ${errorText(err)}` };
        }
        try {
          if (result.ok) recordApnsSuccess(device.id);
          else recordApnsFailure(device.id, result);
        } catch (err) {
          console.warn(`[push] 记录 APNs 结果失败（device=${device.id}）：${errorText(err)}`);
        }
        if (result.ok) okCount += 1;
        else console.warn(`[push] APNs 推送失败（device=${device.id}）：${result.status || 0} ${result.reason || ''}`);
      }));
      return okCount;
    } catch (err) {
      console.warn(`[push] APNs 推送异常：${errorText(err)}`);
      return 0;
    }
  }

  // --- Event creation ------------------------------------------------------

  /**
   * Create a push event: insert → clean up old rows → fan out to matching SSE
   * streams → fan out to matching iOS devices over APNs.
   *
   * APNs delivery is asynchronous by default (visitor responses never wait on
   * Apple); `awaitApns: true` is used by the synchronous test-notification API
   * so `delivered.apns` can be reported.
   */
  function createEvent(input = {}, options = {}) {
    const tenantId = String(input.tenantId || '');
    if (!tenantId) throw hErr(500, 'createPushEvent 缺少 tenantId', 'INTERNAL_ERROR');
    const userId = input.userId ?? null;
    const actorUserId = input.actorUserId ?? null;
    const kind = String(input.kind || 'message.new');
    const title = String(input.title ?? '');
    const body = String(input.body ?? '');
    const conversationId = input.conversationId ?? null;
    const messageId = input.messageId ?? null;
    const data = input.data && typeof input.data === 'object' && !Array.isArray(input.data) ? input.data : {};
    const createdAt = input.createdAt || nowIso();

    const info = db.prepare(
      `INSERT INTO push_events (tenant_id, user_id, actor_user_id, kind, title, body, conversation_id, message_id, data, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(tenantId, userId, actorUserId, kind, title, body, conversationId, messageId, JSON.stringify(data), createdAt);
    const seq = Number(info.lastInsertRowid);

    cleanupEvents(tenantId);

    const row = db.prepare('SELECT * FROM push_events WHERE seq=?').get(seq);
    if (!row) throw hErr(500, '推送事件写入失败', 'INTERNAL_ERROR');
    const event = serializePushEvent(row);

    // SSE fan-out first: synchronous and cheap, so clients see events immediately.
    const cutoff = retentionCutoffIso();
    let deliveredStreams = 0;
    for (const stream of [...streams.values()]) {
      if (stream.tenantId !== row.tenant_id) continue;
      if (!rowVisibleToUser(row, stream.userId, cutoff)) continue;
      if (writeStreamEvent(stream, event)) deliveredStreams += 1;
    }

    const apnsPromise = dispatchApns(row, event, cutoff).catch((err) => {
      console.warn(`[push] APNs 异步派发失败：${errorText(err)}`);
      return 0;
    });

    if (options.awaitApns) {
      return apnsPromise.then((apns) => ({
        event,
        delivered: { streams: deliveredStreams, apns },
      }));
    }
    return {
      event,
      delivered: { streams: deliveredStreams, apns: 0 },
    };
  }

  // --- Cookie-authenticated device management ------------------------------

  function registerDevice(auth, body = {}) {
    const tenantId = auth.tenant.id;
    const userId = auth.user.id;
    const platform = body?.platform;
    if (platform !== 'android' && platform !== 'ios') {
      throw hErr(400, 'platform 必须为 android 或 ios', 'VALIDATION_ERROR');
    }
    const deviceKey = body?.deviceKey;
    if (typeof deviceKey !== 'string' || !DEVICE_KEY_RE.test(deviceKey)) {
      throw hErr(400, 'deviceKey 需为 8–80 位字母、数字或 . _ -', 'VALIDATION_ERROR');
    }
    const deviceNameInput = normalizeDeviceNameInput(body?.deviceName);
    const appVersionInput = normalizeAppVersionInput(body?.appVersion);

    const now = nowIso();
    const token = newDeviceToken();
    const tokenHash = hashDeviceToken(token);
    const existing = db.prepare(
      'SELECT * FROM push_devices WHERE tenant_id=? AND user_id=? AND device_key=? LIMIT 1',
    ).get(tenantId, userId, deviceKey);

    let deviceId;
    if (existing) {
      const deviceName = deviceNameInput !== undefined ? deviceNameInput : (existing.device_name || '');
      const appVersion = body?.appVersion === undefined || body?.appVersion === null
        ? (existing.app_version || '')
        : appVersionInput;
      // Preserve the APNs token across re-registration of the same iOS device; a
      // platform switch or re-install starts fresh.
      const keepApns = platform === 'ios' && existing.platform === 'ios';
      const apnsToken = keepApns ? (existing.apns_token || '') : '';
      const apnsEnv = keepApns ? (existing.apns_env || 'sandbox') : 'sandbox';
      db.prepare(
        `UPDATE push_devices
            SET platform=?, device_name=?, app_version=?, token_hash=?, enabled=1, revoked_at=NULL,
                apns_token=?, apns_env=?, last_error='', last_seen_at=?, updated_at=?
          WHERE id=?`,
      ).run(platform, deviceName, appVersion, tokenHash, apnsToken, apnsEnv, now, now, existing.id);
      deviceId = existing.id;
    } else {
      const count = Number(db.prepare(
        'SELECT COUNT(*) AS n FROM push_devices WHERE tenant_id=? AND user_id=? AND revoked_at IS NULL',
      ).get(tenantId, userId)?.n || 0);
      if (count >= MAX_DEVICES_PER_USER) {
        throw hErr(409, `最多可绑定 ${MAX_DEVICES_PER_USER} 台设备`, 'TOO_MANY_DEVICES');
      }
      deviceId = newId('pd');
      db.prepare(
        `INSERT INTO push_devices
           (id, tenant_id, user_id, device_key, platform, device_name, app_version, token_hash, enabled,
            apns_token, apns_env, last_seen_at, last_stream_at, last_error, created_at, updated_at, revoked_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, '', 'sandbox', ?, NULL, '', ?, ?, NULL)`,
      ).run(
        deviceId, tenantId, userId, deviceKey, platform, deviceNameInput ?? '', appVersionInput ?? '', tokenHash,
        now, now, now,
      );
    }

    const device = db.prepare('SELECT * FROM push_devices WHERE id=?').get(deviceId);
    return {
      device: serializePushDevice(device),
      token,
      latestSeq: latestSeqForTenant(tenantId),
      apnsConfigured: isApnsConfigured(),
    };
  }

  function getStatus(auth) {
    const tenantId = auth.tenant.id;
    const userId = auth.user.id;
    const rows = db.prepare(
      'SELECT * FROM push_devices WHERE tenant_id=? AND user_id=? AND revoked_at IS NULL ORDER BY created_at DESC, rowid DESC',
    ).all(tenantId, userId);
    return {
      devices: rows.map(serializePushDevice),
      apnsConfigured: isApnsConfigured(),
      latestSeq: latestSeqForTenant(tenantId),
      retentionDays: pushRetentionDays(),
      maxDevices: MAX_DEVICES_PER_USER,
    };
  }

  function patchDevice(auth, deviceKey, body = {}) {
    const tenantId = auth.tenant.id;
    const userId = auth.user.id;
    const hasEnabled = body && Object.prototype.hasOwnProperty.call(body, 'enabled') && body.enabled !== undefined;
    const hasName = body && Object.prototype.hasOwnProperty.call(body, 'deviceName') && body.deviceName !== undefined;
    if (!hasEnabled && !hasName) throw hErr(400, '至少需要修改 enabled 或 deviceName', 'VALIDATION_ERROR');
    let enabled;
    let deviceName;
    if (hasEnabled) {
      if (typeof body.enabled !== 'boolean') throw hErr(400, 'enabled 必须为布尔值', 'VALIDATION_ERROR');
      enabled = body.enabled;
    }
    if (hasName) {
      if (typeof body.deviceName !== 'string') throw hErr(400, 'deviceName 必须为字符串', 'VALIDATION_ERROR');
      deviceName = body.deviceName.trim();
      if (Array.from(deviceName).length > DEVICE_NAME_MAX) {
        throw hErr(400, `deviceName 不能超过 ${DEVICE_NAME_MAX} 个字符`, 'VALIDATION_ERROR');
      }
    }
    const row = findActiveDeviceByKey(tenantId, userId, deviceKey);
    if (!row) throw hErr(404, '设备不存在', 'DEVICE_NOT_FOUND');
    const now = nowIso();
    if (hasEnabled) {
      db.prepare('UPDATE push_devices SET enabled=?, updated_at=? WHERE id=?').run(enabled ? 1 : 0, now, row.id);
    }
    if (hasName) {
      db.prepare('UPDATE push_devices SET device_name=?, updated_at=? WHERE id=?').run(deviceName, now, row.id);
    }
    if (hasEnabled && !enabled) closeDeviceStreams(row.id);
    const updated = db.prepare('SELECT * FROM push_devices WHERE id=?').get(row.id);
    return { device: serializePushDevice(updated) };
  }

  function deleteDevice(auth, deviceKey) {
    const tenantId = auth.tenant.id;
    const userId = auth.user.id;
    const row = findActiveDeviceByKey(tenantId, userId, deviceKey);
    if (!row) throw hErr(404, '设备不存在', 'DEVICE_NOT_FOUND');
    const now = nowIso();
    db.prepare('UPDATE push_devices SET revoked_at=?, enabled=0, updated_at=? WHERE id=?').run(now, now, row.id);
    closeDeviceStreams(row.id);
    return { ok: true };
  }

  /** `POST /api/client/push/test` — create + await APNs for accurate `delivered`. */
  async function testEvent(auth) {
    const result = await createEvent({
      tenantId: auth.tenant.id,
      userId: auth.user.id,
      actorUserId: null,
      kind: 'test',
      title: PUSH_TEST_TITLE,
      body: PUSH_TEST_BODY,
      conversationId: null,
      messageId: null,
      data: {},
    }, { awaitApns: true });
    return { ok: true, event: result.event, delivered: result.delivered };
  }

  // --- Bearer-authenticated endpoints --------------------------------------

  function pending(device, query) {
    requireEnabled(device);
    let since = 0;
    const rawSince = query?.get ? query.get('since') : null;
    if (rawSince !== null && rawSince !== undefined && String(rawSince).trim() !== '') {
      since = parseSinceText(rawSince);
    }
    let limit = PUSH_PENDING_DEFAULT_LIMIT;
    const rawLimit = query?.get ? query.get('limit') : null;
    if (rawLimit !== null && rawLimit !== undefined && String(rawLimit).trim() !== '') {
      if (!/^\d+$/.test(String(rawLimit).trim())) {
        throw hErr(400, 'limit 参数必须为正整数', 'VALIDATION_ERROR');
      }
      limit = Number(String(rawLimit).trim());
      if (!Number.isSafeInteger(limit) || limit < 1) {
        throw hErr(400, 'limit 参数必须为正整数', 'VALIDATION_ERROR');
      }
      if (limit > PUSH_PENDING_MAX_LIMIT) limit = PUSH_PENDING_MAX_LIMIT;
    }
    const events = queryVisibleEvents({
      tenantId: device.tenant_id,
      userId: device.user_id,
      sinceSeq: since,
      limit,
    });
    return { events, latestSeq: latestSeqForTenant(device.tenant_id) };
  }

  function setApnsToken(device, body = {}) {
    if (device.platform !== 'ios') throw hErr(400, '仅 iOS 设备可上报 APNs token', 'NOT_IOS');
    const rawToken = typeof body?.token === 'string' ? body.token.trim() : '';
    if (!APNS_TOKEN_RE.test(rawToken)) {
      throw hErr(400, 'APNs token 需为 64–200 位十六进制', 'VALIDATION_ERROR');
    }
    let environment;
    if (body?.environment === undefined || body?.environment === null || body?.environment === '') {
      environment = 'sandbox';
    } else if (body.environment === 'production' || body.environment === 'sandbox') {
      environment = body.environment;
    } else {
      throw hErr(400, 'environment 必须为 production 或 sandbox', 'VALIDATION_ERROR');
    }
    const currentEnv = device.apns_env || 'sandbox';
    if (environment !== currentEnv) {
      throw hErr(400, `APNs 环境与设备已登记的 ${currentEnv} 不一致`, 'APNS_ENV_MISMATCH');
    }
    const now = nowIso();
    db.prepare(
      "UPDATE push_devices SET apns_token=?, apns_env=?, last_seen_at=?, last_error='', updated_at=? WHERE id=?",
    ).run(rawToken.toLowerCase(), environment, now, now, device.id);
    return { ok: true, apnsConfigured: isApnsConfigured() };
  }

  function unregisterDevice(device) {
    const now = nowIso();
    db.prepare('UPDATE push_devices SET revoked_at=?, enabled=0, updated_at=? WHERE id=?')
      .run(now, now, device.id);
    closeDeviceStreams(device.id);
    return { ok: true };
  }

  return {
    // cookie-authenticated
    registerDevice,
    getStatus,
    patchDevice,
    deleteDevice,
    testEvent,
    // event creation (also used by widgetMessagesResponse)
    createEvent,
    createPushEvent: createEvent,
    // bearer-authenticated
    authenticateDevice,
    requireEnabled,
    openStream,
    pending,
    setApnsToken,
    unregisterDevice,
    // lifecycle helpers
    closeDeviceStreams,
    closeAllStreams,
    latestSeqForTenant,
    activeStreamCount: () => streams.size,
  };
}
