import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import { resolveSchema, resolveSchemaForContext } from './security/schema.js';
import { closeSchemaPool, getOracleDriver, initializeSchemaPool, withSchemaConnection } from './oracle/pool.js';
import { assertOracleUserActive, assertUserActiveStatus, InactiveUserError, MissingUserError } from './security/active-user.js';
import { createSessionRevocations } from './security/session-revocations.js';
import { fileURLToPath } from 'node:url';
import { decryptLegacyPassword } from './security/legacy-password.js';
import { buildSafeFilter } from './security/safe-filter.js';
import { envelope, failure } from './common/envelope.js';
import { cached } from './common/cache.js';
import {
  buildPurchaseRequestXml,
  buildPurchaseOrderXml,
  normalizePurchaseItemRows,
  PURCHASE_REQUEST_DOC_TYPE,
  OraclePackageError,
  parseCurrencies,
  parsePurchaseOrderInsertResult,
  parseSuppliers,
  parseTaxTypes,
  parseWarehouses,
} from './oracle/purchasing.js';

const app = express();

// Log slow requests (method, path, status, duration) so that performance work starts from measurements.
const slowRequestMs = Number(process.env.SLOW_REQUEST_MS || 1000);
app.use((req, res, next) => {
  const started = Date.now();
  const path = req.path;
  res.on('finish', () => {
    const duration = Date.now() - started;
    if (duration >= slowRequestMs) console.warn(`SLOW ${req.method} ${path} ${res.statusCode} ${duration}ms`);
  });
  next();
});
const port = Number(process.env.PORT || 4000);
const host = process.env.HOST || '0.0.0.0';
const secret = process.env.JWT_SECRET || (process.env.DEMO_MODE === 'false' ? '' : 'local-development-secret-change-me');
if (secret.length < 32) throw new Error('Set JWT_SECRET to at least 32 characters before starting outside demo mode');
const corsOrigins = (process.env.CORS_ORIGIN || '').split(',').map(origin => origin.trim()).filter(Boolean);
if (process.env.NODE_ENV === 'production' && corsOrigins.length === 0) {
  throw new Error('Set CORS_ORIGIN to the allowed web and Android app origins before starting in production');
}
const cacheTtl = 15 * 60 * 1000;
const sessionRevocations = createSessionRevocations(process.env.SESSION_REVOCATIONS_FILE
  || fileURLToPath(new URL('../data/revoked-sessions.json', import.meta.url)));
const loginSchema = z.object({
  username: z.string().min(1).max(64), password: z.string().min(1).max(128),
  branch_no: z.string().min(1).max(10),
  fiscal_year: z.coerce.number().int().min(2000).max(2100), activity_no: z.string().regex(/^[1-9]\d{0,3}$/),
  lang_no: z.coerce.number().refine(value => value === 1 || value === 2),
});
const isoDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(value => {
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
});
const purchaseOrderLineSchema = z.object({
  item_code: z.string().trim().min(1).max(64),
  unit: z.string().trim().min(1).max(30),
  quantity: z.number().finite().positive().max(100_000_000),
  unit_price: z.number().finite().min(0).max(1_000_000_000_000),
  discount_amount: z.number().finite().min(0).max(1_000_000_000_000),
  warehouse_code: z.number().int().positive(),
  cost_center_code: z.string().trim().min(1).max(64).optional(),
  project_no: z.string().trim().min(1).max(64).optional(),
  expire_date: isoDateSchema.nullable().optional(),
}).strict();
const purchaseOrderSchema = z.object({
  type: z.number().int().nonnegative(),
  activity_no: z.string().regex(/^[1-9]\d{0,4}$/).optional(),
  tax_type: z.number().int().nonnegative().nullable(),
  date: isoDateSchema,
  supplier_code: z.string().trim().min(1).max(64),
  currency: z.string().trim().min(1).max(15),
  description: z.string().trim().max(500),
  cost_center_code: z.string().trim().min(1).max(64).optional(),
  project_no: z.string().trim().min(1).max(64).optional(),
  lines: z.array(purchaseOrderLineSchema).min(1).max(100),
}).strict().superRefine((order, context) => {
  order.lines.forEach((line, index) => {
    if (line.discount_amount > line.quantity * line.unit_price) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ['lines', index, 'discount_amount'], message: 'الخصم لا يمكن أن يتجاوز قيمة البند' });
    }
  });
});
const purchaseRequestSchema = z.object({
  type: z.number().int().positive(),
  activity_no: z.string().regex(/^[1-9]\d{0,4}$/).optional(),
  date: isoDateSchema,
  supplier_code: z.string().trim().max(64).optional().transform(value => value || undefined),
  currency: z.string().trim().min(1).max(15),
  description: z.string().trim().max(500),
  header_warehouse_code: z.number().int().positive().optional(),
  cost_center_code: z.string().trim().min(1).max(64).optional(),
  project_no: z.string().trim().min(1).max(64).optional(),
  lines: z.array(purchaseOrderLineSchema).min(1).max(100),
}).strict();

class AccessDeniedError extends Error {
  constructor(message) {
    super(message);
    this.name = 'AccessDeniedError';
  }
}

function sessionClaims(session) {
  const { iat, exp, nbf, iss, aud, jti, ...claims } = session;
  return claims;
}

function signSession(session) {
  return jwt.sign(sessionClaims(session), secret, { expiresIn: '8h', issuer: 'erp-platform', jwtid: randomUUID() });
}

app.use(helmet());
app.use(cors({ origin: corsOrigins.length ? corsOrigins : true }));
app.use(express.json({ limit: '1mb' }));
app.get('/health', (_req, res) => res.json({ status: 'ok', mode: process.env.DEMO_MODE === 'false' ? 'oracle-configured' : 'demo' }));

app.post('/api/v1/auth/login', async (req, res) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json(failure(400, 'تحقق من بيانات الدخول والسنة والنشاط والفرع'));
  const value = parsed.data;
  let schema;
  try { schema = resolveSchemaForContext(value.fiscal_year, value.activity_no); }
  catch { return res.status(400).json(failure(400, 'السنة أو النشاط غير صالح')); }
  if (process.env.DEMO_MODE === 'false') {
    try {
      await initializeSchemaPool(schema);
      const { identity, user } = await withSchemaConnection(schema, async connection => {
        const identityResult = await connection.execute(
          "SELECT SYS_CONTEXT('USERENV','SESSION_USER'), SYS_CONTEXT('USERENV','PROXY_USER'), SYS_CONTEXT('USERENV','CURRENT_SCHEMA') FROM DUAL",
        );
        const userResult = await connection.execute(
          'SELECT U_ID, PASSWORD, NVL(INACTIVE, 0) FROM USER_R WHERE U_ID = :username',
          { username: value.username },
          { maxRows: 1 },
        );
        return { identity: identityResult.rows?.[0], user: userResult.rows?.[0] };
      });
      const proxyUser = process.env.ORACLE_PROXY_USER?.toUpperCase();
      if (String(identity?.[0]).toUpperCase() !== schema || String(identity?.[1]).toUpperCase() !== proxyUser) {
        return res.status(401).json(failure(401, 'تعذر التحقق من جلسة Oracle Proxy', schema));
      }
      const storedPassword = user?.[1] == null ? null : decryptLegacyPassword(String(user[1]));
      if (!user || String(user[0]) !== value.username || storedPassword !== value.password) {
        return res.status(401).json(failure(401, 'رقم المستخدم أو كلمة المرور غير صحيحة', schema));
      }
      try {
        assertUserActiveStatus(user[2]);
      } catch (error) {
        if (error instanceof InactiveUserError) {
          return res.status(403).json(failure(403, error.message, schema));
        }
        throw error;
      }
      const session = {
        usr_no: String(user[0]), brn_no: value.branch_no, comp_no: Number(process.env.ERP_COMPANY_CODE || 1),
        year: value.fiscal_year, activity_no: value.activity_no, lang_no: value.lang_no, db_schema: schema, sid: randomUUID(),
      };
      const token = signSession(session);
      return res.json({ ...envelope([session], {}, schema), token, session });
    } catch (error) {
      await closeSchemaPool(schema).catch(() => {});
      console.error('Oracle authentication failed:', error?.code || 'unknown error');
      return res.status(503).json(failure(503, 'تعذر التحقق من بيانات المستخدم عبر Oracle', schema));
    }
  }
  if (value.username !== 'demo' || value.password !== 'demo123') {
    return res.status(401).json(failure(401, 'اسم المستخدم أو كلمة المرور غير صحيحة', schema));
  }
  const session = {
    usr_no: value.username, brn_no: value.branch_no, comp_no: Number(process.env.ERP_COMPANY_CODE || 1),
    year: value.fiscal_year, activity_no: value.activity_no, lang_no: value.lang_no, db_schema: schema, sid: randomUUID(),
  };
  const token = signSession(session);
  res.json({ ...envelope([session], {}, schema), token, session });
});

app.use('/api/v1', (req, res, next) => {
  const token = req.headers.authorization?.replace(/^Bearer\s+/i, '');
  if (!token) return res.status(401).json(failure(401, 'يلزم تسجيل الدخول'));
  try {
    req.session = jwt.verify(token, secret, { issuer: 'erp-platform' });
    resolveSchema(req.session.db_schema);
    if (sessionRevocations.isRevoked(req.session)) {
      return res.status(401).json(failure(401, 'تم إنهاء الجلسة، يرجى تسجيل الدخول مجدداً'));
    }
    if (process.env.DEMO_MODE !== 'false' || req.path === '/auth/logout') return next();
  } catch { return res.status(401).json(failure(401, 'الجلسة غير صالحة أو منتهية')); }

  void withSchemaConnection(req.session.db_schema, connection =>
    assertOracleUserActive(connection, req.session.usr_no))
    .then(() => next())
    .catch(error => {
      if (error instanceof InactiveUserError || error instanceof MissingUserError) {
        sessionRevocations.revoke(req.session);
        return res.status(401).json(failure(401, error.message, req.session.db_schema));
      }
      console.error('Oracle authenticated user status check failed:', error?.code || error?.name || 'unknown error');
      return res.status(503).json(failure(503, 'تعذر التحقق من حالة المستخدم عبر Oracle', req.session.db_schema));
    });
});

app.post('/api/v1/auth/logout', (req, res) => {
  sessionRevocations.revoke(req.session);
  res.json(envelope([{ logged_out: true }], {}, req.session.db_schema));
});

