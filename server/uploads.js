// server/uploads.js
// 附件存储 / 校验 / multipart 解析。契约见 docs/UPGRADE_CONTRACT.md §4、§6.1。
//
// 导出：
//   MAX_UPLOAD_BYTES
//   saveUpload(db, { tenantId, buffer, filename, mime, uploadedBy, maxBytes, rootDir?, conversationId? })
//   readUpload(db, id, token, { rootDir? }?)
//   bindAttachments(db, tenantId, attachmentIds, { messageId, conversationId })
//   attachmentById(db, id)
//   parseMultipart(req, { maxBytes, maxFiles })
//
// 假设 attachments 表字段：
//   id, tenant_id, conversation_id, message_id, filename, mime, size, storage_key, token, uploaded_by, created_at
// 若表不存在会自动 CREATE TABLE IF NOT EXISTS（不修改已存在的表结构）。
//
// 文件落盘目录默认 `server/data/uploads/<tenantId>/<id>.<ext>`；
// 可用 `rootDir` 参数或环境变量 `MOSS_UPLOAD_DIR` 覆盖（测试不污染 server/data）。

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_UPLOAD_ROOT = path.join(__dirname, 'data', 'uploads');

export const MAX_UPLOAD_BYTES = 8 * 1024 * 1024;

const MAX_ATTACHMENTS = 6;
const MAX_FILENAME_LENGTH = 180;
const MAX_FIELD_BYTES = 256 * 1024;
const MAX_PART_HEADER_BYTES = 64 * 1024;
const TENANT_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;

const ATTACHMENTS_SCHEMA = `
CREATE TABLE IF NOT EXISTS attachments (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  conversation_id TEXT,
  message_id TEXT,
  filename TEXT NOT NULL,
  mime TEXT NOT NULL,
  size INTEGER NOT NULL DEFAULT 0,
  storage_key TEXT NOT NULL,
  token TEXT NOT NULL,
  uploaded_by TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_attachments_tenant ON attachments(tenant_id);
CREATE INDEX IF NOT EXISTS idx_attachments_message ON attachments(message_id);
`;

const schemaReady = new WeakSet();

function makeError(message, { code = 'UPLOAD_ERROR', status = 400, cause } = {}) {
  const err = new Error(message);
  err.code = code;
  err.status = status;
  if (cause !== undefined) err.cause = cause;
  return err;
}

function ensureSchema(db) {
  if (!db || typeof db.prepare !== 'function' || typeof db.exec !== 'function') {
    throw makeError('数据库连接无效', { code: 'DB_INVALID', status: 500 });
  }
  if (schemaReady.has(db)) return;
  db.exec(ATTACHMENTS_SCHEMA);
  schemaReady.add(db);
}

function defaultRootDir() {
  const fromEnv = process.env.MOSS_UPLOAD_DIR;
  return fromEnv ? path.resolve(fromEnv) : DEFAULT_UPLOAD_ROOT;
}

function isInsideRoot(root, target) {
  const resolvedRoot = path.resolve(root);
  const resolved = path.resolve(target);
  return resolved === resolvedRoot || resolved.startsWith(resolvedRoot + path.sep);
}

// ---------------------------------------------------------------------------
// 类型识别（magic bytes，不信任扩展名/MIME）
// ---------------------------------------------------------------------------

const EXT_ALIASES = {
  png: ['png'],
  jpeg: ['jpg', 'jpeg'],
  webp: ['webp'],
  gif: ['gif'],
  pdf: ['pdf'],
  zip: ['zip'],
  txt: ['txt'],
  csv: ['csv'],
};

const TYPE_INFO = {
  png: { ext: 'png', mime: 'image/png', kind: 'image' },
  jpeg: { ext: 'jpg', mime: 'image/jpeg', kind: 'image' },
  webp: { ext: 'webp', mime: 'image/webp', kind: 'image' },
  gif: { ext: 'gif', mime: 'image/gif', kind: 'image' },
  pdf: { ext: 'pdf', mime: 'application/pdf', kind: 'file' },
  zip: { ext: 'zip', mime: 'application/zip', kind: 'file' },
  txt: { ext: 'txt', mime: 'text/plain; charset=utf-8', kind: 'file' },
  csv: { ext: 'csv', mime: 'text/csv; charset=utf-8', kind: 'file' },
};

