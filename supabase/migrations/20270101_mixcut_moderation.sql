-- إشراف MixCut: حالة removed لمقطع أزاله فريق VirMix، وإخفاء المقطع عمّن أبلغ عنه.
-- لا تمس جداول الرسائل أو profiles أو Storage. تقرأ جدول reports ولا تغيّره.
-- مسودة للمراجعة: لا تُطبَّق على الإنتاج قبل موافقة المالك (AI_ENGINEER.md).
-- معاملة واحدة آمنة التكرار، بعد 20261226 و20261227 و20261228.
--
-- الإزالة والاستعادة من SQL Editor، والمعرّف في reports.target_id:
--   update public.mixcuts set status = 'removed' where id = 'MIXCUT_ID';
--   update public.mixcuts set status = 'ready' where id = 'MIXCUT_ID' and status = 'removed';
-- الإزالة تخفي المقطع ولا تحذف ملفه من Bunny. من يملك رابط الفيديو يفتحه حتى يُحذف هناك.
--
-- التراجع (بعد تحويل المُزال إلى failed كي لا يعود ظاهراً ولا يخالف القيد القديم):
--   update public.mixcuts set status = 'failed' where status = 'removed';
--   alter table public.mixcuts drop constraint mixcuts_status_check;
--   alter table public.mixcuts add constraint mixcuts_status_check check (status in ('processing', 'ready', 'failed'));
--   drop policy "hide reported mixcuts" on public.mixcuts;
--   drop function private.has_reported_mixcut(uuid);
--   ثم أعد إنشاء mixcut_apply_webhook كما في 20261226.

begin;

do $$
begin
  if to_regclass('public.mixcuts') is null then
    raise exception 'public.mixcuts is missing' using hint = 'Apply 20261226_mixcut_schema.sql first.';
  end if;
  if to_regprocedure('public.report_mixcut(uuid, text)') is null then
    raise exception 'public.report_mixcut() is missing' using hint = 'Apply 20261227 then 20261228 first.';
  end if;
end;
$$;

-- ---------- حالة removed ----------

-- التغذية والعرض mixcut_cards والسياسة العامة تشترط ready كلها، فالمُزال يختفي منها دون تعديلها
alter table public.mixcuts drop constraint if exists mixcuts_status_check;
alter table public.mixcuts add constraint mixcuts_status_check
  check (status in ('processing', 'ready', 'failed', 'removed'));

-- مطابقة لنسخة 20261226 عدا السطر الأخير من الشرط: حدث متأخر من Bunny لا يغيّر قرار الإزالة
create or replace function public.mixcut_apply_webhook(
  p_event_id text, p_provider text, p_video_ref text, p_status text,
  p_duration_sec int default null, p_rendition int default null
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_status not in ('ready', 'failed', 'deleted') then
    raise exception 'invalid_status' using errcode = 'PT400';
  end if;

  insert into public.webhook_events (event_id, provider) values (p_event_id, p_provider)
  on conflict (event_id) do nothing;
  if not found then
    return 'duplicate';
  end if;

  update public.mixcuts m
  set status = case when p_status = 'ready' then 'ready' else 'failed' end,
      duration_sec = coalesce(p_duration_sec, m.duration_sec),
      rendition = coalesce(p_rendition, m.rendition)
  where m.provider = p_provider and m.video_ref = p_video_ref
    -- الأحداث قد تصل بغير ترتيبها: الحالة النهائية لا يغيّرها إلا الحذف
    and (m.status = 'processing' or p_status = 'deleted')
    and m.status <> 'removed';
  return case when found then 'applied' else 'ignored' end;
end;
$$;

-- ---------- إخفاء ما أبلغ عنه المستخدم ----------

-- reports لا يقرؤه أي مستخدم، فتجيب الدالة عن بلاغات صاحب الجلسة وحده. الفهرس reports_once يغطيها.
create or replace function private.has_reported_mixcut(p_mixcut_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.reports r
    where r.reporter_id = (select auth.uid()) and r.target_type = 'mixcut' and r.target_id = p_mixcut_id
  );
$$;

revoke all on function private.has_reported_mixcut(uuid) from public, anon, authenticated;
grant execute on function private.has_reported_mixcut(uuid) to authenticated;

drop policy if exists "hide reported mixcuts" on public.mixcuts;
create policy "hide reported mixcuts" on public.mixcuts
  as restrictive for select to authenticated using (not private.has_reported_mixcut(id));

commit;
