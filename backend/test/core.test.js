import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveSchema, resolveSchemaForContext } from '../src/security/schema.js';
import { buildSafeFilter } from '../src/security/safe-filter.js';
import { parseClob } from '../src/oracle/clob-parser.js';
import {
  buildPurchaseRequestXml,
  buildPurchaseOrderXml,
  normalizePurchaseItemRows,
  PURCHASE_REQUEST_DOC_TYPE,
  OraclePackageError,
  parseCurrencies,
  parseItems,
  parsePurchaseOrderInsertResult,
  parsePurchaseTypes,
  parseTaxTypes,
  parseWarehouses,
} from '../src/oracle/purchasing.js';
import { envelope } from '../src/common/envelope.js';
import { decryptLegacyPassword } from '../src/security/legacy-password.js';
import { assertOracleUserActive, InactiveUserError, MissingUserError } from '../src/security/active-user.js';
import { createSessionRevocations } from '../src/security/session-revocations.js';

test('schema resolver rejects injection', () => {
  assert.equal(resolveSchema('IAS_2026'), 'IAS_2026');
  assert.throws(() => resolveSchema('IAS; DROP TABLE USERS'));
});

test('schema derives from fiscal year and activity', () => {
  assert.equal(resolveSchemaForContext(2026, '1'), 'IAS20261');
  assert.equal(resolveSchemaForContext(2026, '3'), 'IAS20263');
  assert.throws(() => resolveSchemaForContext(2026, '1;DROP'));
});

test('safe filters escape literals and reject injected fields', () => {
  assert.equal(buildSafeFilter([{ field: 'ITM_CODE', op: '=', value: "A'B" }]), "ITM_CODE = 'A''B'");
  assert.throws(() => buildSafeFilter([{ field: 'ITM_CODE;DROP', op: '=', value: 'x' }]));
});

test('CLOB parser repairs concatenated JSON and unwraps Oracle keys', () => {
  assert.deepEqual(parseClob('{"A":1}{"A":2}'), [{ A: 1 }, { A: 2 }]);
  assert.deepEqual(parseClob('{"ROWSET":{"ROW":{"A":1}}}'), [{ A: 1 }]);
  assert.deepEqual(parseClob(''), []);
});

test('purchase lookups parse package XML rows and localized labels', () => {
  assert.deepEqual(parsePurchaseTypes('<ROWSET><PREQ_TYPES><PR_NAME>3 - Supplies</PR_NAME></PREQ_TYPES></ROWSET>'), [
    { code: 3, name: 'Supplies' },
  ]);
  assert.deepEqual(parseItems('<ROWSET><ROW><I_CODE>IT-1</I_CODE><I_NAME>Paper</I_NAME><UNIT>Box</UNIT></ROW></ROWSET>'), [
    { code: 'IT-1', name: 'Paper', unit: 'Box' },
  ]);
  assert.deepEqual(parseWarehouses('<ROWSET><ROW><W_CODE>12</W_CODE><W_NAME>Main</W_NAME></ROW></ROWSET>'), [
    { code: 12, name: 'Main' },
  ]);
  assert.deepEqual(parseCurrencies('<ROWSET><ROW><CUR_CODE>USD</CUR_CODE><CUR_NAME>Dollar</CUR_NAME><CUR_E_NAME>US Dollar</CUR_E_NAME></ROW></ROWSET>', 2), [
    { code: 'USD', name: 'US Dollar' },
  ]);
  assert.deepEqual(parseTaxTypes('<ROWSET><ROW><CLC_TYP_NO_TAX>4</CLC_TYP_NO_TAX><CLC_TYP_L_NM>Standard</CLC_TYP_L_NM><CLC_TYP_F_NM>Standard tax</CLC_TYP_F_NM></ROW></ROWSET>', 2), [
    { code: 4, name: 'Standard tax' },
  ]);
  assert.deepEqual(parseTaxTypes(null, 1), []);
});

