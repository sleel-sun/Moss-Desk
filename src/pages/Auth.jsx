import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../lib/api.js';
import Logo, { LogoMark } from '../components/Logo.jsx';
import Icon from '../components/Icon.jsx';
import { Avatar } from '../components/ui.jsx';
import '../styles/auth.css';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const SLUG_RE = /^[a-z0-9-]{3,32}$/;
const MIN_PASSWORD = 8;
const USED_MESSAGE_RE = /已接受|已被接受|已使用|已被使用|已加入|已被加入|已处理|已撤销|已取消|已经接受/;
const EXPIRED_MESSAGE_RE = /过期|失效|超时/;

const ROLE_LABELS = {
  admin: '管理员',
  owner: '所有者',
  manager: '客服主管',
  lead: '客服主管',
  agent: '客服',
  support: '售后专员',
  sales: '售前顾问',
  presales: '售前顾问',
  content: '内容运营',
  member: '团队成员',
  staff: '客服',
  guest: '访客',
};

/* -------------------------------------------------------------------------- */
/*  helpers                                                                   */
/* -------------------------------------------------------------------------- */

function usePageTitle(title) {
  useEffect(() => {
    const previous = document.title;
    document.title = title;
    return () => {
      document.title = previous;
    };
  }, [title]);
}

/** 读取站点公开配置：是否开放注册、是否展示演示账号、公开站点入口。 */
function useAuthConfig() {
  const [config, setConfig] = useState(null);
  useEffect(() => {
    let alive = true;
    api('/api/auth/config')
      .then((data) => {
        if (alive) setConfig(data && typeof data === 'object' ? data : {});
      })
      .catch(() => {
        if (alive) setConfig({ registrationOpen: false, demoAccount: null, publicSitePath: null });
      });
    return () => {
      alive = false;
    };
  }, []);
  return config;
}

function readQueryParam(key) {
  try {
    return new URLSearchParams(window.location.search).get(key) || '';
  } catch {
    return '';
  }
}

/** Only allow same-origin relative paths such as "/invite/abc"; reject "//evil", "/\\evil", "/login" loops. */
function safeNextPath(raw) {
  if (!raw || typeof raw !== 'string') return null;
  const value = raw.trim();
  if (!value.startsWith('/') || value.startsWith('//') || value.startsWith('/\\')) return null;
  if (/[\u0000-\u001f\u007f]/.test(value)) return null;
  const pathname = value.split(/[?#]/)[0];
  if (pathname === '/login' || pathname === '/register') return null;
  return value;
}

function readableError(error, fallback = '操作失败，请稍后再试') {
  const message = error && typeof error.message === 'string' ? error.message.trim() : '';
  return message || fallback;
}

function normalizeSlug(raw) {
  return String(raw || '')
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^-+/, '')
    .slice(0, 32);
}

function suggestSlug(name) {
  const base = String(name || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);
  return base.length >= 3 ? base : '';
}

function resolveInviteToken(token) {
  if (typeof token === 'string' && token.trim()) return token.trim();
  const match = String(window.location.pathname || '').match(/^\/invite\/([^/]+)\/?$/);
  if (!match) return '';
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return match[1];
  }
}

function roleLabel(role) {
  const raw = String(role || '').trim();
  if (!raw) return '团队成员';
  return ROLE_LABELS[raw.toLowerCase()] || raw;
}

function formatExpiry(value) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日 ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function isUsedMessage(message) {
  return USED_MESSAGE_RE.test(message || '');
}

function isExpiredMessage(message) {
  return EXPIRED_MESSAGE_RE.test(message || '');
}

/* -------------------------------------------------------------------------- */
/*  shared visuals                                                            */
/* -------------------------------------------------------------------------- */

const BRAND_STORIES = {
  login: {
    badge: '多租户客服工作台',
    kicker: 'Moss Desk · 客服工作台',
    title: <>每一句「在吗」，都值得被<em>好好接住</em>。</>,
    lead: '网站聊天、邮件、Instagram 与 WhatsApp 汇进同一个收件箱。AI 帮你起草回复，知识库替你记住答案——把时间留给真正需要你的人。',
    points: [
      { icon: 'inbox', title: '全渠道收件箱', text: '访客消息与邮件，一处回复' },
      { icon: 'sparkles', title: 'AI 回复建议', text: '摘要、情绪判断与中文草稿' },
      { icon: 'leaf', title: '知识库与自动回复', text: '常见问题自动答，复杂问题交给人' },
    ],
    quote: '「客人不该等，也不该被复制粘贴打发了。」',
    by: '林可',
    role: '野径咖啡 · 客服主管',
    color: '#2F6351',
  },
  register: {
    badge: '免费开通工作区',
    kicker: 'Moss Desk · 新建工作区',
    title: <>给你的品牌，留一间<em>会说话的</em>客服小屋。</>,
    lead: '几分钟就能开始营业：预置欢迎语、知识库与自动回复，再把散落在各处的对话收进一个温暖的小屋。',
    points: [
      { icon: 'building', title: '独立工作区', text: '成员、对话与设置彼此隔离' },
      { icon: 'bolt', title: '打开就能用', text: '知识库、自动回复与公开站点已就绪' },
      { icon: 'shield', title: '数据属于你', text: '每个工作区都有自己的站点与密钥' },
    ],
    quote: '「开店那年，我们只有一张吧台，和一句『在吗』。」',
    by: '小野',
    role: '野径咖啡 · 店长',
    color: '#B98B3E',
  },
  invite: {
    badge: '团队邀请',
    kicker: 'Moss Desk · 团队协作',
    title: <>你被邀请，一起<em>照看</em>这间小屋。</>,
    lead: '加入后，你和同事共用同一个收件箱、知识库与自动回复。客户的消息不会再悄悄落在某一个人的收件箱里。',
    points: [
      { icon: 'users', title: '共用收件箱', text: '会话分配、内部备注与在线状态' },
      { icon: 'note', title: '共享知识库', text: '一次撰写，全队都能引用' },
      { icon: 'activity', title: '一起回复', text: 'AI 草稿与快捷回复，谁都能接手' },
    ],
    quote: '「客服不是一个人的事，是一屋子人一起把灯留着。」',
    by: '林可',
    role: '野径咖啡 · 客服主管',
    color: '#2F6351',
  },
};

