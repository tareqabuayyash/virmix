-- صندوق رسائل بمجلدين: الوارد وطلبات الرسائل، ومعاينة آخر رسالة وعدد غير المقروء محفوظان لكل طرف.
-- مسودة للمراجعة: لا تُطبَّق على الإنتاج قبل موافقة المالك (AI_ENGINEER.md).
-- معاملة واحدة آمنة التكرار، بعد 20270117 و20270124.
-- إضافة فقط: لا تغيّر عموداً أو سياسة أو دالة في جداول الرسائل. تضيف جدولاً خاصاً، ومشغّلاً على conversation_members ومشغّلين على messages.
-- لا تلمس friendships أو follows أو قفل account_type: تقرؤها فقط.
--
-- ما هو قائم ويبقى: 2000 حرف، والإرسال دون تكرار و30 في الدقيقة (send_message_idempotent)، و500 يومياً، و10 محادثات جديدة يومياً،
-- ومنع الإرسال مع الحظر في الاتجاهين، وRLS لأعضاء المحادثة وحدهم، وmessages_cursor_idx (conversation_id, created_at desc, id desc).
--
-- المجلد يُحدَّد للمستقبل عند وصول أول رسالة:
--   صديق مقبول: الوارد. حساب تاجر أو منشئ أو علامة: الوارد. حساب شخصي أو لم يختر نوعه، والمرسل ليس صديقاً: الطلبات.
--   يخرج الطلب إلى الوارد بالقبول، أو بالرد عليه، أو إذا صارا صديقين.
-- المحادثات السابقة كلها في الوارد، وغير المقروء يبدأ من صفر.
--
-- التراجع (تبقى كل الرسائل، وتعود الواجهة إلى القائمة السابقة):
--   drop trigger file_new_message on public.messages; drop trigger unfile_deleted_messages on public.messages;
--   drop trigger add_conversation_states on public.conversation_members;
--   drop function public.my_inbox(text, int, timestamptz, uuid, uuid), public.mark_conversation_read(uuid, timestamptz), public.accept_message_request(uuid);
--   drop table private.conversation_states;
--   drop function private.file_new_message(), private.unfile_deleted_messages(), private.add_conversation_states(), private.message_folder(uuid, uuid), private.message_preview(text);

begin;

do $$
begin
  if to_regprocedure('private.has_blocked_member(uuid)') is null or to_regclass('public.message_images') is null
     or not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'profiles' and column_name = 'account_type') then
    raise exception 'messaging or account type migrations are missing' using hint = 'Apply 20270117 and 20270124 first.';
  end if;
end;
$$;

-- ---------- حالة المحادثة عند كل طرف ----------

-- جدول خاص لا أعمدة في conversation_members: ذلك الجدول يقرؤه الطرفان، فيعرف الآخر أنك قرأت أو أن رسالته بين الطلبات.
-- last_message_at فارغ: لا رسالة بعد، فلا تظهر المحادثة عند من لم يبدأها
create table if not exists private.conversation_states (
  conversation_id      uuid not null,
  user_id              uuid not null,
  peer_id              uuid references auth.users (id) on delete set null,
  folder               text not null default 'inbox' check (folder in ('inbox', 'requests')),
  unread_count         int not null default 0 check (unread_count >= 0),
  last_message_id      uuid,
  last_message_preview text check (char_length(last_message_preview) <= 120),
  last_message_mine    boolean not null default false,
  last_message_at      timestamptz,
  primary key (conversation_id, user_id),
  foreign key (conversation_id, user_id) references public.conversation_members (conversation_id, user_id) on delete cascade
);

-- القائمة: مجلد واحد بالأحدث، دون فرز. والشارة: غير المقروء وحده
create index if not exists conversation_states_list_idx on private.conversation_states (user_id, folder, last_message_at desc, conversation_id desc) where last_message_at is not null;
create index if not exists conversation_states_unread_idx on private.conversation_states (user_id, folder) where unread_count > 0;
-- حذف حساب يفرغ peer_id
create index if not exists conversation_states_peer_idx on private.conversation_states (peer_id);

-- لا منح ولا سياسة: القراءة والكتابة من الدوال أدناه، وكلها لصف صاحب الجلسة وحده
alter table private.conversation_states enable row level security;
revoke all on private.conversation_states from public, anon, authenticated;

-- ---------- الدوال الداخلية ----------

create or replace function private.message_preview(p_body text)
returns text
language sql
immutable
set search_path = ''
as $$
  select left(btrim(regexp_replace(left(p_body, 400), '\s+', ' ', 'g')), 120);
$$;

