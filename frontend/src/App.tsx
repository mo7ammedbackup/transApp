import { useEffect, useState, type FormEvent } from 'react';
import { ACCESS_DENIED_EVENT, api, AUTH_INVALID_EVENT, checkServerHealth, getConnectionSettings, isConnectionConfigured, setConnectionSettings, setAuthState, clearAuthState, getAuthSession, type ConnectionSettings, type HealthCheckResult } from './api';
import { ArrowLeft, ArrowRight, Bell, Boxes, ChevronDown, CircleHelp, ClipboardList, FileText, Globe2, LogOut, MoreHorizontal, PackageSearch, Plus, RefreshCw, Search, Settings2, ShieldCheck, Sparkles, X, LayoutGrid } from 'lucide-react';
import PurchasingDocumentForm, { type CreatedDocument } from './PurchasingDocumentForm';
import PurchasingSettings from './PurchasingSettings';
import { loadPurchasingPreferences, savePurchasingPreferences, type PurchasingPreferences } from './purchasing-preferences';

type Session = { db_schema: string; comp_no: string | number; brn_no: string; year: number; activity_no: string; lang_no: number; usr_no: string };
type PurchaseDocument = { SER: number; NO: number; TYPE: number; DATE: string; V_CODE: string; V_NAME: string; DESC: string; CUR_CODE: string; APPROVED: boolean; TOTAL: number; CC_CODE: string; PJ_NO: string; PUR_TYPE: number; kind: 'request' | 'order' };
type PurchaseLine = { RCRD_NO: number; I_CODE: string; ITM_UNT: string; I_QTY: number; I_PRICE: number; DIS_AMT: number; VAT_AMT: number; W_CODE: number; CC_CODE: string; PJ_NO: string; AMT: number };
type PurchaseAccess = { request: { view: boolean; add: boolean }; order: { view: boolean; add: boolean } };
type PurchaseSummary = {
  total_records: number;
  pending_count: number;
  supplier_count: number;
  total_local: number;
  local_currency: string;
};
const emptySummary: PurchaseSummary = { total_records: 0, pending_count: 0, supplier_count: 0, total_local: 0, local_currency: '' };
const REMEMBERED_LOGIN_KEY = 'erp-login-context';

type RememberedLogin = { username: string; branch: string; year: string; activity: string };

function readRememberedLogin(): RememberedLogin {
  try {
    const saved = JSON.parse(localStorage.getItem(REMEMBERED_LOGIN_KEY) || 'null') as Partial<RememberedLogin> | null;
    return {
      username: typeof saved?.username === 'string' ? saved.username : '',
      branch: typeof saved?.branch === 'string' ? saved.branch : '',
      year: typeof saved?.year === 'string' ? saved.year : '',
      activity: typeof saved?.activity === 'string' ? saved.activity : '',
    };
  } catch {
    return { username: '', branch: '', year: '', activity: '' };
  }
}

