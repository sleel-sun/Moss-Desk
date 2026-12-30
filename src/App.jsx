import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { RouterProvider, useRouter, Link, matchPath } from './lib/router.jsx';
import { api, subscribeEvents } from './lib/api.js';
import { setPending } from './lib/deeplink.js';
import { toast } from './lib/toast.js';
import Logo, { LogoMark } from './components/Logo.jsx';
import Icon from './components/Icon.jsx';
import { Avatar, ToastHost, ConfirmHost, useClickOutside } from './components/ui.jsx';
import Inbox from './pages/Inbox.jsx';
import Orders from './pages/Orders.jsx';
import Contacts from './pages/Contacts.jsx';
import KnowledgeBase from './pages/KnowledgeBase.jsx';
import Automations from './pages/Automations.jsx';
import Analytics from './pages/Analytics.jsx';
import Settings from './pages/Settings.jsx';
import Site from './pages/Site.jsx';
import WidgetPreview from './pages/WidgetPreview.jsx';
import EmbedPage from './pages/Embed.jsx';
import CheckoutPage from './pages/Checkout.jsx';
import DownloadPage from './pages/Download.jsx';
import { LoginPage, RegisterPage, InvitePage } from './pages/Auth.jsx';
import { OnboardingPage } from './pages/Onboarding.jsx';
import ClientPushBridge from './components/ClientPushBridge.jsx';
import './styles/app-shell.css';

/**
 * 访客消息的本地通知内容（与服务器推送摘要同规则：折叠空白、截断 140 字）。
 * 返回 null 表示这条 SSE message 不是访客发的（如客服回复），不需要前台兜底。
 */
function visitorNoticePayload(payload = {}) {
  const message = payload?.message || payload?.conversation?.lastMessage || null;
  if (!message || message.author_type !== 'visitor') return null;
  const conversation = payload?.conversation || null;
  const conversationId = payload?.conversationId
    || payload?.conversation_id
    || conversation?.id
    || message?.conversationId
    || message?.conversation_id
    || '';
  const rawText = String(message.body || '').replace(/\s+/g, ' ').trim();
  const attachments = Array.isArray(message?.meta?.attachments) ? message.meta.attachments : [];
  const count = attachments.length;
  let body = '';
  if (!rawText && count > 0) {
    const allImages = attachments.every((a) => {
      if (!a) return false;
      if (a.kind) return a.kind === 'image';
      return /^image\//i.test(String(a.mime || a.type || ''));
    });
    body = allImages ? '[图片]' : `[附件] ${count} 个文件`;
  } else if (rawText) {
    body = count > 0 ? `${rawText}（附 ${count} 个附件）` : rawText;
  } else {
    body = '收到一条新消息';
  }
  if (body.length > 140) body = `${body.slice(0, 139)}…`;
  const visitorName = String(conversation?.contact?.name || message?.author_name || '访客').trim() || '访客';
  return {
    conversationId: String(conversationId || ''),
    messageId: String(message.id || ''),
    title: `新消息 · ${visitorName}`,
    body,
  };
}

const PAGE_META = {
  '/': { key: 'inbox', label: '收件箱' },
  '/orders': { key: 'orders', label: '订单' },
  '/contacts': { key: 'contacts', label: '联系人' },
  '/kb': { key: 'kb', label: '知识库' },
  '/automations': { key: 'automations', label: '自动化' },
  '/analytics': { key: 'analytics', label: '数据洞察' },
  '/settings': { key: 'settings', label: '设置' },
};

const NAV = [
  { to: '/', key: 'inbox', label: '收件箱', icon: 'inbox', badgeKey: 'unread' },
  { to: '/orders', key: 'orders', label: '订单', icon: 'cart' },
  { to: '/contacts', key: 'contacts', label: '联系人', icon: 'users' },
  { to: '/kb', key: 'kb', label: '知识库', icon: 'book' },
  { to: '/automations', key: 'automations', label: '自动化', icon: 'bolt' },
  { to: '/analytics', key: 'analytics', label: '数据洞察', icon: 'chart' },
];

const ROLE_LABELS = {
  owner: '所有者',
  admin: '管理员',
  manager: '客服主管',
  lead: '客服主管',
  agent: '客服',
  support: '售后专员',
  sales: '售前顾问',
  presales: '售前顾问',
};

function roleLabel(role) {
  if (!role) return '成员';
  return ROLE_LABELS[role] || role;
}

