import { useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../lib/api.js';
import { clearPending, peekPending } from '../lib/deeplink.js';
import { toast, confirmDialog } from '../lib/toast.js';
import {
  formatClock, formatShortDate, formatFullDate, formatNumber,
} from '../lib/format.js';
import Icon from '../components/Icon.jsx';
import {
  Avatar, Modal, EmptyState,
} from '../components/ui.jsx';

const CATEGORY_ORDER = ['订单与物流', '冲煮指南', '订阅与账户', '售后政策', '产品保养', '品牌故事'];
const CATEGORY_ICON = {
  订单与物流: 'cart',
  冲煮指南: 'coffee',
  订阅与账户: 'refresh',
  售后政策: 'shield',
  产品保养: 'leaf',
  品牌故事: 'book',
};
const QUICK_SEARCHES = ['手冲研磨', '发货时效', '订阅暂停', '退换货', '发票'];

function renderInline(text) {
  const parts = String(text || '').split(/(\*\*[^*]+\*\*)/g);
  return parts.map((part, index) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return <strong key={index}>{part.slice(2, -2)}</strong>;
    }
    return <span key={index}>{part}</span>;
  });
}

function ArticleBody({ body }) {
  const blocks = String(body || '').split(/\n{2,}/).map((b) => b.trim()).filter(Boolean);
  if (!blocks.length) return <p className="article-empty">这篇文章还没有正文。</p>;
  return (
    <div className="article-body">
      {blocks.map((block, i) => {
        const lines = block.split('\n').map((line) => line.trim()).filter(Boolean);
        if (lines.length > 0 && lines.every((line) => /^[-•]\s+/.test(line))) {
          return (
            <ul key={i}>
              {lines.map((line, j) => <li key={j}>{renderInline(line.replace(/^[-•]\s+/, ''))}</li>)}
            </ul>
          );
        }
        return (
          <p key={i}>
            {lines.map((line, j) => (
              <span key={j}>{renderInline(line)}{j < lines.length - 1 && <br />}</span>
            ))}
          </p>
        );
      })}
    </div>
  );
}

function nextSelection(articles, preferredCategory) {
  const pool = articles.filter((a) => a.status === 'published');
  const inCat = preferredCategory && preferredCategory !== '全部'
    ? pool.find((a) => a.category === preferredCategory)
    : null;
  return (inCat || pool[0] || articles[0])?.id || null;
}

