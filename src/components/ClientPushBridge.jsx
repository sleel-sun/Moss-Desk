import { useCallback, useEffect, useLayoutEffect, useRef } from 'react';
import { useRouter } from '../lib/router.jsx';
import { api } from '../lib/api.js';
import { setPending } from '../lib/deeplink.js';
import {
  clearPushRegistration,
  detectPushPlatform,
  foregroundNotifyNative,
  getDeviceKey,
  getNativePushState,
  getPushDeviceId,
  getShellInfo,
  readPushRegistration,
  setNativePushUiState,
  startNativePush,
  stopNativePush,
  subscribeNativePushState,
  truncatePushBody,
  unregisterPushToken,
  writePushRegistration,
} from '../lib/clientPush.js';

/**
 * Message-level foreground dedupe window (two SSE frames for the same
 * visitor message should never produce two local notifications).
 */
const NOTICE_DEDUPE_MS = 1500;

function isDeviceEnabled(device) {
  if (!device) return false;
  return device.enabled !== false && device.enabled !== 0 && device.enabled !== '0';
}

function toSeq(value, fallback = 0) {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) {
    const f = Number(fallback);
    return Number.isFinite(f) && f >= 0 ? Math.trunc(f) : 0;
  }
  return Math.trunc(n);
}

function detailObject(event) {
  const detail = event && typeof event === 'object' ? event.detail : null;
  return detail && typeof detail === 'object' ? detail : {};
}

/**
 * Bridges the native Android / iOS push shells with the web app.
 *
 * Mounted inside `AdminApp` (only after login) and rendered *after* the page
 * content so its effects run after Inbox's listeners are registered. On a plain
 * desktop browser `detectPushPlatform()` returns null and the component does
 * nothing at all — no requests, no listeners, no errors.
 */
