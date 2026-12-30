import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from '../lib/router.jsx';
import { api, subscribeEvents } from '../lib/api.js';
import { clearPending, peekPending, setPending } from '../lib/deeplink.js';
import { toast } from '../lib/toast.js';
import {
  relativeTime, formatClock, formatShortDate, formatFullDate, dayDivider,
} from '../lib/format.js';
import Icon from '../components/Icon.jsx';
import OrderMessageCard from '../components/OrderMessageCard.jsx';
import ProductOrderModal from '../components/ProductOrderModal.jsx';
import {
  Avatar, ChannelIcon, StatusBadge, Modal, EmptyState, useClickOutside,
} from '../components/ui.jsx';
import '../styles/inbox-attachments.css';
import '../styles/inbox-sites.css';
import '../styles/inbox-orders.css';

const FILTERS = [
  { key: 'all', label: '未解决' },
  { key: 'mine', label: '我的' },
  { key: 'unread', label: '未读' },
  { key: 'resolved', label: '已解决' },
];

const SENTIMENT_LABEL = { positive: '情绪积极', neutral: '情绪平稳', attention: '需要关注' };
const PRIORITY_LABEL = { low: '低', normal: '普通', high: '高', urgent: '紧急' };

/** 推送深链：`/?c=<conversationId>`（原生通知点击 / 外部链接）。 */
function readDeepLinkConversation() {
  try {
    const params = new URLSearchParams(window.location.search || '');
    return String(params.get('c') || '').trim();
  } catch {
    return '';
  }
}

const MAX_ATTACHMENT_BYTES = 8 * 1024 * 1024;
const MAX_ATTACHMENTS = 6;
const ALLOWED_ATTACHMENT_EXTENSIONS = ['png', 'jpg', 'jpeg', 'webp', 'gif', 'pdf', 'txt', 'csv', 'zip'];
const IMAGE_ATTACHMENT_EXTENSIONS = ['png', 'jpg', 'jpeg', 'webp', 'gif'];
const ALLOWED_ATTACHMENT_MIME = [
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
  'application/pdf',
  'text/plain',
  'text/csv',
  'application/zip',
  'application/x-zip-compressed',
];

function isEmailChannel(channel) {
  return channel === '邮件' || channel === 'email';
}

function channelIconKey(channel) {
  return isEmailChannel(channel) ? '邮件' : channel;
}

// Source website of a conversation: prefer the embedded `site` payload, fall
// back to `site_id` (multi-site deployments) so older rows still line up.
function conversationSiteId(conversation) {
  return conversation?.site_id || conversation?.site?.id || null;
}

function fileExtension(name) {
  const value = String(name || '');
  const index = value.lastIndexOf('.');
  return index >= 0 ? value.slice(index + 1).toLowerCase() : '';
}

function isImageAttachment(attachment) {
  if (!attachment) return false;
  if (attachment.kind === 'image' || attachment.kind === 'file') return attachment.kind === 'image';
  if (attachment.mime) return /^image\//i.test(attachment.mime);
  return IMAGE_ATTACHMENT_EXTENSIONS.includes(fileExtension(attachment.name));
}

function formatFileSize(bytes) {
  const value = Number(bytes);
  if (!Number.isFinite(value) || value <= 0) return '';
  if (value < 1024) return `${Math.round(value)} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(value < 10 * 1024 ? 1 : 0)} KB`;
  return `${(value / (1024 * 1024)).toFixed(1)} MB`;
}

function validateAttachmentFile(file) {
  if (!file) return '无法读取所选文件';
  if (file.size > MAX_ATTACHMENT_BYTES) return `「${file.name}」超过 8MB 大小限制`;
  const extension = fileExtension(file.name);
  const mime = String(file.type || '').toLowerCase();
  if (!ALLOWED_ATTACHMENT_EXTENSIONS.includes(extension) && !ALLOWED_ATTACHMENT_MIME.includes(mime)) {
    return `「${file.name}」类型不支持，仅支持图片、PDF、TXT、CSV、ZIP`;
  }
  return null;
}

