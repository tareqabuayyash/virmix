# قائمة الإطلاق

ما يحتاج إدخالاً يدوياً من المالك قبل الإطلاق العام أو النشر على Google Play.

## تطبيق Android ‏(TWA)
الملف `public/.well-known/assetlinks.json` قالب. صيغة JSON لا تقبل التعليقات، فالقيمتان المطلوبتان تبدآن بـ`REPLACE_WITH_`:

| القيمة | من أين |
|---|---|
| `REPLACE_WITH_ANDROID_PACKAGE_NAME` | اسم الحزمة الذي تختاره للتطبيق. لا يمكن تغييره بعد النشر |
| `REPLACE_WITH_SHA256_FROM_PLAY_CONSOLE_APP_SIGNING` | Play Console، صفحة App signing: بصمة **SHA-256** لشهادة **App signing key**، بالنقطتين `AA:BB:…` |

- بصمة Upload key مختلفة، ولا تكفي للتطبيق المثبّت من المتجر. لتجربة نسخة موقّعة محلياً أضف بصمتها عنصراً ثانياً في القائمة.
- البصمة عامة وليست سراً. ملف المفتاح `.jks` أو `.keystore` وكلمة مروره سرّان ولا يوضعان في المستودع.
- بعد النشر يجب أن يفتح `https://virmix.app/.well-known/assetlinks.json` عبر HTTPS **دون تحويل**. إلى ذلك الحين يظهر شريط المتصفح أعلى التطبيق.

## الخصوصية والحساب
- [ ] ضع بريد التواصل بدل النص المعلّم بـ`data-contact` في `public/privacy.html` و`public/terms.html` و`public/delete-account.html`.
- [ ] راجع نصوص الصفحات الثلاث مع مختص قانوني، وحدّد الحد الأدنى للعمر.
- [ ] حدّد مدة تنفيذ طلب الحذف واكتبها في `delete-account.html`. الحذف من Supabase: ‏Authentication ← Users، ويحذف الرسائل والملف الشخصي تلقائياً.
- [ ] عند تفعيل MixCut أضف Bunny Stream والمقاطع والإعجابات إلى سياسة الخصوصية.

## الإشراف
الإبلاغ والحظر يعملان على الجهاز فقط. قبل أن يرى المستخدمون محتوى بعضهم يلزم: جدول بلاغات على الخادم، ومن يراجعها، وحظر يشمل الرسائل، وحذف الحساب من داخل التطبيق.

## البريد الحي
خطوات Custom SMTP وقالب الرمز وSite URL في [SUPABASE_SETUP.md](SUPABASE_SETUP.md).

## Service Worker
`public/sw.js` يجلب الصفحات من الشبكة أولاً. عند تغيير الملف نفسه ارفع الرقم في `CACHE`. لإيقافه نهائياً استبدل محتواه بـ:

```js
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", () => self.registration.unregister());
```
