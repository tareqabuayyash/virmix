-- ترتيب MixCut v1: أحداث المشاهدة، وأوزان قابلة للتعديل، ودالة التغذية المرتبة.
-- مسودة للمراجعة: لا تُطبَّق على الإنتاج قبل موافقة المالك (AI_ENGINEER.md).
-- معاملة واحدة آمنة التكرار، بعد 20270115. إضافة فقط: mixcut_feed وmixcut_cards وكل جدول ودالة وسياسة سابقة كما هي.
-- قبل تطبيقها أو عند عطلها تعود الواجهة وحدها إلى mixcut_feed (الأحدث أولاً).
--
-- الشارات والاشتراك لا تدخل في الترتيب إطلاقاً: لا يُقرأ account_badges هنا.
--
-- الأحداث: صف واحد لكل مشاهد ومقطع، فلا يرفع أحد مقطعاً بتكرار فتحه، ولا يكبر الجدول مع الإعادة.
-- المدة والإكمال والإعادة والتخطي يحسبها الخادم من مدة المقطع المسجلة. مشاهدة المرء لمقطعه لا تُحتسب، ولا الزائر.
-- لا يقرأ الأحداث أي مستخدم، ولا صاحب المقطع. تُحذف مع الحساب ومع المقطع.
--
-- تعديل وزن من SQL Editor، ويسري فوراً:   update public.ranking_weights set share = 4, newcomer = 1.5;
-- العودة إلى القيم الأولى:               delete from public.ranking_weights; insert into public.ranking_weights default values;
-- إيقاف الترتيب دون نشر:                 update public.ranking_weights set enabled = false;
--
-- التراجع (يحذف الأحداث والأوزان):
--   drop function public.get_mixcut_feed_v1(int, uuid[]), public.record_video_events(jsonb);
--   drop table public.video_events, public.ranking_weights, private.video_stats;
--   drop function private.count_video_event(), private.caption_tags(text);

begin;

do $$
begin
  if to_regclass('public.mixcut_cards') is null or to_regprocedure('private.is_blocked_between(uuid, uuid)') is null
     or to_regprocedure('private.has_reported_mixcut(uuid)') is null or to_regprocedure('private.touch_profile()') is null then
    raise exception 'mixcut or safety migrations are missing' using hint = 'Apply 20261226, 20261228 and 20270115 first.';
  end if;
end;
$$;

-- ---------- الأوزان ----------

-- صف واحد. كل عمود بقيمته الأولى وحدوده، فخطأ في الكتابة يُرفض بدل أن يفسد الخلاصة
create table if not exists public.ranking_weights (
  id               boolean primary key default true check (id),
  enabled          boolean not null default true,
  -- جودة المشاهدة
  hold             double precision not null default 2    check (hold between 0 and 20),
  completion       double precision not null default 2.5  check (completion between 0 and 20),
  retention        double precision not null default 1.5  check (retention between 0 and 20),
  replay           double precision not null default 2    check (replay between 0 and 20),
  -- التفاعل
  share            double precision not null default 3    check (share between 0 and 20),
  save             double precision not null default 2.5  check (save between 0 and 20),
  comment          double precision not null default 2    check (comment between 0 and 20),
  likes            double precision not null default 1    check (likes between 0 and 20),
  -- الحداثة والجدد
  freshness        double precision not null default 1    check (freshness between 0 and 20),
  half_life_hours  double precision not null default 72   check (half_life_hours between 1 and 8760),
  newcomer         double precision not null default 1.2  check (newcomer between 0 and 20),
  new_creator      double precision not null default 0.4  check (new_creator between 0 and 20),
  expand           double precision not null default 0.6  check (expand between 0 and 20),
  -- ما رآه القارئ سابقاً ينزل
  seen             double precision not null default 3    check (seen between 0 and 50),
  -- المقطع الأطول يصعب إكماله: 0 يلغي الإنصاف
  length_fairness  double precision not null default 0.5  check (length_fairness between 0 and 2),
  -- مشاهدون افتراضيون بأداء متوسط: يمنعون الحكم من مشاهدة أو اثنتين
  prior_viewers    double precision not null default 8    check (prior_viewers between 1 and 1000),
  -- الموجات: العينة الأولى، ثم توسيع لمن صمد، وإيقاف مبكر لمن سقط
  wave_one         int not null default 30  check (wave_one between 1 and 100000),
  wave_two         int not null default 200 check (wave_two between 1 and 1000000),
  expand_hold      double precision not null default 0.55 check (expand_hold between 0 and 1),
  stop_after       int not null default 12  check (stop_after between 3 and 100000),
  stop_hold        double precision not null default 0.3  check (stop_hold between 0 and 1),
  hold_ms          int not null default 3000 check (hold_ms between 3000 and 5000),
  updated_at       timestamptz not null default now(),
  constraint ranking_weights_waves check (stop_after <= wave_one and wave_one < wave_two)
);

