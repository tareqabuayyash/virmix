-- تعليقات مقاطع MixCut على الخادم: نص، وإشارة @username، وصورة واحدة اختيارية، وحذف لصاحب التعليق.
-- مسودة للمراجعة: لا تُطبَّق على الإنتاج قبل موافقة المالك (AI_ENGINEER.md).
-- معاملة واحدة آمنة التكرار، بعد 20270118. إضافة فقط: لا تغيّر جدولاً أو قيداً أو سياسة أو دالة موجودة،
-- ولا get_mixcut_feed_v1 أو أوزانها أو video_events. قبل تطبيقها تبقى تعليقات المقاطع على الجهاز كما كانت.
--
-- كل وصول عبر الدوال: الجداول مغلقة بلا أي إذن أو سياسة. الحذف يشترط author_id = auth.uid().
-- العدد يُحسب من التعليقات الظاهرة للقارئ نفسه، فلا عدّاد منفصل يختل بعد حذف أو حظر.
-- الإشارة تُحفظ بمعرّف الحساب لا بالاسم، وتُحذف مع التعليق، ومعها إشعارها. داخل المنصة فقط: لا بريد ولا Push.
-- لا يُرسل معرّف صاحب التعليق إلى المتصفح، بل مفتاح ملفه العام.
--
-- الحدود لكل حساب: 5 تعليقات في الدقيقة و100 في اليوم (مشتركة مع تعليقات المنشورات)، و5 إشارات في التعليق و50 في اليوم،
-- و10 صور في اليوم. الصورة JPEG حتى 512 كيلوبايت، في مجلد خاص بلا رابط عام.
--
-- الملفات: المتصفح يحذف الصورة بعد حذف تعليقها، وما فاته (انقطاع، أو حذف المقطع) يعيده stale_comment_images عند الدخول التالي.
-- لا يُحذف ملف Storage من SQL. لمراجعة ما بقي يتيماً من لوحة Supabase:
--   select o.name from storage.objects o where o.bucket_id = 'comment-images' and not exists (select 1 from public.mixcut_comments c
--     where c.has_image and o.name = private.comment_image_path(c.author_id, c.mixcut_id, c.client_id));
-- إزالة تعليق مخالف (يبقى لصاحبه حذفه):   update public.mixcut_comments set removed_at = now() where id = '<المعرّف>';
--
-- التراجع (يحذف التعليقات، وتُحذف ملفات المجلد يدوياً من Storage):
--   drop policy "readers see comment images" on storage.objects; drop policy "authors add reserved comment images" on storage.objects;
--   drop policy "authors delete own comment images" on storage.objects;
--   drop function public.my_notifications_v2(), public.mention_suggestions(uuid, text), public.stale_comment_images(), public.block_clip_comment_author(uuid),
--     public.report_clip_comment(uuid, text), public.delete_clip_comment(uuid), public.add_clip_comment(uuid, uuid, text, boolean), public.prepare_comment_image(uuid, uuid),
--     public.clip_comments_page(uuid, timestamptz, uuid), public.clip_comment_counts(uuid[]);
--   drop function private.can_read_comment_image(text), private.can_add_comment_image(text), private.comment_image_path(uuid, uuid, uuid), private.comment_mentions_of(uuid),
--     private.can_see_clip_comment(uuid, uuid, uuid, timestamptz), private.can_see_clip(uuid);
--   drop table public.comment_mentions, public.mixcut_comments, private.comment_uploads;

begin;

do $$
begin
  if to_regprocedure('private.count_action(text, int, int)') is null or to_regprocedure('private.has_reported_mixcut(uuid)') is null
     or to_regprocedure('private.profile_key(uuid)') is null or to_regprocedure('public.my_notifications()') is null
     or to_regclass('public.follows') is null or to_regclass('public.usernames') is null then
    raise exception 'interaction, profile or notification migrations are missing' using hint = 'Apply 20270112, 20270115 and 20270118 first.';
  end if;
end;
$$;

-- ---------- الجداول ----------

