-- إكمال الحساب: الصورة وحالة الإكمال في profiles، ومكان الصور في Storage.
-- آمنة التكرار: إن كان العمودان موجودين مسبقاً فلا يتغيران. لا تمس جداول الرسائل.
-- مسودة للمراجعة: لا تُطبَّق على الإنتاج قبل موافقة المالك (AI_ENGINEER.md).
--
-- التراجع (يُبقي العمودين وبياناتهما والصور):
--   revoke update (avatar_url, onboarding_completed) on public.profiles from authenticated;
--   drop policy "users read own avatar" on storage.objects;
--   drop policy "users add own avatar" on storage.objects;
--   drop policy "users replace own avatar" on storage.objects;
--   drop policy "users delete own avatar" on storage.objects;

alter table public.profiles add column if not exists avatar_url text;
alter table public.profiles add column if not exists onboarding_completed boolean not null default false;

-- الهجرة 20261225 منحت تعديل الاسم والنبذة فقط، فيُرفض تحديث هذين العمودين دون هذا السطر.
-- سياسة RLS الحالية (id = auth.uid()) تحصر التعديل بصاحب الصف.
grant update (avatar_url, onboarding_completed) on public.profiles to authenticated;

-- صورة واحدة صغيرة لكل حساب، يقصّها المتصفح قبل الرفع. الحد هنا يمنع تجاوز الواجهة.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('avatars', 'avatars', true, 204800, array['image/jpeg'])
on conflict (id) do nothing;

drop policy if exists "users read own avatar" on storage.objects;
create policy "users read own avatar" on storage.objects
  for select to authenticated
  using (bucket_id = 'avatars' and name = (select auth.uid())::text || '/avatar.jpg');

drop policy if exists "users add own avatar" on storage.objects;
create policy "users add own avatar" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'avatars' and name = (select auth.uid())::text || '/avatar.jpg');

drop policy if exists "users replace own avatar" on storage.objects;
create policy "users replace own avatar" on storage.objects
  for update to authenticated
  using (bucket_id = 'avatars' and name = (select auth.uid())::text || '/avatar.jpg')
  with check (bucket_id = 'avatars' and name = (select auth.uid())::text || '/avatar.jpg');

drop policy if exists "users delete own avatar" on storage.objects;
create policy "users delete own avatar" on storage.objects
  for delete to authenticated
  using (bucket_id = 'avatars' and name = (select auth.uid())::text || '/avatar.jpg');
