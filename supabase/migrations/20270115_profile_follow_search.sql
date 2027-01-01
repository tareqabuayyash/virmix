-- صفحة الملف العام برابط ثابت، والمتابعة منها، والبحث عن الحسابات والمحتوى العام.
-- مسودة للمراجعة: لا تُطبَّق على الإنتاج قبل موافقة المالك (AI_ENGINEER.md).
-- معاملة واحدة آمنة التكرار، بعد 20261230 و20270103 و20270114. لا تغيّر جدولاً أو سياسة RLS أو دالة موجودة، ولا profiles أو الرسائل.
--
-- انتبه: بعد تشغيلها يستطيع أي مسجّل إيجاد أي حساب مكتمل بالاسم الظاهر أو اسم المستخدم، ورؤية صورته ونبذته وعدد متابعيه.
-- البريد لا يُبحث به ولا يظهر. الزائر لا يبحث عن حسابات، ولا يفتح إلا ملف من نشر مقطعاً جاهزاً.
--
-- لا تعيد أي دالة هنا معرّف الحساب، عدا search_posts: معرّف صاحب المنشور العام ممنوح للمسجّلين أصلاً في 20270108.
-- الملف يُعرف بمفتاح عشوائي يبقى ثابتاً في الرابط، ولا يصلح لبدء محادثة.
--
-- التراجع (تتوقف روابط الملفات، وتبقى المتابعات):
--   drop function public.search_posts(text), public.search_clips(text), public.search_people(text), public.set_follow(uuid, boolean),
--     public.profile_clips(uuid, timestamptz, uuid), public.open_profile(uuid, uuid, uuid);
--   drop function private.count_search(), private.normalize_search(text), private.visible_user(uuid), private.profile_key(uuid);
--   drop table private.searches, private.profile_keys;

begin;

do $$
begin
  if to_regclass('public.usernames') is null or to_regclass('public.follows') is null
     or to_regprocedure('private.public_author(uuid, uuid)') is null
     or not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'posts' and policyname = 'visitors read no posts') then
    raise exception 'usernames, follows, post protections or private.public_author is missing'
      using hint = 'Apply 20261230, 20270103, 20270108-20270110 and 20270114 first.';
  end if;
end;
$$;

-- ---------- المفتاح العام ----------

create table if not exists private.profile_keys (
  user_id uuid primary key references auth.users (id) on delete cascade,
  key     uuid not null unique default gen_random_uuid()
);
-- سجل البحث للحد من سرد الحسابات آلياً. الوقت وحده، دون نص البحث
create table if not exists private.searches (
  user_id    uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);
create index if not exists searches_idx on private.searches (user_id, created_at);
alter table private.profile_keys enable row level security;
alter table private.searches     enable row level security;
revoke all on private.profile_keys, private.searches from public, anon, authenticated;

-- يُنشأ عند أول حاجة إليه، فلا trigger على profiles
create or replace function private.profile_key(p_user uuid)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_key uuid;
begin
  select k.key into v_key from private.profile_keys k where k.user_id = p_user;
  if v_key is null then
    insert into private.profile_keys (user_id) values (p_user) on conflict (user_id) do nothing;
    select k.key into v_key from private.profile_keys k where k.user_id = p_user;
  end if;
  return v_key;
end;
$$;

-- صاحب المفتاح إن حق للقارئ رؤيته. null: غير موجود أو محجوب، دون تمييز. للزائر: من نشر مقطعاً جاهزاً وحده
create or replace function private.visible_user(p_key uuid)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select k.user_id from private.profile_keys k
  where k.key = p_key
    and case when auth.uid() is null
      then exists (select 1 from public.mixcuts m where m.user_id = k.user_id and m.status = 'ready')
      else not private.is_blocked_between(auth.uid(), k.user_id) end;
$$;

-- ---------- الملف ----------

-- بالمفتاح، أو بمقطع أو منشور لصاحبه كما في 20270114
create or replace function public.open_profile(p_key uuid default null, p_mixcut_id uuid default null, p_post_id uuid default null)
returns table (profile_key uuid, display_name text, username text, avatar_url text, bio text, followers_count int, is_me boolean, is_following boolean)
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
      (select count(*)::int from public.follows w where w.following_id = v_user),
      coalesce(v_user = v_viewer, false),
      exists (select 1 from public.follows w where w.follower_id = v_viewer and w.following_id = v_user)
    from public.profiles f left join public.usernames u on u.user_id = f.id
    where f.id = v_user;
end;
$$;

-- مقاطعه الجاهزة، الأحدث أولاً، 12 في كل مرة
create or replace function public.profile_clips(p_key uuid, p_before timestamptz default null, p_before_id uuid default null)
returns setof public.mixcut_cards
language sql
stable
security definer
set search_path = ''
as $$
  select c.* from public.mixcut_cards c
  join public.mixcuts m on m.id = c.id and m.status = 'ready'
  where m.user_id = private.visible_user(p_key)
    and (p_before is null or (c.created_at, c.id) < (p_before, p_before_id))
  order by c.created_at desc, c.id desc
  limit 12;
$$;

-- الحظر والحد اليومي (200) يفرضهما guard_relation من 20270103. المحجوب وغير الموجود: رد واحد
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
  return query select p_follow, (select count(*)::int from public.follows w where w.following_id = v_user);