app.post('/api/v1/auth/language', (req, res) => {
  const parsed = z.object({ lang_no: z.coerce.number().refine(value => value === 1 || value === 2) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json(failure(400, 'رمز اللغة غير صالح', req.session.db_schema));
  const session = { ...sessionClaims(req.session), lang_no: parsed.data.lang_no };
  const token = signSession(session);
  res.json({ ...envelope([session], {}, session.db_schema), token, session });
});

app.post('/api/v1/auth/activity', async (req, res) => {
  const parsed = z.object({ activity_no: z.string().regex(/^[1-9]\d{0,4}$/) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json(failure(400, 'رمز النشاط غير صالح', req.session.db_schema));
  if (process.env.DEMO_MODE !== 'false') {
    return res.status(503).json(failure(503, 'تغيير النشاط يتطلب اتصال Oracle', req.session.db_schema));
  }
  try {
    const activities = await withSchemaConnection(req.session.db_schema, connection =>
      getPurchaseActivities(connection, req.session, 'view'));
    if (!activities.some(activity => activity.code === parsed.data.activity_no)) {
      return res.status(422).json(failure(422, 'النشاط غير متاح للمستخدم أو غير فعال', req.session.db_schema));
    }
    const session = { ...sessionClaims(req.session), activity_no: parsed.data.activity_no };
    const token = signSession(session);
    res.json({ ...envelope([session], {}, session.db_schema), token, session });
  } catch (error) {
    console.error('Oracle activity change failed:', error?.code || error?.message || error?.name || 'unknown error');
    res.status(503).json(failure(503, 'تعذر التحقق من النشاط عبر Oracle', req.session.db_schema));
  }
});

const demoDocuments = [
  { DOC_SER: 24018, DOC_NO: 1062, DOC_DATE: '2026-12-03', CSTMR_CODE: 'C-100', CSTMR_NAME: 'مؤسسة الندى', DOC_AMT: 18450, DOC_STATUS: 'معتمد' },
  { DOC_SER: 24017, DOC_NO: 1061, DOC_DATE: '2026-12-02', CSTMR_CODE: 'C-205', CSTMR_NAME: 'شركة المدار', DOC_AMT: 9200, DOC_STATUS: 'مسودة' },
  { DOC_SER: 24016, DOC_NO: 1060, DOC_DATE: '2026-12-01', CSTMR_CODE: 'C-100', CSTMR_NAME: 'مؤسسة الندى', DOC_AMT: 1275, DOC_STATUS: 'مرحّل' },
];
const demoLines = [
  { ITM_CODE: 'ITM-001', ITM_NAME: 'ورق تصوير A4', ITM_UNT: 'رزمة', QTY: 10, PRICE: 185, AMT: 1850 },
  { ITM_CODE: 'ITM-014', ITM_NAME: 'حبر طابعة أسود', ITM_UNT: 'قطعة', QTY: 4, PRICE: 4150, AMT: 16600 },
];
const demoItems = [
  { ITM_CODE: 'ITM-001', ITM_NAME: 'ورق تصوير A4', ITM_UNT: 'رزمة', PRICE: 185, LEV_NO: 1 },
  { ITM_CODE: 'ITM-014', ITM_NAME: 'حبر طابعة أسود', ITM_UNT: 'قطعة', PRICE: 4150, LEV_NO: 1 },
  { ITM_CODE: 'ITM-032', ITM_NAME: 'ملف أرشفة عريض', ITM_UNT: 'قطعة', PRICE: 28.5, LEV_NO: 1 },
  { ITM_CODE: 'ITM-044', ITM_NAME: 'قلم حبر أزرق', ITM_UNT: 'علبة', PRICE: 96, LEV_NO: 1 },
];
const supportedLookups = new Set(['IAS_ITM_DTL']);
const send = (req, res, data, meta) => res.json(envelope(data, meta, req.session.db_schema));
const paginate = query => ({
  pageNo: Math.max(1, Number(query.page_no) || 1),
  pageSize: Math.min(100, Math.max(1, Number(query.page_size) || 20)),
});

async function callOracleClob(connection, statement, binds) {
  const oracle = await getOracleDriver();
  const result = await connection.execute(statement, {
    ...binds,
    output: { dir: oracle.BIND_OUT, type: oracle.CLOB },
  });
  const value = result.outBinds?.output;
  if (value == null || typeof value === 'string') return value;
  if (Buffer.isBuffer(value)) return value.toString('utf8');
  if (typeof value.getData === 'function') {
    const data = await value.getData();
    return Buffer.isBuffer(data) ? data.toString('utf8') : data;
  }
  throw new Error('Oracle returned an unreadable CLOB');
}

async function getPurchaseSettings(connection, session, orderDate) {
  const warehouseResult = await connection.execute(
    `SELECT NVL(AP_WC_TYPE, 0), NVL(AP_CS_TYPE, 0), NVL(AP_PJ_TYPE, 0),
            NVL(CC_AVAIL, 0), NVL(USE_PROJECTS, 0), NVL(AP_ACTV_TYPE, 0), NVL(USE_ACTVTY, 0)
       FROM IAS_PARA_AP CROSS JOIN IAS_PARA_GEN`,
    {},
    { maxRows: 1 },
  );
  const [warehouseMode, costCenterMode, projectMode, costCenterAvailability, projectAvailability, activityMode, activityAvailability] =
    (warehouseResult.rows?.[0] || []).map(Number);
  if (!Number.isSafeInteger(warehouseMode)) throw new Error('Oracle purchase-order warehouse configuration is unavailable');

  const vatResult = await connection.execute(
    `SELECT CASE
              WHEN NVL(USE_VAT, 0) = 1
               AND (ACTIVE_VAT_DATE <= TO_DATE(:orderDate, 'YYYY-MM-DD')
                    OR EXISTS (
                      SELECT 1
                        FROM GNR_TAX_TYP_CLC_BRN
                       WHERE BRN_NO = :branchNo
                         AND ACTV_DATE IS NOT NULL
                         AND ACTV_DATE <= TO_DATE(:orderDate, 'YYYY-MM-DD')
                         AND ROWNUM <= 1
                    ))
              THEN 1
              ELSE 0
            END
       FROM IAS_PARA_GEN`,
    { orderDate, branchNo: Number(session.brn_no) },
    { maxRows: 1 },
  );
  const vatRequired = Number(vatResult.rows?.[0]?.[0]);
  if (vatRequired !== 0 && vatRequired !== 1) throw new Error('Oracle purchase-order tax configuration is unavailable');
  const expirationResult = await connection.execute(
    'SELECT NVL(USE_EXPIRE_DATE, 0) FROM IAS_PARA_INV',
    {},
    { maxRows: 1 },
  );
  const expirationRequired = Number(expirationResult.rows?.[0]?.[0]);
  if (expirationRequired !== 0 && expirationRequired !== 1) throw new Error('Oracle purchase-order expiry configuration is unavailable');
  if (![0, 1, 2, 3].includes(costCenterMode) || ![0, 1, 2, 3].includes(projectMode)
    || ![0, 1, 2, 3].includes(costCenterAvailability) || ![0, 1, 2, 3].includes(projectAvailability)) {
    throw new Error('Oracle purchase cost-center or project configuration is unavailable');
  }
  const costCenterRequired = [2, 3].includes(costCenterAvailability) && costCenterMode !== 0;
  const projectRequired = [2, 3].includes(projectAvailability) && projectMode !== 0;
  return [{
    activityRequired: [2, 3].includes(activityAvailability) && activityMode !== 0,
    warehouseMode,
    vatRequired: vatRequired === 1,
    expirationRequired: expirationRequired === 1,
    costCenterRequired,
    costCenterHeaderRequired: costCenterRequired && costCenterMode === 1,
    costCenterLineRequired: costCenterRequired && costCenterMode === 2,
    projectRequired,
    projectHeaderRequired: projectRequired && projectMode === 1,
    projectLineRequired: projectRequired && projectMode === 2,
  }];
}

async function getPurchaseActivities(connection, session, action = 'add') {
  const userNo = Number(session.usr_no);
  if (!Number.isSafeInteger(userNo) || userNo < 1) throw new Error('Authenticated Oracle user number is invalid');
  const privilegeFlag = action === 'view' ? 'VIEW_FLAG' : 'ADD_FLAG';
  const result = await connection.execute(
    `SELECT ACTV_NO,
            CASE WHEN :languageNo = 1 THEN NVL(ACTV_A_NAME, ACTV_E_NAME) ELSE NVL(ACTV_E_NAME, ACTV_A_NAME) END
       FROM IAS_ACTVTY a
      WHERE ACTV_SUB = 1
        AND NVL(INACTIVE, 0) = 0
        AND (:userNo = 1 OR EXISTS (
              SELECT 1 FROM IAS_PRIV_ACTVTY p
               WHERE p.U_ID = :userNo AND p.ACTV_NO = a.ACTV_NO
                 AND NVL(p.${privilegeFlag}, 0) = 1 AND ROWNUM <= 1
            ))
      ORDER BY ACTV_NO`,
    { userNo, languageNo: Number(session.lang_no) },
  );
  return result.rows?.map(([code, name]) => ({ code: String(code), name: String(name || code) })) || [];
}

// Same rule as cost centers and projects: Onyx requires an activity only when both parameters ask for it.
async function isActivityRequired(connection) {
  const result = await connection.execute(
    'SELECT NVL(AP_ACTV_TYPE, 0), NVL(USE_ACTVTY, 0) FROM IAS_PARA_AP CROSS JOIN IAS_PARA_GEN',
    {},
    { maxRows: 1 },
  );
  const [mode, availability] = (result.rows?.[0] || []).map(Number);
  return [2, 3].includes(availability) && mode !== 0;
}

async function canAddToActivity(connection, session) {
  if (!(await isActivityRequired(connection))) return true;
  const activities = await getPurchaseActivities(connection, session);
  return activities.some(activity => activity.code === session.activity_no);
}

async function getPurchaseAccess(connection, session) {
  const userNo = Number(session.usr_no);
  const branchNo = Number(session.brn_no);
  if (!Number.isSafeInteger(userNo) || userNo < 1 || !Number.isSafeInteger(branchNo) || branchNo < 1) {
    throw new Error('Authenticated Oracle user or branch number is invalid');
  }
  if (userNo === 1) {
    return {
      request: { view: true, add: true },
      order: { view: true, add: true },
    };
  }
  const [branchResult, privilegeResult, screenResult] = await Promise.all([
    connection.execute(
      `SELECT NVL(ADD_FLAG, 0), NVL(VIEW_FLAG, 0)
         FROM S_BRN_USR_PRIV WHERE U_ID = :userNo AND BRN_NO = :branchNo`,
      { userNo, branchNo },
    ),
    connection.execute(
      `SELECT AP_TYPE, MAX(NVL(ADD_FLAG, 0)), MAX(NVL(VIEW_FLAG, 0))
         FROM IAS_PRIV_AP WHERE U_ID = :userNo AND AP_TYPE IN (1, 2)
        GROUP BY AP_TYPE`,
      { userNo },
    ),
    // Onyx screen privileges: 125 = purchase request, 126 = purchase order.
    connection.execute(
      `SELECT FORM_NO, MAX(NVL(AD_FLAG, 0)), MAX(NVL(VIEW_FLAG, 0))
         FROM PRIVILEGE WHERE U_ID = :userNo AND FORM_NO IN (125, 126)
        GROUP BY FORM_NO`,
      { userNo },
    ),
  ]);
  const screens = new Map((screenResult.rows || []).map(([formNo, add, view]) => [
    Number(formNo), { add: Number(add) === 1, view: Number(view) === 1 },
  ]));
  const branchAdd = branchResult.rows?.some(row => Number(row[0]) === 1) || false;
  const branchView = branchResult.rows?.some(row => Number(row[1]) === 1) || false;
  const privileges = new Map((privilegeResult.rows || []).map(([apType, add, view]) => [
    Number(apType), { add: Number(add) === 1, view: Number(view) === 1 },
  ]));
  return {
    request: {
      view: branchView && (privileges.get(1)?.view || false) && (screens.get(125)?.view || false),
      add: branchAdd && (privileges.get(1)?.add || false) && (screens.get(125)?.add || false),
    },
    order: {
      view: branchView && (privileges.get(2)?.view || false) && (screens.get(126)?.view || false),
      add: branchAdd && (privileges.get(2)?.add || false) && (screens.get(126)?.add || false),
    },
  };
}

async function requirePurchaseAccess(connection, session, kind, action) {
  const access = await getPurchaseAccess(connection, session);
  if (!access[kind]?.[action]) {
    throw new AccessDeniedError(action === 'add'
      ? 'لا يملك المستخدم صلاحية إضافة هذا النوع من مستندات الشراء لهذا الفرع'
      : 'لا يملك المستخدم صلاحية عرض هذا النوع من مستندات الشراء لهذا الفرع');
  }
}

async function getAllowedSupplierName(connection, session, supplierCode) {
  const userNo = Number(session.usr_no);
  const result = await connection.execute(
    `SELECT CASE WHEN :languageNo = 1 THEN NVL(v.V_A_NAME, v.V_E_NAME)
                 ELSE NVL(v.V_E_NAME, v.V_A_NAME) END
       FROM V_DETAILS v
      WHERE v.V_CODE = :supplierCode
        AND (:userNo = 1 OR (
          (SELECT NVL(AP_AC_LINK_TYPE, 1) FROM IAS_PARA_AP) = 1
          AND EXISTS (
            SELECT 1 FROM PRIV_ACC p
             WHERE p.U_ID = :userNo AND p.A_CODE = v.V_A_CODE AND NVL(p.ADD_FLAG, 0) = 1
          )
        ) OR (
          (SELECT NVL(AP_AC_LINK_TYPE, 1) FROM IAS_PARA_AP) = 2
          AND EXISTS (
            SELECT 1 FROM IAS_PRIV_VENDOR p
             WHERE p.U_ID = :userNo AND p.V_CODE = v.V_CODE AND NVL(p.ADD_FLAG, 0) = 1
          )
        ))`,
    { languageNo: Number(session.lang_no), supplierCode, userNo },
    { maxRows: 1 },
  );
  return String(result.rows?.[0]?.[0] ?? '');
}

async function getPurchaseItems(connection, session, search = '', barcode = '', selectedCodes = [], warehouseCode = null) {
  const userNo = Number(session.usr_no);
  if (!Number.isSafeInteger(userNo) || userNo < 1) throw new Error('Authenticated Oracle user number is invalid');
  const selectedBinds = Object.fromEntries(selectedCodes.map((code, index) => [`selected${index}`, code]));
  const selectedList = selectedCodes.map((_, index) => `:selected${index}`).join(', ');
  const selectedFilter = selectedCodes.length ? `M.I_CODE IN (${selectedList})` : '1 = 1';
  const itemLimit = selectedCodes.length ? '1 = 1' : 'ROWNUM <= 50';
  const result = await connection.execute(
    `WITH allowed_items AS (
       SELECT M.I_CODE, M.I_NAME, M.I_E_NAME, NVL(M.USE_EXP_DATE, 0) USE_EXP_DATE
         FROM IAS_ITM_MST M
        WHERE EXISTS (SELECT 1 FROM PRIVILEGE_GC P WHERE P.U_ID = :userNo AND P.G_CODE = M.G_CODE AND NVL(P.ADD_FLAG, 0) = 1)
          AND (:searchText IS NULL
            OR INSTR(UPPER(M.I_CODE || ' ' || M.I_NAME || ' ' || M.I_E_NAME), UPPER(:searchText)) > 0
            OR EXISTS (SELECT 1 FROM IAS_ITM_UNT_BARCODE B WHERE B.I_CODE = M.I_CODE AND INSTR(UPPER(B.BARCODE), UPPER(:searchText)) > 0)
            OR EXISTS (SELECT 1 FROM IAS_ITM_DTL X WHERE X.I_CODE = M.I_CODE AND INSTR(UPPER(X.BARCODE), UPPER(:searchText)) > 0))
          AND (:barcode IS NULL OR EXISTS (
                SELECT 1 FROM IAS_ITM_UNT_BARCODE B WHERE B.I_CODE = M.I_CODE AND B.BARCODE = :barcode
              ) OR EXISTS (
                SELECT 1 FROM IAS_ITM_DTL X WHERE X.I_CODE = M.I_CODE AND X.BARCODE = :barcode
              ))
          AND ${selectedFilter}
          AND ${itemLimit}
     )
         SELECT M.I_CODE, M.I_NAME, M.I_E_NAME, M.USE_EXP_DATE,
           D.ITM_UNT, NVL(D.P_SIZE, 1), NVL(D.MAIN_UNIT, 0), NVL(D.PUR_UNIT, 0),
            NVL((SELECT MIN(B.BARCODE) FROM IAS_ITM_UNT_BARCODE B WHERE B.I_CODE = D.I_CODE AND B.ITM_UNT = D.ITM_UNT), D.BARCODE),
            CASE WHEN (:barcode IS NOT NULL AND EXISTS (
                         SELECT 1 FROM IAS_ITM_UNT_BARCODE B
                          WHERE B.I_CODE = D.I_CODE AND B.ITM_UNT = D.ITM_UNT AND B.BARCODE = :barcode
                       ))
                       OR (:searchText IS NOT NULL AND EXISTS (
                         SELECT 1 FROM IAS_ITM_UNT_BARCODE B
                          WHERE B.I_CODE = D.I_CODE AND B.ITM_UNT = D.ITM_UNT AND B.BARCODE = :searchText
                       ))
                 THEN 2
                 WHEN (:barcode IS NOT NULL AND D.BARCODE = :barcode)
                       OR (:searchText IS NOT NULL AND D.BARCODE = :searchText)
                 THEN 1 ELSE 0 END
       FROM allowed_items M JOIN IAS_ITM_DTL D ON D.I_CODE = M.I_CODE
       WHERE NVL(D.INACTIVE, 0) = 0
      ORDER BY M.I_CODE, NVL(D.MAIN_UNIT, 0) DESC, NVL(D.PUR_UNIT, 0) DESC, D.ITM_UNT`,
    {
      userNo,
      searchText: search || null,
      barcode: barcode || null,
      ...selectedBinds,
    },
  );
  const rows = result.rows || [];
  if (!rows.length) return [];
  const itemCodes = [...new Set(rows.map(row => String(row[0])))];
  const itemBinds = Object.fromEntries(itemCodes.map((code, index) => [`item${index}`, code]));
  const itemParams = itemCodes.map((_, index) => `:item${index}`).join(', ');
  const prices = new Map();
  const priceResult = await connection.execute(
    `SELECT D.I_CODE, D.ITM_UNT,
            NVL(NULLIF(ROUND(LAST_INCOMING_PRICE(
              (SELECT NVL(WTAVG_TYPE, 1) FROM IAS_PARA_INV),
              D.I_CODE, NVL(D.P_SIZE, 1), :warehouseCode, 1
            ), 4), 0),
            ROUND(NVL(
              IAS_ITM_PKG.GET_GRAND_WTAVG(
                P_WTAVG_TYPE => (SELECT NVL(WTAVG_TYPE, 1) FROM IAS_PARA_INV),
                P_ICODE => D.I_CODE,
                P_WCODE => :warehouseCode
              ),
              NVL(M.I_CWTAVG, 0)
            ) * NVL(D.P_SIZE, 1), 4))
       FROM IAS_ITM_DTL D
       JOIN IAS_ITM_MST M ON M.I_CODE = D.I_CODE
      WHERE D.I_CODE IN (${itemParams}) AND NVL(D.INACTIVE, 0) = 0`,
    { ...itemBinds, warehouseCode: warehouseCode == null ? null : Number(warehouseCode) },
  );
  for (const [code, unit, price] of priceResult.rows || []) {
    prices.set(`${code}\u0000${unit}`, Number(price) || 0);
  }
  return normalizePurchaseItemRows(rows, prices, Number(session.lang_no));
}

async function getPurchaseLookup(connection, kind, session, search = '', orderDate, documentKind = 'request', warehouseCode = null) {
  const userNo = Number(session.usr_no);
  const languageNo = Number(session.lang_no);
  if (!Number.isSafeInteger(userNo) || userNo < 1) throw new Error('Authenticated Oracle user number is invalid');
  let value;
  switch (kind) {
    case 'types':
      {
        const apType = documentKind === 'order' ? 2 : 1;
        const result = await connection.execute(
          `SELECT t.PR_TYPE,
                  CASE WHEN :languageNo = 1 THEN NVL(t.PR_A_NAME, t.PR_E_NAME)
                       ELSE NVL(t.PR_E_NAME, t.PR_A_NAME) END
             FROM IAS_PREQ_TYPES t
            WHERE :userNo = 1 OR EXISTS (
              SELECT 1 FROM IAS_PRIV_AP p
               WHERE p.U_ID = :userNo AND p.AP_TYPE = :apType AND p.P_TYPE = t.PR_TYPE
                 AND NVL(p.ADD_FLAG, 0) = 1
            )
            ORDER BY t.PR_TYPE`,
          { userNo, languageNo, apType },
        );
        return result.rows?.map(([code, name]) => ({ code: Number(code), name: String(name || code) })) || [];
      }
    case 'suppliers':
      value = await callOracleClob(connection,
        'BEGIN :output := APS_API_TRNS_PKG.GET_V_CODE_XML(:userNo, :languageNo, :search); END;',
        { userNo, languageNo, search });
      return parseSuppliers(value);
    case 'items':
      return getPurchaseItems(connection, session, search, '', [], warehouseCode);
    case 'warehouses':
      value = await callOracleClob(connection,
        'BEGIN :output := APS_API_TRNS_PKG.GET_W_CODE_XML(:userNo, :languageNo); END;',
        { userNo, languageNo });
      return parseWarehouses(value);
    case 'currencies':
      value = await callOracleClob(connection,
        "BEGIN :output := GNR_API_PKG.GET_INPT_DATA('ACY'); END;",
        {});
      return parseCurrencies(value, languageNo);
    case 'taxes':
      value = await callOracleClob(connection,
        "BEGIN :output := GNR_API_PKG.GET_INPT_DATA('CLC_TYP_NO_TAX', P_USR_NO => :userNo, P_BRN_NO => :branchNo); END;",
        { userNo, branchNo: Number(session.brn_no) });
      return parseTaxTypes(value, languageNo);
    case 'cost-centers': {
      const result = await connection.execute(
        `SELECT c.CC_CODE,
                CASE WHEN :languageNo = 1 THEN c.CC_A_NAME ELSE NVL(c.CC_E_NAME, c.CC_A_NAME) END
           FROM COST_CENTERS c
          WHERE NVL(c.INACTIVE, 0) = 0
            AND EXISTS (
              SELECT 1 FROM COST_CENTER_TYPES t
               WHERE t.CC_TYPE = c.C_S_M AND t.AFFECTED_BY_TRANS = 1
            )
            AND ((SELECT NVL(CC_AVAIL, 0) FROM IAS_PARA_GEN) <> 3
                 OR :userNo = 1
                 OR EXISTS (
                   SELECT 1 FROM PRIVILEGE_CC p
                    WHERE p.U_ID = :userNo AND p.CC_CODE = c.CC_CODE
                      AND NVL(p.ADD_FLAG, 1) = 1
                 ))
          ORDER BY c.CC_CODE`,
        { languageNo, userNo },
      );
      return result.rows?.map(([code, name]) => ({ code: String(code), name: String(name || code) })) || [];
    }
    case 'projects': {
      const result = await connection.execute(
        `SELECT PJ_NO,
                CASE WHEN :languageNo = 1 THEN PJ_A_NAME ELSE NVL(PJ_E_NAME, PJ_A_NAME) END
           FROM IAS_PROJECTS
          WHERE PJ_SUB = 1 AND NVL(INACTIVE, 0) = 0
            AND ((SELECT NVL(USE_PROJECTS, 0) FROM IAS_PARA_GEN) <> 3
                 OR :userNo = 1
                 OR EXISTS (
              SELECT 1 FROM IAS_PRIV_PROJECTS p
               WHERE p.U_ID = :userNo AND p.PJ_NO = IAS_PROJECTS.PJ_NO
                 AND NVL(p.ADD_FLAG, 0) = 1
            ))
          ORDER BY PJ_NO`,
        { languageNo, userNo },
      );
      return result.rows?.map(([code, name]) => ({ code: String(code), name: String(name || code) })) || [];
    }
    case 'settings':
      return getPurchaseSettings(connection, session, orderDate);
    case 'activities':
      return getPurchaseActivities(connection, session);
    default:
      throw new Error('Unsupported purchase-order lookup');
  }
}

app.get('/api/v1/bootstrap', async (req, res) => {
  const session = req.session;
  const key = `${session.db_schema}:${session.comp_no}:${session.brn_no}:${session.usr_no}:${session.lang_no}`;
  try {
    const data = await cached(`bootstrap:${key}`, cacheTtl, async () => ({
      parameters: [{ PRMTR_CODE: 'BASE_CUR', PRMTR_VAL: 'SAR' }, { PRMTR_CODE: 'VAT_RATE', PRMTR_VAL: 15 }],
      screens: [
        { FORM_NO: 'PURCHASING', FORM_NAME: session.lang_no === 1 ? 'أوامر الشراء' : 'Purchase orders' },
      ],
      favorites: [{ FORM_NO: 'PURCHASING', FORM_NAME: session.lang_no === 1 ? 'أوامر الشراء' : 'Purchase orders' }],
    }));
    send(req, res, [data]);
  } catch { res.status(500).json(failure(500, 'تعذر تحميل بيانات البداية', session.db_schema)); }
});

app.get('/api/v1/screens/:formNo/context', async (req, res) => {
  if (req.params.formNo.toUpperCase() !== 'PURCHASING') {
    return res.status(404).json(failure(404, 'الشاشة غير متاحة', req.session.db_schema));
  }
  if (process.env.DEMO_MODE !== 'false') {
    return res.status(503).json(failure(503, 'صلاحيات شاشة المشتريات تتطلب اتصال Oracle', req.session.db_schema));
  }
  try {
    const access = await withSchemaConnection(req.session.db_schema, connection =>
      getPurchaseAccess(connection, req.session));
    send(req, res, [{
      form_no: 'PURCHASING',
      actions: {
        ADD_PRV: Number(access.request.add || access.order.add),
        MOD_PRV: 0,
        DEL_PRV: 0,
        VIEW_PRV: Number(access.request.view || access.order.view),
        PRNT_PRV: 0,
        APPRVD_PRV: 0,
        PST_PRV: 0,
      },
      fields: [],
      defaults: [],
      document_types: [],
    }]);
  } catch (error) {
    console.error('Oracle purchasing screen permissions failed:', error?.code || error?.message || error?.name || 'unknown error');
    res.status(503).json(failure(503, 'تعذر التحقق من صلاحيات شاشة المشتريات', req.session.db_schema));
  }
});

app.get('/api/v1/purchasing/access', async (req, res) => {
  if (process.env.DEMO_MODE !== 'false') {
    return res.status(503).json(failure(503, 'صلاحيات المشتريات تتطلب اتصال Oracle', req.session.db_schema));
  }
  try {
    const access = await withSchemaConnection(req.session.db_schema, connection =>
      getPurchaseAccess(connection, req.session));
    send(req, res, [access]);
  } catch (error) {
    console.error('Oracle purchasing access lookup failed:', error?.code || error?.message || error?.name || 'unknown error');
    res.status(503).json(failure(503, 'تعذر تحميل صلاحيات المشتريات من Oracle', req.session.db_schema));
  }
});

// These routes only serve sample data, so they do not exist when connected to Oracle.
app.use(['/api/v1/lookups', '/api/v1/items', '/api/v1/customers', '/api/v1/sales'], (_req, res, next) => {
  if (process.env.DEMO_MODE !== 'false') return next();
  return res.status(404).json({ status: { success: false, message: 'Not available in Oracle mode' } });
});

app.get('/api/v1/lookups/:tableName', (req, res) => {
  if (!/^[A-Z][A-Z0-9_]{1,29}$/i.test(req.params.tableName)) return res.status(400).json(failure(400, 'اسم جدول غير صالح', req.session.db_schema));
  if (!supportedLookups.has(req.params.tableName.toUpperCase())) return res.status(404).json(failure(404, 'جدول البحث غير متاح في بيانات العرض', req.session.db_schema));
  try { buildSafeFilter(req.query.filters ? JSON.parse(req.query.filters) : []); }
  catch { return res.status(400).json(failure(400, 'عوامل التصفية غير صالحة', req.session.db_schema)); }
  const { pageNo, pageSize } = paginate(req.query);
  const query = String(req.query.q || '').toLocaleLowerCase();
  const rows = demoItems.filter(item => `${item.ITM_CODE} ${item.ITM_NAME}`.toLocaleLowerCase().includes(query));
  send(req, res, rows.slice((pageNo - 1) * pageSize, pageNo * pageSize), {
    page_no: pageNo, page_size: pageSize, total_records: rows.length,
    metadata: Object.keys(demoItems[0]).map(field => ({ field, label: field })),
  });
});

app.get('/api/v1/purchasing/lookups/:kind', async (req, res) => {
  const kind = String(req.params.kind).toLowerCase();
  if (!['types', 'suppliers', 'items', 'warehouses', 'currencies', 'taxes', 'settings', 'activities', 'cost-centers', 'projects'].includes(kind)) {
    return res.status(404).json(failure(404, 'نوع البحث غير متاح', req.session.db_schema));
  }
  const activityAccess = String(req.query.access || 'add');
  if (kind === 'activities' && !['add', 'view'].includes(activityAccess)) {
    return res.status(400).json(failure(400, 'نوع صلاحية النشاط غير صالح', req.session.db_schema));
  }
  let search = '';
  if (kind === 'suppliers') {
    search = String(req.query.q || '').trim();
    if (!search) return send(req, res, []);
    if (search.length < 2 || search.length > 50 || !/^[\p{L}\p{N} .-]+$/u.test(search)) {
      return res.status(400).json(failure(400, 'استخدم حرفين على الأقل في البحث، وتجنب الرموز الخاصة', req.session.db_schema));
    }
  }
  if (kind === 'items') {
    search = String(req.query.q || '').trim();
    if (search.length > 80 || (search && !/^[\p{L}\p{N} ._/-]+$/u.test(search))) {
      return res.status(400).json(failure(400, 'نص البحث عن الصنف غير صالح', req.session.db_schema));
    }
  }
  let orderDate;
  const documentKind = String(req.query.document_kind || 'request');
  if (kind === 'types' && !['request', 'order'].includes(documentKind)) {
    return res.status(400).json(failure(400, 'نوع مستند الشراء غير صالح', req.session.db_schema));
  }
  let warehouseCode = null;
  let selectedCodes = [];
  if (kind === 'items') {
    if (req.query.warehouse_code != null && req.query.warehouse_code !== '') {
      const parsedWarehouse = z.coerce.number().int().positive().safeParse(req.query.warehouse_code);
      if (!parsedWarehouse.success) return res.status(400).json(failure(400, 'رمز المخزن غير صالح', req.session.db_schema));
      warehouseCode = parsedWarehouse.data;
    }
    if (req.query.codes != null && req.query.codes !== '') {
      selectedCodes = String(req.query.codes).split(',');
      if (selectedCodes.length > 100 || selectedCodes.some(code => !/^[\p{L}\p{N}._/-]{1,64}$/u.test(code))) {
        return res.status(400).json(failure(400, 'قائمة الأصناف غير صالحة', req.session.db_schema));
      }
    }
  }
  if (kind === 'settings') {
    const parsedDate = isoDateSchema.safeParse(req.query.date);
    if (!parsedDate.success) return res.status(400).json(failure(400, 'تاريخ أمر الشراء غير صالح', req.session.db_schema));
    orderDate = parsedDate.data;
  }
  if (process.env.DEMO_MODE !== 'false') {
    return res.status(503).json(failure(503, 'عمليات البحث عن أوامر الشراء تتطلب اتصال Oracle', req.session.db_schema));
  }
  try {
    const rows = await withSchemaConnection(req.session.db_schema, connection =>
      kind === 'activities'
        ? getPurchaseActivities(connection, req.session, activityAccess)
        : selectedCodes.length
        ? getPurchaseItems(connection, req.session, '', '', selectedCodes, warehouseCode)
        : getPurchaseLookup(connection, kind, req.session, search, orderDate, documentKind, warehouseCode));
    send(req, res, rows);
  } catch (error) {
    console.error(`Oracle purchase order ${kind} lookup failed:`, error?.code || error?.message || error?.name || 'unknown error');
    res.status(503).json(failure(503, 'تعذر تحميل بيانات البحث من Oracle', req.session.db_schema));
  }
});

app.get('/api/v1/purchasing/lookups/items/barcode/:code', async (req, res) => {
  const barcode = String(req.params.code || '').trim();
  if (!/^[\p{L}\p{N}._/-]{1,64}$/u.test(barcode)) {
    return res.status(400).json(failure(400, 'الباركود غير صالح', req.session.db_schema));
  }
  if (process.env.DEMO_MODE !== 'false') {
    return res.status(503).json(failure(503, 'البحث بالباركود يتطلب اتصال Oracle', req.session.db_schema));
  }
  const parsedWarehouse = req.query.warehouse_code == null || req.query.warehouse_code === ''
    ? { success: true, data: null }
    : z.coerce.number().int().positive().safeParse(req.query.warehouse_code);
  if (!parsedWarehouse.success) return res.status(400).json(failure(400, 'رمز المخزن غير صالح', req.session.db_schema));
  try {
    const items = await withSchemaConnection(req.session.db_schema, connection =>
      getPurchaseItems(connection, req.session, '', barcode, [], parsedWarehouse.data));
    if (!items.length) return res.status(404).json(failure(404, 'لم يتم العثور على صنف بهذا الباركود', req.session.db_schema));
    send(req, res, items);
  } catch (error) {
    console.error('Oracle purchase item barcode lookup failed:', error?.code || error?.message || error?.name || 'unknown error');
    res.status(503).json(failure(503, 'تعذر البحث عن الصنف بالباركود عبر Oracle', req.session.db_schema));
  }
});

app.get('/api/v1/items/price', (req, res) => {
  const item = demoItems.find(row => row.ITM_CODE === req.query.itm_code);
  send(req, res, item ? [{ ITM_CODE: item.ITM_CODE, ITM_UNT: item.ITM_UNT, PRICE: item.PRICE, CUR_CODE: 'SAR' }] : []);
});

app.post('/api/v1/items/validate', (req, res) => {
  const { itm_code, qty, price } = req.body || {};
  const issues = [];
  if (!demoItems.some(row => row.ITM_CODE === itm_code)) issues.push('الصنف غير موجود');
  if (!Number.isFinite(Number(qty)) || Number(qty) <= 0) issues.push('الكمية يجب أن تكون أكبر من صفر');
  if (!Number.isFinite(Number(price)) || Number(price) < 0) issues.push('السعر غير صالح');
  const response = envelope([{ valid: issues.length === 0, messages: issues }], {}, req.session.db_schema);
  if (issues.length) response.status = { success: false, code: 422, message: issues.join('، ') };
  res.status(issues.length ? 422 : 200).json(response);
});

app.get('/api/v1/customers/:cstmrCode/items', (req, res) => send(req, res, demoItems.slice(0, 3).map(item => ({ ...item, CSTMR_CODE: req.params.cstmrCode }))));
app.get('/api/v1/sales/documents', (req, res) => send(req, res, demoDocuments));
app.get('/api/v1/sales/documents/:docSer/details', (req, res) => send(req, res, demoLines.map(line => ({ ...line, DOC_SER: Number(req.params.docSer) }))));

app.get('/api/v1/purchasing/orders', async (req, res) => {
  const { pageNo, pageSize } = paginate(req.query);
  const session = req.session;
  const search = String(req.query.q || '').trim().slice(0, 60).toUpperCase();
  try {
    const data = await withSchemaConnection(session.db_schema, async connection => {
      await requirePurchaseAccess(connection, session, 'order', 'view');
      const binds = {
        year: session.year,
        activityNo: session.activity_no,
        branchNo: Number(session.brn_no),
        companyCode: Number(session.comp_no),
        userNo: Number(session.usr_no),
      };
      const filter = `h.BRN_YEAR = :year AND h.ACTV_NO = :activityNo AND h.BRN_NO = :branchNo AND h.CMP_NO = :companyCode
        AND (:userNo = 1
          OR NOT EXISTS (SELECT 1 FROM IAS_PARA_AP CROSS JOIN IAS_PARA_GEN WHERE NVL(AP_ACTV_TYPE, 0) <> 0 AND NVL(USE_ACTVTY, 0) IN (2, 3))
          OR EXISTS (
          SELECT 1 FROM IAS_PRIV_ACTVTY a WHERE a.U_ID = :userNo AND a.ACTV_NO = h.ACTV_NO
            AND NVL(a.VIEW_FLAG, 0) = 1
        ))
        AND (:userNo = 1 OR EXISTS (
          SELECT 1 FROM IAS_PRIV_AP p WHERE p.U_ID = :userNo AND p.AP_TYPE = 2
            AND p.P_TYPE = h.PO_TYPE AND NVL(p.VIEW_FLAG, 0) = 1
        ))
        AND (:userNo = 1 OR EXISTS (
          SELECT 1 FROM S_BRN_USR_PRIV b WHERE b.U_ID = :userNo AND b.BRN_NO = h.BRN_NO
            AND NVL(b.VIEW_FLAG, 0) = 1
        ))`;
      const count = await connection.execute(
        `SELECT COUNT(*), COUNT(DISTINCT h.V_CODE),
                SUM(CASE WHEN h.APRV_DATE IS NULL THEN 1 ELSE 0 END)
           FROM P_ORDER h WHERE ${filter}`,
        binds,
      );
      const listFilter = search
        ? `${filter} AND (UPPER(h.V_NAME) LIKE :search ESCAPE '!' OR UPPER(TO_CHAR(h.V_CODE)) LIKE :search ESCAPE '!' OR TO_CHAR(h.PO_NO) LIKE :search ESCAPE '!')`
        : filter;
      const listBinds = search ? { ...binds, search: `%${search.replace(/[!%_]/g, '!$&')}%` } : binds;
      const matched = search
        ? await connection.execute(`SELECT COUNT(*) FROM P_ORDER h WHERE ${listFilter}`, listBinds)
        : null;
      // The money summary converts every line, so it is only built for the first unfiltered page.
      const withSummary = pageNo === 1 && !search;
      const totals = withSummary ? await connection.execute(
        `SELECT IAS_GEN_PKG.GET_LOCAL_CUR,
                SUM((NVL(d.I_QTY, 0) * NVL(d.I_PRICE, 0) - NVL(d.DIS_AMT, 0) + NVL(d.VAT_AMT, 0))
                    * CASE WHEN h.CUR_CODE = IAS_GEN_PKG.GET_LOCAL_CUR THEN 1
                           ELSE IAS_GEN_PKG.GET_CUR_RATE(
                                  P_ACY => h.CUR_CODE, P_RATE_TYPE => 1, P_DATE => h.PO_DATE
                                ) / IAS_GEN_PKG.GET_CUR_RATE(
                                  P_ACY => IAS_GEN_PKG.GET_LOCAL_CUR, P_RATE_TYPE => 1, P_DATE => h.PO_DATE
                                )
                      END)
           FROM P_ORDER h LEFT JOIN P_ORDER_DETAIL d ON d.PO_SER = h.PO_SER
          WHERE ${filter}`,
        binds,
      ) : null;
      const result = await connection.execute(
        `SELECT h.PO_SER, h.PO_NO, h.PO_TYPE, TO_CHAR(h.PO_DATE, 'YYYY-MM-DD'), h.V_CODE, h.V_NAME, h.PO_DESC, h.CUR_CODE, h.APRV_DATE,
          h.CC_CODE, h.PJ_NO, h.PUR_TYPE,
          (SELECT NVL(SUM(NVL(d.I_QTY, 0) * NVL(d.I_PRICE, 0) - NVL(d.DIS_AMT, 0) + NVL(d.VAT_AMT, 0)), 0)
             FROM P_ORDER_DETAIL d WHERE d.PO_SER = h.PO_SER) AS PO_TOTAL
         FROM P_ORDER h WHERE ${listFilter}
         ORDER BY h.PO_DATE DESC, h.PO_SER DESC OFFSET :offset ROWS FETCH NEXT :pageSize ROWS ONLY`,
        { ...listBinds, offset: (pageNo - 1) * pageSize, pageSize },
      );
      const rows = result.rows?.map(([poSer, poNo, poType, poDate, vendorCode, vendorName, description, currency, approvedDate, costCenter, project, purchaseType, total]) => ({
        PO_SER: poSer, PO_NO: poNo, PO_TYPE: poType, PO_DATE: poDate, V_CODE: vendorCode,
        V_NAME: vendorName, PO_DESC: description, CUR_CODE: currency, APRV_DATE: approvedDate,
        CC_CODE: costCenter, PJ_NO: project, PUR_TYPE: purchaseType, PO_TOTAL: total,
      })) || [];
      return {
        rows,
        total: Number(count.rows?.[0]?.[0] || 0),
        matched: Number((matched || count).rows?.[0]?.[0] || 0),
        summary: withSummary && {
          supplier_count: Number(count.rows?.[0]?.[1] || 0),
          pending_count: Number(count.rows?.[0]?.[2] || 0),
          total_local: Number(totals?.rows?.[0]?.[1] || 0),
          local_currency: String(totals?.rows?.[0]?.[0] || ''),
        },
      };
    });
    send(req, res, data.rows, {
      page_no: pageNo, page_size: pageSize, total_records: data.total, matched_records: data.matched, summary: data.summary || null,
    });
  } catch (error) {
    if (error instanceof AccessDeniedError) return res.status(403).json(failure(403, error.message, session.db_schema));
    console.error('Oracle purchase order query failed:', error?.code || error?.message);
    res.status(503).json(failure(503, 'تعذر تحميل أوامر الشراء من Oracle', session.db_schema));
  }
});

app.get('/api/v1/purchasing/requests', async (req, res) => {
  const { pageNo, pageSize } = paginate(req.query);
  const session = req.session;
  const search = String(req.query.q || '').trim().slice(0, 60).toUpperCase();
  try {
    const data = await withSchemaConnection(session.db_schema, async connection => {
      await requirePurchaseAccess(connection, session, 'request', 'view');
      const binds = {
        year: session.year,
        activityNo: session.activity_no,
        branchNo: Number(session.brn_no),
        companyCode: Number(session.comp_no),
        userNo: Number(session.usr_no),
      };
      const filter = `h.BRN_YEAR = :year AND h.ACTV_NO = :activityNo AND h.BRN_NO = :branchNo AND h.CMP_NO = :companyCode
        AND (:userNo = 1
          OR NOT EXISTS (SELECT 1 FROM IAS_PARA_AP CROSS JOIN IAS_PARA_GEN WHERE NVL(AP_ACTV_TYPE, 0) <> 0 AND NVL(USE_ACTVTY, 0) IN (2, 3))
          OR EXISTS (
          SELECT 1 FROM IAS_PRIV_ACTVTY a WHERE a.U_ID = :userNo AND a.ACTV_NO = h.ACTV_NO
            AND NVL(a.VIEW_FLAG, 0) = 1
        ))
        AND (:userNo = 1 OR EXISTS (
          SELECT 1 FROM IAS_PRIV_AP p WHERE p.U_ID = :userNo AND p.AP_TYPE = 1
            AND p.P_TYPE = h.PR_TYPE AND NVL(p.VIEW_FLAG, 0) = 1
        ))
        AND (:userNo = 1 OR EXISTS (
          SELECT 1 FROM S_BRN_USR_PRIV b WHERE b.U_ID = :userNo AND b.BRN_NO = h.BRN_NO
            AND NVL(b.VIEW_FLAG, 0) = 1
        ))`;
      const count = await connection.execute(
        `SELECT COUNT(*), COUNT(DISTINCT h.V_CODE),
                SUM(CASE WHEN UPPER(TO_CHAR(h.APPROVED)) IN ('1', 'Y') THEN 0 ELSE 1 END)
           FROM P_REQUEST h WHERE ${filter}`,
        binds,
      );
      const listFilter = search
        ? `${filter} AND (UPPER(h.V_NAME) LIKE :search ESCAPE '!' OR UPPER(TO_CHAR(h.V_CODE)) LIKE :search ESCAPE '!' OR TO_CHAR(h.PR_NO) LIKE :search ESCAPE '!')`
        : filter;
      const listBinds = search ? { ...binds, search: `%${search.replace(/[!%_]/g, '!$&')}%` } : binds;
      const matched = search
        ? await connection.execute(`SELECT COUNT(*) FROM P_REQUEST h WHERE ${listFilter}`, listBinds)
        : null;
      // The money summary converts every line, so it is only built for the first unfiltered page.
      const withSummary = pageNo === 1 && !search;
      const totals = withSummary ? await connection.execute(
        `SELECT IAS_GEN_PKG.GET_LOCAL_CUR,
                SUM(NVL(d.I_QTY, 0) * NVL(d.I_PRICE, 0)
                    * CASE WHEN h.A_CY = IAS_GEN_PKG.GET_LOCAL_CUR THEN 1
                           ELSE IAS_GEN_PKG.GET_CUR_RATE(
                                  P_ACY => h.A_CY, P_RATE_TYPE => 1, P_DATE => h.PR_DATE
                                ) / IAS_GEN_PKG.GET_CUR_RATE(
                                  P_ACY => IAS_GEN_PKG.GET_LOCAL_CUR, P_RATE_TYPE => 1, P_DATE => h.PR_DATE
                                )
                      END)
           FROM P_REQUEST h LEFT JOIN P_REQUEST_DETAIL d ON d.PR_SER = h.PR_SER
          WHERE ${filter}`,
        binds,
      ) : null;
      const result = await connection.execute(
        `SELECT h.PR_SER, h.PR_NO, h.PR_TYPE, TO_CHAR(h.PR_DATE, 'YYYY-MM-DD'), h.V_CODE, h.V_NAME, h.PR_DESC, h.A_CY, h.APPROVED, h.W_CODE,
          h.CC_CODE, h.PJ_NO,
          (SELECT NVL(SUM(NVL(d.I_QTY, 0) * NVL(d.I_PRICE, 0)), 0)
             FROM P_REQUEST_DETAIL d WHERE d.PR_SER = h.PR_SER) AS PR_TOTAL
         FROM P_REQUEST h WHERE ${listFilter}
         ORDER BY h.PR_DATE DESC, h.PR_SER DESC OFFSET :offset ROWS FETCH NEXT :pageSize ROWS ONLY`,
        { ...listBinds, offset: (pageNo - 1) * pageSize, pageSize },
      );
      const rows = result.rows?.map(([prSer, prNo, prType, prDate, vendorCode, vendorName, description, currency, approved, warehouse, costCenter, project, total]) => ({
        PR_SER: prSer, PR_NO: prNo, PR_TYPE: prType, PR_DATE: prDate, V_CODE: vendorCode,
        V_NAME: vendorName, PR_DESC: description, A_CY: currency, APPROVED: approved,
        W_CODE: warehouse, CC_CODE: costCenter, PJ_NO: project, PR_TOTAL: total,
      })) || [];
      return {
        rows,
        total: Number(count.rows?.[0]?.[0] || 0),
        matched: Number((matched || count).rows?.[0]?.[0] || 0),
        summary: withSummary && {
          supplier_count: Number(count.rows?.[0]?.[1] || 0),
          pending_count: Number(count.rows?.[0]?.[2] || 0),
          total_local: Number(totals?.rows?.[0]?.[1] || 0),
          local_currency: String(totals?.rows?.[0]?.[0] || ''),
        },
      };
    });
    send(req, res, data.rows, {
      page_no: pageNo, page_size: pageSize, total_records: data.total, matched_records: data.matched, summary: data.summary || null,
    });
  } catch (error) {
    if (error instanceof AccessDeniedError) return res.status(403).json(failure(403, error.message, session.db_schema));
    console.error('Oracle purchase request query failed:', error?.code || error?.message);
    res.status(503).json(failure(503, 'تعذر تحميل طلبات الشراء من Oracle', session.db_schema));
  }
});

app.get('/api/v1/purchasing/requests/:reqSer/details', async (req, res) => {
  const reqSer = Number(req.params.reqSer);
  if (!Number.isSafeInteger(reqSer) || reqSer < 1) return res.status(400).json(failure(400, 'رقم تسلسل طلب الشراء غير صالح', req.session.db_schema));
  const session = req.session;
  try {
    const rows = await withSchemaConnection(session.db_schema, async connection => {
      await requirePurchaseAccess(connection, session, 'request', 'view');
      const result = await connection.execute(
        `SELECT d.RCRD_NO, d.I_CODE, d.ITM_UNT, d.I_QTY, d.I_PRICE, d.W_CODE, d.CC_CODE, d.PJ_NO,
                TO_CHAR(NULLIF(d.EXPIRE_DATE, DATE '1900-01-01'), 'YYYY-MM-DD'),
                NVL(d.I_QTY * d.I_PRICE, 0)
           FROM P_REQUEST_DETAIL d JOIN P_REQUEST h ON h.PR_SER = d.PR_SER
          WHERE d.PR_SER = :reqSer AND h.BRN_YEAR = :year AND h.ACTV_NO = :activityNo
            AND h.BRN_NO = :branchNo AND h.CMP_NO = :companyCode
            AND (:userNo = 1
          OR NOT EXISTS (SELECT 1 FROM IAS_PARA_AP CROSS JOIN IAS_PARA_GEN WHERE NVL(AP_ACTV_TYPE, 0) <> 0 AND NVL(USE_ACTVTY, 0) IN (2, 3))
          OR EXISTS (
              SELECT 1 FROM IAS_PRIV_ACTVTY a WHERE a.U_ID = :userNo AND a.ACTV_NO = h.ACTV_NO
                AND NVL(a.VIEW_FLAG, 0) = 1
            ))
            AND (:userNo = 1 OR EXISTS (
              SELECT 1 FROM IAS_PRIV_AP p WHERE p.U_ID = :userNo AND p.AP_TYPE = 1
                AND p.P_TYPE = h.PR_TYPE AND NVL(p.VIEW_FLAG, 0) = 1
            ))
            AND (:userNo = 1 OR EXISTS (
              SELECT 1 FROM S_BRN_USR_PRIV b WHERE b.U_ID = :userNo AND b.BRN_NO = h.BRN_NO
                AND NVL(b.VIEW_FLAG, 0) = 1
            ))
          ORDER BY d.RCRD_NO`,
        {
          reqSer, year: session.year, activityNo: session.activity_no,
          branchNo: Number(session.brn_no), companyCode: Number(session.comp_no),
          userNo: Number(session.usr_no),
        },
      );
      return result.rows?.map(([recordNo, itemCode, unit, quantity, price, warehouse, costCenter, project, expireDate, amount]) => ({
        RCRD_NO: recordNo, I_CODE: itemCode, ITM_UNT: unit, I_QTY: quantity,
        I_PRICE: price, W_CODE: warehouse, CC_CODE: costCenter, PJ_NO: project, EXPIRE_DATE: expireDate, AMT: amount,
      })) || [];
    });
    send(req, res, rows);
  } catch (error) {
    if (error instanceof AccessDeniedError) return res.status(403).json(failure(403, error.message, session.db_schema));
    console.error('Oracle purchase request detail query failed:', error?.code || error?.message);
    res.status(503).json(failure(503, 'تعذر تحميل تفاصيل طلب الشراء من Oracle', session.db_schema));
  }
});

app.post('/api/v1/purchasing/requests', async (req, res) => {
  const parsed = purchaseRequestSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json(failure(400, 'بيانات طلب الشراء غير صالحة', req.session.db_schema));
  if (process.env.DEMO_MODE !== 'false') {
    return res.status(503).json(failure(503, 'حفظ طلبات الشراء يتطلب اتصال Oracle', req.session.db_schema));
  }
  const request = parsed.data;
  const session = req.session;
  const requestSession = { ...session, activity_no: request.activity_no || session.activity_no };
  const updatedSession = { ...sessionClaims(session), activity_no: requestSession.activity_no };
  const token = signSession(updatedSession);
  const externalSerial = randomUUID();
  let submissionStage = 'starting Oracle request submission';
  try {
    const result = await withSchemaConnection(session.db_schema, async connection => {
      await requirePurchaseAccess(connection, requestSession, 'request', 'add');
      submissionStage = 'loading Oracle request lookups';
      if (!(await canAddToActivity(connection, requestSession))) {
        throw new OraclePackageError('النشاط المحدد غير متاح للمستخدم أو غير فعال');
      }
      const types = await getPurchaseLookup(connection, 'types', session, '', undefined, 'request');
      const currencies = await getPurchaseLookup(connection, 'currencies', session);
      const selectedItemCodes = [...new Set(request.lines.map(line => line.item_code))];
      const items = await getPurchaseItems(connection, requestSession, '', '', selectedItemCodes);
      const warehouses = await getPurchaseLookup(connection, 'warehouses', session);
      const costCenters = await getPurchaseLookup(connection, 'cost-centers', requestSession);
      const projects = await getPurchaseLookup(connection, 'projects', requestSession);
      const settings = await getPurchaseLookup(connection, 'settings', session, '', request.date);
      submissionStage = 'validating selected Oracle request values';
      if (!types.some(option => option.code === request.type)) throw new OraclePackageError('نوع طلب الشراء المحدد غير متاح للمستخدم');
      const currency = currencies.find(option => option.code.toUpperCase() === request.currency.toUpperCase());
      if (!currency) throw new OraclePackageError('العملة المحددة غير متاحة');
      const warehouseMode = settings[0]?.warehouseMode;
      const expiryRequired = settings[0]?.expirationRequired;
      if (!Number.isSafeInteger(warehouseMode) || typeof expiryRequired !== 'boolean') {
        throw new Error('Oracle purchase-request configuration is unavailable');
      }
      const costCenterHeaderRequired = settings[0]?.costCenterHeaderRequired;
      const costCenterLineRequired = settings[0]?.costCenterLineRequired;
      if (typeof costCenterHeaderRequired !== 'boolean' || typeof costCenterLineRequired !== 'boolean') {
        throw new Error('Oracle purchase-request cost-center configuration is unavailable');
      }
      if (costCenterHeaderRequired && !request.cost_center_code) {
        throw new OraclePackageError('اختر مركز التكلفة المطلوب');
      }
      if (request.cost_center_code && !costCenters.some(option => option.code === request.cost_center_code)) {
        throw new OraclePackageError('مركز التكلفة المحدد غير متاح للمستخدم أو غير فعال');
      }
      const projectHeaderRequired = settings[0]?.projectHeaderRequired;
      const projectLineRequired = settings[0]?.projectLineRequired;
      if (typeof projectHeaderRequired !== 'boolean' || typeof projectLineRequired !== 'boolean') {
        throw new Error('Oracle purchase-request project configuration is unavailable');
      }
      if (projectHeaderRequired && !request.project_no) {
        throw new OraclePackageError('اختر المشروع المطلوب');
      }
      if (request.project_no && !projects.some(option => option.code === request.project_no)) {
        throw new OraclePackageError('المشروع المحدد غير متاح أو غير فعال');
      }
      if (request.header_warehouse_code && !warehouses.some(row => row.code === request.header_warehouse_code)) {
        throw new OraclePackageError('المخزن المحدد في رأس الطلب غير متاح');
      }
      let vendorName = '';
      if (request.supplier_code) {
        vendorName = await getAllowedSupplierName(connection, requestSession, request.supplier_code);
        if (!vendorName) throw new OraclePackageError('المورد المحدد غير موجود');
      }
      if (warehouseMode === 1 && !request.header_warehouse_code) {
        throw new OraclePackageError('اختر المخزن المطلوب في رأس الطلب');
      }
      const normalizedLines = request.lines.map(line => {
        const item = items.find(option => option.code === line.item_code);
        const unit = item?.units.find(option => option.unit_code === line.unit);
        if (!item || !unit) throw new OraclePackageError(`الصنف أو الوحدة غير متاح: ${line.item_code}`);
        if (item.requiresExpiry && !line.expire_date) {
          throw new OraclePackageError(`أدخل تاريخ الانتهاء لهذا الصنف رقم الصنف=${line.item_code}`);
        }
        if (line.expire_date && line.expire_date <= request.date) {
          throw new OraclePackageError(`تاريخ الانتهاء يجب أن يكون بعد تاريخ الطلب للصنف=${line.item_code}`);
        }
        if (!warehouses.some(option => option.code === line.warehouse_code)) {
          throw new OraclePackageError(`المخزن غير متاح: ${line.warehouse_code}`);
        }
        if (warehouseMode === 1 && line.warehouse_code !== request.header_warehouse_code) {
          throw new OraclePackageError('يجب أن يطابق مخزن كل بند مخزن رأس الطلب');
        }
        if (costCenterLineRequired && !line.cost_center_code) {
          throw new OraclePackageError(`اختر مركز التكلفة للبند رقم الصنف=${line.item_code}`);
        }
        if (line.cost_center_code && !costCenters.some(option => option.code === line.cost_center_code)) {
          throw new OraclePackageError(`مركز التكلفة المحدد غير متاح للمستخدم أو غير فعال: ${line.cost_center_code}`);
        }
        if (projectLineRequired && !line.project_no) {
          throw new OraclePackageError(`اختر المشروع للبند رقم الصنف=${line.item_code}`);
        }
        if (line.project_no && !projects.some(option => option.code === line.project_no)) {
          throw new OraclePackageError(`المشروع المحدد غير متاح أو غير فعال: ${line.project_no}`);
        }
        return {
          itemCode: line.item_code,
          unit: line.unit,
          packSize: unit.pack_size,
          quantity: line.quantity,
          unitPrice: line.unit_price,
          warehouseCode: line.warehouse_code,
          costCenterCode: line.cost_center_code || '',
          projectNo: line.project_no || '',
          expireDate: line.expire_date ? line.expire_date.split('-').reverse().join('/') : '',
        };
      });
      submissionStage = 'reading Oracle date format';
      const dateFormatResult = await connection.execute(
        "SELECT VALUE FROM NLS_SESSION_PARAMETERS WHERE PARAMETER = 'NLS_DATE_FORMAT'",
        {}, { maxRows: 1 },
      );
      const dateResult = await connection.execute(
        "SELECT TO_CHAR(TO_DATE(:requestDate, 'YYYY-MM-DD'), :dateFormat) FROM DUAL",
        { requestDate: request.date, dateFormat: dateFormatResult.rows?.[0]?.[0] },
        { maxRows: 1 },
      );
      const oracleDate = dateResult.rows?.[0]?.[0];
      if (typeof oracleDate !== 'string' || !oracleDate) throw new OraclePackageError('تعذر تنسيق تاريخ طلب الشراء وفق إعدادات Oracle');
      const requestXml = buildPurchaseRequestXml({
        type: request.type,
        date: request.date,
        currency: currency.code,
        supplierCode: request.supplier_code,
        headerWarehouse: request.header_warehouse_code,
        costCenterCode: request.cost_center_code,
        projectNo: request.project_no,
        description: request.description,
        lines: normalizedLines,
      }, requestSession, vendorName, externalSerial, oracleDate);
      // Re-check immediately before the irreversible Oracle package call.
      await assertOracleUserActive(connection, requestSession.usr_no);
      await requirePurchaseAccess(connection, requestSession, 'request', 'add');
      if (!(await canAddToActivity(connection, requestSession))) {
        throw new AccessDeniedError('تم إلغاء صلاحية النشاط قبل حفظ طلب الشراء');
      }
      const oracle = await getOracleDriver();
      submissionStage = 'calling Oracle purchase-request insert package';
      const procedureResult = await connection.execute(
        `BEGIN APS_API_TRNS_PKG.INSRT_DOC_INTO_ONYX(
           P_DOC_TYP => :docType,
           P_COMMIT_FLG => :commitFlag,
           P_CLC_TAX_METHOD => :taxMethod,
           P_LNG_NO => :languageNo,
           P_RQST => :requestXml,
           P_JSON_RSLT => :packageResult
         ); END;`,
        {
          docType: PURCHASE_REQUEST_DOC_TYPE,
          commitFlag: 1,
          taxMethod: 1,
          languageNo: Number(session.lang_no),
          requestXml: { val: requestXml, dir: oracle.BIND_INOUT, type: oracle.CLOB },
          packageResult: { dir: oracle.BIND_OUT, type: oracle.STRING, maxSize: 4000 },
        },
      );
      submissionStage = 'reading Oracle purchase-request insert result';
      const inserted = parsePurchaseOrderInsertResult(procedureResult.outBinds?.packageResult);
      return { req_no: inserted.po_no, req_ser: inserted.po_ser, warning: inserted.warning };
    });
    res.json({ ...envelope([result], {}, session.db_schema), token, session: updatedSession });
  } catch (error) {
    if (error instanceof InactiveUserError || error instanceof MissingUserError) {
      sessionRevocations.revoke(session);
      return res.status(401).json(failure(401, error.message, session.db_schema));
    }
    if (error instanceof AccessDeniedError) return res.status(403).json(failure(403, error.message, session.db_schema));
    if (error instanceof OraclePackageError) {
      const status = Number(error.code) === 20999 ? 409 : 422;
      return res.status(status).json(failure(status, error.message, session.db_schema));
    }
    console.error(`Oracle purchase request submission failed during ${submissionStage}:`, error?.code || error?.name || 'unknown error', error?.message || '');
    res.status(503).json(failure(503, 'تعذر حفظ طلب الشراء عبر Oracle', session.db_schema));
  }
});

app.post('/api/v1/purchasing/orders', async (req, res) => {
  const parsed = purchaseOrderSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json(failure(400, 'بيانات أمر الشراء غير صالحة', req.session.db_schema));
  if (process.env.DEMO_MODE !== 'false') {
    return res.status(503).json(failure(503, 'حفظ أوامر الشراء يتطلب اتصال Oracle', req.session.db_schema));
  }
  const order = parsed.data;
  const session = req.session;
  const orderSession = { ...session, activity_no: order.activity_no || session.activity_no };
  const updatedSession = { ...sessionClaims(session), activity_no: orderSession.activity_no };
  const token = signSession(updatedSession);
  const externalSerial = randomUUID();
  let submissionStage = 'starting Oracle submission';
  try {
    const result = await withSchemaConnection(session.db_schema, async connection => {
      await requirePurchaseAccess(connection, orderSession, 'order', 'add');
      submissionStage = 'loading Oracle lookups';
      if (!(await canAddToActivity(connection, orderSession))) {
        throw new OraclePackageError('النشاط المحدد غير متاح للمستخدم أو غير فعال');
      }
      const types = await getPurchaseLookup(connection, 'types', session, '', undefined, 'order');
      const currencies = await getPurchaseLookup(connection, 'currencies', session);
      const taxes = await getPurchaseLookup(connection, 'taxes', session);
      const selectedItemCodes = [...new Set(order.lines.map(line => line.item_code))];
      const items = await getPurchaseItems(connection, orderSession, '', '', selectedItemCodes);
      const warehouses = await getPurchaseLookup(connection, 'warehouses', session);
      const costCenters = await getPurchaseLookup(connection, 'cost-centers', orderSession);
      const projects = await getPurchaseLookup(connection, 'projects', orderSession);
      const settings = await getPurchaseLookup(connection, 'settings', session, '', order.date);
      submissionStage = 'validating selected Oracle values';
      if (!types.some(option => option.code === order.type)) throw new OraclePackageError('نوع أمر الشراء المحدد غير متاح للمستخدم');
      const currency = currencies.find(option => option.code.toUpperCase() === order.currency.toUpperCase());
      if (!currency) throw new OraclePackageError('العملة المحددة غير متاحة');
      const vatRequired = settings[0]?.vatRequired;
      if (typeof vatRequired !== 'boolean') throw new Error('Oracle purchase-order tax configuration is unavailable');
      if (vatRequired && !taxes.length) throw new OraclePackageError('الضريبة مفعلة لهذا التاريخ، لكن لا توجد طريقة ضريبة متاحة للفرع');
      if (vatRequired && order.tax_type == null) throw new OraclePackageError('اختر طريقة الضريبة المطلوبة');
      if (order.tax_type != null && !taxes.some(option => option.code === order.tax_type)) {
        throw new OraclePackageError('طريقة الضريبة المحددة غير متاحة');
      }
      const warehouseMode = settings[0]?.warehouseMode;
      if (!Number.isSafeInteger(warehouseMode)) throw new Error('Oracle purchase-order warehouse configuration is unavailable');
      const expiryRequired = settings[0]?.expirationRequired;
      if (typeof expiryRequired !== 'boolean') throw new Error('Oracle purchase-order expiry configuration is unavailable');
      const costCenterHeaderRequired = settings[0]?.costCenterHeaderRequired;
      const costCenterLineRequired = settings[0]?.costCenterLineRequired;
      const projectHeaderRequired = settings[0]?.projectHeaderRequired;
      const projectLineRequired = settings[0]?.projectLineRequired;
      if ([costCenterHeaderRequired, costCenterLineRequired, projectHeaderRequired, projectLineRequired]
        .some(value => typeof value !== 'boolean')) {
        throw new Error('Oracle purchase-order center or project configuration is unavailable');
      }
      if (costCenterHeaderRequired && !order.cost_center_code) throw new OraclePackageError('اختر مركز التكلفة المطلوب');
      if (order.cost_center_code && !costCenters.some(option => option.code === order.cost_center_code)) {
        throw new OraclePackageError('مركز التكلفة المحدد غير متاح للمستخدم أو غير فعال');
      }
      if (projectHeaderRequired && !order.project_no) throw new OraclePackageError('اختر المشروع المطلوب');
      if (order.project_no && !projects.some(option => option.code === order.project_no)) {
        throw new OraclePackageError('المشروع المحدد غير متاح أو غير فعال');
      }
      if (warehouseMode === 1 && new Set(order.lines.map(line => line.warehouse_code)).size > 1) {
        throw new OraclePackageError('إعداد Oracle الحالي يفرض اختيار مخزن واحد لجميع البنود');
      }
      for (const line of order.lines) {
        const item = items.find(option => option.code === line.item_code);
        const unit = item?.units.find(option => option.unit_code === line.unit);
        if (!item || !unit) {
          throw new OraclePackageError(`الصنف أو الوحدة غير متاح: ${line.item_code}`);
        }
        if (item.requiresExpiry && !line.expire_date) {
          throw new OraclePackageError(`أدخل تاريخ الانتهاء لهذا الصنف رقم الصنف=${line.item_code}`);
        }
        if (line.expire_date && line.expire_date <= order.date) {
          throw new OraclePackageError(`تاريخ الانتهاء يجب أن يكون بعد تاريخ الأمر للصنف=${line.item_code}`);
        }
        if (!warehouses.some(warehouse => warehouse.code === line.warehouse_code)) {
          throw new OraclePackageError(`المخزن غير متاح: ${line.warehouse_code}`);
        }
        if (costCenterLineRequired && !line.cost_center_code) {
          throw new OraclePackageError(`اختر مركز التكلفة للبند رقم الصنف=${line.item_code}`);
        }
        if (line.cost_center_code && !costCenters.some(option => option.code === line.cost_center_code)) {
          throw new OraclePackageError(`مركز التكلفة المحدد غير متاح للمستخدم أو غير فعال: ${line.cost_center_code}`);
        }
        if (projectLineRequired && !line.project_no) {
          throw new OraclePackageError(`اختر المشروع للبند رقم الصنف=${line.item_code}`);
        }
        if (line.project_no && !projects.some(option => option.code === line.project_no)) {
          throw new OraclePackageError(`المشروع المحدد غير متاح أو غير فعال: ${line.project_no}`);
        }
      }
      submissionStage = 'querying currency rate';
      const rateResult = await connection.execute(
        `SELECT IAS_GEN_PKG.GET_CUR_RATE(
           P_ACY => :currencyCode,
           P_RATE_TYPE => 1,
           P_DATE => TO_DATE(:orderDate, 'YYYY-MM-DD')
         ) FROM DUAL`,
        { currencyCode: currency.code, orderDate: order.date },
        { maxRows: 1 },
      );
      submissionStage = 'validating currency rate';
      const currencyRate = Number(rateResult.rows?.[0]?.[0]);
      if (!Number.isFinite(currencyRate) || currencyRate <= 0) throw new OraclePackageError('تعذر الحصول على سعر صرف صالح للعملة والتاريخ المحددين');

      submissionStage = 'validating supplier';
      const vendorName = await getAllowedSupplierName(connection, orderSession, order.supplier_code);
      if (!vendorName) throw new OraclePackageError('المورد المحدد غير موجود');

      submissionStage = 'reading Oracle date format';
      const dateFormatResult = await connection.execute(
        "SELECT VALUE FROM NLS_SESSION_PARAMETERS WHERE PARAMETER = 'NLS_DATE_FORMAT'",
        {},
        { maxRows: 1 },
      );
      submissionStage = 'formatting order date';
      const oracleDateResult = await connection.execute(
        "SELECT TO_CHAR(TO_DATE(:orderDate, 'YYYY-MM-DD'), :dateFormat) FROM DUAL",
        { orderDate: order.date, dateFormat: dateFormatResult.rows?.[0]?.[0] },
        { maxRows: 1 },
      );
      const oracleDate = oracleDateResult.rows?.[0]?.[0];
      if (typeof oracleDate !== 'string' || !oracleDate) throw new OraclePackageError('تعذر تنسيق تاريخ أمر الشراء وفق إعدادات Oracle');

      const normalizedOrder = {
        type: order.type,
        taxType: order.tax_type,
        date: order.date,
        supplierCode: order.supplier_code,
        currency: currency.code,
        description: order.description,
        costCenterCode: order.cost_center_code || '',
        projectNo: order.project_no || '',
        lines: order.lines.map(line => {
          const item = items.find(option => option.code === line.item_code);
          const unit = item?.units.find(option => option.unit_code === line.unit);
          return {
            itemCode: line.item_code,
            unit: line.unit,
            packSize: unit?.pack_size || 1,
            quantity: line.quantity,
            unitPrice: line.unit_price,
            discountAmount: line.discount_amount,
            warehouseCode: line.warehouse_code,
            costCenterCode: line.cost_center_code || '',
            projectNo: line.project_no || '',
            expireDate: line.expire_date ? line.expire_date.split('-').reverse().join('/') : '',
          };
        }),
      };
      const requestXml = buildPurchaseOrderXml(normalizedOrder, orderSession, vendorName, currencyRate, externalSerial, oracleDate);
      // Re-check immediately before the irreversible Oracle package call.
      await assertOracleUserActive(connection, orderSession.usr_no);
      await requirePurchaseAccess(connection, orderSession, 'order', 'add');
      if (!(await canAddToActivity(connection, orderSession))) {
        throw new AccessDeniedError('تم إلغاء صلاحية النشاط قبل حفظ أمر الشراء');
      }
      const oracle = await getOracleDriver();
      submissionStage = 'calling Oracle order insert package';
      const procedureResult = await connection.execute(
        `BEGIN APS_API_TRNS_PKG.INSRT_DOC_INTO_ONYX(
           P_DOC_TYP => :docType,
           P_COMMIT_FLG => :commitFlag,
           P_CLC_TAX_METHOD => :taxMethod,
           P_LNG_NO => :languageNo,
           P_RQST => :request,
           P_JSON_RSLT => :packageResult
         ); END;`,
        {
          docType: 42,
          commitFlag: 1,
          taxMethod: 1,
          languageNo: Number(session.lang_no),
          request: { val: requestXml, dir: oracle.BIND_INOUT, type: oracle.CLOB },
          packageResult: { dir: oracle.BIND_OUT, type: oracle.STRING, maxSize: 4000 },
        },
      );
      submissionStage = 'reading Oracle insert result';
      const packageResult = procedureResult.outBinds?.packageResult;
      return parsePurchaseOrderInsertResult(packageResult);
    });
    res.json({ ...envelope([result], {}, session.db_schema), token, session: updatedSession });
  } catch (error) {
    if (error instanceof InactiveUserError || error instanceof MissingUserError) {
      sessionRevocations.revoke(session);
      return res.status(401).json(failure(401, error.message, session.db_schema));
    }
    if (error instanceof AccessDeniedError) return res.status(403).json(failure(403, error.message, session.db_schema));
    if (error instanceof OraclePackageError) {
      const status = Number(error.code) === 20999 ? 409 : 422;
      return res.status(status).json(failure(status, error.message, session.db_schema));
    }
    console.error(`Oracle purchase order submission failed during ${submissionStage}:`, error?.code || error?.name || 'unknown error', error?.message || '');
    res.status(503).json(failure(503, 'تعذر إرسال أمر الشراء للاعتماد عبر Oracle', session.db_schema));
  }
});

app.get('/api/v1/purchasing/orders/:poSer/details', async (req, res) => {
  const poSer = Number(req.params.poSer);
  if (!Number.isSafeInteger(poSer) || poSer < 1) return res.status(400).json(failure(400, 'رقم تسلسل أمر الشراء غير صالح', req.session.db_schema));
  const session = req.session;
  try {
    const rows = await withSchemaConnection(session.db_schema, async connection => {
      await requirePurchaseAccess(connection, session, 'order', 'view');
      const result = await connection.execute(
        `SELECT d.RCRD_NO, d.I_CODE, d.ITM_UNT, d.I_QTY, d.I_PRICE, NVL(d.DIS_AMT, 0), NVL(d.VAT_AMT, 0), d.W_CODE, d.CC_CODE, d.PJ_NO,
          NVL(d.I_QTY * d.I_PRICE - NVL(d.DIS_AMT, 0) + NVL(d.VAT_AMT, 0), 0)
         FROM P_ORDER_DETAIL d JOIN P_ORDER h ON h.PO_SER = d.PO_SER
         WHERE d.PO_SER = :poSer AND h.BRN_YEAR = :year AND h.ACTV_NO = :activityNo
           AND h.BRN_NO = :branchNo AND h.CMP_NO = :companyCode
           AND (:userNo = 1
          OR NOT EXISTS (SELECT 1 FROM IAS_PARA_AP CROSS JOIN IAS_PARA_GEN WHERE NVL(AP_ACTV_TYPE, 0) <> 0 AND NVL(USE_ACTVTY, 0) IN (2, 3))
          OR EXISTS (
             SELECT 1 FROM IAS_PRIV_ACTVTY a WHERE a.U_ID = :userNo AND a.ACTV_NO = h.ACTV_NO
               AND NVL(a.VIEW_FLAG, 0) = 1
           ))
           AND (:userNo = 1 OR EXISTS (
             SELECT 1 FROM IAS_PRIV_AP p WHERE p.U_ID = :userNo AND p.AP_TYPE = 2
               AND p.P_TYPE = h.PO_TYPE AND NVL(p.VIEW_FLAG, 0) = 1
           ))
           AND (:userNo = 1 OR EXISTS (
             SELECT 1 FROM S_BRN_USR_PRIV b WHERE b.U_ID = :userNo AND b.BRN_NO = h.BRN_NO
               AND NVL(b.VIEW_FLAG, 0) = 1
           ))
         ORDER BY d.DOC_SEQUENCE, d.RCRD_NO`,
        {
          poSer, year: session.year, activityNo: session.activity_no,
          branchNo: Number(session.brn_no), companyCode: Number(session.comp_no),
          userNo: Number(session.usr_no),
        },
      );
      return result.rows?.map(([recordNo, itemCode, unit, quantity, price, discount, vat, warehouse, costCenter, project, amount]) => ({
        RCRD_NO: recordNo, I_CODE: itemCode, ITM_UNT: unit, I_QTY: quantity,
        I_PRICE: price, DIS_AMT: discount, VAT_AMT: vat, W_CODE: warehouse,
        CC_CODE: costCenter, PJ_NO: project, AMT: amount,
      })) || [];
    });
    send(req, res, rows);
  } catch (error) {
    if (error instanceof AccessDeniedError) return res.status(403).json(failure(403, error.message, session.db_schema));
    console.error('Oracle purchase order detail query failed:', error?.code || error?.message);
    res.status(503).json(failure(503, 'تعذر تحميل تفاصيل أمر الشراء من Oracle', session.db_schema));
  }
});

app.use('/api/v1', (_req, res) => res.status(404).json(failure(404, 'المسار المطلوب غير موجود')));
app.use((error, _req, res, _next) => {
  console.error(error);
  res.status(500).json(failure(500, 'حدث خطأ داخلي'));
});

app.listen(port, host, () => console.log(`ERP API listening on ${host}:${port}`));
