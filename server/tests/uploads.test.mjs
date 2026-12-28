// server/tests/uploads.test.mjs
// 运行：node server/tests/uploads.test.mjs
// 使用临时目录 + 临时 SQLite 数据库，不访问网络、不污染 server/data。

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { DatabaseSync } from 'node:sqlite';

import {
  MAX_UPLOAD_BYTES,
  saveUpload,
  readUpload,
  bindAttachments,
  attachmentById,
  parseMultipart,
} from '../uploads.js';

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'moss-uploads-test-'));
const rootDir = path.join(tmpRoot, 'uploads');
const dbPath = path.join(tmpRoot, 'test.db');
const db = new DatabaseSync(dbPath);

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('fake-png-payload')]);
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]), Buffer.from('JFIF-fake-data')]);
const GIF = Buffer.from('GIF89a-fake-gif-data', 'latin1');
const WEBP = Buffer.concat([Buffer.from('RIFF', 'latin1'), Buffer.from([0x10, 0x00, 0x00, 0x00]), Buffer.from('WEBPVP8 ', 'latin1'), Buffer.from('data')]);
const PDF = Buffer.from('%PDF-1.4\n%fake pdf body\n', 'latin1');
const ZIP = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.from('fake-zip-body')]);
const TXT = Buffer.from('你好，Moss Desk！\nline2\r\nline3\ttab\n', 'utf8');
const CSV = Buffer.from('name,amount\n野径咖啡,98\n,196\n', 'utf8');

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

function upload(tenantId, buffer, filename, extra = {}) {
  return saveUpload(db, { tenantId, buffer, filename, uploadedBy: 'user_1', rootDir, ...extra });
}

// ---------------------------------------------------------------------------
// multipart 构造辅助
// ---------------------------------------------------------------------------

function buildMultipart(boundary, parts) {
  const chunks = [];
  for (const part of parts) {
    let head = `--${boundary}\r\n`;
    if (part.rawDisposition) {
      head += `Content-Disposition: ${part.rawDisposition}\r\n`;
    } else if (part.filename !== undefined) {
      head += `Content-Disposition: form-data; name="${part.name}"; filename="${part.filename}"\r\n`;
    } else {
      head += `Content-Disposition: form-data; name="${part.name}"\r\n`;
    }
    if (part.contentType) head += `Content-Type: ${part.contentType}\r\n`;
    head += '\r\n';
    chunks.push(Buffer.from(head, 'utf8'));
    chunks.push(Buffer.isBuffer(part.data) ? part.data : Buffer.from(String(part.data), 'utf8'));
    chunks.push(Buffer.from('\r\n', 'latin1'));
  }
  chunks.push(Buffer.from(`--${boundary}--\r\n`, 'latin1'));
  return Buffer.concat(chunks);
}

function makeReq(body, contentType, { chunkSize = 0, contentLength } = {}) {
  const chunks = [];
  if (chunkSize > 0) {
    for (let i = 0; i < body.length; i += chunkSize) chunks.push(body.subarray(i, i + chunkSize));
  } else {
    chunks.push(body);
  }
  if (chunks.length === 0) chunks.push(Buffer.alloc(0));
  const req = Readable.from(chunks);
  req.headers = {
    'content-type': contentType,
    'content-length': String(contentLength ?? body.length),
  };
  return req;
}

// ---------------------------------------------------------------------------

await test('MAX_UPLOAD_BYTES 为 8MB', () => {
  assert.equal(MAX_UPLOAD_BYTES, 8 * 1024 * 1024);
});

