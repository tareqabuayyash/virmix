-- المتابعة (فورية، باتجاه واحد) والصداقة (بموافقة الطرفين)، وقراءة الملف العام للآخرين.
-- مسودة للمراجعة: لا تُطبَّق على الإنتاج قبل موافقة المالك (AI_ENGINEER.md).
-- معاملة واحدة آمنة التكرار، بعد 20261225 و20261227 و20261229.
-- لا تغيّر profiles أو سياساته، ولا المصادقة أو الرسائل. تضيف trigger واحداً على user_blocks.
--
-- التراجع (يحذف كل المتابعات والصداقات):
--   drop trigger if exists end_relations_on_block on public.user_blocks;
--   drop table public.follows, public.friendships;
--   drop function public.public_profiles(uuid[]);
--   drop function private.guard_relation(), private.end_relations_on_block(), private.lock_pair(uuid, uuid);

begin;

do $$
begin
  if to_regclass('public.user_blocks') is null
     or not exists (select 1 from information_schema.columns
                    where table_schema = 'public' and table_name = 'profiles' and column_name = 'avatar_url') then
    raise exception 'profiles.avatar_url or user_blocks is missing'
      using hint = 'Apply 20261225, 20261227 and 20261229 first.';
  end if;
end;
$$;

-- ---------- الجداول ----------

create table if not exists public.follows (
  follower_id  uuid not null references auth.users (id) on delete cascade,
  following_id uuid not null references auth.users (id) on delete cascade,
  created_at   timestamptz not null default now(),
  primary key (follower_id, following_id),
  constraint follows_not_self check (follower_id <> following_id)
);

-- المفتاح الأساسي يخدم البحث بـ follower_id. الفهرسان للقوائم مرتبة بالأحدث وللعدّ
create index if not exists follows_follower_idx  on public.follows (follower_id, created_at desc);
create index if not exists follows_following_idx on public.follows (following_id, created_at desc);

create table if not exists public.friendships (
  requester_id uuid not null references auth.users (id) on delete cascade,
  addressee_id uuid not null references auth.users (id) on delete cascade,
  -- blocked محجوزة ولا يكتبها المتصفح: الحظر مصدره user_blocks وحده، كي لا يتضارب مصدران
  status       text not null default 'pending' check (status in ('pending', 'accepted', 'blocked')),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  primary key (requester_id, addressee_id),
  constraint friendships_not_self check (requester_id <> addressee_id)
);

-- علاقة واحدة لكل شخصين في أي اتجاه
create unique index if not exists friendships_pair_key
  on public.friendships (least(requester_id, addressee_id), greatest(requester_id, addressee_id));
create index if not exists friendships_requester_idx on public.friendships (requester_id, status, created_at desc);
create index if not exists friendships_addressee_idx on public.friendships (addressee_id, status, created_at desc);

-- ---------- الصلاحيات وRLS ----------

alter table public.follows     enable row level security;
alter table public.friendships enable row level security;

-- منح على أعمدة محددة: لا يستطيع المتصفح تزوير التاريخ، أو إنشاء صداقة مقبولة، أو نقلها إلى شخص آخر
revoke all on public.follows, public.friendships from public, anon, authenticated;
grant select, delete on public.follows, public.friendships to authenticated;
grant insert (follower_id, following_id) on public.follows to authenticated;
grant insert (requester_id, addressee_id) on public.friendships to authenticated;
grant update (status) on public.friendships to authenticated;

-- كل طرف يرى متابعاته ومن يتابعه. من يتابع مَن بين الآخرين لا يُكشف
drop policy if exists "users read own follows" on public.follows;
create policy "users read own follows" on public.follows
  for select to authenticated using ((select auth.uid()) in (follower_id, following_id));

drop policy if exists "users follow as themselves" on public.follows;
create policy "users follow as themselves" on public.follows
  for insert to authenticated with check (follower_id = (select auth.uid()));

drop policy if exists "users unfollow as themselves" on public.follows;
create policy "users unfollow as themselves" on public.follows
  for delete to authenticated using (follower_id = (select auth.uid()));

drop policy if exists "parties read friendship" on public.friendships;
create policy "parties read friendship" on public.friendships
  for select to authenticated using ((select auth.uid()) in (requester_id, addressee_id));

drop policy if exists "users send friend requests" on public.friendships;
create policy "users send friend requests" on public.friendships
  for insert to authenticated with check (requester_id = (select auth.uid()) and status = 'pending');

