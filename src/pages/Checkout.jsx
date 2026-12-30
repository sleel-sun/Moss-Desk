import { useCallback, useEffect, useRef, useState } from 'react';
import Icon from '../components/Icon.jsx';
import { LogoMark } from '../components/Logo.jsx';
import '../styles/checkout.css';

/* ==========================================================================
   Moss Desk · 支付页 /pay/:orderNo
   - 公共页面，无需登录；读取 GET /api/public/orders/:orderNo
   - 沙箱：POST .../pay-sandbox；Stripe / Ypay：跳转 checkoutUrl
   - Ypay：轮询时 POST .../sync 主动查单；`?return=1` 回跳只触发同步，不作为入账依据
   - 页面可见时每 3.5s 轮询，直到 paid / failed / cancelled
   ========================================================================== */

const POLL_MS = 3500;
const TERMINAL = new Set(['paid', 'failed', 'cancelled']);

const STATUS_META = {
  pending: { label: '等待支付', tone: 'pending' },
  paid: { label: '支付成功', tone: 'paid' },
  failed: { label: '支付失败', tone: 'failed' },
  cancelled: { label: '订单已取消', tone: 'cancelled' },
};

const PLAN_COPY = {
  monthly: { title: '按月订阅', sub: '每 1 个月自动续订，可随时取消' },
  biweekly: { title: '双周订阅', sub: '每 2 周自动续订，可随时取消' },
};

