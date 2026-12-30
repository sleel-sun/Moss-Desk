// SQLite storage for Moss Desk: multi-tenant schema, helpers, seeding and demo reset.
// Uses Node 24's built-in node:sqlite (DatabaseSync).

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import {
  hashPassword, DEMO_TENANT_ID, DEMO_USER_ID, randomToken, newId,
} from './auth.js';
import {
  WORKSPACE, WIDGET_DEFAULTS, TEAM, CONTACTS, CONVERSATIONS, ARTICLES,
  AUTOMATIONS, AUTOMATION_TEMPLATES, CANNED, SETTINGS, buildStats,
} from './seed.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const DEMO_TENANT_SLUG = 'wildway';
export const SEED_VERSION = '2026-12-29.2';
export const DEFAULT_DATA_DIR = process.env.MOSS_DATA_DIR || path.join(__dirname, 'data');

export const SCHEMA = `
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT);

CREATE TABLE IF NOT EXISTS tenants (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, slug TEXT NOT NULL UNIQUE,
  plan TEXT DEFAULT 'Starter', description TEXT DEFAULT '', color TEXT DEFAULT '#1F4D3E',
  accent TEXT DEFAULT '#E86745', created_at TEXT
);
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL, created_at TEXT
);
CREATE TABLE IF NOT EXISTS tenant_members (
  id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, user_id TEXT, name TEXT, email TEXT,
  role TEXT, color TEXT DEFAULT '#4F6F5A', online INTEGER DEFAULT 0,
  status TEXT DEFAULT 'active', created_at TEXT
);
CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL, tenant_id TEXT NOT NULL,
  created_at TEXT, expires_at TEXT
);
CREATE TABLE IF NOT EXISTS auth_tokens (
  id TEXT PRIMARY KEY, kind TEXT DEFAULT 'invite', token TEXT NOT NULL UNIQUE,
  tenant_id TEXT NOT NULL, user_id TEXT, email TEXT, name TEXT, role TEXT,
  invited_by TEXT, expires_at TEXT, used_at TEXT, created_at TEXT
);
CREATE TABLE IF NOT EXISTS websites (
  id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, name TEXT NOT NULL, key TEXT NOT NULL,
  domain TEXT DEFAULT '', description TEXT DEFAULT '', widget TEXT DEFAULT '{}',
  created_at TEXT, updated_at TEXT
);

CREATE TABLE IF NOT EXISTS contacts (
  id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, name TEXT DEFAULT '网站访客',
  email TEXT DEFAULT '', phone TEXT DEFAULT '', location TEXT DEFAULT '', company TEXT DEFAULT '',
  avatar_color TEXT DEFAULT '#4F6F5A', tags TEXT DEFAULT '[]', channels TEXT DEFAULT '[]',
  visitor_token TEXT, created_at TEXT, last_seen_at TEXT, note TEXT DEFAULT '',
  lifetime_value INTEGER DEFAULT 0, orders INTEGER DEFAULT 0, site_id TEXT DEFAULT NULL
);
CREATE TABLE IF NOT EXISTS conversations (
  id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, contact_id TEXT NOT NULL,
  subject TEXT DEFAULT '', channel TEXT DEFAULT '网站聊天', status TEXT DEFAULT 'open',
  priority TEXT DEFAULT 'normal', assignee TEXT, starred INTEGER DEFAULT 0,
  tags TEXT DEFAULT '[]', source_page TEXT DEFAULT '', created_at TEXT, updated_at TEXT,
  last_message_at TEXT, resolved_at TEXT, ai_summary TEXT DEFAULT '', ai_intent TEXT DEFAULT '',
  sentiment TEXT DEFAULT 'neutral', ai_suggestions TEXT DEFAULT '[]', email_thread TEXT DEFAULT '',
  site_id TEXT DEFAULT NULL
);
CREATE TABLE IF NOT EXISTS messages (
  id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, conversation_id TEXT NOT NULL,
  author_type TEXT DEFAULT 'visitor', author_id TEXT, author_name TEXT,
  body TEXT DEFAULT '', internal INTEGER DEFAULT 0, created_at TEXT, read INTEGER DEFAULT 1,
  meta TEXT DEFAULT '{}'
);
CREATE TABLE IF NOT EXISTS attachments (
  id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, conversation_id TEXT, message_id TEXT,
  filename TEXT, mime TEXT, size INTEGER DEFAULT 0, storage_key TEXT, token TEXT,
  uploaded_by TEXT, created_at TEXT
);
CREATE TABLE IF NOT EXISTS articles (
  id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, title TEXT NOT NULL, excerpt TEXT DEFAULT '',
  body TEXT DEFAULT '', category TEXT DEFAULT '使用帮助', status TEXT DEFAULT 'draft',
  views INTEGER DEFAULT 0, helpful INTEGER DEFAULT 0, author TEXT DEFAULT '',
  created_at TEXT, updated_at TEXT
);
CREATE TABLE IF NOT EXISTS automations (
  id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, name TEXT NOT NULL, description TEXT DEFAULT '',
  trigger TEXT DEFAULT '', steps TEXT DEFAULT '[]', active INTEGER DEFAULT 1,
  runs INTEGER DEFAULT 0, conversion REAL DEFAULT 0, icon TEXT DEFAULT 'bolt'
);
CREATE TABLE IF NOT EXISTS canned (
  id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, title TEXT NOT NULL, shortcut TEXT DEFAULT '',
  body TEXT DEFAULT '', category TEXT DEFAULT '通用'
);
CREATE TABLE IF NOT EXISTS stats (
  tenant_id TEXT NOT NULL, date TEXT NOT NULL, conversations INTEGER DEFAULT 0,
  resolved INTEGER DEFAULT 0, csat REAL DEFAULT 4.5, first_response_sec INTEGER DEFAULT 0,
  resolution_sec INTEGER DEFAULT 0, channels TEXT DEFAULT '{}', topics TEXT DEFAULT '{}',
  PRIMARY KEY (tenant_id, date)
);
CREATE TABLE IF NOT EXISTS settings (
  tenant_id TEXT NOT NULL, key TEXT NOT NULL, value TEXT, PRIMARY KEY (tenant_id, key)
);
CREATE TABLE IF NOT EXISTS orders (
  id TEXT PRIMARY KEY, order_no TEXT NOT NULL UNIQUE, tenant_id TEXT NOT NULL,
  site_key TEXT DEFAULT '',
  kind TEXT DEFAULT 'store', plan TEXT, items TEXT DEFAULT '[]', amount_cents INTEGER DEFAULT 0,
  currency TEXT DEFAULT 'cny', status TEXT DEFAULT 'pending', provider TEXT DEFAULT 'sandbox',
  customer TEXT DEFAULT '{}', note TEXT DEFAULT '', stripe_session_id TEXT, checkout_url TEXT,
  conversation_id TEXT, contact_id TEXT, ypay_trade_no TEXT, ypay_pid TEXT, paid_via TEXT,
  created_at TEXT, paid_at TEXT, updated_at TEXT
);
CREATE TABLE IF NOT EXISTS products (
  id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, site_id TEXT DEFAULT NULL,
  name TEXT NOT NULL, description TEXT DEFAULT '',
  price_cents INTEGER NOT NULL DEFAULT 0, currency TEXT DEFAULT 'cny',
  image_url TEXT DEFAULT '', active INTEGER DEFAULT 1, sort INTEGER DEFAULT 0,
  created_at TEXT, updated_at TEXT
);
CREATE TABLE IF NOT EXISTS email_outbox (
  id TEXT PRIMARY KEY, tenant_id TEXT, to_email TEXT, subject TEXT, html TEXT, text TEXT,
  status TEXT DEFAULT 'queued', error TEXT, kind TEXT DEFAULT 'general', ref_id TEXT,
  created_at TEXT, sent_at TEXT
);
CREATE TABLE IF NOT EXISTS ai_events (
  id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, conversation_id TEXT, provider TEXT,
  model TEXT, ok INTEGER DEFAULT 0, error TEXT, latency_ms INTEGER DEFAULT 0, created_at TEXT
);

CREATE TABLE IF NOT EXISTS push_devices (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  device_key TEXT NOT NULL,
  platform TEXT NOT NULL,
  device_name TEXT NOT NULL DEFAULT '',
  app_version TEXT NOT NULL DEFAULT '',
  token_hash TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  apns_token TEXT NOT NULL DEFAULT '',
  apns_env TEXT NOT NULL DEFAULT 'sandbox',
  last_seen_at TEXT,
  last_stream_at TEXT,
  last_error TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  revoked_at TEXT,
  UNIQUE (tenant_id, user_id, device_key)
);
CREATE TABLE IF NOT EXISTS push_events (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL,
  user_id TEXT,
  actor_user_id TEXT,
  kind TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  conversation_id TEXT,
  message_id TEXT,
  data TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_messages_conv ON messages(tenant_id, conversation_id, created_at);
CREATE INDEX IF NOT EXISTS idx_conversations_last ON conversations(tenant_id, last_message_at);
CREATE INDEX IF NOT EXISTS idx_contacts_tenant ON contacts(tenant_id, last_seen_at);
CREATE INDEX IF NOT EXISTS idx_orders_tenant ON orders(tenant_id, created_at);
CREATE INDEX IF NOT EXISTS idx_products_tenant ON products(tenant_id, sort, created_at);
CREATE INDEX IF NOT EXISTS idx_outbox_tenant ON email_outbox(tenant_id, created_at);
CREATE INDEX IF NOT EXISTS idx_push_events_tenant_seq ON push_events(tenant_id, seq);
CREATE UNIQUE INDEX IF NOT EXISTS idx_websites_key ON websites(key);
`;

