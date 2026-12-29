# MixCut

فيديو عمودي 9:16 مسجَّل مسبقاً، من 15 إلى 30 ثانية. **لا بث مباشر بأي شكل**، والـ Webhook يتجاهل أحداثه.

الفيديو كله لدى شركة واحدة، **Cloudflare Stream**: الرفع والمعالجة والتخزين والبث والـ Webhook. الحسابات والسجلات تبقى في Supabase.

## الملفات
| الملف | الدور |
|---|---|
| `supabase/migrations/20261226_mixcut_schema.sql` | الجداول والفهارس وRLS والدوال |
| `supabase/migrations/20261228_mixcut_safety.sql` و`20270101_mixcut_moderation.sql` | الإبلاغ والحظر وحالة `removed` |
| `supabase/functions/mixcut/mixcut_sign_and_webhook.ts` | توقيع الرفع واستقبال Webhook |
| `supabase/functions/mixcut/index.ts` | تشغيل الدالة وقراءة الأسرار |
| `mixcut.html` | الصفحة، وداخل `<main>` المقتطف القابل للنقل |
| `src/mixcut/mixcut.js` و`mixcut.css` | المشغّل والرفع والتنسيق |
| `src/mixcut/moderation.js` | نافذتا الإبلاغ والحظر |
| `src/mixcut/core.js` و`api.js` و`upload.js` | المنطق والنداءات والرفع |
| `src/mixcut/publisher.js` | فحص الفيديو ورفعه ومتابعة معالجته، دون واجهة |
| `src/mixcut/publish.js` و`publish.css` | بطاقة "نشر مقطع" في صفحة MixCut. في الصفحة الرئيسية يُنشر الفيديو من صندوق المنشور (`src/composer.js`) |
| `src/mixcut/stream.js` | روابط التشغيل وربط بث HLS بعنصر الفيديو |
| `scripts/deploy-mixcut.mjs` | نشر الخادم كاملاً بأمر واحد |

## مسار المقطع
1. الواجهة تفحص الصيغة والحجم والمدة والأبعاد.
2. `upload-intent` تتحقق من الجلسة والحد (3 في الدقيقة و20 يومياً)، وتحجز سجلاً `processing`، وتطلب من Cloudflare رابط رفع يُستخدم مرة واحدة، بالحجم الدقيق للملف وحد أقصى للمدة.
3. الرفع بـ TUS من المتصفح إلى Cloudflare مباشرة، ويُستكمل بعد الانقطاع. إن انتهى الرابط يُطلب رابط جديد للمقطع نفسه ويُحذف الفيديو السابق.
4. Cloudflare يستدعي `webhook` عند الجاهزية أو الفشل: يُتحقق من التوقيع والمدة الفعلية، ثم يصبح المقطع `ready` أو `failed`. يُطلب `previewFirst`، فقد يُعرض المقطع قبل اكتمال كل الجودات.
5. صفحة صاحب المقطع تسأل عن حالته كل 5 ثوانٍ ما دام قيد المعالجة، حتى 30 دقيقة، ومرة عند فتح بطاقة النشر لاحقاً. مسار `status` في الدالة يسأل Cloudflare بالفحوص نفسها، فيُنشر المقطع ولو لم يصل الـ Webhook.

## التشغيل (المالك)
قبل البدء: اشتراك Stream في Cloudflare، ورمز API بصلاحية **Stream: Edit** وحدها، وهجرات MixCut السابقة مطبّقة: `20261226` ثم `20261228` (بعد `20261227`) ثم `20270101`.

```bash
node scripts/deploy-mixcut.mjs PROJECT_REF
```

يسجّل السكربت رابط الـ Webhook، ويحفظ الأسرار، ويطبّق `20270102_mixcut_cloudflare.sql`، وينشر الدالة ويفحص أنها تعمل وتقبل الموقع. ثم اضبط `MIXCUT_CDN_HOST` في GitHub ← Settings ← Secrets and variables ← Actions ← Variables على `customer-<CODE>.cloudflarestream.com`، وادمج الفرع. هذه القيمة عامة.

| السر في Supabase | المصدر |
|---|---|
| `CLOUDFLARE_ACCOUNT_ID` | لوحة Cloudflare |
| `CLOUDFLARE_STREAM_TOKEN` | رمز API بصلاحية Stream: Edit |
| `CLOUDFLARE_WEBHOOK_SECRET` | يعيده Cloudflare عند تسجيل الـ Webhook، ويحفظه السكربت |
| `MIXCUT_ALLOWED_ORIGINS` | اختياري. الافتراضي `https://virmix.app`. عناوين `http://` تُرفض، فيلزم تفعيل Enforce HTTPS في GitHub Pages |

