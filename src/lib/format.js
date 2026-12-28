const DAY = 24 * 60 * 60 * 1000;

function asDate(value) {
  return value instanceof Date ? value : new Date(value);
}

function pad(n) {
  return String(n).padStart(2, '0');
}

export function relativeTime(value) {
  const date = asDate(value);
  if (Number.isNaN(date.getTime())) return '';
  const diff = Date.now() - date.getTime();
  const minutes = Math.floor(diff / 60000);
  if (minutes < 1) return '刚刚';
  if (minutes < 60) return `${minutes} 分钟前`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} 小时前`;
  const days = Math.floor(hours / 24);
  if (days === 1) return '昨天';
  if (days < 7) return `${days} 天前`;
  const now = new Date();
  const sameYear = now.getFullYear() === date.getFullYear();
  return sameYear ? `${date.getMonth() + 1}月${date.getDate()}日` : `${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日`;
}

export function formatClock(value) {
  const date = asDate(value);
  if (Number.isNaN(date.getTime())) return '';
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function formatShortDate(value) {
  const date = asDate(value);
  if (Number.isNaN(date.getTime())) return '';
  return `${date.getMonth() + 1}月${date.getDate()}日`;
}

export function formatFullDate(value) {
  const date = asDate(value);
  if (Number.isNaN(date.getTime())) return '';
  return `${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日`;
}

export function dayDivider(value) {
  const date = asDate(value);
  if (Number.isNaN(date.getTime())) return '';
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfThat = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  const diffDays = Math.round((startOfToday - startOfThat) / DAY);
  if (diffDays === 0) return '今天';
  if (diffDays === 1) return '昨天';
  const weekdays = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
  const sameYear = now.getFullYear() === date.getFullYear();
  return `${sameYear ? '' : `${date.getFullYear()}年`}${date.getMonth() + 1}月${date.getDate()}日 ${weekdays[date.getDay()]}`;
}

export function initials(name = '') {
  const text = String(name).trim();
  if (!text) return '客';
  if (/[\u3400-\u9fff]/.test(text)) {
    const chars = [...text.replace(/\s+/g, '')];
    return chars.length > 2 ? chars.slice(-2).join('') : chars.join('');
  }
  const parts = text.split(/\s+/).filter(Boolean);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

export function formatNumber(value) {
  return new Intl.NumberFormat('zh-CN').format(value ?? 0);
}

export function formatDuration(seconds) {
  const total = Math.max(0, Math.round(seconds || 0));
  if (total < 60) return `${total} 秒`;
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  if (mins < 60) return secs ? `${mins} 分 ${secs} 秒` : `${mins} 分钟`;
  const hours = Math.floor(mins / 60);
  return `${hours} 小时 ${mins % 60} 分`;
}

export function formatPercent(ratio, digits = 0) {
  return `${(Number(ratio || 0) * 100).toFixed(digits)}%`;
}

export function formatCurrency(value) {
  return `¥${formatNumber(value)}`;
}

export function weekRangeLabel(days) {
  const end = new Date();
  const start = new Date(Date.now() - (days - 1) * DAY);
  return `${start.getMonth() + 1}月${start.getDate()}日 – ${end.getMonth() + 1}月${end.getDate()}日`;
}

export function timeGreeting() {
  const hour = new Date().getHours();
  if (hour < 6) return '夜深了';
  if (hour < 11) return '早上好';
  if (hour < 14) return '中午好';
  if (hour < 18) return '下午好';
  return '晚上好';
}
