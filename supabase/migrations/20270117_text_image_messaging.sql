-- صور الرسائل الخاصة، وحد يومي للرسائل. نص وصور فقط: لا فيديو ولا صوت ولا مكالمات ولا Realtime.
-- مسودة للمراجعة: لا تُطبَّق على الإنتاج قبل موافقة المالك (AI_ENGINEER.md).
-- معاملة واحدة آمنة التكرار، بعد 20261227 و20270116.
-- إضافة فقط: لا تغيّر جدولاً أو قيداً أو سياسة أو دالة موجودة. تضيف trigger واحداً على messages، وسياسات لمجلد message-images وحده.
--
-- ما يبقى كما هو ولا يُعاد هنا: محادثة واحدة لكل شخصين وحد 10 جديدة يومياً (start_direct_conversation وstart_profile_chat)،
-- وإرسال النص دون تكرار وحد 30 في الدقيقة و2000 حرف (send_message_idempotent)، ومنع الإرسال مع الحظر في الاتجاهين (reject_blocked_message).
--
-- الحدود الجديدة لكل حساب في 24 ساعة: 500 رسالة، و20 صورة. والصورة حتى 1 ميغابايت، JPEG وحدها.
--
-- الصورة رسالة عادية نصها "📷 صورة" إن لم يُكتب معها نص، فتظهر في أي نسخة قديمة من التطبيق.
-- المسار: <المرسل>/<المحادثة>/<مفتاح الرسالة>.jpg. لا رابط عام: القراءة بجلسة طرف في المحادثة.
--
-- إزالة صورة مخالفة من لوحة Supabase: احذف الملف من Storage ← message-images، ومساره في reports.snapshot.
--
-- التراجع (تبقى الرسائل بنصها، وتُحذف ملفات المجلد يدوياً من Storage):
--   drop policy "members read message images" on storage.objects; drop policy "senders add reserved message images" on storage.objects;
--   drop policy "senders delete own message images" on storage.objects;
--   drop trigger limit_daily_messages on public.messages;
--   drop function public.report_image_message(uuid, text), public.send_image_message(uuid, text, uuid), public.prepare_message_image(uuid, uuid);
--   drop function private.can_read_message_image(text), private.can_add_message_image(text), private.message_image_path(uuid, uuid, uuid),
--     private.can_write_conversation(uuid), private.limit_daily_messages();
--   drop table public.message_images, private.message_uploads;

begin;

do $$
begin
  if to_regprocedure('public.send_message_idempotent(uuid, text, uuid)') is null or to_regprocedure('private.has_blocked_member(uuid)') is null
     or to_regprocedure('private.add_report(text, uuid, uuid, text, text)') is null or to_regprocedure('public.start_profile_chat(uuid)') is null then
    raise exception 'messaging, safety or profile migrations are missing' using hint = 'Apply 20261224, 20261227 and 20270116 first.';
  end if;
end;
$$;

-- ---------- الجداول ----------

-- وجود الصف يعني أن للرسالة صورة. المسار يُشتق من الرسالة نفسها
create table if not exists public.message_images (
  message_id uuid primary key references public.messages (id) on delete cascade
);
alter table public.message_images enable row level security;
revoke all on public.message_images from public, anon, authenticated;
grant select on public.message_images to authenticated;

-- الرسالة نفسها تمر بسياساتها: العضوية، وإخفاء محادثة من حظرته
drop policy if exists "members read message images" on public.message_images;
create policy "members read message images" on public.message_images
  for select to authenticated using (exists (select 1 from public.messages m where m.id = message_id));

-- حجز قبل الرفع: لا يُرفع ملف دونه، وحذف الملف لا يعيد الحد
create table if not exists private.message_uploads (
  user_id         uuid not null references auth.users (id) on delete cascade,
  idempotency_key uuid not null,
  conversation_id uuid not null references public.conversations (id) on delete cascade,
  created_at      timestamptz not null default now(),
  primary key (user_id, idempotency_key)
);
create index if not exists message_uploads_recent_idx on private.message_uploads (user_id, created_at);
alter table private.message_uploads enable row level security;
revoke all on private.message_uploads from public, anon, authenticated;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('message-images', 'message-images', false, 1048576, array['image/jpeg'])
on conflict (id) do nothing;