class ApiError extends Error {
  constructor(message, status = 0) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

async function requestJson(path, { method = 'GET', body } = {}) {
  const hasBody = body !== undefined;
  let res;
  try {
    res = await fetch(path, {
      method,
      credentials: 'same-origin',
      cache: 'no-store',
      headers: hasBody ? { 'Content-Type': 'application/json' } : undefined,
      body: hasBody ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiError('网络连接失败，请检查网络后重试', 0);
  }

  let text = '';
  try {
    text = await res.text();
  } catch {
    text = '';
  }
  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
  }

  if (!res.ok) {
    const raw = data && typeof data === 'object' ? data.error || data.message : '';
    const fallback = res.status === 404 || res.status === 410
      ? '未找到这笔订单'
      : res.status >= 500
        ? '服务暂时不可用，请稍后重试'
        : res.status === 409
          ? '订单状态已变化，请刷新后重试'
          : '请求未能完成，请稍后重试';
    throw new ApiError(String(raw || fallback), res.status);
  }
  if (data === null) {
    throw new ApiError('服务返回了无法解析的数据，请稍后重试', res.status);
  }
  return data;
}

/** 兼容 `{ order }` 包装与直接的公共订单形状；把外层附带的字段合并进订单。 */
function extractOrder(data) {
  if (!data || typeof data !== 'object') return null;
  const wrapped = data.order && typeof data.order === 'object' ? data.order : null;
  const base = wrapped || (typeof data.status === 'string' || typeof data.orderNo === 'string' ? data : null);
  if (!base) return null;
  const merged = { ...base };
  const extras = [
    'slug', 'tenantSlug', 'checkoutUrl', 'checkout_url', 'stripeUrl',
    'emailQueued', 'emailConfigured', 'email', 'provider', 'kind', 'plan', 'customer', 'note',
    'ypayTradeNo', 'ypay_trade_no', 'paidVia', 'siteKey',
  ];
  if (wrapped) {
    for (const key of extras) {
      if (merged[key] === undefined && data[key] !== undefined) merged[key] = data[key];
    }
  }
  return merged;
}

/** 合并轮询/操作返回的新订单，保留此前已知但新响应里缺失的辅助字段。 */
function mergeOrder(prev, fresh) {
  if (!prev) return fresh;
  if (!fresh) return prev;
  const next = { ...prev, ...fresh };
  const keep = ['slug', 'tenantSlug', 'checkoutUrl', 'checkout_url', 'emailQueued', 'emailConfigured', 'email', 'note', 'ypayTradeNo', 'ypay_trade_no'];
  for (const key of keep) {
    if ((fresh[key] === undefined || fresh[key] === null || fresh[key] === '') && prev[key] !== undefined && prev[key] !== null) {
      next[key] = prev[key];
    }
  }
  return next;
}

async function fetchOrderByPath(orderPath) {
  const data = await requestJson(orderPath);
  const order = extractOrder(data);
  if (!order) throw new ApiError('订单数据格式异常，请稍后重试', 200);
  return order;
}

function readSessionId() {
  try {
    const params = new URLSearchParams(window.location.search || '');
    const value = params.get('session_id') || params.get('sessionId') || '';
    return String(value).trim();
  } catch {
    return '';
  }
}

/**
 * Ypay 支付完成后的回跳标记（?return=1）。
 * 它只用于触发一次主动查单同步，绝不能作为支付成功的依据。
 */
function readReturnFlag() {
  try {
    const params = new URLSearchParams(window.location.search || '');
    const value = String(params.get('return') || '').trim().toLowerCase();
    return value === '1' || value === 'true' || value === 'yes';
  } catch {
    return false;
  }
}

function safeCheckoutUrl(value) {
  if (typeof value !== 'string') return '';
  const url = value.trim();
  if (!url) return '';
  if (url.startsWith('/')) return url.startsWith('//') ? '' : url;
  try {
    const parsed = new URL(url);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') return parsed.href;
  } catch {
    /* ignore */
  }
  return '';
}

function normalizeSlug(value) {
  const slug = String(value || '').trim();
  if (!slug) return '';
  return /^[a-zA-Z0-9-]{1,64}$/.test(slug) ? slug : '';
}

function readEmailState(order) {
  const nested = order && order.email && typeof order.email === 'object' ? order.email : {};
  const pickBool = (...values) => values.find((value) => typeof value === 'boolean');
  return {
    configured: pickBool(
      order?.emailConfigured,
      order?.email_configured,
      nested.configured,
      nested.smtpConfigured,
      nested.emailConfigured,
    ),
    queued: pickBool(order?.emailQueued, order?.email_queued, nested.queued, nested.emailQueued),
  };
}

function emailCopy({ configured, queued }, email) {
  const to = email || '你的邮箱';
  if (configured === false) {
    if (queued === false) {
      return {
        tone: 'warn',
        title: '确认邮件暂未发送',
        text: '商户尚未配置 SMTP，确认邮件暂未发送；订单本身已支付成功，可在设置中查看订单与邮件记录。',
      };
    }
    return {
      tone: 'warn',
      title: '确认邮件已加入队列',
      text: '商户尚未配置 SMTP：已加入邮件队列，配置 SMTP 后将发送，可在设置中查看。',
    };
  }
  if (configured === true) {
    return {
      tone: 'ok',
      title: '确认邮件已发送',
      text: `确认邮件已发送至 ${to}，请查收（若未收到，请检查垃圾邮件文件夹）。`,
    };
  }
  if (queued === true) {
    return {
      tone: 'info',
      title: '确认邮件已加入队列',
      text: `确认邮件已加入邮件队列，将发送至 ${to}，请留意查收。`,
    };
  }
  if (queued === false) {
    return {
      tone: 'warn',
      title: '确认邮件未进入队列',
      text: '确认邮件暂未进入发送队列，可在设置中查看订单与邮件记录；订单本身已支付成功。',
    };
  }
  return {
    tone: 'info',
    title: '确认邮件',
    text: `确认邮件将发送至 ${to}，请留意查收。`,
  };
}

function formatMoney(cents, currency = 'cny') {
  const value = Number(cents);
  const safe = Number.isFinite(value) ? value / 100 : 0;
  const code = String(currency || 'cny').toLowerCase();
  const symbols = { cny: '¥', rmb: '¥', usd: '$', eur: '€', gbp: '£', jpy: '¥', hkd: 'HK$' };
  const symbol = symbols[code];
  const digits = code === 'jpy' ? 0 : 2;
  let number = safe.toFixed(digits);
  try {
    number = safe.toLocaleString('zh-CN', { minimumFractionDigits: digits, maximumFractionDigits: digits });
  } catch {
    /* keep toFixed fallback */
  }
  return symbol ? `${symbol}${number}` : `${number} ${code.toUpperCase()}`;
}

function currencyLabel(code) {
  const c = String(code || 'cny').toLowerCase();
  if (c === 'cny' || c === 'rmb') return '人民币 CNY';
  return c.toUpperCase();
}

function formatDateTime(value) {
  if (!value) return '';
  const raw = String(value).trim();
  if (!raw) return '';
  let date = new Date(raw);
  if (Number.isNaN(date.getTime())) date = new Date(raw.replace(' ', 'T'));
  if (Number.isNaN(date.getTime())) return raw;
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}年${pad(date.getMonth() + 1)}月${pad(date.getDate())}日 ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function toCents(value) {
  const n = Number(value);
  return Number.isFinite(n) ? Math.round(n) : 0;
}

function toQty(value) {
  const n = Math.floor(Number(value));
  return Number.isFinite(n) && n > 0 ? n : 1;
}

function StatusMark({ tone }) {
  if (tone === 'paid') {
    return (
      <div className="checkout-mark checkout-mark--paid" aria-hidden="true">
        <span className="checkout-mark__burst" />
        <svg viewBox="0 0 72 72" role="presentation" focusable="false">
          <circle className="checkout-mark__ring" cx="36" cy="36" r="31" />
          <path className="checkout-mark__tick" d="M22.5 37.5 32 47l17.5-20" />
        </svg>
      </div>
    );
  }
  if (tone === 'failed' || tone === 'cancelled') {
    return (
      <div className={`checkout-mark checkout-mark--${tone}`} aria-hidden="true">
        <Icon name={tone === 'failed' ? 'x' : 'minus'} size={25} strokeWidth={1.9} />
      </div>
    );
  }
  return null;
}

function CheckoutShell({ slug, returnHref, returnLabel = '返回商城', children }) {
  const storeSlug = normalizeSlug(slug) || 'wildway';
  const fallbackHref = `/site/${encodeURIComponent(storeSlug)}`;
  // `undefined` = mall order (stay on the storefront); `null` = chat order whose merchant
  // site has no public host configured, so the shell must not link anywhere.
  const href = returnHref === undefined ? fallbackHref : returnHref;
  const brandMark = (
    <>
      <LogoMark size={32} />
      <span className="logo__text">
        <span className="logo__word">moss<span className="logo__dot">.</span></span>
        <span className="logo__tag">desk</span>
      </span>
    </>
  );
  return (
    <div className="checkout">
      <div className="checkout__backdrop" aria-hidden="true">
        <span className="checkout__blob checkout__blob--lime" />
        <span className="checkout__blob checkout__blob--coral" />
      </div>

      <header className="checkout__top">
        <div className="checkout__top-inner">
          {href ? (
            <a className="checkout__brand" href={href} aria-label={`Moss Desk · ${returnLabel}`}>
              {brandMark}
            </a>
          ) : (
            <span className="checkout__brand">{brandMark}</span>
          )}
          <div className="checkout__top-right">
            <span className="checkout__secure">
              <Icon name="shield" size={14} />
              安全支付<span className="checkout__secure-hide"> · 无需登录</span>
            </span>
          </div>
        </div>
      </header>

      <main className="checkout__main">{children}</main>

      <footer className="checkout__foot">
        <p>本页面由 <strong>Moss Desk</strong> 提供支付支持 · 订单金额与状态以服务端记录为准</p>
        {href ? (
          <a className="checkout__foot-link" href={href}>
            {returnLabel} <Icon name="arrowRight" size={13} />
          </a>
        ) : null}
      </footer>
    </div>
  );
}

/**
 * Chat-order exit button. The payment page is opened in a new tab from the chat widget,
 * so the customer belongs back in that still-open chat tab: close this tab, and when the
 * browser refuses, go to the merchant's own site or ask for a manual tab close. Never
 * send a chat-order customer to Moss Desk's built-in /site/:key demo mall.
 */
function ReturnToChatButton({ returnUrl, onBlocked }) {
  const [closing, setClosing] = useState(false);
  const timerRef = useRef(null);

  useEffect(() => () => {
    if (timerRef.current) window.clearTimeout(timerRef.current);
  }, []);

  const handleClick = () => {
    if (closing) return;
    setClosing(true);
    try {
      window.close();
    } catch {
      /* ignore */
    }
    timerRef.current = window.setTimeout(() => {
      if (returnUrl) {
        window.location.assign(returnUrl);
        return;
      }
      setClosing(false);
      if (onBlocked) onBlocked();
    }, 320);
  };

  return (
    <button
      type="button"
      className="checkout-btn checkout-btn--primary checkout-btn--lg"
      onClick={handleClick}
      disabled={closing}
      aria-busy={closing}
    >
      {closing ? (
        <><span className="checkout-spinner" aria-hidden="true" />正在返回聊天窗口…</>
      ) : (
        <><Icon name="message" size={16} />返回聊天窗口</>
      )}
    </button>
  );
}

export function CheckoutPage({ orderNo }) {
  const cleanOrderNo = String(orderNo || '').trim();
  const orderPath = `/api/public/orders/${encodeURIComponent(cleanOrderNo)}`;

  const [phase, setPhase] = useState('loading'); // loading | ready | error
  const [order, setOrder] = useState(null);
  const [loadError, setLoadError] = useState(null);
  const [notFound, setNotFound] = useState(false);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [action, setAction] = useState(null); // null | sandbox | sync | refresh
  const [actionError, setActionError] = useState(null);
  const [failedAction, setFailedAction] = useState(null); // sandbox | sync | refresh
  const [notice, setNotice] = useState(null); // { tone, text }
  const [copied, setCopied] = useState(false);
  const [chatCloseBlocked, setChatCloseBlocked] = useState(false);

  const aliveRef = useRef(true);
  const busyRef = useRef(false);
  const autoSyncRef = useRef('');
  const copyTimerRef = useRef(null);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
      if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
    };
  }, []);

  /* ---------- 初始加载 / 404 / 错误 ---------- */
  useEffect(() => {
    let cancelled = false;
    setPhase('loading');
    setOrder(null);
    setLoadError(null);
    setNotFound(false);
    setActionError(null);
    setFailedAction(null);
    setNotice(null);
    setAction(null);
    setCopied(false);
    setChatCloseBlocked(false);
    busyRef.current = false;
    autoSyncRef.current = '';

    if (!cleanOrderNo) {
      setNotFound(true);
      setLoadError('缺少订单号，无法查询订单');
      setPhase('error');
      return () => { cancelled = true; };
    }

    (async () => {
      try {
        const data = await requestJson(orderPath);
        if (cancelled) return;
        const fresh = extractOrder(data);
        if (!fresh) throw new ApiError('订单数据格式异常，请稍后重试', 200);
        setOrder(fresh);
        setPhase('ready');
      } catch (err) {
        if (cancelled) return;
        if (err && (err.status === 404 || err.status === 410)) {
          setNotFound(true);
          setLoadError(err.message || '未找到这笔订单');
        } else {
          setLoadError((err && err.message) || '订单加载失败，请稍后重试');
        }
        setPhase('error');
      }
    })();

    return () => { cancelled = true; };
  }, [orderPath, cleanOrderNo, reloadNonce]);

  /* ---------- 轮询：页面可见时每 3.5s 刷新，直到终态 ---------- */
  const rawStatus = String(order?.status || '').trim().toLowerCase();
  const status = order ? (rawStatus || 'pending') : 'pending';
  const statusMeta = STATUS_META[status] || { label: rawStatus || '处理中', tone: 'pending' };
  const provider = order ? String(order.provider || '').trim().toLowerCase() : '';
  const returnFlag = readReturnFlag();

  useEffect(() => {
    if (phase !== 'ready' || !order) return undefined;
    if (status !== 'pending') return undefined;

    let stopped = false;
    let timer = null;

    const schedule = (delay = POLL_MS) => {
      if (stopped) return;
      if (timer) window.clearTimeout(timer);
      timer = window.setTimeout(tick, delay);
    };

    async function tick() {
      timer = null;
      if (stopped) return;
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        schedule(POLL_MS);
        return;
      }
      if (busyRef.current) {
        schedule(700);
        return;
      }
      try {
        // Ypay 没有可靠的客户端回跳入账：轮询时主动向 Ypay 查单并同步订单状态。
        // 3.5s 一次的频率仅在 pending 阶段触发，不会无休止地请求。
        const data = provider === 'ypay'
          ? await requestJson(`${orderPath}/sync`, { method: 'POST', body: {} })
          : await requestJson(orderPath);
        if (stopped) return;
        const fresh = extractOrder(data);
        if (fresh) {
          setOrder((prev) => mergeOrder(prev, fresh));
          const next = String(fresh.status || '').toLowerCase();
          if (TERMINAL.has(next)) return; // 状态变化后由 effect 清理计时器
        }
      } catch {
        /* 轮询失败保持当前界面，稍后自动重试 */
      }
      schedule();
    }

    schedule();

    const onVisibility = () => {
      if (stopped) return;
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        if (timer) {
          window.clearTimeout(timer);
          timer = null;
        }
        if (busyRef.current) schedule(700);
        else tick();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      stopped = true;
      if (timer) window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [phase, status, orderPath, reloadNonce, provider]);

  /* ---------- 支付操作 ---------- */
  const performSync = useCallback(async ({ silent = false } = {}) => {
    if (!cleanOrderNo || busyRef.current) return null;
    busyRef.current = true;
    if (!silent) {
      setAction('sync');
      setActionError(null);
      setFailedAction(null);
    }
    try {
      const sid = readSessionId();
      const data = await requestJson(`${orderPath}/sync`, {
        method: 'POST',
        body: sid ? { session_id: sid } : {},
      });
      let fresh = extractOrder(data);
      if (!fresh || !fresh.status) {
        try {
          fresh = await fetchOrderByPath(orderPath);
        } catch {
          fresh = null;
        }
      }
      if (!aliveRef.current) return fresh;
      if (fresh) {
        setOrder((prev) => mergeOrder(prev, fresh));
        const next = String(fresh.status || '').toLowerCase();
        if (TERMINAL.has(next)) {
          setNotice(null);
        } else {
          setNotice({
            tone: 'info',
            text: '暂未查询到支付成功记录。如果你刚刚完成支付，请稍等几秒后重试；页面也会自动刷新订单状态。',
          });
        }
      } else if (!silent) {
        setNotice({ tone: 'info', text: '暂未查询到支付结果，页面会自动刷新订单状态，请稍候。' });
      }
      return fresh;
    } catch (err) {
      if (!aliveRef.current) return null;
      if (!silent) {
        setActionError((err && err.message) || '同步支付状态失败，请稍后重试');
        setFailedAction('sync');
      } else {
        setNotice({
          tone: 'warn',
          text: '自动同步支付结果暂未成功，正在重试；也可以点击“我已完成支付，刷新状态”手动确认。',
        });
      }
      return null;
    } finally {
      busyRef.current = false;
      if (aliveRef.current && !silent) {
        setAction((prev) => (prev === 'sync' ? null : prev));
      }
    }
  }, [orderPath, cleanOrderNo]);

  const paySandbox = useCallback(async () => {
    if (!cleanOrderNo || busyRef.current) return;
    busyRef.current = true;
    setAction('sandbox');
    setActionError(null);
    setFailedAction(null);
    setNotice(null);
    try {
      const data = await requestJson(`${orderPath}/pay-sandbox`, { method: 'POST', body: {} });
      let fresh = extractOrder(data);
      if (!fresh || !fresh.status) {
        try {
          fresh = await fetchOrderByPath(orderPath);
        } catch {
          fresh = null;
        }
      }
      if (!aliveRef.current) return;
      if (fresh) {
        setOrder((prev) => mergeOrder(prev, fresh));
        if (!TERMINAL.has(String(fresh.status || '').toLowerCase())) {
          setNotice({ tone: 'info', text: '支付请求已提交，正在确认订单状态，请稍候…' });
        }
      }
    } catch (err) {
      if (!aliveRef.current) return;
      let settled = false;
      if (err && (err.status === 409 || err.status === 400)) {
        // 可能已被支付或状态已变化：先拉取最新订单再决定是否报错
        try {
          const latest = await fetchOrderByPath(orderPath);
          if (latest && aliveRef.current) {
            setOrder((prev) => mergeOrder(prev, latest));
            if (TERMINAL.has(String(latest.status || '').toLowerCase())) settled = true;
          }
        } catch {
          /* ignore */
        }
      }
      if (settled || !aliveRef.current) return;
      setActionError((err && err.message) || '模拟支付失败，请稍后重试');
      setFailedAction('sandbox');
    } finally {
      busyRef.current = false;
      if (aliveRef.current) setAction((prev) => (prev === 'sandbox' ? null : prev));
    }
  }, [orderPath, cleanOrderNo]);

  const reloadOrder = useCallback(async () => {
    if (!cleanOrderNo || busyRef.current) return;
    busyRef.current = true;
    setAction('refresh');
    setActionError(null);
    setFailedAction(null);
    try {
      const fresh = await fetchOrderByPath(orderPath);
      if (!aliveRef.current) return;
      if (fresh) {
        setOrder((prev) => mergeOrder(prev, fresh));
        setPhase('ready');
        setNotice(null);
      }
    } catch (err) {
      if (!aliveRef.current) return;
      if (err && (err.status === 404 || err.status === 410)) {
        setNotFound(true);
        setOrder(null);
        setLoadError(err.message || '未找到这笔订单');
        setPhase('error');
      } else {
        setActionError((err && err.message) || '刷新订单失败，请稍后重试');
        setFailedAction('refresh');
      }
    } finally {
      busyRef.current = false;
      if (aliveRef.current) setAction((prev) => (prev === 'refresh' ? null : prev));
    }
  }, [orderPath, cleanOrderNo]);

  /* ---------- 支付回跳（Stripe session_id / Ypay ?return=1）或缺 Ypay 链接时自动同步一次 ---------- */
  useEffect(() => {
    if (phase !== 'ready' || !order) return;
    if (status !== 'pending') return;
    const sid = readSessionId();
    const ypayReturn = readReturnFlag();
    const prov = String(order.provider || '').trim().toLowerCase();
    if (prov === 'sandbox') return;
    const payUrl = safeCheckoutUrl(order.checkoutUrl || order.checkout_url || order.stripeUrl);
    const missingYpayLink = prov === 'ypay' && !payUrl;
    if (!sid && !ypayReturn && !missingYpayLink) return;
    const key = `${cleanOrderNo}:${sid || (ypayReturn ? 'return' : 'ypay-missing')}`;
    if (autoSyncRef.current === key) return;
    autoSyncRef.current = key;
    performSync({ silent: true });
  }, [phase, status, order, cleanOrderNo, performSync]);

  /* ---------- 进入终态后清理操作提示 ---------- */
  useEffect(() => {
    if (TERMINAL.has(status)) {
      setActionError(null);
      setFailedAction(null);
      setNotice(null);
    }
  }, [status]);

  const retryFailed = () => {
    if (busyRef.current) return;
    if (failedAction === 'sandbox') paySandbox();
    else if (failedAction === 'sync') performSync();
    else if (failedAction === 'refresh') reloadOrder();
  };

  const copyOrderNo = useCallback(async () => {
    const text = String(order?.orderNo || order?.order_no || cleanOrderNo || '').trim();
    if (!text) return;
    let ok = false;
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
        ok = true;
      }
    } catch {
      ok = false;
    }
    if (!ok) {
      try {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.top = '-1000px';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        ok = document.execCommand('copy');
        document.body.removeChild(ta);
      } catch {
        ok = false;
      }
    }
    if (!ok) {
      setNotice({ tone: 'warn', text: '复制失败，请长按或手动选择订单号复制。' });
      return;
    }
    setCopied(true);
    if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
    copyTimerRef.current = window.setTimeout(() => {
      if (aliveRef.current) setCopied(false);
    }, 1800);
  }, [order, cleanOrderNo]);

  /* ---------- 加载中 ---------- */
  if (phase === 'loading') {
    return (
      <CheckoutShell slug="wildway">
        <div className="checkout-loading" role="status" aria-live="polite" aria-busy="true">
          <div className="checkout-loading__spinner" aria-hidden="true" />
          <p className="checkout-loading__title">正在读取订单…</p>
          <p className="checkout-loading__sub">
            正在从支付服务获取订单 <span className="mono">{cleanOrderNo || '—'}</span> 的最新状态
          </p>
          <div className="checkout-skeleton" aria-hidden="true">
            <div className="checkout-skeleton__hero">
              <span className="checkout-sk checkout-sk--line checkout-sk--short" />
              <span className="checkout-sk checkout-sk--title" />
              <span className="checkout-sk checkout-sk--line" />
              <span className="checkout-sk checkout-sk--line checkout-sk--mid" />
              <span className="checkout-sk checkout-sk--btn" />
            </div>
            <div className="checkout-skeleton__side">
              <span className="checkout-sk checkout-sk--line checkout-sk--short" />
              <span className="checkout-sk checkout-sk--line checkout-sk--mid" />
              <span className="checkout-sk checkout-sk--line" />
              <span className="checkout-sk checkout-sk--line" />
              <span className="checkout-sk checkout-sk--rule" />
              <span className="checkout-sk checkout-sk--title checkout-sk--sm" />
            </div>
          </div>
        </div>
      </CheckoutShell>
    );
  }

  /* ---------- 404 / 加载失败 ---------- */
  if (phase === 'error' || !order) {
    const errorTitle = notFound ? '没有找到这笔订单' : '订单加载失败';
    const errorText = loadError
      || (notFound ? '订单号可能有误，或者订单已不存在。' : '暂时无法读取订单信息，请稍后重试。');
    return (
      <CheckoutShell slug="wildway">
        <section className="checkout-error" role="alert">
          <div className="checkout-error__mark" aria-hidden="true">
            <Icon name={notFound ? 'search' : 'info'} size={25} />
          </div>
          <p className="checkout-kicker"><i />{notFound ? 'Order not found' : 'Something went wrong'}</p>
          <h1 className="checkout-error__title">{errorTitle}</h1>
          <p className="checkout-error__text">{errorText}</p>
          {cleanOrderNo ? (
            <p className="checkout-error__code">
              <span>订单号</span>
              <code>{cleanOrderNo}</code>
            </p>
          ) : null}
          <div className="checkout-actions checkout-actions--center">
            <button
              type="button"
              className="checkout-btn checkout-btn--primary"
              onClick={() => setReloadNonce((n) => n + 1)}
            >
              <Icon name="refresh" size={15} /> 重新加载
            </button>
            <a className="checkout-btn checkout-btn--ghost" href="/site/wildway">
              返回商城 <Icon name="arrowRight" size={15} />
            </a>
          </div>
          {!notFound ? (
            <p className="checkout-error__hint">如果问题持续出现，请稍后再试，或返回商城重新发起支付。</p>
          ) : (
            <p className="checkout-error__hint">请确认订单号是否完整，或返回商城重新下单。</p>
          )}
        </section>
      </CheckoutShell>
    );
  }

  /* ---------- 订单已加载：派生数据 ---------- */
  const isPending = status === 'pending';
  const isPaid = status === 'paid';
  const isFailed = status === 'failed';
  const isCancelled = status === 'cancelled';

  const isSandbox = provider === 'sandbox';
  const isStripe = provider === 'stripe';
  const isYpay = provider === 'ypay';
  const checkoutUrl = safeCheckoutUrl(order.checkoutUrl || order.checkout_url || order.stripeUrl);
  const hasCheckoutUrl = Boolean(checkoutUrl);
  const sessionId = readSessionId();
  const returning = Boolean(sessionId || returnFlag);

  const slug = normalizeSlug(order.slug || order.tenantSlug || (order.tenant && order.tenant.slug)) || 'wildway';
  const storeHref = `/site/${encodeURIComponent(slug)}`;

  const displayOrderNo = String(order.orderNo || order.order_no || cleanOrderNo || '—');
  const customer = order.customer && typeof order.customer === 'object' ? order.customer : {};
  const email = String(customer.email || (typeof order.email === 'string' ? order.email : '') || '').trim();
  const customerName = String(customer.name || '').trim();
  const orderNote = typeof order.note === 'string' ? order.note.trim() : '';
  const currency = String(order.currency || 'cny').toLowerCase();

  const kindRaw = String(order.kind || '').trim().toLowerCase();
  const isSubscription = kindRaw === 'subscription';
  const isChatOrder = kindRaw === 'chat';
  // Chat orders belong back in the merchant's chat window, never on our /site/:key demo mall.
  const chatReturnUrl = isChatOrder ? safeCheckoutUrl(order.returnUrl || order.return_url) : '';
  const kindLabel = isSubscription
    ? '订阅计划'
    : kindRaw === 'store'
      ? '购物袋订单'
      : isChatOrder
        ? '商品订单'
        : (order.kind ? String(order.kind) : '订单');
  const kindIcon = isSubscription ? 'refresh' : 'cart';
  const planKey = String(order.plan || '').trim().toLowerCase();
  const planCopy = isSubscription
    ? (PLAN_COPY[planKey] || (planKey ? { title: `${planKey} 订阅`, sub: '订阅计划' } : null))
    : null;

  const itemsRaw = Array.isArray(order.items) ? order.items : [];
  const normalizedItems = itemsRaw.map((it, index) => {
    const priceCents = toCents(it && (it.priceCents !== undefined ? it.priceCents : it.price));
    const qty = toQty(it && it.qty);
    return {
      key: (it && (it.id || it.name || it.title)) ? `${it.id || it.name || it.title}-${index}` : `item-${index}`,
      name: String((it && (it.name || it.title)) || '商品'),
      priceCents,
      qty,
      lineTotal: priceCents * qty,
    };
  });
  const computedTotal = normalizedItems.reduce((sum, it) => sum + it.lineTotal, 0);
  const amountCents = Number.isFinite(Number(order.amountCents)) ? toCents(order.amountCents) : computedTotal;
  const receiptItems = normalizedItems.length
    ? normalizedItems
    : [{
      key: 'fallback',
      name: isSubscription && planCopy
        ? planCopy.title
        : (isChatOrder ? '商品' : (kindRaw === 'store' ? '订单商品' : '订单')),
      priceCents: amountCents,
      qty: 1,
      lineTotal: amountCents,
    }];

  const paymentLabel = isSandbox
    ? '本地沙箱支付（Sandbox）'
    : isYpay
      ? 'Ypay 在线支付'
      : isStripe
        ? 'Stripe 安全支付'
        : provider
          ? provider
          : '在线支付';

  const emailState = readEmailState(order);
  const emailNote = emailCopy(emailState, email);

  const busy = action !== null;
  const sandboxBusy = action === 'sandbox';
  const syncBusy = action === 'sync';
  const refreshBusy = action === 'refresh';

  let heroKicker = 'Checkout · 支付台';
  let title = null;
  let subtitle = '';

  if (isPaid) {
    heroKicker = 'Payment confirmed · 已到账';
    title = <>支付成功，<em>谢谢你的信任</em></>;
    if (isChatOrder) {
      subtitle = email
        ? `款项已确认收到，客服会同步看到这笔订单。订单确认信息会发送至 ${email}。`
        : '款项已确认收到，客服会在聊天窗口同步看到支付成功，并尽快为你安排。';
    } else {
      subtitle = email
        ? `款项已确认收到，订单已生效。确认邮件会发送至 ${email}。`
        : '款项已确认收到，订单已生效，我们已经记录下这笔订单。';
    }
  } else if (isFailed) {
    heroKicker = 'Payment failed · 未完成';
    title = <>支付未能完成，<em>未产生扣款</em></>;
    subtitle = isChatOrder
      ? '可能是支付被取消、超时或银行拒绝。你可以回到聊天窗口联系客服重新发起订单；如果确认已经付款，请刷新订单确认最新状态。'
      : '可能是支付被取消、超时或银行拒绝。你可以返回商城重新下单；如果确认已经付款，请刷新订单确认最新状态。';
  } else if (isCancelled) {
    heroKicker = 'Order cancelled · 已取消';
    title = <>订单已取消，<em>未产生扣款</em></>;
    subtitle = isChatOrder
      ? '这笔订单已取消。你可以回到聊天窗口联系客服重新下单；如你已付款但订单显示取消，请刷新订单或联系客服。'
      : '这笔订单已取消。欢迎回到商城重新选购；如你已付款但订单显示取消，请刷新订单或联系商户客服。';
  } else if (isSandbox) {
    heroKicker = 'Checkout · 支付台';
    title = <>最后一步，<em>完成沙箱支付</em></>;
    subtitle = '订单已为你保留。当前为本地沙箱模式，点击下方按钮即可模拟支付成功，完成整个下单流程。';
  } else if (returning) {
    heroKicker = 'Confirming payment · 核对中';
    if (isYpay) {
      title = <>正在<em>核对 Ypay 支付结果</em></>;
      subtitle = '已从 Ypay 收银台返回，我们正在向 Ypay 查询支付状态，确认到账后会自动更新订单，通常几秒内完成。';
    } else {
      title = <>正在<em>确认支付结果</em></>;
      subtitle = '已从支付页面返回，我们正在核对支付状态，通常几秒内完成；你也可以点击下方按钮手动刷新。';
    }
  } else if (isYpay) {
    heroKicker = 'Checkout · 支付台';
    title = isChatOrder ? <>商品订单，<em>等待支付</em></> : <>订单已锁定，<em>等待支付</em></>;
    subtitle = hasCheckoutUrl
      ? (isChatOrder
        ? '这是客服为你准备的商品订单。点击前往 Ypay 收银台完成支付，支付成功后聊天窗口会自动同步订单状态。'
        : '点击前往 Ypay 收银台完成付款，支付成功后会自动返回本页并确认订单。')
      : '暂时没有获取到 Ypay 支付链接。如已完成付款，请点击下方按钮向 Ypay 查询并同步订单状态。';
  } else {
    heroKicker = 'Checkout · 支付台';
    title = <>订单已锁定，<em>等待支付</em></>;
    subtitle = hasCheckoutUrl
      ? '点击前往安全支付页面完成付款，支付成功后会自动返回本页并确认订单。'
      : '暂时没有获取到在线支付链接。如已完成付款，请点击下方按钮同步支付状态。';
  }

  const announcement = isPaid
    ? '支付成功'
    : isFailed
      ? '支付失败'
      : isCancelled
        ? '订单已取消'
        : '订单等待支付';

  return (
    <CheckoutShell
      slug={slug}
      returnHref={isChatOrder ? (chatReturnUrl || null) : undefined}
      returnLabel={isChatOrder ? '返回聊天窗口' : '返回商城'}
    >
      <div className="checkout-layout" data-status={status}>
        <div className="checkout-stage">
          <section className={`checkout-hero checkout-hero--${statusMeta.tone}`} aria-labelledby="checkout-title">
            <div className="checkout-hero__head">
              <p className="checkout-kicker"><i />{heroKicker}</p>
              <span className={`checkout-badge checkout-badge--${statusMeta.tone}`}>
                <i className="checkout-badge__dot" aria-hidden="true" />
                {statusMeta.label}
              </span>
            </div>

            <StatusMark tone={statusMeta.tone} />

            <h1 className="checkout-hero__title" id="checkout-title">{title}</h1>
            <p className="checkout-hero__sub">{subtitle}</p>

            <div className="checkout-hero__meta">
              <span className="checkout-orderno">
                <span className="checkout-orderno__label">订单号</span>
                <code className="checkout-orderno__value">{displayOrderNo}</code>
                <button
                  type="button"
                  className={`checkout-orderno__copy ${copied ? 'is-copied' : ''}`}
                  onClick={copyOrderNo}
                  aria-label={copied ? '订单号已复制' : '复制订单号'}
                >
                  <Icon name={copied ? 'check' : 'copy'} size={13} />
                  <span>{copied ? '已复制' : '复制'}</span>
                </button>
              </span>
              <span className="checkout-kindpill">
                <Icon name={kindIcon} size={13} />
                {kindLabel}
              </span>
            </div>
          </section>

          {(actionError || notice) ? (
            <div className="checkout-alerts">
              {actionError ? (
                <div className="checkout-alert checkout-alert--error" role="alert">
                  <Icon name="info" size={16} />
                  <p className="checkout-alert__text">{actionError}</p>
                  {failedAction ? (
                    <button
                      type="button"
                      className="checkout-alert__retry"
                      onClick={retryFailed}
                      disabled={busy}
                    >
                      重试
                    </button>
                  ) : null}
                </div>
              ) : null}
              {notice ? (
                <div className={`checkout-alert checkout-alert--${notice.tone || 'info'}`} role="status">
                  <Icon name={notice.tone === 'warn' ? 'info' : notice.tone === 'error' ? 'info' : 'clock'} size={15} />
                  <p className="checkout-alert__text">{notice.text}</p>
                </div>
              ) : null}
            </div>
          ) : null}

          {isPending && isSandbox ? (
            <div className="checkout-panel checkout-panel--sandbox">
              <div className="checkout-panel__head">
                <span className="checkout-chip checkout-chip--gold"><Icon name="bolt" size={12} /> 本地沙箱支付</span>
                <span className="checkout-panel__tag">SANDBOX MODE</span>
              </div>
              <div className="checkout-panel__body">
                <p className="checkout-panel__lead">
                  当前商户未接入 Stripe 在线收款，本订单由 <strong>Moss Desk 本地沙箱</strong> 模拟支付。
                </p>
                <p className="checkout-panel__desc">
                  点击下方按钮即视为支付成功，用于演示与验收完整下单流程，<strong>不会产生任何真实扣款</strong>。
                </p>
              </div>
              <div className="checkout-actions">
                <button
                  type="button"
                  className="checkout-btn checkout-btn--primary checkout-btn--lg"
                  onClick={paySandbox}
                  disabled={busy}
                  aria-busy={sandboxBusy}
                >
                  {sandboxBusy ? (
                    <><span className="checkout-spinner" aria-hidden="true" />正在确认支付…</>
                  ) : (
                    <><Icon name="check" size={17} />模拟支付成功</>
                  )}
                </button>
                <button
                  type="button"
                  className="checkout-btn checkout-btn--ghost"
                  onClick={reloadOrder}
                  disabled={busy}
                  aria-busy={refreshBusy}
                >
                  {refreshBusy ? (
                    <><span className="checkout-spinner" aria-hidden="true" />正在刷新…</>
                  ) : (
                    <><Icon name="refresh" size={15} />刷新订单状态</>
                  )}
                </button>
              </div>
              <p className="checkout-actions__hint">
                <Icon name="info" size={13} />
                真实收款环境不会出现此按钮：订单会跳转至 Stripe / Ypay 托管收银台完成付款。
              </p>
            </div>
          ) : null}

          {isPending && !isSandbox ? (
            <div className={`checkout-panel checkout-panel--stripe ${isYpay ? 'checkout-panel--ypay' : ''}`}>
              <div className="checkout-panel__head">
                <span className="checkout-chip checkout-chip--forest">
                  <Icon name="shield" size={12} /> {isYpay ? 'Ypay 安全支付' : isStripe ? 'Stripe 安全支付' : '在线支付'}
                </span>
                {isYpay ? <span className="checkout-panel__tag">YPAY CASHIER</span> : null}
                {returning ? (
                  <span className="checkout-chip checkout-chip--lime">
                    <Icon name="refresh" size={12} /> 已识别支付回跳
                  </span>
                ) : null}
              </div>
              <div className="checkout-panel__body">
                {isYpay ? (
                  hasCheckoutUrl ? (
                    <>
                      <p className="checkout-panel__lead">
                        订单已为你保留，点击下方按钮前往 <strong>Ypay 收银台</strong> 完成支付。
                      </p>
                      <p className="checkout-panel__desc">
                        支付完成后会自动回到本页，我们也会向 Ypay 主动查询支付结果并同步订单状态；是否支付成功以 Ypay 查单结果为准。
                      </p>
                    </>
                  ) : (
                    <>
                      <p className="checkout-panel__lead">暂时没有获取到 Ypay 支付链接。</p>
                      <p className="checkout-panel__desc">
                        我们正在向 Ypay 重新查询这笔订单的支付状态。如果你已完成付款，请点击“我已完成支付，刷新状态”；否则可回到聊天窗口联系客服重新发起订单。
                      </p>
                    </>
                  )
                ) : hasCheckoutUrl ? (
                  <>
                    <p className="checkout-panel__lead">
                      点击下方按钮前往 {isStripe ? 'Stripe' : '支付服务商'} 的托管收银台完成付款。
                    </p>
                    <p className="checkout-panel__desc">
                      支付成功后会自动返回本页并更新订单状态；你也可以在完成付款后点击“我已完成支付，刷新状态”。
                    </p>
                  </>
                ) : (
                  <>
                    <p className="checkout-panel__lead">
                      暂时没有获取到{isStripe ? ' Stripe ' : '在线'}支付链接。
                    </p>
                    <p className="checkout-panel__desc">
                      {returning
                        ? '已从支付页面返回，请点击“我已完成支付，刷新状态”同步支付结果。'
                        : '如果你已经完成付款，请点击“我已完成支付，刷新状态”同步支付结果；否则可返回商城重新发起支付。'}
                    </p>
                  </>
                )}
                {returning ? (
                  <p className="checkout-returnhint">
                    <Icon name="clock" size={14} />
                    {isYpay
                      ? '已从 Ypay 收银台返回（已识别回跳），正在向 Ypay 核对支付结果，不会仅凭回跳判定成功，通常几秒内完成。'
                      : '已从支付页面返回（已识别 session_id），正在自动核对支付结果，通常几秒内完成。'}
                  </p>
                ) : null}
              </div>
              <div className="checkout-actions">
                {isYpay ? (
                  hasCheckoutUrl ? (
                    <>
                      <a className="checkout-btn checkout-btn--primary checkout-btn--lg" href={checkoutUrl}>
                        前往 Ypay 收银台支付 <Icon name="external" size={16} />
                      </a>
                      <button
                        type="button"
                        className="checkout-btn checkout-btn--ghost"
                        onClick={() => performSync()}
                        disabled={busy}
                        aria-busy={syncBusy}
                      >
                        {syncBusy ? (
                          <><span className="checkout-spinner" aria-hidden="true" />正在核对支付结果…</>
                        ) : (
                          <><Icon name="refresh" size={15} />我已完成支付，刷新状态</>
                        )}
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        className="checkout-btn checkout-btn--primary checkout-btn--lg"
                        onClick={() => performSync()}
                        disabled={busy}
                        aria-busy={syncBusy}
                      >
                        {syncBusy ? (
                          <><span className="checkout-spinner" aria-hidden="true" />正在向 Ypay 查询…</>
                        ) : (
                          <><Icon name="refresh" size={16} />我已完成支付，刷新状态</>
                        )}
                      </button>
                      <button
                        type="button"
                        className="checkout-btn checkout-btn--ghost"
                        onClick={reloadOrder}
                        disabled={busy}
                        aria-busy={refreshBusy}
                      >
                        {refreshBusy ? (
                          <><span className="checkout-spinner" aria-hidden="true" />正在重新加载…</>
                        ) : (
                          <><Icon name="refresh" size={15} />重新加载订单</>
                        )}
                      </button>
                    </>
                  )
                ) : (
                  <>
                    {hasCheckoutUrl && !returning ? (
                      <a className="checkout-btn checkout-btn--primary checkout-btn--lg" href={checkoutUrl}>
                        {isStripe ? '前往 Stripe 安全支付' : '前往安全支付页面'} <Icon name="external" size={16} />
                      </a>
                    ) : null}
                    {(returning || !hasCheckoutUrl) ? (
                      <button
                        type="button"
                        className="checkout-btn checkout-btn--primary checkout-btn--lg"
                        onClick={() => performSync()}
                        disabled={busy}
                        aria-busy={syncBusy}
                      >
                        {syncBusy ? (
                          <><span className="checkout-spinner" aria-hidden="true" />正在核对支付结果…</>
                        ) : (
                          <><Icon name="refresh" size={16} />我已完成支付，刷新状态</>
                        )}
                      </button>
                    ) : null}
                    {hasCheckoutUrl && returning ? (
                      <a className="checkout-btn checkout-btn--ghost" href={checkoutUrl}>
                        重新前往{isStripe ? ' Stripe ' : ''}支付 <Icon name="external" size={15} />
                      </a>
                    ) : null}
                    {hasCheckoutUrl && !returning ? (
                      <button
                        type="button"
                        className="checkout-btn checkout-btn--ghost"
                        onClick={() => performSync()}
                        disabled={busy}
                        aria-busy={syncBusy}
                      >
                        {syncBusy ? (
                          <><span className="checkout-spinner" aria-hidden="true" />正在核对支付结果…</>
                        ) : (
                          <><Icon name="refresh" size={15} />我已完成支付，刷新状态</>
                        )}
                      </button>
                    ) : null}
                    {!hasCheckoutUrl ? (
                      <button
                        type="button"
                        className="checkout-btn checkout-btn--ghost"
                        onClick={reloadOrder}
                        disabled={busy}
                        aria-busy={refreshBusy}
                      >
                        {refreshBusy ? (
                          <><span className="checkout-spinner" aria-hidden="true" />正在重新加载…</>
                        ) : (
                          <><Icon name="refresh" size={15} />重新加载订单</>
                        )}
                      </button>
                    ) : null}
                  </>
                )}
              </div>
              <p className="checkout-actions__hint">
                <Icon name="shield" size={13} />
                {isYpay
                  ? '支付由 Ypay 收银台托管处理，Moss Desk 不会接触你的银行卡信息；订单状态以 Ypay 查单结果为准。'
                  : `支付由 ${isStripe ? 'Stripe' : '支付服务商'} 托管处理，Moss Desk 不会接触你的银行卡信息。`}
              </p>
            </div>
          ) : null}

          {isPaid ? (
            <div className="checkout-panel checkout-panel--paid">
              {isChatOrder && !email ? (
                <div className="checkout-emailcard checkout-emailcard--ok">
                  <div className="checkout-emailcard__icon" aria-hidden="true">
                    <Icon name="check" size={18} />
                  </div>
                  <div className="checkout-emailcard__body">
                    <p className="checkout-emailcard__title">支付成功，订单已生效</p>
                    <p className="checkout-emailcard__text">
                      客服会在聊天窗口同步看到这笔订单的支付成功状态，并尽快为你安排。你可以关闭本页，回到聊天窗口继续沟通。
                    </p>
                    <p className="checkout-emailcard__to">
                      <span>订单号</span>
                      <code>{displayOrderNo}</code>
                    </p>
                  </div>
                </div>
              ) : (
                <div className={`checkout-emailcard checkout-emailcard--${emailNote.tone}`}>
                  <div className="checkout-emailcard__icon" aria-hidden="true">
                    <Icon name={emailNote.tone === 'warn' ? 'info' : 'mail'} size={18} />
                  </div>
                  <div className="checkout-emailcard__body">
                    <p className="checkout-emailcard__title">{emailNote.title}</p>
                    <p className="checkout-emailcard__text">{emailNote.text}</p>
                    {email ? (
                      <p className="checkout-emailcard__to">
                        <span>收件邮箱</span>
                        <code>{email}</code>
                      </p>
                    ) : null}
                  </div>
                </div>
              )}
              <div className="checkout-actions">
                {isChatOrder ? (
                  <ReturnToChatButton returnUrl={chatReturnUrl} onBlocked={() => setChatCloseBlocked(true)} />
                ) : (
                  <a className="checkout-btn checkout-btn--primary checkout-btn--lg" href={storeHref}>
                    <Icon name="cart" size={16} />返回商城
                  </a>
                )}
                <button
                  type="button"
                  className="checkout-btn checkout-btn--ghost"
                  onClick={reloadOrder}
                  disabled={busy}
                  aria-busy={refreshBusy}
                >
                  {refreshBusy ? (
                    <><span className="checkout-spinner" aria-hidden="true" />正在刷新…</>
                  ) : (
                    <><Icon name="refresh" size={15} />刷新订单信息</>
                  )}
                </button>
              </div>
              {isChatOrder && chatCloseBlocked ? (
                <p className="checkout-actions__hint" role="status">
                  <Icon name="info" size={13} />
                  无法自动关闭本页，请手动关闭当前标签页，回到聊天窗口继续沟通。
                </p>
              ) : null}
              <p className="checkout-actions__hint">
                <Icon name="info" size={13} />
                {isChatOrder
                  ? '客服已在聊天窗口同步看到支付成功；如需修改或取消订单，请返回聊天窗口联系客服。'
                  : '如需修改或取消订单，请返回商城联系商户客服。'}
              </p>
            </div>
          ) : null}

          {(isFailed || isCancelled) ? (
            <div className={`checkout-panel checkout-panel--${isFailed ? 'failed' : 'cancelled'}`}>
              <div className="checkout-panel__body">
                <p className="checkout-panel__lead">
                  {isFailed ? '这笔订单没有成功扣款。' : '这笔订单已取消，没有产生任何扣款。'}
                </p>
                <p className="checkout-panel__desc">
                  {isFailed
                    ? (isChatOrder
                      ? '可能是支付被取消、超时或银行拒绝。你可以回到聊天窗口联系客服重新发起订单；如果确认已经付款，请刷新订单确认最新状态。'
                      : '可能是支付被取消、超时或银行拒绝。你可以返回商城重新下单；如果确认已经付款，请刷新订单确认最新状态。')
                    : (isChatOrder
                      ? '你可以回到聊天窗口联系客服重新下单。如你已付款但订单显示取消，请刷新订单或联系客服。'
                      : '欢迎回到商城重新选购。如你已付款但订单显示取消，请刷新订单或联系商户客服。')}
                </p>
              </div>
              <div className="checkout-actions">
                {isChatOrder ? (
                  <ReturnToChatButton returnUrl={chatReturnUrl} onBlocked={() => setChatCloseBlocked(true)} />
                ) : (
                  <a className="checkout-btn checkout-btn--primary checkout-btn--lg" href={storeHref}>
                    <Icon name="cart" size={16} />返回商城
                  </a>
                )}
                <button
                  type="button"
                  className="checkout-btn checkout-btn--ghost"
                  onClick={reloadOrder}
                  disabled={busy}
                  aria-busy={refreshBusy}
                >
                  {refreshBusy ? (
                    <><span className="checkout-spinner" aria-hidden="true" />正在刷新…</>
                  ) : (
                    <><Icon name="refresh" size={15} />刷新订单状态</>
                  )}
                </button>
              </div>
              {isChatOrder && chatCloseBlocked ? (
                <p className="checkout-actions__hint" role="status">
                  <Icon name="info" size={13} />
                  无法自动关闭本页，请手动关闭当前标签页，回到聊天窗口继续沟通。
                </p>
              ) : null}
            </div>
          ) : null}

          {isPending ? (
            <div className="checkout-poller">
              <span className="checkout-poller__dot" aria-hidden="true" />
              <span>
                {isYpay
                  ? '页面可见时每约 3.5 秒向 Ypay 查询并同步订单状态'
                  : '页面可见时每约 3.5 秒自动刷新订单状态'}
                {busy ? ' · 正在等待当前操作完成' : ''}
              </span>
            </div>
          ) : null}
        </div>

        <aside className="checkout-receipt" aria-label="订单明细">
          <header className="checkout-receipt__head">
            <div>
              <p className="checkout-kicker"><i />Order summary</p>
              <h2 className="checkout-receipt__title">订单明细</h2>
            </div>
            {isPaid ? (
              <span className="checkout-stamp" aria-hidden="true">
                已支付
                <small>PAID</small>
              </span>
            ) : null}
          </header>

          {planCopy ? (
            <div className="checkout-plan">
              <span className="checkout-plan__icon" aria-hidden="true"><Icon name="refresh" size={15} /></span>
              <div>
                <p className="checkout-plan__title">{planCopy.title}</p>
                <p className="checkout-plan__sub">{planCopy.sub}</p>
              </div>
            </div>
          ) : null}

          <ul className="checkout-items">
            {receiptItems.map((item, index) => (
              <li className="checkout-item" key={item.key}>
                <span className="checkout-item__index" aria-hidden="true">{String(index + 1).padStart(2, '0')}</span>
                <div className="checkout-item__info">
                  <p className="checkout-item__name">{item.name}</p>
                  <p className="checkout-item__meta">
                    {formatMoney(item.priceCents, currency)} <span aria-hidden="true">×</span> {item.qty}
                  </p>
                </div>
                <span className="checkout-item__amount">{formatMoney(item.lineTotal, currency)}</span>
              </li>
            ))}
          </ul>

          <div className="checkout-receipt__rule" aria-hidden="true" />

          <div className="checkout-totals">
            <div className="checkout-totals__row">
              <span>{isSubscription ? '订阅小计' : '商品小计'}</span>
              <span className="checkout-totals__value">{formatMoney(amountCents, currency)}</span>
            </div>
            <div className="checkout-totals__row">
              <span>{isSubscription ? '订阅周期' : isChatOrder ? '交付方式' : '配送方式'}</span>
              <span className="checkout-totals__value">
                {isSubscription
                  ? (planCopy ? planCopy.title : '自动续订')
                  : isChatOrder ? '客服在线交付' : '免运费'}
              </span>
            </div>
            <div className="checkout-totals__row checkout-totals__row--grand">
              <span>合计</span>
              <span className="checkout-totals__amount">{formatMoney(amountCents, currency)}</span>
            </div>
            <p className="checkout-totals__note">
              金额以服务端订单为准 · 以 {currencyLabel(currency)} 计价
            </p>
          </div>

          <div className="checkout-receipt__rule checkout-receipt__rule--dashed" aria-hidden="true" />

          <dl className="checkout-facts">
            <div>
              <dt>订单号</dt>
              <dd className="mono">{displayOrderNo}</dd>
            </div>
            <div>
              <dt>下单时间</dt>
              <dd>{formatDateTime(order.createdAt || order.created_at) || '—'}</dd>
            </div>
            {isPaid && order.paidAt ? (
              <div>
                <dt>支付时间</dt>
                <dd>{formatDateTime(order.paidAt) || '—'}</dd>
              </div>
            ) : null}
            <div>
              <dt>支付方式</dt>
              <dd>{paymentLabel}</dd>
            </div>
            {String(order.ypayTradeNo || order.ypay_trade_no || '').trim() ? (
              <div>
                <dt>Ypay 单号</dt>
                <dd className="mono">{String(order.ypayTradeNo || order.ypay_trade_no).trim()}</dd>
              </div>
            ) : null}
            <div>
              <dt>邮箱</dt>
              <dd>{email || '—'}</dd>
            </div>
            {customerName ? (
              <div>
                <dt>姓名</dt>
                <dd>{customerName}</dd>
              </div>
            ) : null}
            {orderNote ? (
              <div>
                <dt>备注</dt>
                <dd>{orderNote}</dd>
              </div>
            ) : null}
          </dl>

          <div className="checkout-receipt__foot">
            <Icon name="leaf" size={14} />
            <p>
              {isSubscription
                ? '订阅可随时在商城或联系商户客服取消。'
                : isChatOrder
                  ? '商品订单 · 支付成功后客服会在聊天窗口同步订单状态。'
                  : '咖啡豆 200g · 免运费 · 下单后由商户尽快发出。'}
            </p>
          </div>
        </aside>
      </div>

      <p className="checkout-sr" role="status" aria-live="polite">{announcement}</p>
    </CheckoutShell>
  );
}

export default CheckoutPage;
