/* Moss Desk embed launcher — a dependency-free browser IIFE served at /embed.js.
 *
 * Usage on any third-party page:
 *   <script src="https://your-desk.example/embed.js" data-site="<website-key>" async></script>
 *
 * Optional attributes: data-position="left", data-color="#1F4D3E", data-bg="#ffffff".
 * The launcher only pulls a widget config; everything else lives in an iframe that
 * is lazy-loaded on the first click. All styling is isolated inside a Shadow DOM.
 */
(function () {
  'use strict';

  var DEFAULT_COLOR = '#1F4D3E';
  var ROOT_ID = 'moss-embed-root';
  var GREETING_DELAY_MS = 2500;
  var MOBILE_QUERY = '(max-width: 560px)';

  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  // Idempotent: a second <script> tag (or hot reload) must not stack launchers.
  if (window.MossWidget && window.MossWidget.__mossEmbed) return;
  if (document.getElementById(ROOT_ID)) return;

  function findScript() {
    if (document.currentScript && document.currentScript.src) return document.currentScript;
    var scripts = document.querySelectorAll('script[src*="/embed.js"]');
    for (var i = scripts.length - 1; i >= 0; i -= 1) {
      if (scripts[i].getAttribute('data-site')) return scripts[i];
    }
    return scripts.length ? scripts[scripts.length - 1] : null;
  }

  var script = findScript();
  var site = script ? String(script.getAttribute('data-site') || '').trim() : '';
  if (!site) {
    console.warn('[MossWidget] 缺少 data-site 属性，未加载客服组件。');
    return;
  }

  var origin;
  try {
    origin = new URL(script.src, window.location.href).origin;
  } catch (err) {
    console.warn('[MossWidget] 无法解析 embed.js 的地址，未加载客服组件。', err);
    return;
  }

  var position = script.getAttribute('data-position') === 'left' ? 'left' : 'right';
  var attrColor = script.getAttribute('data-color') || '';
  var attrBg = script.getAttribute('data-bg') || '';
  var panelUrl = origin + '/embed/' + encodeURIComponent(site);
  var configUrl = origin + '/api/public/widget/' + encodeURIComponent(site) + '/config';

  var state = {
    open: false,
    ready: false,
    unread: 0,
    teaserDismissed: false,
    config: null,
    host: null,
    shadow: null,
    root: null,
    style: null,
    launcher: null,
    badge: null,
    teaser: null,
    panel: null,
    iframe: null,
    iframeLoaded: false,
    escapeBound: false,
  };

  function teaserKey() { return 'moss:embed:teaser:' + site; }

  function readTeaserDismissed() {
    try { return window.sessionStorage.getItem(teaserKey()) === '1'; } catch (err) { return false; }
  }

  function saveTeaserDismissed() {
    try { window.sessionStorage.setItem(teaserKey(), '1'); } catch (err) { /* private mode */ }
  }

  // ---------------------------------------------------------------------------
  // Public API (always available; no-ops until the config arrives).
  // ---------------------------------------------------------------------------
  function openPanel() {
    if (!state.ready) return;
    dismissTeaser();
    state.open = true;
    state.unread = 0;
    renderBadge();
    if (state.root) state.root.classList.add('is-open');
    if (state.launcher) state.launcher.setAttribute('aria-expanded', 'true');
    if (state.panel) state.panel.classList.add('is-open');
    ensureIframeSrc();
    postVisibility();
  }

  function closePanel() {
    if (!state.open) return;
    state.open = false;
    if (state.root) state.root.classList.remove('is-open');
    if (state.launcher) state.launcher.setAttribute('aria-expanded', 'false');
    if (state.panel) state.panel.classList.remove('is-open');
    postVisibility();
  }

  function togglePanel() {
    if (state.open) closePanel();
    else openPanel();
  }

  window.MossWidget = {
    __mossEmbed: true,
    site: site,
    origin: origin,
    open: openPanel,
    close: closePanel,
    toggle: togglePanel,
    isOpen: function () { return state.open; },
  };

  function postVisibility() {
    if (!state.iframe || !state.iframe.contentWindow) return;
    try {
      state.iframe.contentWindow.postMessage({ type: 'moss:embed:visibility', visible: state.open }, origin);
    } catch (err) { /* iframe may be navigating */ }
  }

  function ensureIframeSrc() {
    if (!state.iframe || state.iframeLoaded) return;
    state.iframeLoaded = true;
    state.iframe.src = panelUrl;
  }

  function renderBadge() {
    if (!state.badge) return;
    var n = state.unread;
    if (!n) {
      state.badge.style.display = 'none';
      state.badge.textContent = '';
      return;
    }
    state.badge.style.display = 'flex';
    state.badge.textContent = n > 9 ? '9+' : String(n);
  }

  function dismissTeaser() {
    state.teaserDismissed = true;
    saveTeaserDismissed();
    if (state.teaser && state.teaser.parentNode) {
      state.teaser.parentNode.removeChild(state.teaser);
    }
    state.teaser = null;
  }

  // ---------------------------------------------------------------------------
  // Styling (scoped inside the shadow root).
  // ---------------------------------------------------------------------------
  function buildStyle(theme) {
    var color = theme.color;
    var bg = theme.bg;
    var gutter = position === 'left' ? 'left' : 'right';
    return [
      ':host { all: initial; }',
      '.moss { position: fixed; inset: 0; pointer-events: none; z-index: 2147483000;',
      '  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif; }',
      '.moss * { box-sizing: border-box; }',
      '.moss button { font: inherit; border: 0; cursor: pointer; }',

      '.launcher { position: absolute; bottom: 22px; ' + gutter + ': 22px; width: 56px; height: 56px; border-radius: 50%;',
      '  background: ' + color + '; color: #fff; display: flex; align-items: center; justify-content: center;',
      '  box-shadow: 0 10px 26px rgba(15, 35, 28, .28), 0 2px 6px rgba(15, 35, 28, .18); pointer-events: auto;',
      '  transition: transform .18s ease, box-shadow .18s ease; }',
      '.launcher:hover { transform: translateY(-2px) scale(1.04); box-shadow: 0 14px 32px rgba(15, 35, 28, .32), 0 3px 8px rgba(15, 35, 28, .2); }',
      '.launcher:focus-visible { outline: 3px solid rgba(31, 77, 62, .35); outline-offset: 3px; }',
      '.launcher svg { width: 27px; height: 27px; display: block; }',
      '.online-dot { position: absolute; top: 2px; right: 2px; width: 13px; height: 13px; border-radius: 50%;',
      '  background: #34C759; border: 2px solid #fff; box-shadow: 0 0 0 1px rgba(0,0,0,.06); }',
      '.badge { position: absolute; top: -5px; left: -5px; min-width: 20px; height: 20px; padding: 0 5px; border-radius: 10px;',
      '  background: #E86745; color: #fff; font-size: 11px; font-weight: 700; line-height: 20px; text-align: center;',
      '  display: none; align-items: center; justify-content: center; box-shadow: 0 2px 6px rgba(0,0,0,.2); }',

      '.teaser { position: absolute; bottom: 92px; ' + gutter + ': 22px; max-width: 268px; pointer-events: auto;',
      '  background: #fff; color: #1c2b26; padding: 13px 34px 13px 15px; border-radius: 16px; font-size: 13.5px; line-height: 1.5;',
      '  box-shadow: 0 14px 34px rgba(15, 35, 28, .2), 0 2px 6px rgba(15, 35, 28, .1); cursor: pointer;',
      '  animation: moss-teaser-in .24s ease both; }',
      '.teaser::after { content: ""; position: absolute; bottom: -7px; ' + gutter + ': 24px; width: 14px; height: 14px;',
      '  background: #fff; transform: rotate(45deg); border-radius: 3px; }',
      '.teaser-close { position: absolute; top: 6px; right: 6px; width: 24px; height: 24px; border-radius: 50%;',
      '  background: transparent; color: #8a938e; font-size: 15px; line-height: 24px; text-align: center; padding: 0; }',
      '.teaser-close:hover { background: #f1f4f2; color: #33423c; }',
      '@keyframes moss-teaser-in { from { opacity: 0; transform: translateY(8px); } to { opacity: 1; transform: none; } }',
      '@media (prefers-reduced-motion: reduce) { .teaser { animation: none; } .launcher { transition: none; } }',

      '.panel { position: absolute; ' + gutter + ': 20px; bottom: 94px; width: 400px;',
      '  height: min(660px, calc(100vh - 110px)); max-width: calc(100vw - 32px);',
      '  background: ' + bg + '; border-radius: 22px; overflow: hidden; box-shadow: 0 24px 64px rgba(15, 35, 28, .26), 0 4px 14px rgba(15, 35, 28, .14);',
      '  visibility: hidden; opacity: 0; transform: translateY(10px); pointer-events: none;',
      '  transition: opacity .2s ease, transform .2s ease, visibility .2s ease; }',
      '.panel.is-open { visibility: visible; opacity: 1; transform: none; pointer-events: auto; }',
      '.panel iframe { display: block; width: 100%; height: 100%; border: 0; background: transparent; }',
      '@media (prefers-reduced-motion: reduce) { .panel { transition: none; } }',

      '@media (max-width: 560px) {',
      '  .panel { inset: 0; left: 0; right: 0; top: 0; bottom: 0; width: 100vw; height: 100dvh; max-width: none;',
      '    border-radius: 0; background: #fff; }',
      '  .moss.is-open .launcher, .moss.is-open .teaser { display: none; }',
      '}',
    ].join('\n');
  }

  // ---------------------------------------------------------------------------
  // DOM construction.
  // ---------------------------------------------------------------------------
  function bubbleSvg(dotColor) {
    var dot = String(dotColor || '#1F4D3E').replace(/[^#0-9a-fA-F]/g, '');
    return '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true">'
      + '<path d="M4.5 5.5h15a1.5 1.5 0 0 1 1.5 1.5v8.2a1.5 1.5 0 0 1-1.5 1.5H11l-4.3 3.2a.6.6 0 0 1-.95-.48V16.7H4.5A1.5 1.5 0 0 1 3 15.2V7a1.5 1.5 0 0 1 1.5-1.5Z" fill="currentColor"/>'
      + '<circle cx="8.4" cy="11.1" r="1.15" fill="' + dot + '"/>'
      + '<circle cx="12" cy="11.1" r="1.15" fill="' + dot + '"/>'
      + '<circle cx="15.6" cy="11.1" r="1.15" fill="' + dot + '"/>'
      + '</svg>';
  }

  function mount(config) {
    var theme = {
      color: attrColor || config.color || DEFAULT_COLOR,
      bg: attrBg || '#ffffff',
    };
    var host = document.createElement('div');
    host.id = ROOT_ID;
    host.setAttribute('data-moss-embed', site);
    host.style.cssText = 'position:fixed;inset:0;z-index:2147483000;pointer-events:none;';
    // Keep the host itself out of layout flow and out of the page's own styles.
    host.style.all = 'initial';
    host.style.position = 'fixed';
    host.style.inset = '0';
    host.style.zIndex = '2147483000';
    host.style.pointerEvents = 'none';
    var shadow = host.attachShadow({ mode: 'open' });
    var style = document.createElement('style');
    style.textContent = buildStyle(theme);
    shadow.appendChild(style);

    var root = document.createElement('div');
    root.className = 'moss';
    shadow.appendChild(root);

    // Launcher button.
    var launcher = document.createElement('button');
    launcher.type = 'button';
    launcher.className = 'launcher';
    launcher.setAttribute('aria-label', '打开在线客服');
    launcher.setAttribute('aria-expanded', 'false');
    launcher.innerHTML = bubbleSvg(theme.color) + '<span class="online-dot" aria-hidden="true"></span><span class="badge" aria-hidden="true"></span>';
    root.appendChild(launcher);

    // Chat panel with a lazily loaded iframe.
    var panel = document.createElement('div');
    panel.className = 'panel';
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-label', '在线客服');
    var iframe = document.createElement('iframe');
    iframe.title = '在线客服';
    iframe.setAttribute('allow', 'clipboard-write');
    iframe.setAttribute('frameborder', '0');
    iframe.addEventListener('load', function () {
      postVisibility();
      if (state.open) {
        // Some browsers drop a postMessage sent while the iframe was still loading.
        window.setTimeout(postVisibility, 60);
      }
    });
    panel.appendChild(iframe);
    root.appendChild(panel);

    state.host = host;
    state.shadow = shadow;
    state.root = root;
    state.style = style;
    state.launcher = launcher;
    state.badge = launcher.querySelector('.badge');
    state.panel = panel;
    state.iframe = iframe;
    state.ready = true;

    launcher.addEventListener('click', function () { togglePanel(); });
    // Clicking the veil-less area outside the panel on desktop should not close;
    // embedded pages control visibility via the parent, so only Escape closes.
    document.documentElement.appendChild(host);

    if (!state.escapeBound) {
      state.escapeBound = true;
      window.addEventListener('keydown', function (event) {
        if (event.key === 'Escape' && state.open) closePanel();
      });
    }

    // First launch opens with a greeting teaser (dismissible, remembered for the session).
    if (config.greeting && !readTeaserDismissed()) {
      state.teaserDismissed = false;
      window.setTimeout(function () {
        if (!state.ready || state.open || state.teaserDismissed) return;
        showTeaser(config.greeting);
      }, GREETING_DELAY_MS);
    }
  }

  function showTeaser(greeting) {
    if (!state.root || state.teaser) return;
    var teaser = document.createElement('div');
    teaser.className = 'teaser';
    teaser.setAttribute('role', 'button');
    teaser.setAttribute('tabindex', '0');
    var text = document.createElement('span');
    text.textContent = greeting;
    teaser.appendChild(text);

    var close = document.createElement('button');
    close.type = 'button';
    close.className = 'teaser-close';
    close.setAttribute('aria-label', '关闭问候语');
    close.textContent = '×';
    close.addEventListener('click', function (event) {
      event.stopPropagation();
      dismissTeaser();
    });
    teaser.appendChild(close);

    function onClick() { openPanel(); }
    function onKey(event) {
      if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); openPanel(); }
    }
    teaser.addEventListener('click', onClick);
    teaser.addEventListener('keydown', onKey);
    state.teaser = teaser;
    state.root.appendChild(teaser);

    // Hide the teaser when the viewport goes mobile (panel covers everything anyway).
    try {
      var mq = window.matchMedia(MOBILE_QUERY);
      var onChange = function () { if (mq.matches && state.teaser) state.teaser.style.display = 'none'; else if (state.teaser) state.teaser.style.display = ''; };
      if (mq.addEventListener) mq.addEventListener('change', onChange);
      if (mq.matches) teaser.style.display = 'none';
    } catch (err) { /* matchMedia unavailable */ }
  }

  // State messages coming from the embedded chat page.
  window.addEventListener('message', function (event) {
    if (!state.iframe || event.source !== state.iframe.contentWindow) return;
    var data = event.data;
    if (!data || typeof data !== 'object') return;
    if (data.type === 'moss:widget:state') {
      var unread = Number(data.unread);
      state.unread = Number.isFinite(unread) && unread > 0 ? Math.floor(unread) : 0;
      if (state.open) state.unread = 0;
      renderBadge();
    } else if (data.type === 'moss:widget:close') {
      closePanel();
    }
  });

  // ---------------------------------------------------------------------------
  // Boot: pull config; stay silent on errors (unauthorised domain, offline...).
  // ---------------------------------------------------------------------------
  function loadConfig() {
    if (typeof window.fetch !== 'function') {
      console.warn('[MossWidget] 当前浏览器不支持 fetch，未加载客服组件。');
      return;
    }
    window.fetch(configUrl, { method: 'GET', credentials: 'omit', mode: 'cors' })
      .then(function (res) {
        if (!res.ok) throw new Error('config HTTP ' + res.status);
        return res.json();
      })
      .then(function (payload) {
        var config = payload && payload.widget ? payload.widget : {};
        state.config = config;
        mount(config);
      })
      .catch(function (err) {
        console.warn('[MossWidget] 未能加载客服组件（站点不存在或域名未授权）：' + (err && err.message ? err.message : err));
      });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', loadConfig, { once: true });
  } else {
    loadConfig();
  }
})();
