import { Capacitor, registerPlugin } from '@capacitor/core';
import { Preferences } from '@capacitor/preferences';

export type Envelope<T> = {
  status: { success: boolean; code: number; message: string };
  meta: {
    schema: string | null;
    page_no: number;
    page_size: number;
    total_records: number; matched_records?: number;
    metadata: unknown;
    summary: unknown;
  };
  data: T[];
};

export type ConnectionSettings = {
  serverAddress: string;
  port: string;
  serviceName: string;
};

const SETTINGS_KEY = 'erp-connection-settings';
const AUTH_STATE_KEY = 'erp-process-auth';
export const AUTH_INVALID_EVENT = 'erp-auth-invalid';

type AuthState = { token: string; session: Record<string, unknown> };
type ProcessSessionPlugin = {
  get(): Promise<{ value: string | null }>;
  set(options: { value: string }): Promise<void>;
  clear(): Promise<void>;
};
const ProcessSession = registerPlugin<ProcessSessionPlugin>('ProcessSession');
export const EMPTY_CONNECTION_SETTINGS: ConnectionSettings = {
  serverAddress: '',
  port: '',
  serviceName: '/api/v1',
};

let connectionSettings = { ...EMPTY_CONNECTION_SETTINGS };

export async function initializeConnectionSettings() {
  let storedValue: string | null = null;
  try {
    const { value } = await Preferences.get({ key: SETTINGS_KEY });
    storedValue = value;
  } catch (error) {
    console.warn('Could not load connection settings from Capacitor Preferences; trying browser storage.', error);
  }

  if (!storedValue) {
    try {
      storedValue = localStorage.getItem(SETTINGS_KEY);
    } catch (error) {
      console.error('Could not load connection settings from browser storage.', error);
    }
  }

  if (storedValue) {
    try {
      const stored = JSON.parse(storedValue) as Partial<ConnectionSettings>;
      connectionSettings = normalizeSettings({ ...EMPTY_CONNECTION_SETTINGS, ...stored });
      return;
    } catch (error) {
      console.error('Saved connection settings are invalid; using empty settings.', error);
    }
  }
  connectionSettings = { ...EMPTY_CONNECTION_SETTINGS };
}

export function getConnectionSettings() {
  return connectionSettings;
}

export function isConnectionConfigured() {
  return Boolean(connectionSettings.serverAddress.trim());
}

function normalizeSettings(settings: ConnectionSettings): ConnectionSettings {
  const serviceName = settings.serviceName.trim().replace(/^\/+|\/+$/g, '');
  return {
    serverAddress: settings.serverAddress.trim().replace(/^https?:\/\//i, '').replace(/\/+$/, ''),
    port: settings.port.trim(),
    serviceName: `/${serviceName}`,
  };
}

export async function setConnectionSettings(settings: ConnectionSettings) {
  connectionSettings = normalizeSettings(settings);
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(connectionSettings));
  await Preferences.set({ key: SETTINGS_KEY, value: JSON.stringify(connectionSettings) });
}

function getServerOrigin(settings = connectionSettings) {
  const protocol = Capacitor.getPlatform() === 'android' || window.location.protocol !== 'https:' ? 'http' : 'https';
  return `${protocol}://${settings.serverAddress}${settings.port ? `:${settings.port}` : ''}`;
}

function getApiUrl(path: string) {
  const serviceName = connectionSettings.serviceName;
  let endpoint = path.startsWith('/') ? path : `/${path}`;
  while (serviceName !== '/' && (endpoint === serviceName || endpoint.startsWith(`${serviceName}/`))) {
    endpoint = endpoint.slice(serviceName.length) || '/';
  }
  return `${getServerOrigin()}${serviceName === '/' ? '' : serviceName}${endpoint === '/' ? '' : endpoint}`;
}

export type HealthCheckResult =
  | { kind: 'success' | 'connection' | 'service' | 'policy'; message: string; url?: string };

export async function checkServerHealth(settings: ConnectionSettings, timeoutMs = 8000): Promise<HealthCheckResult> {
  const normalized = normalizeSettings(settings);
  if (!normalized.serverAddress) {
    return { kind: 'connection', message: 'أدخل عنوان الخادم قبل فحص الاتصال' };
  }

  const healthUrl = `${getServerOrigin(normalized)}/health`;
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(healthUrl, { method: 'GET', signal: controller.signal, cache: 'no-store' });
    if (!response.ok) {
      console.error('Health endpoint returned an HTTP error:', { url: healthUrl, status: response.status });
      return { kind: 'service', url: healthUrl, message: `وصل الخادم، لكن فشل فحص الخدمة (HTTP ${response.status}) · ${healthUrl}` };
    }

    let body: unknown;
    try { body = await response.json(); }
    catch (error) {
      console.error('Health endpoint returned invalid JSON:', { url: healthUrl, status: response.status, error });
      return { kind: 'service', url: healthUrl, message: `وصل الخادم، لكن استجابة /health غير صحيحة (HTTP ${response.status}) · ${healthUrl}` };
    }

    if (!body || typeof body !== 'object' || (body as { status?: unknown }).status !== 'ok') {
      console.error('Health endpoint returned an unexpected response:', { url: healthUrl, status: response.status, body });
      return { kind: 'service', url: healthUrl, message: `وصل الخادم، لكن استجابة /health لا تؤكد جاهزية الخدمة · ${healthUrl}` };
    }
    return { kind: 'success', url: healthUrl, message: `نجح الاتصال واستجابة خدمة الويب سليمة · ${healthUrl}` };
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') {
      console.error('Health request timed out:', { url: healthUrl, error });
      return { kind: 'connection', url: healthUrl, message: `انتهت مهلة الاتصال بالخادم · ${healthUrl}` };
    }
    console.error('Health request failed:', { url: healthUrl, error });
    const detail = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
    const mixedContent = Capacitor.getPlatform() !== 'android' && window.location.protocol === 'https:';
    const kind = mixedContent ? 'policy' : 'connection';
    const guidance = mixedContent
      ? 'قد يمنع المتصفح طلب HTTP من صفحة HTTPS (Mixed Content). استخدم API عبر HTTPS أو راجع Console وCORS.'
      : 'قد يكون السبب رفض الاتصال أو الشبكة أو CORS أو سياسة WebView؛ راجع Console وCORS_ORIGIN لأصل Capacitor https://localhost.';
    return { kind, url: healthUrl, message: `${guidance} · ${healthUrl} · ${detail}` };
  } finally {
    window.clearTimeout(timeout);
  }
}