function siteHrefFor(siteKey) {
  return `/site/${encodeURIComponent(siteKey || 'wildway')}`;
}

/* ============================== sidebar ============================== */

function Sidebar({ page, search, unreadCount, user, tenant, tenants, role, siteKey }) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [menuPos, setMenuPos] = useState({ left: 16, top: 76, width: 252 });
  const [switching, setSwitching] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const closeMenu = useCallback(() => setMenuOpen(false), []);
  const switchRef = useClickOutside(closeMenu, menuOpen);

  const tenantName = tenant?.name || '我的工作区';
  const tenantPlan = tenant?.plan || 'Starter';
  const tenantColor = tenant?.color || '';
  const tenantMark = String(tenantName || '工').trim().slice(0, 1) || '工';
  const tenantSlug = tenant?.slug || '';
  const activeTenantId = tenant?.id || '';
  const userName = user?.name || '成员';
  const userEmail = user?.email || '';
  const userColor = user?.color || '#2F6351';
  const roleText = roleLabel(role || user?.role);
  const tenantList = tenants.length
    ? tenants
    : [{ id: activeTenantId, name: tenantName, slug: tenantSlug, plan: tenantPlan, role: role || user?.role || '' }];
  const isWebsitesTab = page === 'settings' && new URLSearchParams(search || '').get('tab') === 'websites';

  const toggleMenu = () => {
    if (menuOpen) {
      setMenuOpen(false);
      return;
    }
    const host = switchRef.current;
    const compact = host?.querySelector?.('.side-wsbtn');
    const anchor = compact && compact.offsetParent ? compact : (host?.querySelector?.('.ws-card--btn') || host);
    const rect = anchor?.getBoundingClientRect?.();
    const width = Math.min(252, Math.max(200, window.innerWidth - 24));
    if (rect) {
      const left = Math.max(12, Math.min(rect.left, window.innerWidth - width - 12));
      if (rect.top > window.innerHeight * 0.55) {
        setMenuPos({ left, bottom: Math.max(12, window.innerHeight - rect.top + 8), width });
      } else {
        setMenuPos({ left, top: Math.max(12, rect.bottom + 8), width });
      }
    }
    setMenuOpen(true);
  };

  useEffect(() => {
    if (!menuOpen) return undefined;
    const onKey = (e) => { if (e.key === 'Escape') setMenuOpen(false); };
    const onResize = () => setMenuOpen(false);
    window.addEventListener('keydown', onKey);
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', onResize);
    };
  }, [menuOpen]);

  useEffect(() => { setMenuOpen(false); }, [page, search]);

  const switchTenant = async (tenantId) => {
    if (switching) return;
    if (!tenantId || tenantId === activeTenantId) {
      setMenuOpen(false);
      return;
    }
    setSwitching(true);
    try {
      await api('/api/auth/switch-tenant', { method: 'POST', body: { tenantId } });
      window.location.reload();
    } catch (err) {
      setSwitching(false);
      toast(err?.message || '切换工作区失败，请稍后再试', 'error');
    }
  };

  const logout = async () => {
    if (loggingOut) return;
    setLoggingOut(true);
    setMenuOpen(false);
    // 原生推送桥接监听该事件：吊销设备 token + 停止原生推送，再退出登录。
    try { window.dispatchEvent(new CustomEvent('moss:logout')); } catch { /* ignore */ }
    try {
      await api('/api/auth/logout', { method: 'POST' });
    } catch {
      /* 会话已失效时也直接回登录页 */
    }
    window.location.assign('/login');
  };

  return (
    <aside className="sidebar">
      <div className="sidebar__brand">
        <Logo light size={34} />
      </div>

      <div className={`ws-switch ${menuOpen ? 'is-open' : ''}`} ref={switchRef}>
        <button
          type="button"
          className={`ws-card ws-card--btn ${menuOpen ? 'is-open' : ''}`}
          onClick={toggleMenu}
          title="切换工作区 / 退出登录"
          aria-haspopup="menu"
          aria-expanded={menuOpen}
        >
          <span className="ws-card__mark" style={tenantColor ? { background: tenantColor } : undefined}>{tenantMark}</span>
          <span className="ws-card__text">
            <strong>{tenantName}</strong>
            <span>{tenantPlan} · {roleText}</span>
          </span>
          <span className="ws-card__caret" aria-hidden="true"><Icon name="chevronDown" size={13} /></span>
        </button>

        <button
          type="button"
          className="side-wsbtn"
          onClick={toggleMenu}
          title={`${tenantName} · 切换工作区 / 退出登录`}
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          aria-label="工作区与账号"
        >
          <span className="side-wsbtn__mark" style={tenantColor ? { background: tenantColor } : undefined}>{tenantMark}</span>
        </button>

        {menuOpen && (
          <div
            className="ws-menu"
            role="menu"
            aria-label="工作区切换"
            style={{
              left: menuPos.left,
              width: menuPos.width,
              ...(menuPos.top != null ? { top: menuPos.top } : { bottom: menuPos.bottom }),
            }}
          >
            <div className="ws-menu__label">我的工作区</div>
            {tenantList.map((t) => {
              const active = activeTenantId ? t.id === activeTenantId : t.id === '';
              return (
                <button
                  key={t.id || t.slug || t.name}
                  type="button"
                  role="menuitemradio"
                  aria-checked={active}
                  className={`ws-menu__item ${active ? 'is-active' : ''}`}
                  disabled={switching}
                  onClick={() => switchTenant(t.id)}
                >
                  <span className="ws-menu__mark" style={t.color ? { background: t.color } : undefined}>
                    {String(t.name || '工').trim().slice(0, 1) || '工'}
                  </span>
                  <span className="ws-menu__text">
                    <strong>{t.name || '工作区'}</strong>
                    <small>{t.slug ? `/${t.slug}` : '工作区'}{t.plan ? ` · ${t.plan}` : ''}</small>
                  </span>
                  {active ? (
                    <span className="ws-menu__check" aria-hidden="true"><Icon name="check" size={15} /></span>
                  ) : (
                    <em className="ws-menu__role">{switching ? '切换中…' : roleLabel(t.role)}</em>
                  )}
                </button>
              );
            })}

            <div className="ws-menu__sep" />

            <Link
              to="/onboarding"
              className="ws-menu__item ws-menu__item--action"
              role="menuitem"
              onClick={() => setMenuOpen(false)}
            >
              <Icon name="plus" size={15} />
              <span className="ws-menu__text"><strong>新建工作区</strong></span>
            </Link>
            <button
              type="button"
              role="menuitem"
              className="ws-menu__item ws-menu__item--action ws-menu__item--danger"
              onClick={logout}
              disabled={loggingOut}
            >
              <Icon name="arrowRight" size={15} />
              <span className="ws-menu__text"><strong>{loggingOut ? '正在退出…' : '退出登录'}</strong></span>
            </button>
          </div>
        )}
      </div>

      <nav className="side-nav" aria-label="主导航">
        <div className="side-nav__label">工作台</div>
        {NAV.map((item) => (
          <Link key={item.to} to={item.to} className={`side-link ${page === item.key ? 'is-active' : ''}`}>
            <Icon name={item.icon} size={18} strokeWidth={page === item.key ? 2 : 1.6} />
            <span className="side-link__label">{item.label}</span>
            {item.badgeKey === 'unread' && unreadCount > 0 && <span className="side-link__badge">{unreadCount}</span>}
          </Link>
        ))}
        <div className="side-nav__label side-nav__label--second">工作区</div>
        <Link to="/settings" className={`side-link ${page === 'settings' && !isWebsitesTab ? 'is-active' : ''}`}>
          <Icon name="settings" size={18} strokeWidth={page === 'settings' && !isWebsitesTab ? 2 : 1.6} />
          <span className="side-link__label">设置</span>
        </Link>
        <Link to="/settings?tab=websites" className={`side-link ${isWebsitesTab ? 'is-active' : ''}`}>
          <Icon name="globe" size={18} strokeWidth={isWebsitesTab ? 2 : 1.6} />
          <span className="side-link__label">网站与嵌入</span>
        </Link>
        <Link to="/download" className="side-link">
          <Icon name="download" size={18} strokeWidth={1.6} />
          <span className="side-link__label">下载客户端</span>
        </Link>
      </nav>

      <div className="sidebar__spacer" />

      <a className="side-promo" href={siteHrefFor(siteKey)} target="_blank" rel="noreferrer">
        <div className="side-promo__top">
          <span className="side-promo__label">LIVE · 访客视角</span>
          <span className="side-promo__arrow"><Icon name="arrowUpRight" size={14} /></span>
        </div>
        <strong>从访客那一侧，<br />看看你的客服。</strong>
        <span className="side-promo__hint">打开 {tenantName} 的网站，直接发一条消息试试。</span>
      </a>

      <div className="sidebar__profile">
        <Avatar name={userName} color={userColor} size={36} online />
        <div className="sidebar__profile-text" title={userEmail ? `${userName} · ${userEmail}` : userName}>
          <strong>{userName}</strong>
          <span>{roleText}{userEmail ? ` · ${userEmail}` : ' · 在线'}</span>
        </div>
        <button
          type="button"
          className="sidebar__logout"
          onClick={logout}
          disabled={loggingOut}
          title="退出登录"
          aria-label="退出登录"
        >
          <Icon name="arrowRight" size={15} />
        </button>
      </div>
    </aside>
  );
}

