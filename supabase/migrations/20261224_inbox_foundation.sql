-- أساس صندوق الرسائل: نص خاص فقط. لا وسائط ولا صوت ولا Realtime.
-- مسودة للمراجعة: لا تُطبَّق على الإنتاج قبل موافقة المالك (AI_ENGINEER.md).
--
-- التراجع (يحذف كل الرسائل):
--   drop function public.send_message_idempotent(uuid, text, uuid);
--   drop table public.messages, public.conversation_members, public.conversations;
--   drop function private.is_conversation_member(uuid);

create schema if not exists private;

-- ---------- الجداول ----------

create table public.conversations (
  id              uuid primary key default gen_random_uuid(),
  created_by      uuid references auth.users (id) on delete set null,
  created_at      timestamptz not null default now(),
  last_message_at timestamptz not null default now()
);

create table public.conversation_members (
  conversation_id uuid not null references public.conversations (id) on delete cascade,
  user_id         uuid not null references auth.users (id) on delete cascade,
  joined_at       timestamptz not null default now(),
  primary key (conversation_id, user_id)
);

create table public.messages (
  id              uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations (id) on delete cascade,
  sender_id       uuid not null references auth.users (id) on delete cascade,
  body            text not null check (body ~ '\S' and char_length(body) <= 2000),
  idempotency_key uuid not null,
  created_at      timestamptz not null default now(),
  constraint messages_sender_idempotency_key unique (sender_id, idempotency_key)
);

-- ---------- الفهارس ----------

create index conversations_last_message_idx on public.conversations (last_message_at desc, id desc);
create index conversation_members_user_idx  on public.conversation_members (user_id);
create index messages_cursor_idx            on public.messages (conversation_id, created_at desc, id desc);
create index messages_rate_limit_idx        on public.messages (sender_id, created_at desc);

-- ---------- الصلاحيات وRLS ----------

-- security definer كي لا تستدعي سياسة conversation_members نفسها بلا نهاية
create function private.is_conversation_member(p_conversation_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.conversation_members m
    where m.conversation_id = p_conversation_id and m.user_id = (select auth.uid())
  );
$$;

revoke all on function private.is_conversation_member(uuid) from public;
grant usage on schema private to authenticated;
grant execute on function private.is_conversation_member(uuid) to authenticated;

alter table public.conversations        enable row level security;
alter table public.conversation_members enable row level security;
alter table public.messages             enable row level security;

-- قراءة فقط للمشاركين. لا كتابة مباشرة: الإرسال عبر الدالة أدناه، وإنشاء المحادثات من الخادم.
revoke all on public.conversations, public.conversation_members, public.messages from anon, authenticated;
grant select on public.conversations, public.conversation_members, public.messages to authenticated;

create policy "members read conversations" on public.conversations
  for select to authenticated using (private.is_conversation_member(id));

create policy "members read membership" on public.conversation_members
  for select to authenticated using (private.is_conversation_member(conversation_id));

create policy "members read messages" on public.messages
  for select to authenticated using (private.is_conversation_member(conversation_id));

-- ---------- الإرسال دون تكرار ----------

-- المفتاح نفسه يعيد الرسالة الموجودة. رموز PTxxx يحوّلها PostgREST إلى حالة HTTP المقابلة.
create function public.send_message_idempotent(
  p_conversation_id uuid,
  p_body            text,
  p_idempotency_key uuid
)
returns public.messages
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user    uuid := auth.uid();
  v_message public.messages;
  v_now     timestamptz;
begin
  if v_user is null then
    raise exception 'not_authenticated' using errcode = 'PT401';
  end if;
  if not private.is_conversation_member(p_conversation_id) then
    raise exception 'not_a_member' using errcode = 'PT403';
  end if;

  -- طلبات المستخدم الواحد بالتتابع: يمنع السباق على المفتاح وعلى حد الإرسال
  perform pg_advisory_xact_lock(hashtextextended('send_message:' || v_user::text, 0));

  select * into v_message from public.messages m
  where m.sender_id = v_user and m.idempotency_key = p_idempotency_key;

  if found then
    if v_message.conversation_id <> p_conversation_id or v_message.body is distinct from p_body then
      raise exception 'idempotency_key_reused' using errcode = 'PT409';
    end if;
    return v_message;
  end if;

  if (select count(*) from public.messages m
      where m.sender_id = v_user and m.created_at > clock_timestamp() - interval '1 minute') >= 30 then
    raise exception 'rate_limited' using errcode = 'PT429';
  end if;

  -- قفل صف المحادثة يجعل ترتيب created_at مطابقاً لترتيب الحفظ
  update public.conversations c
  set last_message_at = greatest(c.last_message_at, clock_timestamp())
  where c.id = p_conversation_id
  returning c.last_message_at into v_now;

  insert into public.messages (conversation_id, sender_id, body, idempotency_key, created_at)
  values (p_conversation_id, v_user, p_body, p_idempotency_key, v_now)
  returning * into v_message;

  return v_message;
end;
$$;

revoke all on function public.send_message_idempotent(uuid, text, uuid) from public, anon;
grant execute on function public.send_message_idempotent(uuid, text, uuid) to authenticated;