end;
$$;

-- ---------- البحث ----------

-- "أحمد" و"احمد"، و"فاطمة" و"فاطمه"، والتشكيل والتطويل: كتابة واحدة
create or replace function private.normalize_search(p_text text)
returns text
language sql
immutable
set search_path = ''
as $$
  select btrim(regexp_replace(
    translate(lower(regexp_replace(coalesce(p_text, ''), '[\u0640\u064B-\u0652\u0670]', '', 'g')), 'أإآٱىةؤئ', 'اااايهوي'),
    '\s+', ' ', 'g'));
$$;

create or replace function private.count_search()
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
begin
  perform pg_advisory_xact_lock(hashtextextended('search:' || v_user::text, 0));
  delete from private.searches s where s.user_id = v_user and s.created_at < now() - interval '24 hours';
  if (select count(*) from private.searches s where s.user_id = v_user and s.created_at > now() - interval '1 minute') >= 40
     or (select count(*) from private.searches s where s.user_id = v_user) >= 1000 then
    raise exception 'rate_limited' using errcode = 'PT429';
  end if;
  insert into private.searches (user_id) values (v_user);
end;
$$;

-- الحسابات المكتملة بالاسم الظاهر أو اسم المستخدم، حتى 20. المقارنة بالنص نفسه: % و_ حرفان عاديان
create or replace function public.search_people(p_query text)
returns table (profile_key uuid, display_name text, username text, avatar_url text)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_query text := private.normalize_search(regexp_replace(left(p_query, 50), '^\s*@', ''));
begin
  if auth.uid() is null then
    raise exception 'not_authenticated' using errcode = 'PT401';
  end if;
  if char_length(v_query) < 2 then
    return;
  end if;
  perform private.count_search();
  return query
    with found as (
      select f.id, f.display_name as shown, u.username as handle, f.avatar_url as photo,
        case when u.username = v_query then 0
             when private.normalize_search(f.display_name) = v_query then 1
             when starts_with(u.username, v_query) or starts_with(private.normalize_search(f.display_name), v_query) then 2
             else 3 end as place
      from public.profiles f left join public.usernames u on u.user_id = f.id
      where f.onboarding_completed
        and (strpos(private.normalize_search(f.display_name), v_query) > 0 or strpos(coalesce(u.username, ''), v_query) > 0)
        and not private.is_blocked_between(auth.uid(), f.id)
      order by place, f.display_name, f.id
      limit 20
    )
    select private.profile_key(w.id), w.shown, w.handle, w.photo from found w order by w.place, w.shown, w.id;
end;
$$;

-- منشورات الآخرين العامة. بصلاحيات القارئ: سياسات posts نفسها تحجب الخاص والمُزال والمحظور والمُبلَّغ عنه
create or replace function public.search_posts(p_query text)
returns table (id uuid, author_id uuid, client_id text, kind text, body text, media_url text, has_image boolean,
  repost_clip uuid, repost_post text, visibility text, removed_at timestamptz, created_at timestamptz)
language sql
stable
security invoker
set search_path = ''
as $$
  select p.id, p.author_id, p.client_id, p.kind, p.body, p.media_url, p.has_image, p.repost_clip, p.repost_post, p.visibility, p.removed_at, p.created_at
  from public.posts p
  where char_length(private.normalize_search(left(p_query, 50))) >= 2
    and p.visibility = 'public' and p.removed_at is null and p.author_id <> (select auth.uid())
    and strpos(private.normalize_search(p.body), private.normalize_search(left(p_query, 50))) > 0
  order by p.created_at desc, p.id desc
  limit 20;
$$;

-- المقاطع الجاهزة بوصفها، للزائر أيضاً
create or replace function public.search_clips(p_query text)
returns setof public.mixcut_cards
language sql
stable
security definer
set search_path = ''
as $$
  select c.* from public.mixcut_cards c
  join public.mixcuts m on m.id = c.id and m.status = 'ready'
  where char_length(private.normalize_search(left(p_query, 50))) >= 2
    and strpos(private.normalize_search(c.caption), private.normalize_search(left(p_query, 50))) > 0
    and (auth.uid() is null or not private.is_blocked_between(auth.uid(), m.user_id))
  order by c.created_at desc, c.id desc
  limit 20;
$$;

-- ---------- صلاحيات الدوال ----------

revoke all on function
  private.profile_key(uuid), private.visible_user(uuid), private.normalize_search(text), private.count_search(),
  public.open_profile(uuid, uuid, uuid), public.profile_clips(uuid, timestamptz, uuid), public.set_follow(uuid, boolean),
  public.search_people(text), public.search_posts(text), public.search_clips(text)
  from public, anon, authenticated;
-- تحويل نص فقط. search_posts تعمل بصلاحيات القارئ وتحتاجه
grant execute on function private.normalize_search(text) to authenticated;
grant execute on function public.open_profile(uuid, uuid, uuid), public.profile_clips(uuid, timestamptz, uuid), public.search_clips(text) to anon, authenticated;
grant execute on function public.set_follow(uuid, boolean), public.search_people(text), public.search_posts(text) to authenticated;

commit;
