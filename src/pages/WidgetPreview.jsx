import { useEffect, useState } from 'react';
import { api } from '../lib/api.js';
import { Link } from '../lib/router.jsx';
import { toast } from '../lib/toast.js';
import Icon from '../components/Icon.jsx';
import Logo, { LogoMark } from '../components/Logo.jsx';
import ChatWidget from '../components/ChatWidget.jsx';

const FALLBACK = {
  brandName: '野径咖啡',
  replyTime: '通常 1 分钟内回复',
  color: '#1F4D3E',
  accent: '#E86745',
  greeting: '嗨，需要帮你挑一支豆子吗？',
  introTitle: '嗨，我是小野',
  introText: '野径咖啡的在线助手，通常 1 分钟内回复。',
  quickReplies: ['推荐一支手冲豆', '我的订单到哪了？', '订阅怎么暂停？'],
  showBranding: true,
};

const STEPS = [
  {
    n: '01',
    title: '以访客身份发一条消息',
    text: '在左侧面板里提个问题，比如「推荐一支手冲豆」，或者输入你的订单号。',
  },
  {
    n: '02',
    title: '回到收件箱，以客服身份回复',
    text: '新对话会实时出现在收件箱顶部。选中它，用右侧的回复框写下回复并发送。',
  },
  {
    n: '03',
    title: '看消息实时回到这里',
    text: '不用刷新。客服的回复、输入中提示，都会通过实时连接出现在这个面板里。',
  },
];

