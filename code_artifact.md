# خطة الترقية الشاملة وبرومبت التنفيذ: شاشة طلبات الشراء، قارئ الباركود بالكاميرا، وتبسيط إدخال الأصناف

> **توجيه التنفيذ:** انسخ محتوى هذا الملف وأعطه لـ **GitHub Copilot** لتنفيذ التعديلات البرمجية في `backend/` و`frontend/`، وتحديث جميع ملفات التوثيق والسجلات (`PROJECT_GUIDE_AR.md`، `dynamic_schema.md`، `implementation.log.md`، `testing.log.md`) بما يتطابق مع التحديثات الجديدة.

---

## القسم الأول: التحليل الفني والمعماري للتغييرات المطلوبة

### 1. إضافة وحدة طلبات الشراء (Purchase Requests Module)
حالياً يدعم النظام **أوامر الشراء (Purchase Orders - `P_DOC_TYP = 42`)** عبر جداول `P_ORDER` و`P_ORDER_DETAIL` وإجراء `APS_API_TRNS_PKG.INSRT_DOC_INTO_ONYX`.
لإضافة **طلبات الشراء (Purchase Requests - `P_DOC_TYP = 41`)** بنفس معمارية الـ Dynamic Schema:
* **جداول القراءة في Oracle:**
  * رأس الطلب: `P_REQUEST` (مربوط بسياق الجلسة: `BRN_YEAR`, `ACTV_NO`, `BRN_NO`, `CMP_NO`).
  * تفاصيل الطلب: `P_REQUEST_DETAIL` (مرتبط بالرأس عبر `PR_SER` أو `REQ_SER`).
* **الحفظ في Oracle:**
  * استدعاء `APS_API_TRNS_PKG.INSRT_DOC_INTO_ONYX` مع تمرير `P_DOC_TYP => 41` وبناء XML الرأس (`<P_REQUEST>`) والتفاصيل (`<P_REQUEST_DETAIL>`).
  * **ملاحظة الفرق عن أمر الشراء:** في طلب الشراء قد يكون **المورد (`V_CODE`) اختيارياً** (لأن الطلب يصدر داخلياً من الإدارة/المخزن قبل الترسية على مورد)، بينما يكون **المخزن الطالب (`W_CODE`)** والتاريخ والنشاط والأصناف إلزامية.
* **مسارات الـ Backend الجديدة:**
  * `GET /api/v1/purchasing/requests` (قائمة طلبات الشراء).
  * `GET /api/v1/purchasing/requests/:reqSer/details` (تفاصيل بنود طلب الشراء).
  * `POST /api/v1/purchasing/requests` (إنشاء وحفظ طلب شراء جديد).
* **الواجهة الأمامية (`frontend/`):**
  * إضافة شريط تنقل علوي/جانبي للتبديل السلس بين قسمين:
    1. **طلبات الشراء (Purchase Requests)**
    2. **أوامر الشراء (Purchase Orders)**
  * مشاركة مكون إدخال الأصناف السريع وقارئ الباركود بين الشاشتين لتقليل تكرار الكود وتوحيد تجربة المستخدم.

---

### 2. مراجعة آلية إدخال الأصناف الحالية وتبسيطها وتسريعها
#### أ. تشخيص المشكلة الحالية:
1. **عدم القدرة على تغيير الوحدة:** الاستعلام الحالي `GET /purchasing/lookups/items` يعيد وحدة واحدة ثابتة لكل صنف دون جلب بقية وحدات الصنف من جدول وحدات الأصناف (`IAS_ITM_UNT` / `I_UNIT`)، مما يجبر المستخدم على وحدة واحدة فقط.
2. **بطء الإدخال:** البحث عن الصنف يتم داخل كل صف في الجدول بشكل منفصل، مما يتطلب نقرات متعددة لإضافة كل صنف وتعيين بياناته.

#### ب. الآلية الجديدة المبسطة والسريعة للإدخال (Quick-Entry & Smart Defaults):
1. **تحديث استعلام الأصناف (`GET /purchasing/lookups/items` و `GET /purchasing/lookups/items/by-barcode/:barcode`):**
   * يجب أن يعيد الخادم مع كل صنف:
     * `item_code`, `item_name_ar`, `item_name_en`
     * `main_unit`: الوحدة الرئيسية للصنف (`MAIN_UNIT`).
     * `default_pur_unit`: **وحدة الشراء الافتراضية** للصنف من `IAS_ITM_UNT` (حيث علم وحدة الشراء مفعل، وإذا لم توجد وحدة شراء مخصصة يعيد الخادم `main_unit` تلقائياً كوحدة افتراضية).
     * `units[]`: مصفوفة بجميع وحدات الصنف المتاحة مع معامل التحويل (`pack_size` / `p_size`) و**آخر سعر شراء (`last_pur_price`)** لكل وحدة، والباركود المرتبط بها.
     * `last_pur_price`: **السعر المقترح وهو آخر سعر شراء** للصنف والوحدة الافتراضية المختارة (من `IAS_ITM_MST` / `IAS_ITM_UNT` أو آخر حركة شراء/فاتورة شراء معتمدة).
     * `use_exp_date`: (`1` = الصنف يستخدم تاريخ انتهاء، `0` = لا يستخدم).
     * `default_warehouse_code`: المخزن الافتراضي إن وجد.
