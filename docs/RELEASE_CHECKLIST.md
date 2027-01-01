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
- [ ] عند تفعيل MixCut أضف Cloudflare Stream والمقاطع والإعجابات إلى سياسة الخصوصية.

## الظهور في Google
- [ ] أضف `virmix.app` إلى [Search Console](https://search.google.com/search-console) وأثبت ملكيته بسجل DNS، ثم أرسل `https://virmix.app/sitemap.xml`.
- [ ] اطلب فهرسة الصفحة الرئيسية من "فحص عنوان URL". تحديث العنوان والوصف في النتائج يقرره Google، وقد يستغرق أياماً أو أسابيع.
- نص جديد في `index.html` خارج `data-nosnippet` قد يظهر في النتائج. الوسم يعمل على `div` و`section` و`span` فقط، ويفحصه `tests/seo.test.js`.
- صفحة عامة جديدة تحتاج عنواناً ووصفاً ورابطاً معتمداً (canonical) وسطراً في `public/sitemap.xml`.

## الإشراف
- [ ] طبّق هجرة `20261227` وفق [SUPABASE_SETUP.md](SUPABASE_SETUP.md)، وجرّب البنود الخاصة بها.
- [ ] راجع البلاغات بانتظام. الجديد منها في SQL Editor:

```sql
select created_at, target_type, reason, snapshot, reported_user_id
from public.reports where status = 'open' order by created_at;
```

بعد المعالجة غيّر `status` إلى `actioned` أو `dismissed`. لإيقاف حساب استخدم Ban user من Authentication ← Users. **ابدأ ببلاغات `minor_safety`.**

- [ ] حدّد مدة الاحتفاظ بالبلاغات بعد إغلاقها، واكتبها في سياسة الخصوصية. لا يوجد حذف تلقائي لها.
- [ ] المنشورات العامة: طبّق `20270109_post_safety.sql` مع `20270108`، ثم جرّب الإبلاغ والحظر والإزالة بحسابين تجريبيين. `target_id` في البلاغ هو معرّف المنشور. لإزالته عن الجميع وإغلاق بلاغاته:

```sql
begin;
update public.posts set removed_at = now() where id = 'POST_ID';
update public.reports set status = 'actioned' where target_type = 'post' and target_id = 'POST_ID';
commit;
```

لصورة رسالة مخالفة: مسارها آخر `snapshot` في البلاغ. احذف الملف من Storage ← `message-images`.

لتعليق مخالف (`target_type = 'comment'`): الأمران نفسهما على `public.post_comments`.

للاستعادة: `update public.posts set removed_at = null where id = 'POST_ID';`. وصورة المنشور في Storage ← `post-images`، ومسارها في `snapshot`.
- [ ] قبل تفعيل MixCut: طبّق `20270101_mixcut_moderation.sql`، وجرّب الإبلاغ والحظر والإزالة بحسابين تجريبيين ([MIXCUT.md](MIXCUT.md)).

## البريد الحي
خطوات Custom SMTP وقالب الرمز وSite URL في [SUPABASE_SETUP.md](SUPABASE_SETUP.md).

## Service Worker
`public/sw.js` يجلب الصفحات من الشبكة أولاً. عند تغيير الملف نفسه ارفع الرقم في `CACHE`. لإيقافه نهائياً استبدل محتواه بـ:

```js
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", () => self.registration.unregister());
```
