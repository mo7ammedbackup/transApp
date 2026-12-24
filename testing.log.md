# Testing Log

## 2026-12-18 phase 1 account-status enforcement

- `npm test`: passed, 15/15, including active, NULL, disabled (with the specified message), missing, numeric-invalid, and empty-string-invalid `USER_R.INACTIVE` cases, renewed-token session revocation, and expiry.
- Added focused revocation tests for all renewed tokens in a login session, legacy token-only revocation, and expiry.
- `npm run build`: passed TypeScript checking and Vite production build.
- `node --check backend/src/server.js` and `node --check backend/src/security/active-user.js`: passed.
- `git diff --check`: passed after implementation and documentation updates; reviewed the final tracked diff.
- Local demo API smoke test: login, logout, and reuse of the old token; reuse was rejected with HTTP 401. The smoke assertions passed, but the PowerShell wrapper returned exit code 1 during process cleanup; a follow-up check confirmed the server stopped and temporary logs were removed. The test did not connect to or write to Oracle.
- Not exercised against Oracle: suspended-user requests, missing-user requests, Oracle outage handling, permission changes during an open form, and prevention of a save after suspending the account. No Oracle writes were performed.
- Not exercised on Android/browser: process termination/restart, WebView recreation, or UI handling of an HTTP 401 from a real API.
- Logout revocations still use process memory; behavior after backend restart is a known limitation.

## 2026-12-04

- Workspace inspection: only `dynamic_schema.md` existed initially; no pre-existing project or tests were present.
- Runtime discovery: system Node.js/npm were absent. Downloaded Node.js v22.16.0 to the user temporary directory (no system install).
- Package manifest editor diagnostics: no errors found in the initial workspace package manifests.
- Initial `npm install`: failed with an npm `ERESOLVE` report (`vite@undefined`); registry metadata confirmed Vite 6.0.7 exists and the React plugin peer range accepts it.
- Dependency installation retry: the first retry was interrupted by a second command in the shared terminal. A clean retry through `registry.npmmirror.com` is running because the default registry stalled before creating `node_modules`. Result pending.
- Backend unit tests, frontend typecheck/build, API smoke tests and browser run: pending.
- Oracle integration: not testable in this environment; no database URL, credentials or PL/SQL packages were supplied.

## 2026-12-07

- Added a unit test for legacy password decoding, including the required `5678` -> `1234` example and invalid input handling.
- Attempted `npm test`; execution was blocked because `npm` is not available in the active terminal PATH. The previously noted temporary Node.js installation was not present in the current temporary folder.
- Backend tests and frontend build remain unverified in this environment. Oracle login also requires an authorized configured Oracle database for integration verification.

## 2026-12-07 follow-up

- Reviewed both previous TransApp sessions and confirmed the requested login settings, legacy password decoding, and implementation/testing logs are present.
- Editor diagnostics reported no errors in the backend or frontend. The workspace contains `node_modules`, but no `package-lock.json`; the root `node_modules/.bin` is empty and the frontend `.bin` directory is missing.
- Located the Node.js 22 archive in the user temp directory, but the prior extraction directory is empty. The VS Code task runner reported that no terminal was available; the command-execution helper also failed before executing commands.
- Browser checks of `http://localhost:5173` and `http://localhost:4000/health` returned connection refused. Therefore the application is not running, and tests/build have not been executed.
- Oracle credentials are not configured in the project template and were not supplied. Oracle login remains unverified; no credentials were created or exposed.

## 2026-12-07 Oracle purchase verification

- Connected with SQL*Plus using Oracle proxy syntax `ONYXPROXY[IAS20261]@ORCL`; verified `SESSION_USER=IAS20261`, `PROXY_USER=ONYXPROXY`, and `CURRENT_SCHEMA=IAS20261`.
- Confirmed `P_ORDER` and `P_ORDER_DETAIL` exist and verified their serial-key relationship and purchase insert procedure signatures through the catalog.
- Executed the purchase header and detail SELECT shapes on Oracle 12c. Both returned zero rows; the `P_ORDER` table has no rows in the selected schema. No business records were inserted or changed.
- Backend tests pass (5/5), frontend production build passes, and `/health` reports `oracle-configured`.
- Web-form Oracle proxy authentication and the resulting API response still require the proxy password to be entered directly in the browser login form; it was not routed through chat or tool input.

