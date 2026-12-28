/**
 * Mobile client push helpers (web side).
 *
 * Used by:
 *  - `components/ClientPushBridge.jsx` (runs inside the Android / iOS WebView shell)
 *  - `components/MobilePushSettings.jsx` (Settings → general → mobile push card)
 *
 * Every helper here is safe to call from a plain desktop browser: platform
 * detection only reads globals, and native calls are wrapped in try/catch.
 */

const DEVICE_KEY_STORAGE = 'moss:push:deviceKey';
const DEVICE_ID_STORAGE = 'moss:push:deviceId';
const REG_STORAGE = 'moss:push:reg';

export const PUSH_PLATFORM_LABEL = { android: 'Android', ios: 'iOS' };

let cachedDeviceKey = '';
let nativePushState = { apnsReady: null };
const nativePushStateListeners = new Set();

function storage(kind) {
  try {
    if (typeof window === 'undefined') return null;
    return kind === 'session' ? window.sessionStorage : window.localStorage;
  } catch {
    return null;
  }
}

function readStorage(kind, key) {
  const store = storage(kind);
  try {
    return store ? store.getItem(key) : null;
  } catch {
    return null;
  }
}

function writeStorage(kind, key, value) {
  const store = storage(kind);
  try {
    if (store) store.setItem(key, value);
  } catch {
    /* private mode / quota — keep working in memory */
  }
}

function removeStorage(kind, key) {
  const store = storage(kind);
  try {
    if (store) store.removeItem(key);
  } catch {
    /* ignore */
  }
}

function randomHex(bytes = 12) {
  const out = new Uint8Array(bytes);
  let filled = false;
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
      crypto.getRandomValues(out);
      filled = true;
    }
  } catch {
    filled = false;
  }
  if (!filled) {
    for (let i = 0; i < bytes; i += 1) out[i] = Math.floor(Math.random() * 256);
  }
  return Array.from(out, (b) => b.toString(16).padStart(2, '0')).join('');
}

const KEY_RE = /^[A-Za-z0-9._-]{8,80}$/;

/** Stable per-install key ("random 24 hex"), persisted in localStorage. */
export function getDeviceKey() {
  if (cachedDeviceKey) return cachedDeviceKey;
  const existing = readStorage('local', DEVICE_KEY_STORAGE);
  if (existing && KEY_RE.test(existing)) {
    cachedDeviceKey = existing;
    return existing;
  }
  const key = randomHex(12);
  writeStorage('local', DEVICE_KEY_STORAGE, key);
  cachedDeviceKey = key;
  return key;
}

/** Stable opaque id for the native startPush config (diagnostics only). */
export function getPushDeviceId() {
  const existing = readStorage('local', DEVICE_ID_STORAGE);
  if (existing && KEY_RE.test(existing)) return existing;
  const id = randomHex(12);
  writeStorage('local', DEVICE_ID_STORAGE, id);
  return id;
}

/** `'android'` | `'ios'` when running inside the native shell, otherwise `null`. */
export function detectPushPlatform() {
  if (typeof window === 'undefined') return null;
  try {
    const native = window.MossNative;
    if (native && typeof native.startPush === 'function') return 'android';
    const handlers = window.webkit && window.webkit.messageHandlers;
    if (handlers && handlers.moosApp) return 'ios';
  } catch {
    /* ignore hostile globals */
  }
  return null;
}

export function isPushShell() {
  return Boolean(detectPushPlatform());
}

function safeNativeCall(fn, fallback = '') {
  try {
    const value = fn();
    return value === undefined || value === null ? fallback : value;
  } catch {
    return fallback;
  }
}

function parseAndroidModel() {
  try {
    const ua = String(navigator.userAgent || '');
    // e.g. "Mozilla/5.0 (Linux; Android 14; Pixel 8 Build/AP1A.240505.005; wv) ..."
    const m = /Android\s+[^;)]*;\s*([^;)]+?)(?:\s+Build\/|\))/i.exec(ua);
    return m ? m[1].trim() : '';
  } catch {
    return '';
  }
}

/** Best-effort device label / app version reported to the server. */
export function getShellInfo(platform = detectPushPlatform()) {
  const limits = { deviceName: 60, appVersion: 30 };
  const cut = (value, max) => String(value || '').replace(/\s+/g, ' ').trim().slice(0, max);
  if (platform === 'android') {
    const native = typeof window !== 'undefined' ? window.MossNative : null;
    const version = cut(safeNativeCall(() => native && typeof native.appVersion === 'function' && native.appVersion(), ''), limits.appVersion);
    const model = cut(parseAndroidModel(), 32);
    const deviceName = cut(model ? `Android · ${model}` : 'Android 客户端', limits.deviceName);
    return { platform, deviceName, appVersion: version };
  }
  if (platform === 'ios') {
    let model = '';
    try {
      const ua = String(navigator.userAgent || '');
      const m = /(iPhone|iPad|iPod)/.exec(ua);
      model = m ? m[1] : '';
      // Native shells may append their own app token to the UA, keep it short.
      const appMatch = /\bMoosDesk(?:App)?\/([0-9][0-9.]*)/i.exec(ua);
      if (appMatch) model = model || 'iPhone';
      return {
        platform,
        deviceName: cut(model ? `${model} · iOS 客户端` : 'iOS 客户端', limits.deviceName),
        appVersion: cut(appMatch ? appMatch[1] : '', limits.appVersion),
      };
    } catch {
      return { platform, deviceName: 'iOS 客户端', appVersion: '' };
    }
  }
  return { platform: null, deviceName: '', appVersion: '' };
}

/* ----------------------------- native calls ------------------------------ */

