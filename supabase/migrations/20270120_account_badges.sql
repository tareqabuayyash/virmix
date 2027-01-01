-- شارات الحسابات: داعم، وموثّق، وPro. جدول محمي ودالة قراءة. لا دفع هنا ولا ربط بأي متجر.
-- مسودة للمراجعة: لا تُطبَّق على الإنتاج قبل موافقة المالك (AI_ENGINEER.md).
-- معاملة واحدة آمنة التكرار، بعد 20270115. إضافة فقط: لا تغيّر profiles أو أي جدول أو سياسة أو دالة موجودة.
--
-- جدول مستقل لا أعمدة في profiles: صاحب الحساب يعدّل أعمدة من صفه هناك، وهنا لا يملك أي كتابة.
-- الكتابة من service_role أو SQL Editor وحدهما. صاحب الحساب يقرأ صفه، وغيره يرى الشارة الظاهرة فقط عبر public_badges:
-- دون تاريخ الاشتراك أو الحد اليومي.
--
-- "موثّق" لا يُمنح بالاشتراك وحده: badge_tier = 'verified' يشترط is_verified، أي أن الحساب رُوجع.
-- daily_video_limit: مخزّن للدفعة القادمة ولا يُطبَّق بعد. حد الرفع الحالي (20 مقطعاً في 24 ساعة) باقٍ كما هو لكل الحسابات.
--
-- منح شارة من SQL Editor (ends_at = null: بلا نهاية):
--   insert into public.account_badges (user_id, badge_tier, is_verified, subscription_ends_at)
--   values ('<معرّف الحساب>', 'pro', false, now() + interval '30 days')
--   on conflict (user_id) do update set badge_tier = excluded.badge_tier, is_verified = excluded.is_verified,
--     subscription_ends_at = excluded.subscription_ends_at;
--
-- التراجع (يحذف الشارات الممنوحة):
--   drop function public.public_badges(uuid[]); drop table public.account_badges; drop function private.shown_badge(uuid);

begin;

do $$
begin
  if to_regprocedure('private.visible_user(uuid)') is null or to_regprocedure('private.is_blocked_between(uuid, uuid)') is null
     or to_regprocedure('private.touch_profile()') is null or to_regclass('public.mixcuts') is null then
    raise exception 'profile or mixcut migrations are missing' using hint = 'Apply 20270115 first.';
  end if;
end;
$$;

-- غياب الصف يعني لا شارة والحد العام
create table if not exists public.account_badges (
  user_id              uuid primary key references auth.users (id) on delete cascade,
  badge_tier           text not null default 'none' check (badge_tier in ('none', 'supporter', 'verified', 'pro')),
  is_verified          boolean not null default false,
  -- null: الحد العام
  daily_video_limit    integer check (daily_video_limit between 0 and 200),
  -- null: بلا نهاية
  subscription_ends_at timestamptz,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),
  constraint account_badges_verified_reviewed check (badge_tier <> 'verified' or is_verified)
);

drop trigger if exists touch_account_badges on public.account_badges;
create trigger touch_account_badges before update on public.account_badges
  for each row execute function private.touch_profile();

alter table public.account_badges enable row level security;
revoke all on public.account_badges from public, anon, authenticated;
grant select on public.account_badges to authenticated;
grant select, insert, update, delete on public.account_badges to service_role;

-- لا سياسة كتابة: حتى لو مُنح الإذن خطأً لاحقاً، تبقى الكتابة مرفوضة
drop policy if exists "users read own badge" on public.account_badges;
create policy "users read own badge" on public.account_badges
  for select to authenticated using (user_id = (select auth.uid()));

-- شارة واحدة لكل حساب، الأعلى أولاً. الاشتراك المنتهي لا يُظهر شارته.
-- توثيق مُنح دون اشتراك "موثّق" يبقى ما بقي is_verified
create or replace function private.shown_badge(p_user_id uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when b.badge_tier = 'pro' and a.active then 'pro'
    when b.is_verified and (b.badge_tier <> 'verified' or a.active) then 'verified'
    when b.badge_tier = 'supporter' and a.active then 'supporter'
  end
  from public.account_badges b
  cross join lateral (select b.subscription_ends_at is null or b.subscription_ends_at > now() as active) a
  where b.user_id = p_user_id;
$$;

-- p_refs: ما تعرفه الواجهة عن صاحب الاسم: معرّف الحساب (للمسجّلين)، أو مفتاح الملف، أو معرّف مقطع جاهز. حتى 100.
-- يعيد من له شارة فقط. من بينهما حظر يغيب، كما في بقية دوال الأسماء
create or replace function public.public_badges(p_refs uuid[])
returns table (ref uuid, badge text)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_viewer uuid := auth.uid();
begin
  if cardinality(p_refs) > 100 then
    raise exception 'too_many_ids' using errcode = 'PT400';
  end if;
  return query
    select s.ref, s.badge from (
      select o.ref, private.shown_badge(o.user_id) as badge
      from (
        select r.ref, coalesce(
          (select m.user_id from public.mixcuts m where m.id = r.ref and m.status = 'ready'),
          private.visible_user(r.ref),
          case when v_viewer is not null then (select p.id from public.profiles p where p.id = r.ref) end
        ) as user_id
        from (select distinct unnest(p_refs) as ref) r
      ) o
      where o.user_id is not null and (v_viewer is null or o.user_id = v_viewer or not private.is_blocked_between(v_viewer, o.user_id))
    ) s
    where s.badge is not null;
end;
$$;

revoke all on function private.shown_badge(uuid), public.public_badges(uuid[]) from public, anon, authenticated;
grant execute on function public.public_badges(uuid[]) to anon, authenticated;

commit;
