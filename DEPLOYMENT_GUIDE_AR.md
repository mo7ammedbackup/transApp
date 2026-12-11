# دليل نشر منظومة المشتريات

يشرح هذا الدليل نشر واجهة الويب وخدمة API على خادم Windows، وبناء تطبيق Android وتثبيته، وربطهما بخادم Oracle. غيّر الأمثلة مثل `erp.example.com` و`10.10.10.20` إلى بيانات بيئتكم.

## 1. مكونات النظام

```text
متصفح الويب أو تطبيق Android
            │ HTTPS /api/v1
            ▼
IIS أو وكيل HTTPS ─────► خدمة Node.js (Express)
                                  │ Oracle Net
                                  ▼
                           قاعدة بيانات Oracle
```

- الواجهة الأمامية لا تتصل بـ Oracle مباشرة؛ لا تضع كلمة مرور Oracle أو كلمة مرور الوكيل داخل ملفات الواجهة أو تطبيق Android.
- خدمة Node.js وحدها تتصل بـ Oracle باستخدام بيانات `backend\.env`.
- `PORT` هو منفذ خدمة الويب/API، أما `ORACLE_CONNECT_STRING` فيحدد خادم Oracle ومنفذه. هذان المنفذان مختلفان.
- يُنصح بنشر الواجهة وAPI عبر HTTPS. لا تعرض منفذ Node أو Oracle مباشرة على الإنترنت.

## 2. الملفات المطلوبة

عند نقل المشروع إلى خادم البناء أو خادم العميل، احتفظ بهذه الملفات والمجلدات:

- `package.json` و`package-lock.json` في جذر `erp-platform`.
- مجلدا `backend\` و`frontend\`، بما فيهما `package.json` وملفات المصدر.
- `frontend\capacitor.config.ts` و`frontend\android\` لبناء تطبيق Android.
- `backend\.env` يُنشأ على الخادم من `backend\.env.example` ويُعبّأ محلياً؛ لا ترسله بالبريد ولا ترفعه إلى Git.
- `frontend\.env.production` اختياري لضبط عنوان API الافتراضي عند بناء ملفات الويب وAndroid. أنشئه من `frontend\.env.production.example` وعدّل عنوان المثال.
- مجلد `frontend\dist\` لا يلزم نقله من جهاز التطوير؛ يُنشأ بأمر البناء.

لا تنسخ `node_modules` بين الأجهزة. ثبّت الحزم على الجهاز باستخدام `npm ci`.

## 3. متطلبات خادم Windows

1. Windows Server أو Windows 10/11 متصل بالشبكة الداخلية.
2. Node.js إصدار 20 أو أحدث و`npm`.
3. الوصول الشبكي من الخادم إلى Oracle على عنوانه ومنفذه.
4. شهادة TLS واسم DNS عند النشر للمستخدمين أو لأجهزة Android.
5. اختياري: IIS مع مكوّنات URL Rewrite وApplication Request Routing (ARR) لاستضافة ملفات الواجهة وتمرير `/api` عبر HTTPS.
6. يستخدم التطبيق Oracle Thin mode افتراضياً. إذا تطلب حساب Oracle مصادقة قديمة، ثبّت Oracle Instant Client المطابق للنظام واضبط `ORACLE_CLIENT_LIB_DIR`.

## 4. تجهيز خدمة API وإعداد Oracle

انسخ المشروع، مثلاً إلى `C:\ERP\erp-platform`، ثم افتح **Command Prompt** ونفّذ:

```bat
cd /d C:\ERP\erp-platform
npm ci
copy backend\.env.example backend\.env
notepad backend\.env
```

عدّل `backend\.env`، مثال توضيحي:

```dotenv
PORT=4000
HOST=127.0.0.1
NODE_ENV=production
JWT_SECRET=ضع_هنا_سراً_عشوائياً_طويلاً_خاصاً_بالخادم
DEMO_MODE=false
CORS_ORIGIN=https://erp.example.com,https://localhost
ORACLE_PROXY_USER=onyxproxy
ORACLE_PROXY_PASSWORD=كلمة_مرور_الوكيل
ORACLE_CONNECT_STRING=10.10.10.20:1521/ORCLPDB1
ORACLE_CLIENT_LIB_DIR=
ERP_COMPANY_CODE=1
```

- استبدل `10.10.10.20` بعنوان أو اسم خادم Oracle، و`1521` بمنفذ Oracle الفعلي، و`ORCLPDB1` باسم **Service Name** الفعلي. إذا كان Oracle على الجهاز نفسه يمكن استخدام `127.0.0.1`؛ وإلا لا تستخدم `localhost`.
- يمكن كتابة الصيغة `HOST:PORT/SERVICE_NAME`، مثل `db01.company.local:1521/ORCLPDB1`.
- غيّر `PORT` إذا كان منفذ API مشغولاً. غيّره أيضاً في إعدادات الوكيل العكسي وجدار الحماية وعنوان API في العميل.
- `CORS_ORIGIN` قائمة أصول مسموحة مفصولة بفواصل. ضع نطاق موقع الويب وأصل Capacitor Android (`https://localhost`) فقط. لا تضع مسافات مطلوبة بين القيم؛ التطبيق يقص المسافات تلقائياً. احذف `http://localhost:5173` من إعداد الإنتاج إذا لم تعد تستخدمه للتطوير.
- عند تشغيل `NODE_ENV=production` يجب ضبط `CORS_ORIGIN`؛ سيرفض الخادم البدء إذا غابت القائمة. أما وضع التطوير المحلي فيسمح مؤقتاً بأي Origin عند عدم ضبطها.
- أنشئ `JWT_SECRET` عشوائياً على الخادم ولا تستخدم القيمة المثال. يمكن توليده من CMD بهذا الأمر، ثم نسخ الناتج إلى `.env`:

