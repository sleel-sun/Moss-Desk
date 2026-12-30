import { useCallback, useEffect, useRef, useState } from 'react';
import Icon from './Icon.jsx';
import { formatClock } from '../lib/format.js';

const DEFAULT_TENANT = 'wildway';
const MAX_ATTACHMENTS = 6;
const MAX_FILE_SIZE = 8 * 1024 * 1024;
const ALLOWED_EXTENSIONS = ['png', 'jpg', 'jpeg', 'webp', 'gif', 'pdf', 'txt', 'csv', 'zip'];
const ALLOWED_MIME_TYPES = [
  'image/png', 'image/jpeg', 'image/webp', 'image/gif',
  'application/pdf', 'text/plain', 'text/csv',
  'application/zip', 'application/x-zip-compressed',
];
const ACCEPT_FILES = '.png,.jpg,.jpeg,.webp,.gif,.pdf,.txt,.csv,.zip,image/png,image/jpeg,image/webp,image/gif,application/pdf,text/plain,text/csv,application/zip';

function newToken(prefix = 'visitor') {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

function readToken(key, prefix) {
  try {
    const existing = localStorage.getItem(key);
    if (existing) return existing;
    const token = newToken(prefix);
    localStorage.setItem(key, token);
    return token;
  } catch {
    return newToken(prefix);
  }
}

function persistToken(key, token) {
  try {
    if (key && token) localStorage.setItem(key, token);
  } catch {
    /* storage can be unavailable in private / embedded contexts */
  }
}

function visibleMessages(list = []) {
  return list.filter((m) => m && m.author_type !== 'note' && m.author_type !== 'system');
}

function mergeMessages(prev, incoming) {
  const map = new Map();
  for (const m of prev) map.set(m.id, m);
  for (const m of incoming) map.set(m.id, m);
  return [...map.values()].sort((a, b) => new Date(a.created_at) - new Date(b.created_at));
}

function normalizeConfig(data, slug) {
  const widget = data?.widget || data || {};
  const tenantName = data?.tenant?.name || '';
  const demo = slug === DEFAULT_TENANT;
  const brandName = widget.brandName || tenantName || (demo ? '野径咖啡' : '在线客服');
  return {
    brandName,
    replyTime: widget.replyTime || '通常 1 分钟内回复',
    color: widget.color || '#1F4D3E',
    accent: widget.accent || '#E86745',
    greeting: widget.greeting || (demo ? '嗨，需要帮你挑一支豆子吗？' : `嗨，需要 ${brandName} 帮忙吗？`),
    introTitle: widget.introTitle || (demo ? '嗨，我是小野' : `嗨，这里是 ${brandName}`),
    introText: widget.introText || (demo
      ? '野径咖啡的在线助手，通常 1 分钟内回复。'
      : `${brandName} 的在线客服，通常 1 分钟内回复。`),
    quickReplies: Array.isArray(widget.quickReplies) ? widget.quickReplies.filter(Boolean) : [],
    autoReply: widget.autoReply || '',
    offlineText: widget.offlineText || '',
    showBranding: widget.showBranding !== false,
  };
}

function publicRequest(path, { method = 'GET', body } = {}) {
  return fetch(path, {
    method,
    credentials: 'same-origin',
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  }).then(async (res) => {
    let data = null;
    try { data = await res.json(); } catch { /* non-JSON error body */ }
    if (!res.ok) {
      const err = new Error(data?.error || `请求失败（${res.status}）`);
      err.status = res.status;
      err.code = data?.code;
      throw err;
    }
    return data;
  }, () => {
    const err = new Error('网络连接不太稳定，请稍后再试');
    err.network = true;
    throw err;
  });
}

async function uploadFile(slug, token, file) {
  const form = new FormData();
  form.append('file', file);
  let res;
  try {
    res = await fetch(`/api/public/widget/${encodeURIComponent(slug)}/uploads?token=${encodeURIComponent(token)}`, {
      method: 'POST',
      credentials: 'same-origin',
      body: form,
    });
  } catch {
    const err = new Error('网络连接不太稳定，附件没有上传成功');
    err.network = true;
    throw err;
  }
  let data = null;
  try { data = await res.json(); } catch { /* ignore */ }
  if (!res.ok) {
    const err = new Error(data?.error || '附件没有上传成功，请重试');
    err.status = res.status;
    err.code = data?.code;
    throw err;
  }
  const attachment = data?.attachment || data;
  if (!attachment?.url) throw new Error('附件上传返回异常，请重试');
  return attachment;
}

function fileKind(file) {
  return file?.type?.startsWith('image/') || /\.(png|jpe?g|webp|gif)$/i.test(file?.name || '') ? 'image' : 'file';
}

function isAllowedFile(file) {
  const name = String(file?.name || '').toLowerCase();
  const ext = name.includes('.') ? name.split('.').pop() : '';
  return ALLOWED_EXTENSIONS.includes(ext) || ALLOWED_MIME_TYPES.includes(file?.type || '');
}

function formatBytes(size) {
  const n = Number(size);
  if (!Number.isFinite(n) || n <= 0) return '';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(n < 10240 ? 1 : 0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

function messageAttachments(meta) {
  const list = [];
  const seen = new Set();
  for (const att of Array.isArray(meta?.attachments) ? meta.attachments : []) {
    if (!att || typeof att.url !== 'string' || !att.url || seen.has(att.url)) continue;
    seen.add(att.url);
    const image = att.kind === 'image' || /^image\//i.test(att.mime || '');
    list.push({
      id: att.id || att.url,
      url: att.url,
      name: att.name || (image ? '图片' : '附件'),
      size: att.size,
      kind: image ? 'image' : 'file',
    });
  }
  // Backwards compatibility: older messages stored a single `meta.image` URL.
  if (typeof meta?.image === 'string' && meta.image && !seen.has(meta.image)) {
    list.unshift({ id: 'legacy-image', url: meta.image, name: meta.imageAlt || '图片', kind: 'image' });
  }
  return list;
}

function sendErrorMessage(err) {
  if (err?.status === 413) return '附件太大了，请压缩后再发送';
  if (err?.status === 415) return '暂不支持这种附件类型';
  if (err?.status === 429) return '发送太频繁了，请稍后再试';
  if (err?.status === 400 && !/[\u4e00-\u9fff]/.test(err.message || '')) return '消息没有发出去，请检查内容后再试';
  return err?.message || '消息没有发出去，请稍后再试';
}

function uploadErrorMessage(err) {
  if (err?.status === 413) return '附件不能超过 8 MB';
  if (err?.status === 415) return '暂不支持这种文件类型';
  if (err?.status === 429) return '上传太频繁了，请稍后再试';
  if (err?.status === 403 || err?.status === 404) return '会话已过期，请稍后重新发送';
  return err?.message || '附件没有上传成功，请重试';
}

/* ---------- chat product orders (meta.type === 'order') ---------- */

function orderStatusInfo(status) {
  const key = String(status || '').trim().toLowerCase();
  if (key === 'paid') return { label: '已支付', tone: 'paid' };
  if (key === 'failed' || key === 'cancelled' || key === 'canceled' || key === 'closed') {
    return { label: '已关闭', tone: 'closed' };
  }
  return { label: '待支付', tone: 'pending' };
}

function formatOrderMoney(cents, currency = 'cny') {
  const value = Number(cents);
  const safe = Number.isFinite(value) ? value / 100 : 0;
  const code = String(currency || 'cny').toLowerCase();
  const symbols = { cny: '¥', rmb: '¥', usd: '$', eur: '€', gbp: '£', jpy: '¥', hkd: 'HK$' };
  const symbol = symbols[code];
  const digits = code === 'jpy' ? 0 : 2;
  const text = safe.toLocaleString('zh-CN', { minimumFractionDigits: digits, maximumFractionDigits: digits });
  return symbol ? `${symbol}${text}` : `${text} ${code.toUpperCase()}`;
}

function formatOrderDateTime(value) {
  if (!value) return '';
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getMonth() + 1}月${date.getDate()}日 ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** Only http(s) payment links are rendered as anchors; anything else is ignored. */
function safeOrderPayUrl(...values) {
  for (const value of values) {
    const raw = typeof value === 'string' ? value.trim() : '';
    if (!raw) continue;
    try {
      const base = typeof window !== 'undefined' && window.location ? window.location.origin : 'http://localhost';
      const parsed = new URL(raw, base);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') return parsed.href;
    } catch {
      /* ignore malformed links */
    }
  }
  return '';
}

function OrderCard({ meta }) {
  const snapshot = meta?.order && typeof meta.order === 'object' ? meta.order : {};
  const statusInfo = orderStatusInfo(meta?.status ?? snapshot.status);
  const orderNo = String(meta?.orderNo || snapshot.orderNo || snapshot.order_no || meta?.orderId || snapshot.id || '—');
  const rawItems = Array.isArray(meta?.items) && meta.items.length
    ? meta.items
    : (Array.isArray(snapshot.items) ? snapshot.items : []);
  const items = rawItems.filter((item) => item && typeof item === 'object');
  const currency = String(meta?.currency || snapshot.currency || 'cny').toLowerCase();
  const fallbackTotal = items.reduce((sum, item) => {
    const qty = Math.max(1, Math.floor(Number(item?.qty) || 1));
    const unit = Number.isFinite(Number(item?.priceCents))
      ? Number(item.priceCents)
      : (Number.isFinite(Number(item?.price)) ? Number(item.price) : 0);
    return sum + unit * qty;
  }, 0);
  const amountCents = Number.isFinite(Number(meta?.amountCents))
    ? Number(meta.amountCents)
    : (Number.isFinite(Number(snapshot.amountCents)) ? Number(snapshot.amountCents) : fallbackTotal);
  const payUrl = safeOrderPayUrl(meta?.payUrl, meta?.checkoutUrl, snapshot.checkoutUrl, snapshot.payUrl, snapshot.pay_url);
  const paidAtText = formatOrderDateTime(meta?.paidAt || snapshot.paidAt || snapshot.paid_at);
  const isPaid = statusInfo.tone === 'paid';
  const isPending = statusInfo.tone === 'pending';
  const isClosed = statusInfo.tone === 'closed';

  return (
    <div className={`cw-order cw-order--${statusInfo.tone}`}>
      <div className="cw-order__head">
        <span className="cw-order__eyebrow"><Icon name="cart" size={12} /> 商品订单</span>
        <span className={`cw-order__status cw-order__status--${statusInfo.tone}`}>
          <i aria-hidden="true" />{statusInfo.label}
        </span>
      </div>

      {items.length > 0 ? (
        <ul className="cw-order__items">
          {items.map((item, index) => {
            const name = String(item.name || item.title || '商品');
            const qty = Math.max(1, Math.floor(Number(item.qty) || 1));
            const unit = Number.isFinite(Number(item.priceCents))
              ? Number(item.priceCents)
              : (Number.isFinite(Number(item.price)) ? Number(item.price) : null);
            const lineTotal = unit !== null ? unit * qty : null;
            return (
              <li className="cw-order__item" key={`${item.id || name}-${index}`}>
                <div className="cw-order__item-main">
                  <span className="cw-order__item-name">{name}</span>
                  {lineTotal !== null ? (
                    <span className="cw-order__item-amount">{formatOrderMoney(lineTotal, currency)}</span>
                  ) : null}
                </div>
                <span className="cw-order__item-meta">
                  {unit !== null ? `${formatOrderMoney(unit, currency)} × ${qty}` : `数量 × ${qty}`}
                </span>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="cw-order__empty">客服为你准备的商品订单</p>
      )}

      <div className="cw-order__total">
        <span>合计</span>
        <strong>{formatOrderMoney(amountCents, currency)}</strong>
      </div>

      <div className="cw-order__meta">
        <span>订单号</span>
        <code>{orderNo}</code>
      </div>

      {isPaid ? (
        <div className="cw-order__paid" role="status">
          <span className="cw-order__paid-mark" aria-hidden="true"><Icon name="check" size={13} /></span>
          <span className="cw-order__paid-text">
            <strong>支付成功</strong>
            <em>{paidAtText ? `${paidAtText} 完成支付` : '订单已支付'}</em>
          </span>
        </div>
      ) : null}

      {isPending && payUrl ? (
        <a
          className="cw-order__pay"
          href={payUrl}
          target="_blank"
          rel="noreferrer"
          aria-label={`前往支付订单 ${orderNo}`}
        >
          <span className="cw-order__pay-label">
            <Icon name="shield" size={13} />
            去支付 <strong>{formatOrderMoney(amountCents, currency)}</strong>
          </span>
          <Icon name="arrowUpRight" size={14} />
        </a>
      ) : null}

      {isPending && !payUrl ? (
        <p className="cw-order__note">
          <Icon name="clock" size={12} /> 支付链接正在生成，请稍候；如长时间未出现，请联系客服。
        </p>
      ) : null}

      {isPending ? (
        <p className="cw-order__hint">
          <span className="cw-order__pulse" aria-hidden="true" />
          支付完成后订单状态会自动更新，无需刷新页面。
        </p>
      ) : null}

      {isPaid && payUrl ? (
        <a className="cw-order__link" href={payUrl} target="_blank" rel="noreferrer">
          查看支付页面 <Icon name="external" size={12} />
        </a>
      ) : null}

      {isPaid ? (
        <p className="cw-order__hint cw-order__hint--paid">
          <Icon name="check" size={12} /> 客服已同步看到支付成功，会尽快为你安排。
        </p>
      ) : null}

      {isClosed ? (
        <p className="cw-order__note">
          <Icon name="info" size={12} /> 订单已关闭，如仍需购买请联系客服重新下单。
        </p>
      ) : null}
    </div>
  );
}

export default function ChatWidget({
  variant = 'floating',
  autoOpen = false,
  tenantSlug = DEFAULT_TENANT,
  tokenKey = null,
  tokenPrefix = 'visitor',
  embedded = false,
}) {
  const inline = variant === 'inline';
  const tenant = String(tenantSlug || DEFAULT_TENANT);
  const isDemo = tenant === DEFAULT_TENANT;
  const resolvedTokenKey = tokenKey || `moss.widget.${tenant}.${tokenPrefix}`;
  // Embedded mode (iframe in /embed/<key>): the host page's launcher drives
  // visibility, so the panel starts hidden and unread starts at zero.
  const initialOpen = embedded ? false : (autoOpen || inline);

  const [identity, setIdentity] = useState(() => ({
    slug: tenant,
    key: resolvedTokenKey,
    token: readToken(resolvedTokenKey, tokenPrefix),
  }));
  const identityRef = useRef(identity);
  identityRef.current = identity;
  const tokenRef = useRef(identity.token);
  useEffect(() => { tokenRef.current = identity.token; }, [identity.token]);
  const identityReady = identity.slug === tenant && identity.key === resolvedTokenKey;

  const [config, setConfig] = useState(null);
  const [convId, setConvId] = useState(null);
  const convIdRef = useRef(null);
  const [messages, setMessages] = useState([]);
  const [open, setOpen] = useState(initialOpen);
  const openRef = useRef(initialOpen);
  const [teaser, setTeaser] = useState(false);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [pending, setPending] = useState([]);
  const pendingRef = useRef([]);
  const [error, setError] = useState('');
  const [unread, setUnread] = useState(embedded ? 0 : 1);
  const [agentTyping, setAgentTyping] = useState(false);
  const [sessionReady, setSessionReady] = useState(false);
  // The visitor SSE channel requires a real contact (created by the first message),
  // so the stream stays closed on a fresh page until a session/contact exists.
  const [sessionContact, setSessionContact] = useState(false);
  const [sseNonce, setSseNonce] = useState(0);
  const bodyRef = useRef(null);
  const inputRef = useRef(null);
  const textareaRef = useRef(null);
  const fileInputRef = useRef(null);
  const typingPingRef = useRef(0);
  const agentTypingTimer = useRef(null);
  const adoptedTokenRef = useRef(null);

  useEffect(() => { openRef.current = open; }, [open]);

  // Embedded mode: the parent page toggles the panel and can ask it to close.
  useEffect(() => {
    if (!embedded) return undefined;
    if (typeof window === 'undefined' || window.parent === window) return undefined;
    const onEmbedMessage = (event) => {
      if (event.source !== window.parent) return;
      const data = event.data;
      if (!data || typeof data !== 'object') return;
      if (data.type === 'moss:embed:visibility') {
        const visible = Boolean(data.visible);
        setOpen(visible);
        openRef.current = visible;
        if (visible) {
          setUnread(0);
          setTeaser(false);
        } else {
          setAgentTyping(false);
        }
      } else if (data.type === 'moss:embed:close') {
        setOpen(false);
        openRef.current = false;
        setAgentTyping(false);
      }
    };
    window.addEventListener('message', onEmbedMessage);
    return () => window.removeEventListener('message', onEmbedMessage);
  }, [embedded]);

  // Embedded mode: tell the parent page about open / unread / config readiness.
  const configReady = Boolean(config);
  useEffect(() => {
    if (!embedded) return;
    if (typeof window === 'undefined' || window.parent === window) return;
    try {
      window.parent.postMessage({
        type: 'moss:widget:state',
        open,
        unread,
        ready: configReady,
      }, '*');
    } catch {
      /* parent may have navigated away; state reporting is best-effort */
    }
  }, [embedded, open, unread, configReady]);

  const setPendingAttachments = useCallback((next) => {
    pendingRef.current = next;
    setPending(next);
  }, []);

  const adoptToken = useCallback((next) => {
    if (!next || next === tokenRef.current) return;
    const current = identityRef.current;
    persistToken(current.key, next);
    tokenRef.current = next;
    setIdentity((prev) => (prev.slug === current.slug && prev.key === current.key ? { ...prev, token: next } : prev));
  }, []);

  // Tenant or storage-key change: start from a clean session bound to the new identity.
  useEffect(() => {
    if (identity.slug === tenant && identity.key === resolvedTokenKey) return;
    const prevSlug = identity.slug;
    const nextToken = readToken(resolvedTokenKey, tokenPrefix);
    tokenRef.current = nextToken;
    adoptedTokenRef.current = null;
    setIdentity({ slug: tenant, key: resolvedTokenKey, token: nextToken });
    if (prevSlug !== tenant) setConfig(null);
    setConvId(null);
    convIdRef.current = null;
    setMessages([]);
    setUnread(embedded ? 0 : 1);
    setPendingAttachments([]);
    setInput('');
    setError('');
    setUploading(false);
    setAgentTyping(false);
    clearTimeout(agentTypingTimer.current);
    setSessionReady(false);
    setSessionContact(false);
    setTeaser(false);
    if (fileInputRef.current) fileInputRef.current.value = '';
  }, [tenant, resolvedTokenKey, tokenPrefix, identity.slug, identity.key, embedded, setPendingAttachments]);

  // Widget config for this tenant.
  useEffect(() => {
    if (!identityReady) return undefined;
    let alive = true;
    publicRequest(`/api/public/widget/${encodeURIComponent(identity.slug)}/config`)
      .then((data) => { if (alive) setConfig(normalizeConfig(data, identity.slug)); })
      .catch(() => { if (alive) setConfig(normalizeConfig(null, identity.slug)); });
    return () => { alive = false; };
  }, [identityReady, identity.slug]);

  // Restore or create the visitor session.
  useEffect(() => {
    if (!identityReady) return undefined;
    let alive = true;
    const { slug, key, token } = identity;
    publicRequest(`/api/public/widget/${encodeURIComponent(slug)}/session?token=${encodeURIComponent(token)}`)
      .then((data) => {
        if (!alive) return;
        const returned = typeof data?.token === 'string' ? data.token : '';
        if (returned && returned !== token && returned !== adoptedTokenRef.current) {
          adoptedTokenRef.current = returned;
          persistToken(key, returned);
          tokenRef.current = returned;
          setIdentity((prev) => (prev.slug === slug && prev.key === key ? { ...prev, token: returned } : prev));
          return;
        }
        const list = data?.messages || data?.conversation?.messages || [];
        const cid = data?.conversationId || data?.conversation?.id || null;
        setConvId(cid);
        convIdRef.current = cid;
        setMessages(visibleMessages(list));
        setSessionContact(Boolean(data?.contactId));
        setSessionReady(true);
      })
      .catch((err) => {
        if (!alive) return;
        if ([400, 403, 404].includes(err?.status) && tokenRef.current === token) {
          // The stored visitor token is no longer valid: drop the old
          // conversation view and start over with a fresh token.
          setConvId(null);
          convIdRef.current = null;
          setMessages([]);
          setSessionReady(false);
          const fresh = newToken(tokenPrefix);
          persistToken(key, fresh);
          tokenRef.current = fresh;
          setIdentity((prev) => (prev.slug === slug && prev.key === key ? { ...prev, token: fresh } : prev));
          return;
        }
        // Network / server hiccup: keep the widget usable; sending will retry.
        setSessionReady(true);
      });
    return () => { alive = false; };
  }, [identityReady, identity, tokenPrefix]);

  // Visitor-side live updates over the public tenant SSE channel.
  useEffect(() => {
    if (!identityReady || !sessionReady || !sessionContact || !identity.token) return undefined;
    const { slug, token } = identity;
    let source;
    try {
      source = new EventSource(`/api/public/widget/${encodeURIComponent(slug)}/events?token=${encodeURIComponent(token)}`);
    } catch {
      return undefined;
    }
    let closed = false;
    let reconnectTimer = null;

    const onMessage = (event) => {
      let payload;
      try { payload = JSON.parse(event.data); } catch { return; }
      if (!payload) return;
      const conversation = payload.conversation;
      const incoming = [];
      const cid = payload.conversationId
        || conversation?.id
        || payload.message?.conversation_id
        || null;
      if (cid) {
        setConvId(cid);
        convIdRef.current = cid;
      }
      if (Array.isArray(conversation?.messages)) incoming.push(...visibleMessages(conversation.messages));
      if (payload.message) incoming.push(...visibleMessages([payload.message]));
      if (incoming.length) setMessages((prev) => mergeMessages(prev, incoming));
      const latest = payload.message;
      if (latest && latest.author_type !== 'visitor' && latest.author_type !== 'note' && latest.author_type !== 'system') {
        setAgentTyping(false);
        clearTimeout(agentTypingTimer.current);
        if (!openRef.current) setUnread((n) => n + 1);
      }
    };

    const onTyping = (event) => {
      let payload;
      try { payload = JSON.parse(event.data); } catch { return; }
      if (!payload || payload.from !== 'agent') return;
      if (payload.conversationId && convIdRef.current && payload.conversationId !== convIdRef.current) return;
      setAgentTyping(true);
      clearTimeout(agentTypingTimer.current);
      agentTypingTimer.current = setTimeout(() => setAgentTyping(false), 3200);
    };

    const onReset = () => {
      setConvId(null);
      convIdRef.current = null;
      setMessages([]);
      setUnread(embedded ? 0 : 1);
    };

    // The agent's order card is refreshed server-side when payment settles. Merge by
    // message id so the visitor's open chat updates from 待支付 to 已支付 without a reload.
    // This event is not a new agent reply: do not bump unread or touch the typing indicator.
    const onOrderUpdated = (event) => {
      let payload;
      try { payload = JSON.parse(event.data); } catch { return; }
      if (!payload) return;
      const conversation = payload.conversation;
      const cid = payload.conversationId
        || conversation?.id
        || payload.message?.conversation_id
        || null;
      if (cid && convIdRef.current && cid !== convIdRef.current) return;
      if (cid) {
        setConvId(cid);
        convIdRef.current = cid;
      }
      const incoming = [];
      if (Array.isArray(conversation?.messages)) incoming.push(...visibleMessages(conversation.messages));
      if (payload.message) incoming.push(...visibleMessages([payload.message]));
      if (incoming.length) setMessages((prev) => mergeMessages(prev, incoming));
    };

    source.addEventListener('message', onMessage);
    source.addEventListener('typing', onTyping);
    source.addEventListener('reset', onReset);
    source.addEventListener('order.updated', onOrderUpdated);
    source.onerror = () => {
      // EventSource retries transient failures itself; only re-open manually when it gave up.
      if (closed) return;
      if (source.readyState === EventSource.CLOSED) {
        reconnectTimer = setTimeout(() => {
          if (!closed) setSseNonce((n) => n + 1);
        }, 3000);
      }
    };

    return () => {
      closed = true;
      clearTimeout(reconnectTimer);
      source.removeEventListener('message', onMessage);
      source.removeEventListener('typing', onTyping);
      source.removeEventListener('reset', onReset);
      source.removeEventListener('order.updated', onOrderUpdated);
      source.close();
    };
  }, [identityReady, identity, sessionReady, sessionContact, sseNonce, embedded]);

  useEffect(() => () => {
    clearTimeout(agentTypingTimer.current);
  }, []);

  // A soft teaser bubble invites the visitor in after a beat.
  useEffect(() => {
    if (open || inline || embedded || !config) return undefined;
    const timer = setTimeout(() => setTeaser(true), 1800);
    return () => clearTimeout(timer);
  }, [open, inline, embedded, Boolean(config)]);

  useEffect(() => {
    if (!open) return;
    const el = bodyRef.current;
    if (el) el.scrollTop = el.scrollHeight;
    if (inline) inputRef.current?.focus?.({ preventScroll: true });
  }, [messages.length, agentTyping, pending.length, open, inline]);

  useEffect(() => {
    const onOpen = () => {
      setOpen(true);
      setTeaser(false);
      setUnread(0);
      setTimeout(() => inputRef.current?.focus?.({ preventScroll: true }), 180);
    };
    window.addEventListener('moss:open-chat', onOpen);
    return () => window.removeEventListener('moss:open-chat', onOpen);
  }, []);

  useEffect(() => {
    if (!open || (inline && !embedded)) return undefined;
    const timer = setTimeout(() => inputRef.current?.focus?.({ preventScroll: true }), 220);
    return () => clearTimeout(timer);
  }, [open, inline, embedded]);

  const autoGrow = () => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 96)}px`;
  };

  useEffect(() => { autoGrow(); }, [input]);

  const openChat = () => {
    setOpen(true);
    setTeaser(false);
    setUnread(0);
  };

  const closeChat = () => {
    if (inline && !embedded) return;
    setOpen(false);
    openRef.current = false;
    setAgentTyping(false);
    if (embedded && typeof window !== 'undefined' && window.parent !== window) {
      try {
        window.parent.postMessage({ type: 'moss:widget:close' }, '*');
      } catch {
        /* parent may be gone; closing locally is enough */
      }
    }
  };

  const announceTyping = (value) => {
    setInput(value);
    if (!value.trim() || !sessionReady || !sessionContact) return;
    const now = Date.now();
    if (now - typingPingRef.current < 1800) return;
    typingPingRef.current = now;
    const { slug, token } = identityRef.current;
    publicRequest(`/api/public/widget/${encodeURIComponent(slug)}/typing`, {
      method: 'POST',
      body: { token },
    }).catch(() => {});
  };

  const sendMessage = async (preset) => {
    if (sending || uploading) return;
    const body = String(preset ?? input).trim();
    const attachmentIds = pendingRef.current.map((a) => a.id).filter(Boolean);
    if (!body && attachmentIds.length === 0) return;
    const { slug, token } = identityRef.current;
    setSending(true);
    setError('');
    try {
      const res = await publicRequest(`/api/public/widget/${encodeURIComponent(slug)}/messages`, {
        method: 'POST',
        body: { token, body, ...(attachmentIds.length ? { attachments: attachmentIds } : {}) },
      });
      const nextToken = typeof res?.visitorToken === 'string' ? res.visitorToken : '';
      setSessionContact(true);
      if (nextToken && nextToken !== tokenRef.current) adoptToken(nextToken);
      const cid = res?.conversationId || res?.conversation?.id || res?.message?.conversation_id || null;
      if (cid) {
        setConvId(cid);
        convIdRef.current = cid;
      }
      const incoming = [];
      if (Array.isArray(res?.messages)) incoming.push(...visibleMessages(res.messages));
      if (Array.isArray(res?.conversation?.messages)) incoming.push(...visibleMessages(res.conversation.messages));
      if (res?.message) incoming.push(...visibleMessages([res.message]));
      if (incoming.length) setMessages((prev) => mergeMessages(prev, incoming));
      setInput('');
      setPendingAttachments([]);
      setOpen(true);
      setUnread(0);
      setTeaser(false);
      requestAnimationFrame(() => textareaRef.current?.focus?.({ preventScroll: true }));
    } catch (err) {
      setError(sendErrorMessage(err));
    } finally {
      setSending(false);
    }
  };

  const onPickFiles = async (event) => {
    const files = Array.from(event.target.files || []);
    event.target.value = '';
    if (!files.length || uploading) return;
    const { slug, token } = identityRef.current;
    setUploading(true);
    setError('');
    try {
      for (const file of files) {
        if (pendingRef.current.length >= MAX_ATTACHMENTS) {
          setError(`一次最多添加 ${MAX_ATTACHMENTS} 个附件`);
          break;
        }
        if (!isAllowedFile(file)) {
          setError('仅支持图片、PDF、TXT、CSV 或 ZIP 附件');
          continue;
        }
        if (file.size > MAX_FILE_SIZE) {
          setError(`「${file.name}」超过 8 MB，请压缩后再上传`);
          continue;
        }
        try {
          const att = await uploadFile(slug, token, file);
          if (!att?.id) {
            setError('附件上传返回异常，请重试');
            continue;
          }
          const kind = att.kind === 'image' || /^image\//i.test(att.mime || file.type || '') ? 'image' : fileKind(file);
          setPendingAttachments([...pendingRef.current, {
            id: att.id,
            name: att.name || file.name || '附件',
            size: att.size ?? file.size,
            mime: att.mime || file.type || '',
            url: att.url,
            kind,
          }]);
        } catch (err) {
          setError(uploadErrorMessage(err));
        }
      }
    } finally {
      setUploading(false);
    }
  };

  const removePending = (id) => {
    setPendingAttachments(pendingRef.current.filter((att) => att.id !== id));
  };

  const onKeyDown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      sendMessage();
    }
  };

  const style = config ? {
    '--cw-primary': config.color || '#1F4D3E',
    '--cw-accent': config.accent || '#E86745',
  } : undefined;

  const brandName = config?.brandName || (isDemo ? '野径咖啡' : '在线客服');
  const hasConversation = messages.some((m) => m.author_type === 'visitor');
  const quickReplies = (config?.quickReplies || []).slice(0, 4);
  const assistantMark = isDemo ? '野' : brandName.slice(0, 1);
  const canSend = Boolean(input.trim()) || pending.length > 0;

  return (
    <div className={`cw ${inline ? 'cw--inline' : 'cw--floating'} ${embedded ? 'cw--embedded' : ''} ${open ? 'is-open' : ''}`} style={style}>
      {!inline && !open && (
        <>
          {teaser && config && (
            <button type="button" className="cw-teaser" onClick={openChat}>
              <span className="cw-teaser__mark">{brandName.slice(0, 1)}</span>
              <span className="cw-teaser__text">{config.greeting || '嗨，需要帮忙吗？'}</span>
              <span className="cw-teaser__close" aria-hidden="true" />
            </button>
          )}
          <button type="button" className="cw-launcher" onClick={openChat} aria-label={`打开 ${brandName} 在线客服`}>
            <span className="cw-launcher__ring" aria-hidden="true" />
            <Icon name="message" size={25} strokeWidth={1.7} />
            {unread > 0 && <span className="cw-launcher__badge">{unread > 9 ? '9+' : unread}</span>}
            <span className="cw-launcher__label">在线客服</span>
          </button>
        </>
      )}

      {open && (
        <section className="cw-panel" role="dialog" aria-label={`${brandName} 在线客服`}>
          <header className="cw-head">
            <span className="cw-head__mark">{brandName.slice(0, 1)}</span>
            <div className="cw-head__text">
              <strong>{brandName}</strong>
              <span><i className="cw-online-dot" /> 在线 · {config?.replyTime || '通常 1 分钟内回复'}</span>
            </div>
            {(!inline || embedded) && (
              <button type="button" className="cw-head__close" onClick={closeChat} aria-label="收起聊天">
                <Icon name="x" size={17} />
              </button>
            )}
            {inline && !embedded && (
              <span className="cw-head__tag"><i />LIVE</span>
            )}
          </header>

          <div className="cw-body" ref={bodyRef}>
            {!hasConversation && (
              <div className="cw-intro">
                <span className="cw-intro__avatar">{brandName.slice(0, 1)}</span>
                <div className="cw-intro__card">
                  <span className="cw-intro__eyebrow">{isDemo ? 'WILDWAY · 小野在线' : `${brandName} · 在线客服`}</span>
                  <strong>{config?.introTitle || `嗨，我是${brandName}的小助手`}</strong>
                  <p>{config?.introText || '想找一支适合你的豆子，还是想咨询订单？直接发消息就好。'}</p>
                </div>
                {quickReplies.length > 0 && (
                  <div className="cw-quick">
                    <span className="cw-quick__label">可以这样问</span>
                    <div className="cw-quick__list">
                      {quickReplies.map((q) => (
                        <button key={q} type="button" className="cw-quick__item" onClick={() => sendMessage(q)} disabled={sending || uploading}>
                          {q}
                          <Icon name="arrowUpRight" size={12} />
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            {messages.length > 0 && (
              <div className="cw-messages">
                {messages.map((m, index) => {
                  const fromVisitor = m.author_type === 'visitor';
                  const automated = !!m.meta?.automated;
                  const prev = messages[index - 1];
                  const metaKey = (x) => `${x.author_type}|${x.author_name || ''}|${x.meta?.automated ? 'auto' : 'human'}`;
                  const showMeta = !prev
                    || metaKey(prev) !== metaKey(m)
                    || new Date(m.created_at).getTime() - new Date(prev.created_at).getTime() > 300000;
                  const attachments = messageAttachments(m.meta);
                  const hasBody = Boolean(String(m.body || '').trim());
                  const mediaOnly = !hasBody && attachments.length > 0;
                  const orderMeta = m.meta?.type === 'order' ? m.meta : null;
                  return (
                    <div key={m.id} className={`cw-msg ${fromVisitor ? 'cw-msg--visitor' : 'cw-msg--agent'} ${showMeta ? 'cw-msg--group-start' : ''} ${orderMeta ? 'cw-msg--order' : ''}`}>
                      {!fromVisitor && (
                        <span className="cw-msg__avatar" aria-hidden="true">
                          {automated ? assistantMark : (m.author_name || brandName).slice(0, 1)}
                        </span>
                      )}
                      <div className="cw-msg__stack">
                        {showMeta && !fromVisitor && (
                          <span className="cw-msg__who">
                            {automated && isDemo ? '小野 · 自动回复' : (automated ? '自动回复' : (m.author_name || '客服伙伴'))}
                          </span>
                        )}
                        {orderMeta ? (
                          <OrderCard meta={orderMeta} />
                        ) : (hasBody || attachments.length > 0) && (
                          <div className={`cw-msg__bubble ${mediaOnly ? 'cw-msg__bubble--media' : ''}`}>
                            {hasBody && <div className="cw-msg__text">{m.body}</div>}
                            {attachments.length > 0 && (
                              <div className={`cw-msg__atts ${mediaOnly ? 'cw-msg__atts--only' : ''}`}>
                                {attachments.map((att) => (att.kind === 'image' ? (
                                  <a
                                    key={att.id}
                                    className="cw-att cw-att--image"
                                    href={att.url}
                                    target="_blank"
                                    rel="noreferrer"
                                    title={att.name}
                                  >
                                    <img src={att.url} alt={att.name || '图片'} loading="lazy" />
                                  </a>
                                ) : (
                                  <a
                                    key={att.id}
                                    className="cw-att cw-att--file"
                                    href={att.url}
                                    target="_blank"
                                    rel="noreferrer"
                                    download={att.name || undefined}
                                    title={`查看 ${att.name}`}
                                  >
                                    <span className="cw-att__icon"><Icon name="paperclip" size={12} /></span>
                                    <span className="cw-att__meta">
                                      <strong>{att.name}</strong>
                                      {formatBytes(att.size) && <em>{formatBytes(att.size)}</em>}
                                    </span>
                                  </a>
                                )))}
                              </div>
                            )}
                          </div>
                        )}
                        <span className="cw-msg__time">{formatClock(m.created_at)}</span>
                      </div>
                    </div>
                  );
                })}
                {agentTyping && (
                  <div className="cw-msg cw-msg--agent cw-msg__typing">
                    <span className="cw-msg__avatar" aria-hidden="true">{assistantMark}</span>
                    <div className="cw-msg__typing-bubble"><span /><span /><span /></div>
                  </div>
                )}
              </div>
            )}

            {!hasConversation && messages.length === 0 && !config && (
              <div className="cw-skeleton" aria-hidden="true">
                <span /><span /><span />
              </div>
            )}
          </div>

          {error && (
            <div className="cw-error" role="alert">
              <Icon name="info" size={13} /> {error}
            </div>
          )}

          <footer className="cw-foot">
            {(pending.length > 0 || uploading) && (
              <div className="cw-pending" aria-live="polite">
                {pending.map((att) => (
                  <span key={att.id} className={`cw-pending__item ${att.kind === 'image' ? 'cw-pending__item--image' : ''}`}>
                    {att.kind === 'image' && att.url
                      ? <img className="cw-pending__thumb" src={att.url} alt="" />
                      : <span className="cw-pending__icon"><Icon name="paperclip" size={11} /></span>}
                    <span className="cw-pending__name">{att.name}</span>
                    <button
                      type="button"
                      className="cw-pending__remove"
                      aria-label={`移除 ${att.name}`}
                      onClick={() => removePending(att.id)}
                      disabled={sending}
                    >
                      <Icon name="x" size={10} />
                    </button>
                  </span>
                ))}
                {uploading && (
                  <span className="cw-pending__status">
                    <span className="cw-spinner" /> 正在上传…
                  </span>
                )}
              </div>
            )}
            <div className="cw-composer">
              <button
                type="button"
                className="cw-composer__upload"
                onClick={() => fileInputRef.current?.click()}
                disabled={uploading || pending.length >= MAX_ATTACHMENTS}
                aria-label="添加图片或附件"
                title="添加图片或文件（单个不超过 8 MB）"
              >
                <Icon name="paperclip" size={16} />
              </button>
              <input
                ref={fileInputRef}
                type="file"
                className="cw-file"
                multiple
                accept={ACCEPT_FILES}
                onChange={onPickFiles}
                tabIndex={-1}
                aria-hidden="true"
              />
              <textarea
                ref={(el) => { textareaRef.current = el; inputRef.current = el; }}
                className="cw-composer__input"
                rows={1}
                value={input}
                onChange={(e) => announceTyping(e.target.value)}
                onKeyDown={onKeyDown}
                placeholder="输入消息…"
                aria-label="输入消息"
                maxLength={1200}
              />
              <button
                type="button"
                className="cw-composer__send"
                onClick={() => sendMessage()}
                disabled={sending || uploading || !canSend}
                aria-label="发送消息"
              >
                {sending ? <span className="cw-spinner" /> : <Icon name="send" size={17} />}
              </button>
            </div>
            <div className="cw-foot__hint">
              <span>按 Enter 发送 · Shift + Enter 换行</span>
              {config?.showBranding !== false && (
                <span className="cw-branding">Powered by <strong>Moss Desk</strong></span>
              )}
            </div>
          </footer>
        </section>
      )}
    </div>
  );
}
