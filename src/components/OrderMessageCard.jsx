import { useState } from 'react';
import { toast } from '../lib/toast.js';
import Icon from './Icon.jsx';

function statusInfo(status) {
  const key = String(status || '').trim().toLowerCase();
  if (key === 'paid') return { label: '已支付', tone: 'paid' };
  if (key === 'failed' || key === 'cancelled' || key === 'canceled' || key === 'closed') {
    return { label: '已关闭', tone: 'closed' };
  }
  return { label: '待支付', tone: 'pending' };
}

function formatMoney(cents, currency = 'cny') {
  const value = Number(cents);
  const safe = Number.isFinite(value) ? value / 100 : 0;
  const code = String(currency || 'cny').toLowerCase();
  const symbols = { cny: '¥', rmb: '¥', usd: '$', eur: '€', gbp: '£', jpy: '¥', hkd: 'HK$' };
  const symbol = symbols[code];
  const digits = code === 'jpy' ? 0 : 2;
  const text = safe.toLocaleString('zh-CN', { minimumFractionDigits: digits, maximumFractionDigits: digits });
  return symbol ? `${symbol}${text}` : `${text} ${code.toUpperCase()}`;
}

function formatDateTime(value) {
  if (!value) return '';
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getMonth() + 1}月${date.getDate()}日 ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function safePayUrl(...values) {
  for (const value of values) {
    const raw = typeof value === 'string' ? value.trim() : '';
    if (!raw) continue;
    try {
      const base = typeof window !== 'undefined' && window.location ? window.location.origin : 'http://localhost';
      const parsed = new URL(raw, base);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') return parsed.href;
    } catch { /* ignore malformed links */ }
  }
  return '';
}

function copyText(text) {
  if (!text) return Promise.reject(new Error('empty'));
  if (navigator.clipboard?.writeText) return navigator.clipboard.writeText(text);
  return new Promise((resolve, reject) => {
    try {
      const el = document.createElement('textarea');
      el.value = text;
      el.setAttribute('readonly', '');
      el.style.position = 'fixed';
      el.style.opacity = '0';
      document.body.appendChild(el);
      el.select();
      if (document.execCommand('copy')) resolve();
      else reject(new Error('copy failed'));
      document.body.removeChild(el);
    } catch (err) {
      reject(err);
    }
  });
}

/**
 * Agent-side order card rendered inside an inbox message whose meta.type === 'order'.
 * Mirrors the customer's card but adapted to the inbox's light, right-aligned layout.
 */
export default function OrderMessageCard({ meta }) {
  const [copied, setCopied] = useState(false);
  const snapshot = meta?.order && typeof meta.order === 'object' ? meta.order : {};
  const info = statusInfo(meta?.status ?? snapshot.status);
  const orderNo = String(meta?.orderNo || snapshot.orderNo || meta?.orderId || snapshot.id || '—');
  const rawItems = Array.isArray(meta?.items) && meta.items.length ? meta.items : (Array.isArray(snapshot.items) ? snapshot.items : []);
  const items = rawItems.filter((item) => item && typeof item === 'object');
  const currency = String(meta?.currency || snapshot.currency || 'cny').toLowerCase();
  const fallbackTotal = items.reduce((sum, item) => {
    const qty = Math.max(1, Math.floor(Number(item?.qty) || 1));
    const unit = Number.isFinite(Number(item?.priceCents))
      ? Number(item.priceCents)
      : (Number.isFinite(Number(item?.price)) ? Number(item.price) : 0);
    return sum + unit * qty;
  }, 0);
  const amountCents = Number.isFinite(Number(meta?.amountCents)) ? Number(meta.amountCents) : fallbackTotal;
  const paidAtText = formatDateTime(meta?.paidAt ?? snapshot.paidAt);
  const payUrl = safePayUrl(meta?.payUrl, snapshot.checkoutUrl, meta?.checkoutUrl);
  const isPending = info.tone === 'pending';
  const isPaid = info.tone === 'paid';
  const isClosed = info.tone === 'closed';

  const copyLink = async () => {
    if (!payUrl) return;
    try {
      await copyText(payUrl);
      setCopied(true);
      toast('支付链接已复制，可发给客户');
      setTimeout(() => setCopied(false), 2200);
    } catch {
      toast('复制失败，请手动复制链接', 'error');
    }
  };

  return (
    <div className={`io-card io-card--${info.tone}`} role="group" aria-label={`商品订单 ${orderNo}，${info.label}`}>
      <div className="io-card__head">
        <span className="io-card__eyebrow"><Icon name="cart" size={13} /> 商品订单</span>
        <span className={`io-card__status io-card__status--${info.tone}`}>
          <span className="io-card__status-dot" aria-hidden="true" />
          {info.label}
        </span>
      </div>

      {items.length > 0 ? (
        <ul className="io-card__items">
          {items.map((item, index) => {
            const name = String(item.name || '商品');
            const qty = Math.max(1, Math.floor(Number(item.qty) || 1));
            const unit = Number.isFinite(Number(item.priceCents)) ? Number(item.priceCents) : 0;
            const lineTotal = unit * qty;
            return (
              <li className="io-card__item" key={`${item.id || name}-${index}`}>
                <span className="io-card__item-main">
                  <span className="io-card__item-name">{name}</span>
                  <span className="io-card__item-meta">{formatMoney(unit, currency)} × {qty}</span>
                </span>
                <span className="io-card__item-amount">{formatMoney(lineTotal, currency)}</span>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="io-card__empty">客服为你准备的商品订单</p>
      )}

      <div className="io-card__total">
        <span>合计</span>
        <strong>{formatMoney(amountCents, currency)}</strong>
      </div>

      <div className="io-card__meta">
        <span className="io-card__meta-label">订单号</span>
        <code>{orderNo}</code>
      </div>

      {isPaid && (
        <div className="io-card__paid" role="status">
          <span className="io-card__paid-mark" aria-hidden="true"><Icon name="check" size={13} /></span>
          <span className="io-card__paid-text">
            <strong>客户已支付</strong>
            <em>{paidAtText ? `${paidAtText} 完成支付` : '订单已支付，可开始履约'}</em>
          </span>
        </div>
      )}

      {isPending && (
        <div className="io-card__actions">
          {payUrl ? (
            <>
              <a className="io-card__pay" href={payUrl} target="_blank" rel="noreferrer">
                <Icon name="external" size={13} /> 打开支付页
              </a>
              <button type="button" className="io-card__copy" onClick={copyLink}>
                <Icon name={copied ? 'check' : 'copy'} size={13} /> {copied ? '已复制' : '复制支付链接'}
              </button>
            </>
          ) : (
            <span className="io-card__waiting"><Icon name="clock" size={12} /> 支付链接生成中，稍后可重新打开对话</span>
          )}
        </div>
      )}

      {isPending && (
        <p className="io-card__hint">
          <span className="io-card__pulse" aria-hidden="true" />
          等待客户完成 Ypay 支付，成功后订单状态会自动同步到此处。
        </p>
      )}

      {isPaid && (
        <p className="io-card__hint io-card__hint--paid">
          <Icon name="checkCircle" size={12} /> 支付结果已通过 Ypay 回调同步，无需手动刷新。
        </p>
      )}

      {isClosed && (
        <p className="io-card__hint io-card__hint--closed">
          <Icon name="info" size={12} /> 订单已关闭，如客户仍需购买，请重新发送商品订单。
        </p>
      )}
    </div>
  );
}
