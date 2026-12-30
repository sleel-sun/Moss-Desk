// Chat-order post-payment return targets.
//
// A chat order is created inside the merchant's own site (where the chat widget lives), so
// after paying the customer must be sent back to that merchant site — never to Moss Desk's
// built-in /site/:key demo mall. The website's 「允许域名」 (domain allowlist) is the best
// public host we know for the merchant, so we turn it into a browsable origin here.

function domainPatterns(domainField) {
  const text = Array.isArray(domainField) ? domainField.join(',') : String(domainField || '');
  return text
    .split(/[\s,;]+/)
    .map((item) => item.trim().toLowerCase()
      .replace(/^[a-z][a-z0-9+.-]*:\/\//, '')
      .replace(/\/.*$/, '')
      .replace(/^\.+|\.+$/g, ''))
    .filter(Boolean);
}

function isHostLike(host) {
  if (!host || host.length > 200) return false;
  if (!/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*(:\d{1,5})?$/.test(host)) return false;
  const name = host.replace(/:\d{1,5}$/, '');
  return name === 'localhost' || name.includes('.');
}

function originForHost(host) {
  const local = /^(localhost|127\.\d+\.\d+\.\d+|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+)(:\d+)?$/i.test(host);
  return `${local ? 'http' : 'https'}://${host}`;
}

/**
 * Turn a website's allowed-domain field ("a.com, *.b.com") into a browsable http(s) origin.
 * Exact hosts win over wildcard bases; anything malformed or empty yields ''.
 */
export function websiteReturnOrigin(domainField) {
  const patterns = domainPatterns(domainField);
  const exact = patterns.filter((p) => !p.startsWith('*.') && isHostLike(p));
  const wildcard = patterns
    .filter((p) => p.startsWith('*.') && isHostLike(p.slice(2)))
    .map((p) => p.slice(2));
  const host = exact[0] || wildcard[0] || '';
  return host ? originForHost(host) : '';
}

/**
 * Where the customer should go after a chat order is paid: the merchant's own site origin,
 * or '' when the website has no public host configured (the checkout then offers to close
 * the payment tab and return to the chat window that is still open).
 */
export function chatOrderReturnUrl({ domainField } = {}) {
  return websiteReturnOrigin(domainField);
}