test('purchase request XML escapes text and derives context from the signed session', () => {
  const xml = buildPurchaseOrderXml({
    type: 3,
    taxType: 4,
    date: '08-DEC-26',
    supplierCode: 'V&1',
    currency: 'USD',
    description: 'Tools <urgent> & safe',
    costCenterCode: 'CC-10',
    projectNo: 'PJ-20',
    lines: [{
      itemCode: 'IT&1',
      unit: 'Box',
      quantity: 2,
      unitPrice: 10,
      discountAmount: 1,
      warehouseCode: 12,
      costCenterCode: 'CC-11',
      projectNo: 'PJ-21',
      expireDate: '09/12/2027',
    }],
  }, {
    usr_no: '7',
    comp_no: 2,
    brn_no: '1',
    year: 2026,
    activity_no: '10',
  }, 'Supplier & Sons', 1.25, 'serial-1');
  assert.match(xml, /<PO_TYPE>3<\/PO_TYPE>/);
  assert.match(xml, /<PUR_TYPE>1<\/PUR_TYPE>/);
  assert.match(xml, /<CC_CODE>CC-10<\/CC_CODE>/);
  assert.match(xml, /<PJ_NO>PJ-20<\/PJ_NO>/);
  assert.match(xml, /<CC_CODE>CC-11<\/CC_CODE>/);
  assert.match(xml, /<PJ_NO>PJ-21<\/PJ_NO>/);
  assert.match(xml, /<CLC_TYP_NO_TAX>4<\/CLC_TYP_NO_TAX>/);
  assert.match(xml, /<DOC_SER_EXTRNL>serial-1<\/DOC_SER_EXTRNL>/);
  assert.match(xml, /<BRN_YEAR>2026<\/BRN_YEAR>/);
  assert.match(xml, /<ACTV_NO>10<\/ACTV_NO>/);
  assert.match(xml, /<CLC_TYP_NO_TAX>4<\/CLC_TYP_NO_TAX>/);
  assert.match(xml, /Supplier &amp; Sons/);
  assert.match(xml, /Tools &lt;urgent&gt; &amp; safe/);
  assert.match(xml, /<DISC_AMY>1<\/DISC_AMY>/);
  assert.match(xml, /<EXPIRE_DATE>09\/12\/2027<\/EXPIRE_DATE>/);
  const noTaxXml = buildPurchaseOrderXml({
    type: 3, taxType: null, date: '08-DEC-26', supplierCode: 'V1', currency: 'USD', description: '',
    lines: [{ itemCode: 'IT-1', unit: 'Box', quantity: 1, unitPrice: 1, discountAmount: 0, warehouseCode: 12 }],
  }, { usr_no: '7', comp_no: 2, brn_no: '1', year: 2026, activity_no: '10' }, 'Supplier', 1, 'serial-2');
  assert.match(noTaxXml, /<CLC_TYP_NO_TAX><\/CLC_TYP_NO_TAX>/);
});

test('purchase request XML follows the Oracle PR_REQUEST cursor contract', () => {
  assert.equal(PURCHASE_REQUEST_DOC_TYPE, 40);
  const xml = buildPurchaseRequestXml({
    type: 2,
    date: '08-DEC-26',
    currency: 'SAR',
    supplierCode: '',
    description: 'Internal stock request',
    costCenterCode: '1101',
    projectNo: '102',
    lines: [{
      itemCode: 'IT&1', unit: 'Box', packSize: 12, quantity: 3, unitPrice: 0,
      warehouseCode: 12, expireDate: '09/12/2027',
      costCenterCode: 'CC-DETAIL',
      projectNo: 'PJ-DETAIL',
    }],
  }, {
    usr_no: '7', comp_no: 2, brn_no: '1', year: 2026, activity_no: '10',
  }, '', 'request-1');
  assert.match(xml, /^<PR_REQUEST><P_REQUEST>/);
  assert.match(xml, /<PR_TYPE>2<\/PR_TYPE>/);
  assert.match(xml, /<A_CY>SAR<\/A_CY>/);
  assert.match(xml, /<V_CODE><\/V_CODE>/);
  assert.match(xml, /<CC_CODE>1101<\/CC_CODE>/);
  assert.match(xml, /<PJ_NO>102<\/PJ_NO>/);
  assert.match(xml, /<CC_CODE>CC-DETAIL<\/CC_CODE>/);
  assert.match(xml, /<PJ_NO>PJ-DETAIL<\/PJ_NO>/);
  assert.match(xml, /<DOC_SER_EXTRNL>request-1<\/DOC_SER_EXTRNL>/);
  assert.match(xml, /<P_REQUEST_DTL><I_CODE>IT&amp;1<\/I_CODE>/);
  assert.match(xml, /<P_SIZE>12<\/P_SIZE>/);
  assert.match(xml, /<EXPIRE_DATE>09\/12\/2027<\/EXPIRE_DATE>/);
  assert.match(xml, /<BRN_YEAR>2026<\/BRN_YEAR>/);
});

test('purchase item normalization prefers purchase unit and falls back to main unit with unit prices', () => {
  const rows = [
    ['IT-1', 'ورق', 'Paper', 1, 'EA', 1, 1, 0, '1001'],
    ['IT-1', 'ورق', 'Paper', 1, 'BOX', 12, 0, 1, '1002'],
    ['IT-2', 'قلم', 'Pen', 0, 'EA', 1, 1, 0, '2001'],
  ];
  const prices = new Map([['IT-1\u0000EA', 2], ['IT-1\u0000BOX', 20], ['IT-2\u0000EA', 3]]);
  const items = normalizePurchaseItemRows(rows, prices, 1);
  assert.equal(items[0].default_pur_unit, 'BOX');
  assert.equal(items[0].main_unit, 'EA');
  assert.equal(items[0].last_pur_price, 20);
  assert.equal(items[0].units[0].last_pur_price, 2);
  assert.equal(items[0].item_name_en, 'Paper');
  assert.equal(items[0].requiresExpiry, true);
  assert.equal(items[1].default_pur_unit, 'EA');
  assert.equal(items[1].last_pur_price, 3);
  assert.equal(items[1].requiresExpiry, false);
});

