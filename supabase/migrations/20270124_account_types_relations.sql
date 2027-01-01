-- نوع الحساب الثابت، وعدّادات المتابعين والأصدقاء، وحالة رفض الصداقة، ومقترحات المجتمع.
-- مسودة للمراجعة: لا تُطبَّق على الإنتاج قبل موافقة المالك (AI_ENGINEER.md).
-- معاملة واحدة آمنة التكرار، بعد 20270116. تطوّر جدولي 20270103 القائمين ولا تنشئهما من جديد، وكل بياناتهما باقية.
-- لا تلمس mixcuts أو video_events أو ترتيب الخلاصة أو الرسائل.
--
-- ما هو قائم من قبل ويبقى: المفتاح المركب لـ follows، وfollows_following_idx (following_id, created_at desc)،
-- وfriendships_pair_key الفريد في الاتجاهين، وfriendships_requester_idx (requester_id, status, created_at desc)، والحدود اليومية.
-- قراءة follows تبقى لطرفي العلاقة كما تقول سياسة الخصوصية المنشورة، والأعداد تُقرأ من profiles.
-- الحظر مصدره user_blocks وحده (block_user لأي طرف)، ويحذف العلاقة. القيمة blocked محجوزة ولا يكتبها المتصفح.
--
-- بعد تطبيقها لا يُعاد تشغيل 20270103 أو 20270115 أو 20270116: تعيد النسخ القديمة من الدوال أدناه.
--
-- التراجع (يحذف أنواع الحسابات والعدّادات، ويبقي المتابعات والصداقات):
--   drop function public.get_community_suggestions(int, timestamptz, uuid), public.open_profile(uuid, uuid, uuid), public.public_profiles(uuid[]);
--   drop trigger count_new_follows on public.follows; drop trigger count_ended_follows on public.follows;
--   drop trigger count_new_friends on public.friendships; drop trigger count_changed_friends on public.friendships; drop trigger count_ended_friends on public.friendships;
--   drop trigger check_relation_type on public.follows; drop trigger check_relation_type on public.friendships;
--   drop trigger lock_account_type on public.profiles;
--   drop function private.count_relations(), private.check_relation_type(), private.lock_account_type();
--   drop policy "addressee answers request" on public.friendships;
--   delete from public.friendships where status = 'declined';
--   ثم أعد تشغيل 20270103 و20270115 و20270116 بهذا الترتيب، ثم:
--   alter table public.profiles drop column account_type, drop column followers_count, drop column friends_count;

begin;

do $$
begin
  if to_regprocedure('public.set_friendship(uuid, text)') is null or to_regprocedure('public.set_follow(uuid, boolean)') is null then
    raise exception 'set_follow or set_friendship is missing' using hint = 'Apply 20270115 and 20270116 first.';
  end if;
end;
$$;

-- ---------- profiles ----------

-- null: لم يختر بعد
alter table public.profiles
  add column if not exists account_type text
    constraint profiles_account_type_valid check (account_type in ('personal', 'merchant', 'creator', 'brand')),
  add column if not exists followers_count int not null default 0,
  add column if not exists friends_count int not null default 0;

-- العدّادات بلا صلاحية كتابة للمتصفح. النوع يُكتب مرة واحدة
grant update (account_type) on public.profiles to authenticated;

-- updated_at نسخة الملف التي تقارن بها المزامنة. متابِع جديد لا يجوز أن يبدو تعديلاً من جهاز آخر
drop trigger if exists touch_profile on public.profiles;
create trigger touch_profile before update of display_name, bio, avatar_url, cover_url, onboarding_completed on public.profiles
  for each row execute function private.touch_profile();

-- بصلاحية المنفّذ لا المالك: current_user هنا هو دور الطلب نفسه
create or replace function private.lock_account_type()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_user not in ('postgres', 'supabase_admin', 'service_role') then
    raise exception 'account_type_locked' using errcode = 'PT403';
  end if;
  return new;
end;
$$;

drop trigger if exists lock_account_type on public.profiles;
create trigger lock_account_type before update on public.profiles
  for each row when (old.account_type is not null and new.account_type is distinct from old.account_type)
  execute function private.lock_account_type();

-- صفحة المقترحات: الأحدث انضماماً، دون فرز
create index if not exists profiles_suggestions_idx on public.profiles (created_at desc, id desc) where onboarding_completed;

-- ---------- friendships ----------

alter table public.friendships add column if not exists id uuid not null default gen_random_uuid();

