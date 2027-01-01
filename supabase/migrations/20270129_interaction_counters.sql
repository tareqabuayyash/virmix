-- عدّادات محفوظة لإعجابات المنشورات وتعليقاتها وتعليقات المقاطع. قبلها تُعدّ الصفوف مع كل عرض.
-- مسودة للمراجعة: لا تُطبَّق على الإنتاج قبل موافقة المالك (AI_ENGINEER.md).
-- معاملة واحدة آمنة التكرار، بعد 20270123. الدوال الأربع بالتوقيع والرد والصلاحيات نفسها، فلا تغيير في الواجهة.
-- لا تلمس posts أو mixcuts أو video_events أو ترتيب الخلاصة. جدولان خاصان، وعمود في كل من جدولي التعليقات، ومشغّلات عليهما وعلى الإعجابات وuser_blocks.
--
-- عدد التعليقات يختلف بين القرّاء، فالعدّاد وحده لا يكفي:
--   المحفوظ = غير المُزال، ممن ليس بينه وبين صاحب المنشور حظر. العلامة owner_blocked على التعليق نفسه، يعدّلها الحظر وإلغاؤه.
--   العلامة ضرورية: عند حذف حساب يُحذف الحظر والتعليقات معاً قبل أن تعمل المشغّلات، فلا يبقى ما يُسأل عنه إلا الصف القديم.
--   المعروض = المحفوظ ناقص ما يخفى عن هذا القارئ: من بينه وبينهم حظر، وما أبلغ عنه. يُقرأ من فهرس، بحجم علاقاته هو.
--
-- تنشئ الفهارس وتعدّ الموجود داخل المعاملة، فتتوقف الإعجابات والتعليقات والحظر حتى تنتهي.
--
-- التراجع (لا يضيع إعجاب أو تعليق):
--   أعد إنشاء post_stats وset_post_like من 20270112، وclip_comment_counts من 20270122، وclip_comment_previews من 20270123 (الدوال وحدها، لا الملفات)، ثم:
--   drop trigger count_likes_added on public.post_likes; drop trigger count_likes_removed on public.post_likes;
--   drop trigger count_comments_added on public.post_comments; drop trigger count_comments_changed on public.post_comments; drop trigger count_comments_removed on public.post_comments;
--   drop trigger count_comments_added on public.mixcut_comments; drop trigger count_comments_changed on public.mixcut_comments; drop trigger count_comments_removed on public.mixcut_comments;
--   drop trigger mark_owner_blocked on public.post_comments; drop trigger mark_owner_blocked on public.mixcut_comments;
--   drop trigger mark_comments_on_block on public.user_blocks;
--   drop function private.count_likes(), private.count_comments(), private.mark_owner_blocked(), private.mark_comments_on_block(), private.clip_comment_totals(uuid[]), private.hidden_from_me();
--   drop table private.post_counters, private.clip_counters;
--   drop index public.post_comments_author_idx, public.mixcut_comments_author_idx;
--   alter table public.post_comments drop column owner_blocked; alter table public.mixcut_comments drop column owner_blocked;

begin;

do $$
begin
  if to_regprocedure('public.clip_comment_previews(uuid[])') is null or to_regprocedure('public.post_stats(uuid[])') is null or to_regprocedure('private.lock_pair(uuid, uuid)') is null then
    raise exception 'interaction or comment migrations are missing' using hint = 'Apply 20270103, 20270112, 20270122 and 20270123 first.';
  end if;
end;
$$;

-- ---------- الجداول ----------

-- جدول منفصل لا أعمدة في posts وmixcuts: الإعجاب لا يبدو تعديلاً للمنشور، ولا يقفل صفه. صف غائب يعني صفراً
create table if not exists private.post_counters (
  post_id        uuid primary key references public.posts (id) on delete cascade,
  likes_count    int not null default 0 check (likes_count >= 0),
  comments_count int not null default 0 check (comments_count >= 0)
);
create table if not exists private.clip_counters (
  mixcut_id      uuid primary key references public.mixcuts (id) on delete cascade,
  comments_count int not null default 0 check (comments_count >= 0)
);
alter table private.post_counters enable row level security;
alter table private.clip_counters enable row level security;
revoke all on private.post_counters, private.clip_counters from public, anon, authenticated;

