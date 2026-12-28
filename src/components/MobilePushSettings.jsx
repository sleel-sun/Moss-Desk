import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../lib/api.js';
import { toast, confirmDialog } from '../lib/toast.js';
import { relativeTime } from '../lib/format.js';
import { Toggle } from './ui.jsx';
import Icon from './Icon.jsx';
import {
  PUSH_PLATFORM_LABEL,
  detectPushPlatform,
  getDeviceKey,
} from '../lib/clientPush.js';
import '../styles/mobile-push.css';

function isDeviceEnabled(device) {
  if (!device) return false;
  return device.enabled !== false && device.enabled !== 0 && device.enabled !== '0';
}

function deviceKeyOf(device) {
  return String(device?.deviceKey || device?.id || '');
}

function announcePushRefresh() {
  try {
    window.dispatchEvent(new CustomEvent('moss:push-refresh'));
  } catch {
    /* ignore */
  }
}

function lastSeenOf(device) {
  return device?.lastSeenAt || device?.lastStreamAt || device?.updatedAt || device?.createdAt || '';
}

/**
 * Settings → 常规设置 → 「移动客户端推送」卡片。
 * 列出当前账号在 Android / iOS 客户端上登录过的设备，可启停、移除、发送测试通知。
 */
export default function MobilePushSettings() {
  const [status, setStatus] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [busyKey, setBusyKey] = useState('');
  const [testing, setTesting] = useState(false);
  const aliveRef = useRef(true);
  const statusRef = useRef(null);
  const [currentKey] = useState(() => {
    try {
      return detectPushPlatform() ? getDeviceKey() : '';
    } catch {
      return '';
    }
  });

  statusRef.current = status;

  const refresh = useCallback(async ({ silent = false } = {}) => {
    if (!silent) setLoading(true);
    try {
      const data = await api('/api/client/push/status');
      if (!aliveRef.current) return;
      const next = data && typeof data === 'object' ? data : {};
      setStatus(next);
      setLoadError('');
    } catch (err) {
      if (!aliveRef.current) return;
      if (!statusRef.current) setLoadError(err?.message || '加载失败，请稍后再试');
    } finally {
      if (aliveRef.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    aliveRef.current = true;
    refresh();
    return () => { aliveRef.current = false; };
  }, [refresh]);

  const devices = Array.isArray(status?.devices) ? status.devices : [];
  const maxDevices = Number(status?.maxDevices) || 20;
  const retentionDays = Number(status?.retentionDays) || 7;
  const apnsConfigured = status?.apnsConfigured;

  const toggleDevice = async (device) => {
    const key = deviceKeyOf(device);
    if (!key || busyKey) return;
    const next = !isDeviceEnabled(device);
    setBusyKey(key);
    try {
      const data = await api(`/api/client/push/devices/${encodeURIComponent(key)}`, {
        method: 'PATCH',
        body: { enabled: next },
      });
      if (!aliveRef.current) return;
      const updated = data?.device || { ...device, enabled: next };
      setStatus((prev) => {
        const base = prev || {};
        const list = Array.isArray(base.devices) ? base.devices : [];
        return {
          ...base,
          devices: list.map((d) => (deviceKeyOf(d) === key ? { ...d, ...updated } : d)),
        };
      });
      toast(next ? '已开启该设备的推送' : '已停用该设备的推送');
      announcePushRefresh();
      refresh({ silent: true });
    } catch (err) {
      toast(err?.message || '操作失败，请稍后再试', 'error');
      refresh({ silent: true });
    } finally {
      if (aliveRef.current) setBusyKey('');
    }
  };

  const removeDevice = async (device) => {
    const key = deviceKeyOf(device);
    if (!key || busyKey) return;
    const name = String(device?.deviceName || PUSH_PLATFORM_LABEL[device?.platform] || '这台设备');
    const ok = await confirmDialog({
      title: '移除这台设备？',
      message: `「${name}」将立即停止接收访客消息推送；需要重新打开客户端并登录才能再次启用。`,
      confirmLabel: '移除设备',
      tone: 'danger',
    });
    if (!ok) return;
    setBusyKey(key);
    try {
      await api(`/api/client/push/devices/${encodeURIComponent(key)}`, { method: 'DELETE' });
      if (!aliveRef.current) return;
      toast('已移除该设备');
      setStatus((prev) => {
        const base = prev || {};
        const list = Array.isArray(base.devices) ? base.devices : [];
        return { ...base, devices: list.filter((d) => deviceKeyOf(d) !== key) };
      });
      announcePushRefresh();
      refresh({ silent: true });
    } catch (err) {
      toast(err?.message || '移除失败，请稍后再试', 'error');
      refresh({ silent: true });
    } finally {
      if (aliveRef.current) setBusyKey('');
    }
  };

  const sendTest = async () => {
    if (testing) return;
    setTesting(true);
    try {
      const data = await api('/api/client/push/test', { method: 'POST', body: {} });
      if (!aliveRef.current) return;
      const streams = Number(data?.delivered?.streams) || 0;
      const total = (Array.isArray(statusRef.current?.devices) ? statusRef.current.devices : []).length;
      toast(`已发送测试通知（${streams} 台设备在线 / 共 ${total} 台）`);
      refresh({ silent: true });
    } catch (err) {
      toast(err?.message || '发送测试通知失败，请稍后再试', 'error');
    } finally {
      if (aliveRef.current) setTesting(false);
    }
  };

  return (
    <section className="card set-card mobile-push" aria-label="移动客户端推送">
      <div className="set-card__head">
        <div>
          <span className="eyebrow">Mobile Push</span>
          <h3>移动客户端推送</h3>
          <p>在 Android / iOS 客户端登录后，访客的新消息会通过系统通知送达。可在这里查看已绑定设备、启停推送或发送测试通知。</p>
        </div>
        <span className="set-card__mark"><Icon name="phone" size={18} /></span>
      </div>

      {loading && !status ? (
        <div className="mp-loading" role="status" aria-live="polite">
          <i className="mp-spinner" aria-hidden="true" />
          <span>正在加载移动设备…</span>
        </div>
      ) : loadError && !status ? (
        <div className="mp-empty mp-empty--error">
          <span className="mp-empty__icon"><Icon name="info" size={22} /></span>
          <strong>暂时无法读取移动设备</strong>
          <span>{loadError}</span>
          <button type="button" className="btn btn--outline btn--sm" onClick={() => refresh()}>
            <Icon name="refresh" size={13} /> 重试
          </button>
        </div>
      ) : devices.length === 0 ? (
        <div className="mp-empty">
          <span className="mp-empty__icon"><Icon name="phone" size={22} /></span>
          <strong>还没有已连接的移动设备</strong>
          <span>在 APK / IPA 客户端登录后会自动出现在这里；届时可单独启停每台设备的推送，或发送测试通知验证链路。</span>
        </div>
      ) : (
        <ul className="mp-list">
          {devices.map((device) => {
            const key = deviceKeyOf(device);
            const enabled = isDeviceEnabled(device);
            const platform = device.platform === 'ios' ? 'ios' : 'android';
            const platformLabel = PUSH_PLATFORM_LABEL[platform] || platform;
            const isCurrent = Boolean(currentKey) && device.deviceKey === currentKey;
            const seen = lastSeenOf(device);
            const seenLabel = seen ? relativeTime(seen) : '';
            const version = String(device.appVersion || '').trim();
            const busy = busyKey === key;
            return (
              <li className={`mp-device ${enabled ? '' : 'is-off'}`} key={key}>
                <span className={`mp-device__icon mp-device__icon--${platform}`}>
                  <Icon name={platform === 'ios' ? 'apple' : 'android'} size={18} />
                </span>
                <div className="mp-device__main">
                  <div className="mp-device__title">
                    <strong className="mp-device__name">{device.deviceName || `${platformLabel} 设备`}</strong>
                    <span className="mp-badge">{platformLabel}</span>
                    {isCurrent && <span className="mp-badge mp-badge--current">当前设备</span>}
                    <span className={`mp-state ${enabled ? 'is-on' : 'is-off'}`}>
                      <i />{enabled ? '推送已开启' : '已停用'}
                    </span>
                  </div>
                  <div className="mp-device__meta">
                    {version && <span className="mp-meta__item">版本 {version}</span>}
                    <span className="mp-meta__item">
                      {seenLabel ? `最近在线 ${seenLabel}` : '尚未在线'}
                    </span>
                    {platform === 'ios' && (
                      <span className="mp-meta__item">
                        {device.apnsRegistered ? 'APNs 已注册' : 'APNs 未注册'}
                      </span>
                    )}
                    {device.lastError && (
                      <span className="mp-meta__item mp-meta__item--warn" title={String(device.lastError)}>
                        最近异常
                      </span>
                    )}
                  </div>
                  {isCurrent && (
                    <p className="mp-device__hint">这台设备就是当前打开的客户端；在此停用或移除会立即停止本机推送。</p>
                  )}
                </div>
                <div className="mp-device__actions">
                  <Toggle
                    checked={enabled}
                    onChange={() => toggleDevice(device)}
                    label={`${enabled ? '停用' : '启用'} ${device.deviceName || platformLabel} 的推送`}
                    disabled={Boolean(busyKey)}
                  />
                  <button
                    type="button"
                    className="btn btn--ghost btn--sm mp-remove"
                    onClick={() => removeDevice(device)}
                    disabled={Boolean(busyKey)}
                    aria-label={`移除 ${device.deviceName || platformLabel}`}
                  >
                    <Icon name="trash" size={13} /> 移除
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {apnsConfigured === false && (
        <div className="mp-note">
          <Icon name="info" size={14} />
          <span>
            iOS 推送尚未在服务端配置 APNs：客户端目前仅能在前台通过 Web 桥接提醒；
            后台推送需在服务端配置 APNs 并重新签名客户端后才可生效。
          </span>
        </div>
      )}

      <div className="set-card__foot mp-foot">
        <span className="set-hint">
          <Icon name="info" size={13} />
          {status
            ? `已绑定 ${devices.length} / ${maxDevices} 台设备；未送达事件在服务端保留 ${retentionDays} 天。`
            : '在 APK / IPA 客户端登录后自动出现。'}
        </span>
        <div className="set-card__actions mp-foot__actions">
          <button
            type="button"
            className="btn btn--outline btn--sm"
            onClick={() => refresh()}
            disabled={loading}
          >
            <Icon name="refresh" size={13} /> {loading ? '刷新中…' : '刷新'}
          </button>
          <button
            type="button"
            className="btn btn--primary btn--sm"
            onClick={sendTest}
            disabled={testing}
          >
            <Icon name="send" size={13} /> {testing ? '发送中…' : '发送测试通知'}
          </button>
        </div>
      </div>
    </section>
  );
}
