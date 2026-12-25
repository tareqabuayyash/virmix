# إعداد Supabase ونشر الموقع

ينفّذ المالك هذه الخطوات من حساباته. ابدأ بمشروع **staging** منفصل، ثم كرّرها للإنتاج بعد نجاحها.

## 1. قاعدة البيانات
راجع الملفين في `supabase/migrations/`، ثم شغّل محتوى كل منهما من SQL Editor بهذا الترتيب. إن سبق تطبيق الأول فشغّل الثاني فقط:
1. `20261224_inbox_foundation.sql`
2. `20261225_profiles_and_direct_conversations.sql`

## 2. الدخول برمز البريد
من قسم Authentication في لوحة Supabase:
- [ ] فعّل مزوّد Email.
- [ ] عدّل قالبي **Magic Link** و**Confirm signup** ليعرضا الرمز `{{ .Token }}`. القالب الافتراضي يرسل رابطاً لا رمزاً، والقالب الثاني يُستخدم عند أول دخول لمستخدم جديد.
- [ ] اضبط Site URL على عنوان الموقع.
- [ ] اضبط خادم بريد خاصاً (Custom SMTP) قبل فتح الموقع للناس. البريد الافتراضي للتجربة فقط، وعدد رسائله محدود جداً وقد لا يصل إلا إلى أعضاء المشروع.
- [ ] قرر من يستطيع التسجيل: إيقاف "Allow new users to sign up" يحصر الدخول بالحسابات الموجودة. يُستحسن إيقافه حتى تنتهي من التحقق من RLS.

مثال لنص القالب:

```html
<div dir="rtl">رمز الدخول إلى VirMix: <strong>{{ .Token }}</strong></div>
```

## 3. متغيرات البيئة
| المتغير | القيمة |
|---|---|
| `SUPABASE_URL` | رابط المشروع |
| `SUPABASE_ANON_KEY` | المفتاح العام (`anon` أو `publishable`) فقط |

المفتاح السري لا يوضع هنا أبداً، والبناء يفشل إذا وُضع.

## 4. محادثة للتجربة
لا توجد بعد شاشة لإنشاء المحادثات. سجّل الدخول بحسابين تجريبيين، وانسخ معرّفيهما من Authentication ← Users، ثم شغّل في SQL Editor:

```sql
begin;
select set_config('request.jwt.claims', '{"sub":"USER_ID_1"}', true);
select public.start_direct_conversation('USER_ID_2');
commit;
```

## 5. التحقق من RLS
بثلاثة حسابات تجريبية، الثالث ليس طرفاً في المحادثة:
- [ ] الحسابان الأول والثاني يريان المحادثة ويتبادلان الرسائل.
- [ ] الحساب الثالث يرى "لا توجد محادثات بعد".
- [ ] دون تسجيل دخول لا يظهر أي شيء.
- [ ] في لوحة Supabase، ‏RLS مفعّل على كل الجداول. تحذير Security Advisor من دوال `security definer` المتاحة للمستخدمين المسجّلين متوقع لدالتي `send_message_idempotent` و`start_direct_conversation`، وأي تحذير آخر يحتاج مراجعة.
- [ ] كل حساب يقرأ صفّه فقط في `profiles`.

## 6. نشر `dist/`
`.github/workflows/deploy.yml` يبني `dist/` وينشره على GitHub Pages مع كل دمج في `main`. يلزم مرة واحدة:
- [ ] Settings ← Pages ← Source: ‏GitHub Actions.
- [ ] Settings ← Secrets and variables ← Actions: أضف `SUPABASE_URL` و`SUPABASE_ANON_KEY` في تبويب Variables أو Secrets، على مستوى المستودع (Repository) لا البيئة (Environment).

إذا غاب أحدهما يفشل النشر برسالة واضحة ويبقى الموقع على نسخته السابقة. بعد تغيير القيم شغّل الـ workflow يدوياً من تبويب Actions.

لا ترفع `dist/` إلى Git. اضبط Site URL في Supabase على عنوان الموقع المنشور، ولا تنشر الإنتاج قبل اكتمال الخطوة 5.

## 7. إرسال المعلّق
يدوياً ومرة واحدة، كما في [README.md](README.md#قبل-ربط-supabase-لأول-مرة).

## التراجع
أضف المتغير `ENABLE_MESSAGING_PULL` بقيمة `false` في Variables وأعد تشغيل النشر، فيعود الموقع إلى الوضع التجريبي وتبقى البيانات في Supabase.
