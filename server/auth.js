// Authentication primitives: password hashing, cookie sessions, tenant-aware auth context,
// and invitations. All persistence is SQLite via the caller-provided db handle.

import crypto from 'node:crypto';

export const SESSION_COOKIE = 'moss_session';
export const SESSION_TTL_DAYS = 30;
export const INVITE_TTL_DAYS = 7;
export const DEMO_TENANT_ID = 't_wildway';
export const DEMO_USER_ID = 'usr_lin';

export function newId(prefix = 'id') {
  return `${prefix}_${crypto.randomBytes(6).toString('hex')}`;
}

export function randomToken(bytes = 24) {
  return crypto.randomBytes(bytes).toString('hex');
}

export function normalizeEmail(email) {
  return String(email || '').trim().toLowerCase();
}

export function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(normalizeEmail(email));
}

export function validatePassword(password) {
  if (typeof password !== 'string' || password.length < 8) return '密码至少需要 8 位字符';
  if (password.length > 200) return '密码过长';
  return null;
}

/** scrypt password hash stored as `scrypt$<saltHex>$<hashHex>` */
export function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(String(password), salt, 64);
  return `scrypt$${salt.toString('hex')}$${hash.toString('hex')}`;
}

export function verifyPassword(password, stored) {
  if (!stored || typeof stored !== 'string') return false;
  const parts = stored.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  try {
    const salt = Buffer.from(parts[1], 'hex');
    const expected = Buffer.from(parts[2], 'hex');
    const actual = crypto.scryptSync(String(password), salt, expected.length);
    return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
  } catch {
    return false;
  }
}

export function slugify(input, fallback = 'shop') {
  const base = String(input || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);
  if (base.length >= 3) return base;
  return `${fallback}-${crypto.randomBytes(2).toString('hex')}`;
}

export function isValidSlug(slug) {
  return typeof slug === 'string' && /^[a-z0-9-]{3,32}$/.test(slug);
}

export function parseCookies(header) {
  const out = {};
  for (const part of String(header || '').split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (!key) continue;
    try { out[key] = decodeURIComponent(val); } catch { out[key] = val; }
  }
  return out;
}

export function sessionCookie(token, maxAge = SESSION_TTL_DAYS * 24 * 3600) {
  return `${SESSION_COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}`;
}

export function clearSessionCookie() {
  return `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`;
}

export function createSession(db, userId, tenantId) {
  const token = randomToken(32);
  const now = new Date().toISOString();
  const expires = new Date(Date.now() + SESSION_TTL_DAYS * 86400000).toISOString();
  db.prepare('INSERT INTO sessions (id, user_id, tenant_id, created_at, expires_at) VALUES (?,?,?,?,?)')
    .run(token, userId, tenantId, now, expires);
  return token;
}

export function deleteSession(db, token) {
  if (!token) return;
  db.prepare('DELETE FROM sessions WHERE id=?').run(token);
}

export function getSession(db, token) {
  if (!token) return null;
  const row = db.prepare('SELECT * FROM sessions WHERE id=?').get(token);
  if (!row) return null;
  if (row.expires_at && row.expires_at < new Date().toISOString()) {
    db.prepare('DELETE FROM sessions WHERE id=?').run(token);
    return null;
  }
  return row;
}

/** Serialize a tenant row into the API shape used by auth/bootstrap. */
export function publicTenant(row) {
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    plan: row.plan || 'Starter',
    description: row.description || '',
    color: row.color || '',
    accent: row.accent || '',
  };
}

export function publicMember(row) {
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    role: row.role,
    email: row.email || '',
    color: row.color || '',
    online: Boolean(row.online),
    status: row.status || 'active',
    userId: row.user_id || null,
  };
}

export function publicUser(row) {
  if (!row) return null;
  return { id: row.id, name: row.name, email: row.email };
}