test('barcode unit overrides the purchase-unit default only for an exact matched barcode', () => {
  const rows = [
    ['IT-1', 'ورق', 'Paper', 1, 'EA', 1, 1, 0, '1001', 0],
    ['IT-1', 'ورق', 'Paper', 1, 'BOX', 12, 0, 1, '1002', 1],
  ];
  const prices = new Map([['IT-1\u0000EA', 2], ['IT-1\u0000BOX', 24]]);
  const [item] = normalizePurchaseItemRows(rows, prices, 1);
  assert.equal(item.default_pur_unit, 'BOX');
  assert.equal(item.barcode_unit, 'BOX');
  assert.equal(item.last_pur_price, 24);
  assert.equal(item.units.find(unit => unit.unit_code === 'BOX').matched_barcode, true);
});

test('purchase insertion response distinguishes package errors from success', () => {
  assert.deepEqual(parsePurchaseOrderInsertResult('{"_Result":{"_Doc_No":"25","_Doc_Ser":"100","_ErrNo":0}}'), {
    po_no: 25, po_ser: 100, warning: '',
  });
  assert.throws(
    () => parsePurchaseOrderInsertResult('{"_Result":{"_ErrMsg":"invalid type","_ErrNo":20739}}'),
    error => error instanceof OraclePackageError && error.code === 20739,
  );
  assert.throws(
    () => parsePurchaseOrderInsertResult('{"_Result":{"_ErrMsg":"invalid activity\ncheck IAS_ACTVTY","_ErrNo":2291}}'),
    error => error instanceof OraclePackageError && error.message === 'invalid activity\ncheck IAS_ACTVTY',
  );
  assert.throws(() => parsePurchaseOrderInsertResult('not-json'));
});

test('response envelope guarantees array data and schema metadata', () => {
  assert.deepEqual(envelope({ A: 1 }, {}, 'IAS_2026').data, [{ A: 1 }]);
  assert.equal(envelope([], {}, 'IAS_2026').meta.schema, 'IAS_2026');
  assert.deepEqual(envelope([], { summary: { total_records: 25 } }, 'IAS_2026').meta.summary, { total_records: 25 });
});

test('legacy password cipher subtracts the stored string length from ASCII values', () => {
  assert.equal(decryptLegacyPassword('5678'), '1234');
  assert.equal(decryptLegacyPassword('2   '), '1');
  assert.equal(decryptLegacyPassword(''), null);
  assert.equal(decryptLegacyPassword('\u0001'), null);
});

test('protected Oracle sessions allow active users and reject disabled or missing users', async () => {
  const queriedUsers = [];
  const connectionFor = status => ({
    async execute(sql, binds, options) {
      assert.match(sql, /NVL\(INACTIVE, 0\) FROM USER_R WHERE U_ID = :userNo/);
      assert.deepEqual(options, { maxRows: 1 });
      queriedUsers.push(binds.userNo);
      return { rows: status === 'missing' ? [] : [[status]] };
    },
  });

  await assertOracleUserActive(connectionFor(0), '17');
  await assertOracleUserActive(connectionFor(null), '18');
  await assert.rejects(assertOracleUserActive(connectionFor(1), '19'), error =>
    error instanceof InactiveUserError && error.message === 'حساب المستخدم موقوف، يرجى مراجعة مسؤول النظام');
  await assert.rejects(assertOracleUserActive(connectionFor('missing'), '20'), MissingUserError);
  await assert.rejects(assertOracleUserActive(connectionFor(2), '21'), /invalid USER_R\.INACTIVE/);
  await assert.rejects(assertOracleUserActive(connectionFor(''), '22'), /invalid USER_R\.INACTIVE/);
  assert.deepEqual(queriedUsers, ['17', '18', '19', '20', '21', '22']);
});

test('revoking a session invalidates all renewed tokens until their session expires', () => {
  const revocations = createSessionRevocations();
  const original = { sid: 'session-1', jti: 'token-1', exp: 200 };
  const renewed = { sid: 'session-1', jti: 'token-2', exp: 300 };

  revocations.revoke(renewed);
  revocations.revoke(original);
  assert.equal(revocations.isRevoked(original, 100), true);
  assert.equal(revocations.isRevoked(renewed, 100), true);
  assert.equal(revocations.isRevoked(renewed, 250), true);
  assert.equal(revocations.isRevoked(renewed, 299), true);
  assert.equal(revocations.isRevoked(renewed, 300), false);
});

test('revocation falls back to the token ID for sessions without a session ID', () => {
  const revocations = createSessionRevocations();
  const session = { jti: 'legacy-token', exp: 200 };

  revocations.revoke(session);
  assert.equal(revocations.isRevoked(session, 100), true);
  assert.equal(revocations.isRevoked(session, 200), false);
});
