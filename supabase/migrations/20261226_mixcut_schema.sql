-- MixCut: فيديو عمودي قصير مسجَّل مسبقاً فقط (15–30 ثانية). لا بث مباشر.
-- مستقلة عن جداول الرسائل. مسودة للمراجعة: لا تُطبَّق على الإنتاج قبل موافقة المالك.
--
-- التراجع (يحذف سجلات MixCut، ولا يحذف الملفات من Bunny):
--   drop function public.mixcut_feed(timestamptz, uuid, int), public.mixcut_get(uuid), public.mixcut_mine();
--   drop function public.mixcut_set_like(uuid, boolean), public.mixcut_reserve_upload(uuid, uuid, text, int);
--   drop function public.mixcut_attach_video(uuid, text);
--   drop function public.mixcut_apply_webhook(text, text, text, text, int, int);
--   drop view public.mixcut_cards;
--   drop table public.mixcut_likes, public.mixcuts, public.webhook_events;
--   drop function public.mixcut_count_like();

-- ---------- الجداول ----------

create table public.mixcuts (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null references auth.users (id) on delete cascade,
  provider        text not null default 'bunny',
  video_ref       text,
  status          text not null default 'processing' check (status in ('processing', 'ready', 'failed')),
  caption         text not null default '' check (char_length(caption) <= 300),
  duration_sec    int check (duration_sec > 0),
  -- أعلى دقة MP4 متاحة، يثبّتها الـ Webhook كي لا تخمّن الواجهة الرابط
  rendition       int check (rendition > 0),
  likes_count     bigint not null default 0 check (likes_count >= 0),
  views_count     bigint not null default 0 check (views_count >= 0),
  idempotency_key uuid not null,
  created_at      timestamptz not null default now(),
  constraint mixcuts_idempotency unique (user_id, idempotency_key),
  constraint mixcuts_video unique (provider, video_ref),
  constraint mixcuts_ready_is_playable check (status <> 'ready' or (video_ref is not null and rendition is not null))
);

create table public.mixcut_likes (
  mixcut_id  uuid not null references public.mixcuts (id) on delete cascade,
  user_id    uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (mixcut_id, user_id)
);

create table public.webhook_events (
  event_id    text primary key,
  provider    text not null,
  received_at timestamptz not null default now()
);

-- ---------- الفهارس ----------

create index mixcuts_feed_idx     on public.mixcuts (status, created_at desc, id desc);
create index mixcuts_creator_idx  on public.mixcuts (user_id, created_at desc);
create index mixcut_likes_user_idx on public.mixcut_likes (user_id);

-- ---------- RLS ----------

alter table public.mixcuts        enable row level security;
alter table public.mixcut_likes   enable row level security;
alter table public.webhook_events enable row level security;

-- لا كتابة مباشرة من المتصفح على أي جدول
revoke all on public.mixcuts, public.mixcut_likes, public.webhook_events from public, anon, authenticated;

-- user_id وidempotency_key غير ممنوحين: معرّف المستخدم يكفي لبدء محادثة معه عبر start_direct_conversation
grant select (id, provider, video_ref, status, caption, duration_sec, rendition, likes_count, views_count, created_at)
  on public.mixcuts to anon, authenticated;
grant select on public.mixcut_likes to anon, authenticated;

create policy "ready mixcuts are public" on public.mixcuts
  for select to anon, authenticated using (status = 'ready');

-- لا سياسة لـ anon، فلا يرى أي إعجاب. والمستخدم يرى إعجاباته فقط.
create policy "users read own likes" on public.mixcut_likes
  for select to authenticated using (user_id = (select auth.uid()));

-- ---------- القراءة ----------

create view public.mixcut_cards with (security_invoker = true) as
select m.id, m.provider, m.video_ref, m.rendition, m.caption, m.duration_sec,
       m.likes_count, m.views_count, m.created_at,
       exists (
         select 1 from public.mixcut_likes l
         where l.mixcut_id = m.id and l.user_id = (select auth.uid())
       ) as liked_by_me
from public.mixcuts m
where m.status = 'ready';

revoke all on public.mixcut_cards from public, anon, authenticated;
grant select on public.mixcut_cards to anon, authenticated;

-- المؤشر (created_at, id) لآخر عنصر في الصفحة السابقة. القيم القصوى تعني الصفحة الأولى.
create function public.mixcut_feed(
  p_before_created_at timestamptz default null,
  p_before_id         uuid default null,
  p_limit             int default 10
)
returns setof public.mixcut_cards
language sql
stable
as $$
  select * from public.mixcut_cards c
  where (c.created_at, c.id) < (
    coalesce(p_before_created_at, 'infinity'::timestamptz),
    coalesce(p_before_id, 'ffffffff-ffff-ffff-ffff-ffffffffffff'::uuid)
  )
  order by c.created_at desc, c.id desc
  limit least(greatest(coalesce(p_limit, 10), 1), 20);
$$;

-- لروابط المشاركة
create function public.mixcut_get(p_id uuid)
returns setof public.mixcut_cards
language sql
stable
as $$
  select * from public.mixcut_cards c where c.id = p_id;
$$;

