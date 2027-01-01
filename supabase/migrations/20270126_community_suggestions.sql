-- مقترحات المجتمع: ترشيح بالنوع على الخادم، ودون من تربطك بهم علاقة أصلاً.
-- مسودة للمراجعة: لا تُطبَّق على الإنتاج قبل موافقة المالك (AI_ENGINEER.md).
-- معاملة واحدة آمنة التكرار، بعد 20270124. دالة واحدة وفهرس واحد: لا جدول ولا عمود ولا سياسة ولا تغيير في دالة أخرى.
--
-- الدالة تأخذ p_kind في آخر توقيعها، فالواجهة السابقة التي لا ترسله تبقى تعمل. تغيّر التوقيع يستلزم الحذف ثم الإنشاء:
-- نسختان باسم واحد تجعلان النداء دون p_kind ملتبساً عند PostgREST. والصلاحية بعدها كما كانت: للمسجّل وحده.
--
-- p_kind: all، أو friends (شخصي، ومن لم يختر نوعه: زره "إضافة صديق")، أو follow (تاجر ومنشئ وعلامة).
-- يُستبعد: أنا، والحظر في أي اتجاه، ومن أتابعه، وصديقي، ومن أرسلت إليه طلباً، ومن رُفض بيننا طلب. الطلب الوارد يبقى لأنه ينتظر رداً.
--
-- التراجع:
--   drop function public.get_community_suggestions(int, timestamptz, uuid, text);
--   drop index public.profiles_suggestions_kind_idx;
--   ثم أعد إنشاء get_community_suggestions وحدها، وصلاحيتها، من 20270124 (لا تُعد تشغيل الملف كله).

begin;

do $$
begin
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'profiles' and column_name = 'account_type')
     or to_regclass('public.profiles_suggestions_idx') is null then
    raise exception 'account types migration is missing' using hint = 'Apply 20270124 first.';
  end if;
end;
$$;

-- نص لا قيمة منطقية: إحصاءاته تُعرّف المخطِّط أي قسم نادر.
-- لكل قسم ترتيبه جاهزاً: قسم نادر بين ملايين لا يمسح الآخر. بلا العدّادات، فمتابِع جديد لا يكتب فيه
create index if not exists profiles_suggestions_kind_idx
  on public.profiles ((case when account_type in ('merchant', 'creator', 'brand') then 'follow' else 'friends' end), created_at desc, id desc) where onboarding_completed;

drop function if exists public.get_community_suggestions(int, timestamptz, uuid);

-- الرد كما كان: id مفتاح الملف العام، وfollowers_count من العمود المخزّن.
-- الصفحة التالية: p_cursor = created_at لآخر صف، وp_cursor_id = id له.
-- كل شرط استبعاد يبدأ من صفوف القارئ في فهرسه، فكلفته بعلاقاته هو لا بعدد المستخدمين.
-- force_custom_plan: الخطة تعرف القسم والحد الفعليين، فتقرأ من الفهرس وتتوقف
create or replace function public.get_community_suggestions(p_limit int default 20, p_cursor timestamptz default null, p_cursor_id uuid default null, p_kind text default 'all')
returns table (id uuid, display_name text, avatar_url text, account_type text, followers_count int, relation text, created_at timestamptz)
language plpgsql
volatile
security definer
set search_path = ''
set plan_cache_mode = force_custom_plan
as $$
declare
  v_viewer uuid := auth.uid();
  v_after  uuid;
  v_limit  int := least(greatest(coalesce(p_limit, 20), 1), 50);
begin
  if v_viewer is null then
    raise exception 'not_authenticated' using errcode = 'PT401';
  end if;
  if p_kind is null or p_kind not in ('all', 'friends', 'follow') then
    raise exception 'invalid_kind' using errcode = 'PT400';
  end if;
  select k.user_id into v_after from private.profile_keys k where k.key = p_cursor_id;
  v_after := coalesce(v_after, '00000000-0000-0000-0000-000000000000');
  return query
    with page as (
      select f.id as user_id, f.display_name, f.avatar_url, f.account_type, f.followers_count, f.created_at
      from public.profiles f
      where f.onboarding_completed and f.id <> v_viewer
        and (p_kind = 'all' or (case when f.account_type in ('merchant', 'creator', 'brand') then 'follow' else 'friends' end) = p_kind)
        and (p_cursor is null or (f.created_at, f.id) < (p_cursor, v_after))
        and not exists (select 1 from public.user_blocks b where b.blocker_id = v_viewer and b.blocked_id = f.id)
        and not exists (select 1 from public.user_blocks b where b.blocker_id = f.id and b.blocked_id = v_viewer)
        and not exists (select 1 from public.follows w where w.follower_id = v_viewer and w.following_id = f.id)
        and not exists (select 1 from public.friendships r where r.requester_id = v_viewer and r.addressee_id = f.id)
        and not exists (select 1 from public.friendships r where r.addressee_id = v_viewer and r.requester_id = f.id and r.status <> 'pending')
      order by f.created_at desc, f.id desc
      limit v_limit
    )
    select private.profile_key(p.user_id), p.display_name, p.avatar_url, p.account_type, p.followers_count,
      case when exists (select 1 from public.friendships r where r.addressee_id = v_viewer and r.requester_id = p.user_id and r.status = 'pending')
        then 'pending_received' else 'none' end,
      p.created_at
    from page p
    order by p.created_at desc, p.user_id desc;
end;
$$;

revoke all on function public.get_community_suggestions(int, timestamptz, uuid, text) from public, anon, authenticated;
grant execute on function public.get_community_suggestions(int, timestamptz, uuid, text) to authenticated;

commit;
