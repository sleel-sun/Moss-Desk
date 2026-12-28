import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../lib/api.js';
import Logo, { LogoMark } from '../components/Logo.jsx';
import Icon from '../components/Icon.jsx';
import { Avatar } from '../components/ui.jsx';
import '../styles/auth.css';

const SLUG_RE = /^[a-z0-9-]{3,32}$/;
const LOGIN_URL = '/login?next=%2Fonboarding';
const MAX_NAME = 40;
const MAX_DESCRIPTION = 200;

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

/* -------------------------------------------------------------------------- */
/*  brand panel                                                               */
/* -------------------------------------------------------------------------- */

const BRAND_POINTS = [
  { icon: 'building', title: '独立的数据', text: '成员、会话与设置互不打扰' },
  { icon: 'globe', title: '公开站点', text: '自动生成 /site/<slug> 商店页' },
  { icon: 'shield', title: '各自的配置', text: 'AI、邮件与支付独立开关' },
];

function OnboardBrand() {
  return (
    <aside className="onboard-brand" aria-label="Moss Desk 多工作区介绍">
      <span className="onboard-brand__grain" aria-hidden="true" />
      <svg className="onboard-brand__sprig" viewBox="0 0 420 420" aria-hidden="true" focusable="false">
        <defs>
          <path id="onboard-sprig-leaf" d="M0 0C16-13 40-15 60-2C42 14 18 14 0 0Z" />
        </defs>
        <g className="onboard-brand__sprig-stem">
          <path d="M56 420C126 372 214 302 268 206C296 154 316 96 328 34" />
          <path d="M264 212C300 206 344 190 380 160" />
          <path d="M166 320C134 292 108 258 96 214" />
        </g>
        <g className="onboard-brand__sprig-leaves">
          <use href="#onboard-sprig-leaf" transform="translate(92 382) rotate(-38) scale(1.5)" />
          <use href="#onboard-sprig-leaf" transform="translate(136 348) rotate(148) scale(1.25)" />
          <use href="#onboard-sprig-leaf" transform="translate(178 304) rotate(-42) scale(1.55)" />
          <use href="#onboard-sprig-leaf" transform="translate(222 262) rotate(142) scale(1.2)" />
          <use href="#onboard-sprig-leaf" transform="translate(256 214) rotate(-46) scale(1.45)" />
          <use href="#onboard-sprig-leaf" transform="translate(286 160) rotate(140) scale(1.15)" />
          <use href="#onboard-sprig-leaf" transform="translate(300 116) rotate(-52) scale(1.3)" />
          <use href="#onboard-sprig-leaf" transform="translate(320 68) rotate(120) scale(1.05)" />
        </g>
      </svg>
      <div className="onboard-brand__top">
        <Logo light size={36} to="/" />
        <span className="onboard-brand__badge"><i aria-hidden="true" />新建工作区</span>
      </div>
      <div className="onboard-brand__body">
        <span className="onboard-brand__kicker"><i aria-hidden="true" />Moss Desk · 新工作区</span>
        <p className="onboard-brand__title">山野很大，再给新的品牌<em>点一盏灯</em>。</p>
        <p className="onboard-brand__lead">每个工作区都有独立的收件箱、知识库、自动回复与公开站点。创建后，你可以随时在侧边栏切换。</p>
        <ul className="onboard-brand__points">
          {BRAND_POINTS.map((point) => (
            <li key={point.title}>
              <span className="onboard-brand__point-icon"><Icon name={point.icon} size={17} strokeWidth={1.6} /></span>
              <span className="onboard-brand__point-text">
                <strong>{point.title}</strong>
                <em>{point.text}</em>
              </span>
            </li>
          ))}
        </ul>
      </div>
      <figure className="onboard-brand__quote">
        <Icon name="quote" size={20} className="onboard-brand__quote-mark" />
        <blockquote>「山野很大，先给这间小屋点一盏灯。」</blockquote>
        <figcaption>
          <Avatar name="小野" color="#B98B3E" size={34} />
          <span>
            <strong>小野</strong>
            <em>野径咖啡 · 店长</em>
          </span>
        </figcaption>
      </figure>
      <div className="onboard-brand__foot">
        <span>© {new Date().getFullYear()} Moss Desk</span>
        <a href="/site/wildway" target="_blank" rel="noreferrer">看看演示商店 <Icon name="arrowUpRight" size={12} /></a>
      </div>
    </aside>
  );
}