## 2026-12-08 follow-up

- Located Node.js 26.14.0 and npm 11.21.3 under `C:\Program Files\nodejs`; added that directory to the test process PATH.
- `npm test`: passed, 6/6. `npm run build`: passed, including TypeScript checking.
- API health and frontend both returned HTTP 200. Oracle Proxy connection succeeded in Thick mode with `SESSION_USER=IAS20261`; no database writes were performed.
- The `.env` proxy password needed quoting because it contains `#`. Its value remains local in `backend/.env` and is not included in source or logs.
- Corrected the login query to use `USER_R.U_ID`. In `IAS20261`, user ID `1` is absent, so the browser's `1/1` test correctly fails application authentication. A read-only check of `IAS20263.USER_R` returned `ORA-00942`.
- Browser login subsequently succeeded in `IAS202610` (2026, activity 10, branch 1). The purchase-order screen rendered, and the authenticated list endpoint returned HTTP 200 with `success=true` and zero matching rows. No Oracle data was written.

## 2026-12-09 purchase-order creation repair

- Oracle read-only diagnostics in `IAS202610` confirmed purchase type 1, three currencies, 30 package-returned items, seven warehouses, `USE_VAT=0`, `AP_WC_TYPE=1`, and no tax types assigned to branch 1.
- Fixed the form/API behavior so a tax type is optional only when VAT is disabled for the selected order date. When VAT is active, the API still requires a valid branch tax type.
- Authenticated browser checks: purchase type, currencies, items, warehouses, and date-specific settings return HTTP 200; taxes return an empty array as configured. The form now shows the no-tax-required state and enables submission once required order fields are populated.
- `node --test`: passed, 9/9. Frontend TypeScript check passed. Vite production build passed.
- No purchase order has been submitted. The user requested a saved test order; before invoking the package's commit-and-approval path, confirm the exact supplier/item/price and that this persistent write to `IAS202610` is authorized.

## 2026-12-09 saved purchase-order verification

- Oracle read-only checks found activity 10 absent, activity enforcement enabled, and no existing matching order. The user selected activity 20101 and supplied expiry 2027-01-01 after Oracle reported the item's expiry requirement.
- The package committed PO number 1 / serial 2026000001421. The first HTTP response was lost to a JWT renewal error after commit; the database was queried before any retry and confirmed exactly one matching order.
- Fixed JWT renewal by removing inherited standard claims before signing. Switched the signed application activity to 20101 and confirmed the saved order appears in the browser list as «بانتظار الاعتماد»; opened its details and verified supplier, date, description, item, unit, quantity, and total.
- A final Oracle query confirmed one matching row with expiry 2027-01-01 and `APRV_DATE` null. No duplicate was created.
- Backend tests pass 9/9, `node --check src/server.js` passes, and `npm run build` passes including TypeScript checking. API health remains `oracle-configured`; the browser app is available at port 5173.

## 2026-12-09 purchase requests and quick item entry

- Automated request XML case: passed. Confirms `/PR_REQUEST/P_REQUEST`, `/PR_REQUEST/P_REQUEST_DTL`, optional supplier serialization, `P_SIZE`, expiry date, escaped item code, and session organization fields; pins request type to `40`. PL/SQL source inspection confirmed the generic dispatcher rejects `41` and routes request inserts through its `40` branch.
- Automated item normalization case: passed. Confirms a flagged purchase unit wins over the main unit, the main unit is the fallback when no purchase unit exists, each unit keeps its own last-purchase price, and `USE_EXP_DATE` is exposed consistently.
- `npm test --workspace backend`: passed, 11/11. `npm run build --workspace frontend`: passed including TypeScript. ZXing is emitted as a separate lazy-loaded bundle.
- Implementation checks: both document modes send only fields accepted by their strict request schemas; both server paths validate selected units and require expiry dates for items marked `USE_EXP_DATE=1`. These are code/build checks, not browser end-to-end proofs.
- Not run against Oracle: request list/detail SQL, barcode/unit lookup SQL, and request creation. The creation route sets `P_COMMIT_FLG=1`; no live or production write was attempted.
- Pending integration cases for an authorized non-production Oracle/browser environment: invalid request fields and optional supplier behavior; unit dropdown change recalculates the suggested price; an expiry-tracked item retains focus until a valid date later than the document date is entered; repeated camera scans add once per cooldown while the camera remains open and releases tracks only on explicit close.

