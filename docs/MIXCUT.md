# MixCut

فيديو عمودي 9:16 مسجَّل مسبقاً، من 15 إلى 30 ثانية. **لا بث مباشر بأي شكل**، والـ Webhook يتجاهل أحداثه.

مزوّد الفيديو هنا Bunny Stream، ويحل محل Cloudflare Stream المذكور في [SCALABILITY_PLAN.md](SCALABILITY_PLAN.md) لهذه الوحدة.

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
| `src/mixcut/providers.js` | روابط التشغيل. **لتبديل المزوّد أو إضافة CDN عدّل هذا الملف** والدالة الخلفية |

## مسار المقطع
1. الواجهة تفحص الصيغة والحجم والمدة والأبعاد.
2. `upload-intent` تتحقق من الجلسة والحد (3 في الدقيقة و20 يومياً)، وتحجز سجلاً `processing`، وتعيد توقيعاً صالحاً ساعة.
3. الرفع بـ TUS من المتصفح إلى Bunny مباشرة، ويُستكمل بعد الانقطاع.
4. Bunny يستدعي `webhook`: يُتحقق من التوقيع والمدة الفعلية واكتمال الترميز، ثم يصبح المقطع `ready` أو `failed`.
5. صفحة صاحب المقطع تسأل عن حالته كل 5 ثوانٍ ما دام قيد المعالجة، حتى 30 دقيقة من بدء الرفع. مسار `status` في الدالة يسأل Bunny بالفحوص نفسها، فيُنشر المقطع ولو لم يصل الـ Webhook.

## التشغيل (المالك، على staging أولاً)
1. **Bunny:** أنشئ Video Library، وفعّل **MP4 Fallback** ‏قبل أول رفع، ودقتي 360 و720 (الدالة تطلبهما وحدهما لكل رفع). الملفات المرفوعة قبل تفعيله لا تعمل.
2. **قاعدة البيانات:** راجع هجرات MixCut الثلاث وشغّلها بالترتيب: `20261226` ثم `20261228` (بعد `20261227`) ثم `20270101`. **لا تفعّل الواجهة دون الثلاث.**
3. **أسرار Edge Functions** في لوحة Supabase (لا في المستودع ولا في GitHub):

| السر | القيمة |
|---|---|
| `BUNNY_LIBRARY_ID` | رقم المكتبة |
| `BUNNY_API_KEY` | مفتاح المكتبة (لا مفتاح الحساب) |
| `BUNNY_READ_ONLY_API_KEY` | Read-Only API key للمكتبة نفسها، ويوقّع به Bunny الـ Webhooks |
| `MIXCUT_ALLOWED_ORIGINS` | اختياري. الافتراضي `https://virmix.app,http://virmix.app`. بعد تفعيل Enforce HTTPS اضبطه على `https://virmix.app` وحده |

4. **نشر الدالة:**

```bash
npx supabase functions deploy mixcut
```

5. **Webhook** في إعدادات المكتبة: `https://PROJECT_REF.supabase.co/functions/v1/mixcut/webhook`
6. **الواجهة:** أضف `MIXCUT_CDN_HOST` في GitHub ← Settings ← Secrets and variables ← Actions ← Variables، بقيمة نطاق الـ Pull Zone مثل `vz-xxxx.b-cdn.net`، ثم أعد النشر. هذه القيمة عامة.

**الإيقاف:** احذف `MIXCUT_CDN_HOST` وأعد النشر، فيختفي MixCut وحده ولا تتأثر بقية الصفحات.

## الربط بعميل Supabase موجود
انسخ `<main class="mixcut">` من `mixcut.html` إلى الصفحة، ثم:

```js
import "./src/mixcut/mixcut.css";
import { initMixCut } from "./src/mixcut/mixcut.js";
const root = document.getElementById("mixcut");
const stop = initMixCut({ client, root, cdnHost: "vz-xxxx.b-cdn.net" });
// عند مغادرة الصفحة: stop();
```

## حدود معروفة
- **حجم الملف ونسبته** يُفحصان في المتصفح، ولا يفرضهما توقيع Bunny. المدة وحدها يعاد فحصها على الخادم.
- **`views_count`** يبقى صفراً. عدّ المشاهدات يحتاج تجميعاً، لا `UPDATE` لكل مشاهدة.
- **الإشراف بعد النشر لا قبله:** المقطع يظهر للعامة فور انتهاء المعالجة. البلاغ يخفيه عن صاحب البلاغ وحده، وإزالته للجميع قرار يدوي (القسم التالي).
- **المقطع المُزال** يبقى ملفه في Bunny. احذفه هناك إن كان مخالفاً، فمن يملك رابطه يستطيع فتحه.
- **`processing` العالق:** رفع لم يكتمل يبقى كذلك، ويحتاج تنظيفاً دورياً للسجل وللفيديو في Bunny.
- **حذف الحساب** يحذف السجلات، ويسجّل الملفات في `private.media_deletion_queue`. حذفها من Bunny يدوي حتى تُبنى مهمة دورية له.
- **روابط الفيديو عامة** لمن يعرفها. تقييدها يحتاج Token Authentication على الـ Pull Zone.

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

صاحب المقطع يرى "أزاله فريق VirMix" في "مقاطعي".

## الاختناقات عند الملايين
1. **الباندويث:** الكلفة الأكبر. مقطع 25 ثانية بنحو 2.5 ميغابت/ث يقارب 8 ميغابايت، فمليون مشاهدة نحو 8 تيرابايت. الحل: دقة أقل حسب الشبكة، ومناطق توزيع Bunny القريبة من الجمهور، وتنبيهات كلفة.
2. **التغذية بلا كاش:** كل تصفح يصل إلى PostgreSQL. الصفحة الأولى للزوار متطابقة، فتُخزَّن ثواني على CDN، وتُفصل عنها حالة الإعجاب (`liked_by_me`) في طلب مستقل.
3. **صف واحد لكل عدّاد:** إعجابات مقطع رائج تنتظر قفل الصف نفسه. الحل: طابور وتجميع كل بضع ثوانٍ، أو عدّاد موزّع.
4. **القراءة والكتابة على خادم واحد:** Read Replicas للتغذية، مع قبول تأخر قصير، وتجميع الاتصالات (pooling).
5. **نمو الجداول:** تقسيم `mixcut_likes`، وحذف `webhook_events` الأقدم من أسابيع (Bunny يعيد المحاولة نحو أربع ساعات فقط).
6. **التوصيات:** الترتيب الزمني لا يكفي عند هذا الحجم، ويحتاج خدمة منفصلة تُحسب مسبقاً.