```bat
node -e "console.log(require('node:crypto').randomBytes(48).toString('base64url'))"
```

- إذا احتوت كلمة مرور الوكيل على `#` أو مسافات، ضعها بين علامتي اقتباس في `.env`. لا تحفظ `.env` في مجلد الواجهة أو في مستودع عام.
- تأكد من وصول الخادم إلى Oracle قبل التشغيل، مثلاً من PowerShell:

```powershell
Test-NetConnection 10.10.10.20 -Port 1521
```

## 5. تشغيل Backend من CMD

للتشغيل اليدوي في نافذة CMD:

```bat
cd /d C:\ERP\erp-platform
npm run start --workspace backend
```

أو من مجلد Backend مباشرة:

```bat
cd /d C:\ERP\erp-platform\backend
node src\server.js
```

للتطوير فقط، شغّل وضع المراقبة:

```bat
cd /d C:\ERP\erp-platform
npm run dev:api
```

اختبر عمل الخدمة من نافذة CMD ثانية:

```bat
curl.exe http://127.0.0.1:4000/health
```

تظهر استجابة صحة الخدمة مع `mode: oracle-configured` عند ضبط Oracle. نجاح `/health` يؤكد تشغيل API فقط ولا يغني عن اختبار اتصال Oracle بتسجيل الدخول المصرح.

### تشغيل Backend تلقائياً عند بدء Windows

للتشغيل الدائم على جهاز العميل، استخدم **Task Scheduler** دون إبقاء نافذة CMD مفتوحة:

1. افتح `taskschd.msc` واختر **Create Task**.
2. في **General** سمّ المهمة `ERP Backend API` واختر حساب Windows الذي يملك صلاحية قراءة مجلد المشروع وملف `.env`.
3. في **Triggers** أضف **At startup**.
4. في **Actions** اختر **Start a program**:
   - Program: مسار `node.exe`، غالباً `C:\Program Files\nodejs\node.exe`.
   - Arguments: `src\server.js`.
   - Start in: `C:\ERP\erp-platform\backend`.
5. فعّل إعادة المحاولة عند فشل المهمة من تبويب **Settings**، ثم شغّلها يدوياً مرة واختبر `/health`.

يحمّل Backend ملف `.env` من مجلد `backend`؛ لذلك يجب تعبئة **Start in** بدقة. للتشغيل المؤقت أبقِ نافذة CMD مفتوحة واستخدم أوامر التشغيل أعلاه.

### تشغيل تطبيق الويب للتطوير من CMD

افتح نافذتي CMD من مجلد المشروع. في الأولى شغّل Backend:

```bat
cd /d C:\ERP\erp-platform
npm run dev:api
```

وفي الثانية شغّل الواجهة:

```bat
cd /d C:\ERP\erp-platform
npm run dev:web
```