function Sprig({ leafId }) {
  return (
    <svg className="auth-brand__sprig" viewBox="0 0 420 420" aria-hidden="true" focusable="false">
      <defs>
        <path id={leafId} d="M0 0C16-13 40-15 60-2C42 14 18 14 0 0Z" />
      </defs>
      <g className="auth-brand__sprig-stem">
        <path d="M56 420C126 372 214 302 268 206C296 154 316 96 328 34" />
        <path d="M264 212C300 206 344 190 380 160" />
        <path d="M166 320C134 292 108 258 96 214" />
      </g>
      <g className="auth-brand__sprig-leaves">
        <use href={`#${leafId}`} transform="translate(92 382) rotate(-38) scale(1.5)" />
        <use href={`#${leafId}`} transform="translate(136 348) rotate(148) scale(1.25)" />
        <use href={`#${leafId}`} transform="translate(178 304) rotate(-42) scale(1.55)" />
        <use href={`#${leafId}`} transform="translate(222 262) rotate(142) scale(1.2)" />
        <use href={`#${leafId}`} transform="translate(256 214) rotate(-46) scale(1.45)" />
        <use href={`#${leafId}`} transform="translate(286 160) rotate(140) scale(1.15)" />
        <use href={`#${leafId}`} transform="translate(300 116) rotate(-52) scale(1.3)" />
        <use href={`#${leafId}`} transform="translate(320 68) rotate(120) scale(1.05)" />
      </g>
    </svg>
  );
}

function AuthBrand({ variant = 'login', siteLink = null }) {
  const story = BRAND_STORIES[variant] || BRAND_STORIES.login;
  return (
    <aside className="auth-brand" aria-label="Moss Desk 介绍">
      <span className="auth-brand__grain" aria-hidden="true" />
      <Sprig leafId={`auth-sprig-leaf-${variant}`} />
      <div className="auth-brand__top">
        <Logo light size={36} to="/" />
        <span className="auth-brand__badge"><i aria-hidden="true" />{story.badge}</span>
      </div>
      <div className="auth-brand__body">
        <span className="auth-brand__kicker"><i aria-hidden="true" />{story.kicker}</span>
        <p className="auth-brand__title">{story.title}</p>
        <p className="auth-brand__lead">{story.lead}</p>
        <ul className="auth-brand__points">
          {story.points.map((point) => (
            <li key={point.title}>
              <span className="auth-brand__point-icon"><Icon name={point.icon} size={17} strokeWidth={1.6} /></span>
              <span className="auth-brand__point-text">
                <strong>{point.title}</strong>
                <em>{point.text}</em>
              </span>
            </li>
          ))}
        </ul>
      </div>
      <figure className="auth-brand__quote">
        <Icon name="quote" size={20} className="auth-brand__quote-mark" />
        <blockquote>{story.quote}</blockquote>
        <figcaption>
          <Avatar name={story.by} color={story.color} size={34} />
          <span>
            <strong>{story.by}</strong>
            <em>{story.role}</em>
          </span>
        </figcaption>
      </figure>
      <div className="auth-brand__foot">
        <span>© {new Date().getFullYear()} Moss Desk</span>
        {siteLink && (
          <a href={siteLink.href} target="_blank" rel="noreferrer">{siteLink.label} <Icon name="arrowUpRight" size={12} /></a>
        )}
      </div>
    </aside>
  );
}

function AuthLayout({ variant = 'login', wide = false, siteLink = null, children }) {
  return (
    <div className={`auth-page auth-page--${variant}`}>
      <div className="auth-shell">
        <AuthBrand variant={variant} siteLink={siteLink} />
        <main className="auth-main">
          <div className={`auth-card ${wide ? 'auth-card--wide' : ''}`.trim()}>{children}</div>
        </main>
      </div>
    </div>
  );
}

function AuthField({ id, label, icon, prefix, trailing = false, error, hint, children, className = '' }) {
  const controlClass = [
    'auth-control',
    icon ? 'has-icon' : '',
    trailing ? 'has-trailing' : '',
    prefix ? 'has-prefix' : '',
  ].filter(Boolean).join(' ');
  return (
    <div className={`auth-field ${error ? 'is-error' : ''} ${className}`.trim()}>
      <label className="auth-field__label" htmlFor={id}>{label}</label>
      <div className={controlClass}>
        {icon && <span className="auth-control__icon"><Icon name={icon} size={16} strokeWidth={1.6} /></span>}
        {prefix && <span className="auth-control__prefix">{prefix}</span>}
        {children}
        {trailing}
      </div>
      {error ? (
        <p className="auth-field__msg auth-field__msg--error" id={`${id}-error`} role="alert">{error}</p>
      ) : hint ? (
        <div className="auth-field__msg" id={`${id}-hint`}>{hint}</div>
      ) : null}
    </div>
  );
}

