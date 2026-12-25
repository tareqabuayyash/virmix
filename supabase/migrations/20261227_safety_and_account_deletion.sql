-- الإبلاغ والحظر وحذف الحساب ذاتياً.
-- تُطبَّق بعد 20261224 و20261225، ولا تحتاج هجرة MixCut. لا تعدّل دوالها أو سياساتها، بل تضيف قيوداً فوقها.
-- مسودة للمراجعة: لا تُطبَّق على الإنتاج قبل موافقة المالك (AI_ENGINEER.md).
--
-- التراجع (يحذف البلاغات وقوائم الحظر):
--   drop trigger reject_blocked_message on public.messages;
--   drop trigger reject_blocked_conversation on private.direct_conversations;
--   drop policy "hide blocked conversations" on public.conversations;
--   drop policy "hide blocked membership" on public.conversation_members;
--   drop policy "hide blocked messages" on public.messages;
--   drop function public.block_user(uuid), public.unblock_user(uuid), public.report_message(uuid, text), public.delete_my_account();
--   drop function private.reject_blocked_message(), private.reject_blocked_conversation();
--   drop function private.has_blocked_member(uuid), private.is_blocked_between(uuid, uuid);
--   drop function private.add_report(text, uuid, uuid, text, text);
--   drop table public.user_blocks, public.reports;

-- ---------- الجداول ----------

create table public.user_blocks (
  blocker_id uuid not null references auth.users (id) on delete cascade,
  blocked_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (blocker_id, blocked_id),
  check (blocker_id <> blocked_id)
);

create index user_blocks_blocked_idx on public.user_blocks (blocked_id);

-- البلاغ يبقى بعد حذف أي من الحسابين، لكن دون هوية صاحبه (set null).
create table public.reports (
  id               uuid primary key default gen_random_uuid(),
  reporter_id      uuid references auth.users (id) on delete set null,
  reported_user_id uuid references auth.users (id) on delete set null,
  target_type      text not null check (target_type in ('message', 'mixcut')),
  target_id        uuid not null,
  reason           text not null check (reason in ('spam', 'harassment', 'violence', 'sexual', 'minor_safety', 'other')),
  -- نص المحتوى وقت البلاغ، لأن صاحبه قد يحذفه قبل المراجعة
  snapshot         text not null check (char_length(snapshot) <= 2500),
  status           text not null default 'open' check (status in ('open', 'actioned', 'dismissed')),
  created_at       timestamptz not null default now(),
  constraint reports_once unique (reporter_id, target_type, target_id)
);

create index reports_queue_idx on public.reports (status, created_at);
create index reports_reported_idx on public.reports (reported_user_id);

-- ---------- RLS ----------

alter table public.user_blocks enable row level security;
alter table public.reports     enable row level security;

-- لا كتابة مباشرة. البلاغات لا يقرؤها أي مستخدم، ويراجعها المالك من لوحة Supabase.
revoke all on public.user_blocks, public.reports from public, anon, authenticated;
grant select on public.user_blocks to authenticated;

create policy "users read own blocks" on public.user_blocks
  for select to authenticated using (blocker_id = (select auth.uid()));

create function private.has_blocked_member(p_conversation_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.conversation_members m
    join public.user_blocks b on b.blocked_id = m.user_id
    where m.conversation_id = p_conversation_id and b.blocker_id = (select auth.uid())
  );
$$;

-- restrictive: تُضاف إلى سياسات العضوية الحالية ولا توسّعها.
-- تخفي عن الحاظر فقط. المحظور لا يرى أي علامة على حظره.
create policy "hide blocked conversations" on public.conversations
  as restrictive for select to authenticated using (not private.has_blocked_member(id));
create policy "hide blocked membership" on public.conversation_members
  as restrictive for select to authenticated using (not private.has_blocked_member(conversation_id));
create policy "hide blocked messages" on public.messages
  as restrictive for select to authenticated using (not private.has_blocked_member(conversation_id));

-- ---------- منع التواصل بعد الحظر، في الاتجاهين ----------

create function private.is_blocked_between(p_a uuid, p_b uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.user_blocks b
    where (b.blocker_id = p_a and b.blocked_id = p_b) or (b.blocker_id = p_b and b.blocked_id = p_a)
  );
$$;

-- trigger بدل تعديل send_message_idempotent، فيشمل أي مسار إرسال لاحق
create function private.reject_blocked_message()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (
    select 1 from public.conversation_members m
    where m.conversation_id = new.conversation_id and m.user_id <> new.sender_id
      and private.is_blocked_between(new.sender_id, m.user_id)
  ) then
    raise exception 'not_allowed' using errcode = 'PT403';
  end if;
  return new;
end;
$$;

create trigger reject_blocked_message before insert on public.messages
  for each row execute function private.reject_blocked_message();

create function private.reject_blocked_conversation()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if private.is_blocked_between(new.user_low, new.user_high) then
    raise exception 'not_allowed' using errcode = 'PT403';
  end if;
  return new;
