-- الغلاف في الحساب: عمود cover_url في profiles، ومجلد covers مستقل في Storage.
-- وافق المالك صراحةً على تعديل profiles لهذا الغرض. لا تمس مجلد avatars أو سياساته، ولا جداول الرسائل.
-- مسودة للمراجعة: لا تُطبَّق على الإنتاج قبل موافقة المالك (AI_ENGINEER.md).
-- معاملة واحدة آمنة التكرار، بعد 20261225. تُطبَّق قبل نشر الواجهة أو بعده.
--
-- التراجع (يُبقي العمود والصور؛ حذف العمود يفقد روابط الأغلفة):
--   revoke update (cover_url) on public.profiles from authenticated;
--   drop policy "users read own cover" on storage.objects;
--   drop policy "users add own cover" on storage.objects;
--   drop policy "users replace own cover" on storage.objects;
--   drop policy "users delete own cover" on storage.objects;

begin;

do $$
begin
  if to_regclass('public.profiles') is null then
    raise exception 'public.profiles is missing'
      using hint = 'Apply 20261225_profiles_and_direct_conversations.sql first.';
  end if;
end;
$$;

alter table public.profiles add column if not exists cover_url text;

-- 20261225 تمنح UPDATE على أعمدة محددة، فيحتاج العمود الجديد منحة. لو كانت المنحة على الجدول كله لا يُضاف شيء.
-- سياسة RLS الحالية (id = auth.uid()) تحصر التعديل بصاحب الصف.
do $$
begin
  if not has_table_privilege('authenticated', 'public.profiles', 'UPDATE') then
    grant update (cover_url) on public.profiles to authenticated;
  end if;
end;
$$;

-- مجلد منفصل كي لا تتغير حدود avatars. الصورة 1200×400 يقصّها المتصفح قبل الرفع.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('covers', 'covers', true, 1048576, array['image/jpeg'])
on conflict (id) do nothing;

drop policy if exists "users read own cover" on storage.objects;
create policy "users read own cover" on storage.objects
  for select to authenticated
  using (bucket_id = 'covers' and name = (select auth.uid())::text || '/cover.jpg');

drop policy if exists "users add own cover" on storage.objects;
create policy "users add own cover" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'covers' and name = (select auth.uid())::text || '/cover.jpg');

drop policy if exists "users replace own cover" on storage.objects;
create policy "users replace own cover" on storage.objects
  for update to authenticated
  using (bucket_id = 'covers' and name = (select auth.uid())::text || '/cover.jpg')
  with check (bucket_id = 'covers' and name = (select auth.uid())::text || '/cover.jpg');

drop policy if exists "users delete own cover" on storage.objects;
create policy "users delete own cover" on storage.objects
  for delete to authenticated
  using (bucket_id = 'covers' and name = (select auth.uid())::text || '/cover.jpg');

commit;