await test('saveUpload 保存 PNG：返回形状、落盘路径、DB 字段与 URL', () => {
  const result = upload('tenant_a', PNG, '报告 截图.png', { conversationId: 'conv_a1' });
  assert.equal(result.tenantId, 'tenant_a');
  assert.equal(result.name, '报告 截图.png');
  assert.equal(result.mime, 'image/png');
  assert.equal(result.size, PNG.length);
  assert.equal(result.kind, 'image');
  assert.match(result.id, /^att_[0-9a-f]{24}$/);
  assert.ok(result.token.length >= 32);
  assert.equal(result.storageKey, `tenant_a/${result.id}.png`);
  assert.equal(result.url, `/api/files/${result.id}?token=${result.token}`);
  assert.ok(!Number.isNaN(Date.parse(result.createdAt)));

  const filePath = path.join(rootDir, 'tenant_a', `${result.id}.png`);
  assert.ok(fs.existsSync(filePath), '落盘文件存在');
  assert.deepEqual(fs.readFileSync(filePath), PNG);

  const row = db.prepare('SELECT * FROM attachments WHERE id = ?').get(result.id);
  assert.equal(row.tenant_id, 'tenant_a');
  assert.equal(row.conversation_id, 'conv_a1');
  assert.equal(row.message_id, null);
  assert.equal(row.filename, '报告 截图.png');
  assert.equal(row.mime, 'image/png');
  assert.equal(row.size, PNG.length);
  assert.equal(row.storage_key, result.storageKey);
  assert.equal(row.token, result.token);
  assert.equal(row.uploaded_by, 'user_1');
  assert.equal(row.created_at, result.createdAt);

  const looked = attachmentById(db, result.id);
  assert.equal(looked.id, result.id);
  assert.equal(looked.tenantId, 'tenant_a');
  assert.equal(looked.name, result.name);
  assert.equal(looked.filename, result.name);
  assert.equal(looked.bound, false);
  assert.equal(looked.url, result.url);
  assert.equal(attachmentById(db, 'att_missing'), null);
});

await test('magic bytes 识别各支持类型（扩展名无关）', () => {
  const cases = [
    [JPEG, 'photo.jpg', 'image/jpeg', 'image', 'jpg'],
    [GIF, 'anim.gif', 'image/gif', 'image', 'gif'],
    [WEBP, 'pic.webp', 'image/webp', 'image', 'webp'],
    [PDF, 'doc.pdf', 'application/pdf', 'file', 'pdf'],
    [ZIP, 'archive.zip', 'application/zip', 'file', 'zip'],
    [TXT, 'notes.txt', 'text/plain; charset=utf-8', 'file', 'txt'],
    [CSV, 'data.csv', 'text/csv; charset=utf-8', 'file', 'csv'],
  ];
  for (const [buffer, filename, mime, kind, ext] of cases) {
    const result = upload('tenant_types', buffer, filename);
    assert.equal(result.mime, mime, filename);
    assert.equal(result.kind, kind, filename);
    assert.equal(result.size, buffer.length, filename);
    assert.ok(result.storageKey.endsWith(`.${ext}`), `${filename} → ${result.storageKey}`);
    assert.ok(fs.existsSync(path.join(rootDir, result.storageKey)));
  }
});

await test('不信任扩展名：内容为 PNG 但命名为 .txt 时按 PNG 保存并规范化扩展名', () => {
  const result = upload('tenant_a', PNG, '假的.txt');
  assert.equal(result.mime, 'image/png');
  assert.equal(result.kind, 'image');
  assert.equal(result.name, '假的.png');
  assert.ok(result.storageKey.endsWith('.png'));
});

await test('文本内容但扩展名为 .png/.exe 被拒绝', () => {
  assert.throws(() => upload('tenant_a', TXT, 'notes.png'), (err) => err.code === 'UNSUPPORTED_FILE_TYPE' && /不支持/.test(err.message));
  assert.throws(() => upload('tenant_a', TXT, 'payload.exe'), (err) => err.code === 'UNSUPPORTED_FILE_TYPE');
});