end;
$$;

create trigger reject_blocked_conversation before insert on private.direct_conversations
  for each row execute function private.reject_blocked_conversation();

-- ---------- الحظر ----------

create function public.block_user(p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
begin
  if v_user is null then
    raise exception 'not_authenticated' using errcode = 'PT401';
  end if;
  if p_user_id is null or p_user_id = v_user then
    raise exception 'invalid_user' using errcode = 'PT400';
  end if;
  if not exists (select 1 from auth.users u where u.id = p_user_id) then
    raise exception 'user_not_found' using errcode = 'PT404';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('block_user:' || v_user::text, 0));
  if (select count(*) from public.user_blocks b
      where b.blocker_id = v_user and b.created_at > now() - interval '24 hours') >= 100 then
    raise exception 'rate_limited' using errcode = 'PT429';
  end if;
  insert into public.user_blocks (blocker_id, blocked_id) values (v_user, p_user_id) on conflict do nothing;
end;
$$;

create function public.unblock_user(p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'not_authenticated' using errcode = 'PT401';
  end if;
  delete from public.user_blocks b where b.blocker_id = auth.uid() and b.blocked_id = p_user_id;
end;
$$;

-- ---------- الإبلاغ ----------

-- مشتركة بين أنواع البلاغات. تأخذ هوية المُبلِّغ من الجلسة، والحد 20 بلاغاً يومياً.
create function private.add_report(
  p_target_type text, p_target_id uuid, p_reported_user_id uuid, p_reason text, p_snapshot text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
begin
  if p_reason is null or p_reason not in ('spam', 'harassment', 'violence', 'sexual', 'minor_safety', 'other') then
    raise exception 'invalid_reason' using errcode = 'PT400';
  end if;
  if p_reported_user_id = v_user then
    raise exception 'own_content' using errcode = 'PT400';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('report:' || v_user::text, 0));
  -- إعادة المحاولة لا تكرر البلاغ ولا تستهلك الحد
  if exists (select 1 from public.reports r
             where r.reporter_id = v_user and r.target_type = p_target_type and r.target_id = p_target_id) then
    return;
  end if;
  if (select count(*) from public.reports r
      where r.reporter_id = v_user and r.created_at > now() - interval '24 hours') >= 20 then
    raise exception 'rate_limited' using errcode = 'PT429';
  end if;

  insert into public.reports (reporter_id, reported_user_id, target_type, target_id, reason, snapshot)
  values (v_user, p_reported_user_id, p_target_type, p_target_id, p_reason, p_snapshot);
end;
$$;

create function public.report_message(p_message_id uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_message public.messages;
begin
  if auth.uid() is null then
    raise exception 'not_authenticated' using errcode = 'PT401';
  end if;
  select * into v_message from public.messages m where m.id = p_message_id;
  -- الرد نفسه للرسالة غير الموجودة ولرسالة محادثة أخرى، فلا يُكشف وجودها
  if not found or not private.is_conversation_member(v_message.conversation_id) then
    raise exception 'message_not_found' using errcode = 'PT404';
  end if;
  perform private.add_report('message', v_message.id, v_message.sender_id, p_reason, v_message.body);
end;
$$;

-- ---------- حذف الحساب ----------

-- يحذف حساب المستدعي وحده. الحذف المتسلسل يشمل: الملف الشخصي، والرسائل المرسلة، والعضويات، والحظر.
-- يشترط دخولاً خلال آخر 10 دقائق، فجلسة مفتوحة أو مسروقة لا تكفي وحدها.
create function public.delete_my_account()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user       uuid := auth.uid();
  v_last_login bigint;
begin
  if v_user is null then
    raise exception 'not_authenticated' using errcode = 'PT401';
  end if;

  -- amr يضعه Supabase Auth في رمز الجلسة، ووقته لا يتغير عند تجديدها
  select max((entry ->> 'timestamp')::bigint) into v_last_login
  from jsonb_array_elements(coalesce(
    nullif(current_setting('request.jwt.claims', true), '')::jsonb -> 'amr', '[]'::jsonb
  )) as entry;
  if v_last_login is null or v_last_login < extract(epoch from now()) - 600 then
    raise exception 'reauthentication_required' using errcode = 'PT403';
  end if;

  delete from auth.users where id = v_user;
end;
$$;

-- ---------- صلاحيات الدوال ----------

revoke all on function
  private.has_blocked_member(uuid), private.is_blocked_between(uuid, uuid),
  private.reject_blocked_message(), private.reject_blocked_conversation(),
  private.add_report(text, uuid, uuid, text, text),
  public.block_user(uuid), public.unblock_user(uuid), public.report_message(uuid, text), public.delete_my_account()
  from public, anon, authenticated;

grant execute on function
  private.has_blocked_member(uuid),
  public.block_user(uuid), public.unblock_user(uuid), public.report_message(uuid, text), public.delete_my_account()
  to authenticated;