insert into public.ranking_weights default values on conflict (id) do nothing;

drop trigger if exists touch_ranking_weights on public.ranking_weights;
create trigger touch_ranking_weights before update on public.ranking_weights
  for each row execute function private.touch_profile();

-- للمشرف وحده: لا قراءة ولا كتابة لأي مستخدم، فلا تُعرف الأوزان ولا تُستغل
alter table public.ranking_weights enable row level security;
revoke all on public.ranking_weights from public, anon, authenticated;
grant select, insert, update, delete on public.ranking_weights to service_role;

-- ---------- الأحداث ----------

create table if not exists public.video_events (
  viewer_id     uuid not null references auth.users (id) on delete cascade,
  video_id      uuid not null references public.mixcuts (id) on delete cascade,
  -- أطول مشاهدة للمقطع في زيارة واحدة، والإعادة ضمنها. 0: تفاعل دون تشغيل
  watch_ms      int not null default 0 check (watch_ms >= 0),
  duration_ms   int not null check (duration_ms > 0),
  completed     boolean not null default false,
  replayed      boolean not null default false,
  saved         boolean not null default false,
  shared        boolean not null default false,
  commented     boolean not null default false,
  skipped_early boolean not null default false,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  primary key (viewer_id, video_id)
);
create index if not exists video_events_video_idx on public.video_events (video_id, created_at desc);
create index if not exists video_events_created_idx on public.video_events (created_at);

-- RLS دون أي سياسة: مغلق تماماً على المتصفح. الكتابة عبر record_video_events وحدها
alter table public.video_events enable row level security;
revoke all on public.video_events from public, anon, authenticated;
grant select, delete on public.video_events to service_role;

-- مجاميع كل مقطع، فلا تمر التغذية على الأحداث كلها مع كل فتح
create table if not exists private.video_stats (
  video_id  uuid primary key references public.mixcuts (id) on delete cascade,
  viewers   bigint not null default 0,
  skips     bigint not null default 0,
  completes bigint not null default 0,
  replays   bigint not null default 0,
  saves     bigint not null default 0,
  shares    bigint not null default 0,
  comments  bigint not null default 0,
  -- مجموع نسبة ما شوهد من المقطع، بحد 1 لكل مشاهد
  retention double precision not null default 0
);
alter table private.video_stats enable row level security;
revoke all on private.video_stats from public, anon, authenticated;

-- يضيف الفرق بين الصف القديم والجديد
create or replace function private.count_video_event()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  o public.video_events;
  n public.video_events;
