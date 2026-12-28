import { useEffect, useMemo, useRef, useState } from 'react';
import Icon from '../components/Icon.jsx';
import ChatWidget from '../components/ChatWidget.jsx';
import { toast } from '../lib/toast.js';
import '../styles/site-checkout.css';

const BEANS = [
  {
    id: 'geisha',
    index: '01',
    name: '歌姬',
    en: 'Guji · Ethiopia',
    origin: '埃塞俄比亚 · 古吉',
    process: '水洗',
    roast: '浅烘',
    notes: ['柑橘花', '白桃', '蜂蜜'],
    price: 98,
    tag: '本周推荐',
    palette: 'amber',
    desc: '像清晨推开窗，风里带着一点花香与蜜甜。',
  },
  {
    id: 'dusk',
    index: '02',
    name: '暮林',
    en: 'Huila · Colombia',
    origin: '哥伦比亚 · 慧兰',
    process: '厌氧日晒',
    roast: '中烘',
    notes: ['黑巧', '酒渍樱桃', '肉桂'],
    price: 108,
    tag: '店长 pick',
    palette: 'dusk',
    desc: '厚实、温暖，带一点微醺的酒香，适合慢下来的夜晚。',
  },
  {
    id: 'mist',
    index: '03',
    name: '雾岭',
    en: 'Baoshan · Yunnan',
    origin: '中国 · 云南保山',
    process: '蜜处理',
    roast: '中浅烘',
    notes: ['红糖', '烤坚果', '乌龙茶'],
    price: 88,
    tag: '日常口粮',
    palette: 'moss',
    desc: '不挑冲法，每天一杯都顺口，是我们最安心的日常。',
  },
];

const NAV_LINKS = [
  { href: '#beans', label: '咖啡豆' },
  { href: '#brew', label: '冲煮指南' },
  { href: '#subscribe', label: '山野订阅' },
  { href: '#story', label: '我们的故事' },
];

const BREW_STEPS = [
  { n: '01', title: '称豆 · 15g', text: '研磨到粗砂糖大小，让水流有足够的缝隙慢慢通过。' },
  { n: '02', title: '水温 · 92°C', text: '先注入 30g 热水闷蒸 30 秒，等咖啡粉轻轻鼓起、释放香气。' },
  { n: '03', title: '三段注水 · 2:30', text: '分三次绕圈注水到 240ml，在 2 分 30 秒左右完成萃取。' },
];

const FAQS = [
  { q: '下单后多久发货？', a: '每周一、周四是小批量烘焙日，烘焙后 48 小时内发出，通常 2–4 天送达。' },
  { q: '咖啡豆怎么保存更好？', a: '未开封放在阴凉避光处即可；开封后建议密封、避光，并在 4 周内喝完，风味最完整。' },
  { q: '订阅可以暂停或跳过吗？', a: '当然。下一次配送前 48 小时，在聊天里告诉小野就好，也可以随时取消，不会收取额外费用。' },
  { q: '如果风味不喜欢怎么办？', a: '告诉我们你喜欢的风味，我们会在下一次订单里帮你调整；未开封的豆子支持 7 天无理由退换。' },
];

const PLANS = {
  biweekly: {
    key: 'biweekly',
    name: '双周尝鲜',
    en: 'The Taster',
    desc: '每两周一次，2 袋 × 200g。适合第一次把山野带上早餐桌的你。',
    price: '¥168',
    cycle: '每两周',
    perks: ['2 袋当季咖啡豆（200g × 2）', '附赠一张冲煮小卡', '免运费，可随时暂停'],
  },
  monthly: {
    key: 'monthly',
    name: '月度山野家',
    en: 'The House',
    desc: '每月一次，4 袋 × 200g。把家里的咖啡角，交给当季的山野。',
    price: '¥298',
    cycle: '每月',
    perks: ['4 袋当季咖啡豆（200g × 4）', '优先尝鲜未上架的小批次', '订阅专享 9 折，免运费'],
  },
};

const DEMO_SLUG = 'wildway';

function openChat() {
  window.dispatchEvent(new CustomEvent('moss:open-chat'));
}

function hasCjk(value) {
  return /[\u4e00-\u9fff]/.test(String(value || ''));
}

