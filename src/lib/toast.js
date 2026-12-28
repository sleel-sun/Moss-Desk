export function toast(message, tone = 'success') {
  window.dispatchEvent(new CustomEvent('moss:toast', { detail: { message, tone } }));
}

export function confirmDialog({ title, message, confirmLabel = '确认', tone = 'primary' }) {
  return new Promise((resolve) => {
    window.dispatchEvent(new CustomEvent('moss:confirm', {
      detail: { title, message, confirmLabel, tone, resolve },
    }));
  });
}