function PasswordEye({ visible, onToggle, disabled = false }) {
  return (
    <button
      type="button"
      className={`auth-eye ${visible ? 'is-on' : ''}`}
      onClick={onToggle}
      aria-label={visible ? '隐藏密码' : '显示密码'}
      aria-pressed={visible}
      title={visible ? '隐藏密码' : '显示密码'}
      disabled={disabled}
    >
      <Icon name="eye" size={17} />
    </button>
  );
}

function AuthAlert({ tone = 'error', icon = 'info', title, children }) {
  return (
    <div className={`auth-alert auth-alert--${tone}`} role={tone === 'error' ? 'alert' : 'status'}>
      <span className="auth-alert__icon"><Icon name={icon} size={15} strokeWidth={1.8} /></span>
      <div className="auth-alert__text">
        {title && <strong>{title}</strong>}
        {children != null && <p>{children}</p>}
      </div>
    </div>
  );
}

function ButtonSpinner() {
  return <span className="auth-spinner" aria-hidden="true" />;
}

/* -------------------------------------------------------------------------- */
/*  LoginPage                                                                 */
/* -------------------------------------------------------------------------- */

export function LoginPage() {
  usePageTitle('登录 · Moss Desk');
  const config = useAuthConfig();
  const demoAccount = config?.demoAccount || null;
  const registrationOpen = Boolean(config?.registrationOpen);
  const siteLink = config?.publicSitePath
    ? { href: config.publicSitePath, label: demoAccount ? '看看演示商店' : '看看公开站点' }
    : null;
  const [form, setForm] = useState({ email: '', password: '' });
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const emailRef = useRef(null);
  const passwordRef = useRef(null);
  const nextPath = useMemo(() => safeNextPath(readQueryParam('next')), []);

  const setField = (key) => (event) => {
    const { value } = event.target;
    setForm((prev) => ({ ...prev, [key]: value }));
    setErrors((prev) => (prev[key] ? { ...prev, [key]: '' } : prev));
    if (formError) setFormError('');
  };

  const fillDemo = () => {
    if (!demoAccount) return;
    setForm({ email: demoAccount.email, password: demoAccount.password });
    setErrors({});
    setFormError('');
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (submitting) return;
    const email = form.email.trim();
    const { password } = form;
    const nextErrors = {};
    if (!email) nextErrors.email = '请输入邮箱地址';
    else if (!EMAIL_RE.test(email)) nextErrors.email = '邮箱格式不正确，请检查一下';
    if (!password) nextErrors.password = '请输入密码';
    else if (password.length < MIN_PASSWORD) nextErrors.password = `密码至少 ${MIN_PASSWORD} 位`;
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length) {
      setFormError('请先补全或修正标红的内容。');
      (nextErrors.email ? emailRef : passwordRef).current?.focus();
      return;
    }
    setSubmitting(true);
    setFormError('');
    try {
      await api('/api/auth/login', { method: 'POST', body: { email, password } });
      const target = safeNextPath(readQueryParam('next')) || '/';
      window.location.assign(target);
    } catch (error) {
      setFormError(readableError(error, '登录失败，请稍后再试'));
      setSubmitting(false);
    }
  };

  return (
    <AuthLayout variant="login" siteLink={siteLink}>
      <header className="auth-card__head">
        <span className="auth-card__kicker"><i aria-hidden="true" />Moss Desk · 登录</span>
        <h1 className="auth-title">欢迎回来<span className="auth-title__dot">.</span></h1>
        <p className="auth-card__sub">用邮箱和密码登录，继续照看今天的对话。</p>
        {nextPath && (
          <p className="auth-return">
            <Icon name="reply" size={13} />
            <span>登录后将返回</span>
            <code>{nextPath}</code>
          </p>
        )}
      </header>

      <form className="auth-form" onSubmit={handleSubmit} noValidate>
        <AuthField id="login-email" label="邮箱" icon="mail" error={errors.email}>
          <input
            id="login-email"
            ref={emailRef}
            name="email"
            type="email"
            className="input auth-input"
            placeholder="you@studio.co"
            value={form.email}
            onChange={setField('email')}
            autoComplete="email"
            inputMode="email"
            autoCapitalize="none"
            spellCheck={false}
            aria-invalid={Boolean(errors.email)}
            aria-describedby={errors.email ? 'login-email-error' : undefined}
            disabled={submitting}
          />
        </AuthField>

        <AuthField
          id="login-password"
          label="密码"
          icon="shield"
          error={errors.password}
          trailing={<PasswordEye visible={showPassword} onToggle={() => setShowPassword((v) => !v)} disabled={submitting} />}
        >
          <input
            id="login-password"
            ref={passwordRef}
            name="password"
            type={showPassword ? 'text' : 'password'}
            className="input auth-input"
            placeholder="输入登录密码"
            value={form.password}
            onChange={setField('password')}
            autoComplete="current-password"
            aria-invalid={Boolean(errors.password)}
            aria-describedby={errors.password ? 'login-password-error' : undefined}
            disabled={submitting}
          />
        </AuthField>

        {formError && <AuthAlert tone="error">{formError}</AuthAlert>}

        <button type="submit" className="btn btn--primary btn--lg btn--block auth-submit" disabled={submitting}>
          {submitting ? (<><ButtonSpinner />正在登录…</>) : (<>登录工作台<Icon name="arrowRight" size={16} /></>)}
        </button>
      </form>

      {demoAccount && (
      <section className="auth-demo" aria-labelledby="login-demo-title">
        <div className="auth-demo__head">
          <span className="auth-demo__icon"><Icon name="coffee" size={16} /></span>
          <div className="auth-demo__title">
            <strong id="login-demo-title">演示账号</strong>
            <span>野径咖啡 · 已备好对话、知识库与订单</span>
          </div>
        </div>
        <dl className="auth-demo__creds">
          <div>
            <dt>邮箱</dt>
            <dd className="mono">{demoAccount.email}</dd>
          </div>
          <div>
            <dt>密码</dt>
            <dd className="mono">{demoAccount.password}</dd>
          </div>
        </dl>
        <button type="button" className="auth-demo__fill" onClick={fillDemo} disabled={submitting}>
          <Icon name="sparkles" size={14} />一键填入演示账号
        </button>
      </section>
      )}

      {config && (registrationOpen ? (
        <p className="auth-switch">
          还没有工作区？
          <a className="auth-link" href="/register">免费创建一个<Icon name="arrowRight" size={13} /></a>
        </p>
      ) : (
        <p className="auth-switch">仅限受邀成员登录，没有账号请联系管理员发送邀请链接。</p>
      ))}

      <div className="auth-client">
        <span className="auth-client__label"><Icon name="download" size={13} />手机客户端</span>
        <a className="auth-client__link" href="/download#android">
          <Icon name="android" size={14} />Android APK
        </a>
        <span className="auth-client__sep" aria-hidden="true">·</span>
        <a className="auth-client__link" href="/download#ios">
          <Icon name="apple" size={13} />iOS IPA
        </a>
        <a className="auth-client__more" href="/download">
          安装说明<Icon name="arrowRight" size={12} />
        </a>
      </div>
    </AuthLayout>
  );
}

