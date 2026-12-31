-- منشورات المستخدم في حسابه، فتظهر على كل أجهزته. خاصة بصاحبها: لا سياسة تسمح لغيره بقراءتها.
-- مسودة للمراجعة: لا تُطبَّق على الإنتاج قبل موافقة المالك (AI_ENGINEER.md).
-- معاملة واحدة آمنة التكرار، بعد 20261224. جديدة بالكامل: لا تمس profiles أو الرسائل أو المصادقة أو أي سياسة موجودة.
-- تُطبَّق قبل نشر الواجهة أو بعده: دونها تبقى المنشورات على الجهاز كما هي.
--
-- التراجع (يحذف منشورات الخادم. ما على الأجهزة يبقى):
--   drop table public.posts, public.deleted_posts;
--   drop function private.guard_post(), private.remember_deleted_post();
--   drop policy "users read own post images" on storage.objects;
--   drop policy "users add own post images" on storage.objects;
--   drop policy "users delete own post images" on storage.objects;
--   ثم احذف محتوى مجلد post-images ثم المجلد نفسه من لوحة Storage.

begin;

do $$
begin
  if to_regnamespace('private') is null then
    raise exception 'schema private is missing' using hint = 'Apply 20261224_inbox_foundation.sql first.';
  end if;
end;
$$;

-- ---------- الجداول ----------

create table if not exists public.posts (
  id             uuid primary key default gen_random_uuid(),
  author_id      uuid not null default auth.uid() references auth.users (id) on delete cascade,
  -- معرّف المنشور على الجهاز، وفيه وقته بالمللي ثانية. إعادة الإرسال بعد انقطاع لا تنشئ نسخة ثانية
  client_id      text not null check (client_id ~ '^p-[0-9]{13}$'),
  kind           text not null default 'منشور' check (kind in ('منشور', 'نقاش', 'ريلز')),
  body           text not null default '' check (char_length(body) <= 600),
  media_url      text check (char_length(media_url) <= 2000 and media_url ~* '^https?://'),
  has_image      boolean not null default false,
  -- المشاركة: مرجع الأصل وحده، لا نسخة منه
  repost_clip    uuid,
  repost_post    text check (repost_post ~ '^(p-[0-9]{13}|seed-[0-9]{1,3})$'),
  created_at     timestamptz not null default now(),
  constraint posts_client_key unique (author_id, client_id),
  constraint posts_one_media check (not (has_image and media_url is not null)),
  constraint posts_one_source check (num_nonnulls(repost_clip, repost_post) <= 1),
  constraint posts_not_empty check (body <> '' or has_image or num_nonnulls(media_url, repost_clip::text, repost_post) > 0)
);

-- المعرّف وحده، لا محتوى: كي يختفي المنشور من بقية الأجهزة، ولا يعيد جهاز قديم رفعه
create table if not exists public.deleted_posts (
  author_id  uuid not null references auth.users (id) on delete cascade,
  client_id  text not null,
  deleted_at timestamptz not null default now(),
  primary key (author_id, client_id)
);

create index if not exists posts_author_created_idx on public.posts (author_id, created_at desc);

-- ---------- الصلاحيات وRLS ----------

alter table public.posts         enable row level security;
alter table public.deleted_posts enable row level security;

-- منح على أعمدة محددة: لا يستطيع المتصفح تحديد الصاحب أو التاريخ. ولا تعديل بعد النشر
revoke all on public.posts, public.deleted_posts from public, anon, authenticated;
grant select, delete on public.posts to authenticated;
grant insert (client_id, kind, body, media_url, has_image, repost_clip, repost_post) on public.posts to authenticated;
grant select on public.deleted_posts to authenticated;

drop policy if exists "users read own posts" on public.posts;
create policy "users read own posts" on public.posts
  for select to authenticated using (author_id = (select auth.uid()));

drop policy if exists "users add own posts" on public.posts;
create policy "users add own posts" on public.posts
  for insert to authenticated with check (author_id = (select auth.uid()));

drop policy if exists "users delete own posts" on public.posts;
create policy "users delete own posts" on public.posts
  for delete to authenticated using (author_id = (select auth.uid()));

drop policy if exists "users read own deleted posts" on public.deleted_posts;
create policy "users read own deleted posts" on public.deleted_posts
  for select to authenticated using (author_id = (select auth.uid()));

-- ---------- الحدود والحذف ----------

create or replace function private.guard_post()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- طلبات متزامنة للحساب نفسه تنتظر بعضها، فلا تتجاوز الحد معاً
  perform pg_advisory_xact_lock(hashtextextended('posts:' || new.author_id::text, 0));

  if exists (select 1 from public.deleted_posts d where d.author_id = new.author_id and d.client_id = new.client_id) then
    raise exception 'post_deleted' using errcode = 'PT410';
  end if;
  -- إعادة إرسال منشور موجود تصل إلى قيد التكرار، لا إلى الحد
  if exists (select 1 from public.posts p where p.author_id = new.author_id and p.client_id = new.client_id) then
    return new;
  end if;
  -- 300 يومياً تكفي لنقل المنشورات القديمة من جهاز، و5000 سقف الحساب كله
  -- المحذوف يُحسب أيضاً، فالنشر والحذف المتكرران لا يتجاوزان الحد
  if (select count(*) from public.posts p
      where p.author_id = new.author_id and p.created_at > now() - interval '24 hours')
     + (select count(*) from public.deleted_posts d
        where d.author_id = new.author_id and d.deleted_at > now() - interval '24 hours') >= 300
     or (select count(*) from public.posts p where p.author_id = new.author_id) >= 5000 then
    raise exception 'rate_limited' using errcode = 'PT429';
  end if;
  return new;
end;
$$;

drop trigger if exists guard_post on public.posts;
create trigger guard_post before insert on public.posts
  for each row execute function private.guard_post();

create or replace function private.remember_deleted_post()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- حذف الحساب يحذف منشوراته أيضاً، ولا يبقى منها أي سجل
  insert into public.deleted_posts (author_id, client_id)
  select old.author_id, old.client_id
  where exists (select 1 from auth.users u where u.id = old.author_id)
  on conflict do nothing;
  return old;
end;
$$;

drop trigger if exists remember_deleted_post on public.posts;
create trigger remember_deleted_post after delete on public.posts
  for each row execute function private.remember_deleted_post();

revoke all on function private.guard_post(), private.remember_deleted_post() from public, anon, authenticated;

-- ---------- الصور ----------

-- public = false: لا رابط عام. الصورة تُقرأ بجلسة صاحبها وحده. المتصفح يصغّرها إلى 250 كيلوبايت ويحذف موقع التصوير
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('post-images', 'post-images', false, 524288, array['image/jpeg'])
on conflict (id) do nothing;

drop policy if exists "users read own post images" on storage.objects;
create policy "users read own post images" on storage.objects
  for select to authenticated
  using (bucket_id = 'post-images' and name like (select auth.uid())::text || '/%');

-- لا رفع دون منشور ينتظر صورته، فعدد الصور لا يتجاوز عدد المنشورات وحدودها
drop policy if exists "users add own post images" on storage.objects;
create policy "users add own post images" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'post-images' and exists (
    select 1 from public.posts p
    where p.author_id = (select auth.uid()) and p.has_image
      and objects.name = p.author_id::text || '/' || p.client_id || '.jpg'
  ));

drop policy if exists "users delete own post images" on storage.objects;
create policy "users delete own post images" on storage.objects
  for delete to authenticated
  using (bucket_id = 'post-images' and name like (select auth.uid())::text || '/%');

commit;
