import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

// With a file path, revoked sessions survive a server restart.
export function createSessionRevocations(file) {
  const revokedTokens = new Map();
  const revokedSessions = new Map();

  function pruneExpired(now) {
    for (const [id, expiresAt] of revokedTokens) {
      if (expiresAt <= now) revokedTokens.delete(id);
    }
    for (const [id, expiresAt] of revokedSessions) {
      if (expiresAt <= now) revokedSessions.delete(id);
    }
  }

  if (file) {
    try {
      const stored = JSON.parse(readFileSync(file, 'utf8'));
      for (const [id, expiresAt] of stored.tokens || []) revokedTokens.set(id, expiresAt);
      for (const [id, expiresAt] of stored.sessions || []) revokedSessions.set(id, expiresAt);
    } catch (error) {
      if (error.code !== 'ENOENT') console.error('Could not read revoked sessions:', error.message);
    }
  }

  function save() {
    if (!file) return;
    try {
      pruneExpired(Math.floor(Date.now() / 1000));
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(`${file}.tmp`, JSON.stringify({ tokens: [...revokedTokens], sessions: [...revokedSessions] }));
      renameSync(`${file}.tmp`, file);
    } catch (error) {
      // Logout still works for this process if the folder is not writable.
      console.error('Could not save revoked sessions:', error.message);
    }
  }

  return {
    revoke(session) {
      if (!Number.isFinite(session.exp)) return;
      if (typeof session.sid === 'string' && session.sid) {
        const expiresAt = Math.max(session.exp, revokedSessions.get(session.sid) || 0);
        revokedSessions.set(session.sid, expiresAt);
      } else if (typeof session.jti === 'string' && session.jti) {
        revokedTokens.set(session.jti, session.exp);
      }
      save();
    },
    isRevoked(session, now = Math.floor(Date.now() / 1000)) {
      pruneExpired(now);
      return (typeof session.sid === 'string' && revokedSessions.has(session.sid))
        || (typeof session.jti === 'string' && revokedTokens.has(session.jti));
    },
  };
}
