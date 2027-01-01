-- فهارس البحث عن الحسابات بالاسم الظاهر واسم المستخدم. قبلها يمسح كل بحث جدول profiles كله.
-- مسودة للمراجعة: لا تُطبَّق على الإنتاج قبل موافقة المالك (AI_ENGINEER.md).
-- معاملة واحدة آمنة التكرار، بعد 20270115. لا جدول ولا عمود ولا سياسة ولا إضافة (extension).
--
-- الفهرس وحده لا يكفي: search_people كانت تبحث بـ strpos، ولا فهرس يخدمها. فتُعاد كتابة جسمها بالتوقيع والرد والصلاحيات نفسها.
-- search_posts وsearch_clips لا تتغيران.
--
-- كيف: المطابق تماماً ثم البادئ بالكلمة من فهرس مرتب. وإن لم يكتمل 20 فالمحتوي عليها من فهرس أزواج الحروف.
-- أزواج لا ثلاثيات (pg_trgm): أقصر بحث مسموح حرفان.
-- الفرق الوحيد في النتائج: إن زاد المحتوون على 200 تُرتَّب 200 منهم لا كلهم. وإن زاد البادئون على 20 يُختارون بترتيب الكتابة الموحدة.
--
-- ينشئ الفهارس داخل المعاملة، فتتوقف الكتابة في profiles وusernames حتى تنتهي.
--
-- التراجع:
--   أعد إنشاء public.search_people وحدها من 20270115 (لا تُعد تشغيل الملف كله)، ثم:
--   drop index public.profiles_search_name_idx, public.profiles_search_grams_idx, public.usernames_search_prefix_idx, public.usernames_search_grams_idx;
--   drop function private.search_grams(text);

begin;

do $$
begin
  if to_regprocedure('public.search_people(text)') is null or to_regprocedure('private.normalize_search(text)') is null then
    raise exception 'search_people is missing' using hint = 'Apply 20270115 first.';
  end if;
end;
$$;

-- "أحمد" ← {اح، حم، مد}، بالكتابة الموحدة نفسها
-- security definer: تعبير الفهرس يُحسب بصلاحية من يكتب الصف، وservice_role لا يدخل المخطط private. دونها يفشل كل تعديل منه على profiles
create or replace function private.search_grams(p_text text)
returns text[]
language sql
immutable
parallel safe
security definer
set search_path = ''
as $$
  select coalesce(array_agg(distinct substr(n.t, i, 2)), '{}')
  from (select private.normalize_search(p_text) as t) n, generate_series(1, char_length(n.t) - 1) i;
$$;
revoke all on function private.search_grams(text) from public, anon, authenticated;
-- لمن يكتب الصف: صاحب الملف عند تغيير اسمه، والخادم عند تغيير نوع الحساب. دالتا نص فقط، لا تقرآن جدولاً
grant execute on function private.search_grams(text), private.normalize_search(text) to authenticated, service_role;

create index if not exists profiles_search_name_idx
  on public.profiles ((private.normalize_search(display_name)) collate "C", display_name, id) where onboarding_completed;
create index if not exists profiles_search_grams_idx
  on public.profiles using gin ((private.search_grams(display_name))) where onboarding_completed;
create index if not exists usernames_search_prefix_idx on public.usernames (username collate "C");
create index if not exists usernames_search_grams_idx on public.usernames using gin ((private.search_grams(username)));

create or replace function public.search_people(p_query text)
returns table (profile_key uuid, display_name text, username text, avatar_url text)
language plpgsql
volatile
security definer
set search_path = ''
set plan_cache_mode = force_custom_plan
as $$
declare
  v_viewer uuid := auth.uid();
  v_query  text := private.normalize_search(regexp_replace(left(p_query, 50), '^\s*@', ''));
  -- بعد كل ما يبدأ بالكلمة، في الترتيب الثنائي
  v_end    text := v_query || chr(1114111);
  v_hidden uuid[];
  v_ids    uuid[];
begin
  if v_viewer is null then
    raise exception 'not_authenticated' using errcode = 'PT401';
  end if;
  if char_length(v_query) < 2 then
    return;
  end if;
  perform private.count_search();

  -- المحظورون في الاتجاهين، مرة واحدة
  v_hidden := array(select b.blocked_id from public.user_blocks b where b.blocker_id = v_viewer
                    union select b.blocker_id from public.user_blocks b where b.blocked_id = v_viewer);

  v_ids := array(
    (select f.id from public.usernames u join public.profiles f on f.id = u.user_id
     where u.username = v_query and f.onboarding_completed and f.id <> all (v_hidden))
    union
    (select f.id from public.profiles f
     where f.onboarding_completed and private.normalize_search(f.display_name) collate "C" = v_query and f.id <> all (v_hidden)
     order by f.display_name, f.id limit 20)
    union
    (select f.id from public.profiles f
     where f.onboarding_completed and f.id <> all (v_hidden)
       and private.normalize_search(f.display_name) collate "C" >= v_query and private.normalize_search(f.display_name) collate "C" < v_end
     order by private.normalize_search(f.display_name) collate "C", f.display_name, f.id limit 20)
    union
    (select f.id from public.usernames u join public.profiles f on f.id = u.user_id
     where u.username collate "C" >= v_query and u.username collate "C" < v_end and f.onboarding_completed and f.id <> all (v_hidden)
     order by u.username collate "C" limit 20)
  );

  if cardinality(v_ids) < 20 then
    v_ids := v_ids || array(
      select f.id from public.profiles f
      where f.onboarding_completed and private.search_grams(f.display_name) @> private.search_grams(v_query)
        and strpos(private.normalize_search(f.display_name), v_query) > 0 and f.id <> all (v_hidden)
      limit 200
    ) || array(
      select f.id from public.usernames u join public.profiles f on f.id = u.user_id
      where private.search_grams(u.username) @> private.search_grams(v_query) and strpos(u.username, v_query) > 0
        and f.onboarding_completed and f.id <> all (v_hidden)
      limit 200
    );
  end if;

  return query
    with found as (
      select f.id, f.display_name as shown, u.username as handle, f.avatar_url as photo,
        case when u.username = v_query then 0
             when private.normalize_search(f.display_name) = v_query then 1
             when starts_with(u.username, v_query) or starts_with(private.normalize_search(f.display_name), v_query) then 2
             else 3 end as place
      from public.profiles f left join public.usernames u on u.user_id = f.id
      where f.id = any (v_ids)
      order by place, f.display_name, f.id
      limit 20
    )
    select private.profile_key(w.id), w.shown, w.handle, w.photo from found w order by w.place, w.shown, w.id;
end;
$$;

commit;