function normalizeAttachment(raw, file) {
  const name = raw?.name || file?.name || '附件';
  const mime = raw?.mime || file?.type || '';
  return {
    id: raw?.id || `att_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    name,
    mime,
    size: Number(raw?.size ?? file?.size ?? 0),
    url: raw?.url || '',
    kind: raw?.kind === 'image' || isImageAttachment({ mime, name }) ? 'image' : 'file',
  };
}

// Uploads go straight to /api/uploads: api.js only sends JSON and this page
// owns the request, so keep the multipart call local and self-contained.
async function uploadFile(file) {
  const formData = new FormData();
  formData.append('file', file);
  let response;
  try {
    response = await fetch('/api/uploads', { method: 'POST', body: formData, credentials: 'same-origin' });
  } catch {
    throw new Error('无法连接到服务器，附件上传失败');
  }
  let data = null;
  try {
    const text = await response.text();
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  if (!response.ok || data?.error) {
    throw new Error(data?.error || `上传失败（${response.status}）`);
  }
  const attachment = data?.attachment || data;
  if (!attachment?.id) throw new Error('上传失败：服务器未返回附件信息');
  return attachment;
}

function listTime(iso) {
  const date = new Date(iso);
  const now = new Date();
  const sameDay = date.getFullYear() === now.getFullYear() && date.getMonth() === now.getMonth() && date.getDate() === now.getDate();
  if (sameDay) return formatClock(iso);
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  if (date.getFullYear() === yesterday.getFullYear() && date.getMonth() === yesterday.getMonth() && date.getDate() === yesterday.getDate()) return '昨天';
  return formatShortDate(iso);
}

function previewText(conv, currentUserId) {
  const last = conv.lastMessage;
  if (!last) return '还没有消息';
  let body = (last.body || '').replace(/\s+/g, ' ').trim();
  if (!body) {
    const attachments = Array.isArray(last.meta?.attachments) ? last.meta.attachments.filter(Boolean) : [];
    if (attachments.length > 0) {
      const imageCount = attachments.filter(isImageAttachment).length;
      if (imageCount === attachments.length) {
        body = attachments.length > 1 ? `[图片] ×${attachments.length}` : '[图片]';
      } else if (attachments.length === 1) {
        body = attachments[0].name ? `[附件] ${attachments[0].name}` : '[附件]';
      } else {
        body = `[附件] ×${attachments.length}`;
      }
    } else if (last.meta?.image) {
      body = '发送了一张图片';
    }
  }
  if (last.author_type === 'note') return `备注：${body}`;
  if (last.author_type === 'agent') {
    if (last.author_id === 'bot') return body;
    return last.author_id === currentUserId ? `你：${body}` : `${last.author_name || '客服'}：${body}`;
  }
  if (last.author_type === 'system') return body;
  return body;
}

function pickArticles(articles, conv) {
  if (!conv) return [];
  const published = articles.filter((a) => a.status === 'published');
  const tokens = ['手冲', '研磨', '水温', '冲煮', '保存', '冷藏', '发货', '物流', '退换', '退货', '退款', '订阅', '暂停', '发票', '冷萃', '清洁', '保养', '换货', '礼盒', '团购', '积分', '挂耳', '补货', '花魁', '耶加', '烘焙', '地址', '漏'];
  const context = [conv.subject, conv.ai_intent, ...(conv.tags || []), ...conv.messages.slice(-4).map((m) => m.body || '')].join(' ').toLowerCase();
  const scored = published.map((article) => {
    const hay = [article.title, article.excerpt, article.category, article.body].join(' ').toLowerCase();
    let score = 0;
    for (const token of tokens) {
      if (context.includes(token) && hay.includes(token)) score += token.length >= 2 ? 3 : 1;
    }
    if (article.category && context.includes(article.category)) score += 1;
    return { article, score };
  }).filter((x) => x.score > 0).sort((a, b) => b.score - a.score);
  return (scored.length ? scored : published.map((article) => ({ article, score: 0 }))).slice(0, 2).map((x) => x.article);
}

function MessageAttachments({ attachments, legacyImage, legacyImageAlt, hasBody }) {
  const list = (Array.isArray(attachments) ? attachments : []).filter((att) => att && att.url);
  const images = list.filter(isImageAttachment);
  const files = list.filter((att) => !isImageAttachment(att));
  if (images.length === 0 && files.length === 0 && !legacyImage) return null;
  return (
    <div className={`msg__attachments ${hasBody ? 'has-text' : ''}`}>
      {images.length > 0 && (
        <div className={`msg__att-grid ${images.length === 1 ? 'msg__att-grid--single' : ''}`}>
          {images.map((att, index) => (
            <a
              key={att.id || `${att.url}-${index}`}
              className="msg__att-thumb"
              href={att.url}
              target="_blank"
              rel="noreferrer"
              title={att.name ? `查看图片：${att.name}` : '查看图片'}
            >
              <img src={att.url} alt={att.name || `图片 ${index + 1}`} loading="lazy" />
            </a>
          ))}
        </div>
      )}
      {files.length > 0 && (
        <div className="msg__att-files">
          {files.map((att, index) => (
            <a
              key={att.id || `${att.url}-${index}`}
              className="msg__att-file"
              href={att.url}
              target="_blank"
              rel="noreferrer"
              download={att.name || ''}
              title={`下载 ${att.name || '附件'}`}
            >
              <span className="msg__att-file-icon"><Icon name="note" size={15} /></span>
              <span className="msg__att-file-body">
                <span className="msg__att-file-name">{att.name || '附件'}</span>
                {att.size > 0 && <span className="msg__att-file-size">{formatFileSize(att.size)}</span>}
              </span>
              <span className="msg__att-file-dl" aria-hidden="true"><Icon name="arrowDownRight" size={13} /></span>
            </a>
          ))}
        </div>
      )}
      {legacyImage && (
        <a className="msg__att-image-link" href={legacyImage} target="_blank" rel="noreferrer" title="查看图片">
          <img className="msg__image" src={legacyImage} alt={legacyImageAlt || '访客发送的图片'} loading="lazy" />
        </a>
      )}
    </div>
  );
}

function MessageBubble({ message, showAvatar, isLast, contact, team, onOpenArticle }) {
  const m = message;
  const author = team.find((t) => t.id === m.author_id) || team.find((t) => t.name === m.author_name);
  const automated = m.meta?.automated;
  const orderMeta = m.meta?.type === 'order' ? m.meta : null;
  const avatarName = m.author_type === 'visitor' ? contact?.name : m.author_type === 'agent' ? m.author_name : '';
  const avatarColor = m.author_type === 'visitor' ? contact?.avatar_color : (author?.color || (m.author_id === 'bot' ? '#D98E63' : '#2F6351'));
  const hasAttachments = (Array.isArray(m.meta?.attachments) && m.meta.attachments.length > 0) || Boolean(m.meta?.image);

  if (m.author_type === 'system') {
    return <div className="msg-system"><span>{m.body}</span></div>;
  }
  if (m.author_type === 'note') {
    return (
      <div className="msg msg--note">
        <div className="msg__note">
          <div className="msg__note-head">
            <Icon name="note" size={12} />
            <span>内部备注 · 仅团队可见</span>
            <span className="msg__note-who">{m.author_name || '林可'} · {formatClock(m.created_at)}</span>
          </div>
          {m.body && <p>{m.body}</p>}
          <MessageAttachments
            attachments={m.meta?.attachments}
            legacyImage={m.meta?.image}
            legacyImageAlt={m.meta?.imageAlt}
            hasBody={Boolean(m.body)}
          />
        </div>
      </div>
    );
  }

  return (
    <div className={`msg msg--${m.author_type} ${showAvatar ? 'msg--start' : ''} ${isLast ? 'msg--end' : ''}`}>
      {showAvatar ? <Avatar name={avatarName} color={avatarColor} size={32} /> : <span className="msg__avatar-space" />}
      <div className="msg__content">
        {showAvatar && (
          <div className="msg__meta">
            <strong>{m.author_name}</strong>
            {automated && <span className="msg__bot-tag">自动回复</span>}
            {m.author_type === 'visitor' && contact?.company && <span className="msg__meta-company">{contact.company}</span>}
          </div>
        )}
        {orderMeta ? (
          <OrderMessageCard meta={orderMeta} />
        ) : (
          <div className={`msg__bubble ${!m.body && hasAttachments ? 'msg__bubble--media' : ''}`}>
            {m.body && <p>{m.body}</p>}
            <MessageAttachments
              attachments={m.meta?.attachments}
              legacyImage={m.meta?.image}
              legacyImageAlt={m.meta?.imageAlt}
              hasBody={Boolean(m.body)}
            />
          </div>
        )}
        {(isLast || hasAttachments) && (
          <div className="msg__time">
            {formatClock(m.created_at)}
            {m.author_type === 'agent' && !automated && <span> · 已送达</span>}
            {automated && <span> · 由自动化发送</span>}
          </div>
        )}
      </div>
    </div>
  );
}

export default function Inbox({ boot, setBoot, currentUser, upsertConversation }) {
  const { navigate } = useRouter();
  const conversations = boot.conversations;
  const team = boot.team || [];
  const contacts = boot.contacts || [];
  const canned = boot.canned || [];
  const products = Array.isArray(boot.products) ? boot.products : [];
  const articles = boot.articles || [];
  const billingSettings = boot.settings?.billing || {};
  const paymentReady = billingSettings.enabled !== false && billingSettings.ypayConfigured === true;
  const websites = useMemo(
    () => (Array.isArray(boot.websites) ? boot.websites.filter((w) => w && w.id) : []),
    [boot.websites],
  );

  const [selectedId, setSelectedId] = useState(() => {
    const deepLink = readDeepLinkConversation();
    if (deepLink) return deepLink;
    const pending = peekPending('conversation');
    if (pending) return pending;
    if (typeof window === 'undefined' || window.innerWidth <= 860) return null;
    const first = boot.conversations.find((c) => c.status !== 'resolved') || boot.conversations[0];
    return first?.id || null;
  });
  const [filter, setFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [siteFilter, setSiteFilter] = useState('all');
  const [mode, setMode] = useState('reply');
  const [drafts, setDrafts] = useState({});
  const [sending, setSending] = useState(false);
  const [popover, setPopover] = useState(null);
  const [aiMap, setAiMap] = useState({});
  const [typing, setTyping] = useState({});
  const [noteEditing, setNoteEditing] = useState(false);
  const [noteDraft, setNoteDraft] = useState('');
  const [tagOpen, setTagOpen] = useState(false);
  const [tagValue, setTagValue] = useState('');
  const [newOpen, setNewOpen] = useState(false);
  const [orderOpen, setOrderOpen] = useState(false);
  const [newSearch, setNewSearch] = useState('');
  const [newSubject, setNewSubject] = useState('');
  const [pickedContact, setPickedContact] = useState(null);
  const [creating, setCreating] = useState(false);
  const [pendingAttachments, setPendingAttachments] = useState([]);
  const [uploadingFiles, setUploadingFiles] = useState([]);
  const [sendEmail, setSendEmail] = useState(false);
  const [aiReload, setAiReload] = useState(0);

  const feedRef = useRef(null);
  const textareaRef = useRef(null);
  const typingTimers = useRef({});
  const lastTypingPing = useRef(0);
  const toolsRef = useClickOutside(() => setPopover(null), !!popover);
  const fileInputRef = useRef(null);
  const uploadEpochRef = useRef(0);
  const uploadingRef = useRef(0);

  const selected = useMemo(() => conversations.find((c) => c.id === selectedId) || null, [conversations, selectedId]);
  const contact = selected?.contact || null;
  const ai = selectedId ? aiMap[selectedId] : null;
  const selectedMsgKey = selected ? `${selectedId}:${selected.messages.length}:${selected.messages[selected.messages.length - 1]?.id || ''}` : '';
  const convSite = useCallback((c) => {
    if (!c) return null;
    if (c.site && c.site.name) return c.site;
    const siteId = conversationSiteId(c);
    if (!siteId) return null;
    const found = websites.find((w) => w.id === siteId);
    return found && found.name ? found : null;
  }, [websites]);
  const selectedSite = convSite(selected);

  // The selected website can disappear after a delete / reset; fall back to all.
  useEffect(() => {
    if (siteFilter === 'all') return;
    if (!websites.some((w) => w.id === siteFilter)) setSiteFilter('all');
  }, [websites, siteFilter]);

  const siteScopedConversations = useMemo(() => (
    siteFilter === 'all'
      ? conversations
      : conversations.filter((c) => conversationSiteId(c) === siteFilter)
  ), [conversations, siteFilter]);

  const counts = useMemo(() => {
    const scoped = siteScopedConversations.filter((c) => c.status !== 'resolved');
    return {
      all: scoped.length,
      mine: scoped.filter((c) => c.assignee === currentUser.id).length,
      unread: scoped.filter((c) => c.unread > 0).length,
      resolved: siteScopedConversations.filter((c) => c.status === 'resolved').length,
    };
  }, [siteScopedConversations, currentUser.id]);

  const filtered = useMemo(() => {
    let list = conversations.filter((c) => (filter === 'resolved' ? c.status === 'resolved' : c.status !== 'resolved'));
    if (filter === 'mine') list = list.filter((c) => c.assignee === currentUser.id);
    if (filter === 'unread') list = list.filter((c) => c.unread > 0);
    if (siteFilter !== 'all') list = list.filter((c) => conversationSiteId(c) === siteFilter);
    const q = search.trim().toLowerCase();
    if (q) {
      list = list.filter((c) => {
        const attachmentNames = Array.isArray(c.lastMessage?.meta?.attachments)
          ? c.lastMessage.meta.attachments.map((att) => att?.name).filter(Boolean)
          : [];
        const site = convSite(c);
        return [
          c.contact?.name, c.contact?.email, c.contact?.company, c.subject, c.ai_intent,
          ...(c.tags || []), c.lastMessage?.body, ...attachmentNames, c.assigneeInfo?.name,
          site?.name, site?.key,
        ].filter(Boolean).some((value) => String(value).toLowerCase().includes(q));
      });
    }
    return list;
  }, [conversations, filter, search, currentUser.id, siteFilter, websites, convSite]);

  const relatedArticles = useMemo(() => pickArticles(articles, selected), [articles, selected]);

  // ---- deep links inside the app ------------------------------------------
  // `/?c=<id>`：挂载时打开对应会话，并把参数从地址栏去掉（保留其他查询参数）。
  useEffect(() => {
    const deepLink = readDeepLinkConversation();
    if (!deepLink) return;
    setFilter('all');
    setSearch('');
    setSiteFilter('all');
    setSelectedId(deepLink);
    clearPending('conversation');
    try {
      const url = new URL(window.location.href);
      url.searchParams.delete('c');
      window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`);
      // 同步路由里的 search（RouterProvider 仅监听 popstate）。
      window.dispatchEvent(new PopStateEvent('popstate'));
    } catch { /* ignore */ }
  }, []);

  useEffect(() => {
    clearPending('conversation');
    const onOpen = (e) => {
      setFilter('all');
      setSearch('');
      setSiteFilter('all');
      const id = e?.detail?.id || e?.detail?.conversationId || '';
      if (!id) return;
      clearPending('conversation');
      setSelectedId(id);
    };
    window.addEventListener('moss:open-conversation', onOpen);
    return () => window.removeEventListener('moss:open-conversation', onOpen);
  }, []);

  // ---- report what the agent is looking at (native push dedupe/UI state) ---
  useEffect(() => {
    const announce = () => {
      try {
        window.dispatchEvent(new CustomEvent('moss:viewing', {
          detail: {
            conversationId: selectedId || null,
            visible: document.visibilityState === 'visible',
          },
        }));
      } catch { /* ignore */ }
    };
    announce();
    document.addEventListener('visibilitychange', announce);
    return () => {
      document.removeEventListener('visibilitychange', announce);
      try {
        window.dispatchEvent(new CustomEvent('moss:viewing', { detail: { conversationId: null } }));
      } catch { /* ignore */ }
    };
  }, [selectedId]);

  // ---- visitor typing over SSE ---------------------------------------------
  useEffect(() => {
    const timerMap = typingTimers.current;
    const unsubscribe = subscribeEvents({
      typing: ({ conversationId, from, name }) => {
        if (from !== 'visitor') return;
        setTyping((prev) => ({ ...prev, [conversationId]: { from, name } }));
        clearTimeout(timerMap[conversationId]);
        timerMap[conversationId] = setTimeout(() => {
          setTyping((prev) => {
            if (!prev[conversationId]) return prev;
            const next = { ...prev };
            delete next[conversationId];
            return next;
          });
        }, 3200);
      },
    });
    return () => {
      unsubscribe();
      Object.values(timerMap).forEach(clearTimeout);
    };
  }, []);

  // ---- mark conversation as read when it is on screen ----------------------
  const markRead = useCallback(async (conv) => {
    if (!conv || conv.unread === 0) return;
    try {
      const res = await api(`/api/conversations/${conv.id}/read`, { method: 'POST' });
      upsertConversation(res.conversation);
    } catch { /* keep unread badge if it fails */ }
  }, [upsertConversation]);

  useEffect(() => {
    if (!selected || selected.unread === 0) return;
    if (document.visibilityState !== 'visible') return;
    markRead(selected);
  }, [selected, markRead]);

  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return;
      const conv = conversations.find((c) => c.id === selectedId);
      if (conv && conv.unread > 0) markRead(conv);
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [conversations, selectedId, markRead]);

  // ---- reset transient UI when switching conversations ----------------------
  useEffect(() => {
    setMode('reply');
    setPopover(null);
    setNoteEditing(false);
    setTagOpen(false);
    setTagValue('');
    lastTypingPing.current = 0;
    uploadEpochRef.current += 1;
    uploadingRef.current = 0;
    setPendingAttachments([]);
    setUploadingFiles([]);
    const conv = conversations.find((item) => item.id === selectedId) || null;
    setSendEmail(Boolean(conv) && isEmailChannel(conv.channel));
  }, [selectedId]);

  // ---- Copilot payload for the open conversation ----------------------------
  useEffect(() => {
    if (!selectedId) return undefined;
    let alive = true;
    api(`/api/conversations/${selectedId}/ai`)
      .then((data) => {
        if (alive) setAiMap((prev) => ({ ...prev, [selectedId]: data }));
      })
      .catch((err) => {
        if (alive) {
          setAiMap((prev) => ({
            ...prev,
            [selectedId]: { __error: err?.message || 'Copilot 暂时不可用，请稍后再试' },
          }));
        }
      });
    return () => { alive = false; };
  }, [selectedId, selectedMsgKey, aiReload]);

  // ---- auto-scroll + textarea auto-grow ------------------------------------
  useEffect(() => {
    const el = feedRef.current;
    if (!el) return undefined;
    const raf = requestAnimationFrame(() => {
      el.scrollTo({ top: el.scrollHeight, behavior: selected ? 'smooth' : 'auto' });
    });
    return () => cancelAnimationFrame(raf);
  }, [selectedId, selected?.messages.length, selected?.lastMessage?.id, typing[selectedId]?.from, selected]);

  const draftKey = selectedId ? `${selectedId}:${mode}` : '';
  const text = drafts[draftKey] || '';
  const aiSuggestions = Array.isArray(ai?.suggestions) ? ai.suggestions : [];
  const aiRemote = Boolean(ai && !ai.__error && ai.provider && ai.provider !== 'local' && !ai.fallback);
  const aiEngineLabel = aiRemote ? `由 ${ai.model || ai.provider} 生成` : '本地规则引擎';
  const isEmailConversation = isEmailChannel(selected?.channel);
  const canEmailContact = Boolean(contact?.email);
  const showEmailOption = mode !== 'note' && canEmailContact;
  const emailMissingHint = mode !== 'note' && isEmailConversation && !canEmailContact;
  const attachDisabled = sending || uploadingFiles.length > 0 || pendingAttachments.length >= MAX_ATTACHMENTS;
  const canSendMessage = (Boolean(text.trim()) || pendingAttachments.length > 0)
    && !sending && uploadingFiles.length === 0 && uploadingRef.current === 0;

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 144)}px`;
  }, [text, selectedId, mode]);

  const setText = (value) => {
    if (!selectedId) return;
    setDrafts((prev) => ({ ...prev, [draftKey]: value }));
    if (mode === 'reply' && value.trim()) {
      const now = Date.now();
      if (now - lastTypingPing.current > 1800) {
        lastTypingPing.current = now;
        api(`/api/conversations/${selectedId}/typing`, { method: 'POST' }).catch(() => {});
      }
    }
  };

  // ---- mutations ------------------------------------------------------------
  const patchConv = useCallback(async (patch, okMessage) => {
    if (!selectedId) return null;
    try {
      const res = await api(`/api/conversations/${selectedId}`, { method: 'PATCH', body: patch });
      upsertConversation(res.conversation);
      if (okMessage) toast(okMessage);
      return res.conversation;
    } catch (err) {
      toast(err.message || '操作失败', 'error');
      return null;
    }
  }, [selectedId, upsertConversation]);

  const saveContactNote = async () => {
    if (!contact) return;
    try {
      const res = await api(`/api/contacts/${contact.id}`, { method: 'PATCH', body: { note: noteDraft } });
      setBoot((prev) => {
        const patchContact = (c) => (c.id === res.contact.id ? { ...c, ...res.contact } : c);
        return {
          ...prev,
          contacts: prev.contacts.map(patchContact),
          conversations: prev.conversations.map((c) => (c.contact_id === res.contact.id ? { ...c, contact: patchContact(c.contact) } : c)),
        };
      });
      setNoteEditing(false);
      toast('备注已保存');
    } catch (err) {
      toast(err.message || '保存失败', 'error');
    }
  };

  const addTag = () => {
    const value = tagValue.trim().slice(0, 20);
    if (!value || !selected) return;
    if (selected.tags.includes(value)) { setTagOpen(false); setTagValue(''); return; }
    patchConv({ tags: [...selected.tags, value] });
    setTagOpen(false);
    setTagValue('');
  };

  const removeTag = (tag) => {
    if (!selected) return;
    patchConv({ tags: selected.tags.filter((t) => t !== tag) });
  };

  const insertText = (value, append = true) => {
    const current = text || '';
    const next = append ? (current.trim() ? `${current.replace(/\s+$/, '')}\n${value}` : value) : value;
    setText(next);
    setPopover(null);
    requestAnimationFrame(() => textareaRef.current?.focus());
  };

  const removePendingAttachment = (id) => {
    if (sending) return;
    setPendingAttachments((prev) => prev.filter((att) => att.id !== id));
  };

  const onPickFiles = async (event) => {
    const input = event.target;
    const files = Array.from(input.files || []);
    input.value = '';
    if (!files.length || !selectedId || sending) return;
    if (uploadingRef.current > 0) {
      toast('请等待当前附件上传完成');
      return;
    }
    const epoch = uploadEpochRef.current;
    const remaining = MAX_ATTACHMENTS - pendingAttachments.length;
    if (remaining <= 0) {
      toast(`最多添加 ${MAX_ATTACHMENTS} 个附件`, 'error');
      return;
    }
    const queue = [];
    const problems = [];
    for (const file of files) {
      if (queue.length >= remaining) {
        problems.push(`最多添加 ${MAX_ATTACHMENTS} 个附件`);
        break;
      }
      const problem = validateAttachmentFile(file);
      if (problem) {
        problems.push(problem);
        continue;
      }
      queue.push(file);
    }
    if (problems.length > 0) {
      const extra = problems.length > 1 ? `（另有 ${problems.length - 1} 个文件未添加）` : '';
      toast(`${problems[0]}${extra}`, 'error');
    }
    if (queue.length === 0) return;
    const stamp = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    const placeholders = queue.map((file, index) => ({
      key: `${stamp}-${index}`,
      name: file.name,
      size: file.size,
      kind: isImageAttachment({ name: file.name, mime: file.type }) ? 'image' : 'file',
    }));
    uploadingRef.current = placeholders.length;
    setUploadingFiles((prev) => [...prev, ...placeholders]);
    let failed = 0;
    for (let index = 0; index < queue.length; index += 1) {
      const file = queue[index];
      const placeholder = placeholders[index];
      try {
        const raw = await uploadFile(file);
        if (uploadEpochRef.current !== epoch) return;
        const attachment = normalizeAttachment(raw, file);
        setPendingAttachments((prev) => (prev.length >= MAX_ATTACHMENTS ? prev : [...prev, attachment]));
      } catch (err) {
        if (uploadEpochRef.current !== epoch) return;
        failed += 1;
        if (failed === 1) toast(`${file.name}：${err?.message || '上传失败'}`, 'error');
      } finally {
        if (uploadEpochRef.current === epoch) {
          uploadingRef.current = Math.max(0, uploadingRef.current - 1);
          setUploadingFiles((prev) => prev.filter((item) => item.key !== placeholder.key));
        }
      }
    }
    if (failed > 1 && uploadEpochRef.current === epoch) toast(`有 ${failed} 个附件上传失败`, 'error');
  };

  const send = async () => {
    const body = text.trim();
    if (!selectedId || sending) return;
    if (uploadingRef.current > 0) {
      toast('附件正在上传，请稍候');
      return;
    }
    const attachmentIds = pendingAttachments.map((att) => att.id).filter(Boolean);
    if (!body && attachmentIds.length === 0) return;
    const targetId = selectedId;
    const key = draftKey;
    const internal = mode === 'note';
    const shouldSendEmail = !internal && sendEmail && canEmailContact;
    const epoch = uploadEpochRef.current;
    setSending(true);
    try {
      const payload = { body, internal };
      if (attachmentIds.length > 0) payload.attachments = attachmentIds;
      if (!internal) payload.sendEmail = shouldSendEmail;
      const res = await api(`/api/conversations/${targetId}/messages`, { method: 'POST', body: payload });
      upsertConversation(res.conversation);
      setDrafts((prev) => ({ ...prev, [key]: '' }));
      if (uploadEpochRef.current === epoch) setPendingAttachments([]);
      if (internal) {
        toast('内部备注已添加', 'note');
      } else {
        const emailState = res?.message?.meta?.email;
        const emailFailed = emailState === 'failed'
          || emailState?.status === 'failed'
          || emailState?.sent === false
          || Boolean(emailState?.error);
        if (shouldSendEmail) {
          toast(emailFailed ? '已发送，但邮件发送失败' : '已发送邮件', emailFailed ? 'error' : 'success');
        } else {
          toast('已发送');
        }
      }
    } catch (err) {
      toast(err.message || '发送失败', 'error');
    } finally {
      setSending(false);
    }
  };

  const openArticle = (article) => {
    setPending('article', article.id);
    window.dispatchEvent(new CustomEvent('moss:open-article', { detail: { id: article.id } }));
    navigate('/kb');
  };

  // ---- product orders ---------------------------------------------------------
  const openOrderModal = () => {
    if (!selectedId || sending) return;
    if (mode === 'note') setMode('reply');
    setPopover(null);
    setOrderOpen(true);
  };

  // `/api/products?conversationId=` returns only the products of the conversation's
  // website. Merge that site's slice back into the full catalog so other pages
  // (e.g. 设置 → 商品与价格) keep every website's products.
  const handleOrderProducts = useCallback((next, siteId = null) => {
    if (!Array.isArray(next)) return;
    setBoot((prev) => {
      if (!prev) return prev;
      if (!siteId) return { ...prev, products: next };
      const incomingIds = new Set(next.map((p) => p?.id).filter(Boolean));
      const kept = (Array.isArray(prev.products) ? prev.products : []).filter(
        (p) => p && p.siteId !== siteId && !incomingIds.has(p.id),
      );
      return { ...prev, products: [...kept, ...next] };
    });
  }, [setBoot]);

  const handleOrderSent = (res) => {
    if (res?.conversation) upsertConversation(res.conversation);
    setOrderOpen(false);
    toast(res?.orderNo ? `商品订单 ${res.orderNo} 已发送给客户` : '商品订单已发送给客户');
  };

  const goSettingsTab = (tab) => {
    setOrderOpen(false);
    navigate(`/settings?tab=${tab}`);
  };

  // ---- new conversation ------------------------------------------------------
  const openNewModal = () => {
    setNewOpen(true);
    setNewSearch('');
    setNewSubject('');
    setPickedContact(null);
  };

  const createConversation = async () => {
    if (!pickedContact || creating) return;
    setCreating(true);
    try {
      const res = await api('/api/conversations', { method: 'POST', body: { contactId: pickedContact.id, subject: newSubject } });
      upsertConversation(res.conversation);
      setFilter('all');
      setSearch('');
      setSiteFilter('all');
      setSelectedId(res.conversation.id);
      setNewOpen(false);
      toast(`已与 ${pickedContact.name} 开始新对话`);
    } catch (err) {
      toast(err.message || '创建失败', 'error');
    } finally {
      setCreating(false);
    }
  };

  const newContactResults = useMemo(() => {
    const q = newSearch.trim().toLowerCase();
    if (!q) return contacts;
    return contacts.filter((c) => [c.name, c.email, c.company, c.location].filter(Boolean).some((v) => String(v).toLowerCase().includes(q)));
  }, [contacts, newSearch]);

  // ---- render ---------------------------------------------------------------
  const selectedTyping = selectedId ? typing[selectedId] : null;
  const lastIndex = selected?.messages.length - 1;
  let prevDayKey = null;

  return (
    <div className={`inbox ${selected ? 'has-selection' : ''}`}>
      {/* ============ conversation list ============ */}
      <section className="inbox__list" aria-label="对话列表">
        <div className="inbox__list-head">
          <div className="inbox__eyebrow-row">
            <span className="eyebrow">共享收件箱 · Shared Inbox</span>
            <span className={`inbox__live ${counts.unread > 0 ? 'has-unread' : ''}`}>
              <i />{counts.unread > 0 ? `${counts.unread} 条未读` : '全部已读'}
            </span>
          </div>
          <div className="inbox__title-row">
            <h1>收件箱<em>Inbox</em></h1>
            <button type="button" className="inbox__new" onClick={openNewModal} aria-label="发起新对话" title="发起新对话">
              <Icon name="plus" size={18} strokeWidth={2} />
            </button>
          </div>
          <div className="inbox__tabs" role="tablist" aria-label="对话视图">
            {FILTERS.map((item) => (
              <button
                key={item.key}
                type="button"
                role="tab"
                aria-selected={filter === item.key}
                className={`inbox-tab ${filter === item.key ? 'is-active' : ''}`}
                onClick={() => setFilter(item.key)}
              >
                {item.label}
                <span className="inbox-tab__count">{counts[item.key]}</span>
              </button>
            ))}
          </div>
          <div className="search-box inbox__search">
            <Icon name="search" size={15} />
            <input
              className="input"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="搜索联系人、主题或消息…"
              aria-label="搜索对话"
            />
            {search && (
              <button type="button" className="icon-btn icon-btn--sm search-box__clear" onClick={() => setSearch('')} aria-label="清空搜索">
                <Icon name="x" size={13} />
              </button>
            )}
          </div>
          {websites.length > 1 && (
            <div className="inbox__site-filter-row">
              <label className="inbox__site-filter-label" htmlFor="inbox-site-filter">
                <Icon name="globe" size={12} />
                <span>来源网站</span>
              </label>
              <select
                id="inbox-site-filter"
                className="select select--sm inbox__site-filter"
                value={siteFilter}
                onChange={(e) => setSiteFilter(e.target.value)}
                aria-label="按网站筛选"
                title="按来源网站筛选对话"
              >
                <option value="all">全部网站</option>
                {websites.map((w) => (
                  <option key={w.id} value={w.id}>{w.name || w.key || w.id}</option>
                ))}
              </select>
            </div>
          )}
        </div>

        <div className="inbox__items">
          {filtered.length === 0 ? (
            <EmptyState
              icon="search"
              title={
                search
                  ? '没有找到相关对话'
                  : siteFilter !== 'all' && filter === 'all'
                    ? '这个网站还没有对话'
                    : filter === 'resolved' ? '还没有已解决的对话' : filter === 'mine' ? '还没有分配给你的对话' : filter === 'unread' ? '太棒了，没有未读消息' : '收件箱空空的'
              }
              description={
                search
                  ? '换一个关键词，或切换到其他视图看看。'
                  : siteFilter !== 'all'
                    ? '换一个网站筛选，或查看全部网站的对话。'
                    : '新的对话会实时出现在这里。'
              }
              action={
                search
                  ? <button type="button" className="btn btn--outline btn--sm" onClick={() => setSearch('')}>清空搜索</button>
                  : siteFilter !== 'all'
                    ? <button type="button" className="btn btn--outline btn--sm" onClick={() => setSiteFilter('all')}>查看全部网站</button>
                    : null
              }
            />
          ) : filtered.map((c) => {
            const isUnread = c.unread > 0;
            const site = convSite(c);
            return (
              <button
                key={c.id}
                type="button"
                className={`conv-item ${c.id === selectedId ? 'is-selected' : ''} ${isUnread ? 'is-unread' : ''}`}
                onClick={() => setSelectedId(c.id)}
                aria-pressed={c.id === selectedId}
              >
                <div className="conv-item__row">
                  <Avatar name={c.contact?.name || '访客'} color={c.contact?.avatar_color || '#8A7E6A'} size={40} />
                  <div className="conv-item__body">
                    <div className="conv-item__top">
                      <span className="conv-item__name">{c.contact?.name || '访客'}</span>
                      {(c.priority === 'urgent' || c.priority === 'high') && (
                        <span className={`priority-flag priority-flag--${c.priority}`}>{c.priority === 'urgent' ? '紧急' : '高优'}</span>
                      )}
                      <time className="conv-item__time" dateTime={c.last_message_at}>{listTime(c.last_message_at)}</time>
                    </div>
                    <div className="conv-item__subject">{c.subject || '新的对话'}</div>
                    <div className="conv-item__preview">{previewText(c, currentUser.id)}</div>
                    <div className="conv-item__meta">
                      <StatusBadge status={c.status} />
                      <span className="conv-item__channel"><ChannelIcon channel={channelIconKey(c.channel)} size={12} />{c.channel}</span>
                      {site && (
                        <span className="conv-item__site" title={`来源网站：${site.name}`}>
                          <Icon name="globe" size={10} />
                          <span className="conv-item__site-name">{site.name}</span>
                        </span>
                      )}
                      {c.assigneeInfo ? (
                        <span className="conv-item__assignee" title={`负责客服：${c.assigneeInfo.name}`}>
                          <Avatar name={c.assigneeInfo.name} color={c.assigneeInfo.color} size={18} />
                          {c.assigneeInfo.name}
                        </span>
                      ) : (
                        <span className="conv-item__assignee conv-item__assignee--none">未分配</span>
                      )}
                      {isUnread && <span className="conv-item__unread">{c.unread}</span>}
                    </div>
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* ============ thread ============ */}
      <section className="inbox__thread" aria-label="对话内容">
        {!selected ? (
          <div className="thread__empty">
            <div className="thread__empty-art" aria-hidden="true">
              <span className="thread__empty-ring" />
              <Icon name="message" size={34} strokeWidth={1.3} />
              <span className="thread__empty-dot" />
            </div>
            <h2>选一段对话，<em>认真听。</em></h2>
            <p>左侧每一段对话，都是一位客人正在等你想办法。<br />从收件箱开始，让他们被好好接住。</p>
            <div className="thread__empty-hints">
              <span><Icon name="bolt" size={13} /> 实时消息</span>
              <span><Icon name="sparkles" size={13} /> Copilot 摘要</span>
              <span><Icon name="book" size={13} /> 知识库联动</span>
            </div>
          </div>
        ) : (
          <>
            <header className="thread__head">
              <button type="button" className="icon-btn thread__back" onClick={() => setSelectedId(null)} aria-label="返回对话列表">
                <Icon name="chevronLeft" size={19} />
              </button>
              <Avatar name={contact?.name || '访客'} color={contact?.avatar_color || '#8A7E6A'} size={38} online={selected.channel === '网站聊天'} />
              <div className="thread__head-info">
                <div className="thread__name-row">
                  <h2>{contact?.name || '访客'}</h2>
                  {contact?.company && <span className="thread__company">{contact.company}</span>}
                </div>
                <div className="thread__subject">
                  <span className="thread__subject-text">{selected.subject}</span>
                  <span className="thread__dot">·</span>
                  <ChannelIcon channel={channelIconKey(selected.channel)} size={12} />
                  <span>{selected.channel}</span>
                  {selectedSite && (
                    <>
                      <span className="thread__dot">·</span>
                      <span className="thread__site" title={`来源网站：${selectedSite.name}`}>
                        <Icon name="globe" size={11} />
                        <span className="thread__site-name">{selectedSite.name}</span>
                      </span>
                    </>
                  )}
                </div>
              </div>
              <div className="thread__actions">
                <button
                  type="button"
                  className={`icon-btn thread__star ${selected.starred ? 'is-active' : ''}`}
                  onClick={() => patchConv({ starred: !selected.starred }, selected.starred ? '已取消星标' : '已加星标')}
                  aria-label={selected.starred ? '取消星标' : '加星标'}
                  title={selected.starred ? '取消星标' : '加星标'}
                >
                  <Icon name="star" size={17} filled={!!selected.starred} />
                </button>
                <select
                  className="select select--sm thread__select thread__assign"
                  value={selected.assignee || ''}
                  onChange={(e) => patchConv({ assignee: e.target.value || null }, '负责人已更新')}
                  aria-label="分配客服"
                  title="分配客服"
                >
                  <option value="">未分配</option>
                  {team.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                </select>
                <select
                  className={`select select--sm thread__select thread__status-select thread__status-select--${selected.status}`}
                  value={selected.status}
                  onChange={(e) => patchConv({ status: e.target.value }, e.target.value === 'resolved' ? '对话已标记为已解决' : '对话状态已更新')}
                  aria-label="对话状态"
                  title="对话状态"
                >
                  <option value="open">待回复</option>
                  <option value="pending">等待客户</option>
                  <option value="resolved">已解决</option>
                </select>
              </div>
            </header>

            <div className="thread__body" ref={feedRef}>
              <div className="thread__inner">
                {selected.messages.map((m, index) => {
                  const prev = selected.messages[index - 1];
                  const next = selected.messages[index + 1];
                  const dayKey = new Date(m.created_at).toDateString();
                  const showDay = dayKey !== prevDayKey;
                  prevDayKey = dayKey;
                  const gap = prev ? new Date(m.created_at) - new Date(prev.created_at) : Infinity;
                  const startGroup = !prev || showDay || prev.author_type !== m.author_type || prev.author_name !== m.author_name || gap > 5 * 60 * 1000 || m.author_type === 'note' || m.author_type === 'system';
                  const nextDayKey = next ? new Date(next.created_at).toDateString() : null;
                  const endGroup = !next || nextDayKey !== dayKey || next.author_type !== m.author_type || next.author_name !== m.author_name || (new Date(next.created_at) - new Date(m.created_at)) > 5 * 60 * 1000 || next.author_type === 'note' || next.author_type === 'system';
                  return (
                    <div key={m.id}>
                      {showDay && <div className="day-sep"><span>{dayDivider(m.created_at)}</span></div>}
                      <MessageBubble
                        message={m}
                        showAvatar={startGroup && m.author_type !== 'note' && m.author_type !== 'system'}
                        isLast={endGroup && index !== lastIndex}
                        contact={contact}
                        team={team}
                        onOpenArticle={openArticle}
                      />
                    </div>
                  );
                })}
                {selected.messages.length > 0 && selected.messages[selected.messages.length - 1].author_type === 'note' && (
                  <div className="msg__time msg__time--center">{formatClock(selected.messages[selected.messages.length - 1].created_at)}</div>
                )}
                {selectedTyping?.from === 'visitor' && (
                  <div className="msg msg--visitor msg--typing">
                    <Avatar name={contact?.name || '访客'} color={contact?.avatar_color || '#8A7E6A'} size={32} />
                    <div className="msg__content">
                      <div className="msg__meta"><strong>{selectedTyping.name || contact?.name} 正在输入</strong></div>
                      <div className="msg__bubble msg__typing-bubble"><span /><span /><span /></div>
                    </div>
                  </div>
                )}
              </div>
            </div>

            <div className="composer">
              <div className="composer__inner">
                <div className={`composer__box ${mode === 'note' ? 'is-note' : ''}`}>
                  <div className="composer__toolbar">
                    <div className="composer__modes" role="tablist" aria-label="消息类型">
                      <button
                        type="button"
                        role="tab"
                        aria-selected={mode === 'reply'}
                        className={mode === 'reply' ? 'is-active' : ''}
                        onClick={() => { setMode('reply'); setPopover(null); }}
                      >
                        <Icon name="reply" size={12} /> 回复
                      </button>
                      <button
                        type="button"
                        role="tab"
                        aria-selected={mode === 'note'}
                        className={mode === 'note' ? 'is-active is-note' : ''}
                        onClick={() => { setMode('note'); setPopover(null); }}
                      >
                        <Icon name="note" size={12} /> 内部备注
                      </button>
                    </div>
                    <div className="composer__tools" ref={toolsRef}>
                      <input
                        ref={fileInputRef}
                        type="file"
                        className="composer__file-input"
                        multiple
                        accept="image/*,.pdf,.txt,.csv,.zip"
                        onChange={onPickFiles}
                        disabled={sending || uploadingFiles.length > 0}
                        tabIndex={-1}
                        aria-hidden="true"
                      />
                      <button
                        type="button"
                        className={`tool-btn composer__attach ${uploadingFiles.length > 0 ? 'is-uploading' : ''}`}
                        onClick={() => fileInputRef.current?.click()}
                        disabled={attachDisabled}
                        aria-label={uploadingFiles.length > 0 ? '附件上传中' : '添加附件'}
                        aria-busy={uploadingFiles.length > 0}
                        title={
                          sending
                            ? '发送中，暂不能添加附件'
                            : uploadingFiles.length > 0
                              ? '附件上传中…'
                              : pendingAttachments.length >= MAX_ATTACHMENTS
                                ? `最多添加 ${MAX_ATTACHMENTS} 个附件`
                                : '添加附件（图片、PDF、TXT、CSV、ZIP，单个 ≤ 8MB）'
                        }
                      >
                        <Icon name="paperclip" size={13} />
                        <span>{uploadingFiles.length > 0 ? '上传中…' : '附件'}</span>
                      </button>
                      <button
                        type="button"
                        className={`tool-btn ${popover === 'canned' ? 'is-open' : ''}`}
                        onClick={() => setPopover(popover === 'canned' ? null : 'canned')}
                        aria-expanded={popover === 'canned'}
                      >
                        <Icon name="bolt" size={13} /> 快捷回复
                      </button>
                      <button
                        type="button"
                        className="tool-btn composer__order"
                        onClick={openOrderModal}
                        disabled={!selectedId || sending}
                        title="选择商品并发送订单给客户，客户可直接通过 Ypay 支付"
                      >
                        <Icon name="cart" size={13} /> 商品订单
                      </button>
                      <button
                        type="button"
                        className={`tool-btn ${popover === 'ai' ? 'is-open' : ''}`}
                        onClick={() => setPopover(popover === 'ai' ? null : 'ai')}
                        aria-expanded={popover === 'ai'}
                      >
                        <Icon name="sparkles" size={13} /> AI 建议
                      </button>
                      {popover === 'canned' && (
                        <div className="tool-popover" role="menu" aria-label="快捷回复">
                          <div className="tool-popover__head">
                            <span className="eyebrow">快捷回复</span>
                            <span className="tool-popover__hint">点击填入回复框</span>
                          </div>
                          <div className="tool-popover__list">
                            {canned.length === 0 && <div className="tool-popover__empty">还没有快捷回复，可在设置中添加。</div>}
                            {canned.map((item) => (
                              <button key={item.id} type="button" className="pop-item" onClick={() => insertText(item.body)}>
                                <div className="pop-item__top">
                                  <strong>{item.title}</strong>
                                  <span className="pop-item__shortcut">/{item.shortcut}</span>
                                </div>
                                <p>{item.body}</p>
                              </button>
                            ))}
                          </div>
                        </div>
                      )}
                      {popover === 'ai' && (
                        <div className="tool-popover" role="menu" aria-label="Copilot 建议回复">
                          <div className="tool-popover__head">
                            <span className="eyebrow">Copilot 建议回复</span>
                            <span className="tool-popover__hint">点击填入回复框</span>
                          </div>
                          <div className="tool-popover__list">
                            {!ai && <div className="tool-popover__empty">Copilot 正在阅读对话…</div>}
                            {ai && ai.__error && <div className="tool-popover__empty">Copilot 暂时不可用，请稍后再试。</div>}
                            {ai && !ai.__error && aiSuggestions.length === 0 && <div className="tool-popover__empty">这条对话还没有可用的建议。</div>}
                            {ai && !ai.__error && aiSuggestions.map((s, i) => (
                              <button key={i} type="button" className="pop-item pop-item--ai" onClick={() => insertText(s)}>
                                <span className="pop-item__spark"><Icon name="sparkles" size={12} /></span>
                                <p>{s}</p>
                              </button>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                  <textarea
                    ref={textareaRef}
                    className="composer__input"
                    value={text}
                    onChange={(e) => setText(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                        e.preventDefault();
                        send();
                      }
                    }}
                    placeholder={mode === 'note' ? '写一条只有团队能看到的备注…' : `回复 ${contact?.name || '访客'}…`}
                    rows={1}
                    aria-label={mode === 'note' ? '内部备注' : '回复内容'}
                  />
                  {(pendingAttachments.length > 0 || uploadingFiles.length > 0) && (
                    <div className="composer__attachments" aria-label="待发送附件">
                      {pendingAttachments.map((att) => (
                        <div key={att.id} className="composer__att-chip" title={att.name}>
                          {isImageAttachment(att) && att.url ? (
                            <img className="composer__att-thumb" src={att.url} alt={att.name || '图片附件'} loading="lazy" />
                          ) : (
                            <span className="composer__att-icon"><Icon name="note" size={14} /></span>
                          )}
                          <span className="composer__att-body">
                            <span className="composer__att-name">{att.name || '附件'}</span>
                            {att.size > 0 && <span className="composer__att-size">{formatFileSize(att.size)}</span>}
                          </span>
                          <button
                            type="button"
                            className="composer__att-remove"
                            onClick={() => removePendingAttachment(att.id)}
                            disabled={sending}
                            aria-label={`移除附件 ${att.name || ''}`}
                            title="移除附件"
                          >
                            <Icon name="x" size={11} />
                          </button>
                        </div>
                      ))}
                      {uploadingFiles.map((file) => (
                        <div key={file.key} className="composer__att-chip composer__att-chip--uploading" title={`${file.name} 上传中`}>
                          <span className="composer__att-spinner" aria-hidden="true" />
                          <span className="composer__att-body">
                            <span className="composer__att-name">{file.name}</span>
                            <span className="composer__att-size">上传中…</span>
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                  <div className="composer__foot">
                    <div className="composer__foot-left">
                      <span className="composer__hint">
                        {mode === 'note' ? '仅团队可见 · 不会发送给访客' : 'Enter 发送 · Shift + Enter 换行'}
                      </span>
                      {showEmailOption && (
                        <label
                          className={`composer__email ${sending ? 'is-disabled' : ''}`}
                          title={`同时通过邮件发送至 ${contact.email}`}
                        >
                          <input
                            type="checkbox"
                            checked={sendEmail}
                            onChange={(e) => setSendEmail(e.target.checked)}
                            disabled={sending}
                          />
                          <span>同时发送邮件</span>
                          <span className="composer__email-to">{contact.email}</span>
                        </label>
                      )}
                      {emailMissingHint && (
                        <span className="composer__email-hint" title="该联系人暂无邮箱，无法通过邮件发送">
                          联系人暂无邮箱，无法发送邮件
                        </span>
                      )}
                    </div>
                    <div className="composer__send-wrap">
                      <button
                        type="button"
                        className={`btn btn--sm composer__send ${mode === 'note' ? 'btn--primary' : 'btn--accent'}`}
                        onClick={send}
                        disabled={!canSendMessage}
                        title={uploadingFiles.length > 0 ? '附件上传中，请稍候' : undefined}
                      >
                        <Icon name="send" size={13} />
                        {sending ? '发送中…' : mode === 'note' ? '添加备注' : '发送'}
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </>
        )}
      </section>

      {/* ============ context panel ============ */}
      {selected && (
        <aside className="inbox__context" aria-label="联系人信息与 Copilot">
          <div className="ctx-profile">
            <div className="ctx-profile__head">
              <span className="eyebrow">Contact · 联系人</span>
              <button type="button" className="ctx-link" onClick={() => navigate('/contacts')}>
                资料 <Icon name="arrowUpRight" size={12} />
              </button>
            </div>
            <div className="ctx-profile__identity">
              <Avatar name={contact?.name || '访客'} color={contact?.avatar_color || '#8A7E6A'} size={48} />
              <div>
                <h3>{contact?.name || '访客'}</h3>
                <p>{[contact?.company, contact?.location].filter(Boolean).join(' · ') || '个人客户'}</p>
              </div>
            </div>
            <div className="ctx-tags">
              {(selected.tags || []).map((tag) => (
                <span key={tag} className="ctx-tag">
                  {tag}
                  <button type="button" onClick={() => removeTag(tag)} aria-label={`移除标签 ${tag}`}><Icon name="x" size={10} /></button>
                </span>
              ))}
              {tagOpen ? (
                <input
                  className="ctx-tag-input"
                  value={tagValue}
                  onChange={(e) => setTagValue(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); addTag(); }
                    if (e.key === 'Escape') { setTagOpen(false); setTagValue(''); }
                  }}
                  onBlur={addTag}
                  placeholder="新标签"
                  maxLength={20}
                  autoFocus
                  aria-label="添加标签"
                />
              ) : (
                <button type="button" className="ctx-tag-add" onClick={() => setTagOpen(true)}>
                  <Icon name="plus" size={11} /> 标签
                </button>
              )}
            </div>
            <div className="ctx-mini-grid">
              <div>
                <span>邮箱</span>
                <strong>{contact?.email || '—'}</strong>
              </div>
              <div>
                <span>电话</span>
                <strong>{contact?.phone || '—'}</strong>
              </div>
              <div>
                <span>来源页面</span>
                <strong className="mono">{selected.source_page || '/'}</strong>
              </div>
              <div>
                <span>加入时间</span>
                <strong>{contact?.created_at ? formatFullDate(contact.created_at) : '—'}</strong>
              </div>
            </div>
          </div>

          <div className="ctx-section">
            <div className="section-label">
              <span className="eyebrow">Copilot 摘要</span>
              <span className="copilot-badge"><Icon name="sparkles" size={11} /> {aiRemote ? 'AI 生成' : '本地生成'}</span>
            </div>
            <div className="ai-card">
              <div className="ai-card__top">
                <span className="ai-card__mark"><Icon name="sparkles" size={13} /></span>
                <span className="ai-card__label">对话焦点</span>
              </div>
              {ai && ai.__error ? (
                <div className="ai-card__error">
                  <p>Copilot 暂时不可用：{ai.__error}</p>
                  <button
                    type="button"
                    className="btn btn--ghost btn--sm"
                    onClick={() => {
                      setAiMap((prev) => {
                        const next = { ...prev };
                        delete next[selectedId];
                        return next;
                      });
                      setAiReload((n) => n + 1);
                    }}
                  >
                    <Icon name="refresh" size={12} /> 重试
                  </button>
                </div>
              ) : ai ? (
                <>
                  <p className="ai-card__summary">{ai.summary || '暂无摘要'}</p>
                  <div className="ai-chips">
                    <span className="ai-chip"><Icon name="tag" size={11} />{ai.intent || '对话'}</span>
                    <span className={`ai-chip ai-chip--sentiment-${ai.sentiment || 'neutral'}`}>{SENTIMENT_LABEL[ai.sentiment] || '情绪平稳'}</span>
                  </div>
                  <div className="ai-suggest">
                    <div className="ai-suggest__head">
                      <span>建议回复</span>
                      <span className="ai-suggest__hint">点击填入</span>
                    </div>
                    {aiSuggestions.length === 0 && <div className="ai-card__empty">这条对话还没有可用的建议回复。</div>}
                    {aiSuggestions.slice(0, 2).map((s, i) => (
                      <button
                        key={i}
                        type="button"
                        className="ai-suggest__item"
                        onClick={() => {
                          setMode('reply');
                          setDrafts((prev) => ({ ...prev, [`${selectedId}:reply`]: s }));
                          requestAnimationFrame(() => textareaRef.current?.focus());
                        }}
                      >
                        <span className="ai-suggest__num">{String(i + 1).padStart(2, '0')}</span>
                        <span>{s}</span>
                      </button>
                    ))}
                  </div>
                  <div className="ai-card__meta">
                    {Number.isFinite(Number(ai.messageCount)) ? Number(ai.messageCount) : (selected?.messages?.length || 0)} 条消息 · {aiEngineLabel}
                  </div>
                  {(ai.fallback || ai.error) && (
                    <div className="ai-card__fallback">
                      {ai.localOnly && !ai.__error
                        ? `本地规则生成${ai.error ? ` · ${ai.error}` : ''}`
                        : (ai.error
                          ? (typeof ai.error === 'string'
                            ? `AI 生成失败，已回退本地规则：${ai.error}`
                            : (ai.error?.message || 'AI 生成失败，已回退本地规则'))
                          : '已回退本地规则')}
                    </div>
                  )}
                </>
              ) : (
                <div className="ai-card__skeleton">
                  <span /><span /><span /><span className="short" />
                </div>
              )}
            </div>
          </div>

          <div className="ctx-section">
            <div className="section-label">
              <span className="eyebrow">客户备注</span>
              {!noteEditing && (
                <button type="button" className="ctx-link" onClick={() => { setNoteDraft(contact?.note || ''); setNoteEditing(true); }}>
                  <Icon name="edit" size={11} /> 编辑
                </button>
              )}
            </div>
            {noteEditing ? (
              <div className="ctx-note-edit">
                <textarea
                  className="textarea"
                  value={noteDraft}
                  onChange={(e) => setNoteDraft(e.target.value)}
                  rows={4}
                  placeholder="记录这位客人的偏好、忌口或重要约定…"
                  aria-label="编辑客户备注"
                />
                <div className="ctx-note-edit__actions">
                  <button type="button" className="btn btn--ghost btn--sm" onClick={() => setNoteEditing(false)}>取消</button>
                  <button type="button" className="btn btn--primary btn--sm" onClick={saveContactNote}>保存备注</button>
                </div>
              </div>
            ) : (
              <p className={`ctx-note ${contact?.note ? '' : 'is-empty'}`}>{contact?.note || '还没有备注。记下一些关于 TA 的小事，下次对话会更贴心。'}</p>
            )}
          </div>

          <div className="ctx-section">
            <div className="section-label">
              <span className="eyebrow">对话设置</span>
            </div>
            <div className="ctx-settings">
              <div className="ctx-setting-row">
                <span>优先级</span>
                <select
                  className="select select--sm ctx-select"
                  value={selected.priority}
                  onChange={(e) => patchConv({ priority: e.target.value }, '优先级已更新')}
                  aria-label="对话优先级"
                >
                  {Object.entries(PRIORITY_LABEL).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                </select>
              </div>
              <div className="ctx-setting-row">
                <span>对话创建</span>
                <strong>{formatShortDate(selected.created_at)} {formatClock(selected.created_at)}</strong>
              </div>
              <div className="ctx-setting-row">
                <span>消息数量</span>
                <strong>{selected.messageCount} 条</strong>
              </div>
              <div className="ctx-setting-row">
                <span>客户价值</span>
                <strong>¥{contact?.lifetime_value || 0} · {contact?.orders || 0} 单</strong>
              </div>
            </div>
          </div>

          <div className="ctx-section">
            <div className="section-label">
              <span className="eyebrow">相关资料</span>
              <button type="button" className="ctx-link" onClick={() => navigate('/kb')}>
                知识库 <Icon name="arrowUpRight" size={12} />
              </button>
            </div>
            <div className="ctx-articles">
              {relatedArticles.map((article, i) => (
                <button key={article.id} type="button" className="ctx-article" onClick={() => openArticle(article)}>
                  <span className="ctx-article__num">{String(i + 1).padStart(2, '0')}</span>
                  <span className="ctx-article__body">
                    <strong>{article.title}</strong>
                    <span>{article.category} · {article.views} 次阅读</span>
                  </span>
                  <Icon name="chevronRight" size={13} />
                </button>
              ))}
            </div>
          </div>
        </aside>
      )}

      {/* ============ new conversation modal ============ */}
      <Modal
        open={newOpen}
        onClose={() => setNewOpen(false)}
        eyebrow="NEW CONVERSATION"
        title="发起一段新对话"
        width={540}
        footer={(
          <>
            <button type="button" className="btn btn--ghost" onClick={() => setNewOpen(false)}>取消</button>
            <button type="button" className="btn btn--primary" disabled={!pickedContact || creating} onClick={createConversation}>
              <Icon name="message" size={14} />
              {creating ? '正在创建…' : pickedContact ? `与 ${pickedContact.name} 开始对话` : '选择一位联系人'}
            </button>
          </>
        )}
      >
        <div className="new-conv">
          <div className="field">
            <label className="field__label" htmlFor="new-subject">对话主题 <span>可选</span></label>
            <input
              id="new-subject"
              className="input"
              value={newSubject}
              onChange={(e) => setNewSubject(e.target.value)}
              placeholder="例如：想咨询手冲套装"
              maxLength={60}
            />
          </div>
          <div className="search-box">
            <Icon name="search" size={15} />
            <input
              className="input"
              value={newSearch}
              onChange={(e) => setNewSearch(e.target.value)}
              placeholder="搜索联系人姓名、公司或邮箱…"
              aria-label="搜索联系人"
            />
          </div>
          <div className="new-conv__list">
            {newContactResults.length === 0 && <div className="new-conv__empty">没有找到匹配的联系人。</div>}
            {newContactResults.map((c) => (
              <button
                key={c.id}
                type="button"
                className={`new-conv__item ${pickedContact?.id === c.id ? 'is-picked' : ''}`}
                onClick={() => setPickedContact(c)}
              >
                <Avatar name={c.name} color={c.avatar_color} size={36} />
                <span className="new-conv__item-body">
                  <strong>{c.name}</strong>
                  <span>{[c.company, c.email, c.location].filter(Boolean).join(' · ') || '暂无联系方式'}</span>
                </span>
                <span className="new-conv__check">{pickedContact?.id === c.id ? <Icon name="check" size={13} /> : null}</span>
              </button>
            ))}
          </div>
        </div>
      </Modal>

      {/* ============ product order modal ============ */}
      <ProductOrderModal
        open={orderOpen}
        onClose={() => setOrderOpen(false)}
        conversation={selected}
        products={products}
        websites={websites}
        paymentReady={paymentReady}
        onGoSettings={() => goSettingsTab('billing')}
        onGoProducts={() => goSettingsTab('products')}
        onProducts={handleOrderProducts}
        onSent={handleOrderSent}
      />
    </div>
  );
}
