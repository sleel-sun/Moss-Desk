import { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '../lib/api.js';
import { toast, confirmDialog } from '../lib/toast.js';
import { formatNumber } from '../lib/format.js';
import { useRouter } from '../lib/router.jsx';
import Icon from '../components/Icon.jsx';
import { Avatar, Modal, Toggle } from '../components/ui.jsx';
import MobilePushSettings from '../components/MobilePushSettings.jsx';
import ProductManager from '../components/ProductManager.jsx';
import '../styles/settings-integrations.css';
import '../styles/settings-websites.css';
import '../styles/settings-ypay.css';

const TABS = [
  { key: 'general', label: '常规设置', hint: '工作区与通知', icon: 'building' },
  { key: 'widget', label: '聊天组件', hint: '外观与文案', icon: 'message' },
  { key: 'websites', label: '网站', hint: '多网站与嵌入', icon: 'globe' },
  { key: 'ai', label: 'AI 助手', hint: '模型与自动回复', icon: 'sparkles' },
  { key: 'email', label: '邮件', hint: 'SMTP 与入站', icon: 'mail' },
  { key: 'billing', label: '支付', hint: 'Ypay 收款', icon: 'cart' },
  { key: 'products', label: '商品与价格', hint: '聊天发单商品', icon: 'tag' },
  { key: 'team', label: '团队成员', hint: '角色与在线状态', icon: 'users' },
  { key: 'canned', label: '快捷回复', hint: '常用话术库', icon: 'bolt' },
];

const ROLES = ['管理员', '客服主管', '售前顾问', '售后专员', '内容运营', '客服'];
const TIMEZONES = [
  { value: 'Asia/Shanghai', label: '北京时间 (UTC+8)' },
  { value: 'Asia/Tokyo', label: '东京 (UTC+9)' },
  { value: 'Asia/Singapore', label: '新加坡 (UTC+8)' },
  { value: 'Europe/London', label: '伦敦 (UTC+0)' },
  { value: 'America/Los_Angeles', label: '洛杉矶 (UTC-8)' },
];
const LANGUAGES = ['简体中文', '繁體中文', 'English', '日本語'];
const CANNED_CATEGORIES = ['通用', '订单', '产品', '售后', '欢迎'];
const COLOR_FALLBACK = { color: '#1F4D3E', accent: '#E86745' };
const SITE_KEY_RE = /^[a-z0-9][a-z0-9-]{1,31}$/;
const SITE_HEX_RE = /^#[0-9a-fA-F]{6}$/;
const EMPTY_SITE_FORM = {
  name: '',
  key: '',
  domain: '',
  description: '',
  brandName: '',
  color: '',
  accent: '',
  greeting: '',
  introTitle: '',
  introText: '',
};

const AI_PROVIDERS = [
  { value: 'local', label: '本地规则引擎（无需 API Key）', hint: '关键词 + 知识库匹配，不调用任何外部模型，适合先跑通流程。' },
  { value: 'openai', label: 'OpenAI 兼容接口', hint: '支持 OpenAI 及兼容 /chat/completions 的服务（如 DeepSeek、通义等）。' },
  { value: 'anthropic', label: 'Anthropic Claude', hint: '通过 Messages API 调用 Claude 模型。' },
];

const OUTBOX_STATUS = {
  queued: { label: '排队中', cls: 'queued' },
  sent: { label: '已发送', cls: 'sent' },
  failed: { label: '发送失败', cls: 'failed' },
  error: { label: '错误', cls: 'failed' },
};

const DEFAULT_NOTIF = { desktop: true, emailDigest: false };
const EMPTY_OBJ = {};
const EMPTY_TEAM = [];
const EMPTY_CANNED = [];
const EMAIL_PATTERN = /^\S+@\S+\.\S+$/;
const YPAY_DEFAULT_GATEWAY = 'https://ypay.rust.eu.org';

function providerLabel(value) {
  return AI_PROVIDERS.find((p) => p.value === value)?.label || value || '本地规则引擎';
}

function formatOutboxTime(value) {
  if (!value) return '—';
  const date = new Date(String(value).replace(' ', 'T'));
  if (Number.isNaN(date.getTime())) return String(value);
  return date.toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
}

function sameId(a, b) {
  return a !== undefined && a !== null && b !== undefined && b !== null && String(a) === String(b);
}

function isOnlineMember(member) {
  return member.status !== 'invited' && (member.online === 1 || member.online === true);
}

function pickWorkspace(ws) {
  return {
    name: ws.name || '',
    slug: ws.slug || '',
    description: ws.description || '',
    timezone: ws.timezone || 'Asia/Shanghai',
    language: ws.language || '简体中文',
    replyTime: ws.replyTime || '',
  };
}

function pickWidget(w) {
  return {
    color: w.color || '#1F4D3E',
    accent: w.accent || '#E86745',
    greeting: w.greeting || '',
    introTitle: w.introTitle || '',
    introText: w.introText || '',
    autoReply: w.autoReply || '',
    offlineText: w.offlineText || '',
    quickReplies: Array.isArray(w.quickReplies) ? [...w.quickReplies] : [],
    showBranding: w.showBranding !== false,
  };
}

function pickAi(a) {
  const keySet = a.apiKeySet === true;
  const source = a.source || (keySet ? 'settings' : 'none');
  return {
    provider: a.provider || 'local',
    baseUrl: a.baseUrl || '',
    model: a.model || '',
    systemPrompt: a.systemPrompt || '',
    autoReply: a.autoReply === true,
    temperature: a.temperature ?? 0.4,
    maxTokens: a.maxTokens ?? 500,
    apiKeySet: keySet,
    source,
  };
}

function pickEmail(e) {
  return {
    enabled: e.enabled !== false,
    host: e.host || '',
    port: e.port ?? 587,
    secure: e.secure === true,
    user: e.user || '',
    fromName: e.fromName || '',
    fromEmail: e.fromEmail || '',
    replyTo: e.replyTo || '',
    passSet: e.passSet === true,
  };
}

function pickBilling(b) {
  return {
    enabled: b.enabled !== false,
    currency: b.currency || 'cny',
    ypayPid: b.ypayPid || '',
    ypayMerchantName: b.ypayMerchantName || '',
    ypayGateway: b.ypayGateway || '',
    ypayPrivateKeySet: b.ypayPrivateKeySet === true,
    ypayPlatformPublicKey: b.ypayPlatformPublicKey || '',
    ypayPlatformKeyFingerprint: b.ypayPlatformKeyFingerprint || '',
    ypayConfigured: b.ypayConfigured === true,
    mode: b.mode || 'unconfigured',
  };
}

function cleanReplies(list) {
  return (list || []).map((q) => String(q).trim()).filter(Boolean).slice(0, 4);
}

function emptySiteForm() {
  return { ...EMPTY_SITE_FORM };
}

function pickSiteForm(site) {
  const w = site?.widget || {};
  return {
    name: site?.name || '',
    key: site?.key || '',
    domain: site?.domain || '',
    description: site?.description || '',
    brandName: w.brandName || '',
    color: w.color || '',
    accent: w.accent || '',
    greeting: w.greeting || '',
    introTitle: w.introTitle || '',
    introText: w.introText || '',
  };
}

function sortWebsites(list) {
  return [...(Array.isArray(list) ? list : [])].sort((a, b) => Number(!!b?.isDefault) - Number(!!a?.isDefault));
}

function tabFromSearch(search) {
  try {
    const wanted = new URLSearchParams(search || '').get('tab');
    if (wanted && TABS.some((t) => t.key === wanted)) return wanted;
  } catch { /* ignore malformed URLs */ }
  return 'general';
}

function describeInviteEmail(emailInfo, emailReady) {
  if (!emailInfo) {
    return {
      tone: 'warn',
      statusLabel: '邮件状态未知',
      text: '服务端没有返回邮件发送结果，请复制下方邀请链接，确认对方能收到。',
    };
  }
  const status = String(emailInfo.status || '').toLowerCase();
  if (status === 'sent') {
    return {
      tone: 'ok',
      statusLabel: '邀请邮件已发送',
      text: '对方会收到一封包含邀请链接的邮件，链接 7 天内有效。',
    };
  }
  if (status === 'queued') {
    return {
      tone: 'warn',
      statusLabel: '邀请已创建，邮件待发送',
      text: emailReady
        ? '邮件已进入发件队列，可能因 SMTP 延迟或重试尚未发出；请复制下方链接确认对方能收到。'
        : '当前尚未配置并启用 SMTP 邮件服务，邀请邮件只会进入待发队列；请复制下方链接直接发给对方。',
    };
  }
  return {
    tone: 'warn',
    statusLabel: '邀请已创建，但邮件发送失败',
    text: `${emailInfo.error ? `失败原因：${emailInfo.error}。` : ''}请复制下方邀请链接，手动发送给对方。`,
  };
}

function SecretInput({ value, onChange, placeholder, autoComplete = 'new-password' }) {
  const [show, setShow] = useState(false);
  return (
    <div className="set-secret">
      <input
        className="input mono set-secret__input"
        type={show ? 'text' : 'password'}
        value={value}
        placeholder={placeholder}
        autoComplete={autoComplete}
        spellCheck={false}
        onChange={(e) => onChange(e.target.value)}
      />
      <button
        type="button"
        className="icon-btn icon-btn--sm set-secret__toggle"
        aria-label={show ? '隐藏密钥' : '显示密钥'}
        aria-pressed={show}
        onClick={() => setShow((v) => !v)}
      >
        <Icon name="eye" size={14} />
      </button>
    </div>
  );
}

function SecretState({
  set,
  clearing,
  onClear,
  onCancelClear,
  emptyText = '尚未保存',
  envText = '',
  setLabel = '已保存密钥',
  clearLabel = '清除密钥',
}) {
  if (clearing) {
    return (
      <span className="set-secret-state">
        <span className="tag tag--coral">保存后将清除已存密钥</span>
        <button type="button" className="set-link-btn" onClick={onCancelClear}>取消清除</button>
      </span>
    );
  }
  if (set) {
    return (
      <span className="set-secret-state">
        <span className="tag tag--lime"><Icon name="check" size={11} /> {setLabel}</span>
        <button type="button" className="set-link-btn" onClick={onClear}>{clearLabel}</button>
      </span>
    );
  }
  if (envText) {
    return (
      <span className="set-secret-state">
        <span className="tag tag--outline"><Icon name="shield" size={11} /> {envText}</span>
      </span>
    );
  }
  return (
    <span className="set-secret-state">
      <span className="set-secret-state__empty">{emptyText}</span>
    </span>
  );
}

export default function Settings({ boot, setBoot, reload }) {
  const { search, navigate } = useRouter();
  // 页签以地址栏 ?tab= 为唯一来源：侧栏「网站与嵌入」「设置」、浏览器前进/后退、刷新/分享链接
  // 都能驱动页签；组件不卸载（同在 /settings）时也会随 search 变化而切换。
  const tab = useMemo(() => tabFromSearch(search), [search]);
  const setTab = useCallback((key) => {
    const valid = key && key !== 'general' && TABS.some((t) => t.key === key);
    const next = valid ? `/settings?tab=${key}` : '/settings';
    if (next === `${window.location.pathname}${window.location.search}`) return;
    navigate(next, { replace: true, scroll: false });
  }, [navigate]);
  const [saving, setSaving] = useState(null);
  const [busy, setBusy] = useState(null);

  const ws = boot.settings?.workspace || boot.workspace || EMPTY_OBJ;
  const widget = boot.settings?.widget || boot.widget || EMPTY_OBJ;
  const notif = boot.settings?.notifications || DEFAULT_NOTIF;
  const ai = boot.settings?.ai || EMPTY_OBJ;
  const email = boot.settings?.email || EMPTY_OBJ;
  const billing = boot.settings?.billing || EMPTY_OBJ;
  const team = boot.team || EMPTY_TEAM;
  const canned = boot.canned || EMPTY_CANNED;
  const auth = boot.auth || EMPTY_OBJ;
  const authUser = auth.user || EMPTY_OBJ;
  const authMember = auth.member || EMPTY_OBJ;
  const currentUser = boot.currentUser || EMPTY_OBJ;

  const [wsForm, setWsForm] = useState(() => pickWorkspace(ws));
  const [notifyForm, setNotifyForm] = useState({ ...notif });
  const [widgetForm, setWidgetForm] = useState(() => pickWidget(widget));
  const [aiForm, setAiForm] = useState(() => pickAi(ai));
  const [emailForm, setEmailForm] = useState(() => pickEmail(email));
  const [billingForm, setBillingForm] = useState(() => pickBilling(billing));
  const [webList, setWebList] = useState(() => sortWebsites(Array.isArray(boot.websites) ? boot.websites : []));
  const [siteOpen, setSiteOpen] = useState(false);
  const [siteEditId, setSiteEditId] = useState(null);
  const [siteForm, setSiteForm] = useState(emptySiteForm);
  const [siteError, setSiteError] = useState('');
  const [siteSaving, setSiteSaving] = useState(false);
  const [siteBusy, setSiteBusy] = useState(null);

  const [aiKey, setAiKey] = useState('');
  const [aiClear, setAiClear] = useState(false);
  const [emailPass, setEmailPass] = useState('');
  const [emailClear, setEmailClear] = useState(false);
  const [billingSecret, setBillingSecret] = useState('');
  const [billingClearSecret, setBillingClearSecret] = useState(false);
  const [billingClearPlatformKey, setBillingClearPlatformKey] = useState(false);
  const [billingRefreshKey, setBillingRefreshKey] = useState(false);
  const [profileForm, setProfileForm] = useState({ name: '', email: '' });
  const [profileBusy, setProfileBusy] = useState(false);
  const [pwForm, setPwForm] = useState({ current: '', next: '', confirm: '' });
  const [pwBusy, setPwBusy] = useState(false);

  useEffect(() => { setWsForm(pickWorkspace(ws)); }, [ws]);
  useEffect(() => { setNotifyForm({ ...notif }); }, [notif]);
  useEffect(() => { setWidgetForm(pickWidget(widget)); }, [widget]);
  useEffect(() => {
    setAiForm(pickAi(ai));
    setAiKey('');
    setAiClear(false);
  }, [ai]);
  useEffect(() => {
    setEmailForm(pickEmail(email));
    setEmailPass('');
    setEmailClear(false);
  }, [email]);
  useEffect(() => {
    setBillingForm(pickBilling(billing));
    setBillingSecret('');
    setBillingClearSecret(false);
    setBillingClearPlatformKey(false);
    setBillingRefreshKey(false);
  }, [billing]);
  useEffect(() => {
    if (Array.isArray(boot.websites)) setWebList(sortWebsites(boot.websites));
  }, [boot.websites]);
  useEffect(() => {
    setProfileForm({
      name: authUser.name || authMember.name || currentUser.name || '',
      email: authUser.email || authMember.email || currentUser.email || '',
    });
  }, [authUser.name, authUser.email, authMember.name, authMember.email, currentUser.name, currentUser.email]);

  const [addOpen, setAddOpen] = useState(false);
  const [addForm, setAddForm] = useState({ name: '', email: '', role: '客服' });
  const [addBusy, setAddBusy] = useState(false);
  const [inviteResult, setInviteResult] = useState(null);

  const [canOpen, setCanOpen] = useState(false);
  const [canForm, setCanForm] = useState({ title: '', shortcut: '', category: '通用', body: '' });
  const [canBusy, setCanBusy] = useState(false);

  const [aiTesting, setAiTesting] = useState(false);
  const [aiTest, setAiTest] = useState(null);

  const [emailTestTo, setEmailTestTo] = useState('');
  const [emailTesting, setEmailTesting] = useState(false);
  const [emailTest, setEmailTest] = useState(null);
  const [outbox, setOutbox] = useState({ loading: false, loaded: false, items: [], configured: null, error: null });

  const [billingTesting, setBillingTesting] = useState(false);
  const [billingTest, setBillingTest] = useState(null);

  // ---------- derived values ----------
  const accountName = authUser.name || authMember.name || currentUser.name || '';
  const accountEmail = authUser.email || authMember.email || currentUser.email || '';
  const accountRole = authMember.role || currentUser.role || '';
  const accountColor = authMember.color || currentUser.color || '#2F6351';
  const tenantName = ws.name || auth.tenant?.name || boot.workspace?.name || '';
  const tenantSlug = ws.slug || auth.tenant?.slug || boot.workspace?.slug || '';
  const siteHref = `/site/${tenantSlug || 'wildway'}`;
  const origin = (typeof window !== 'undefined' && window.location.origin) || '';
  const inboundToken = email.inboundToken || '';
  const inboundUrl = inboundToken ? `${origin}/api/email/inbound/${inboundToken}` : '';
  const ypayWebhookUrl = `${origin}/api/webhooks/ypay`;

  const myMemberId = authMember.id || '';
  const myUserId = authUser.id || authMember.userId || currentUser.userId || '';
  const isMe = (member) => {
    if (myMemberId && sameId(member.id, myMemberId)) return true;
    if (myUserId && (sameId(member.userId, myUserId) || sameId(member.id, myUserId))) return true;
    if (!myMemberId && !myUserId && currentUser.id && sameId(member.id, currentUser.id)) return true;
    return false;
  };

  const aiSourceLabel = aiForm.source === 'env' ? '环境变量' : (aiForm.apiKeySet ? '设置中的密钥' : '');
  const aiKeyPlaceholder = aiForm.apiKeySet
    ? `已保存（${aiSourceLabel || '设置中的密钥'}），留空不修改`
    : (aiForm.source === 'env'
      ? '环境变量已提供密钥，留空沿用'
      : (aiForm.provider === 'local' ? '本地模式无需 API Key，可留空' : 'sk-...'));

  const emailConfigured = typeof email.configured === 'boolean'
    ? email.configured
    : (email.enabled !== false && !!email.host && email.passSet === true);
  const emailFormReady = emailForm.enabled && !!emailForm.host.trim() && (emailForm.passSet || !!emailPass.trim()) && !emailClear;

  const billingEnabled = billing.enabled !== false;
  const ypayConfigured = billing.ypayConfigured === true;
  const ypayPlatformKeySet = Boolean(billing.ypayPlatformPublicKey);
  const ypayReady = ypayConfigured && billingEnabled;
  const billingModeLabel = !billingEnabled ? '已停用' : (ypayConfigured ? 'Ypay 收款' : '未配置');

  const onlineCount = team.filter(isOnlineMember).length;
  const invitedCount = team.filter((m) => m.status === 'invited').length;

  const wsDirty = useMemo(() => (
    ['name', 'slug', 'description', 'timezone', 'language', 'replyTime'].some((k) => (wsForm[k] || '') !== (ws[k] || ''))
  ), [wsForm, ws]);

  const widgetDirty = useMemo(() => {
    const keys = ['color', 'accent', 'greeting', 'introTitle', 'introText', 'autoReply', 'offlineText'];
    if (keys.some((k) => (widgetForm[k] || '') !== (widget[k] || ''))) return true;
    if (!!widgetForm.showBranding !== (widget.showBranding !== false)) return true;
    return JSON.stringify(cleanReplies(widgetForm.quickReplies)) !== JSON.stringify(cleanReplies(widget.quickReplies));
  }, [widgetForm, widget]);

  const notifyDirty = notifyForm.desktop !== !!notif.desktop || notifyForm.emailDigest !== !!notif.emailDigest;

  const aiDirty = useMemo(() => {
    const cur = pickAi(ai);
    const keys = ['provider', 'baseUrl', 'model', 'systemPrompt', 'autoReply', 'temperature', 'maxTokens'];
    const changed = keys.some((k) => String(aiForm[k] ?? '') !== String(cur[k] ?? ''));
    return changed || !!aiKey.trim() || aiClear;
  }, [aiForm, ai, aiKey, aiClear]);

  const emailDirty = useMemo(() => {
    const cur = pickEmail(email);
    const keys = ['enabled', 'host', 'port', 'secure', 'user', 'fromName', 'fromEmail', 'replyTo'];
    const changed = keys.some((k) => String(emailForm[k] ?? '') !== String(cur[k] ?? ''));
    return changed || !!emailPass.trim() || emailClear;
  }, [emailForm, email, emailPass, emailClear]);

  const billingDirty = useMemo(() => {
    const cur = pickBilling(billing);
    const changed = ['enabled', 'ypayPid', 'ypayMerchantName', 'ypayGateway']
      .some((k) => String(billingForm[k] ?? '') !== String(cur[k] ?? ''));
    return changed || !!billingSecret.trim() || billingClearSecret || billingClearPlatformKey || billingRefreshKey;
  }, [billingForm, billing, billingSecret, billingClearSecret, billingClearPlatformKey, billingRefreshKey]);

  const inviteInfo = inviteResult ? describeInviteEmail(inviteResult.email, emailConfigured) : null;

  const dirtyMap = { workspace: wsDirty, widget: widgetDirty, notifications: notifyDirty };

  // ---------- helpers ----------
  const copyText = async (text, message = '已复制到剪贴板') => {
    if (!text) return;
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
      } else {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.top = '-1000px';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        const ok = document.execCommand('copy');
        document.body.removeChild(ta);
        if (!ok) throw new Error('copy failed');
      }
      toast(message);
    } catch (err) {
      toast('复制失败，请手动选择链接复制', 'error');
    }
  };

  const loadOutbox = useCallback(async () => {
    setOutbox((prev) => ({ ...prev, loading: true, error: null }));
    try {
      const res = await api('/api/email/outbox?limit=20');
      setOutbox({
        loading: false,
        loaded: true,
        items: Array.isArray(res?.items) ? res.items : [],
        configured: typeof res?.configured === 'boolean' ? res.configured : null,
        error: null,
      });
    } catch (err) {
      setOutbox((prev) => ({
        ...prev,
        loading: false,
        loaded: true,
        error: err.message || '加载发件记录失败',
      }));
    }
  }, []);

  useEffect(() => {
    if (tab === 'email' && !outbox.loaded && !outbox.loading) {
      loadOutbox();
    }
  }, [tab, outbox.loaded, outbox.loading, loadOutbox]);

  const applySection = (section, value) => {
    setBoot((prev) => {
      const next = {
        ...prev,
        settings: { ...(prev.settings || {}), [section]: value },
      };
      if (section === 'workspace') next.workspace = value;
      if (section === 'widget') next.widget = value;
      return next;
    });
  };

  // ---------- workspace / widget / notifications ----------
  const saveWorkspace = async () => {
    if (!wsForm.name.trim()) {
      toast('工作区名称不能为空', 'error');
      return;
    }
    setSaving('workspace');
    try {
      const res = await api('/api/settings/workspace', { method: 'PATCH', body: wsForm });
      const saved = { ...ws, ...wsForm, ...(res?.value || {}) };
      applySection('workspace', saved);
      toast('工作区设置已保存');
    } catch (err) {
      toast(err.message || '保存失败，请稍后再试', 'error');
    } finally {
      setSaving(null);
    }
  };

  const saveWidget = async () => {
    for (const key of ['color', 'accent']) {
      if (!/^#[0-9a-fA-F]{6}$/.test(widgetForm[key] || '')) {
        toast('颜色需为 #RRGGBB 格式', 'error');
        return;
      }
    }
    const payload = { ...widgetForm, quickReplies: cleanReplies(widgetForm.quickReplies) };
    setSaving('widget');
    try {
      const res = await api('/api/settings/widget', { method: 'PATCH', body: payload });
      applySection('widget', res?.value || payload);
      toast('聊天组件设置已保存');
    } catch (err) {
      toast(err.message || '保存失败，请稍后再试', 'error');
    } finally {
      setSaving(null);
    }
  };

  const toggleNotify = async (key) => {
    if (saving === 'notifications') return;
    const prev = { ...notifyForm };
    const next = { ...notifyForm, [key]: !notifyForm[key] };
    setNotifyForm(next);
    setSaving('notifications');
    try {
      const res = await api('/api/settings/notifications', { method: 'PATCH', body: next });
      applySection('notifications', res?.value || next);
      toast(key === 'desktop' ? (next.desktop ? '桌面通知已开启' : '桌面通知已关闭') : (next.emailDigest ? '邮件摘要已开启' : '邮件摘要已关闭'));
    } catch (err) {
      setNotifyForm(prev);
      toast(err.message || '设置没有保存成功', 'error');
    } finally {
      setSaving(null);
    }
  };

  const saveProfile = async (event) => {
    event?.preventDefault?.();
    if (profileBusy) return;
    const name = profileForm.name.trim();
    const email = profileForm.email.trim();
    if (!name) { toast('请填写你的姓名', 'error'); return; }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { toast('邮箱格式不正确，请检查一下', 'error'); return; }
    setProfileBusy(true);
    try {
      await api('/api/auth/profile', { method: 'POST', body: { name, email } });
      await reload();
      setProfileForm({ name, email });
      toast(email !== accountEmail ? '账号信息已更新，下次请使用新邮箱登录' : '账号信息已更新');
    } catch (err) {
      toast(err.message || '保存失败，请稍后再试', 'error');
    } finally {
      setProfileBusy(false);
    }
  };

  const changePassword = async (event) => {
    event?.preventDefault?.();
    if (pwBusy) return;
    const { current, next, confirm } = pwForm;
    if (!current) { toast('请输入当前密码', 'error'); return; }
    if (!next || next.length < 8) { toast('新密码至少 8 位', 'error'); return; }
    if (next !== confirm) { toast('两次输入的新密码不一致', 'error'); return; }
    setPwBusy(true);
    try {
      await api('/api/auth/change-password', { method: 'POST', body: { currentPassword: current, newPassword: next } });
      setPwForm({ current: '', next: '', confirm: '' });
      toast('密码已更新，其他设备上的登录已失效');
    } catch (err) {
      toast(err.message || '修改密码失败，请稍后再试', 'error');
    } finally {
      setPwBusy(false);
    }
  };

  const resetDemo = async () => {
    const ok = await confirmDialog({
      title: '重置全部演示数据？',
      message: '工作区、对话、联系人、知识库、团队成员、自动化与集成设置都会恢复为初始示例，你刚刚的修改会丢失。',
      confirmLabel: '重置演示数据',
      tone: 'danger',
    });
    if (!ok) return;
    setSaving('reset');
    try {
      await api('/api/reset', { method: 'POST' });
      await reload();
      setTab('general');
      setAiTest(null);
      setEmailTest(null);
      setBillingTest(null);
      setInviteResult(null);
      setOutbox({ loading: false, loaded: false, items: [], configured: null, error: null });
      toast('演示数据已恢复为初始状态');
    } catch (err) {
      toast(err.message || '重置失败', 'error');
    } finally {
      setSaving(null);
    }
  };

  const logout = async () => {
    if (busy === 'logout') return;
    const ok = await confirmDialog({
      title: '退出登录？',
      message: '退出后需要重新登录才能进入工作区。',
      confirmLabel: '退出登录',
      tone: 'danger',
    });
    if (!ok) return;
    setBusy('logout');
    // 原生推送桥接监听该事件：吊销设备 token + 停止原生推送。
    try { window.dispatchEvent(new CustomEvent('moss:logout')); } catch { /* ignore */ }
    try {
      await api('/api/auth/logout', { method: 'POST' });
      window.location.assign('/login');
    } catch (err) {
      toast(err.message || '退出登录失败，请稍后再试', 'error');
      setBusy(null);
    }
  };

  // ---------- AI tab ----------
  const saveAi = async () => {
    if (aiForm.provider !== 'local') {
      const base = String(aiForm.baseUrl || '').trim();
      if (base && !/^https?:\/\/\S+$/i.test(base)) {
        toast('Base URL 需以 http:// 或 https:// 开头', 'error');
        return;
      }
    }
    const tempRaw = String(aiForm.temperature ?? '').trim();
    const maxRaw = String(aiForm.maxTokens ?? '').trim();
    const temperature = Number(tempRaw);
    const maxTokens = Number(maxRaw);
    if (tempRaw === '' || !Number.isFinite(temperature) || temperature < 0 || temperature > 2) {
      toast('Temperature 需为 0 ~ 2 之间的数字', 'error');
      return;
    }
    if (maxRaw === '' || !Number.isInteger(maxTokens) || maxTokens < 50 || maxTokens > 4000) {
      toast('最大输出 Token 需为 50 ~ 4000 之间的整数', 'error');
      return;
    }
    const payload = {
      provider: aiForm.provider,
      baseUrl: aiForm.baseUrl.trim(),
      model: aiForm.model.trim(),
      systemPrompt: aiForm.systemPrompt,
      autoReply: aiForm.autoReply,
      temperature,
      maxTokens,
    };
    if (aiKey.trim()) payload.apiKey = aiKey.trim();
    if (aiClear) payload.clearApiKey = true;

    setSaving('ai');
    try {
      const res = await api('/api/settings/ai', { method: 'PATCH', body: payload });
      const prev = pickAi(ai);
      const value = (res && res.value) || {};
      const apiKeySet = 'apiKeySet' in value
        ? value.apiKeySet === true
        : (payload.apiKey ? true : payload.clearApiKey ? false : prev.apiKeySet);
      const source = value.source || (apiKeySet ? 'settings' : (payload.clearApiKey ? 'none' : prev.source));
      applySection('ai', {
        ...prev,
        ...value,
        provider: value.provider || payload.provider,
        baseUrl: value.baseUrl ?? payload.baseUrl,
        model: value.model ?? payload.model,
        systemPrompt: value.systemPrompt ?? payload.systemPrompt,
        autoReply: value.autoReply ?? payload.autoReply,
        temperature: value.temperature ?? temperature,
        maxTokens: value.maxTokens ?? maxTokens,
        apiKeySet,
        source,
      });
      setAiKey('');
      setAiClear(false);
      toast('AI 助手设置已保存');
    } catch (err) {
      toast(err.message || '保存失败，请稍后再试', 'error');
    } finally {
      setSaving(null);
    }
  };

  const testAi = async () => {
    if (aiTesting) return;
    setAiTesting(true);
    setAiTest(null);
    const overrides = {
      provider: aiForm.provider,
      baseUrl: aiForm.baseUrl.trim(),
      model: aiForm.model.trim(),
    };
    if (aiKey.trim()) overrides.apiKey = aiKey.trim();
    try {
      const res = await api('/api/integrations/ai/test', { method: 'POST', body: overrides });
      setAiTest({
        ok: true,
        text: res?.text || '',
        provider: res?.provider || overrides.provider,
        model: res?.model || overrides.model || '',
        latencyMs: res?.latencyMs,
      });
    } catch (err) {
      setAiTest({ ok: false, error: err.message || '测试失败，请稍后再试' });
    } finally {
      setAiTesting(false);
    }
  };

  // ---------- email tab ----------
  const saveEmail = async () => {
    const portRaw = String(emailForm.port ?? '').trim();
    const port = Number(portRaw);
    if (portRaw === '' || !Number.isInteger(port) || port < 1 || port > 65535) {
      toast('SMTP 端口需为 1 ~ 65535 之间的整数', 'error');
      return;
    }
    if (emailForm.fromEmail.trim() && !EMAIL_PATTERN.test(emailForm.fromEmail.trim())) {
      toast('发件人邮箱格式不正确', 'error');
      return;
    }
    if (emailForm.replyTo.trim() && !EMAIL_PATTERN.test(emailForm.replyTo.trim())) {
      toast('回复地址格式不正确', 'error');
      return;
    }
    const payload = {
      enabled: emailForm.enabled,
      host: emailForm.host.trim(),
      port,
      secure: emailForm.secure,
      user: emailForm.user.trim(),
      fromName: emailForm.fromName.trim(),
      fromEmail: emailForm.fromEmail.trim(),
      replyTo: emailForm.replyTo.trim(),
    };
    if (emailPass.trim()) payload.pass = emailPass;
    if (emailClear) payload.clearPass = true;

    setSaving('email');
    try {
      const res = await api('/api/settings/email', { method: 'PATCH', body: payload });
      const prev = pickEmail(email);
      const value = (res && res.value) || {};
      const passSet = 'passSet' in value
        ? value.passSet === true
        : (payload.pass ? true : payload.clearPass ? false : prev.passSet);
      const nextHost = value.host ?? payload.host;
      const nextEnabled = value.enabled ?? payload.enabled;
      const configured = 'configured' in value
        ? value.configured === true
        : !!(nextEnabled && nextHost && passSet);
      applySection('email', {
        ...prev,
        ...value,
        enabled: nextEnabled,
        host: nextHost,
        port: value.port ?? port,
        secure: value.secure ?? payload.secure,
        user: value.user ?? payload.user,
        fromName: value.fromName ?? payload.fromName,
        fromEmail: value.fromEmail ?? payload.fromEmail,
        replyTo: value.replyTo ?? payload.replyTo,
        passSet,
        configured,
        inboundToken: value.inboundToken || email.inboundToken || '',
      });
      setEmailPass('');
      setEmailClear(false);
      toast('邮件设置已保存');
    } catch (err) {
      toast(err.message || '保存失败，请稍后再试', 'error');
    } finally {
      setSaving(null);
    }
  };

  const sendEmailTest = async () => {
    if (emailTesting) return;
    const to = emailTestTo.trim() || authUser.email || '';
    if (!to || !EMAIL_PATTERN.test(to)) {
      toast('请填写接收测试邮件的邮箱', 'error');
      return;
    }
    setEmailTesting(true);
    setEmailTest(null);
    try {
      const res = await api('/api/integrations/email/test', { method: 'POST', body: { to } });
      setEmailTest({ ok: true, sentTo: res?.sentTo || to, messageId: res?.messageId || '' });
      loadOutbox();
    } catch (err) {
      setEmailTest({ ok: false, error: err.message || '测试发送失败，请检查 SMTP 配置' });
      loadOutbox();
    } finally {
      setEmailTesting(false);
    }
  };

  // ---------- billing tab ----------
  const saveBilling = async () => {
    const payload = {
      enabled: billingForm.enabled,
      ypayPid: billingForm.ypayPid.trim(),
      ypayMerchantName: billingForm.ypayMerchantName.trim(),
      ypayGateway: billingForm.ypayGateway.trim(),
    };
    if (billingSecret.trim()) payload.ypayPrivateKey = billingSecret.trim();
    if (billingClearSecret) payload.clearYpayPrivateKey = true;
    if (billingClearPlatformKey) payload.clearYpayPlatformKey = true;
    if (billingRefreshKey) payload.refreshPlatformKey = true;

    setSaving('billing');
    try {
      const res = await api('/api/settings/billing', { method: 'PATCH', body: payload });
      const value = (res && res.value) || {};
      applySection('billing', { ...billing, ...value });
      setBillingSecret('');
      setBillingClearSecret(false);
      setBillingClearPlatformKey(false);
      setBillingRefreshKey(false);
      if (res?.platformKeyWarning) {
        toast(`收款设置已保存，但获取平台公钥失败：${res.platformKeyWarning}`, 'error');
      } else {
        toast('Ypay 收款设置已保存');
      }
    } catch (err) {
      toast(err.message || '保存失败，请稍后再试', 'error');
    } finally {
      setSaving(null);
    }
  };

  const testBilling = async () => {
    if (billingTesting) return;
    setBillingTesting(true);
    setBillingTest(null);
    try {
      const res = await api('/api/integrations/ypay/test', { method: 'POST', body: {} });
      setBillingTest({
        ok: true,
        pid: res?.pid || '',
        gateway: res?.gateway || '',
        fetchedPlatformKey: Boolean(res?.fetchedPlatformKey),
        platformKeyFingerprint: res?.platformKeyFingerprint || '',
        probeMessage: res?.probeMessage || '',
      });
      toast('Ypay 连接正常');
    } catch (err) {
      setBillingTest({ ok: false, error: err.message || '测试失败，请检查 Ypay 商户配置' });
    } finally {
      setBillingTesting(false);
    }
  };

  // ---------- team ----------
  const patchMember = async (id, payload, message) => {
    setBusy(`m:${id}`);
    try {
      const res = await api(`/api/team/${id}`, { method: 'PATCH', body: payload });
      setBoot((prev) => {
        const nextTeam = Array.isArray(res?.team)
          ? res.team
          : (res?.member ? (prev.team || []).map((m) => (sameId(m.id, id) ? { ...m, ...res.member } : m)) : (prev.team || []));
        return { ...prev, team: nextTeam };
      });
      if (message) toast(message);
    } catch (err) {
      toast(err.message || '成员信息更新失败', 'error');
    } finally {
      setBusy(null);
    }
  };

  const submitMember = async (event) => {
    event.preventDefault();
    if (addBusy) return;
    const name = addForm.name.trim();
    const emailValue = addForm.email.trim();
    if (!name) {
      toast('请填写成员姓名', 'error');
      return;
    }
    if (!emailValue) {
      toast('请填写成员邮箱，用于发送邀请', 'error');
      return;
    }
    if (!EMAIL_PATTERN.test(emailValue)) {
      toast('邮箱格式不正确', 'error');
      return;
    }
    setAddBusy(true);
    try {
      const res = await api('/api/team', { method: 'POST', body: { ...addForm, name, email: emailValue } });
      const member = res?.member || null;
      if (Array.isArray(res?.team)) {
        setBoot((prev) => ({ ...prev, team: res.team }));
      } else if (member) {
        setBoot((prev) => ({
          ...prev,
          team: [...(prev.team || []).filter((m) => !sameId(m.id, member.id)), member],
        }));
      }
      if (!member && !Array.isArray(res?.team)) {
        await reload?.();
      }
      setAddOpen(false);
      setAddForm({ name: '', email: '', role: '客服' });
      setInviteResult({
        kind: 'create',
        member: member || { name, email: emailValue, role: addForm.role },
        inviteUrl: res?.inviteUrl || '',
        email: res?.email,
        at: Date.now(),
      });
      toast(`邀请已创建：${name}`);
    } catch (err) {
      toast(err.message || '添加成员失败', 'error');
    } finally {
      setAddBusy(false);
    }
  };

  const resendInvite = async (member) => {
    if (busy === `r:${member.id}`) return;
    setBusy(`r:${member.id}`);
    try {
      const res = await api(`/api/team/${member.id}/resend`, { method: 'POST' });
      if (Array.isArray(res?.team)) {
        setBoot((prev) => ({ ...prev, team: res.team }));
      } else if (res?.member) {
        setBoot((prev) => ({
          ...prev,
          team: (prev.team || []).map((m) => (sameId(m.id, res.member.id) ? { ...m, ...res.member } : m)),
        }));
      }
      setInviteResult({
        kind: 'resend',
        member: res?.member || member,
        inviteUrl: res?.inviteUrl || '',
        email: res?.email,
        at: Date.now(),
      });
      toast('已重新生成邀请链接');
    } catch (err) {
      toast(err.message || '重新发送邀请失败', 'error');
    } finally {
      setBusy(null);
    }
  };

  const submitCanned = async (event) => {
    event.preventDefault();
    if (canBusy) return;
    if (!canForm.title.trim()) {
      toast('请填写快捷回复名称', 'error');
      return;
    }
    if (!canForm.body.trim()) {
      toast('请填写回复内容', 'error');
      return;
    }
    setCanBusy(true);
    try {
      const res = await api('/api/canned', { method: 'POST', body: canForm });
      setBoot((prev) => ({ ...prev, canned: res.canned }));
      setCanOpen(false);
      setCanForm({ title: '', shortcut: '', category: '通用', body: '' });
      toast('快捷回复已添加');
    } catch (err) {
      toast(err.message || '添加失败，请稍后再试', 'error');
    } finally {
      setCanBusy(false);
    }
  };

  const removeCanned = async (item) => {
    const ok = await confirmDialog({
      title: `删除「${item.title}」？`,
      message: '删除后团队成员将无法再使用这条快捷回复。',
      confirmLabel: '删除',
      tone: 'danger',
    });
    if (!ok) return;
    setBusy(`c:${item.id}`);
    try {
      const res = await api(`/api/canned/${item.id}`, { method: 'DELETE' });
      setBoot((prev) => ({ ...prev, canned: res.canned }));
      toast('快捷回复已删除');
    } catch (err) {
      toast(err.message || '删除失败', 'error');
    } finally {
      setBusy(null);
    }
  };

  const updateReply = (index, value) => {
    setWidgetForm((form) => {
      const next = [...form.quickReplies];
      next[index] = value;
      return { ...form, quickReplies: next };
    });
  };

  const removeReply = (index) => {
    setWidgetForm((form) => ({ ...form, quickReplies: form.quickReplies.filter((_, i) => i !== index) }));
  };

  const addReply = () => {
    setWidgetForm((form) => {
      if (form.quickReplies.length >= 4) return form;
      return { ...form, quickReplies: [...form.quickReplies, ''] };
    });
  };

  const normalizeColor = (key) => {
    const value = String(widgetForm[key] || '').trim();
    if (!/^#[0-9a-fA-F]{6}$/.test(value)) {
      setWidgetForm((form) => ({ ...form, [key]: COLOR_FALLBACK[key] }));
      toast('颜色已恢复为默认值，请输入 #RRGGBB 格式', 'error');
    } else if (value !== widgetForm[key]) {
      setWidgetForm((form) => ({ ...form, [key]: value }));
    }
  };

  // ---------- websites (multi-site) ----------
  const applyWebsiteList = (items) => {
    const next = sortWebsites(items);
    setWebList(next);
    if (typeof setBoot === 'function') setBoot((prev) => ({ ...(prev || {}), websites: next }));
  };

  const mergeWebsite = (list, website) => {
    if (!website) return list;
    const exists = (list || []).some((w) => sameId(w.id, website.id));
    return exists
      ? list.map((w) => (sameId(w.id, website.id) ? { ...w, ...website } : w))
      : [...(list || []), website];
  };

  const reloadWebsites = async () => {
    try {
      const data = await api('/api/websites');
      const items = Array.isArray(data?.items) ? data.items : [];
      applyWebsiteList(items);
      return items;
    } catch (err) {
      toast(err?.message || '刷新网站列表失败', 'error');
      return null;
    }
  };

  const embedSnippetOf = (site) => {
    if (site?.embedSnippet) return site.embedSnippet;
    return `<script src="${origin}/embed.js" data-site="${site?.key || ''}" async></script>`;
  };
  const embedUrlOf = (site) => `${origin}/embed/${site?.key || ''}`;

  const siteEditing = siteEditId !== null && siteEditId !== undefined;
  const guideSite = webList.find((s) => s.isDefault) || webList[0] || null;
  const guideSnippet = guideSite
    ? embedSnippetOf(guideSite)
    : `<script src="${origin}/embed.js" data-site="<网站标识>" async></script>`;

  const openCreateSite = () => {
    setSiteEditId(null);
    setSiteForm(emptySiteForm());
    setSiteError('');
    setSiteOpen(true);
  };

  const openEditSite = (site) => {
    setSiteEditId(site.id);
    setSiteForm(pickSiteForm(site));
    setSiteError('');
    setSiteOpen(true);
  };

  const closeSiteModal = () => {
    if (siteSaving) return;
    setSiteOpen(false);
  };

  const submitSite = async (e) => {
    e.preventDefault();
    if (siteSaving) return;
    const name = siteForm.name.trim();
    if (!name) {
      setSiteError('请填写网站名称。');
      toast('请填写网站名称', 'error');
      return;
    }
    if (name.length > 60) {
      setSiteError('网站名称最多 60 个字符。');
      toast('网站名称最多 60 个字符', 'error');
      return;
    }
    const key = siteForm.key.trim().toLowerCase();
    if (key && !SITE_KEY_RE.test(key)) {
      setSiteError('网站标识需为 2–32 位小写字母、数字或连字符，且以字母或数字开头。');
      toast('网站标识格式不正确', 'error');
      return;
    }
    const domain = siteForm.domain.trim();
    if (domain.length > 300) {
      setSiteError('允许域名最多 300 个字符。');
      toast('允许域名过长', 'error');
      return;
    }
    const description = siteForm.description.trim();
    if (description.length > 200) {
      setSiteError('描述最多 200 个字符。');
      toast('描述最多 200 个字符', 'error');
      return;
    }
    const color = siteForm.color.trim();
    const accent = siteForm.accent.trim();
    if (color && !SITE_HEX_RE.test(color)) {
      setSiteError('主色需为 #RRGGBB 格式，或留空沿用全局。');
      toast('主色需为 #RRGGBB 格式', 'error');
      return;
    }
    if (accent && !SITE_HEX_RE.test(accent)) {
      setSiteError('强调色需为 #RRGGBB 格式，或留空沿用全局。');
      toast('强调色需为 #RRGGBB 格式', 'error');
      return;
    }
    const overrides = {
      brandName: siteForm.brandName.trim(),
      color: color ? color.toUpperCase() : '',
      accent: accent ? accent.toUpperCase() : '',
      greeting: siteForm.greeting.trim(),
      introTitle: siteForm.introTitle.trim(),
      introText: siteForm.introText.trim(),
    };
    const body = { name, domain, description };
    if (key) body.key = key;
    if (siteEditing) {
      // 编辑：空字符串会让后端移除对应覆盖、恢复全局设置
      body.widget = overrides;
    } else {
      const widget = {};
      Object.keys(overrides).forEach((field) => {
        if (overrides[field]) widget[field] = overrides[field];
      });
      if (Object.keys(widget).length) body.widget = widget;
    }
    setSiteSaving(true);
    setSiteError('');
    try {
      const res = siteEditing
        ? await api(`/api/websites/${siteEditId}`, { method: 'PATCH', body })
        : await api('/api/websites', { method: 'POST', body });
      const saved = res?.website || null;
      if (saved) applyWebsiteList(mergeWebsite(webList, saved));
      else await reloadWebsites();
      toast(siteEditing ? `已保存网站「${saved?.name || name}」` : `网站「${saved?.name || name}」已创建`);
      setSiteOpen(false);
      setSiteEditId(null);
      setSiteForm(emptySiteForm());
    } catch (err) {
      const message = err?.message || '保存失败，请稍后重试';
      setSiteError(message);
      toast(message, 'error');
    } finally {
      setSiteSaving(false);
    }
  };

  const removeSite = async (site) => {
    if (siteBusy !== null) return;
    const ok = await confirmDialog({
      title: `删除网站「${site.name}」？`,
      message: '删除后该网站将无法再加载聊天组件，也无法接收新的访客会话。如果该网站下已有会话记录，系统会阻止删除；也可以先保留它或改作他用。',
      confirmLabel: '删除网站',
      tone: 'danger',
    });
    if (!ok) return;
    setSiteBusy(site.id);
    try {
      await api(`/api/websites/${site.id}`, { method: 'DELETE' });
      applyWebsiteList(webList.filter((w) => !sameId(w.id, site.id)));
      toast(`已删除网站「${site.name}」`);
    } catch (err) {
      toast(err?.message || '删除网站失败', 'error');
    } finally {
      setSiteBusy(null);
    }
  };

  const copySiteSnippet = (site) => copyText(embedSnippetOf(site), `「${site.name}」的嵌入代码已复制`);
  const copySiteEmbedLink = (site) => copyText(embedUrlOf(site), `「${site.name}」的嵌入页链接已复制`);

  return (
    <div className="page set-page">
      <div className="page-head">
        <div>
          <span className="eyebrow">Workspace · 设置</span>
          <h1>设置与偏好<em>Preferences</em></h1>
          <p className="page-head__desc">把工作区调成你们团队顺手的样子。名字、颜色、话术，以及谁在线上。</p>
          <div className="set-identity">
            <span className="set-identity__item">
              <Icon name="users" size={13} /> {accountName || '当前账号'}{accountEmail ? ` · ${accountEmail}` : ''}
            </span>
            <span className="set-identity__item">
              <Icon name="globe" size={13} /> 租户标识 <code className="mono">/{tenantSlug || '未设置'}</code>
            </span>
          </div>
        </div>
        <div className="page-head__actions">
          <a className="btn btn--outline" href="/download">
            <Icon name="download" size={14} /> 下载手机客户端
          </a>
          <a className="btn btn--outline" href={siteHref} target="_blank" rel="noreferrer">
            <Icon name="external" size={14} /> 打开网站与聊天组件
          </a>
        </div>
      </div>

      <div className="set-layout">
        <aside className="set-nav">
          <span className="set-nav__label">设置分组</span>
          <nav>
            {TABS.map((t) => (
              <button
                key={t.key}
                type="button"
                className={`set-nav__item ${tab === t.key ? 'is-active' : ''}`}
                onClick={() => setTab(t.key)}
              >
                <span className="set-nav__icon"><Icon name={t.icon} size={16} /></span>
                <span className="set-nav__text">
                  <strong>{t.label}</strong>
                  <small>{t.hint}</small>
                </span>
                {t.key === 'team' && <span className="set-nav__num mono">{team.length}</span>}
                {t.key === 'canned' && <span className="set-nav__num mono">{canned.length}</span>}
                {t.key === 'websites' && <span className="set-nav__num mono">{webList.length}</span>}
                {t.key === 'products' && <span className="set-nav__num mono">{(boot.products || []).length}</span>}
              </button>
            ))}
          </nav>
          <div className="set-nav__foot">
            <span className="set-nav__foot-mark"><Icon name="leaf" size={15} /></span>
            <p>工作区与外观保存在本机数据库；AI Key、SMTP 密码与 Ypay 商户私钥加密保存，仅在测试、发信或发起支付时访问外部服务。</p>
          </div>
        </aside>

        <div className="set-content">
          {tab === 'general' && (
            <>
              <section className="card set-card">
                <div className="set-card__head">
                  <div>
                    <span className="eyebrow">Workspace</span>
                    <h3>工作区资料</h3>
                    <p>这些信息会出现在网站聊天组件、分享链接与团队工作台中。</p>
                  </div>
                  <span className="set-card__mark"><Icon name="building" size={18} /></span>
                </div>
                <div className="form-grid set-form">
                  <label className="field">
                    <span className="field__label">工作区名称</span>
                    <input
                      className="input"
                      type="text"
                      value={wsForm.name}
                      maxLength={40}
                      onChange={(e) => setWsForm({ ...wsForm, name: e.target.value })}
                      placeholder="例如：野径咖啡"
                    />
                    <span className="field__hint">显示在侧边栏、网站聊天顶部与系统通知中。</span>
                  </label>
                  <label className="field">
                    <span className="field__label">工作区地址</span>
                    <span className="set-slug">
                      <span className="set-slug__prefix mono">moss.chat/</span>
                      <input
                        className="input"
                        type="text"
                        value={wsForm.slug}
                        maxLength={40}
                        onChange={(e) => setWsForm({ ...wsForm, slug: e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '-') })}
                        placeholder="wildway-coffee"
                      />
                    </span>
                    <span className="field__hint">仅支持小写字母、数字与连字符。</span>
                  </label>
                  <label className="field field--full">
                    <span className="field__label">一句话介绍</span>
                    <input
                      className="input"
                      type="text"
                      value={wsForm.description}
                      maxLength={120}
                      onChange={(e) => setWsForm({ ...wsForm, description: e.target.value })}
                      placeholder="你们在做什么？"
                    />
                    <span className="field__hint">最多 120 字，会展示在网站与分享卡片上。</span>
                  </label>
                  <label className="field">
                    <span className="field__label">所在时区</span>
                    <select className="select" value={wsForm.timezone} onChange={(e) => setWsForm({ ...wsForm, timezone: e.target.value })}>
                      {TIMEZONES.map((tz) => <option key={tz.value} value={tz.value}>{tz.label}</option>)}
                    </select>
                    <span className="field__hint">用于报表日期与工作时间判断。</span>
                  </label>
                  <label className="field">
                    <span className="field__label">界面语言</span>
                    <select className="select" value={wsForm.language} onChange={(e) => setWsForm({ ...wsForm, language: e.target.value })}>
                      {LANGUAGES.map((lang) => <option key={lang} value={lang}>{lang}</option>)}
                    </select>
                  </label>
                  <label className="field field--full">
                    <span className="field__label">回复时间承诺</span>
                    <input
                      className="input"
                      type="text"
                      value={wsForm.replyTime}
                      maxLength={40}
                      onChange={(e) => setWsForm({ ...wsForm, replyTime: e.target.value })}
                      placeholder="通常 1 分钟内回复"
                    />
                    <span className="field__hint">用于网站聊天组件里的「在线 · 回复时间」提示。</span>
                  </label>
                </div>
                <div className="set-card__foot">
                  <span className={`set-status ${wsDirty ? 'is-dirty' : ''}`}>
                    <i />{wsDirty ? '有尚未保存的更改' : '所有更改已保存'}
                  </span>
                  <button type="button" className="btn btn--primary" onClick={saveWorkspace} disabled={!wsDirty || saving === 'workspace'}>
                    <Icon name="save" size={14} /> {saving === 'workspace' ? '保存中…' : '保存工作区设置'}
                  </button>
                </div>
              </section>

              <section className="card set-card">
                <div className="set-card__head">
                  <div>
                    <span className="eyebrow">Notifications</span>
                    <h3>通知偏好</h3>
                    <p>重要消息别错过，但也不必被打扰。开关会立即生效。</p>
                  </div>
                  <span className="set-card__mark"><Icon name="bell" size={18} /></span>
                </div>
                <div className="set-notify">
                  <div className="set-notify__row">
                    <span className="set-notify__icon"><Icon name="message" size={16} /></span>
                    <div className="set-notify__text">
                      <strong>桌面通知</strong>
                      <span>有新对话或客户回复时，在浏览器弹出提醒。</span>
                    </div>
                    <Toggle
                      checked={notifyForm.desktop}
                      onChange={() => toggleNotify('desktop')}
                      label="桌面通知"
                      disabled={saving === 'notifications'}
                    />
                  </div>
                  <div className="set-notify__row">
                    <span className="set-notify__icon"><Icon name="mail" size={16} /></span>
                    <div className="set-notify__text">
                      <strong>每日邮件摘要</strong>
                      <span>每天上午 9:00 发送前一天的对话与满意度小结。</span>
                    </div>
                    <Toggle
                      checked={notifyForm.emailDigest}
                      onChange={() => toggleNotify('emailDigest')}
                      label="每日邮件摘要"
                      disabled={saving === 'notifications'}
                    />
                  </div>
                </div>
                <div className="set-card__foot set-card__foot--muted">
                  <span className={`set-status ${notifyDirty ? 'is-dirty' : ''}`}><i />{notifyDirty ? '保存中…' : '通知偏好已同步'}</span>
                  <span className="set-hint"><Icon name="info" size={13} /> 开关保存在服务端；邮件摘要需在「邮件」中配置 SMTP 后才会实际送出。</span>
                </div>
              </section>

              <MobilePushSettings />

              <section className="card set-card set-account">
                <div className="set-card__head">
                  <div>
                    <span className="eyebrow">Account</span>
                    <h3>当前账号</h3>
                    <p>你正以这个身份登录，工作区内的成员、角色与通知都关联到该账号。</p>
                  </div>
                  <span className="set-card__mark"><Icon name="shield" size={18} /></span>
                </div>
                <div className="set-account__row">
                  <Avatar name={accountName || '访客'} color={accountColor} size={48} />
                  <div className="set-account__info">
                    <strong>
                      {accountName || '未获取账号名称'}
                      {accountRole && <span className="tag tag--outline set-account__role">{accountRole}</span>}
                    </strong>
                    <span className="set-account__line"><Icon name="mail" size={13} /> {accountEmail || '未获取账号邮箱'}</span>
                    <span className="set-account__line">
                      <Icon name="globe" size={13} /> 租户标识 <code className="mono">/{tenantSlug || '—'}</code>
                      {tenantName ? <span className="set-account__tenant-name">· {tenantName}</span> : null}
                    </span>
                  </div>
                  <button type="button" className="btn btn--outline set-account__logout" onClick={logout} disabled={busy === 'logout'}>
                    <Icon name="arrowRight" size={14} /> {busy === 'logout' ? '正在退出…' : '退出登录'}
                  </button>
                </div>
                <div className="set-card__foot set-card__foot--muted">
                  <span className="set-hint"><Icon name="info" size={13} /> 退出后需要重新登录才能进入工作区。</span>
                  <span className="mono set-account__id">{authUser.id ? `USER · ${authUser.id}` : `MEMBER · ${authMember.id || '—'}`}</span>
                </div>
              </section>

              <section className="card set-card">
                <div className="set-card__head">
                  <div>
                    <span className="eyebrow">Account Security</span>
                    <h3>账号资料与密码</h3>
                    <p>修改登录邮箱、显示姓名与登录密码。邮箱变更后，下次请使用新邮箱登录。</p>
                  </div>
                  <span className="set-card__mark"><Icon name="edit" size={18} /></span>
                </div>
                <form className="form-grid set-form" onSubmit={saveProfile}>
                  <label className="field">
                    <span className="field__label">姓名</span>
                    <input
                      className="input"
                      type="text"
                      value={profileForm.name}
                      maxLength={40}
                      onChange={(e) => setProfileForm({ ...profileForm, name: e.target.value })}
                      disabled={profileBusy}
                      placeholder="你的姓名"
                    />
                  </label>
                  <label className="field">
                    <span className="field__label">登录邮箱</span>
                    <input
                      className="input"
                      type="email"
                      value={profileForm.email}
                      onChange={(e) => setProfileForm({ ...profileForm, email: e.target.value })}
                      disabled={profileBusy}
                      autoComplete="email"
                      placeholder="you@example.com"
                    />
                    <span className="field__hint">仅用于登录与账号恢复，不会展示给访客。</span>
                  </label>
                  <div className="field field--full">
                    <button type="submit" className="btn btn--primary" disabled={profileBusy}>
                      <Icon name="save" size={14} /> {profileBusy ? '保存中…' : '保存账号资料'}
                    </button>
                  </div>
                </form>
              </section>

              <section className="card set-card">
                <div className="set-card__head">
                  <div>
                    <span className="eyebrow">Password</span>
                    <h3>修改登录密码</h3>
                    <p>改密成功后，其他设备上的旧登录会失效，当前设备保持登录。</p>
                  </div>
                  <span className="set-card__mark"><Icon name="shield" size={18} /></span>
                </div>
                <form className="form-grid set-form" onSubmit={changePassword}>
                  <label className="field">
                    <span className="field__label">当前密码</span>
                    <input
                      className="input"
                      type="password"
                      value={pwForm.current}
                      onChange={(e) => setPwForm({ ...pwForm, current: e.target.value })}
                      disabled={pwBusy}
                      autoComplete="current-password"
                      placeholder="输入当前密码"
                    />
                  </label>
                  <label className="field">
                    <span className="field__label">新密码</span>
                    <input
                      className="input"
                      type="password"
                      value={pwForm.next}
                      onChange={(e) => setPwForm({ ...pwForm, next: e.target.value })}
                      disabled={pwBusy}
                      autoComplete="new-password"
                      placeholder="至少 8 位"
                    />
                    <span className="field__hint">至少 8 位，建议混合大小写字母、数字与符号。</span>
                  </label>
                  <label className="field">
                    <span className="field__label">确认新密码</span>
                    <input
                      className="input"
                      type="password"
                      value={pwForm.confirm}
                      onChange={(e) => setPwForm({ ...pwForm, confirm: e.target.value })}
                      disabled={pwBusy}
                      autoComplete="new-password"
                      placeholder="再输入一次新密码"
                    />
                  </label>
                  <div className="field field--full">
                    <button type="submit" className="btn btn--primary" disabled={pwBusy}>
                      <Icon name="save" size={14} /> {pwBusy ? '更新中…' : '更新登录密码'}
                    </button>
                  </div>
                </form>
              </section>

              {boot.isDemoTenant && (
              <section className="card set-card set-danger">
                <div className="set-card__head">
                  <div>
                    <span className="eyebrow">Demo Data</span>
                    <h3>演示数据</h3>
                    <p>想重新体验一遍？重置会清空当前工作区的所有对话与修改，恢复初始示例。</p>
                  </div>
                  <span className="set-card__mark set-card__mark--danger"><Icon name="refresh" size={18} /></span>
                </div>
                <div className="set-danger__row">
                  <span className="set-danger__note">
                    <Icon name="shield" size={15} /> 重置后无法撤销，建议先确认没有重要记录。
                  </span>
                  <button type="button" className="btn btn--danger btn--sm" onClick={resetDemo} disabled={saving === 'reset'}>
                    <Icon name="refresh" size={14} /> {saving === 'reset' ? '正在重置…' : '重置全部演示数据'}
                  </button>
                </div>
              </section>
              )}
            </>
          )}

          {tab === 'widget' && (
            <div className="set-widget-grid">
              <section className="card set-card">
                <div className="set-card__head">
                  <div>
                    <span className="eyebrow">Live Chat Widget</span>
                    <h3>聊天组件外观</h3>
                    <p>访客在网站上看到的第一眼。颜色、开场白与快捷问题，都可以在这里调整。</p>
                  </div>
                  <span className="set-card__mark"><Icon name="message" size={18} /></span>
                </div>
                <div className="form-grid set-form">
                  <div className="field">
                    <span className="field__label">主色</span>
                    <div className="set-color">
                      <input
                        type="color"
                        className="set-color__picker"
                        aria-label="选择主色"
                        value={/^#[0-9a-fA-F]{6}$/.test(widgetForm.color) ? widgetForm.color : COLOR_FALLBACK.color}
                        onChange={(e) => setWidgetForm({ ...widgetForm, color: e.target.value.toUpperCase() })}
                      />
                      <input
                        className="input mono"
                        type="text"
                        value={widgetForm.color}
                        maxLength={7}
                        onChange={(e) => setWidgetForm({ ...widgetForm, color: e.target.value })}
                        onBlur={() => normalizeColor('color')}
                        placeholder="#1F4D3E"
                      />
                    </div>
                    <span className="field__hint">用于聊天面板顶部与发送按钮，建议与品牌色一致。</span>
                  </div>
                  <div className="field">
                    <span className="field__label">点缀色</span>
                    <div className="set-color">
                      <input
                        type="color"
                        className="set-color__picker"
                        aria-label="选择点缀色"
                        value={/^#[0-9a-fA-F]{6}$/.test(widgetForm.accent) ? widgetForm.accent : COLOR_FALLBACK.accent}
                        onChange={(e) => setWidgetForm({ ...widgetForm, accent: e.target.value.toUpperCase() })}
                      />
                      <input
                        className="input mono"
                        type="text"
                        value={widgetForm.accent}
                        maxLength={7}
                        onChange={(e) => setWidgetForm({ ...widgetForm, accent: e.target.value })}
                        onBlur={() => normalizeColor('accent')}
                        placeholder="#E86745"
                      />
                    </div>
                    <span className="field__hint">用于在线状态点、标签与高亮细节。</span>
                  </div>
                  <label className="field field--full">
                    <span className="field__label">面板欢迎语</span>
                    <input
                      className="input"
                      type="text"
                      value={widgetForm.greeting}
                      maxLength={80}
                      onChange={(e) => setWidgetForm({ ...widgetForm, greeting: e.target.value })}
                      placeholder="嗨，需要帮你挑一支豆子吗？"
                    />
                  </label>
                  <label className="field">
                    <span className="field__label">助手名字</span>
                    <input
                      className="input"
                      type="text"
                      value={widgetForm.introTitle}
                      maxLength={40}
                      onChange={(e) => setWidgetForm({ ...widgetForm, introTitle: e.target.value })}
                      placeholder="嗨，我是小野"
                    />
                  </label>
                  <label className="field">
                    <span className="field__label">助手简介</span>
                    <input
                      className="input"
                      type="text"
                      value={widgetForm.introText}
                      maxLength={160}
                      onChange={(e) => setWidgetForm({ ...widgetForm, introText: e.target.value })}
                      placeholder="在线助手，通常 1 分钟内回复。"
                    />
                  </label>
                  <div className="field field--full">
                    <span className="field__label">快捷问题</span>
                    <div className="set-replies">
                      {(widgetForm.quickReplies.length ? widgetForm.quickReplies : []).map((reply, i) => (
                        <div key={i} className="set-reply">
                          <span className="set-reply__num mono">{String(i + 1).padStart(2, '0')}</span>
                          <input
                            className="input"
                            type="text"
                            value={reply}
                            maxLength={24}
                            placeholder="例如：推荐一支手冲豆"
                            onChange={(e) => updateReply(i, e.target.value)}
                          />
                          <button
                            type="button"
                            className="icon-btn icon-btn--danger icon-btn--sm"
                            aria-label={`移除快捷问题 ${i + 1}`}
                            onClick={() => removeReply(i)}
                          >
                            <Icon name="x" size={14} />
                          </button>
                        </div>
                      ))}
                      {widgetForm.quickReplies.length < 4 && (
                        <button type="button" className="set-reply-add" onClick={addReply}>
                          <Icon name="plus" size={14} /> 添加快捷问题（{widgetForm.quickReplies.length}/4）
                        </button>
                      )}
                      {!widgetForm.quickReplies.length && (
                        <span className="field__hint">还没有快捷问题，添加后访客可以一键发起咨询。</span>
                      )}
                    </div>
                  </div>
                  <label className="field field--full">
                    <span className="field__label">自动回复</span>
                    <textarea
                      className="textarea"
                      rows={3}
                      value={widgetForm.autoReply}
                      maxLength={220}
                      onChange={(e) => setWidgetForm({ ...widgetForm, autoReply: e.target.value })}
                      placeholder="收到，已把你的消息转给客服伙伴，通常 1 分钟内回复。"
                    />
                    <span className="field__hint">访客创建新对话后，600 毫秒后自动出现的第一条回复。</span>
                  </label>
                  <label className="field field--full">
                    <span className="field__label">离线留言提示</span>
                    <textarea
                      className="textarea"
                      rows={2}
                      value={widgetForm.offlineText}
                      maxLength={160}
                      onChange={(e) => setWidgetForm({ ...widgetForm, offlineText: e.target.value })}
                      placeholder="现在是非工作时间，留言后我们会在次日上午回复你。"
                    />
                  </label>
                  <div className="field field--full set-branding-row">
                    <div>
                      <span className="field__label">显示「技术支持」标识</span>
                      <span className="field__hint">在聊天面板底部显示 Moss Desk 的小标识，关闭后只保留你们的品牌。</span>
                    </div>
                    <Toggle
                      checked={widgetForm.showBranding}
                      onChange={() => setWidgetForm({ ...widgetForm, showBranding: !widgetForm.showBranding })}
                      label="在组件底部显示 Moss Desk 标识"
                    />
                  </div>
                </div>
                <div className="set-card__foot">
                  <span className={`set-status ${widgetDirty ? 'is-dirty' : ''}`}>
                    <i />{widgetDirty ? '有尚未保存的更改' : '所有更改已保存'}
                  </span>
                  <div className="set-card__actions">
                    <button type="button" className="btn btn--ghost" onClick={() => setWidgetForm(pickWidget(widget))} disabled={!widgetDirty || saving === 'widget'}>
                      放弃更改
                    </button>
                    <button type="button" className="btn btn--primary" onClick={saveWidget} disabled={!widgetDirty || saving === 'widget'}>
                      <Icon name="save" size={14} /> {saving === 'widget' ? '保存中…' : '保存组件设置'}
                    </button>
                  </div>
                </div>
              </section>

              <aside className="set-preview-wrap">
                <div className="set-preview__head">
                  <span className="eyebrow">Live Preview</span>
                  <a className="set-preview__link" href={siteHref} target="_blank" rel="noreferrer">
                    打开完整网站 <Icon name="arrowUpRight" size={13} />
                  </a>
                </div>
                <div
                  className="set-preview"
                  style={{ '--pw-color': /^#[0-9a-fA-F]{6}$/.test(widgetForm.color) ? widgetForm.color : COLOR_FALLBACK.color, '--pw-accent': /^#[0-9a-fA-F]{6}$/.test(widgetForm.accent) ? widgetForm.accent : COLOR_FALLBACK.accent }}
                >
                  <div className="set-preview__site">
                    <span className="set-preview__site-mark"><Icon name="leaf" size={14} /> 野径咖啡</span>
                    <span className="set-preview__site-nav">咖啡豆 · 冲煮 · 关于</span>
                  </div>
                  <div className="set-preview__panel">
                    <div className="set-preview__panel-head">
                      <span className="set-preview__avatar"><Icon name="coffee" size={18} /></span>
                      <div>
                        <strong>{widgetForm.introTitle || '在线助手'}</strong>
                        <span><i className="set-preview__dot" />在线 · {ws.replyTime || '通常 1 分钟内回复'}</span>
                      </div>
                      <Icon name="x" size={15} />
                    </div>
                    <div className="set-preview__panel-body">
                      <div className="set-preview__bubble">
                        {widgetForm.greeting || '你好，有什么可以帮你？'}
                      </div>
                      {cleanReplies(widgetForm.quickReplies).length > 0 && (
                        <div className="set-preview__chips">
                          {cleanReplies(widgetForm.quickReplies).map((q) => <span key={q}>{q}</span>)}
                        </div>
                      )}
                      <div className="set-preview__typing"><i /><i /><i /></div>
                    </div>
                    <div className="set-preview__panel-foot">
                      <span>输入消息…</span>
                      <b><Icon name="send" size={13} /></b>
                    </div>
                  </div>
                </div>
                <p className="set-preview__hint">
                  <Icon name="info" size={13} /> 预览使用的是当前表单中的颜色与文案，保存后网站组件会同步更新。实际效果请以右下角悬浮组件为准。
                </p>
              </aside>
            </div>
          )}

          {tab === 'ai' && (
            <>
              <section className="card set-card">
                <div className="set-card__head">
                  <div>
                    <span className="eyebrow">AI Assistant</span>
                    <h3>AI 助手</h3>
                    <p>为收件箱接入自动回复与回复建议。API Key 会加密保存在服务端，页面只显示是否已保存，不会回显明文。</p>
                  </div>
                  <span className="set-card__mark"><Icon name="sparkles" size={18} /></span>
                </div>
                <div className="form-grid set-form">
                  <label className="field">
                    <span className="field__label">服务商</span>
                    <select className="select" value={aiForm.provider} onChange={(e) => setAiForm({ ...aiForm, provider: e.target.value })}>
                      {AI_PROVIDERS.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
                    </select>
                    <span className="field__hint">{AI_PROVIDERS.find((p) => p.value === aiForm.provider)?.hint}</span>
                  </label>
                  <label className="field">
                    <span className="field__label">模型</span>
                    <input
                      className="input"
                      type="text"
                      value={aiForm.model}
                      placeholder={aiForm.provider === 'anthropic' ? 'claude-3-5-sonnet-latest' : (aiForm.provider === 'openai' ? 'gpt-4o-mini' : 'local-rule')}
                      onChange={(e) => setAiForm({ ...aiForm, model: e.target.value })}
                    />
                    <span className="field__hint">留空使用服务商默认模型；本地规则模式可忽略。</span>
                  </label>
                  <label className="field field--full">
                    <span className="field__label">Base URL <small>（选填，兼容代理 / 自建网关）</small></span>
                    <input
                      className="input mono"
                      type="text"
                      value={aiForm.baseUrl}
                      placeholder={aiForm.provider === 'anthropic' ? 'https://api.anthropic.com' : 'https://api.openai.com/v1'}
                      onChange={(e) => setAiForm({ ...aiForm, baseUrl: e.target.value })}
                    />
                    <span className="field__hint">仅 OpenAI 兼容与 Anthropic 服务商使用；留空使用官方地址。</span>
                  </label>
                  <div className="field field--full">
                    <span className="field__label">API Key <small>已保存时留空不覆盖</small></span>
                    <SecretInput
                      value={aiKey}
                      onChange={(value) => { setAiKey(value); if (value) setAiClear(false); }}
                      placeholder={aiKeyPlaceholder}
                      autoComplete="new-password"
                    />
                    <SecretState
                      set={aiForm.apiKeySet}
                      clearing={aiClear}
                      onClear={() => { setAiClear(true); setAiKey(''); }}
                      onCancelClear={() => setAiClear(false)}
                      emptyText="尚未保存 API Key"
                      envText={aiForm.source === 'env' && !aiForm.apiKeySet ? '由环境变量提供' : ''}
                      setLabel="已保存 API Key"
                      clearLabel="清除 API Key"
                    />
                  </div>
                  {aiForm.provider !== 'local' && !aiForm.apiKeySet && aiForm.source !== 'env' && !aiKey.trim() && (
                    <div className="field field--full">
                      <p className="set-inline-note set-inline-note--warn">
                        <Icon name="info" size={14} />
                        <span>未配置 API Key：运行时将自动回退到本地规则引擎，不会调用外部模型；保存 Key 后才会使用 {providerLabel(aiForm.provider)}。</span>
                      </p>
                    </div>
                  )}
                  <label className="field field--full">
                    <span className="field__label">系统提示词 <small>（System Prompt）</small></span>
                    <textarea
                      className="textarea"
                      rows={4}
                      value={aiForm.systemPrompt}
                      maxLength={2000}
                      placeholder="你是一名耐心、专业的客服助手。回答要简洁、准确，不确定时建议转人工。"
                      onChange={(e) => setAiForm({ ...aiForm, systemPrompt: e.target.value })}
                    />
                    <span className="field__hint">{aiForm.systemPrompt.length} / 2000 · 告诉 AI 它的身份、语气与边界。</span>
                  </label>
                  <label className="field">
                    <span className="field__label">Temperature</span>
                    <input
                      className="input mono"
                      type="number"
                      min={0}
                      max={2}
                      step={0.1}
                      value={aiForm.temperature}
                      placeholder="0.4"
                      onChange={(e) => setAiForm({ ...aiForm, temperature: e.target.value })}
                    />
                    <span className="field__hint">0 ~ 2，越高回答越发散；默认 0.4。</span>
                  </label>
                  <label className="field">
                    <span className="field__label">最大输出 Token</span>
                    <input
                      className="input mono"
                      type="number"
                      min={50}
                      max={4000}
                      step={50}
                      value={aiForm.maxTokens}
                      placeholder="500"
                      onChange={(e) => setAiForm({ ...aiForm, maxTokens: e.target.value })}
                    />
                    <span className="field__hint">50 ~ 4000；默认 500。</span>
                  </label>
                  <div className="field field--full set-branding-row">
                    <div>
                      <span className="field__label">自动回复</span>
                      <span className="field__hint">
                        开启后，访客发来新消息时会自动生成一条 AI 回复；关闭时只保留手动测试能力。
                        {aiForm.autoReply && (aiForm.provider === 'local' || aiForm.apiKeySet || aiForm.source === 'env')
                          ? (aiForm.provider === 'local' ? ' 当前使用本地规则引擎生成。' : ' 当前使用所选模型生成。')
                          : ''}
                      </span>
                    </div>
                    <Toggle
                      checked={aiForm.autoReply}
                      onChange={() => setAiForm({ ...aiForm, autoReply: !aiForm.autoReply })}
                      label="AI 自动回复"
                    />
                  </div>
                </div>
                <div className="set-card__foot">
                  <span className={`set-status ${aiDirty ? 'is-dirty' : ''}`}><i />{aiDirty ? '有尚未保存的更改' : '所有更改已保存'}</span>
                  <div className="set-card__actions">
                    <button
                      type="button"
                      className="btn btn--ghost"
                      onClick={() => { setAiForm(pickAi(ai)); setAiKey(''); setAiClear(false); }}
                      disabled={!aiDirty || saving === 'ai'}
                    >
                      放弃更改
                    </button>
                    <button type="button" className="btn btn--primary" onClick={saveAi} disabled={!aiDirty || saving === 'ai'}>
                      <Icon name="save" size={14} /> {saving === 'ai' ? '保存中…' : '保存 AI 设置'}
                    </button>
                  </div>
                </div>
              </section>

              <section className="card set-card">
                <div className="set-card__head">
                  <div>
                    <span className="eyebrow">Connection Test</span>
                    <h3>测试 AI 连接</h3>
                    <p>用当前表单中的服务商、Base URL 与模型发送一条测试请求，尚未保存的 Key 也可以用于测试；不会修改已保存的设置。</p>
                  </div>
                  <span className="set-card__mark"><Icon name="bolt" size={18} /></span>
                </div>
                <div className="set-test__bar">
                  <div className="set-test__meta">
                    <span className="tag tag--outline"><Icon name="sparkles" size={12} /> {providerLabel(aiForm.provider)}</span>
                    {aiForm.model.trim() ? <span className="tag tag--outline mono">{aiForm.model.trim()}</span> : null}
                    <span className="set-hint">
                      {aiForm.provider === 'local'
                        ? '本地规则引擎会返回预置回复，不访问网络。'
                        : (aiKey.trim()
                          ? '将使用输入框中的新 Key 测试。'
                          : (aiForm.apiKeySet
                            ? '将使用已保存的 API Key 测试。'
                            : (aiForm.source === 'env'
                              ? '将使用环境变量中的 API Key 测试。'
                              : '未配置 Key，将回退本地规则引擎。')))}
                    </span>
                  </div>
                  <button type="button" className="btn btn--outline" onClick={testAi} disabled={aiTesting}>
                    <Icon name="play" size={14} /> {aiTesting ? '测试中…' : '测试 AI 连接'}
                  </button>
                </div>
                {aiTest && (
                  <div className={`set-test ${aiTest.ok ? 'is-ok' : 'is-error'}`} role="status">
                    <div className="set-test__head">
                      <span className="set-test__dot" />
                      <strong>{aiTest.ok ? '测试通过' : '测试失败'}</strong>
                      {aiTest.ok && (
                        <>
                          <span className="tag tag--lime">{providerLabel(aiTest.provider)}</span>
                          {aiTest.model ? <span className="tag tag--outline mono">{aiTest.model}</span> : null}
                          <span className="tag tag--outline mono">
                            {typeof aiTest.latencyMs === 'number' && Number.isFinite(aiTest.latencyMs) ? `${Math.round(aiTest.latencyMs)} ms` : '— ms'}
                          </span>
                        </>
                      )}
                    </div>
                    {aiTest.ok ? (
                      <p className="set-test__text">{aiTest.text || '（模型返回了空内容）'}</p>
                    ) : (
                      <p className="set-test__error">错误：{aiTest.error}</p>
                    )}
                  </div>
                )}
                <div className="set-card__foot set-card__foot--muted">
                  <span className="set-hint"><Icon name="info" size={13} /> 测试不会保存表单；确认效果后请点击上方「保存 AI 设置」。</span>
                  <span className="mono">POST · /api/integrations/ai/test</span>
                </div>
              </section>
            </>
          )}

          {tab === 'email' && (
            <>
              <section className="card set-card">
                <div className="set-card__head">
                  <div>
                    <span className="eyebrow">Email · SMTP</span>
                    <h3>发信邮箱</h3>
                    <p>用于发送邀请邮件、测试邮件与每日摘要。密码加密保存在服务端，页面只显示是否已保存。</p>
                  </div>
                  <span className="set-card__mark"><Icon name="mail" size={18} /></span>
                </div>
                <div className="form-grid set-form">
                  <div className="field field--full set-branding-row">
                    <div>
                      <span className="field__label">启用邮件发送</span>
                      <span className="field__hint">关闭后测试邮件与邀请邮件都不会真正发出，只会进入发件队列等待处理。</span>
                    </div>
                    <Toggle
                      checked={emailForm.enabled}
                      onChange={() => setEmailForm({ ...emailForm, enabled: !emailForm.enabled })}
                      label="启用邮件发送"
                    />
                  </div>
                  <label className="field">
                    <span className="field__label">SMTP 主机</span>
                    <input
                      className="input"
                      type="text"
                      value={emailForm.host}
                      placeholder="smtp.example.com"
                      onChange={(e) => setEmailForm({ ...emailForm, host: e.target.value })}
                    />
                    <span className="field__hint">例如 smtp.qq.com、smtp.exmail.qq.com 或自建邮件服务器。</span>
                  </label>
                  <label className="field">
                    <span className="field__label">端口</span>
                    <input
                      className="input mono"
                      type="number"
                      min={1}
                      max={65535}
                      value={emailForm.port}
                      placeholder="587"
                      onChange={(e) => setEmailForm({ ...emailForm, port: e.target.value })}
                    />
                    <span className="field__hint">常用 587（STARTTLS）或 465（SSL）。</span>
                  </label>
                  <div className="field field--full set-branding-row">
                    <div>
                      <span className="field__label">SSL / TLS 加密</span>
                      <span className="field__hint">465 端口通常需要开启；587 端口使用 STARTTLS 时保持关闭。</span>
                    </div>
                    <Toggle
                      checked={emailForm.secure}
                      onChange={() => setEmailForm({ ...emailForm, secure: !emailForm.secure })}
                      label="SSL / TLS 加密"
                    />
                  </div>
                  <label className="field">
                    <span className="field__label">SMTP 用户名</span>
                    <input
                      className="input"
                      type="text"
                      value={emailForm.user}
                      placeholder="name@example.com"
                      autoComplete="off"
                      onChange={(e) => setEmailForm({ ...emailForm, user: e.target.value })}
                    />
                    <span className="field__hint">通常是完整邮箱地址，部分服务商使用独立用户名。</span>
                  </label>
                  <div className="field">
                    <span className="field__label">SMTP 密码 / 授权码 <small>已保存时留空不修改</small></span>
                    <SecretInput
                      value={emailPass}
                      onChange={(value) => { setEmailPass(value); if (value) setEmailClear(false); }}
                      placeholder={emailForm.passSet ? '已保存密码，留空不修改' : '输入 SMTP 密码或授权码'}
                      autoComplete="new-password"
                    />
                    <SecretState
                      set={emailForm.passSet}
                      clearing={emailClear}
                      onClear={() => { setEmailClear(true); setEmailPass(''); }}
                      onCancelClear={() => setEmailClear(false)}
                      emptyText="尚未保存 SMTP 密码"
                      setLabel="已保存密码"
                      clearLabel="清除密码"
                    />
                  </div>
                  <label className="field">
                    <span className="field__label">发件人名称</span>
                    <input
                      className="input"
                      type="text"
                      value={emailForm.fromName}
                      placeholder="野径咖啡客服"
                      onChange={(e) => setEmailForm({ ...emailForm, fromName: e.target.value })}
                    />
                    <span className="field__hint">收件人看到的发件人显示名。</span>
                  </label>
                  <label className="field">
                    <span className="field__label">发件人邮箱</span>
                    <input
                      className="input"
                      type="email"
                      value={emailForm.fromEmail}
                      placeholder="hello@wildway.coffee"
                      onChange={(e) => setEmailForm({ ...emailForm, fromEmail: e.target.value })}
                    />
                    <span className="field__hint">需与 SMTP 账号匹配，否则容易被拒收。</span>
                  </label>
                  <label className="field field--full">
                    <span className="field__label">回复地址 <small>（选填）</small></span>
                    <input
                      className="input"
                      type="email"
                      value={emailForm.replyTo}
                      placeholder="support@wildway.coffee"
                      onChange={(e) => setEmailForm({ ...emailForm, replyTo: e.target.value })}
                    />
                    <span className="field__hint">客户回复邮件时会发送到该地址；留空则回复到发件人邮箱。</span>
                  </label>
                </div>
                <div className="set-card__foot">
                  <span className={`set-status ${emailDirty ? 'is-dirty' : ''}`}>
                    <i />{emailDirty ? '有尚未保存的更改' : (emailConfigured ? '所有更改已保存' : '已保存 · SMTP 尚未配置')}
                  </span>
                  <div className="set-card__actions">
                    <button
                      type="button"
                      className="btn btn--ghost"
                      onClick={() => { setEmailForm(pickEmail(email)); setEmailPass(''); setEmailClear(false); }}
                      disabled={!emailDirty || saving === 'email'}
                    >
                      放弃更改
                    </button>
                    <button type="button" className="btn btn--primary" onClick={saveEmail} disabled={!emailDirty || saving === 'email'}>
                      <Icon name="save" size={14} /> {saving === 'email' ? '保存中…' : '保存邮件设置'}
                    </button>
                  </div>
                </div>
              </section>

              <section className="card set-card">
                <div className="set-card__head">
                  <div>
                    <span className="eyebrow">Test Send</span>
                    <h3>测试发信</h3>
                    <p>使用已保存的 SMTP 配置发送一封测试邮件，确认参数可用。收件地址默认填当前登录账号。</p>
                  </div>
                  <span className="set-card__mark"><Icon name="send" size={18} /></span>
                </div>
                <div className="set-inline-form">
                  <label className="field set-inline-form__field">
                    <span className="field__label">收件邮箱</span>
                    <input
                      className="input"
                      type="email"
                      value={emailTestTo}
                      placeholder={accountEmail || 'name@example.com'}
                      onChange={(e) => setEmailTestTo(e.target.value)}
                    />
                  </label>
                  <button type="button" className="btn btn--primary" onClick={sendEmailTest} disabled={emailTesting}>
                    <Icon name="send" size={14} /> {emailTesting ? '发送中…' : '发送测试邮件'}
                  </button>
                </div>
                {!emailConfigured ? (
                  <p className="set-inline-note set-inline-note--warn">
                    <Icon name="info" size={14} />
                    <span>已保存的 SMTP 配置还不完整或未启用：测试发信可能失败，邀请邮件只会进入待发队列。请先填写 SMTP 主机与密码并保存。</span>
                  </p>
                ) : emailDirty ? (
                  <p className="set-inline-note">
                    <Icon name="info" size={14} />
                    <span>测试发信会使用已保存的 SMTP 配置；当前表单的修改尚未保存。</span>
                  </p>
                ) : null}
                {emailTest && (
                  <div className={`set-test ${emailTest.ok ? 'is-ok' : 'is-error'}`} role="status">
                    <div className="set-test__head">
                      <span className="set-test__dot" />
                      <strong>{emailTest.ok ? '测试邮件已发送' : '测试邮件发送失败'}</strong>
                      {emailTest.ok && emailTest.sentTo ? <span className="tag tag--lime">{emailTest.sentTo}</span> : null}
                    </div>
                    {emailTest.ok ? (
                      <p className="set-test__text">
                        {emailTest.messageId ? `Message ID：${emailTest.messageId}` : '请到收件箱查收发信结果；若未收到，请检查垃圾邮件或 SMTP 日志。'}
                      </p>
                    ) : (
                      <p className="set-test__error">错误：{emailTest.error}</p>
                    )}
                  </div>
                )}
              </section>

              <section className="card set-card">
                <div className="set-card__head">
                  <div>
                    <span className="eyebrow">Inbound</span>
                    <h3>入站邮件地址</h3>
                    <p>外部邮件服务把收到的客户邮件转发到这个 Webhook 地址，系统会将其转成收件箱会话。</p>
                  </div>
                  <span className="set-card__mark"><Icon name="inbox" size={18} /></span>
                </div>
                {inboundToken ? (
                  <>
                    <div className="set-linkbox">
                      <div className="set-linkbox__text">
                        <span className="set-linkbox__label"><Icon name="link" size={13} /> 入站 Webhook（POST JSON / 表单）</span>
                        <code className="set-linkbox__value mono">{inboundUrl}</code>
                      </div>
                      <button type="button" className="btn btn--outline btn--sm" onClick={() => copyText(inboundUrl, '入站地址已复制')}>
                        <Icon name="copy" size={13} /> 复制地址
                      </button>
                    </div>
                    <p className="set-hint set-hint--block">
                      <Icon name="info" size={13} /> 请求体支持 from / fromName / subject / text / html 字段；请在邮件服务中把收件转发到该地址，并妥善保管，勿公开。
                    </p>
                  </>
                ) : (
                  <p className="set-inline-note">
                    <Icon name="info" size={14} />
                    <span>当前未获取入站 Token。保存邮件设置或刷新页面后会显示完整地址。</span>
                  </p>
                )}
              </section>

              <section className="card set-card set-outbox">
                <div className="set-card__head">
                  <div>
                    <span className="eyebrow">Outbox</span>
                    <h3>发件记录</h3>
                    <p>最近 20 封邮件的发送状态。未配置 SMTP 时邮件会停留在「排队中」。</p>
                  </div>
                  <div className="set-outbox__actions">
                    <span className="tag tag--outline mono">{outbox.items.length} / 20</span>
                    <button type="button" className="btn btn--outline btn--sm" onClick={() => loadOutbox()} disabled={outbox.loading}>
                      <Icon name="refresh" size={13} /> {outbox.loading ? '刷新中…' : '刷新'}
                    </button>
                  </div>
                </div>
                {outbox.loaded && outbox.configured === false && (
                  <p className="set-inline-note set-inline-note--warn">
                    <Icon name="info" size={14} />
                    <span>尚未配置可用的 SMTP 服务，新邮件会显示为「排队中」；配置并保存后会按队列顺序尝试发送。</span>
                  </p>
                )}
                <div className="set-outbox__list">
                  {outbox.loading && !outbox.items.length ? (
                    <p className="set-hint set-hint--block">正在加载发件记录…</p>
                  ) : outbox.error ? (
                    <p className="set-inline-note set-inline-note--error">
                      <Icon name="info" size={14} />
                      <span>{outbox.error}，请点击右上角「刷新」重试。</span>
                    </p>
                  ) : outbox.items.length ? (
                    outbox.items.map((item) => {
                      const st = OUTBOX_STATUS[String(item.status || '').toLowerCase()] || { label: item.status || '未知', cls: 'unknown' };
                      return (
                        <div className="set-outbox__row" key={item.id}>
                          <div className="set-outbox__main">
                            <strong title={item.subject || '（无主题）'}>{item.subject || '（无主题）'}</strong>
                            <span className="set-outbox__meta">
                              <span>收件人 {item.to || '—'}</span>
                              <span className="mono">{formatOutboxTime(item.created_at)}</span>
                              {item.status === 'sent' && item.sent_at ? <span>送达 {formatOutboxTime(item.sent_at)}</span> : null}
                            </span>
                            {item.error ? <span className="set-outbox__error">错误：{item.error}</span> : null}
                          </div>
                          <span className={`outbox-tag outbox-tag--${st.cls}`}>{st.label}</span>
                        </div>
                      );
                    })
                  ) : (
                    <p className="set-hint set-hint--block">还没有发件记录。点击「发送测试邮件」或邀请团队成员后会出现在这里。</p>
                  )}
                </div>
                <div className="set-card__foot set-card__foot--muted">
                  <span className="set-hint"><Icon name="info" size={13} /> 发件状态来自服务端发件队列；失败时可在错误信息中查看原因。</span>
                  <span className="mono">OUTBOX · LAST 20</span>
                </div>
              </section>
            </>
          )}

          {tab === 'billing' && (
            <>
              <section className="card set-card">
                <div className="set-card__head">
                  <div>
                    <span className="eyebrow">Billing · Ypay</span>
                    <h3>客服收款（Ypay）</h3>
                    <p>配置 Ypay 商户后，客服可以在聊天窗口向客户发送商品订单；客户在 Ypay 收银台完成支付，结果会同步到聊天窗口与订单后台。</p>
                  </div>
                  <span className="set-card__mark"><Icon name="cart" size={18} /></span>
                </div>
                <div className="form-grid set-form">
                  <div className="field field--full set-branding-row">
                    <div>
                      <span className="field__label">启用 Ypay 在线收款</span>
                      <span className="field__hint">关闭后无法在聊天窗口发送商品订单；已发出的订单仍会继续查询支付结果。</span>
                    </div>
                    <Toggle
                      checked={billingForm.enabled}
                      onChange={() => setBillingForm({ ...billingForm, enabled: !billingForm.enabled })}
                      label="启用 Ypay 在线收款"
                    />
                  </div>
                  <div className="field field--full">
                    <span className="field__label">当前收款状态</span>
                    <div className="set-mode-row">
                      <span className={`tag ${ypayReady ? 'tag--lime' : 'tag--outline'}`}>
                        <Icon name="shield" size={12} /> {billingModeLabel}
                      </span>
                      <span className="set-hint">
                        {!billingEnabled
                          ? '收款已停用，聊天窗口暂不能发送商品订单'
                          : (ypayConfigured
                            ? '商户号、私钥与平台公钥均已就绪，可发送在线支付订单'
                            : '尚缺商户配置，请填写商户号与商户私钥并保存（平台公钥会自动获取）')}
                      </span>
                    </div>
                  </div>
                  <label className="field">
                    <span className="field__label">Ypay 商户号</span>
                    <input
                      className="input mono"
                      type="text"
                      value={billingForm.ypayPid}
                      maxLength={40}
                      autoComplete="off"
                      spellCheck={false}
                      onChange={(e) => setBillingForm({ ...billingForm, ypayPid: e.target.value })}
                      placeholder="例如 2001"
                    />
                    <span className="field__hint">在 Ypay 商户后台获取的商户编号（PID）。</span>
                  </label>
                  <label className="field">
                    <span className="field__label">商户显示名称 <small>可选</small></span>
                    <input
                      className="input"
                      type="text"
                      value={billingForm.ypayMerchantName}
                      maxLength={80}
                      onChange={(e) => setBillingForm({ ...billingForm, ypayMerchantName: e.target.value })}
                      placeholder="例如：客服收款"
                    />
                    <span className="field__hint">仅用于后台识别，不会展示给客户。</span>
                  </label>
                  <label className="field field--full">
                    <span className="field__label">Ypay 网关地址 <small>留空使用默认网关</small></span>
                    <input
                      className="input mono"
                      type="url"
                      value={billingForm.ypayGateway}
                      maxLength={200}
                      autoComplete="off"
                      spellCheck={false}
                      onChange={(e) => setBillingForm({ ...billingForm, ypayGateway: e.target.value })}
                      placeholder={YPAY_DEFAULT_GATEWAY}
                    />
                    <span className="field__hint">如无特殊要求保持默认 <code className="mono">https://ypay.rust.eu.org</code> 即可。</span>
                  </label>
                  <div className="field field--full">
                    <span className="field__label">Ypay 商户私钥 <small>PEM · 已保存时留空不修改</small></span>
                    <SecretInput
                      value={billingSecret}
                      onChange={(value) => { setBillingSecret(value); if (value) setBillingClearSecret(false); }}
                      placeholder={billingForm.ypayPrivateKeySet ? '已保存，留空不修改（-----BEGIN PRIVATE KEY-----）' : '粘贴商户私钥 PEM（-----BEGIN PRIVATE KEY----- ...）'}
                    />
                    <SecretState
                      set={billingForm.ypayPrivateKeySet}
                      clearing={billingClearSecret}
                      onClear={() => { setBillingClearSecret(true); setBillingSecret(''); }}
                      onCancelClear={() => setBillingClearSecret(false)}
                      emptyText="尚未保存商户私钥，保存后会加密存储"
                      setLabel="已保存商户私钥（加密存储）"
                      clearLabel="清除商户私钥"
                    />
                    <span className="field__hint">私钥仅保存在服务端并加密存储，用于给 Ypay 下单与查单请求签名；支持 PKCS#8 与 PKCS#1 格式。</span>
                  </div>
                  <div className="field field--full">
                    <span className="field__label">Ypay 平台公钥 <small>用于验证回调签名</small></span>
                    <div className="ypay-platform-key">
                      <span className={`ypay-platform-key__state ${ypayPlatformKeySet && !billingClearPlatformKey ? 'is-set' : 'is-empty'}`}>
                        <Icon name={ypayPlatformKeySet && !billingClearPlatformKey ? 'shield' : 'info'} size={14} />
                        {billingClearPlatformKey
                          ? '保存后将清除已保存的平台公钥'
                          : (ypayPlatformKeySet
                            ? <>已保存 · 指纹 <code className="mono">{billing.ypayPlatformKeyFingerprint || '—'}</code></>
                            : '尚未保存；填写商户号与私钥后保存时会自动从 Ypay 网关获取')}
                      </span>
                      <div className="ypay-platform-key__actions">
                        <button
                          type="button"
                          className="btn btn--outline btn--sm"
                          onClick={() => { setBillingRefreshKey(true); setBillingClearPlatformKey(false); }}
                          disabled={billingRefreshKey}
                        >
                          <Icon name="refresh" size={13} /> {billingRefreshKey ? '保存时将重新获取' : '重新获取平台公钥'}
                        </button>
                        {ypayPlatformKeySet && !billingClearPlatformKey ? (
                          <button
                            type="button"
                            className="btn btn--ghost btn--sm"
                            onClick={() => { setBillingClearPlatformKey(true); setBillingRefreshKey(false); }}
                          >
                            <Icon name="trash" size={13} /> 清除
                          </button>
                        ) : null}
                      </div>
                    </div>
                    <span className="field__hint">保存后若缺少平台公钥，服务端会自动从网关拉取并保存；点击「重新获取平台公钥」会在保存时强制刷新。</span>
                  </div>
                </div>
                <div className="set-card__foot">
                  <span className={`set-status ${billingDirty ? 'is-dirty' : ''}`}><i />{billingDirty ? '有尚未保存的更改' : '所有更改已保存'}</span>
                  <div className="set-card__actions">
                    <button
                      type="button"
                      className="btn btn--ghost"
                      onClick={() => {
                        setBillingForm(pickBilling(billing));
                        setBillingSecret('');
                        setBillingClearSecret(false);
                        setBillingClearPlatformKey(false);
                        setBillingRefreshKey(false);
                      }}
                      disabled={!billingDirty || saving === 'billing'}
                    >
                      放弃更改
                    </button>
                    <button type="button" className="btn btn--primary" onClick={saveBilling} disabled={!billingDirty || saving === 'billing'}>
                      <Icon name="save" size={14} /> {saving === 'billing' ? '保存中…' : '保存 Ypay 设置'}
                    </button>
                  </div>
                </div>
              </section>

              <section className="card set-card">
                <div className="set-card__head">
                  <div>
                    <span className="eyebrow">Notify &amp; Test</span>
                    <h3>回调地址与连接测试</h3>
                    <p>将异步通知地址填到 Ypay 商户后台；支付完成后 Ypay 会回调这里，同时服务端在客户返回与轮询时主动查单，双重确认订单状态。</p>
                  </div>
                  <span className="set-card__mark"><Icon name="link" size={18} /></span>
                </div>
                <div className="set-linkbox">
                  <div className="set-linkbox__text">
                    <span className="set-linkbox__label"><Icon name="link" size={13} /> Ypay 异步通知地址（notify_url · POST）</span>
                    <code className="set-linkbox__value mono">{ypayWebhookUrl}</code>
                  </div>
                  <button type="button" className="btn btn--outline btn--sm" onClick={() => copyText(ypayWebhookUrl, '回调地址已复制')}>
                    <Icon name="copy" size={13} /> 复制地址
                  </button>
                </div>
                <p className="set-hint set-hint--block">
                  <Icon name="info" size={13} /> 回调与主动查单都会校验 Ypay 签名与金额；即使未配置异步通知，聊天窗口在客户支付后也会同步订单状态。
                </p>
                <div className="set-test__bar">
                  <div className="set-test__meta">
                    <strong className="set-test__label">测试 Ypay 连接</strong>
                    <span className="set-hint">使用已保存的商户号与私钥向 Ypay 查单接口发送签名探测请求，不会创建订单或扣款。</span>
                  </div>
                  <button type="button" className="btn btn--outline" onClick={testBilling} disabled={billingTesting}>
                    <Icon name="play" size={14} /> {billingTesting ? '测试中…' : '测试 Ypay 连接'}
                  </button>
                </div>
                {billingTest && (
                  <div className={`set-test ${billingTest.ok ? 'is-ok' : 'is-error'}`} role="status">
                    <div className="set-test__head">
                      <span className="set-test__dot" />
                      <strong>{billingTest.ok ? 'Ypay 连接正常' : 'Ypay 连接失败'}</strong>
                      {billingTest.ok && billingTest.fetchedPlatformKey ? <span className="tag tag--lime">已自动获取平台公钥</span> : null}
                    </div>
                    {billingTest.ok ? (
                      <p className="set-test__text">
                        商户号：<span className="mono">{billingTest.pid || '—'}</span>
                        {billingTest.gateway ? <> · 网关：<span className="mono">{billingTest.gateway}</span></> : null}
                        {billingTest.platformKeyFingerprint ? <> · 平台公钥指纹：<span className="mono">{billingTest.platformKeyFingerprint}</span></> : null}
                        {billingTest.probeMessage ? <> · 探测结果：{billingTest.probeMessage}</> : null}
                      </p>
                    ) : (
                      <p className="set-test__error">错误：{billingTest.error}</p>
                    )}
                  </div>
                )}
                <div className="set-inline-note set-inline-note--info set-billing-note">
                  <Icon name="info" size={15} />
                  <div>
                    <strong>支付流程与商品配置</strong>
                    <p>
                      客服在聊天窗口点击「商品订单」选择已上架商品并发送，客户在聊天窗口或支付页通过 Ypay 收银台付款；支付成功后会实时回写聊天消息与后台订单记录。
                      商品与单价请到「商品与价格」页签维护。
                    </p>
                    <button type="button" className="btn btn--outline btn--sm ypay-goto-products" onClick={() => setTab('products')}>
                      <Icon name="tag" size={13} /> 去配置商品与价格
                    </button>
                  </div>
                </div>
              </section>
            </>
          )}

          {tab === 'products' && (
            <ProductManager
              products={Array.isArray(boot.products) ? boot.products : []}
              websites={Array.isArray(boot.websites) ? boot.websites : []}
              onChange={(products) => setBoot((prev) => ({ ...prev, products }))}
              onGoBilling={() => setTab('billing')}
              paymentReady={ypayReady}
            />
          )}


          {tab === 'team' && (
            <>
              <section className="card set-card">
                <div className="set-card__head">
                  <div>
                    <span className="eyebrow">Team</span>
                    <h3>团队成员</h3>
                    <p>
                      当前有 {team.length} 位伙伴{invitedCount ? `（${invitedCount} 位待接受邀请）` : ''}，{onlineCount} 位在线。
                      当前登录账号：{accountEmail || '未知'} · 租户标识 <code className="mono">/{tenantSlug || '—'}</code>。
                    </p>
                  </div>
                  <button type="button" className="btn btn--primary btn--sm" onClick={() => setAddOpen(true)}>
                    <Icon name="userPlus" size={14} /> 邀请成员
                  </button>
                </div>

                {inviteResult && inviteInfo && (
                  <div className={`set-invite ${inviteInfo.tone === 'ok' ? 'is-ok' : 'is-warn'}`} role="status">
                    <div className="set-invite__head">
                      <span className="set-invite__icon">
                        <Icon name={inviteInfo.tone === 'ok' ? 'checkCircle' : 'mail'} size={16} />
                      </span>
                      <div className="set-invite__text">
                        <strong>
                          {inviteResult.kind === 'resend' ? '已重新生成邀请' : '邀请已创建'}
                          {inviteResult.member?.name ? `：${inviteResult.member.name}` : ''}
                        </strong>
                        <span>{inviteInfo.statusLabel} · {inviteInfo.text}</span>
                      </div>
                      <button
                        type="button"
                        className="icon-btn icon-btn--sm set-invite__close"
                        aria-label="关闭邀请提示"
                        onClick={() => setInviteResult(null)}
                      >
                        <Icon name="x" size={14} />
                      </button>
                    </div>
                    {inviteResult.inviteUrl ? (
                      <div className="set-linkbox set-linkbox--invite">
                        <div className="set-linkbox__text">
                          <span className="set-linkbox__label"><Icon name="link" size={13} /> 邀请链接（7 天内有效）</span>
                          <code className="set-linkbox__value mono">{inviteResult.inviteUrl}</code>
                        </div>
                        <button
                          type="button"
                          className="btn btn--outline btn--sm"
                          onClick={() => copyText(inviteResult.inviteUrl, '邀请链接已复制')}
                        >
                          <Icon name="copy" size={13} /> 复制链接
                        </button>
                      </div>
                    ) : (
                      <p className="set-invite__note">
                        <Icon name="info" size={13} /> 服务端没有返回邀请链接；请确认邮件配置，或稍后在成员行点击「重新发送邀请」。
                      </p>
                    )}
                    {inviteInfo.tone !== 'ok' && inviteResult.inviteUrl ? (
                      <p className="set-invite__note">
                        <Icon name="info" size={13} /> 邮件未送达时，请把上面的链接直接发给对方（微信 / 短信均可），或检查「邮件」中的 SMTP 设置。
                      </p>
                    ) : null}
                  </div>
                )}

                <div className="set-team">
                  <div className="set-team__head">
                    <span>成员</span>
                    <span>角色</span>
                    <span>在线状态</span>
                    <span>联系方式</span>
                  </div>
                  {team.map((member) => {
                    const invited = member.status === 'invited';
                    const me = isMe(member);
                    const online = isOnlineMember(member);
                    const memberOnline = member.online === 1 || member.online === true;
                    const rowBusy = busy === `m:${member.id}` || busy === `r:${member.id}`;
                    return (
                      <div key={member.id} className={`set-member ${invited ? 'is-invited' : (online ? '' : 'is-offline')}`}>
                        <div className="set-member__who">
                          <Avatar name={member.name} color={member.color} size={40} online={!invited && memberOnline} />
                          <div>
                            <strong>
                              {member.name}
                              {me && <span className="set-member__me">我</span>}
                              {invited && <span className="tag tag--coral set-member__state">待接受</span>}
                            </strong>
                            <span className="mono">{member.id}</span>
                          </div>
                        </div>
                        <div className="set-member__role">
                          <select
                            className="select select--sm"
                            aria-label={`${member.name} 的角色`}
                            value={member.role}
                            disabled={rowBusy}
                            onChange={(e) => patchMember(member.id, { role: e.target.value }, `已将 ${member.name} 的角色设为${e.target.value}`)}
                          >
                            {member.role && !ROLES.includes(member.role) && (
                              <option value={member.role}>{member.role}</option>
                            )}
                            {ROLES.map((role) => <option key={role} value={role}>{role}</option>)}
                          </select>
                        </div>
                        <div className="set-member__online">
                          {invited ? (
                            <span className="set-member__pending"><Icon name="clock" size={13} /> 待接受邀请</span>
                          ) : (
                            <>
                              <Toggle
                                size="sm"
                                checked={memberOnline}
                                disabled={rowBusy}
                                onChange={() => patchMember(member.id, { online: !memberOnline }, `${member.name} 已${memberOnline ? '下线' : '上线'}`)}
                                label={`${member.name} 在线状态`}
                              />
                              <span className={memberOnline ? 'is-on' : ''}>{memberOnline ? '在线' : '离线'}</span>
                            </>
                          )}
                        </div>
                        <div className="set-member__mail">
                          {invited ? (
                            <div className="set-member__invite">
                              <span className="set-member__invite-mail">
                                <Icon name="mail" size={13} />
                                <span>{member.email || '未填写邮箱'}</span>
                              </span>
                              <button
                                type="button"
                                className="btn btn--outline btn--sm set-member__resend"
                                onClick={() => resendInvite(member)}
                                disabled={rowBusy}
                              >
                                <Icon name="send" size={13} /> {busy === `r:${member.id}` ? '发送中…' : '重新发送邀请'}
                              </button>
                            </div>
                          ) : (
                            <>
                              <Icon name="mail" size={13} />
                              <span>{member.email || '未填写邮箱'}</span>
                            </>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
                <div className="set-card__foot set-card__foot--muted">
                  <span className="set-hint"><Icon name="info" size={13} /> 角色与在线状态修改后会立即生效；待接受的成员不计入在线人数。</span>
                  <span className="mono set-team__seats">SEATS · {team.length} / 8</span>
                </div>
              </section>
            </>
          )}

          {tab === 'canned' && (
            <>
              <section className="card set-card">
                <div className="set-card__head">
                  <div>
                    <span className="eyebrow">Saved Replies</span>
                    <h3>快捷回复</h3>
                    <p>把高频问题的回答沉淀成团队共用的话术库，新伙伴也能保持一致的回复风格。</p>
                  </div>
                  <button type="button" className="btn btn--primary btn--sm" onClick={() => setCanOpen(true)}>
                    <Icon name="plus" size={14} /> 新建快捷回复
                  </button>
                </div>
                {canned.length ? (
                  <div className="set-canned">
                    {canned.map((item) => (
                      <article key={item.id} className="set-canned-card">
                        <div className="set-canned-card__top">
                          <span className="set-canned-card__icon"><Icon name="bolt" size={15} /></span>
                          <div>
                            <strong>{item.title}</strong>
                            <span className="set-canned-card__meta">
                              <em>{item.category || '通用'}</em>
                              <span className="mono">/{item.shortcut || 'quick'}</span>
                            </span>
                          </div>
                          <button
                            type="button"
                            className="icon-btn icon-btn--danger icon-btn--sm"
                            aria-label={`删除快捷回复 ${item.title}`}
                            disabled={busy === `c:${item.id}`}
                            onClick={() => removeCanned(item)}
                          >
                            <Icon name="trash" size={14} />
                          </button>
                        </div>
                        <p className="set-canned-card__body">{item.body}</p>
                      </article>
                    ))}
                  </div>
                ) : (
                  <div className="set-empty">
                    <span><Icon name="bolt" size={22} /></span>
                    <h4>还没有快捷回复</h4>
                    <p>先把最常被问到的 3 个问题写下来，团队回复会轻松很多。</p>
                    <button type="button" className="btn btn--outline btn--sm" onClick={() => setCanOpen(true)}>
                      <Icon name="plus" size={13} /> 新建第一条
                    </button>
                  </div>
                )}
                <div className="set-card__foot set-card__foot--muted">
                  <span className="set-hint"><Icon name="info" size={13} /> 快捷回复支持分类与快捷码，方便在团队内部快速辨认。</span>
                  <span className="mono">LIBRARY · {formatNumber(canned.length)} ITEMS</span>
                </div>
              </section>
            </>
          )}

          {tab === 'websites' && (
            <>
              <section className="card set-card set-websites-hero">
                <div className="set-websites-hero__main">
                  <div>
                    <span className="eyebrow">Websites</span>
                    <h3>网站与嵌入</h3>
                    <p>一个工作区可以同时服务多个网站：为每个网站生成独立的嵌入代码，贴到任意第三方网站的页面里即可。默认不限制域名；填写「允许域名」后，只有这些网站能加载聊天组件。</p>
                  </div>
                  <span className="set-card__mark set-websites-hero__mark"><Icon name="globe" size={18} /></span>
                </div>
                <div className="set-websites-pills">
                  <span><Icon name="layers" size={13} /> 一个工作区 · 多个网站</span>
                  <span><Icon name="link" size={13} /> 每个网站独立标识与嵌入代码</span>
                  <span><Icon name="sliders" size={13} /> 可按网站覆盖文案与配色</span>
                </div>
              </section>

              <section className="card set-card">
                <div className="set-card__head">
                  <div>
                    <span className="eyebrow">Site List</span>
                    <h3>网站列表</h3>
                    <p>每个网站都有独立的标识 key 与嵌入代码。修改 key 会影响已部署的嵌入代码，请同步更新旧网站上的 data-site。</p>
                  </div>
                  <button type="button" className="btn btn--primary btn--sm" onClick={openCreateSite}>
                    <Icon name="plus" size={14} /> 新增网站
                  </button>
                </div>

                {webList.length ? (
                  <div className="set-websites-list">
                    {webList.map((site) => {
                      const snippet = embedSnippetOf(site);
                      const count = Number(site.conversations) || 0;
                      const deleting = sameId(siteBusy, site.id);
                      return (
                        <article key={site.id ?? site.key} className="set-websites-card">
                          <div className="set-websites-card__top">
                            <span className="set-websites-card__icon"><Icon name="globe" size={16} /></span>
                            <div className="set-websites-card__title">
                              <div className="set-websites-card__nameline">
                                <h4>{site.name}</h4>
                                {site.isDefault && (
                                  <span className="tag tag--lime"><Icon name="star" size={11} /> 默认网站</span>
                                )}
                              </div>
                              <div className="set-websites-card__meta">
                                <code className="set-websites-card__key mono" title="嵌入代码中的 data-site">{site.key}</code>
                                <span className="set-websites-card__domain" title={site.domain || '不限制网站'}>
                                  <Icon name="link" size={12} />
                                  {site.domain ? site.domain : '不限制网站'}
                                </span>
                                <span className={`set-websites-card__conv ${count > 0 ? 'is-active' : ''}`}>
                                  <Icon name="message" size={12} />
                                  {formatNumber(count)} 条会话
                                </span>
                              </div>
                            </div>
                            <div className="set-websites-card__ops">
                              <button type="button" className="btn btn--outline btn--sm" onClick={() => openEditSite(site)}>
                                <Icon name="edit" size={13} /> 编辑
                              </button>
                              <button
                                type="button"
                                className="icon-btn icon-btn--danger icon-btn--sm"
                                aria-label={`删除网站 ${site.name}`}
                                title="删除网站"
                                disabled={deleting}
                                onClick={() => removeSite(site)}
                              >
                                <Icon name={deleting ? 'refresh' : 'trash'} size={14} />
                              </button>
                            </div>
                          </div>
                          {site.description && <p className="set-websites-card__desc">{site.description}</p>}
                          <div className="set-websites-card__actions">
                            <button type="button" className="btn btn--primary btn--sm" onClick={() => copySiteSnippet(site)}>
                              <Icon name="copy" size={13} /> 复制嵌入代码
                            </button>
                            <a className="btn btn--outline btn--sm" href={`/widget/${encodeURIComponent(site.key)}`} target="_blank" rel="noreferrer" title="打开该网站的聊天组件预览">
                              <Icon name="external" size={13} /> 预览组件
                            </a>
                            <button type="button" className="btn btn--ghost btn--sm" onClick={() => copySiteEmbedLink(site)}>
                              <Icon name="link" size={13} /> 复制嵌入页链接
                            </button>
                          </div>
                          <div className="set-websites-snippet">
                            <div className="set-websites-snippet__text">
                              <span className="set-websites-snippet__label">
                                <Icon name="command" size={12} /> 嵌入代码 · <code>data-site=&quot;{site.key}&quot;</code>
                              </span>
                              <pre className="set-websites-snippet__code mono"><code>{snippet}</code></pre>
                            </div>
                            <button
                              type="button"
                              className="icon-btn icon-btn--sm"
                              aria-label={`复制 ${site.name} 的嵌入代码`}
                              title="复制嵌入代码"
                              onClick={() => copySiteSnippet(site)}
                            >
                              <Icon name="copy" size={14} />
                            </button>
                          </div>
                        </article>
                      );
                    })}
                  </div>
                ) : (
                  <div className="set-empty">
                    <span><Icon name="globe" size={22} /></span>
                    <h4>还没有网站</h4>
                    <p>新增第一个网站后，就能获得可粘贴到任意网站的嵌入代码。</p>
                    <button type="button" className="btn btn--outline btn--sm" onClick={openCreateSite}>
                      <Icon name="plus" size={13} /> 新增第一个网站
                    </button>
                  </div>
                )}

                <div className="set-card__foot set-card__foot--muted">
                  <span className="set-hint"><Icon name="info" size={13} /> 默认不限制网站；填写允许域名后，仅这些网站可以加载聊天组件。</span>
                  <span className="mono">SITES · {formatNumber(webList.length)}</span>
                </div>
              </section>

              <section className="card set-card set-websites-guide">
                <div className="set-card__head">
                  <div>
                    <span className="eyebrow">Embed Guide</span>
                    <h3>接入说明</h3>
                    <p>把下面的嵌入代码粘贴到第三方网站任意页面的 <code className="set-websites-inline-code">{'</body>'}</code> 之前即可；同一工作区的多个网站使用各自的 <code className="set-websites-inline-code">data-site</code>。</p>
                  </div>
                  <span className="set-card__mark"><Icon name="layers" size={18} /></span>
                </div>
                <div className="set-websites-guide__box">
                  <div className="set-websites-snippet__text">
                    <span className="set-websites-snippet__label">
                      <Icon name="command" size={12} /> 示例代码
                      {guideSite ? ` · ${guideSite.name}（${guideSite.isDefault ? '默认网站' : guideSite.key}）` : ' · 请替换 data-site 为你的网站标识'}
                    </span>
                    <pre className="set-websites-snippet__code mono"><code>{guideSnippet}</code></pre>
                  </div>
                  <button type="button" className="btn btn--outline btn--sm" onClick={() => copyText(guideSnippet, '嵌入代码已复制')}>
                    <Icon name="copy" size={13} /> 复制代码
                  </button>
                </div>
                <ol className="set-websites-steps">
                  <li><span><strong>复制嵌入代码</strong>，粘贴到目标网站页面 <code>{'</body>'}</code> 前；<code>data-site</code> 必须与网站标识 key 一致。</span></li>
                  <li><span>需要主动唤起客服时，调用 <code>window.MossWidget.open()</code>、<code>close()</code> 或 <code>toggle()</code>。</span></li>
                  <li><span>也可以把 <code>{`${origin}/embed/<key>`}</code> 作为 iframe 地址直接嵌入页面，或在网站卡片上「复制嵌入页链接」。</span></li>
                </ol>
                <div className="set-inline-note set-inline-note--info">
                  <Icon name="info" size={14} />
                  <div>
                    <strong>默认不限制网站；填写允许域名后仅这些网站可用</strong>
                    <p>允许域名用逗号分隔，例如 <code>example.com, *.example.com</code>；留空表示任何网站都可以加载聊天组件，但仍需要正确的 <code>data-site</code>。</p>
                  </div>
                </div>
              </section>
            </>
          )}
        </div>
      </div>

      <Modal
        open={addOpen}
        onClose={() => !addBusy && setAddOpen(false)}
        eyebrow="Team"
        title="邀请团队成员"
        width={540}
        footer={(
          <>
            <button type="button" className="btn btn--ghost" onClick={() => setAddOpen(false)} disabled={addBusy}>取消</button>
            <button type="submit" form="add-member-form" className="btn btn--primary" disabled={addBusy}>
              <Icon name="userPlus" size={14} /> {addBusy ? '创建邀请中…' : '创建邀请'}
            </button>
          </>
        )}
      >
        <form id="add-member-form" className="form-grid" onSubmit={submitMember}>
          <label className="field">
            <span className="field__label">姓名</span>
            <input
              className="input"
              type="text"
              value={addForm.name}
              maxLength={40}
              placeholder="例如：陈小满"
              onChange={(e) => setAddForm({ ...addForm, name: e.target.value })}
              autoFocus
            />
          </label>
          <label className="field">
            <span className="field__label">角色</span>
            <select className="select" value={addForm.role} onChange={(e) => setAddForm({ ...addForm, role: e.target.value })}>
              {ROLES.map((role) => <option key={role} value={role}>{role}</option>)}
            </select>
          </label>
          <label className="field field--full">
            <span className="field__label">邮箱 <small>（必填，用于发送邀请）</small></span>
            <input
              className="input"
              type="email"
              value={addForm.email}
              maxLength={120}
              placeholder="name@wildway.coffee"
              onChange={(e) => setAddForm({ ...addForm, email: e.target.value })}
            />
            <span className="field__hint">
              邀请链接会发送到该邮箱，7 天内有效。
              {!emailConfigured ? ' 当前尚未配置 SMTP，创建后请复制页面上的邀请链接发给对方。' : ''}
            </span>
          </label>
        </form>
      </Modal>

      <Modal
        open={canOpen}
        onClose={() => !canBusy && setCanOpen(false)}
        eyebrow="Saved Replies"
        title="新建快捷回复"
        width={620}
        footer={(
          <>
            <button type="button" className="btn btn--ghost" onClick={() => setCanOpen(false)} disabled={canBusy}>取消</button>
            <button type="submit" form="new-canned-form" className="btn btn--primary" disabled={canBusy}>
              <Icon name="plus" size={14} /> {canBusy ? '添加中…' : '添加快捷回复'}
            </button>
          </>
        )}
      >
        <form id="new-canned-form" className="form-grid" onSubmit={submitCanned}>
          <label className="field">
            <span className="field__label">名称</span>
            <input
              className="input"
              type="text"
              value={canForm.title}
              maxLength={30}
              placeholder="例如：物流查询"
              onChange={(e) => setCanForm({ ...canForm, title: e.target.value })}
              autoFocus
            />
          </label>
          <label className="field">
            <span className="field__label">分类</span>
            <select className="select" value={canForm.category} onChange={(e) => setCanForm({ ...canForm, category: e.target.value })}>
              {CANNED_CATEGORIES.map((cat) => <option key={cat} value={cat}>{cat}</option>)}
            </select>
          </label>
          <label className="field field--full">
            <span className="field__label">快捷码</span>
            <span className="set-slug">
              <span className="set-slug__prefix mono">/</span>
              <input
                className="input"
                type="text"
                value={canForm.shortcut}
                maxLength={20}
                placeholder="logi"
                onChange={(e) => setCanForm({ ...canForm, shortcut: e.target.value.replace(/[^a-zA-Z0-9_-]/g, '') })}
              />
            </span>
            <span className="field__hint">方便团队内部辨认，仅支持字母、数字、下划线与连字符。</span>
          </label>
          <label className="field field--full">
            <span className="field__label">回复内容</span>
            <textarea
              className="textarea"
              rows={5}
              value={canForm.body}
              maxLength={1000}
              placeholder="写下可直接发给客户的话术…"
              onChange={(e) => setCanForm({ ...canForm, body: e.target.value })}
            />
            <span className="field__hint">{canForm.body.length} / 1000</span>
          </label>
        </form>
      </Modal>

      <Modal
        open={siteOpen}
        onClose={closeSiteModal}
        eyebrow="Websites"
        title={siteEditing ? '编辑网站' : '新增网站'}
        width={640}
        footer={(
          <>
            <button type="button" className="btn btn--ghost" onClick={closeSiteModal} disabled={siteSaving}>取消</button>
            <button type="submit" form="site-form" className="btn btn--primary" disabled={siteSaving}>
              <Icon name={siteEditing ? 'save' : 'plus'} size={14} /> {siteSaving ? '保存中…' : (siteEditing ? '保存修改' : '创建网站')}
            </button>
          </>
        )}
      >
        <form id="site-form" className="form-grid set-form set-websites-form" onSubmit={submitSite}>
          {siteError && (
            <div className="set-inline-note set-inline-note--error field--full">
              <Icon name="info" size={14} />
              <div>
                <strong>没能保存网站</strong>
                <p>{siteError}</p>
              </div>
            </div>
          )}
          {siteEditing && (
            <div className="set-inline-note set-inline-note--warn field--full">
              <Icon name="info" size={14} />
              <div>
                <strong>修改标识会影响已部署的嵌入代码</strong>
                <p>旧 key 的页面将无法继续加载聊天组件；请同步更新这些页面上的 data-site，或保持下方标识不变。</p>
              </div>
            </div>
          )}
          <label className="field field--full">
            <span className="field__label">网站名称 <b>*</b></span>
            <input
              className="input"
              type="text"
              value={siteForm.name}
              maxLength={60}
              placeholder="例如：品牌官网"
              onChange={(e) => setSiteForm({ ...siteForm, name: e.target.value })}
            />
            <span className="field__hint">仅在后台用于识别；显示在网站列表与嵌入管理中。</span>
          </label>
          <label className="field">
            <span className="field__label">网站标识 key <small>（可选）</small></span>
            <input
              className="input mono"
              type="text"
              value={siteForm.key}
              maxLength={32}
              placeholder={siteEditing ? '留空保持现有标识' : '留空自动生成，如 brand-site'}
              onChange={(e) => setSiteForm({ ...siteForm, key: e.target.value.toLowerCase() })}
            />
            <span className="field__hint">{siteEditing ? '留空则保持现有标识不变；' : ''}用于嵌入代码的 data-site，小写字母 / 数字 / 连字符，2–32 位。</span>
          </label>
          <label className="field">
            <span className="field__label">允许域名 <small>（可选）</small></span>
            <input
              className="input"
              type="text"
              value={siteForm.domain}
              maxLength={300}
              placeholder="example.com, www.example.com, *.example.com"
              onChange={(e) => setSiteForm({ ...siteForm, domain: e.target.value })}
            />
            <span className="field__hint">逗号分隔；留空表示不限制网站，支持通配 *.example.com。</span>
          </label>
          <label className="field field--full">
            <span className="field__label">描述 <small>（可选）</small></span>
            <input
              className="input"
              type="text"
              value={siteForm.description}
              maxLength={200}
              placeholder="例如：品牌官网，售前咨询入口"
              onChange={(e) => setSiteForm({ ...siteForm, description: e.target.value })}
            />
            <span className="field__hint">{siteForm.description.length} / 200 · 仅用于内部识别，不会展示给访客。</span>
          </label>
          <div className="field field--full set-websites-overrides">
            <div className="set-websites-overrides__head">
              <div>
                <strong><Icon name="sliders" size={14} /> 组件文案与配色覆盖</strong>
                <span className="set-hint"><Icon name="info" size={12} /> 留空沿用全局「聊天组件」设置；同一工作区的多个网站可以各自不同。{siteEditing ? '清空某项即恢复全局。' : ''}</span>
              </div>
            </div>
            <div className="form-grid set-form set-websites-overrides__grid">
              <label className="field">
                <span className="field__label">品牌名</span>
                <input
                  className="input"
                  type="text"
                  value={siteForm.brandName}
                  maxLength={40}
                  placeholder="留空沿用全局品牌名"
                  onChange={(e) => setSiteForm({ ...siteForm, brandName: e.target.value })}
                />
              </label>
              <label className="field">
                <span className="field__label">欢迎语 greeting</span>
                <input
                  className="input"
                  type="text"
                  value={siteForm.greeting}
                  maxLength={120}
                  placeholder="留空沿用全局欢迎语"
                  onChange={(e) => setSiteForm({ ...siteForm, greeting: e.target.value })}
                />
              </label>
              <div className="field">
                <span className="field__label">主色 color</span>
                <div className="set-color">
                  <input
                    type="color"
                    className="set-color__picker"
                    aria-label="选择网站主色"
                    value={SITE_HEX_RE.test(siteForm.color) ? siteForm.color : COLOR_FALLBACK.color}
                    onChange={(e) => setSiteForm({ ...siteForm, color: e.target.value.toUpperCase() })}
                  />
                  <input
                    className="input mono"
                    type="text"
                    value={siteForm.color}
                    maxLength={7}
                    placeholder={`留空沿用全局 ${COLOR_FALLBACK.color}`}
                    onChange={(e) => setSiteForm({ ...siteForm, color: e.target.value })}
                  />
                </div>
                <span className="field__hint">#RRGGBB；清空文本框即沿用全局主色。</span>
              </div>
              <div className="field">
                <span className="field__label">强调色 accent</span>
                <div className="set-color">
                  <input
                    type="color"
                    className="set-color__picker"
                    aria-label="选择网站强调色"
                    value={SITE_HEX_RE.test(siteForm.accent) ? siteForm.accent : COLOR_FALLBACK.accent}
                    onChange={(e) => setSiteForm({ ...siteForm, accent: e.target.value.toUpperCase() })}
                  />
                  <input
                    className="input mono"
                    type="text"
                    value={siteForm.accent}
                    maxLength={7}
                    placeholder={`留空沿用全局 ${COLOR_FALLBACK.accent}`}
                    onChange={(e) => setSiteForm({ ...siteForm, accent: e.target.value })}
                  />
                </div>
                <span className="field__hint">#RRGGBB；清空文本框即沿用全局强调色。</span>
              </div>
              <label className="field field--full">
                <span className="field__label">聊天面板标题 introTitle</span>
                <input
                  className="input"
                  type="text"
                  value={siteForm.introTitle}
                  maxLength={60}
                  placeholder="留空沿用全局标题"
                  onChange={(e) => setSiteForm({ ...siteForm, introTitle: e.target.value })}
                />
              </label>
              <label className="field field--full">
                <span className="field__label">面板简介 introText</span>
                <textarea
                  className="textarea"
                  rows={2}
                  value={siteForm.introText}
                  maxLength={200}
                  placeholder="留空沿用全局简介"
                  onChange={(e) => setSiteForm({ ...siteForm, introText: e.target.value })}
                />
              </label>
            </div>
          </div>
        </form>
      </Modal>
    </div>
  );
}