-- بين كاتب التعليق وصاحب المنشور أو المقطع حظر: لا يظهر لأحد. لا يصل إليها المتصفح: الجدولان بلا أي منح
alter table public.post_comments   add column if not exists owner_blocked boolean not null default false;
alter table public.mixcut_comments add column if not exists owner_blocked boolean not null default false;

-- تعليقات أشخاص بعينهم على منشور بعينه
create index if not exists post_comments_author_idx on public.post_comments (post_id, author_id);
create index if not exists mixcut_comments_author_idx on public.mixcut_comments (mixcut_id, author_id);

-- ---------- المشغّلات ----------

-- مرة لكل أمر. منشور يُحذف الآن لا يُعدّل عدّاده: يُحذف معه
create or replace function private.count_likes()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    insert into private.post_counters as k (post_id, likes_count)
    select p.id, d.n from (select r.post_id, count(*)::int as n from changed r group by r.post_id) d join public.posts p on p.id = d.post_id order by p.id
    on conflict (post_id) do update set likes_count = k.likes_count + excluded.likes_count;
  else
    perform 1 from private.post_counters k where k.post_id in (select r.post_id from changed r join public.posts p on p.id = r.post_id) order by k.post_id for update;
    update private.post_counters k set likes_count = greatest(0, k.likes_count - d.n)
    from (select r.post_id, count(*)::int as n from changed r join public.posts p on p.id = r.post_id group by r.post_id) d
    where k.post_id = d.post_id;
  end if;
  return null;
end;
$$;

-- لتعليقات المنشورات والمقاطع. المعامل: اسم عمود المنشور أو المقطع. الظاهر: غير مُزال وغير محجوب بحظر صاحبه.
-- الفرق يُحسب من الصفوف نفسها قبل التغيير وبعده، فلا يتأثر بترتيب الحذف المتتابع
create or replace function private.count_comments()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ids    uuid[];
  v_deltas int[];
begin
  if tg_op = 'INSERT' then
    select array_agg(d.id), array_agg(d.n) into v_ids, v_deltas
    from (select (to_jsonb(n) ->> tg_argv[0])::uuid as id, count(*)::int as n from new_rows n where n.removed_at is null and not n.owner_blocked group by 1) d;
  elsif tg_op = 'DELETE' then
    select array_agg(d.id), array_agg(d.n) into v_ids, v_deltas
    from (select (to_jsonb(o) ->> tg_argv[0])::uuid as id, -count(*)::int as n from old_rows o where o.removed_at is null and not o.owner_blocked group by 1) d;
  else
    select array_agg(d.id), array_agg(d.n) into v_ids, v_deltas
    from (select (to_jsonb(n) ->> tg_argv[0])::uuid as id,
            sum((n.removed_at is null and not n.owner_blocked)::int - (o.removed_at is null and not o.owner_blocked)::int)::int as n
          from new_rows n join old_rows o on o.id = n.id group by 1) d
    where d.n <> 0;
  end if;
  if v_ids is null then
    return null;
  end if;

  -- منشور يُحذف الآن يُحذف عدّاده معه
  if tg_table_name = 'post_comments' then
    insert into private.post_counters (post_id) select p.id from public.posts p where p.id = any (v_ids) order by p.id on conflict do nothing;
    perform 1 from private.post_counters k where k.post_id = any (v_ids) order by k.post_id for update;
    update private.post_counters k set comments_count = greatest(0, k.comments_count + d.n) from unnest(v_ids, v_deltas) as d(id, n) where k.post_id = d.id;
  else
    insert into private.clip_counters (mixcut_id) select m.id from public.mixcuts m where m.id = any (v_ids) order by m.id on conflict do nothing;
    perform 1 from private.clip_counters k where k.mixcut_id = any (v_ids) order by k.mixcut_id for update;
    update private.clip_counters k set comments_count = greatest(0, k.comments_count + d.n) from unnest(v_ids, v_deltas) as d(id, n) where k.mixcut_id = d.id;
  end if;
  return null;
end;
$$;