2. **شريط الإدخال الموحد أعلى الجدول (Unified Quick-Entry Bar):**
   * حقل واحد سريع يدعم الكتابة المباشرة (رقم الصنف / اسم الصنف / الباركود) + زر **فتح الكاميرا لقراءة الباركود 📷**.
   * عند اختيار الصنف أو قراءة الباركود:
     * **الوحدة:** تُنزل **وحدة الشراء الافتراضية** آلياً؛ وفي حال عدم وجود وحدة شراء للصنف تُنزل **الوحدة الرئيسية** آلياً، مع فتح القائمة المنسدلة للوحدات (`Dropdown`) لتمكين المستخدم من تغيير الوحدة بحرية.
     * **الكمية:** تُنزل **`1`** آلياً مع إمكانية التعديل الفوري.
     * **السعر:** يُنزل **السعر المقترح (آخر سعر شراء)** آلياً للوحدة المختارة، وعند تغيير الوحدة من القائمة المنسدلة يتحدث السعر تلقائياً بناءً على آخر سعر شراء للوحدة الجديدة (أو حسب معامل التحويل)، مع إمكانية التعديل اليدوي للسعر.
     * **التجميع الذكي عند التكرار:** إذا كان الصنف مضافاً مسبقاً في نفس الوثيقة بنفس الوحدة ونفس المخزن **ولا** يستخدم تاريخ انتهاء، يتم زيادة الكمية بمقدار `+1` تلقائياً مع وميض بصري خفيف على الصف، بدلاً من تكرار الصفوف.
3. **التوقف الإجباري عند تاريخ الانتهاء (`USE_EXP_DATE = 1`):**
   * بمجرد إضافة صنف يحمل `use_exp_date === 1`:
     * يتم تمييز خلية **تاريخ الانتهاء (`expire_date`)** في صف الصنف بإطار تنبيهي واضح وشارة "مطلوب".
     * ينتقل مؤشر التركيز (`Auto-Focus`) **ويتوقف تلقائياً عند حقل تاريخ الانتهاء** ليقوم المستخدم بإدخاله فوراً، ويُمنع الانتقال التلقائي للصنف التالي (أو تفعيل زر الحفظ) حتى يتم إدخال تاريخ انتهاء صحيح (أكبر من تاريخ المستند).
   * أما إذا كان الصنف **لا يستخدم** تاريخ انتهاء (`use_exp_date === 0`): يُعطّل حقل تاريخ الانتهاء (`N/A`) ويبقى المؤشر جاهزاً في شريط البحث/الباركود لإدخال الصنف التالي بسرعة فائقة.

---

### 3. قارئ الباركود بالكاميرا (Persistent Rectangular Camera Popup)
تُضاف أداة مسح باركود احترافية داخل مكون `BarcodeScannerModal.tsx` بالمواصفات الدقيقة التالية:
1. **الشكل والتصميم (Rectangular Popup):**
   * يفتح كنافذة منبثقة مستطيلة الشكل (`Rectangular Modal Popup`) متمركزة في الشاشة مع إطار توجيه (Viewfinder) أفقي مستطيل يناسب قراءة الباركود الخطي (`EAN-13`, `EAN-8`, `Code-128`, `Code-39`, `UPC`) و`QR`.
   * استخدام مكتبة `@zxing/browser` أو `html5-qrcode` لدعم الكاميرا الخلفية (`facingMode: "environment"`) في الهواتف والأجهزة اللوحية وكاميرات الويب في الحواسيب.