## 2026-12-10 purchase-request cost center

- Read-only Oracle connection succeeded through the configured local proxy to `IAS202610`; no password was requested from or exposed in chat.
- Oracle reports `CC_AVAIL=2` and `USE_PROJECTS=3`; both center and project are mandatory. The exact active transaction-center query returned 30 choices; the project query returned 101 and 102.
- Added regression coverage asserting the selected cost center and project are serialized into the request header XML.
- `npm test --workspace backend`: passed, 11/11. `npm run build --workspace frontend`: passed including TypeScript. `node --check` passed for both changed backend JavaScript modules.
- Authenticated UI loaded the cost-center and project options; `/health` returned HTTP 200 in `oracle-configured` mode.
- A read-only check found PR-1 / serial 2026000001401 persisted in Oracle with center 1101, project 102, activity 30101, and line 011-0204 / quantity 1 / price 0 / warehouse 301 / expiry 2027-01-01. This differs from the agreed reuse of the previous order's line and activity. No retry or additional write was made.

## 2026-12-11 login, defaults and scanner UX

- Initial validation commands were run from the workspace parent instead of `erp-platform/` and failed with `ENOENT`; reran from the project root.
- The first frontend typecheck found a mismatched JSX fragment after adding the settings-screen branch. Corrected the page-content fragment placement.
- `npm test` from `erp-platform/`: passed, 12/12.
- `npm run build` from `erp-platform/`: passed, including TypeScript checking and Vite production build.
- `node --check backend/src/server.js`: passed.
- Implemented login context ordering and persistence without password storage; removed the main-header activity switch; implemented device-local purchasing preferences and guarded defaults; implemented opt-in duplicate-line merging; switched summary totals to Oracle local-currency conversion by document date; and improved explicit camera preview initialization and failure handling.
- Live Oracle summary conversion and physical webcam preview require revalidation against an authorized Oracle session and the user's laptop camera. No Oracle writes were performed.
- Follow-up: initial camera preview raised a browser warning that video was already playing because playback was started both by the component and ZXing. Removed the redundant component playback call; retest verified the 1280×720 preview and ready status with no console warnings/errors, then closed the camera without saving the open form. The integrated browser stream does not certify the user's physical camera.
- Frontend production build passed after removing duplicate video playback. One build attempt while the browser camera stream was active hit a Node.js memory allocation failure; after closing that browser session, rerunning the same build passed. No Oracle writes were performed.

## 2026-12-11 web and Android deployment preparation

- Installed Capacitor 7 dependencies; `cap add android`, `cap doctor`, frontend production build and `cap sync android` passed. The generated Android manifest includes camera and internet permissions.
- Backend production smoke checks: `/health` returned HTTP 200; the configured `https://localhost` origin received the expected CORS header, while an unlisted origin received none. Production startup without `CORS_ORIGIN` fails explicitly.
- Backend tests pass 12/12 and `node --check backend/src/server.js` passes. No Oracle business write was performed.
- APK/Gradle compilation was not attempted because only JDK 8 is installed and Android Studio/SDK are absent. Actual IIS deployment also needs the customer's server, DNS and TLS certificate.
- `npm audit` reports three advisories: `fast-xml-parser` (moderate), `tar` via `@capacitor/cli` (high), and `zod` (high). `npm audit fix` did not resolve them without breaking major-version upgrades; no forced dependency upgrade was applied.
- `npm audit --omit=dev` confirms the two pre-existing runtime findings are `fast-xml-parser` and `zod`; resolve them with a separate compatibility-tested dependency migration before exposing the service publicly.

