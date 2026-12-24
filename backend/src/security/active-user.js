export class InactiveUserError extends Error {
  constructor() {
    super('حساب المستخدم موقوف، يرجى مراجعة مسؤول النظام');
    this.name = 'InactiveUserError';
  }
}

export class MissingUserError extends Error {
  constructor() {
    super('حساب المستخدم لم يعد متاحاً، يرجى تسجيل الدخول مجدداً');
    this.name = 'MissingUserError';
  }
}

export function assertUserActiveStatus(inactive) {
  if (inactive === null || inactive === 0 || inactive === '0') return;
  if (inactive === 1 || inactive === '1') throw new InactiveUserError();
  throw new Error('Oracle returned an invalid USER_R.INACTIVE value');
}

export async function assertOracleUserActive(connection, userNo) {
  const result = await connection.execute(
    'SELECT NVL(INACTIVE, 0) FROM USER_R WHERE U_ID = :userNo',
    { userNo },
    { maxRows: 1 },
  );
  if (!result.rows?.length) throw new MissingUserError();

  assertUserActiveStatus(result.rows[0][0]);
}
