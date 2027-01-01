# MixCut

فيديو عمودي 9:16 مسجَّل مسبقاً، من 15 إلى 30 ثانية. **لا بث مباشر بأي شكل**، والـ Webhook يتجاهل أحداثه.

الفيديو كله لدى شركة واحدة، **Cloudflare Stream**: الرفع والمعالجة والتخزين والبث والـ Webhook. الحسابات والسجلات تبقى في Supabase.

## الملفات
| الملف | الدور |
|---|---|
| `supabase/migrations/20261226_mixcut_schema.sql` | الجداول والفهارس وRLS والدوال |
| `supabase/migrations/20261228_mixcut_safety.sql` و`20270101_mixcut_moderation.sql` | الإبلاغ والحظر وحالة `removed` |
| `supabase/migrations/20270105_media_deletion.sql` | طابور حذف ملفات الفيديو ودالتا معالجته |
| `supabase/functions/mixcut/mixcut_sign_and_webhook.ts` | توقيع الرفع واستقبال Webhook وحذف الملفات |
| `supabase/functions/mixcut/index.ts` | تشغيل الدالة وقراءة الأسرار |
| `mixcut.html` | الصفحة، وداخل `<main>` المقتطف القابل للنقل |
| `src/mixcut/mixcut.js` و`mixcut.css` | المشغّل والرفع والتنسيق |
| `src/clipPlayer.js` و`src/soundButton.js` | مشغّل مقاطع الصفحة الشخصية، وزر الصوت المشترك مع الخلاصة |
| `src/feedPreview.js` | معاينة المقطع الظاهر داخل الخلاصة، واحد في كل مرة |
| `src/lib/soundPref.js` | تفضيل الصوت المشترك `virmix_sound_pref` |
| `src/mixcutView.js` | يعرض المشغّل نفسه بملء الشاشة فوق الصفحة الرئيسية |
| `src/mixcut/moderation.js` | نافذتا الإبلاغ والحظر |
| `src/mixcut/sheets.js` | لوحتا "المزيد" والتعليقات |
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
| `MIXCUT_CLEANUP_SECRET` | تولّده أنت (قسم "حذف ملفات الفيديو"). دونه لا يُحذف أي ملف، ولا يتأثر الرفع |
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
- **`views_count`** يزيد عبر `mixcut_record_view` (هجرة `20270104`) بعد 3 ثوانٍ من التشغيل، مرة لكل حساب ومقطع. تُحتسب مشاهدات الخلاصة والملف الشخصي وعرض ملء الشاشة المفتوح من التبويب، للمسجّلين فقط. فتح `mixcut.html` مباشرة لا يُحتسب بعد. المعاينة التلقائية في الخلاصة لا تُحتسب إلا بعد الضغط على زر الصوت فيها. مقطع رائج جداً يحتاج تجميعاً بدل `UPDATE` لكل مشاهدة.
- **الإشراف بعد النشر لا قبله:** المقطع يظهر للعامة فور انتهاء المعالجة. البلاغ يخفيه عن صاحب البلاغ وحده، وإزالته للجميع قرار يدوي (القسم التالي).
- **المقطع المُزال** يُحذف ملفه من Cloudflare خلال دقائق بعد إعداد المجدول (القسم التالي). قبل ذلك يفتحه من يملك رابطه.
- **صاحب المقطع** لا يكشفه الخادم لغيره قبل `20270113_mixcut_authors.sql`. بعدها يرى المسجّل الاسم والصورة دون معرّف الحساب، عدا من بينهما حظر. وبعد `20270114_public_author_profile.sql` يراهما الزائر أيضاً، ويفتح الضغط عليهما الملف العام (`src/authorProfile.js`). عند الحظر أو تعذّر الجلب يظهر "مقطع من مجتمع VirMix" وزر متابعة معطّل يشرح السبب. **حفظ المقاطع** (`src/lib/savedClips.js`) و**تعليقاتها** على الجهاز فقط.
- **`processing` العالق:** رفع لم يكتمل يبقى كذلك، ويحتاج تنظيفاً دورياً للسجل وللفيديو في Cloudflare.
- **حذف الحساب** يحذف السجلات فوراً، وتُحذف ملفاته بالطريقة نفسها.
- **ملفات المصدر القديم** (`provider` غير `cloudflare`) تبقى في الطابور ولا يعالجها أحد.
- **روابط الفيديو عامة** لمن يعرفها. تقييدها يحتاج Signed URLs في Cloudflare Stream.

