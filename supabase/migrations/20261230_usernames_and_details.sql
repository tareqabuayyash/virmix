-- اسم المستخدم الفريد، والتفاصيل الاختيارية (تاريخ الميلاد والدولة والمحافظة).
-- جدولان جديدان فقط: لا يغيّر profiles أو جداول الرسائل أو إعدادات المصادقة.
-- مسودة للمراجعة: لا تُطبَّق على الإنتاج قبل موافقة المالك (AI_ENGINEER.md).
-- معاملة واحدة: إن فشل أي سطر لا يُطبَّق شيء. تُشغَّل مرة واحدة، بعد 20261225.
--
-- التراجع (يحذف أسماء المستخدمين والتفاصيل):
--   drop function public.username_available(text), public.claim_username(text);
--   drop table public.usernames, public.account_details;
--   drop function private.is_username_allowed(text);

begin;

do $$
begin
  if to_regprocedure('private.touch_profile()') is null then
    raise exception 'private.touch_profile() is missing'
      using hint = 'Apply 20261225_profiles_and_direct_conversations.sql first.';
  end if;
end;
$$;

-- ---------- اسم المستخدم ----------

-- المكان الوحيد لصيغة الاسم وقائمة الأسماء المحجوزة. يستخدمه قيد الجدول ودالة الفحص.
-- تعديل القائمة لاحقاً يسري على الأسماء الجديدة فقط، ولا يلغي أسماء حُجزت من قبل.
create function private.is_username_allowed(candidate text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select candidate ~ '^[a-z][a-z0-9_]{2,19}$'
    and candidate <> all (array[
      'admin', 'administrator', 'virmix', 'mixcut', 'support', 'help', 'team', 'official',
      'moderator', 'security', 'system', 'root', 'null', 'undefined'
    ]);
$$;

revoke all on function private.is_username_allowed(text) from public, anon, authenticated;

-- المفتاح الأساسي هو الاسم نفسه، فالتفرّد مضمون في القاعدة ولو تزامن طلبان.
create table public.usernames (
  username   text primary key,
  user_id    uuid not null unique references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  constraint usernames_allowed check (private.is_username_allowed(username))
);

alter table public.usernames enable row level security;
revoke all on public.usernames from public, anon, authenticated;
grant select on public.usernames to authenticated;

create policy "users read own username" on public.usernames
  for select to authenticated using (user_id = (select auth.uid()));

-- متاحة قبل الدخول لأن نموذج التسجيل يحتاجها. تعيد نعم أو لا فقط، ولا تكشف صاحب الاسم.
create function public.username_available(candidate text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(private.is_username_allowed(candidate), false)
    and not exists (select 1 from public.usernames u where u.username = candidate);
$$;

-- يُثبَّت الاسم مرة واحدة بعد تأكيد الحساب. إعادة الطلب نفسه لا تفشل.
create function public.claim_username(candidate text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
  current_name text;
begin
  if caller is null then
    raise sqlstate 'PT401' using message = 'not_authenticated';
  end if;

  select u.username into current_name from public.usernames u where u.user_id = caller;
  if current_name = candidate then
    return current_name;
  elsif current_name is not null then
    raise sqlstate 'PT409' using message = 'username_already_set';
  end if;

  begin
    insert into public.usernames (username, user_id) values (candidate, caller);
  exception
    when unique_violation then
      -- قد يكون الطلب المتزامن من الحساب نفسه
      if exists (select 1 from public.usernames u where u.user_id = caller and u.username = candidate) then
        return candidate;
      end if;
      raise sqlstate 'PT409' using message = 'username_taken';
    when check_violation or not_null_violation then
      raise sqlstate 'PT409' using message = 'username_taken';
  end;
  return candidate;
end;
$$;

revoke all on function public.username_available(text), public.claim_username(text) from public, anon, authenticated;
grant execute on function public.username_available(text) to anon, authenticated;
grant execute on function public.claim_username(text) to authenticated;

-- ---------- التفاصيل الاختيارية ----------

-- لا يقرأها إلا صاحبها، ولا تظهر في أي مكان آخر.
create table public.account_details (
  user_id    uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  birth_date date,
  country    text,
  region     text,
  updated_at timestamptz not null default now(),
  constraint account_details_age check (
    birth_date between date '1900-01-01' and (current_date - interval '13 years')::date
  ),
  constraint account_details_country check (country ~ '^[A-Z]{2}$'),
  constraint account_details_region check (
    region ~ '\S' and char_length(region) <= 60
    and region !~ '[\u0001-\u001F\u007F\u202A-\u202E\u2066-\u2069]'
  )
);

-- دالة عامة من هجرة 20261225: تحدّث updated_at فقط.
create trigger touch_account_details before update on public.account_details
  for each row execute function private.touch_profile();

alter table public.account_details enable row level security;
revoke all on public.account_details from public, anon, authenticated;
grant select, insert, update on public.account_details to authenticated;

create policy "users read own details" on public.account_details
  for select to authenticated using (user_id = (select auth.uid()));
create policy "users add own details" on public.account_details
  for insert to authenticated with check (user_id = (select auth.uid()));
create policy "users update own details" on public.account_details
  for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

commit;
