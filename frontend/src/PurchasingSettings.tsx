import { useEffect, useState } from 'react';
import { ArrowRight, Save } from 'lucide-react';
import { api } from './api';
import { emptyPurchasingPreferences, type PurchasingPreferences } from './purchasing-preferences';

type Lookup = { code: string | number; name: string };
type Props = {
  isArabic: boolean;
  preferences: PurchasingPreferences;
  onSave: (preferences: PurchasingPreferences) => void;
  onBack: () => void;
};

export default function PurchasingSettings({ isArabic, preferences, onSave, onBack }: Props) {
  const [values, setValues] = useState(preferences);
  const [warehouses, setWarehouses] = useState<Lookup[]>([]);
  const [currencies, setCurrencies] = useState<Lookup[]>([]);
  const [costCenters, setCostCenters] = useState<Lookup[]>([]);
  const [activities, setActivities] = useState<Lookup[]>([]);
  const [projects, setProjects] = useState<Lookup[]>([]);
  const [taxes, setTaxes] = useState<Lookup[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const t = (ar: string, en: string) => isArabic ? ar : en;

  useEffect(() => {
    let active = true;
    const requests = [
      api<Lookup>('/purchasing/lookups/warehouses').then(result => { if (active) setWarehouses(result.data); }),
      api<Lookup>('/purchasing/lookups/currencies').then(result => { if (active) setCurrencies(result.data); }),
      api<Lookup>('/purchasing/lookups/cost-centers').then(result => { if (active) setCostCenters(result.data); }),
      api<Lookup>('/purchasing/lookups/activities?access=add').then(result => { if (active) setActivities(result.data); }),
      api<Lookup>('/purchasing/lookups/projects').then(result => { if (active) setProjects(result.data); }),
      api<Lookup>('/purchasing/lookups/taxes').then(result => { if (active) setTaxes(result.data); }),
    ];
    Promise.allSettled(requests).then(results => {
      if (!active) return;
      const failures = results.filter(result => result.status === 'rejected');
      if (failures.length) {
        setError(t('تعذر تحميل بعض قوائم Oracle؛ لن تُحفظ القيم الافتراضية حتى تكتمل القوائم.', 'Some Oracle lists could not be loaded. Defaults cannot be saved until the lists are available.'));
      }
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [isArabic]);

  function update<K extends keyof PurchasingPreferences>(key: K, value: PurchasingPreferences[K]) {
    setValues(current => ({ ...current, [key]: value }));
    setSaved(false);
  }

  function select(label: string, value: string, key: keyof Omit<PurchasingPreferences, 'mergeDuplicateItems' | 'pauseAtQuantityAndPrice' | 'scanPauseSeconds' | 'autoResumeScan' | 'highlightLastItem' | 'focusExistingItem'>, options: Lookup[]) {
    return <label>{label}<select value={value} onChange={event => update(key, event.target.value)}>
      <option value="">{t('دون قيمة افتراضية', 'No default')}</option>
      {options.map(option => <option key={String(option.code)} value={String(option.code)}>{option.code} · {option.name}</option>)}
    </select></label>;
  }

  function persist(next: PurchasingPreferences) {
    try {
      onSave(next);
      setValues(next);
      setSaved(true);
      setError('');
    } catch (saveError) {
      setSaved(false);
      setError(saveError instanceof Error ? saveError.message : t('تعذر حفظ التفضيلات في هذا المتصفح.', 'Could not save preferences in this browser.'));
    }
  }

  const lookupsLoaded = !loading && !error;
  return (
    <section className="settings-page" aria-labelledby="settings-title">
      <div className="page-heading">
        <div>
          <div className="eyebrow"><span className="eyebrow-line" />{t('تخصيص الاستخدام', 'PERSONALIZE YOUR WORKSPACE')}</div>
          <h1 id="settings-title">{t('إعدادات المشتريات', 'Purchasing settings')}</h1>
          <p>{t('تُحفظ هذه التفضيلات على هذا الجهاز وتُستخدم عند إنشاء مستند جديد.', 'These preferences are saved on this device and applied to new documents.')}</p>
        </div>
        <button className="secondary-button" onClick={onBack}><ArrowRight size={15} />{t('العودة للمشتريات', 'Back to purchasing')}</button>
      </div>
      {loading && <div className="po-form-status">{t('جارٍ تحميل القيم المتاحة من Oracle…', 'Loading available Oracle values…')}</div>}
      {error && <div className="login-error" role="alert">{error}</div>}
      <form className="settings-card" onSubmit={event => { event.preventDefault(); persist(values); }}>
        <label className="settings-toggle">
          <input type="checkbox" checked={values.mergeDuplicateItems} onChange={event => update('mergeDuplicateItems', event.target.checked)} />
          <span><b>{t('تجميع كمية الصنف المكرر', 'Merge repeated item quantities')}</b><small>{t('عند تفعيل الخيار، يؤدي تكرار الصنف والوحدة والمخزن إلى زيادة كمية السطر الموجود بدل إنشاء سطر جديد. لا يتم دمج الأصناف التي تتطلب تاريخ انتهاء.', 'When enabled, adding the same item, unit and warehouse increases the existing line quantity. Items requiring expiry dates are kept on separate lines.')}</small></span>
        </label>
        <label className="settings-toggle">
          <input type="checkbox" checked={values.pauseAtQuantityAndPrice} onChange={event => update('pauseAtQuantityAndPrice', event.target.checked)} />
          <span><b>{t('التوقف عند الكمية والسعر', 'Pause at quantity and price')}</b><small>{t('بعد قراءة الباركود، ينتقل التركيز إلى الكمية والسعر. وبعد تعديلهما والانتظار بضع ثوانٍ يعود إلى حقل قراءة الباركود أو يعيد فتح الكاميرا.', 'After a barcode scan, focus moves to quantity and price. A few seconds after editing, focus returns to barcode entry or the camera reopens.')}</small></span>
        </label>
        <label className="settings-toggle">
          <input type="checkbox" checked={values.autoResumeScan} onChange={event => update('autoResumeScan', event.target.checked)} />
          <span><b>{t('الاستئناف التلقائي للقراءة', 'Resume scanning automatically')}</b><small>{t('عند إيقافه تنتظر الكاميرا الضغط على زر الاستئناف بعد كل قراءة.', 'When off, the camera waits for the resume button after each scan.')}</small></span>
        </label>
        <label className="settings-toggle">
          <input type="checkbox" checked={values.highlightLastItem} onChange={event => update('highlightLastItem', event.target.checked)} />
          <span><b>{t('تمييز آخر صنف', 'Highlight the last item')}</b><small>{t('إبراز سطر آخر صنف تمت قراءته.', 'Flash the line of the last scanned item.')}</small></span>
        </label>
        <label className="settings-toggle">
          <input type="checkbox" checked={values.focusExistingItem} onChange={event => update('focusExistingItem', event.target.checked)} />
          <span><b>{t('الانتقال إلى الصنف الموجود', 'Jump to the existing item')}</b><small>{t('عند تكرار صنف مجمّع تنتقل الشاشة إلى سطره.', 'When a merged item repeats, scroll to its line.')}</small></span>
        </label>
        <div className="settings-grid">
          <label>{t('مدة التوقف بعد القراءة (ثوانٍ)', 'Pause after a scan (seconds)')}<input type="number" min="1" max="30" step="1" required value={values.scanPauseSeconds || ''} onChange={event => update('scanPauseSeconds', Number(event.target.value))} /></label>
          {select(t('المخزن الافتراضي', 'Default warehouse'), values.defaultWarehouse, 'defaultWarehouse', warehouses)}
          {select(t('العملة الافتراضية', 'Default currency'), values.defaultCurrency, 'defaultCurrency', currencies)}
          {select(t('مركز التكلفة الافتراضي', 'Default cost center'), values.defaultCostCenter, 'defaultCostCenter', costCenters)}
          {select(t('النشاط الافتراضي للمستند', 'Default document activity'), values.defaultActivity, 'defaultActivity', activities)}
          {select(t('المشروع الافتراضي', 'Default project'), values.defaultProject, 'defaultProject', projects)}
          {select(t('طريقة احتساب الضريبة الافتراضية', 'Default tax calculation type'), values.defaultTaxType, 'defaultTaxType', taxes)}
        </div>
        <div className="settings-actions">
          {saved && <span className="settings-saved" role="status">{t('تم حفظ التفضيلات على هذا الجهاز.', 'Preferences saved on this device.')}</span>}
          <button type="submit" className="primary-button" disabled={!lookupsLoaded}><Save size={15} />{t('حفظ التفضيلات', 'Save preferences')}</button>
        </div>
      </form>
      {!loading && !error && !warehouses.length && !currencies.length && !costCenters.length && !activities.length && !projects.length && !taxes.length
        && <div className="settings-note">{t('القوائم فارغة في Oracle؛ تحقق من صلاحيات المستخدم والاتصال.', 'Oracle returned no lookup values. Check the user permissions and connection.')}</div>}
      <button type="button" className="secondary-button settings-reset" onClick={() => persist({ ...emptyPurchasingPreferences })}>
        {t('مسح جميع التفضيلات', 'Clear all preferences')}
      </button>
    </section>
  );
}