begin
  if tg_op <> 'INSERT' then o := old; end if;
  if tg_op <> 'DELETE' then n := new; end if;
  if tg_op = 'INSERT' then
    insert into private.video_stats (video_id) values (n.video_id) on conflict (video_id) do nothing;
  end if;
  update private.video_stats s set
    viewers   = s.viewers   + coalesce(n.watch_ms > 0, false)::int - coalesce(o.watch_ms > 0, false)::int,
    skips     = s.skips     + coalesce(n.skipped_early, false)::int - coalesce(o.skipped_early, false)::int,
    completes = s.completes + coalesce(n.completed, false)::int - coalesce(o.completed, false)::int,
    replays   = s.replays   + coalesce(n.replayed, false)::int - coalesce(o.replayed, false)::int,
    saves     = s.saves     + coalesce(n.saved, false)::int - coalesce(o.saved, false)::int,
    shares    = s.shares    + coalesce(n.shared, false)::int - coalesce(o.shared, false)::int,
    comments  = s.comments  + coalesce(n.commented, false)::int - coalesce(o.commented, false)::int,
    retention = greatest(0, s.retention + least(1, coalesce(n.watch_ms::float8 / n.duration_ms, 0)) - least(1, coalesce(o.watch_ms::float8 / o.duration_ms, 0)))
  where s.video_id = coalesce(n.video_id, o.video_id);
  return null;
end;
$$;

drop trigger if exists count_video_event on public.video_events;
create trigger count_video_event after insert or update or delete on public.video_events
  for each row execute function private.count_video_event();

-- p_events: [{ id, watch_ms, saved, shared, commented }]، حتى 20 مقطعاً. يعيد عدد ما سُجّل.
-- إعادة إرسال الدفعة نفسها لا تغيّر شيئاً. المحظور وغير الجاهز ومقطع صاحب الحساب تُتجاوز بصمت
create or replace function public.record_video_events(p_events jsonb)
returns int
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_user  uuid := auth.uid();
  v_hold  int;
  v_count int;
begin
  if v_user is null then
    raise exception 'not_authenticated' using errcode = 'PT401';
  end if;
  if jsonb_typeof(p_events) is distinct from 'array' or jsonb_array_length(p_events) > 20 then
    raise exception 'invalid_events' using errcode = 'PT400';
  end if;
  select w.hold_ms into v_hold from public.ranking_weights w;
  v_hold := coalesce(v_hold, 3000);

  insert into public.video_events as t (viewer_id, video_id, watch_ms, duration_ms, completed, replayed, saved, shared, commented, skipped_early)
  select v_user, x.video_id, x.watch_ms, x.duration_ms, x.watch_ms >= x.duration_ms * 0.9, x.watch_ms >= x.duration_ms * 1.5,
         coalesce(x.saved, false), coalesce(x.shared, false), coalesce(x.commented, false), x.watch_ms > 0 and x.watch_ms < v_hold
  from (
    select m.id as video_id, coalesce(m.duration_sec, 20) * 1000 as duration_ms,
           -- ثلاث مرات على الأكثر: مقطع تُرك يدور لا يُحسب إعجاباً شديداً
           least(greatest(e.watch_ms, 0), coalesce(m.duration_sec, 20)::bigint * 3000)::int as watch_ms, e.saved, e.shared, e.commented
    from (select r.id, max(coalesce(r.watch_ms, 0)) as watch_ms, bool_or(r.saved) as saved, bool_or(r.shared) as shared, bool_or(r.commented) as commented
          from jsonb_to_recordset(p_events) as r(id uuid, watch_ms bigint, saved boolean, shared boolean, commented boolean) group by r.id) e
    join public.mixcuts m on m.id = e.id and m.status = 'ready' and m.user_id <> v_user
    where not private.is_blocked_between(v_user, m.user_id)
    order by m.id
  ) x
  on conflict (viewer_id, video_id) do update set
    watch_ms      = greatest(t.watch_ms, excluded.watch_ms),
    duration_ms   = excluded.duration_ms,
    completed     = t.completed or excluded.completed,
    replayed      = t.replayed or excluded.replayed,
    saved         = t.saved or excluded.saved,
    shared        = t.shared or excluded.shared,
    commented     = t.commented or excluded.commented,
    -- من عاد وشاهد لم يعد متخطياً
    skipped_early = greatest(t.watch_ms, excluded.watch_ms) > 0 and greatest(t.watch_ms, excluded.watch_ms) < v_hold,
    updated_at    = now();
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- ---------- التغذية ----------

