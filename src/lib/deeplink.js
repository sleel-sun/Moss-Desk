// Tiny cross-page handoff for "open this conversation/article" deep links.
// The event alone is not enough because the target page may not be mounted yet
// when navigation starts, so we also park the id in sessionStorage.
const PREFIX = 'moss:pending:';

export function setPending(kind, id) {
  try {
    sessionStorage.setItem(`${PREFIX}${kind}`, String(id));
  } catch { /* private mode – the in-page event still works */ }
}

export function peekPending(kind) {
  try {
    return sessionStorage.getItem(`${PREFIX}${kind}`);
  } catch {
    return null;
  }
}

export function clearPending(kind) {
  try {
    sessionStorage.removeItem(`${PREFIX}${kind}`);
  } catch { /* noop */ }
}
