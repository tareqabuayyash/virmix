-- صور المنشورات العامة للمسجّلين. المجلد post-images يبقى خاصاً: لا رابط عام، ولا قراءة للزائر.
-- مسودة للمراجعة: لا تُطبَّق على الإنتاج قبل موافقة المالك (AI_ENGINEER.md).
-- معاملة واحدة آمنة التكرار، بعد 20270110 مباشرة وفي الجلسة نفسها.
-- تضيف سياسة قراءة واحدة على storage.objects لهذا المجلد وحده. لا تغيّر أي سياسة موجودة،
-- ولا الرفع أو الحذف، ولا avatars أو covers، ولا جدول posts.
--
-- التراجع (تعود الصور لأصحابها وحدهم):
--   drop policy "members read public post images" on storage.objects;

begin;

do $$
begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'posts' and policyname = 'visitors read no posts') then
    raise exception 'post protections are missing' using hint = 'Apply 20270108, 20270109 and 20270110 first.';
  end if;
end;
$$;

-- الاستعلام الداخلي يمر بسياسات posts بصلاحيات القارئ نفسه: الخاص والمُزال ومن بينهما حظر وما أبلغ عنه
-- لا يظهر فيه، فلا تُقرأ صورته. ومن يقرأ المنشور وحده يقرأ صورته، دون نسخة ثانية من القواعد هنا.
-- case قبل التحويل: اسم ملف بشكل آخر لا يوقف قراءة بقية المجلدات بخطأ.
drop policy if exists "members read public post images" on storage.objects;
create policy "members read public post images" on storage.objects
  for select to authenticated
  using (bucket_id = 'post-images' and exists (
    select 1 from public.posts p
    where p.author_id = case
        when objects.name ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/p-[0-9]{13}\.jpg$'
        then split_part(objects.name, '/', 1)::uuid end
      and p.client_id = split_part(split_part(objects.name, '/', 2), '.', 1)
      and p.visibility = 'public' and p.has_image
  ));

commit;
