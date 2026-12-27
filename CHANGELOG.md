# Changelog

## 2026-12-27 — Phase 4 register paging

- The purchase registers load 25 documents per page and search on the server.
- Requests slower than `SLOW_REQUEST_MS` (default 1000) are logged.
- Known risk, accepted: permissions are checked just before the Oracle insert, not in the same locked transaction, so a revocation in that short window does not stop the save.

## 2026-12-18 — Phase 1 account-status enforcement

- Oracle-backed protected requests now re-check `USER_R.INACTIVE`; disabled or missing users have their current JWT revoked and receive HTTP 401. Logout remains available if Oracle is unavailable.
- Login now rejects malformed `USER_R.INACTIVE` values instead of treating them as active, and uses the required suspended-account message.
- Purchase-request and purchase-order saves re-check the account immediately before the Oracle insert procedure, in addition to the existing permission and activity checks.
- Demo-mode JWTs now receive unique IDs too, so logout revokes those tokens instead of silently leaving them reusable.
- All JWTs issued while a login is active now share a session ID; logout and account suspension revoke renewed tokens from the same login, not only the latest token.
- The client clears authentication and returns to sign-in when an authenticated request receives HTTP 401.
- No Oracle tables, procedures, or business data were changed. Logout revocations remain in backend memory and do not survive a backend restart.
- Backend tests pass 15/15; frontend TypeScript check and production build pass. Oracle and Android device integration remain unverified.

## 2026-12-17 — Phase 1 authentication and authorization (initial implementation)

- Android authentication state is held in process memory through a Capacitor plugin, so WebView reloads do not restore credentials from disk and a fresh app process starts signed out.
- Web authentication state now uses tab-scoped sessionStorage instead of localStorage.
- Logout clears process/tab authentication state.
- Purchasing permission denials return HTTP 403, with a fresh add-permission and activity check immediately before the Oracle insert procedure.
- Oracle schema and stored procedures were not changed.
- Remaining: Oracle user-disabled status validation awaits confirmation of the USER_R status column and active/inactive values. Automated builds and runtime tests are pending.
