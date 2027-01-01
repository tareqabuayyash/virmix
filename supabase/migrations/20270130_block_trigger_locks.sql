-- تصحيح 20270129: حذف حساب حظره آلاف المستخدمين كان يفشل برسالة out of shared memory.
-- مسودة للمراجعة: لا تُطبَّق على الإنتاج قبل موافقة المالك (AI_ENGINEER.md).
-- معاملة واحدة آمنة التكرار، بعد 20270129، ولا تعيد تشغيله. دالتان: لا جدول ولا عمود ولا سياسة ولا مشغّل جديد، ولا صلاحية للمتصفح.
--
-- السبب: حذف الحساب يحذف كل حظر يخصه، والمشغّل يأخذ قفلاً لكل حظر حتى تمتلئ ذاكرة الأقفال.
-- التصحيح: لا عمل له هنا. تعليقات المحذوف ومنشوراته تُحذف معه، وعدّادها يُحسب من الصفوف المحذوفة نفسها.
--
-- التراجع (يعيد الخلل):
--   drop function private.counter_drift();
--   ثم أعد إنشاء private.mark_comments_on_block وحدها من 20270129 (لا تُعد تشغيل الملف كله).

begin;

do $$
begin
  if to_regprocedure('private.mark_comments_on_block()') is null or to_regclass('private.post_counters') is null then
    raise exception 'interaction counters are missing' using hint = 'Apply 20270129 first.';
  end if;
end;
$$;

-- كما في 20270129، عدا الخروج المبكر
create or replace function private.mark_comments_on_block()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row     jsonb := case when tg_op = 'INSERT' then to_jsonb(new) else to_jsonb(old) end;
  v_a       uuid := (v_row ->> 'blocker_id')::uuid;
  v_b       uuid := (v_row ->> 'blocked_id')::uuid;
  v_blocked boolean;
begin
  -- حذف حساب، لا إلغاء حظر: أحد الطرفين لم يعد موجوداً. قبل القفل، فلا يُؤخذ قفل لكل من حظره
  if tg_op = 'DELETE' and (not exists (select 1 from auth.users u where u.id = v_a) or not exists (select 1 from auth.users u where u.id = v_b)) then
    return null;
  end if;
  perform private.lock_pair(v_a, v_b);
  v_blocked := private.is_blocked_between(v_a, v_b);
  update public.post_comments c set owner_blocked = v_blocked from public.posts p
  where p.id = c.post_id and c.owner_blocked <> v_blocked and (c.author_id = v_a and p.author_id = v_b or c.author_id = v_b and p.author_id = v_a);
  update public.mixcut_comments c set owner_blocked = v_blocked from public.mixcuts m
  where m.id = c.mixcut_id and c.owner_blocked <> v_blocked and (c.author_id = v_a and m.user_id = v_b or c.author_id = v_b and m.user_id = v_a);
  return null;
end;
$$;

-- فحص للمالك من SQL Editor:   select * from private.counter_drift();
-- لا صفوف: كل عدّاد مطابق للسجلات. غير ذلك: صف لكل عدّاد مختلف، بالمحفوظ والفعلي.
-- قراءة فقط، ولا تصلح شيئاً. تعدّ كل الصفوف عمداً، فلا تُستدعى من التطبيق ولا من مهمة متكررة.
-- الفعلي من user_blocks لا من owner_blocked، فيكشف خطأ العلامة أيضاً. لقطة واحدة: كتابة متزامنة لا تظهر انحرافاً
create or replace function private.counter_drift()
returns table (kind text, target_id uuid, stored bigint, actual bigint)
language sql
stable
security definer
set search_path = ''
as $$
  with hidden as materialized (
    select b.blocker_id as a, b.blocked_id as b from public.user_blocks b union select b.blocked_id, b.blocker_id from public.user_blocks b
  ), likes as (
    select l.post_id as id, count(*) as n from public.post_likes l group by l.post_id
  ), comments as (
    select c.post_id as id, count(*) as n from public.post_comments c join public.posts p on p.id = c.post_id
    where c.removed_at is null and not exists (select 1 from hidden h where h.a = p.author_id and h.b = c.author_id) group by c.post_id
  ), clip_comments as (
    select c.mixcut_id as id, count(*) as n from public.mixcut_comments c join public.mixcuts m on m.id = c.mixcut_id
    where c.removed_at is null and not exists (select 1 from hidden h where h.a = m.user_id and h.b = c.author_id) group by c.mixcut_id
  ), checked as (
    select 'post_likes' as kind, p.id, coalesce(k.likes_count, 0)::bigint as stored, coalesce(l.n, 0) as actual
    from public.posts p left join private.post_counters k on k.post_id = p.id left join likes l on l.id = p.id
    union all
    select 'post_comments', p.id, coalesce(k.comments_count, 0), coalesce(c.n, 0)
    from public.posts p left join private.post_counters k on k.post_id = p.id left join comments c on c.id = p.id
    union all
    select 'clip_comments', m.id, coalesce(k.comments_count, 0), coalesce(c.n, 0)
    from public.mixcuts m left join private.clip_counters k on k.mixcut_id = m.id left join clip_comments c on c.id = m.id
  )
  select d.kind, d.id, d.stored, d.actual from checked d where d.stored <> d.actual order by d.kind, d.id;
$$;

revoke all on function private.counter_drift() from public, anon, authenticated;

commit;
