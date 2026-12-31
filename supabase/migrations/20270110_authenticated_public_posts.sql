-- قراءة المنشورات العامة للمسجّلين فقط: يغلق قراءة الزائر (anon) المباشرة من الخادم.
-- دونه يستطيع من حظرته أن يسجّل خروجه ويقرأ منشوراتك العامة.
-- مسودة للمراجعة: لا تُطبَّق على الإنتاج قبل موافقة المالك (AI_ENGINEER.md).
-- معاملة واحدة آمنة التكرار، بعد 20270108 و20270109 مباشرة وفي الجلسة نفسها.
-- لا تغيّر أي سياسة موجودة، ولا تمس قراءة المسجّلين أو المنشورات الخاصة أو أي جدول آخر.
--
-- التراجع (يعود الزائر إلى قراءة العام):
--   drop policy "visitors read no posts" on public.posts;
--   ثم أعد تشغيل 20270108.

begin;

do $$
begin
  if to_regprocedure('public.report_post(uuid, text)') is null then
    raise exception 'public.report_post() is missing' using hint = 'Apply 20270108 then 20270109 first.';
  end if;
end;
$$;

-- طبقتان: سحب المنحة يرفض الطلب كله. والسياسة المقيِّدة تبقى سارية ولو أُعيد تشغيل 20270108 فأعاد المنحة
revoke all on public.posts from anon;

drop policy if exists "visitors read no posts" on public.posts;
create policy "visitors read no posts" on public.posts
  as restrictive for select to anon using (false);

commit;
