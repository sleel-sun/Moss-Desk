import { useEffect, useMemo, useState } from 'react';
import { api } from '../lib/api.js';
import { toast } from '../lib/toast.js';
import {
  relativeTime, formatShortDate, formatCurrency, formatNumber,
} from '../lib/format.js';
import Icon from '../components/Icon.jsx';
import {
  Avatar, ChannelIcon, StatusBadge, Modal, EmptyState,
} from '../components/ui.jsx';

const QUICK_TAGS = ['全部', '新客', '复购客', '手冲爱好者', '企业客户', '高价值', '订阅者'];

const EMPTY_FORM = {
  name: '', email: '', phone: '', company: '', location: '', tags: '', note: '',
};

function tagTone(tag) {
  if (['高价值', '企业客户', 'VIP'].includes(tag)) return 'gold';
  if (['新客', '网站访客'].includes(tag)) return 'coral';
  if (['已退款', '物流关注', '售后中'].includes(tag)) return 'attention';
  if (['手冲爱好者', '复购客', '订阅者', '常客', '会员', '器具玩家', '挂耳爱好者'].includes(tag)) return 'leaf';
  return 'neutral';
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

export default function Contacts({ boot, setBoot, onOpenConversation }) {
  const contacts = boot.contacts || [];
  const conversations = boot.conversations || [];
  const [selectedId, setSelectedId] = useState(contacts[0]?.id || null);
  const [query, setQuery] = useState('');
  const [tagFilter, setTagFilter] = useState('全部');
  const [modal, setModal] = useState(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [noteEditing, setNoteEditing] = useState(false);
  const [noteDraft, setNoteDraft] = useState('');
  const [opening, setOpening] = useState(false);

  const selected = contacts.find((c) => c.id === selectedId) || null;

  useEffect(() => {
    if (!selected && contacts.length) setSelectedId(contacts[0].id);
  }, [selected, contacts]);

  useEffect(() => {
    setNoteEditing(false);
    setNoteDraft(selected?.note || '');
  }, [selectedId, selected?.note]);

  const stats = useMemo(() => {
    const now = Date.now();
    const thirtyDaysAgo = now - 30 * 24 * 60 * 60 * 1000;
    return {
      total: contacts.length,
      fresh: contacts.filter((c) => new Date(c.created_at).getTime() >= thirtyDaysAgo).length,
      vip: contacts.filter((c) => c.tags.includes('高价值') || c.lifetime_value >= 5000).length,
      value: contacts.reduce((sum, c) => sum + (c.lifetime_value || 0), 0),
      orders: contacts.reduce((sum, c) => sum + (c.orders || 0), 0),
    };
  }, [contacts]);

  const tagCounts = useMemo(() => {
    const map = { 全部: contacts.length };
    for (const contact of contacts) {
      for (const tag of contact.tags) map[tag] = (map[tag] || 0) + 1;
    }
    return map;
  }, [contacts]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return contacts.filter((c) => {
      if (tagFilter !== '全部' && !c.tags.includes(tagFilter)) return false;
      if (!q) return true;
      return [c.name, c.email, c.phone, c.company, c.location, ...(c.tags || [])]
        .filter(Boolean).some((v) => String(v).toLowerCase().includes(q));
    });
  }, [contacts, query, tagFilter]);

  const contactConversations = useMemo(() => {
    if (!selected) return [];
    return conversations
      .filter((c) => c.contact_id === selected.id)
      .sort((a, b) => new Date(b.last_message_at) - new Date(a.last_message_at));
  }, [conversations, selected]);

  const openConversation = async (contact) => {
    if (!contact || opening) return;
    setOpening(true);
    try {
      const current = conversations
        .filter((c) => c.contact_id === contact.id && c.status !== 'resolved')
        .sort((a, b) => new Date(b.last_message_at) - new Date(a.last_message_at))[0];
      if (current) {
        onOpenConversation(current.id);
        return;
      }
      const res = await api('/api/conversations', { method: 'POST', body: { contactId: contact.id } });
      setBoot((prev) => ({ ...prev, conversations: [res.conversation, ...prev.conversations] }));
      onOpenConversation(res.conversation.id);
    } catch (err) {
      toast(err.message || '发起对话失败', 'error');
    } finally {
      setOpening(false);
    }
  };

  const openNew = () => {
    setForm(EMPTY_FORM);
    setModal({ mode: 'new' });
  };

  const openEdit = (contact) => {
    setForm({
      name: contact.name || '',
      email: contact.email || '',
      phone: contact.phone || '',
      company: contact.company || '',
      location: contact.location || '',
      tags: (contact.tags || []).join('，'),
      note: contact.note || '',
    });
    setModal({ mode: 'edit', contact });
  };

  const updateForm = (key, value) => setForm((prev) => ({ ...prev, [key]: value }));

  const saveContact = async () => {
    if (saving) return;
    const name = form.name.trim();
    if (!name) { toast('请填写联系人姓名', 'error'); return; }
    const tags = [...new Set(form.tags.split(/[,，]/).map((t) => t.trim()).filter(Boolean))].slice(0, 8);
    const body = {
      name,
      email: form.email.trim(),
      phone: form.phone.trim(),
      company: form.company.trim(),
      location: form.location.trim(),
      tags,
      note: form.note.trim(),
    };
    setSaving(true);
    try {
      if (modal.mode === 'new') {
        const res = await api('/api/contacts', { method: 'POST', body });
        setBoot((prev) => ({ ...prev, contacts: [res.contact, ...prev.contacts] }));
        setSelectedId(res.contact.id);
        toast(`已添加联系人 ${res.contact.name}`);
      } else {
        const res = await api(`/api/contacts/${modal.contact.id}`, { method: 'PATCH', body });
        setBoot((prev) => ({
          ...prev,
          contacts: prev.contacts.map((c) => (c.id === res.contact.id ? res.contact : c)),
          conversations: prev.conversations.map((c) => (c.contact_id === res.contact.id ? { ...c, contact: res.contact } : c)),
        }));
        toast('联系人资料已更新');
      }
      setModal(null);
    } catch (err) {
      toast(err.message || '保存失败', 'error');
    } finally {
      setSaving(false);
    }
  };

  const saveNote = async () => {
    if (!selected) return;
    try {
      const res = await api(`/api/contacts/${selected.id}`, { method: 'PATCH', body: { note: noteDraft.trim() } });
      setBoot((prev) => ({
        ...prev,
        contacts: prev.contacts.map((c) => (c.id === res.contact.id ? res.contact : c)),
        conversations: prev.conversations.map((c) => (c.contact_id === res.contact.id ? { ...c, contact: res.contact } : c)),
      }));
      setNoteEditing(false);
      toast('客户备注已保存');
    } catch (err) {
      toast(err.message || '保存失败', 'error');
    }
  };

  return (
    <div className="page contacts-page">
      <div className="page-head">
        <div>
          <span className="eyebrow">Customers · 联系人</span>
          <h1>联系人<em>People</em></h1>
          <p className="page-head__desc">记住每一位客人的名字、偏好与故事——关系，就藏在这些细节里。</p>
        </div>
        <div className="page-head__actions">
          <button type="button" className="btn btn--primary" onClick={openNew}>
            <Icon name="userPlus" size={16} /> 新建联系人
          </button>
        </div>
      </div>

      <div className="stats-grid">
        <StatCard label="联系人总数" value={formatNumber(stats.total)} unit="位" note="所有渠道沉淀下来的关系" icon="users" tone="forest" />
        <StatCard label="近 30 天新客" value={formatNumber(stats.fresh)} unit="位" note="刚刚认识的新朋友" icon="userPlus" tone="coral" />
        <StatCard label="高价值客人" value={formatNumber(stats.vip)} unit="位" note="消费满 ¥5,000 或标记高价值" icon="crown" tone="gold" />
        <StatCard label="累计消费" value={formatCurrency(stats.value)} note={`来自 ${stats.orders} 笔订单`} icon="cart" tone="leaf" />
      </div>

      <div className="contacts-layout">
        <section className="card contacts-card">
          <div className="contacts-toolbar">
            <div className="filter-chips" role="tablist" aria-label="按标签筛选">
              {QUICK_TAGS.map((tag) => (
                <button
                  key={tag}
                  type="button"
                  role="tab"
                  aria-selected={tagFilter === tag}
                  className={`filter-chip ${tagFilter === tag ? 'is-active' : ''}`}
                  onClick={() => setTagFilter(tag)}
                >
                  {tag}
                  <span>{tagCounts[tag] || 0}</span>
                </button>
              ))}
            </div>
            <div className="search-box contacts-search">
              <Icon name="search" size={15} />
              <input
                className="input"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="搜索姓名、公司、邮箱…"
                aria-label="搜索联系人"
              />
              {query && (
                <button type="button" className="icon-btn icon-btn--sm search-box__clear" onClick={() => setQuery('')} aria-label="清空搜索">
                  <Icon name="x" size={13} />
                </button>
              )}
            </div>
          </div>

          {filtered.length === 0 ? (
            <EmptyState
              icon="users"
              title="没有符合条件的朋友"
              description="换一个标签或搜索词，或者把新的联系人添加进来。"
              action={<button type="button" className="btn btn--outline btn--sm" onClick={() => { setQuery(''); setTagFilter('全部'); }}>清除筛选</button>}
            />
          ) : (
            <div className="table-wrap">
              <table className="data-table contact-table">
                <thead>
                  <tr>
                    <th>联系人</th>
                    <th>标签</th>
                    <th>渠道</th>
                    <th>对话</th>
                    <th>累计消费</th>
                    <th>最近联系</th>
                    <th><span className="sr-only">操作</span></th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((c) => (
                    <tr
                      key={c.id}
                      className={c.id === selectedId ? 'is-selected' : ''}
                      onClick={() => setSelectedId(c.id)}
                      tabIndex={0}
                      onKeyDown={(e) => { if (e.key === 'Enter') setSelectedId(c.id); }}
                    >
                      <td>
                        <div className="contact-cell">
                          <Avatar name={c.name} color={c.avatar_color} size={34} />
                          <div className="contact-cell__text">
                            <strong>{c.name}</strong>
                            <span>{c.company || c.email || c.location || '个人客户'}</span>
                          </div>
                        </div>
                      </td>
                      <td>
                        <div className="cell-tags">
                          {c.tags.slice(0, 2).map((tag) => (
                            <span key={tag} className={`tag tag--${tagTone(tag)}`}>{tag}</span>
                          ))}
                          {c.tags.length > 2 && <span className="cell-tags__more">+{c.tags.length - 2}</span>}
                        </div>
                      </td>
                      <td>
                        <div className="cell-channels">
                          {(c.channels || []).map((ch) => (
                            <span key={ch} className="cell-channel" title={ch}><ChannelIcon channel={ch} size={14} /></span>
                          ))}
                        </div>
                      </td>
                      <td><span className="cell-num">{c.conversationCount}</span></td>
                      <td><span className="cell-money">{formatCurrency(c.lifetime_value)}</span></td>
                      <td><span className="cell-muted">{relativeTime(c.last_seen_at)}</span></td>
                      <td>
                        <button
                          type="button"
                          className="icon-btn icon-btn--sm contact-row-action"
                          onClick={(e) => { e.stopPropagation(); openConversation(c); }}
                          aria-label={`与 ${c.name} 对话`}
                          title="发起 / 打开对话"
                        >
                          <Icon name="message" size={15} />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <div className="contacts-foot">
            <span>显示 {filtered.length} / {contacts.length} 位联系人</span>
            <span className="contacts-foot__hint"><Icon name="info" size={12} /> 点击一行查看完整资料</span>
          </div>
        </section>

        <aside className="contact-detail card" aria-label="联系人资料">
          {!selected ? (
            <EmptyState icon="users" title="选择一位联系人" description="左侧列表里的每一位，都有自己的故事。" />
          ) : (
            <>
              <div className="contact-hero">
                <div className="contact-hero__bar">
                  <span className="eyebrow">Customer Profile</span>
                  <button type="button" className="icon-btn contact-hero__edit" onClick={() => openEdit(selected)} aria-label="编辑联系人资料" title="编辑资料">
                    <Icon name="edit" size={15} />
                  </button>
                </div>
                <div className="contact-hero__id">
                  <Avatar name={selected.name} color={selected.avatar_color} size={58} />
                  <div className="contact-hero__name">
                    <h2>{selected.name}</h2>
                    <p>{[selected.company, selected.location].filter(Boolean).join(' · ') || '个人客户'}</p>
                  </div>
                </div>
                <div className="contact-hero__tags">
                  {selected.tags.map((tag) => (
                    <span key={tag} className={`hero-tag hero-tag--${tagTone(tag)}`}>{tag}</span>
                  ))}
                  {selected.tags.length === 0 && <span className="hero-tag">暂无标签</span>}
                </div>
                <button type="button" className="contact-hero__cta" onClick={() => openConversation(selected)} disabled={opening}>
                  <span><Icon name="message" size={15} /> {opening ? '正在打开…' : '发起对话'}</span>
                  <Icon name="arrowRight" size={15} />
                </button>
              </div>

              <div className="contact-detail__body">
                <div className="contact-info-grid">
                  <div className="contact-info-item">
                    <span className="contact-info-item__icon"><Icon name="mail" size={14} /></span>
                    <div><span>邮箱</span><strong>{selected.email || '未填写'}</strong></div>
                  </div>
                  <div className="contact-info-item">
                    <span className="contact-info-item__icon"><Icon name="phone" size={14} /></span>
                    <div><span>电话</span><strong>{selected.phone || '未填写'}</strong></div>
                  </div>
                  <div className="contact-info-item">
                    <span className="contact-info-item__icon"><Icon name="pin" size={14} /></span>
                    <div><span>城市</span><strong>{selected.location || '未填写'}</strong></div>
                  </div>
                  <div className="contact-info-item">
                    <span className="contact-info-item__icon"><Icon name="clock" size={14} /></span>
                    <div><span>加入时间</span><strong>{formatShortDate(selected.created_at)}</strong></div>
                  </div>
                </div>

                <div className="contact-stats">
                  <div><span>累计消费</span><strong>{formatCurrency(selected.lifetime_value)}</strong></div>
                  <div><span>订单数</span><strong>{selected.orders}<small> 单</small></strong></div>
                  <div><span>对话数</span><strong>{selected.conversationCount}<small> 段</small></strong></div>
                </div>

                <div className="contact-section">
                  <div className="section-label">
                    <span className="eyebrow">客户备注</span>
                    {!noteEditing ? (
                      <button type="button" className="ctx-link" onClick={() => { setNoteDraft(selected.note || ''); setNoteEditing(true); }}>
                        <Icon name="edit" size={11} /> 编辑
                      </button>
                    ) : (
                      <span className="section-label__hint">仅团队可见</span>
                    )}
                  </div>
                  {noteEditing ? (
                    <div className="contact-note-edit">
                      <textarea
                        className="textarea"
                        value={noteDraft}
                        onChange={(e) => setNoteDraft(e.target.value)}
                        rows={4}
                        placeholder="记录这位客人的偏好、忌口或重要约定…"
                        aria-label="客户备注"
                      />
                      <div className="contact-note-edit__actions">
                        <button type="button" className="btn btn--ghost btn--sm" onClick={() => setNoteEditing(false)}>取消</button>
                        <button type="button" className="btn btn--primary btn--sm" onClick={saveNote}>保存备注</button>
                      </div>
                    </div>
                  ) : (
                    <p className={`contact-note ${selected.note ? '' : 'is-empty'}`}>
                      {selected.note || '还没有备注。记下一些关于 TA 的小事，下次对话会更贴心。'}
                    </p>
                  )}
                </div>

                <div className="contact-section">
                  <div className="section-label">
                    <span className="eyebrow">对话记录</span>
                    <span className="section-count">{contactConversations.length} 段</span>
                  </div>
                  {contactConversations.length === 0 ? (
                    <div className="contact-convs-empty">
                      <Icon name="message" size={16} />
                      <span>还没有对话，发起第一段对话吧。</span>
                    </div>
                  ) : (
                    <div className="contact-convs">
                      {contactConversations.slice(0, 4).map((conv) => (
                        <button
                          key={conv.id}
                          type="button"
                          className="contact-conv"
                          onClick={() => onOpenConversation(conv.id)}
                        >
                          <span className={`contact-conv__dot contact-conv__dot--${conv.status}`} />
                          <span className="contact-conv__body">
                            <strong>{conv.subject || '新的对话'}</strong>
                            <span>
                              {conv.status === 'resolved' ? '已解决' : conv.status === 'pending' ? '等待客户' : '待回复'}
                              <i>·</i>
                              <ChannelIcon channel={conv.channel} size={11} />
                              {conv.channel}
                              <i>·</i>
                              {relativeTime(conv.last_message_at)}
                            </span>
                          </span>
                          {conv.unread > 0 && <span className="contact-conv__unread">{conv.unread}</span>}
                          {conv.unread === 0 && <Icon name="chevronRight" size={14} />}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </>
          )}
        </aside>
      </div>

      <Modal
        open={!!modal}
        onClose={() => setModal(null)}
        eyebrow={modal?.mode === 'edit' ? 'EDIT CONTACT' : 'NEW CONTACT'}
        title={modal?.mode === 'edit' ? `编辑 ${modal?.contact?.name || '联系人'} 的资料` : '添加一位新联系人'}
        width={600}
        footer={(
          <>
            <button type="button" className="btn btn--ghost" onClick={() => setModal(null)}>取消</button>
            <button type="button" className="btn btn--primary" onClick={saveContact} disabled={saving || !form.name.trim()}>
              <Icon name="save" size={14} />
              {saving ? '正在保存…' : modal?.mode === 'edit' ? '保存资料' : '添加联系人'}
            </button>
          </>
        )}
      >
        <div className="form-grid">
          <div className="field">
            <label className="field__label" htmlFor="ct-name">姓名 <b>*</b></label>
            <input id="ct-name" className="input" value={form.name} onChange={(e) => updateForm('name', e.target.value)} placeholder="例如：林溪" maxLength={40} />
          </div>
          <div className="field">
            <label className="field__label" htmlFor="ct-email">邮箱</label>
            <input id="ct-email" className="input" type="email" value={form.email} onChange={(e) => updateForm('email', e.target.value)} placeholder="name@example.com" />
          </div>
          <div className="field">
            <label className="field__label" htmlFor="ct-phone">电话</label>
            <input id="ct-phone" className="input" value={form.phone} onChange={(e) => updateForm('phone', e.target.value)} placeholder="138 0000 0000" />
          </div>
          <div className="field">
            <label className="field__label" htmlFor="ct-company">公司</label>
            <input id="ct-company" className="input" value={form.company} onChange={(e) => updateForm('company', e.target.value)} placeholder="公司或工作室名称" />
          </div>
          <div className="field">
            <label className="field__label" htmlFor="ct-location">城市</label>
            <input id="ct-location" className="input" value={form.location} onChange={(e) => updateForm('location', e.target.value)} placeholder="例如：上海" />
          </div>
          <div className="field">
            <label className="field__label" htmlFor="ct-tags">标签</label>
            <input id="ct-tags" className="input" value={form.tags} onChange={(e) => updateForm('tags', e.target.value)} placeholder="用逗号分隔，如：新客，手冲爱好者" />
          </div>
          <div className="field field--full">
            <label className="field__label" htmlFor="ct-note">客户备注 <span>仅团队可见</span></label>
            <textarea id="ct-note" className="textarea" rows={3} value={form.note} onChange={(e) => updateForm('note', e.target.value)} placeholder="TA 喜欢什么、在意什么？写下来，下次用得上。" />
          </div>
        </div>
      </Modal>
    </div>
  );
}