/* -------------------------------------------------------------------------- */
/*  small pieces                                                              */
/* -------------------------------------------------------------------------- */

function OnboardField({ id, label, icon, prefix, error, hint, children, className = '' }) {
  const controlClass = [
    'onboard-control',
    icon ? 'has-icon' : '',
    prefix ? 'has-prefix' : '',
  ].filter(Boolean).join(' ');
  return (
    <div className={`onboard-field ${error ? 'is-error' : ''} ${className}`.trim()}>
      <label className="onboard-field__label" htmlFor={id}>{label}</label>
      <div className={controlClass}>
        {icon && <span className="onboard-control__icon"><Icon name={icon} size={16} strokeWidth={1.6} /></span>}
        {prefix && <span className="onboard-control__prefix">{prefix}</span>}
        {children}
      </div>
      {error ? (
        <p className="onboard-field__msg onboard-field__msg--error" id={`${id}-error`} role="alert">{error}</p>
      ) : hint ? (
        <div className="onboard-field__msg" id={`${id}-hint`}>{hint}</div>
      ) : null}
    </div>
  );
}

function OnboardAlert({ tone = 'error', icon = 'info', children }) {
  return (
    <div className={`onboard-alert onboard-alert--${tone}`} role={tone === 'error' ? 'alert' : 'status'}>
      <span className="onboard-alert__icon"><Icon name={icon} size={15} strokeWidth={1.8} /></span>
      <div className="onboard-alert__text">{children != null && <p>{children}</p>}</div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*  OnboardingPage                                                            */
/* -------------------------------------------------------------------------- */

export function OnboardingPage() {
  usePageTitle('新建工作区 · Moss Desk');
  const [phase, setPhase] = useState('checking'); // checking | error | ready
  const [me, setMe] = useState(null);
  const [loadError, setLoadError] = useState('');
  const [form, setForm] = useState({ name: '', slug: '', description: '' });
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const nameRef = useRef(null);
  const slugRef = useRef(null);
  const descriptionRef = useRef(null);

  const loadMe = useCallback(async () => {
    setPhase('checking');
    setLoadError('');
    try {
      const data = await api('/api/auth/me');
      if (!data || !data.user) {
        window.location.assign(LOGIN_URL);
        return;
      }
      setMe(data);
      setPhase('ready');
    } catch (error) {
      const message = readableError(error, '无法连接到服务器，请稍后再试');
      if (error?.status === 401 || /未登录|请先登录|登录已过期|登录状态|401|unauthorized/i.test(message)) {
        window.location.assign(LOGIN_URL);
        return;
      }
      setLoadError(message);
      setPhase('error');
    }
  }, []);

  useEffect(() => {
    loadMe();
  }, [loadMe]);

  const existingTenants = useMemo(() => (Array.isArray(me?.tenants) ? me.tenants : []), [me]);
  const previewSlug = useMemo(
    () => form.slug || suggestSlug(form.name),
    [form.slug, form.name],
  );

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
    const slug = form.slug.trim();
    const description = form.description.trim();
    const nextErrors = {};
    if (!name) nextErrors.name = '请输入工作区名称';
    else if (name.length > MAX_NAME) nextErrors.name = `工作区名称请控制在 ${MAX_NAME} 字以内`;
    if (slug && !SLUG_RE.test(slug)) nextErrors.slug = '站点标识需为 3–32 位小写字母、数字或连字符';
    else if (slug && !/[a-z0-9]/.test(slug)) nextErrors.slug = '站点标识至少包含一个字母或数字';
    if (description.length > MAX_DESCRIPTION) nextErrors.description = `简介请控制在 ${MAX_DESCRIPTION} 字以内`;
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length) {
      setFormError('请先补全或修正标红的内容。');
      const firstKey = ['name', 'slug', 'description'].find((key) => nextErrors[key]);
      const refs = { name: nameRef, slug: slugRef, description: descriptionRef };
      refs[firstKey]?.current?.focus();
      return;
    }
    setSubmitting(true);
    setFormError('');
    try {
      const body = { name };
      if (slug) body.slug = slug;
      if (description) body.description = description;
      await api('/api/tenants', { method: 'POST', body });
      window.location.assign('/');
    } catch (error) {
      const message = readableError(error, '创建失败，请稍后再试');
      if (error?.status === 401 || /未登录|请先登录|登录已过期|登录状态|401|unauthorized/i.test(message)) {
        window.location.assign(LOGIN_URL);
        return;
      }
      if (/(标识|slug|站点地址|网址)/i.test(message)) {
        setErrors((prev) => ({ ...prev, slug: message }));
        setFormError('');
      } else {
        setFormError(message);
      }
      setSubmitting(false);
    }
  };

  return (
    <div className="onboard-page">
      <div className="onboard-shell">
        <OnboardBrand />
        <main className="onboard-main">
          <div className="onboard-card">
            {phase === 'checking' && (
              <div className="onboard-state" role="status" aria-live="polite">
                <span className="onboard-state__mark"><LogoMark size={46} tone="forest" /></span>
                <h1 className="onboard-title">正在确认登录状态<span className="onboard-title__dot">.</span></h1>
                <p className="onboard-card__sub">马上就好，正在读取当前账号与已有工作区…</p>
                <span className="onboard-state__bar" aria-hidden="true"><i /></span>
              </div>
            )}

            {phase === 'error' && (
              <div className="onboard-state">
                <span className="onboard-state__icon onboard-state__icon--warn"><Icon name="info" size={25} /></span>
                <span className="onboard-card__kicker"><i aria-hidden="true" />Moss Desk · 新建工作区</span>
                <h1 className="onboard-title">暂时连不上服务器<span className="onboard-title__dot">.</span></h1>
                <p className="onboard-card__sub">{loadError || '请确认服务正在运行，然后再试一次。'}</p>
                <div className="onboard-state__actions">
                  <button type="button" className="btn btn--primary btn--lg" onClick={loadMe}>
                    <Icon name="refresh" size={15} />重试
                  </button>
                  <a className="btn btn--outline btn--lg" href="/">返回工作台</a>
                </div>
              </div>
            )}

            {phase === 'ready' && (
              <>
                <header className="onboard-card__head">
                  <span className="onboard-card__kicker"><i aria-hidden="true" />Moss Desk · 新建工作区</span>
                  <h1 className="onboard-title">再开一间小屋<span className="onboard-title__dot">.</span></h1>
                  <p className="onboard-card__sub">
                    为另一个品牌或团队准备独立的一套客服空间：收件箱、知识库与公开站点互不打扰。创建后会立即切换过去。
                  </p>
                </header>

                <div className="onboard-account">
                  <Avatar name={me?.user?.name || 'M'} color="#2F6351" size={40} />
                  <div className="onboard-account__text">
                    <span>当前登录账号</span>
                    <strong>{me?.user?.name || '已登录用户'}</strong>
                    <em>{me?.user?.email || ''}</em>
                  </div>
                  {existingTenants.length > 0 && (
                    <div className="onboard-account__tenants">
                      <span>已有工作区 {existingTenants.length} 个</span>
                      <div className="onboard-account__chips">
                        {existingTenants.slice(0, 3).map((tenant) => (
                          <span key={tenant.id || tenant.slug || tenant.name} className="onboard-chip">
                            <Icon name="leaf" size={12} />{tenant.name || tenant.slug}
                          </span>
                        ))}
                        {existingTenants.length > 3 && (
                          <span className="onboard-chip onboard-chip--more">+{existingTenants.length - 3}</span>
                        )}
                      </div>
                    </div>
                  )}
                </div>

                <form className="onboard-form" onSubmit={handleSubmit} noValidate>
                  <OnboardField id="onboard-name" label="工作区名称" icon="building" error={errors.name}>
                    <input
                      id="onboard-name"
                      ref={nameRef}
                      name="name"
                      type="text"
                      className="input onboard-input"
                      placeholder="例如 山野杂货 Mountain Goods"
                      value={form.name}
                      onChange={setField('name')}
                      autoComplete="organization"
                      maxLength={MAX_NAME}
                      aria-invalid={Boolean(errors.name)}
                      aria-describedby={errors.name ? 'onboard-name-error' : undefined}
                      disabled={submitting}
                    />
                  </OnboardField>

                  <OnboardField
                    id="onboard-slug"
                    label={<>站点标识<span className="onboard-field__optional">可选</span></>}
                    prefix="/site/"
                    error={errors.slug}
                    hint={(
                      <>
                        <span className="onboard-slug-preview">
                          <Icon name="globe" size={13} />
                          <span>站点地址预览</span>
                          <code>/site/{previewSlug || '自动生成'}</code>
                        </span>
                        <span className="onboard-hint-line">留空则按名称自动生成；仅支持小写字母、数字与连字符（3–32 位）。</span>
                      </>
                    )}
                  >
                    <input
                      id="onboard-slug"
                      ref={slugRef}
                      name="slug"
                      type="text"
                      className="input onboard-input"
                      placeholder="mountain-goods"
                      value={form.slug}
                      onChange={setField('slug')}
                      autoComplete="off"
                      autoCapitalize="none"
                      spellCheck={false}
                      maxLength={32}
                      aria-invalid={Boolean(errors.slug)}
                      aria-describedby={errors.slug ? 'onboard-slug-error' : 'onboard-slug-hint'}
                      disabled={submitting}
                    />
                  </OnboardField>

                  <OnboardField
                    id="onboard-description"
                    label={<>工作区简介<span className="onboard-field__optional">可选</span></>}
                    error={errors.description}
                    hint={(
                      <span className="onboard-count">
                        <span>一句话介绍你的品牌，会显示在公开站点与访客欢迎语旁。</span>
                        <em>{form.description.length}/{MAX_DESCRIPTION}</em>
                      </span>
                    )}
                  >
                    <textarea
                      id="onboard-description"
                      ref={descriptionRef}
                      name="description"
                      className="textarea onboard-textarea"
                      rows={3}
                      maxLength={MAX_DESCRIPTION}
                      placeholder="例如：山野杂货，只卖走路时顺手捡到的好东西。"
                      value={form.description}
                      onChange={setField('description')}
                      aria-invalid={Boolean(errors.description)}
                      aria-describedby={errors.description ? 'onboard-description-error' : 'onboard-description-hint'}
                      disabled={submitting}
                    />
                  </OnboardField>

                  {formError && <OnboardAlert tone="error">{formError}</OnboardAlert>}

                  <div className="onboard-actions">
                    <button type="submit" className="btn btn--primary btn--lg btn--block onboard-submit" disabled={submitting}>
                      {submitting ? (
                        <><span className="onboard-spinner" aria-hidden="true" />正在创建工作区…</>
                      ) : (
                        <>创建工作区并进入<Icon name="arrowRight" size={16} /></>
                      )}
                    </button>
                    <a className="onboard-skip" href="/">
                      <Icon name="chevronLeft" size={14} />跳过，返回工作台
                    </a>
                  </div>
                </form>

                <p className="onboard-fineprint">
                  <Icon name="shield" size={14} />
                  <span>创建后可在设置里修改名称与简介，也能邀请同事一起照看新的工作区。</span>
                </p>
              </>
            )}
          </div>
        </main>
      </div>
    </div>
  );
}
