# قائمة الإطلاق

ما يحتاج إدخالاً يدوياً من المالك قبل الإطلاق العام أو النشر على Google Play.

## تطبيق Android ‏(TWA)
خطوات البناء في [ANDROID_BUILD.md](ANDROID_BUILD.md). ملف `public/.well-known/assetlinks.json` ينتظر البصمة فقط، واسم الحزمة فيه `app.virmix.twa`:

| القيمة | من أين |
|---|---|
| `REPLACE_WITH_SHA256_FROM_PLAY_CONSOLE_APP_SIGNING` | Play Console، صفحة App signing: بصمة **SHA-256** لشهادة **App signing key**، بالنقطتين `AA:BB:…` |

- بصمة Upload key مختلفة، ولا تكفي للتطبيق المثبّت من المتجر. لتجربة نسخة موقّعة محلياً أضف بصمتها عنصراً ثانياً في القائمة.
- البصمة عامة وليست سراً. ملف المفتاح `.jks` أو `.keystore` وكلمة مروره سرّان ولا يوضعان في المستودع.
- بعد النشر يجب أن يفتح `https://virmix.app/.well-known/assetlinks.json` عبر HTTPS **دون تحويل**. إلى ذلك الحين يظهر شريط المتصفح أعلى التطبيق.

## الخصوصية والحساب
- [x] بريد التواصل، والحد الأدنى للعمر (13 سنة)، ومدة الحذف (30 يوماً) مثبتة في الصفحات الثلاث.
- [ ] راجع نصوص الصفحات الثلاث مع مختص قانوني.
- [ ] تابع بريد التواصل، ونفّذ طلبات الحذف خلال 30 يوماً. الحذف من Supabase: ‏Authentication ← Users، ويحذف الرسائل والملف الشخصي تلقائياً.
- [ ] عند تفعيل MixCut أضف Bunny Stream والمقاطع والإعجابات إلى سياسة الخصوصية.

## الإشراف
- [ ] طبّق هجرة `20261227` وفق [SUPABASE_SETUP.md](SUPABASE_SETUP.md)، وجرّب البنود الخاصة بها.
- [ ] راجع البلاغات بانتظام. الجديد منها في SQL Editor:

```sql
select created_at, target_type, reason, snapshot, reported_user_id
from public.reports where status = 'open' order by created_at;
```

بعد المعالجة غيّر `status` إلى `actioned` أو `dismissed`. لإيقاف حساب استخدم Ban user من Authentication ← Users. **ابدأ ببلاغات `minor_safety`.**

- [ ] حدّد مدة الاحتفاظ بالبلاغات بعد إغلاقها، واكتبها في سياسة الخصوصية. لا يوجد حذف تلقائي لها.
- [ ] المنشورات محلية، فالإبلاغ والحظر عليها على الجهاز فقط. عند نقلها إلى الخادم أضفها إلى جدول `reports`.
- [ ] أزرار الإبلاغ والحظر داخل صفحة MixCut غير منفّذة بعد، والدالتان `report_mixcut` و`block_mixcut_creator` جاهزتان لها. مطلوبة قبل تفعيل MixCut.

## البريد الحي
خطوات Custom SMTP وقالب الرمز وSite URL في [SUPABASE_SETUP.md](SUPABASE_SETUP.md).

## Service Worker
`public/sw.js` يجلب الصفحات من الشبكة أولاً. عند تغيير الملف نفسه ارفع الرقم في `CACHE`. لإيقافه نهائياً استبدل محتواه بـ:

```js
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", () => self.registration.unregister());
```
