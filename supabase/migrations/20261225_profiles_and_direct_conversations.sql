-- جدول profiles ومسار آمن لبدء محادثة بين شخصين (Issue #12).
-- تُطبَّق بعد 20261224_inbox_foundation.sql، ولا تغيّر جداوله أو سياساته أو send_message_idempotent.
-- مسودة للمراجعة: لا تُطبَّق على الإنتاج قبل موافقة المالك (AI_ENGINEER.md).
--
-- التراجع (يحذف الملفات الشخصية، ويبقي المحادثات والرسائل):
--   drop function public.start_direct_conversation(uuid);
--   drop table private.direct_conversations;
--   drop trigger create_profile_for_new_user on auth.users;
--   drop table public.profiles;
--   drop function private.create_profile(), private.touch_profile();

-- ---------- profiles ----------

create table public.profiles (
  id           uuid primary key references auth.users (id) on delete cascade,
  display_name text not null default 'مستخدم',
  bio          text not null default '',
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  constraint profiles_display_name_valid check (
    display_name ~ '\S' and char_length(display_name) <= 40
    -- محارف التحكم وقلب الاتجاه قد تُستخدم لانتحال اسم آخر
    and display_name !~ '[\u0001-\u001F\u007F\u202A-\u202E\u2066-\u2069]'
  ),
  constraint profiles_bio_valid check (char_length(bio) <= 120)
);

alter table public.profiles enable row level security;

-- المستخدم يقرأ صفّه ويعدّل الاسم والنبذة فقط. لا INSERT ولا DELETE من المتصفح.
revoke all on public.profiles from public, anon, authenticated;
grant select on public.profiles to authenticated;
grant update (display_name, bio) on public.profiles to authenticated;

create policy "users read own profile" on public.profiles
  for select to authenticated using (id = (select auth.uid()));

create policy "users update own profile" on public.profiles
  for update to authenticated using (id = (select auth.uid())) with check (id = (select auth.uid()));

create function private.touch_profile()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

create trigger touch_profile before update on public.profiles
  for each row execute function private.touch_profile();

-- الصف يُنشأ مع الحساب باسم افتراضي. لا يُشتق الاسم من البريد حفاظاً على الخصوصية.
create function private.create_profile()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id) values (new.id) on conflict (id) do nothing;
  return new;
end;
$$;

revoke all on function private.touch_profile(), private.create_profile() from public, anon, authenticated;

create trigger create_profile_for_new_user after insert on auth.users
  for each row execute function private.create_profile();

-- الحسابات الموجودة قبل هذه الهجرة
insert into public.profiles (id) select id from auth.users on conflict (id) do nothing;

-- ---------- بدء محادثة ----------

-- محادثة واحدة لكل شخصين أياً كان من بدأها. الجدول داخلي ولا يصل إليه المتصفح.
create table private.direct_conversations (
  user_low        uuid not null references auth.users (id) on delete cascade,
  user_high       uuid not null references auth.users (id) on delete cascade,
  conversation_id uuid not null unique references public.conversations (id) on delete cascade,
  created_by      uuid references auth.users (id) on delete set null,
  created_at      timestamptz not null default now(),
  primary key (user_low, user_high),
  check (user_low < user_high)
);

create index direct_conversations_rate_limit_idx on private.direct_conversations (created_by, created_at desc);

alter table private.direct_conversations enable row level security;
revoke all on private.direct_conversations from public, anon, authenticated;

-- المحادثات الثنائية الموجودة. إن تكررت لشخصين تُعتمد الأقدم.
insert into private.direct_conversations (user_low, user_high, conversation_id, created_by, created_at)
select m.users[1], m.users[2], c.id, c.created_by, c.created_at
from public.conversations c
join (
  select conversation_id, array_agg(user_id order by user_id) as users
  from public.conversation_members
  group by conversation_id
  having count(*) = 2
) m on m.conversation_id = c.id
order by c.created_at, c.id
on conflict do nothing;

-- تعيد معرّف المحادثة، الموجودة أو الجديدة. رموز PTxxx بالأسلوب نفسه في send_message_idempotent.
create function public.start_direct_conversation(p_other_user_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user         uuid := auth.uid();
  v_low          uuid;
  v_high         uuid;
  v_conversation uuid;
begin
  if v_user is null then
    raise exception 'not_authenticated' using errcode = 'PT401';
  end if;
  if p_other_user_id is null or p_other_user_id = v_user then
    raise exception 'invalid_recipient' using errcode = 'PT400';
  end if;

  v_low := least(v_user, p_other_user_id);
  v_high := greatest(v_user, p_other_user_id);

  -- قفل المستخدم يحمي الحد اليومي، وقفل الشخصين يمنع محادثتين إذا بدأ كلاهما معاً
  perform pg_advisory_xact_lock(hashtextextended('start_conversation:' || v_user::text, 0));
  perform pg_advisory_xact_lock(hashtextextended('direct_pair:' || v_low::text || v_high::text, 0));

  select d.conversation_id into v_conversation
  from private.direct_conversations d
  where d.user_low = v_low and d.user_high = v_high;
  if found then
    return v_conversation;
  end if;

  if (select count(*) from private.direct_conversations d
      where d.created_by = v_user and d.created_at > now() - interval '24 hours') >= 10 then
    raise exception 'rate_limited' using errcode = 'PT429';
  end if;
  if not exists (select 1 from auth.users u where u.id = p_other_user_id) then
    raise exception 'recipient_not_found' using errcode = 'PT404';
  end if;

  insert into public.conversations (created_by) values (v_user) returning id into v_conversation;
  insert into public.conversation_members (conversation_id, user_id)
  values (v_conversation, v_user), (v_conversation, p_other_user_id);
  insert into private.direct_conversations (user_low, user_high, conversation_id, created_by)
  values (v_low, v_high, v_conversation, v_user);

  return v_conversation;
end;
$$;

revoke all on function public.start_direct_conversation(uuid) from public, anon, authenticated;
grant execute on function public.start_direct_conversation(uuid) to authenticated;
