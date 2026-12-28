#!/usr/bin/env node
// server/tests/e2e-multisite.mjs
//
// 多网站端到端验收（Playwright + Chromium）。
// 针对已运行的服务（默认 http://127.0.0.1:4310，可用 MOSS_E2E_BASE 覆盖）执行真实浏览器流程：
//   登录演示账号 → 设置「网站」tab 新建网站 → 读取嵌入代码 → 在另一个 origin（默认 :4321）的
//   静态页嵌入 /embed.js → 打开面板发访客消息 → 后台 Inbox 看到网站徽章并按网站筛选 →
//   回复访客（访客端 SSE 实时收到） → /site/<key> 正常 → 旧 /api/widget/wildway/config 兼容 →
//   删除有会话的网站被拒绝。
//
// 运行：node server/tests/e2e-multisite.mjs
// 环境变量：MOSS_E2E_BASE（默认 http://127.0.0.1:4310）、MOSS_E2E_SITE_PORT（默认 4321）、
//           MOSS_E2E_HEADED=1（有头模式）、MOSS_E2E_KEEP=1（结束后不删新建的测试站点）
// 产物：每步截图写入 /tmp/moss-e2e/NN-<step>.png；结束时打印 PASS/FAIL 汇总，任一失败退出码 1。
//
// 说明：脚本只新建可识别的测试数据（网站名 `E2E 嵌入测试站 <stamp>`、key `e2e-<stamp>`、
// 访客消息与客服回复各一条），不修改/删除现有数据；测试站点因已有会话会被系统阻止删除，
// 默认保留并在结尾打印清理命令（MOSS_E2E_KEEP=1 时相同）。若流程提前失败（未产生会话），
// 会尝试通过 API 删除该测试站点以保持环境干净。

import http from 'node:http';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..', '..');

const BASE = (process.env.MOSS_E2E_BASE || 'http://127.0.0.1:4310').replace(/\/+$/, '');
const SITE_PORT = Number(process.env.MOSS_E2E_SITE_PORT || 4321);
const SITE_ORIGIN = `http://127.0.0.1:${SITE_PORT}`;
const HEADED = process.env.MOSS_E2E_HEADED === '1';
const KEEP = process.env.MOSS_E2E_KEEP === '1';
const OUT_DIR = process.env.MOSS_E2E_OUT || '/tmp/moss-e2e';
const PW_CANDIDATES = [
  process.env.MOSS_E2E_PLAYWRIGHT,
  '/vol1/@appshare/fn-deepseek-harness/pw/node_modules/playwright/index.mjs',
  '/vol1/@appshare/fn-deepseek-harness/pw/node_modules/playwright',
  'playwright',
].filter(Boolean);

const stamp = Date.now().toString(36).slice(-5);
const SITE_NAME = `E2E 嵌入测试站 ${stamp}`;
const SITE_KEY = `e2e-${stamp}`;
const VISITOR_NAME = `E2E 访客 ${stamp}`;
const VISITOR_MSG = `你好，来自第三方站点的访客消息（${stamp}）`;
const AGENT_REPLY = `您好，这里是客服伙伴，已收到你的消息（${stamp}）`;

const DEMO_EMAIL = 'lin@wildway.coffee';
const DEMO_PASSWORD = 'wildway123';

const results = [];
let shotSeq = 0;

/**
 * Playwright npm 包与浏览器缓存版本有时不同步（例如包 1.49 期望 chromium-1148，而机器上缓存的是 1208/1260）。
 * 允许用 MOSS_E2E_BROWSER 指定浏览器可执行文件；未指定时自动在常见缓存目录里找一个可用的 Chromium。
 */
function detectBrowserExecutable() {
  if (process.env.MOSS_E2E_BROWSER) return process.env.MOSS_E2E_BROWSER;
  const roots = [
    path.join(os.homedir(), '.cache', 'ms-playwright'),
    '/root/.cache/ms-playwright',
    path.join(ROOT, '.cache', 'ms-playwright'),
  ];
  for (const root of roots) {
    let entries = [];
    try { entries = fs.readdirSync(root); } catch { continue; }
    const shells = entries.filter((e) => /^chromium_headless_shell-\d+$/.test(e)).sort().reverse();
    for (const dir of shells) {
      for (const rel of ['chrome-headless-shell-linux64/chrome-headless-shell', 'chrome-headless-shell-linux64/headless_shell', 'chrome-linux/headless_shell', 'chrome-linux64/headless_shell']) {
        const file = path.join(root, dir, rel);
        if (fs.existsSync(file)) return file;
      }
    }
    const chromes = entries.filter((e) => /^chromium-\d+$/.test(e)).sort().reverse();
    for (const dir of chromes) {
      for (const rel of ['chrome-linux64/chrome', 'chrome-linux/chrome']) {
        const file = path.join(root, dir, rel);
        if (fs.existsSync(file)) return file;
      }
    }
  }
  return '';
}