create or replace function private.caption_tags(p_caption text)
returns text[]
language sql
immutable
set search_path = ''
as $$
  select coalesce(array_agg(distinct lower(t.m[1])), '{}') from regexp_matches(coalesce(p_caption, ''), '#([^\s#.,!?؟،:;]+)', 'g') as t(m);
$$;

-- p_shown: ما ظهر في هذه الزيارة بترتيبه. لا مؤشر زمني: الترتيب يتغير، والاستثناء الصريح لا يكرر ولا يُسقط.
-- الدرجة = جودة المشاهدة + التفاعل + الحداثة + دفعة الموجة - ما شاهده القارئ.
--   الموجة 1 (أقل من wave_one مشاهداً): دفعة newcomer تنقص مع كل مشاهد.
--   الموجة 2 (حتى wave_two): دفعة expand لمن بلغ صموده expand_hold وحده.
--   السقوط (بعد stop_after مشاهداً وصمود دون stop_hold): آخر القائمة، بعد كل ما سواه. لا يُخفى عن أحد.
create or replace function public.get_mixcut_feed_v1(p_limit int default 10, p_shown uuid[] default '{}')
returns setof public.mixcut_cards
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  w          public.ranking_weights;
  v_viewer   uuid := auth.uid();
  v_limit    int := least(greatest(coalesce(p_limit, 10), 1), 20);
  v_shown    uuid[] := coalesce(p_shown, '{}');
  v_ids      uuid[];
  v_creators uuid[];
  v_scores   float8[];
  v_stalled  boolean[];
  v_tags     text[];
  v_creator  uuid;
  v_last     text[] := '{}';
  v_picked   uuid[] := '{}';
  v_at       int;
