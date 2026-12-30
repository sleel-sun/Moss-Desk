import { useEffect, useMemo, useState } from 'react';
import { api } from '../lib/api.js';
import Icon from './Icon.jsx';
import { Modal } from './ui.jsx';

const MAX_QTY = 99;
const MAX_TOTAL_CENTS = 100000000;

function formatMoney(cents) {
  const n = Number(cents);
  const safe = Number.isFinite(n) ? n / 100 : 0;
  return `¥${safe.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function ProductThumb({ src, name }) {
  const [failed, setFailed] = useState(false);
  if (!src || failed) {
    return <Icon name="coffee" size={22} strokeWidth={1.5} />;
  }
  return <img src={src} alt={name ? `${name} 商品图片` : '商品图片'} loading="lazy" onError={() => setFailed(true)} />;
}

export default function ProductOrderModal({
  open,
  onClose,
  conversation,
  products = [],
  websites = [],
  paymentReady = false,
  onGoSettings,
  onGoProducts,
  onProducts,
  onSent,
}) {
  const [list, setList] = useState(() => (Array.isArray(products) ? products : []));
  const [siteInfo, setSiteInfo] = useState(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [error, setError] = useState('');
  const [sending, setSending] = useState(false);
  const [qty, setQty] = useState({});
  const [search, setSearch] = useState('');

  const conversationSite = useMemo(() => {
    const site = conversation?.site;
    if (site && site.id) return { id: site.id, name: site.name || '', key: site.key || '' };
    const id = conversation?.site_id || site?.id || null;
    if (!id) return null;
    const found = (Array.isArray(websites) ? websites : []).find((w) => w.id === id);
    return found
      ? { id: found.id, name: found.name || '', key: found.key || '' }
      : { id, name: '', key: '' };
  }, [conversation, websites]);

  // Products are bound to websites. When the conversation has no website yet the
  // server falls back to the tenant's default website, so mirror that here.
  const fallbackSite = useMemo(() => {
    if (conversationSite) return conversationSite;
    const first = (Array.isArray(websites) ? websites : [])[0];
    return first ? { id: first.id, name: first.name || '', key: first.key || '' } : null;
  }, [conversationSite, websites]);

  useEffect(() => {
    if (!open) return;
    setQty({});
    setSearch('');
    setError('');
    setLoadError('');
    const fallback = (Array.isArray(products) ? products : []).filter(
      (p) => p && (!fallbackSite?.id || !p.siteId || p.siteId === fallbackSite.id),
    );
    setList(fallback);
    setSiteInfo(fallbackSite ? { id: fallbackSite.id, name: fallbackSite.name || '', key: fallbackSite.key || '' } : null);
    let cancelled = false;
    setLoading(true);
    const query = conversation?.id
      ? `?conversationId=${encodeURIComponent(conversation.id)}`
      : (fallbackSite?.id ? `?siteId=${encodeURIComponent(fallbackSite.id)}` : '');
    api(`/api/products${query}`)
      .then((res) => {
        if (cancelled) return;
        const next = Array.isArray(res?.products) ? res.products : [];
        setList(next);
        const resolved = res?.site
          ? { id: res.site.id || res.siteId || null, name: res.site.name || '', key: res.site.key || '' }
          : (res?.siteId
            ? { id: res.siteId, name: fallbackSite?.name || '', key: fallbackSite?.key || '' }
            : null);
        if (resolved) setSiteInfo(resolved);
        onProducts?.(next, resolved?.id || null);
      })
      .catch((err) => {
        if (cancelled) return;
        setLoadError(err?.message || '商品列表加载失败，请稍后重试');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => { cancelled = true; };
    // `products` is used only as an instant fallback; avoid refetching on each parent render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, conversation?.id]);

  const active = useMemo(
    () => list.filter((p) => p && p.active !== false && (!siteInfo?.id || p.siteId === siteInfo.id)),
    [list, siteInfo],
  );

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    const sorted = [...active].sort((a, b) => {
      const sa = Number(a.sort) || 0;
      const sb = Number(b.sort) || 0;
      if (sa !== sb) return sa - sb;
      return String(a.createdAt || '').localeCompare(String(b.createdAt || ''));
    });
    if (!q) return sorted;
    return sorted.filter((p) => [p.name, p.description].filter(Boolean).some((v) => String(v).toLowerCase().includes(q)));
  }, [active, search]);

  const picked = useMemo(() => {
    return active
      .filter((p) => (qty[p.id] || 0) > 0)
      .map((p) => ({ product: p, count: qty[p.id] || 0 }));
  }, [active, qty]);

  const totalCents = picked.reduce((sum, { product, count }) => sum + Number(product.priceCents || 0) * count, 0);
  const totalCount = picked.reduce((sum, { count }) => sum + count, 0);
  const overLimit = totalCents > MAX_TOTAL_CENTS;
  const tooManyKinds = picked.length > 20;

  const setCount = (product, next) => {
    const value = Math.max(0, Math.min(MAX_QTY, Math.floor(Number(next) || 0)));
    setQty((prev) => {
      const copy = { ...prev };
      if (value === 0) delete copy[product.id];
      else copy[product.id] = value;
      return copy;
    });
    setError('');
  };

  const close = () => {
    if (sending) return;
    onClose?.();
  };

  const submit = async () => {
    if (sending || !conversation?.id) return;
    if (picked.length === 0) {
      setError('请先选择至少一件商品');
      return;
    }
    if (tooManyKinds) {
      setError('一笔订单最多选择 20 种商品');
      return;
    }
    if (overLimit) {
      setError('订单金额超出在线支付限额，请减少数量');
      return;
    }
    setSending(true);
    setError('');
    try {
      const res = await api(`/api/conversations/${encodeURIComponent(conversation.id)}/orders`, {
        method: 'POST',
        body: { items: picked.map(({ product, count }) => ({ productId: product.id, qty: count })) },
      });
      onSent?.(res);
      setQty({});
    } catch (err) {
      setError(err?.message || '发送商品订单失败，请稍后重试');
    } finally {
      setSending(false);
    }
  };

  const needsSetup = /YPAY|支付|收款/i.test(error) && /配置|启用|关闭|测试连接|收款/i.test(error);

  return (
    <Modal
      open={open}
      onClose={close}
      eyebrow="SEND ORDER"
      title="发送商品订单"
      width={620}
      footer={(
        <>
          <span className="po-foot-total" aria-live="polite">
            {totalCount > 0 ? (
              <>已选 <strong>{totalCount}</strong> 件 · 合计 <strong>{formatMoney(totalCents)}</strong></>
            ) : (
              '选择商品并设置数量'
            )}
          </span>
          <div className="po-foot-actions">
            <button type="button" className="btn btn--ghost" onClick={close} disabled={sending}>取消</button>
            <button
              type="button"
              className="btn btn--primary"
              onClick={submit}
              disabled={sending || picked.length === 0 || !paymentReady || overLimit || tooManyKinds}
              title={!paymentReady ? '请先在「设置 → 支付」完成 Ypay 收款配置' : undefined}
            >
              <Icon name="cart" size={14} />
              {sending ? '正在发送…' : picked.length > 0 ? `发送订单 · ${formatMoney(totalCents)}` : '发送订单'}
            </button>
          </div>
        </>
      )}
    >
      <div className="po-dialog">
        {conversation?.contact?.name ? (
          <div className="po-to">
            <Icon name="send" size={13} />
            <span>发送给 <strong>{conversation.contact.name}</strong></span>
            <span className="po-to__hint">客户将在聊天窗口看到订单卡片并可直接支付</span>
          </div>
        ) : null}

        {siteInfo && (siteInfo.name || siteInfo.key || siteInfo.id) ? (
          <div className="po-site" role="note">
            <Icon name="globe" size={13} />
            <span>当前网站：<strong>{siteInfo.name || siteInfo.key || siteInfo.id}</strong></span>
            <span className="po-site__hint">仅显示绑定到该网站的商品与价格</span>
          </div>
        ) : null}

        {!paymentReady && (
          <div className="po-alert po-alert--warn" role="status">
            <span><Icon name="info" size={14} /> 尚未完成 Ypay 收款配置或在线收款已停用，发送订单前需要先完成设置。</span>
            {onGoSettings ? (
              <button type="button" className="btn btn--outline btn--sm" onClick={() => { close(); onGoSettings(); }}>
                去支付设置
              </button>
            ) : null}
          </div>
        )}

        {error && (
          <div className="po-alert po-alert--error" role="alert">
            <span><Icon name="info" size={14} /> {error}</span>
            {needsSetup && onGoSettings ? (
              <button type="button" className="btn btn--outline btn--sm" onClick={() => { close(); onGoSettings(); }}>
                去支付设置
              </button>
            ) : null}
          </div>
        )}

        <div className="po-toolbar">
          <div className="po-search">
            <Icon name="search" size={14} />
            <input
              className="input"
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="搜索商品名称或描述…"
              aria-label="搜索商品"
            />
          </div>
          <span className="po-count">{active.length} 个在售商品</span>
        </div>

        {loading && active.length === 0 ? (
          <div className="po-state"><span className="po-spinner" aria-hidden="true" /> 正在加载商品…</div>
        ) : loadError && active.length === 0 ? (
          <div className="po-state po-state--error">
            <Icon name="info" size={18} />
            <strong>商品列表加载失败</strong>
            <p>{loadError}</p>
          </div>
        ) : visible.length === 0 ? (
          <div className="po-state">
            <span className="po-state__icon"><Icon name="tag" size={22} strokeWidth={1.5} /></span>
            {active.length === 0 ? (
              <>
                <strong>{siteInfo?.name ? `「${siteInfo.name}」还没有在售商品` : '还没有在售商品'}</strong>
                <p>
                  {siteInfo?.name
                    ? `请先到「设置 → 商品与价格」为「${siteInfo.name}」新增商品并设置价格，然后回到这里发送订单；其他网站的商品不会出现在这个对话框。`
                    : '请先到「设置 → 商品与价格」新增商品并设置价格，然后回到这里发送订单。'}
                </p>
                {onGoProducts || onGoSettings ? (
                  <button type="button" className="btn btn--outline btn--sm" onClick={() => { close(); (onGoProducts || onGoSettings)(); }}>
                    去配置商品
                  </button>
                ) : null}
              </>
            ) : (
              <>
                <strong>没有匹配的商品</strong>
                <p>换一个关键词试试。</p>
              </>
            )}
          </div>
        ) : (
          <ul className="po-list" aria-label="可发送的商品">
            {visible.map((product) => {
              const count = qty[product.id] || 0;
              const unit = Number(product.priceCents) || 0;
              return (
                <li key={product.id} className={`po-item ${count > 0 ? 'is-picked' : ''}`}>
                  <div className="po-item__thumb"><ProductThumb src={product.imageUrl} name={product.name} /></div>
                  <div className="po-item__main">
                    <strong className="po-item__name">{product.name}</strong>
                    {product.description ? <p className="po-item__desc">{product.description}</p> : null}
                    <span className="po-item__price">{formatMoney(unit)}<small> / 件</small></span>
                  </div>
                  <div className="po-stepper" role="group" aria-label={`${product.name} 数量`}>
                    <button
                      type="button"
                      className="po-stepper__btn"
                      onClick={() => setCount(product, count - 1)}
                      disabled={count <= 0 || sending}
                      aria-label={`减少 ${product.name} 数量`}
                    >
                      <Icon name="minus" size={13} />
                    </button>
                    <span className={`po-stepper__num ${count > 0 ? 'is-set' : ''}`} aria-live="polite">{count}</span>
                    <button
                      type="button"
                      className="po-stepper__btn"
                      onClick={() => setCount(product, count + 1)}
                      disabled={count >= MAX_QTY || sending}
                      aria-label={`增加 ${product.name} 数量`}
                    >
                      <Icon name="plus" size={13} />
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}

        {(tooManyKinds || overLimit) && (
          <p className="po-limit-note" role="alert">
            <Icon name="info" size={12} /> {tooManyKinds ? '一笔订单最多选择 20 种商品。' : '订单金额超出在线支付限额，请减少数量。'}
          </p>
        )}

        <p className="po-note">
          <Icon name="shield" size={12} /> 订单金额按当前商品价格生成快照；客户付款成功后，订单状态会自动同步到聊天与后台。
        </p>
      </div>
    </Modal>
  );
}
