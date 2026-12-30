import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../lib/api.js';
import { toast } from '../lib/toast.js';
import Logo from '../components/Logo.jsx';
import Icon from '../components/Icon.jsx';
import { ToastHost } from '../components/ui.jsx';
import '../styles/download.css';

const PLATFORMS = {
  android: {
    key: 'android',
    icon: 'android',
    label: 'Android',
    title: 'APK 安装包',
    tagline: '安卓手机 / 平板',
    accent: 'moss',
  },
  ios: {
    key: 'ios',
    icon: 'apple',
    label: 'iOS',
    title: 'IPA 安装包',
    tagline: 'iPhone / iPad',
    accent: 'forest',
  },
};

const FEATURES = [
  {
    icon: 'layers',
    title: '完全原生，不套网页',
    text: 'Android 用原生 View、iOS 用 UIKit 独立绘制，不再内嵌浏览器或加载网页；启动快、滚动跟手，返回手势与键盘交互都像系统 App。',
  },
  {
    icon: 'message',
    title: '会话与工作流一屏掌握',
    text: '收件箱筛选、搜索与实时新消息，会话里直接回复、内部备注、快捷回复、AI 辅助、状态/指派人/标签，附件也能随时查看。',
  },
  {
    icon: 'chart',
    title: '联系人、知识库、数据洞察',
    text: '联系人资料与发起会话、知识库文章的原生阅读与编辑、7/30/90 天数据趋势图，以及自动化与快捷回复管理都在掌上完成。',
  },
  {
    icon: 'globe',
    title: '自定义服务器地址',
    text: '自托管或内网部署？登录页和「我的 → 服务器地址」都能填自己的站点地址（http / https），切换后重新登录即可连接。',
  },
];

const STEPS = {
  android: [
    { title: '下载 APK', text: '点击上方按钮保存 moos-desk-android.apk 到手机。' },
    { title: '允许安装', text: '打开文件时若提示「禁止安装未知来源应用」，在系统设置里为浏览器或文件管理器放行。' },
    { title: '登录工作台', text: '首次打开在登录页确认服务器地址（可改成自己的站点）、选择工作区后登录；之后可在「我的 → 服务器地址」随时更换。' },
  ],
  ios: [
    { title: '下载 IPA', text: '点击上方按钮保存 MoosDesk-iOS-unsigned.ipa（当前为未签名包）。' },
    { title: '用自签工具安装', text: '通过 AltStore、Sideloadly、爱思助手、TrollStore 等工具使用自己的 Apple ID 签名并安装到设备。' },
    { title: '信任并打开', text: '安装完成后在「设置 → 通用 → VPN 与设备管理」信任对应证书；首次打开在登录页填写服务器地址、选择工作区即可。' },
  ],
};

const FAQS = [
  {
    q: '为什么 iOS 包是未签名的 IPA？',
    a: '正式签名需要 Apple 开发者账号（每年 99 美元）、macOS 与 Xcode，且需要应用审核才能上 App Store。自托管项目没有这些条件，所以这里提供未签名包，你用自签工具配合自己的 Apple ID 就能安装到个人设备。若团队有企业证书，也可以用它重新签名后内部分发。',
  },
  {
    q: '登录时提示无法连接服务器？',
    a: '先确认手机能访问 https://moos.rust.eu.org（或你自己的站点地址）。如果是内网地址，请确认手机与服务器在同一网络、地址包含 http:// 或 https:// 以及端口号（例如 http://192.168.1.10:4310）。登录页和「我的 → 服务器地址」都能随时修改地址。',
  },
  {
    q: '换手机或升级版本怎么更新？',
    a: 'Android 直接下载新版 APK 覆盖安装即可，登录态与本地设置会保留。iOS 用同一个自签工具重新安装新包；如果使用 AltStore / TrollStore，按工具提示刷新签名即可。',
  },
  {
    q: '会收到推送通知吗？',
    a: '客户端内置 MOSS PUSH 消息推送：Android 登录后自动建立推送通道，有新访客消息时在系统通知栏提醒，点击直达对应会话（需允许通知权限，系统省电策略可能延迟到达）；iOS 支持 APNs 注册与前台提醒，但未签名 IPA 不含推送权限，后台通知需用带推送权限的证书重签并在服务端配置 APNs。可在「我的 → 通知」里开关推送或发送测试通知。',
  },
  {
    q: '客户端和网页版功能有区别吗？',
    a: '客户端是独立实现的原生 App，覆盖日常客服工作台：会话收发、联系人、知识库、自动化、数据洞察与设置，数据与网页端实时同步。站点管理、访客聊天组件嵌入、品牌商城演示等面向站点配置与访客的页面仍在网页端使用，需要时用浏览器打开工作台即可。',
  },
];