do $$
begin
  if not exists (
    select 1 from pg_constraint c join pg_attribute a on a.attrelid = c.conrelid and c.conkey = array[a.attnum]
    where c.conrelid = 'public.friendships'::regclass and c.contype = 'p' and a.attname = 'id'
  ) then
    -- تفرّد الشخصين يبقى في friendships_pair_key
    alter table public.friendships drop constraint friendships_pkey;
    alter table public.friendships add constraint friendships_pkey primary key (id);
  end if;
end;
$$;

alter table public.friendships drop constraint if exists friendships_status_check;
alter table public.friendships add constraint friendships_status_check check (status in ('pending', 'accepted', 'declined', 'blocked'));

create index if not exists idx_friendships_addressee_pending on public.friendships (addressee_id) where status = 'pending';

-- القبول والرفض للمستقبل وحده، والطلب معلّق
drop policy if exists "addressee accepts request" on public.friendships;
drop policy if exists "addressee answers request" on public.friendships;
create policy "addressee answers request" on public.friendships
  for update to authenticated
  using (addressee_id = (select auth.uid()) and status = 'pending')
  with check (addressee_id = (select auth.uid()) and status in ('accepted', 'declined'));

-- المعلّق يلغيه مرسله، والصداقة ينهيها أي طرف، والمرفوض يمحوه من رفضه (ليبدأ هو طلباً)
drop policy if exists "parties end friendship" on public.friendships;
create policy "parties end friendship" on public.friendships
  for delete to authenticated using (
    (status = 'pending' and requester_id = (select auth.uid()))
    or (status = 'accepted' and (select auth.uid()) in (requester_id, addressee_id))
    or (status = 'declined' and addressee_id = (select auth.uid()))
  );

-- ---------- نوع العلاقة يتبع نوع الحساب ----------

-- الشخصي يُصادَق، والتاجر والمنشئ والعلامة يُتابَعون. من لم يختر نوعه يقبل الاثنين كما كان. العلاقات السابقة لا تُمس
create or replace function private.check_relation_type()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_type text;
begin
  select f.account_type into v_type from public.profiles f
  where f.id = case when tg_table_name = 'follows' then (to_jsonb(new) ->> 'following_id')::uuid else (to_jsonb(new) ->> 'addressee_id')::uuid end;
  if v_type is not null and (v_type = 'personal') = (tg_table_name = 'follows') then
    raise exception 'not_allowed' using errcode = 'PT403';
  end if;
  return new;
end;
$$;

drop trigger if exists check_relation_type on public.follows;
create trigger check_relation_type before insert on public.follows
  for each row execute function private.check_relation_type();
drop trigger if exists check_relation_type on public.friendships;
create trigger check_relation_type before insert on public.friendships
  for each row execute function private.check_relation_type();

-- ---------- العدّادات ----------

-- مرة لكل أمر لا لكل صف: حذف حساب يتابعه مليون يحدّث صفاً واحداً. الصفوف تُقفل بترتيب ثابت فلا تتشابك معاملتان
create or replace function private.count_relations()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_up   uuid[] := '{}';
  v_down uuid[] := '{}';
begin
  if tg_table_name = 'follows' then
    if tg_op = 'INSERT' then
      v_up := array(select n.following_id from new_rows n);
    else
      v_down := array(select o.following_id from old_rows o);
    end if;
  else
    if tg_op <> 'DELETE' then
      v_up := array(select unnest(array[n.requester_id, n.addressee_id]) from new_rows n where n.status = 'accepted');
    end if;
    if tg_op <> 'INSERT' then
      v_down := array(select unnest(array[o.requester_id, o.addressee_id]) from old_rows o where o.status = 'accepted');
    end if;
  end if;
  if v_up = v_down then
    return null;
  end if;

  perform 1 from public.profiles f where f.id = any (v_up || v_down) order by f.id for no key update;
  if tg_table_name = 'follows' then
    update public.profiles f set followers_count = greatest(0, f.followers_count + d.n)
    from (select x.id, sum(x.n)::int as n from (select unnest(v_up) as id, 1 as n union all select unnest(v_down), -1) x group by x.id) d
    where f.id = d.id and d.n <> 0;
  else
    update public.profiles f set friends_count = greatest(0, f.friends_count + d.n)
    from (select x.id, sum(x.n)::int as n from (select unnest(v_up) as id, 1 as n union all select unnest(v_down), -1) x group by x.id) d
    where f.id = d.id and d.n <> 0;
  end if;
  return null;
end;
$$;

drop trigger if exists count_new_follows on public.follows;
create trigger count_new_follows after insert on public.follows
  referencing new table as new_rows for each statement execute function private.count_relations();
drop trigger if exists count_ended_follows on public.follows;
create trigger count_ended_follows after delete on public.follows
  referencing old table as old_rows for each statement execute function private.count_relations();
drop trigger if exists count_new_friends on public.friendships;
create trigger count_new_friends after insert on public.friendships
  referencing new table as new_rows for each statement execute function private.count_relations();
