-- الملف العام لناشر المقطع، للزائر والمسجّل.
-- مسودة للمراجعة: لا تُطبَّق على الإنتاج قبل موافقة المالك (AI_ENGINEER.md).
-- معاملة واحدة آمنة التكرار، بعد 20270109. دوال قراءة فقط: لا تغيّر جدولاً أو عرضاً أو سياسة RLS، ولا الرؤية أو صور المجتمع أو التعليقات.
-- تحل محل mixcut_authors من 20270113 وتعمل دونها. لا تُعِد تشغيل 20270113 بعدها: يسحب القراءة من الزائر.
--
-- انتبه: بعد تشغيلها يرى أي زائر اسم كل ناشر مقطع جاهز وصورته ونبذته، للمقاطع السابقة أيضاً.
-- من حظره ناشر يستطيع رؤية ذلك إن خرج من حسابه: الخادم لا يعرف هوية الزائر.
--
-- لا تعيد أي دالة معرّف الحساب: معرّفه يكفي لبدء محادثة معه. الملف يُطلب بمقطع أو منشور لصاحبه.
--
-- التراجع (يعيد الأسماء للمسجّلين وحدهم):
--   drop function public.author_clips(uuid, uuid, timestamptz, uuid), public.author_profile(uuid, uuid), private.public_author(uuid, uuid);
--   revoke execute on function public.mixcut_authors(uuid[]) from anon;

begin;

do $$
begin
  if to_regclass('public.mixcut_cards') is null or to_regprocedure('private.hides_post(uuid, uuid)') is null
     or to_regprocedure('private.is_blocked_between(uuid, uuid)') is null
     or not exists (select 1 from information_schema.columns
                    where table_schema = 'public' and table_name = 'profiles' and column_name = 'avatar_url') then
    raise exception 'mixcut_cards, profiles.avatar_url or post protections are missing'
      using hint = 'Apply 20261226, 20261229, 20270108 and 20270109 first.';
  end if;
end;
$$;

-- أسماء ناشري مقاطع معروفة، حتى 50 في الطلب. من بينهما حظر يغيب من الرد
create or replace function public.mixcut_authors(p_ids uuid[])
returns table (mixcut_id uuid, display_name text, avatar_url text)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if cardinality(p_ids) > 50 then
    raise exception 'too_many_ids' using errcode = 'PT400';
  end if;
  return query
    select m.id, f.display_name, f.avatar_url
    from public.mixcuts m join public.profiles f on f.id = m.user_id
    where m.id = any (p_ids) and m.status = 'ready'
      and (auth.uid() is null or not private.is_blocked_between(auth.uid(), m.user_id));
end;
$$;

-- صاحب مقطع جاهز، أو منشور عام يحق للقارئ. المنشورات للمسجّلين وحدهم. null: غير موجود أو محجوب، دون تمييز
create or replace function private.public_author(p_mixcut_id uuid, p_post_id uuid)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select a.id
  from (
    select m.user_id as id from public.mixcuts m where m.id = p_mixcut_id and m.status = 'ready'
    union all
    select p.author_id from public.posts p
    where p_mixcut_id is null and p.id = p_post_id and auth.uid() is not null
      and p.visibility = 'public' and p.removed_at is null and not private.hides_post(p.id, p.author_id)
  ) a
  where auth.uid() is null or not private.is_blocked_between(auth.uid(), a.id)
  limit 1;
$$;

create or replace function public.author_profile(p_mixcut_id uuid default null, p_post_id uuid default null)
returns table (display_name text, avatar_url text, bio text)
language sql
stable
security definer
set search_path = ''
as $$
  select f.display_name, f.avatar_url, f.bio
  from public.profiles f where f.id = private.public_author(p_mixcut_id, p_post_id);
$$;

-- مقاطعه الجاهزة، الأحدث أولاً، 12 في كل مرة. p_before وp_before_id: آخر مقطع وصل
create or replace function public.author_clips(
  p_mixcut_id uuid default null, p_post_id uuid default null, p_before timestamptz default null, p_before_id uuid default null
)
returns setof public.mixcut_cards
language sql
stable
security definer
set search_path = ''
as $$
  select c.* from public.mixcut_cards c
  join public.mixcuts m on m.id = c.id and m.status = 'ready'
  where m.user_id = private.public_author(p_mixcut_id, p_post_id)
    and (p_before is null or (c.created_at, c.id) < (p_before, p_before_id))
  order by c.created_at desc, c.id desc
  limit 12;
$$;

revoke all on function
  private.public_author(uuid, uuid), public.mixcut_authors(uuid[]),
  public.author_profile(uuid, uuid), public.author_clips(uuid, uuid, timestamptz, uuid)
  from public, anon, authenticated;
grant execute on function
  public.mixcut_authors(uuid[]), public.author_profile(uuid, uuid), public.author_clips(uuid, uuid, timestamptz, uuid)
  to anon, authenticated;

commit;
