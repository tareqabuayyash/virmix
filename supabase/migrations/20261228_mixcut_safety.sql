-- الإبلاغ والحظر على مقاطع MixCut (9:16)، وتتبّع ملفات الفيديو بعد حذف أصحابها.
-- تُطبَّق فقط بعد 20261226_mixcut_schema.sql و20261227_safety_and_account_deletion.sql.
-- مسودة للمراجعة: لا تُطبَّق على الإنتاج قبل موافقة المالك (AI_ENGINEER.md).
--
-- التراجع:
--   drop policy "hide blocked creators" on public.mixcuts;
--   drop trigger queue_mixcut_media on public.mixcuts;
--   drop function public.report_mixcut(uuid, text), public.block_mixcut_creator(uuid);
--   drop function private.has_blocked_user(uuid), private.queue_mixcut_media();
--   drop table private.media_deletion_queue;

create function private.has_blocked_user(p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.user_blocks b where b.blocker_id = (select auth.uid()) and b.blocked_id = p_user_id
  );
$$;

-- تختفي مقاطع المحظور من التغذية وروابط المشاركة فوراً، دون تغيير mixcut_feed أو الواجهة
create policy "hide blocked creators" on public.mixcuts
  as restrictive for select to authenticated using (not private.has_blocked_user(user_id));

create function public.report_mixcut(p_mixcut_id uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_mixcut public.mixcuts;
begin
  if auth.uid() is null then
    raise exception 'not_authenticated' using errcode = 'PT401';
  end if;
  select * into v_mixcut from public.mixcuts m where m.id = p_mixcut_id and m.status = 'ready';
  if not found then
    raise exception 'mixcut_not_found' using errcode = 'PT404';
  end if;
  perform private.add_report('mixcut', v_mixcut.id, v_mixcut.user_id, p_reason,
    v_mixcut.provider || ':' || v_mixcut.video_ref || E'\n' || v_mixcut.caption);
end;
$$;

-- التغذية لا تكشف user_id، فيُحظر المنشئ عبر مقطعه
create function public.block_mixcut_creator(p_mixcut_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_creator uuid;
begin
  if auth.uid() is null then
    raise exception 'not_authenticated' using errcode = 'PT401';
  end if;
  select m.user_id into v_creator from public.mixcuts m where m.id = p_mixcut_id and m.status = 'ready';
  if not found then
    raise exception 'mixcut_not_found' using errcode = 'PT404';
  end if;
  perform public.block_user(v_creator);
end;
$$;

-- حذف السجل لا يحذف الملف لدى Bunny. تُسجَّل الملفات هنا كي تُحذف منه لاحقاً، دون هوية صاحبها.
create table private.media_deletion_queue (
  provider  text not null,
  video_ref text not null,
  queued_at timestamptz not null default now(),
  primary key (provider, video_ref)
);
alter table private.media_deletion_queue enable row level security;
revoke all on private.media_deletion_queue from public, anon, authenticated;

create function private.queue_mixcut_media()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.video_ref is not null then
    insert into private.media_deletion_queue (provider, video_ref)
    values (old.provider, old.video_ref) on conflict do nothing;
  end if;
  return null;
end;
$$;

create trigger queue_mixcut_media after delete on public.mixcuts
  for each row execute function private.queue_mixcut_media();

revoke all on function
  private.has_blocked_user(uuid), private.queue_mixcut_media(),
  public.report_mixcut(uuid, text), public.block_mixcut_creator(uuid)
  from public, anon, authenticated;
grant execute on function
  private.has_blocked_user(uuid), public.report_mixcut(uuid, text), public.block_mixcut_creator(uuid)
  to authenticated;
