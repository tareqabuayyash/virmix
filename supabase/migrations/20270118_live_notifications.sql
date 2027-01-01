-- إشعارات داخل المنصة: طلب صداقة وارد، وقبول طلبك، ومحادثة آخر ما فيها رسالة وصلتك.
-- مسودة للمراجعة: لا تُطبَّق على الإنتاج قبل موافقة المالك (AI_ENGINEER.md).
-- دالة قراءة واحدة آمنة التكرار، بعد 20270117. إضافة فقط: لا جدول ولا trigger ولا سياسة ولا تغيير في دالة موجودة.
--
-- لا Realtime ولا Push: المتصفح يسأل دورياً والصفحة ظاهرة فقط. ولا جدول إشعارات: الحالة تُقرأ من الجداول الحالية، فلا شيء يتراكم.
-- ما قرأه المستخدم يُحفظ على جهازه وحده، ولا يصل إلى الخادم أو إلى الطرف الآخر.
-- لا تعيد نص الرسالة ولا معرّف الحساب: مفتاح الملف (20270115) للصداقة، ومعرّف المحادثة للرسالة.
-- من بينهما حظر في أي اتجاه: لا يظهر أي حدث منه، والمحظور لا يعرف السبب.
--
-- التراجع (يعود الجرس إلى ما كان عليه قبلها):
--   drop function public.my_notifications();

begin;

do $$
begin
  if to_regprocedure('private.profile_key(uuid)') is null or to_regprocedure('public.set_friendship(uuid, text)') is null
     or to_regprocedure('private.is_blocked_between(uuid, uuid)') is null or to_regclass('public.message_images') is null then
    raise exception 'profile, friendship or messaging migrations are missing' using hint = 'Apply 20270115, 20270116 and 20270117 first.';
  end if;
end;
$$;

-- kind: request أو accepted أو message. ref: مفتاح الملف، أو معرّف المحادثة.
-- سطر واحد لكل شخص أو محادثة مهما كثرت الرسائل. volatile: مفتاح الملف قد يُنشأ عند أول حاجة إليه
create or replace function public.my_notifications()
returns table (kind text, ref uuid, display_name text, avatar_url text, happened_at timestamptz)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
begin
  if v_user is null then
    raise exception 'not_authenticated' using errcode = 'PT401';
  end if;

  return query
    select 'request'::text, private.profile_key(r.requester_id), p.display_name, p.avatar_url, r.created_at
    from (select f.requester_id, f.created_at from public.friendships f
          where f.addressee_id = v_user and f.status = 'pending' and not private.is_blocked_between(v_user, f.requester_id)
          order by f.created_at desc limit 20) r
    join public.profiles p on p.id = r.requester_id;

  -- أسبوع يكفي: الأقدم لم يعد خبراً
  return query
    select 'accepted'::text, private.profile_key(r.addressee_id), p.display_name, p.avatar_url, r.updated_at
    from (select f.addressee_id, f.updated_at from public.friendships f
          where f.requester_id = v_user and f.status = 'accepted' and f.updated_at > now() - interval '7 days'
            and not private.is_blocked_between(v_user, f.addressee_id)
          order by f.updated_at desc limit 20) r
    join public.profiles p on p.id = r.addressee_id;

  -- آخر رسالة من الطرف الآخر: من ردّ فقد رأى ما قبلها
  return query
    select 'message'::text, r.conversation_id, p.display_name, p.avatar_url, r.created_at
    from (select c.id as conversation_id, l.sender_id, l.created_at
          from public.conversation_members me
          join public.conversations c on c.id = me.conversation_id and c.last_message_at > now() - interval '30 days'
          cross join lateral (select m.sender_id, m.created_at from public.messages m
                              where m.conversation_id = c.id order by m.created_at desc, m.id desc limit 1) l
          where me.user_id = v_user and l.sender_id <> v_user
            and not exists (select 1 from public.conversation_members o
                            where o.conversation_id = c.id and o.user_id <> v_user and private.is_blocked_between(v_user, o.user_id))
          order by l.created_at desc limit 20) r
    join public.profiles p on p.id = r.sender_id;
end;
$$;

revoke all on function public.my_notifications() from public, anon, authenticated;
grant execute on function public.my_notifications() to authenticated;

commit;
