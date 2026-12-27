import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createSessionRevocations } from '../src/security/session-revocations.js';

test('a logged-out session stays revoked after a restart', () => {
  const folder = mkdtempSync(join(tmpdir(), 'revoked-'));
  const file = join(folder, 'data', 'revoked.json');
  const session = { sid: 'abc', exp: Math.floor(Date.now() / 1000) + 60 };
  createSessionRevocations(file).revoke(session);
  assert.equal(createSessionRevocations(file).isRevoked(session), true);
  assert.equal(createSessionRevocations(file).isRevoked({ sid: 'other', exp: session.exp }), false);
  rmSync(folder, { recursive: true, force: true });
});
