# ERP Platform

A bilingual (Arabic RTL / English LTR) ERP workspace with an Express API and React/Vite client. Purchasing requests and orders use Oracle-backed, permission-filtered lookups and lists, warehouse-aware unit pricing, and explicitly confirmed submissions.

## Run locally

Requirements: Node.js 20 or newer and npm.

```powershell
npm install
Copy-Item backend/.env.example backend/.env
npm run dev
```

Open <http://localhost:5173>. The API health check is at <http://localhost:4000/health>. The login derives the schema from the year and activity, for example `IAS20261` for 2026/activity 1. Enter the application user's `USER_R` credentials in the form. The Oracle proxy password stays in backend `.env` and is never entered in the browser.

## Checks

```powershell
npm test
npm run build
```

## Oracle status

Oracle proxy pooling, schema validation and per-request schema scoping are included. The local Oracle connect string is `127.0.0.1:1521/ORCL`. Set `ORACLE_PROXY_USER=onyxproxy`, configure the connect string and a strong `JWT_SECRET` in `backend/.env`, then run with `DEMO_MODE=false`. Login uses Oracle proxy syntax `onyxproxy[IAS20261]`; the client schema is derived from fiscal year and activity. Purchase-order list and detail routes read `P_ORDER` and `P_ORDER_DETAIL` with company, branch, year and activity filters.

The create form loads document types, suppliers, items, warehouses, currencies, tax, center/project and authorized activity options from Oracle. Login activity selects the Oracle schema; the form separately selects the transaction activity. The login remembers username, branch, year and activity after a successful login, but never stores the password. The top bar displays year and branch without offering an unrelated activity switch. API access is filtered by branch, document type, activity and Oracle add/view privileges. Barcode lookup selects the matched unit; ordinary item search prefers purchase unit then main unit. Successful/failed barcode reads give distinct audio feedback. Suggested prices use the last incoming price for the selected warehouse and pack size, falling back to weighted-average cost, and remain editable. Header/line cost-center and project fields follow Oracle settings; purchase orders serialize `PUR_TYPE=1` for local purchases. The settings screen stores device-local defaults for warehouse, currency, cost center, activity, project and tax method, and can optionally merge repeated item/unit/warehouse scans into a single line or pause after a barcode scan to edit quantity and price. New documents are selected from the sidebar; request/order register navigation remains in the sidebar. Summary totals are converted using Oracle rates into the configured local currency. Saving still commits a real Oracle write through `APS_API_TRNS_PKG.INSRT_DOC_INTO_ONYX`; do not test submission against production data. Demo mode intentionally rejects Oracle lookup and save requests.

Android connection settings (server host, port and `/api/v1` path) are saved on-device and can be changed without rebuilding the APK. Android uses HTTP; use it only on a trusted network because requests are unencrypted. Web builds continue to follow their page scheme. Barcode scanning uses the existing `@zxing/browser` reader with an in-app camera preview; invalid barcode results stay in the scanner and do not close the app. The preview is constrained to the screen, and Android camera permission is requested by Capacitor when scanning starts.

The Oracle driver uses Thin mode by default. If the Oracle account requires a legacy password verifier, set `ORACLE_CLIENT_LIB_DIR` in `backend/.env` to the directory containing the matching Oracle Client or Instant Client libraries to enable Thick mode.

Quote `ORACLE_PROXY_PASSWORD` in `backend/.env` when it contains `#` or whitespace so dotenv does not parse part of the value as a comment. Keep `backend/.env` local and uncommitted.

For production deployment, Windows service hosting, Android APK builds, Oracle/API address configuration and client installation, see [Deployment guide (Arabic)](DEPLOYMENT_GUIDE_AR.md).

## Structure

- `backend/`: REST API, JWT session, schema validation, safe-filter builder, CLOB normalization, Oracle pool primitive and unit tests.
- `frontend/`: responsive React application, bilingual Oracle proxy login, purchase-order register, detail view and creation form.
- `implementation.log.md`: implementation record.
- `testing.log.md`: test attempts and results.