Cloudflare يسمح برابط Webhook واحد لكل حساب، فيتوقف السكربت إن وجد رابطاً آخر.

**المقاطع السابقة:** ما رُفع إلى المصدر القديم يبقى مسجّلاً ولا يُعرض. لم يُحذف شيء، ويلزم رفعه من جديد.

**الإيقاف:** احذف `MIXCUT_CDN_HOST` وأعد النشر، فيختفي MixCut وحده ولا تتأثر بقية الصفحات.

## الربط بعميل Supabase موجود
انسخ `<main class="mixcut">` من `mixcut.html` إلى الصفحة، ثم:

```js
import "./src/mixcut/mixcut.css";
import { initMixCut } from "./src/mixcut/mixcut.js";
const root = document.getElementById("mixcut");
const stop = initMixCut({ client, root, cdnHost: "customer-<CODE>.cloudflarestream.com" });
// عند مغادرة الصفحة: stop();
```

## حدود معروفة
- **نسبة الأبعاد** تُفحص في المتصفح وحده. الحجم والمدة يفرضهما Cloudflare، والمدة يعاد فحصها في الدالة.
- **`views_count`** يزيد عبر `mixcut_record_view` (هجرة `20270104`) بعد 3 ثوانٍ من التشغيل، مرة لكل حساب ومقطع. تُحتسب مشاهدات الخلاصة والملف الشخصي للمسجّلين فقط، لا صفحة MixCut بعد. مقطع رائج جداً يحتاج تجميعاً بدل `UPDATE` لكل مشاهدة.
- **الإشراف بعد النشر لا قبله:** المقطع يظهر للعامة فور انتهاء المعالجة. البلاغ يخفيه عن صاحب البلاغ وحده، وإزالته للجميع قرار يدوي (القسم التالي).
- **المقطع المُزال** يبقى ملفه في Cloudflare. احذفه هناك إن كان مخالفاً، فمن يملك رابطه يستطيع فتحه.
- **`processing` العالق:** رفع لم يكتمل يبقى كذلك، ويحتاج تنظيفاً دورياً للسجل وللفيديو في Cloudflare.
- **حذف الحساب** يحذف السجلات، ويسجّل الملفات في `private.media_deletion_queue`. حذفها من Cloudflare يدوي حتى تُبنى مهمة دورية له.
- **روابط الفيديو عامة** لمن يعرفها. تقييدها يحتاج Signed URLs في Cloudflare Stream.

## مراجعة البلاغات
من SQL Editor. البلاغات المفتوحة، الأقدم أولاً:

```sql
select target_id, reason, snapshot, created_at from public.reports
where target_type = 'mixcut' and status = 'open' order by created_at;
```

لإزالة المقطع عن الجميع وإغلاق بلاغاته:

```sql
begin;
update public.mixcuts set status = 'removed' where id = 'MIXCUT_ID';
update public.reports set status = 'actioned' where target_type = 'mixcut' and target_id = 'MIXCUT_ID';
commit;
```

لا يظهر لصاحب المقطع في الواجهة أنه أُزيل، فأعلِمه إن لزم.

## الاختناقات عند الملايين
1. **الباندويث:** الكلفة الأكبر. مقطع 25 ثانية بنحو 2.5 ميغابت/ث يقارب 8 ميغابايت، فمليون مشاهدة نحو 8 تيرابايت. الحل: دقة أقل حسب الشبكة، ومناطق توزيع Cloudflare القريبة من الجمهور، وتنبيهات كلفة.
2. **التغذية بلا كاش:** كل تصفح يصل إلى PostgreSQL. الصفحة الأولى للزوار متطابقة، فتُخزَّن ثواني على CDN، وتُفصل عنها حالة الإعجاب (`liked_by_me`) في طلب مستقل.
3. **صف واحد لكل عدّاد:** إعجابات مقطع رائج تنتظر قفل الصف نفسه. الحل: طابور وتجميع كل بضع ثوانٍ، أو عدّاد موزّع.
4. **القراءة والكتابة على خادم واحد:** Read Replicas للتغذية، مع قبول تأخر قصير، وتجميع الاتصالات (pooling).
5. **نمو الجداول:** تقسيم `mixcut_likes`، وحذف `webhook_events` الأقدم من أسابيع (Cloudflare يعيد المحاولة نحو أربع ساعات فقط).
6. **التوصيات:** الترتيب الزمني لا يكفي عند هذا الحجم، ويحتاج خدمة منفصلة تُحسب مسبقاً.
