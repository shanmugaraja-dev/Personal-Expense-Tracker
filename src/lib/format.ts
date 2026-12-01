export function formatINR(amount: number): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: safe % 1 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(safe);
}

export function roundMoney(val: number): number {
  return Math.round((val + Number.EPSILON) * 100) / 100;
}

export function todayISO(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function currentMonthISO(): string {
  return todayISO().slice(0, 7);
}

export function formatMonthLabel(ym: string): string {
  if (!ym || ym === 'all') return 'All Months';
  const parts = ym.split('-');
  if (parts.length !== 2) return ym;
  const year = Number(parts[0]);
  const monthIdx = Number(parts[1]) - 1;
  const date = new Date(year, monthIdx, 1);
  if (Number.isNaN(date.getTime())) return ym;
  return date.toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });
}

export function formatDateShort(isoDate: string): string {
  if (!isoDate) return '';
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(y, (m || 1) - 1, d || 1);
  if (Number.isNaN(dt.getTime())) return isoDate;
  return dt.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
}

const AUTH_TOKEN_KEY = 'money_manager_auth_token';

let inMemoryAuthToken: string | null = (() => {
  try {
    return typeof window !== 'undefined' ? localStorage.getItem(AUTH_TOKEN_KEY) : null;
  } catch {
    return null;
  }
})();
let onUnauthorizedCallback: (() => void) | null = null;

export function setAuthToken(token: string | null): void {
  inMemoryAuthToken = token;
  try {
    if (typeof window !== 'undefined') {
      if (token) {
        localStorage.setItem(AUTH_TOKEN_KEY, token);
      } else {
        localStorage.removeItem(AUTH_TOKEN_KEY);
      }
    }
  } catch {
    // Ignore storage issues
  }
}

export function getAuthToken(): string | null {
  if (inMemoryAuthToken) return inMemoryAuthToken;
  try {
    if (typeof window !== 'undefined') {
      inMemoryAuthToken = localStorage.getItem(AUTH_TOKEN_KEY);
    }
  } catch {
    // Ignore
  }
  return inMemoryAuthToken;
}

export function setUnauthorizedHandler(handler: (() => void) | null): void {
  onUnauthorizedCallback = handler;
}

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

export function isNetworkError(err: unknown): boolean {
  if (typeof navigator !== 'undefined' && !navigator.onLine) return true;
  if (err instanceof TypeError) return true;
  const msg = err instanceof Error ? err.message.toLowerCase() : String(err || '').toLowerCase();
  return (
    msg.includes('failed to fetch') ||
    msg.includes('networkerror') ||
    msg.includes('network request failed') ||
    msg.includes('load failed')
  );
}

export async function apiFetch<T>(url: string, options?: RequestInit): Promise<T> {
  const token = getAuthToken();
  const authHeader: Record<string, string> = token
    ? { Authorization: `Bearer ${token}` }
    : {};

  const res = await fetch(url, {
    ...options,
    headers: {
      ...(options?.body instanceof ArrayBuffer || options?.body instanceof Uint8Array
        ? {}
        : { 'Content-Type': 'application/json' }),
      ...authHeader,
      ...(options?.headers || {}),
    },
  });

  const text = await res.text();
  let parsed: unknown = {};
  if (text) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = { error: text };
    }
  }

  if (
    res.status === 401 &&
    !url.startsWith('/api/auth/login') &&
    !url.startsWith('/api/auth/change-password') &&
    onUnauthorizedCallback
  ) {
    onUnauthorizedCallback();
  }

  if (!res.ok) {
    const errorObj =
      typeof parsed === 'object' && parsed !== null ? (parsed as Record<string, unknown>) : null;
    const errMsg =
      errorObj?.message
        ? String(errorObj.message)
        : errorObj?.error
        ? String(errorObj.error)
        : `Request failed with status ${res.status}`;
    throw new ApiError(errMsg, res.status);
  }

  return parsed as T;
}

export async function downloadAuthorizedFile(
  url: string,
  fallbackFilename: string
): Promise<void> {
  const token = getAuthToken();
  const headers: Record<string, string> = token
    ? { Authorization: `Bearer ${token}` }
    : {};

  const res = await fetch(url, { headers });
  if (res.status === 401 && onUnauthorizedCallback) {
    onUnauthorizedCallback();
  }
  if (!res.ok) {
    const errData = await res.json().catch(() => ({}));
    throw new Error(errData.error || `Download failed with status ${res.status}`);
  }

  const disposition = res.headers.get('Content-Disposition') || '';
  const match = disposition.match(/filename="?([^";]+)"?/i);
  const filename = match?.[1] || fallbackFilename;

  const blob = await res.blob();
  const fileType = blob.type || (filename.endsWith('.csv') ? 'text/csv;charset=utf-8;' : 'application/octet-stream');

  // Mobile Web Share API support (iOS Safari & Android Chrome)
  if (typeof navigator !== 'undefined' && 'canShare' in navigator && navigator.share) {
    try {
      const file = new File([blob], filename, { type: fileType });
      if (navigator.canShare({ files: [file] })) {
        await navigator.share({
          files: [file],
          title: filename,
        });
        return;
      }
    } catch (shareErr: any) {
      if (shareErr.name === 'AbortError') return;
      // Fallback to standard download if user dismissed or sharing failed
    }
  }

  const objectUrl = URL.createObjectURL(new Blob([blob], { type: fileType }));
  try {
    const link = document.createElement('a');
    link.href = objectUrl;
    link.download = filename;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  } finally {
    // Keep URL alive for 30s so mobile browsers can finish streaming to disk
    setTimeout(() => {
      URL.revokeObjectURL(objectUrl);
    }, 30000);
  }
}
