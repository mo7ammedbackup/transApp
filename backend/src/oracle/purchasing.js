import { XMLParser } from 'fast-xml-parser';

const xmlParser = new XMLParser({ ignoreAttributes: true, parseTagValue: true, trimValues: true });
export const PURCHASE_REQUEST_DOC_TYPE = 40;
export const LOCAL_PURCHASE_TYPE = 1;

export class OraclePackageError extends Error {
  constructor(message, code = null) {
    super(message);
    this.name = 'OraclePackageError';
    this.code = code;
  }
}

function readField(row, name) {
  const entry = Object.entries(row).find(([key]) => key.toUpperCase() === name);
  return entry?.[1];
}

export function parseOracleLookupRows(value) {
  if (value == null || (typeof value === 'string' && !value.trim())) {
    throw new Error('Oracle lookup returned no response');
  }
  let parsed;
  try {
    if (typeof value !== 'string') parsed = value;
    else {
      const text = value.trim();
      parsed = text.startsWith('{') || text.startsWith('[') ? JSON.parse(text) : xmlParser.parse(text);
    }
  } catch {
    throw new Error('Oracle lookup returned invalid XML or JSON');
  }
  if (parsed?._Result) {
    const result = parsed._Result;
    if (Number(result._ErrNo || 0) !== 0) throw new OraclePackageError(String(result._ErrMsg || 'Oracle lookup failed'), result._ErrNo);
    throw new Error('Oracle lookup returned an unexpected response');
  }
  const rowSet = parsed?.ROWSET;
  if (rowSet == null) throw new Error('Oracle lookup returned an unexpected XML shape');
  return Object.values(rowSet).flatMap(rows => Array.isArray(rows) ? rows : [rows]).filter(row => row && typeof row === 'object');
}

export function parsePurchaseTypes(value) {
  return parseOracleLookupRows(value).map(row => {
    const label = String(readField(row, 'PR_NAME') ?? '').trim();
    const match = /^(\d+)\s*-\s*(.*)$/.exec(label);
    if (!match) throw new Error('Oracle purchase type response is missing its type code');
    return { code: Number(match[1]), name: match[2].trim() };
  });
}

export function parseSuppliers(value) {
  return parseOracleLookupRows(value).map(row => ({
    code: String(readField(row, 'V_CODE') ?? '').trim(),
    name: String(readField(row, 'V_NAME') ?? '').trim(),
  })).filter(row => row.code && row.name);
}

export function parseItems(value) {
  return parseOracleLookupRows(value).map(row => ({
    code: String(readField(row, 'I_CODE') ?? '').trim(),
    name: String(readField(row, 'I_NAME') ?? '').trim(),
    unit: String(readField(row, 'UNIT') ?? '').trim(),
  })).filter(row => row.code && row.unit);
}

export function normalizePurchaseItemRows(rows, prices = new Map(), language = 1) {
  const items = new Map();
  for (const [codeValue, arabicName, englishName, expiryValue, unitValue, sizeValue, mainValue, purchaseValue, barcodeValue, barcodeMatchValue] of rows) {
    const code = String(codeValue ?? '').trim();
    const unitCode = String(unitValue ?? '').trim();
    if (!code || !unitCode) continue;
    const item = items.get(code) || {
      code,
      name: String(language === 1 ? arabicName || englishName : englishName || arabicName).trim(),
      item_name_ar: String(arabicName ?? '').trim(),
      item_name_en: String(englishName ?? '').trim(),
      unit: '',
      main_unit: '',
      default_pur_unit: '',
      barcode_unit: '',
      last_pur_price: 0,
      requiresExpiry: Number(expiryValue) === 1,
      use_exp_date: Number(expiryValue) === 1 ? 1 : 0,
      units: [],
    };
    const unit = {
      unit_code: unitCode,
      unit_name: unitCode,
      pack_size: Number(sizeValue) || 1,
      is_purchase_unit: Number(purchaseValue) === 1,
      is_main_unit: Number(mainValue) === 1,
      last_pur_price: prices.get(`${code}\u0000${unitCode}`) || 0,
      barcode: String(barcodeValue ?? ''),
      barcode_match_priority: Number(barcodeMatchValue) || 0,
      matched_barcode: Number(barcodeMatchValue) > 0,
    };
    item.units.push(unit);
    if (unit.is_main_unit) item.main_unit = unitCode;
    if (unit.is_purchase_unit && !item.default_pur_unit) item.default_pur_unit = unitCode;
    items.set(code, item);
  }
  return [...items.values()].map(item => {
    const mainUnit = item.main_unit || item.units[0]?.unit_code || '';
    const defaultUnit = item.default_pur_unit || mainUnit;
    const barcodeUnit = item.units
      .filter(unit => unit.matched_barcode)
      .sort((left, right) => right.barcode_match_priority - left.barcode_match_priority)[0];
    const selectedUnit = barcodeUnit || item.units.find(unit => unit.unit_code === defaultUnit);
    return {
      ...item,
      unit: mainUnit,
      main_unit: mainUnit,
      default_pur_unit: defaultUnit,
      barcode_unit: barcodeUnit?.unit_code || '',
      last_pur_price: selectedUnit?.last_pur_price || 0,
    };
  });
}