/* ============================== topbar ============================== */

function Topbar({ label, live, user, tenantName, siteKey }) {
  const userName = user?.name || '成员';
  const userTitle = user?.email ? `${userName} · ${user.email}` : userName;
  return (
    <header className="topbar">
      <div className="topbar__crumb">
        <span className="topbar__ws">{tenantName}</span>
        <Icon name="chevronRight" size={12} />
        <span>{label}</span>
      </div>
      <div className="topbar__right">
        <span className={`sync-pill ${live === 'online' ? 'is-online' : ''}`}>
          <i />{live === 'online' ? '实时同步中' : '正在重新连接…'}
        </span>
        <a className="topbar__link" href={siteHrefFor(siteKey)} target="_blank" rel="noreferrer">
          打开网站 <Icon name="external" size={14} />
        </a>
        <div className="topbar__user" title={userTitle}>
          <Avatar name={userName} color={user?.color || '#2F6351'} size={30} />
        </div>
      </div>
    </header>
  );
}

function LoadingScreen() {
  return (
    <div className="splash">
      <div className="splash__mark"><LogoMark size={52} /></div>
      <div className="splash__word">moss<span>.</span></div>
      <div className="splash__hint">正在整理今天的对话…</div>
    </div>
  );
}

/* ============================== admin shell ============================== */