/* -------------------------------------------------------------------------- */
/*  RegisterPage                                                              */
/* -------------------------------------------------------------------------- */

export function RegisterPage() {
  usePageTitle('创建账号 · Moss Desk');
  const config = useAuthConfig();
  const siteLink = config?.publicSitePath ? { href: config.publicSitePath, label: '看看公开站点' } : null;
  const [form, setForm] = useState({ name: '', email: '', password: '', workspaceName: '', slug: '' });
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const nameRef = useRef(null);
  const emailRef = useRef(null);
  const passwordRef = useRef(null);
  const workspaceRef = useRef(null);
  const slugRef = useRef(null);
  const previewSlug = useMemo(
    () => form.slug || suggestSlug(form.workspaceName),
    [form.slug, form.workspaceName],
  );

  if (!config) {
    return (
      <AuthLayout variant="register" wide siteLink={siteLink}>
        <div className="auth-state" role="status" aria-live="polite">
          <span className="auth-state__mark"><LogoMark size={46} tone="forest" /></span>
          <h1 className="auth-title">正在确认注册入口<span className="auth-title__dot">.</span></h1>
          <p className="auth-card__sub">稍等片刻，马上就好…</p>
          <span className="auth-state__bar" aria-hidden="true"><i /></span>
        </div>
      </AuthLayout>
    );
  }

  if (!config.registrationOpen) {
    return (
      <AuthLayout variant="register" wide siteLink={siteLink}>
        <header className="auth-card__head">
          <span className="auth-card__kicker"><i aria-hidden="true" />Moss Desk · 注册已关闭</span>
          <h1 className="auth-title">当前站点<span className="auth-title__accent">仅限邀请加入</span><span className="auth-title__dot">.</span></h1>
          <p className="auth-card__sub">公开注册已关闭。请使用管理员发送的邀请链接加入工作区，或直接登录已有账号。</p>
        </header>
        <a className="btn btn--primary btn--lg btn--block auth-submit" href="/login">
          前往登录<Icon name="arrowRight" size={16} />
        </a>
      </AuthLayout>
    );
  }

  const setField = (key) => (event) => {
    const raw = event.target.value;
    const value = key === 'slug' ? normalizeSlug(raw) : raw;
    setForm((prev) => ({ ...prev, [key]: value }));
    setErrors((prev) => (prev[key] ? { ...prev, [key]: '' } : prev));
    if (formError) setFormError('');
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (submitting) return;
    const name = form.name.trim();
    const email = form.email.trim();
    const workspaceName = form.workspaceName.trim();
    const slug = form.slug.trim();
    const nextErrors = {};
    if (!name) nextErrors.name = '请输入你的姓名';
    else if (name.length > 40) nextErrors.name = '姓名请控制在 40 字以内';
    if (!email) nextErrors.email = '请输入邮箱地址';
    else if (!EMAIL_RE.test(email)) nextErrors.email = '邮箱格式不正确，请检查一下';
    if (!form.password) nextErrors.password = '请设置登录密码';
    else if (form.password.length < MIN_PASSWORD) nextErrors.password = `密码至少 ${MIN_PASSWORD} 位`;
    if (!workspaceName) nextErrors.workspaceName = '请输入工作区名称';
    else if (workspaceName.length > 40) nextErrors.workspaceName = '工作区名称请控制在 40 字以内';
    if (slug && !SLUG_RE.test(slug)) nextErrors.slug = '站点标识需为 3–32 位小写字母、数字或连字符';
    else if (slug && !/[a-z0-9]/.test(slug)) nextErrors.slug = '站点标识至少包含一个字母或数字';
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length) {
      setFormError('请先补全或修正标红的内容。');
      const firstKey = ['name', 'email', 'password', 'workspaceName', 'slug'].find((key) => nextErrors[key]);
      const refs = { name: nameRef, email: emailRef, password: passwordRef, workspaceName: workspaceRef, slug: slugRef };
      refs[firstKey]?.current?.focus();
      return;
    }
    setSubmitting(true);
    setFormError('');
    try {
      const body = { name, email, password: form.password, workspaceName };
      if (slug) body.slug = slug;
      await api('/api/auth/register', { method: 'POST', body });
      window.location.assign('/');
    } catch (error) {
      const message = readableError(error, '注册失败，请稍后再试');
      setFormError(message);
      if (/(标识|slug|站点地址)/i.test(message)) setErrors((prev) => ({ ...prev, slug: message }));
      setSubmitting(false);
    }
  };

  return (
    <AuthLayout variant="register" wide siteLink={siteLink}>
      <header className="auth-card__head">
        <span className="auth-card__kicker"><i aria-hidden="true" />Moss Desk · 创建账号</span>
        <h1 className="auth-title">开一间自己的<span className="auth-title__accent">客服小屋</span><span className="auth-title__dot">.</span></h1>
        <p className="auth-card__sub">填写下面几项就能开通：我们会预置知识库、自动回复与公开站点，打开就能开始接待访客。</p>
      </header>

      <form className="auth-form" onSubmit={handleSubmit} noValidate>
        <AuthField id="reg-name" label="姓名" icon="users" error={errors.name}>
          <input
            id="reg-name"
            ref={nameRef}
            name="name"
            type="text"
            className="input auth-input"
            placeholder="你的姓名，例如 林可"
            value={form.name}
            onChange={setField('name')}
            autoComplete="name"
            maxLength={40}
            aria-invalid={Boolean(errors.name)}
            aria-describedby={errors.name ? 'reg-name-error' : undefined}
            disabled={submitting}
          />
        </AuthField>

        <AuthField id="reg-email" label="邮箱" icon="mail" error={errors.email}>
          <input
            id="reg-email"
            ref={emailRef}
            name="email"
            type="email"
            className="input auth-input"
            placeholder="you@studio.co"
            value={form.email}
            onChange={setField('email')}
            autoComplete="email"
            inputMode="email"
            autoCapitalize="none"
            spellCheck={false}
            aria-invalid={Boolean(errors.email)}
            aria-describedby={errors.email ? 'reg-email-error' : undefined}
            disabled={submitting}
          />
        </AuthField>

        <AuthField
          id="reg-password"
          label="密码"
          icon="shield"
          error={errors.password}
          trailing={<PasswordEye visible={showPassword} onToggle={() => setShowPassword((v) => !v)} disabled={submitting} />}
          hint="至少 8 位，建议混合字母与数字"
        >
          <input
            id="reg-password"
            ref={passwordRef}
            name="password"
            type={showPassword ? 'text' : 'password'}
            className="input auth-input"
            placeholder="设置登录密码"
            value={form.password}
            onChange={setField('password')}
            autoComplete="new-password"
            minLength={MIN_PASSWORD}
            aria-invalid={Boolean(errors.password)}
            aria-describedby={errors.password ? 'reg-password-error' : 'reg-password-hint'}
            disabled={submitting}
          />
        </AuthField>

        <AuthField id="reg-workspace" label="工作区名称" icon="building" error={errors.workspaceName}>
          <input
            id="reg-workspace"
            ref={workspaceRef}
            name="workspaceName"
            type="text"
            className="input auth-input"
            placeholder="例如 野径咖啡 Wildway Coffee"
            value={form.workspaceName}
            onChange={setField('workspaceName')}
            autoComplete="organization"
            maxLength={40}
            aria-invalid={Boolean(errors.workspaceName)}
            aria-describedby={errors.workspaceName ? 'reg-workspace-error' : undefined}
            disabled={submitting}
          />
        </AuthField>

        <AuthField
          id="reg-slug"
          label={<>站点标识<span className="auth-field__optional">可选</span></>}
          prefix="/site/"
          error={errors.slug}
          hint={(
            <>
              <span className="auth-slug-preview">
                <Icon name="globe" size={13} />
                <span>站点地址预览</span>
                <code>/site/{previewSlug || '自动生成'}</code>
              </span>
              <span className="auth-hint-line">留空则按工作区名称自动生成；仅支持小写字母、数字与连字符（3–32 位）。</span>
            </>
          )}
        >
          <input
            id="reg-slug"
            ref={slugRef}
            name="slug"
            type="text"
            className="input auth-input"
            placeholder="wildway-coffee"
            value={form.slug}
            onChange={setField('slug')}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            maxLength={32}
            aria-invalid={Boolean(errors.slug)}
            aria-describedby={errors.slug ? 'reg-slug-error' : 'reg-slug-hint'}
            disabled={submitting}
          />
        </AuthField>

        {formError && <AuthAlert tone="error">{formError}</AuthAlert>}

        <button type="submit" className="btn btn--primary btn--lg btn--block auth-submit" disabled={submitting}>
          {submitting ? (<><ButtonSpinner />正在创建账号…</>) : (<>创建账号并进入工作台<Icon name="arrowRight" size={16} /></>)}
        </button>
      </form>

      <p className="auth-switch">
        已经有账号了？
        <a className="auth-link" href="/login">直接登录<Icon name="arrowRight" size={13} /></a>
      </p>
      <p className="auth-fineprint">
        <Icon name="shield" size={14} />
        <span>注册后会为你创建一个独立工作区，成员、对话与设置彼此隔离。</span>
      </p>
    </AuthLayout>
  );
}