let token: string | null = null;
let authSession: Record<string, unknown> | null = null;
let sessionContext: Record<string, unknown> = {};

function applyAuthState(raw: string | null) {
  token = null;
  authSession = null;
  sessionContext = {};
  if (!raw) return;
  try {
    const parsed = JSON.parse(raw) as Partial<AuthState>;
    if (typeof parsed.token !== 'string' || !parsed.token || !parsed.session || typeof parsed.session !== 'object') return;
    token = parsed.token;
    authSession = parsed.session;
    sessionContext = parsed.session;
  } catch {
    console.warn('Discarding an invalid process-scoped authentication state.');
  }
}

export async function initializeAuthState() {
  // Remove credentials persisted by older app versions. A new Android process
  // must never revive an authentication token from disk.
  try {
    localStorage.removeItem('erp-token');
    localStorage.removeItem('erp-session');
  } catch { /* Storage may be unavailable in restricted browser contexts. */ }

  if (Capacitor.getPlatform() === 'android') {
    try {
      const stored = await ProcessSession.get();
      applyAuthState(stored.value);
    } catch (error) {
      console.error('Could not read the Android process session; requiring sign-in.', error);
      applyAuthState(null);
      try { await ProcessSession.clear(); } catch { /* Remain signed out if the plugin is unavailable. */ }
    }
    return;
  }

  try {
    applyAuthState(sessionStorage.getItem(AUTH_STATE_KEY));
  } catch (error) {
    console.error('Could not read the browser-tab session; requiring sign-in.', error);
    applyAuthState(null);
  }
}

export function getAuthSession() {
  return authSession;
}

export async function setAuthState(value: string, session: Record<string, unknown>) {
  const serialized = JSON.stringify({ token: value, session } satisfies AuthState);
  applyAuthState(serialized);
  if (Capacitor.getPlatform() === 'android') {
    await ProcessSession.set({ value: serialized });
  } else {
    sessionStorage.setItem(AUTH_STATE_KEY, serialized);
  }
}

export async function clearAuthState() {
  applyAuthState(null);
  try { sessionStorage.removeItem(AUTH_STATE_KEY); } catch { /* Native platform may not expose browser storage. */ }
  try {
    if (Capacitor.getPlatform() === 'android') await ProcessSession.clear();
  } catch (error) {
    console.error('Could not clear the Android process session.', error);
  }
}

export const ACCESS_DENIED_EVENT = 'erp-access-denied';

export async function api<T>(path: string, options: RequestInit = {}): Promise<Envelope<T> & { token?: string; session?: Record<string, unknown> }> {
  const context = sessionContext;
  const requestToken = token;
  const url = getApiUrl(path);
  let response: Response;
  try {
    response = await fetch(url, {
      ...options,
      headers: {
        'Content-Type': 'application/json',
        ...(requestToken ? { Authorization: `Bearer ${requestToken}` } : {}),
        ...(context.db_schema ? { 'X-ERP-Schema': String(context.db_schema) } : {}),
        ...(context.lang_no ? { 'X-ERP-Language': String(context.lang_no) } : {}),
        ...options.headers,
      },
    });
  } catch (error) {
    console.error('API request failed before receiving a response:', { url, error });
    const detail = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
    throw new Error(`تعذر إكمال الطلب إلى ${url}. قد يكون السبب الشبكة أو CORS أو سياسة WebView. التفاصيل: ${detail}`);
  }
  let body: Envelope<T> & { token?: string; session?: Record<string, unknown> };
  try {
    body = await response.json() as Envelope<T> & { token?: string; session?: Record<string, unknown> };
  } catch (error) {
    console.error('API response was not valid JSON:', { url, status: response.status, error });
    throw new Error(`استجابة غير صالحة من ${url} (HTTP ${response.status})`);
  }
  if (!response.ok) {
    console.error('API returned an HTTP error:', { url, status: response.status, body });
    if (response.status === 401 && requestToken && token === requestToken) {
      await clearAuthState();
      window.dispatchEvent(new CustomEvent<string>(AUTH_INVALID_EVENT, {
        detail: body.status?.message || 'انتهت صلاحية الجلسة؛ يرجى تسجيل الدخول مجدداً',
      }));
    }
    if (response.status === 403 && requestToken && token === requestToken && !path.startsWith('/auth/')) {
      window.dispatchEvent(new CustomEvent<string>(ACCESS_DENIED_EVENT, { detail: body.status?.message || '' }));
    }
    throw new Error(`${body.status?.message || `HTTP ${response.status}`} · ${url} · HTTP ${response.status}`);
  }
  return body;
}
