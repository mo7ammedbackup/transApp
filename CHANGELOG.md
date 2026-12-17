# Changelog

## 2026-12-17 — Phase 1 authentication and authorization (initial implementation)

- Android authentication state is held in process memory through a Capacitor plugin, so WebView reloads do not restore credentials from disk and a fresh app process starts signed out.
- Web authentication state now uses tab-scoped sessionStorage instead of localStorage.
- Logout clears process/tab authentication state.
- Purchasing permission denials return HTTP 403, with a fresh add-permission and activity check immediately before the Oracle insert procedure.
- Oracle schema and stored procedures were not changed.
- Remaining: Oracle user-disabled status validation awaits confirmation of the USER_R status column and active/inactive values. Automated builds and runtime tests are pending.
