# Implementation Log

## 2026-12-18 — Phase 1 account-status enforcement

- Added a shared Oracle account-status check for protected API requests. `USER_R.INACTIVE=1` and a missing `USER_R` row reject the request with HTTP 401 and add its JWT ID to the existing revocation list; Oracle status-query failures return HTTP 503 rather than allowing the request.
- Reused strict status validation during login so malformed `USER_R.INACTIVE` values fail closed, and aligned the suspended-account message with the specified text.
- Unified demo-mode JWT signing with Oracle-mode sessions so every newly issued token has a revocable JWT ID.
- Added a session ID shared by renewed tokens so logout and account suspension revoke the full login session; legacy tokens without a session ID still revoke by token ID.
- Exempted the logout endpoint from the Oracle status lookup so a user can still end a session when Oracle is unavailable.
- Rechecked `USER_R.INACTIVE` immediately before purchase-request and purchase-order insert procedures, alongside the existing immediate permission/activity checks.
- On authenticated HTTP 401 responses, the frontend clears its tab/process-scoped credentials and returns to the sign-in screen with the server message. Permission-denied HTTP 403 responses do not clear the session.
- Added unit coverage for active, null, disabled, missing, and invalid Oracle status values, plus session-family revocation and expiry. `npm test` passes 15/15; `npm run build` passes TypeScript and Vite.
- No schema, stored procedure, or business-data changes were made. Oracle status transitions and Android process-session behavior were not integration-tested. JWT revocation is still process-memory-only and is lost on backend restart; durable revocation was deferred pending a storage decision.

## 2026-12-04

- Reviewed `dynamic_schema.md`; it specifies a bilingual React ERP client, REST backend, dynamic Oracle schema routing, CLOB normalization, safe filters, caching and sales workflows.
- Created `erp-platform/` as an npm workspace with backend and frontend packages.
- Added schema-name validation, JWT session handling, unified response envelopes, safe filter construction, Oracle CLOB JSON/XML parser, TTL cache and Oracle pool/session-scope primitives.
- Added demo API routes for login, bootstrap, screen context, lookups, price and item validation, customer items, sales documents and details. Demo credentials: `demo` / `demo123`.
- Added responsive RTL/LTR React login and sales workspace with invoice register, document details, item lookup, price lookup and validation.
- Connected sidebar screens and toolbar actions to bootstrap/screen-context responses; language changes renew the signed session language claim.
- Added editable invoice quantity/price inputs with immediate validation on blur and debounced server-side item search.
- Added local setup, environment template and Docker Compose files.
- Oracle execution remains an explicit integration boundary: the workspace has no Oracle credentials/database, and the supplied specification omits executable signatures and authentication table rules for several calls. Demo mode is the verified runnable mode; non-demo login fails closed rather than fabricating a database connection.

## 2026-12-07

- Reviewed `dynamic_schema.md` and the previous implementation/testing records. Confirmed the frontend API address was build-time fixed, login only accepted demo credentials, and Oracle authentication was a 503 stub.
- Added login-screen connection settings for protocol, server address, port and service path; values persist in browser local storage and drive subsequent API calls.
- Added non-demo Oracle login using `USER_R.USR_NO` and `USER_R.PASSWORD` in the selected schema. The decoder subtracts the encrypted string length from each ASCII character; the sample `5678` decodes to `1234`. Demo login remains available only when `DEMO_MODE=true`.
- Removed the prefilled demo password and recorded that the legacy reversible cipher is for compatibility only, not secure password storage.
- Oracle sign-in could not be exercised without the target database and credentials; the other API routes remain demo implementations.

## 2026-12-07 purchase-order correction