export function parseWarehouses(value) {
  return parseOracleLookupRows(value).map(row => ({
    code: Number(readField(row, 'W_CODE')),
    name: String(readField(row, 'W_NAME') ?? '').trim(),
  })).filter(row => Number.isSafeInteger(row.code) && row.code > 0);
}

export function parseCurrencies(value, language) {
  return parseOracleLookupRows(value).map(row => ({
    code: String(readField(row, 'CUR_CODE') ?? '').trim(),
    name: String(readField(row, language === 1 ? 'CUR_NAME' : 'CUR_E_NAME') ?? '').trim(),
  })).filter(row => row.code).map(row => ({ ...row, name: row.name || row.code }));
}

export function parseTaxTypes(value, language) {
  if (value == null || (typeof value === 'string' && !value.trim())) return [];
  return parseOracleLookupRows(value).map(row => ({
    code: Number(readField(row, 'CLC_TYP_NO_TAX')),
    name: String(readField(row, language === 1 ? 'CLC_TYP_L_NM' : 'CLC_TYP_F_NM') ?? '').trim(),
  })).filter(row => Number.isSafeInteger(row.code) && row.code >= 0).map(row => ({
    ...row, name: row.name || String(row.code),
  }));
}

export function escapeXml(value) {
  const text = String(value ?? '');
  for (const character of text) {
    const codePoint = character.codePointAt(0);
    if (codePoint === undefined || (codePoint < 0x20 && ![0x09, 0x0a, 0x0d].includes(codePoint)) || (codePoint >= 0xd800 && codePoint <= 0xdfff)) {
      throw new TypeError('XML values cannot contain invalid control characters');
    }
  }
  return text.replace(/[<>&"']/g, character => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&apos;',
  })[character]);
}

function xmlElement(name, value) {
  return `<${name}>${escapeXml(value)}</${name}>`;
}

function formatAmount(value) {
  return Number(value).toFixed(6).replace(/\.?0+$/, '');
}

export function buildPurchaseOrderXml(order, session, vendorName, currencyRate, externalSerial, oracleDate = order.date) {
  const lineGross = order.lines.reduce((sum, line) => sum + line.quantity * line.unitPrice, 0);
  const discounts = order.lines.reduce((sum, line) => sum + line.discountAmount, 0);
  const warehouseCode = order.lines[0]?.warehouseCode ?? '';
  const header = {
    SYS_NO: 3,
    PO_NO: '',
    PO_SER: '',
    PO_DATE: oracleDate,
    PO_TYPE: order.type,
    PUR_TYPE: LOCAL_PURCHASE_TYPE,
    CUR_CODE: order.currency,
    CUR_RATE: currencyRate,
    V_CODE: order.supplierCode,
    V_NAME: vendorName,
    PO_DESC: order.description,
    CC_CODE: order.costCenterCode || '',
    PJ_NO: order.projectNo || '',
    ACTV_NO: session.activity_no,
    W_CODE: warehouseCode,
    BILL_NO_V_CODE: '',
    BILL_DATE_V_CODE: '',
    BILL_WITHOUT_AUTO_OTHR_AMT: 0,
    CLC_TYP_NO_TAX: order.taxType ?? '',
    CALC_VAT_AMT_TYP: '',
    CLC_VAT_PRICE_TYP: '',
    VAT_AMT: 0,
    PO_AMT: formatAmount(lineGross),
    DOC_SER_EXTRNL: externalSerial,
    DOC_NO_EXTRNL: '',
    DISC_AMY: formatAmount(discounts),
    DISC_AMT_DTL: formatAmount(discounts),
    DISC_AMT_MST: 0,
    SRVC_BILL: 0,
    REF_NO: '',
    CMP_NO: session.comp_no,
    BRN_NO: session.brn_no,
    BRN_YEAR: session.year,
    BRN_USR: session.usr_no,
    AD_TRMNL_NM: 'ERP-PLATFORM',
    AD_U_ID: session.usr_no,
    AD_DATE: '',
  };
  const details = order.lines.map((line, index) => {
    const fields = {
      I_CODE: line.itemCode,
      ITM_UNT: line.unit,
      I_QTY: line.quantity,
      P_QTY: '',
      P_SIZE: line.packSize ?? '',
      FREE_QTY: 0,
      BATCH_NO: '',
      EXPIRE_DATE: line.expireDate || '',
      W_CODE: line.warehouseCode,
      CC_CODE: line.costCenterCode || order.costCenterCode || '',
      ACTV_NO: session.activity_no,
      PJ_NO: line.projectNo || order.projectNo || '',
      I_PRICE: line.unitPrice,
      I_PRICE_VAT: '',
      VAT_AMT: '',
      VAT_PER: '',
      DIS_AMT: formatAmount(line.discountAmount),
      DIS_AMT_DTL: formatAmount(line.discountAmount),
      DIS_AMT_DTL2: 0,
      DIS_AMT_DTL3: 0,
      DIS_AMT_MST: 0,
      DOC_TYPE_REF: '',
      DOC_NO_REF: '',
      DOC_SER_REF: '',
      DOC_SEQUENCE_REF: '',
      DIS_PER: 0,
      DIS_PER2: 0,
      DIS_PER3: 0,
      RCRD_NO: index + 1,
    };
    return `<P_ORDER_DETAIL>${Object.entries(fields).map(([name, value]) => xmlElement(name, value)).join('')}</P_ORDER_DETAIL>`;
  }).join('');

  return `<PO_ORDER><P_ORDER>${Object.entries(header).map(([name, value]) => xmlElement(name, value)).join('')}</P_ORDER>${details}</PO_ORDER>`;
}