function ConnectionSettingsPanel({ isArabic, compact = false }: { isArabic: boolean; compact?: boolean }) {
  const [settings, setSettings] = useState<ConnectionSettings>(getConnectionSettings);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const [health, setHealth] = useState<HealthCheckResult | null>(null);
  const t = (ar: string, en: string) => isArabic ? ar : en;

  function validate(): boolean {
    const address = settings.serverAddress.trim().replace(/^https?:\/\//i, '').replace(/\/+$/, '');
    const port = Number(settings.port);
    const serviceName = settings.serviceName.trim();
    let validAddress = false;
    try {
      const parsed = new URL(`http://${address}`);
      validAddress = Boolean(parsed.hostname) && parsed.pathname === '/' && !parsed.port && !parsed.username && !parsed.password && !parsed.search && !parsed.hash;
    } catch { /* Invalid host input is reported by the form below. */ }
    if (!validAddress || !Number.isInteger(port) || port < 1 || port > 65535 || !/^\/[^\s?#]*$/.test(serviceName)) {
      setSaved(false);
      setError(t('تحقق من عنوان الخادم والمنفذ ومسار API الذي يبدأ بـ /', 'Check the server address, port and API path starting with /'));
      return false;
    }
    setError('');
    setSettings(current => normalizePanelSettings(current));
    return true;
  }

  function normalizePanelSettings(current: ConnectionSettings): ConnectionSettings {
    return {
      serverAddress: current.serverAddress.trim().replace(/^https?:\/\//i, '').replace(/\/+$/, ''),
      port: current.port.trim(),
      serviceName: current.serviceName.trim().replace(/^\/*/, '/').replace(/\/+$/, ''),
    };
  }

  async function save() {
    if (!validate()) return;
    const normalized = normalizePanelSettings(settings);
    try {
      await setConnectionSettings(normalized);
      setSettings(normalized);
      setSaved(true);
      setError('');
    } catch (saveError) {
      console.error('Could not save connection settings:', saveError);
      setSaved(false);
      setError(saveError instanceof Error ? saveError.message : t('تعذر حفظ إعدادات الاتصال على هذا الجهاز.', 'Could not save connection settings on this device.'));
    }
  }

  async function check() {
    if (!validate()) return;
    setChecking(true);
    setHealth(null);
    setError('');
    try {
      const normalized = normalizePanelSettings(settings);
      await setConnectionSettings(normalized);
      setSettings(normalized);
      setSaved(true);
      setHealth(await checkServerHealth(normalized));
    } catch (checkError) {
      console.error('Could not save settings before health check:', checkError);
      setSaved(false);
      setError(checkError instanceof Error ? checkError.message : t('تعذر حفظ إعدادات الاتصال قبل الفحص.', 'Could not save connection settings before checking.'));
    } finally {
      setChecking(false);
    }
  }

  return (
    <section className={`connection-settings ${compact ? 'connection-settings-compact' : ''}`} aria-label={t('إعدادات الاتصال', 'Connection settings')}>
      <div className="connection-settings-heading"><strong>{t('إعدادات الاتصال', 'Connection settings')}</strong><span>{t('HTTP في Android · تُحفظ على هذا الجهاز', 'HTTP on Android · saved on this device')}</span></div>
      <div className="form-two">
        <label>{t('عنوان الخادم أو IP', 'Server address or IP')}<input required value={settings.serverAddress} onChange={event => setSettings(current => ({ ...current, serverAddress: event.target.value }))} placeholder="erp.example.com" autoComplete="url" /></label>
        <label>{t('المنفذ', 'Port')}<input type="number" min="1" max="65535" required value={settings.port} onChange={event => setSettings(current => ({ ...current, port: event.target.value }))} /></label>
      </div>
      <label>{t('مسار API الأساسي', 'API base path')}<input required value={settings.serviceName} onChange={event => setSettings(current => ({ ...current, serviceName: event.target.value }))} placeholder="/api/v1" /></label>
      <div className="connection-actions">
        <button type="button" className="secondary-button" onClick={() => void save()}>{t('حفظ إعدادات الاتصال', 'Save connection settings')}</button>
        <button type="button" className="primary-button" onClick={() => void check()} disabled={checking}>{checking ? t('جارٍ الفحص...', 'Checking...') : t('فحص الاتصال', 'Check connection')}</button>
      </div>
      {error && <span className="login-error" role="alert">{error}</span>}
      {saved && !health && <span className="settings-saved" role="status">{t('تم حفظ الإعدادات', 'Settings saved')}</span>}
      {health && <span className={`health-result health-${health.kind}`} role="status">{health.message}</span>}
    </section>
  );
}

function normalizeDocuments(rows: Record<string, unknown>[], kind: 'request' | 'order'): PurchaseDocument[] {
  return rows.map(row => kind === 'request' ? ({
    SER: Number(row.PR_SER), NO: Number(row.PR_NO), TYPE: Number(row.PR_TYPE), DATE: String(row.PR_DATE || ''),
    V_CODE: String(row.V_CODE || ''), V_NAME: String(row.V_NAME || ''), DESC: String(row.PR_DESC || ''),
    CUR_CODE: String(row.A_CY || ''), APPROVED: Number(row.APPROVED) === 1 || row.APPROVED === 'Y',
    TOTAL: Number(row.PR_TOTAL || 0), CC_CODE: String(row.CC_CODE || ''), PJ_NO: String(row.PJ_NO || ''), PUR_TYPE: Number(row.PUR_TYPE || 0), kind,
  }) : ({
    SER: Number(row.PO_SER), NO: Number(row.PO_NO), TYPE: Number(row.PO_TYPE), DATE: String(row.PO_DATE || ''),
    V_CODE: String(row.V_CODE || ''), V_NAME: String(row.V_NAME || ''), DESC: String(row.PO_DESC || ''),
    CUR_CODE: String(row.CUR_CODE || ''), APPROVED: Boolean(row.APRV_DATE),
    TOTAL: Number(row.PO_TOTAL || 0), CC_CODE: String(row.CC_CODE || ''), PJ_NO: String(row.PJ_NO || ''), PUR_TYPE: Number(row.PUR_TYPE || 0), kind,
  }));
}

export default function App() {
  const [session, setSession] = useState<Session | null>(() => getAuthSession() as Session | null);
  const [language, setLanguage] = useState<1 | 2>(session?.lang_no === 2 ? 2 : 1);
  const [documents, setDocuments] = useState<PurchaseDocument[]>([]);
  const [summary, setSummary] = useState<PurchaseSummary>(emptySummary);
  const [purchaseAccess, setPurchaseAccess] = useState<PurchaseAccess | null>(null);
  const [documentMode, setDocumentMode] = useState<'request' | 'order'>('order');
  const [preferences, setPreferences] = useState<PurchasingPreferences>(loadPurchasingPreferences);
  const [activeScreen, setActiveScreen] = useState<'dashboard' | 'purchasing' | 'settings'>(() => isConnectionConfigured() ? 'dashboard' : 'settings');
  const [selected, setSelected] = useState<PurchaseDocument | null>(null);
  const [lines, setLines] = useState<PurchaseLine[]>([]);
  const [query, setQuery] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [createMenuOpen, setCreateMenuOpen] = useState(false);
  const isArabic = language === 1;
  const t = (ar: string, en: string) => isArabic ? ar : en;

  function clearSessionView(message = '') {
    setSession(null);
    setCreateOpen(false);
    setCreateMenuOpen(false);
    setDocuments([]);
    setSummary(emptySummary);
    setPurchaseAccess(null);
    setSelected(null);
    setLines([]);
    setNotice(message);
  }

  useEffect(() => {
    document.documentElement.lang = isArabic ? 'ar' : 'en';
    document.documentElement.dir = isArabic ? 'rtl' : 'ltr';
  }, [isArabic]);

  useEffect(() => {
    const handleInvalidSession = (event: Event) => {
      clearSessionView((event as CustomEvent<string>).detail);
    };
    window.addEventListener(AUTH_INVALID_EVENT, handleInvalidSession);
    return () => window.removeEventListener(AUTH_INVALID_EVENT, handleInvalidSession);
  }, []);

  // A 403 means privileges changed after they were loaded: reload them in place.
  useEffect(() => {
    if (!session) return;
    let active = true;
    const handleAccessDenied = async (event: Event) => {
      const message = (event as CustomEvent<string>).detail;
      try {
        const access = (await api<PurchaseAccess>('/purchasing/access')).data[0];
        if (!active || !access) return;
        setPurchaseAccess(access);
        setCreateMenuOpen(false);
        if (!access[documentMode].view) {
          setDocuments([]);
          setSummary(emptySummary);
          setSelected(null);
          setLines([]);
        }
        setNotice(message);
      } catch (error) {
        console.error('Could not reload purchasing access after HTTP 403.', error);
      }
    };
    window.addEventListener(ACCESS_DENIED_EVENT, handleAccessDenied);
    return () => {
      active = false;
      window.removeEventListener(ACCESS_DENIED_EVENT, handleAccessDenied);
    };
  }, [session, documentMode]);

  useEffect(() => {
    if (!session) return;
    let active = true;
    setPurchaseAccess(null);
    async function loadDocuments() {
      try {
        const accessResult = await api<PurchaseAccess>('/purchasing/access');
        if (!active) return;
        const access = accessResult.data[0];
        if (!access) throw new Error(t('لم تُرجع Oracle صلاحيات المشتريات', 'Oracle returned no purchasing access'));
        setPurchaseAccess(access);
        let targetMode = documentMode;
        if (!access[targetMode].view) {
          const fallbackMode = access.request.view ? 'request'
            : access.order.view ? 'order'
              : access.request.add ? 'request'
                : access.order.add ? 'order' : null;
          if (!fallbackMode) {
            setDocuments([]);
            setSummary(emptySummary);
            return;
          }
          targetMode = fallbackMode;
          setDocumentMode(targetMode);
          setSelected(null);
          setLines([]);
          if (!access[targetMode].view) {
            setDocuments([]);
            setSummary(emptySummary);
            return;
          }
        }
        const endpoint = targetMode === 'request' ? 'requests' : 'orders';
        const result = await api<Record<string, unknown>>(`/purchasing/${endpoint}?page_no=1&page_size=100`);
        if (!active) return;
        setDocuments(normalizeDocuments(result.data, targetMode));
        setSummary({
          total_records: result.meta.total_records,
          pending_count: Number((result.meta.summary as Partial<PurchaseSummary> | null)?.pending_count || 0),
          supplier_count: Number((result.meta.summary as Partial<PurchaseSummary> | null)?.supplier_count || 0),
          total_local: Number((result.meta.summary as Partial<PurchaseSummary> | null)?.total_local || 0),
          local_currency: String((result.meta.summary as Partial<PurchaseSummary> | null)?.local_currency || ''),
        });
      } catch (error) {
        if (!active) return;
        setDocuments([]);
        setSummary(emptySummary);
        setNotice(error instanceof Error ? error.message : t('تعذر تحميل مستندات المشتريات من Oracle', 'Could not load purchasing documents from Oracle'));
      }
    }
    void loadDocuments();
    return () => { active = false; };
  }, [session, documentMode]);

  async function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    const form = new FormData(event.currentTarget);
    try {
      const result = await api<Session>('/auth/login', { method: 'POST', body: JSON.stringify({
        username: form.get('username'), password: form.get('password'), branch_no: form.get('branch'),
        fiscal_year: Number(form.get('year')), activity_no: form.get('activity'), lang_no: Number(form.get('language')),
      }) });
      if (!result.token || !result.session) throw new Error('لم يتم إنشاء الجلسة');
      await setAuthState(result.token, result.session);
      setSession(result.session as Session);
      setActiveScreen('dashboard');
      setLanguage(Number(form.get('language')) as 1 | 2);

      localStorage.setItem(REMEMBERED_LOGIN_KEY, JSON.stringify({
        username: String(form.get('username') || '').trim(),
        branch: String(form.get('branch') || '').trim(),
        year: String(form.get('year') || '').trim(),
        activity: String(form.get('activity') || '').trim(),
      }));
      setNotice('');
    } catch (error) { setNotice(error instanceof Error ? error.message : 'تعذر تسجيل الدخول'); }
    finally { setBusy(false); }
  }

  async function signOut() {
    try {
      await api('/auth/logout', { method: 'POST' });
    } catch (error) {
      console.warn('Server logout could not be confirmed; clearing local authentication anyway.', error);
    }
    await clearAuthState();
    clearSessionView();

  }

  async function changeLanguage() {
    const next = isArabic ? 2 : 1;
    setLanguage(next);
    try {
      const result = await api<Session>('/auth/language', { method: 'POST', body: JSON.stringify({ lang_no: next }) });
      if (result.token && result.session) {
        await setAuthState(result.token, result.session);
        setSession(result.session as Session);

      }
    } catch (error) { setNotice(error instanceof Error ? error.message : 'تعذر تغيير اللغة'); }
  }

  async function refreshDocuments() {
    setBusy(true);
    try {
      const endpoint = documentMode === 'request' ? 'requests' : 'orders';
      const result = await api<Record<string, unknown>>(`/purchasing/${endpoint}?page_no=1&page_size=100`);
      setDocuments(normalizeDocuments(result.data, documentMode));
      setSummary({
        total_records: result.meta.total_records,
        pending_count: Number((result.meta.summary as Partial<PurchaseSummary> | null)?.pending_count || 0),
        supplier_count: Number((result.meta.summary as Partial<PurchaseSummary> | null)?.supplier_count || 0),
        total_local: Number((result.meta.summary as Partial<PurchaseSummary> | null)?.total_local || 0),
        local_currency: String((result.meta.summary as Partial<PurchaseSummary> | null)?.local_currency || ''),
      });
      setNotice('');
    } catch (error) { setNotice(error instanceof Error ? error.message : t('تعذر تحديث قائمة المستندات', 'Could not refresh documents')); }
    finally { setBusy(false); }
  }

  async function selectDocument(row: PurchaseDocument) {
    setSelected(row);
    setLines([]);
    try {
      const endpoint = row.kind === 'request' ? 'requests' : 'orders';
      const result = await api<PurchaseLine>(`/purchasing/${endpoint}/${row.SER}/details`);
      setLines(result.data);
    } catch (error) { setNotice(error instanceof Error ? error.message : t('تعذر تحميل تفاصيل المستند', 'Could not load document details')); }
  }

  async function handleDocumentCreated(createdDocument: CreatedDocument) {
    setCreateOpen(false);
    setDocumentMode(createdDocument.kind);
    await setAuthState(createdDocument.token, createdDocument.session);
    setSession(createdDocument.session as Session);

    setBusy(true);
    try {
      const endpoint = createdDocument.kind === 'request' ? 'requests' : 'orders';
      const result = await api<Record<string, unknown>>(`/purchasing/${endpoint}?page_no=1&page_size=100`);
      const refreshed = normalizeDocuments(result.data, createdDocument.kind);
      setDocuments(refreshed);
      setSummary({
        total_records: result.meta.total_records,
        pending_count: Number((result.meta.summary as Partial<PurchaseSummary> | null)?.pending_count || 0),
        supplier_count: Number((result.meta.summary as Partial<PurchaseSummary> | null)?.supplier_count || 0),
        total_local: Number((result.meta.summary as Partial<PurchaseSummary> | null)?.total_local || 0),
        local_currency: String((result.meta.summary as Partial<PurchaseSummary> | null)?.local_currency || ''),
      });
      const created = refreshed.find(row => row.SER === createdDocument.doc_ser);
      if (created) await selectDocument(created);
      const label = createdDocument.kind === 'request' ? t('طلب الشراء', 'Purchase request') : t('أمر الشراء', 'Purchase order');
      setNotice(createdDocument.warning
        ? t(`تم حفظ ${label} رقم ${createdDocument.doc_no}. ${createdDocument.warning}`, `${label} ${createdDocument.doc_no} was saved. ${createdDocument.warning}`)
        : createdDocument.kind === 'request'
          ? t(`تم حفظ طلب الشراء رقم ${createdDocument.doc_no}`, `Purchase request ${createdDocument.doc_no} was saved`)
          : t(`تم حفظ أمر الشراء رقم ${createdDocument.doc_no} وإرساله للاعتماد`, `Purchase order ${createdDocument.doc_no} was saved and submitted for approval`));
    } catch (error) {
      setNotice(t(`تم حفظ المستند رقم ${createdDocument.doc_no}، لكن تعذر تحديث القائمة: ${error instanceof Error ? error.message : ''}`, `Document ${createdDocument.doc_no} was saved, but the list could not be refreshed: ${error instanceof Error ? error.message : ''}`));
    } finally { setBusy(false); }
  }

  if (!session) return <Login onSubmit={signIn} notice={notice} busy={busy} />;

  const filteredDocuments = documents.filter(row => `${row.NO} ${row.V_CODE || ''} ${row.V_NAME || ''}`.toLocaleLowerCase().includes(query.toLocaleLowerCase()));
  const pendingCount = summary.pending_count;
  const supplierCount = summary.supplier_count;
  const total = lines.reduce((sum, line) => sum + Number(line.AMT || 0), 0);
  const currency = documents[0]?.CUR_CODE || summary.local_currency;
  const canViewRequest = Boolean(purchaseAccess?.request.view);
  const canViewOrder = Boolean(purchaseAccess?.order.view);
  const canAddRequest = Boolean(purchaseAccess?.request.add);
  const canAddOrder = Boolean(purchaseAccess?.order.add);
  const canAddCurrent = Boolean(purchaseAccess?.[documentMode].add);
  const currentLabel = documentMode === 'request' ? t('طلبات الشراء', 'Purchase requests') : t('أوامر الشراء', 'Purchase orders');

  function startDocumentCreation(kind: 'request' | 'order') {
    setDocumentMode(kind);
    setSelected(null);
    setLines([]);
    setActiveScreen('purchasing');
    setCreateOpen(true);
    setCreateMenuOpen(false);
  }

  function openRegister(kind: 'request' | 'order') {
    setDocumentMode(kind);
    setSelected(null);
    setLines([]);
    setCreateMenuOpen(false);
    setActiveScreen('purchasing');
  }

  // Only the screens this user may view or add to are listed.
  const screens = [
    { kind: 'request' as const, label: t('طلبات الشراء', 'Purchase requests'), create: t('طلب جديد', 'New request'), Icon: ClipboardList, view: canViewRequest, add: canAddRequest },
    { kind: 'order' as const, label: t('أوامر الشراء', 'Purchase orders'), create: t('أمر جديد', 'New order'), Icon: FileText, view: canViewOrder, add: canAddOrder },
  ].filter(screen => screen.view || screen.add);

  return (
    <div className="app-shell">
      <aside className="rail" aria-label={t('التنقل الرئيسي', 'Main navigation')}>
        <div className="brand-mark"><span>ن</span></div>
        <button type="button" className={`rail-button ${activeScreen === 'dashboard' ? 'active' : ''}`} title={t('الرئيسية', 'Home')} aria-label={t('الرئيسية', 'Home')} onClick={() => { setActiveScreen('dashboard'); setCreateMenuOpen(false); }}><LayoutGrid size={19} /></button>
        {canViewRequest && <button className={`rail-button ${activeScreen === 'purchasing' && documentMode === 'request' ? 'active' : ''}`} title={t('طلبات الشراء', 'Purchase requests')} onClick={() => openRegister('request')}><ClipboardList size={19} /></button>}
        {canViewOrder && <button className={`rail-button ${activeScreen === 'purchasing' && documentMode === 'order' ? 'active' : ''}`} title={t('أوامر الشراء', 'Purchase orders')} onClick={() => openRegister('order')}><FileText size={19} /></button>}
        {(canAddRequest || canAddOrder) && <div className="rail-menu-anchor">
          <button type="button" className={`rail-button ${createMenuOpen ? 'active' : ''}`} title={t('إنشاء مستند', 'Create document')} aria-label={t('إنشاء مستند', 'Create document')} aria-expanded={createMenuOpen} aria-haspopup="menu" onClick={() => setCreateMenuOpen(value => !value)}><Plus size={19} /></button>
          {createMenuOpen && <div className="rail-document-menu" role="menu" aria-label={t('اختيار نوع المستند', 'Choose document type')}>
            {canAddRequest && <button type="button" role="menuitem" onClick={() => startDocumentCreation('request')}><ClipboardList size={16} />{t('إنشاء طلب شراء', 'Create purchase request')}</button>}
            {canAddOrder && <button type="button" role="menuitem" onClick={() => startDocumentCreation('order')}><FileText size={16} />{t('إنشاء أمر شراء', 'Create purchase order')}</button>}
          </div>}
        </div>}
        <div className="rail-spacer" />
        <button className={`rail-button ${activeScreen === 'settings' ? 'active' : ''}`} title={t('الإعدادات', 'Settings')} aria-label={t('الإعدادات', 'Settings')} onClick={() => setActiveScreen('settings')}><Settings2 size={19} /></button>
        <button className="rail-button" title={t('مساعدة', 'Help')}><CircleHelp size={19} /></button>
        <div className="avatar">م</div>
      </aside>

      <main className="workspace">
        <header className="topbar">
          <div className="crumb"><span>{t('منظومة الأعمال', 'Business suite')}</span><ChevronDown size={14} /><b>{t('المشتريات', 'Purchasing')}</b></div>
          <div className="top-actions">
            <span className="company-label">{session.year} · {session.brn_no}</span>
            <button className="icon-button" title={t('الإشعارات', 'Notifications')}><Bell size={17} /></button>
            <button className="lang-button" onClick={() => void changeLanguage()}><Globe2 size={15} />{isArabic ? 'EN' : 'عربي'}</button>
            <button className="icon-button" onClick={signOut} title={t('تسجيل الخروج', 'Sign out')}><LogOut size={17} /></button>
          </div>
        </header>

        <div className="page-content">
          {activeScreen === 'settings' ? <div className="settings-page">
            <ConnectionSettingsPanel isArabic={isArabic} compact />
            <PurchasingSettings
              isArabic={isArabic}
              preferences={preferences}
              onSave={next => {
                savePurchasingPreferences(next);
                setPreferences(next);
              }}
              onBack={() => setActiveScreen('dashboard')}
            />
          </div> : activeScreen === 'dashboard' ? <section className="dashboard">
            <h1>{t('الرئيسية', 'Home')}</h1>
            {notice && <div className="notice" role="status"><span>{notice}</span><button onClick={() => setNotice('')} aria-label={t('إغلاق', 'Dismiss')}><X size={15} /></button></div>}
            {!purchaseAccess && <p>{t('جارٍ تحميل الصلاحيات…', 'Loading your permissions…')}</p>}
            {purchaseAccess && !screens.length && <div className="login-error" role="alert">{t('لا توجد شاشات مسموحة لك في هذا الفرع. راجع مدير النظام.', 'No screens are allowed for you in this branch. Contact your administrator.')}</div>}
            <div className="dashboard-grid">
              {screens.map(({ kind, label, create, Icon, view, add }) => <article className="dashboard-tile" key={kind}>
                <button type="button" className="dashboard-open" onClick={() => view ? openRegister(kind) : startDocumentCreation(kind)}><Icon size={28} /><span>{label}</span></button>
                {add && <button type="button" className="dashboard-new" onClick={() => startDocumentCreation(kind)}><Plus size={16} />{create}</button>}
              </article>)}
            </div>
          </section> : <>
          <div className="page-heading">
            <div>
              <div className="eyebrow"><span className="eyebrow-line" />{t('إدارة المشتريات', 'PURCHASING OPERATIONS')}</div>
              <h1>{currentLabel}</h1>
              <p>{documentMode === 'request' ? t('استعرض طلبات الشراء وبنودها من مخطط Oracle النشط.', 'Browse purchase requests and their lines in the active Oracle schema.') : t('استعرض أوامر الشراء وبنودها من مخطط Oracle النشط.', 'Browse purchase orders and their lines in the active Oracle schema.')}</p>
            </div>
            <div className="page-heading-actions">
              {(documentMode === 'request' ? canViewRequest : canViewOrder) && <button className="icon-button" title={t('تحديث القائمة', 'Refresh list')} onClick={() => void refreshDocuments()} disabled={busy}><RefreshCw size={17} /></button>}
            </div>
          </div>

          {purchaseAccess && !canViewRequest && !canViewOrder && <div className="login-error" role="alert">{t('لا يملك المستخدم صلاحية عرض طلبات أو أوامر الشراء في هذا الفرع.', 'This user cannot view purchase requests or orders in this branch.')}</div>}

          <section className="summary-row" aria-label={t('ملخص المشتريات', 'Purchasing summary')}>
            <article className="metric metric-ink"><div className="metric-top"><span>{currentLabel}</span>{documentMode === 'request' ? <ClipboardList size={17} /> : <FileText size={17} />}</div><strong>{summary.total_records.toLocaleString()}</strong><small>{t('لكامل النتائج المصرح بها للسنة والنشاط', 'All authorized results for this year and activity')}</small></article>
            <article className="metric"><div className="metric-top"><span>{t('قيد الاعتماد', 'Awaiting approval')}</span><ShieldCheck size={17} /></div><strong>{pendingCount}</strong><small>{t('أمر دون تاريخ اعتماد', 'Orders without approval date')}</small></article>
            <article className="metric"><div className="metric-top"><span>{t('الموردون', 'Suppliers')}</span><Boxes size={17} /></div><strong>{supplierCount}</strong><small>{t('ضمن النتائج الحالية', 'In all authorized results')}</small></article>
            <article className="metric metric-accent"><div className="metric-top"><span>{t('إجمالي النتائج', 'All results total')}</span><FileText size={17} /></div><strong>{summary.total_local.toLocaleString()} {summary.local_currency}</strong><small>{session.year} · {t('العملة المحلية', 'Local currency')}</small></article>
          </section>

          <section className="documents-section">
            <div className="section-heading">
              <div><h2>{documentMode === 'request' ? t('سجل طلبات الشراء', 'Purchase request register') : t('سجل أوامر الشراء', 'Purchase order register')}</h2><span className="count-pill">{filteredDocuments.length}</span></div>
              <div className="table-tools">
                <label className="search-box"><Search size={16} /><input value={query} onChange={event => setQuery(event.target.value)} placeholder={documentMode === 'request' ? t('ابحث برقم الطلب أو المورد', 'Search request or supplier') : t('ابحث برقم الأمر أو المورد', 'Search order or supplier')} /></label>
                <button className="icon-button subtle" title={t('المزيد', 'More')}><MoreHorizontal size={18} /></button>
              </div>
            </div>
            {notice && <div className="notice" role="status"><span>{notice}</span><button onClick={() => setNotice('')} aria-label={t('إغلاق', 'Dismiss')}><X size={15} /></button></div>}
            <div className="table-wrap">
              <table>
                <thead><tr><th>{documentMode === 'request' ? t('رقم الطلب', 'Request no.') : t('رقم الأمر', 'Order no.')}</th><th>{t('التاريخ', 'Date')}</th><th>{t('المورد', 'Supplier')}</th><th>{t('الإجمالي', 'Total')}</th><th>{t('الحالة', 'Status')}</th><th aria-label={t('إجراءات', 'Actions')} /></tr></thead>
                <tbody>{filteredDocuments.map(row => <tr key={row.SER} className={selected?.SER === row.SER ? 'selected-row' : ''} onClick={() => void selectDocument(row)}>
                  <td><span className="doc-id">{documentMode === 'request' ? 'PR' : 'PO'}-{row.NO}</span><span className="doc-serial">SER {row.SER}</span></td><td>{row.DATE}</td><td><span className="customer-name">{row.V_NAME || t('غير محدد', 'Unassigned')}</span><span className="doc-serial">{row.V_CODE}</span></td><td className="amount-cell">{Number(row.TOTAL || 0).toLocaleString()} <small>{row.CUR_CODE || currency}</small></td><td><span className={`status ${row.APPROVED ? 'approved' : 'draft'}`}><i />{row.APPROVED ? t('معتمد', 'Approved') : t('بانتظار الاعتماد', 'Pending')}</span></td><td><button className="row-more" title={t('فتح التفاصيل', 'Open details')}><ArrowLeft size={15} /></button></td>
                </tr>)}</tbody>
              </table>
              {!filteredDocuments.length && <div className="empty-state">{documents.length ? t('لا توجد نتائج مطابقة', 'No matching results') : documentMode === 'request' ? t('لا توجد طلبات شراء لهذه السنة والنشاط والفرع', 'No purchase requests for this year, activity and branch') : t('لا توجد أوامر شراء لهذه السنة والنشاط والفرع', 'No purchase orders for this year, activity and branch')}</div>}
            </div>
            <div className="table-footer"><span>{t(`عرض ${filteredDocuments.length} من ${summary.total_records}`, `Showing ${filteredDocuments.length} of ${summary.total_records}`)}</span><div><button disabled><ArrowRight size={14} /></button><span>1 / 1</span><button disabled><ArrowLeft size={14} /></button></div></div>
          </section>

          <section className="detail-section">
            <div className="detail-head"><div><div className="eyebrow"><span className="eyebrow-line" />{t('مساحة المستند', 'DOCUMENT WORKSPACE')}</div><h2>{selected ? `${selected.kind === 'request' ? t('طلب شراء', 'Purchase request') : t('أمر شراء', 'Purchase order')} ${selected.kind === 'request' ? 'PR' : 'PO'}-${selected.NO}` : t('تفاصيل المستند', 'Document details')}</h2></div></div>
            {selected ?             <div className="detail-grid"><div className="detail-fields"><label>{t('المورد', 'Supplier')}<strong>{selected.V_NAME || selected.V_CODE || t('غير محدد', 'Unassigned')}</strong></label><label>{selected.kind === 'request' ? t('رقم الطلب', 'Request no.') : t('رقم الأمر', 'Order no.')}<strong>{selected.NO}</strong></label><label>{t('التاريخ', 'Date')}<strong>{selected.DATE}</strong></label><label>{t('مركز التكلفة', 'Cost center')}<strong>{selected.CC_CODE || '-'}</strong></label><label>{t('المشروع', 'Project')}<strong>{selected.PJ_NO || '-'}</strong></label>{selected.kind === 'order' && <label>{t('نوع الشراء', 'Purchase type')}<strong>{selected.PUR_TYPE === 1 ? t('محلي', 'Local') : selected.PUR_TYPE || '-'}</strong></label>}<label>{t('الوصف', 'Description')}<strong>{selected.DESC || '-'}</strong></label></div>
              <div className="lines-head"><h3>{selected.kind === 'request' ? t('بنود طلب الشراء', 'Purchase request lines') : t('بنود أمر الشراء', 'Purchase order lines')}</h3></div>
              <div className="table-wrap line-table"><table><thead><tr><th>{t('رمز الصنف', 'Item code')}</th><th>{t('الوحدة', 'Unit')}</th><th>{t('الكمية', 'Qty')}</th><th>{t('سعر الشراء', 'Purchase price')}</th><th>{t('مركز التكلفة', 'Cost center')}</th><th>{t('المشروع', 'Project')}</th><th>{t('الإجمالي', 'Amount')}</th></tr></thead><tbody>{lines.map(line => <tr key={`${line.RCRD_NO}-${line.I_CODE}`}><td>{line.I_CODE}</td><td>{line.ITM_UNT}</td><td>{Number(line.I_QTY || 0).toLocaleString()}</td><td>{Number(line.I_PRICE || 0).toLocaleString()}</td><td>{line.CC_CODE || '-'}</td><td>{line.PJ_NO || '-'}</td><td className="amount-cell">{Number(line.AMT || 0).toLocaleString()}</td></tr>)}</tbody></table>{!lines.length && <div className="empty-state">{t('لا توجد بنود مسجلة لهذا الأمر', 'No lines recorded for this order')}</div>}</div>
              <div className="total-line"><span>{selected.kind === 'request' ? t('إجمالي الطلب', 'Request total') : t('إجمالي الأمر', 'Order total')}</span><strong>{total.toLocaleString()} <small>{selected.CUR_CODE || currency}</small></strong></div>
            </div> : <div className="detail-empty"><PackageSearch size={22} /><span>{documentMode === 'request' ? t('اختر طلبًا من السجل لعرض تفاصيله', 'Select a request to view its details') : t('اختر أمراً من السجل لعرض تفاصيله', 'Select an order to view its details')}</span></div>}
          </section>
          <footer className="page-footer"><span><Sparkles size={14} />{t('مركز العمليات · المشتريات', 'Operations center · Purchasing')}</span><span>ERP <b>v1.0</b></span></footer>
          </>}
        </div>
        {activeScreen === 'purchasing' && createOpen && <PurchasingDocumentForm saveBlocked={purchaseAccess !== null && !canAddCurrent} mode={documentMode} isArabic={isArabic} activityNo={session.activity_no} preferences={preferences} onClose={() => setCreateOpen(false)} onCreated={handleDocumentCreated} />}
      </main>
    </div>
  );
}

function Login({ onSubmit, notice, busy }: { onSubmit: (event: FormEvent<HTMLFormElement>) => void; notice: string; busy: boolean }) {
  const [language, setLanguage] = useState<1 | 2>(1);
  const [showSettings, setShowSettings] = useState(() => !isConnectionConfigured());
  const [remembered] = useState(readRememberedLogin);
  const [year, setYear] = useState(remembered.year);
  const [activity, setActivity] = useState(remembered.activity);
  const arabic = language === 1;
  const t = (ar: string, en: string) => arabic ? ar : en;
  useEffect(() => { document.documentElement.dir = arabic ? 'rtl' : 'ltr'; document.documentElement.lang = arabic ? 'ar' : 'en'; }, [arabic]);
  return <main className="login-screen"><div className="login-aside"><div className="login-brand"><div className="brand-mark"><span>ن</span></div><span>{t('نظام الأعمال', 'Business suite')}</span></div><div className="login-art"><div className="orbit orbit-a"/><div className="orbit orbit-b"/><div className="login-art-icon"><Boxes size={39} /></div><div className="art-label label-one"><FileText size={15} /> PO</div><div className="art-label label-two"><ShieldCheck size={15} /> Oracle</div><div className="art-caption"><span>01 / ERP PLATFORM</span><b>{arabic ? <>مشتريات أوضح.<br />قرارات أدق.</> : <>Clearer buying.<br />Better decisions.</>}</b></div></div><div className="login-aside-foot"><span>ERP PLATFORM</span><span>{t('إدارة أوامر الشراء', 'Purchase order management')}</span></div></div>
    <div className="login-main"><div className="login-top"><span className="secure-label"><ShieldCheck size={15} />{t('دخول مستخدم النظام', 'System user access')}</span><div className="login-top-actions"><button type="button" className="icon-button" title={t('إعدادات الاتصال', 'Connection settings')} aria-label={t('إعدادات الاتصال', 'Connection settings')} aria-expanded={showSettings} onClick={() => setShowSettings(value => !value)}><Settings2 size={17} /></button><button type="button" className="lang-button" onClick={() => setLanguage(arabic ? 2 : 1)}><Globe2 size={15} />{arabic ? 'EN' : 'عربي'}</button></div></div>
      <div className="login-form-wrap"><span className="eyebrow"><span className="eyebrow-line" /> {t('المشتريات', 'PURCHASING')}</span><h1>{t('تسجيل الدخول', 'Sign in')}</h1><p className="login-subtitle">{t('أدخل بيانات حسابك والسياق المطلوب للوصول إلى أوامر الشراء.', 'Enter your account and context to access purchase orders.')}</p>
        {showSettings && <ConnectionSettingsPanel isArabic={arabic} />}
        <form className="login-form" onSubmit={onSubmit}>
          <label>{t('السنة المالية', 'Fiscal year')}<input name="year" type="number" value={year} onChange={event => setYear(event.target.value)} min="2000" max="2100" required /></label>
          <label>{t('نشاط تسجيل الدخول', 'Login activity')}<input name="activity" type="number" value={activity} onChange={event => setActivity(event.target.value)} min="1" required /></label>
          <label>{t('الفرع', 'Branch')}<input name="branch" defaultValue={remembered.branch} required /></label>
          <label>{t('رقم المستخدم', 'User number')}<input name="username" defaultValue={remembered.username} autoComplete="username" required /></label>
          <label>{t('كلمة المرور', 'Password')}<input name="password" type="password" autoComplete="current-password" required /></label>
          <input type="hidden" name="language" value={language} />
          {notice && <div className="login-error" role="alert">{notice}</div>}
          <button className="primary-button login-submit" disabled={busy}>{busy ? t('جارٍ التحقق...', 'Signing in...') : t('اتصال', 'Connect')}<ArrowLeft size={17} /></button>
        </form>
        <div className="demo-hint"><span className="demo-dot" />{t('يتم التحقق من رقم المستخدم وكلمة المرور في USER_R.', 'User number and password are verified against USER_R.')}</div>
      </div>
      <div className="login-footer"><span>© 2026 ERP Platform</span><span>{t('الخصوصية · الدعم الفني', 'Privacy · Support')}</span></div>
    </div></main>;
}