-- ---------- من يكتب ومن يقرأ ----------

-- عضو في المحادثة، ولا حظر بينه وبين أي طرف فيها في أي اتجاه
create or replace function private.can_write_conversation(p_conversation_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.is_conversation_member(p_conversation_id) and not exists (
    select 1 from public.conversation_members m
    where m.conversation_id = p_conversation_id and m.user_id <> auth.uid() and private.is_blocked_between(auth.uid(), m.user_id)
  );
$$;

create or replace function private.message_image_path(p_sender uuid, p_conversation_id uuid, p_key uuid)
returns text
language sql
immutable
set search_path = ''
as $$
  select p_sender::text || '/' || p_conversation_id::text || '/' || p_key::text || '.jpg';
$$;

create or replace function private.can_add_message_image(p_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from private.message_uploads u
    where u.user_id = auth.uid() and p_name = private.message_image_path(u.user_id, u.conversation_id, u.idempotency_key)
      and u.created_at > now() - interval '24 hours' and private.can_write_conversation(u.conversation_id)
  );
$$;

-- المرسل يقرأ ملفاته. والطرف الآخر ما أُرسل فعلاً، بشروط قراءة الرسالة نفسها
create or replace function private.can_read_message_image(p_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select split_part(p_name, '/', 1) = auth.uid()::text or exists (
    select 1 from public.messages m join public.message_images i on i.message_id = m.id
    -- التحويل داخل case: اسم غير صالح يُرفض ولا يرمي خطأ. والمفتاحان فهرس موجود
    where m.sender_id = case when p_name ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/' then split_part(p_name, '/', 1)::uuid end
      and m.idempotency_key = case when p_name ~ '/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\.jpg$' then split_part(split_part(p_name, '/', 3), '.', 1)::uuid end
      and p_name = private.message_image_path(m.sender_id, m.conversation_id, m.idempotency_key)
      and private.is_conversation_member(m.conversation_id) and not private.has_blocked_member(m.conversation_id)
  );
$$;

drop policy if exists "members read message images" on storage.objects;
create policy "members read message images" on storage.objects
  for select to authenticated using (bucket_id = 'message-images' and private.can_read_message_image(name));

drop policy if exists "senders add reserved message images" on storage.objects;
create policy "senders add reserved message images" on storage.objects
  for insert to authenticated with check (bucket_id = 'message-images' and private.can_add_message_image(name));

-- لإلغاء صورة لم تُرسل، ولحذف الحساب. لا سياسة تعديل: الملف لا يُستبدل بعد إرساله
drop policy if exists "senders delete own message images" on storage.objects;
create policy "senders delete own message images" on storage.objects
  for delete to authenticated using (bucket_id = 'message-images' and split_part(name, '/', 1) = (select auth.uid())::text);

-- ---------- الحد اليومي ----------

create or replace function private.limit_daily_messages()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- PT403 لا PT429: ليس عطلاً مؤقتاً، فلا تبقى الرسالة معلّقة كأنها ستُرسل
  if (select count(*) from public.messages m
      where m.sender_id = new.sender_id and m.created_at > now() - interval '24 hours') >= 500 then
    raise exception 'daily_limit' using errcode = 'PT403';
  end if;
  return new;
end;
$$;

drop trigger if exists limit_daily_messages on public.messages;
create trigger limit_daily_messages before insert on public.messages
  for each row execute function private.limit_daily_messages();

-- ---------- الإرسال ----------

-- يعيد المسار الذي يُرفع إليه الملف. المفتاح نفسه لا يستهلك الحد مرتين
create or replace function public.prepare_message_image(p_conversation_id uuid, p_idempotency_key uuid)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_user     uuid := auth.uid();
  v_reserved uuid;
begin
  if v_user is null then
    raise exception 'not_authenticated' using errcode = 'PT401';
  end if;
  if p_idempotency_key is null then
    raise exception 'invalid_idempotency_key' using errcode = 'PT400';
  end if;
  if not private.is_conversation_member(p_conversation_id) then
    raise exception 'not_a_member' using errcode = 'PT403';
  end if;
  if not private.can_write_conversation(p_conversation_id) then
    raise exception 'not_allowed' using errcode = 'PT403';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('message_image:' || v_user::text, 0));
  delete from private.message_uploads u where u.user_id = v_user and u.created_at < now() - interval '48 hours';
  select u.conversation_id into v_reserved from private.message_uploads u where u.user_id = v_user and u.idempotency_key = p_idempotency_key;
  if v_reserved is not null and v_reserved <> p_conversation_id then
    raise exception 'idempotency_key_reused' using errcode = 'PT409';
  end if;
  if v_reserved is null then
    if (select count(*) from private.message_uploads u where u.user_id = v_user and u.created_at > now() - interval '24 hours') >= 20 then
      raise exception 'image_limit' using errcode = 'PT403';
    end if;
    insert into private.message_uploads (user_id, idempotency_key, conversation_id) values (v_user, p_idempotency_key, p_conversation_id);
  end if;
  return private.message_image_path(v_user, p_conversation_id, p_idempotency_key);
end;
$$;

-- بعد الرفع. العضوية والمعدل والتكرار في send_message_idempotent، والحظر والحد اليومي في مشغّلات messages
create or replace function public.send_image_message(p_conversation_id uuid, p_body text, p_idempotency_key uuid)
returns public.messages
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_user    uuid := auth.uid();
  v_message public.messages;
begin
  if v_user is null then
    raise exception 'not_authenticated' using errcode = 'PT401';
  end if;
  if not private.is_conversation_member(p_conversation_id) then
    raise exception 'not_a_member' using errcode = 'PT403';
  end if;
  if not private.can_write_conversation(p_conversation_id) then
    raise exception 'not_allowed' using errcode = 'PT403';
  end if;
  if not exists (select 1 from storage.objects o
                 where o.bucket_id = 'message-images' and o.name = private.message_image_path(v_user, p_conversation_id, p_idempotency_key)) then
    raise exception 'image_missing' using errcode = 'PT409';
  end if;
  v_message := public.send_message_idempotent(p_conversation_id, coalesce(nullif(btrim(p_body, E' \n\t'), ''), '📷 صورة'), p_idempotency_key);
  insert into public.message_images (message_id) values (v_message.id) on conflict do nothing;
  return v_message;
end;
$$;

-- كبلاغ الرسالة في 20261227، ومعه مسار الصورة للمراجعة
create or replace function public.report_image_message(p_message_id uuid, p_reason text)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_message public.messages;
begin
  if auth.uid() is null then
    raise exception 'not_authenticated' using errcode = 'PT401';
  end if;
  select m.* into v_message from public.messages m join public.message_images i on i.message_id = m.id where m.id = p_message_id;
  if not found or not private.is_conversation_member(v_message.conversation_id) then
    raise exception 'message_not_found' using errcode = 'PT404';
  end if;
  perform private.add_report('message', v_message.id, v_message.sender_id, p_reason,
    v_message.body || E'\nimage: ' || private.message_image_path(v_message.sender_id, v_message.conversation_id, v_message.idempotency_key));
end;
$$;

-- ---------- صلاحيات الدوال ----------

revoke all on function
  private.can_write_conversation(uuid), private.message_image_path(uuid, uuid, uuid), private.can_add_message_image(text), private.can_read_message_image(text),
  private.limit_daily_messages(), public.prepare_message_image(uuid, uuid), public.send_image_message(uuid, text, uuid), public.report_image_message(uuid, text)
  from public, anon, authenticated;
grant execute on function private.can_add_message_image(text), private.can_read_message_image(text),
  public.prepare_message_image(uuid, uuid), public.send_image_message(uuid, text, uuid), public.report_image_message(uuid, text)
  to authenticated;

commit;
