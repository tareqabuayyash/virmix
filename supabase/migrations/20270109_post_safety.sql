-- الإبلاغ عن المنشورات العامة، والحظر عليها، وإزالتها من فريق VirMix.
-- مسودة للمراجعة: لا تُطبَّق على الإنتاج قبل موافقة المالك (AI_ENGINEER.md).
-- معاملة واحدة آمنة التكرار، بعد 20261227 و20270108. تُشغَّل مع 20270108 في الجلسة نفسها، فلا يُفتح "الجميع" دون حماية.
-- تضيف نوع post إلى قيد reports. لا تمس الرسائل أو profiles أو المصادقة أو Storage أو MixCut.
--
-- الإزالة والاستعادة من SQL Editor، والمعرّف في reports.target_id:
--   update public.posts set removed_at = now() where id = 'POST_ID';
--   update public.posts set removed_at = null  where id = 'POST_ID';
-- المُزال يختفي عن الجميع عدا صاحبه، ولا يستطيع صاحبه إعادته.
--
-- التراجع (يحذف بلاغات المنشورات ويعيد المنشورات المُزالة إلى الظهور):
--   drop policy "hide removed posts" on public.posts;
--   drop policy "hide blocked and reported posts" on public.posts;
--   drop function public.report_post(uuid, text), private.hides_post(uuid, uuid);
--   alter table public.posts drop column removed_at;
--   delete from public.reports where target_type = 'post';
--   alter table public.reports drop constraint reports_target_type_check;
--   alter table public.reports add constraint reports_target_type_check check (target_type in ('message', 'mixcut'));

begin;

do $$
begin
  if to_regprocedure('private.add_report(text, uuid, uuid, text, text)') is null
     or to_regprocedure('private.is_blocked_between(uuid, uuid)') is null then
    raise exception 'reports or user_blocks is missing' using hint = 'Apply 20261227_safety_and_account_deletion.sql first.';
  end if;
  if not exists (select 1 from information_schema.columns
                 where table_schema = 'public' and table_name = 'posts' and column_name = 'visibility') then
    raise exception 'posts.visibility is missing' using hint = 'Apply 20270107 then 20270108 first.';
  end if;
end;
$$;

alter table public.reports drop constraint if exists reports_target_type_check;
alter table public.reports add constraint reports_target_type_check check (target_type in ('message', 'mixcut', 'post'));

-- لا منحة تعديل عليه للمتصفح: يكتبه المالك من لوحة Supabase وحده
alter table public.posts add column if not exists removed_at timestamptz;

-- ---------- من لا يرى المنشور العام ----------

-- الحظر في الاتجاهين، وما أبلغ عنه المستخدم نفسه. تجيب عن صاحب الجلسة وحده، فلا تكشف حظراً أو بلاغاً لغيره.
create or replace function private.hides_post(p_post_id uuid, p_author_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.is_blocked_between((select auth.uid()), p_author_id)
    or exists (
      select 1 from public.reports r
      where r.reporter_id = (select auth.uid()) and r.target_type = 'post' and r.target_id = p_post_id
    );
$$;

-- restrictive: تُضاف إلى سياسات القراءة ولا توسّعها، وتبقى سارية ولو أُعيد تشغيل 20270108 بعدها
drop policy if exists "hide removed posts" on public.posts;
create policy "hide removed posts" on public.posts
  as restrictive for select to anon, authenticated
  using (removed_at is null or author_id = (select auth.uid()));

drop policy if exists "hide blocked and reported posts" on public.posts;
create policy "hide blocked and reported posts" on public.posts
  as restrictive for select to authenticated
  using (author_id = (select auth.uid()) or not private.hides_post(id, author_id));

-- ---------- الإبلاغ ----------

create or replace function public.report_post(p_post_id uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_post public.posts;
begin
  if v_user is null then
    raise exception 'not_authenticated' using errcode = 'PT401';
  end if;
  select * into v_post from public.posts p where p.id = p_post_id;
  -- الرد نفسه للخاص والمُزال وغير الموجود ومن بينهما حظر، فلا يُكشف وجود المنشور
  if not found or (v_post.author_id <> v_user and (
       v_post.visibility <> 'public' or v_post.removed_at is not null or private.is_blocked_between(v_user, v_post.author_id))) then
    raise exception 'post_not_found' using errcode = 'PT404';
  end if;
  -- نسخة وقت البلاغ: النص، ثم الرابط أو مسار الصورة في post-images، ثم أصل المشاركة
  perform private.add_report('post', v_post.id, v_post.author_id, p_reason, left(concat_ws(E'\n',
    nullif(v_post.body, ''),
    'image: ' || case when v_post.has_image then v_post.author_id::text || '/' || v_post.client_id || '.jpg' end,
    'repost: ' || coalesce(v_post.repost_clip::text, v_post.repost_post),
    'link: ' || v_post.media_url), 2500));
end;
$$;

revoke all on function private.hides_post(uuid, uuid), public.report_post(uuid, text) from public, anon, authenticated;
grant execute on function private.hides_post(uuid, uuid), public.report_post(uuid, text) to authenticated;

commit;