- Confirmed the intended Oracle proxy identity as `ONYXPROXY[IAS20261]`; login derives `IAS<year><activity>` and accepts the proxy password without saving it in browser storage or a repository file.
- Replaced the sales-invoice UI with a read-only purchase-order register and detail view.
- Added Oracle-backed list/detail queries for `P_ORDER` and `P_ORDER_DETAIL`, filtered by year, activity, branch, and company. No insert procedure is called.
- Verified the catalog for `POMST_PK`, `PODTL_FK`, and `APS_API_TRNS_PKG.INSRT_P_ORDER_MST` / `INSRT_P_ORDER_DTL`; documented this verified scope in `dynamic_schema.md`.

## 2026-12-08 Oracle login verification

- Confirmed the authentication split: backend Oracle connections use `ONYXPROXY[IAS<year><activity>]` and the proxy password from local `backend/.env`; form credentials authenticate the application user inside the selected schema.
- Oracle metadata showed `USER_R` has `U_ID` and `PASSWORD`, not `USR_NO`. Updated the login query to match the actual `U_ID` column.
- Added optional Thick-mode initialization using `ORACLE_CLIENT_LIB_DIR` for legacy Oracle password verifiers. Documented quoting `.env` values containing `#`.
- Verified the proxy connection read-only in Thick mode for `IAS20261`. No business data was written. User ID `1` does not exist in `IAS20261`; a read-only `USER_R` lookup in `IAS20263` returned `ORA-00942`, so its table visibility remains unverified.

## 2026-12-08 purchase-order creation

- Confirmed `PR_TYPE` from `GET_PREQ_TYPES_XML` is the purchase-order type and verified the active Oracle package contracts and warehouse configuration read-only.
- Added Oracle-backed purchase-order lookups, input validation, XML request building and explicit submission through `APS_API_TRNS_PKG.INSRT_DOC_INTO_ONYX`. The signed session supplies all organization context; the client requires a confirmation before submission.
- Added the bilingual create-order form and register refresh after a successful save. Updated the setup documentation to distinguish real writes in Oracle mode from demo mode.
- Backend tests pass (9/9) and the frontend TypeScript check/production build pass. No order has been submitted and no Oracle write has been performed.

## 2026-12-09 purchase-order creation repair

- Fixed Oracle pool initialization on first use after an API restart; confirmed the authenticated purchase lookup endpoints now return HTTP 200.
- Matched the form's tax requirement to Oracle's VAT settings for the selected document date. In the active schema VAT is off and the branch has no assigned tax types, so requiring a tax option was blocking a valid order. Tax remains required when Oracle says VAT is active.
- Made the tax field nullable in the request XML and added backend validation against the date-specific VAT configuration and allowed tax types.
- Verified read-only Oracle lookup results and the form in the browser; backend tests pass 9/9 and the frontend typecheck/production build pass.
- No order has been submitted. The package uses commit flag 1, so a saved test order is persistent and enters the approval workflow; awaiting user confirmation and test-order details before that write.

## 2026-12-09 completed purchase-order test

- Corrected the activity context: login activity chooses the schema, while the purchase order now selects an active transaction activity that the Oracle user is authorized to add. The attempted activity 10 did not exist; the user selected pharmacy activity 20101.
- Exposed the Oracle expiry requirements in the order form and API. Oracle reports global expiry enforcement and requires an expiry date for item 018-0009; the selected date, 2027-01-01, is validated after the order date and serialized in the package's expected DD/MM/YYYY format.
- Hardened Oracle package result parsing to escape raw control characters inside quoted JSON strings, so multi-line Oracle errors remain readable.
- A post-commit JWT renewal initially failed because verified JWT claims already contained `exp` and `iat`. The committed row was verified in Oracle before any retry; token renewal now strips standard JWT claims before signing and happens before the write.
- Saved and verified exactly one order: PO number 1, serial 2026000001421, schema IAS202610, activity 20101, supplier 10003, item 018-0009, quantity 10, price 3000 YER, warehouse 301, expiry 2027-01-01. Approval date is null; the UI displays it as awaiting approval.
- Backend tests pass 9/9; frontend typecheck and production build pass.

