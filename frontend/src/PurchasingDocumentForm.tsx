import { lazy, Suspense, useEffect, useRef, useState, type FormEvent } from 'react';
import { Barcode, Plus, Search, Trash2, X } from 'lucide-react';
import { api } from './api';
import { playBarcodeFeedback, prepareBarcodeAudio } from './barcode-audio';
import type { PurchasingPreferences } from './purchasing-preferences';

const BarcodeScannerModal = lazy(() => import('./BarcodeScannerModal'));

import ScanItemCard, { type ScanDraft } from './ScanItemCard';

type Lookup = { code: string | number; name: string };
type UnitLookup = {
  unit_code: string;
  unit_name: string;
  pack_size: number;
  is_purchase_unit: boolean;
  is_main_unit: boolean;
  last_pur_price: number;
  barcode: string;
  matched_barcode: boolean;
};
type ItemLookup = Lookup & {
  unit: string;
  main_unit: string;
  default_pur_unit: string;
  barcode_unit: string;
  last_pur_price: number;
  requiresExpiry: boolean;
  use_exp_date: number;
  units: UnitLookup[];
};
type PurchaseLineInput = {
  id: number;
  itemCode: string;
  unit: string;
  quantity: string;
  unitPrice: string;
  discountAmount: string;
  warehouseCode: string;
  costCenterCode: string;
  projectNo: string;
  expireDate: string;
};
type ActivitySession = { db_schema: string; comp_no: number | string; brn_no: string; year: number; activity_no: string; lang_no: number; usr_no: string };
type BarcodeSource = 'camera' | 'keyboard';
type PendingScan = { item: ItemLookup; barcode: string; draft: ScanDraft; editing: boolean };
export type CreatedDocument = {
  kind: 'request' | 'order';
  doc_no: number;
  doc_ser: number;
  warning?: string;
  token: string;
  session: ActivitySession;
};
type Props = {
  saveBlocked: boolean;
  mode: 'request' | 'order';
  isArabic: boolean;
  activityNo: string;
  preferences: PurchasingPreferences;
  onClose: () => void;
  onCreated: (document: CreatedDocument) => Promise<void>;
};
type LookupSettings = {
  activityRequired: boolean;
  warehouseMode: number;
  vatRequired: boolean;
  costCenterHeaderRequired: boolean;
  costCenterLineRequired: boolean;
  projectHeaderRequired: boolean;
  projectLineRequired: boolean;
};

const blankLine = (id: number): PurchaseLineInput => ({
  id, itemCode: '', unit: '', quantity: '1', unitPrice: '', discountAmount: '0', warehouseCode: '',
  costCenterCode: '', projectNo: '', expireDate: '',
});

