export type ScanDraft = {
  unit: string; quantity: string; unitPrice: string; discountAmount: string;
  warehouseCode: string; costCenterCode: string; projectNo: string; expireDate: string;
};
type Option = { code: string | number; name: string };
type Props = {
  isArabic: boolean;
  name: string;
  code: string;
  barcode: string;
  draft: ScanDraft;
  units: { unit_code: string; unit_name: string }[];
  warehouses?: Option[];
  costCenters?: Option[];
  projects?: Option[];
  showDiscount: boolean;
  requiresExpiry: boolean;
  minExpiry: string;
  closing: boolean;
  onEdit: (patch: Partial<ScanDraft>) => void;
  onConfirm: () => void;
  onDiscard: () => void;
  onBack: () => void;
};

export default function ScanItemCard(props: Props) {
  const { isArabic, draft, onEdit } = props;
  const t = (ar: string, en: string) => isArabic ? ar : en;
  const total = Math.max(0, Number(draft.quantity || 0) * Number(draft.unitPrice || 0) - Number(draft.discountAmount || 0));
  const number = (label: string, key: 'quantity' | 'unitPrice' | 'discountAmount') => (
    <label>{label}<input type="number" inputMode="decimal" min="0" step="any" value={draft[key]} onFocus={() => onEdit({})} onChange={event => onEdit({ [key]: event.target.value })} /></label>
  );
  const select = (label: string, key: 'warehouseCode' | 'costCenterCode' | 'projectNo', options: Option[]) => (
    <label>{label}<select value={draft[key]} onFocus={() => onEdit({})} onChange={event => onEdit({ [key]: event.target.value })}>
      <option value="">—</option>
      {options.map(option => <option key={String(option.code)} value={String(option.code)}>{option.code} · {option.name}</option>)}
    </select></label>
  );
  return (
    <div className="scan-card">
      <div className="scan-card-body">
      <div className="scan-card-title"><b>{props.name}</b><small>{props.code} · {props.barcode}</small></div>
      <div className="scan-card-grid">
        <label>{t('الوحدة', 'Unit')}<select value={draft.unit} onFocus={() => onEdit({})} onChange={event => onEdit({ unit: event.target.value })}>
          {props.units.map(unit => <option key={unit.unit_code} value={unit.unit_code}>{unit.unit_name}</option>)}
        </select></label>
        {number(t('الكمية', 'Quantity'), 'quantity')}
        {number(t('السعر', 'Price'), 'unitPrice')}
        {props.showDiscount && number(t('الخصم', 'Discount'), 'discountAmount')}
        {props.warehouses && select(t('المخزن', 'Warehouse'), 'warehouseCode', props.warehouses)}
        {props.costCenters && select(t('مركز التكلفة', 'Cost center'), 'costCenterCode', props.costCenters)}
        {props.projects && select(t('المشروع', 'Project'), 'projectNo', props.projects)}
        {props.requiresExpiry && <label>{t('تاريخ الانتهاء', 'Expiry date')}<input type="date" min={props.minExpiry} value={draft.expireDate} onFocus={() => onEdit({})} onChange={event => onEdit({ expireDate: event.target.value })} /></label>}
      </div>
      </div>
      <div className="scan-card-total"><span>{t('الإجمالي', 'Total')}</span><strong>{total.toLocaleString()}</strong></div>
      {props.closing && <p role="alert">{t('يوجد صنف لم يُعتمد. هل تعتمده أم تلغيه قبل إغلاق الكاميرا؟', 'An item is still pending. Add or discard it before closing?')}</p>}
      <div className="scan-card-actions">
        <button type="button" className="primary-button" onClick={props.onConfirm}>{props.closing ? t('اعتماد وإغلاق', 'Add and close') : t('اعتماد الصنف', 'Add item')}</button>
        <button type="button" className="secondary-button" onClick={props.onDiscard}>{props.closing ? t('إلغاء الصنف وإغلاق', 'Discard and close') : t('إلغاء الصنف', 'Discard item')}</button>
        {props.closing && <button type="button" className="secondary-button" onClick={props.onBack}>{t('رجوع', 'Back')}</button>}
      </div>
    </div>
  );
}