async function publicRequest(path, { method = 'GET', body } = {}) {
  let res;
  try {
    res = await fetch(path, {
      method,
      credentials: 'same-origin',
      headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    const err = new Error('网络连接不太稳定');
    err.network = true;
    throw err;
  }
  let data = null;
  try { data = await res.json(); } catch { /* non-JSON body */ }
  if (!res.ok) {
    const err = new Error(data?.error || `请求失败（${res.status}）`);
    err.status = res.status;
    err.code = data?.code;
    throw err;
  }
  return data;
}

function checkoutErrorMessage(err) {
  if (!err?.status) return '网络不太稳定，订单没有创建成功，请稍后再试';
  if (err.status === 400) return hasCjk(err.message) ? err.message : '订单信息有误，请检查后再试';
  if (err.status === 404) return '站点或商品信息已更新，请刷新页面后再试';
  if (err.status === 409) return '订单状态有变化，请刷新页面后再试';
  if (err.status === 429) return '操作太频繁了，请稍后再试';
  if (err.status >= 500) return '下单服务暂时不可用，请稍后再试';
  return '下单没有成功，请稍后再试';
}

function Stars() {
  return (
    <span className="site-stars" aria-label="5 星好评">
      {[0, 1, 2, 3, 4].map((i) => <Icon key={i} name="star" size={13} />)}
    </span>
  );
}

function BeanBag({ bean, brand }) {
  return (
    <div className={`bean-art bean-art--${bean.palette}`}>
      <span className="bean-art__sun" />
      <span className="bean-art__ridge bean-art__ridge--a" />
      <span className="bean-art__ridge bean-art__ridge--b" />
      <svg className="bean-art__leaf" viewBox="0 0 80 120" aria-hidden="true">
        <path d="M40 6C18 34 14 74 40 114C66 74 62 34 40 6Z" fill="currentColor" opacity=".22" />
        <path d="M40 14V106M40 38C30 42 24 50 20 58M40 58C50 62 56 70 60 80M40 38C50 42 56 50 60 58" stroke="currentColor" strokeWidth="2" fill="none" opacity=".5" strokeLinecap="round" />
      </svg>
      <div className="bean-art__bag">
        <div className="bean-art__fold" />
        <div className="bean-art__label">
          <span className="bean-art__label-top">{brand.short} · {bean.index}</span>
          <strong>{bean.name}</strong>
          <em>{bean.en}</em>
          <span className="bean-art__label-foot"><i />{bean.roast} · 200g</span>
        </div>
        <span className="bean-art__bag-mark">{brand.mark}</span>
      </div>
      <span className="bean-art__stamp">ROASTED<br />IN THE WILD</span>
    </div>
  );
}

export default function Site({ slug = DEMO_SLUG }) {
  const tenantSlug = String(slug || DEMO_SLUG);
  const [site, setSite] = useState(null);
  const [status, setStatus] = useState('loading');
  const [loadError, setLoadError] = useState('');
  const [reloadTick, setReloadTick] = useState(0);
  const [scrolled, setScrolled] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [cart, setCart] = useState([]);
  const [cartOpen, setCartOpen] = useState(false);
  const [plan, setPlan] = useState('monthly');
  const [email, setEmail] = useState('');
  const [checkout, setCheckout] = useState(null);
  const [checkoutForm, setCheckoutForm] = useState({ email: '', name: '', phone: '', address: '', note: '' });
  const [checkoutError, setCheckoutError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const checkoutEmailRef = useRef(null);

  useEffect(() => {
    document.body.classList.add('is-site');
    return () => document.body.classList.remove('is-site');
  }, []);

  useEffect(() => {
    let alive = true;
    setStatus('loading');
    setSite(null);
    setLoadError('');
    publicRequest(`/api/public/site/${encodeURIComponent(tenantSlug)}`)
      .then((data) => {
        if (!alive) return;
        setSite(data || {});
        setStatus('ready');
      })
      .catch((err) => {
        if (!alive) return;
        if (err?.status === 404) {
          setStatus('notfound');
        } else {
          setLoadError(err?.network ? '网络连接不太稳定，请检查网络后再试。' : '站点服务暂时不可用，请稍后再试。');
          setStatus('error');
        }
      });
    return () => { alive = false; };
  }, [tenantSlug, reloadTick]);

  // Returning from a cancelled payment: let the visitor know and tidy the URL.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('checkout') !== 'cancelled') return;
    toast('支付已取消，你随时可以重新结算', 'note');
    params.delete('checkout');
    const query = params.toString();
    window.history.replaceState(
      {},
      '',
      `${window.location.pathname}${query ? `?${query}` : ''}${window.location.hash}`,
    );
  }, [tenantSlug]);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 24);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  useEffect(() => {
    if (!cartOpen && !checkout) return undefined;
    const onKey = (e) => {
      if (e.key !== 'Escape') return;
      if (checkout) {
        if (!submitting) {
          setCheckout(null);
          setCheckoutError('');
        }
      } else {
        setCartOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [cartOpen, checkout, submitting]);

  useEffect(() => {
    if (!checkout) return undefined;
    const timer = window.setTimeout(() => checkoutEmailRef.current?.focus?.({ preventScroll: true }), 140);
    return () => window.clearTimeout(timer);
  }, [checkout]);

  const brand = useMemo(() => {
    const isDemo = tenantSlug === DEMO_SLUG || site?.demo === true;
    const tenantName = String(site?.tenant?.name || '').trim();
    const name = isDemo ? '野径咖啡' : (tenantName || tenantSlug);
    const slugMark = tenantSlug.replace(/[^a-zA-Z0-9]+/g, ' ').trim().toUpperCase() || 'MOSS';
    return {
      isDemo,
      name,
      en: isDemo ? 'WILDWAY COFFEE' : slugMark,
      short: isDemo ? 'WILDWAY' : (slugMark.split(' ')[0] || 'MOSS'),
      mark: isDemo ? '野' : (Array.from(name)[0] || '店'),
      slugMark,
    };
  }, [tenantSlug, site]);

  const replyTime = site?.settings?.widget?.replyTime || '通常 1 分钟内回复';

  const copy = useMemo(() => {
    if (brand.isDemo) {
      return {
        chatWith: '和小野聊聊',
        ask: '问问小野',
        online: '小野在线',
        askBrew: '问问小野怎么冲',
        brewHint: '偏酸、偏甜还是偏厚？告诉小野，冲煮参数可以一起调。',
        beansNote: '和小野聊聊你的口味',
        beansNoteSuffix: '，我们会按你平时喜欢的风味，推荐最适合的一支。',
        subHelp: '订阅前，想先聊聊口味？小野在线',
        subLeadEnd: '告诉小野，其余的交给我们。',
        faqLead: '我们把最常被问到的都写在这里了。如果还是没有答案，小野就在右下角等你。',
        faqChat: '和小野聊聊',
        askOrder: '问问小野',
        newsletterName: '山野来信',
        newsletterHint: '每两周一封：新豆、冲煮灵感，还有山里的天气。',
        newsletterOk: '已订阅山野来信，下一炉咖啡出炉时见',
        newsletterErr: '留下一个正确的邮箱，我们才能把山野寄给你',
        contactEmail: 'hello@wildway.coffee',
        hours: '周三至周日 · 9:00–18:00',
        location: '云南 · 大理古城',
        footerBlurb: '把山野，慢慢倒进杯子里。小批量烘焙，来自小产区的日常咖啡。',
        storySign: '阿野 & 小满',
        storyRole: '野径咖啡主理人 · 大理',
        footerNote: '本站为客服系统演示站点',
        instagram: 'wildway.coffee',
      };
    }
    return {
      chatWith: '联系在线客服',
      ask: '咨询在线客服',
      online: '在线客服',
      askBrew: '咨询在线客服',
      brewHint: '不知道选哪支、怎么冲？在线客服可以帮你一起挑。',
      beansNote: '和在线客服聊聊',
      beansNoteSuffix: '，我们会按你的需求推荐最合适的一款。',
      subHelp: '订阅前有疑问？在线客服随时为你解答',
      subLeadEnd: '告诉在线客服，其余的交给我们。',
      faqLead: '我们把最常被问到的都写在这里了。如果还是没有答案，在线客服就在右下角等你。',
      faqChat: '联系在线客服',
      askOrder: '联系在线客服',
      newsletterName: `${brand.name} 来信`,
      newsletterHint: '每月一封：新品、动态与专属消息。',
      newsletterOk: `已订阅，感谢关注 ${brand.name}`,
      newsletterErr: '请填写正确的邮箱地址',
      contactEmail: `hello@${tenantSlug}.moss.chat`,
      hours: '周一至周五 · 9:00–18:00',
      location: '在线客服 · 随时留言',
      footerBlurb: site?.tenant?.description || `${brand.name} 的在线商店。有商品、订单或售后问题，欢迎随时在线联系我们。`,
      storySign: '主理人团队',
      storyRole: `${brand.name} · 主理人`,
      footerNote: '由 Moss Desk 提供支持',
      instagram: tenantSlug,
    };
  }, [brand, tenantSlug, site]);

  const cartCount = useMemo(() => cart.reduce((sum, item) => sum + item.qty, 0), [cart]);
  const cartTotal = useMemo(() => cart.reduce((sum, item) => sum + item.qty * item.price, 0), [cart]);
  const selectedPlan = PLANS[plan];
  const checkoutPlan = checkout?.mode === 'subscription' ? (PLANS[checkout.plan] || selectedPlan) : null;

  const addToCart = (bean) => {
    setCart((prev) => {
      const found = prev.find((item) => item.id === bean.id);
      if (found) return prev.map((item) => (item.id === bean.id ? { ...item, qty: item.qty + 1 } : item));
      return [...prev, { id: bean.id, name: bean.name, price: bean.price, qty: 1, palette: bean.palette }];
    });
    toast(`「${bean.name}」已加入购物袋`);
  };

  const changeQty = (id, delta) => {
    setCart((prev) => prev
      .map((item) => (item.id === id ? { ...item, qty: item.qty + delta } : item))
      .filter((item) => item.qty > 0));
  };

  const startChat = () => {
    setMobileOpen(false);
    openChat();
  };

  const subscribeNewsletter = (event) => {
    event.preventDefault();
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) {
      toast(copy.newsletterErr, 'error');
      return;
    }
    toast(copy.newsletterOk);
    setEmail('');
  };

  const openCheckout = (next) => {
    if (next.mode === 'store' && cart.length === 0) {
      toast('购物袋还是空的，先挑一支喜欢的豆子吧', 'error');
      return;
    }
    if (next.mode === 'subscription' && !PLANS[next.plan]) {
      toast('订阅方案已更新，请重新选择', 'error');
      return;
    }
    setCheckoutError('');
    setCheckout(next);
    setCartOpen(false);
    setMobileOpen(false);
  };

  const closeCheckout = () => {
    if (submitting) return;
    setCheckout(null);
    setCheckoutError('');
  };

  const consultPlan = () => {
    const message = brand.isDemo
      ? `已记录「${selectedPlan.name}」方案，小野会在聊天里和你确认口味`
      : `已记录「${selectedPlan.name}」方案，在线客服会和你确认订阅细节`;
    toast(message);
    startChat();
  };

  const setField = (key) => (event) => {
    setCheckoutForm((prev) => ({ ...prev, [key]: event.target.value }));
  };

  const submitCheckout = async (event) => {
    event.preventDefault();
    if (!checkout || submitting) return;
    const emailValue = checkoutForm.email.trim();
    const nameValue = checkoutForm.name.trim();
    if (!/^\S+@\S+\.\S+$/.test(emailValue)) {
      const message = '请填写正确的邮箱地址，方便接收订单通知';
      setCheckoutError(message);
      toast(message, 'error');
      checkoutEmailRef.current?.focus?.({ preventScroll: true });
      return;
    }
    if (!nameValue) {
      const message = '请填写收件人姓名';
      setCheckoutError(message);
      toast(message, 'error');
      return;
    }
    if (checkout.mode === 'store' && cart.length === 0) {
      const message = '购物袋还是空的，先挑一支豆子吧';
      setCheckoutError(message);
      toast(message, 'error');
      return;
    }
    if (checkout.mode === 'subscription' && !PLANS[checkout.plan]) {
      const message = '订阅方案已更新，请重新选择';
      setCheckoutError(message);
      toast(message, 'error');
      return;
    }

    const customer = { email: emailValue, name: nameValue };
    if (checkoutForm.phone.trim()) customer.phone = checkoutForm.phone.trim();
    if (checkoutForm.address.trim()) customer.address = checkoutForm.address.trim();

    const payload = { slug: tenantSlug, kind: checkout.mode, customer };
    if (checkout.mode === 'store') {
      payload.items = cart.map(({ id, qty }) => ({ id, qty }));
    } else {
      payload.plan = checkout.plan;
    }
    const note = checkoutForm.note.trim();
    if (note) payload.note = note;

    setSubmitting(true);
    setCheckoutError('');
    try {
      const data = await publicRequest('/api/public/checkout', { method: 'POST', body: payload });
      if (!data?.checkoutUrl) throw new Error('没有拿到支付链接，请稍后再试');
      window.location.assign(data.checkoutUrl);
    } catch (err) {
      const message = checkoutErrorMessage(err);
      setCheckoutError(message);
      toast(message, 'error');
      setSubmitting(false);
    }
  };

  if (status === 'loading') {
    return (
      <div className="site site--state" aria-busy="true">
        <div className="site-state site-state--loading">
          <span className="site-state__mark"><Icon name="leaf" size={22} /></span>
          <span className="eyebrow">Opening storefront</span>
          <p className="site-state__lead">正在打开店铺…</p>
          <span className="site-state__bar" aria-hidden="true" />
        </div>
      </div>
    );
  }

  if (status === 'notfound') {
    return (
      <div className="site site--state">
        <div className="site-state">
          <span className="site-state__mark"><Icon name="leaf" size={22} /></span>
          <span className="eyebrow">404 · Site not found</span>
          <h1>这家店，暂时还没开门。</h1>
          <p>链接里的站点「{tenantSlug}」不存在，可能已经更换了地址。</p>
          <a className="site-btn site-btn--dark" href="/">回到 Moss Desk <Icon name="arrowRight" size={15} /></a>
        </div>
      </div>
    );
  }

  if (status === 'error') {
    return (
      <div className="site site--state">
        <div className="site-state">
          <span className="site-state__mark"><Icon name="leaf" size={22} /></span>
          <span className="eyebrow">Connection issue</span>
          <h1>站点暂时打不开。</h1>
          <p>{loadError || '站点服务暂时不可用，请稍后再试。'}</p>
          <button type="button" className="site-btn site-btn--dark" onClick={() => setReloadTick((n) => n + 1)}>
            <Icon name="refresh" size={15} /> 重新加载
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="site">
      <header className={`site-nav ${scrolled ? 'is-scrolled' : ''}`}>
        <div className="site-nav__inner">
          <a className="site-brand" href="#top" aria-label={`${brand.name}首页`}>
            <span className="site-brand__mark"><Icon name="leaf" size={19} /></span>
            <span className="site-brand__text">
              <strong>{brand.name}</strong>
              <em>{brand.en}</em>
            </span>
          </a>
          <nav className="site-nav__links" aria-label="主导航">
            {NAV_LINKS.map((link) => <a key={link.href} href={link.href}>{link.label}</a>)}
          </nav>
          <div className="site-nav__actions">
            <button type="button" className="site-icon-btn site-nav__chat" onClick={startChat}>
              <span className="site-live-dot" /> 联系我们
            </button>
            <button type="button" className="site-icon-btn site-cart-btn" aria-label={`打开购物袋，当前 ${cartCount} 件`} onClick={() => setCartOpen(true)}>
              <Icon name="cart" size={17} />
              {cartCount > 0 && <span className="site-cart-count">{cartCount}</span>}
            </button>
            <button
              type="button"
              className="site-icon-btn site-menu-btn"
              aria-label={mobileOpen ? '关闭菜单' : '打开菜单'}
              aria-expanded={mobileOpen}
              onClick={() => setMobileOpen((v) => !v)}
            >
              <Icon name={mobileOpen ? 'x' : 'menu'} size={18} />
            </button>
          </div>
        </div>
        {mobileOpen && (
          <div className="site-mobile">
            {NAV_LINKS.map((link) => (
              <a key={link.href} href={link.href} onClick={() => setMobileOpen(false)}>{link.label}</a>
            ))}
            <button type="button" className="btn btn--primary" onClick={startChat}>
              <Icon name="message" size={15} /> {copy.chatWith}
            </button>
          </div>
        )}
      </header>

      <main>
        <section className="site-hero" id="top">
          <div className="site-hero__grain" aria-hidden="true" />
          <div className="site-hero__inner">
            <div className="site-hero__copy">
              <span className="site-kicker">
                <i /> 山野烘焙 · 每周一炉
              </span>
              <h1 className="site-hero__title">
                把山野，<br /><em>慢慢</em>倒进杯子里。
              </h1>
              <p className="site-hero__lead">
                来自云南、埃塞俄比亚与哥伦比亚的小产区咖啡豆。小批量烘焙，7 天内发货，
                把刚刚好的风味，送到你的清晨。
              </p>
              <div className="site-hero__cta">
                <a className="site-btn site-btn--dark" href="#beans">
                  挑一支本季咖啡豆 <Icon name="arrowRight" size={16} />
                </a>
                <button type="button" className="site-btn site-btn--ghost" onClick={startChat}>
                  <span className="site-live-dot" /> {copy.ask}
                </button>
              </div>
              <div className="site-proof">
                <div className="site-proof__avatars" aria-hidden="true">
                  {[
                    { ch: '林', bg: '#1F4D3E' },
                    { ch: '阿', bg: '#C46D45' },
                    { ch: '周', bg: '#3E6F8A' },
                    { ch: 'M', bg: '#8B7B3E' },
                  ].map((a) => <span key={a.ch} style={{ background: a.bg }}>{a.ch}</span>)}
                </div>
                <div className="site-proof__text">
                  <span><Stars /><strong>4.9</strong> / 5</span>
                  <span>来自 2,300+ 位咖啡爱好者的真实评价</span>
                </div>
              </div>
            </div>

            <div className="site-hero__visual">
              <span className="site-hero__blob" aria-hidden="true" />
              <svg className="site-hero__leaf site-hero__leaf--a" viewBox="0 0 120 200" aria-hidden="true">
                <path d="M60 8C20 56 18 138 60 192C102 138 100 56 60 8Z" fill="none" stroke="currentColor" strokeWidth="2" />
                <path d="M60 20V180M60 58C42 66 30 82 24 98M60 92C78 100 90 116 96 132M60 58C78 66 90 82 96 98M60 92C42 100 30 116 24 132" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
              </svg>
              <svg className="site-hero__leaf site-hero__leaf--b" viewBox="0 0 120 200" aria-hidden="true">
                <path d="M60 8C20 56 18 138 60 192C102 138 100 56 60 8Z" fill="currentColor" opacity=".16" />
                <path d="M60 20V180" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
              </svg>

              <figure className="site-hero__frame">
                <img
                  className="site-hero__photo"
                  src="/assets/hero.jpg"
                  alt="三个人举起拉花咖啡与冷萃，在木桌上轻轻碰杯"
                />
                <figcaption className="site-hero__caption">
                  <Icon name="quote" size={15} />
                  <span>好咖啡，是用来碰杯的。</span>
                </figcaption>
              </figure>

              <div className="site-float site-float--bean">
                <span className="site-float__eyebrow">本周推荐 · 01</span>
                <strong>歌姬 G1 <em>水洗</em></strong>
                <span className="site-float__notes">白桃 · 柑橘花 · 蜂蜜</span>
                <span className="site-float__price">¥98 <small>/ 200g</small></span>
              </div>

              <button type="button" className="site-float site-float--live" onClick={startChat}>
                <span className="site-float__avatar"><Icon name="coffee" size={18} /></span>
                <span className="site-float__live-text">
                  <strong><i className="site-live-dot" /> {copy.online}</strong>
                  <span>{replyTime}</span>
                </span>
                <span className="site-float__arrow"><Icon name="arrowUpRight" size={15} /></span>
              </button>

              <div className="site-seal" aria-hidden="true">
                <svg viewBox="0 0 120 120">
                  <defs>
                    <path id="sealCircle" d="M60,60 m-42,0 a42,42 0 1,1 84,0 a42,42 0 1,1 -84,0" />
                  </defs>
                  <text>
                    <textPath href="#sealCircle" startOffset="0%">FRESHLY ROASTED · SMALL BATCH · {brand.short} · </textPath>
                  </text>
                </svg>
                <span><Icon name="leaf" size={22} /></span>
              </div>
            </div>
          </div>

          <a className="site-scroll" href="#beans">
            <span>向下，走进山野</span>
            <i><Icon name="arrowDownRight" size={14} /></i>
          </a>
        </section>

        <div className="site-marquee" aria-hidden="true">
          <div className="site-marquee__track">
            {[0, 1].map((group) => (
              <div className="site-marquee__group" key={group}>
                <span>FRESHLY ROASTED EVERY MONDAY</span><i>✦</i>
                <span>小批量烘焙</span><i>✦</i>
                <span>烘焙后 7 天内发货</span><i>✦</i>
                <span>山野风味，认真对待</span><i>✦</i>
                <span>SMALL BATCH · BIG MORNING</span><i>✦</i>
              </div>
            ))}
          </div>
        </div>

        <section className="site-section site-beans" id="beans">
          <div className="site-section__inner">
            <div className="site-section__head">
              <div>
                <span className="site-kicker"><i /> 01 — 本季豆单</span>
                <h2>山野之间，<em>三种风味</em>。</h2>
              </div>
              <div className="site-section__head-side">
                <p>每一季只挑三支。它们来自不同的山坡、雨水和日光，却都适合在你的清晨里，慢慢醒来。</p>
                <a className="site-text-link" href="#brew">不知道怎么选？看看冲煮建议 <Icon name="arrowRight" size={14} /></a>
              </div>
            </div>

            <div className="bean-grid">
              {BEANS.map((bean) => (
                <article key={bean.id} className="bean-card">
                  <div className="bean-card__art">
                    <span className="bean-card__tag">{bean.tag}</span>
                    <BeanBag bean={bean} brand={brand} />
                  </div>
                  <div className="bean-card__body">
                    <div className="bean-card__title">
                      <div>
                        <h3>{bean.name} <span>{bean.en}</span></h3>
                        <p>{bean.origin}</p>
                      </div>
                      <span className="bean-card__price">¥{bean.price}</span>
                    </div>
                    <p className="bean-card__desc">{bean.desc}</p>
                    <div className="bean-card__notes">
                      {bean.notes.map((note) => <span key={note}>{note}</span>)}
                    </div>
                    <div className="bean-card__foot">
                      <span className="bean-card__meta">{bean.process} · {bean.roast} · 200g</span>
                      <button type="button" className="bean-card__add" onClick={() => addToCart(bean)}>
                        <Icon name="plus" size={15} /> 加入购物袋
                      </button>
                    </div>
                  </div>
                </article>
              ))}
            </div>

            <div className="site-beans__note">
              <span><Icon name="sparkles" size={15} /></span>
              <p>
                第一次来？
                <button type="button" className="site-inline-link" onClick={startChat}>{copy.beansNote}</button>
                {copy.beansNoteSuffix}
              </p>
            </div>
          </div>
        </section>

        <section className="site-brew" id="brew">
          <div className="site-brew__inner">
            <div className="site-brew__visual">
              <figure className="site-brew__frame">
                <img src="/assets/pour.jpg" alt="手冲壶正在向滤杯中的咖啡粉注水" loading="lazy" />
              </figure>
              <div className="site-brew__badge">
                <span className="mono">15g / 240ml</span>
                <strong>手冲，刚刚好。</strong>
              </div>
              <div className="site-brew__seal"><Icon name="coffee" size={22} /><span>2:30</span></div>
            </div>
            <div className="site-brew__copy">
              <span className="site-kicker site-kicker--light"><i /> 02 — 冲煮指南</span>
              <h2>一杯好咖啡，<em>不必复杂</em>。</h2>
              <p className="site-brew__lead">
                不需要昂贵的意式机，一只滤杯、一把手冲壶，和三分半钟的耐心，就足够让一支好豆子好好说话。
              </p>
              <div className="site-brew__steps">
                {BREW_STEPS.map((step) => (
                  <div key={step.n} className="site-step">
                    <span className="site-step__n mono">{step.n}</span>
                    <div>
                      <h3>{step.title}</h3>
                      <p>{step.text}</p>
                    </div>
                  </div>
                ))}
              </div>
              <div className="site-brew__foot">
                <button type="button" className="site-btn site-btn--lime" onClick={startChat}>
                  <Icon name="message" size={15} /> {copy.askBrew}
                </button>
                <span>{copy.brewHint}</span>
              </div>
            </div>
          </div>
        </section>

        <section className="site-section site-story" id="story">
          <div className="site-section__inner">
            <div className="site-story__grid">
              <div className="site-story__quote">
                <span className="site-kicker"><i /> 03 — 我们的故事</span>
                <blockquote>
                  “我们相信，好咖啡不该被复杂化。它是山野、雨水、日光，
                  和一个人认真对待清晨的方式。”
                </blockquote>
                <div className="site-story__sign">
                  <span className="site-story__sign-mark"><Icon name="leaf" size={18} /></span>
                  <div>
                    <strong>{copy.storySign}</strong>
                    <span>{copy.storyRole}</span>
                  </div>
                </div>
              </div>
              <div className="site-story__body">
                <h2>从一片山坡，<br />到一只杯子。</h2>
                <p>
                  2019 年，我们在云南保山的一片山坡上，喝到了第一杯让我们安静下来的手冲。
                  那里的咖农把咖啡树种在雾气里，与茶树、坚果和野花做邻居，风味干净而明亮。
                </p>
                <p>
                  后来，我们开始往返于云南、埃塞俄比亚和哥伦比亚的小产区，把那些认真种豆子的人介绍给你。
                  每周一炉，只烘当周的量；每一袋都写着烘焙日期，也写着它来自哪片山坡。
                </p>
                <p>
                  野径，是山间的小路。我们希望每一杯咖啡，都是一条回到山野的小路——不用很远，就在你的桌上。
                </p>
                <div className="site-story__stats">
                  <div><strong>6<small>家</small></strong><span>合作小产区</span></div>
                  <div><strong>1<small>炉 / 周</small></strong><span>小批量新鲜烘焙</span></div>
                  <div><strong>100<small>%</small></strong><span>可降解包装</span></div>
                </div>
              </div>
            </div>
          </div>
        </section>

        <section className="site-sub" id="subscribe">
          <div className="site-sub__inner">
            <div className="site-sub__copy">
              <span className="site-kicker site-kicker--light"><i /> 04 — 山野订阅</span>
              <h2>把清晨，<em>交给山野</em>。</h2>
              <p>
                不用每次都做选择。我们会在每个烘焙日，把当季最适合这个季节的豆子，
                新鲜地送到你的门口。全豆还是研磨？浅一点还是厚一点？{copy.subLeadEnd}
              </p>
              <ul className="site-sub__perks">
                <li><span><Icon name="check" size={13} /></span>烘焙后 48 小时内发出</li>
                <li><span><Icon name="check" size={13} /></span>随时暂停、跳过或取消</li>
                <li><span><Icon name="check" size={13} /></span>每袋都标有烘焙日期与产地</li>
                <li><span><Icon name="check" size={13} /></span>订阅用户优先尝鲜未上架批次</li>
              </ul>
              <button type="button" className="site-sub__help" onClick={startChat}>
                <span className="site-live-dot" /> {copy.subHelp}
              </button>
            </div>
            <div className="site-plan">
              <div className="site-plan__head">
                <span className="eyebrow">Choose your rhythm</span>
                <div className="site-plan__toggle" role="tablist" aria-label="订阅频率">
                  <button type="button" role="tab" aria-selected={plan === 'biweekly'} className={plan === 'biweekly' ? 'is-active' : ''} onClick={() => setPlan('biweekly')}>双周尝鲜</button>
                  <button type="button" role="tab" aria-selected={plan === 'monthly'} className={plan === 'monthly' ? 'is-active' : ''} onClick={() => setPlan('monthly')}>月度山野家 <i>推荐</i></button>
                </div>
              </div>
              <div className="site-plan__body">
                <span className="site-plan__en">{selectedPlan.en}</span>
                <h3>{selectedPlan.name}</h3>
                <p>{selectedPlan.desc}</p>
                <div className="site-plan__price">
                  <strong>{selectedPlan.price}</strong>
                  <span>/ {selectedPlan.cycle}</span>
                </div>
                <ul>
                  {selectedPlan.perks.map((perk) => <li key={perk}><Icon name="check" size={13} />{perk}</li>)}
                </ul>
                <button
                  type="button"
                  className="site-btn site-btn--dark site-btn--block"
                  onClick={() => openCheckout({ mode: 'subscription', plan: selectedPlan.key })}
                >
                  立即订阅 <Icon name="arrowRight" size={16} />
                </button>
                <button type="button" className="site-plan__consult" onClick={consultPlan}>
                  <Icon name="message" size={14} /> 咨询客服
                </button>
                <span className="site-plan__note">第一次订阅会在下一个烘焙日发出 · 可随时暂停</span>
              </div>
            </div>
          </div>
        </section>

        <section className="site-section site-faq" id="faq">
          <div className="site-section__inner">
            <div className="site-faq__grid">
              <div className="site-faq__intro">
                <span className="site-kicker"><i /> 05 — 还有问题？</span>
                <h2>还有一些，<em>想问的</em>。</h2>
                <p>{copy.faqLead}</p>
                <button type="button" className="site-chat-card" onClick={startChat}>
                  <span className="site-chat-card__avatar"><Icon name="coffee" size={20} /><i className="site-live-dot" /></span>
                  <span className="site-chat-card__text">
                    <strong>{copy.faqChat}</strong>
                    <span>在线 · {replyTime}</span>
                  </span>
                  <span className="site-chat-card__arrow"><Icon name="arrowUpRight" size={16} /></span>
                </button>
              </div>
              <div className="site-faq__list">
                {FAQS.map((item, i) => (
                  <details key={item.q} className="site-faq-item" open={i === 0}>
                    <summary>
                      <span><i className="mono">{String(i + 1).padStart(2, '0')}</i>{item.q}</span>
                      <span className="site-faq-item__chev"><Icon name="chevronDown" size={16} /></span>
                    </summary>
                    <p>{brand.isDemo ? item.a : item.a.replace(/小野/g, '在线客服')}</p>
                  </details>
                ))}
              </div>
            </div>
          </div>
        </section>
      </main>

      <footer className="site-footer">
        <div className="site-footer__inner">
          <div className="site-footer__top">
            <div className="site-footer__brand">
              <a className="site-brand site-brand--light" href="#top">
                <span className="site-brand__mark"><Icon name="leaf" size={19} /></span>
                <span className="site-brand__text">
                  <strong>{brand.name}</strong>
                  <em>{brand.en}</em>
                </span>
              </a>
              <p>{copy.footerBlurb}</p>
              <form className="site-newsletter" onSubmit={subscribeNewsletter}>
                <label htmlFor="site-newsletter-email">订阅「{copy.newsletterName}」</label>
                <div>
                  <input
                    id="site-newsletter-email"
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="你的邮箱"
                    autoComplete="email"
                  />
                  <button type="submit" aria-label={`订阅${copy.newsletterName}`}><Icon name="arrowRight" size={15} /></button>
                </div>
                <span>{copy.newsletterHint}</span>
              </form>
            </div>
            <div className="site-footer__cols">
              <div>
                <span>探索</span>
                <a href="#beans">本季豆单</a>
                <a href="#brew">冲煮指南</a>
                <a href="#subscribe">山野订阅</a>
                <a href="#story">我们的故事</a>
              </div>
              <div>
                <span>客服</span>
                <button type="button" onClick={startChat}>在线聊天</button>
                <a href="#faq">常见问题</a>
                <button type="button" onClick={() => { setCartOpen(true); }}>购物袋</button>
                <a href="#faq">配送与退换</a>
              </div>
              <div>
                <span>找到我们</span>
                <a href={`mailto:${copy.contactEmail}`}>{copy.contactEmail}</a>
                <span className="site-footer__muted">{copy.hours}</span>
                <span className="site-footer__muted">{copy.location}</span>
                <div className="site-footer__social">
                  <button type="button" aria-label="Instagram" onClick={() => toast(`Instagram：@${copy.instagram}${brand.isDemo ? '（演示）' : ''}`)}><Icon name="instagram" size={16} /></button>
                  <a href={`mailto:${copy.contactEmail}`} aria-label="邮件"><Icon name="mail" size={16} /></a>
                </div>
              </div>
            </div>
          </div>
          <div className="site-footer__bottom">
            <span>© 2026 {brand.name} {brand.en} · {copy.footerNote}</span>
            <span>Designed with care · Powered by <strong>Moss Desk</strong></span>
          </div>
        </div>
      </footer>

      <div
        className={`site-cart-layer ${cartOpen ? 'is-open' : ''}`}
        aria-hidden={!cartOpen}
        onClick={() => setCartOpen(false)}
      >
        <aside className="site-cart" role="dialog" aria-label="购物袋" aria-modal="true" onClick={(e) => e.stopPropagation()}>
          <div className="site-cart__head">
            <div>
              <span className="eyebrow">Your Bag</span>
              <h3>购物袋 <small>{cartCount} 件</small></h3>
            </div>
            <button type="button" className="site-icon-btn" aria-label="关闭购物袋" onClick={() => setCartOpen(false)}>
              <Icon name="x" size={18} />
            </button>
          </div>
          {cart.length ? (
            <>
              <div className="site-cart__items">
                {cart.map((item) => (
                  <div key={item.id} className="site-cart-item">
                    <span className={`site-cart-item__thumb bean-art--${item.palette}`}><Icon name="coffee" size={18} /></span>
                    <div className="site-cart-item__info">
                      <strong>{item.name} <small>200g</small></strong>
                      <span>¥{item.price}</span>
                    </div>
                    <div className="site-cart-item__qty">
                      <button type="button" aria-label={`减少 ${item.name} 数量`} onClick={() => changeQty(item.id, -1)}><Icon name="minus" size={11} /></button>
                      <span>{item.qty}</span>
                      <button type="button" aria-label={`增加 ${item.name} 数量`} onClick={() => changeQty(item.id, 1)}><Icon name="plus" size={11} /></button>
                    </div>
                  </div>
                ))}
              </div>
              <div className="site-cart__foot">
                <div className="site-cart__row"><span>小计</span><strong>¥{cartTotal}</strong></div>
                <div className="site-cart__row site-cart__row--muted"><span>运费</span><span>{cartTotal >= 199 ? '免运费' : '结算时计算'}</span></div>
                <button
                  type="button"
                  className="site-btn site-btn--dark site-btn--block"
                  onClick={() => openCheckout({ mode: 'store' })}
                >
                  去结算 <Icon name="arrowRight" size={16} />
                </button>
                <p className="site-cart__note">有任何订单问题？<button type="button" onClick={() => { setCartOpen(false); startChat(); }}>{copy.askOrder}</button></p>
              </div>
            </>
          ) : (
            <div className="site-cart__empty">
              <span><Icon name="cart" size={26} /></span>
              <h4>购物袋还是空的</h4>
              <p>去挑一支适合你清晨的豆子吧。</p>
              <button type="button" className="site-btn site-btn--dark" onClick={() => setCartOpen(false)}>
                看看本季豆单 <Icon name="arrowRight" size={15} />
              </button>
            </div>
          )}
        </aside>
      </div>

      {checkout && (
        <div className="site-checkout-layer is-open" onClick={closeCheckout}>
          <section
            className={`site-checkout ${submitting ? 'is-busy' : ''}`}
            role="dialog"
            aria-modal="true"
            aria-labelledby="site-checkout-title"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="site-checkout__head">
              <div>
                <span className="eyebrow">{checkout.mode === 'subscription' ? 'Subscribe' : 'Checkout'}</span>
                <h3 id="site-checkout-title">{checkout.mode === 'subscription' ? '开始订阅' : '填写收货信息'}</h3>
              </div>
              <button type="button" className="site-icon-btn" aria-label="关闭结账" onClick={closeCheckout} disabled={submitting}>
                <Icon name="x" size={18} />
              </button>
            </div>

            <div className="site-checkout__summary">
              {checkout.mode === 'subscription' && checkoutPlan ? (
                <div className="site-checkout__plan">
                  <div>
                    <strong>{checkoutPlan.name}</strong>
                    <span>{checkoutPlan.en} · {checkoutPlan.cycle}</span>
                  </div>
                  <em>{checkoutPlan.price}</em>
                </div>
              ) : (
                <>
                  <div className="site-checkout__items">
                    {cart.map((item) => (
                      <div key={item.id} className="site-checkout__item">
                        <span>{item.name} <small>200g × {item.qty}</small></span>
                        <strong>¥{item.price * item.qty}</strong>
                      </div>
                    ))}
                  </div>
                  <div className="site-checkout__total">
                    <span>合计</span>
                    <strong>¥{cartTotal}</strong>
                  </div>
                  <div className="site-checkout__shipping">
                    运费 {cartTotal >= 199 ? '免运费' : '结算时计算'} · 最终金额以支付页为准
                  </div>
                </>
              )}
            </div>

            <form className="site-checkout__form" onSubmit={submitCheckout} noValidate>
              <div className="site-checkout__row site-checkout__row--two">
                <label className="site-field">
                  <span>邮箱 <i>*</i></span>
                  <input
                    ref={checkoutEmailRef}
                    type="email"
                    value={checkoutForm.email}
                    onChange={setField('email')}
                    placeholder="用来接收订单与支付通知"
                    autoComplete="email"
                    name="email"
                  />
                </label>
                <label className="site-field">
                  <span>姓名 <i>*</i></span>
                  <input
                    type="text"
                    value={checkoutForm.name}
                    onChange={setField('name')}
                    placeholder="收件人 / 订阅人"
                    autoComplete="name"
                    name="name"
                  />
                </label>
              </div>
              <div className="site-checkout__row site-checkout__row--two">
                <label className="site-field">
                  <span>电话 <em>可选</em></span>
                  <input
                    type="tel"
                    value={checkoutForm.phone}
                    onChange={setField('phone')}
                    placeholder="方便配送联系"
                    autoComplete="tel"
                    name="phone"
                  />
                </label>
                <label className="site-field">
                  <span>地址 <em>可选</em></span>
                  <input
                    type="text"
                    value={checkoutForm.address}
                    onChange={setField('address')}
                    placeholder="省 / 市 / 详细地址"
                    autoComplete="street-address"
                    name="address"
                  />
                </label>
              </div>
              <label className="site-field">
                <span>备注 <em>可选</em></span>
                <textarea
                  rows={2}
                  value={checkoutForm.note}
                  onChange={setField('note')}
                  placeholder="口味偏好、研磨方式、配送时间…"
                  maxLength={500}
                  name="note"
                />
              </label>

              {checkoutError && (
                <div className="site-checkout__error" role="alert">
                  <Icon name="info" size={14} />
                  <span>{checkoutError}</span>
                </div>
              )}

              <button type="submit" className="site-btn site-btn--dark site-btn--block site-checkout__submit" disabled={submitting}>
                {submitting ? (
                  <><span className="site-checkout__spinner" aria-hidden="true" /> 正在创建订单…</>
                ) : (
                  <>{checkout.mode === 'subscription' ? '确认订阅并去支付' : '去支付'} <Icon name="arrowRight" size={16} /></>
                )}
              </button>
              <p className="site-checkout__note">
                <Icon name="shield" size={12} />
                支付将在安全的收银台完成，订单创建后跳转。
                {checkout.mode === 'subscription' ? '订阅可随时暂停或取消。' : '有任何问题可以随时联系在线客服。'}
              </p>
            </form>
          </section>
        </div>
      )}

      <ChatWidget tenantSlug={tenantSlug} />
    </div>
  );
}