function extractSiteHost(domain) {
  const raw = String(domain || '').split(/[,\s]+/).map((v) => v.trim()).find(Boolean) || '';
  if (!raw) return '';
  return raw.replace(/^https?:\/\//i, '').replace(/\/.*$/, '').replace(/^\*\./, '');
}

function siteHrefForHost(host) {
  if (!host) return '';
  const scheme = /^(localhost|127\.|\[::1\])/i.test(host) ? 'http' : 'https';
  return `${scheme}://${host}`;
}

export default function WidgetPreview({ siteKey = '' }) {
  const requestedKey = typeof siteKey === 'string' ? siteKey.trim() : '';
  const [boot, setBoot] = useState(null);
  const [site, setSite] = useState(null);
  const [siteError, setSiteError] = useState('');
  const [sessionKey, setSessionKey] = useState(0);
  const [copied, setCopied] = useState(false);
  const [redirecting, setRedirecting] = useState(false);

  useEffect(() => {
    let alive = true;
    const previewPath = requestedKey ? `/widget/${encodeURIComponent(requestedKey)}` : '/widget';
    api('/api/bootstrap')
      .then((data) => { if (alive) setBoot(data); })
      .catch((err) => {
        if (!alive) return;
        // 独立预览页也需要登录态：会话失效时跳登录页（登录后回到原预览页），不静默渲染空数据。
        if (err?.status === 401) {
          setRedirecting(true);
          window.location.assign(`/login?next=${encodeURIComponent(previewPath)}`);
          return;
        }
        setBoot({ settings: {}, workspace: {}, team: [] });
      });
    return () => { alive = false; };
  }, [requestedKey]);

  useEffect(() => {
    if (!requestedKey) {
      setSite(null);
      setSiteError('');
      return undefined;
    }
    let alive = true;
    setSite(null);
    setSiteError('');
    fetch(`/api/public/site/${encodeURIComponent(requestedKey)}`, { credentials: 'same-origin' })
      .then(async (res) => {
        const data = await res.json().catch(() => null);
        if (!res.ok) {
          const err = new Error(data?.error || '站点不存在或已删除');
          err.status = res.status;
          throw err;
        }
        return data;
      })
      .then((data) => { if (alive) setSite(data); })
      .catch((err) => {
        if (!alive) return;
        setSite(null);
        setSiteError(err?.message || '无法加载站点配置');
      });
    return () => { alive = false; };
  }, [requestedKey]);

  // 指定网站时以该网站为准；/widget 仍优先对齐默认网站（key 可能与租户 slug 不同）。
  const tenantSlug = boot?.auth?.tenant?.slug || boot?.tenant?.slug || boot?.workspace?.slug || 'wildway';
  const websites = Array.isArray(boot?.websites) ? boot.websites : [];
  const defaultWebsite = websites.find((w) => w.isDefault);
  const slug = requestedKey || defaultWebsite?.key || tenantSlug;
  const isDemo = site ? Boolean(site.demo) : tenantSlug === 'wildway';
  const workspace = site ? { ...(site.workspace || {}) } : { ...(boot?.workspace || {}) };
  const tenantName = site?.tenant?.name || boot?.auth?.tenant?.name || workspace.name || '';
  const siteWidget = site?.settings?.widget || null;
  const fallback = isDemo ? FALLBACK : {
    ...FALLBACK,
    brandName: tenantName || slug,
    greeting: `嗨，需要 ${tenantName || '我们'} 帮忙吗？`,
    introTitle: `嗨，这里是 ${tenantName || slug}`,
    introText: `${tenantName || slug} 的在线客服，通常 1 分钟内回复。`,
    quickReplies: [],
  };
  const widget = { ...fallback, ...(siteWidget || (!requestedKey ? boot?.settings?.widget : null) || {}) };
  const brandName = isDemo
    ? (widget.brandName || tenantName || FALLBACK.brandName)
    : (widget.brandName || tenantName || slug);
  const tokenKey = `moss.widget.preview.${slug}`;
  const siteHost = extractSiteHost(site?.website?.domain) || `${slug}.moss.chat`;
  const concreteSiteHref = siteHrefForHost(extractSiteHost(site?.website?.domain));
  const siteHref = requestedKey
    ? (concreteSiteHref || (isDemo ? `/site/${encodeURIComponent(slug)}` : ''))
    : `/site/${encodeURIComponent(slug)}`;
  const settingsHref = requestedKey ? '/settings?tab=websites' : '/settings';
  const siteLabel = site?.website?.name || brandName || slug;
  const brandMark = Array.from(brandName || siteLabel || '客')[0] || '客';

  const resetSession = () => {
    try { window.localStorage.removeItem(tokenKey); } catch { /* ignore */ }
    setSessionKey((k) => k + 1);
    toast('已重置访客会话，下一条消息会开启新对话');
  };

  const copyLink = async () => {
    try {
      const previewPath = requestedKey ? `/widget/${encodeURIComponent(requestedKey)}` : '/widget';
      await navigator.clipboard.writeText(`${window.location.origin}${previewPath}`);
      setCopied(true);
      toast('预览链接已复制');
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      toast('复制失败，请手动复制地址栏链接', 'error');
    }
  };

  if (redirecting || (requestedKey && !site && !siteError)) {
    return (
      <div className="splash">
        <div className="splash__mark"><LogoMark size={52} /></div>
        <div className="splash__word">moss<span>.</span></div>
        <div className="splash__hint">{redirecting ? '登录状态已失效，正在前往登录页…' : '正在加载站点预览…'}</div>
      </div>
    );
  }

  if (requestedKey && siteError) {
    return (
      <div className="splash">
        <div className="splash__mark"><LogoMark size={52} /></div>
        <div className="splash__word">moss<span>.</span></div>
        <div className="splash__hint">无法打开站点预览：{siteError}</div>
        <Link to="/settings?tab=websites" className="btn btn--outline btn--sm">返回网站设置</Link>
      </div>
    );
  }

  return (
    <div className="wp-page">
      <header className="wp-nav">
        <div className="wp-nav__inner">
          <div className="wp-nav__brand">
            <Logo to="/" size={32} />
            <span className="wp-nav__divider" />
            <span className="wp-nav__title">聊天组件 · 在线预览</span>
          </div>
          <div className="wp-nav__actions">
            <button type="button" className="wp-nav__link" onClick={copyLink}>
              <Icon name={copied ? 'check' : 'link'} size={14} /> {copied ? '已复制' : '复制预览链接'}
            </button>
            {siteHref && (
              <a className="wp-nav__link" href={siteHref} target="_blank" rel="noreferrer">
                <Icon name="external" size={14} /> 打开网站
              </a>
            )}
            <Link to={settingsHref} className="btn btn--outline btn--sm">
              <Icon name="sliders" size={14} /> {requestedKey ? '编辑网站与组件' : '编辑组件设置'}
            </Link>
          </div>
        </div>
      </header>

      <main className="wp-main">
        <div className="wp-head">
          <span className="eyebrow">Live Chat Widget · {requestedKey ? `${siteLabel} · ` : ''}访客视角</span>
          <h1>你的聊天组件，<em>在真实对话里</em>。</h1>
          <p>
            这里使用的不是假数据：你发出的每一条消息都会真正进入收件箱，客服的每一条回复也会实时回到这个面板。
            把它当作顾客第一次点开右下角聊天按钮的那一刻。
          </p>
        </div>

        <div className="wp-grid">
          <section className="wp-stage">
            <div className="wp-browser">
              <div className="wp-browser__bar">
                <span className="wp-browser__dots" aria-hidden="true"><i /><i /><i /></span>
                <span className="wp-browser__url">
                  <Icon name="shield" size={12} />
                  {siteHost}
                </span>
                <span className="wp-browser__live"><i /> 实时连接</span>
              </div>
              <div className="wp-browser__viewport">
                <div className="wp-browser__fake" aria-hidden="true">
                  <div className="wp-browser__fake-nav">
                    <span className="wp-browser__fake-brand"><Icon name="leaf" size={15} /> {brandName}</span>
                    <span>{isDemo ? '咖啡豆 · 冲煮 · 订阅 · 故事' : `在线服务 · 产品咨询 · 售后支持`}</span>
                  </div>
                  {isDemo ? (
                    <>
                      <div className="wp-browser__fake-hero">
                        <div>
                          <span className="wp-browser__fake-kicker">山野烘焙 · 每周一炉</span>
                          <h2>把山野，<br /><em>慢慢</em>倒进杯子里。</h2>
                          <p>来自云南、埃塞俄比亚与哥伦比亚的小产区咖啡豆，小批量烘焙，把刚刚好的风味送到你的清晨。</p>
                          <span className="wp-browser__fake-btn">挑一支本季咖啡豆 <Icon name="arrowRight" size={13} /></span>
                        </div>
                        <div className="wp-browser__fake-art">
                          <span className="wp-browser__fake-sun" />
                          <span className="wp-browser__fake-hill wp-browser__fake-hill--a" />
                          <span className="wp-browser__fake-hill wp-browser__fake-hill--b" />
                          <span className="wp-browser__fake-bag">野</span>
                        </div>
                      </div>
                      <div className="wp-browser__fake-row">
                        <span>01 · 歌姬 G1</span><span>02 · 暮林</span><span>03 · 雾岭</span>
                      </div>
                    </>
                  ) : (
                    <>
                      <div className="wp-browser__fake-hero">
                        <div>
                          <span className="wp-browser__fake-kicker">组件预览 · {siteLabel}</span>
                          <h2>这里是 {brandName}<br /><em>在线客服</em></h2>
                          <p>聊天组件已读取该网站自己的配色、欢迎语与快捷问题，发送的消息会进入对应网站的收件箱。</p>
                          <span className="wp-browser__fake-btn">咨询在线客服 <Icon name="arrowRight" size={13} /></span>
                        </div>
                        <div className="wp-browser__fake-art">
                          <span className="wp-browser__fake-sun" />
                          <span className="wp-browser__fake-hill wp-browser__fake-hill--a" />
                          <span className="wp-browser__fake-hill wp-browser__fake-hill--b" />
                          <span className="wp-browser__fake-bag">{brandMark}</span>
                        </div>
                      </div>
                      <div className="wp-browser__fake-row">
                        <span>网站 · {siteHost}</span><span>组件独立配置</span><span>消息直达收件箱</span>
                      </div>
                    </>
                  )}
                </div>
                <div className="wp-browser__widget">
                  <ChatWidget
                    key={sessionKey}
                    variant="inline"
                    tenantSlug={slug}
                    tokenKey={tokenKey}
                    tokenPrefix="visitor"
                  />
                </div>
              </div>
            </div>
            <div className="wp-stage__foot">
              <span className="wp-stage__hint">
                <Icon name="info" size={14} /> 在面板里发送消息后，去
                <Link to="/" className="wp-inline-link">收件箱</Link>
                以客服身份回复，回来就能看到实时回信。
              </span>
              <button type="button" className="btn btn--ghost btn--sm" onClick={resetSession}>
                <Icon name="refresh" size={13} /> 重置访客会话
              </button>
            </div>
          </section>

          <aside className="wp-side">
            <section className="card wp-card">
              <div className="wp-card__head">
                <div>
                  <span className="eyebrow">Current Look</span>
                  <h3>当前组件配置</h3>
                </div>
                <span className="wp-card__badge"><i /> 已同步</span>
              </div>
              <div className="wp-swatches">
                <div className="wp-swatch">
                  <span style={{ background: /^#[0-9a-fA-F]{6}$/.test(widget.color) ? widget.color : '#1F4D3E' }} />
                  <div><strong>主色</strong><em className="mono">{widget.color}</em></div>
                </div>
                <div className="wp-swatch">
                  <span style={{ background: /^#[0-9a-fA-F]{6}$/.test(widget.accent) ? widget.accent : '#E86745' }} />
                  <div><strong>点缀色</strong><em className="mono">{widget.accent}</em></div>
                </div>
              </div>
              <dl className="wp-config">
                <div><dt>品牌名称</dt><dd>{brandName || workspace.name || widget.brandName}</dd></div>
                <div><dt>助手名字</dt><dd>{widget.introTitle}</dd></div>
                <div><dt>欢迎语</dt><dd>“{widget.greeting}”</dd></div>
                <div><dt>回复承诺</dt><dd>{workspace.replyTime || widget.replyTime}</dd></div>
                <div><dt>快捷问题</dt><dd>{widget.quickReplies?.length || 0} 个 · {(widget.quickReplies || []).slice(0, 2).join(' / ')}{widget.quickReplies?.length > 2 ? ' …' : ''}</dd></div>
                <div><dt>底部标识</dt><dd>{widget.showBranding !== false ? '显示 Moss Desk' : '仅显示品牌'}</dd></div>
              </dl>
              <Link to={settingsHref} className="wp-card__link">
                {requestedKey ? '调整该网站的外观、文案与快捷问题' : '调整外观、文案与快捷问题'} <Icon name="arrowRight" size={14} />
              </Link>
            </section>

            <section className="card wp-card wp-card--steps">
              <div className="wp-card__head">
                <div>
                  <span className="eyebrow">Try the loop</span>
                  <h3>试一试完整闭环</h3>
                </div>
              </div>
              <ol className="wp-steps">
                {STEPS.map((step) => (
                  <li key={step.n}>
                    <span className="wp-steps__n mono">{step.n}</span>
                    <div>
                      <strong>{step.title}</strong>
                      <p>{step.text}</p>
                    </div>
                  </li>
                ))}
              </ol>
              <Link to="/" className="btn btn--primary btn--block btn--sm">
                <Icon name="inbox" size={14} /> 去收件箱看看
              </Link>
            </section>

            <div className="wp-note">
              <span className="wp-note__mark"><Icon name="sparkles" size={15} /></span>
              <p>
                这一版支持：访客消息直达收件箱、客服回复实时到达、输入中提示、自动回复、快捷问题、图片/文件附件与会话本地保存。
                想调颜色和开场白？去 <Link to={settingsHref}>{requestedKey ? '网站与组件设置' : '聊天组件设置'}</Link>。
              </p>
            </div>
          </aside>
        </div>
      </main>
    </div>
  );
}