## 2026-12-09 purchase requests and quick item entry

- Added Oracle-backed purchase-request list/detail/create routes scoped to the signed year, activity, branch, and company. Request creation validates activity, type, currency, optional supplier, selected item units, warehouse, expiry date, and formats the insert response as `req_no` / `req_ser`.
- Verified the request insert dispatcher in local PL/SQL: `INSRT_DOC_BY_DATA` accepts purchase-request type `40` and rejects `41`, despite the original plan's request to use 41. The implementation binds `P_DOC_TYP=40` and includes a regression assertion for the supported type.
- Added `buildPurchaseRequestXml` using the PL/SQL cursor paths `/PR_REQUEST/P_REQUEST` and `/PR_REQUEST/P_REQUEST_DTL`. This intentionally follows the local package contract rather than the plan's incorrect `<P_REQUEST_DETAIL>` XML element name; the persisted detail table remains `P_REQUEST_DETAIL`.
- Expanded item search to return localized item names, all `IAS_ITM_DTL` units, purchase/main-unit flags, pack sizes, barcodes, expiry flags, and latest eligible `GR_DETAIL` prices when readable. Default selection is purchase unit then main unit; unavailable historical prices fall back to zero. Added exact barcode lookup and barcode-aware text search.
- Replaced the order-only creation form with `PurchasingDocumentForm.tsx`, shared by request and order modes. Added quick entry, editable unit dropdowns with price refresh, default quantity 1, same-item/unit/warehouse consolidation, and expiry-date focus/validation.
- Added lazy-loaded `BarcodeScannerModal.tsx` using `@zxing/browser`; it stays open after scans, debounces repeated codes for 1.5 seconds, reports expiry warnings, beeps/flashes on success, and stops camera tracks on explicit close.
- Updated `App.tsx`, Arabic project guide, dynamic-schema notes, and test/implementation logs. No Oracle write was performed for this feature; the insert endpoint uses `P_COMMIT_FLG=1` and requires an authorized test schema for integration verification.
- Backend unit tests pass 11/11, and frontend TypeScript/Vite production build passes. Browser camera, expiry-focus interaction, and live request-table/query behavior remain integration checks, not claimed as executed.

## 2026-12-10 purchase-request cost center

- Read-only Oracle checks in `IAS202610` confirmed `IAS_PARA_GEN.CC_AVAIL=2`, which makes cost center mandatory for purchase requests; `APS_API_TRNS_PKG.CHK_MNDTRY_FLIDS` rejects a null `CC_CODE`.
- Confirmed `USE_PROJECTS=3` also makes project mandatory; `CHK_MNDTRY_FLIDS` rejects a null `PJ_NO`. Two active main projects are available: 101 «خدمات المستشفى» and 102 «الصيدلية الرئيسية».
- Added a bilingual cost-center lookup and required selector for requests when Oracle reports `CC_AVAIL` 2 or 3. The backend filters active transaction centers, applies add privileges for mode 3, validates the submitted code against Oracle, and serializes it as the request header's `CC_CODE`.
- Added the corresponding active-project lookup, configuration-driven required selector, server-side validation, and request-header `PJ_NO` serialization.
- Backend tests pass 11/11, frontend TypeScript and production build pass, and the authenticated form displayed the Oracle centers and projects.
- Oracle read-only verification found PR-1 (`PR_SER=2026000001401`) committed with center 1101 and project 102. Its detail is item 011-0204, quantity 1, price 0, warehouse 301, expiry 2027-01-01, activity 30101; these line/activity values differ from the selected previous test data. No further save or retry was made.

## 2026-12-11 login, defaults and scanner UX

