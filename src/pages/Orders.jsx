import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../lib/api.js';
import { formatNumber } from '../lib/format.js';
import { Link } from '../lib/router.jsx';
import Icon from '../components/Icon.jsx';
import { EmptyState } from '../components/ui.jsx';
import '../styles/orders.css';

const STATUS_META = {
  pending: { label: '待支付', tone: 'gold', icon: 'clock', hint: '等待客户完成 Ypay 支付' },
  paid: { label: '已支付', tone: 'forest', icon: 'checkCircle', hint: '已通过 Ypay 确认到账' },
  closed: { label: '已关闭', tone: 'neutral', icon: 'x', hint: '订单已关闭或取消' },
};

const FILTERS = [
  { key: 'all', label: '全部' },
  { key: 'pending', label: '待支付' },
  { key: 'paid', label: '已支付' },
  { key: 'closed', label: '已关闭' },
];

function statusKey(status) {
  const key = String(status || 'pending').toLowerCase();
  if (key === 'paid') return 'paid';
  if (key === 'pending') return 'pending';
  return 'closed';
}

function statusMeta(status) {
  return STATUS_META[statusKey(status)];
}

function formatMoney(cents, currency = 'cny') {
  const value = Number(cents);
  const code = String(currency || 'cny').toUpperCase();
  if (!Number.isFinite(value)) return '—';
  try {
    return new Intl.NumberFormat('zh-CN', {
      style: 'currency',
      currency: code === 'CNY' ? 'CNY' : code,
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(value / 100);
  } catch {
    return `¥${(value / 100).toFixed(2)}`;
  }
}

function formatDateTime(value) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const time = `${pad(date.getHours())}:${pad(date.getMinutes())}`;
  const sameYear = now.getFullYear() === date.getFullYear();
  const day = sameYear ? `${date.getMonth() + 1}月${date.getDate()}日` : `${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日`;
  return `${day} ${time}`;
}

function safePayUrl(url) {
  try {
    const parsed = new URL(String(url || ''));
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.toString() : '';
  } catch {
    return '';
  }
}

function itemsSummary(items) {
  const list = Array.isArray(items) ? items : [];
  if (!list.length) return '—';
  const first = list[0]?.name || '商品';
  const totalQty = list.reduce((sum, item) => sum + (Number(item.qty) || 0), 0);
  if (list.length === 1) return `${first} × ${totalQty || 1}`;
  return `${first} 等 ${list.length} 种 · 共 ${totalQty || list.length} 件`;
}

function StatCard({ label, value, unit, note, icon, tone }) {
  return (
    <div className="stat-card">
      <div className="stat-card__top">
        <span className="stat-card__label">{label}</span>
        <span className={`stat-card__icon stat-card__icon--${tone}`}><Icon name={icon} size={16} /></span>
      </div>
      <div className="stat-card__value">{value}{unit && <small>{unit}</small>}</div>
      <div className="stat-card__note">{note}</div>
    </div>
  );
}

export default function Orders({ boot, onOpenConversation }) {
  const [orders, setOrders] = useState([]);
  const [summary, setSummary] = useState({ total: 0, paid: 0, pending: 0, closed: 0, paidAmountCents: 0 });
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState('all');
  const [query, setQuery] = useState('');
  const [updatedAt, setUpdatedAt] = useState(null);
  const seqRef = useRef(0);
  const [live, setLive] = useState(false);

  const applyPayload = useCallback((data) => {
    if (!data) return;
    setOrders(Array.isArray(data.orders) ? data.orders : []);
    if (data.summary) setSummary(data.summary);
    setUpdatedAt(Date.now());
    setError('');
  }, []);

  const load = useCallback(async ({ silent = false } = {}) => {
    const seq = ++seqRef.current;
    if (!silent) setLoading(true);
    else setRefreshing(true);
    try {
      const data = await api('/api/orders?limit=100');
      if (seq !== seqRef.current) return;
      applyPayload(data);
    } catch (err) {
      if (seq !== seqRef.current) return;
      setError(err?.message || '订单加载失败');
    } finally {
      if (seq === seqRef.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, [applyPayload]);

  useEffect(() => { load(); }, [load]);

  // 实时：Ypay 回调确认支付后服务端推送 order.paid → App 转发 moss:order-paid
  useEffect(() => {
    const onOrderPaid = () => {
      setLive(true);
      window.setTimeout(() => setLive(false), 2400);
      load({ silent: true });
    };
    const onVisible = () => { if (document.visibilityState === 'visible') load({ silent: true }); };
    window.addEventListener('moss:order-paid', onOrderPaid);
    document.addEventListener('visibilitychange', onVisible);
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') load({ silent: true });
    }, 20000);
    return () => {
      window.removeEventListener('moss:order-paid', onOrderPaid);
      document.removeEventListener('visibilitychange', onVisible);
      window.clearInterval(timer);
    };
  }, [load]);

  const counts = useMemo(() => ({
    all: summary.total || orders.length,
    pending: summary.pending || 0,
    paid: summary.paid || 0,
    closed: summary.closed || 0,
  }), [summary, orders.length]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return orders.filter((order) => {
      const key = statusKey(order.status);
      if (filter !== 'all' && key !== filter) return false;
      if (!q) return true;
      const haystack = [
        order.orderNo,
        order.customer?.name,
        order.customer?.email,
        order.customer?.phone,
        order.ypayTradeNo,
        ...(Array.isArray(order.items) ? order.items.map((item) => item.name) : []),
      ].filter(Boolean).join(' ').toLowerCase();
      return haystack.includes(q);
    });
  }, [orders, filter, query]);

  const openConversation = (order) => {
    const cid = order.conversationId || order.conversation_id || '';
    if (cid && typeof onOpenConversation === 'function') onOpenConversation(cid);
  };

  return (
    <div className="page orders-page">
      <div className="page-head">
        <div>
          <span className="eyebrow">Orders · 订单</span>
          <h1>订单<em>Orders</em></h1>
          <p className="page-head__desc">客服在聊天窗口发出的商品订单都在这里——Ypay 确认到账后，状态会实时同步到后台与聊天窗口。</p>
        </div>
        <div className="page-head__actions">
          <Link to="/settings?tab=products" className="btn btn--outline">
            <Icon name="tag" size={15} /> 商品与价格
          </Link>
          <button type="button" className="btn btn--outline" onClick={() => load({ silent: true })} disabled={refreshing} aria-label="刷新订单列表">
            <Icon name="refresh" size={15} className={refreshing ? 'spin' : ''} /> 刷新
          </button>
        </div>
      </div>

      <div className="stats-grid">
        <StatCard label="订单总数" value={formatNumber(summary.total)} unit="笔" note="聊天窗口发出的全部商品订单" icon="cart" tone="forest" />
        <StatCard label="已支付" value={formatNumber(summary.paid)} unit="笔" note="Ypay 回调确认到账" icon="checkCircle" tone="leaf" />
        <StatCard label="待支付" value={formatNumber(summary.pending)} unit="笔" note="已发送、等待客户付款" icon="clock" tone="gold" />
        <StatCard label="已收金额" value={formatMoney(summary.paidAmountCents)} note={`另有 ${formatNumber(summary.closed)} 笔已关闭`} icon="shield" tone="coral" />
      </div>

      <section className="card orders-card">
        <div className="orders-toolbar">
          <div className="filter-chips" role="tablist" aria-label="按订单状态筛选">
            {FILTERS.map((item) => (
              <button
                key={item.key}
                type="button"
                role="tab"
                aria-selected={filter === item.key}
                className={`filter-chip ${filter === item.key ? 'is-active' : ''}`}
                onClick={() => setFilter(item.key)}
              >
                {item.label}
                <span>{counts[item.key] || 0}</span>
              </button>
            ))}
          </div>
          <div className="orders-toolbar__right">
            {live && (
              <span className="orders-live"><i /> 收到支付通知，已刷新</span>
            )}
            <div className="search-box orders-search">
              <Icon name="search" size={15} />
              <input
                className="input"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="搜索订单号、商品、客户…"
                aria-label="搜索订单"
              />
              {query && (
                <button type="button" className="icon-btn icon-btn--sm search-box__clear" onClick={() => setQuery('')} aria-label="清空搜索">
                  <Icon name="x" size={13} />
                </button>
              )}
            </div>
          </div>
        </div>

        {error && (
          <div className="orders-alert" role="alert">
            <Icon name="info" size={15} /> {error}
            <button type="button" className="btn btn--outline btn--sm" onClick={() => load()}>重试</button>
          </div>
        )}

        {loading ? (
          <div className="orders-loading">
            <span className="po-spinner" aria-hidden="true" />
            <span>正在加载订单…</span>
          </div>
        ) : filtered.length === 0 ? (
          <EmptyState
            icon="cart"
            title={orders.length === 0 ? '还没有订单' : '没有符合条件的订单'}
            description={orders.length === 0
              ? '在收件箱打开一个聊天，点击输入框旁的「商品订单」，选好商品就能发给客户支付。'
              : '换一个状态或搜索词试试。'}
            action={orders.length > 0
              ? <button type="button" className="btn btn--outline btn--sm" onClick={() => { setFilter('all'); setQuery(''); }}>清除筛选</button>
              : <Link to="/" className="btn btn--primary btn--sm"><Icon name="inbox" size={15} /> 去收件箱发单</Link>}
          />
        ) : (
          <div className="table-wrap">
            <table className="data-table orders-table">
              <thead>
                <tr>
                  <th>订单</th>
                  <th>商品</th>
                  <th>金额</th>
                  <th>状态</th>
                  <th>客户</th>
                  <th>时间</th>
                  <th><span className="sr-only">操作</span></th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((order) => {
                  const meta = statusMeta(order.status);
                  const payUrl = statusKey(order.status) === 'pending' ? safePayUrl(order.checkoutUrl) : '';
                  const cid = order.conversationId || '';
                  return (
                    <tr key={order.id || order.orderNo}>
                      <td>
                        <div className="order-cell">
                          <strong className="order-cell__no">{order.orderNo || '—'}</strong>
                          <span className="order-cell__sub">
                            {cid ? '聊天发单' : '商品订单'}
                            {order.ypayTradeNo ? ` · Ypay ${order.ypayTradeNo}` : ''}
                          </span>
                        </div>
                      </td>
                      <td>
                        <div className="order-items">
                          <strong>{itemsSummary(order.items)}</strong>
                          {(order.items || []).length > 1 && (
                            <span>{(order.items || []).slice(0, 3).map((item) => `${item.name}×${item.qty}`).join('、')}</span>
                          )}
                        </div>
                      </td>
                      <td><span className="order-money">{formatMoney(order.amountCents, order.currency)}</span></td>
                      <td>
                        <span className={`order-status order-status--${meta.tone}`}>
                          <Icon name={meta.icon} size={12} /> {meta.label}
                        </span>
                      </td>
                      <td>
                        <div className="order-customer">
                          <strong>{order.customer?.name || '网站访客'}</strong>
                          <span>{order.customer?.email || order.customer?.phone || '通过聊天窗口下单'}</span>
                        </div>
                      </td>
                      <td>
                        <div className="order-time">
                          <span>创建 {formatDateTime(order.createdAt)}</span>
                          {statusKey(order.status) === 'paid' && <em>支付 {formatDateTime(order.paidAt)}</em>}
                        </div>
                      </td>
                      <td>
                        <div className="order-actions">
                          {cid && (
                            <button
                              type="button"
                              className="icon-btn icon-btn--sm"
                              onClick={() => openConversation(order)}
                              title="打开对应聊天"
                              aria-label={`打开订单 ${order.orderNo} 的聊天`}
                            >
                              <Icon name="message" size={15} />
                            </button>
                          )}
                          {payUrl && (
                            <a className="icon-btn icon-btn--sm" href={payUrl} target="_blank" rel="noreferrer" title="打开支付链接" aria-label={`打开订单 ${order.orderNo} 的支付链接`}>
                              <Icon name="external" size={15} />
                            </a>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        <div className="orders-foot">
          <span>
            {filtered.length === orders.length
              ? `共 ${formatNumber(orders.length)} 笔订单`
              : `显示 ${formatNumber(filtered.length)} / ${formatNumber(orders.length)} 笔订单`}
          </span>
          <span>{updatedAt ? `最近同步 ${formatDateTime(updatedAt)}` : '实时同步 Ypay 支付结果'}</span>
        </div>
      </section>
    </div>
  );
}