const UNSUPPORTED_MESSAGE = '不支持的文件类型（仅支持 PNG/JPEG/WebP/GIF 图片、PDF、TXT、CSV、ZIP）';

function startsWithAscii(buffer, text, offset = 0) {
  if (buffer.length < offset + text.length) return false;
  for (let i = 0; i < text.length; i += 1) {
    if (buffer[offset + i] !== text.charCodeAt(i)) return false;
  }
  return true;
}

/** 按文件内容识别类型；返回 { key, ext, mime, kind } 或 null（未知/非法）。 */
function sniffBinary(buffer) {
  if (buffer.length >= 8 && buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47
    && buffer[4] === 0x0d && buffer[5] === 0x0a && buffer[6] === 0x1a && buffer[7] === 0x0a) return 'png';
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'jpeg';
  if (buffer.length >= 6 && (startsWithAscii(buffer, 'GIF87a') || startsWithAscii(buffer, 'GIF89a'))) return 'gif';
  if (buffer.length >= 12 && startsWithAscii(buffer, 'RIFF') && startsWithAscii(buffer, 'WEBP', 8)) return 'webp';
  if (buffer.length >= 5 && startsWithAscii(buffer, '%PDF-')) return 'pdf';
  if (buffer.length >= 4 && buffer[0] === 0x50 && buffer[1] === 0x4b) {
    const b2 = buffer[2];
    const b3 = buffer[3];
    if ((b2 === 0x03 && b3 === 0x04) || (b2 === 0x05 && b3 === 0x06) || (b2 === 0x07 && b3 === 0x08)) return 'zip';
  }
  return null;
}

/** 判断是否为安全可接受的纯文本内容；是则返回解码后的字符串，否则返回 null。 */
function decodeSafeText(buffer) {
  if (!buffer.length) return null;
  if (buffer.includes(0x00)) return null;
  for (let i = 0; i < buffer.length; i += 1) {
    const b = buffer[i];
    if (b < 0x09 || (b > 0x0d && b < 0x20) || b === 0x7f) return null;
  }
  let text;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(buffer);
  } catch {
    return null;
  }
  // 纯文本不应伪装成 HTML/SVG 等可解释标记（下载时仍以 attachment 返回，此处再加一道防线）
  const head = text.replace(/^\uFEFF/, '').trimStart().slice(0, 512).toLowerCase();
  if (/^<(?:!doctype\s+html|html|head|body|script|svg|iframe|object|embed|\?xml)/.test(head)) return null;
  return text;
}

function extOf(filename) {
  return path.extname(filename).slice(1).toLowerCase();
}

function sanitizeFilename(raw) {
  let name = typeof raw === 'string' ? raw : '';
  name = name.replace(/[\u0000-\u001f\u007f]/g, '').trim();
  // 去掉任何目录部分（同时处理 / 与 \）
  const segments = name.split(/[\\/]/);
  name = segments[segments.length - 1] || '';
  name = name.replace(/^\.+/, '').trim();
  if (name.length > MAX_FILENAME_LENGTH) {
    const ext = path.extname(name).slice(0, 12);
    const base = name.slice(0, MAX_FILENAME_LENGTH - ext.length);
    name = `${base}${ext}`;
  }
  return name;
}

function normalizeDetectedName(name, detectedExt) {
  const cur = extOf(name);
  if (cur && EXT_ALIASES[detectedExt]?.includes(cur)) return name;
  const base = cur ? name.slice(0, name.length - cur.length - 1) : name;
  return `${base || 'file'}.${detectedExt}`;
}

/**
 * 根据内容确定最终类型与展示文件名。
 * @returns {{ ext: string, mime: string, kind: string, name: string }}
 */