function AdminApp({ path }) {
  const { navigate, search } = useRouter();
  const [boot, setBoot] = useState(null);
  const [error, setError] = useState(null);
  const [live, setLive] = useState('connecting');
  const [redirecting, setRedirecting] = useState(false);
  const known = PAGE_META[path];
  const tenantIdRef = useRef(null);
  const reloadTimerRef = useRef(null);
  const loadSeqRef = useRef(0);

  const redirectToLogin = useCallback(() => {
    setRedirecting(true);
    const next = `${window.location.pathname || '/'}${window.location.search || ''}`;
    window.location.assign(`/login?next=${encodeURIComponent(next)}`);
  }, []);

  const load = useCallback(async (opts = {}) => {
    const silent = Boolean(opts && opts.silent);
    const seq = loadSeqRef.current + 1;
    loadSeqRef.current = seq;
    if (!silent) setError(null);
    try {
      const data = await api('/api/bootstrap');
      if (seq !== loadSeqRef.current) return;
      if (data?.auth?.tenant?.id) tenantIdRef.current = data.auth.tenant.id;
      setBoot(data);
    } catch (err) {
      if (seq !== loadSeqRef.current) return;
      if (err?.status === 401) {
        redirectToLogin();
        return;
      }
      if (!silent) setError(err?.message || '加载失败');
    }
  }, [redirectToLogin]);

  useEffect(() => { load(); }, [load]);

  const scheduleReload = useCallback(() => {
    if (reloadTimerRef.current) return;
    reloadTimerRef.current = setTimeout(() => {
      reloadTimerRef.current = null;
      load({ silent: true });
    }, 250);
  }, [load]);

  useEffect(() => () => {
    if (reloadTimerRef.current) clearTimeout(reloadTimerRef.current);
    reloadTimerRef.current = null;
  }, []);

  useEffect(() => {
    if (path !== '/' && !known) navigate('/', { replace: true });
  }, [path, known, navigate]);

  const upsertConversation = useCallback((conversation) => {
    if (!conversation) return;
    setBoot((prev) => {
      if (!prev) return prev;
      const list = Array.isArray(prev.conversations) ? prev.conversations : [];
      const exists = list.some((c) => c.id === conversation.id);
      let conversations = exists
        ? list.map((c) => (c.id === conversation.id ? conversation : c))
        : [conversation, ...list];
      conversations = [...conversations].sort((a, b) => new Date(b.last_message_at) - new Date(a.last_message_at));
      return { ...prev, conversations };
    });
  }, []);

  const hasBoot = Boolean(boot);
  useEffect(() => {
    if (!hasBoot) return undefined;
    return subscribeEvents({
      message: (payload = {}) => {
        const { conversation } = payload;
        upsertConversation(conversation);
        // 访客新消息：交给原生推送桥接做前台兜底通知（仅原生壳内生效）。
        const notice = visitorNoticePayload(payload);
        if (notice) {
          try { window.dispatchEvent(new CustomEvent('moss:visitor-message', { detail: notice })); } catch { /* ignore */ }
        }
      },
      'conversation.updated': ({ conversation }) => upsertConversation(conversation),
      reset: () => { load(); },
      'push.test': (payload = {}) => {
        // 服务端 push.test 事件：原生壳内前台兜底（桌面浏览器由桥接忽略）。
        try { window.dispatchEvent(new CustomEvent('moss:push-test', { detail: payload?.event || payload || {} })); } catch { /* ignore */ }
      },
      'settings.updated': ({ section, value }) => {
        setBoot((prev) => {
          if (!prev) return prev;
          const next = {
            ...prev,
            settings: { ...prev.settings, [section]: value },
            ...(section === 'widget' ? { widget: value } : {}),
          };
          if (section === 'workspace' && value) {
            next.workspace = value;
            if (prev.auth) {
              const tenant = { ...(prev.auth.tenant || {}), ...value };
              next.auth = {
                ...prev.auth,
                tenant,
                tenants: Array.isArray(prev.auth.tenants)
                  ? prev.auth.tenants.map((t) => (t.id === tenant.id ? { ...t, ...value } : t))
                  : prev.auth.tenants,
              };
            }
          }
          return next;
        });
      },
      'websites.updated': (payload = {}) => {
        const ownerId = payload?.tenantId || payload?.tenant_id;
        const mine = tenantIdRef.current;
        if (ownerId && mine && ownerId !== mine) return;
        scheduleReload();
      },
      'products.updated': (payload = {}) => {
        if (!Array.isArray(payload?.products)) return;
        setBoot((prev) => (prev ? { ...prev, products: payload.products } : prev));
      },
      'order.paid': (payload = {}) => {
        // Ypay 确认到账后服务端广播：聊天卡片由 conversation.updated 刷新，
        // 订单页监听本事件做实时刷新。
        try {
          window.dispatchEvent(new CustomEvent('moss:order-paid', { detail: payload?.order || payload || {} }));
        } catch { /* ignore */ }
      },
    }, { onStatus: setLive });
  }, [hasBoot, load, scheduleReload, upsertConversation]);

  if (redirecting) {
    return (
      <div className="splash">
        <div className="splash__mark"><LogoMark size={52} /></div>
        <div className="splash__word">moss<span>.</span></div>
        <div className="splash__hint">登录状态已失效，正在前往登录页…</div>
      </div>
    );
  }

  if (error && !boot) {
    return (
      <div className="splash splash--error">
        <div className="splash__mark"><LogoMark size={52} tone="forest" /></div>
        <div className="splash__word">moss<span>.</span></div>
        <div className="splash__hint">{error}</div>
        <button type="button" className="btn btn--primary" onClick={() => load()}>重新连接</button>
      </div>
    );
  }

  if (!boot) return <LoadingScreen />;

  const page = known?.key || 'inbox';
  const conversations = Array.isArray(boot.conversations) ? boot.conversations : [];
  const unreadCount = conversations.filter((c) => c.status !== 'resolved' && c.unread > 0).length;

  const auth = boot.auth || {};
  const team = Array.isArray(boot.team) ? boot.team : [];
  const currentUser = boot.currentUser
    || auth.member
    || auth.user
    || team.find((t) => t.id === 'tm_lin')
    || team[0]
    || { name: '成员' };
  // 当前租户：优先 bootstrap.auth.tenant，其次旧字段 boot.tenant / boot.workspace
  const tenant = auth.tenant || boot.tenant || boot.workspace || {};
  const tenantId = tenant.id || '';
  const tenantName = tenant.name || boot.workspace?.name || '工作区';
  const tenants = Array.isArray(auth.tenants) && auth.tenants.length
    ? auth.tenants
    : (tenantId ? [{ id: tenantId, name: tenantName, slug: tenant.slug || '', plan: tenant.plan || 'Starter', role: auth.member?.role || '' }] : []);
  const role = auth.member?.role
    || currentUser?.role
    || tenants.find((t) => t.id === tenantId)?.role
    || '';
  // 多网站：默认网站 key 优先；没有 websites 数据（旧后端/演示）时回退租户 slug。
  const websites = Array.isArray(boot.websites) ? boot.websites : [];
  const siteKey = websites.find((w) => w.isDefault)?.key
    || boot.auth?.tenant?.slug
    || boot.workspace?.slug
    || tenant.slug
    || 'wildway';

  return (
    <div className={`app app--${page}`}>
      <Sidebar
        page={page}
        search={search}
        unreadCount={unreadCount}
        user={currentUser}
        tenant={tenant}
        tenants={tenants}
        role={role}
        siteKey={siteKey}
      />
      <main className="main">
        {page === 'inbox' ? (
          <Inbox boot={boot} setBoot={setBoot} currentUser={currentUser} upsertConversation={upsertConversation} />
        ) : (
          <>
            <Topbar label={known?.label || ''} live={live} user={currentUser} tenantName={tenantName} siteKey={siteKey} />
            <div className="page-scroll">
              {page === 'contacts' && <Contacts boot={boot} setBoot={setBoot} onOpenConversation={(id) => { setPending('conversation', id); navigate('/'); window.dispatchEvent(new CustomEvent('moss:open-conversation', { detail: { id } })); }} />}
              {page === 'orders' && <Orders boot={boot} onOpenConversation={(id) => { setPending('conversation', id); navigate('/'); window.dispatchEvent(new CustomEvent('moss:open-conversation', { detail: { id } })); }} />}
              {page === 'kb' && <KnowledgeBase boot={boot} setBoot={setBoot} />}
              {page === 'automations' && <Automations boot={boot} setBoot={setBoot} />}
              {page === 'analytics' && <Analytics />}
              {page === 'settings' && <Settings boot={boot} setBoot={setBoot} reload={load} />}
            </div>
          </>
        )}
      </main>
      <ToastHost />
      <ConfirmHost />
      <ClientPushBridge
        tenantId={tenantId}
        userId={auth.user?.id || auth.member?.userId || currentUser?.userId || ''}
      />
    </div>
  );
}

