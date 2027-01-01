-- الصداقة والرسالة والمنشورات العامة والغلاف وعدد الأصدقاء في صفحة الملف العام، بمفتاح الملف.
-- مسودة للمراجعة: لا تُطبَّق على الإنتاج قبل موافقة المالك (AI_ENGINEER.md).
-- دوال جديدة فقط، آمنة التكرار، بعد 20261231 و20270115. لا تغيّر جدولاً أو سياسة RLS أو دالة موجودة.
--
-- انتبه: بعد تشغيلها
--   يظهر الغلاف وعدد الأصدقاء لمن يستطيع فتح الملف، والزائر منهم. أسماء الأصدقاء لا تُكشف.
--   يستطيع أي مسجّل أن يبدأ محادثة أو يطلب صداقة من ملف أي حساب يجده بالبحث، بالحدود الموجودة: 10 محادثات جديدة و50 طلباً يومياً.
--
-- من بينهما حظر: visible_user من 20270115 تعيد null، فلا يصل أحدهما إلى شيء هنا.
--
-- التراجع (تعود الأزرار معطّلة إلا من منشور):
--   drop function public.profile_posts(uuid, timestamptz, uuid), public.start_profile_chat(uuid), public.set_friendship(uuid, text),
--     public.profile_social(uuid);
--   drop function private.friendship_with(uuid);

begin;

do $$
begin
  if to_regprocedure('private.visible_user(uuid)') is null or to_regprocedure('public.start_direct_conversation(uuid)') is null
     or to_regprocedure('private.hides_post(uuid, uuid)') is null
     or not exists (select 1 from information_schema.columns
                    where table_schema = 'public' and table_name = 'profiles' and column_name = 'cover_url') then
    raise exception 'private.visible_user, start_direct_conversation, hides_post or profiles.cover_url is missing'
      using hint = 'Apply 20261225, 20261231, 20270109 and 20270115 first.';
  end if;
end;
$$;

-- none أو sent أو received أو accepted، من جهة القارئ
create or replace function private.friendship_with(p_user uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((
    select case when f.status = 'accepted' then 'accepted' when f.requester_id = auth.uid() then 'sent' else 'received' end
    from public.friendships f
    where f.status in ('pending', 'accepted')
      and ((f.requester_id = auth.uid() and f.addressee_id = p_user) or (f.requester_id = p_user and f.addressee_id = auth.uid()))
  ), 'none');
$$;

create or replace function public.profile_social(p_key uuid)
returns table (cover_url text, friends_count int, friendship text)
language sql
stable
security definer
set search_path = ''
as $$
  select f.cover_url,
    (select count(*)::int from public.friendships r where r.status = 'accepted' and f.id in (r.requester_id, r.addressee_id)),
    private.friendship_with(f.id)
  from public.profiles f where f.id = private.visible_user(p_key);
$$;

-- request أو accept أو end (إلغاء طلب أو رفضه أو إنهاء الصداقة). تعيد الحالة بعد التنفيذ. التكرار لا يغيّر شيئاً.
-- الحظر والحد اليومي يفرضهما guard_relation من 20270103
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
      insert into public.friendships (requester_id, addressee_id) values (v_viewer, v_user) on conflict do nothing;
    end if;
  elsif p_action = 'accept' then
    update public.friendships f set status = 'accepted'
    where f.requester_id = v_user and f.addressee_id = v_viewer and f.status = 'pending';
    if not found and private.friendship_with(v_user) <> 'accepted' then
      raise exception 'request_gone' using errcode = 'PT409';
    end if;
  elsif p_action = 'end' then
    delete from public.friendships f
    where f.status in ('pending', 'accepted')
      and ((f.requester_id = v_viewer and f.addressee_id = v_user) or (f.requester_id = v_user and f.addressee_id = v_viewer));
  else
    raise exception 'invalid_value' using errcode = 'PT400';
  end if;
  return private.friendship_with(v_user);
end;
$$;

-- المحادثة الموجودة أو جديدة. الحد اليومي والأقفال في start_direct_conversation نفسها
create or replace function public.start_profile_chat(p_key uuid)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.visible_user(p_key);
begin
  if auth.uid() is null then
    raise exception 'not_authenticated' using errcode = 'PT401';
  end if;
  if v_user is null then
    raise exception 'profile_not_found' using errcode = 'PT404';
  end if;
  if v_user = auth.uid() then
    raise exception 'own_profile' using errcode = 'PT403';
  end if;
  return public.start_direct_conversation(v_user);
end;
$$;

-- منشوراته العامة للمسجّلين، الأحدث أولاً، 20 في كل مرة. شروط سياسات posts نفسها، لأن الدالة لا تمر بها
create or replace function public.profile_posts(p_key uuid, p_before timestamptz default null, p_before_id uuid default null)
returns table (id uuid, author_id uuid, client_id text, kind text, body text, media_url text, has_image boolean,
  repost_clip uuid, repost_post text, visibility text, removed_at timestamptz, created_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select p.id, p.author_id, p.client_id, p.kind, p.body, p.media_url, p.has_image, p.repost_clip, p.repost_post, p.visibility, p.removed_at, p.created_at
  from public.posts p
  where auth.uid() is not null and p.author_id = private.visible_user(p_key)
    and p.visibility = 'public' and p.removed_at is null and not private.hides_post(p.id, p.author_id)
    and (p_before is null or (p.created_at, p.id) < (p_before, p_before_id))
  order by p.created_at desc, p.id desc
  limit 20;
$$;

revoke all on function
  private.friendship_with(uuid), public.profile_social(uuid), public.set_friendship(uuid, text),
  public.start_profile_chat(uuid), public.profile_posts(uuid, timestamptz, uuid)
  from public, anon, authenticated;
grant execute on function public.profile_social(uuid) to anon, authenticated;
grant execute on function public.set_friendship(uuid, text), public.start_profile_chat(uuid), public.profile_posts(uuid, timestamptz, uuid) to authenticated;

commit;
