-- مستوى رؤية المنشور: private (أنا فقط) أو public (الجميع). يختاره صاحبه لكل منشور.
-- مسودة للمراجعة: لا تُطبَّق على الإنتاج قبل موافقة المالك (AI_ENGINEER.md).
-- معاملة واحدة آمنة التكرار، بعد 20270107. لا تمس المصادقة أو Storage أو أي جدول آخر.
--
-- مهم: تُطبَّق بعد نشر الواجهة التي تحصر المزامنة بصاحب الحساب، لا قبلها. الواجهة الأقدم تعتمد على RLS
-- لإخفاء منشورات غيرك، فلو كانت مفتوحة بعد فتح القراءة لحسبت المنشورات العامة من منشورات صاحب الجهاز.
--
-- التراجع (يعود كل منشور خاصاً):
--   drop policy "anyone reads public posts" on public.posts;
--   drop policy "users change own post visibility" on public.posts;
--   revoke all on public.posts from anon;
--   revoke update (visibility) on public.posts from authenticated;
--   alter table public.posts drop column visibility;

begin;

do $$
begin
  if to_regclass('public.posts') is null then
    raise exception 'public.posts is missing' using hint = 'Apply 20270107_posts.sql first.';
  end if;
end;
$$;

-- كل المنشورات الموجودة تصبح private، وكذلك أي منشور جديد: لا شيء يصبح عاماً دون اختيار صاحبه
alter table public.posts
  add column if not exists visibility text not null default 'private'
  constraint posts_visibility_check check (visibility in ('private', 'public'));

-- صاحب المنشور يغيّر الرؤية وحدها. المحتوى والصاحب والتاريخ لا تتغير بعد النشر
grant update (visibility) on public.posts to authenticated;

-- الزائر يقرأ المحتوى دون معرّف الصاحب. وRLS تحصره بالعام
grant select (client_id, kind, body, media_url, has_image, repost_clip, repost_post, visibility, created_at)
  on public.posts to anon;

-- سياسات 20270107 باقية كما هي: صاحب المنشور يقرأ منشوراته ويضيفها ويحذفها، الخاص منها والعام
drop policy if exists "users change own post visibility" on public.posts;
create policy "users change own post visibility" on public.posts
  for update to authenticated
  using (author_id = (select auth.uid()))
  with check (author_id = (select auth.uid()));

drop policy if exists "anyone reads public posts" on public.posts;
create policy "anyone reads public posts" on public.posts
  for select to anon, authenticated using (visibility = 'public');

commit;