function resolveFileType(buffer, rawFilename) {
  const safeName = sanitizeFilename(rawFilename) || 'file';
  const binaryKey = sniffBinary(buffer);
  if (binaryKey) {
    const info = TYPE_INFO[binaryKey];
    return {
      ext: info.ext,
      mime: info.mime,
      kind: info.kind,
      name: normalizeDetectedName(safeName, info.ext),
    };
  }
  const text = decodeSafeText(buffer);
  if (text === null) {
    throw makeError(UNSUPPORTED_MESSAGE, { code: 'UNSUPPORTED_FILE_TYPE', status: 415 });
  }
  // 没有 magic 的文本：仅允许 .txt / .csv（由内容确认是文本后，扩展名只用于区分书写格式）
  const cur = extOf(safeName);
  let key;
  if (cur === 'csv') key = 'csv';
  else if (cur === 'txt' || cur === '') key = 'txt';
  else throw makeError(UNSUPPORTED_MESSAGE, { code: 'UNSUPPORTED_FILE_TYPE', status: 415 });
  const info = TYPE_INFO[key];
  const base = cur ? safeName : `${safeName}.${info.ext}`;
  return { ext: info.ext, mime: info.mime, kind: info.kind, name: base };
}

// ---------------------------------------------------------------------------
// 行映射 / URL / token
// ---------------------------------------------------------------------------

function kindOfMime(mime) {
  return typeof mime === 'string' && mime.toLowerCase().startsWith('image/') ? 'image' : 'file';
}

function fileUrl(id, token) {
  return `/api/files/${encodeURIComponent(id)}?token=${encodeURIComponent(token || '')}`;
}

function rowToAttachment(row) {
  if (!row) return null;
  const token = row.token ? String(row.token) : '';
  const mime = row.mime || 'application/octet-stream';
  return {
    id: row.id,
    tenantId: row.tenant_id,
    conversationId: row.conversation_id ?? null,
    messageId: row.message_id ?? null,
    filename: row.filename,
    name: row.filename,
    mime,
    size: Number(row.size) || 0,
    storageKey: row.storage_key,
    token,
    uploadedBy: row.uploaded_by ?? null,
    createdAt: row.created_at,
    bound: Boolean(row.message_id),
    kind: kindOfMime(mime),
    url: fileUrl(row.id, token),
  };
}

function publicAttachment(row) {
  const mime = row.mime || 'application/octet-stream';
  return {
    id: row.id,
    name: row.filename,
    mime,
    size: Number(row.size) || 0,
    url: fileUrl(row.id, row.token),
    kind: kindOfMime(mime),
  };
}

function safeTokenEqual(expected, provided) {
  const a = crypto.createHash('sha256').update(String(expected ?? '')).digest();
  const b = crypto.createHash('sha256').update(String(provided ?? '')).digest();
  return crypto.timingSafeEqual(a, b);
}

function normalizeBuffer(input) {
  if (Buffer.isBuffer(input)) return input;
  if (input instanceof ArrayBuffer) return Buffer.from(input);
  if (ArrayBuffer.isView(input)) return Buffer.from(input.buffer, input.byteOffset, input.byteLength);
  return null;
}

function formatLimit(bytes) {
  if (bytes >= 1024 * 1024) {
    const mb = bytes / (1024 * 1024);
    return `${Number.isInteger(mb) ? mb : mb.toFixed(1)}MB`;
  }
  if (bytes >= 1024) return `${Math.round(bytes / 1024)}KB`;
  return `${bytes} 字节`;
}

// ---------------------------------------------------------------------------
// 导出：saveUpload
// ---------------------------------------------------------------------------

/**
 * 保存一个上传附件：校验大小与内容类型（magic bytes），落盘并写入 attachments 表。
 * @returns {{ id: string, tenantId: string, name: string, mime: string, size: number, kind: string, token: string, storageKey: string, url: string, createdAt: string }}
 */