## 2026-12-17 Android HTTP and camera integration

- `npm run build --workspace frontend`: passed TypeScript and Vite production build.
- `npm test --workspace backend`: passed 12/12.
- `npm run android:apk:debug --workspace frontend`: passed frontend build, Capacitor Android sync and Gradle `assembleDebug` for the HTTP/settings build and again after reducing the ZXing attempt delay to 200ms.
- Inspected the generated APK with Android `aapt`: application ID `com.transapp.erp`, target SDK 35, `android.permission.CAMERA`, `android.permission.INTERNET`, and `android:usesCleartextTraffic=true` are present. Synced Capacitor config has `android.allowMixedContent=true`.
- Confirmed Capacitor 7's installed `BridgeWebChromeClient` requests Android CAMERA permission for WebView video capture; existing scanner continues to use `getUserMedia` and ZXing in-app.
- `adb install -r` succeeded on the user's USB-connected Android phone. The Android emulator binary is installed, but `emulator -list-avds` returned no configured AVD; no BlueStacks instance is running.
- The user reports that `/health` succeeded from the installed Android app and that the camera opened, with slow recognition. The Windows host's separate request to the same IP returned connection refused; these results differ by network environment.
- Reduced the ZXing retry interval to address the reported recognition delay and rebuilt the APK. The user authorized an update install, but ADB returned no connected devices on repeated checks for the replacement phone, so the optimized version has not yet been installed or retested.
- Authenticated API/CORS behavior, login, API data loading, actual barcode-to-field value, permission denial/regrant and an Oracle-backed save were not verified. No backend configuration or Oracle data was changed and no Oracle write was performed.
- No APK runtime tests or Oracle writes are claimed as successful.

## 2026-12-17 barcode workflow and sidebar

- `npm test --workspace backend`: passed, 12/12.
- `npm run build --workspace frontend`: passed TypeScript checking and Vite production build.
- `npm run android:apk:debug --workspace frontend`: passed web build, Capacitor Android sync and Gradle `assembleDebug`; APK: `frontend/android/app/build/outputs/apk/debug/app-debug.apk`.
- Barcode camera behavior, audio output, quantity/price focus timing, and sidebar menu interactions were not exercised on a physical Android device. No Oracle writes or runtime API changes were made.


## 2026-12-17 — المرحلة 1 (دفعة أولى)

- مراجعة ساكنة للتعديلات المقترحة: فحص انتقال JWT وسياق الجلسة من localStorage إلى مخزن Android داخل العملية وsessionStorage للويب.
- مراجعة ساكنة: التحقق من تحويل رفض صلاحية الإضافة إلى HTTP 403 وإعادة التحقق قبل استدعاء إجراءات الحفظ.
- مراجعة ساكنة: أضيف مسار تسجيل خروج يبطل JWT بمعرّف jti على الخادم حتى انتهاء صلاحيته؛ قائمة الإبطال في ذاكرة الخادم فقط ولا تصمد أمام إعادة تشغيل backend.
- لم يتم تشغيل `npm test` أو `npm run build` أو Android Gradle build في هذه البيئة؛ لا توجد نتيجة اختبار تشغيلية يمكن إعلانها.
- لم يتم اختبار Android فعلياً أو Oracle فعلياً.
- أصبح فحص حالة المستخدم الموقوف مضافاً وفق USER_R.INACTIVE؛ لا يزال اختبار الحالات الثلاث (1 و0 وNULL) يحتاج اتصالاً بقاعدة اختبار Oracle.


## 2026-12-17 — حالة المستخدم الموقوف

- مراجعة ساكنة لاستعلام USER_R: يستخدم NVL(INACTIVE, 0) كي تعامل NULL كحساب نشط.
- مراجعة ساكنة لترتيب التحقق: يتم التحقق من بيانات الاعتماد أولاً، ثم رفض INACTIVE=1 برمز 403؛ كلمة المرور الخاطئة لا تكشف حالة الحساب.
- لم يتم تشغيل Oracle integration test أو Node/TypeScript/Android build؛ يلزم اختبار مستخدم نشط وموقوف وNULL في بيئة اختبار.
