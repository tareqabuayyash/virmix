-- عدّ مشاهدات مقاطع MixCut الجاهزة: مرة واحدة لكل حساب ولكل مقطع.
-- إضافة فقط: لا تغيّر mixcut_feed أو mixcut_cards أو السياسات أو أي دالة موجودة. views_count موجود ومعروض أصلاً.
-- مسودة للمراجعة: لا تُطبَّق على الإنتاج قبل موافقة المالك (AI_ENGINEER.md).
-- معاملة واحدة آمنة التكرار، بعد 20261226. تُطبَّق قبل نشر الواجهة أو بعده.
--
-- التراجع (يُبقي الأعداد الحالية):
--   drop function public.mixcut_record_view(uuid);
--   drop table private.mixcut_views;

begin;

do $$
begin
  if to_regclass('public.mixcuts') is null then
    raise exception 'public.mixcuts is missing' using hint = 'Apply 20261226_mixcut_schema.sql first.';
  end if;
end;
$$;

-- لمنع التكرار فقط. لا يقرؤه أي مستخدم، ولا صاحب المقطع، فلا يُعرف من شاهد ماذا
create table if not exists private.mixcut_views (
  mixcut_id uuid not null references public.mixcuts (id) on delete cascade,
  user_id   uuid not null references auth.users (id) on delete cascade,
  viewed_at timestamptz not null default now(),
  primary key (mixcut_id, user_id)
);

create index if not exists mixcut_views_user_idx on private.mixcut_views (user_id);

alter table private.mixcut_views enable row level security;
revoke all on private.mixcut_views from public, anon, authenticated;

-- المسجّلون فقط: لا وسيلة لتمييز زائر عن آخر، فالسماح له يتيح رفع العدد بلا حد.
-- تعيد true إن احتُسبت. التكرار والمقطع غير الجاهز يعيدان false بلا خطأ.
create or replace function public.mixcut_record_view(p_mixcut_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'not_authenticated' using errcode = 'PT401';
  end if;

  -- المفتاح الأساسي يحسم الطلبين المتزامنين: واحد فقط يُدرج فيزيد العدّاد
  insert into private.mixcut_views (mixcut_id, user_id)
  select m.id, auth.uid() from public.mixcuts m
  where m.id = p_mixcut_id and m.status = 'ready'
  on conflict do nothing;
  if not found then
    return false;
  end if;

  update public.mixcuts set views_count = views_count + 1 where id = p_mixcut_id;
  return true;
end;
$$;

revoke all on function public.mixcut_record_view(uuid) from public, anon, authenticated;
grant execute on function public.mixcut_record_view(uuid) to authenticated;

commit;
