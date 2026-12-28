-- MixCut على Cloudflare Stream وحده.
-- لا تمس RLS أو profiles أو الرسائل، ولا تغيّر المقاطع الموجودة: مقاطع المصدر السابق تبقى مسجّلة ولا تُعرض.
-- مسودة للمراجعة: لا تُطبَّق على الإنتاج قبل موافقة المالك (AI_ENGINEER.md).
-- معاملة واحدة آمنة التكرار، بعد 20261226. تُطبَّق مع نشر الدالة نفسها، فالدالة السابقة لا تعمل بعدها.
--
-- التراجع:
--   drop function public.mixcut_set_video(uuid, text);
--   alter table public.mixcuts alter column provider set default 'bunny';
--   ثم أعد إنشاء mixcut_attach_video وصلاحيتها كما في 20261226.

begin;

do $$
begin
  if to_regclass('public.mixcuts') is null then
    raise exception 'public.mixcuts is missing' using hint = 'Apply 20261226_mixcut_schema.sql first.';
  end if;
end;
$$;

alter table public.mixcuts alter column provider set default 'cloudflare';

-- الجودة يختارها المشغل من HLS، فلا دقة ثابتة لكل مقطع. العمود rendition يبقى للمقاطع القديمة
alter table public.mixcuts drop constraint if exists mixcuts_ready_is_playable;
alter table public.mixcuts add constraint mixcuts_ready_is_playable check (status <> 'ready' or video_ref is not null);

-- رابط الرفع يُستخدم مرة، فالمحاولة الجديدة تستبدل الفيديو ما دام المقطع قيد المعالجة. تعيد المرجع السابق ليُحذف.
create or replace function public.mixcut_set_video(p_id uuid, p_video_ref text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.mixcuts;
begin
  select * into v_row from public.mixcuts m where m.id = p_id for update;
  if not found or v_row.status <> 'processing' then
    raise exception 'upload_already_finished' using errcode = 'PT409';
  end if;
  update public.mixcuts set video_ref = p_video_ref, provider = 'cloudflare' where id = p_id;
  return v_row.video_ref;
end;
$$;

revoke all on function public.mixcut_set_video(uuid, text) from public, anon, authenticated;
grant execute on function public.mixcut_set_video(uuid, text) to service_role;

drop function if exists public.mixcut_attach_video(uuid, text);

commit;