2. **سلوك القراءة والاستمرارية (Continuous Scan - Stay Open):**
   * عند التقاط باركود بنجاح:
     * يصدر صوت تنبيه قصير (`Beep` خفيف عبر Web Audio API) ووميض أخضر على إطار المسح.
     * يتم استدعاء جلب بيانات الصنف وإنزاله فوراً في جدول الوثيقة بالبيانات الافتراضية (**وحدة الشراء الافتراضية أو الرئيسية**، **الكمية `1`**، **السعر المقترح: آخر سعر شراء**، والمخزن الافتراضي).
     * **لا تُغلق نافذة الكاميرا تلقائياً** بعد القراءة، بل تبقى مفتوحة ومستعدة لقراءة الصنف التالي مباشرة (مع Cooldown 1.5 ثانية لنفس الكود لمنع القراءة المزدوجة غير المقصودة بالخطأ).
     * تعرض النافذة شريط حالة مصغر أسفل الكاميرا يوضح آخر صنف تم إنزاله (مثلاً: `✓ تم إضافة: اسم الصنف | الوحدة: كرتون | الكمية: 1 | السعر: 150`).
     * **استثناء التوقف لتاريخ الانتهاء:** إذا كان الصنف الممسوح يستخدم تاريخ انتهاء (`use_exp_date === 1`)، يتم إنزال الصنف وتنبيه المستخدم داخل البوب أب بأن الصنف يتطلب تاريخ انتهاء مع إتاحة إدخاله أو تنبيهه عند الإغلاق.
3. **الإغلاق اليدوي الحصري:**
   * لا تُغلق نافذة الكاميرا **إلا عند قيام المستخدم بالضغط على زر "إغلاق الكاميرا" (`✕ إغلاق`)** الظاهر بوضوح داخل رأس/إطار البوب أب الخاص بالكاميرا (مع إيقاف `MediaStream` وتحرير الكاميرا فور الإغلاق).

---

## القسم الثاني: برومبت التنفيذ المباشر لـ GitHub Copilot

انسخ البرومبت التالي وأعطه لـ **GitHub Copilot** لتنفيذ الكود وتحديث كافة ملفات التوثيق والسجلات:

