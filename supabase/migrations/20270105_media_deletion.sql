-- حذف ملفات الفيديو من Cloudflare بعد إزالة المقطع أو حذف الحساب، عبر private.media_deletion_queue.
-- إضافة فقط: لا تحذف صفوفاً أو أعمدة، ولا تغيّر السياسات أو mixcut_apply_webhook أو أي دالة موجودة.
-- مسودة للمراجعة: لا تُطبَّق على الإنتاج قبل موافقة المالك (AI_ENGINEER.md).
-- معاملة واحدة آمنة التكرار، بعد 20270101 و20270102.
--
-- تنبيه: المقاطع المُزالة سابقاً تدخل الطابور هنا، فتُحذف ملفاتها نهائياً عند أول تشغيل للمعالج.
-- استعد ما تريد الاحتفاظ به قبل التطبيق.
--
-- التراجع (لا يستعيد ملفاً حُذف من Cloudflare):
--   drop trigger queue_removed_media on public.mixcuts;
--   drop function private.queue_removed_media();
--   drop function public.mixcut_claim_media_deletions(int), public.mixcut_finish_media_deletion(text, text);
--   أعمدة الطابور الجديدة لا تضر إن بقيت.

begin;

do $$
begin
  if to_regclass('private.media_deletion_queue') is null
     or to_regprocedure('private.has_reported_mixcut(uuid)') is null
     or to_regprocedure('public.mixcut_set_video(uuid, text)') is null then
    raise exception 'MixCut migrations are missing' using hint = 'Apply 20261226, 20261228, 20270101 and 20270102 first.';
  end if;
end;
$$;

-- الصف المكتمل يبقى بلا هوية صاحبه: يثبت أن الملف حُذف، ويمنع استعادة مقطع بلا ملف
alter table private.media_deletion_queue
  add column if not exists attempts        int not null default 0,
  add column if not exists next_attempt_at timestamptz not null default now(),
  add column if not exists last_error      text,
  add column if not exists deleted_at      timestamptz;

create index if not exists media_deletion_queue_due_idx
  on private.media_deletion_queue (next_attempt_at) where deleted_at is null;

-- ---------- إزالة مقطع ----------

create or replace function private.queue_removed_media()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status = 'removed' and old.status <> 'removed' and new.video_ref is not null then
    insert into private.media_deletion_queue (provider, video_ref)
    values (new.provider, new.video_ref) on conflict do nothing;
  elsif old.status in ('removed', 'failed') and new.status in ('processing', 'ready') then
    -- الاستعادة ممكنة قبل أول محاولة حذف فقط، وإلا ظهر مقطع بلا ملف
    delete from private.media_deletion_queue q
    where q.provider = old.provider and q.video_ref = old.video_ref and q.attempts = 0 and q.deleted_at is null;
    if exists (select 1 from private.media_deletion_queue q where q.provider = old.provider and q.video_ref = old.video_ref) then
      raise exception 'media_deletion_started' using errcode = 'PT409';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists queue_removed_media on public.mixcuts;
create trigger queue_removed_media before update of status on public.mixcuts
  for each row execute function private.queue_removed_media();

insert into private.media_deletion_queue (provider, video_ref)
select m.provider, m.video_ref from public.mixcuts m
where m.status = 'removed' and m.video_ref is not null
on conflict do nothing;

-- ---------- معالجة الطابور ----------

-- يحجز المستحق ويؤجل محاولته التالية في الخطوة نفسها: معالج توقف في منتصفه تُعاد عناصره وحدها.
-- التأجيل 5 دقائق ثم يتضاعف حتى يوم، دون حد للمحاولات: ملف لم يُحذف لا يُنسى.
create or replace function public.mixcut_claim_media_deletions(p_limit int default 10)
returns setof text
language sql
volatile
security definer
set search_path = ''
as $$
  update private.media_deletion_queue q
  set attempts = q.attempts + 1,
      next_attempt_at = now() + least(interval '5 minutes' * power(2, least(q.attempts, 9)), interval '1 day')
  where (q.provider, q.video_ref) in (
    select d.provider, d.video_ref
    from private.media_deletion_queue d
    where d.deleted_at is null and d.next_attempt_at <= now()
      and d.provider = 'cloudflare' and d.video_ref ~ '^[0-9a-f]{32}$'
      -- شبكة أمان: ملف مقطع قائم لا يُحذف مهما كان سبب وجوده هنا
      and not exists (
        select 1 from public.mixcuts m
        where m.provider = d.provider and m.video_ref = d.video_ref and m.status in ('processing', 'ready')
      )
    order by d.next_attempt_at
    limit least(greatest(coalesce(p_limit, 10), 1), 50)
    for update skip locked
  )
  returning q.video_ref;
$$;

-- p_error فارغ: حُذف الملف، أو لم يكن موجوداً أصلاً
create or replace function public.mixcut_finish_media_deletion(p_video_ref text, p_error text default null)
returns void
language sql
volatile
security definer
set search_path = ''
as $$
  update private.media_deletion_queue q
  set deleted_at = case when p_error is null then now() end,
      last_error = left(p_error, 100)
  where q.provider = 'cloudflare' and q.video_ref = p_video_ref and q.deleted_at is null;
$$;

revoke all on function
  private.queue_removed_media(), public.mixcut_claim_media_deletions(int), public.mixcut_finish_media_deletion(text, text)
  from public, anon, authenticated;
grant execute on function public.mixcut_claim_media_deletions(int), public.mixcut_finish_media_deletion(text, text) to service_role;

commit;
