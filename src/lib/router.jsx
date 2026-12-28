import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';

const RouterContext = createContext(null);

export function parseLocation(location = window.location) {
  return {
    path: location.pathname || '/',
    search: location.search || '',
  };
}

/** Match `/invite/:token`-style patterns; returns params object or null. */
export function matchPath(pattern, path) {
  const names = [];
  const regex = new RegExp(`^${pattern.replace(/:[A-Za-z0-9_]+/g, (m) => { names.push(m.slice(1)); return '([^/]+)'; })}$`);
  const match = regex.exec(path || '');
  if (!match) return null;
  const params = {};
  names.forEach((name, i) => {
    try { params[name] = decodeURIComponent(match[i + 1]); } catch { params[name] = match[i + 1]; }
  });
  return params;
}

function toUrl(to) {
  try { return new URL(String(to), window.location.origin); } catch { return null; }
}

export function RouterProvider({ children }) {
  const [loc, setLoc] = useState(() => parseLocation());

  useEffect(() => {
    const onChange = () => setLoc(parseLocation());
    window.addEventListener('popstate', onChange);
    return () => window.removeEventListener('popstate', onChange);
  }, []);

  const navigate = useCallback((to, { replace = false, scroll = true } = {}) => {
    const url = toUrl(to);
    if (!url) return;
    if (url.origin !== window.location.origin) {
      window.location.assign(url.href);
      return;
    }
    const target = `${url.pathname}${url.search}`;
    const current = `${window.location.pathname}${window.location.search}`;
    if (target === current) {
      setLoc(parseLocation());
      return;
    }
    if (replace) window.history.replaceState({}, '', target);
    else window.history.pushState({}, '', target);
    setLoc(parseLocation());
    if (!url.hash && scroll) window.scrollTo({ top: 0 });
  }, []);

  const value = useMemo(() => ({ ...loc, navigate }), [loc, navigate]);
  return <RouterContext.Provider value={value}>{children}</RouterContext.Provider>;
}

export function useRouter() {
  const ctx = useContext(RouterContext);
  if (!ctx) throw new Error('useRouter must be used inside RouterProvider');
  return ctx;
}

export function Link({ to, children, className = '', onClick, ...rest }) {
  const { navigate } = useRouter();
  const external = typeof to === 'string' && /^(https?:)?\/\//.test(to);
  return (
    <a
      href={to}
      className={className}
      onClick={(e) => {
        onClick?.(e);
        if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
        if (rest.target === '_blank' || external) return;
        e.preventDefault();
        navigate(to);
      }}
      {...rest}
    >
      {children}
    </a>
  );
}