/* ============================== public routes ============================== */

function Root() {
  const { path } = useRouter();
  const rawPath = path || '/';
  const cleanPath = rawPath.length > 1 ? (rawPath.replace(/\/+$/, '') || '/') : rawPath;

  const inviteMatch = matchPath('/invite/:token', cleanPath);
  const siteMatch = matchPath('/site/:key', cleanPath);
  const payMatch = matchPath('/pay/:orderNo', cleanPath);
  const embedMatch = matchPath('/embed/:key', cleanPath);
  const widgetPreviewMatch = matchPath('/widget/:key', cleanPath);

  const isEmbed = Boolean(embedMatch);
  // 独立页 `/widget` 与 `/widget/:key` 需要页面滚动（Site 自己管理 is-site）
  const isWidgetStandalone = cleanPath === '/widget' || Boolean(widgetPreviewMatch);

  useLayoutEffect(() => {
    if (!isEmbed) return undefined;
    document.body.classList.add('is-embed');
    return () => document.body.classList.remove('is-embed');
  }, [isEmbed]);

  useLayoutEffect(() => {
    if (!isWidgetStandalone) return undefined;
    document.body.classList.add('is-site');
    return () => document.body.classList.remove('is-site');
  }, [isWidgetStandalone]);

  if (cleanPath === '/login') return <><LoginPage /><ToastHost /></>;
  if (cleanPath === '/register') return <><RegisterPage /><ToastHost /></>;
  if (inviteMatch) return <><InvitePage token={inviteMatch.token} /><ToastHost /></>;
  if (cleanPath === '/site') return <><Site slug="wildway" /><ToastHost /></>;
  if (siteMatch) return <><Site slug={siteMatch.key} /><ToastHost /></>;
  if (payMatch) return <><CheckoutPage orderNo={payMatch.orderNo} /><ToastHost /></>;
  if (embedMatch) return <EmbedPage siteKey={embedMatch.key} />;
  if (cleanPath === '/widget') return <><WidgetPreview /><ToastHost /></>;
  if (widgetPreviewMatch) return <><WidgetPreview siteKey={widgetPreviewMatch.key} /><ToastHost /></>;
  if (cleanPath === '/onboarding') return <><OnboardingPage /><ToastHost /></>;
  if (cleanPath === '/download') return <DownloadPage />;
  return <AdminApp path={cleanPath} />;
}

export default function App() {
  return (
    <RouterProvider>
      <Root />
    </RouterProvider>
  );
}