/** Resolve a request's session into a full auth context, or null. */
export function getAuth(db, req) {
  const cookies = parseCookies(req.headers?.cookie || '');
  const token = cookies[SESSION_COOKIE];
  if (!token) return null;
  const session = getSession(db, token);
  if (!session) return null;
  const userRow = db.prepare('SELECT * FROM users WHERE id=?').get(session.user_id);
  if (!userRow) return null;
  let tenantRow = db.prepare('SELECT * FROM tenants WHERE id=?').get(session.tenant_id);
  let memberRow = db.prepare('SELECT * FROM tenant_members WHERE tenant_id=? AND (user_id=? OR lower(email)=lower(?)) LIMIT 1')
    .get(session.tenant_id, userRow.id, userRow.email);
  if (!tenantRow) {
    // Session's active tenant was removed: fall back to the first membership.
    const first = db.prepare('SELECT t.* FROM tenant_members m JOIN tenants t ON t.id=m.tenant_id WHERE m.user_id=? ORDER BY m.created_at LIMIT 1').get(userRow.id);
    if (!first) return null;
    tenantRow = first;
    memberRow = db.prepare('SELECT * FROM tenant_members WHERE tenant_id=? AND user_id=? LIMIT 1').get(tenantRow.id, userRow.id);
    db.prepare('UPDATE sessions SET tenant_id=? WHERE id=?').run(tenantRow.id, token);
  }
  if (!memberRow) return null;
  if (!memberRow.user_id) {
    // First login after being invited: bind the membership to the account.
    db.prepare('UPDATE tenant_members SET user_id=?, status=\'active\' WHERE id=?').run(userRow.id, memberRow.id);
    memberRow.user_id = userRow.id;
    memberRow.status = 'active';
  }
  const memberRows = db.prepare(`
    SELECT t.*, m.id AS member_id, m.role AS member_role, m.online AS member_online,
           m.status AS member_status, m.color AS member_color, m.name AS member_name,
           m.email AS member_email, m.user_id AS member_user_id
    FROM tenant_members m JOIN tenants t ON t.id=m.tenant_id
    WHERE m.user_id=? ORDER BY m.created_at ASC
  `).all(userRow.id);
  const tenants = memberRows.map((r) => ({
    id: r.id, name: r.name, slug: r.slug, plan: r.plan || 'Starter', role: r.member_role || '客服',
  }));
  return {
    token,
    user: publicUser(userRow),
    tenant: publicTenant(tenantRow),
    member: publicMember(memberRow),
    tenants,
    userRow,
    tenantRow,
    memberRow,
  };
}

export function authPayload(auth) {
  if (!auth) return null;
  return { user: auth.user, tenant: auth.tenant, member: auth.member, tenants: auth.tenants };
}

export function listTenantsForUser(db, userId) {
  const rows = db.prepare(`
    SELECT t.*, m.role FROM tenant_members m JOIN tenants t ON t.id=m.tenant_id
    WHERE m.user_id=? ORDER BY m.created_at ASC
  `).all(userId);
  return rows.map((r) => ({ id: r.id, name: r.name, slug: r.slug, plan: r.plan || 'Starter', role: r.role || '客服' }));
}

export function findUserByEmail(db, email) {
  return db.prepare('SELECT * FROM users WHERE lower(email)=lower(?)').get(normalizeEmail(email));
}

export function createUser(db, { name, email, password }) {
  const id = newId('usr');
  const now = new Date().toISOString();
  db.prepare('INSERT INTO users (id, name, email, password_hash, created_at) VALUES (?,?,?,?,?)')
    .run(id, String(name).trim(), normalizeEmail(email), hashPassword(password), now);
  return db.prepare('SELECT * FROM users WHERE id=?').get(id);
}

// ---------------------------------------------------------------------------
// Invitations
// ---------------------------------------------------------------------------