create table if not exists public.mixcut_comments (
  id         uuid primary key default gen_random_uuid(),
  mixcut_id  uuid not null references public.mixcuts (id) on delete cascade,
  author_id  uuid not null references auth.users (id) on delete cascade,
  -- يولّده المتصفح: إعادة الإرسال بعد انقطاع لا تنشئ نسخة ثانية
  client_id  uuid not null,
  body       text not null check (char_length(body) <= 300 and body = btrim(body)),
  has_image  boolean not null default false,
  removed_at timestamptz,
  created_at timestamptz not null default now(),
  constraint mixcut_comments_client_key unique (author_id, client_id),
  constraint mixcut_comments_not_empty check (body <> '' or has_image)
);
create index if not exists mixcut_comments_clip_idx on public.mixcut_comments (mixcut_id, created_at desc, id desc);

-- المفتاح الأساسي يمنع تكرار الشخص نفسه في التعليق الواحد
create table if not exists public.comment_mentions (
  comment_id uuid not null references public.mixcut_comments (id) on delete cascade,
  user_id    uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (comment_id, user_id)
);
create index if not exists comment_mentions_user_idx on public.comment_mentions (user_id, created_at desc);

-- حجز قبل الرفع: لا يُرفع ملف دونه، وحذف الملف لا يعيد الحد
create table if not exists private.comment_uploads (
  user_id    uuid not null references auth.users (id) on delete cascade,
  client_id  uuid not null,
  mixcut_id  uuid not null references public.mixcuts (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, client_id)
);

alter table public.mixcut_comments  enable row level security;
alter table public.comment_mentions enable row level security;
alter table private.comment_uploads enable row level security;
revoke all on public.mixcut_comments, public.comment_mentions, private.comment_uploads from public, anon, authenticated;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('comment-images', 'comment-images', false, 524288, array['image/jpeg'])
on conflict (id) do nothing;

-- ---------- من يرى ----------

-- للمسجّلين: مقطع جاهز، بلا حظر بينه وبين صاحبه في أي اتجاه، ولم يبلغ عنه
create or replace function private.can_see_clip(p_mixcut_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select auth.uid() is not null and exists (
    select 1 from public.mixcuts m
    where m.id = p_mixcut_id and m.status = 'ready' and not private.is_blocked_between(auth.uid(), m.user_id) and not private.has_reported_mixcut(m.id)
  );
$$;

-- لا يظهر تعليق من بينه وبين القارئ حظر، أو بينه وبين صاحب المقطع، أو أبلغ عنه القارئ، أو أُزيل
create or replace function private.can_see_clip_comment(p_comment_id uuid, p_mixcut_id uuid, p_author_id uuid, p_removed_at timestamptz)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_removed_at is null
    and not private.is_blocked_between(auth.uid(), p_author_id)
    and not exists (select 1 from public.mixcuts m where m.id = p_mixcut_id and private.is_blocked_between(m.user_id, p_author_id))
    and not exists (select 1 from public.reports r where r.reporter_id = auth.uid() and r.target_type = 'comment' and r.target_id = p_comment_id);
$$;

create or replace function private.comment_image_path(p_author uuid, p_mixcut_id uuid, p_client_id uuid)
returns text
language sql
immutable
set search_path = ''
as $$
  select p_author::text || '/' || p_mixcut_id::text || '/' || p_client_id::text || '.jpg';
$$;

-- حجز سارٍ، ولم يُرسل تعليقه بعد: الصورة لا تُستبدل بعد إرسالها
create or replace function private.can_add_comment_image(p_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from private.comment_uploads u
    where u.user_id = auth.uid() and p_name = private.comment_image_path(u.user_id, u.mixcut_id, u.client_id)
      and u.created_at > now() - interval '24 hours' and private.can_see_clip(u.mixcut_id)
      and not exists (select 1 from public.mixcut_comments c where c.author_id = u.user_id and c.client_id = u.client_id)
  );
$$;

-- صاحب الملف، أو من يرى التعليق نفسه الآن
create or replace function private.can_read_comment_image(p_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select split_part(p_name, '/', 1) = auth.uid()::text or exists (
    select 1 from public.mixcut_comments c
    -- التحويل داخل case: اسم غير صالح يُرفض ولا يرمي خطأ. والمفتاحان فهرس موجود
    where c.author_id = case when p_name ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/' then split_part(p_name, '/', 1)::uuid end
      and c.client_id = case when p_name ~ '/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\.jpg$' then split_part(split_part(p_name, '/', 3), '.', 1)::uuid end
      and c.has_image and p_name = private.comment_image_path(c.author_id, c.mixcut_id, c.client_id)
      and private.can_see_clip(c.mixcut_id) and private.can_see_clip_comment(c.id, c.mixcut_id, c.author_id, c.removed_at)
  );
$$;

drop policy if exists "readers see comment images" on storage.objects;
create policy "readers see comment images" on storage.objects
  for select to authenticated using (bucket_id = 'comment-images' and private.can_read_comment_image(name));
drop policy if exists "authors add reserved comment images" on storage.objects;
create policy "authors add reserved comment images" on storage.objects
  for insert to authenticated with check (bucket_id = 'comment-images' and private.can_add_comment_image(name));
drop policy if exists "authors delete own comment images" on storage.objects;
create policy "authors delete own comment images" on storage.objects
  for delete to authenticated using (bucket_id = 'comment-images' and split_part(name, '/', 1) = (select auth.uid())::text);

-- ---------- القراءة ----------

-- حتى 50 مقطعاً. ما لا يحق للقارئ يغيب من الرد
create or replace function public.clip_comment_counts(p_ids uuid[])
returns table (mixcut_id uuid, comments_count int)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'not_authenticated' using errcode = 'PT401';
  end if;
  if cardinality(p_ids) > 50 then
    raise exception 'too_many_ids' using errcode = 'PT400';
  end if;
  return query
    select m.id, (select count(*)::int from public.mixcut_comments c
                  where c.mixcut_id = m.id and private.can_see_clip_comment(c.id, c.mixcut_id, c.author_id, c.removed_at))
    from public.mixcuts m where m.id = any (p_ids) and private.can_see_clip(m.id);
end;
$$;

-- [{ username, key }] لمن أُشير إليهم، عدا من بينه وبين القارئ حظر: يبقى اسمه نصاً بلا رابط
create or replace function private.comment_mentions_of(p_comment_id uuid)
returns jsonb
language sql
volatile
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object('username', u.username, 'key', private.profile_key(t.user_id)) order by u.username), '[]'::jsonb)
  from public.comment_mentions t join public.usernames u on u.user_id = t.user_id
  where t.comment_id = p_comment_id and not private.is_blocked_between(auth.uid(), t.user_id);