async function loadPlaywright() {
  const errors = [];
  for (const spec of PW_CANDIDATES) {
    try {
      const mod = await import(spec);
      const chromium = mod.chromium || mod.default?.chromium;
      if (chromium) return chromium;
      errors.push(`${spec}: 未导出 chromium`);
    } catch (err) {
      errors.push(`${spec}: ${err?.message || err}`);
    }
  }
  throw new Error(`无法加载 Playwright：\n  ${errors.join('\n  ')}`);
}

function attachNoiseFilter(page, bucket) {
  page.on('console', (msg) => {
    if (msg.type() === 'error') bucket.push(msg.text());
  });
  page.on('pageerror', (err) => bucket.push(`pageerror: ${err?.message || err}`));
}

async function runStep(name, fn) {
  try {
    const detail = await fn();
    results.push({ ok: true, name, detail });
    console.log(`  PASS  ${name}${detail ? ` — ${detail}` : ''}`);
  } catch (err) {
    results.push({ ok: false, name, detail: '', error: err });
    console.log(`  FAIL  ${name}`);
    const lines = String(err?.stack || err?.message || err).split('\n').slice(0, 4);
    for (const line of lines) console.log(`        ${line}`);
  }
}

function assert(cond, message) {
  if (!cond) throw new Error(message);
}

// ---------------------------------------------------------------------------
// 第三方静态站（不同 origin），只提供 index.html
// ---------------------------------------------------------------------------
function startStaticSite(html) {
  const server = http.createServer((req, res) => {
    if (req.url === '/' || req.url.startsWith('/?')) {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
      res.end(html);
      return;
    }
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('not found');
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(SITE_PORT, '127.0.0.1', () => resolve(server));
  });
}

// ---------------------------------------------------------------------------
// 主流程
// ---------------------------------------------------------------------------

let browser = null;
let staticServer = null;
let visitorCtx = null;
let adminCtx = null;

const created = { websiteId: '', key: SITE_KEY, name: SITE_NAME, snippet: '', conversationId: '', visitorToken: '' };
const consoleNoise = { admin: [], visitor: [], site: [] };