-- مجلد رسالة من p_from عند p_owner
create or replace function private.message_folder(p_owner uuid, p_from uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when exists (select 1 from public.friendships f
                 where f.status = 'accepted' and least(f.requester_id, f.addressee_id) = least(p_owner, p_from)
                   and greatest(f.requester_id, f.addressee_id) = greatest(p_owner, p_from)) then 'inbox'
    when exists (select 1 from public.profiles p where p.id = p_owner and p.account_type in ('merchant', 'creator', 'brand')) then 'inbox'
    else 'requests'
  end;
$$;

-- من بدأ المحادثة يراها فوراً، والآخر بعد أول رسالة
create or replace function private.add_conversation_states()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into private.conversation_states (conversation_id, user_id, peer_id, folder, last_message_at)
  select n.conversation_id, n.user_id, o.user_id, 'inbox', case when c.created_by = n.user_id then c.created_at end
  from new_rows n
  join public.conversations c on c.id = n.conversation_id
  left join lateral (select m.user_id from public.conversation_members m
                     where m.conversation_id = n.conversation_id and m.user_id <> n.user_id order by m.user_id limit 1) o on true
  on conflict do nothing;
  return null;
end;
$$;

-- صفان لكل رسالة، بالمفتاح الأساسي. send_message_idempotent تقفل صف المحادثة قبلها، فلا تتسابق رسالتان
create or replace function private.file_new_message()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update private.conversation_states s set
    folder = case
      -- الرد قبول
      when s.user_id = new.sender_id then 'inbox'
      when s.folder = 'inbox' and s.last_message_at is not null then 'inbox'
      else private.message_folder(s.user_id, new.sender_id)
    end,
    unread_count = case when s.user_id = new.sender_id then 0 else s.unread_count + 1 end,
    last_message_id = new.id,
    last_message_preview = private.message_preview(new.body),
    last_message_mine = s.user_id = new.sender_id,
    last_message_at = new.created_at
  where s.conversation_id = new.conversation_id;
  return null;
end;
$$;

-- حذف حساب يحذف رسائله، فلا تبقى معاينتها عند الطرف الآخر. مرة لكل أمر لا لكل رسالة
create or replace function private.unfile_deleted_messages()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update private.conversation_states s set
    unread_count = greatest(0, s.unread_count - d.others),
    last_message_id = l.id,
    last_message_preview = private.message_preview(l.body),
    last_message_mine = coalesce(l.sender_id = s.user_id, false),
    last_message_at = l.created_at
  from (
    select x.conversation_id, x.user_id, count(*) filter (where o.sender_id <> x.user_id)::int as others
    from old_rows o join private.conversation_states x on x.conversation_id = o.conversation_id
    group by x.conversation_id, x.user_id
  ) d
  left join lateral (select m.id, m.body, m.sender_id, m.created_at from public.messages m
                     where m.conversation_id = d.conversation_id order by m.created_at desc, m.id desc limit 1) l on true
  where s.conversation_id = d.conversation_id and s.user_id = d.user_id;
  return null;
end;
$$;

drop trigger if exists add_conversation_states on public.conversation_members;
create trigger add_conversation_states after insert on public.conversation_members
  referencing new table as new_rows for each statement execute function private.add_conversation_states();
drop trigger if exists file_new_message on public.messages;
create trigger file_new_message after insert on public.messages
  for each row execute function private.file_new_message();
drop trigger if exists unfile_deleted_messages on public.messages;
create trigger unfile_deleted_messages after delete on public.messages
  referencing old table as old_rows for each statement execute function private.unfile_deleted_messages();

-- المحادثات القائمة. إنشاء المشغّلات أعلاه يقفل الجدولين عن الكتابة حتى نهاية المعاملة، فلا تضيع رسالة
insert into private.conversation_states (conversation_id, user_id, peer_id, last_message_id, last_message_preview, last_message_mine, last_message_at)
select me.conversation_id, me.user_id, o.user_id, l.id, private.message_preview(l.body), coalesce(l.sender_id = me.user_id, false),
  coalesce(l.created_at, case when c.created_by = me.user_id then c.created_at end)
from public.conversation_members me
join public.conversations c on c.id = me.conversation_id
left join lateral (select m.user_id from public.conversation_members m
                   where m.conversation_id = me.conversation_id and m.user_id <> me.user_id order by m.user_id limit 1) o on true
left join lateral (select m.id, m.body, m.sender_id, m.created_at from public.messages m
                   where m.conversation_id = me.conversation_id order by m.created_at desc, m.id desc limit 1) l on true
on conflict do nothing;

-- ---------- ما تستدعيه الواجهة ----------

-- القائمة وأسماء أصحابها وشارتا المجلدين في طلب واحد:
-- { threads: [...], unread: { inbox, requests } }. unread: عدد المحادثات، لا الرسائل.
-- الصفحة التالية: p_cursor = active_at لآخر صف، وp_cursor_id = id له. p_only: محادثة واحدة في أي مجلد.
-- من حظرتُه لا يظهر. ومن حظرني تبقى محادثته دون اسمه وصورته، كما في public_profiles.
create or replace function public.my_inbox(p_folder text default 'inbox', p_limit int default 20, p_cursor timestamptz default null, p_cursor_id uuid default null, p_only uuid default null)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_user    uuid := auth.uid();
  v_threads jsonb;
  v_unread  jsonb;
begin
  if v_user is null then
    raise exception 'not_authenticated' using errcode = 'PT401';
  end if;
  if p_folder is null or p_folder not in ('inbox', 'requests') then
    raise exception 'invalid_folder' using errcode = 'PT400';
  end if;

  -- صارا صديقين بعد الطلب. هنا لا بمشغّل على friendships
  if p_cursor is null then
    update private.conversation_states s set folder = 'inbox'
    where s.user_id = v_user and s.folder = 'requests' and s.last_message_at is not null and exists (
      select 1 from public.friendships f
      where f.status = 'accepted' and least(f.requester_id, f.addressee_id) = least(v_user, s.peer_id)
        and greatest(f.requester_id, f.addressee_id) = greatest(v_user, s.peer_id));
  end if;

  with page as (
    select s.*
    from private.conversation_states s
    where s.user_id = v_user
      and case when p_only is null then s.folder = p_folder and s.last_message_at is not null else s.conversation_id = p_only end
      and (p_cursor is null or (s.last_message_at, s.conversation_id) < (p_cursor, coalesce(p_cursor_id, '00000000-0000-0000-0000-000000000000')))
      and not exists (select 1 from public.user_blocks b where b.blocker_id = v_user and b.blocked_id = s.peer_id)
    order by s.last_message_at desc, s.conversation_id desc
    limit least(greatest(coalesce(p_limit, 20), 1), 50)
  )
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', p.conversation_id, 'folder', p.folder, 'unread_count', p.unread_count, 'active_at', p.last_message_at,
      'last_id', p.last_message_id, 'last_preview', p.last_message_preview, 'last_mine', p.last_message_mine,
      'peer_id', p.peer_id, 'display_name', f.display_name, 'bio', f.bio, 'avatar_url', f.avatar_url, 'account_type', f.account_type
    ) order by p.last_message_at desc, p.conversation_id desc), '[]')
  into v_threads
  from page p
  left join public.profiles f on f.id = p.peer_id
    and not exists (select 1 from public.user_blocks b where b.blocker_id = p.peer_id and b.blocked_id = v_user);

  select jsonb_build_object('inbox', count(*) filter (where s.folder = 'inbox'), 'requests', count(*) filter (where s.folder = 'requests'))
  into v_unread
  from private.conversation_states s
  where s.user_id = v_user and s.unread_count > 0
    and not exists (select 1 from public.user_blocks b where b.blocker_id = v_user and b.blocked_id = s.peer_id);

  return jsonb_build_object('threads', v_threads, 'unread', v_unread);