$$;

-- الأحدث أولاً، عشرة في كل مرة. volatile: مفتاح الملف قد يُنشأ عند أول حاجة إليه
create or replace function public.clip_comments_page(p_mixcut_id uuid, p_before timestamptz default null, p_before_id uuid default null)
returns table (id uuid, author_key uuid, author_name text, is_mine boolean, body text, image_path text, mentions jsonb, created_at timestamptz)
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'not_authenticated' using errcode = 'PT401';
  end if;
  if not private.can_see_clip(p_mixcut_id) then
    raise exception 'mixcut_not_found' using errcode = 'PT404';
  end if;
  return query
    select p.id, private.profile_key(p.author_id), f.display_name, p.author_id = auth.uid(), p.body,
           case when p.has_image then private.comment_image_path(p.author_id, p.mixcut_id, p.client_id) end, private.comment_mentions_of(p.id), p.created_at
    from (
      select * from public.mixcut_comments c
      where c.mixcut_id = p_mixcut_id and (p_before is null or (c.created_at, c.id) < (p_before, p_before_id))
        and private.can_see_clip_comment(c.id, c.mixcut_id, c.author_id, c.removed_at)
      order by c.created_at desc, c.id desc limit 10
    ) p left join public.profiles f on f.id = p.author_id
    order by p.created_at desc, p.id desc;
end;
$$;

-- ---------- الكتابة ----------

-- يعيد المسار الذي يُرفع إليه الملف. المفتاح نفسه لا يستهلك الحد مرتين
create or replace function public.prepare_comment_image(p_mixcut_id uuid, p_client_id uuid)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_user     uuid := auth.uid();
  v_reserved uuid;
