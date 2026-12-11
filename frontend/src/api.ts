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
const DEFAULT_SETTINGS: ConnectionSettings = (() => {
  try {
    const url = new URL(import.meta.env.VITE_API_URL || 'http://localhost:4000/api/v1');
    return {
      protocol: url.protocol === 'https:' ? 'https' : 'http',
      serverAddress: url.hostname,
      port: url.port,
      serviceName: url.pathname.replace(/\/+$/, ''),
    };
  } catch { return { protocol: 'http', serverAddress: 'localhost', port: '4000', serviceName: '/api/v1' }; }
})();

function readSettings(): ConnectionSettings {
  try {
    const stored = JSON.parse(localStorage.getItem(SETTINGS_KEY) || 'null') as Partial<ConnectionSettings> | null;
    return stored ? { ...DEFAULT_SETTINGS, ...stored } : DEFAULT_SETTINGS;
  } catch { return DEFAULT_SETTINGS; }
}

let connectionSettings = readSettings();

export function getConnectionSettings() {
  return connectionSettings;
}

export function setConnectionSettings(settings: ConnectionSettings) {
  connectionSettings = {
    ...settings,
    serverAddress: settings.serverAddress.trim().replace(/^https?:\/\//i, '').replace(/\/+$/, ''),
    port: settings.port.trim(),
    serviceName: settings.serviceName.trim().replace(/^\/*/, '/').replace(/\/+$/, ''),
  };
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(connectionSettings));
}

function getApiUrl() {
  const { protocol, serverAddress, port, serviceName } = connectionSettings;
  return `${protocol}://${serverAddress}${port ? `:${port}` : ''}${serviceName}`;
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