-- آخر مقاطع المستخدم نفسه بكل حالاتها
create function public.mixcut_mine()
returns table (id uuid, status text, caption text, likes_count bigint, created_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select m.id, m.status, m.caption, m.likes_count, m.created_at
  from public.mixcuts m
  where m.user_id = (select auth.uid())
  order by m.created_at desc
  limit 20;
$$;

-- ---------- الإعجاب ----------

-- العدّاد في trigger كي يبقى صحيحاً أيضاً عند حذف حساب صاحب الإعجاب.
-- UPDATE واحد نسبي يقفل الصف، فلا تضيع زيادة عند التزامن.
create function public.mixcut_count_like()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    update public.mixcuts set likes_count = likes_count + 1 where id = new.mixcut_id;
  else
    update public.mixcuts set likes_count = likes_count - 1 where id = old.mixcut_id;
  end if;
  return null;
end;
$$;

create trigger mixcut_count_like after insert or delete on public.mixcut_likes
  for each row execute function public.mixcut_count_like();

-- تأخذ الحالة المطلوبة بدل "اقلب الحالة"، فإعادة المحاولة بعد انقطاع لا تعكس النتيجة
create function public.mixcut_set_like(p_mixcut_id uuid, p_liked boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user  uuid := auth.uid();
  v_count bigint;
begin
  if v_user is null then
    raise exception 'not_authenticated' using errcode = 'PT401';
  end if;
  if p_liked is null then
    raise exception 'invalid_like' using errcode = 'PT400';
  end if;
  if not exists (select 1 from public.mixcuts m where m.id = p_mixcut_id and m.status = 'ready') then
    raise exception 'mixcut_not_found' using errcode = 'PT404';
  end if;

  if p_liked then
    insert into public.mixcut_likes (mixcut_id, user_id) values (p_mixcut_id, v_user) on conflict do nothing;
  else
    delete from public.mixcut_likes l where l.mixcut_id = p_mixcut_id and l.user_id = v_user;
  end if;

  select m.likes_count into v_count from public.mixcuts m where m.id = p_mixcut_id;
  return jsonb_build_object('liked', p_liked, 'likes_count', v_count);
end;
$$;

-- ---------- دوال الخادم فقط (Edge Function) ----------

-- تحجز السجل قبل إنشاء الفيديو لدى المزوّد. المفتاح نفسه يعيد السجل نفسه.
create function public.mixcut_reserve_upload(
  p_user_id uuid, p_idempotency_key uuid, p_caption text, p_duration_sec int
)
returns public.mixcuts
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.mixcuts;
begin
  if p_duration_sec not between 15 and 30 then
    raise exception 'invalid_duration' using errcode = 'PT400';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('mixcut_upload:' || p_user_id::text, 0));

  select * into v_row from public.mixcuts m
  where m.user_id = p_user_id and m.idempotency_key = p_idempotency_key;
  if found then
    if v_row.status <> 'processing' then
      raise exception 'upload_already_finished' using errcode = 'PT409';
    end if;
    return v_row;
  end if;

  if (select count(*) from public.mixcuts m
      where m.user_id = p_user_id and m.created_at > now() - interval '1 minute') >= 3
     or (select count(*) from public.mixcuts m
      where m.user_id = p_user_id and m.created_at > now() - interval '24 hours') >= 20 then
    raise exception 'rate_limited' using errcode = 'PT429';
  end if;

  insert into public.mixcuts (user_id, idempotency_key, caption, duration_sec)
  values (p_user_id, p_idempotency_key, coalesce(p_caption, ''), p_duration_sec)
  returning * into v_row;
  return v_row;
end;
$$;

-- يفوز أول مرجع يُسجَّل. الطلب المتزامن الآخر يستلم المرجع الفائز.
create function public.mixcut_attach_video(p_id uuid, p_video_ref text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ref text;
begin
  update public.mixcuts set video_ref = p_video_ref where id = p_id and video_ref is null;
  select m.video_ref into v_ref from public.mixcuts m where m.id = p_id;
  return v_ref;
end;
$$;

-- تسجيل الحدث وتطبيقه في معاملة واحدة: إما كلاهما أو لا شيء، فإعادة الإرسال آمنة دائماً.
-- p_status: ready أو failed لنهاية المعالجة، وdeleted إذا حُذف الفيديو لدى المزوّد.
create function public.mixcut_apply_webhook(
  p_event_id text, p_provider text, p_video_ref text, p_status text,
  p_duration_sec int default null, p_rendition int default null
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_status not in ('ready', 'failed', 'deleted') then
    raise exception 'invalid_status' using errcode = 'PT400';
  end if;

  insert into public.webhook_events (event_id, provider) values (p_event_id, p_provider)
  on conflict (event_id) do nothing;
  if not found then
    return 'duplicate';
  end if;

  update public.mixcuts m
  set status = case when p_status = 'ready' then 'ready' else 'failed' end,
      duration_sec = coalesce(p_duration_sec, m.duration_sec),
      rendition = coalesce(p_rendition, m.rendition)
  where m.provider = p_provider and m.video_ref = p_video_ref
    -- الأحداث قد تصل بغير ترتيبها: الحالة النهائية لا يغيّرها إلا الحذف
    and (m.status = 'processing' or p_status = 'deleted');
  return case when found then 'applied' else 'ignored' end;
end;
$$;

-- ---------- صلاحيات الدوال ----------

revoke all on function
  public.mixcut_feed(timestamptz, uuid, int), public.mixcut_get(uuid), public.mixcut_mine(),
  public.mixcut_set_like(uuid, boolean), public.mixcut_count_like(),
  public.mixcut_reserve_upload(uuid, uuid, text, int), public.mixcut_attach_video(uuid, text),
  public.mixcut_apply_webhook(text, text, text, text, int, int)
  from public, anon, authenticated;

grant execute on function public.mixcut_feed(timestamptz, uuid, int), public.mixcut_get(uuid) to anon, authenticated;
grant execute on function public.mixcut_mine(), public.mixcut_set_like(uuid, boolean) to authenticated;
grant execute on function
  public.mixcut_reserve_upload(uuid, uuid, text, int), public.mixcut_attach_video(uuid, text),
  public.mixcut_apply_webhook(text, text, text, text, int, int)
  to service_role;