await test('伪装的 HTML/SVG 文本与二进制垃圾被拒绝', () => {
  assert.throws(() => upload('tenant_a', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'), 'x.txt'), /不支持/);
  assert.throws(() => upload('tenant_a', Buffer.from('<!DOCTYPE html><html><body>hi</body></html>'), 'x.txt'), /不支持/);
  assert.throws(() => upload('tenant_a', Buffer.from([0x00, 0x01, 0x02, 0x03, 0x04, 0x05, 0x06, 0x07, 0x08, 0x09]), 'junk.txt'), /不支持/);
  assert.throws(() => upload('tenant_a', Buffer.from('MZ\x90\x00\x03\x00\x00\x00', 'latin1'), 'virus.exe'), /不支持/);
  assert.throws(() => upload('tenant_a', Buffer.from([0xff, 0xfe, 0xfd, 0xfc]), 'bad.txt'), /不支持/);
});

await test('空文件与超限文件被拒绝', () => {
  assert.throws(() => upload('tenant_a', Buffer.alloc(0), 'empty.txt'), (err) => err.code === 'EMPTY_FILE' && /为空/.test(err.message));
  assert.throws(
    () => upload('tenant_a', Buffer.alloc(64, 0x41), 'big.txt', { maxBytes: 32 }),
    (err) => err.code === 'FILE_TOO_LARGE' && err.status === 413 && /超过限制/.test(err.message),
  );
  // 默认 8MB 上限（即使传入更大的 maxBytes 也会被钳制在 8MB）
  const over = Buffer.alloc(MAX_UPLOAD_BYTES + 1, 0x41);
  assert.throws(
    () => upload('tenant_a', over, 'huge.txt', { maxBytes: 100 * 1024 * 1024 }),
    (err) => err.code === 'FILE_TOO_LARGE' && /8MB/.test(err.message),
  );
});

await test('非法 tenantId 被拒绝（防目录穿越）', () => {
  for (const bad of ['', '../evil', 'a/b', '.hidden', 'a b', null, undefined, 123]) {
    assert.throws(() => saveUpload(db, { tenantId: bad, buffer: PNG, filename: 'x.png', rootDir }), /租户标识无效/);
  }
});

await test('readUpload 读取内容；token 不匹配/不存在/文件缺失/路径穿越均抛错', () => {
  const saved = upload('tenant_a', PNG, 'read-me.png');
  const read = readUpload(db, saved.id, saved.token, { rootDir });
  assert.deepEqual(read, { buffer: PNG, name: 'read-me.png', mime: 'image/png' });

  assert.throws(() => readUpload(db, saved.id, 'wrong-token', { rootDir }), (err) => err.code === 'ATTACHMENT_TOKEN_INVALID' && /令牌/.test(err.message));
  assert.throws(() => readUpload(db, saved.id, '', { rootDir }), (err) => err.code === 'ATTACHMENT_TOKEN_INVALID');
  assert.throws(() => readUpload(db, 'att_does_not_exist', 'x', { rootDir }), (err) => err.code === 'ATTACHMENT_NOT_FOUND' && err.status === 404);

  // 文件被删除
  const gone = upload('tenant_a', TXT, 'gone.txt');
  fs.unlinkSync(path.join(rootDir, gone.storageKey));
  assert.throws(() => readUpload(db, gone.id, gone.token, { rootDir }), (err) => err.code === 'ATTACHMENT_FILE_MISSING');

  // 模拟数据库中的 storage_key 被篡改为目录穿越
  const evil = upload('tenant_a', TXT, 'evil.txt');
  db.prepare('UPDATE attachments SET storage_key = ? WHERE id = ?').run('../../etc/passwd', evil.id);
  assert.throws(() => readUpload(db, evil.id, evil.token, { rootDir }), (err) => err.code === 'INVALID_STORAGE_KEY' && /路径不合法/.test(err.message));
  db.prepare('UPDATE attachments SET storage_key = ? WHERE id = ?').run('/etc/passwd', evil.id);
  assert.throws(() => readUpload(db, evil.id, evil.token, { rootDir }), (err) => err.code === 'INVALID_STORAGE_KEY');
});

await test('bindAttachments：绑定成功返回公开形状并写入 message_id / conversation_id', () => {
  const a = upload('tenant_bind', PNG, 'one.png');
  const b = upload('tenant_bind', PDF, 'two.pdf');
  const bound = bindAttachments(db, 'tenant_bind', [a.id, b.id], { messageId: 'msg_1', conversationId: 'conv_1' });
  assert.equal(bound.length, 2);
  for (const item of bound) {
    assert.deepEqual(Object.keys(item).sort(), ['id', 'kind', 'mime', 'name', 'size', 'url']);
  }
  assert.deepEqual(bound[0], { id: a.id, name: 'one.png', mime: 'image/png', size: PNG.length, url: a.url, kind: 'image' });
  assert.equal(bound[1].kind, 'file');
  assert.equal(bound[1].name, 'two.pdf');

  const rowA = db.prepare('SELECT * FROM attachments WHERE id = ?').get(a.id);
  assert.equal(rowA.message_id, 'msg_1');
  assert.equal(rowA.conversation_id, 'conv_1');
  const rowB = db.prepare('SELECT * FROM attachments WHERE id = ?').get(b.id);
  assert.equal(rowB.message_id, 'msg_1');
  assert.equal(rowB.conversation_id, 'conv_1');
  assert.equal(attachmentById(db, a.id).bound, true);

  // 一个附件都不能重复绑定
  assert.throws(
    () => bindAttachments(db, 'tenant_bind', [a.id], { messageId: 'msg_2', conversationId: 'conv_1' }),
    (err) => err.code === 'ATTACHMENT_ALREADY_BOUND' && /已绑定/.test(err.message),
  );
});

await test('bindAttachments：校验数量、归属、存在性、会话一致性与原样校验模式', () => {
  const a = upload('tenant_v1', PNG, 'a.png');
  const other = upload('tenant_v2', PNG, 'other.png');

  // 空数组 / null
  assert.deepEqual(bindAttachments(db, 'tenant_v1', [], { messageId: 'msg_empty' }), []);
  assert.deepEqual(bindAttachments(db, 'tenant_v1', null, { messageId: 'msg_empty' }), []);
  // 非数组
  assert.throws(() => bindAttachments(db, 'tenant_v1', 'att_x', {}), /附件参数无效/);
  // 不存在
  assert.throws(() => bindAttachments(db, 'tenant_v1', ['att_missing'], { messageId: 'msg_x' }), (err) => err.code === 'ATTACHMENT_NOT_FOUND' && err.status === 404);
  // 跨租户
  assert.throws(() => bindAttachments(db, 'tenant_v1', [other.id], { messageId: 'msg_x' }), (err) => err.code === 'ATTACHMENT_FORBIDDEN' && err.status === 403);
  // 会话不一致
  const inConv = upload('tenant_v1', TXT, 'conv.txt', { conversationId: 'conv_A' });
  assert.throws(
    () => bindAttachments(db, 'tenant_v1', [inConv.id], { messageId: 'msg_x', conversationId: 'conv_B' }),
    (err) => err.code === 'ATTACHMENT_CONVERSATION_MISMATCH',
  );
  // 同一会话允许
  const okConv = bindAttachments(db, 'tenant_v1', [inConv.id], { messageId: 'msg_conv', conversationId: 'conv_A' });
  assert.equal(okConv.length, 1);

  // 仅校验（不传 messageId）：返回公开数组但不绑定
  const validateOnly = bindAttachments(db, 'tenant_v1', [a.id], { conversationId: 'conv_X' });
  assert.equal(validateOnly.length, 1);
  assert.equal(validateOnly[0].id, a.id);
  assert.equal(db.prepare('SELECT message_id FROM attachments WHERE id = ?').get(a.id).message_id, null);

  // 重复 id 去重
  const deduped = bindAttachments(db, 'tenant_v1', [a.id, a.id], { messageId: 'msg_dedupe' });
  assert.equal(deduped.length, 1);
  assert.equal(db.prepare('SELECT message_id FROM attachments WHERE id = ?').get(a.id).message_id, 'msg_dedupe');

  // 超过 6 个
  const many = [];
  for (let i = 0; i < 7; i += 1) many.push(upload('tenant_v1', TXT, `f${i}.txt`).id);
  assert.throws(() => bindAttachments(db, 'tenant_v1', many, { messageId: 'msg_many' }), (err) => err.code === 'TOO_MANY_ATTACHMENTS' && /不能超过 6/.test(err.message));
});

await test('bindAttachments 原子性：批量绑定中有一个已被绑定则全部回滚', () => {
  const fresh = upload('tenant_tx', PNG, 'fresh.png');
  const already = upload('tenant_tx', PNG, 'already.png');
  bindAttachments(db, 'tenant_tx', [already.id], { messageId: 'msg_old', conversationId: 'conv_tx' });
  assert.throws(
    () => bindAttachments(db, 'tenant_tx', [fresh.id, already.id], { messageId: 'msg_new', conversationId: 'conv_tx' }),
    (err) => err.code === 'ATTACHMENT_ALREADY_BOUND',
  );
  const row = db.prepare('SELECT message_id FROM attachments WHERE id = ?').get(fresh.id);
  assert.equal(row.message_id, null, '第一个附件不应被部分绑定');
  const oldRow = db.prepare('SELECT message_id FROM attachments WHERE id = ?').get(already.id);
  assert.equal(oldRow.message_id, 'msg_old');
});

await test('保存到不同目录 / 多租户隔离（rootDir 注入与 MOSS_UPLOAD_DIR）', () => {
  const altRoot = path.join(tmpRoot, 'alt-uploads');
  const saved = saveUpload(db, { tenantId: 'tenant_alt', buffer: TXT, filename: 'alt.txt', rootDir: altRoot });
  assert.ok(fs.existsSync(path.join(altRoot, 'tenant_alt', `${saved.id}.txt`)));
  assert.ok(!fs.existsSync(path.join(rootDir, 'tenant_alt', `${saved.id}.txt`)));
  const read = readUpload(db, saved.id, saved.token, { rootDir: altRoot });
  assert.equal(read.buffer.toString('utf8'), TXT.toString('utf8'));

  // rootDir 不匹配时读取不到
  assert.throws(() => readUpload(db, saved.id, saved.token, { rootDir }), (err) => err.code === 'ATTACHMENT_FILE_MISSING');

  // 环境变量 MOSS_UPLOAD_DIR 作为默认根目录
  const envRoot = path.join(tmpRoot, 'env-uploads');
  process.env.MOSS_UPLOAD_DIR = envRoot;
  try {
    const envSaved = saveUpload(db, { tenantId: 'tenant_env', buffer: CSV, filename: 'env.csv' });
    assert.ok(fs.existsSync(path.join(envRoot, 'tenant_env', `${envSaved.id}.csv`)));
    const envRead = readUpload(db, envSaved.id, envSaved.token);
    assert.equal(envRead.mime, 'text/csv; charset=utf-8');
    assert.equal(envRead.buffer.toString('utf8'), CSV.toString('utf8'));
  } finally {
    delete process.env.MOSS_UPLOAD_DIR;
  }
});

// ---------------------------------------------------------------------------
// parseMultipart
// ---------------------------------------------------------------------------

await test('parseMultipart：解析单个文件与字段（含 UTF-8 文件名、二进制内容）', async () => {
  const boundary = '----mossBoundary123';
  const body = buildMultipart(boundary, [
    { name: 'conversationId', data: 'conv_123' },
    { name: 'file', filename: '图片 报告.png', contentType: 'image/png', data: PNG },
  ]);
  const req = makeReq(body, `multipart/form-data; boundary=${boundary}`);
  const parsed = await parseMultipart(req, { maxBytes: MAX_UPLOAD_BYTES, maxFiles: 1 });
  assert.deepEqual(parsed.fields, { conversationId: 'conv_123' });
  assert.equal(parsed.files.length, 1);
  assert.equal(parsed.files[0].field, 'file');
  assert.equal(parsed.files[0].filename, '图片 报告.png');
  assert.equal(parsed.files[0].contentType, 'image/png');
  assert.deepEqual(parsed.files[0].buffer, PNG);
});

await test('parseMultipart：分块流式解析结果一致（boundary 跨 chunk）', async () => {
  const boundary = 'b-split-boundary';
  const data = Buffer.concat([Buffer.from('chunk-test-'), Buffer.from([0x00, 0x01, 0xff, 0xfe]), Buffer.from('\r\n--b-split-boundary-nope\r\n'), Buffer.from('tail')]);
  const body = buildMultipart(boundary, [
    { name: 'file', filename: 'split.bin', contentType: 'application/octet-stream', data },
    { name: 'note', data: '多字节中文' },
  ]);
  for (const chunkSize of [1, 2, 3, 7, 16, 1024]) {
    const req = makeReq(body, `multipart/form-data; boundary="${boundary}"`, { chunkSize });
    const parsed = await parseMultipart(req, { maxFiles: 2 });
    assert.equal(parsed.files.length, 1, `chunkSize=${chunkSize}`);
    assert.deepEqual(parsed.files[0].buffer, data, `chunkSize=${chunkSize}`);
    assert.deepEqual(parsed.fields, { note: '多字节中文' }, `chunkSize=${chunkSize}`);
  }
});

await test('parseMultipart：多文件与 maxFiles 限制', async () => {
  const boundary = 'multi';
  const body = buildMultipart(boundary, [
    { name: 'file', filename: 'a.txt', data: TXT },
    { name: 'file', filename: 'b.png', data: PNG },
    { name: 'file', filename: 'c.pdf', data: PDF },
  ]);
  const parsed = await parseMultipart(makeReq(body, `multipart/form-data; boundary=${boundary}`), { maxFiles: 3 });
  assert.equal(parsed.files.length, 3);
  assert.deepEqual(parsed.files.map((f) => f.filename), ['a.txt', 'b.png', 'c.pdf']);
  assert.deepEqual(parsed.files[0].buffer, TXT);
  assert.deepEqual(parsed.files[1].buffer, PNG);
  assert.deepEqual(parsed.files[2].buffer, PDF);

  await assert.rejects(
    parseMultipart(makeReq(body, `multipart/form-data; boundary=${boundary}`), { maxFiles: 2 }),
    (err) => err.code === 'TOO_MANY_FILES' && /最多上传 2/.test(err.message),
  );
  // 默认 maxFiles = 1
  await assert.rejects(
    parseMultipart(makeReq(body, `multipart/form-data; boundary=${boundary}`)),
    (err) => err.code === 'TOO_MANY_FILES' && /最多上传 1/.test(err.message),
  );
});

await test('parseMultipart：单文件超过 maxBytes 抛 413', async () => {
  const boundary = 'big';
  const body = buildMultipart(boundary, [{ name: 'file', filename: 'big.bin', data: Buffer.alloc(100, 0x41) }]);
  await assert.rejects(
    parseMultipart(makeReq(body, `multipart/form-data; boundary=${boundary}`), { maxBytes: 20 }),
    (err) => err.code === 'FILE_TOO_LARGE' && err.status === 413 && /超过限制/.test(err.message),
  );
  // 刚好等于上限应通过
  const okBody = buildMultipart(boundary, [{ name: 'file', filename: 'ok.bin', data: Buffer.alloc(20, 0x41) }]);
  const ok = await parseMultipart(makeReq(okBody, `multipart/form-data; boundary=${boundary}`), { maxBytes: 20 });
  assert.equal(ok.files[0].buffer.length, 20);
});

await test('parseMultipart：Content-Length 过大提前拒绝 / 原始体积过大拒绝', async () => {
  const boundary = 'cl';
  const body = buildMultipart(boundary, [{ name: 'file', filename: 'x.txt', data: Buffer.alloc(10, 0x41) }]);
  const req = makeReq(body, `multipart/form-data; boundary=${boundary}`, { contentLength: 100 * 1024 * 1024 });
  await assert.rejects(parseMultipart(req, { maxBytes: 1024 }), (err) => err.code === 'UPLOAD_TOO_LARGE' && err.status === 413);

  // 实际流超过 maxBytes*maxFiles+1MB 的原始上限
  const huge = buildMultipart(boundary, [{ name: 'file', filename: 'x.txt', data: Buffer.alloc(3 * 1024 * 1024, 0x41) }]);
  const req2 = makeReq(huge, `multipart/form-data; boundary=${boundary}`);
  await assert.rejects(parseMultipart(req2, { maxBytes: 1024 * 1024 }), (err) => err.code === 'UPLOAD_TOO_LARGE');
});

await test('parseMultipart：格式错误与不完整请求体', async () => {
  const boundary = 'err';
  // 缺少 boundary
  await assert.rejects(parseMultipart(makeReq(Buffer.from('x'), 'application/json')), (err) => err.code === 'INVALID_CONTENT_TYPE' && /multipart/.test(err.message));
  await assert.rejects(parseMultipart(makeReq(Buffer.from('x'), 'multipart/form-data')), (err) => err.code === 'INVALID_CONTENT_TYPE');
  // 截断（无结束 boundary）
  const full = buildMultipart(boundary, [{ name: 'file', filename: 'a.txt', data: Buffer.from('hello') }]);
  const truncated = full.subarray(0, full.length - 12);
  await assert.rejects(parseMultipart(makeReq(truncated, `multipart/form-data; boundary=${boundary}`)), (err) => err.code === 'INVALID_MULTIPART');
  // 空 body
  await assert.rejects(parseMultipart(makeReq(Buffer.alloc(0), `multipart/form-data; boundary=${boundary}`)), (err) => err.code === 'INVALID_MULTIPART');
  // 不可迭代的请求
  await assert.rejects(parseMultipart({ headers: { 'content-type': `multipart/form-data; boundary=${boundary}` } }), (err) => err.code === 'INVALID_REQUEST_BODY');
});

await test('parseMultipart：RFC 5987 filename*、空文件输入与缺失 name', async () => {
  const boundary = 'rfc';
  const body = Buffer.concat([
    Buffer.from(`--${boundary}\r\n`, 'utf8'),
    Buffer.from("Content-Disposition: form-data; name=\"file\"; filename=\"fallback.txt\"; filename*=UTF-8''%E6%8A%A5%E5%91%8A%20%E6%96%87%E4%BB%B6.txt\r\n", 'utf8'),
    Buffer.from('Content-Type: text/plain\r\n\r\n', 'utf8'),
    Buffer.from('content-a', 'utf8'),
    Buffer.from(`\r\n--${boundary}\r\n`, 'utf8'),
    Buffer.from('Content-Disposition: form-data; name="file"; filename=""\r\n\r\n', 'utf8'),
    Buffer.from(`\r\n--${boundary}--\r\n`, 'utf8'),
  ]);
  const parsed = await parseMultipart(makeReq(body, `multipart/form-data; boundary=${boundary}`), { maxFiles: 2 });
  assert.equal(parsed.files.length, 1, '空文件输入被忽略');
  assert.equal(parsed.files[0].filename, '报告 文件.txt');
  assert.equal(parsed.files[0].buffer.toString('utf8'), 'content-a');

  // 缺失 name 的 part 报错
  const badBody = Buffer.concat([
    Buffer.from(`--${boundary}\r\n`, 'utf8'),
    Buffer.from('Content-Disposition: form-data\r\n\r\n', 'utf8'),
    Buffer.from('x', 'utf8'),
    Buffer.from(`\r\n--${boundary}--\r\n`, 'utf8'),
  ]);
  await assert.rejects(parseMultipart(makeReq(badBody, `multipart/form-data; boundary=${boundary}`)), (err) => err.code === 'INVALID_MULTIPART');
});

await test('端到端：parseMultipart → saveUpload → readUpload → bindAttachments', async () => {
  const boundary = 'e2e';
  const body = buildMultipart(boundary, [
    { name: 'conversationId', data: 'conv_e2e' },
    { name: 'file', filename: 'e2e.png', contentType: 'image/png', data: PNG },
  ]);
  const parsed = await parseMultipart(makeReq(body, `multipart/form-data; boundary=${boundary}`), { maxBytes: MAX_UPLOAD_BYTES });
  const file = parsed.files[0];
  const saved = saveUpload(db, {
    tenantId: 'tenant_e2e',
    buffer: file.buffer,
    filename: file.filename,
    mime: file.contentType,
    uploadedBy: 'user_e2e',
    conversationId: parsed.fields.conversationId,
    rootDir,
  });
  assert.equal(saved.name, 'e2e.png');
  assert.equal(saved.mime, 'image/png');

  const read = readUpload(db, saved.id, saved.token, { rootDir });
  assert.deepEqual(read.buffer, PNG);

  const bound = bindAttachments(db, 'tenant_e2e', [saved.id], { messageId: 'msg_e2e', conversationId: parsed.fields.conversationId });
  assert.equal(bound.length, 1);
  assert.equal(bound[0].url, saved.url);
  assert.equal(attachmentById(db, saved.id).messageId, 'msg_e2e');
});

// ---------------------------------------------------------------------------

try {
  db.close();
} catch { /* ignore */ }
fs.rmSync(tmpRoot, { recursive: true, force: true });

if (failures.length) {
  console.error(`\n${failures.length} 个测试失败，${passed} 个通过`);
  process.exitCode = 1;
} else {
  console.log(`\n全部 ${passed} 个测试通过`);
}
