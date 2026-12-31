-- الإعجاب والتعليق على المنشورات العامة، للمسجّلين.
-- مسودة للمراجعة: لا تُطبَّق على الإنتاج قبل موافقة المالك (AI_ENGINEER.md).
-- معاملة واحدة آمنة التكرار، بعد 20270110. لا تمس المصادقة أو Storage أو MixCut أو الرسائل، ولا أي سياسة موجودة.
-- تضيف نوع comment إلى قيد reports، فإعادة تشغيل 20270109 بعدها تتوقف بخطأ إن وُجد بلاغ عن تعليق، ولا تغيّر شيئاً.
--
-- لا منحة مباشرة على الجداول: كل قراءة وكتابة تمر بالدوال أدناه، وكل دالة تتحقق من الجلسة ومن حق القارئ في المنشور.
--
-- إزالة تعليق واستعادته من SQL Editor، والمعرّف في reports.target_id:
--   update public.post_comments set removed_at = now() where id = 'COMMENT_ID';
--   update public.post_comments set removed_at = null  where id = 'COMMENT_ID';
--
-- التراجع (يحذف كل الإعجابات والتعليقات وبلاغات التعليقات):
--   drop function public.post_stats(uuid[]), public.set_post_like(uuid, boolean), public.post_comments_page(uuid, timestamptz, uuid),
--     public.add_post_comment(uuid, uuid, text), public.delete_post_comment(uuid), public.report_comment(uuid, text);
--   drop function private.can_see_comment(uuid, uuid, uuid, timestamptz), private.can_interact(uuid), private.can_read_post(uuid),
--     private.count_action(text, int, int);
--   drop table public.post_comments, public.post_likes, private.post_actions;
--   delete from public.reports where target_type = 'comment';
--   alter table public.reports drop constraint reports_target_type_check;
--   alter table public.reports add constraint reports_target_type_check check (target_type in ('message', 'mixcut', 'post'));

begin;

do $$
begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'posts' and policyname = 'visitors read no posts')
     or to_regprocedure('private.hides_post(uuid, uuid)') is null then
    raise exception 'post protections are missing' using hint = 'Apply 20270108, 20270109 and 20270110 first.';
  end if;
end;
$$;

alter table public.reports drop constraint if exists reports_target_type_check;
alter table public.reports add constraint reports_target_type_check check (target_type in ('message', 'mixcut', 'post', 'comment'));

-- ---------- الجداول ----------

create table if not exists public.post_likes (
  post_id    uuid not null references public.posts (id) on delete cascade,
  user_id    uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  -- إعجاب واحد لكل شخص، مهما تكرر الطلب
  primary key (post_id, user_id)
);
create index if not exists post_likes_user_idx on public.post_likes (user_id);

create table if not exists public.post_comments (
  id         uuid primary key default gen_random_uuid(),
  post_id    uuid not null references public.posts (id) on delete cascade,
  author_id  uuid not null references auth.users (id) on delete cascade,
  -- يولّده المتصفح لكل تعليق: إعادة الإرسال بعد انقطاع لا تنشئ نسخة ثانية
  client_id  uuid not null,
  body       text not null check (char_length(body) between 1 and 300 and body = btrim(body)),
  removed_at timestamptz,
  created_at timestamptz not null default now(),
  constraint post_comments_client_key unique (author_id, client_id)
);
create index if not exists post_comments_post_idx on public.post_comments (post_id, created_at desc, id desc);

-- سجل المحاولات للحد من الإغراق. لا يُحسب من الجدولين: الحذف وإلغاء الإعجاب كانا سيصفّران الحد
create table if not exists private.post_actions (
  user_id    uuid not null references auth.users (id) on delete cascade,
  kind       text not null check (kind in ('like', 'comment')),
  created_at timestamptz not null default now()
);
create index if not exists post_actions_idx on private.post_actions (user_id, kind, created_at);

alter table public.post_likes     enable row level security;
alter table public.post_comments  enable row level security;
alter table private.post_actions  enable row level security;
revoke all on public.post_likes, public.post_comments, private.post_actions from public, anon, authenticated;

-- ---------- من يرى ومن يتفاعل ----------

