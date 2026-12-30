import { useMemo, useState } from 'react';
import { api } from '../lib/api.js';
import { toast, confirmDialog } from '../lib/toast.js';
import Icon from './Icon.jsx';
import { Modal, Toggle } from './ui.jsx';

const MAX_PRICE_CENTS = 100000000;

function yuanFromCents(cents) {
  const n = Number(cents);
  if (!Number.isFinite(n)) return '';
  return (n / 100).toFixed(2).replace(/\.00$/, '').replace(/(\.\d)0$/, '$1');
}

function centsFromYuan(value) {
  const raw = String(value ?? '').trim();
  if (!/^\d+(\.\d{1,2})?$/.test(raw)) return null;
  const cents = Math.round(Number(raw) * 100);
  if (!Number.isFinite(cents) || cents < 1 || cents > MAX_PRICE_CENTS) return null;
  return cents;
}

function formatPrice(cents) {
  const n = Number(cents);
  if (!Number.isFinite(n)) return '0.00';
  return (n / 100).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function emptyForm(siteId = '') {
  return { name: '', price: '', description: '', imageUrl: '', active: true, sort: '0', siteId };
}

function formFromProduct(product) {
  return {
    name: product.name || '',
    price: yuanFromCents(product.priceCents),
    description: product.description || '',
    imageUrl: product.imageUrl || '',
    active: product.active !== false,
    sort: String(product.sort ?? 0),
    siteId: product.siteId || '',
  };
}

function ProductThumb({ src, name }) {
  const [failed, setFailed] = useState(false);
  if (!src || failed) {
    return <Icon name="coffee" size={24} strokeWidth={1.5} />;
  }
  return (
    <img
      src={src}
      alt={name ? `${name} 商品图片` : '商品图片'}
      loading="lazy"
      onError={() => setFailed(true)}
    />
  );
}

export default function ProductManager({
  products = [],
  websites = [],
  onChange,
  onGoBilling,
  paymentReady = true,
}) {
  const sites = useMemo(
    () => (Array.isArray(websites) ? websites.filter((w) => w && w.id) : []),
    [websites],
  );
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState(() => emptyForm());
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState(null);
  const [siteFilter, setSiteFilter] = useState('all');

  const activeFilter = siteFilter !== 'all' && sites.some((w) => w.id === siteFilter) ? siteFilter : 'all';
  const filterSite = activeFilter === 'all' ? null : sites.find((w) => w.id === activeFilter) || null;

  const siteCounts = useMemo(() => {
    const counts = new Map();
    for (const product of products) {
      const key = product.siteId || '';
      counts.set(key, (counts.get(key) || 0) + 1);
    }
    return counts;
  }, [products]);

  const sorted = useMemo(() => {
    const scoped = activeFilter === 'all'
      ? products
      : products.filter((p) => (p.siteId || '') === activeFilter);
    return [...scoped].sort((a, b) => {
      const sa = Number(a.sort) || 0;
      const sb = Number(b.sort) || 0;
      if (sa !== sb) return sa - sb;
      return String(a.createdAt || '').localeCompare(String(b.createdAt || ''));
    });
  }, [products, activeFilter]);

  const activeCount = products.filter((p) => p.active !== false).length;
  const siteName = (product) => sites.find((w) => w.id === product.siteId)?.name || '未绑定网站';

  const applyResult = (res, fallback) => {
    if (Array.isArray(res?.products)) onChange?.(res.products);
    else onChange?.(fallback);
  };

  const openCreate = (preferredSiteId = null) => {
    setEditing(null);
    setForm(emptyForm(preferredSiteId || sites[0]?.id || ''));
    setError('');
    setModalOpen(true);
  };

  const openEdit = (product) => {
    setEditing(product);
    setForm(formFromProduct(product));
    setError('');
    setModalOpen(true);
  };

  const closeModal = () => {
    if (saving) return;
    setModalOpen(false);
    setError('');
  };

  const submit = async (event) => {
    event.preventDefault();
    if (saving) return;
    const name = form.name.trim();
    const description = form.description.trim();
    const imageUrl = form.imageUrl.trim();
    if (!name) {
      setError('请填写商品名称');
      return;
    }
    if (name.length > 60) {
      setError('商品名称不能超过 60 个字符');
      return;
    }
    const priceCents = centsFromYuan(form.price);
    if (priceCents === null) {
      setError('请填写正确的价格（大于 0，最多两位小数）');
      return;
    }
    if (description.length > 300) {
      setError('商品描述不能超过 300 个字符');
      return;
    }
    if (imageUrl && !/^(https?:\/\/|\/)/i.test(imageUrl)) {
      setError('商品图片地址需以 http://、https:// 或 / 开头');
      return;
    }
    const sortNum = Number(form.sort);
    if (!Number.isInteger(sortNum) || sortNum < 0 || sortNum > 99999) {
      setError('排序需为 0–99999 的整数（越小越靠前）');
      return;
    }
    if (sites.length === 0) {
      setError('还没有添加网站，请先到「设置 → 网站」添加网站后再新增商品');
      return;
    }
    if (!form.siteId || !sites.some((w) => w.id === form.siteId)) {
      setError('请选择这个商品所属的网站');
      return;
    }
    const payload = {
      name,
      description,
      priceCents,
      imageUrl,
      active: form.active !== false,
      sort: sortNum,
      siteId: form.siteId,
    };
    setSaving(true);
    setError('');
    try {
      let res;
      if (editing) {
        res = await api(`/api/products/${encodeURIComponent(editing.id)}`, { method: 'PATCH', body: payload });
      } else {
        res = await api('/api/products', { method: 'POST', body: payload });
      }
      applyResult(res, products);
      setModalOpen(false);
      toast(editing ? `商品「${name}」已更新` : `商品「${name}」已创建`);
    } catch (err) {
      setError(err.message || '保存商品失败，请稍后再试');
    } finally {
      setSaving(false);
    }
  };

  const toggleActive = async (product) => {
    if (busyId) return;
    setBusyId(product.id);
    try {
      const res = await api(`/api/products/${encodeURIComponent(product.id)}`, {
        method: 'PATCH',
        body: { active: product.active === false },
      });
      applyResult(res, products.map((p) => (p.id === product.id ? { ...p, active: product.active !== true } : p)));
      toast(product.active === false ? `「${product.name}」已上架` : `「${product.name}」已下架`);
    } catch (err) {
      toast(err.message || '更新商品状态失败', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const remove = async (product) => {
    if (busyId) return;
    const ok = await confirmDialog({
      title: `删除商品「${product.name}」？`,
      message: '删除后客服将无法再在聊天窗口选择该商品；已发送的订单会保留当时的商品快照，不受影响。',
      confirmLabel: '删除商品',
      tone: 'danger',
    });
    if (!ok) return;
    setBusyId(product.id);
    try {
      const res = await api(`/api/products/${encodeURIComponent(product.id)}`, { method: 'DELETE' });
      applyResult(res, products.filter((p) => p.id !== product.id));
      toast(`商品「${product.name}」已删除`);
    } catch (err) {
      toast(err.message || '删除商品失败', 'error');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <>
      <section className="card set-card prod-card">
        <div className="set-card__head">
          <div>
            <span className="eyebrow">Catalog · Products</span>
            <h3>商品与价格</h3>
            <p>维护客服在聊天窗口可发送的商品目录。商品与价格按网站区分：每个商品绑定一个网站，客服只能发送对话所属网站的商品；修改价格只影响之后发送的订单。</p>
          </div>
          <span className="set-card__mark"><Icon name="tag" size={18} /></span>
        </div>

        {!paymentReady && (
          <div className="prod-alert" role="status">
            <span><Icon name="info" size={14} /> 尚未完成 Ypay 收款配置或在线收款已停用，现在还不能在聊天窗口发送商品订单。</span>
            <button type="button" className="btn btn--outline btn--sm" onClick={onGoBilling}>
              <Icon name="cart" size={13} /> 去支付设置
            </button>
          </div>
        )}

        <div className="prod-top">
          <div className="prod-top__counts">
            <span><strong>{products.length}</strong> 个商品</span>
            <span className="prod-top__dot" aria-hidden="true">·</span>
            <span><strong>{activeCount}</strong> 个在售</span>
            {products.length > 0 && activeCount === 0 ? (
              <span className="tag tag--outline">全部已下架，聊天窗口暂无可选商品</span>
            ) : null}
          </div>
          <button type="button" className="btn btn--primary btn--sm" onClick={() => openCreate()}>
            <Icon name="plus" size={14} /> 新增商品
          </button>
        </div>

        {sites.length > 0 && (
          <div className="prod-sites" role="tablist" aria-label="按网站筛选商品">
            <button
              type="button"
              role="tab"
              aria-selected={activeFilter === 'all'}
              className={`prod-site-pill ${activeFilter === 'all' ? 'is-active' : ''}`}
              onClick={() => setSiteFilter('all')}
            >
              <Icon name="globe" size={12} /> 全部网站
              <span className="prod-site-pill__num">{products.length}</span>
            </button>
            {sites.map((site) => (
              <button
                key={site.id}
                type="button"
                role="tab"
                aria-selected={activeFilter === site.id}
                className={`prod-site-pill ${activeFilter === site.id ? 'is-active' : ''}`}
                onClick={() => setSiteFilter(site.id)}
                title={`${site.name}${site.key ? ` · ${site.key}` : ''}`}
              >
                {site.name}
                <span className="prod-site-pill__num">{siteCounts.get(site.id) || 0}</span>
              </button>
            ))}
          </div>
        )}

        {sorted.length === 0 ? (
          <div className="prod-empty">
            <span className="prod-empty__icon"><Icon name="tag" size={24} strokeWidth={1.5} /></span>
            <strong>{filterSite ? `「${filterSite.name}」还没有商品` : '还没有商品'}</strong>
            <p>
              {filterSite
                ? `为「${filterSite.name}」新增商品并设置价格后，该网站的访客对话里就能选择发送订单；其他网站的商品与价格互不影响。`
                : '新增商品并设置价格后，客服即可在聊天窗口点击「商品订单」选择商品发送给客户。'}
            </p>
            <button type="button" className="btn btn--primary btn--sm" onClick={() => openCreate(activeFilter === 'all' ? null : activeFilter)}>
              <Icon name="plus" size={14} /> {filterSite ? `为「${filterSite.name}」新增商品` : '新增第一个商品'}
            </button>
          </div>
        ) : (
          <div className="prod-list">
            {sorted.map((product) => {
              const onSale = product.active !== false;
              const busy = busyId === product.id;
              return (
                <article key={product.id} className={`prod-row ${onSale ? '' : 'is-off'}`}>
                  <div className="prod-row__thumb">
                    <ProductThumb src={product.imageUrl} name={product.name} />
                  </div>
                  <div className="prod-row__main">
                    <div className="prod-row__title">
                      <strong>{product.name}</strong>
                      <span
                        className={`tag tag--outline prod-row__tag prod-row__site ${product.siteId ? '' : 'is-unbound'}`}
                        title={`所属网站：${siteName(product)}`}
                      >
                        <Icon name="globe" size={10} /> {siteName(product)}
                      </span>
                      {onSale ? (
                        <span className="tag tag--lime prod-row__tag">在售</span>
                      ) : (
                        <span className="tag tag--outline prod-row__tag">已下架</span>
                      )}
                    </div>
                    {product.description ? <p className="prod-row__desc">{product.description}</p> : null}
                    <span className="prod-row__meta mono">
                      排序 {product.sort ?? 0} · {sites.find((w) => w.id === product.siteId)?.key || '未绑定网站'} · {product.id}
                    </span>
                  </div>
                  <div className="prod-row__price" aria-label={`价格 ${formatPrice(product.priceCents)} 元`}>
                    <span className="prod-row__currency">¥</span>{formatPrice(product.priceCents)}
                  </div>
                  <div className="prod-row__actions">
                    <button
                      type="button"
                      className="btn btn--outline btn--sm"
                      onClick={() => toggleActive(product)}
                      disabled={busy}
                    >
                      <Icon name={onSale ? 'eye' : 'check'} size={13} /> {onSale ? '下架' : '上架'}
                    </button>
                    <button type="button" className="btn btn--ghost btn--sm" onClick={() => openEdit(product)} disabled={busy}>
                      <Icon name="edit" size={13} /> 编辑
                    </button>
                    <button
                      type="button"
                      className="btn btn--ghost btn--sm prod-row__del"
                      onClick={() => remove(product)}
                      disabled={busy}
                    >
                      <Icon name="trash" size={13} /> 删除
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        )}

        <div className="set-card__foot set-card__foot--muted">
          <span className="set-hint"><Icon name="info" size={13} /> 商品数据实时同步给聊天窗口；客户侧价格以下单时的订单快照为准，避免改价影响已发出的订单。</span>
          <span className="mono">PRODUCTS · CNY</span>
        </div>
      </section>

      <Modal
        open={modalOpen}
        onClose={closeModal}
        eyebrow={editing ? 'Edit Product' : 'New Product'}
        title={editing ? '编辑商品' : '新增商品'}
        width={560}
        footer={(
          <>
            <button type="button" className="btn btn--ghost" onClick={closeModal} disabled={saving}>取消</button>
            <button type="submit" form="product-form" className="btn btn--primary" disabled={saving}>
              <Icon name={editing ? 'save' : 'plus'} size={14} /> {saving ? '保存中…' : (editing ? '保存修改' : '创建商品')}
            </button>
          </>
        )}
      >
        <form id="product-form" className="form-grid set-form prod-form" onSubmit={submit}>
          {error && (
            <div className="set-inline-note set-inline-note--error field--full" role="alert">
              <Icon name="info" size={14} />
              <div>
                <strong>没能保存商品</strong>
                <p>{error}</p>
              </div>
            </div>
          )}
          <label className="field field--full">
            <span className="field__label">所属网站</span>
            <select
              className="select"
              value={form.siteId}
              onChange={(e) => setForm({ ...form, siteId: e.target.value })}
              aria-label="所属网站"
            >
              {sites.length === 0 ? <option value="">暂无可用网站，请先到「设置 → 网站」添加</option> : null}
              {form.siteId && !sites.some((w) => w.id === form.siteId) ? (
                <option value={form.siteId}>未绑定的旧网站</option>
              ) : null}
              {sites.map((site) => (
                <option key={site.id} value={site.id}>
                  {site.name}{site.key ? ` · ${site.key}` : ''}{site.isDefault ? '（默认网站）' : ''}
                </option>
              ))}
            </select>
            <span className="field__hint">商品与价格只对该网站生效；客服在聊天窗口只能看到对话所属网站的商品，修改所属网站后原网站将不再可选。</span>
          </label>
          <label className="field field--full">
            <span className="field__label">商品名称</span>
            <input
              className="input"
              type="text"
              value={form.name}
              maxLength={60}
              placeholder="例如：100g 单品豆 + 挂耳滤纸"
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              autoFocus
            />
            <span className="field__hint">会显示在聊天订单卡片与客户支付页，最多 60 个字符。</span>
          </label>
          <label className="field">
            <span className="field__label">价格（元）</span>
            <div className="prod-price-input">
              <span className="prod-price-input__prefix" aria-hidden="true">¥</span>
              <input
                className="input mono"
                type="text"
                inputMode="decimal"
                value={form.price}
                placeholder="0.00"
                autoComplete="off"
                onChange={(e) => setForm({ ...form, price: e.target.value })}
              />
            </div>
            <span className="field__hint">大于 0，最多两位小数；统一按人民币结算。</span>
          </label>
          <label className="field">
            <span className="field__label">排序 <small>越小越靠前</small></span>
            <input
              className="input mono"
              type="number"
              min={0}
              max={99999}
              step={1}
              value={form.sort}
              placeholder="0"
              onChange={(e) => setForm({ ...form, sort: e.target.value })}
            />
            <span className="field__hint">用于聊天窗口商品列表的展示顺序，0–99999。</span>
          </label>
          <label className="field field--full">
            <span className="field__label">商品描述 <small>可选</small></span>
            <textarea
              className="textarea"
              rows={2}
              value={form.description}
              maxLength={300}
              placeholder="例如：100g 单品豆 + 挂耳滤纸，下单后 24 小时内发货"
              onChange={(e) => setForm({ ...form, description: e.target.value })}
            />
            <span className="field__hint">展示在订单与支付页中，最多 300 个字符（{form.description.length}/300）。</span>
          </label>
          <label className="field field--full">
            <span className="field__label">商品图片地址 <small>可选</small></span>
            <input
              className="input mono"
              type="text"
              value={form.imageUrl}
              maxLength={500}
              placeholder="https://... 或 /uploads/..."
              onChange={(e) => setForm({ ...form, imageUrl: e.target.value })}
            />
            <span className="field__hint">支持 http(s) 链接或站内路径（以 / 开头）；留空时显示默认图标。</span>
          </label>
          <div className="field field--full set-branding-row">
            <div>
              <span className="field__label">在售状态</span>
              <span className="field__hint">下架后客服在聊天窗口无法选择该商品，已发送的订单不受影响。</span>
            </div>
            <Toggle
              checked={form.active}
              onChange={(next) => setForm({ ...form, active: next })}
              label="商品在售状态"
            />
          </div>
        </form>
      </Modal>
    </>
  );
}