drop trigger if exists count_changed_friends on public.friendships;
create trigger count_changed_friends after update on public.friendships
  referencing old table as old_rows new table as new_rows for each statement execute function private.count_relations();
drop trigger if exists count_ended_friends on public.friendships;
create trigger count_ended_friends after delete on public.friendships
  referencing old table as old_rows for each statement execute function private.count_relations();

-- العلاقات القائمة. إنشاء المشغّلات أعلاه يقفل الجدولين عن الكتابة حتى نهاية المعاملة، فلا يضيع عدّ
with actual as (
  select f.id,
    (select count(*)::int from public.follows w where w.following_id = f.id) as followers,
    (select count(*)::int from public.friendships r where r.status = 'accepted' and f.id in (r.requester_id, r.addressee_id)) as friends
  from public.profiles f
)
update public.profiles f set followers_count = a.followers, friends_count = a.friends
from actual a
where a.id = f.id and (f.followers_count, f.friends_count) is distinct from (a.followers, a.friends);

-- ---------- الدوال القائمة: العدّاد مكان count(*)، ونوع الحساب في الرد ----------

-- تغيّر شكل الرد يستلزم الحذف ثم الإنشاء
drop function if exists public.open_profile(uuid, uuid, uuid);
create or replace function public.open_profile(p_key uuid default null, p_mixcut_id uuid default null, p_post_id uuid default null)
returns table (profile_key uuid, display_name text, username text, avatar_url text, bio text, followers_count int, is_me boolean, is_following boolean, account_type text)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_viewer uuid := auth.uid();
  v_user   uuid := case when p_key is not null then private.visible_user(p_key) else private.public_author(p_mixcut_id, p_post_id) end;
begin
  if v_user is null then
    return;
  end if;
  return query
    select private.profile_key(v_user), f.display_name, u.username, f.avatar_url, f.bio,
      f.followers_count,
      coalesce(v_user = v_viewer, false),
      exists (select 1 from public.follows w where w.follower_id = v_viewer and w.following_id = v_user),
      f.account_type
    from public.profiles f left join public.usernames u on u.user_id = f.id
    where f.id = v_user;
end;
$$;

create or replace function public.set_follow(p_key uuid, p_follow boolean)
returns table (is_following boolean, followers_count int)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_viewer uuid := auth.uid();
  v_user   uuid := private.visible_user(p_key);
begin
  if v_viewer is null then
    raise exception 'not_authenticated' using errcode = 'PT401';
  end if;
  if p_follow is null then
    raise exception 'invalid_value' using errcode = 'PT400';
  end if;
  if v_user is null then
    raise exception 'profile_not_found' using errcode = 'PT404';
  end if;
  if v_user = v_viewer then
    raise exception 'own_profile' using errcode = 'PT403';
  end if;
  if not p_follow then
    delete from public.follows w where w.follower_id = v_viewer and w.following_id = v_user;
  elsif not exists (select 1 from public.follows w where w.follower_id = v_viewer and w.following_id = v_user) then
    insert into public.follows (follower_id, following_id) values (v_viewer, v_user) on conflict do nothing;
  end if;
  return query select p_follow, (select f.followers_count from public.profiles f where f.id = v_user);
end;
$$;

create or replace function public.profile_social(p_key uuid)
returns table (cover_url text, friends_count int, friendship text)
language sql
stable
security definer
set search_path = ''
as $$
  select f.cover_url,
    f.friends_count,
    private.friendship_with(f.id)
  from public.profiles f where f.id = private.visible_user(p_key);
$$;

create or replace function public.set_friendship(p_key uuid, p_action text)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_viewer uuid := auth.uid();
  v_user   uuid := private.visible_user(p_key);
