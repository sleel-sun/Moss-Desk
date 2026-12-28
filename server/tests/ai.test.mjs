// server/tests/ai.test.mjs
// 仅使用 Node 内置模块；不访问外网（fetch 全部注入 mock）；不启动服务。
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import {
  buildAiPayload,
  getAiConfig,
  getPublicAiSettings,
  testAiConnection,
  generateReply,
  generateAutoReply,
  generateAiPayload,
} from '../ai.js';

// ---------- 测试夹具 ----------

function createDb() {
  const db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE tenants (id TEXT PRIMARY KEY, name TEXT, slug TEXT);
    CREATE TABLE settings (tenant_id TEXT NOT NULL, key TEXT NOT NULL, value TEXT, PRIMARY KEY (tenant_id, key));
    CREATE TABLE contacts (id TEXT PRIMARY KEY, tenant_id TEXT, name TEXT, email TEXT, company TEXT, location TEXT, tags TEXT DEFAULT '[]');
    CREATE TABLE conversations (id TEXT PRIMARY KEY, tenant_id TEXT, contact_id TEXT, subject TEXT, channel TEXT, ai_summary TEXT DEFAULT '', ai_intent TEXT DEFAULT '', sentiment TEXT DEFAULT '', ai_suggestions TEXT DEFAULT '[]');
    CREATE TABLE messages (id TEXT PRIMARY KEY, tenant_id TEXT, conversation_id TEXT, author_type TEXT, author_name TEXT, body TEXT, created_at TEXT, meta TEXT DEFAULT '{}');
    CREATE TABLE articles (id TEXT PRIMARY KEY, tenant_id TEXT, title TEXT, excerpt TEXT, body TEXT, status TEXT, category TEXT, views INTEGER DEFAULT 0, updated_at TEXT);
    CREATE TABLE ai_events (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, conversation_id TEXT, provider TEXT, model TEXT, ok INTEGER DEFAULT 0, error TEXT, latency_ms INTEGER DEFAULT 0, created_at TEXT);
  `);
  db.prepare('INSERT INTO tenants (id, name, slug) VALUES (?, ?, ?)').run('t1', '野径咖啡', 'wildway');
  db.prepare('INSERT INTO tenants (id, name, slug) VALUES (?, ?, ?)').run('t2', '别家咖啡', 'other');
  db.prepare('INSERT INTO contacts (id, tenant_id, name, email, company, location, tags) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run('ct1', 't1', '周予安', 'zhou@example.com', '自由职业', '上海', JSON.stringify(['手冲爱好者', '复购客']));
  db.prepare('INSERT INTO contacts (id, tenant_id, name, email) VALUES (?, ?, ?, ?)').run('ct2', 't2', '别家客户', 'other@example.com');
  db.prepare('INSERT INTO conversations (id, tenant_id, contact_id, subject, channel) VALUES (?, ?, ?, ?, ?)')
    .run('cv1', 't1', 'ct1', '手冲研磨度怎么选？', '网站聊天');
  db.prepare('INSERT INTO conversations (id, tenant_id, contact_id, subject, channel) VALUES (?, ?, ?, ?, ?)')
    .run('cv2', 't2', 'ct2', '别家会话', '网站聊天');
  const msg = db.prepare('INSERT INTO messages (id, tenant_id, conversation_id, author_type, author_name, body, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)');
  msg.run('m1', 't1', 'cv1', 'visitor', '周予安', '你好，手冲研磨度怎么选？', '2026-01-01T00:00:00.000Z');
  msg.run('m2', 't1', 'cv1', 'agent', '林可', '建议从中等偏细开始。', '2026-01-01T00:01:00.000Z');
  msg.run('m3', 't1', 'cv1', 'visitor', '周予安', '那水温多少合适？', '2026-01-01T00:02:00.000Z');
  msg.run('m4', 't1', 'cv1', 'note', '林可', '内部备注：客户是复购客，不要外发', '2026-01-01T00:03:00.000Z');
  msg.run('m5', 't2', 'cv2', 'visitor', '别家客户', '别家租户的消息', '2026-01-01T00:04:00.000Z');
  const art = db.prepare('INSERT INTO articles (id, tenant_id, title, excerpt, body, status, category, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
  for (let i = 1; i <= 8; i += 1) {
    art.run(`pub${i}`, 't1', `已发布文章 ${i}`, `摘要 ${i}`, `正文 ${i}`, 'published', '测试', `2026-01-0${i}T00:00:00.000Z`);
  }
  art.run('draft1', 't1', '草稿文章不应出现', '草稿摘要', '草稿正文', 'draft', '测试', '2026-02-01T00:00:00.000Z');
  art.run('other1', 't2', '别家文章不应出现', '别家摘要', '别家正文', 'published', '测试', '2026-02-02T00:00:00.000Z');
  return db;
}

function setAi(db, tenantId, value) {
  db.prepare(`INSERT INTO settings (tenant_id, key, value) VALUES (?, 'ai', ?)
    ON CONFLICT(tenant_id, key) DO UPDATE SET value = excluded.value`)
    .run(tenantId, JSON.stringify(value));
}

function aiEvents(db) {
  return db.prepare('SELECT * FROM ai_events ORDER BY rowid ASC').all();
}

function lastEvent(db) {
  return db.prepare('SELECT * FROM ai_events ORDER BY rowid DESC LIMIT 1').get();
}

function jsonResponse(payload, status = 200) {
  const body = typeof payload === 'string' ? payload : JSON.stringify(payload);
  return { ok: status >= 200 && status < 300, status, text: async () => body };
}

function openaiResponse(text, usage = { prompt_tokens: 12, completion_tokens: 4, total_tokens: 16 }) {
  return jsonResponse({ id: 'cmpl-test', choices: [{ index: 0, message: { role: 'assistant', content: text } }], usage });
}

function anthropicResponse(text, usage = { input_tokens: 11, output_tokens: 4 }) {
  return jsonResponse({ id: 'msg-test', type: 'message', role: 'assistant', content: [{ type: 'text', text }], usage });
}

function createRecorder(handler) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    const call = { url: String(url), method: init?.method, headers: init?.headers || {}, rawBody: init?.body, body: null };
    try {
      call.body = init?.body ? JSON.parse(init.body) : null;
    } catch {
      call.body = null;
    }
    calls.push(call);
    return handler(call, calls.length);
  };
  fetchImpl.calls = calls;
  return fetchImpl;
}

function localContext(db, conversationId = 'cv1') {
  const row = db.prepare('SELECT * FROM conversations WHERE id = ?').get(conversationId);
  const messages = db.prepare('SELECT * FROM messages WHERE conversation_id = ? ORDER BY created_at ASC, id ASC').all(conversationId);
  const contact = db.prepare('SELECT * FROM contacts WHERE id = ?').get(row.contact_id);
  return { row, messages, contact };
}

function usageIsComplete(usage) {
  return usage && typeof usage.promptTokens === 'number' && typeof usage.completionTokens === 'number'
    && typeof usage.totalTokens === 'number' && usage.totalTokens === usage.promptTokens + usage.completionTokens;
}

const UNCONFIGURED_FETCH = () => Promise.reject(new Error('未配置时不应发起 fetch'));

// ---------- 1. buildAiPayload 回归 ----------

test('buildAiPayload：保留旧同步本地行为与返回结构', () => {
  const db = createDb();
  const { row, messages, contact } = localContext(db);
  const payload = buildAiPayload(row, messages, contact);

  assert.deepEqual(Object.keys(payload).sort(), ['generatedAt', 'generatedBy', 'intent', 'intentKey', 'messageCount', 'sentiment', 'suggestions', 'summary'].sort());
  assert.equal(payload.messageCount, 4);
  assert.equal(payload.intentKey, 'product');
  assert.match(payload.intent, /产品咨询/);
  assert.equal(payload.sentiment, 'neutral');
  assert.ok(Array.isArray(payload.suggestions) && payload.suggestions.length === 3);
  payload.suggestions.forEach((s) => assert.equal(typeof s, 'string'));
  assert.match(payload.summary, /手冲研磨度怎么选/);
  assert.match(payload.summary, /那水温多少合适/);
  assert.match(payload.summary, /客户在等待回复/);
  assert.equal(payload.generatedBy, 'Moss Copilot · 本地规则引擎');
  assert.equal(Number.isNaN(Date.parse(payload.generatedAt)), false);

  // 已保存的 AI 结果优先
  const saved = buildAiPayload(
    { ...row, ai_summary: '已保存的摘要', ai_intent: '已保存的意图', ai_suggestions: JSON.stringify(['已保存建议一', '已保存建议二']), sentiment: 'positive' },
    messages,
    contact,
  );
  assert.equal(saved.summary, '已保存的摘要');
  assert.equal(saved.intent, '已保存的意图');
  assert.deepEqual(saved.suggestions, ['已保存建议一', '已保存建议二']);
  assert.equal(saved.sentiment, 'positive');

  // 无访客消息：仍可 summarize，不抛错
  const onlyAgent = buildAiPayload(row, [messages[1]], contact);
  assert.match(onlyAgent.summary, /客服已主动发起/);
  const empty = buildAiPayload(row, [], null);
  assert.equal(empty.messageCount, 0);
  assert.ok(Array.isArray(empty.suggestions) && empty.suggestions.length === 3);
});

// ---------- 2. getAiConfig / getPublicAiSettings ----------

test('getAiConfig：缺省配置与 local 回退', () => {
  const db = createDb();
  const config = getAiConfig(db, 't1', { env: {} });
  assert.equal(config.enabled, true);
  assert.equal(config.provider, 'local');
  assert.equal(config.configuredProvider, 'local');
  assert.equal(config.baseUrl, '');
  assert.equal(config.model, 'local-rules');
  assert.equal(config.autoReply, false);
  assert.equal(config.temperature, 0.4);
  assert.equal(config.maxTokens, 500);
  assert.equal(config.apiKey, '');
  assert.equal(config.source, 'none');
  assert.match(config.systemPrompt, /客服/);

  const pub = getPublicAiSettings(db, 't1', { env: {} });
  assert.deepEqual(Object.keys(pub).sort(), [
    'apiKeySet', 'autoReply', 'baseUrl', 'effectiveProvider', 'enabled', 'maxTokens', 'model', 'provider', 'source', 'systemPrompt', 'temperature',
  ].sort());
  assert.equal(pub.enabled, true);
  assert.equal(pub.provider, 'local');
  assert.equal(pub.effectiveProvider, 'local');
  assert.equal(pub.apiKeySet, false);
  assert.equal(pub.source, 'none');
  assert.equal('apiKey' in pub, false);
  assert.equal('apiKeyEnc' in pub, false);
});

test('getAiConfig：env 回退、原始 provider 回显与 effectiveProvider 脱敏', () => {
  const db = createDb();

  // 保存 provider=openai，无 apiKeyEnc，env 有 OPENAI_API_KEY → 生效 openai
  setAi(db, 't1', { provider: 'openai', baseUrl: 'https://llm.example.test/v1', model: 'gpt-test' });
  let config = getAiConfig(db, 't1', { env: { OPENAI_API_KEY: 'sk-env-openai' } });
  assert.equal(config.provider, 'openai');
  assert.equal(config.configuredProvider, 'openai');
  assert.equal(config.apiKey, 'sk-env-openai');
  assert.equal(config.source, 'env');
  let pub = getPublicAiSettings(db, 't1', { env: { OPENAI_API_KEY: 'sk-env-openai' } });
  assert.equal(pub.provider, 'openai');
  assert.equal(pub.effectiveProvider, 'openai');
  assert.equal(pub.apiKeySet, true);
  assert.equal(pub.source, 'env');
  assert.equal(JSON.stringify(pub).includes('sk-env-openai'), false);

  // 保存 provider=anthropic 但 env 只有 OPENAI_API_KEY → 不误用，回退 local；回显 provider 仍为 anthropic
  setAi(db, 't2', { provider: 'anthropic' });
  config = getAiConfig(db, 't2', { env: { OPENAI_API_KEY: 'sk-openai-only' } });
  assert.equal(config.provider, 'local');
  assert.equal(config.configuredProvider, 'anthropic');
  assert.equal(config.apiKey, '');
  assert.equal(config.source, 'none');
  pub = getPublicAiSettings(db, 't2', { env: { OPENAI_API_KEY: 'sk-openai-only' } });
  assert.equal(pub.provider, 'anthropic');
  assert.equal(pub.effectiveProvider, 'local');
  assert.equal(pub.apiKeySet, false);
  assert.equal(pub.source, 'none');
  assert.equal('sk-openai-only' in pub, false);
  assert.equal(JSON.stringify(pub).includes('sk-openai-only'), false);

  // env 有 ANTHROPIC_API_KEY → 生效 anthropic，默认 baseUrl/model
  config = getAiConfig(db, 't2', { env: { ANTHROPIC_API_KEY: 'sk-ant-env' } });
  assert.equal(config.provider, 'anthropic');
  assert.equal(config.baseUrl, 'https://api.anthropic.com');
  assert.equal(config.model, 'claude-3-5-haiku-latest');
  assert.equal(config.apiKey, 'sk-ant-env');
  assert.equal(config.source, 'env');
});

test('getAiConfig：settings 加密密钥优先于 env，且不泄露', () => {
  const db = createDb();
  setAi(db, 't1', { provider: 'openai', apiKeyEnc: 'enc:v1:abc' });
  const decrypt = (value) => {
    assert.equal(value, 'enc:v1:abc');
    return 'sk-from-settings';
  };
  const config = getAiConfig(db, 't1', { env: { OPENAI_API_KEY: 'sk-env-openai' }, decrypt });
  assert.equal(config.provider, 'openai');
  assert.equal(config.apiKey, 'sk-from-settings');
  assert.equal(config.source, 'settings');

  const pub = getPublicAiSettings(db, 't1', { env: { OPENAI_API_KEY: 'sk-env-openai' }, decrypt });
  assert.equal(pub.provider, 'openai');
  assert.equal(pub.effectiveProvider, 'openai');
  assert.equal(pub.apiKeySet, true);
  assert.equal(pub.source, 'settings');
  const serialized = JSON.stringify(pub);
  assert.equal(serialized.includes('sk-from-settings'), false);
  assert.equal(serialized.includes('sk-env-openai'), false);
  assert.equal(serialized.includes('enc:v1:abc'), false);

  // 解密器不可用 → 不误把密文当 key，回退 local
  const configNoDecrypt = getAiConfig(db, 't1', { env: {}, decrypt: null });
  assert.equal(configNoDecrypt.apiKey, '');
  assert.equal(configNoDecrypt.provider, 'local');
  assert.equal(configNoDecrypt.source, 'none');
  const pubNoDecrypt = getPublicAiSettings(db, 't1', { env: {}, decrypt: null });
  assert.equal(pubNoDecrypt.provider, 'openai');
  assert.equal(pubNoDecrypt.effectiveProvider, 'local');
  assert.equal(pubNoDecrypt.apiKeySet, false);
});

test('getAiConfig：开关/数值规范化与未知 provider', () => {
  const db = createDb();
  setAi(db, 't1', { provider: 'gemini', autoReply: true, enabled: false, temperature: 1.2, maxTokens: 1200 });
  let config = getAiConfig(db, 't1', { env: {} });
  assert.equal(config.enabled, false);
  assert.equal(config.configuredProvider, 'local');
  assert.equal(config.provider, 'local');
  assert.equal(config.autoReply, true);
  assert.equal(config.temperature, 1.2);
  assert.equal(config.maxTokens, 1200);

  setAi(db, 't1', { temperature: 9, maxTokens: 999999 });
  config = getAiConfig(db, 't1', { env: {} });
  assert.equal(config.temperature, 2);
  assert.equal(config.maxTokens, 8192);

  setAi(db, 't1', { temperature: -3, maxTokens: 0 });
  config = getAiConfig(db, 't1', { env: {} });
  assert.equal(config.temperature, 0);
  assert.equal(config.maxTokens, 1);
  assert.equal(config.enabled, true);
  assert.equal(config.autoReply, false);
});

test('getAiConfig：使用真实 server/secrets.js 解密（模块未就绪时跳过）', async (t) => {
  let secrets;
  try {
    secrets = await import('../secrets.js');
  } catch {
    secrets = null;
  }
  if (!secrets || typeof secrets.encryptSecret !== 'function' || typeof secrets.decryptSecret !== 'function') {
    t.skip('server/secrets.js 尚未就绪');
    return;
  }
  let encrypted;
  try {
    encrypted = await secrets.encryptSecret('sk-real-secret');
  } catch (error) {
    t.skip(`server/secrets.js 尚不稳定：${error.message}`);
    return;
  }
  assert.equal(typeof encrypted, 'string');
  const db = createDb();
  setAi(db, 't1', { provider: 'openai', apiKeyEnc: encrypted });
  const config = getAiConfig(db, 't1', { env: {} });
  assert.equal(config.provider, 'openai');
  assert.equal(config.apiKey, 'sk-real-secret');
  assert.equal(config.source, 'settings');
  const pub = getPublicAiSettings(db, 't1', { env: {} });
  assert.equal(pub.effectiveProvider, 'openai');
  assert.equal(pub.apiKeySet, true);
  assert.equal(JSON.stringify(pub).includes('sk-real-secret'), false);
  assert.equal(JSON.stringify(pub).includes(encrypted), false);
});

// ---------- 3. testAiConnection：协议、解析、事件 ----------

test('testAiConnection：OpenAI 协议 URL/请求头/请求体/解析/usage/事件', async () => {
  const db = createDb();
  setAi(db, 't1', {
    provider: 'openai',
    baseUrl: 'https://llm.example.test/v1/',
    apiKeyEnc: 'enc:v1:openai',
    model: 'gpt-test',
    systemPrompt: '你是自定义客服提示词。',
    temperature: 0.2,
    maxTokens: 300,
  });
  const decrypt = () => 'sk-openai-secret';
  const fetchImpl = createRecorder(() => openaiResponse('连接成功'));

  const result = await testAiConnection({ db, tenantId: 't1', env: { OPENAI_API_KEY: 'sk-env' }, decrypt, fetchImpl });

  assert.equal(fetchImpl.calls.length, 1);
  const call = fetchImpl.calls[0];
  assert.equal(call.url, 'https://llm.example.test/v1/chat/completions');
  assert.equal(call.method, 'POST');
  assert.equal(call.headers['Content-Type'], 'application/json');
  assert.equal(call.headers.Authorization, 'Bearer sk-openai-secret');
  assert.equal(call.headers['x-api-key'], undefined);
  assert.equal(call.body.model, 'gpt-test');
  assert.equal(call.body.temperature, 0.2);
  assert.equal(call.body.max_tokens, 300);
  assert.equal(call.body.messages.length, 2);
  assert.equal(call.body.messages[0].role, 'system');
  // 连接测试使用固定的测试提示词，不依赖也不泄露租户保存的 systemPrompt
  assert.equal(call.body.messages[0].content, '你是一个连接测试助手。');
  assert.equal(call.body.messages[0].content.includes('你是自定义客服提示词'), false);
  assert.equal(call.body.messages[1].role, 'user');
  assert.match(call.body.messages[1].content, /连接成功/);

  assert.equal(result.ok, true);
  assert.equal(result.text, '连接成功');
  assert.equal(result.provider, 'openai');
  assert.equal(result.model, 'gpt-test');
  assert.equal(typeof result.latencyMs, 'number');
  assert.ok(result.latencyMs >= 0);
  assert.deepEqual(result.usage, { promptTokens: 12, completionTokens: 4, totalTokens: 16 });

  const events = aiEvents(db);
  assert.equal(events.length, 1);
  assert.equal(events[0].tenant_id, 't1');
  assert.equal(events[0].conversation_id, null);
  assert.equal(events[0].provider, 'openai');
  assert.equal(events[0].model, 'gpt-test');
  assert.equal(events[0].ok, 1);
  assert.equal(events[0].error, null);
  assert.ok(Number.isInteger(events[0].latency_ms) && events[0].latency_ms >= 0);
  assert.equal(Number.isNaN(Date.parse(events[0].created_at)), false);

  const pub = getPublicAiSettings(db, 't1', { env: {}, decrypt });
  assert.equal(pub.provider, 'openai');
  assert.equal(pub.effectiveProvider, 'openai');
  assert.equal(pub.apiKeySet, true);
  assert.equal(pub.source, 'settings');
  assert.equal(JSON.stringify(pub).includes('sk-openai-secret'), false);
});

test('testAiConnection：Anthropic 协议 system 独立字段、请求头与解析', async () => {
  const db = createDb();
  setAi(db, 't1', { provider: 'anthropic', baseUrl: 'https://anthropic.example.test', apiKeyEnc: 'enc:v1:ant', model: 'claude-test' });
  const decrypt = () => 'sk-ant-secret';
  const fetchImpl = createRecorder(() => anthropicResponse('连接成功。'));

  const result = await testAiConnection({ db, tenantId: 't1', env: {}, decrypt, fetchImpl });

  assert.equal(fetchImpl.calls.length, 1);
  const call = fetchImpl.calls[0];
  assert.equal(call.url, 'https://anthropic.example.test/messages');
  assert.equal(call.method, 'POST');
  assert.equal(call.headers['Content-Type'], 'application/json');
  assert.equal(call.headers['x-api-key'], 'sk-ant-secret');
  assert.equal(call.headers['anthropic-version'], '2023-06-01');
  assert.equal(call.headers.Authorization, undefined);
  assert.equal(call.body.model, 'claude-test');
  assert.equal(call.body.max_tokens, 500);
  assert.equal(call.body.temperature, 0.4);
  assert.equal(typeof call.body.system, 'string');
  assert.equal(call.body.system, '你是一个连接测试助手。');
  assert.equal(Array.isArray(call.body.messages), true);
  assert.equal(call.body.messages.length, 1);
  assert.equal(call.body.messages[0].role, 'user');
  assert.match(call.body.messages[0].content, /连接成功/);
  assert.equal(JSON.stringify(call.body.messages).includes('system'), false);

  assert.equal(result.ok, true);
  assert.equal(result.text, '连接成功。');
  assert.equal(result.provider, 'anthropic');
  assert.equal(result.model, 'claude-test');
  assert.deepEqual(result.usage, { promptTokens: 11, completionTokens: 4, totalTokens: 15 });

  const event = lastEvent(db);
  assert.equal(event.conversation_id, null);
  assert.equal(event.provider, 'anthropic');
  assert.equal(event.model, 'claude-test');
  assert.equal(event.ok, 1);
});

test('testAiConnection：overrides 覆盖与 provider 切换时默认 baseUrl/model', async () => {
  // 无任何设置：全靠 overrides
  const db = createDb();
  const fetchImpl = createRecorder((call) => {
    if (call.url.includes('/messages')) return anthropicResponse('连接成功');
    return openaiResponse('连接成功');
  });

  let result = await testAiConnection({
    db,
    tenantId: 't1',
    env: {},
    fetchImpl,
    overrides: { provider: 'openai', apiKey: 'sk-override', baseUrl: 'https://override.example.test/v1', model: 'gpt-override' },
  });
  assert.equal(fetchImpl.calls[0].url, 'https://override.example.test/v1/chat/completions');
  assert.equal(fetchImpl.calls[0].headers.Authorization, 'Bearer sk-override');
  assert.equal(fetchImpl.calls[0].body.model, 'gpt-override');
  assert.equal(result.provider, 'openai');
  assert.equal(result.model, 'gpt-override');

  // 未保存设置 → 公开设置仍为 local / 未配置，overrides 不被持久化
  const pub = getPublicAiSettings(db, 't1', { env: {} });
  assert.equal(pub.provider, 'local');
  assert.equal(pub.effectiveProvider, 'local');
  assert.equal(pub.apiKeySet, false);
  assert.equal(pub.source, 'none');
  assert.equal(JSON.stringify(pub).includes('sk-override'), false);

  // 切到 anthropic 且不给 baseUrl/model → 用 anthropic 默认端点（官方 host 特例 /v1/messages）
  result = await testAiConnection({
    db,
    tenantId: 't1',
    env: {},
    fetchImpl,
    overrides: { provider: 'anthropic', apiKey: 'sk-ant-override' },
  });
  assert.equal(fetchImpl.calls[1].url, 'https://api.anthropic.com/v1/messages');
  assert.equal(fetchImpl.calls[1].headers['x-api-key'], 'sk-ant-override');
  assert.equal(fetchImpl.calls[1].body.model, 'claude-3-5-haiku-latest');
  assert.equal(result.provider, 'anthropic');
  assert.equal(result.model, 'claude-3-5-haiku-latest');

  // 已保存 openai baseUrl，但 override 切到 anthropic → 不回用 openai 的 baseUrl/model/key
  setAi(db, 't1', {
    provider: 'openai',
    baseUrl: 'https://llm.example.test/v1',
    apiKeyEnc: 'sk-plain-openai',
    model: 'gpt-saved',
  });
  result = await testAiConnection({
    db,
    tenantId: 't1',
    env: {},
    fetchImpl,
    overrides: { provider: 'anthropic', apiKey: 'sk-ant-switch' },
  });
  assert.equal(fetchImpl.calls[2].url, 'https://api.anthropic.com/v1/messages');
  assert.equal(fetchImpl.calls[2].headers['x-api-key'], 'sk-ant-switch');
  assert.equal(fetchImpl.calls[2].headers.Authorization, undefined);
  assert.equal(fetchImpl.calls[2].body.model, 'claude-3-5-haiku-latest');
  assert.equal(result.provider, 'anthropic');
  assert.equal(result.model, 'claude-3-5-haiku-latest');

  // 每次成功调用都记录事件（conversation_id 为 null）
  const events = aiEvents(db);
  assert.equal(events.length, 3);
  assert.ok(events.every((e) => e.conversation_id === null && e.ok === 1));
});

test('testAiConnection：未配置/缺 key 抛可读错误且不发请求', async () => {
  const db = createDb();
  const fetchImpl = createRecorder(UNCONFIGURED_FETCH);

  await assert.rejects(
    () => testAiConnection({ db, tenantId: 't1', env: {}, fetchImpl }),
    (error) => {
      assert.match(error.message, /未配置大模型服务/);
      return true;
    },
  );
  assert.equal(fetchImpl.calls.length, 0);

  setAi(db, 't1', { provider: 'openai', baseUrl: 'https://llm.example.test/v1' });
  await assert.rejects(
    () => testAiConnection({ db, tenantId: 't1', env: {}, fetchImpl }),
    (error) => {
      assert.match(error.message, /缺少 OpenAI 的 API Key/);
      return true;
    },
  );
  assert.equal(fetchImpl.calls.length, 0);
  assert.equal(aiEvents(db).length, 0);
});

test('testAiConnection：HTTP 错误抛错并记录失败事件，不 fallback', async () => {
  const db = createDb();
  setAi(db, 't1', { provider: 'openai', baseUrl: 'https://llm.example.test/v1', apiKeyEnc: 'sk-bad' });
  const fetchImpl = createRecorder(() => jsonResponse({ error: { message: 'Incorrect API key provided' } }, 401));

  await assert.rejects(
    () => testAiConnection({ db, tenantId: 't1', env: {}, fetchImpl }),
    (error) => {
      assert.match(error.message, /OpenAI 接口返回 HTTP 401/);
      assert.match(error.message, /Incorrect API key provided/);
      return true;
    },
  );

  const event = lastEvent(db);
  assert.equal(event.conversation_id, null);
  assert.equal(event.provider, 'openai');
  assert.equal(event.ok, 0);
  assert.match(event.error, /HTTP 401/);
  assert.match(event.error, /Incorrect API key provided/);
  assert.ok(Number.isInteger(event.latency_ms) && event.latency_ms >= 0);
});

test('testAiConnection：超时抛错、中止请求并记录失败事件', async () => {
  const db = createDb();
  setAi(db, 't1', { provider: 'openai', baseUrl: 'https://llm.example.test/v1', apiKeyEnc: 'sk-timeout' });
  const fetchImpl = createRecorder(() => new Promise(() => {}));

  const startedAt = Date.now();
  await assert.rejects(
    () => testAiConnection({ db, tenantId: 't1', env: {}, fetchImpl, timeoutMs: 40 }),
    (error) => {
      assert.match(error.message, /超时/);
      assert.match(error.message, /40ms/);
      return true;
    },
  );
  const elapsed = Date.now() - startedAt;
  assert.ok(elapsed < 1500, `超时应在约 40ms 内触发，实际 ${elapsed}ms`);
  assert.equal(fetchImpl.calls.length, 1);

  const event = lastEvent(db);
  assert.equal(event.ok, 0);
  assert.match(event.error, /超时/);
  assert.equal(event.provider, 'openai');
});

test('testAiConnection：网络异常与响应解析失败抛可读错误', async () => {
  const db = createDb();
  setAi(db, 't1', { provider: 'openai', baseUrl: 'https://llm.example.test/v1', apiKeyEnc: 'sk-net' });

  let fetchImpl = createRecorder(() => {
    throw new Error('connect ECONNREFUSED 127.0.0.1:443');
  });
  await assert.rejects(
    () => testAiConnection({ db, tenantId: 't1', env: {}, fetchImpl }),
    (error) => {
      assert.match(error.message, /大模型接口请求失败/);
      assert.match(error.message, /ECONNREFUSED/);
      return true;
    },
  );
  let event = lastEvent(db);
  assert.equal(event.ok, 0);
  assert.match(event.error, /ECONNREFUSED/);

  // 200 但响应不是 JSON
  fetchImpl = createRecorder(() => jsonResponse('<html>bad gateway</html>', 200));
  await assert.rejects(
    () => testAiConnection({ db, tenantId: 't1', env: {}, fetchImpl }),
    (error) => {
      assert.match(error.message, /解析/);
      return true;
    },
  );
  event = lastEvent(db);
  assert.equal(event.ok, 0);

  // 200 但无有效文本
  fetchImpl = createRecorder(() => jsonResponse({ choices: [{ message: { content: '' } }] }, 200));
  await assert.rejects(
    () => testAiConnection({ db, tenantId: 't1', env: {}, fetchImpl }),
    (error) => {
      assert.match(error.message, /返回内容为空/);
      return true;
    },
  );
});

// ---------- 4. generateReply ----------

test('generateReply：未配置时本地 fallback（不发起请求、不写事件）', async () => {
  const db = createDb();
  const { row, messages, contact } = localContext(db);
  const local = buildAiPayload(row, messages, contact);
  const fetchImpl = createRecorder(UNCONFIGURED_FETCH);

  const result = await generateReply({ db, tenantId: 't1', conversationId: 'cv1', env: {}, fetchImpl });

  assert.equal(fetchImpl.calls.length, 0);
  assert.equal(result.fallback, true);
  assert.equal(result.provider, 'local');
  assert.equal(result.model, 'local-rules');
  assert.equal(result.reply, local.suggestions[0]);
  assert.deepEqual(result.suggestions, local.suggestions);
  assert.match(result.error, /未配置/);
  assert.equal(aiEvents(db).length, 0);
});

test('generateReply：OpenAI 成功生成 JSON 建议与事件', async () => {
  const db = createDb();
  setAi(db, 't1', { provider: 'openai', baseUrl: 'https://llm.example.test/v1' });
  const fetchImpl = createRecorder(() => openaiResponse('{"suggestions":["建议一：先确认订单号。","建议二：我马上帮你查询物流。"]}'));

  const result = await generateReply({ db, tenantId: 't1', conversationId: 'cv1', env: { OPENAI_API_KEY: 'sk-env-openai' }, fetchImpl });

  assert.equal(result.fallback, false);
  assert.equal(result.reply, '建议一：先确认订单号。');
  assert.deepEqual(result.suggestions, ['建议一：先确认订单号。', '建议二：我马上帮你查询物流。']);
  assert.equal(result.provider, 'openai');
  assert.equal(result.model, 'gpt-4o-mini');
  assert.ok(usageIsComplete(result.usage));

  const call = fetchImpl.calls[0];
  assert.equal(call.url, 'https://llm.example.test/v1/chat/completions');
  assert.equal(call.headers.Authorization, 'Bearer sk-env-openai');
  const system = call.body.messages[0].content;
  const user = call.body.messages[1].content;
  assert.match(system, /客服/);
  assert.match(system, /2-3 条/);
  assert.match(system, /JSON/);
  // 提示词纳入租户名、联系人、最近对话、已发布文章（最多 6 篇，最新优先）
  assert.match(user, /野径咖啡/);
  assert.match(user, /周予安/);
  assert.match(user, /手冲研磨度怎么选？/);
  assert.match(user, /建议从中等偏细开始/);
  assert.match(user, /那水温多少合适？/);
  assert.match(user, /《已发布文章 8》/);
  assert.match(user, /《已发布文章 3》/);
  assert.match(user, /摘要 8/);
  assert.equal(user.includes('《已发布文章 1》'), false);
  assert.equal(user.includes('《已发布文章 2》'), false);
  assert.equal(user.includes('草稿文章不应出现'), false);
  assert.equal(user.includes('别家文章不应出现'), false);
  assert.equal(user.includes('内部备注：客户是复购客'), false);

  const event = lastEvent(db);
  assert.equal(event.conversation_id, 'cv1');
  assert.equal(event.tenant_id, 't1');
  assert.equal(event.provider, 'openai');
  assert.equal(event.model, 'gpt-4o-mini');
  assert.equal(event.ok, 1);
  assert.equal(event.error, null);
});

test('generateReply：仅一条建议时用本地建议补齐', async () => {
  const db = createDb();
  setAi(db, 't1', { provider: 'openai', baseUrl: 'https://llm.example.test/v1', apiKeyEnc: 'sk-plain' });
  const fetchImpl = createRecorder(() => openaiResponse('{"suggestions":["只有一条建议。"]}'));

  const result = await generateReply({ db, tenantId: 't1', conversationId: 'cv1', env: {}, fetchImpl });
  assert.equal(result.fallback, false);
  assert.equal(result.reply, '只有一条建议。');
  assert.equal(result.suggestions[0], '只有一条建议。');
  assert.equal(result.suggestions.length, 2);
  assert.ok(result.suggestions.every((s) => typeof s === 'string' && s.length > 0));
});

test('generateReply：API 失败回退本地并带 error 与失败事件', async () => {
  const db = createDb();
  setAi(db, 't1', { provider: 'openai', baseUrl: 'https://llm.example.test/v1', apiKeyEnc: 'sk-plain' });
  const { row, messages, contact } = localContext(db);
  const local = buildAiPayload(row, messages, contact);
  const fetchImpl = createRecorder(() => jsonResponse({ error: { message: 'upstream exploded' } }, 500));

  const result = await generateReply({ db, tenantId: 't1', conversationId: 'cv1', env: {}, fetchImpl });
  assert.equal(result.fallback, true);
  assert.equal(result.provider, 'local');
  assert.equal(result.model, 'local-rules');
  assert.equal(result.reply, local.suggestions[0]);
  assert.deepEqual(result.suggestions, local.suggestions);
  assert.match(result.error, /HTTP 500/);
  assert.match(result.error, /upstream exploded/);

  const event = lastEvent(db);
  assert.equal(event.conversation_id, 'cv1');
  assert.equal(event.provider, 'openai');
  assert.equal(event.ok, 0);
  assert.match(event.error, /HTTP 500/);
});

test('generateReply：跨租户访问被拒绝且不发起请求', async () => {
  const db = createDb();
  setAi(db, 't2', { provider: 'openai', baseUrl: 'https://llm.example.test/v1', apiKeyEnc: 'sk-plain' });
  const fetchImpl = createRecorder(() => openaiResponse('{"suggestions":["不应出现"]}'));

  for (const fn of [generateReply, generateAutoReply, generateAiPayload]) {
    await assert.rejects(
      () => fn({ db, tenantId: 't2', conversationId: 'cv1', env: {}, fetchImpl }),
      (error) => {
        assert.match(error.message, /对话不存在/);
        return true;
      },
    );
  }
  assert.equal(fetchImpl.calls.length, 0);
});

// ---------- 5. generateAutoReply ----------

test('generateAutoReply：未配置时抛出清晰 AI_NOT_CONFIGURED（不 fallback、不发请求）', async () => {
  const db = createDb();
  const fetchImpl = createRecorder(UNCONFIGURED_FETCH);
  await assert.rejects(
    () => generateAutoReply({ db, tenantId: 't1', conversationId: 'cv1', env: {}, fetchImpl }),
    (error) => {
      assert.match(error.message, /AI 自动回复未配置/);
      assert.equal(error.code, 'AI_NOT_CONFIGURED');
      return true;
    },
  );
  assert.equal(fetchImpl.calls.length, 0);
  assert.equal(aiEvents(db).length, 0);

  // 已停用同样视为未配置（即使有 key）
  setAi(db, 't1', { provider: 'openai', baseUrl: 'https://llm.example.test/v1', apiKeyEnc: 'sk-plain', enabled: false });
  await assert.rejects(
    () => generateAutoReply({ db, tenantId: 't1', conversationId: 'cv1', env: {}, fetchImpl }),
    (error) => {
      assert.equal(error.code, 'AI_NOT_CONFIGURED');
      return true;
    },
  );
  assert.equal(fetchImpl.calls.length, 0);
});

test('generateAutoReply：成功生成单条回复（清理包裹引号）并记录事件', async () => {
  const db = createDb();
  setAi(db, 't1', { provider: 'openai', baseUrl: 'https://llm.example.test/v1', apiKeyEnc: 'sk-plain', autoReply: true });
  const fetchImpl = createRecorder(() => openaiResponse('“您好，已经收到您的问题，我这边马上帮您确认一下～”'));

  const result = await generateAutoReply({ db, tenantId: 't1', conversationId: 'cv1', env: {}, fetchImpl });

  assert.equal(result.fallback, false);
  assert.equal(result.reply, '您好，已经收到您的问题，我这边马上帮您确认一下～');
  assert.deepEqual(result.suggestions, ['您好，已经收到您的问题，我这边马上帮您确认一下～']);
  assert.equal(result.provider, 'openai');
  assert.equal(result.model, 'gpt-4o-mini');
  assert.ok(usageIsComplete(result.usage));

  const call = fetchImpl.calls[0];
  assert.equal(call.url, 'https://llm.example.test/v1/chat/completions');
  const system = call.body.messages[0].content;
  const user = call.body.messages[1].content;
  assert.match(system, /自动回复/);
  assert.match(system, /不超过 80 字/);
  assert.match(user, /请直接回复客户最后一条消息/);
  assert.match(user, /野径咖啡/);
  assert.match(user, /那水温多少合适？/);

  const event = lastEvent(db);
  assert.equal(event.conversation_id, 'cv1');
  assert.equal(event.provider, 'openai');
  assert.equal(event.ok, 1);
});

test('generateAutoReply：配置了但 API 失败 → fallback local 并带 error', async () => {
  const db = createDb();
  setAi(db, 't1', { provider: 'openai', baseUrl: 'https://llm.example.test/v1', apiKeyEnc: 'sk-plain', autoReply: true });
  const { row, messages, contact } = localContext(db);
  const local = buildAiPayload(row, messages, contact);
  const fetchImpl = createRecorder(() => jsonResponse('Service Unavailable', 503));

  const result = await generateAutoReply({ db, tenantId: 't1', conversationId: 'cv1', env: {}, fetchImpl });
  assert.equal(result.fallback, true);
  assert.equal(result.provider, 'local');
  assert.equal(result.model, 'local-rules');
  assert.equal(result.reply, local.suggestions[0]);
  assert.deepEqual(result.suggestions, local.suggestions);
  assert.match(result.error, /HTTP 503/);
  assert.match(result.error, /Service Unavailable/);

  const event = lastEvent(db);
  assert.equal(event.conversation_id, 'cv1');
  assert.equal(event.ok, 0);
  assert.match(event.error, /HTTP 503/);
});

// ---------- 6. generateAiPayload ----------

test('generateAiPayload：未配置时回退本地 buildAiPayload', async () => {
  const db = createDb();
  const { row, messages, contact } = localContext(db);
  const local = buildAiPayload(row, messages, contact);
  const fetchImpl = createRecorder(UNCONFIGURED_FETCH);

  const result = await generateAiPayload({ db, tenantId: 't1', conversationId: 'cv1', env: {}, fetchImpl });

  assert.equal(fetchImpl.calls.length, 0);
  assert.equal(result.fallback, true);
  assert.equal(result.provider, 'local');
  assert.equal(result.model, 'local-rules');
  assert.equal(result.summary, local.summary);
  assert.equal(result.intent, local.intent);
  assert.equal(result.sentiment, local.sentiment);
  assert.deepEqual(result.suggestions, local.suggestions);
  assert.equal(result.messageCount, 4);
  assert.equal(Number.isNaN(Date.parse(result.generatedAt)), false);
  assert.match(result.error, /未配置/);
  assert.equal(aiEvents(db).length, 0);
});

test('generateAiPayload：OpenAI 成功（代码块 JSON、自定义 systemPrompt、提示词上下文）', async () => {
  const db = createDb();
  setAi(db, 't1', {
    provider: 'openai',
    baseUrl: 'https://llm.example.test/v1',
    model: 'gpt-test',
    systemPrompt: '你是野径咖啡的资深客服助手，回答亲切。',
  });
  const llmJson = JSON.stringify({
    summary: '客户在咨询手冲研磨度与水温。',
    intent: '产品咨询 · 冲煮建议',
    sentiment: 'positive',
    suggestions: [
      '建议从中等偏细研磨开始，水温 91℃ 左右。',
      '方便告诉我你用的滤杯吗？我帮你把参数调准。',
      '第一次可以少量试冲，偏酸再调细 1-2 格。',
    ],
  });
  const fetchImpl = createRecorder(() => openaiResponse('```json\n' + llmJson + '\n```'));

  const result = await generateAiPayload({ db, tenantId: 't1', conversationId: 'cv1', env: { OPENAI_API_KEY: 'sk-env-openai' }, fetchImpl });

  assert.equal(result.fallback, false);
  assert.equal(result.summary, '客户在咨询手冲研磨度与水温。');
  assert.equal(result.intent, '产品咨询 · 冲煮建议');
  assert.equal(result.intentKey, 'product');
  assert.equal(result.sentiment, 'positive');
  assert.deepEqual(result.suggestions, [
    '建议从中等偏细研磨开始，水温 91℃ 左右。',
    '方便告诉我你用的滤杯吗？我帮你把参数调准。',
    '第一次可以少量试冲，偏酸再调细 1-2 格。',
  ]);
  assert.equal(result.messageCount, 4);
  assert.equal(result.provider, 'openai');
  assert.equal(result.model, 'gpt-test');
  assert.ok(usageIsComplete(result.usage));
  assert.equal(result.error, undefined);
  assert.equal(Number.isNaN(Date.parse(result.generatedAt)), false);

  const call = fetchImpl.calls[0];
  assert.equal(call.url, 'https://llm.example.test/v1/chat/completions');
  assert.equal(call.headers.Authorization, 'Bearer sk-env-openai');
  assert.equal(call.body.model, 'gpt-test');
  const system = call.body.messages[0].content;
  const user = call.body.messages[1].content;
  assert.match(system, /你是野径咖啡的资深客服助手，回答亲切。/);
  assert.match(system, /JSON/);
  assert.match(system, /summary/);
  assert.match(system, /sentiment/);
  assert.match(user, /野径咖啡/);
  assert.match(user, /周予安/);
  assert.match(user, /手冲研磨度怎么选？/);
  assert.match(user, /《已发布文章 8》/);
  assert.match(user, /《已发布文章 3》/);
  assert.equal(user.includes('《已发布文章 1》'), false);
  assert.equal(user.includes('草稿文章不应出现'), false);
  assert.equal(user.includes('内部备注：客户是复购客'), false);
  assert.equal(user.includes('别家文章不应出现'), false);
  assert.equal(user.includes('别家租户的消息'), false);

  const event = lastEvent(db);
  assert.equal(event.conversation_id, 'cv1');
  assert.equal(event.provider, 'openai');
  assert.equal(event.model, 'gpt-test');
  assert.equal(event.ok, 1);
});

test('generateAiPayload：Anthropic 成功路径（system 独立字段、/messages、解析）', async () => {
  const db = createDb();
  setAi(db, 't1', { provider: 'anthropic', baseUrl: 'https://anthropic.example.test', apiKeyEnc: 'sk-ant-plain', model: 'claude-test' });
  const llmJson = JSON.stringify({
    summary: '客户咨询手冲参数。',
    intent: '产品咨询',
    sentiment: 'neutral',
    suggestions: ['建议先确认滤杯类型。', '水温可先控制在 90-92℃。'],
  });
  const fetchImpl = createRecorder(() => anthropicResponse(llmJson));

  const result = await generateAiPayload({ db, tenantId: 't1', conversationId: 'cv1', env: {}, fetchImpl });

  assert.equal(result.fallback, false);
  assert.equal(result.provider, 'anthropic');
  assert.equal(result.model, 'claude-test');
  assert.equal(result.summary, '客户咨询手冲参数。');
  assert.equal(result.intentKey, 'product');
  assert.deepEqual(result.suggestions, ['建议先确认滤杯类型。', '水温可先控制在 90-92℃。']);
  assert.ok(usageIsComplete(result.usage));
  assert.equal(result.error, undefined);

  const call = fetchImpl.calls[0];
  assert.equal(call.url, 'https://anthropic.example.test/messages');
  assert.equal(call.headers['x-api-key'], 'sk-ant-plain');
  assert.equal(call.headers['anthropic-version'], '2023-06-01');
  assert.equal(call.headers.Authorization, undefined);
  assert.equal(call.body.max_tokens, 500);
  assert.equal(typeof call.body.system, 'string');
  assert.match(call.body.system, /客服/);
  assert.equal(call.body.messages.length, 1);
  assert.equal(call.body.messages[0].role, 'user');
  assert.match(call.body.messages[0].content, /周予安/);

  const event = lastEvent(db);
  assert.equal(event.provider, 'anthropic');
  assert.equal(event.conversation_id, 'cv1');
  assert.equal(event.ok, 1);
});

test('generateAiPayload：HTTP 失败回退本地并带 error', async () => {
  const db = createDb();
  setAi(db, 't1', { provider: 'openai', baseUrl: 'https://llm.example.test/v1', apiKeyEnc: 'sk-plain' });
  const { row, messages, contact } = localContext(db);
  const local = buildAiPayload(row, messages, contact);
  const fetchImpl = createRecorder(() => jsonResponse({ error: { message: 'upstream exploded' } }, 500));

  const result = await generateAiPayload({ db, tenantId: 't1', conversationId: 'cv1', env: {}, fetchImpl });
  assert.equal(result.fallback, true);
  assert.equal(result.provider, 'local');
  assert.equal(result.model, 'local-rules');
  assert.equal(result.summary, local.summary);
  assert.equal(result.intent, local.intent);
  assert.equal(result.sentiment, local.sentiment);
  assert.deepEqual(result.suggestions, local.suggestions);
  assert.equal(result.messageCount, 4);
  assert.match(result.error, /HTTP 500/);
  assert.match(result.error, /upstream exploded/);

  const event = lastEvent(db);
  assert.equal(event.ok, 0);
  assert.equal(event.conversation_id, 'cv1');
  assert.match(event.error, /HTTP 500/);
});

test('generateAiPayload：非 JSON 回复解析失败回退本地并记录失败事件', async () => {
  const db = createDb();
  setAi(db, 't1', { provider: 'openai', baseUrl: 'https://llm.example.test/v1', apiKeyEnc: 'sk-plain' });
  const { row, messages, contact } = localContext(db);
  const local = buildAiPayload(row, messages, contact);
  const fetchImpl = createRecorder(() => openaiResponse('好的，我来帮你处理这个问题。'));

  const result = await generateAiPayload({ db, tenantId: 't1', conversationId: 'cv1', env: {}, fetchImpl });
  assert.equal(result.fallback, true);
  assert.equal(result.provider, 'local');
  assert.equal(result.summary, local.summary);
  assert.deepEqual(result.suggestions, local.suggestions);
  assert.match(result.error, /JSON/);

  const event = lastEvent(db);
  assert.equal(event.ok, 0);
  assert.equal(event.conversation_id, 'cv1');
  assert.match(event.error, /JSON/);
});

test('generateAiPayload：单条建议补齐、英文字段 sentiment 映射、缺失字段用本地补', async () => {
  const db = createDb();
  setAi(db, 't1', { provider: 'openai', baseUrl: 'https://llm.example.test/v1', apiKeyEnc: 'sk-plain' });
  const fetchImpl = createRecorder(() => openaiResponse(JSON.stringify({
    summary: '客户咨询研磨度。',
    intent: '产品咨询 · 冲煮建议',
    sentiment: 'attention',
    suggestions: ['只有一条模型建议。'],
  })));

  const result = await generateAiPayload({ db, tenantId: 't1', conversationId: 'cv1', env: {}, fetchImpl });
  assert.equal(result.fallback, false);
  assert.equal(result.summary, '客户咨询研磨度。');
  assert.equal(result.sentiment, 'attention');
  assert.equal(result.suggestions[0], '只有一条模型建议。');
  assert.equal(result.suggestions.length, 2);
  assert.equal(result.messageCount, 4);
  assert.equal(lastEvent(db).ok, 1);

  // 缺 summary / intent：分别用本地摘要与本地意图补齐；中文 sentiment 映射
  const fetchImpl2 = createRecorder(() => openaiResponse(JSON.stringify({
    sentiment: '满意',
    suggestions: ['第一条建议内容。', '第二条建议内容。'],
  })));
  const result2 = await generateAiPayload({ db, tenantId: 't1', conversationId: 'cv1', env: {}, fetchImpl: fetchImpl2 });
  const { row, messages, contact } = localContext(db);
  const local = buildAiPayload(row, messages, contact);
  assert.equal(result2.fallback, false);
  assert.equal(result2.summary, local.summary);
  assert.equal(result2.intent, local.intent);
  assert.equal(result2.sentiment, 'positive');
  assert.equal(result2.intentKey, 'product');
});

// ---------- 7. ai_events 写日志失败吞掉 ----------

test('ai_events 写入失败被吞掉，不影响主流程', async () => {
  const db = createDb();
  db.exec('DROP TABLE ai_events');
  setAi(db, 't1', { provider: 'openai', baseUrl: 'https://llm.example.test/v1', apiKeyEnc: 'sk-plain', autoReply: true });

  const fetchImpl = createRecorder((call, count) => {
    if (count === 1) return openaiResponse('连接成功');
    return jsonResponse({ error: { message: 'upstream exploded' } }, 500);
  });

  // 成功路径 + 日志表缺失：仍成功
  const testResult = await testAiConnection({ db, tenantId: 't1', env: {}, fetchImpl });
  assert.equal(testResult.ok, true);

  // 失败路径 + 日志表缺失：仍按约定 fallback
  const reply = await generateReply({ db, tenantId: 't1', conversationId: 'cv1', env: {}, fetchImpl });
  assert.equal(reply.fallback, true);
  assert.match(reply.error, /HTTP 500/);

  const auto = await generateAutoReply({ db, tenantId: 't1', conversationId: 'cv1', env: {}, fetchImpl });
  assert.equal(auto.fallback, true);
  assert.match(auto.error, /HTTP 500/);

  const payload = await generateAiPayload({ db, tenantId: 't1', conversationId: 'cv1', env: {}, fetchImpl });
  assert.equal(payload.fallback, true);
  assert.match(payload.error, /HTTP 500/);
});