```text
# Task: Upgrade ERP Platform (Purchase Requests, Quick Item Entry with Purch/Main Unit & Last Purchase Price, Expiry Focus Stop, Persistent Rectangular Camera Barcode Scanner, and Logs/Docs Sync)

You are updating the existing `erp-platform/` monorepo (`backend/` in Node.js/Express + Oracle `oracledb`, and `frontend/` in React 19 + TypeScript + Vite).

## 1. Backend Upgrades (`backend/src/`)
1. **Enhanced Items & Units Lookup (`backend/src/oracle/purchasing.js` & `backend/src/server.js`):**
   - Update `GET /api/v1/purchasing/lookups/items` and add `GET /api/v1/purchasing/lookups/items/barcode/:code`:
     - Fetch item master (`IAS_ITM_MST`) joined with item units (`IAS_ITM_UNT` / `I_UNIT`) so each item returns:
       - `item_code`, `item_name_ar`, `item_name_en`, `use_exp_date` (`1` or `0`), `main_unit`.
       - `default_pur_unit`: The item's designated purchase unit from `IAS_ITM_UNT`; if no specific purchase unit is defined, fallback automatically to `main_unit`.
       - `last_pur_price`: The suggested price equal to the item's **last purchase price** for the selected unit (from `IAS_ITM_UNT` / `IAS_ITM_MST` or latest approved purchase transaction), falling back to `0` if none exists.
       - `units[]`: Array of all valid units for the item (`unit_code`, `unit_name`, `pack_size`, `is_purchase_unit`, `is_main_unit`, `last_pur_price`, `barcode`).
2. **Purchase Requests Module (`P_DOC_TYP = 41`):**
   - In `backend/src/oracle/purchasing.js`:
     - Add `buildPurchaseRequestXml(payload, context)` generating `<P_REQUEST>` header and `<P_REQUEST_DETAIL>` lines (allowing optional `supplier_code` for internal purchase requests, while enforcing `warehouse_code`, `date`, `activity_no`, and `lines[]`).
     - Update `insertPurchaseDocument` to accept `docType` (`41` for Purchase Request, `42` for Purchase Order) and pass `P_DOC_TYP => :docType` to `APS_API_TRNS_PKG.INSRT_DOC_INTO_ONYX`.
   - In `backend/src/server.js`:
     - Add `GET /api/v1/purchasing/requests` (querying `P_REQUEST` + `P_REQUEST_DETAIL` count/totals bound to session `BRN_YEAR`, `ACTV_NO`, `BRN_NO`, `CMP_NO`).
     - Add `GET /api/v1/purchasing/requests/:reqSer/details` (querying `P_REQUEST_DETAIL` joined with `P_REQUEST` under strict session context).
     - Add `POST /api/v1/purchasing/requests` (validating with Zod + live Oracle checks, saving via `P_DOC_TYP = 41`, returning `req_no`, `req_ser`, and refreshed session/JWT).

## 2. Frontend Upgrades (`frontend/src/`)
1. **Navigation & Purchase Request Screens:**
   - Update `frontend/src/App.tsx` to provide seamless switching between **طلبات الشراء (Purchase Requests)** and **أوامر الشراء (Purchase Orders)** (list view, details view, and creation form).
   - Refactor `PurchaseOrderForm.tsx` into a reusable `PurchasingDocumentForm.tsx` supporting `mode="request" | "order"` (where supplier is optional in Purchase Request mode and required in Purchase Order mode).
2. **Simplified Quick-Entry Item Bar & Editable Units:**
   - Add a single **Quick-Entry Search & Barcode Input Bar** above the document lines table.
   - When an item is selected or scanned:
     - **Unit:** Automatically set to `default_pur_unit` (Purchase Unit); if none exists, fallback automatically to `main_unit` (Main Unit). Render an interactive `<select>` dropdown populated with `item.units[]` so the user can freely change the unit at any time.
     - **Quantity:** Automatically set to `1` (editable).
     - **Unit Price:** Automatically set to `last_pur_price` (Suggested Last Purchase Price) for the active unit. When the user changes the unit dropdown, automatically update `unit_price` to the new unit's `last_pur_price` (or proportional `pack_size` price), while keeping the price input editable.
     - **Smart Consolidation:** If the same item + unit + warehouse already exists in the table and `use_exp_date === 0`, increment its `quantity` by `1` instead of adding a duplicate row.
3. **Mandatory Focus Stop on Expiry Date (`use_exp_date === 1`):**
   - When an added item has `use_exp_date === 1`:
     - Highlight its `expire_date` cell with a clear warning border/badge.
     - Automatically move keyboard focus (`ref.focus()`) and **stop at the `expire_date` input field** so the user must enter a valid expiry date (`> document date`) before proceeding or submitting.
   - If `use_exp_date === 0`, disable the expiry field (`—`) and keep focus ready for rapid next-item entry.
4. **Persistent Rectangular Camera Barcode Scanner (`BarcodeScannerModal.tsx`):**
   - Create `frontend/src/BarcodeScannerModal.tsx` using `@zxing/browser` (or `html5-qrcode`).
   - Render a **rectangular modal popup** (`aspect-ratio: 16/9` or `4/3` horizontal scanner box) with a visible **Close Button (`✕ إغلاق`)** inside the camera popup header.
   - On barcode detection:
     - Play a subtle confirmation beep, flash a green scan border, resolve the item via barcode lookup, and immediately insert the item into the document lines with its defaults (**Purchase Unit or Main Unit**, **Qty = 1**, **Suggested Price = Last Purchase Price**).
     - **Keep the camera popup OPEN** for continuous scanning of subsequent items (apply a 1.5s debounce per identical barcode to prevent accidental double-scans).
     - Display a live status banner inside the popup showing the last scanned item (and a clear warning if the scanned item requires an expiry date).
     - Close the camera and release the video stream **ONLY** when the user explicitly clicks the Close button inside the popup.

## 3. Mandatory Documentation & Log Files Synchronization
Update all existing documentation and log files in the workspace to reflect every change accurately:
1. **`PROJECT_GUIDE_AR.md`**:
   - Add full documentation for **طلبات الشراء (`P_DOC_TYP = 41`)**, the new `/purchasing/requests` endpoints, the simplified Quick-Entry item workflow (auto Purchase/Main unit, default Qty `1`, suggested Last Purchase Price, editable units, mandatory expiry date focus stop), and the Persistent Rectangular Camera Barcode Scanner.
2. **`dynamic_schema.md`**:
   - Document `P_REQUEST`, `P_REQUEST_DETAIL`, `P_DOC_TYP = 41`, and the `IAS_ITM_UNT` multi-unit / purchase unit / last purchase price lookup integration.
3. **`implementation.log.md`**:
   - Append a dated implementation entry detailing all new backend routes, XML builders, unit/price fallback rules, expiry focus enforcement, `BarcodeScannerModal.tsx`, and `PurchasingDocumentForm.tsx`.
4. **`testing.log.md`**:
   - Append test cases and verification entries covering: Purchase Request validation & XML generation (`P_DOC_TYP = 41`), unit fallback (`Purchase Unit -> Main Unit`) & price recalculation on unit change, `USE_EXP_DATE = 1` focus stop & validation, and continuous barcode scanning without auto-close (without executing live `P_COMMIT_FLG=1` writes against production Oracle).
```