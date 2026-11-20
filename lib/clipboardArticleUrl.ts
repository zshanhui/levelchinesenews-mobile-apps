/**
 * Pull a parseable article URL out of clipboard text.
 * Host and path rules follow the scrapers for the four sites listed on the Parse screen.
 */

const URL_IN_TEXT = /https?:\/\/[^\s<>"']+/gi;

function hostIs(host: string, root: string): boolean {
  return host === root || host.endsWith(`.${root}`);
}

export function isSupportedArticleUrl(raw: string): boolean {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }
  if (url.username || url.password) return false;
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return false;
  const host = url.hostname.toLowerCase();
  const path = url.pathname;

  if (hostIs(host, 'zaobao.com') || hostIs(host, 'zaobao.com.sg')) {
    return /\/story\d{8}-\d+/i.test(path);
  }
  if (hostIs(host, 'thepaper.cn')) {
    return /\/newsDetail_forward_\d+(?:\.html)?\/?$/i.test(path);
  }
  if (hostIs(host, 'huanqiu.com')) {
    return path.toLowerCase().includes('/article/');
  }
  if (hostIs(host, 'worldjournal.com')) {
    return /^\/wj\/(?:amp\/)?story\/\d+\/\d+\/?$/i.test(path);
  }
  return false;
}

const LEADING_HOST_LABELS = new Set(['www', 'm', 'mobile', 'wap']);

/** Short button label: `zaobao.com/..../story20260215-8503556`. */
export function clipboardArticleUrlLabel(raw: string): string {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return raw;
  }
  const parts = url.hostname.toLowerCase().split('.').filter(Boolean);
  while (parts.length > 2 && LEADING_HOST_LABELS.has(parts[0])) {
    parts.shift();
  }
  const host = parts.join('.') || url.hostname;
  const segments = url.pathname.split('/').filter(Boolean);
  const last = segments.length
    ? decodeURIComponent(segments[segments.length - 1])
    : '';
  if (!last) return host;
  if (segments.length === 1) return `${host}/${last}`;
  return `${host}/..../${last}`;
}

/** First supported article URL in `text`, or null. */
export function extractSupportedArticleUrl(text: string | null | undefined): string | null {
  if (!text) return null;
  const matches = text.match(URL_IN_TEXT);
  if (!matches) return null;
  for (const raw of matches) {
    const cleaned = raw.replace(/[),.;]+$/, '');
    if (isSupportedArticleUrl(cleaned)) return cleaned;
  }
  return null;
}