begin
  if v_user is null then
    raise exception 'not_authenticated' using errcode = 'PT401';
  end if;
  if p_client_id is null then
    raise exception 'invalid_comment' using errcode = 'PT400';
  end if;
  if not private.can_see_clip(p_mixcut_id) then
    raise exception 'mixcut_not_found' using errcode = 'PT404';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('comment_image:' || v_user::text, 0));
  delete from private.comment_uploads u where u.user_id = v_user and u.created_at < now() - interval '48 hours';
  select u.mixcut_id into v_reserved from private.comment_uploads u where u.user_id = v_user and u.client_id = p_client_id;
  if v_reserved is not null and v_reserved <> p_mixcut_id then
    raise exception 'invalid_comment' using errcode = 'PT409';
  end if;
  if v_reserved is null then
    if (select count(*) from private.comment_uploads u where u.user_id = v_user and u.created_at > now() - interval '24 hours') >= 10 then
      raise exception 'image_limit' using errcode = 'PT403';
    end if;
    insert into private.comment_uploads (user_id, client_id, mixcut_id) values (v_user, p_client_id, p_mixcut_id);
  end if;
  return private.comment_image_path(v_user, p_mixcut_id, p_client_id);
end;
$$;

-- الإشارة إلى اسم غير موجود، أو إلى نفسك، أو إلى من بينك أو بين صاحب المقطع وبينه حظر: تبقى نصاً دون سجل أو إشعار، ولا يُقال السبب
create or replace function public.add_clip_comment(p_mixcut_id uuid, p_client_id uuid, p_body text, p_with_image boolean default false)
returns table (id uuid, mentions jsonb, image_path text, created_at timestamptz)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_user  uuid := auth.uid();
  v_image boolean := coalesce(p_with_image, false);
  v_owner uuid;
  v_id    uuid;
  v_names text[];
  -- لا محارف تقلب اتجاه السطر أو تخفي النص، كما في تعليقات المنشورات
  v_body  text := btrim(regexp_replace(coalesce(p_body, ''), '[\u0001-\u0009\u000B-\u001F\u007F\u202A-\u202E\u2066-\u2069]+', ' ', 'g'), E' \n');
begin
  if v_user is null then
    raise exception 'not_authenticated' using errcode = 'PT401';
  end if;
  if p_client_id is null or char_length(v_body) > 300 or (v_body = '' and not v_image) then
    raise exception 'invalid_comment' using errcode = 'PT400';
  end if;
  if not private.can_see_clip(p_mixcut_id) then
    raise exception 'mixcut_not_found' using errcode = 'PT404';
  end if;

  select c.id into v_id from public.mixcut_comments c where c.author_id = v_user and c.client_id = p_client_id;
  -- محاولة سابقة وصلت وانقطع ردها: لا تكرار، ولا تستهلك الحد
  if v_id is null then
    -- كل اسم مرة واحدة. ما قبله حرف أو نقطة بريد إلكتروني لا إشارة
    select coalesce(array_agg(distinct lower(t.m[1])), '{}') into v_names
    from regexp_matches(v_body, '(?:^|[^a-zA-Z0-9_@.])@([a-zA-Z][a-zA-Z0-9_]{2,19})(?![a-zA-Z0-9_])', 'g') as t(m);
    if cardinality(v_names) > 5 then
      raise exception 'too_many_mentions' using errcode = 'PT400';
    end if;
    if v_image and not exists (select 1 from storage.objects o
                               where o.bucket_id = 'comment-images' and o.name = private.comment_image_path(v_user, p_mixcut_id, p_client_id)) then
      raise exception 'image_missing' using errcode = 'PT409';
    end if;
    -- القفل داخلها يجعل طلبات الحساب الواحد بالتتابع
    perform private.count_action('comment', 5, 100);
    if cardinality(v_names) > 0 and (select count(*) from public.comment_mentions t join public.mixcut_comments c on c.id = t.comment_id
        where c.author_id = v_user and t.created_at > now() - interval '24 hours') + cardinality(v_names) > 50 then
      raise exception 'rate_limited' using errcode = 'PT429';
    end if;
    insert into public.mixcut_comments as c (mixcut_id, author_id, client_id, body, has_image)
    values (p_mixcut_id, v_user, p_client_id, v_body, v_image)
    on conflict (author_id, client_id) do update set client_id = excluded.client_id
    returning c.id into v_id;
    select m.user_id into v_owner from public.mixcuts m where m.id = p_mixcut_id;
    insert into public.comment_mentions (comment_id, user_id)
    select v_id, u.user_id from public.usernames u
    where u.username = any (v_names) and u.user_id <> v_user
      and not private.is_blocked_between(v_user, u.user_id) and not private.is_blocked_between(v_owner, u.user_id)
    on conflict do nothing;
  end if;
  return query
    select c.id, private.comment_mentions_of(c.id), case when c.has_image then private.comment_image_path(c.author_id, c.mixcut_id, c.client_id) end, c.created_at
    from public.mixcut_comments c where c.id = v_id;