/* -------------------------------------------------------------------------- */
/*  InvitePage                                                                */
/* -------------------------------------------------------------------------- */

export function InvitePage({ token } = {}) {
  const inviteToken = useMemo(() => resolveInviteToken(token), [token]);
  const invitePath = inviteToken ? `/invite/${encodeURIComponent(inviteToken)}` : '/';
  const loginUrl = `/login?next=${encodeURIComponent(invitePath)}`;

  const [phase, setPhase] = useState('loading'); // loading | ready | error | used
  const [invite, setInvite] = useState(null);
  const [me, setMe] = useState(null);
  const [notice, setNotice] = useState('');
  const [accountExists, setAccountExists] = useState(false);
  const [alreadyMember, setAlreadyMember] = useState(false);
  const [form, setForm] = useState({ name: '', password: '' });
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [busy, setBusy] = useState(''); // '' | register | accept | logout
  const [showPassword, setShowPassword] = useState(false);
  const nameRef = useRef(null);
  const passwordRef = useRef(null);

  const tenantName = String(invite?.tenantName || '').trim() || '团队';
  usePageTitle(phase === 'ready' && invite ? `加入 ${tenantName} · Moss Desk` : '团队邀请 · Moss Desk');
  const config = useAuthConfig();
  const siteLink = config?.publicSitePath ? { href: config.publicSitePath, label: '看看公开站点' } : null;

  const loadInvite = useCallback(async () => {
    if (!inviteToken) {
      setNotice('邀请链接不完整，请向邀请人重新获取一份邀请。');
      setPhase('error');
      return;
    }
    setPhase('loading');
    setNotice('');
    setFormError('');
    setErrors({});
    setAlreadyMember(false);
    const [inviteResult, meResult] = await Promise.allSettled([
      api(`/api/invites/${encodeURIComponent(inviteToken)}`),
      api('/api/auth/me'),
    ]);
    if (meResult.status === 'fulfilled' && meResult.value?.user) setMe(meResult.value);
    else setMe(null);
    if (inviteResult.status !== 'fulfilled') {
      const rawMessage = readableError(inviteResult.reason, '');
      const message = rawMessage && !/^请求失败/.test(rawMessage)
        ? rawMessage
        : '这份邀请可能已失效或已被使用，请向邀请人重新获取。';
      setNotice(message);
      setPhase(isUsedMessage(rawMessage) || isUsedMessage(message) ? 'used' : 'error');
      return;
    }
    const data = inviteResult.value || {};
    setInvite(data);
    setAccountExists(Boolean(data.accountExists));
    if (data.accepted === true || data.status === 'accepted' || data.acceptedAt || data.usedAt || data.consumedAt) {
      setNotice('这份邀请已经被接受了，每份邀请只能使用一次。');
      setPhase('used');
      return;
    }
    setPhase('ready');
  }, [inviteToken]);

  useEffect(() => {
    loadInvite();
  }, [loadInvite]);

  const expiryText = useMemo(() => formatExpiry(invite?.expiresAt), [invite?.expiresAt]);
  const expired = useMemo(() => {
    if (!invite?.expiresAt) return false;
    const time = new Date(invite.expiresAt).getTime();
    return Number.isFinite(time) && time < Date.now();
  }, [invite?.expiresAt]);

  const loggedIn = Boolean(me?.user);
  const myEmail = String(me?.user?.email || '').trim();
  const invitedEmail = String(invite?.email || '').trim();
  const emailMatches = Boolean(myEmail) && (!invitedEmail || myEmail.toLowerCase() === invitedEmail.toLowerCase());
  const role = roleLabel(invite?.role);
  const inviterName = String(invite?.invitedByName || '').trim();
  const inviterDisplay = inviterName || `${tenantName} 团队`;
  const errorNotice = formError ? <AuthAlert tone="error">{formError}</AuthAlert> : null;

  const updateForm = (key) => (event) => {
    const { value } = event.target;
    setForm((prev) => ({ ...prev, [key]: value }));
    setErrors((prev) => (prev[key] ? { ...prev, [key]: '' } : prev));
    if (formError) setFormError('');
  };

  const handleRegister = async (event) => {
    event.preventDefault();
    if (busy) return;
    const name = form.name.trim();
    const { password } = form;
    const nextErrors = {};
    if (!name) nextErrors.name = '请输入你的姓名';
    if (!password) nextErrors.password = '请设置登录密码';
    else if (password.length < MIN_PASSWORD) nextErrors.password = `密码至少 ${MIN_PASSWORD} 位`;
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length) {
      setFormError('请先补全或修正标红的内容。');
      (nextErrors.name ? nameRef : passwordRef).current?.focus();
      return;
    }
    setBusy('register');
    setFormError('');
    try {
      await api(`/api/invites/${encodeURIComponent(inviteToken)}/register`, {
        method: 'POST',
        body: { name, password },
      });
      window.location.assign('/');
    } catch (error) {
      const message = readableError(error, '创建账号失败，请稍后再试');
      if (/已有账号|已注册|ACCOUNT_EXISTS/i.test(message)) {
        setAccountExists(true);
        setErrors({});
      } else if (isUsedMessage(message)) {
        setNotice(message);
        setPhase('used');
        return;
      } else if (isExpiredMessage(message)) {
        setNotice(message);
        setPhase('error');
        return;
      }
      setFormError(message);
      setBusy('');
    }
  };

  const handleAccept = async () => {
    if (busy) return;
    setBusy('accept');
    setFormError('');
    try {
      await api(`/api/invites/${encodeURIComponent(inviteToken)}/accept`, { method: 'POST', body: {} });
      window.location.assign('/');
    } catch (error) {
      const message = readableError(error, '接受邀请失败，请稍后再试');
      if (/已是|已经是|已经加入|已加入/.test(message) && !/邀请已|链接已/.test(message)) {
        setAlreadyMember(true);
        setNotice('');
        setBusy('');
        return;
      }
      if (isUsedMessage(message)) {
        setNotice(message);
        setPhase('used');
        return;
      }
      if (isExpiredMessage(message)) {
        setNotice(message);
        setPhase('error');
        return;
      }
      setFormError(message);
      setBusy('');
    }
  };

  const handleSwitchAccount = async () => {
    if (busy) return;
    setBusy('logout');
    setFormError('');
    try {
      await api('/api/auth/logout', { method: 'POST', body: {} });
    } catch {
      /* 即使登出接口失败也继续前往登录页，让用户重新输入账号密码 */
    }
    window.location.assign(loginUrl);
  };

  return (
    <AuthLayout variant="invite" wide siteLink={siteLink}>
      {phase === 'loading' && (
        <div className="auth-state" role="status" aria-live="polite">
          <span className="auth-state__mark"><LogoMark size={46} tone="forest" /></span>
          <h1 className="auth-title">正在核对邀请<span className="auth-title__dot">.</span></h1>
          <p className="auth-card__sub">正在确认邀请信息与你的登录状态，稍等片刻…</p>
          <span className="auth-state__bar" aria-hidden="true"><i /></span>
        </div>
      )}

      {phase === 'error' && (
        <div className="auth-state">
          <span className="auth-state__icon auth-state__icon--warn"><Icon name="info" size={25} /></span>
          <span className="auth-card__kicker"><i aria-hidden="true" />团队邀请</span>
          <h1 className="auth-title">这份邀请<em>用不了</em><span className="auth-title__dot">.</span></h1>
          <p className="auth-card__sub">{notice || '邀请链接无效或已过期，请向邀请人重新获取。'}</p>
          <div className="auth-state__actions">
            <button type="button" className="btn btn--primary btn--lg" onClick={loadInvite}>
              <Icon name="refresh" size={15} />重新加载
            </button>
            <a className="btn btn--outline btn--lg" href="/login">前往登录</a>
          </div>
          <p className="auth-hintline">邀请链接有效期 7 天；过期或已被使用后，需要邀请人重新发送。</p>
        </div>
      )}

      {phase === 'used' && (
        <div className="auth-state">
          <span className="auth-state__icon"><Icon name="checkCircle" size={26} /></span>
          <span className="auth-card__kicker"><i aria-hidden="true" />团队邀请</span>
          <h1 className="auth-title">这份邀请<em>已经被接受</em><span className="auth-title__dot">.</span></h1>
          <p className="auth-card__sub">{notice || '每份邀请只能使用一次；如果你已经加入团队，直接登录进入工作台即可。'}</p>
          <div className="auth-state__actions">
            {loggedIn ? (
              <a className="btn btn--primary btn--lg" href="/"><Icon name="inbox" size={15} />进入工作台</a>
            ) : (
              <a className="btn btn--primary btn--lg" href="/login"><Icon name="arrowRight" size={15} />去登录</a>
            )}
            {!loggedIn && <a className="btn btn--outline btn--lg" href="/">返回首页</a>}
          </div>
          <p className="auth-hintline">登录后可在侧边栏切换工作区；如果这不是你本人操作，请联系邀请人重新处理。</p>
        </div>
      )}

      {phase === 'ready' && invite && expired && (
        <div className="auth-state">
          <span className="auth-state__icon auth-state__icon--warn"><Icon name="clock" size={25} /></span>
          <span className="auth-card__kicker"><i aria-hidden="true" />团队邀请</span>
          <h1 className="auth-title">这份邀请<em>已过期</em><span className="auth-title__dot">.</span></h1>
          <p className="auth-card__sub">
            对 {tenantName} 的邀请已于 {expiryText} 过期。请联系 {inviterDisplay} 重新发送一份邀请。
          </p>
          <div className="auth-state__actions">
            <button type="button" className="btn btn--primary btn--lg" onClick={loadInvite}>
              <Icon name="refresh" size={15} />重新加载
            </button>
            <a className="btn btn--outline btn--lg" href="/login">前往登录</a>
          </div>
        </div>
      )}

      {phase === 'ready' && invite && !expired && (
        <>
          <header className="auth-card__head">
            <span className="auth-card__kicker"><i aria-hidden="true" />团队邀请</span>
            <h1 className="auth-title">加入 {tenantName}<span className="auth-title__dot">.</span></h1>
            <p className="auth-card__sub">
              <strong>{inviterDisplay}</strong> 邀请你成为 {tenantName} 的一员，一起照看这里的每一条对话。
            </p>
          </header>

          <div className="auth-invite">
            <div className="auth-invite__top">
              <Avatar name={inviterDisplay} color="#2F6351" size={42} />
              <div className="auth-invite__who">
                <strong>{inviterDisplay}</strong>
                <span>邀请你以「{role}」身份加入 {tenantName}</span>
              </div>
              <span className="tag tag--coral auth-role">{role}</span>
            </div>
            <dl className="auth-invite__meta">
              <div>
                <dt><Icon name="mail" size={14} />邀请邮箱</dt>
                <dd>{invitedEmail || '—'}</dd>
              </div>
              {invite.tenantSlug && (
                <div>
                  <dt><Icon name="globe" size={14} />站点地址</dt>
                  <dd>
                    <a className="auth-link auth-link--plain" href={`/site/${invite.tenantSlug}`} target="_blank" rel="noreferrer">
                      /site/{invite.tenantSlug}<Icon name="arrowUpRight" size={12} />
                    </a>
                  </dd>
                </div>
              )}
              {expiryText && (
                <div>
                  <dt><Icon name="clock" size={14} />有效期至</dt>
                  <dd>{expiryText}</dd>
                </div>
              )}
            </dl>
          </div>

          {loggedIn && emailMatches && (
            <div className="auth-actions">
              {errorNotice}
              {alreadyMember ? (
                <>
                  <AuthAlert tone="info" icon="checkCircle">你已经是 {tenantName} 的成员了，可以直接进入工作台。</AuthAlert>
                  <a className="btn btn--primary btn--lg btn--block auth-submit" href="/">
                    进入工作台<Icon name="arrowRight" size={16} />
                  </a>
                </>
              ) : (
                <>
                  <div className="auth-note">
                    <Icon name="checkCircle" size={16} />
                    <span>你已登录为 <strong>{myEmail}</strong>，与邀请邮箱一致，点击下方按钮即可加入 {tenantName}。</span>
                  </div>
                  <button
                    type="button"
                    className="btn btn--primary btn--lg btn--block auth-submit"
                    onClick={handleAccept}
                    disabled={Boolean(busy)}
                  >
                    {busy === 'accept' ? (<><ButtonSpinner />正在加入…</>) : (<>接受邀请并加入<Icon name="arrowRight" size={16} /></>)}
                  </button>
                </>
              )}
              <a className="auth-switch auth-switch--inline" href="/">暂不加入，返回工作台</a>
            </div>
          )}

          {loggedIn && !emailMatches && (
            <div className="auth-actions">
              {errorNotice}
              <AuthAlert tone="warn" icon="info" title="当前登录账号与邀请邮箱不一致">
                你登录的是 {myEmail || '另一个账号'}，而这份邀请发送给 {invitedEmail || '另一位成员'}。请切换到受邀邮箱的账号后再接受邀请。
              </AuthAlert>
              <button
                type="button"
                className="btn btn--primary btn--lg btn--block auth-submit"
                onClick={handleSwitchAccount}
                disabled={Boolean(busy)}
              >
                {busy === 'logout' ? (<><ButtonSpinner />正在退出…</>) : (<>退出并切换账号<Icon name="arrowRight" size={16} /></>)}
              </button>
              <a className="btn btn--outline btn--lg btn--block" href="/">暂不切换，返回工作台</a>
            </div>
          )}

          {!loggedIn && accountExists && (
            <div className="auth-actions">
              {errorNotice}
              <div className="auth-note">
                <Icon name="info" size={16} />
                <span>邮箱 <strong>{invitedEmail || '—'}</strong> 已有 Moss Desk 账号，请先登录，再回到这里接受邀请。</span>
              </div>
              <a className="btn btn--primary btn--lg btn--block auth-submit" href={loginUrl}>
                去登录并接受邀请<Icon name="arrowRight" size={16} />
              </a>
              <p className="auth-hintline">登录后会自动回到这个邀请页，点击“接受邀请”即可加入 {tenantName}。</p>
            </div>
          )}

          {!loggedIn && !accountExists && (
            <>
              <div className="auth-fixed">
                <span className="auth-fixed__icon"><Icon name="mail" size={15} /></span>
                <div className="auth-fixed__text">
                  <span>邀请邮箱</span>
                  <strong>{invitedEmail || '—'}</strong>
                </div>
                <span className="auth-fixed__lock"><Icon name="shield" size={13} />不可修改</span>
              </div>
              <form className="auth-form auth-form--invite" onSubmit={handleRegister} noValidate>
                <AuthField id="invite-name" label="你的姓名" icon="users" error={errors.name}>
                  <input
                    id="invite-name"
                    ref={nameRef}
                    name="name"
                    type="text"
                    className="input auth-input"
                    placeholder="同事看到的名字，例如 林可"
                    value={form.name}
                    onChange={updateForm('name')}
                    autoComplete="name"
                    maxLength={40}
                    aria-invalid={Boolean(errors.name)}
                    aria-describedby={errors.name ? 'invite-name-error' : undefined}
                    disabled={busy === 'register'}
                  />
                </AuthField>
                <AuthField
                  id="invite-password"
                  label="设置密码"
                  icon="shield"
                  error={errors.password}
                  trailing={<PasswordEye visible={showPassword} onToggle={() => setShowPassword((v) => !v)} disabled={busy === 'register'} />}
                  hint="至少 8 位，之后用它登录 Moss Desk"
                >
                  <input
                    id="invite-password"
                    ref={passwordRef}
                    name="password"
                    type={showPassword ? 'text' : 'password'}
                    className="input auth-input"
                    placeholder="设置登录密码"
                    value={form.password}
                    onChange={updateForm('password')}
                    autoComplete="new-password"
                    minLength={MIN_PASSWORD}
                    aria-invalid={Boolean(errors.password)}
                    aria-describedby={errors.password ? 'invite-password-error' : 'invite-password-hint'}
                    disabled={busy === 'register'}
                  />
                </AuthField>
                {errorNotice}
                <button type="submit" className="btn btn--primary btn--lg btn--block auth-submit" disabled={Boolean(busy)}>
                  {busy === 'register' ? (<><ButtonSpinner />正在创建账号…</>) : (<>创建账号并接受邀请<Icon name="arrowRight" size={16} /></>)}
                </button>
              </form>
              <p className="auth-hintline auth-hintline--top">
                该邮箱还没有 Moss Desk 账号，设置姓名与密码即可创建账号并加入 {tenantName}。
              </p>
            </>
          )}
        </>
      )}
    </AuthLayout>
  );
}
