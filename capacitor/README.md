# تطبيق أندرويد (Capacitor)

غلاف يفتح `https://virmix.app` داخل WebView. تحديث الموقع يصل إلى المستخدمين دون إصدار جديد.

| | |
|---|---|
| applicationId | `app.virmix.app` |
| الاسم | VirMix |
| مشروع Android Studio | `capacitor/android` |

**هذا ليس تطبيق TWA.** مجلد `android/` في جذر المستودع لتطبيق آخر هو `app.virmix.twa`، ولم يتغير. كلاهما باسم VirMix، فانشر واحداً فقط على Google Play: اسم الحزمة لا يتغير بعد أول نشر. شغّل أوامر `cap` من `capacitor/` فقط.

## المتطلبات
Node 22 أو أحدث، وAndroid Studio حديث معه JDK 21 وAndroid SDK Platform 36.

## بناء APK

من جذر المستودع:

```bash
cd capacitor
```

```bash
npm ci
```

```bash
npm run sync
```

```bash
npm run open
```

في Android Studio انتظر انتهاء Gradle Sync، ثم:
- **للتجربة:** Build ← Build App Bundle(s) / APK(s) ← Build APK(s). الناتج `capacitor/android/app/build/outputs/apk/debug/app-debug.apk`.
- **موقّع:** Build ← Generate Signed App Bundle or APK. احفظ المفتاح وكلمات سره خارج المستودع.

من الطرفية بدل Android Studio، داخل `capacitor/android` (على Windows: `gradlew.bat`):

```bash
./gradlew testDebugUnitTest assembleDebug
```

```bash
adb install -r app/build/outputs/apk/debug/app-debug.apk
```

شغّل `npm run sync` بعد كل تغيير في `capacitor.config.json` أو `www/` أو إصدار الحزم.

## ما أُضيف فوق قالب Capacitor
- **زر الرجوع** (`MainActivity.java` و`res/raw/close_overlay.js`): يغلق القائمة أو النافذة المفتوحة، ثم يعود صفحة، ثم يخرج إلى الشاشة الرئيسية دون إغلاق التطبيق.
- **الروابط** (`LinkPolicy.java` و`SafeLinksPlugin.java`): يبقى `https://virmix.app` وحده داخل التطبيق. المواقع الأخرى تفتح في Custom Tab، والبريد والهاتف في تطبيقهما، وأي نوع آخر (`intent:` و`file:` وغيرهما) محجوب.
- **أشرطة النظام:** مساحتها محجوزة بلون الهيدر، لأن أندرويد 15 يرسم التطبيق خلفها.
- **الخصوصية:** لا نسخ احتياطي لبيانات الجلسة، ولا اتصال دون HTTPS.
- **دون اتصال:** صفحة `www/offline.html`.

## حدود معروفة
- `server.url` مخصص في وثائق Capacitor للتطوير. قد يرفض Google Play تطبيقاً لا يضيف شيئاً على الموقع.
- "تصدير" النسخة الاحتياطية يعتمد على تنزيل المتصفح، ولا يُتوقع أن يعمل داخل WebView.
- روابط `virmix.app` من تطبيقات أخرى تفتح المتصفح لا التطبيق. فتحها هنا يحتاج إضافة الحزمة وبصمتها إلى `assetlinks.json` في `main`.
- الإصدار 8.7.2 مقصود: Capacitor 9 يحتاج Node 24.