-- القفل نفسه في الحظر: تعليق وحظر في اللحظة نفسها ينتظر أحدهما الآخر، فلا تفوت العلامة
create or replace function private.mark_owner_blocked()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner uuid;
begin
  if tg_table_name = 'post_comments' then
    select p.author_id into v_owner from public.posts p where p.id = (to_jsonb(new) ->> 'post_id')::uuid;
  else
    select m.user_id into v_owner from public.mixcuts m where m.id = (to_jsonb(new) ->> 'mixcut_id')::uuid;
  end if;
  new.owner_blocked := false;
  if v_owner <> new.author_id then
    perform private.lock_pair(v_owner, new.author_id);
    new.owner_blocked := private.is_blocked_between(v_owner, new.author_id);
  end if;
  return new;
end;
$$;

-- تعليقات كل منهما على منشورات الآخر ومقاطعه تختفي عن الجميع مع الحظر، وتعود بإلغائه. حظر مقابل باقٍ يبقيها مخفية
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
  perform private.lock_pair(v_a, v_b);
  v_blocked := private.is_blocked_between(v_a, v_b);
  update public.post_comments c set owner_blocked = v_blocked from public.posts p
  where p.id = c.post_id and c.owner_blocked <> v_blocked and (c.author_id = v_a and p.author_id = v_b or c.author_id = v_b and p.author_id = v_a);
  update public.mixcut_comments c set owner_blocked = v_blocked from public.mixcuts m
  where m.id = c.mixcut_id and c.owner_blocked <> v_blocked and (c.author_id = v_a and m.user_id = v_b or c.author_id = v_b and m.user_id = v_a);
  return null;
end;
$$;

drop trigger if exists count_likes_added on public.post_likes;
create trigger count_likes_added after insert on public.post_likes
  referencing new table as changed for each statement execute function private.count_likes();
drop trigger if exists count_likes_removed on public.post_likes;
create trigger count_likes_removed after delete on public.post_likes
  referencing old table as changed for each statement execute function private.count_likes();
drop trigger if exists count_comments_added on public.post_comments;
create trigger count_comments_added after insert on public.post_comments
  referencing new table as new_rows for each statement execute function private.count_comments('post_id');
drop trigger if exists count_comments_changed on public.post_comments;
create trigger count_comments_changed after update on public.post_comments
  referencing old table as old_rows new table as new_rows for each statement execute function private.count_comments('post_id');
drop trigger if exists count_comments_removed on public.post_comments;
create trigger count_comments_removed after delete on public.post_comments
  referencing old table as old_rows for each statement execute function private.count_comments('post_id');
drop trigger if exists count_comments_added on public.mixcut_comments;
create trigger count_comments_added after insert on public.mixcut_comments
  referencing new table as new_rows for each statement execute function private.count_comments('mixcut_id');
drop trigger if exists count_comments_changed on public.mixcut_comments;
create trigger count_comments_changed after update on public.mixcut_comments
  referencing old table as old_rows new table as new_rows for each statement execute function private.count_comments('mixcut_id');
drop trigger if exists count_comments_removed on public.mixcut_comments;
create trigger count_comments_removed after delete on public.mixcut_comments
  referencing old table as old_rows for each statement execute function private.count_comments('mixcut_id');
drop trigger if exists mark_owner_blocked on public.post_comments;
create trigger mark_owner_blocked before insert on public.post_comments for each row execute function private.mark_owner_blocked();
drop trigger if exists mark_owner_blocked on public.mixcut_comments;
create trigger mark_owner_blocked before insert on public.mixcut_comments for each row execute function private.mark_owner_blocked();
drop trigger if exists mark_comments_on_block on public.user_blocks;
create trigger mark_comments_on_block after insert or delete on public.user_blocks for each row execute function private.mark_comments_on_block();

-- ---------- الموجود ----------

-- مرة واحدة. إنشاء المشغّلات أعلاه يقفل الجداول عن الكتابة حتى نهاية المعاملة، فلا يضيع عدّ
update public.post_comments c set owner_blocked = true from public.posts p
where p.id = c.post_id and not c.owner_blocked and exists (select 1 from public.user_blocks b where (b.blocker_id, b.blocked_id) in ((p.author_id, c.author_id), (c.author_id, p.author_id)));
update public.mixcut_comments c set owner_blocked = true from public.mixcuts m
where m.id = c.mixcut_id and not c.owner_blocked and exists (select 1 from public.user_blocks b where (b.blocker_id, b.blocked_id) in ((m.user_id, c.author_id), (c.author_id, m.user_id)));