begin
  if v_viewer is null then
    raise exception 'not_authenticated' using errcode = 'PT401';
  end if;
  if v_user is null then
    raise exception 'profile_not_found' using errcode = 'PT404';
  end if;
  if v_user = v_viewer then
    raise exception 'own_profile' using errcode = 'PT403';
  end if;

  if p_action = 'request' then
    -- طلب سابق في أي اتجاه يبقى كما هو: القبول خطوة صريحة
    if private.friendship_with(v_user) = 'none' then
      -- من رفض طلباً يستطيع أن يبدأ هو طلباً جديداً. ومن رُفض طلبه لا يكرره
      delete from public.friendships f where f.requester_id = v_user and f.addressee_id = v_viewer and f.status = 'declined';
      if exists (select 1 from public.friendships f where f.requester_id = v_viewer and f.addressee_id = v_user and f.status = 'declined') then
        raise exception 'not_allowed' using errcode = 'PT403';
      end if;
      insert into public.friendships (requester_id, addressee_id) values (v_viewer, v_user) on conflict do nothing;
    end if;
  elsif p_action = 'accept' then
    update public.friendships f set status = 'accepted'
    where f.requester_id = v_user and f.addressee_id = v_viewer and f.status = 'pending';
    if not found and private.friendship_with(v_user) <> 'accepted' then
      raise exception 'request_gone' using errcode = 'PT409';
    end if;
  elsif p_action = 'end' then
    -- إنهاء الطلب الوارد رفض، ويُحفظ كي لا يتكرر
    update public.friendships f set status = 'declined'
    where f.requester_id = v_user and f.addressee_id = v_viewer and f.status = 'pending';
    delete from public.friendships f
    where f.status in ('pending', 'accepted')
      and ((f.requester_id = v_viewer and f.addressee_id = v_user) or (f.requester_id = v_user and f.addressee_id = v_viewer));
  else
    raise exception 'invalid_value' using errcode = 'PT400';
  end if;
  return private.friendship_with(v_user);
end;
$$;

drop function if exists public.public_profiles(uuid[]);
create or replace function public.public_profiles(p_ids uuid[])
returns table (id uuid, display_name text, avatar_url text, bio text, account_type text)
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
    select p.id, p.display_name, p.avatar_url, p.bio, p.account_type
    from public.profiles p
    where p.id = any (p_ids)
      and not exists (
        select 1 from public.user_blocks b where b.blocker_id = p.id and b.blocked_id = auth.uid()
      );
end;
$$;

-- ---------- مقترحات المجتمع ----------

-- id مفتاح الملف العام، وهو ما تقبله set_follow وset_friendship ورابط الملف. معرّف الحساب نفسه لا يُكشف.
-- الصفحة التالية: p_cursor = created_at لآخر صف، وp_cursor_id = id له (لمن انضموا في اللحظة نفسها).
-- volatile: مفتاح الملف قد يُنشأ عند أول حاجة إليه
create or replace function public.get_community_suggestions(p_limit int default 20, p_cursor timestamptz default null, p_cursor_id uuid default null)
returns table (id uuid, display_name text, avatar_url text, account_type text, followers_count int, relation text, created_at timestamptz)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_viewer uuid := auth.uid();
  v_after  uuid;
begin
  if v_viewer is null then
    raise exception 'not_authenticated' using errcode = 'PT401';
  end if;
  select k.user_id into v_after from private.profile_keys k where k.key = p_cursor_id;
  v_after := coalesce(v_after, '00000000-0000-0000-0000-000000000000');
  return query
    with page as (
      select f.id as user_id, f.display_name, f.avatar_url, f.account_type, f.followers_count, f.created_at
      from public.profiles f
      where f.onboarding_completed and f.id <> v_viewer
        and (p_cursor is null or (f.created_at, f.id) < (p_cursor, v_after))
        and not exists (select 1 from public.user_blocks b where b.blocker_id = v_viewer and b.blocked_id = f.id)
        and not exists (select 1 from public.user_blocks b where b.blocker_id = f.id and b.blocked_id = v_viewer)
      order by f.created_at desc, f.id desc
      limit least(greatest(coalesce(p_limit, 20), 1), 50)
    )
    select private.profile_key(p.user_id), p.display_name, p.avatar_url, p.account_type, p.followers_count,
      case
        -- من يُتابَع: المتابعة أولاً. وغيره: الصداقة أولاً
        when w.following_id is not null and p.account_type in ('merchant', 'creator', 'brand') then 'following'
        when r.status = 'accepted' then 'friends'
        when r.status = 'pending' and r.requester_id = v_viewer then 'pending_sent'
        when r.status = 'pending' then 'pending_received'
        when w.following_id is not null then 'following'
        else 'none'
      end,
      p.created_at
    from page p
    left join public.follows w on w.follower_id = v_viewer and w.following_id = p.user_id
    left join public.friendships r on least(r.requester_id, r.addressee_id) = least(v_viewer, p.user_id)
      and greatest(r.requester_id, r.addressee_id) = greatest(v_viewer, p.user_id)
    order by p.created_at desc, p.user_id desc;
end;
$$;

revoke all on function private.lock_account_type(), private.check_relation_type(), private.count_relations(),
  public.open_profile(uuid, uuid, uuid), public.public_profiles(uuid[]),
  public.get_community_suggestions(int, timestamptz, uuid) from public, anon, authenticated;
grant execute on function public.open_profile(uuid, uuid, uuid) to anon, authenticated;
grant execute on function public.public_profiles(uuid[]), public.get_community_suggestions(int, timestamptz, uuid) to authenticated;

commit;