-- صاحب المنشور، أو مسجّل يستطيع قراءته الآن: عام، غير مُزال، بلا حظر بينهما، ولم يبلغ عنه
create or replace function private.can_read_post(p_post_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select auth.uid() is not null and exists (
    select 1 from public.posts p
    where p.id = p_post_id and (p.author_id = auth.uid()
      or (p.visibility = 'public' and p.removed_at is null and not private.hides_post(p.id, p.author_id)))
  );
$$;

-- صاحب المنشور أيضاً لا يتفاعل عليه وهو خاص أو مُزال
create or replace function private.can_interact(p_post_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.can_read_post(p_post_id) and exists (
    select 1 from public.posts p where p.id = p_post_id and p.visibility = 'public' and p.removed_at is null
  );
$$;

-- تعليق شخص بينه وبين القارئ حظر، أو بينه وبين صاحب المنشور، أو أبلغ عنه القارئ، أو أُزيل: لا يظهر
create or replace function private.can_see_comment(p_comment_id uuid, p_post_id uuid, p_author_id uuid, p_removed_at timestamptz)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_removed_at is null
    and not private.is_blocked_between(auth.uid(), p_author_id)
    and not exists (select 1 from public.posts p where p.id = p_post_id and private.is_blocked_between(p.author_id, p_author_id))
    and not exists (select 1 from public.reports r
                    where r.reporter_id = auth.uid() and r.target_type = 'comment' and r.target_id = p_comment_id);
$$;

create or replace function private.count_action(p_kind text, p_per_minute int, p_per_day int)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
begin
  -- طلبات متزامنة للحساب نفسه تنتظر بعضها، فلا تتجاوز الحد معاً
  perform pg_advisory_xact_lock(hashtextextended('post_actions:' || p_kind || v_user::text, 0));
  delete from private.post_actions a where a.user_id = v_user and a.kind = p_kind and a.created_at < now() - interval '24 hours';
  if (select count(*) from private.post_actions a where a.user_id = v_user and a.kind = p_kind and a.created_at > now() - interval '1 minute') >= p_per_minute
     or (select count(*) from private.post_actions a where a.user_id = v_user and a.kind = p_kind) >= p_per_day then
    raise exception 'rate_limited' using errcode = 'PT429';
  end if;
  insert into private.post_actions (user_id, kind) values (v_user, p_kind);
end;
$$;

-- ---------- القراءة ----------

-- أعداد منشورات معروفة، حتى 50. منشور لا يحق للقارئ يغيب من الرد، فلا يُكشف وجوده. ومن أعجب لا يُذكر
create or replace function public.post_stats(p_ids uuid[])
returns table (post_id uuid, likes_count int, liked_by_me boolean, comments_count int)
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
    select p.id,
      (select count(*)::int from public.post_likes l where l.post_id = p.id),
      exists (select 1 from public.post_likes l where l.post_id = p.id and l.user_id = auth.uid()),
      (select count(*)::int from public.post_comments c where c.post_id = p.id and private.can_see_comment(c.id, c.post_id, c.author_id, c.removed_at))
    from public.posts p where p.id = any (p_ids) and private.can_read_post(p.id);
end;
$$;

-- الأحدث أولاً، عشرة في كل مرة. p_before وp_before_id: آخر تعليق وصل
create or replace function public.post_comments_page(p_post_id uuid, p_before timestamptz default null, p_before_id uuid default null)
returns table (id uuid, author_id uuid, author_name text, body text, created_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'not_authenticated' using errcode = 'PT401';
  end if;
  if not private.can_read_post(p_post_id) then
    raise exception 'post_not_found' using errcode = 'PT404';
  end if;
  return query
    select c.id, c.author_id, f.display_name, c.body, c.created_at
    from public.post_comments c left join public.profiles f on f.id = c.author_id
    where c.post_id = p_post_id
      and (p_before is null or (c.created_at, c.id) < (p_before, p_before_id))
      and private.can_see_comment(c.id, c.post_id, c.author_id, c.removed_at)
    order by c.created_at desc, c.id desc limit 10;
end;
$$;

-- ---------- الكتابة ----------

create or replace function public.set_post_like(p_post_id uuid, p_liked boolean)
returns table (liked boolean, likes_count int)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
begin
  if v_user is null then
    raise exception 'not_authenticated' using errcode = 'PT401';
  end if;
  if p_liked is null then
    raise exception 'invalid_value' using errcode = 'PT400';
  end if;
  if not private.can_interact(p_post_id) then
    raise exception 'post_not_found' using errcode = 'PT404';
  end if;
  perform private.count_action('like', 30, 1000);
  if p_liked then
    insert into public.post_likes (post_id, user_id) values (p_post_id, v_user) on conflict do nothing;
  else
    delete from public.post_likes l where l.post_id = p_post_id and l.user_id = v_user;
  end if;
  return query select p_liked, (select count(*)::int from public.post_likes l where l.post_id = p_post_id);
end;
$$;

create or replace function public.add_post_comment(p_post_id uuid, p_client_id uuid, p_body text)
returns table (id uuid, created_at timestamptz)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  -- لا محارف تقلب اتجاه السطر أو تخفي النص، كما في الاسم والنبذة
  v_body text := btrim(regexp_replace(coalesce(p_body, ''), '[\u0001-\u0009\u000B-\u001F\u007F\u202A-\u202E\u2066-\u2069]+', ' ', 'g'), E' \n');
begin
  if v_user is null then
    raise exception 'not_authenticated' using errcode = 'PT401';
  end if;
  if p_client_id is null or char_length(v_body) not between 1 and 300 then
    raise exception 'invalid_comment' using errcode = 'PT400';
  end if;
  if not private.can_interact(p_post_id) then
    raise exception 'post_not_found' using errcode = 'PT404';
  end if;
  -- محاولة سابقة وصلت وانقطع ردها: لا تكرار، ولا تستهلك الحد
  return query select c.id, c.created_at from public.post_comments c where c.author_id = v_user and c.client_id = p_client_id;
  if found then
    return;
  end if;
  perform private.count_action('comment', 5, 100);
  return query
    insert into public.post_comments as c (post_id, author_id, client_id, body) values (p_post_id, v_user, p_client_id, v_body)
    returning c.id, c.created_at;
end;
$$;

-- تعليقك وحدك. تبقى متاحة ولو صار المنشور خاصاً أو حُظرت من صاحبه. حذف ما حُذف ليس خطأ
create or replace function public.delete_post_comment(p_comment_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'not_authenticated' using errcode = 'PT401';
  end if;
  delete from public.post_comments c where c.id = p_comment_id and c.author_id = auth.uid();
end;
$$;

create or replace function public.report_comment(p_comment_id uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_comment public.post_comments;
begin
  if auth.uid() is null then
    raise exception 'not_authenticated' using errcode = 'PT401';
  end if;
  select * into v_comment from public.post_comments c where c.id = p_comment_id;
  if not found or not private.can_read_post(v_comment.post_id)
     or not private.can_see_comment(v_comment.id, v_comment.post_id, v_comment.author_id, v_comment.removed_at) then
    raise exception 'comment_not_found' using errcode = 'PT404';
  end if;
  perform private.add_report('comment', v_comment.id, v_comment.author_id, p_reason, v_comment.body || E'\npost: ' || v_comment.post_id::text);
end;
$$;

-- ---------- صلاحيات الدوال ----------

revoke all on function
  private.can_read_post(uuid), private.can_interact(uuid), private.can_see_comment(uuid, uuid, uuid, timestamptz), private.count_action(text, int, int),
  public.post_stats(uuid[]), public.post_comments_page(uuid, timestamptz, uuid), public.set_post_like(uuid, boolean),
  public.add_post_comment(uuid, uuid, text), public.delete_post_comment(uuid), public.report_comment(uuid, text)
  from public, anon, authenticated;
grant execute on function
  public.post_stats(uuid[]), public.post_comments_page(uuid, timestamptz, uuid), public.set_post_like(uuid, boolean),
  public.add_post_comment(uuid, uuid, text), public.delete_post_comment(uuid), public.report_comment(uuid, text)
  to authenticated;

commit;