افتح `http://localhost:5173`. أوقف كل خادم باستخدام `Ctrl+C` في نافذته. هذه أوامر تطوير؛ استخدم IIS والجدولة للتشغيل الدائم.
يمكن تشغيل الخادمين معاً في نافذة واحدة من جذر المشروع باستخدام `npm run dev`.

## 6. نشر واجهة الويب عبر IIS

### بناء الواجهة

في CMD:

```bat
cd /d C:\ERP\erp-platform
copy frontend\.env.production.example frontend\.env.production
notepad frontend\.env.production
```

اجعل القيمة الافتراضية عنوان API الذي سيستخدمه المتصفح. مثال عند تمرير API عبر نفس نطاق IIS:

```dotenv
VITE_API_URL=https://erp.example.com/api/v1
```

ثم ابنِ الواجهة:

```bat
npm run build --workspace frontend
```

الناتج الثابت الذي يُنشر هو محتوى `frontend\dist\`.

### إعداد IIS والوكيل العكسي

1. أنشئ موقع IIS لمجلد ملفات الواجهة، مثلاً `C:\ERP\wwwroot`، وانسخ إليه **محتويات** `frontend\dist\`.
2. اربط الموقع باسم DNS وشهادة HTTPS.
3. ثبّت URL Rewrite وARR إن لم يكونا موجودين، وفعّل **Proxy** في ARR.
4. فعّل **Proxy** في ARR. ملف `frontend\public\web.config` يمرر `/api/v1/*` و`/health` إلى Node على `127.0.0.1:4000`، ويوجه مسارات الواجهة إلى تطبيق React. يُنسخ الملف تلقائياً إلى `frontend\dist\` أثناء البناء.
5. أبقِ منفذ `4000` داخلياً على الخادم، وافتح للمستخدمين منفذ HTTPS `443` فقط. إذا كان API على خادم منفصل، استخدم نطاق API وشهادة HTTPS منفصلة واضبط `CORS_ORIGIN` وفق نطاقات الواجهة وAndroid.

### النشر على IIS المحلي في هذا الجهاز

يتولى IIS ملفات الواجهة ويمرر API إلى عملية Node.js محلية؛ لا يعمل Express كـ IIS/ASP.NET. بعد تثبيت **URL Rewrite** و**ARR** وتفعيل Proxy في ARR:

1. ابنِ الواجهة بالأمر أعلاه ثم انسخ محتويات `frontend\dist\` إلى مجلد الموقع أو تطبيق IIS، مثلاً `C:\inetpub\wwwroot\erp`. أنشئ تطبيق IIS للمجلد إذا كان تحت موقع آخر.
2. في `backend\.env` اضبط `HOST=127.0.0.1` و`PORT=4000`، واترك `JWT_SECRET` وبيانات Oracle محلية وسرية. اضبط `CORS_ORIGIN` على أصل الموقع الفعلي، مع `https://localhost` لتطبيق Capacitor.
3. شغّل `npm run start --workspace backend` لاختبار الخدمة، ثم اجعلها تبدأ تلقائياً عند تشغيل Windows عبر **Task Scheduler** (التفاصيل أعلاه). تحقّق من `http://127.0.0.1:4000/health` ومن `/health` عبر IIS.
4. لأجهزة Android على الشبكة، استخدم عنوان DNS/IP يمكن للهاتف الوصول إليه وشهادة HTTPS موثوقة. في شاشة الدخول افتح إعدادات الاتصال وأدخل البروتوكول `https`، وعنوان الخادم، والمنفذ `443`، والمسار `/api/v1`. لا تستخدم `localhost` في الهاتف لأنه يشير إلى الهاتف نفسه.

يتطلب نسخ الملفات إلى `C:\inetpub` وتثبيت مكونات IIS صلاحيات مسؤول. لا تفتح منفذ Node أو Oracle لأجهزة المستخدمين.

لا تستخدم `vite preview` كخادم إنتاج؛ استخدم IIS أو خادم ملفات ثابتاً موثوقاً. لا تفتح منفذ Oracle `1521` لأجهزة المستخدمين.

## 7. بناء تطبيق Android

تم إعداد المشروع باستخدام Capacitor 7، ومعرّف التطبيق الحالي `com.transapp.erp`. يتطلب البناء:

- Node.js 20 أو أحدث.
- JDK 17؛ JDK 8 الموجود في بعض الأجهزة غير كافٍ.
- Android Studio مع Android SDK Platform 35 وAndroid SDK Build Tools وأدوات Platform Tools. إعداد Capacitor الحالي يستهدف API 35 وهو مناسب لبناء APK للتجربة أو التوزيع الداخلي المباشر.
- قبول تراخيص Android SDK واتصال إنترنت أول مرة لتنزيل Gradle ومكتبات Android.

خطوات إعداد الجهاز:

1. ثبّت Android Studio من الموقع الرسمي.
2. افتح **SDK Manager** وثبّت Android SDK Platform 35 وBuild Tools وPlatform Tools.
3. اضبط `JAVA_HOME` على مجلد JDK 17، واضبط `ANDROID_HOME` على مجلد Android SDK. أعد فتح CMD بعد تعديل متغيرات البيئة.
4. من جذر المشروع نفّذ:

```bat
cd /d C:\ERP\erp-platform
npm ci
copy frontend\.env.production.example frontend\.env.production
notepad frontend\.env.production
```

ضع عنوان HTTPS الصحيح في `VITE_API_URL`، ثم ابنِ وثبّت ملفات الويب داخل مشروع Android:

```bat
npm run android:apk:debug --workspace frontend
```

ينشأ ملف الاختبار هنا:

```text
frontend\android\app\build\outputs\apk\debug\app-debug.apk
```

للتثبيت على جهاز موصول عبر USB، فعّل **Developer options** و**USB debugging** ثم:

```bat
adb devices
adb install -r frontend\android\app\build\outputs\apk\debug\app-debug.apk
adb shell am start -n com.transapp.erp/.MainActivity
```

لإنتاج نسخة موقّعة للتوزيع الداخلي، افتح `frontend\android` في Android Studio واختر **Build > Generate Signed Bundle / APK**. أنشئ مفتاح توقيع خاصاً واحفظه احتياطياً خارج المشروع؛ لا ترفق ملف المفتاح أو كلمة مروره في Git أو مع ملفات التطبيق.

**النشر على Google Play يحتاج خطوة ترقية إضافية:** منذ 31 أغسطس 2026، التطبيقات الجديدة والتحديثات المقدمة إلى Google Play يجب أن تستهدف Android 16 / API 36 أو أحدث. المشروع المولد حالياً يستهدف API 35، لذلك لا ترفع هذا الإصدار إلى المتجر. حدّث Capacitor وAndroid Gradle Plugin وSDK إلى نسخ متوافقة مع API 36، ثم ابنِ واختبر من جديد. قد تُستثنى التطبيقات الخاصة الدائمة المحصورة داخل مؤسسة وفق سياسة Play. راجع [متطلبات Target API الرسمية](https://developer.android.com/google/play/requirements/target-sdk).

بعد أي تعديل على الواجهة أعد بناء Android بالأمر `npm run android:apk:debug --workspace frontend`. أمر `android:add` يُستخدم مرة واحدة فقط إذا حُذف مجلد Android:

```bat
npm run android:add --workspace frontend
```

### بناء APK باستخدام GitHub Actions

إذا لم تتوفر أدوات Android على جهاز التطوير، يحتوي المستودع على workflow يبني APK تجريبياً على GitHub-hosted runner عند الدفع إلى `main`/`master` أو عند تشغيله يدوياً من تبويب **Actions**. ارفع المشروع إلى مستودع GitHub خاص توافق على استخدامه، ثم نزّل artifact باسم `transapp-android-debug` من نتيجة التشغيل. لا ترفع `.env` أو مفاتيح التوقيع؛ هذا workflow ينتج APK تجريبياً غير موقّع ويحتفظ به سبعة أيام. لم يُنشأ مستودع أو APK سحابي بعد.

## 8. تغيير عنوان API من الويب أو Android

يمكن ضبط العنوان الافتراضي قبل البناء بواسطة `frontend\.env.production`، أو تغييره من واجهة الدخول على كل جهاز:

1. سجّل الخروج وافتح شاشة الدخول.
2. اضغط رمز إعدادات الاتصال.
3. أدخل البروتوكول، وعنوان خادم API، والمنفذ، ومسار الخدمة.
4. احفظ الإعدادات ثم سجّل الدخول.

مثال لخدمة خلف وكيل HTTPS على نفس النطاق:

```text
Protocol: HTTPS
Server address: erp.example.com
Port: 443
Web service path: /api/v1
```

مثال إذا كانت API على نطاق مستقل:

```text
Protocol: HTTPS
Server address: api.example.com
Port: 443
Web service path: /api/v1
```

هذه الإعدادات تحدد عنوان **Backend API** فقط؛ لا تغيّر عنوان Oracle. تحفظ الواجهة إعدادات الاتصال على الجهاز ولا تحتاج كلمة مرور Oracle.

## 9. تغيير خادم Oracle أو اسمه أو منفذه

عدّل هذه القيمة على جهاز Backend فقط في `backend\.env`:

```dotenv
ORACLE_CONNECT_STRING=db01.company.local:1521/ORCLPDB1
```

استبدل الاسم/العنوان `db01.company.local`، والمنفذ `1521`، واسم الخدمة `ORCLPDB1` بقيم DBA. لا تضع هذا العنوان في `frontend\.env.production` ولا في تطبيق Android. بعد التغيير أعد تشغيل مهمة `ERP Backend API`، وتحقق من قواعد الشبكة بين خادم Backend وOracle.

لتغيير منفذ خدمة الويب نفسها، غيّر:

```dotenv
PORT=4000
```

ثم أعد تشغيل Backend وحدّث منفذ الوكيل العكسي وقاعدة جدار الحماية وإعداد API على الأجهزة إذا كان الاتصال مباشراً. مع الوكيل العكسي يبقى عنوان العميل عادة HTTPS على المنفذ `443` حتى لو تغيّر منفذ Node الداخلي.

## 10. ضوابط الشبكة والتشخيص

- في الإنتاج اجعل الواجهة وAPI عبر HTTPS. Android الحديث يمنع عادة اتصالات HTTP غير المشفرة من التطبيق؛ لا تفعّل cleartext على مستوى التطبيق للإنتاج. استخدم شهادة موثوقة على نطاق الخادم.
- يسمح `CORS_ORIGIN` فقط بنطاق الويب و`https://localhost` الخاص بأصل تطبيق Capacitor. إذا ظهرت رسالة CORS، أضف **Origin** الذي يظهر في أدوات المطور، ثم أعد تشغيل Backend. لا تستخدم `*` للنشر.
- إن تعذر فتح API من جهاز آخر، تحقق من DNS، شهادة TLS، جدار Windows، وإمكانية الوصول إلى منفذ الوكيل HTTPS. لا تجعل منفذ Oracle متاحاً على شبكة المستخدمين.
- إن فشل اتصال Oracle، راجع `ORACLE_CONNECT_STRING` وكلمة مرور الوكيل واسم الخدمة و`Test-NetConnection` وسجل Backend.
- إن فشل البناء برسالة Java/Gradle، تحقق من `java -version` وأنه يعرض JDK 17، ومن تثبيت Platform 35 وقبول تراخيص Android SDK.
- يتطلب قارئ الباركود موافقة Android على إذن الكاميرا عند أول استخدام؛ أضف الموقع إلى HTTPS موثوق عند استخدام نسخة الويب.
- اسم التطبيق الظاهر يضبطه `appName` في `frontend\capacitor.config.ts`. غيّره ثم أعد `cap sync android` والبناء. غيّر `appId` قبل أول إصدار فقط؛ تغييره لاحقاً يغيّر هوية التطبيق ويتطلب ترحيلاً يدوياً.

## 11. ما أُعدّ وما لم يُنشر بعد

أُضيف إعداد IIS للوكيل العكسي ومسارات React، وأصبح عنوان الاستماع للـ Backend قابلاً للضبط عبر `HOST` (استخدم `127.0.0.1` خلف IIS). كما أُضيف workflow لبناء APK تجريبي على GitHub Actions. إعدادات البروتوكول والخادم والمنفذ ومسار API موجودة في شاشة الدخول وتُحفظ على الجهاز.

لم يُنشر الموقع إلى IIS بعد: IIS يعمل محلياً، لكن URL Rewrite وARR غير موجودين، والجلسة الحالية لا تملك صلاحية مسؤول لنسخ الملفات أو إعداد IIS. لم يُبنَ APK محلياً لعدم وجود JDK 17 وAndroid SDK؛ ولم يبدأ البناء السحابي لعدم وجود مستودع GitHub. بعد إعداد مكونات IIS بصلاحية مسؤول، رفع المشروع إلى مستودع خاص توافق عليه، وتشغيل الـ workflow، يمكن إكمال النشر والاختبار. إصدار Google Play يتطلب أيضاً ترقية API 36 المذكورة أعلاه.
