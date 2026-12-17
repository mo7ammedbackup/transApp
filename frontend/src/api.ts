import { Preferences } from '@capacitor/preferences';

export type Envelope<T> = {
  status: { success: boolean; code: number; message: string };
  meta: {
    schema: string | null;
    page_no: number;
    page_size: number;
    total_records: number;
    metadata: unknown;
    summary: unknown;
  };
  data: T[];
};

export type ConnectionSettings = {
  protocol: 'http' | 'https';
  serverAddress: string;
  port: string;
  serviceName: string;
};

const SETTINGS_KEY = 'erp-connection-settings';
export const EMPTY_CONNECTION_SETTINGS: ConnectionSettings = {
  protocol: 'https',
  serverAddress: '',
  port: '',
  serviceName: '/api/v1',
};

let connectionSettings = { ...EMPTY_CONNECTION_SETTINGS };

export async function initializeConnectionSettings() {
  try {
    const { value } = await Preferences.get({ key: SETTINGS_KEY });
    if (value) {
      const stored = JSON.parse(value) as Partial<ConnectionSettings>;
      connectionSettings = normalizeSettings({ ...EMPTY_CONNECTION_SETTINGS, ...stored });
      return;
    }
  } catch {
    // Fall back to legacy browser storage for existing installations.
  }

  try {
    const legacy = JSON.parse(localStorage.getItem(SETTINGS_KEY) || 'null') as Partial<ConnectionSettings> | null;
    if (legacy) {
      connectionSettings = normalizeSettings({ ...EMPTY_CONNECTION_SETTINGS, ...legacy });
      await setConnectionSettings(connectionSettings);
    }
  } catch {
    connectionSettings = { ...EMPTY_CONNECTION_SETTINGS };
  }
}

export function getConnectionSettings() {
  return connectionSettings;
}

export function isConnectionConfigured() {
  return Boolean(connectionSettings.serverAddress.trim());
}

function normalizeSettings(settings: ConnectionSettings): ConnectionSettings {
  return {
    ...settings,
    serverAddress: settings.serverAddress.trim().replace(/^https?:\/\//i, '').replace(/\/+$/, ''),
    port: settings.port.trim(),
    serviceName: settings.serviceName.trim().replace(/^\/*/, '/').replace(/\/+$/, ''),
  };
}

export async function setConnectionSettings(settings: ConnectionSettings) {
  connectionSettings = normalizeSettings(settings);
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(connectionSettings));
  await Preferences.set({ key: SETTINGS_KEY, value: JSON.stringify(connectionSettings) });
}

function getApiUrl() {
  const { protocol, serverAddress, port, serviceName } = connectionSettings;
  return `${protocol}://${serverAddress}${port ? `:${port}` : ''}${serviceName}`;
}

export type HealthCheckResult =
  | { kind: 'success'; message: string }
  | { kind: 'connection'; message: string }
  | { kind: 'service'; message: string };

export async function checkServerHealth(settings: ConnectionSettings, timeoutMs = 8000): Promise<HealthCheckResult> {
  const normalized = normalizeSettings(settings);
  if (!normalized.serverAddress) {
    return { kind: 'connection', message: 'أدخل عنوان الخادم قبل فحص الاتصال' };
  }

  const healthUrl = `${normalized.protocol}://${normalized.serverAddress}${normalized.port ? `:${normalized.port}` : ''}/health`;
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(healthUrl, { method: 'GET', signal: controller.signal, cache: 'no-store' });
    if (!response.ok) {
      return { kind: 'service', message: `وصل الخادم، لكن فشل فحص الخدمة (HTTP ${response.status})` };
    }

    let body: unknown;
    try { body = await response.json(); }
    catch { return { kind: 'service', message: 'وصل الخادم، لكن استجابة /health غير صحيحة' }; }

    if (!body || typeof body !== 'object' || (body as { status?: unknown }).status !== 'ok') {
      return { kind: 'service', message: 'وصل الخادم، لكن استجابة /health لا تؤكد جاهزية الخدمة' };
    }
    return { kind: 'success', message: 'نجح الاتصال واستجابة خدمة الويب سليمة' };
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') {
      return { kind: 'connection', message: 'تعذر الوصول إلى الخادم أو انتهت مهلة الاتصال' };
    }
    return { kind: 'connection', message: 'تعذر الوصول إلى الخادم أو رفض الاتصال' };
  } finally {
    window.clearTimeout(timeout);
  }
}

let token: string | null = localStorage.getItem('erp-token');

export function setToken(value: string | null) {
  token = value;
  if (value) localStorage.setItem('erp-token', value);
  else localStorage.removeItem('erp-token');
}

export async function api<T>(path: string, options: RequestInit = {}): Promise<Envelope<T> & { token?: string; session?: Record<string, unknown> }> {
  let context: Record<string, unknown> = {};
  try { context = JSON.parse(localStorage.getItem('erp-session') || '{}') as Record<string, unknown>; } catch { context = {}; }
  const response = await fetch(`${getApiUrl()}${path.startsWith('/') ? path : `/${path}`}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(context.db_schema ? { 'X-ERP-Schema': String(context.db_schema) } : {}),
      ...(context.lang_no ? { 'X-ERP-Language': String(context.lang_no) } : {}),
      ...options.headers,
    },
  });
  const body = await response.json();
  if (!response.ok) throw new Error(body.status?.message || `HTTP ${response.status}`);
  return body;
}
