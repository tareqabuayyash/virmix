-- تحليلات صاحب الحساب: مجاميع فترة والفترة السابقة لها، لمقاطعه ومتابعيه هو فقط.
-- إضافة فقط: دالة قراءة واحدة. لا تغيّر جداول أو سياسات أو دوال موجودة، ولا تمس الرسائل أو profiles.
-- مسودة للمراجعة: لا تُطبَّق على الإنتاج قبل موافقة المالك (AI_ENGINEER.md).
-- معاملة واحدة آمنة التكرار، بعد 20270103 و20270104. دونها تعرض الواجهة الأعداد الإجمالية.
--
-- التراجع:
--   drop function public.creator_analytics(timestamptz, int);

begin;

do $$
begin
  if to_regclass('public.follows') is null or to_regclass('private.mixcut_views') is null then
    raise exception 'analytics sources are missing' using hint = 'Apply 20270103 and 20270104 first.';
  end if;
end;
$$;

-- الفترة [p_since, الآن)، والسابقة هي نفسها مزاحة p_days يوماً: "اليوم" يُقارن بالأمس حتى الساعة نفسها.
-- p_since من المتصفح لأن بداية اليوم تتبع توقيت المستخدم. أعداد فقط: لا هوية من شاهد أو أعجب.
-- من ألغى المتابعة أو الإعجاب لا أثر له في الجداول، فيُحسب من بقي.
create or replace function public.creator_analytics(p_since timestamptz, p_days int)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_user  uuid := auth.uid();
  v_shift interval;
  v_from  timestamptz;
  v_result jsonb;
begin
  if v_user is null then
    raise exception 'not_authenticated' using errcode = 'PT401';
  end if;
  if p_days is null or p_days not between 1 and 90
     or p_since is null or p_since < now() - interval '91 days' or p_since > now() + interval '1 day' then
    raise exception 'invalid_period' using errcode = 'PT400';
  end if;
  v_shift := make_interval(days => p_days);
  v_from := p_since - v_shift;

  with events as (
    select 'views' as kind, v.viewed_at as at
    from public.mixcuts m join private.mixcut_views v on v.mixcut_id = m.id
    where m.user_id = v_user and v.viewed_at >= v_from
    union all
    select 'engagement', l.created_at
    from public.mixcuts m join public.mixcut_likes l on l.mixcut_id = m.id
    where m.user_id = v_user and l.created_at >= v_from
    union all
    select 'followers', f.created_at
    from public.follows f
    where f.following_id = v_user and f.created_at >= v_from
  )
  select jsonb_object_agg(k.kind, jsonb_build_object(
    'current',  (select count(*) from events e where e.kind = k.kind and e.at >= p_since),
    'previous', (select count(*) from events e where e.kind = k.kind and e.at < least(p_since, now() - v_shift))
  )) into v_result
  from unnest(array['views', 'engagement', 'followers']) as k(kind);
  return v_result;
end;
$$;

revoke all on function public.creator_analytics(timestamptz, int) from public, anon, authenticated;
grant execute on function public.creator_analytics(timestamptz, int) to authenticated;

commit;