with likes as (
  select l.post_id, count(*)::int as n from public.post_likes l group by l.post_id
), comments as (
  select c.post_id, count(*)::int as n from public.post_comments c where c.removed_at is null and not c.owner_blocked group by c.post_id
)
insert into private.post_counters as k (post_id, likes_count, comments_count)
select p.id, coalesce(l.n, 0), coalesce(c.n, 0) from public.posts p left join likes l on l.post_id = p.id left join comments c on c.post_id = p.id
where l.n is not null or c.n is not null or exists (select 1 from private.post_counters e where e.post_id = p.id)
on conflict (post_id) do update set likes_count = excluded.likes_count, comments_count = excluded.comments_count;

with comments as (
  select c.mixcut_id, count(*)::int as n from public.mixcut_comments c where c.removed_at is null and not c.owner_blocked group by c.mixcut_id
)
insert into private.clip_counters as k (mixcut_id, comments_count)
select m.id, coalesce(c.n, 0) from public.mixcuts m left join comments c on c.mixcut_id = m.id
where c.n is not null or exists (select 1 from private.clip_counters e where e.mixcut_id = m.id)
on conflict (mixcut_id) do update set comments_count = excluded.comments_count;

-- ---------- القراءة ----------

-- من بيني وبينهم حظر في أي اتجاه
create or replace function private.hidden_from_me()
returns uuid[]
language sql
stable
security definer
set search_path = ''
as $$
  select array(select b.blocked_id from public.user_blocks b where b.blocker_id = auth.uid()
               union select b.blocker_id from public.user_blocks b where b.blocked_id = auth.uid());
$$;

create or replace function public.post_stats(p_ids uuid[])
returns table (post_id uuid, likes_count int, liked_by_me boolean, comments_count int)
language plpgsql
stable
security definer
set search_path = ''
set plan_cache_mode = force_custom_plan
as $$
declare
  v_hidden   uuid[];
  v_reported uuid[];
begin
  if auth.uid() is null then
    raise exception 'not_authenticated' using errcode = 'PT401';
  end if;
  if cardinality(p_ids) > 50 then
    raise exception 'too_many_ids' using errcode = 'PT400';
  end if;
  v_hidden := private.hidden_from_me();
  v_reported := array(select r.target_id from public.reports r where r.reporter_id = auth.uid() and r.target_type = 'comment');
  return query
    with mine as (
      -- ما يخفى عني ولا يخفى عن صاحب المنشور: الأخير غير محسوب أصلاً
      select u.post_id, count(*)::int as n from (
        select c.id, c.post_id from public.post_comments c where c.post_id = any (p_ids) and c.author_id = any (v_hidden) and c.removed_at is null and not c.owner_blocked
        union
        select c.id, c.post_id from public.post_comments c where c.id = any (v_reported) and c.post_id = any (p_ids) and c.removed_at is null and not c.owner_blocked
      ) u group by u.post_id
    )
    select p.id, coalesce(k.likes_count, 0),
      exists (select 1 from public.post_likes l where l.post_id = p.id and l.user_id = auth.uid()),
      greatest(0, coalesce(k.comments_count, 0) - coalesce(h.n, 0))
    from public.posts p left join private.post_counters k on k.post_id = p.id left join mine h on h.post_id = p.id
    where p.id = any (p_ids) and private.can_read_post(p.id);
end;
$$;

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
  return query select p_liked, coalesce((select k.likes_count from private.post_counters k where k.post_id = p_post_id), 0);
end;
$$;

-- عدد تعليقات مقاطع كما يراه صاحب الجلسة. الحق في رؤية المقطع نفسه يفحصه المستدعي
create or replace function private.clip_comment_totals(p_ids uuid[])
returns table (mixcut_id uuid, total int)
language plpgsql
stable
security definer
set search_path = ''
set plan_cache_mode = force_custom_plan
as $$
declare
  v_hidden   uuid[] := private.hidden_from_me();
  v_reported uuid[] := array(select r.target_id from public.reports r where r.reporter_id = auth.uid() and r.target_type = 'comment');