export function buildPurchaseRequestXml(request, session, vendorName = '', externalSerial, oracleDate = request.date) {
  const warehouseCode = request.lines[0]?.warehouseCode ?? '';
  const header = {
    SYS_NO: 3,
    PR_TYPE: request.type,
    PR_NO: '',
    PR_SER: '',
    PR_DATE: oracleDate,
    W_CODE: request.headerWarehouse || warehouseCode,
    PR_DESC: request.description,
    SIDE_REQ: '',
    REQ_AVL_DATE: '',
    REF_NO: '',
    HRCHY_NO: '',
    EMP_NO: '',
    V_CODE: request.supplierCode || '',
    V_NAME: vendorName,
    CC_CODE: request.costCenterCode || '',
    PJ_NO: request.projectNo || '',
    ACTV_NO: session.activity_no,
    A_CY: request.currency,
    DOC_SER_EXTRNL: externalSerial,
    DOC_NO_EXTRNL: '',
    AD_U_ID: session.usr_no,
    AD_DATE: '',
    CMP_NO: session.comp_no,
    BRN_NO: session.brn_no,
    BRN_YEAR: session.year,
    BRN_USR: session.usr_no,
    AD_TRMNL_NM: 'ERP-PLATFORM',
  };
  const details = request.lines.map((line, index) => {
    const fields = {
      I_CODE: line.itemCode,
      ITM_UNT: line.unit,
      P_SIZE: line.packSize,
      W_CODE: line.warehouseCode,
      I_QTY: line.quantity,
      I_PRICE: line.unitPrice,
      AVL_QTY: 0,
      EXPIRE_DATE: line.expireDate || '',
      BATCH_NO: '',
      CC_CODE: line.costCenterCode || request.costCenterCode || '',
      PJ_NO: line.projectNo || request.projectNo || '',
      ACTV_NO: session.activity_no,
      RCRD_NO: index + 1,
      CMP_NO: session.comp_no,
      BRN_NO: session.brn_no,
      BRN_YEAR: session.year,
      BRN_USR: session.usr_no,
    };
    return `<P_REQUEST_DTL>${Object.entries(fields).map(([name, value]) => xmlElement(name, value)).join('')}</P_REQUEST_DTL>`;
  }).join('');

  return `<PR_REQUEST><P_REQUEST>${Object.entries(header).map(([name, value]) => xmlElement(name, value)).join('')}</P_REQUEST>${details}</PR_REQUEST>`;
}

export function parsePurchaseOrderInsertResult(value) {
  let parsed;
  try {
    const raw = String(value);
    let json = '';
    let inString = false;
    let escaped = false;
    for (const character of raw) {
      if (inString && !escaped && character.charCodeAt(0) < 0x20) {
        json += character === '\n' ? '\\n' : character === '\r' ? '\\r' : character === '\t' ? '\\t' : `\\u${character.charCodeAt(0).toString(16).padStart(4, '0')}`;
        continue;
      }
      json += character;
      if (escaped) escaped = false;
      else if (character === '\\' && inString) escaped = true;
      else if (character === '"') inString = !inString;
    }
    parsed = JSON.parse(json);
  } catch {
    throw new Error('Oracle purchase-order package returned invalid JSON');
  }
  const result = parsed?._Result;
  if (!result || typeof result !== 'object') throw new Error('Oracle purchase-order package returned an unexpected response');
  const errorCode = Number(result._ErrNo || 0);
  if (errorCode !== 0) {
    throw new OraclePackageError(String(result._ErrMsg || 'Oracle rejected the purchase order'), errorCode);
  }
  const poNo = Number(result._Doc_No);
  const poSer = Number(result._Doc_Ser);
  if (!Number.isSafeInteger(poNo) || poNo < 1 || !Number.isSafeInteger(poSer) || poSer < 1) {
    throw new Error('Oracle purchase-order package did not return a document number and serial');
  }
  return { po_no: poNo, po_ser: poSer, warning: String(result._Wrnng_Txt || '') };
}