export default function ClientPushBridge({ tenantId = '', userId = '' }) {
  const { navigate } = useRouter();
  const platformRef = useRef(null);
  if (platformRef.current === null) platformRef.current = detectPushPlatform();
  const platform = platformRef.current;

  const navigateRef = useRef(navigate);
  navigateRef.current = navigate;
  const regRef = useRef(null);
  const viewingRef = useRef('');
  const noticeSeenRef = useRef(new Map());
  const refreshingRef = useRef(false);
  const refreshQueuedRef = useRef(false);

  /* ---------- report UI state to the Android PushService ---------- */
  useEffect(() => {
    if (!platform) return undefined;
    const unsubscribeState = subscribeNativePushState(() => {});
    if (typeof window !== 'undefined') {
      const existing = window.__mossViewingConversation;
      viewingRef.current = existing ? String(existing) : '';
    }
    const report = () => {
      if (platform !== 'android') return;
      const visible = typeof document !== 'undefined' && document.visibilityState === 'visible';
      setNativePushUiState(platform, visible, viewingRef.current || '');
    };
    report();
    document.addEventListener('visibilitychange', report);
    return () => {
      document.removeEventListener('visibilitychange', report);
      unsubscribeState();
    };
  }, [platform]);

  /* ---------- window.mossOpenConversation + pending deep link ---------- */
  const openConversation = useCallback((rawId) => {
    const id = String(rawId === undefined || rawId === null ? '' : rawId).trim();
    if (!id) return;
    setPending('conversation', id);
    if (window.location.pathname !== '/') {
      navigateRef.current('/', { replace: false });
    }
    window.dispatchEvent(new CustomEvent('moss:open-conversation', { detail: { id } }));
  }, []);

  useEffect(() => {
    if (!platform) return undefined;
    const previous = typeof window.mossOpenConversation === 'function' ? window.mossOpenConversation : undefined;
    window.mossOpenConversation = openConversation;
    const pendingId = window.__mossPendingConversation;
    if (pendingId) {
      try {
        delete window.__mossPendingConversation;
      } catch {
        window.__mossPendingConversation = undefined;
      }
      openConversation(pendingId);
    }
    return () => {
      if (window.mossOpenConversation === openConversation) {
        if (previous) window.mossOpenConversation = previous;
        else {
          try {
            delete window.mossOpenConversation;
          } catch {
            window.mossOpenConversation = undefined;
          }
        }
      }
    };
  }, [platform, openConversation]);

  /* ---------- register this device / rotate token on mount ---------- */
  useEffect(() => {
    if (!platform) return undefined;
    if (typeof window === 'undefined') return undefined;
    let cancelled = false;

    const run = async () => {
      const deviceKey = getDeviceKey();
      const previous = readPushRegistration() || regRef.current;
      const sameOwner = Boolean(previous && previous.token
        && previous.tenantId === tenantId
        && previous.userId === userId
        && previous.deviceKey === deviceKey
        && previous.platform === platform);
      if (previous && previous.token) {
        // Stop the old chain first: the token is about to be revoked/rotated.
        stopNativePush(platform);
        if (!sameOwner) {
          // Account / tenant / shell changed: revoke the previous device token
          // before registering the new owner on this install.
          await unregisterPushToken(previous.token);
        }
      }
      if (cancelled) return;
      clearPushRegistration();
      regRef.current = null;

      const info = getShellInfo(platform);
      const body = {
        platform,
        deviceKey,
        deviceName: info.deviceName || (platform === 'ios' ? 'iOS 客户端' : 'Android 客户端'),
        appVersion: info.appVersion || '',
      };
      try {
        const data = await api('/api/client/push/devices', { method: 'POST', body });
        if (cancelled) return;
        const token = String(data && data.token ? data.token : '');
        if (!token) return;
        const device = (data && data.device) || {};
        const reg = {
          token,
          tenantId,
          userId,
          deviceKey,
          platform,
          deviceId: device.id || getPushDeviceId(),
          latestSeq: toSeq(data && data.latestSeq, 0),
          apnsConfigured: Boolean(data && data.apnsConfigured),
          enabled: isDeviceEnabled(device),
          registeredAt: new Date().toISOString(),
        };
        regRef.current = reg;
        writePushRegistration(reg);
        if (reg.enabled) {
          startNativePush({
            platform,
            serverUrl: window.location.origin,
            token: reg.token,
            deviceKey,
            deviceId: reg.deviceId,
            latestSeq: reg.latestSeq,
            enabled: true,
            apnsConfigured: reg.apnsConfigured,
          });
        } else {
          stopNativePush(platform);
        }
      } catch {
        /* Registration failures stay silent here; the settings card surfaces
           the device list and the next app launch retries. When the previous
           registration on this install still belongs to the same owner its
           token was not revoked (no rotation happened), so resume it. */
        if (!cancelled && sameOwner && previous && previous.token) {
          regRef.current = previous;
          writePushRegistration(previous);
          startNativePush({
            platform,
            serverUrl: window.location.origin,
            token: previous.token,
            deviceKey,
            deviceId: previous.deviceId || getPushDeviceId(),
            latestSeq: previous.latestSeq || 0,
            enabled: true,
            apnsConfigured: Boolean(previous.apnsConfigured),
          });
        }
      }
    };

    run();
    return () => {
      cancelled = true;
    };
  }, [platform, tenantId, userId]);

  /* ---------- revoke + stop on logout ---------- */
  useEffect(() => {
    if (!platform) return undefined;
    const onLogout = () => {
      const reg = regRef.current || readPushRegistration();
      regRef.current = null;
      viewingRef.current = '';
      if (typeof window !== 'undefined') window.__mossViewingConversation = '';
      stopNativePush(platform);
      clearPushRegistration();
      if (reg && reg.token) {
        // keepalive fetch: survives the navigation to /login that follows.
        unregisterPushToken(reg.token);
      }
    };
    window.addEventListener('moss:logout', onLogout);
    return () => window.removeEventListener('moss:logout', onLogout);
  }, [platform]);

  /* ---------- moss:viewing (Inbox selection / visibility) ---------- */
  // Layout effect: the bridge renders *after* the page content, so its passive
  // effects run after Inbox's. Inbox announces `moss:viewing` from a passive
  // effect on mount (e.g. `/?c=<id>` deep link or pending conversation), so we
  // must attach this listener in the layout phase to catch that first event.
  useLayoutEffect(() => {
    if (!platform) return undefined;
    const onViewing = (event) => {
      const detail = detailObject(event);
      const raw = detail.conversationId || detail.conversation_id || detail.id || '';
      viewingRef.current = raw ? String(raw) : '';
      if (typeof window !== 'undefined') window.__mossViewingConversation = viewingRef.current;
      if (platform === 'android') {
        const visible = document.visibilityState === 'visible';
        setNativePushUiState(platform, visible, viewingRef.current || '');
      }
    };
    window.addEventListener('moss:viewing', onViewing);
    return () => window.removeEventListener('moss:viewing', onViewing);
  }, [platform]);

  /* ---------- moss:push-refresh: re-sync with /api/client/push/status ---------- */
  useEffect(() => {
    if (!platform) return undefined;
    if (typeof window === 'undefined') return undefined;

    const sync = async () => {
      if (refreshingRef.current) {
        refreshQueuedRef.current = true;
        return;
      }
      refreshingRef.current = true;
      try {
        do {
          refreshQueuedRef.current = false;
          const deviceKey = getDeviceKey();
          const reg = regRef.current || readPushRegistration();
          if (!reg || !reg.token) break;
          let data = null;
          try {
            data = await api('/api/client/push/status');
          } catch {
            break;
          }
          const devices = Array.isArray(data && data.devices) ? data.devices : [];
          const mine = devices.find((d) => d && d.deviceKey === deviceKey) || null;
          const prev = regRef.current || reg;
          const next = {
            ...prev,
            apnsConfigured: Boolean(data && data.apnsConfigured),
            latestSeq: toSeq(data && data.latestSeq, prev.latestSeq),
          };
          if (!mine || !isDeviceEnabled(mine)) {
            stopNativePush(platform);
            next.enabled = false;
            regRef.current = next;
            writePushRegistration(next);
            continue;
          }
          next.enabled = true;
          next.deviceId = mine.id || prev.deviceId || '';
          regRef.current = next;
          writePushRegistration(next);
          startNativePush({
            platform,
            serverUrl: window.location.origin,
            token: next.token,
            deviceKey,
            deviceId: next.deviceId,
            // latestSeq from status: do not replay notifications missed while disabled.
            latestSeq: next.latestSeq,
            enabled: true,
            apnsConfigured: next.apnsConfigured,
          });
        } while (refreshQueuedRef.current);
      } finally {
        refreshingRef.current = false;
      }
    };

    const onRefresh = () => { sync(); };
    window.addEventListener('moss:push-refresh', onRefresh);
    return () => window.removeEventListener('moss:push-refresh', onRefresh);
  }, [platform]);

  /* ---------- foreground fallback notifications ---------- */
  useEffect(() => {
    if (!platform) return undefined;
    if (typeof window === 'undefined') return undefined;

    const notify = (detail, isTest) => {
      if (document.visibilityState !== 'visible') return;
      const reg = regRef.current;
      // Push explicitly disabled / device removed from Settings: stay quiet.
      if (reg && reg.enabled === false) return;

      const conversationId = String(detail.conversationId || detail.conversation_id || '');
      const title = truncatePushBody(detail.title || (isTest ? 'Moss Desk 推送测试' : '新消息'), 80);
      const body = truncatePushBody(detail.body || '', 140);

      if (!isTest) {
        // Already reading this conversation on the inbox page: no local banner.
        if (conversationId
          && window.location.pathname === '/'
          && window.__mossViewingConversation === conversationId) return;
        const messageId = String(detail.messageId || detail.message_id || '');
        if (messageId) {
          const key = `${conversationId}|${messageId}`;
          const now = Date.now();
          const seen = noticeSeenRef.current;
          for (const [k, at] of seen) {
            if (now - at > NOTICE_DEDUPE_MS) seen.delete(k);
          }
          if (seen.has(key)) return;
          seen.set(key, now);
        }
      }

      // iOS: when APNs is ready the system notification already shows in
      // foreground (willPresent), so only fall back when APNs is unavailable.
      if (platform === 'ios' && getNativePushState().apnsReady !== false) return;

      foregroundNotifyNative(platform, { title, body, conversationId });
    };

    const onVisitor = (event) => notify(detailObject(event), false);
    const onTest = (event) => notify(detailObject(event), true);
    window.addEventListener('moss:visitor-message', onVisitor);
    window.addEventListener('moss:push-test', onTest);
    return () => {
      window.removeEventListener('moss:visitor-message', onVisitor);
      window.removeEventListener('moss:push-test', onTest);
    };
  }, [platform]);

  return null;
}
