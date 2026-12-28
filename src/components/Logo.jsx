import { Link } from '../lib/router.jsx';

export function LogoMark({ size = 34, tone = 'coral' }) {
  return (
    <span
      className={`logo-mark logo-mark--${tone}`}
      style={{ width: size, height: size, fontSize: Math.round(size * 0.62) }}
      aria-hidden="true"
    >
      m
    </span>
  );
}

export default function Logo({ light = false, size = 34, to = '/', showTag = true, className = '' }) {
  return (
    <Link to={to} className={`logo ${light ? 'logo--light' : ''} ${className}`} aria-label="Moss Desk 首页">
      <LogoMark size={size} />
      <span className="logo__text">
        <span className="logo__word">moss<span className="logo__dot">.</span></span>
        {showTag && <span className="logo__tag">desk</span>}
      </span>
    </Link>
  );
}