const OS_ICON = { android: 'android', ios: 'apple' };

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '';
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function formatDate(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function detectPlatform() {
  if (typeof navigator === 'undefined') return '';
  const ua = `${navigator.userAgent || ''} ${navigator.platform || ''}`;
  if (/Android/i.test(ua)) return 'android';
  if (/iPhone|iPad|iPod|Macintosh/i.test(ua)) return 'ios';
  return '';
}

async function writeClipboard(text) {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Some in-app browsers reject the async Clipboard API; fall through.
    }
  }
  try {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.top = '-1000px';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    area.setSelectionRange(0, text.length);
    const ok = document.execCommand('copy');
    document.body.removeChild(area);
    return ok;
  } catch {
    return false;
  }
}

function usePageTitle(title) {
  useEffect(() => {
    const previous = document.title;
    document.title = title;
    return () => { document.title = previous; };
  }, [title]);
}

export default function DownloadPage() {
  usePageTitle('下载客户端 · Moss Desk');
  const [data, setData] = useState(null);
  const [failed, setFailed] = useState(false);
  const [copied, setCopied] = useState('');
  const [suggested, setSuggested] = useState('');
  const pageRef = useRef(null);

  useEffect(() => {
    setSuggested(detectPlatform());
    let alive = true;
    api('/api/public/clients')
      .then((res) => { if (alive) setData(res && Array.isArray(res.apps) ? res : { apps: [] }); })
      .catch(() => { if (alive) { setFailed(true); setData({ apps: [] }); } });
    return () => { alive = false; };
  }, []);

  // 支持 /download#ios 这类锚点直达；等安装包信息渲染完成后再定位
  useEffect(() => {
    if (!window.location.hash) return;
    const id = window.location.hash.slice(1);
    if (!id) return;
    const timer = window.setTimeout(() => {
      const target = pageRef.current?.querySelector(`#${CSS.escape(id)}`);
      if (target) target.scrollIntoView({ block: 'start' });
    }, 140);
    return () => window.clearTimeout(timer);
  }, [data]);

  const apps = useMemo(() => {
    const list = data?.apps || [];
    return ['android', 'ios'].map((platform) => {
      const found = list.find((app) => app.platform === platform) || null;
      return {
        ...PLATFORMS[platform],
        ...(found || {}),
        available: Boolean(found?.available && found?.url),
      };
    });
  }, [data]);

  const copySha = useCallback(async (app) => {
    if (!app.sha256) return;
    const ok = await writeClipboard(app.sha256);
    if (ok) {
      setCopied(app.platform);
      toast('已复制 SHA-256 校验值');
      window.setTimeout(() => setCopied((prev) => (prev === app.platform ? '' : prev)), 1800);
    } else {
      toast('复制失败，请手动长按选择文本');
    }
  }, []);

  return (
    <div className="dl-page" ref={pageRef}>
      <div className="dl-bg" aria-hidden="true" />
      <header className="dl-top">
        <Logo size={34} to="/login" />
        <nav className="dl-top__nav" aria-label="页面导航">
          <a className="dl-top__link" href="#android">Android</a>
          <a className="dl-top__link" href="#ios">iOS</a>
          <a className="dl-top__link" href="#faq">常见问题</a>
          <a className="btn btn--primary btn--sm" href="/">
            <Icon name="arrowRight" size={14} /> 进入工作台
          </a>
        </nav>
      </header>

      <main className="dl-main">
        <section className="dl-hero">
          <span className="dl-hero__eyebrow"><i aria-hidden="true" />Moss Desk · 移动客户端</span>
          <h1 className="dl-hero__title">
            客服工作台，<br />
            <em>装进口袋。</em>
          </h1>
          <p className="dl-hero__lead">
            为 Moss Desk 打造的完全原生 App：Android 用 APK，iOS 用 IPA，不再加载网页。登录后直接接上你的工作区，
            会话、联系人、知识库、数据洞察与实时消息都在同一套原生界面里。
          </p>
          <div className="dl-hero__meta">
            <span><Icon name="layers" size={13} />版本 {data?.version || '1.0.0'}</span>
            <span><Icon name="message" size={13} />原生界面，不加载网页</span>
            <span><Icon name="shield" size={13} />数据仍保存在你自己的服务器</span>
            <span><Icon name="refresh" size={13} />与网页端实时同步</span>
          </div>
        </section>

        <section className="dl-grid" aria-label="下载客户端">
          {apps.map((app) => {
            const isSuggested = suggested === app.platform;
            return (
              <article
                key={app.platform}
                id={app.platform}
                className={`dl-card dl-card--${app.accent} ${isSuggested ? 'is-suggested' : ''}`}
              >
                <div className="dl-card__top">
                  <div className="dl-card__id">
                    <span className="dl-card__icon"><Icon name={app.icon} size={26} strokeWidth={1.5} /></span>
                    <div>
                      <span className="dl-card__kicker">{app.label} · {app.title}</span>
                      <h2 className="dl-card__name">{app.label} 客服客户端</h2>
                    </div>
                  </div>
                  {isSuggested && <span className="dl-card__badge"><i aria-hidden="true" />当前设备</span>}
                </div>

                <p className="dl-card__desc">
                  用 {app.label} 手机或平板直接打开客服工作台，支持拍照与文件上传、附件下载以及自定义服务器地址。
                </p>

                <ul className="dl-card__points">
                  <li><span><Icon name="check" size={13} /></span>{app.min || (app.platform === 'android' ? 'Android 7.0 及以上' : 'iOS 15.0 及以上')}</li>
                  <li><span><Icon name="check" size={13} /></span>与网页端共用账号，数据实时同步</li>
                  <li><span><Icon name="check" size={13} /></span>{app.platform === 'ios' ? '未签名 IPA，需自签工具安装' : 'APK 直接安装，首次允许未知来源即可'}</li>
                </ul>

                {app.available ? (
                  <>
                    <a
                      className="btn btn--lg dl-card__cta"
                      href={app.url}
                      download={app.filename}
                    >
                      <Icon name="download" size={17} />
                      下载 {app.title}
                      <span className="dl-card__size">{formatBytes(app.size)}</span>
                    </a>
                    <dl className="dl-card__file">
                      <div>
                        <dt>文件</dt>
                        <dd className="mono">{app.filename}</dd>
                      </div>
                      <div>
                        <dt>更新</dt>
                        <dd className="mono">{formatDate(app.updatedAt) || '刚刚'}</dd>
                      </div>
                      <div className="dl-card__sha">
                        <dt>SHA-256</dt>
                        <dd>
                          <code className="mono" title={app.sha256}>{app.sha256?.slice(0, 24)}…</code>
                          <button type="button" className="dl-copy" onClick={() => copySha(app)} aria-label={`复制 ${app.label} 安装包 SHA-256`}>
                            <Icon name={copied === app.platform ? 'check' : 'copy'} size={13} />
                            {copied === app.platform ? '已复制' : '复制'}
                          </button>
                        </dd>
                      </div>
                    </dl>
                  </>
                ) : (
                  <>
                    <span className="btn btn--lg dl-card__cta is-disabled" aria-disabled="true">
                      <Icon name="clock" size={17} />
                      {failed ? '暂时无法读取构建信息' : '安装包准备中…'}
                    </span>
                    <p className="dl-card__pending">
                      {failed ? '服务暂时不可用，请稍后刷新重试，或联系管理员确认安装包已上传到 public/downloads/。' : '页面正在读取最新构建产物，稍等片刻。'}
                    </p>
                  </>
                )}
              </article>
            );
          })}
        </section>

        <section className="dl-features" aria-labelledby="dl-features-title">
          <div className="dl-section-head">
            <span className="dl-section-head__kicker"><i aria-hidden="true" />客户端能做什么</span>
            <h2 id="dl-features-title">不是网页套壳，是真正原生</h2>
            <p>不是在浏览器里套一个外壳，而是用 Android 原生 View 与 iOS UIKit 重写的完整客服工作台：会话、联系人、知识库、自动化、数据洞察与设置都能在手机上完成，文件选择、附件下载、推送与服务器地址也都按系统原生方式实现。</p>
          </div>
          <div className="dl-features__grid">
            {FEATURES.map((item) => (
              <article key={item.title} className="dl-feature">
                <span className="dl-feature__icon"><Icon name={item.icon} size={18} /></span>
                <h3>{item.title}</h3>
                <p>{item.text}</p>
              </article>
            ))}
          </div>
        </section>

        <section className="dl-guide" aria-labelledby="dl-guide-title">
          <div className="dl-section-head">
            <span className="dl-section-head__kicker"><i aria-hidden="true" />安装指引</span>
            <h2 id="dl-guide-title">三步装到手机上</h2>
          </div>
          <div className="dl-guide__grid">
            {['android', 'ios'].map((platform) => {
              const meta = PLATFORMS[platform];
              return (
                <article key={platform} className="dl-guide__col">
                  <header>
                    <span className={`dl-guide__icon dl-guide__icon--${platform}`}><Icon name={meta.icon} size={20} /></span>
                    <div>
                      <strong>{meta.label}</strong>
                      <span>{meta.tagline}</span>
                    </div>
                  </header>
                  <ol>
                    {STEPS[platform].map((step, index) => (
                      <li key={step.title}>
                        <span className="dl-step__num mono">{String(index + 1).padStart(2, '0')}</span>
                        <div>
                          <strong>{step.title}</strong>
                          <p>{step.text}</p>
                        </div>
                      </li>
                    ))}
                  </ol>
                </article>
              );
            })}
          </div>
          <div className="dl-note">
            <span className="dl-note__icon"><Icon name="info" size={16} /></span>
            <p>
              <strong>关于正式分发：</strong>Android 可用自己的发布密钥重新签名后分发；iOS 上架 App Store 需要 macOS + Xcode、Apple 开发者账号并通过审核，
              当前 IPA 面向自用与团队内测。客户端只连接并读写你配置的服务器，不收集额外数据。
            </p>
          </div>
        </section>

        <section className="dl-faq" id="faq" aria-labelledby="dl-faq-title">
          <div className="dl-section-head">
            <span className="dl-section-head__kicker"><i aria-hidden="true" />常见问题</span>
            <h2 id="dl-faq-title">装之前，你可能会问</h2>
          </div>
          <div className="dl-faq__list">
            {FAQS.map((item) => (
              <details key={item.q} className="dl-faq__item">
                <summary>
                  <span>{item.q}</span>
                  <Icon name="plus" size={16} />
                </summary>
                <p>{item.a}</p>
              </details>
            ))}
          </div>
        </section>
      </main>

      <footer className="dl-foot">
        <span>Moss Desk · 客服工作台</span>
        <span className="dl-foot__links">
          <a href="/">进入工作台</a>
          <i aria-hidden="true">·</i>
          <a href="/download">下载客户端</a>
          <i aria-hidden="true">·</i>
          <a href="/site/wildway">演示商店</a>
        </span>
      </footer>
      <ToastHost />
    </div>
  );
}
