import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import Icon from './Icon.jsx';
import { initials } from '../lib/format.js';

export function Avatar({ name, color = '#8A7E6A', size = 36, online, className = '', square = false }) {
  const text = initials(name);
  const isCjk = /[\u3400-\u9fff]/.test(text);
  return (
    <span
      className={`avatar ${square ? 'avatar--square' : ''} ${className}`}
      style={{ '--avatar-size': `${size}px`, background: color, fontSize: `${Math.round(size * (isCjk ? 0.35 : 0.38))}px` }}
      aria-hidden="true"
    >
      {text}
      {online !== undefined && <i className={`avatar__presence ${online ? 'is-online' : ''}`} />}
    </span>
  );
}

const CHANNEL_ICON = {
  网站聊天: 'message',
  邮件: 'mail',
  Instagram: 'instagram',
  WhatsApp: 'whatsapp',
};

export function ChannelIcon({ channel, size = 14 }) {
  return <Icon name={CHANNEL_ICON[channel] || 'globe'} size={size} />;
}

export function Toggle({ checked, onChange, label, disabled = false, size = 'md' }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      className={`toggle toggle--${size} ${checked ? 'is-on' : ''}`}
      onClick={() => onChange?.(!checked)}
    >
      <span className="toggle__thumb" />
    </button>
  );
}

export function StatusDot({ status }) {
  const map = { open: '待回复', pending: '等待客户', resolved: '已解决' };
  return <span className={`status status--${status}`}><i />{map[status] || status}</span>;
}

const STATUS_LABEL = { open: '待回复', pending: '等待客户', resolved: '已解决' };

export function StatusBadge({ status }) {
  return <span className={`status-pill status-pill--${status}`}><i />{STATUS_LABEL[status] || status}</span>;
}

export function Modal({ open, onClose, title, eyebrow, children, footer, width = 720, className = '' }) {
  const dialogRef = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape') onClose?.();
    };
    document.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const timer = setTimeout(() => {
      const first = dialogRef.current?.querySelector('input, textarea, select, button:not(.modal__close)');
      first?.focus?.();
    }, 60);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = prev;
    };
  }, [open, onClose]);

  if (!open) return null;
  return createPortal(
    <div className={`modal-layer ${className}`} onMouseDown={(e) => { if (e.target === e.currentTarget) onClose?.(); }}>
      <div className="modal" role="dialog" aria-modal="true" aria-label={title} style={{ maxWidth: typeof width === 'number' ? `${width}px` : width }} ref={dialogRef}>
        <div className="modal__head">
          <div>
            {eyebrow && <div className="eyebrow">{eyebrow}</div>}
            <h2 className="modal__title">{title}</h2>
          </div>
          <button type="button" className="icon-btn modal__close" onClick={onClose} aria-label="关闭">
            <Icon name="x" size={18} />
          </button>
        </div>
        <div className="modal__body">{children}</div>
        {footer && <div className="modal__foot">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}

export function ToastHost() {
  const [items, setItems] = useState([]);
  useEffect(() => {
    const onToast = (e) => {
      const id = `${Date.now()}-${Math.random()}`;
      const item = { id, message: e.detail.message || '', tone: e.detail.tone || 'success' };
      setItems((prev) => [...prev.slice(-2), item]);
      setTimeout(() => setItems((prev) => prev.filter((x) => x.id !== id)), 3400);
    };
    window.addEventListener('moss:toast', onToast);
    return () => window.removeEventListener('moss:toast', onToast);
  }, []);
  if (!items.length) return null;
  return createPortal(
    <div className="toast-host" role="status" aria-live="polite">
      {items.map((item) => (
        <div key={item.id} className={`toast toast--${item.tone}`}>
          <span className="toast__icon"><Icon name={item.tone === 'error' ? 'info' : item.tone === 'note' ? 'sparkles' : 'check'} size={14} /></span>
          <span>{item.message}</span>
        </div>
      ))}
    </div>,
    document.body,
  );
}

export function ConfirmHost() {
  const [dialog, setDialog] = useState(null);
  useEffect(() => {
    const onConfirm = (e) => {
      setDialog({ ...e.detail });
    };
    window.addEventListener('moss:confirm', onConfirm);
    return () => window.removeEventListener('moss:confirm', onConfirm);
  }, []);
  const close = (result) => {
    dialog?.resolve?.(result);
    setDialog(null);
  };
  useEffect(() => {
    if (!dialog) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape') { dialog.resolve?.(false); setDialog(null); }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [dialog]);
  if (!dialog) return null;
  return createPortal(
    <div className="modal-layer modal-layer--confirm" onMouseDown={(e) => { if (e.target === e.currentTarget) close(false); }}>
      <div className="confirm-card" role="alertdialog" aria-modal="true" aria-label={dialog.title}>
        <div className={`confirm-card__icon confirm-card__icon--${dialog.tone || 'primary'}`}>
          <Icon name={dialog.tone === 'danger' ? 'trash' : 'info'} size={20} />
        </div>
        <h3>{dialog.title}</h3>
        <p>{dialog.message}</p>
        <div className="confirm-card__actions">
          <button type="button" className="btn btn--ghost" onClick={() => close(false)}>取消</button>
          <button
            type="button"
            className={`btn ${dialog.tone === 'danger' ? 'btn--danger' : 'btn--primary'}`}
            onClick={() => close(true)}
            autoFocus
          >
            {dialog.confirmLabel || '确认'}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

export function useClickOutside(onOutside, active = true) {
  const ref = useRef(null);
  useEffect(() => {
    if (!active) return undefined;
    const handler = (e) => {
      if (ref.current && !ref.current.contains(e.target)) onOutside?.(e);
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [active, onOutside]);
  return ref;
}

export function EmptyState({ icon = 'leaf', title, description, action }) {
  return (
    <div className="empty">
      <div className="empty__icon"><Icon name={icon} size={26} strokeWidth={1.4} /></div>
      <h3>{title}</h3>
      {description && <p>{description}</p>}
      {action}
    </div>
  );
}
