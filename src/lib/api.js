export async function api(path, { method = 'GET', body, signal, headers = {} } = {}) {
  const options = { method, signal, credentials: 'same-origin', headers: { ...headers } };
  if (body !== undefined) {
    if (typeof FormData !== 'undefined' && body instanceof FormData) {
      options.body = body; // browser sets multipart boundary
    } else if (body instanceof Blob || body instanceof URLSearchParams) {
      options.body = body;
    } else {
      options.headers['Content-Type'] = 'application/json';
      options.body = JSON.stringify(body);
    }
  }
  let res;
  try {
    res = await fetch(path, options);
  } catch (error) {
    if (error.name === 'AbortError') throw error;
    throw new Error('无法连接到服务器，请确认服务正在运行');
  }
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { /* non-json response */ }
  if (!res.ok) {
    const err = new Error(data?.error || `请求失败（${res.status}）`);
    err.status = res.status;
    err.code = data?.code || null;
    err.data = data;
    throw err;
  }
  return data;
}

export function subscribeEvents(handlers, { onStatus } = {}) {
  const es = new EventSource('/api/events');
  es.onopen = () => onStatus?.('online');
  es.onerror = () => onStatus?.('reconnecting');
  const bound = {};
  for (const [event, handler] of Object.entries(handlers)) {
    bound[event] = (e) => {
      let payload = null;
      try { payload = e.data ? JSON.parse(e.data) : {}; } catch { payload = {}; }
      handler(payload);
    };
    es.addEventListener(event, bound[event]);
  }
  return () => {
    for (const [event, handler] of Object.entries(bound)) es.removeEventListener(event, handler);
    es.close();
  };
}