- Reordered login context fields to year, login activity and branch; new browser profiles start empty. Successful login remembers username, branch, year and login activity locally but never stores the password.
- Removed the unrelated activity switch from the application header. The fixed login context continues to choose the Oracle schema; each new document still selects an authorized transaction activity.
- Added a bilingual Purchasing Settings screen. It loads authorized Oracle lookup values and stores local preferences for merge behavior, warehouse, currency, cost center, transaction activity, project and tax type. Saved defaults are applied only when still present in the corresponding Oracle lookup.
- Made repeated-item quantity merging an explicit setting. When enabled it combines only compatible item/unit/warehouse and required dimensions, and does not merge expiry-controlled items.
- Changed order/request summary aggregation to convert each document using Oracle exchange rates at its document date and `IAS_GEN_PKG.GET_LOCAL_CUR`; removed the hardcoded SAR summary fallback.
- Changed camera startup to acquire and attach the media stream directly to the preview element before handing playback and decoding to ZXing, avoiding duplicate play calls; retained preview checks, actionable permission/device errors and track cleanup.
- Updated README and Arabic project guide with the new login persistence, settings, summary currency and camera behavior.
- Backend tests pass 12/12 and frontend TypeScript/Vite production build passes. Live Oracle summary conversion and physical laptop-camera preview remain environment integration checks; no Oracle writes were performed.
- Follow-up browser testing confirmed the camera preview starts at 1280×720 without console warnings/errors; removed the redundant playback call and documented the browser-versus-device verification boundary.

## 2026-12-11 web and Android deployment preparation

- Added Capacitor 7 Android support, app identity `com.transapp.erp`, API 35 Android project scaffolding, camera/internet permissions and Windows CMD scripts for syncing/building a debug APK.
- Added a production frontend API URL example, required an allowed-origin list when `NODE_ENV=production`, and explicitly bound the API to IPv4 network interfaces.
- Wrote `DEPLOYMENT_GUIDE_AR.md` with Windows/IIS and Task Scheduler setup, Oracle/API host and port configuration, Android SDK/JDK prerequisites, build/install steps, security boundaries and troubleshooting.
- The Android platform was generated and synchronized with the web build. A signed/installable APK was not produced because this machine has only JDK 8 and no Android SDK or Android Studio; no customer web server/domain was available for a live deployment.

## 2026-12-17 Android HTTP and camera readiness

- Removed the protocol selector and stopped persisting a protocol value. Android builds now always request the saved server host/port/API path over HTTP; web builds follow the page scheme so HTTPS-hosted web deployments do not regress.
- When no connection settings exist, the app now opens settings automatically even if a prior login session remains saved.
- Centralized API URL composition so an API path already containing the configured service prefix does not duplicate it. Connection settings continue to persist through Capacitor Preferences and browser storage, including migration of prior saved values.
- Added request URL, HTTP status, and browser error details to health/API failures. Health diagnostics distinguish server responses and timeouts and surface possible CORS/WebView/Mixed Content causes where browser restrictions hide the underlying failure.
- Confirmed `AndroidManifest.xml` already contains CAMERA, INTERNET and cleartext permission settings; Capacitor Android's WebChromeClient already requests runtime camera permission. Enabled Capacitor's `android.allowMixedContent` because its default is false and the Android app origin is secure while the requested API is HTTP. No HTTPS certificate checks were disabled.
- `backend/.env.example` already permits the Capacitor origin `https://localhost`; no backend/CORS, Oracle or database behavior was changed.
- Kept the existing `@zxing/browser` in-app camera preview and barcode-to-form callback; improved the denied-permission message and documented reopening Android settings to grant access.
- After the phone test reported slow barcode recognition, reduced ZXing's failed-scan retry interval from its 500ms default to 200ms (success interval 350ms) without lowering camera resolution.
- Updated the deployment and project guides for runtime address changes, Android HTTP security limits, CORS origin and physical-device verification requirements.
- Built and installed the initial debug APK at `frontend/android/app/build/outputs/apk/debug/app-debug.apk`. The user reports that `/health` succeeds on the phone and the camera opens, but barcode recognition is slow. A faster-scan APK was rebuilt; the replacement phone is not visible to ADB, so the optimized version could not be installed. Login/data/save and permission denial/regrant remain unverified; no Oracle writes were performed.

