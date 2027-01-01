import { readdirSync, readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";

const user = (n) => `00000000-0000-4000-8000-00000000000${n}`;
const [A, B, C] = [1, 2, 3].map(user);
const FILE = "20270121_feed_ranking_v1.sql";
let db;
let added;
const apply = (name) => db.exec(readFileSync(`supabase/migrations/${name}`, "utf8"));
const as = (id, sql, params) => db.transaction(async (tx) => {
  await tx.query("select set_config('request.jwt.claims', $1, true)", [id ? JSON.stringify({ sub: id }) : ""]);
  await tx.exec(`set local role ${id ? "authenticated" : "anon"}`);
  return (await tx.query(sql, params)).rows;
});
const snapshot = async () => {
  const queries = {
    functions: "select p.oid::regprocedure::text n, pg_get_functiondef(p.oid) d, p.proacl::text a from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname in ('public','private') and p.prokind = 'f'",
    policies: "select * from pg_policies",
    triggers: "select pg_get_triggerdef(oid) d from pg_trigger where not tgisinternal",
    tables: "select c.oid::regclass::text t, c.relacl::text a, c.relrowsecurity r from pg_class c join pg_namespace s on s.oid = c.relnamespace where s.nspname in ('public','private','storage')",
    constraints: "select conrelid::regclass::text t, conname, pg_get_constraintdef(oid) d from pg_constraint"
  };
  return Object.fromEntries(await Promise.all(Object.entries(queries).map(async ([name, sql]) => [name, (await db.query(sql)).rows.map(row => JSON.stringify(row))])));
};

beforeAll(async () => {
  db = new PGlite();
  await db.exec(`create role anon; create role authenticated; create role service_role; create schema auth; create table auth.users (id uuid primary key, email text);
    create function auth.uid() returns uuid language sql stable as $$ select (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')::uuid $$;
    create schema storage; create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
    create table storage.objects (id uuid, bucket_id text, name text); alter table storage.objects enable row level security;
    create function storage.foldername(name text) returns text[] language sql as $$ select string_to_array(name, '/') $$;
    grant usage on schema auth, public to anon, authenticated;
    alter default privileges in schema public grant all on tables to anon, authenticated;
    alter default privileges in schema public grant execute on functions to anon, authenticated;`);
  for (const name of readdirSync("supabase/migrations").filter(each => each.endsWith(".sql") && each < FILE).sort()) await apply(name);
  const before = await snapshot();
  for (let i = 0; i < 2; i++) await apply(FILE);
  const after = await snapshot();
  added = Object.fromEntries(Object.entries(before).map(([name, rows]) => [name, { lost: rows.filter(row => !after[name].includes(row)).length, more: after[name].length - rows.length }]));
}, 60000);
afterAll(() => db?.close());
beforeEach(async () => {
  await db.exec("delete from public.ranking_weights; insert into public.ranking_weights default values");
  await db.exec("delete from public.conversations; delete from auth.users");
  for (const [id, name] of [[A, "أحمد"], [B, "ليلى"], [C, "فاطمة"]]) {
    await db.query("insert into auth.users values ($1, 'x')", [id]);
    await db.query("insert into profiles (id, display_name) values ($1, $2) on conflict (id) do update set display_name = $2", [id, name]);
  }
});

const DENIED = { code: "42501" };
const people = Array.from({ length: 60 }, (_, i) => `00000000-0000-4000-9000-${String(i + 1).padStart(12, "0")}`);
/** ageHours: عمر المقطع. */
const clip = async (owner, { caption = "x", ageHours = 24, seconds = 16, status = "ready" } = {}) => (await db.query(
  "insert into mixcuts (user_id, status, caption, video_ref, provider, rendition, duration_sec, idempotency_key, created_at) values ($1, $2, $3, md5(random()::text), 'cloudflare', 720, $4, gen_random_uuid(), now() - $5 * interval '1 hour') returning id",
  [owner, status, caption, seconds, ageHours])).rows[0].id;
const record = async (by, ...events) => (await as(by, "select record_video_events($1) as n", [JSON.stringify(events)]))[0].n;
const feed = async (by, shown = [], limit = 10) => (await as(by, "select id from get_mixcut_feed_v1($1, $2)", [limit, shown])).map(({ id }) => id);
const set = (sql) => db.exec(`update ranking_weights set ${sql}`);
const stats = async (id) => (await db.query("select viewers::int, skips::int, completes::int, replays::int, saves::int, shares::int, comments::int, round(retention::numeric, 2)::float8 as retention from private.video_stats where video_id = $1", [id])).rows[0];
/** count مشاهداً شاهدوا ms. */
const audience = async (id, count, ms, extra = {}) => {
  await db.query("insert into auth.users select unnest($1::uuid[]), 'x' on conflict do nothing", [people.slice(0, count)]);
  for (const person of people.slice(0, count)) await record(person, { id, watch_ms: ms, ...extra });
};

it("إضافة فقط: لا شيء سابق تغيّر", () => {
  expect(Object.values(added).map(({ lost }) => lost)).toEqual(Object.values(added).map(() => 0));
  expect([added.functions.more, added.policies.more, added.triggers.more]).toEqual([4, 0, 2]);
});

it("الجدولان مغلقان على المستخدم والزائر، والأوزان للمشرف بحدودها", async () => {
  for (const by of [A, null]) {
    for (const sql of ["select * from video_events", "delete from video_events", "insert into video_events (viewer_id, video_id, duration_ms) values (gen_random_uuid(), gen_random_uuid(), 1)",
      "select * from ranking_weights", "update ranking_weights set share = 20", "select * from private.video_stats"]) await expect(as(by, sql)).rejects.toMatchObject(DENIED);
  }
  await expect(record(null, {})).rejects.toMatchObject(DENIED);
  for (const sql of ["share = -1", "hold_ms = 1000", "stop_after = 100, wave_one = 50"]) await expect(set(sql)).rejects.toMatchObject({ code: "23514" });
  const { rows: [can] } = await db.query("select has_table_privilege('service_role', 'ranking_weights', 'update') as u");
  expect(can.u).toBe(true);
});

it("الخادم يحسب الإكمال والإعادة والتخطي، وصف واحد لكل مشاهد مهما أعاد الإرسال", async () => {
  const id = await clip(A, { seconds: 20 });
  expect(await record(B, { id, watch_ms: 1000 })).toBe(1);
  expect(await stats(id)).toEqual({ viewers: 1, skips: 1, completes: 0, replays: 0, saves: 0, shares: 0, comments: 0, retention: 0.05 });
  const full = { id, watch_ms: 31000, saved: true, shared: true, commented: true };
  for (let i = 0; i < 3; i++) await record(B, full, full);
  await record(B, { id, watch_ms: 500 });
  expect(await stats(id)).toEqual({ viewers: 1, skips: 0, completes: 1, replays: 1, saves: 1, shares: 1, comments: 1, retention: 1 });
  await record(C, { id, watch_ms: 9e9 });
  expect((await db.query("select max(watch_ms) as ms from video_events")).rows[0].ms).toBe(60000);
  await db.query("delete from auth.users where id = $1", [B]);
  expect((await stats(id)).viewers).toBe(1);
});

it("لا يُحتسب مقطعي لي، ولا المحظور ولا غير الجاهز، والدفعة الكبيرة تُرفض", async () => {
  const [mine, hidden, blocked] = [await clip(A), await clip(B, { status: "processing" }), await clip(C)];
  await as(C, "select block_user($1)", [A]);
  expect(await record(A, ...[mine, hidden, blocked].map(id => ({ id, watch_ms: 9000 })))).toBe(0);
  await expect(record(A, ...Array(21).fill({ id: mine }))).rejects.toMatchObject({ code: "PT400" });
});

it("الصمود والإكمال يرفعان، والمتخطَّى بعد العينة ينزل إلى الآخر ولا يختفي", async () => {
  const [weak, strong, fresh] = [await clip(A, { ageHours: 1 }), await clip(B, { ageHours: 100 }), await clip(C, { ageHours: 400 })];
  await audience(weak, 12, 1000);
  await audience(strong, 12, 16000);
  expect(await feed(null)).toEqual([strong, fresh, weak]);
});

it("دفعة الجديد، ثم توسيع لمن صمد وحده", async () => {
  const [old, newest] = [await clip(A, { ageHours: 500 }), await clip(B, { ageHours: 1 })];
  expect(await feed(null)).toEqual([newest, old]);
  await set("freshness = 0, newcomer = 0, new_creator = 0, hold = 0, completion = 0, retention = 0, wave_one = 12, expand = 5");
  await audience(newest, 15, 1000);
  await audience(old, 15, 5000);
  expect(await feed(null)).toEqual([old, newest]);
  await db.exec("delete from video_events");
  expect(await feed(null)).toEqual([newest, old]);
});

it("الأوزان تسري فوراً: المشاركة أثقل من الإعجاب، وعكسها يعكس الترتيب", async () => {
  const [sharedClip, liked] = [await clip(A, { ageHours: 50 }), await clip(B, { ageHours: 50 })];
  await audience(sharedClip, 10, 8000, { shared: true });
  await audience(liked, 10, 8000);
  await db.query("update mixcuts set likes_count = 10 where id = $1", [liked]);
  expect(await feed(null)).toEqual([sharedClip, liked]);
  await set("share = 0, likes = 20");
  expect(await feed(null)).toEqual([liked, sharedClip]);
});

it("إنصاف الأطول: نسبة إكمال واحدة ترفع المقطع الأطول، والوزن 0 يلغي ذلك", async () => {
  await set("freshness = 0, newcomer = 0, new_creator = 0, retention = 0, hold = 0, expand = 0");
  const [long, short] = [await clip(A, { ageHours: 50, seconds: 30 }), await clip(B, { ageHours: 49, seconds: 15 })];
  for (const [id, ms] of [[long, 30000], [short, 15000]]) {
    await audience(id, 10, 4000);
    await audience(id, 4, ms);
  }
  expect(await feed(null)).toEqual([long, short]);
  await set("length_fairness = 0");
  expect(await feed(null)).toEqual([short, long]);
});

it("التنويع: لا منشئ يلي نفسه ولا وسم ما دام هناك بديل، وبين الصفحات أيضاً", async () => {
  const owners = {};
  for (let i = 0; i < 4; i++) owners[await clip(A, { ageHours: 1 + i })] = "A";
  for (let i = 0; i < 2; i++) owners[await clip(B, { ageHours: 300 + i })] = "B";
  for (let i = 0; i < 2; i++) owners[await clip(C, { ageHours: 600 + i })] = "C";
  const all = await feed(null);
  const names = all.map(id => owners[id]);
  expect(names.slice(0, 7).some((name, i) => name === names[i - 1])).toBe(false);
  const first = await feed(null, [], 3);
  const second = await feed(null, first, 3);
  expect(first.some(id => second.includes(id))).toBe(false);
  expect(owners[second[0]]).not.toBe(owners[first.at(-1)]);
  await db.exec("delete from mixcuts");
  const tags = {};
  for (const [owner, caption, ageHours] of [[A, "أول #رحلات", 1], [B, "ثان #رحلات", 2], [C, "ثالث #طبخ", 300]]) tags[await clip(owner, { caption, ageHours })] = caption;
  expect((await feed(null)).map(id => tags[id])).toEqual(["أول #رحلات", "ثالث #طبخ", "ثان #رحلات"]);
});

it("منشئ واحد فقط: الصفحات كاملة ولا شيء يضيع أو يتكرر", async () => {
  for (let i = 0; i < 25; i++) await clip(A, { ageHours: i });
  const seen = [];
  for (const size of [10, 10, 5, 0]) {
    const page = await feed(null, seen);
    expect(page).toHaveLength(size);
    seen.push(...page);
  }
  expect(new Set(seen).size).toBe(25);
  await expect(feed(null, Array(301).fill(seen[0]))).rejects.toMatchObject({ code: "PT400" });
});

it("المحظور في الاتجاهين والمُبلَّغ عنه وغير الجاهز لا تظهر، وما شاهدته ينزل", async () => {
  const [byB, byC] = [await clip(B, { ageHours: 1 }), await clip(C, { ageHours: 100 })];
  await clip(C, { status: "processing" });
  expect(await feed(A)).toEqual([byB, byC]);
  await record(A, { id: byB, watch_ms: 16000 });
  expect(await feed(A)).toEqual([byC, byB]);
  await as(A, "select report_mixcut($1, 'spam')", [byC]);
  expect(await feed(A)).toEqual([byB]);
  for (const [by, target] of [[A, B], [B, A]]) {
    await db.exec("delete from user_blocks");
    await as(by, "select block_user($1)", [target]);
    expect(await feed(A)).toEqual([]);
  }
});

it("الشارة لا تدخل في الترتيب، والمشرف يوقفه دون نشر", async () => {
  await clip(A, { ageHours: 5 });
  await clip(B, { ageHours: 50 });
  const before = await feed(null);
  await db.query("insert into account_badges (user_id, badge_tier) values ($1, 'pro')", [B]);
  expect(await feed(null)).toEqual(before);
  const sql = readFileSync(`supabase/migrations/${FILE}`, "utf8").replace(/^\s*--.*$/gm, "");
  expect(sql).not.toMatch(/badge|subscription|is_verified/);
  await set("enabled = false");
  await expect(feed(null)).rejects.toMatchObject({ code: "PT404" });
});