begin
  return query
    with mine as (
      select u.mixcut_id, count(*)::int as n from (
        select c.id, c.mixcut_id from public.mixcut_comments c where c.mixcut_id = any (p_ids) and c.author_id = any (v_hidden) and c.removed_at is null and not c.owner_blocked
        union
        select c.id, c.mixcut_id from public.mixcut_comments c where c.id = any (v_reported) and c.mixcut_id = any (p_ids) and c.removed_at is null and not c.owner_blocked
      ) u group by u.mixcut_id
    )
    select m.id, greatest(0, coalesce(k.comments_count, 0) - coalesce(h.n, 0))
    from public.mixcuts m left join private.clip_counters k on k.mixcut_id = m.id left join mine h on h.mixcut_id = m.id
    where m.id = any (p_ids);
end;
$$;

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
  return query select t.mixcut_id, t.total from private.clip_comment_totals(p_ids) t where private.can_see_clip(t.mixcut_id);
end;
$$;

-- الأفضل ثلاثة بالترتيب نفسه في 20270123، دون ترتيب كل التعليقات: ثلاثة من دائرة القارئ وصاحب المقطع، وأحدث ثلاثة فيها نص، وأحدث ثلاثة.
-- أي تعليق خارجها يسبقه ثلاثة منها حتماً
create or replace function public.clip_comment_previews(p_ids uuid[])
returns table (mixcut_id uuid, comments_count int, comments jsonb)
language plpgsql
volatile
security definer
set search_path = ''
set plan_cache_mode = force_custom_plan
as $$
declare
  v_user   uuid := auth.uid();
  v_circle uuid[];
begin
  if v_user is null then
    raise exception 'not_authenticated' using errcode = 'PT401';
  end if;
  if cardinality(p_ids) > 50 then
    raise exception 'too_many_ids' using errcode = 'PT400';
  end if;
  v_circle := array(select f.following_id from public.follows f where f.follower_id = v_user
                    union select f.addressee_id from public.friendships f where f.requester_id = v_user and f.status = 'accepted'
                    union select f.requester_id from public.friendships f where f.addressee_id = v_user and f.status = 'accepted');
  return query
    with clips as materialized (
      select m.id, m.user_id as owner_id from public.mixcuts m where m.id = any (p_ids) and private.can_see_clip(m.id)
    ), placed as (
      select k.id as clip_id, c.*, row_number() over (partition by k.id order by
          (c.author_id = k.owner_id or c.author_id = any (v_circle)) desc, (c.body <> '') desc, c.created_at desc, c.id desc) as place
      from clips k
      cross join lateral (
        (select c.id from public.mixcut_comments c
         where c.mixcut_id = k.id and c.author_id = any (v_circle || k.owner_id) and private.can_see_clip_comment(c.id, c.mixcut_id, c.author_id, c.removed_at)
         order by (c.body <> '') desc, c.created_at desc, c.id desc limit 3)
        union
        (select c.id from public.mixcut_comments c
         where c.mixcut_id = k.id and c.body <> '' and private.can_see_clip_comment(c.id, c.mixcut_id, c.author_id, c.removed_at)
         order by c.created_at desc, c.id desc limit 3)
        union
        (select c.id from public.mixcut_comments c
         where c.mixcut_id = k.id and private.can_see_clip_comment(c.id, c.mixcut_id, c.author_id, c.removed_at)
         order by c.created_at desc, c.id desc limit 3)
      ) s
      join public.mixcut_comments c on c.id = s.id
    ), best as (
      select p.clip_id, jsonb_agg(jsonb_build_object(
          'id', p.id, 'author_key', private.profile_key(p.author_id), 'author_name', f.display_name, 'is_mine', p.author_id = v_user, 'body', p.body,
          'image_path', case when p.has_image then private.comment_image_path(p.author_id, p.mixcut_id, p.client_id) end,
          'mentions', private.comment_mentions_of(p.id), 'created_at', p.created_at) order by p.place) as rows
      from placed p left join public.profiles f on f.id = p.author_id
      where p.place <= 3 group by p.clip_id
    )
    select k.id, coalesce(t.total, 0), coalesce(b.rows, '[]'::jsonb)
    from clips k left join private.clip_comment_totals(p_ids) t on t.mixcut_id = k.id left join best b on b.clip_id = k.id;
end;
$$;

-- الدوال الأربع تحتفظ بصلاحياتها السابقة. الداخلية لا يستدعيها أحد مباشرة
revoke all on function private.count_likes(), private.count_comments(), private.mark_owner_blocked(), private.mark_comments_on_block(), private.hidden_from_me(), private.clip_comment_totals(uuid[])
  from public, anon, authenticated;

commit;
