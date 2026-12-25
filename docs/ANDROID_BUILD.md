# بناء تطبيق أندرويد التجريبي (TWA)

التطبيق غلاف يفتح `https://virmix.app/` بملء الشاشة عبر Chrome. تحديث الموقع يصل إلى المستخدمين دون إصدار جديد للتطبيق.

الإعدادات في `android/twa-manifest.json`: الحزمة `app.virmix.twa`، والنطاق `virmix.app`، والبداية `/`. **اسم الحزمة لا يتغير بعد أول نشر على Google Play.**

## قبل البدء
- [ ] الموقع يعمل عبر **HTTPS**. الأداتان تجلبان الملف والأيقونات من الموقع، ولا يمكن البناء قبل ذلك:

```bash
curl -I https://virmix.app/manifest.json
```

يجب أن يكون الرد `200` دون خطأ في الشهادة.

- [ ] آخر نسخة من `main` منشورة، وفيها `icon-512.png` و`icon-maskable-512.png`.

## الطريقة 1: PWABuilder (دون تثبيت شيء)
1. افتح https://www.pwabuilder.com وأدخل `https://virmix.app`.
2. اختر Package For Stores ثم Android.
3. في الخيارات اكتب القيم نفسها الموجودة في `android/twa-manifest.json`، وأهمها Package ID: ‏`app.virmix.twa`.
4. في Signing key اختر إنشاء مفتاح جديد لأول مرة، أو ارفع مفتاحك إن كان موجوداً. APK غير الموقّع لا يُثبَّت على الهاتف.
5. نزّل الملف المضغوط. انقل ملف APK إلى الهاتف للتجربة، و**احفظ المفتاح وكلمات مروره خارج المستودع**.

قد تختلف أسماء الأزرار قليلاً بين إصدارات الموقع. لا تستخدم ملف `assetlinks.json` الذي يولّده بدل ملف المستودع، بل خذ منه البصمة فقط.

## الطريقة 2: Bubblewrap (من جهازك)
يحتاج Node 18 أو أحدث. عند أول تشغيل يعرض تنزيل JDK 17 وAndroid SDK، فوافق على ذلك.

```bash
npm install -g @bubblewrap/cli
```

```bash
cd android
```

أنشئ مفتاح التوقيع **مرة واحدة فقط**. الأمر `keytool` يأتي مع JDK:

```bash
keytool -genkeypair -v -keystore android.keystore -alias virmix -keyalg RSA -keysize 2048 -validity 10000
```

ولّد مشروع أندرويد من الإعدادات:

```bash
bubblewrap update --skipVersionUpgrade
```

ابنِ التطبيق، وسيطلب كلمتي مرور المفتاح:

```bash
bubblewrap build
```

| الناتج في `android/` | الاستخدام |
|---|---|
| `app-release-signed.apk` | التجربة على الهاتف |
| `app-release-bundle.aab` | الرفع إلى Google Play |

ثبّته على هاتف موصول مع تفعيل USB debugging:

```bash
bubblewrap install
```

لإصدار جديد شغّل `bubblewrap update --appVersionName=0.2.0` ثم `bubblewrap build`. هذا يزيد `appVersionCode` في `twa-manifest.json`، فاعمل commit للتغيير.

## ⚠️ `assetlinks.json` بانتظار البصمة
`public/.well-known/assetlinks.json` فيه اسم الحزمة، لكن البصمة ما زالت `REPLACE_WITH_SHA256_FROM_PLAY_CONSOLE_APP_SIGNING`. **إلى أن تُستبدل يعمل التطبيق مع شريط عنوان المتصفح في أعلاه**، وهذا متوقع وليس عطلاً.

- **للنشر:** Play Console، صفحة App signing، بصمة SHA-256 لشهادة **App signing key**. تظهر بعد رفع أول AAB، ولا يكفي بدلها Upload key.
- **لتجربة APK قبل المتجر بلا شريط:** أضف أيضاً بصمة مفتاحك المحلي عنصراً ثانياً في القائمة:

```bash
keytool -list -v -keystore android.keystore -alias virmix
```

بعد نشر الملف تأكد منه، ثم أعد تثبيت التطبيق:

```bash
curl -i https://virmix.app/.well-known/assetlinks.json
```

يجب أن يكون الرد `200` دون تحويل.

## الأسرار
- `android.keystore` وكلمات مروره لا تُرفع إلى GitHub ولا تُرسل في محادثة. `android/.gitignore` يستثني كل شيء في المجلد عدا ملف الإعدادات.
- احتفظ بنسخة احتياطية آمنة من المفتاح.
- البصمة SHA-256 عامة ويمكن نشرها.

## قبل الرفع إلى المتجر
راجع [RELEASE_CHECKLIST.md](RELEASE_CHECKLIST.md): حذف الحساب من داخل التطبيق، واستقبال البلاغات، والبريد الحي.
