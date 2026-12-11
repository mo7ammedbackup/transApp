import { resolveSchema } from '../security/schema.js';

const pools = new Map();
const pendingPools = new Map();
let oracleDriverInitialization;

async function loadOracleDriver() {
  if (!oracleDriverInitialization) {
    oracleDriverInitialization = import('oracledb').then(({ default: oracledb }) => {
      const clientLibDir = process.env.ORACLE_CLIENT_LIB_DIR?.trim();
      if (clientLibDir) oracledb.initOracleClient({ libDir: clientLibDir });
      return oracledb;
    });
  }
  return oracleDriverInitialization;
}

export async function getOracleDriver() {
  return loadOracleDriver();
}

export async function initializeSchemaPool(schema) {
  const safeSchema = resolveSchema(schema);
  const proxyUser = process.env.ORACLE_PROXY_USER?.trim();
  const proxyPassword = process.env.ORACLE_PROXY_PASSWORD;
  if (!proxyUser || !/^[A-Z][A-Z0-9_$#]{0,127}$/i.test(proxyUser) || !proxyPassword || !process.env.ORACLE_CONNECT_STRING) {
    throw new Error('Oracle proxy settings are incomplete');
  }
  if (pools.has(safeSchema)) return pools.get(safeSchema);
  if (pendingPools.has(safeSchema)) return pendingPools.get(safeSchema);
  const pending = (async () => {
    const oracledb = await loadOracleDriver();
    oracledb.fetchAsString = [oracledb.CLOB];
    const pool = await oracledb.createPool({
      user: `${proxyUser}[${safeSchema}]`,
      password: proxyPassword,
      connectString: process.env.ORACLE_CONNECT_STRING,
      poolMin: 0,
      poolMax: 4,
      poolIncrement: 1,
    });
    pools.set(safeSchema, pool);
    return pool;
  })();
  pendingPools.set(safeSchema, pending);
  try { return await pending; }
  finally { pendingPools.delete(safeSchema); }
}

export async function getOraclePool(schema) {
  const pool = pools.get(resolveSchema(schema));
  if (!pool) throw new Error('Oracle proxy session is not initialized');
  return pool;
}

export async function closeSchemaPool(schema) {
  const safeSchema = resolveSchema(schema);
  const pool = pools.get(safeSchema);
  if (!pool) return;
  pools.delete(safeSchema);
  await pool.close(0);
}

export async function withSchemaConnection(schema, work) {
  const safeSchema = resolveSchema(schema);
  await initializeSchemaPool(safeSchema);
  const pool = await getOraclePool(safeSchema);
  const connection = await pool.getConnection();
  let originalSchema;
  try {
    const original = await connection.execute("SELECT SYS_CONTEXT('USERENV', 'CURRENT_SCHEMA') AS CURRENT_SCHEMA FROM DUAL");
    originalSchema = original.rows?.[0]?.[0];
    await connection.execute(`ALTER SESSION SET CURRENT_SCHEMA = ${safeSchema}`);
    return await work(connection);
  } finally {
    try {
      if (originalSchema && /^[A-Z][A-Z0-9_$#]{0,127}$/i.test(originalSchema)) {
        await connection.execute(`ALTER SESSION SET CURRENT_SCHEMA = ${originalSchema}`);
      }
    } finally { await connection.close(); }
  }
}
