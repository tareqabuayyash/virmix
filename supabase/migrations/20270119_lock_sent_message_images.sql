-- صورة الرسالة لا تُستبدل بعد إرسالها.
-- مسودة للمراجعة: لا تُطبَّق على الإنتاج قبل موافقة المالك (AI_ENGINEER.md).
-- آمنة التكرار، بعد 20270117، و**بعد نشر واجهتها**. إضافة فقط: دالة وسياسة جديدتان، ولا تغيير في جدول أو سياسة أو دالة موجودة.
--
-- المشكلة: حجز الرفع يبقى صالحاً 24 ساعة. فمن أرسل صورة كان يستطيع حذف ملفها ثم رفع غيرها بالمسار نفسه،
-- فتتبدل الصورة بعد أن يراها الطرف الآخر أو يبلّغ عنها.
-- الحذف وحده يبقى متاحاً لصاحب الصورة.
--
-- السياسة restrictive: تُضاف شرطاً فوق السياسات الحالية، ولا تمس المجلدات الأخرى.
--
-- التراجع:
--   drop policy "sent message images stay as sent" on storage.objects; drop function private.is_sent_message_image(text);

begin;

do $$
begin
  if to_regprocedure('private.message_image_path(uuid, uuid, uuid)') is null then
    raise exception 'image messaging migration is missing' using hint = 'Apply 20270117 first.';
  end if;
end;
$$;

create or replace function private.is_sent_message_image(p_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.messages m
    where m.sender_id = auth.uid()
      -- التحويل داخل case: اسم غير صالح لا يرمي خطأ. والمفتاحان فهرس موجود
      and m.idempotency_key = case when p_name ~ '/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\.jpg$' then split_part(split_part(p_name, '/', 3), '.', 1)::uuid end
      and p_name = private.message_image_path(m.sender_id, m.conversation_id, m.idempotency_key)
  );
$$;
revoke all on function private.is_sent_message_image(text) from public, anon, authenticated;
grant execute on function private.is_sent_message_image(text) to authenticated;

drop policy if exists "sent message images stay as sent" on storage.objects;
create policy "sent message images stay as sent" on storage.objects
  as restrictive for insert to authenticated
  with check (case when bucket_id = 'message-images' then not private.is_sent_message_image(name) else true end);

commit;
