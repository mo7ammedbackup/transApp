import { XMLParser } from 'fast-xml-parser';

const parser = new XMLParser({ ignoreAttributes: false, parseTagValue: true });

export function parseClob(input) {
  if (input == null || input === '') return [];
  if (typeof input !== 'string') return normalize(input);
  const text = input.trim();
  if (!text) return [];
  try { return normalize(JSON.parse(text)); } catch {
    const repaired = text.replace(/}\s*{/g, '},{');
    try { return normalize(JSON.parse(repaired.startsWith('[') ? repaired : `[${repaired}]`)); } catch {
      if (text.startsWith('<')) return normalize(parser.parse(text));
      throw new Error('Oracle CLOB is neither valid JSON nor XML');
    }
  }
}

export function normalize(value) {
  if (Array.isArray(value)) return value.flatMap(normalize);
  if (value == null) return [];
  if (typeof value !== 'object') return [value];
  for (const key of ['ROWSET', 'ROW', 'GNR_DDC_TBL', 'GNR_USR_FAV_SCR', 'IAS_SLS_INVC_MST', 'IAS_SLS_RTRN_MST', 'IAS_SLS_INVC_DTL', 'IAS_SLS_RTRN_DTL']) {
    if (Object.hasOwn(value, key)) return normalize(value[key]);
  }
  return [value];
}