end;
$$;

-- لصاحبه وحده. الإشارات وإشعاراتها تُحذف معه. يعيد مسار الصورة ليحذفها المتصفح، أو null
create or replace function public.delete_clip_comment(p_comment_id uuid)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_comment public.mixcut_comments;
begin
  if auth.uid() is null then
    raise exception 'not_authenticated' using errcode = 'PT401';
  end if;
  delete from public.mixcut_comments c where c.id = p_comment_id and c.author_id = auth.uid() returning c.* into v_comment;
  -- تعليق غيره وتعليق غير موجود سواء
  if v_comment.id is null then
    raise exception 'comment_not_found' using errcode = 'PT404';
  end if;
  return case when v_comment.has_image then private.comment_image_path(v_comment.author_id, v_comment.mixcut_id, v_comment.client_id) end;
end;
$$;

-- ملفات صاحب الحساب التي لا تعليق لها، بعد ساعة من رفعها: قبلها قد يكون التعليق قيد الإرسال
create or replace function public.stale_comment_images()
returns setof text
language sql
stable
security definer
set search_path = ''
as $$
  select o.name from storage.objects o
  where o.bucket_id = 'comment-images' and auth.uid() is not null and starts_with(o.name, auth.uid()::text || '/') and o.created_at < now() - interval '1 hour'
    and not exists (select 1 from public.mixcut_comments c
                    where c.author_id = auth.uid() and c.has_image and o.name = private.comment_image_path(c.author_id, c.mixcut_id, c.client_id))
  limit 100;
$$;

-- ---------- الإبلاغ والحظر ----------

create or replace function public.report_clip_comment(p_comment_id uuid, p_reason text)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_comment public.mixcut_comments;
begin
  if auth.uid() is null then
    raise exception 'not_authenticated' using errcode = 'PT401';
  end if;
  select * into v_comment from public.mixcut_comments c where c.id = p_comment_id;
  if not found or not private.can_see_clip(v_comment.mixcut_id)
     or not private.can_see_clip_comment(v_comment.id, v_comment.mixcut_id, v_comment.author_id, v_comment.removed_at) then
    raise exception 'comment_not_found' using errcode = 'PT404';
  end if;
  perform private.add_report('comment', v_comment.id, v_comment.author_id, p_reason, 'mixcut: ' || v_comment.mixcut_id || E'\n' || v_comment.body
    || case when v_comment.has_image then E'\nimage: ' || private.comment_image_path(v_comment.author_id, v_comment.mixcut_id, v_comment.client_id) else '' end);
end;
$$;

-- كحظر صاحب مقطع في 20261228: المتصفح لا يعرف معرّف الحساب
create or replace function public.block_clip_comment_author(p_comment_id uuid)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_author uuid;
begin
  if auth.uid() is null then
    raise exception 'not_authenticated' using errcode = 'PT401';
  end if;
  select c.author_id into v_author from public.mixcut_comments c where c.id = p_comment_id and private.can_see_clip(c.mixcut_id);
  if not found then
    raise exception 'comment_not_found' using errcode = 'PT404';
  end if;
  perform public.block_user(v_author);
end;
$$;

-- ---------- الإشارة ----------

-- صاحب المقطع ومن علّق عليه، ومن تتابعه، وأصدقاؤك. لا أحد سواهم: القائمة ليست بحثاً في الحسابات
create or replace function public.mention_suggestions(p_mixcut_id uuid, p_prefix text default '')
returns table (username text, display_name text, avatar_url text)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_user   uuid := auth.uid();
  v_prefix text := lower(left(coalesce(p_prefix, ''), 20));
  v_owner  uuid;