const ALL_TABLES = [
  'meta', 'tenants', 'users', 'tenant_members', 'sessions', 'auth_tokens',
  'websites', 'contacts', 'conversations', 'messages', 'attachments', 'articles', 'automations',
  'canned', 'stats', 'settings', 'products', 'orders', 'email_outbox', 'ai_events',
  'push_devices', 'push_events',
];

function dataDir() {
  return process.env.MOSS_DATA_DIR || DEFAULT_DATA_DIR;
}

export function openDb(dbPath) {
  const target = dbPath || process.env.MOSS_DB_PATH || path.join(dataDir(), 'moss.db');
  if (target !== ':memory:') fs.mkdirSync(path.dirname(target), { recursive: true });
  const db = new DatabaseSync(target);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = OFF; PRAGMA busy_timeout = 4000;');
  // Very first schema (pre-auth, single-tenant) had no tenant_id/tenants: rebuild it before
  // applying the current schema, because SCHEMA's indexes reference tenant_id columns.
  try {
    const hasTenants = db.prepare("SELECT 1 AS x FROM sqlite_master WHERE type='table' AND name='tenants'").get();
    const contactCols = db.prepare('PRAGMA table_info(contacts)').all();
    if (contactCols.length && (!contactCols.some((c) => c.name === 'tenant_id') || !hasTenants)) {
      for (const table of ALL_TABLES) db.exec(`DROP TABLE IF EXISTS ${table}`);
    }
  } catch { /* a brand-new database has no tables yet */ }
  db.exec(SCHEMA);
  // One-time migration from the old single-tenant schema: rebuild everything.
  const cols = db.prepare('PRAGMA table_info(contacts)').all();
  if (cols.length && !cols.some((c) => c.name === 'tenant_id')) {
    dropAll(db);
    db.exec(SCHEMA);
  }
  // Multi-site columns on existing databases: attach conversations/contacts to a website.
  for (const table of ['contacts', 'conversations', 'orders']) {
    const info = db.prepare(`PRAGMA table_info(${table})`).all();
    const column = table === 'orders' ? 'site_key' : 'site_id';
    if (info.length && !info.some((c) => c.name === column)) {
      db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} TEXT DEFAULT NULL`);
    }
  }
  // Chat product orders: link an order to the conversation it was sent from and
  // keep the Ypay identifiers needed to reconcile notifications.
  const orderInfo = db.prepare('PRAGMA table_info(orders)').all();
  for (const [column, type] of [
    ['conversation_id', 'TEXT'], ['contact_id', 'TEXT'], ['ypay_trade_no', 'TEXT'],
    ['ypay_pid', 'TEXT'], ['paid_via', 'TEXT'],
  ]) {
    if (orderInfo.length && !orderInfo.some((c) => c.name === column)) {
      db.exec(`ALTER TABLE orders ADD COLUMN ${column} ${type} DEFAULT NULL`);
    }
  }
  // Product catalog is bound to a website: attach the catalog to each tenant's default
  // website (and adopt legacy unassigned products), so different websites can keep
  // their own products and prices.
  const productInfo = db.prepare('PRAGMA table_info(products)').all();
  if (productInfo.length && !productInfo.some((c) => c.name === 'site_id')) {
    db.exec('ALTER TABLE products ADD COLUMN site_id TEXT DEFAULT NULL');
  }
  const unassigned = db.prepare("SELECT id, tenant_id FROM products WHERE site_id IS NULL OR site_id=''").all();
  for (const row of unassigned) {
    const tenant = getTenantById(db, row.tenant_id);
    if (!tenant) continue;
    const site = listWebsites(db, row.tenant_id)[0] || ensureDefaultWebsite(db, tenant);
    if (site) db.prepare('UPDATE products SET site_id=? WHERE id=? AND tenant_id=?').run(site.id, row.id, row.tenant_id);
  }
  db.exec('CREATE INDEX IF NOT EXISTS idx_orders_conversation ON orders(tenant_id, conversation_id, created_at)');
  db.exec('CREATE INDEX IF NOT EXISTS idx_conversations_site ON conversations(tenant_id, site_id)');
  db.exec('CREATE INDEX IF NOT EXISTS idx_contacts_site ON contacts(tenant_id, site_id)');
  db.exec('CREATE INDEX IF NOT EXISTS idx_websites_tenant ON websites(tenant_id, created_at)');
  db.exec('CREATE INDEX IF NOT EXISTS idx_products_site ON products(tenant_id, site_id)');
  return db;
}

function dropAll(db) {
  db.exec('BEGIN');
  try {
    for (const table of ALL_TABLES) db.exec(`DROP TABLE IF EXISTS ${table}`);
    db.exec('COMMIT');
  } catch (err) {
    try { db.exec('ROLLBACK'); } catch { /* ignore */ }
    throw err;
  }
  db.exec(SCHEMA);
}

export function parseJson(value, fallback = null) {
  if (value === null || value === undefined || value === '') return fallback;
  try { return JSON.parse(value); } catch { return fallback; }
}

// ---------------------------------------------------------------------------
// Settings helpers. New signatures take tenantId; legacy two-arg forms are
// still accepted and resolve to the demo tenant for convenience.
// ---------------------------------------------------------------------------

export function getSettings(db, tenantId = DEMO_TENANT_ID) {
  const rows = db.prepare('SELECT key, value FROM settings WHERE tenant_id=?').all(tenantId);
  const out = {};
  for (const r of rows) out[r.key] = parseJson(r.value, r.value);
  return out;
}

export function getSection(db, tenantIdOrKey, maybeKey) {
  let tenantId = DEMO_TENANT_ID;
  let key = tenantIdOrKey;
  if (maybeKey !== undefined) { tenantId = tenantIdOrKey; key = maybeKey; }
  const row = db.prepare('SELECT value FROM settings WHERE tenant_id=? AND key=?').get(tenantId, key);
  if (!row) return key === 'workspace' || key === 'widget' || key === 'notifications' ? {} : {};
  return parseJson(row.value, {});
}

export function setSection(db, tenantIdOrKey, keyOrValue, maybeValue) {
  let tenantId = DEMO_TENANT_ID;
  let key = tenantIdOrKey;
  let value = keyOrValue;
  if (maybeValue !== undefined) { tenantId = tenantIdOrKey; key = keyOrValue; value = maybeValue; }
  db.prepare(`INSERT INTO settings (tenant_id, key, value) VALUES (?,?,?)
    ON CONFLICT(tenant_id, key) DO UPDATE SET value=excluded.value`)
    .run(tenantId, key, typeof value === 'string' ? value : JSON.stringify(value));
}

function defaultEmailSettings(tenantName) {
  return {
    enabled: true,
    host: '', port: 587, secure: false, user: '', passEnc: '',
    fromName: tenantName, fromEmail: '', replyTo: '',
    inboundToken: randomToken(16),
  };
}

function defaultAiSettings() {
  return {
    enabled: true, provider: 'local', baseUrl: '', model: '', apiKeyEnc: '',
    systemPrompt: '', autoReply: false, temperature: 0.4, maxTokens: 500,
  };
}

function defaultBillingSettings() {
  return {
    enabled: true, provider: 'ypay', currency: 'cny',
    secretKeyEnc: '', webhookSecretEnc: '',
    ypayPid: '', ypayGateway: 'https://ypay.rust.eu.org', ypayMerchantName: '',
    ypayPrivateKeyEnc: '', ypayPlatformPublicKey: '',
  };
}

// ---------------------------------------------------------------------------
// Demo seed
// ---------------------------------------------------------------------------

function seedDemoContent(db) {
  const t = DEMO_TENANT_ID;
  const world = { ...WORKSPACE, slug: DEMO_TENANT_SLUG, id: t };

  // Team roster: keep member ids stable for seeded conversations/assignees.
  for (const [idx, m] of TEAM.entries()) {
    const linkedUser = m.id === 'tm_lin' ? DEMO_USER_ID : null;
    db.prepare(`INSERT INTO tenant_members (id, tenant_id, user_id, name, email, role, color, online, status, created_at)
      VALUES (?,?,?,?,?,?,?,?,?,?)`).run(
      m.id, t, linkedUser, m.name, m.email, m.role, m.color, m.online ? 1 : 0, 'active',
      new Date(Date.now() - (10 - idx) * 86400000).toISOString(),
    );
  }

  const demoWebsite = ensureDefaultWebsite(db, t);
  const demoWebsiteId = demoWebsite ? demoWebsite.id : null;

  for (const c of CONTACTS) {
    const fromWeb = (c.channels || []).includes('网站聊天');
    db.prepare(`INSERT INTO contacts (id, tenant_id, name, email, phone, location, company, avatar_color, tags, channels,
      visitor_token, created_at, last_seen_at, note, lifetime_value, orders, site_id) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
      c.id, t, c.name, c.email || '', c.phone || '', c.location || '', c.company || '', c.avatar_color || '#4F6F5A',
      JSON.stringify(c.tags || []), JSON.stringify(c.channels || []), null,
      c.created_at, c.last_seen_at, c.note || '', c.lifetime_value || 0, c.orders || 0,
      fromWeb ? demoWebsiteId : null,
    );
  }

  for (const cv of CONVERSATIONS) {
    const channel = cv.channel || '网站聊天';
    // Seed conversations only carry message timestamps; derive conversation timestamps from them.
    const times = (cv.messages || []).map((m) => m.at).filter(Boolean).sort();
    const createdAt = cv.created_at || times[0] || new Date().toISOString();
    const lastAt = cv.last_message_at || times[times.length - 1] || createdAt;
    const updatedAt = cv.updated_at || lastAt;
    const resolvedAt = cv.resolved_at || (cv.status === 'resolved' ? lastAt : null);
    db.prepare(`INSERT INTO conversations (id, tenant_id, contact_id, subject, channel, status, priority, assignee, starred,
      tags, source_page, created_at, updated_at, last_message_at, resolved_at, ai_summary, ai_intent, sentiment, ai_suggestions, site_id)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
      cv.id, t, cv.contact_id, cv.subject || '', channel, cv.status || 'open', cv.priority || 'normal',
      cv.assignee || null, cv.starred ? 1 : 0, JSON.stringify(cv.tags || []), cv.source_page || '',
      createdAt, updatedAt, lastAt, resolvedAt,
      cv.ai_summary || '', cv.ai_intent || '', cv.sentiment || 'neutral', JSON.stringify(cv.ai_suggestions || []),
      channel === '网站聊天' ? demoWebsiteId : null,
    );
    for (const [i, m] of (cv.messages || []).entries()) {
      const authorType = m.author_type || 'visitor';
      const id = m.id || `${cv.id}_m${String(i + 1).padStart(2, '0')}`;
      db.prepare(`INSERT INTO messages (id, tenant_id, conversation_id, author_type, author_id, author_name, body, internal, created_at, read, meta)
        VALUES (?,?,?,?,?,?,?,?,?,?,?)`).run(
        id, t, cv.id, authorType, m.author_id || null, m.author_name || null, m.body || '',
        authorType === 'note' ? 1 : 0, m.at || cv.created_at, m.read === 0 ? 0 : 1, JSON.stringify(m.meta || {}),
      );
    }
  }

  for (const a of ARTICLES) {
    db.prepare(`INSERT INTO articles (id, tenant_id, title, excerpt, body, category, status, views, helpful, author, created_at, updated_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`).run(
      a.id, t, a.title, a.excerpt || '', a.body || '', a.category || '使用帮助', a.status || 'draft',
      a.views || 0, a.helpful || 0, a.author || '', a.created_at, a.updated_at || a.created_at,
    );
  }

  for (const a of AUTOMATIONS) {
    db.prepare(`INSERT INTO automations (id, tenant_id, name, description, trigger, steps, active, runs, conversion, icon)
      VALUES (?,?,?,?,?,?,?,?,?,?)`).run(
      a.id, t, a.name, a.description || '', a.trigger || '', JSON.stringify(a.steps || []),
      a.active ? 1 : 0, a.runs || 0, a.conversion || 0, a.icon || 'bolt',
    );
  }

  for (const c of CANNED) {
    db.prepare('INSERT INTO canned (id, tenant_id, title, shortcut, body, category) VALUES (?,?,?,?,?,?)')
      .run(c.id, t, c.title, c.shortcut || '', c.body || '', c.category || '通用');
  }

  for (const row of buildStats()) {
    db.prepare(`INSERT INTO stats (tenant_id, date, conversations, resolved, csat, first_response_sec, resolution_sec, channels, topics)
      VALUES (?,?,?,?,?,?,?,?,?)`).run(
      t, row.date, row.conversations, row.resolved, row.csat, row.first_response_sec, row.resolution_sec,
      JSON.stringify(row.channels), JSON.stringify(row.topics),
    );
  }

  setSection(db, t, 'workspace', world);
  setSection(db, t, 'widget', WIDGET_DEFAULTS);
  setSection(db, t, 'notifications', SETTINGS.notifications);
  setSection(db, t, 'email', defaultEmailSettings('野径咖啡'));
  setSection(db, t, 'ai', defaultAiSettings());
  setSection(db, t, 'billing', defaultBillingSettings());
}

function seedDemoBase(db) {
  db.prepare(`INSERT INTO tenants (id, name, slug, plan, description, color, accent, created_at)
    VALUES (?,?,?,?,?,?,?,?)`).run(
    DEMO_TENANT_ID, WORKSPACE.name, DEMO_TENANT_SLUG, WORKSPACE.plan || 'Growth',
    WORKSPACE.description || '', '#1F4D3E', '#E86745', new Date().toISOString(),
  );
  db.prepare('INSERT INTO users (id, name, email, password_hash, created_at) VALUES (?,?,?,?,?)').run(
    DEMO_USER_ID, '林可', 'lin@wildway.coffee', hashPassword('wildway123'), new Date().toISOString(),
  );
  seedDemoContent(db);
}

/** Full database reset: wipes every table (including sessions) and seeds the demo tenant. */
export function resetDatabase(db) {
  dropAll(db);
  db.exec('BEGIN');
  try {
    seedDemoBase(db);
    db.prepare("INSERT INTO meta (key, value) VALUES ('seedVersion', ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value")
      .run(SEED_VERSION);
    db.exec('COMMIT');
  } catch (err) {
    try { db.exec('ROLLBACK'); } catch { /* ignore */ }
    throw err;
  }
}

/** Reset one tenant's content while keeping accounts, sessions and teammates (for non-demo). */
export function resetTenantContent(db, tenantId) {
  if (tenantId === DEMO_TENANT_ID) {
    db.exec('BEGIN');
    try {
      // push_devices is kept on purpose: device tokens survive a content reset.
      for (const table of ['websites', 'contacts', 'conversations', 'messages', 'attachments', 'articles', 'automations', 'canned', 'stats', 'settings', 'products', 'orders', 'email_outbox', 'tenant_members', 'ai_events', 'push_events']) {
        db.prepare(`DELETE FROM ${table} WHERE tenant_id=?`).run(tenantId);
      }
      // Keep the demo login account bound to a fresh tm_lin membership row.
      seedDemoContent(db);
      db.exec('COMMIT');
    } catch (err) {
      try { db.exec('ROLLBACK'); } catch { /* ignore */ }
      throw err;
    }
    return;
  }
  db.exec('BEGIN');
  try {
    // push_devices is kept on purpose: device tokens survive a content reset.
    for (const table of ['websites', 'contacts', 'conversations', 'messages', 'attachments', 'articles', 'automations', 'canned', 'stats', 'settings', 'products', 'orders', 'email_outbox', 'ai_events', 'push_events']) {
      db.prepare(`DELETE FROM ${table} WHERE tenant_id=?`).run(tenantId);
    }
    const tenant = db.prepare('SELECT * FROM tenants WHERE id=?').get(tenantId);
    if (tenant) {
      writeNewTenantDefaults(db, tenant, null);
      ensureDefaultWebsite(db, tenant);
    }
    db.exec('COMMIT');
  } catch (err) {
    try { db.exec('ROLLBACK'); } catch { /* ignore */ }
    throw err;
  }
}

// ---------------------------------------------------------------------------
// New tenants (register / create workspace)
// ---------------------------------------------------------------------------

function writeNewTenantDefaults(db, tenant, ownerName) {
  const t = tenant.id;
  setSection(db, t, 'workspace', {
    id: t, name: tenant.name, slug: tenant.slug, plan: tenant.plan || 'Starter',
    timezone: 'Asia/Shanghai', language: '简体中文', replyTime: '通常几分钟内回复',
    description: tenant.description || '',
  });
  setSection(db, t, 'widget', {
    color: '#1F4D3E', accent: '#E86745',
    greeting: '嗨，需要帮忙吗？',
    introTitle: `嗨，我是${ownerName || tenant.name}的在线助手`,
    introText: '我们会在看到消息后尽快回复。想咨询产品、订单，还是需要售后支持？',
    autoReply: '收到，我们已经收到你的消息，会尽快回复你。',
    quickReplies: ['产品咨询', '订单查询', '售后支持'],
    offlineText: '现在是非工作时间，留言后我们会在下一个工作日尽快回复你。',
    showBranding: true,
  });
  setSection(db, t, 'notifications', { desktop: true, emailDigest: false });
  setSection(db, t, 'email', defaultEmailSettings(tenant.name));
  setSection(db, t, 'ai', defaultAiSettings());
  setSection(db, t, 'billing', defaultBillingSettings());

  // A small starter kit so a brand-new workspace isn't a blank screen.
  const starterCanned = [
    { title: '欢迎语', shortcut: 'hi', body: `你好呀，欢迎来到${tenant.name}。有什么可以帮你？`, category: '通用' },
    { title: '订单查询', shortcut: 'order', body: '我这边帮你查一下订单进度：请把订单号发给我，我马上帮你看。', category: '订单' },
    { title: '结束语', shortcut: 'bye', body: '没问题～如果之后还有任何问题，随时回到这里找我们。', category: '通用' },
  ];
  for (const c of starterCanned) {
    db.prepare('INSERT INTO canned (id, tenant_id, title, shortcut, body, category) VALUES (?,?,?,?,?,?)')
      .run(newId('can'), t, c.title, c.shortcut, c.body, c.category);
  }
  const welcome = AUTOMATIONS.find((a) => a.id === 'au_welcome');
  if (welcome) {
    db.prepare(`INSERT INTO automations (id, tenant_id, name, description, trigger, steps, active, runs, conversion, icon)
      VALUES (?,?,?,?,?,?,?,?,?,?)`).run(
      newId('au'), t, welcome.name, welcome.description || '', welcome.trigger || '', JSON.stringify(welcome.steps || []),
      1, 0, 0, welcome.icon || 'sparkles',
    );
  }
}

export function createTenantForUser(db, userId, { name, slug, description = '' }) {
  const user = db.prepare('SELECT * FROM users WHERE id=?').get(userId);
  if (!user) throw Object.assign(new Error('用户不存在'), { status: 404 });
  const id = newId('t');
  const now = new Date().toISOString();
  db.prepare('INSERT INTO tenants (id, name, slug, plan, description, color, accent, created_at) VALUES (?,?,?,?,?,?,?,?)')
    .run(id, String(name).trim(), slug, 'Starter', String(description || '').trim(), '#1F4D3E', '#E86745', now);
  const tenant = db.prepare('SELECT * FROM tenants WHERE id=?').get(id);
  const memberId = newId('tm');
  const palette = ['#1F4D3E', '#C46D45', '#3E6F8A', '#8B7B3E', '#6E8F7A', '#A3746B'];
  const color = palette[Math.floor(Math.random() * palette.length)];
  db.prepare(`INSERT INTO tenant_members (id, tenant_id, user_id, name, email, role, color, online, status, created_at)
    VALUES (?,?,?,?,?,?,?,?,?,?)`).run(memberId, id, userId, user.name, user.email, '管理员', color, 1, 'active', now);
  db.prepare('UPDATE users SET name=? WHERE id=?').run(user.name, userId);
  writeNewTenantDefaults(db, tenant, user.name);
  ensureDefaultWebsite(db, tenant);
  return { tenant, member: db.prepare('SELECT * FROM tenant_members WHERE id=?').get(memberId) };
}

export function ensureSeeded(db) {
  const count = db.prepare('SELECT COUNT(*) AS n FROM tenants').get().n;
  const meta = db.prepare("SELECT value FROM meta WHERE key='seedVersion'").get();
  if (!count || !meta || meta.value !== SEED_VERSION) {
    resetDatabase(db);
  }
}

export function getTenantBySlug(db, slug) {
  return db.prepare('SELECT * FROM tenants WHERE slug=?').get(String(slug || '').trim()) || null;
}

export function getTenantById(db, id) {
  return db.prepare('SELECT * FROM tenants WHERE id=?').get(id) || null;
}

// ---------------------------------------------------------------------------
// Websites (multi-site): every tenant owns at least one website. Public widget
// and site APIs resolve a website by its globally unique `key` (falling back to
// the tenant slug for backwards compatibility).
// ---------------------------------------------------------------------------

export const WEBSITE_WIDGET_FIELDS = [
  'brandName', 'color', 'accent', 'greeting', 'introTitle', 'introText',
  'quickReplies', 'autoReply', 'offlineText', 'showBranding',
];
export const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;
export const WEBSITE_KEY_RE = /^[a-z0-9][a-z0-9-]{1,31}$/;

function cleanWidgetText(value, max) {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

/**
 * Validate and clean a widget override object for a website.
 * Empty strings / null / empty arrays mean "no override" and are dropped.
 * Throws a 400 error when color/accent is not `#RRGGBB`.
 */
export function cleanWebsiteWidget(input) {
  const src = input && typeof input === 'object' && !Array.isArray(input) ? input : {};
  const out = {};
  const text = (key, max) => {
    if (!(key in src)) return;
    const v = cleanWidgetText(src[key], max);
    if (v) out[key] = v;
  };
  text('brandName', 40);
  for (const key of ['color', 'accent']) {
    if (!(key in src)) continue;
    const raw = typeof src[key] === 'string' ? src[key].trim() : '';
    if (!raw) continue;
    if (!HEX_COLOR_RE.test(raw)) {
      throw Object.assign(new Error('颜色格式不正确，应为 #RRGGBB'), { status: 400, code: 'INVALID_COLOR' });
    }
    out[key] = raw;
  }
  text('greeting', 80);
  text('introTitle', 40);
  text('introText', 160);
  text('autoReply', 220);
  text('offlineText', 160);
  if ('quickReplies' in src) {
    const list = Array.isArray(src.quickReplies) ? src.quickReplies : [];
    const cleaned = list.map((x) => cleanWidgetText(x, 24)).filter(Boolean).slice(0, 4);
    if (cleaned.length) out.quickReplies = cleaned;
  }
  if ('showBranding' in src && typeof src.showBranding === 'boolean') out.showBranding = src.showBranding;
  return out;
}

/** Merge a website's widget override on top of the base (tenant) widget settings. */
export function mergeWidget(base = {}, override = {}) {
  let ov = override;
  if (typeof ov === 'string') ov = parseJson(ov, {});
  const clean = ov && typeof ov === 'object' && !Array.isArray(ov) ? ov : {};
  const out = { ...(base || {}) };
  for (const key of WEBSITE_WIDGET_FIELDS) {
    if (!(key in clean)) continue;
    const v = clean[key];
    if (v === '' || v === null || v === undefined) continue;
    if (Array.isArray(v) && !v.length) continue;
    out[key] = v;
  }
  return out;
}

/** Suggest a website key from a display name (`site-<4 hex>` when nothing usable). */
export function websiteKeyFromName(name) {
  const base = String(name || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);
  if (base.length >= 2) return base;
  return `site-${randomToken(2)}`;
}

/** Ensure a tenant has its default website (keyed by the tenant slug) and return it. */
export function ensureDefaultWebsite(db, tenant) {
  const t = typeof tenant === 'string' ? getTenantById(db, tenant) : tenant;
  if (!t) return null;
  const existing = db.prepare('SELECT * FROM websites WHERE tenant_id=? AND key=? ORDER BY created_at ASC, id ASC LIMIT 1').get(t.id, t.slug);
  if (existing) return existing;

  const isDemo = t.id === DEMO_TENANT_ID || t.slug === DEMO_TENANT_SLUG;
  const idBase = isDemo ? 'ws_wildway' : `ws_${t.slug}`;
  let id = idBase;
  for (let n = 1; db.prepare('SELECT 1 AS x FROM websites WHERE id=?').get(id); n += 1) id = `${idBase}_${n}`;
  let key = t.slug;
  for (let n = 1; db.prepare('SELECT 1 AS x FROM websites WHERE key=?').get(key)
    || db.prepare('SELECT 1 AS x FROM tenants WHERE slug=? AND id<>?').get(key, t.id); n += 1) {
    key = `${t.slug}-${n}`;
  }
  const now = new Date().toISOString();
  db.prepare(`INSERT INTO websites (id, tenant_id, name, key, domain, description, widget, created_at, updated_at)
    VALUES (?,?,?,?,?,?,?,?,?)`).run(
    id, t.id, isDemo ? '野径咖啡官网' : `${t.name} 官网`, key, '', isDemo ? '品牌官网与烘焙商城' : '', '{}', now, now,
  );
  return db.prepare('SELECT * FROM websites WHERE id=?').get(id);
}

/** List a tenant's websites: default website first, then by creation time. */
export function listWebsites(db, tenantId) {
  const tenant = getTenantById(db, tenantId);
  const slug = tenant ? tenant.slug : '';
  const rows = db.prepare('SELECT * FROM websites WHERE tenant_id=?').all(tenantId);
  rows.sort((a, b) => {
    const da = a.key === slug ? 0 : 1;
    const dbv = b.key === slug ? 0 : 1;
    if (da !== dbv) return da - dbv;
    const byTime = String(a.created_at || '').localeCompare(String(b.created_at || ''));
    return byTime || String(a.id).localeCompare(String(b.id));
  });
  return rows;
}

export function getWebsiteByKey(db, key) {
  return db.prepare('SELECT * FROM websites WHERE key=?').get(String(key || '').trim()) || null;
}

export function getWebsiteById(db, tenantId, id) {
  return db.prepare('SELECT * FROM websites WHERE tenant_id=? AND id=?').get(tenantId, id) || null;
}