end;
$$;

-- p_seen_at: وقت آخر رسالة ظهرت فعلاً. ما وصل بعدها يبقى غير مقروء. يعيد العدد الباقي
create or replace function public.mark_conversation_read(p_conversation_id uuid, p_seen_at timestamptz)
returns int
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_user   uuid := auth.uid();
  v_unread int;
begin
  if v_user is null then
    raise exception 'not_authenticated' using errcode = 'PT401';
  end if;
  -- القفل أولاً: رسالة تُحفظ الآن إما تُعدّ هنا أو تزيد العدد بعدنا
  select s.unread_count into v_unread from private.conversation_states s
  where s.conversation_id = p_conversation_id and s.user_id = v_user for update;
  if coalesce(v_unread, 0) = 0 or p_seen_at is null then
    return coalesce(v_unread, 0);
  end if;
  select count(*)::int into v_unread from (
    select 1 from public.messages m
    where m.conversation_id = p_conversation_id and m.created_at > p_seen_at and m.sender_id <> v_user
    limit v_unread
  ) newer;
  update private.conversation_states s set unread_count = v_unread where s.conversation_id = p_conversation_id and s.user_id = v_user;
  return v_unread;
end;
$$;

-- لا يُعلَم المرسل، ولا يصيران صديقين
create or replace function public.accept_message_request(p_conversation_id uuid)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'not_authenticated' using errcode = 'PT401';
  end if;
  update private.conversation_states s set folder = 'inbox' where s.conversation_id = p_conversation_id and s.user_id = auth.uid();
  if not found then
    raise exception 'not_a_member' using errcode = 'PT403';
  end if;
end;
$$;

revoke all on function private.message_preview(text), private.message_folder(uuid, uuid), private.add_conversation_states(), private.file_new_message(), private.unfile_deleted_messages(),
  public.my_inbox(text, int, timestamptz, uuid, uuid), public.mark_conversation_read(uuid, timestamptz), public.accept_message_request(uuid) from public, anon, authenticated;
grant execute on function public.my_inbox(text, int, timestamptz, uuid, uuid), public.mark_conversation_read(uuid, timestamptz), public.accept_message_request(uuid) to authenticated;

commit;