begin
  if cardinality(v_shown) > 300 then
    raise exception 'too_many_ids' using errcode = 'PT400';
  end if;
  select * into w from public.ranking_weights;
  if not found or not w.enabled then
    raise exception 'ranking_disabled' using errcode = 'PT404';
  end if;

  with pool as (
    -- أحدث 500 لم تظهر بعد: ما دونها يدخل مع تقدم القارئ
    select m.id, m.user_id, m.caption, m.created_at, m.likes_count, m.views_count, coalesce(m.duration_sec, 20)::float8 as seconds
    from public.mixcuts m
    where m.status = 'ready' and m.id <> all (v_shown)
      and (v_viewer is null or (not private.is_blocked_between(v_viewer, m.user_id) and not private.has_reported_mixcut(m.id)))
    order by m.created_at desc, m.id desc
    limit 500
  ), measured as (
    select p.*, coalesce(s.viewers, 0)::float8 as n,
      coalesce(s.viewers, 0) + w.prior_viewers as d,
      -- كل نسبة تبدأ من المتوسط وتبتعد عنه بقدر ما يثبته المشاهدون
      1 - (coalesce(s.skips, 0) + 0.4 * w.prior_viewers) / (coalesce(s.viewers, 0) + w.prior_viewers) as hold_rate,
      least(1, (coalesce(s.completes, 0) + 0.35 * w.prior_viewers) / (coalesce(s.viewers, 0) + w.prior_viewers) * (greatest(p.seconds, 15) / 15) ^ w.length_fairness) as completion_rate,
      (coalesce(s.retention, 0) + 0.5 * w.prior_viewers) / (coalesce(s.viewers, 0) + w.prior_viewers) as retention_rate,
      coalesce(s.replays, 0) as replays, coalesce(s.shares, 0) as shares, coalesce(s.saves, 0) as saves, coalesce(s.comments, 0) as comments,
      case when coalesce(s.viewers, 0) > 0 then 1 - s.skips::float8 / s.viewers end as raw_hold,
      0.5 ^ (least(greatest(extract(epoch from now() - p.created_at) / 3600, 0) / w.half_life_hours, 60)) as fresh,
      (select count(*) from (select 1 from public.mixcuts x where x.user_id = p.user_id and x.status = 'ready' limit 4) q) <= 3 as few_clips,
      exists (select 1 from public.video_events e where e.viewer_id = v_viewer and e.video_id = p.id and e.watch_ms > 0) as was_seen
    from pool p left join private.video_stats s on s.video_id = p.id
  ), scored as (
    select m.id, m.user_id, m.caption, m.created_at,
      coalesce(m.n >= w.stop_after and m.raw_hold < w.stop_hold, false) as stalled,
      w.hold * m.hold_rate + w.completion * m.completion_rate + w.retention * m.retention_rate
      + w.replay  * least(1, m.replays  / m.d)
      + w.share   * least(1, m.shares   / m.d)
      + w.save    * least(1, m.saves    / m.d)
      + w.comment * least(1, m.comments / m.d)
      -- الإعجاب يأتي أيضاً ممن لم تُسجَّل مشاهدتهم
      + w.likes   * least(1, m.likes_count / (greatest(m.n, m.views_count) + w.prior_viewers))
      + w.freshness * m.fresh
      + case when m.n < w.wave_one then w.newcomer * m.fresh * (1 - m.n / w.wave_one) + case when m.few_clips then w.new_creator * m.fresh else 0 end
             when m.n < w.wave_two and m.raw_hold >= w.expand_hold then w.expand
             else 0 end
      - case when m.was_seen then w.seen else 0 end as score
    from measured m
  ), best as (
    -- منشئ واحد لا يملأ القائمة التي يُختار منها
    select s.*, row_number() over (partition by s.user_id order by s.stalled, s.score desc, s.created_at desc, s.id) as place from scored s
  ), top as (
    select * from best b where b.place <= v_limit order by b.stalled, b.score desc, b.created_at desc, b.id limit 200
  )
  select array_agg(t.id order by t.stalled, t.score desc, t.created_at desc, t.id), array_agg(t.user_id order by t.stalled, t.score desc, t.created_at desc, t.id),
         array_agg(t.score order by t.stalled, t.score desc, t.created_at desc, t.id), array_agg(t.stalled order by t.stalled, t.score desc, t.created_at desc, t.id),
         array_agg(array_to_string(private.caption_tags(t.caption), ' ') order by t.stalled, t.score desc, t.created_at desc, t.id)
  into v_ids, v_creators, v_scores, v_stalled, v_tags
  from top t;
  if v_ids is null then
    return;
  end if;

  -- آخر ما ظهر في الصفحة السابقة: التنويع يمتد بين الصفحتين
  select m.user_id, private.caption_tags(m.caption) into v_creator, v_last from public.mixcuts m where m.id = v_shown[cardinality(v_shown)];

  for i in 1 .. least(v_limit, cardinality(v_ids)) loop
    -- لا منشئ يلي نفسه، ثم لا وسم يلي نفسه، ما دام هناك بديل لم يسقط
    select g into v_at from generate_subscripts(v_ids, 1) g
    where v_ids[g] is not null
    order by v_stalled[g], coalesce(v_creators[g] = v_creator, false), coalesce(string_to_array(nullif(v_tags[g], ''), ' ') && v_last, false), v_scores[g] desc, g
    limit 1;
    v_picked := v_picked || v_ids[v_at];
    v_creator := v_creators[v_at];
    v_last := coalesce(string_to_array(nullif(v_tags[v_at], ''), ' '), '{}');
    v_ids[v_at] := null;
  end loop;

  return query
    select c.* from unnest(v_picked) with ordinality as o(id, place) join public.mixcut_cards c on c.id = o.id order by o.place;
end;
$$;

-- ---------- صلاحيات الدوال ----------

revoke all on function private.count_video_event(), private.caption_tags(text), public.record_video_events(jsonb), public.get_mixcut_feed_v1(int, uuid[])
  from public, anon, authenticated;
grant execute on function public.record_video_events(jsonb) to authenticated;
grant execute on function public.get_mixcut_feed_v1(int, uuid[]) to anon, authenticated;

commit;