function iosPost(message) {
  try {
    if (typeof window === 'undefined') return false;
    const handler = window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.moosApp;
    if (!handler || typeof handler.postMessage !== 'function') return false;
    handler.postMessage(message);
    return true;
  } catch {
    return false;
  }
}

function normalizeSeq(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.trunc(n);
}

/**
 * Start the native push chain.
 * Android: `MossNative.startPush(JSON.stringify({ serverUrl, token, deviceKey, deviceId, latestSeq, enabled }))`
 * iOS: `webkit.messageHandlers.moosApp.postMessage({ action:'pushStart', config:{ ..., apnsConfigured } })`
 */
export function startNativePush({
  platform,
  serverUrl,
  token,
  deviceKey,
  deviceId = '',
  latestSeq = 0,
  enabled = true,
  apnsConfigured = false,
} = {}) {
  const value = String(token || '');
  if (!value) return false;
  const origin = String(serverUrl || '').replace(/\/+$/, '');
  const config = {
    serverUrl: origin,
    token: value,
    deviceKey: String(deviceKey || ''),
    deviceId: String(deviceId || ''),
    latestSeq: normalizeSeq(latestSeq),
    enabled: Boolean(enabled),
  };
  if (platform === 'android') {
    if (typeof window === 'undefined') return false;
    const native = window.MossNative;
    if (!native || typeof native.startPush !== 'function') return false;
    try {
      native.startPush(JSON.stringify(config));
      return true;
    } catch {
      return false;
    }
  }
  if (platform === 'ios') {
    return iosPost({
      action: 'pushStart',
      config: { ...config, apnsConfigured: Boolean(apnsConfigured) },
    });
  }
  return false;
}

/** Stop the native push chain (keeps the device key in place). */
export function stopNativePush(platform) {
  if (platform === 'android') {
    if (typeof window === 'undefined') return false;
    try {
      const native = window.MossNative;
      if (!native || typeof native.stopPush !== 'function') return false;
      native.stopPush();
      return true;
    } catch {
      return false;
    }
  }
  if (platform === 'ios') return iosPost({ action: 'pushStop' });
  return false;
}

/** Foreground fallback notification while the WebView is visible. */
export function foregroundNotifyNative(platform, { title, body, conversationId } = {}) {
  const safeTitle = String(title || '');
  const safeBody = String(body || '');
  if (platform === 'android') {
    if (typeof window === 'undefined') return false;
    try {
      const native = window.MossNative;
      if (!native || typeof native.pushNotify !== 'function') return false;
      native.pushNotify(safeTitle, safeBody, conversationId ? String(conversationId) : '');
      return true;
    } catch {
      return false;
    }
  }
  if (platform === 'ios') {
    return iosPost({
      action: 'pushForegroundNotify',
      title: safeTitle,
      body: safeBody,
      conversationId: conversationId ? String(conversationId) : null,
    });
  }
  return false;
}

/**
 * Android only: tell PushService whether the Web UI is active and which
 * conversation is on screen, so it can suppress duplicate system notifications.
 */
export function setNativePushUiState(platform, active, viewingId) {
  if (platform !== 'android') return false;
  if (typeof window === 'undefined') return false;
  try {
    const native = window.MossNative;
    if (!native || typeof native.setPushUiState !== 'function') return false;
    native.setPushUiState(Boolean(active), viewingId ? String(viewingId) : '');
    return true;
  } catch {
    return false;
  }
}

/* --------------------------- native push state --------------------------- */

export function getNativePushState() {
  return nativePushState;
}

/**
 * iOS calls `window.__mossNativePushState({ apnsReady, error? })` after
 * pushStart / APNs token registration / pushStop. Installs the global handler
 * and notifies subscribers.
 */
export function subscribeNativePushState(callback) {
  if (typeof callback === 'function') nativePushStateListeners.add(callback);
  if (typeof window !== 'undefined') {
    window.__mossNativePushState = (state) => {
      const raw = state && typeof state === 'object' ? state : {};
      nativePushState = {
        ...raw,
        apnsReady: typeof raw.apnsReady === 'boolean' ? raw.apnsReady : null,
      };
      for (const listener of Array.from(nativePushStateListeners)) {
        try {
          listener(nativePushState);
        } catch {
          /* ignore listener errors */
        }
      }
    };
  }
  return () => {
    if (typeof callback === 'function') nativePushStateListeners.delete(callback);
  };
}

/* --------------------------- registration store -------------------------- */

export function readPushRegistration() {
  const raw = readStorage('session', REG_STORAGE);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

export function writePushRegistration(reg) {
  try {
    writeStorage('session', REG_STORAGE, JSON.stringify(reg || {}));
  } catch {
    /* ignore */
  }
}

export function clearPushRegistration() {
  removeStorage('session', REG_STORAGE);
}

/**
 * Revoke a device token (Bearer auth, no cookie). Uses `keepalive` so the
 * request survives the full-page navigation that follows logout.
 */
export async function unregisterPushToken(token) {
  const value = String(token || '').trim();
  if (!value) return false;
  try {
    const res = await fetch('/api/client/push/unregister', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${value}`,
        'Content-Type': 'application/json',
      },
      body: '{}',
      credentials: 'omit',
      keepalive: true,
    });
    return Boolean(res && res.ok);
  } catch {
    return false;
  }
}

/* ------------------------------ misc helpers ----------------------------- */

/** Collapse whitespace and truncate a notification body to 140 chars. */
export function truncatePushBody(value, max = 140) {
  const text = String(value || '').replace(/\s+/g, ' ').trim();
  if (text.length <= max) return text;
  return `${text.slice(0, Math.max(0, max - 1))}…`;
}