export default function KnowledgeBase({ boot, setBoot }) {
  const articles = boot.articles || [];
  const team = boot.team || [];

  const [selectedId, setSelectedId] = useState(() => {
    const pending = peekPending('article');
    if (pending && articles.some((a) => a.id === pending)) return pending;
    const published = articles.filter((a) => a.status === 'published').sort((a, b) => b.helpful - a.helpful);
    return published[0]?.id || articles[0]?.id || null;
  });
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('全部');
  const [sort, setSort] = useState('recent');
  const [modal, setModal] = useState(null);
  const [form, setForm] = useState({ title: '', category: '冲煮指南', status: 'draft', excerpt: '', body: '' });
  const [saving, setSaving] = useState(false);
  const searchRef = useRef(null);

  const selected = articles.find((a) => a.id === selectedId) || null;

  useEffect(() => {
    clearPending('article');
    const onOpen = (e) => {
      setCategory('全部');
      setQuery('');
      setSort('recent');
      setSelectedId(e.detail.id);
    };
    window.addEventListener('moss:open-article', onOpen);
    return () => window.removeEventListener('moss:open-article', onOpen);
  }, []);

  useEffect(() => {
    if (!selected && articles.length) setSelectedId(nextSelection(articles, category));
  }, [selected, articles, category]);

  const categories = useMemo(() => {
    const counts = new Map();
    for (const a of articles) counts.set(a.category, (counts.get(a.category) || 0) + 1);
    const known = CATEGORY_ORDER.filter((c) => counts.has(c));
    const extra = [...counts.keys()].filter((c) => !CATEGORY_ORDER.includes(c));
    return ['全部', ...known, ...extra].map((name) => ({ name, count: name === '全部' ? articles.length : counts.get(name) || 0 }));
  }, [articles]);

  const stats = useMemo(() => {
    const published = articles.filter((a) => a.status === 'published');
    const views = published.reduce((sum, a) => sum + (a.views || 0), 0);
    const helpful = published.length ? Math.round(published.reduce((sum, a) => sum + (a.helpful || 0), 0) / published.length) : 0;
    return { published: published.length, drafts: articles.length - published.length, views, helpful };
  }, [articles]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    let list = articles.filter((a) => {
      if (category !== '全部' && !q && a.category !== category) return false;
      if (!q) return true;
      return [a.title, a.excerpt, a.body, a.category, a.author].filter(Boolean).some((v) => String(v).toLowerCase().includes(q));
    });
    list = [...list].sort((a, b) => {
      if (sort === 'popular') return (b.views || 0) - (a.views || 0);
      return new Date(b.updated_at) - new Date(a.updated_at);
    });
    return list;
  }, [articles, category, query, sort]);

  const chooseCategory = (name) => {
    setCategory(name);
    if (query) setQuery('');
  };

  const quickSearch = (term) => {
    setQuery(term);
    setCategory('全部');
    setSort('recent');
    requestAnimationFrame(() => searchRef.current?.focus());
  };

  const openNew = () => {
    setForm({
      title: '',
      category: category !== '全部' ? category : '冲煮指南',
      status: 'draft',
      excerpt: '',
      body: '',
    });
    setModal({ mode: 'new' });
  };

  const openEdit = (article) => {
    setForm({
      title: article.title || '',
      category: article.category || '冲煮指南',
      status: article.status || 'draft',
      excerpt: article.excerpt || '',
      body: article.body || '',
    });
    setModal({ mode: 'edit', article });
  };

  const updateForm = (key, value) => setForm((prev) => ({ ...prev, [key]: value }));

  const saveArticle = async () => {
    if (saving) return;
    if (!form.title.trim()) { toast('请填写文章标题', 'error'); return; }
    if (!form.body.trim()) { toast('请填写文章正文', 'error'); return; }
    setSaving(true);
    try {
      let article;
      if (modal.mode === 'new') {
        const res = await api('/api/articles', { method: 'POST', body: form });
        article = res.article;
        setBoot((prev) => ({ ...prev, articles: [article, ...prev.articles] }));
        toast(form.status === 'published' ? '文章已发布' : '草稿已保存');
      } else {
        const res = await api(`/api/articles/${modal.article.id}`, { method: 'PATCH', body: form });
        article = res.article;
        setBoot((prev) => ({ ...prev, articles: prev.articles.map((a) => (a.id === article.id ? article : a)) }));
        toast(form.status === 'published' ? '文章已更新并发布' : '草稿已保存');
      }
      setCategory('全部');
      setQuery('');
      setSort('recent');
      setSelectedId(article.id);
      setModal(null);
    } catch (err) {
      toast(err.message || '保存失败', 'error');
    } finally {
      setSaving(false);
    }
  };

  const deleteArticle = async (article) => {
    const ok = await confirmDialog({
      title: '删除这篇文章？',
      message: `《${article.title}》将被永久删除，团队成员将无法再查阅。`,
      confirmLabel: '删除文章',
      tone: 'danger',
    });
    if (!ok) return;
    try {
      await api(`/api/articles/${article.id}`, { method: 'DELETE' });
      const remaining = articles.filter((a) => a.id !== article.id);
      setBoot((prev) => ({ ...prev, articles: prev.articles.filter((a) => a.id !== article.id) }));
      if (selectedId === article.id) setSelectedId(nextSelection(remaining, category));
      toast('文章已删除');
    } catch (err) {
      toast(err.message || '删除失败', 'error');
    }
  };

  const authorMember = selected ? team.find((t) => t.name === selected.author) : null;

  return (
    <div className="page kb-page">
      <div className="page-head">
        <div>
          <span className="eyebrow">Knowledge · 知识库</span>
          <h1>知识库<em>Know-how</em></h1>
          <p className="page-head__desc">把好答案放进团队的口袋。客服一分钟找到，客人一分钟安心。</p>
        </div>
        <div className="page-head__actions">
          <button type="button" className="btn btn--primary" onClick={openNew}>
            <Icon name="edit" size={15} /> 新建文章
          </button>
        </div>
      </div>

      <section className="kb-banner">
        <div className="kb-banner__copy">
          <span className="eyebrow">Wildway Coffee · Team Library</span>
          <h2>让每一次回答，<br /><em>都有据可依。</em></h2>
          <p>从研磨度到退换政策，把散落在聊天里的经验整理成团队随时可用的答案。</p>
          <div className="kb-search">
            <Icon name="search" size={17} />
            <input
              ref={searchRef}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="搜索文章标题、正文或分类…"
              aria-label="搜索知识库"
            />
            {query && (
              <button type="button" className="icon-btn icon-btn--sm kb-search__clear" onClick={() => setQuery('')} aria-label="清空搜索">
                <Icon name="x" size={13} />
              </button>
            )}
          </div>
          <div className="kb-banner__quick">
            <span>大家在搜</span>
            {QUICK_SEARCHES.map((term) => (
              <button key={term} type="button" onClick={() => quickSearch(term)}>{term}</button>
            ))}
          </div>
        </div>
        <div className="kb-banner__stats">
          <div className="kb-banner__stat">
            <strong>{stats.published}</strong>
            <span>已发布文章</span>
          </div>
          <div className="kb-banner__stat">
            <strong>{formatNumber(stats.views)}</strong>
            <span>累计阅读</span>
          </div>
          <div className="kb-banner__stat">
            <strong>{stats.helpful}<small>%</small></strong>
            <span>平均有用率</span>
          </div>
          <div className="kb-banner__art" aria-hidden="true">
            <span className="kb-banner__art-quote">“</span>
            <span className="kb-banner__art-leaf"><Icon name="leaf" size={28} /></span>
          </div>
        </div>
      </section>

      <div className="kb-layout">
        <aside className="kb-cats card" aria-label="知识库分类">
          <div className="kb-cats__head">
            <span className="eyebrow">Categories</span>
            <span className="kb-cats__count">{articles.length}</span>
          </div>
          <nav className="kb-cats__nav">
            {categories.map((cat) => (
              <button
                key={cat.name}
                type="button"
                className={`kb-cat ${category === cat.name && !query ? 'is-active' : ''}`}
                onClick={() => chooseCategory(cat.name)}
              >
                <span className="kb-cat__icon"><Icon name={cat.name === '全部' ? 'layers' : CATEGORY_ICON[cat.name] || 'book'} size={15} /></span>
                <span className="kb-cat__name">{cat.name === '全部' ? '全部文章' : cat.name}</span>
                <span className="kb-cat__num">{cat.count}</span>
              </button>
            ))}
          </nav>
          <div className="kb-cats__note">
            <span className="kb-cats__note-icon"><Icon name="sparkles" size={14} /></span>
            <p>好文章不是写给搜索引擎的，是写给下一个需要它的人。</p>
          </div>
          {stats.drafts > 0 && (
            <div className="kb-cats__draft">
              <Icon name="edit" size={12} />
              <span>{stats.drafts} 篇草稿待完善</span>
            </div>
          )}
        </aside>

        <section className="kb-list card" aria-label="文章列表">
          <div className="kb-list__head">
            <div>
              <span className="eyebrow">{query ? 'Search' : category === '全部' ? 'All Articles' : 'Category'}</span>
              <h3>{query ? `“${query}” 的结果` : category === '全部' ? '全部文章' : category}</h3>
            </div>
            <div className="kb-sort" role="tablist" aria-label="排序方式">
              <button type="button" role="tab" aria-selected={sort === 'recent'} className={sort === 'recent' ? 'is-active' : ''} onClick={() => setSort('recent')}>最近</button>
              <button type="button" role="tab" aria-selected={sort === 'popular'} className={sort === 'popular' ? 'is-active' : ''} onClick={() => setSort('popular')}>热门</button>
            </div>
          </div>
          <div className="kb-list__count">
            {filtered.length > 0 ? `共 ${filtered.length} 篇` : '没有匹配的文章'}
            {(query || category !== '全部') && (
              <button type="button" className="ctx-link" onClick={() => { setQuery(''); setCategory('全部'); }}>清除筛选</button>
            )}
          </div>
          <div className="kb-items">
            {filtered.length === 0 ? (
              <EmptyState
                icon="search"
                title="还没有相关文章"
                description={query ? '换个关键词试试，或者把它写成一篇新文章。' : '这个分类下暂时还没有内容。'}
                action={<button type="button" className="btn btn--outline btn--sm" onClick={openNew}><Icon name="edit" size={13} /> 写一篇</button>}
              />
            ) : filtered.map((a) => (
              <button
                key={a.id}
                type="button"
                className={`kb-item ${a.id === selectedId ? 'is-selected' : ''}`}
                onClick={() => setSelectedId(a.id)}
                aria-pressed={a.id === selectedId}
              >
                <div className="kb-item__top">
                  <span className="kb-item__cat">{a.category}</span>
                  {a.status === 'draft' && <span className="kb-item__draft">草稿</span>}
                  <span className="kb-item__date">{formatShortDate(a.updated_at)}</span>
                </div>
                <h4>{a.title}</h4>
                <p>{a.excerpt || '还没有摘要。'}</p>
                <div className="kb-item__meta">
                  <span><Icon name="eye" size={12} /> {formatNumber(a.views || 0)}</span>
                  <span><Icon name="checkCircle" size={12} /> {a.helpful}% 有用</span>
                  {a.status === 'draft' && <span className="kb-item__draft-note"><Icon name="edit" size={11} /> 仅团队可见</span>}
                </div>
              </button>
            ))}
          </div>
        </section>

        <article className="kb-reader card" aria-label="文章内容">
          {!selected ? (
            <EmptyState
              icon="book"
              title="选一篇文章开始阅读"
              description="也可以新建一篇，把团队的经验写下来。"
              action={<button type="button" className="btn btn--primary btn--sm" onClick={openNew}><Icon name="edit" size={14} /> 新建文章</button>}
            />
          ) : (
            <>
              <div className="reader-bar">
                <div className="reader-crumb">
                  <span>知识库</span>
                  <Icon name="chevronRight" size={12} />
                  <span>{selected.category}</span>
                </div>
                <div className="reader-actions">
                  <span className={`status-pill reader-status status-pill--${selected.status}`}>
                    <i />{selected.status === 'published' ? '已发布' : '草稿'}
                  </span>
                  <button type="button" className="icon-btn" onClick={() => openEdit(selected)} aria-label="编辑文章" title="编辑文章">
                    <Icon name="edit" size={16} />
                  </button>
                  <button type="button" className="icon-btn icon-btn--danger" onClick={() => deleteArticle(selected)} aria-label="删除文章" title="删除文章">
                    <Icon name="trash" size={16} />
                  </button>
                </div>
              </div>

              {selected.status === 'draft' && (
                <div className="reader-draft-note">
                  <Icon name="info" size={14} />
                  <span>这篇草稿还没有发布，目前只有团队成员可以看到。补充完整后记得回来发布。</span>
                </div>
              )}

              <div className="reader-head">
                <div className="reader-cat-line">
                  <span className="reader-cat-icon"><Icon name={CATEGORY_ICON[selected.category] || 'book'} size={14} /></span>
                  <span>{selected.category}</span>
                </div>
                <h2>{selected.title}</h2>
                {selected.excerpt && <p className="reader-excerpt">{selected.excerpt}</p>}
                <div className="reader-meta">
                  <span className="reader-author">
                    <Avatar name={authorMember?.name || selected.author || '编辑部'} color={authorMember?.color || '#8A7E6A'} size={22} />
                    {selected.author || '编辑部'}
                  </span>
                  <span>更新于 {formatFullDate(selected.updated_at)} {formatClock(selected.updated_at)}</span>
                  <span><Icon name="eye" size={12} /> {formatNumber(selected.views || 0)} 次阅读</span>
                </div>
              </div>

              <ArticleBody body={selected.body} />

              <div className="article-helpful">
                <div className="article-helpful__top">
                  <span><Icon name="checkCircle" size={15} /> {selected.helpful}% 的读者觉得这篇有用</span>
                  <span className="article-helpful__label">Helpful score</span>
                </div>
                <div className="article-helpful__bar"><i style={{ width: `${selected.helpful}%` }} /></div>
                <div className="article-helpful__foot">
                  <span>由 {selected.author || '编辑部'} 维护 · 最后更新 {formatShortDate(selected.updated_at)}</span>
                  <button type="button" className="ctx-link" onClick={() => openEdit(selected)}>
                    <Icon name="edit" size={12} /> 补充或修订
                  </button>
                </div>
              </div>
            </>
          )}
        </article>
      </div>

      <Modal
        open={!!modal}
        onClose={() => setModal(null)}
        eyebrow={modal?.mode === 'edit' ? 'EDIT ARTICLE' : 'NEW ARTICLE'}
        title={modal?.mode === 'edit' ? '编辑文章' : '写一篇新文章'}
        width={720}
        footer={(
          <>
            <button type="button" className="btn btn--ghost" onClick={() => setModal(null)}>取消</button>
            <button type="button" className="btn btn--primary" onClick={saveArticle} disabled={saving || !form.title.trim() || !form.body.trim()}>
              <Icon name="save" size={14} />
              {saving ? '正在保存…' : form.status === 'published' ? '保存并发布' : '保存为草稿'}
            </button>
          </>
        )}
      >
        <div className="article-editor">
          <div className="form-grid">
            <div className="field field--full">
              <label className="field__label" htmlFor="art-title">文章标题 <b>*</b></label>
              <input
                id="art-title"
                className="input"
                value={form.title}
                onChange={(e) => updateForm('title', e.target.value)}
                placeholder="例如：手冲研磨度与水温指南"
                maxLength={80}
              />
            </div>
            <div className="field">
              <label className="field__label" htmlFor="art-category">分类</label>
              <select id="art-category" className="select" value={form.category} onChange={(e) => updateForm('category', e.target.value)}>
                {CATEGORY_ORDER.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            </div>
            <div className="field">
              <label className="field__label" htmlFor="art-status">状态</label>
              <select id="art-status" className="select" value={form.status} onChange={(e) => updateForm('status', e.target.value)}>
                <option value="draft">草稿 · 仅团队可见</option>
                <option value="published">已发布 · 团队可查阅</option>
              </select>
            </div>
            <div className="field field--full">
              <label className="field__label" htmlFor="art-excerpt">摘要 <span>列表与阅读页会显示</span></label>
              <textarea
                id="art-excerpt"
                className="textarea"
                rows={2}
                value={form.excerpt}
                onChange={(e) => updateForm('excerpt', e.target.value)}
                placeholder="用一两句话告诉读者：这篇文章能帮他解决什么？"
                maxLength={240}
              />
            </div>
            <div className="field field--full">
              <label className="field__label" htmlFor="art-body">正文 <b>*</b> <span>支持 **加粗** 与空行分段</span></label>
              <textarea
                id="art-body"
                className="textarea article-editor__body"
                rows={12}
                value={form.body}
                onChange={(e) => updateForm('body', e.target.value)}
                placeholder={'先写结论，再写步骤。\n\n**小标题**\n把复杂的知识拆成客人听得懂的话。'}
              />
            </div>
          </div>
        </div>
      </Modal>
    </div>
  );
}
