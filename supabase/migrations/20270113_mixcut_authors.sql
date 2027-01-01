-- اسم ناشر المقطع وصورته، للمسجّلين.
-- مسودة للمراجعة: لا تُطبَّق على الإنتاج قبل موافقة المالك (AI_ENGINEER.md).
-- دالة قراءة واحدة آمنة التكرار، بعد 20270103. لا تغيّر جدولاً أو عرضاً أو سياسة RLS أو دالة موجودة.
--
-- انتبه: بعد تشغيلها يظهر الاسم على المقاطع المنشورة سابقاً أيضاً، لا على الجديدة وحدها.
-- لا تعيد معرّف الحساب أو البريد أو النبذة. الزائر مرفوض. من بينهما حظر في أي اتجاه، والمقطع غير المنشور أو المُزال: يغيب من الرد.
--
-- التراجع، وبعده يعود "مقطع من مجتمع VirMix":
--   drop function public.mixcut_authors(uuid[]);

begin;

do $$
begin
  if to_regclass('public.mixcuts') is null or to_regprocedure('private.is_blocked_between(uuid, uuid)') is null
     or not exists (select 1 from information_schema.columns
                    where table_schema = 'public' and table_name = 'profiles' and column_name = 'avatar_url') then
    raise exception 'mixcuts, profiles.avatar_url or private.is_blocked_between is missing'
      using hint = 'Apply 20261226, 20261227, 20261229 and 20270103 first.';
  end if;
end;
$$;

-- مقاطع معروفة المعرّف، حتى 50 في الطلب
create or replace function public.mixcut_authors(p_ids uuid[])
returns table (mixcut_id uuid, display_name text, avatar_url text)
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
    select m.id, f.display_name, f.avatar_url
    from public.mixcuts m join public.profiles f on f.id = m.user_id
    where m.id = any (p_ids) and m.status = 'ready'
      and not private.is_blocked_between(auth.uid(), m.user_id);
end;
$$;

revoke all on function public.mixcut_authors(uuid[]) from public, anon, authenticated;
grant execute on function public.mixcut_authors(uuid[]) to authenticated;

commit;