## حذف ملفات الفيديو
إزالة مقطع أو حذف حساب يسجّل ملفه في `private.media_deletion_queue`. مجدول في Supabase يستدعي مسار `cleanup` في الدالة كل 5 دقائق، فتحذف حتى 10 ملفات من Cloudflare.

- **النجاح:** حُذف الملف، أو لم يكن موجوداً (404). يبقى سطره بتاريخ `deleted_at` دون هوية صاحبه.
- **الفشل:** يُحفظ رمزه في `last_error`، وتُعاد المحاولة بعد 5 دقائق ثم ضعفها حتى مرة يومياً، دون توقف.
- **الأمان:** لا يُحذف ملف مقطع `ready` أو `processing` ولو وُجد في الطابور. الطلب لا يحدد ما يُحذف، ويحتاج `MIXCUT_CLEANUP_SECRET`.

### الإعداد (المالك، مرة واحدة)
**الحذف نهائي، ويشمل ما أزلته سابقاً.** راجعه قبل البدء، وأعد ما تريد الاحتفاظ به إلى `ready`:

```sql
select id, caption, created_at from public.mixcuts where status = 'removed';
```

1. طبّق `20270105_media_deletion.sql` من SQL Editor، بعد `20270101` و`20270102`.
2. فعّل إضافتي `pg_cron` و`pg_net` من Database ← Extensions.
3. ولّد السر داخل Vault، فلا يمر بجهازك أو بسجل الأوامر:

```sql
select vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'mixcut_cleanup_secret');
```

4. انسخ قيمته من صفحة Vault إلى Edge Functions ← Secrets باسم `MIXCUT_CLEANUP_SECRET`. لا ترسله لأحد.
5. انشر الدالة:

```bash
npx supabase functions deploy mixcut --use-api --project-ref PROJECT_REF
```

6. شغّل المجدول من SQL Editor بعد وضع معرّف المشروع:

```sql
select cron.schedule('mixcut-media-cleanup', '*/5 * * * *', $$
  select net.http_post(
    url := 'https://PROJECT_REF.supabase.co/functions/v1/mixcut/cleanup',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cleanup-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'mixcut_cleanup_secret')
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 60000
  );
$$);
```

### المتابعة
```sql
-- ما لم يُحذف بعد. attempts مرتفع مع last_error يعني عطلاً يحتاج مراجعة، مثل provider_auth لرمز ملغى
select provider, video_ref, attempts, last_error, next_attempt_at from private.media_deletion_queue
where deleted_at is null order by queued_at;
-- ردود الدالة: 200 سليم، و401 سر مختلف، و503 سر ناقص أو عطل في قاعدة البيانات
select status_code, content, created from net._http_response order by created desc limit 5;
```

لإيقاف الحذف: `select cron.unschedule('mixcut-media-cleanup');`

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

**الإزالة تحذف ملف الفيديو نهائياً خلال دقائق.** يمكن التراجع بإعادة الحالة إلى `ready` قبل أول محاولة حذف فقط، وبعدها يظهر الخطأ `media_deletion_started`.

لا يظهر لصاحب المقطع في الواجهة أنه أُزيل، فأعلِمه إن لزم.

## الاختناقات عند الملايين
1. **الباندويث:** الكلفة الأكبر. مقطع 25 ثانية بنحو 2.5 ميغابت/ث يقارب 8 ميغابايت، فمليون مشاهدة نحو 8 تيرابايت. الحل: دقة أقل حسب الشبكة، ومناطق توزيع Cloudflare القريبة من الجمهور، وتنبيهات كلفة.
2. **التغذية بلا كاش:** كل تصفح يصل إلى PostgreSQL. الصفحة الأولى للزوار متطابقة، فتُخزَّن ثواني على CDN، وتُفصل عنها حالة الإعجاب (`liked_by_me`) في طلب مستقل.
3. **صف واحد لكل عدّاد:** إعجابات مقطع رائج تنتظر قفل الصف نفسه. الحل: طابور وتجميع كل بضع ثوانٍ، أو عدّاد موزّع.
4. **القراءة والكتابة على خادم واحد:** Read Replicas للتغذية، مع قبول تأخر قصير، وتجميع الاتصالات (pooling).
5. **نمو الجداول:** تقسيم `mixcut_likes`، وحذف `webhook_events` الأقدم من أسابيع (Cloudflare يعيد المحاولة نحو أربع ساعات فقط).
6. **التوصيات:** الترتيب الزمني لا يكفي عند هذا الحجم، ويحتاج خدمة منفصلة تُحسب مسبقاً.