function localDate() {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function dateAfter(value: string) {
  const date = new Date(`${value}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10);
}

export default function PurchasingDocumentForm({ saveBlocked, mode, isArabic, activityNo, preferences, onClose, onCreated }: Props) {
  const isRequest = mode === 'request';
  const t = (ar: string, en: string) => isArabic ? ar : en;
  const [types, setTypes] = useState<Lookup[]>([]);
  const [currencies, setCurrencies] = useState<Lookup[]>([]);
  const [taxes, setTaxes] = useState<Lookup[]>([]);
  const [activities, setActivities] = useState<Lookup[]>([]);
  const [documentActivityNo, setDocumentActivityNo] = useState(activityNo);
  const [items, setItems] = useState<ItemLookup[]>([]);
  const [visibleItems, setVisibleItems] = useState<ItemLookup[]>([]);
  const [warehouses, setWarehouses] = useState<Lookup[]>([]);
  const [costCenters, setCostCenters] = useState<Lookup[]>([]);
  const [projects, setProjects] = useState<Lookup[]>([]);
  const [warehouseMode, setWarehouseMode] = useState(0);
  const [vatRequired, setVatRequired] = useState(false);
  const [costCenterHeaderRequired, setCostCenterHeaderRequired] = useState(false);
  const [costCenterLineRequired, setCostCenterLineRequired] = useState(false);
  const [projectHeaderRequired, setProjectHeaderRequired] = useState(false);
  const [projectLineRequired, setProjectLineRequired] = useState(false);
  const [settingsReady, setSettingsReady] = useState(false);
  const [activityRequired, setActivityRequired] = useState(true);
  const [supplierOptions, setSupplierOptions] = useState<Lookup[]>([]);
  const [supplier, setSupplier] = useState<Lookup | null>(null);
  const [supplierSearch, setSupplierSearch] = useState('');
  const [supplierBusy, setSupplierBusy] = useState(false);
  const [lookupBusy, setLookupBusy] = useState(true);
  const [settingsBusy, setSettingsBusy] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [lookupError, setLookupError] = useState('');
  const [formError, setFormError] = useState('');
  const [itemQuery, setItemQuery] = useState('');
  const [itemSearchBusy, setItemSearchBusy] = useState(false);
  const [quickWarehouse, setQuickWarehouse] = useState('');
  const [quickOpen, setQuickOpen] = useState(false);
  const [flashLineId, setFlashLineId] = useState<number | null>(null);
  const [scannerOpen, setScannerOpen] = useState(false);
  const edited = useRef(false);
  const [pending, setPendingState] = useState<PendingScan | null>(null);
  const pendingRef = useRef<PendingScan | null>(null);
  // Latest scan handler and a queue, so that back-to-back scans never work on stale data.
  const addBarcodeRef = useRef<((code: string, source: BarcodeSource) => Promise<{ name: string; requiresExpiry: boolean }>) | null>(null);
  const scanQueue = useRef<Promise<unknown>>(Promise.resolve());
  const [closingScanner, setClosingScanner] = useState(false);
  const [documentType, setDocumentType] = useState('');
  const [taxType, setTaxType] = useState('');
  const [currency, setCurrency] = useState('');
  const [documentDate, setDocumentDate] = useState(localDate);
  const [description, setDescription] = useState('');
  const [headerWarehouse, setHeaderWarehouse] = useState('');
  const [costCenter, setCostCenter] = useState('');
  const [projectNo, setProjectNo] = useState('');
  const [lines, setLines] = useState<PurchaseLineInput[]>([]);
  const [expiryFocusId, setExpiryFocusId] = useState<number | null>(null);
  const quickInput = useRef<HTMLInputElement>(null);
  const expiryInputs = useRef(new Map<number, HTMLInputElement>());
  const quantityInputs = useRef(new Map<number, HTMLInputElement>());
  const pendingScanFocus = useRef<{ lineId: number } | null>(null);
  const postEditScan = useRef<{ lineId: number; source: BarcodeSource } | null>(null);
  const focusReturnTimer = useRef<number | null>(null);
  const itemsRef = useRef(items);
  const linesRef = useRef(lines);
  const activeWarehouse = warehouseMode === 1 ? headerWarehouse : quickWarehouse;

  useEffect(() => { itemsRef.current = items; }, [items]);
  useEffect(() => { linesRef.current = lines; }, [lines]);
  useEffect(() => () => {
    if (focusReturnTimer.current != null) window.clearTimeout(focusReturnTimer.current);
  }, []);

  useEffect(() => {
    if (!activeWarehouse) return;
    let active = true;
    const codes = [...new Set(itemsRef.current.map(item => String(item.code)))];
    const chunks = Array.from({ length: Math.ceil(codes.length / 100) }, (_, index) => codes.slice(index * 100, (index + 1) * 100));
    if (!chunks.length) return;
    Promise.all(chunks.map(chunk => api<ItemLookup>(
      `/purchasing/lookups/items?codes=${encodeURIComponent(chunk.join(','))}&warehouse_code=${encodeURIComponent(activeWarehouse)}`,
    ))).then(results => {
      if (!active) return;
      const refreshed = new Map(results.flatMap(result => result.data).map(item => [String(item.code), item]));
      setItems(current => current.map(item => refreshed.get(String(item.code)) || item));
      setVisibleItems(current => current.map(item => refreshed.get(String(item.code)) || item));
      setLines(current => current.map(line => {
        if (line.warehouseCode !== activeWarehouse) return line;
        const item = refreshed.get(line.itemCode);
        const unit = item?.units.find(option => option.unit_code === line.unit);
        return unit ? { ...line, unitPrice: String(unit.last_pur_price) } : line;
      }));
    }).catch(error => {
      if (active) setLookupError(error instanceof Error ? error.message : t('تعذر تحديث الأسعار حسب المخزن', 'Could not refresh prices for the selected warehouse'));
    });
    return () => { active = false; };
  }, [activeWarehouse]);

  useEffect(() => {
    let active = true;
    const documentKind = isRequest ? 'request' : 'order';
    const load = <T,>(request: Promise<{ data: T[] }>, apply: (rows: T[]) => void) =>
      request.then(result => { if (active) apply(result.data); }).catch(error => {
        if (active) setLookupError(error instanceof Error ? error.message : t('تعذر تحميل بيانات الاختيار من Oracle', 'Could not load Oracle lookup data'));
      });

    Promise.all([
      load<Lookup>(api<Lookup>(`/purchasing/lookups/types?document_kind=${documentKind}`), setTypes),
      load<Lookup>(api<Lookup>('/purchasing/lookups/activities?access=add'), rows => {
        setActivities(rows);
        setDocumentActivityNo(current => {
          if (rows.some(option => String(option.code) === preferences.defaultActivity)) return preferences.defaultActivity;
          return rows.some(option => String(option.code) === current) ? current : '';
        });
      }),
      load<Lookup>(api<Lookup>('/purchasing/lookups/currencies'), rows => {
        setCurrencies(rows);
        if (rows.some(option => String(option.code) === preferences.defaultCurrency)) setCurrency(preferences.defaultCurrency);
      }),
      load<Lookup>(api<Lookup>('/purchasing/lookups/taxes'), rows => {
        setTaxes(rows);
        if (rows.some(option => String(option.code) === preferences.defaultTaxType)) setTaxType(preferences.defaultTaxType);
      }),
      load<ItemLookup>(api<ItemLookup>('/purchasing/lookups/items'), rows => {
        setItems(rows);
        setVisibleItems(rows);
      }),
      load<Lookup>(api<Lookup>('/purchasing/lookups/warehouses'), rows => {
        setWarehouses(rows);
        const preferred = rows.some(option => String(option.code) === preferences.defaultWarehouse)
          ? preferences.defaultWarehouse
          : '';
        setQuickWarehouse(current => current || preferred || String(rows[0]?.code || ''));
        setHeaderWarehouse(current => current || preferred);
      }),
      load<Lookup>(api<Lookup>('/purchasing/lookups/cost-centers'), rows => {
        setCostCenters(rows);
        if (rows.some(option => String(option.code) === preferences.defaultCostCenter)) setCostCenter(preferences.defaultCostCenter);
      }),
      load<Lookup>(api<Lookup>('/purchasing/lookups/projects'), rows => {
        setProjects(rows);
        if (rows.some(option => String(option.code) === preferences.defaultProject)) setProjectNo(preferences.defaultProject);
      }),
    ]).finally(() => { if (active) setLookupBusy(false); });
    return () => { active = false; };
  }, [isRequest]);

  useEffect(() => {
    let active = true;
    setSettingsBusy(true);
    setSettingsReady(false);
    api<LookupSettings>(`/purchasing/lookups/settings?date=${encodeURIComponent(documentDate)}`)
      .then(result => {
        if (!active) return;
        const settings = result.data[0];
        if (!settings) throw new Error(t('لم تُرجع Oracle إعدادات المستند', 'Oracle returned no document settings'));
        setWarehouseMode(settings.warehouseMode);
        setVatRequired(settings.vatRequired);
        setCostCenterHeaderRequired(settings.costCenterHeaderRequired);
        setCostCenterLineRequired(settings.costCenterLineRequired);
        setProjectHeaderRequired(settings.projectHeaderRequired);
        setProjectLineRequired(settings.projectLineRequired);
        setActivityRequired(settings.activityRequired !== false);
        setSettingsReady(true);
      })
      .catch(error => { if (active) setLookupError(error instanceof Error ? error.message : t('تعذر تحميل إعدادات Oracle', 'Could not load Oracle settings')); })
      .finally(() => { if (active) setSettingsBusy(false); });
    return () => { active = false; };
  }, [documentDate]);

  useEffect(() => {
    const query = itemQuery.trim();
    if (!query) { setVisibleItems(items); setItemSearchBusy(false); return; }
    let active = true;
    const timer = window.setTimeout(() => {
      setItemSearchBusy(true);
      api<ItemLookup>(`/purchasing/lookups/items?q=${encodeURIComponent(query)}&warehouse_code=${encodeURIComponent(activeWarehouse)}`)
        .then(result => {
          if (!active) return;
          setVisibleItems(result.data);
          setItems(current => [...new Map([...current, ...result.data].map(item => [String(item.code), item])).values()]);
        })
        .catch(error => { if (active) setLookupError(error instanceof Error ? error.message : t('تعذر البحث عن الصنف', 'Could not search items')); })
        .finally(() => { if (active) setItemSearchBusy(false); });
    }, 180);
    return () => { active = false; window.clearTimeout(timer); };
  }, [itemQuery, items.length, activeWarehouse]);

  useEffect(() => {
    const query = supplierSearch.trim();
    if (supplier && query === `${supplier.code} — ${supplier.name}`) return;
    if (query.length < 2) { setSupplierOptions([]); setSupplierBusy(false); return; }
    let active = true;
    const timer = window.setTimeout(() => {
      setSupplierBusy(true);
      api<Lookup>(`/purchasing/lookups/suppliers?q=${encodeURIComponent(query)}`)
        .then(result => { if (active) setSupplierOptions(result.data); })
        .catch(error => { if (active) setLookupError(error instanceof Error ? error.message : t('تعذر البحث عن المورد', 'Could not search suppliers')); })
        .finally(() => { if (active) setSupplierBusy(false); });
    }, 250);
    return () => { active = false; window.clearTimeout(timer); };
  }, [supplierSearch, supplier]);

  useEffect(() => {
    if (expiryFocusId == null) return;
    expiryInputs.current.get(expiryFocusId)?.focus();
  }, [expiryFocusId, lines]);

  const itemFor = (code: string) => items.find(item => String(item.code) === code);
  useEffect(() => {
    const pending = pendingScanFocus.current;
    if (!pending) return;
    const line = lines.find(entry => entry.id === pending.lineId);
    if (!line) return;
    if (itemFor(line.itemCode)?.requiresExpiry && !line.expireDate) {
      expiryInputs.current.get(line.id)?.focus();
      return;
    }

    pendingScanFocus.current = null;
    const timer = window.setTimeout(() => quantityInputs.current.get(line.id)?.focus(), 0);
    return () => window.clearTimeout(timer);
  }, [items, lines]);

  function clearFocusReturnTimer() {
    if (focusReturnTimer.current != null) {
      window.clearTimeout(focusReturnTimer.current);
      focusReturnTimer.current = null;
    }
  }

  function flashLine(lineId: number) {
    if (!preferences.highlightLastItem) return;
    setFlashLineId(lineId);
    window.setTimeout(() => setFlashLineId(null), 650);
  }

  function focusLine(lineId: number) {
    if (!preferences.focusExistingItem) return;
    window.setTimeout(() => document.querySelector(`[data-line-id="${lineId}"]`)?.scrollIntoView({ block: 'center', behavior: 'smooth' }), 0);
  }

  function removeLine(lineId: number) {
    if (!window.confirm(isArabic ? 'هل تريد حذف هذا البند؟' : 'Remove this line?')) return;
    setLines(current => current.filter(entry => entry.id !== lineId));
  }

  function scheduleBarcodeFocusReturn(lineId: number) {
    if (postEditScan.current?.lineId !== lineId) return;
    clearFocusReturnTimer();
    focusReturnTimer.current = window.setTimeout(() => {
      const scan = postEditScan.current;
      if (!scan || scan.lineId !== lineId) return;
      postEditScan.current = null;
      focusReturnTimer.current = null;
      if (scan.source === 'camera') setScannerOpen(true);
      else quickInput.current?.focus();
    }, preferences.scanPauseSeconds * 1000);
  }

  function pauseBarcodeFocusReturn(lineId: number) {
    if (postEditScan.current?.lineId === lineId) clearFocusReturnTimer();
  }

  const selectedUnit = (item: ItemLookup | undefined, unitCode: string) => item?.units.find(unit => unit.unit_code === unitCode);
  const filteredItems = visibleItems.filter(item => `${item.code} ${item.name}`.toLocaleLowerCase().includes(itemQuery.trim().toLocaleLowerCase()));
  const total = lines.reduce((sum, line) => {
    const gross = Number(line.quantity || 0) * Number(line.unitPrice || 0);
    return sum + Math.max(0, gross - Number(line.discountAmount || 0));
  }, 0);

  function updateLine(id: number, patch: Partial<PurchaseLineInput>) {
    setLines(current => current.map(line => line.id === id ? { ...line, ...patch } : line));
  }

  function priceFor(item: ItemLookup, unitCode: string) {
    const unit = selectedUnit(item, unitCode);
    return unit?.last_pur_price || 0;
  }

  async function refreshLinePrice(lineId: number, itemCode: string, unitCode: string, warehouseCode: string) {
    if (!warehouseCode) return;
    try {
      const result = await api<ItemLookup>(
        `/purchasing/lookups/items?codes=${encodeURIComponent(itemCode)}&warehouse_code=${encodeURIComponent(warehouseCode)}`,
      );
      const unit = result.data[0]?.units.find(option => option.unit_code === unitCode);
      if (!unit) throw new Error(t('تعذر تحديد سعر الوحدة من Oracle', 'Oracle did not return a price for this unit'));
      setLines(current => current.map(line => line.id === lineId
        && line.itemCode === itemCode && line.unit === unitCode && line.warehouseCode === warehouseCode
        ? { ...line, unitPrice: String(unit.last_pur_price) }
        : line));
    } catch (error) {
      setLookupError(error instanceof Error ? error.message : t('تعذر تحديث سعر الصنف للمخزن', 'Could not refresh the item price for this warehouse'));
    }
  }

  function warehouseForNewLine() {
    return warehouseMode === 1 ? headerWarehouse : quickWarehouse;
  }

  function defaultLineDimensions() {
    return {
      costCenterCode: costCenterLineRequired && costCenters.some(option => String(option.code) === preferences.defaultCostCenter)
        ? preferences.defaultCostCenter
        : '',
      projectNo: projectLineRequired && projects.some(option => String(option.code) === preferences.defaultProject)
        ? preferences.defaultProject
        : '',
    };
  }

  function addItem(item: ItemLookup, focusQuickEntry = true) {
    setFormError('');
    const unitCode = item.barcode_unit || item.default_pur_unit || item.main_unit || item.unit;
    const targetWarehouse = warehouseForNewLine();
    const { costCenterCode: defaultLineCenter, projectNo: defaultLineProject } = defaultLineDimensions();
    const existing = preferences.mergeDuplicateItems && !item.requiresExpiry && linesRef.current.find(line => line.itemCode === String(item.code)
      && line.unit === unitCode && line.warehouseCode === targetWarehouse
      && line.costCenterCode === defaultLineCenter && line.projectNo === defaultLineProject);
    if (existing) {
      linesRef.current = linesRef.current.map(line => line.id === existing.id ? { ...line, quantity: String(Number(line.quantity || 0) + 1) } : line);
      setLines(linesRef.current);
      flashLine(existing.id);
      focusLine(existing.id);
      setExpiryFocusId(null);
      setItemQuery('');
      setQuickOpen(false);
      if (focusQuickEntry) quickInput.current?.focus();
      return existing.id;
    }
    const id = Date.now();
    linesRef.current = [...linesRef.current, {
      ...blankLine(id),
      itemCode: String(item.code),
      unit: unitCode,
      unitPrice: String(priceFor(item, unitCode)),
      warehouseCode: targetWarehouse,
      costCenterCode: defaultLineCenter,
      projectNo: defaultLineProject,
    }];
    setLines(linesRef.current);
    flashLine(id);
    setItemQuery('');
    setQuickOpen(false);
    if (item.requiresExpiry) setExpiryFocusId(id);
    else {
      setExpiryFocusId(null);
      if (focusQuickEntry) window.setTimeout(() => quickInput.current?.focus(), 0);
    }
    return id;
  }

  function selectItem(line: PurchaseLineInput, itemCode: string) {
    const item = itemFor(itemCode);
    const unit = item?.default_pur_unit || item?.main_unit || item?.unit || '';
    updateLine(line.id, { itemCode, unit, unitPrice: '', expireDate: '' });
    if (item) void refreshLinePrice(line.id, itemCode, unit, line.warehouseCode);
    if (item?.requiresExpiry) setExpiryFocusId(line.id);
    else setExpiryFocusId(null);
  }

  function setPending(next: PendingScan | null) {
    pendingRef.current = next;
    setPendingState(next);
  }

  function isValidScan(scan: PendingScan) {
    return Boolean(scan.draft.unit) && Number(scan.draft.quantity) > 0 && scan.draft.unitPrice !== '' && Number(scan.draft.unitPrice) >= 0;
  }

  // Moves the pending item into the document lines. Nothing is written to Oracle here.
  function commitScan(scan: PendingScan) {
    const newId = Date.now();
    const draft = scan.draft;
    const itemCode = String(scan.item.code);
    const current = linesRef.current;
    // A different price stays on its own line so that the edit is not lost.
    const existing = preferences.mergeDuplicateItems && !scan.item.requiresExpiry && current.find(line => line.itemCode === itemCode
      && line.unit === draft.unit && line.warehouseCode === draft.warehouseCode && Number(line.unitPrice) === Number(draft.unitPrice)
      && line.costCenterCode === draft.costCenterCode && line.projectNo === draft.projectNo);
    linesRef.current = existing
      ? current.map(line => line.id === existing.id ? {
        ...line,
        quantity: String(Number(line.quantity || 0) + Number(draft.quantity)),
        discountAmount: String(Number(line.discountAmount || 0) + Number(draft.discountAmount || 0)),
      } : line)
      : [...current, { ...draft, id: newId, itemCode }];
    setLines(linesRef.current);
    flashLine(existing ? existing.id : newId);
    if (existing) focusLine(existing.id);
  }

  function holdScan(item: ItemLookup, barcode: string) {
    const unit = item.barcode_unit || item.default_pur_unit || item.main_unit || item.unit;
    const warehouseCode = warehouseForNewLine();
    const previous = pendingRef.current;
    if (previous?.editing) throw new Error(t('أكمل تعديل الصنف الحالي ثم اعتمده', 'Finish editing the current item and add it first'));
    if (previous && preferences.mergeDuplicateItems && !item.requiresExpiry && String(previous.item.code) === String(item.code)
      && previous.draft.unit === unit) {
      setPending({ ...previous, draft: { ...previous.draft, quantity: String(Number(previous.draft.quantity || 0) + 1) } });
      return;
    }
    if (previous) {
      if (!isValidScan(previous)) throw new Error(t('أكمل الكمية والسعر للصنف الحالي', 'Complete the quantity and price of the current item'));
      commitScan(previous);
    }
    setPending({ item, barcode, editing: false, draft: {
      unit, quantity: '1', unitPrice: String(priceFor(item, unit)), discountAmount: '0', warehouseCode, expireDate: '', ...defaultLineDimensions(),
    } });
  }

  function editScan(patch: Partial<ScanDraft>) {
    const scan = pendingRef.current;
    if (!scan) return;
    const price = patch.unit ? { unitPrice: String(priceFor(scan.item, patch.unit)) } : {};
    setPending({ ...scan, editing: true, draft: { ...scan.draft, ...patch, ...price } });
  }

  function closeScanner() {
    setPending(null);
    setClosingScanner(false);
    setScannerOpen(false);
  }

  function confirmScan() {
    const scan = pendingRef.current;
    if (!scan) return;
    if (!isValidScan(scan)) { window.alert(t('أكمل الوحدة والكمية والسعر', 'Complete the unit, quantity and price')); return; }
    commitScan(scan);
    if (closingScanner) closeScanner();
    else setPending(null);
  }

  function discardScan() {
    if (closingScanner) closeScanner();
    else setPending(null);
  }

  async function addBarcode(code: string, source: BarcodeSource) {
    try {
      const result = await api<ItemLookup>(`/purchasing/lookups/items/barcode/${encodeURIComponent(code)}?warehouse_code=${encodeURIComponent(activeWarehouse)}`);
      const item = result.data[0];
      if (!item) throw new Error(t('لم يتم العثور على الصنف بهذا الباركود', 'No item matches this barcode'));
      setItems(current => [...new Map([...current, item].map(option => [String(option.code), option])).values()]);
      if (source === 'camera') {
        holdScan(item, code);
      } else if (preferences.pauseAtQuantityAndPrice) {
        const lineId = addItem(item, false);
        clearFocusReturnTimer();
        pendingScanFocus.current = { lineId };
        postEditScan.current = { lineId, source };
      } else {
        addItem(item);
      }
      playBarcodeFeedback(true);
      return { name: item.name, requiresExpiry: item.requiresExpiry };
    } catch (error) {
      playBarcodeFeedback(false);
      throw error;
    }
  }

  // Camera and external reader share one queue: scans are handled in order.
  function queueScan(code: string, source: BarcodeSource) {
    const result = scanQueue.current.then(() => addBarcodeRef.current!(code, source));
    scanQueue.current = result.catch(() => undefined);
    return result;
  }
  addBarcodeRef.current = addBarcode;

  function readExternal(code: string) {
    prepareBarcodeAudio();
    setLookupError('');
    void queueScan(code, 'keyboard').catch(error => {
      setLookupError(`${code}: ${error instanceof Error ? error.message : t('تعذر البحث عن الصنف بالباركود', 'Could not find the item by barcode')}`);
    });
  }

  // External reader while no field has focus: fast keystrokes ending with Enter.
  const readExternalRef = useRef(readExternal);
  readExternalRef.current = readExternal;
  useEffect(() => {
    if (scannerOpen) return;
    let buffer = '';
    let lastKey = 0;
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest('input, textarea, select') || event.ctrlKey || event.altKey || event.metaKey) { buffer = ''; return; }
      const now = Date.now();
      if (now - lastKey > 80) buffer = '';
      lastKey = now;
      if (event.key === 'Enter') {
        if (buffer.length >= 4) { event.preventDefault(); readExternalRef.current(buffer); }
        buffer = '';
      } else if (event.key.length === 1) buffer += event.key;
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [scannerOpen]);

  // Closing loses the entries, so ask first when anything was entered.
  function requestClose() {
    if ((edited.current || lines.length) && !window.confirm(t('لم يتم حفظ المستند. هل تريد الخروج وفقدان البيانات المدخلة؟', 'This document is not saved. Leave and lose what you entered?'))) return;
    onClose();
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError('');
    if (saveBlocked) return;
    if (activityRequired && !documentActivityNo) { setFormError(t('اختر النشاط المناسب للمستند', 'Select the document activity')); return; }
    if (!isRequest && !supplier) { setFormError(t('اختر المورد من نتائج البحث أولاً', 'Select a supplier from the search results')); return; }
    if (costCenterHeaderRequired && !costCenter) { setFormError(t('اختر مركز التكلفة', 'Select a cost center')); return; }
    if (projectHeaderRequired && !projectNo) { setFormError(t('اختر المشروع', 'Select a project')); return; }
    if (costCenterLineRequired && lines.some(line => !line.costCenterCode)) {
      setFormError(t('اختر مركز التكلفة لكل بند', 'Select a cost center for every line')); return;
    }
    if (projectLineRequired && lines.some(line => !line.projectNo)) {
      setFormError(t('اختر المشروع لكل بند', 'Select a project for every line')); return;
    }
    if (lines.some(line => itemFor(line.itemCode)?.requiresExpiry && !line.expireDate)) {
      const firstMissing = lines.find(line => itemFor(line.itemCode)?.requiresExpiry && !line.expireDate);
      if (firstMissing) setExpiryFocusId(firstMissing.id);
      setFormError(t('أدخل تاريخ الانتهاء المطلوب لكل صنف', 'Enter the required expiry date for each item'));
      return;
    }
    if (lines.some(line => line.expireDate && line.expireDate <= documentDate)) {
      setFormError(t('يجب أن يكون تاريخ الانتهاء بعد تاريخ المستند', 'Expiry date must be after the document date'));
      return;
    }
    if (!lines.length || lines.some(line => !line.itemCode || !line.unit || !line.warehouseCode || line.unitPrice === ''
      || !Number.isFinite(Number(line.quantity)) || Number(line.quantity) <= 0
      || !Number.isFinite(Number(line.unitPrice)) || Number(line.unitPrice) < 0)) {
      setFormError(t('أكمل الصنف والوحدة والسعر والمخزن لكل بند', 'Complete the item, unit, price and warehouse on every line'));
      return;
    }
    if (!window.confirm(isRequest
      ? t('سيُحفظ طلب الشراء في Oracle. هل تريد المتابعة؟', 'This purchase request will be saved in Oracle. Continue?')
      : t('سيُرسل الأمر إلى Oracle للحفظ والإحالة للاعتماد. هل تريد المتابعة؟', 'This order will be saved in Oracle and submitted for approval. Continue?'))) return;
    setSubmitting(true);
    try {
      const payload = {
        type: Number(documentType),
        activity_no: activityRequired ? documentActivityNo : activityNo,
        date: documentDate,
        supplier_code: supplier?.code,
        currency,
        description,
        ...(isRequest && warehouseMode === 1 ? { header_warehouse_code: Number(headerWarehouse) } : {}),
        ...(costCenter ? { cost_center_code: costCenter } : {}),
        ...(projectNo ? { project_no: projectNo } : {}),
        ...(!isRequest ? { tax_type: taxType === '' ? null : Number(taxType) } : {}),
        lines: lines.map(line => ({
          item_code: line.itemCode,
          unit: line.unit,
          quantity: Number(line.quantity),
          unit_price: Number(line.unitPrice),
          discount_amount: Number(line.discountAmount),
          warehouse_code: Number(line.warehouseCode),
          ...(line.costCenterCode ? { cost_center_code: line.costCenterCode } : {}),
          ...(line.projectNo ? { project_no: line.projectNo } : {}),
          expire_date: line.expireDate || null,
        })),
      };
      const endpoint = isRequest ? '/purchasing/requests' : '/purchasing/orders';
      const result = await api<Record<string, unknown>>(endpoint, { method: 'POST', body: JSON.stringify(payload) });
      const created = result.data[0];
      const docNo = Number(created?.[isRequest ? 'req_no' : 'po_no']);
      const docSer = Number(created?.[isRequest ? 'req_ser' : 'po_ser']);
      if (!Number.isSafeInteger(docNo) || !Number.isSafeInteger(docSer)) throw new Error(t('لم يُرجع Oracle رقم المستند بعد الحفظ', 'Oracle did not return the saved document number'));
      if (!result.token || !result.session) throw new Error(t('تعذر تحديث الجلسة بعد الحفظ', 'Could not refresh the session after saving'));
      await onCreated({
        kind: mode, doc_no: docNo, doc_ser: docSer, warning: String(created?.warning || ''),
        token: result.token, session: result.session as ActivitySession,
      });
    } catch (error) {
      setFormError(error instanceof Error ? error.message : t('تعذر حفظ المستند', 'Could not save document'));
    } finally { setSubmitting(false); }
  }

  const title = isRequest ? t('طلب شراء', 'Purchase request') : t('أمر شراء', 'Purchase order');
  const dateLabel = isRequest ? t('تاريخ الطلب', 'Request date') : t('تاريخ الأمر', 'Order date');

  return (
    <div className="modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget && !submitting && !scannerOpen) requestClose(); }}>
      <section className="lookup-modal create-order-dialog" role="dialog" aria-modal="true" aria-labelledby="create-document-title" onChangeCapture={() => { edited.current = true; }}>
        <div className="modal-heading">
          <div><span className="eyebrow"><span className="eyebrow-line" />{t('المشتريات', 'PURCHASING')}</span><h2 id="create-document-title">{t(`إنشاء ${title}`, `Create ${title.toLowerCase()}`)}</h2></div>
          <button type="button" className="icon-button" onClick={requestClose} disabled={submitting || scannerOpen} aria-label={t('إغلاق', 'Close')}><X size={18} /></button>
        </div>
        {lookupBusy && <div className="po-form-status">{t('جارٍ تحميل القوائم من Oracle…', 'Loading Oracle lookups…')}</div>}
        {lookupError && <div className="login-error" role="alert">{lookupError}</div>}
        {activityRequired && !lookupBusy && !settingsBusy && !activities.length && <div className="login-error" role="alert">{t('لا توجد أنشطة فعّالة متاحة للمستخدم؛ لا يمكن الحفظ.', 'No active activities are available to this user; saving is disabled.')}</div>}
        {!lookupBusy && !settingsBusy && (costCenterHeaderRequired || costCenterLineRequired) && !costCenters.length && <div className="login-error" role="alert">{t('مركز التكلفة إلزامي، لكن لا توجد مراكز متاحة للمستخدم؛ لا يمكن الحفظ.', 'A cost center is required, but no available centers were returned; saving is disabled.')}</div>}
        {!lookupBusy && !settingsBusy && (projectHeaderRequired || projectLineRequired) && !projects.length && <div className="login-error" role="alert">{t('المشروع إلزامي، لكن لا توجد مشاريع متاحة للمستخدم؛ لا يمكن الحفظ.', 'A project is required, but no available projects were returned; saving is disabled.')}</div>}
        {!lookupBusy && !settingsBusy && !isRequest && vatRequired && !taxes.length && <div className="login-error" role="alert">{t('الضريبة مفعلة لهذا التاريخ، لكن لا توجد طريقة ضريبة متاحة؛ لا يمكن الحفظ.', 'VAT is enabled for this date, but no tax type is available; saving is disabled.')}</div>}
        {!lookupBusy && (
          <form className="po-form" onSubmit={submit}>
            <div className="po-form-grid">
              <label>{t('نوع المستند', 'Document type')}<select required value={documentType} onChange={event => setDocumentType(event.target.value)}><option value="">{t('اختر النوع', 'Select a type')}</option>{types.map(option => <option key={String(option.code)} value={option.code}>{option.code} · {option.name}</option>)}</select></label>
              {activityRequired && <label>{t('النشاط', 'Activity')}<select required value={documentActivityNo} onChange={event => setDocumentActivityNo(event.target.value)}><option value="">{t('اختر النشاط', 'Select activity')}</option>{activities.map(option => <option key={String(option.code)} value={option.code}>{option.code} · {option.name}</option>)}</select></label>}
              {!isRequest && <label>{t('نوع الشراء', 'Purchase type')}<input readOnly value={t('محلي', 'Local')} /></label>}
              {costCenterHeaderRequired && <label>{t('مركز التكلفة', 'Cost center')}<select required value={costCenter} onChange={event => setCostCenter(event.target.value)}><option value="">{t('اختر مركز التكلفة', 'Select a cost center')}</option>{costCenters.map(option => <option key={String(option.code)} value={option.code}>{option.code} · {option.name}</option>)}</select></label>}
              {projectHeaderRequired && <label>{t('المشروع', 'Project')}<select required value={projectNo} onChange={event => setProjectNo(event.target.value)}><option value="">{t('اختر المشروع', 'Select a project')}</option>{projects.map(option => <option key={String(option.code)} value={option.code}>{option.code} · {option.name}</option>)}</select></label>}
              {!isRequest && <label>{t('طريقة احتساب الضريبة', 'Tax calculation type')}<select required={vatRequired} value={taxType} onChange={event => setTaxType(event.target.value)}><option value="">{t(vatRequired ? 'اختر طريقة الضريبة' : 'بدون ضريبة', vatRequired ? 'Select tax type' : 'No tax')}</option>{taxes.map(option => <option key={String(option.code)} value={option.code}>{option.code} · {option.name}</option>)}</select></label>}
              <label>{dateLabel}<input type="date" required value={documentDate} onChange={event => setDocumentDate(event.target.value)} /></label>
              <label>{t('العملة', 'Currency')}<select required value={currency} onChange={event => setCurrency(event.target.value)}><option value="">{t('اختر العملة', 'Select a currency')}</option>{currencies.map(option => <option key={String(option.code)} value={option.code}>{option.code} · {option.name}</option>)}</select></label>
              {warehouseMode === 1 && <label>{t('المخزن المطلوب', 'Requested warehouse')}<select required value={headerWarehouse} onChange={event => { setHeaderWarehouse(event.target.value); setQuickWarehouse(event.target.value); setLines(current => current.map(line => ({ ...line, warehouseCode: event.target.value }))); }}><option value="">{t('اختر المخزن', 'Select warehouse')}</option>{warehouses.map(option => <option key={String(option.code)} value={option.code}>{option.code} · {option.name}</option>)}</select></label>}
              <label className="po-supplier-field">{t('المورد', 'Supplier')}{isRequest && <small className="po-hint">{t('اختياري', 'Optional')}</small>}
                <span className="search-box po-supplier-search"><Search size={16} /><input value={supplierSearch} onChange={event => { setSupplier(null); setSupplierSearch(event.target.value); }} placeholder={t('ابحث برمز المورد أو اسمه', 'Search supplier code or name')} autoComplete="off" /></span>
                {supplierBusy && <small className="po-hint">{t('جارٍ البحث…', 'Searching…')}</small>}
                {supplier && <small className="po-selected">{supplier.code} · {supplier.name}</small>}
                {!supplier && supplierOptions.length > 0 && <div className="po-suggestions">{supplierOptions.map(option => <button type="button" key={String(option.code)} onClick={() => { setSupplier(option); setSupplierSearch(`${option.code} — ${option.name}`); setSupplierOptions([]); }}><b>{option.name}</b><small>{option.code}</small></button>)}</div>}
              </label>
              <label className="po-description-field">{t('الوصف', 'Description')}<input maxLength={500} value={description} onChange={event => setDescription(event.target.value)} /></label>
            </div>

            <div className="po-lines-heading"><h3>{isRequest ? t('بنود الطلب', 'Request lines') : t('بنود الأمر', 'Order lines')}</h3><button type="button" className="secondary-button" onClick={() => { setLines(current => [...current, { ...blankLine(Date.now()), warehouseCode: warehouseForNewLine(), ...defaultLineDimensions() }]); }}><Plus size={15} />{t('إضافة بند يدوي', 'Add line')}</button></div>
            <div className="quick-entry-wrap">
              <label className="quick-entry-search">{t('إضافة صنف سريعًا', 'Quick item entry')}<span className="search-box"><Search size={16} /><input ref={quickInput} value={itemQuery} onFocus={() => setQuickOpen(true)} onChange={event => { setItemQuery(event.target.value); setQuickOpen(true); }} onKeyDown={event => {
                if (event.key !== 'Enter') return;
                event.preventDefault();
                const query = itemQuery.trim();
                if (!query) return;
                if (/^\d{6,64}$/.test(query) || filteredItems[0]?.barcode_unit) {
                  prepareBarcodeAudio();
                  setItemQuery('');
                  setQuickOpen(false);
                  readExternal(query);
                } else if (filteredItems[0]) {
                  addItem(filteredItems[0]);
                  setItemQuery('');
                  setQuickOpen(false);
                }
              }} placeholder={t('رمز الصنف أو اسمه أو الباركود', 'Item code, name or barcode')} autoComplete="off" /></span></label>
              {warehouseMode !== 1 && <label>{t('مخزن الإدخال', 'Entry warehouse')}<select value={quickWarehouse} onChange={event => setQuickWarehouse(event.target.value)}><option value="">{t('اختر المخزن', 'Select warehouse')}</option>{warehouses.map(option => <option key={String(option.code)} value={option.code}>{option.code} · {option.name}</option>)}</select></label>}
              <button type="button" className="secondary-button scanner-trigger" onClick={() => { prepareBarcodeAudio(); setScannerOpen(true); }} title={t('فتح قارئ الباركود', 'Open barcode scanner')}><Barcode size={17} />{t('مسح', 'Scan')}</button>
              {quickOpen && itemQuery.trim() && <div className="quick-suggestions">{itemSearchBusy && <div className="po-hint">{t('جارٍ البحث…', 'Searching…')}</div>}{filteredItems.slice(0, 8).map(item => <button type="button" key={String(item.code)} onMouseDown={event => event.preventDefault()} onClick={() => addItem(item)}><b>{item.name}</b><small>{item.code} · {item.default_pur_unit || item.main_unit}</small></button>)}{!itemSearchBusy && !filteredItems.length && <div className="po-hint">{t('لا توجد أصناف مطابقة', 'No matching items')}</div>}</div>}
            </div>

            <div className="po-lines">
              {lines.map((line, index) => {
                const item = itemFor(line.itemCode);
                const requiresExpiry = Boolean(item?.requiresExpiry);
                const gross = Number(line.quantity || 0) * Number(line.unitPrice || 0);
                const net = Math.max(0, gross - Number(line.discountAmount || 0));
                const selectedWarehouse = warehouses.find(option => String(option.code) === line.warehouseCode);
                return <div className={`po-line-row ${flashLineId === line.id ? 'po-line-flash' : ''}`} key={line.id} data-line-id={line.id}>
                  <div className="po-line-title"><b>{t(`بند ${index + 1}`, `Line ${index + 1}`)}</b><button type="button" className="row-more" aria-label={t('حذف البند', 'Remove line')} disabled={lines.length === 1} onClick={() => removeLine(line.id)}><Trash2 size={15} /></button></div>
                  <label>{t('الصنف', 'Item')}<select required value={line.itemCode} onChange={event => selectItem(line, event.target.value)}><option value="">{t('اختر الصنف', 'Select item')}</option>{items.map(option => <option key={String(option.code)} value={option.code}>{option.code} · {option.name}</option>)}</select></label>
                  <label>{t('الوحدة', 'Unit')}<select required value={line.unit} disabled={!item} onChange={event => { const unitCode = event.target.value; updateLine(line.id, { unit: unitCode, unitPrice: '' }); void refreshLinePrice(line.id, line.itemCode, unitCode, line.warehouseCode); }}><option value="">—</option>{item?.units.map(unit => <option key={unit.unit_code} value={unit.unit_code}>{unit.unit_name}</option>)}</select></label>
                  {costCenterLineRequired && <label>{t('مركز التكلفة', 'Cost center')}<select required value={line.costCenterCode} onChange={event => updateLine(line.id, { costCenterCode: event.target.value })}><option value="">{t('اختر مركز التكلفة', 'Select a cost center')}</option>{costCenters.map(option => <option key={String(option.code)} value={option.code}>{option.code} · {option.name}</option>)}</select></label>}
                  {projectLineRequired && <label>{t('المشروع', 'Project')}<select required value={line.projectNo} onChange={event => updateLine(line.id, { projectNo: event.target.value })}><option value="">{t('اختر المشروع', 'Select a project')}</option>{projects.map(option => <option key={String(option.code)} value={option.code}>{option.code} · {option.name}</option>)}</select></label>}
                  <label>{t('الكمية', 'Quantity')}<input ref={element => { if (element) quantityInputs.current.set(line.id, element); else quantityInputs.current.delete(line.id); }} required type="number" min="0.000001" step="any" value={line.quantity} onFocus={() => pauseBarcodeFocusReturn(line.id)} onChange={event => { updateLine(line.id, { quantity: event.target.value }); scheduleBarcodeFocusReturn(line.id); }} /></label>
                  <label>{t('سعر الوحدة', 'Unit price')}<input required type="number" min="0" step="any" value={line.unitPrice} onFocus={() => pauseBarcodeFocusReturn(line.id)} onChange={event => { updateLine(line.id, { unitPrice: event.target.value }); scheduleBarcodeFocusReturn(line.id); }} /></label>
                  {!isRequest && <label>{t('الخصم', 'Discount')}<input type="number" min="0" step="any" max={gross} value={line.discountAmount} onChange={event => updateLine(line.id, { discountAmount: event.target.value })} /></label>}
                  <label className={requiresExpiry ? 'expiry-required' : 'expiry-disabled'}>{t('تاريخ الانتهاء', 'Expiry date')}{requiresExpiry && <small>{t('مطلوب', 'Required')}</small>}<input ref={element => { if (element) expiryInputs.current.set(line.id, element); else expiryInputs.current.delete(line.id); }} required={requiresExpiry} disabled={!requiresExpiry} type="date" min={dateAfter(documentDate)} value={line.expireDate} onBlur={event => { if (requiresExpiry && (!event.currentTarget.value || event.currentTarget.value <= documentDate)) event.currentTarget.focus(); }} onChange={event => { updateLine(line.id, { expireDate: event.target.value }); if (event.target.value > documentDate) { setExpiryFocusId(null); window.setTimeout(() => quickInput.current?.focus(), 0); } }} />{!requiresExpiry && <small>{t('غير مطلوب', 'Not required')}</small>}</label>
                  {warehouseMode === 1
                    ? <label>{t('المخزن', 'Warehouse')}<input readOnly required value={selectedWarehouse ? `${selectedWarehouse.code} · ${selectedWarehouse.name}` : ''} placeholder={t('يحدد من رأس المستند', 'Set in document header')} /></label>
                    : <label>{t('المخزن', 'Warehouse')}<select required value={line.warehouseCode} onChange={event => { const warehouseCode = event.target.value; updateLine(line.id, { warehouseCode, unitPrice: '' }); void refreshLinePrice(line.id, line.itemCode, line.unit, warehouseCode); }}><option value="">{t('اختر المخزن', 'Select warehouse')}</option>{warehouses.map(option => <option key={String(option.code)} value={option.code}>{option.code} · {option.name}</option>)}</select></label>}
                  <div className="po-line-summary"><span>{isRequest ? t('كمية مطلوبة', 'Requested quantity') : t('الضريبة يحسبها Oracle', 'Tax calculated by Oracle')}</span><strong>{net.toLocaleString()} {currency}</strong></div>
                </div>;
              })}
              {!lines.length && <div className="empty-state quick-entry-empty">{t('ابحث عن صنف لإضافته إلى المستند', 'Search for an item to add it to the document')}</div>}
            </div>
            <div className="po-total"><span>{t('الإجمالي التقديري', 'Estimated total')}</span><strong>{total.toLocaleString()} {currency}</strong></div>
            {formError && <div className="login-error" role="alert">{formError}</div>}
            {saveBlocked && <div className="login-error" role="alert">{isArabic ? 'أُلغيت صلاحية الإضافة. بياناتك ما زالت ظاهرة، لكن لا يمكن حفظها.' : 'Add permission was revoked. Your entries are still shown but cannot be saved.'}</div>}<div className="po-form-actions"><button type="button" className="secondary-button" onClick={requestClose} disabled={submitting || scannerOpen}>{t('إلغاء', 'Cancel')}</button><button type="submit" className="primary-button" disabled={saveBlocked || submitting || lookupBusy || settingsBusy || !settingsReady || (activityRequired && !activities.length) || ((costCenterHeaderRequired || costCenterLineRequired) && !costCenters.length) || ((projectHeaderRequired || projectLineRequired) && !projects.length) || (!isRequest && vatRequired && !taxes.length) || !types.length || !currencies.length || !warehouses.length}>{submitting ? t('جارٍ الإرسال…', 'Submitting…') : isRequest ? t('حفظ طلب الشراء', 'Save purchase request') : t('حفظ وإرسال للاعتماد', 'Save and submit for approval')}</button></div>
          </form>
        )}
      </section>
      {scannerOpen && <Suspense fallback={<div className="modal-backdrop scanner-backdrop"><div className="scanner-loading">{t('جارٍ تحميل قارئ الباركود…', 'Loading barcode scanner…')}</div></div>}><BarcodeScannerModal pauseSeconds={preferences.scanPauseSeconds} autoResume={preferences.autoResumeScan} isArabic={isArabic} paused={Boolean(pending?.editing) || closingScanner} onClose={() => pendingRef.current ? setClosingScanner(true) : closeScanner()} onDetected={code => queueScan(code, 'camera')}>
      {pending && <ScanItemCard isArabic={isArabic} name={pending.item.name} code={String(pending.item.code)} barcode={pending.barcode} draft={pending.draft} units={pending.item.units}
        warehouses={warehouseMode === 1 ? undefined : warehouses} costCenters={costCenterLineRequired ? costCenters : undefined} projects={projectLineRequired ? projects : undefined}
        showDiscount={!isRequest} requiresExpiry={pending.item.requiresExpiry} minExpiry={dateAfter(documentDate)} closing={closingScanner}
        onEdit={editScan} onConfirm={confirmScan} onDiscard={discardScan} onBack={() => setClosingScanner(false)} />}
    </BarcodeScannerModal></Suspense>}
    </div>
  );
}