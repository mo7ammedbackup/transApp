export const SCHEMA_PATTERN = /^[A-Z][A-Z0-9_]{1,29}$/;

export function resolveSchema(schema) {
  if (typeof schema !== 'string' || !SCHEMA_PATTERN.test(schema)) {
    throw new Error('Invalid target schema');
  }
  return schema;
}

export function resolveSchemaForContext(year, activityNo) {
  const fiscalYear = Number(year);
  const activity = String(activityNo ?? '').trim();
  if (!Number.isInteger(fiscalYear) || fiscalYear < 2000 || fiscalYear > 2100 || !/^[1-9]\d{0,3}$/.test(activity)) {
    throw new Error('Invalid year or activity');
  }
  return resolveSchema(`IAS${fiscalYear}${activity}`);
}