## 2026-12-17 barcode workflow and sidebar

- Constrained the camera dialog and status area to the viewport so long success/error messages cannot push the close control off-screen. Barcode lookup failures remain visible in the scanner and do not close or crash the application.
- Added distinct success and descending double-error tones shared by camera and keyboard-wedge barcode reads; audio is primed from the user gesture and remains optional when Web Audio is unavailable.
- Added the device-local «التوقف عند الكمية والسعر» preference. Successful scans focus quantity (or required expiry first); after quantity/price edits settle for three seconds, keyboard-wedge scans return to barcode input and camera scans reopen the camera.
- Removed document-type tabs and the page-level create button. The sidebar still switches request/order registers and now offers a permission-filtered create menu for the selected document type.
- Updated the README and Arabic project guide. No backend, Oracle, or saved business data was changed.


## 2026-12-17 — المرحلة 1: الجلسات والصلاحيات (دفعة أولى)

- أضيف تخزين جلسة Android في ذاكرة عملية التطبيق عبر Capacitor plugin مخصص؛ يعاد الوصول إليها عند إعادة تحميل WebView ما دامت عملية Android حية، وتُفقد عند انتهاء العملية. لم يعد التطبيق يستعيد JWT أو سياق المستخدم من localStorage.
- في الويب، أصبحت بيانات المصادقة في sessionStorage الخاصة بالتبويب بدلاً من localStorage؛ إعادة تحميل التبويب تبقي الجلسة، وإغلاق التبويب ينهيها.
- تسجيل الخروج يستدعي API لإنهاء الجلسة، ويضيف معرّف JWT إلى قائمة إبطال مؤقتة في Backend حتى انتهاء الرمز، ثم يمسح حالة المصادقة من الذاكرة/التخزين المؤقت. القائمة داخل ذاكرة الخادم وتُفقد عند إعادة تشغيله.
- أصبحت حالات رفض صلاحية الشراء تُرجع HTTP 403 صراحة، وأضيفت إعادة تحقق من صلاحية الإضافة والنشاط مباشرة قبل استدعاء إجراء Oracle لحفظ الطلب/الأمر.
- لم تُجر أي تغييرات على Oracle أو على الجداول/الإجراءات المخزنة.
- **مكتمل في 2026-12-17:** تم تحديد USER_R.INACTIVE وإضافة رفض تسجيل الدخول عندما تكون القيمة 1؛ القيمتان 0 وNULL تعاملان كحساب نشط.
- **حد تقني متبقٍ:** إعادة التحقق قبل استدعاء الإجراء تقلل نافذة سباق إلغاء الصلاحية لكنها لا تجعل فحص الصلاحية وكتابة الإجراء معاملة ذرية؛ الإجراء الحالي يستدعى مع P_COMMIT_FLG=1. لا يمكن ضمان rollback عبر هذا الحد دون تعديل الإجراء أو توفير آلية معاملة متوافقة.
- لم تُشغّل اختبارات Node أو TypeScript أو Android في بيئة محلية ضمن هذه الدفعة؛ يجب تشغيلها قبل اعتماد الدمج.


## 2026-12-17 — استكمال فحص حالة المستخدم

- تم اعتماد تعريف عمود USER_R.INACTIVE: القيمة الرقمية 1 تعني موقوف، والقيمة 0 أو NULL تعني نشط.
- استعلام تسجيل الدخول يقرأ NVL(INACTIVE, 0) مع بيانات المستخدم.
- بعد التحقق من اسم المستخدم وكلمة المرور، يرفض Backend تسجيل دخول الحساب الموقوف برسالة واضحة ورمز HTTP 403.
- لم يتم تعديل أي جدول أو عمود أو إجراء Oracle.
