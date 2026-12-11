const FIELD_PATTERN = /^[A-Z0-9_]{1,30}$/;
const OPERATORS = new Set(['=', '!=', '>', '<', '>=', '<=', 'LIKE', 'IN']);

export function buildSafeFilter(filters = []) {
  if (!Array.isArray(filters)) throw new Error('Filters must be an array');
  return filters.map(({ field, op, value }) => {
    const column = String(field ?? '').toUpperCase();
    const operator = String(op ?? '').toUpperCase();
    if (!FIELD_PATTERN.test(column) || !OPERATORS.has(operator)) throw new Error('Invalid filter field or operator');
    if (operator === 'IN') {
      if (!Array.isArray(value) || value.length < 1 || value.length > 100) throw new Error('IN requires 1 to 100 values');
      return `${column} IN (${value.map(literal).join(', ')})`;
    }
    return `${column} ${operator} ${literal(value)}`;
  }).join(' AND ');
}

function literal(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  if (typeof value === 'boolean') return value ? '1' : '0';
  if (value === null) return 'NULL';
  return `'${String(value).replaceAll("'", "''")}'`;
}
