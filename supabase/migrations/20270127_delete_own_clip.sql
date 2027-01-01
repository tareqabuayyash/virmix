-- صاحب المقطع يحذفه من قائمة ⋯. لم تكن هناك طريقة لذلك قبلها.
-- مسودة للمراجعة: لا تُطبَّق على الإنتاج قبل موافقة المالك (AI_ENGINEER.md).
-- معاملة واحدة آمنة التكرار، بعد 20270105. دالة واحدة: لا جدول ولا سياسة ولا مشغّل ولا تغيير في دالة موجودة.
--
-- حذف نهائي: الإعجابات والمشاهدات والتعليقات تُحذف مع المقطع بالعلاقات القائمة. ملف الفيديو يدخل طابور الحذف
-- بالمشغّل queue_mixcut_media القائم (20261228). البلاغات السابقة تبقى بنسختها للمراجعة.
-- مقطع أزاله الإشراف لا يُحذف من هنا.
--
-- التراجع: drop function public.delete_my_mixcut(uuid);

begin;

do $$
begin
  if not exists (select 1 from pg_trigger where tgname = 'queue_mixcut_media' and tgrelid = 'public.mixcuts'::regclass) then
    raise exception 'media deletion queue is missing' using hint = 'Apply 20261228 first.';
  end if;
end;
$$;

-- الرد نفسه لمقطع غير موجود ولمقطع غيرك
create or replace function public.delete_my_mixcut(p_mixcut_id uuid)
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
  delete from public.mixcuts m where m.id = p_mixcut_id and m.user_id = auth.uid() and m.status = 'ready';
  if not found then
    raise exception 'mixcut_not_found' using errcode = 'PT404';
  end if;
end;
$$;

revoke all on function public.delete_my_mixcut(uuid) from public, anon, authenticated;
grant execute on function public.delete_my_mixcut(uuid) to authenticated;

commit;