export function createInvite(db, { tenantId, email, name, role = '客服', invitedBy = null, userId = null }) {
  const token = randomToken(24);
  const now = new Date();
  const expires = new Date(now.getTime() + INVITE_TTL_DAYS * 86400000).toISOString();
  db.prepare('INSERT INTO auth_tokens (id, kind, token, tenant_id, user_id, email, name, role, invited_by, expires_at, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)')
    .run(newId('tok'), 'invite', token, tenantId, userId, normalizeEmail(email), name || '', role, invitedBy, expires, now.toISOString());
  return { token, expiresAt: expires };
}

export function findInvite(db, token) {
  if (!token || typeof token !== 'string') return null;
  return db.prepare('SELECT * FROM auth_tokens WHERE kind=\'invite\' AND token=?').get(token) || null;
}

/** Public view of an invite. Returns null if not found; `expired` flag if unusable. */
export function inviteInfo(db, token) {
  const row = findInvite(db, token);
  if (!row) return null;
  const tenant = db.prepare('SELECT * FROM tenants WHERE id=?').get(row.tenant_id);
  if (!tenant) return null;
  const inviter = row.invited_by
    ? db.prepare('SELECT name FROM tenant_members WHERE id=?').get(row.invited_by)
    : null;
  const expired = Boolean(row.used_at) || (row.expires_at && row.expires_at < new Date().toISOString());
  return {
    row,
    tenant,
    info: {
      tenantName: tenant.name,
      tenantSlug: tenant.slug,
      email: row.email,
      role: row.role,
      invitedByName: inviter?.name || '团队管理员',
      expiresAt: row.expires_at,
      accountExists: Boolean(findUserByEmail(db, row.email)),
    },
    expired,
    used: Boolean(row.used_at),
  };
}

/** Accept an invite for an already authenticated user whose email matches. */
export function acceptInvite(db, auth, invite) {
  if (!invite || invite.used_at || (invite.expires_at && invite.expires_at < new Date().toISOString())) {
    throw Object.assign(new Error('邀请链接已失效，请联系管理员重新发送'), { status: 410, code: 'INVITE_EXPIRED' });
  }
  if (normalizeEmail(auth.user.email) !== normalizeEmail(invite.email)) {
    throw Object.assign(new Error('该邀请链接属于其他邮箱账号'), { status: 403, code: 'EMAIL_MISMATCH' });
  }
  let member = db.prepare('SELECT * FROM tenant_members WHERE tenant_id=? AND (user_id=? OR lower(email)=lower(?)) ORDER BY (user_id=?) DESC LIMIT 1')
    .get(invite.tenant_id, auth.user.id, invite.email, auth.user.id);
  const now = new Date().toISOString();
  if (member) {
    db.prepare('UPDATE tenant_members SET user_id=?, status=\'active\', name=COALESCE(NULLIF(?,\'\'), name), role=?, email=? WHERE id=?')
      .run(auth.user.id, invite.name || '', invite.role || member.role, normalizeEmail(invite.email), member.id);
  } else {
    member = {
      id: newId('tm'),
      tenant_id: invite.tenant_id,
      user_id: auth.user.id,
      name: invite.name || auth.user.name,
      email: normalizeEmail(invite.email),
      role: invite.role || '客服',
    };
    // color/online defaults
    db.prepare('INSERT INTO tenant_members (id, tenant_id, user_id, name, email, role, color, online, status, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)')
      .run(member.id, member.tenant_id, member.user_id, member.name, member.email, member.role, '#4F6F5A', 0, 'active', now);
  }
  db.prepare('UPDATE auth_tokens SET used_at=?, user_id=? WHERE id=?').run(now, auth.user.id, invite.id);
  // Switch the active session's tenant to the newly joined workspace.
  db.prepare('UPDATE sessions SET tenant_id=? WHERE id=?').run(invite.tenant_id, auth.token);
  const tenantRow = db.prepare('SELECT * FROM tenants WHERE id=?').get(invite.tenant_id);
  const memberRow = db.prepare('SELECT * FROM tenant_members WHERE id=?').get(member.id);
  return { tenant: publicTenant(tenantRow), member: publicMember(memberRow), tenantRow, memberRow };
}
