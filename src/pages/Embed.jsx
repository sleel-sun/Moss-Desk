import { useEffect } from 'react';
import { useRouter } from '../lib/router.jsx';
import ChatWidget from '../components/ChatWidget.jsx';
import '../styles/embed.css';

const EMBED_PATH_RE = /^\/embed\/([^/]+)\/?$/;

/** 从 `/embed/:key` 里兜底解析 site key（Root 也会通过 props 传入）。 */
function readKeyFromPath(path) {
  const match = EMBED_PATH_RE.exec(path || '');
  if (!match) return '';
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return match[1];
  }
}

/**
 * 嵌入页：被 `/embed.js` 的 iframe 或任意站点的 `<iframe src="/embed/<key>">` 加载。
 * 无管理端壳、无侧边栏；面板由 ChatWidget 的 embedded 模式接管（父窗口 postMessage 控制开关）。
 */
export default function EmbedPage({ siteKey }) {
  const { path } = useRouter();
  const rawKey = siteKey || readKeyFromPath(path);
  const slug = String(rawKey || '').trim() || 'wildway';

  useEffect(() => {
    document.body.classList.add('is-embed');
    return () => document.body.classList.remove('is-embed');
  }, []);

  return (
    <div className="embed-page">
      <ChatWidget tenantSlug={slug} variant="inline" embedded tokenPrefix="embed" />
    </div>
  );
}
