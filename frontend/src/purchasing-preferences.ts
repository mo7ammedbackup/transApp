export type PurchasingPreferences = {
  mergeDuplicateItems: boolean;
  pauseAtQuantityAndPrice: boolean;
  scanPauseSeconds: number;
  autoResumeScan: boolean;
  highlightLastItem: boolean;
  focusExistingItem: boolean;
  defaultWarehouse: string;
  defaultCurrency: string;
  defaultCostCenter: string;
  defaultActivity: string;
  defaultProject: string;
  defaultTaxType: string;
};

const STORAGE_KEY = 'erp-purchasing-preferences';

export const emptyPurchasingPreferences: PurchasingPreferences = {
  mergeDuplicateItems: true,
  pauseAtQuantityAndPrice: false,
  scanPauseSeconds: 3,
  autoResumeScan: true,
  highlightLastItem: true,
  focusExistingItem: true,
  defaultWarehouse: '',
  defaultCurrency: '',
  defaultCostCenter: '',
  defaultActivity: '',
  defaultProject: '',
  defaultTaxType: '',
};

export function loadPurchasingPreferences(): PurchasingPreferences {
  try {
    const stored = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null') as Partial<PurchasingPreferences> | null;
    return {
      ...emptyPurchasingPreferences,
      ...stored,
      // A saved choice wins; merging is on only when nothing was saved.
      mergeDuplicateItems: stored?.mergeDuplicateItems !== false,
      scanPauseSeconds: typeof stored?.scanPauseSeconds === 'number' && stored.scanPauseSeconds >= 1 && stored.scanPauseSeconds <= 30 ? stored.scanPauseSeconds : 3,
      autoResumeScan: stored?.autoResumeScan !== false,
      highlightLastItem: stored?.highlightLastItem !== false,
      focusExistingItem: stored?.focusExistingItem !== false,
      pauseAtQuantityAndPrice: stored?.pauseAtQuantityAndPrice === true,
      defaultWarehouse: typeof stored?.defaultWarehouse === 'string' ? stored.defaultWarehouse : '',
      defaultCurrency: typeof stored?.defaultCurrency === 'string' ? stored.defaultCurrency : '',
      defaultCostCenter: typeof stored?.defaultCostCenter === 'string' ? stored.defaultCostCenter : '',
      defaultActivity: typeof stored?.defaultActivity === 'string' ? stored.defaultActivity : '',
      defaultProject: typeof stored?.defaultProject === 'string' ? stored.defaultProject : '',
      defaultTaxType: typeof stored?.defaultTaxType === 'string' ? stored.defaultTaxType : '',
    };
  } catch {
    return emptyPurchasingPreferences;
  }
}

export function savePurchasingPreferences(preferences: PurchasingPreferences) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(preferences));
}