export function saveUpload(db, options = {}) {
  ensureSchema(db);
  const opts = options || {};
  const {
    tenantId,
    filename,
    uploadedBy = null,
    maxBytes = MAX_UPLOAD_BYTES,
    rootDir,
    conversationId = null,
  } = opts;

  if (typeof tenantId !== 'string' || !TENANT_ID_RE.test(tenantId)) {
    throw makeError('租户标识无效', { code: 'INVALID_TENANT', status: 400 });
  }

  let buffer = normalizeBuffer(opts.buffer);
  if (!buffer) throw makeError('文件内容无效', { code: 'INVALID_FILE', status: 400 });
  if (buffer.length === 0) throw makeError('文件内容为空', { code: 'EMPTY_FILE', status: 400 });

  const requestedLimit = Number(maxBytes);
  const limit = Math.min(
    Number.isFinite(requestedLimit) && requestedLimit > 0 ? Math.floor(requestedLimit) : MAX_UPLOAD_BYTES,
    MAX_UPLOAD_BYTES,
  );
  if (buffer.length > limit) {
    throw makeError(`文件大小超过限制（最大 ${formatLimit(limit)}）`, {
      code: 'FILE_TOO_LARGE',
      status: 413,
    });
  }

  const type = resolveFileType(buffer, filename);

  const id = `att_${crypto.randomBytes(12).toString('hex')}`;
  const token = crypto.randomBytes(24).toString('base64url');
  const createdAt = new Date().toISOString();
  const storageKey = `${tenantId}/${id}.${type.ext}`;
  const root = path.resolve(typeof rootDir === 'string' && rootDir ? rootDir : defaultRootDir());
  const filePath = path.join(root, tenantId, `${id}.${type.ext}`);
  if (!isInsideRoot(root, filePath)) {
    throw makeError('附件存储路径不合法', { code: 'INVALID_STORAGE_KEY', status: 500 });
  }

  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  try {
    fs.writeFileSync(filePath, buffer, { flag: 'wx', mode: 0o600 });
  } catch (error) {
    throw makeError(`附件保存失败：${error?.message || error}`, {
      code: 'UPLOAD_WRITE_FAILED',
      status: 500,
      cause: error,
    });
  }

  const convId = typeof conversationId === 'string' && conversationId.trim() ? conversationId.trim() : null;
  const user = uploadedBy === undefined || uploadedBy === null || uploadedBy === '' ? null : String(uploadedBy);
  try {
    db.prepare(
      `INSERT INTO attachments
        (id, tenant_id, conversation_id, message_id, filename, mime, size, storage_key, token, uploaded_by, created_at)
       VALUES (?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(id, tenantId, convId, type.name, type.mime, buffer.length, storageKey, token, user, createdAt);
  } catch (error) {
    try { fs.unlinkSync(filePath); } catch { /* ignore cleanup failure */ }
    throw makeError(`附件保存失败：${error?.message || error}`, {
      code: 'UPLOAD_SAVE_FAILED',
      status: 500,
      cause: error,
    });
  }

  const created = rowToAttachment({
    id,
    tenant_id: tenantId,
    conversation_id: convId,
    message_id: null,
    filename: type.name,
    mime: type.mime,
    size: buffer.length,
    storage_key: storageKey,
    token,
    uploaded_by: user,
    created_at: createdAt,
  });

  // 契约形状（额外字段不返回，保持与文档一致）
  return {
    id: created.id,
    tenantId: created.tenantId,
    name: created.name,
    mime: created.mime,
    size: created.size,
    kind: created.kind,
    token: created.token,
    storageKey: created.storageKey,
    url: created.url,
    createdAt: created.createdAt,
  };
}

// ---------------------------------------------------------------------------
// 导出：attachmentById / readUpload
// ---------------------------------------------------------------------------

/**
 * 按 id 读取附件记录（含名称、mime、url、绑定状态等）；不存在返回 null。
 */
export function attachmentById(db, id) {
  ensureSchema(db);
  if (typeof id !== 'string' || !id) return null;
  const row = db.prepare('SELECT * FROM attachments WHERE id = ?').get(id);
  return rowToAttachment(row);
}

/**
 * 读取附件文件内容；token 不匹配或记录/文件不存在时抛错。
 * @returns {{ buffer: Buffer, name: string, mime: string }}
 */
export function readUpload(db, id, token, options = {}) {
  ensureSchema(db);
  if (typeof id !== 'string' || !id) {
    throw makeError('附件不存在', { code: 'ATTACHMENT_NOT_FOUND', status: 404 });
  }
  const row = db.prepare('SELECT * FROM attachments WHERE id = ?').get(id);
  if (!row) {
    throw makeError('附件不存在', { code: 'ATTACHMENT_NOT_FOUND', status: 404 });
  }
  if (typeof token !== 'string' || !token || !safeTokenEqual(row.token, token)) {
    throw makeError('附件访问令牌无效', { code: 'ATTACHMENT_TOKEN_INVALID', status: 403 });
  }
  const root = path.resolve(typeof options.rootDir === 'string' && options.rootDir ? options.rootDir : defaultRootDir());
  const storageKey = row.storage_key;
  if (typeof storageKey !== 'string' || !storageKey || path.isAbsolute(storageKey) || storageKey.includes('\0')) {
    throw makeError('附件存储路径不合法', { code: 'INVALID_STORAGE_KEY', status: 400 });
  }
  const filePath = path.resolve(root, storageKey);
  if (!isInsideRoot(root, filePath)) {
    // 防止 database 中被写入 ../ 之类的路径造成目录穿越
    throw makeError('附件存储路径不合法', { code: 'INVALID_STORAGE_KEY', status: 400 });
  }
  let buffer;
  try {
    const stat = fs.statSync(filePath);
    if (!stat.isFile()) throw new Error('not a file');
    buffer = fs.readFileSync(filePath);
  } catch (error) {
    throw makeError('附件文件不存在或已被删除', { code: 'ATTACHMENT_FILE_MISSING', status: 404, cause: error });
  }
  return { buffer, name: row.filename, mime: row.mime };
}

// ---------------------------------------------------------------------------
// 导出：bindAttachments
// ---------------------------------------------------------------------------

/**
 * 校验并将附件绑定到消息。
 * - attachmentIds 最多 6 个；必须属于 tenantId；必须尚未绑定（message_id IS NULL）。
 * - 传 messageId 时执行绑定；不传时仅做发送前校验并返回公开数组。
 * - 传 conversationId 且附件已有 conversation_id 时，要求一致。
 * @returns {Array<{ id: string, name: string, mime: string, size: number, url: string, kind: string }>}
 */
export function bindAttachments(db, tenantId, attachmentIds, binding = {}) {
  ensureSchema(db);
  if (typeof tenantId !== 'string' || !tenantId.trim()) {
    throw makeError('租户标识无效', { code: 'INVALID_TENANT', status: 400 });
  }
  if (attachmentIds === undefined || attachmentIds === null) return [];
  if (!Array.isArray(attachmentIds)) {
    throw makeError('附件参数无效', { code: 'INVALID_ATTACHMENT_IDS', status: 400 });
  }
  const { messageId = null, conversationId = null } = binding || {};

  const ids = [];
  for (const raw of attachmentIds) {
    if (typeof raw !== 'string' || !raw.trim()) {
      throw makeError('附件参数无效', { code: 'INVALID_ATTACHMENT_IDS', status: 400 });
    }
    const id = raw.trim();
    if (!ids.includes(id)) ids.push(id);
  }
  if (ids.length === 0) return [];
  if (ids.length > MAX_ATTACHMENTS) {
    throw makeError(`附件数量不能超过 ${MAX_ATTACHMENTS} 个`, { code: 'TOO_MANY_ATTACHMENTS', status: 400 });
  }

  let boundMessageId = null;
  if (messageId !== undefined && messageId !== null) {
    if (typeof messageId !== 'string' || !messageId.trim()) {
      throw makeError('消息标识无效', { code: 'INVALID_MESSAGE_ID', status: 400 });
    }
    boundMessageId = messageId.trim();
  }
  const convId = typeof conversationId === 'string' && conversationId.trim() ? conversationId.trim() : null;

  const selectStmt = db.prepare('SELECT * FROM attachments WHERE id = ?');
  const rows = [];
  for (const id of ids) {
    const row = selectStmt.get(id);
    if (!row) {
      throw makeError('附件不存在或已失效', { code: 'ATTACHMENT_NOT_FOUND', status: 404 });
    }
    if (row.tenant_id !== tenantId) {
      throw makeError('附件不存在或无权访问', { code: 'ATTACHMENT_FORBIDDEN', status: 403 });
    }
    if (row.message_id !== null && row.message_id !== undefined && row.message_id !== '') {
      throw makeError('附件已绑定到其他消息，请重新上传', { code: 'ATTACHMENT_ALREADY_BOUND', status: 409 });
    }
    if (convId && row.conversation_id && row.conversation_id !== convId) {
      throw makeError('附件不属于当前会话', { code: 'ATTACHMENT_CONVERSATION_MISMATCH', status: 400 });
    }
    rows.push(row);
  }

  if (boundMessageId) {
    const updateStmt = db.prepare(
      `UPDATE attachments
          SET message_id = ?, conversation_id = COALESCE(?, conversation_id)
        WHERE id = ? AND tenant_id = ? AND message_id IS NULL`,
    );
    db.exec('SAVEPOINT sp_bind_attachments');
    try {
      for (const row of rows) {
        const result = updateStmt.run(boundMessageId, convId, row.id, tenantId);
        if (!result || Number(result.changes) !== 1) {
          throw makeError('附件已绑定到其他消息，请重新上传', { code: 'ATTACHMENT_ALREADY_BOUND', status: 409 });
        }
      }
      db.exec('RELEASE sp_bind_attachments');
    } catch (error) {
      try { db.exec('ROLLBACK TO sp_bind_attachments'); db.exec('RELEASE sp_bind_attachments'); } catch { /* ignore */ }
      throw error;
    }
  }

  return rows.map(publicAttachment);
}

// ---------------------------------------------------------------------------
// 导出：parseMultipart
// ---------------------------------------------------------------------------

function headerValue(headers, name) {
  if (!headers || typeof headers !== 'object') return '';
  const v = headers[name] ?? headers[name.toLowerCase()];
  if (Array.isArray(v)) return v.join('; ');
  return typeof v === 'string' ? v : '';
}

function extractBoundary(contentType) {
  if (typeof contentType !== 'string') return null;
  const type = contentType.trim();
  if (!/^multipart\/form-data\b/i.test(type)) return null;
  const match = /;\s*boundary\s*=\s*(?:"([^"]+)"|([^\s;]+))/i.exec(type);
  const boundary = match ? (match[1] ?? match[2] ?? '') : '';
  if (!boundary || boundary.length > 70) return null;
  return boundary;
}

function parseHeaderParams(value) {
  const params = {};
  const parts = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < value.length; i += 1) {
    const ch = value[i];
    if (inQuotes) {
      if (ch === '\\' && i + 1 < value.length) {
        current += value[i + 1];
        i += 1;
        continue;
      }
      if (ch === '"') { inQuotes = false; continue; }
      current += ch;
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ';') {
      parts.push(current);
      current = '';
    } else {
      current += ch;
    }
  }
  parts.push(current);
  const type = (parts.shift() || '').trim().toLowerCase();
  for (const part of parts) {
    const eq = part.indexOf('=');
    if (eq === -1) continue;
    const key = part.slice(0, eq).trim().toLowerCase();
    if (!key) continue;
    let val = part.slice(eq + 1).trim();
    if (key.endsWith('*')) {
      // RFC 5987: charset'lang'percent-encoded
      const target = key.slice(0, -1);
      const m = /^[^']*'[^']*'(.*)$/.exec(val);
      try {
        params[target] = m ? decodeURIComponent(m[1]) : decodeURIComponent(val);
      } catch {
        params[target] = val;
      }
    } else if (!(key in params)) {
      params[key] = val;
    }
  }
  return { type, params };
}

function parsePartHeaders(headerText) {
  const headers = {};
  for (const line of headerText.split('\r\n')) {
    if (!line) continue;
    const idx = line.indexOf(':');
    if (idx === -1) continue;
    const key = line.slice(0, idx).trim().toLowerCase();
    const value = line.slice(idx + 1).trim();
    if (!key) continue;
    headers[key] = headers[key] ? `${headers[key]}, ${value}` : value;
  }
  const dispositionRaw = headers['content-disposition'] || '';
  const { type, params } = parseHeaderParams(dispositionRaw);
  if (type && type !== 'form-data') {
    // 非 form-data 的 part 视为格式错误（避免意外解析）
    return { name: '', filename: undefined, contentType: headers['content-type'] || '' };
  }
  const name = params.name || '';
  const filename = params.filename; // undefined 表示普通字段；'' 表示空文件名
  return { name, filename, contentType: (headers['content-type'] || '').trim() };
}

/**
 * 流式解析 multipart/form-data 请求体。
 * - 不依赖第三方库。
 * - 单文件超过 maxBytes、文件数超过 maxFiles 或请求体异常时抛错。
 * @param {import('node:http').IncomingMessage|AsyncIterable<Buffer>} req
 * @param {{ maxBytes?: number, maxFiles?: number }} [options]
 * @returns {Promise<{ fields: Record<string,string>, files: Array<{ field: string, filename: string, contentType: string, buffer: Buffer }> }>}
 */
export async function parseMultipart(req, options = {}) {
  const opts = options || {};
  const maxBytesRaw = Number(opts.maxBytes);
  const maxBytes = Math.min(
    Number.isFinite(maxBytesRaw) && maxBytesRaw > 0 ? Math.floor(maxBytesRaw) : MAX_UPLOAD_BYTES,
    MAX_UPLOAD_BYTES,
  );
  const maxFilesRaw = Number(opts.maxFiles);
  const maxFiles = Math.max(1, Number.isFinite(maxFilesRaw) && maxFilesRaw > 0 ? Math.floor(maxFilesRaw) : 1);

  const headers = req?.headers || {};
  const boundary = extractBoundary(headerValue(headers, 'content-type'));
  if (!boundary) {
    throw makeError('请求格式不正确（需要 multipart/form-data）', { code: 'INVALID_CONTENT_TYPE', status: 400 });
  }
  if (!req || typeof req[Symbol.asyncIterator] !== 'function') {
    throw makeError('请求体不可读', { code: 'INVALID_REQUEST_BODY', status: 400 });
  }

  const delim = Buffer.from(`\r\n--${boundary}`, 'latin1');
  const maxBody = maxBytes * maxFiles + 1024 * 1024;
  const contentLengthRaw = Number(headerValue(headers, 'content-length'));
  if (Number.isFinite(contentLengthRaw) && contentLengthRaw > maxBody) {
    try { req.resume?.(); } catch { /* ignore */ }
    throw makeError('上传内容过大', { code: 'UPLOAD_TOO_LARGE', status: 413 });
  }

  const fields = {};
  const files = [];
  let buffer = Buffer.from('\r\n', 'latin1'); // 占位，统一首个 boundary 的匹配形式
  let state = 'find-boundary';
  let current = null;
  let rawBytes = 0;

  const appendData = (chunk) => {
    if (!current || !chunk.length) return;
    current.size += chunk.length;
    if (current.isFile && current.size > maxBytes) {
      throw makeError(`文件大小超过限制（最大 ${formatLimit(maxBytes)}）`, {
        code: 'FILE_TOO_LARGE',
        status: 413,
      });
    }
    if (!current.isFile && current.size > MAX_FIELD_BYTES) {
      throw makeError('表单字段内容过大', { code: 'FIELD_TOO_LARGE', status: 413 });
    }
    current.chunks.push(chunk);
  };

  const finishPart = () => {
    if (!current) return;
    const part = current;
    current = null;
    const data = part.chunks.length ? Buffer.concat(part.chunks, part.size) : Buffer.alloc(0);
    if (part.isFile) {
      if (part.filename === '' && data.length === 0) return; // 浏览器空文件输入，忽略
      if (files.length >= maxFiles) {
        throw makeError(`一次最多上传 ${maxFiles} 个文件`, { code: 'TOO_MANY_FILES', status: 400 });
      }
      files.push({
        field: part.field,
        filename: part.filename,
        contentType: part.contentType || 'application/octet-stream',
        buffer: data,
      });
    } else {
      fields[part.field] = data.toString('utf8');
    }
  };

  const processBuffer = (final) => {
    for (;;) {
      if (state === 'done') {
        buffer = Buffer.alloc(0);
        return;
      }
      if (state === 'find-boundary') {
        const idx = buffer.indexOf(delim);
        if (idx === -1) {
          if (final) throw makeError('请求体不完整', { code: 'INVALID_MULTIPART', status: 400 });
          if (buffer.length > delim.length) buffer = buffer.subarray(buffer.length - delim.length);
          return;
        }
        buffer = buffer.subarray(idx + delim.length);
        state = 'after-boundary';
        continue;
      }
      if (state === 'after-boundary') {
        if (buffer.length < 2) {
          if (final) throw makeError('请求体不完整', { code: 'INVALID_MULTIPART', status: 400 });
          return;
        }
        const next = buffer.subarray(0, 2).toString('latin1');
        if (next === '--') {
          if (current) finishPart();
          state = 'done';
          buffer = Buffer.alloc(0);
          return;
        }
        if (next !== '\r\n') {
          throw makeError('请求体格式错误', { code: 'INVALID_MULTIPART', status: 400 });
        }
        buffer = buffer.subarray(2);
        state = 'headers';
        continue;
      }
      if (state === 'headers') {
        const idx = buffer.indexOf('\r\n\r\n');
        if (idx === -1) {
          if (buffer.length > MAX_PART_HEADER_BYTES) {
            throw makeError('请求体格式错误', { code: 'INVALID_MULTIPART', status: 400 });
          }
          if (final) throw makeError('请求体不完整', { code: 'INVALID_MULTIPART', status: 400 });
          return;
        }
        const headerText = buffer.subarray(0, idx).toString('utf8');
        buffer = buffer.subarray(idx + 4);
        const parsed = parsePartHeaders(headerText);
        if (!parsed.name) {
          throw makeError('请求体格式错误', { code: 'INVALID_MULTIPART', status: 400 });
        }
        current = {
          field: parsed.name,
          filename: parsed.filename,
          isFile: parsed.filename !== undefined,
          contentType: parsed.contentType || 'application/octet-stream',
          chunks: [],
          size: 0,
        };
        state = 'data';
        continue;
      }
      if (state === 'data') {
        // 只把「\r\n--boundary 且后跟 \r\n 或 --」视为真正的分隔符；
        // 文件内容中出现 `boundary-xxx` 之类的相似字节时按普通数据处理。
        let search = 0;
        let delimIdx = -1;
        let pendingIdx = -1;
        for (;;) {
          const idx = buffer.indexOf(delim, search);
          if (idx === -1) break;
          const after = idx + delim.length;
          if (buffer.length < after + 2) {
            pendingIdx = idx;
            break;
          }
          const next2 = buffer.subarray(after, after + 2).toString('latin1');
          if (next2 === '\r\n' || next2 === '--') {
            delimIdx = idx;
            break;
          }
          search = idx + 1;
        }
        if (delimIdx !== -1) {
          if (delimIdx > 0) appendData(buffer.subarray(0, delimIdx));
          buffer = buffer.subarray(delimIdx);
          finishPart();
          state = 'find-boundary';
          continue;
        }
        if (pendingIdx !== -1) {
          if (pendingIdx > 0) appendData(buffer.subarray(0, pendingIdx));
          buffer = buffer.subarray(pendingIdx);
          if (final) throw makeError('请求体不完整', { code: 'INVALID_MULTIPART', status: 400 });
          return;
        }
        // 没有候选分隔符：保留尾部（可能包含被 chunk 截断的分隔符及 2 字节前瞻）
        const keep = Math.min(buffer.length, delim.length + 2);
        if (buffer.length > keep) {
          appendData(buffer.subarray(0, buffer.length - keep));
          buffer = buffer.subarray(buffer.length - keep);
        }
        if (final) throw makeError('请求体不完整', { code: 'INVALID_MULTIPART', status: 400 });
        return;
      }
      return;
    }
  };

  try {
    for await (const raw of req) {
      const chunk = Buffer.isBuffer(raw) ? raw : Buffer.from(raw);
      if (chunk.length === 0) continue;
      rawBytes += chunk.length;
      if (rawBytes > maxBody) {
        throw makeError('上传内容过大', { code: 'UPLOAD_TOO_LARGE', status: 413 });
      }
      buffer = buffer.length ? Buffer.concat([buffer, chunk]) : chunk;
      processBuffer(false);
    }
    processBuffer(true);
  } catch (error) {
    if (error && typeof error === 'object' && error.code) throw error;
    throw makeError(`解析上传内容失败：${error?.message || error}`, {
      code: 'INVALID_MULTIPART',
      status: 400,
      cause: error,
    });
  }

  if (state !== 'done') {
    throw makeError('请求体不完整', { code: 'INVALID_MULTIPART', status: 400 });
  }
  return { fields, files };
}

// 供测试/调用方参考的默认常量（非契约导出，保持向后兼容）
export const UPLOAD_LIMITS = Object.freeze({
  maxBytes: MAX_UPLOAD_BYTES,
  maxAttachments: MAX_ATTACHMENTS,
});