try {
  await fsp.mkdir(OUT_DIR, { recursive: true });
  const pw = await loadPlaywright();
  console.log(`目标服务：${BASE}（不重启、不清理既有数据）`);
  console.log(`第三方站点 origin：${SITE_ORIGIN}`);
  console.log(`测试网站：${SITE_NAME} / key=${SITE_KEY}`);
  console.log(`截图目录：${OUT_DIR}\n`);

  // 先确认服务在线
  try {
    const ping = await fetch(`${BASE}/api/health`);
    assert(ping.ok, `GET /api/health 返回 HTTP ${ping.status}`);
  } catch (err) {
    throw new Error(`目标服务 ${BASE} 不可用：${err?.message || err}（请确认 4310 正在运行）`);
  }

  const browserExecutable = detectBrowserExecutable();
  if (browserExecutable) console.log(`浏览器：${browserExecutable}${process.env.MOSS_E2E_BROWSER ? '（MOSS_E2E_BROWSER）' : '（自动探测缓存）'}`);
  browser = await pw.launch({ headless: !HEADED, ...(browserExecutable ? { executablePath: browserExecutable } : {}) });

  // =========================================================================
  console.log('── 1. 登录演示例账号 ──');
  // =========================================================================
  adminCtx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN' });
  const admin = await adminCtx.newPage();
  attachNoiseFilter(admin, consoleNoise.admin);
  let shot = async (label) => {
    shotSeq += 1;
    const file = path.join(OUT_DIR, `${String(shotSeq).padStart(2, '0')}-${label}.png`);
    await admin.screenshot({ path: file, fullPage: false }).catch(() => {});
    return file;
  };

  await runStep('打开 /login 并用演示账号登录，进入管理端', async () => {
    await admin.goto(`${BASE}/login`, { waitUntil: 'domcontentloaded' });
    await admin.waitForSelector('.auth-form', { timeout: 15000 });
    // 优先点「一键填入演示账号」，没有则手填
    const fillBtn = admin.locator('.auth-demo__fill');
    if (await fillBtn.count()) await fillBtn.first().click();
    const emailInput = admin.locator('.auth-form input[type="email"], .auth-form input[placeholder="you@studio.co"]').first();
    if (!(await emailInput.inputValue().catch(() => ''))) await emailInput.fill(DEMO_EMAIL);
    const pwInput = admin.locator('.auth-form input[type="password"]').first();
    if (!(await pwInput.inputValue().catch(() => ''))) await pwInput.fill(DEMO_PASSWORD);
    await admin.locator('.auth-form button[type="submit"]').click();
    await admin.waitForFunction(() => !location.pathname.startsWith('/login'), null, { timeout: 15000 });
    await admin.waitForSelector('.inbox, .side-link, .app-shell, .sidebar', { timeout: 15000 });
    await shot('logged-in');
    assert(!admin.url().includes('/login'), `登录后仍停留在登录页：${admin.url()}`);
    return `当前地址 ${new URL(admin.url()).pathname}`;
  });

  // =========================================================================
  console.log('\n── 2. 设置 → 网站 tab：新建网站并读取嵌入代码 ──');
  // =========================================================================
  await runStep('打开设置「网站」tab，点击「新增网站」并创建测试网站', async () => {
    await admin.goto(`${BASE}/settings?tab=websites`, { waitUntil: 'domcontentloaded' });
    await admin.waitForSelector('text=网站列表', { timeout: 15000 });
    await admin.waitForSelector('button:has-text("新增网站")', { timeout: 10000 });
    await shot('websites-tab');
    await admin.locator('button:has-text("新增网站")').first().click();
    await admin.waitForSelector('#site-form', { timeout: 10000 });

    const field = (labelText) => admin.locator(`#site-form label:has-text("${labelText}") input, #site-form label:has-text("${labelText}") textarea`).first();
    await field('网站名称').fill(SITE_NAME);
    await field('网站标识').fill(SITE_KEY);
    await field('允许域名').fill(''); // 留空 = 不限制网站，任意第三方站点可嵌入
    await field('描述').fill('E2E 多网站验收：第三方站点嵌入测试');
    await shot('site-form-filled');
    await admin.locator('button[form="site-form"]').click();

    // 等待弹窗关闭 + 列表出现新卡片
    await admin.waitForFunction(() => !document.querySelector('#site-form'), null, { timeout: 15000 });
    const card = admin.locator(`article.set-websites-card:has-text("${SITE_NAME}")`).first();
    await card.waitFor({ state: 'visible', timeout: 15000 });
    await shot('site-created');
    return `卡片已出现：${SITE_NAME}`;
  });

  await runStep('从网站卡片读取嵌入代码：含 /embed.js 与 data-site=<key>', async () => {
    const card = admin.locator(`article.set-websites-card:has-text("${SITE_NAME}")`).first();
    const snippet = (await card.locator('.set-websites-snippet__code code').first().innerText()).trim();
    assert(snippet.includes('/embed.js'), `嵌入代码不含 /embed.js：${snippet}`);
    assert(snippet.includes(`data-site="${SITE_KEY}"`), `嵌入代码不含 data-site="${SITE_KEY}"：${snippet}`);
    assert(/https?:\/\//.test(snippet), `嵌入代码应使用绝对地址：${snippet}`);
    created.snippet = snippet;
    // 通过 API 找到新建网站的 id（用于后续清理说明）
    const listRes = await adminCtx.request.get(`${BASE}/api/websites`);
    assert(listRes.ok(), `GET /api/websites 返回 HTTP ${listRes.status()}`);
    const list = await listRes.json();
    const items = Array.isArray(list?.items) ? list.items : [];
    const found = items.find((w) => w.key === SITE_KEY);
    if (found) created.websiteId = found.id;
    return snippet;
  });

  // =========================================================================
  console.log('\n── 3. 第三方站点（不同 origin）嵌入 /embed.js ──');
  // =========================================================================
  const thirdPartyHtml = `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>第三方站点 E2E（不同 origin）</title>
  <style>
    body { font-family: system-ui, -apple-system, "PingFang SC", sans-serif; margin: 0; padding: 48px 32px; background: #faf7f2; color: #2c2a26; }
    h1 { font-size: 28px; margin: 0 0 12px; }
    p { color: #6b6458; line-height: 1.7; max-width: 640px; }
    .note { margin-top: 28px; padding: 16px 18px; background: #fff; border: 1px solid #e7e0d4; border-radius: 12px; max-width: 640px; }
    code { background: #f1ece3; padding: 2px 6px; border-radius: 5px; font-size: 12px; }
  </style>
</head>
<body>
  <h1>第三方网站（不同 origin）</h1>
  <p>这个页面由本地 <code>127.0.0.1:${SITE_PORT}</code> 提供，与 Moss Desk 服务 <code>${BASE}</code> 不同源，用来验证「任意网站都能嵌入客服组件」。</p>
  <div class="note">页面下方应出现客服启动按钮；点击后懒加载 <code>/embed/&lt;key&gt;</code> 面板。</div>
  <div id="embed-marker" data-key="${SITE_KEY}" style="margin-top:20px">检查点：embed 脚本已注入</div>
  ${created.snippet}
</body>
</html>
`;
  staticServer = await startStaticSite(thirdPartyHtml);

  visitorCtx = await browser.newContext({ viewport: { width: 1280, height: 860 }, locale: 'zh-CN' });
  const visitor = await visitorCtx.newPage();
  attachNoiseFilter(visitor, consoleNoise.visitor);
  const visitorShot = async (label) => {
    shotSeq += 1;
    const file = path.join(OUT_DIR, `${String(shotSeq).padStart(2, '0')}-${label}.png`);
    await visitor.screenshot({ path: file, fullPage: false }).catch(() => {});
    return file;
  };

  await runStep('第三方页面加载成功并注入 #moss-embed-root（Shadow DOM）', async () => {
    const resp = await visitor.goto(`${SITE_ORIGIN}/`, { waitUntil: 'domcontentloaded' });
    assert(resp && resp.status() === 200, `第三方页面返回 HTTP ${resp?.status()}`);
    await visitor.waitForSelector('#embed-marker', { timeout: 10000 });
    await visitor.waitForSelector('#moss-embed-root', { timeout: 15000 });
    // 启动按钮在 open shadow root 中，Playwright 的 CSS 选择器可穿透
    const launcher = visitor.locator('#moss-embed-root button.launcher');
    await launcher.waitFor({ state: 'visible', timeout: 15000 });
    assert(await launcher.count() === 1, 'Shadow DOM 中应有 1 个启动按钮 button.launcher');
    await visitorShot('third-party-launcher');
    return '启动按钮可见（aria-label=打开在线客服）';
  });

  const visitorFrame = () => visitor.frameLocator('#moss-embed-root iframe');

  await runStep('点击启动按钮 → 懒加载 iframe /embed/<key> → 面板打开', async () => {
    await visitor.locator('#moss-embed-root button.launcher').click();
    const frame = visitorFrame();
    // 面板打开后应看到欢迎语/输入框
    const ta = frame.locator('textarea[aria-label="输入消息"]');
    await ta.waitFor({ state: 'visible', timeout: 20000 });
    await visitorShot('widget-panel-open');
    // iframe 的 src 应指向 /embed/<key>
    const src = await visitor.locator('#moss-embed-root iframe').getAttribute('src');
    assert(src && src.includes(`/embed/${encodeURIComponent(SITE_KEY)}`), `iframe src 应为 /embed/${SITE_KEY}，实际 ${src}`);
    return `iframe src=${src}`;
  });

  await runStep('访客在面板发送消息：出现在访客端对话中', async () => {
    const frame = visitorFrame();
    const ta = frame.locator('textarea[aria-label="输入消息"]');
    await ta.fill(VISITOR_MSG);
    await frame.locator('button[aria-label="发送消息"]').click();
    await frame.locator('.cw-msg--visitor').filter({ hasText: VISITOR_MSG }).first().waitFor({ state: 'visible', timeout: 20000 });
    await visitorShot('visitor-message-sent');
    // 会话 id 供清理/排障
    try {
      const token = await visitor.evaluate(() => {
        try {
          const raw = localStorage.getItem('moss_token:embed') || localStorage.getItem('moss_token') || '';
          return raw;
        } catch { return ''; }
      });
      created.visitorToken = token;
    } catch { /* ignore */ }
    return `消息已发送：${VISITOR_MSG}`;
  });

  // =========================================================================
  console.log('\n── 4. 后台 Inbox：网站徽章、按网站筛选、回复访客 ──');
  // =========================================================================
  await runStep('Inbox 看到该网站徽章（来源网站名称）', async () => {
    await admin.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
    await admin.waitForSelector('.conv-item', { timeout: 20000 });
    const item = admin.locator('.conv-item').filter({ hasText: SITE_NAME }).first();
    await item.waitFor({ state: 'visible', timeout: 15000 });
    const badge = item.locator('.conv-item__site-name').first();
    const badgeText = (await badge.innerText()).trim();
    assert(badgeText === SITE_NAME, `会话徽章应显示来源网站名「${SITE_NAME}」，实际「${badgeText}」`);
    await shot('inbox-site-badge');
    return `徽章：${badgeText}`;
  });

  await runStep('Inbox 按网站筛选：select#inbox-site-filter 选择测试网站 → 仅显示该网站会话', async () => {
    const select = admin.locator('select#inbox-site-filter');
    await select.waitFor({ state: 'visible', timeout: 10000 });
    const labels = await select.locator('option').allInnerTexts();
    const target = labels.find((l) => l.trim() === SITE_NAME) || labels.find((l) => l.includes('E2E'));
    assert(target, `网站筛选下拉中没有「${SITE_NAME}」，实际选项：${labels.join(' | ')}`);
    await select.selectOption({ label: target.trim() });
    await admin.waitForTimeout(300);
    const items = admin.locator('.conv-item');
    const count = await items.count();
    assert(count >= 1, '筛选后应至少显示 1 条会话');
    for (let i = 0; i < count; i += 1) {
      const text = await items.nth(i).innerText();
      assert(text.includes(SITE_NAME), `筛选后第 ${i + 1} 条会话不属于测试网站：${text.slice(0, 80).replace(/\n/g, ' ')}`);
    }
    await shot('inbox-filtered-by-site');
    return `筛选后 ${count} 条会话，全部属于「${target.trim()}」`;
  });

  await runStep('后台打开该会话并回复访客：发送成功', async () => {
    const item = admin.locator('.conv-item').filter({ hasText: SITE_NAME }).first();
    await item.click();
    const composer = admin.locator('textarea[aria-label="回复内容"]');
    await composer.waitFor({ state: 'visible', timeout: 10000 });
    await composer.fill(AGENT_REPLY);
    await shot('inbox-reply-typed');
    await admin.locator('button.composer__send').click();
    await admin.locator('.inbox__thread, .thread').filter({ hasText: AGENT_REPLY }).first().waitFor({ state: 'visible', timeout: 15000 });
    await shot('inbox-reply-sent');
    return '回复已出现在后台对话中';
  });

  await runStep('访客端 SSE 实时收到客服回复（同一 iframe 面板）', async () => {
    const frame = visitorFrame();
    await frame.locator('.cw-msg--agent').filter({ hasText: AGENT_REPLY }).first().waitFor({ state: 'visible', timeout: 15000 });
    await visitorShot('visitor-got-reply');
    return '访客面板出现客服回复气泡';
  });

  // =========================================================================
  console.log('\n── 5. /site/<key> 与旧兼容接口 ──');
  // =========================================================================
  await runStep('公开站点页 /site/<key> 正常打开（200、非 404、渲染店铺/组件）', async () => {
    const sitePage = await browser.newPage();
    attachNoiseFilter(sitePage, consoleNoise.site);
    const resp = await sitePage.goto(`${BASE}/site/${encodeURIComponent(SITE_KEY)}`, { waitUntil: 'domcontentloaded' });
    assert(resp && resp.status() === 200, `/site/${SITE_KEY} 返回 HTTP ${resp?.status()}`);
    await sitePage.waitForTimeout(1500);
    const text = await sitePage.locator('body').innerText();
    assert(!/页面不存在|404|Not Found/i.test(text), `/site/${SITE_KEY} 页面显示错误内容：${text.slice(0, 120).replace(/\n/g, ' ')}`);
    assert(text.trim().length > 30, '站点页内容过短，可能未渲染');
    assert(text.includes('在线客服') || text.includes('添加图片或附件') || text.includes('输入消息') || text.includes('客服'), '站点页未渲染聊天组件/客服内容');
    shotSeq += 1;
    await sitePage.screenshot({ path: path.join(OUT_DIR, `${String(shotSeq).padStart(2, '0')}-site-page.png`), fullPage: false }).catch(() => {});
    await sitePage.close();
    return `HTTP 200，页面文本长度 ${text.trim().length}`;
  });

  await runStep('旧兼容接口 GET /api/widget/wildway/config → 200 + 正确形状 + CORS *', async () => {
    const res = await adminCtx.request.get(`${BASE}/api/widget/wildway/config`, { headers: { origin: 'https://legacy-site.example' } });
    assert(res.status() === 200, `/api/widget/wildway/config 返回 HTTP ${res.status()}`);
    const allow = res.headers()['access-control-allow-origin'];
    assert(allow === '*', `旧兼容 config 应返回 Access-Control-Allow-Origin: *，实际 ${allow ?? '（缺失）'}`);
    const data = await res.json();
    assert(data?.tenant?.slug === 'wildway', `旧兼容 config tenant.slug 应为 wildway，实际 ${JSON.stringify(data?.tenant)}`);
    assert(data?.website?.key === 'wildway', `旧兼容 config website.key 应为 wildway，实际 ${JSON.stringify(data?.website)}`);
    assert(data?.widget?.greeting || data?.greeting, '旧兼容 config 应包含组件欢迎语');
    return `tenant.slug=${data.tenant.slug}, website.key=${data.website.key}`;
  });

  await runStep('公共 config（新站点 key）返回网站覆盖/默认配置且 CORS *', async () => {
    const res = await adminCtx.request.get(`${BASE}/api/public/widget/${encodeURIComponent(SITE_KEY)}/config`, { headers: { origin: 'https://third-party.example' } });
    assert(res.status() === 200, `新站点 config 返回 HTTP ${res.status()}`);
    const allow = res.headers()['access-control-allow-origin'];
    assert(allow === '*', `新站点 config 应返回 Access-Control-Allow-Origin: *`);
    const data = await res.json();
    assert(data?.website?.key === SITE_KEY, `config website.key 应为 ${SITE_KEY}，实际 ${data?.website?.key}`);
    return `website=${data.website.key}`;
  });

  // =========================================================================
  console.log('\n── 6. 删除有会话的网站被拒绝 ──');
  // =========================================================================
  await runStep('设置 → 网站：删除测试网站被阻止（409 SITE_IN_USE，卡片仍在）', async () => {
    await admin.goto(`${BASE}/settings?tab=websites`, { waitUntil: 'domcontentloaded' });
    await admin.waitForSelector('text=网站列表', { timeout: 15000 });
    const card = admin.locator(`article.set-websites-card:has-text("${SITE_NAME}")`).first();
    await card.waitFor({ state: 'visible', timeout: 10000 });
    await card.locator(`button[aria-label="删除网站 ${SITE_NAME}"]`).click();
    await admin.waitForSelector('.confirm-card', { timeout: 8000 });
    await admin.locator('.confirm-card__actions button:has-text("删除网站")').click();
    // 等待错误 toast
    const toast = admin.locator('.toast--error, .toast').filter({ hasText: /已有会话|无法删除|会话记录/ }).first();
    await toast.waitFor({ state: 'visible', timeout: 10000 });
    const toastText = (await toast.innerText()).trim();
    await shot('delete-blocked-toast');
    // 卡片仍在
    await admin.waitForTimeout(400);
    assert(await admin.locator(`article.set-websites-card:has-text("${SITE_NAME}")`).count() >= 1, '被拒绝删除后网站卡片应仍然存在');
    return toastText.replace(/\n/g, ' ').slice(0, 80);
  });

  // =========================================================================
  console.log('\n── 7. 管理端 API 仍可用（bootstrap 带 websites、按网站过滤会话） ──');
  // =========================================================================
  await runStep('GET /api/bootstrap：websites 含新站点，会话带 site_id/site', async () => {
    const res = await adminCtx.request.get(`${BASE}/api/bootstrap`);
    assert(res.ok(), `bootstrap 返回 HTTP ${res.status()}`);
    const boot = await res.json();
    assert(Array.isArray(boot?.websites) && boot.websites.some((w) => w.key === SITE_KEY), `bootstrap.websites 应包含 ${SITE_KEY}`);
    const conv = (boot.conversations || []).find((c) => (c.messages || []).some((m) => String(m.body || '').includes(VISITOR_MSG)));
    assert(conv, 'bootstrap.conversations 里找不到本次 E2E 访客会话');
    assert(conv.site_id && conv.site?.key === SITE_KEY, `会话应归属 ${SITE_KEY}，实际 site=${JSON.stringify(conv.site)}`);
    created.conversationId = conv.id;
    if (conv.contact_id && !created.websiteId) {
      const site = (boot.websites || []).find((w) => w.key === SITE_KEY);
      if (site) created.websiteId = site.id;
    }
    return `会话 ${conv.id} 归属网站 ${conv.site?.name} (${conv.site?.key})`;
  });

  await runStep('GET /api/conversations?siteId=<新站点>：只返回该网站会话', async () => {
    const bootRes = await adminCtx.request.get(`${BASE}/api/websites`);
    const list = await bootRes.json();
    const site = (list?.items || []).find((w) => w.key === SITE_KEY);
    assert(site, `网站列表里找不到 ${SITE_KEY}`);
    const res = await adminCtx.request.get(`${BASE}/api/conversations?siteId=${encodeURIComponent(site.id)}`);
    assert(res.ok(), `GET /api/conversations?siteId= 返回 HTTP ${res.status()}`);
    const data = await res.json();
    const items = Array.isArray(data?.conversations) ? data.conversations : (Array.isArray(data) ? data : []);
    assert(items.length >= 1, '按网站过滤应至少返回 1 条会话');
    assert(items.every((c) => c.site_id === site.id), '过滤结果应全部属于该网站');
    return `siteId=${site.id} → ${items.length} 条会话`;
  });
} catch (err) {
  results.push({ ok: false, name: 'E2E 运行中断', detail: '', error: err });
  console.error(`\nE2E 运行中断：${err?.stack || err}`);
} finally {
  // 清理：若流程早期失败（没有产生会话），尝试删除本次创建的测试网站；有会话则保留并提示
  try {
    if (adminCtx && created.websiteId && !created.conversationId) {
      const res = await adminCtx.request.delete(`${BASE}/api/websites/${encodeURIComponent(created.websiteId)}`);
      if (res.ok()) console.log(`\n清理：已删除无会话的测试网站 ${SITE_NAME}（${SITE_KEY}）`);
      else console.log(`\n清理：未能删除测试网站 ${SITE_NAME}（HTTP ${res.status()}），请手动处理`);
    } else if (created.conversationId) {
      console.log(`\n注意：测试网站「${SITE_NAME}」（key=${SITE_KEY}，id=${created.websiteId || '见 bootstrap'}）下已有 E2E 会话，按契约会被拒绝删除，已保留。`);
      console.log(`      如需清理：在设置「网站」tab 手动删除该网站前需先删除其会话；或仅保留作为多网站演示数据。`);
    }
  } catch (err) {
    console.log(`\n清理解析失败（忽略）：${err?.message || err}`);
  }
  if (staticServer) await new Promise((resolve) => staticServer.close(() => resolve()));
  if (browser) await browser.close().catch(() => {});
}

// ---------------------------------------------------------------------------
// 汇总
// ---------------------------------------------------------------------------
const noise = (arr) => arr.filter((t) => !/favicon|net::ERR_ABORTED|Failed to load resource.*favicon/i.test(t));
const allNoise = [
  ...noise(consoleNoise.admin).map((t) => `[admin] ${t}`),
  ...noise(consoleNoise.visitor).map((t) => `[visitor] ${t}`),
  ...noise(consoleNoise.site).map((t) => `[site] ${t}`),
];
if (allNoise.length) {
  console.log(`\n浏览器控制台错误（${allNoise.length} 条，仅供参考，可能来自第三方环境）：`);
  for (const line of allNoise.slice(0, 8)) console.log(`  - ${line.slice(0, 200)}`);
}

const passed = results.filter((r) => r.ok).length;
const failed = results.filter((r) => !r.ok).length;
console.log(`\n${'─'.repeat(64)}`);
console.log(`多网站 E2E：${passed} 通过，${failed} 失败，共 ${passed + failed} 步`);
console.log(`截图：${OUT_DIR}/`);
if (failed > 0) {
  console.log('\n失败项：');
  for (const r of results.filter((x) => !x.ok)) {
    console.log(`  - ${r.name}`);
    console.log(`    ${String(r.error?.message || r.error).split('\n')[0]}`);
  }
  console.log('\n提示：若服务正在被其他会话重启/构建，请确认 4310 已是包含多网站能力的版本后重跑。');
}
process.exit(failed > 0 ? 1 : 0);