begin
  if v_user is null then
    raise exception 'not_authenticated' using errcode = 'PT401';
  end if;
  if not private.can_see_clip(p_mixcut_id) then
    raise exception 'mixcut_not_found' using errcode = 'PT404';
  end if;
  select m.user_id into v_owner from public.mixcuts m where m.id = p_mixcut_id;
  return query
    with known as (
      select v_owner as id, 0 as place
      union all select c.author_id, 0 from public.mixcut_comments c
        where c.mixcut_id = p_mixcut_id and private.can_see_clip_comment(c.id, c.mixcut_id, c.author_id, c.removed_at)
      union all select f.following_id, 0 from public.follows f where f.follower_id = v_user
      union all select case when f.requester_id = v_user then f.addressee_id else f.requester_id end, 1 from public.friendships f
        where f.status = 'accepted' and v_user in (f.requester_id, f.addressee_id)
    ), people as (
      -- من ظهر أكثر من مرة (متابَع ومشارك) أولاً
      select k.id, min(k.place) as place, count(*) as ties from known k group by k.id
    )
    select u.username, p.display_name, p.avatar_url
    from people w join public.usernames u on u.user_id = w.id join public.profiles p on p.id = w.id
    where w.id <> v_user and (starts_with(u.username, v_prefix) or (v_prefix <> '' and strpos(lower(p.display_name), v_prefix) > 0))
      and not private.is_blocked_between(v_user, w.id) and not private.is_blocked_between(v_owner, w.id)
    order by not starts_with(u.username, v_prefix), w.place, w.ties desc, u.username
    limit 6;
end;
$$;

-- my_notifications نفسها، ومعها الإشارات التي ما زال صاحبها يرى تعليقها. target: المقطع.
-- لا نص ولا معرّف حساب. الحظر أو الحذف أو الإزالة يُخفي الإشعار فوراً، لأنه يُقرأ من التعليق نفسه
create or replace function public.my_notifications_v2()
returns table (kind text, ref uuid, target uuid, display_name text, avatar_url text, happened_at timestamptz)
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'not_authenticated' using errcode = 'PT401';
  end if;
  return query select n.kind, n.ref, null::uuid, n.display_name, n.avatar_url, n.happened_at from public.my_notifications() n;
  return query
    select 'mention'::text, c.id, c.mixcut_id, p.display_name, p.avatar_url, t.created_at
    from public.comment_mentions t join public.mixcut_comments c on c.id = t.comment_id join public.profiles p on p.id = c.author_id
    where t.user_id = auth.uid() and t.created_at > now() - interval '14 days'
      and private.can_see_clip(c.mixcut_id) and private.can_see_clip_comment(c.id, c.mixcut_id, c.author_id, c.removed_at)
    order by t.created_at desc limit 20;
end;
$$;

-- ---------- صلاحيات الدوال ----------

revoke all on function
  private.can_see_clip(uuid), private.can_see_clip_comment(uuid, uuid, uuid, timestamptz), private.comment_image_path(uuid, uuid, uuid), private.comment_mentions_of(uuid),
  private.can_add_comment_image(text), private.can_read_comment_image(text),
  public.clip_comment_counts(uuid[]), public.clip_comments_page(uuid, timestamptz, uuid), public.prepare_comment_image(uuid, uuid), public.add_clip_comment(uuid, uuid, text, boolean),
  public.delete_clip_comment(uuid), public.stale_comment_images(), public.report_clip_comment(uuid, text), public.block_clip_comment_author(uuid),
  public.mention_suggestions(uuid, text), public.my_notifications_v2()
  from public, anon, authenticated;
grant execute on function private.can_add_comment_image(text), private.can_read_comment_image(text),
  public.clip_comment_counts(uuid[]), public.clip_comments_page(uuid, timestamptz, uuid), public.prepare_comment_image(uuid, uuid), public.add_clip_comment(uuid, uuid, text, boolean),
  public.delete_clip_comment(uuid), public.stale_comment_images(), public.report_clip_comment(uuid, text), public.block_clip_comment_author(uuid),
  public.mention_suggestions(uuid, text), public.my_notifications_v2()
  to authenticated;

commit;
