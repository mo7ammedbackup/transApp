export function createSessionRevocations() {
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

  return {
    revoke(session) {
      if (!Number.isFinite(session.exp)) return;
      if (typeof session.sid === 'string' && session.sid) {
        const expiresAt = Math.max(session.exp, revokedSessions.get(session.sid) || 0);
        revokedSessions.set(session.sid, expiresAt);
      } else if (typeof session.jti === 'string' && session.jti) {
        revokedTokens.set(session.jti, session.exp);
      }
    },
    isRevoked(session, now = Math.floor(Date.now() / 1000)) {
      pruneExpired(now);
      return (typeof session.sid === 'string' && revokedSessions.has(session.sid))
        || (typeof session.jti === 'string' && revokedTokens.has(session.jti));
    },
  };
}
