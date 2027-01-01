-- معاينة أفضل 3 تعليقات لكل مقطع في الخلاصة، ومعها العدد، في طلب واحد.
-- مسودة للمراجعة: لا تُطبَّق على الإنتاج قبل موافقة المالك (AI_ENGINEER.md).
-- دالة قراءة واحدة آمنة التكرار، بعد 20270122. إضافة فقط: لا جدول ولا سياسة ولا تغيير في دالة موجودة،
-- ولا علاقة لها بترتيب المقاطع أو أحداث المشاهدة. قبلها تسأل الواجهة clip_comment_counts عن العدد وحده.
--
-- الأفضل: تعليق صاحب المقطع أو من تتابعه أو صديقك أولاً، ثم ما فيه نص قبل الصورة وحدها، ثم الأحدث.
-- الشارات لا تدخل. الظهور بشروط clip_comments_page نفسها: auth.uid()، والحظر في الاتجاهين، والبلاغ، والإزالة.
--
-- التراجع (تعود الواجهة إلى العدد وحده):
--   drop function public.clip_comment_previews(uuid[]);

begin;

do $$
begin
  if to_regprocedure('private.can_see_clip_comment(uuid, uuid, uuid, timestamptz)') is null or to_regprocedure('private.comment_mentions_of(uuid)') is null then
    raise exception 'clip comments migration is missing' using hint = 'Apply 20270122 first.';
  end if;
end;
$$;

-- حتى 50 مقطعاً. ما لا يحق للقارئ يغيب من الرد. comments: بشكل صفوف clip_comments_page.
-- volatile: مفتاح الملف قد يُنشأ عند أول حاجة إليه
create or replace function public.clip_comment_previews(p_ids uuid[])
returns table (mixcut_id uuid, comments_count int, comments jsonb)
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
  if cardinality(p_ids) > 50 then
    raise exception 'too_many_ids' using errcode = 'PT400';
  end if;
  return query
    with seen as materialized (
      select c.*, m.user_id as owner_id
      from public.mixcuts m join public.mixcut_comments c on c.mixcut_id = m.id
      where m.id = any (p_ids) and private.can_see_clip(m.id) and private.can_see_clip_comment(c.id, c.mixcut_id, c.author_id, c.removed_at)
    ), placed as (
      select s.*, count(*) over (partition by s.mixcut_id)::int as total,
        row_number() over (partition by s.mixcut_id order by
          (s.author_id = s.owner_id
            or exists (select 1 from public.follows f where f.follower_id = v_user and f.following_id = s.author_id)
            or exists (select 1 from public.friendships f where f.status = 'accepted'
                         and ((f.requester_id = v_user and f.addressee_id = s.author_id) or (f.requester_id = s.author_id and f.addressee_id = v_user)))) desc,
          (s.body <> '') desc, s.created_at desc, s.id desc) as place
      from seen s
    ), best as (
      select p.mixcut_id, max(p.total) as total, jsonb_agg(jsonb_build_object(
          'id', p.id, 'author_key', private.profile_key(p.author_id), 'author_name', f.display_name, 'is_mine', p.author_id = v_user, 'body', p.body,
          'image_path', case when p.has_image then private.comment_image_path(p.author_id, p.mixcut_id, p.client_id) end,
          'mentions', private.comment_mentions_of(p.id), 'created_at', p.created_at) order by p.place) as rows
      from placed p left join public.profiles f on f.id = p.author_id
      where p.place <= 3 group by p.mixcut_id
    )
    select m.id, coalesce(b.total, 0), coalesce(b.rows, '[]'::jsonb)
    from public.mixcuts m left join best b on b.mixcut_id = m.id
    where m.id = any (p_ids) and private.can_see_clip(m.id);
end;
$$;

revoke all on function public.clip_comment_previews(uuid[]) from public, anon, authenticated;
grant execute on function public.clip_comment_previews(uuid[]) to authenticated;

commit;