drop policy if exists "addressee accepts request" on public.friendships;
create policy "addressee accepts request" on public.friendships
  for update to authenticated
  using (addressee_id = (select auth.uid()) and status = 'pending')
  with check (addressee_id = (select auth.uid()) and status = 'accepted');

drop policy if exists "parties end friendship" on public.friendships;
create policy "parties end friendship" on public.friendships
  for delete to authenticated using ((select auth.uid()) in (requester_id, addressee_id));

-- ---------- الحظر والحد اليومي ----------

-- قفل الشخصين: حظر وطلب في اللحظة نفسها لا يتركان علاقة بعد الحظر
create or replace function private.lock_pair(p_a uuid, p_b uuid)
returns void
language sql
volatile
set search_path = ''
as $$
  select pg_advisory_xact_lock(hashtextextended('relation:' || least(p_a, p_b)::text || greatest(p_a, p_b)::text, 0));
$$;

create or replace function private.guard_relation()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor  uuid;
  v_target uuid;
  v_recent bigint;
  v_limit  int;
begin
  if tg_table_name = 'follows' then
    v_actor := new.follower_id;
    v_target := new.following_id;
    v_limit := 200;
  else
    v_actor := new.requester_id;
    v_target := new.addressee_id;
    v_limit := 50;
  end if;

  perform pg_advisory_xact_lock(hashtextextended(tg_table_name || ':' || v_actor::text, 0));
  perform private.lock_pair(v_actor, v_target);

  if private.is_blocked_between(v_actor, v_target) then
    raise exception 'not_allowed' using errcode = 'PT403';
  end if;

  if tg_table_name = 'follows' then
    select count(*) into v_recent from public.follows f
    where f.follower_id = v_actor and f.created_at > now() - interval '24 hours';
  else
    select count(*) into v_recent from public.friendships f
    where f.requester_id = v_actor and f.created_at > now() - interval '24 hours';
  end if;
  if v_recent >= v_limit then
    raise exception 'rate_limited' using errcode = 'PT429';
  end if;
  return new;
end;
$$;

drop trigger if exists guard_follow on public.follows;
create trigger guard_follow before insert on public.follows
  for each row execute function private.guard_relation();

drop trigger if exists guard_friendship on public.friendships;
create trigger guard_friendship before insert on public.friendships
  for each row execute function private.guard_relation();

drop trigger if exists touch_friendship on public.friendships;
create trigger touch_friendship before update on public.friendships
  for each row execute function private.touch_profile();

-- الحظر ينهي المتابعة والصداقة في الاتجاهين. إلغاؤه لا يعيدهما
create or replace function private.end_relations_on_block()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.lock_pair(new.blocker_id, new.blocked_id);
  delete from public.follows f
  where (f.follower_id, f.following_id) in ((new.blocker_id, new.blocked_id), (new.blocked_id, new.blocker_id));
  delete from public.friendships f
  where (f.requester_id, f.addressee_id) in ((new.blocker_id, new.blocked_id), (new.blocked_id, new.blocker_id));
  return new;
end;
$$;

drop trigger if exists end_relations_on_block on public.user_blocks;
create trigger end_relations_on_block after insert on public.user_blocks
  for each row execute function private.end_relations_on_block();

-- ---------- الملف العام ----------

-- دالة لا سياسة على profiles: السياسة تفتح الصف كله، ومنه حالة الإكمال والتواريخ وأي عمود يضاف لاحقاً.
-- تُطلب بمعرّفات معروفة وبحد 100، فلا تصلح لسرد كل المستخدمين. من حظرك لا يظهر لك ملفه.
create or replace function public.public_profiles(p_ids uuid[])
returns table (id uuid, display_name text, avatar_url text, bio text)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'not_authenticated' using errcode = 'PT401';
  end if;
  if cardinality(p_ids) > 100 then
    raise exception 'too_many_ids' using errcode = 'PT400';
  end if;
  return query
    select p.id, p.display_name, p.avatar_url, p.bio
    from public.profiles p
    where p.id = any (p_ids)
      and not exists (
        select 1 from public.user_blocks b where b.blocker_id = p.id and b.blocked_id = auth.uid()
      );
end;
$$;

revoke all on function private.lock_pair(uuid, uuid), private.guard_relation(), private.end_relations_on_block(),
  public.public_profiles(uuid[]) from public, anon, authenticated;
grant execute on function public.public_profiles(uuid[]) to authenticated;

commit;
