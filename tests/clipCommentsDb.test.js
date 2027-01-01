import { readdirSync, readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";

const user = (n) => `00000000-0000-4000-8000-00000000000${n}`;
const [A, B, C, D] = [1, 2, 3, 4].map(user);
const FILE = "20270122_clip_comments.sql";
let db;
let added;
let clip;
const apply = (name) => db.exec(readFileSync(`supabase/migrations/${name}`, "utf8"));
const as = (id, sql, params) => db.transaction(async (tx) => {
  await tx.query("select set_config('request.jwt.claims', $1, true)", [id ? JSON.stringify({ sub: id }) : ""]);
  await tx.exec(`set local role ${id ? "authenticated" : "anon"}`);
  return (await tx.query(sql, params)).rows;
});
const keyOf = async (id) => (await db.query("select private.profile_key($1) as key", [id])).rows[0].key;
const snapshot = async () => {
  const queries = {
    functions: "select p.oid::regprocedure::text n, pg_get_functiondef(p.oid) d, p.proacl::text a from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname in ('public','private') and p.prokind = 'f'",
    policies: "select * from pg_policies",
    triggers: "select pg_get_triggerdef(oid) d from pg_trigger where not tgisinternal",
    tables: "select c.oid::regclass::text t, c.relacl::text a, c.relrowsecurity r from pg_class c join pg_namespace s on s.oid = c.relnamespace where s.nspname in ('public','private','storage')",
    columns: "select attrelid::regclass::text t, attname, atttypid, attacl::text a from pg_attribute a join pg_class c on c.oid = a.attrelid join pg_namespace s on s.oid = c.relnamespace where s.nspname in ('public','private','storage') and attnum > 0",
    constraints: "select conrelid::regclass::text t, conname, pg_get_constraintdef(oid) d from pg_constraint",
    buckets: "select * from storage.buckets"
  };
  return Object.fromEntries(await Promise.all(Object.entries(queries).map(async ([name, sql]) => [name, (await db.query(sql)).rows.map(row => JSON.stringify(row))])));
};

beforeAll(async () => {
  db = new PGlite();
  await db.exec(`create role anon; create role authenticated; create role service_role; create schema auth; create table auth.users (id uuid primary key, email text);
    create function auth.uid() returns uuid language sql stable as $$ select (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')::uuid $$;
    create schema storage; create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
    create table storage.objects (id uuid default gen_random_uuid(), bucket_id text, name text, created_at timestamptz not null default now(), unique (bucket_id, name)); alter table storage.objects enable row level security;
    create function storage.foldername(name text) returns text[] language sql as $$ select string_to_array(name, '/') $$;
    grant usage on schema auth, public, storage to anon, authenticated; grant all on storage.objects to anon, authenticated;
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
  await db.exec("delete from public.mixcuts; delete from auth.users; delete from reports; delete from storage.objects");
  for (const [id, name, handle] of [[A, "أحمد", "ahmad"], [B, "ليلى", "layla"], [C, "فاطمة", "fatima"], [D, "سالم", "salem"]]) {
    await db.query("insert into auth.users values ($1, 'x')", [id]);
    await db.query("insert into profiles (id, display_name, onboarding_completed) values ($1, $2, true) on conflict (id) do update set display_name = $2, onboarding_completed = true", [id, name]);
    await db.query("insert into usernames (username, user_id) values ($1, $2)", [handle, id]);
  }
  clip = (await db.query("insert into mixcuts (user_id, status, caption, video_ref, provider, rendition, duration_sec, idempotency_key) values ($1, 'ready', 'x', md5(random()::text), 'cloudflare', 720, 16, gen_random_uuid()) returning id", [A])).rows[0].id;
});

const key = (n) => `00000000-0000-4000-9000-${String(n).padStart(12, "0")}`;
let serial = 0;
const add = async (by, body, { n = ++serial, image = false } = {}) => (await as(by, "select * from add_clip_comment($1, $2, $3, $4)", [clip, key(n), body, image]))[0];
const page = (by) => as(by, "select * from clip_comments_page($1)", [clip]);
const bodies = async (by) => (await page(by)).map(({ body }) => body);
const count = async (by) => (await as(by, "select * from clip_comment_counts($1)", [[clip]]))[0]?.comments_count;
const remove = async (by, id) => (await as(by, "select delete_clip_comment($1) as path", [id]))[0].path;
const block = (by, target) => as(by, "select block_user($1)", [target]);
const alerts = async (by) => (await as(by, "select * from my_notifications_v2()")).filter(({ kind }) => kind === "mention");
const suggest = async (by, prefix = "") => (await as(by, "select username from mention_suggestions($1, $2)", [clip, prefix])).map(({ username }) => username);
const prepare = async (by, n) => (await as(by, "select prepare_comment_image($1, $2) as path", [clip, key(n)]))[0].path;
const upload = (by, path) => as(by, "insert into storage.objects (bucket_id, name) values ('comment-images', $1)", [path]);
const files = async (by) => (await as(by, "select name from storage.objects where bucket_id = 'comment-images'")).map(({ name }) => name);
const DENIED = { code: "42501" };

it("إضافة فقط: لا جدول أو قيد أو سياسة أو دالة سابقة تغيّرت", () => {
  expect(Object.values(added).map(({ lost }) => lost)).toEqual(Object.values(added).map(() => 0));
  expect([added.functions.more, added.policies.more, added.triggers.more, added.buckets.more]).toEqual([16, 3, 0, 1]);
});

it("الجداول مغلقة، والزائر لا يقرأ ولا يكتب", async () => {
  await add(B, "تعليق");
  for (const by of [B, null]) for (const sql of ["select * from mixcut_comments", "delete from mixcut_comments", "update mixcut_comments set body = 'x'", "select * from comment_mentions", "insert into comment_mentions values (gen_random_uuid(), gen_random_uuid())"]) {
    await expect(as(by, sql)).rejects.toMatchObject(DENIED);
  }
  for (const run of [() => page(null), () => add(null, "x"), () => count(null), () => suggest(null), () => alerts(null)]) await expect(run()).rejects.toMatchObject(DENIED);
});

it("الحذف لصاحبه وحده: لا صاحب المقطع ولا غيره، والعدد يتبع", async () => {
  const { id } = await add(B, "أول");
  await add(C, "ثان");
  for (const by of [A, C]) await expect(remove(by, id)).rejects.toMatchObject({ code: "PT404" });
  expect([await bodies(A), await count(A)]).toEqual([["ثان", "أول"], 2]);
  expect(await remove(B, id)).toBeNull();
  await expect(remove(B, id)).rejects.toMatchObject({ code: "PT404" });
  expect([await bodies(A), await count(A)]).toEqual([["ثان"], 1]);
  expect((await page(C)).map(row => row.is_mine)).toEqual([true]);
  expect(JSON.stringify(await page(A))).not.toContain(C);
});

it("إعادة الإرسال لا تكرر، والفارغ والطويل مرفوضان، والحد في الدقيقة", async () => {
  const first = await add(B, "  مرة  ", { n: 900 });
  expect((await add(B, "مرة", { n: 900 })).id).toBe(first.id);
  expect(await bodies(B)).toEqual(["مرة"]);
  for (const body of ["   ", "ا".repeat(301)]) await expect(add(B, body)).rejects.toMatchObject({ code: "PT400" });
  for (let i = 0; i < 4; i++) await add(B, `ت${i}`);
  await expect(add(B, "زائد")).rejects.toMatchObject({ code: "PT429" });
});

it("الإشارة: مرة لكل شخص، لا لنفسك ولا لبريد أو اسم مجهول، وإشعارها يختفي مع الحذف", async () => {
  const sent = await add(B, "شكراً @Fatima و@fatima، @ahmad! @layla @nobody me@salem.com");
  expect(sent.mentions.map(({ username }) => username)).toEqual(["ahmad", "fatima"]);
  expect(sent.mentions[1].key).toBe(await keyOf(C));
  const [alert] = await alerts(C);
  expect([alert.ref, alert.target, alert.display_name]).toEqual([sent.id, clip, "ليلى"]);
  expect(JSON.stringify(alert)).not.toMatch(new RegExp(`شكراً|${B}`));
  expect([(await alerts(A)).length, (await alerts(B)).length, (await alerts(D)).length]).toEqual([1, 0, 0]);
  await remove(B, sent.id);
  expect([await alerts(C), await alerts(A)]).toEqual([[], []]);
  expect((await db.query("select * from comment_mentions")).rows).toEqual([]);
  await expect(add(B, "@aaaa @bbbb @cccc @dddd @eeee @ffff")).rejects.toMatchObject({ code: "PT400" });
});

it("الإشعارات السابقة تبقى في my_notifications_v2", async () => {
  await as(B, "select set_friendship($1, 'request')", [await keyOf(C)]);
  const rows = await as(C, "select kind, target, display_name from my_notifications_v2()");
  expect(rows).toEqual([{ kind: "request", target: null, display_name: "ليلى" }]);
});

it("الحظر في الاتجاهين: لا تعليق ولا عدد ولا إشعار ولا اقتراح ولا إشارة جديدة", async () => {
  for (const [by, target] of [[B, C], [C, B]]) {
    await db.exec("delete from user_blocks; delete from mixcut_comments; delete from private.post_actions");
    await add(B, "قبل @fatima");
    await add(C, "رد");
    await block(by, target);
    expect([await bodies(B), await bodies(C), await count(B), await count(C)]).toEqual([["قبل @fatima"], ["رد"], 1, 1]);
    expect([await alerts(C), (await page(A))[1].mentions.length]).toEqual([[], 1]);
    expect(await suggest(B)).not.toContain("fatima");
    expect((await add(B, "بعد @fatima")).mentions).toEqual([]);
  }
  // من حظره صاحب المقطع: لا يقرأ ولا يكتب ولا يُشار إليه، وتعليقه السابق يختفي عن الجميع
  await db.exec("delete from user_blocks");
  await block(A, C);
  for (const run of [() => page(C), () => add(C, "x"), () => suggest(C)]) await expect(run()).rejects.toMatchObject({ code: "PT404" });
  expect(await bodies(B)).not.toContain("رد");
  expect((await add(B, "@fatima")).mentions).toEqual([]);
});

it("الاقتراحات: المشاركون والمتابَعون والأصدقاء فقط، والمتابَع المشارك أولاً", async () => {
  expect(await suggest(B)).toEqual(["ahmad"]);
  await add(C, "حاضرة");
  await as(B, "insert into follows (follower_id, following_id) values (auth.uid(), $1)", [C]);
  expect(await suggest(B)).toEqual(["fatima", "ahmad"]);
  expect([await suggest(B, "AH"), await suggest(B, "فاط"), await suggest(B, "sal")]).toEqual([["ahmad"], ["fatima"], []]);
});

it("الصورة: حجز ثم رفع ثم تعليق، لا تُستبدل، ويراها من يرى التعليق وحده", async () => {
  await expect(upload(B, `${B}/${clip}/${key(1)}.jpg`)).rejects.toMatchObject(DENIED);
  const path = await prepare(B, 1);
  await expect(add(B, "", { n: 1, image: true })).rejects.toMatchObject({ code: "PT409" });
  await upload(B, path);
  expect([await files(C), await files(B)]).toEqual([[], [path]]);
  const sent = await add(B, "", { n: 1, image: true });
  expect([sent.image_path, await files(C)]).toEqual([path, [path]]);
  await as(B, "delete from storage.objects where name = $1", [path]);
  await expect(upload(B, path)).rejects.toMatchObject(DENIED);
  await expect(as(null, "select name from storage.objects")).resolves.toEqual([]);
  const { rows: [bucket] } = await db.query("select public, file_size_limit, allowed_mime_types from storage.buckets where id = 'comment-images'");
  expect(bucket).toMatchObject({ public: false, allowed_mime_types: ["image/jpeg"] });
  expect(Number(bucket.file_size_limit)).toBe(524288);
});

it("صورة محجوبة بعد الحظر، وحد 10 في اليوم", async () => {
  const path = await prepare(B, 1);
  await upload(B, path);
  await add(B, "", { n: 1, image: true });
  await block(C, B);
  expect(await files(C)).toEqual([]);
  for (let n = 2; n <= 10; n++) await prepare(B, n);
  await prepare(B, 10);
  await expect(prepare(B, 11)).rejects.toMatchObject({ code: "PT403" });
});

it("لا ملف يتيم: الحذف يعيد المسار، وما فات يظهر لصاحبه وحده بعد ساعة", async () => {
  const stale = async (by) => (await as(by, "select stale_comment_images() as name")).map(({ name }) => name);
  const path = await prepare(B, 1);
  await upload(B, path);
  const { id } = await add(B, "", { n: 1, image: true });
  await db.exec("update storage.objects set created_at = now() - interval '2 hours'");
  expect(await stale(B)).toEqual([]);
  expect(await remove(B, id)).toBe(path);
  expect([await stale(B), await stale(C)]).toEqual([[path], []]);
  await as(B, "delete from storage.objects where name = $1", [path]);
  // رُفعت ولم يُرسل تعليقها، ثم حُذف المقطع نفسه
  const second = await prepare(B, 2);
  await upload(B, second);
  expect(await stale(B)).toEqual([]);
  await db.exec("update storage.objects set created_at = now() - interval '2 hours'; delete from mixcuts");
  expect(await stale(B)).toEqual([second]);
});

it("البلاغ يخفي التعليق عن صاحبه ويحفظ نسخة، والحظر من التعليق، والإزالة تخفيه عن الجميع", async () => {
  const { id } = await add(B, "مسيء");
  await as(C, "select report_clip_comment($1, 'spam')", [id]);
  expect([await bodies(C), await bodies(A)]).toEqual([[], ["مسيء"]]);
  await expect(as(B, "select report_clip_comment($1, 'spam')", [id])).rejects.toMatchObject({ code: "PT400" });
  const { rows: [report] } = await db.query("select snapshot, target_type from reports");
  expect([report.target_type, report.snapshot]).toEqual(["comment", `mixcut: ${clip}\nمسيء`]);
  await as(D, "select block_clip_comment_author($1)", [id]);
  expect(await bodies(D)).toEqual([]);
  await db.exec("update mixcut_comments set removed_at = now()");
  expect(await bodies(A)).toEqual([]);
});

it("ترتيب المقاطع وأحداثها لم تُمس", () => {
  const sql = readFileSync(`supabase/migrations/${FILE}`, "utf8").replace(/^\s*--.*$/gm, "");
  expect(sql).not.toMatch(/video_events|ranking_weights|get_mixcut_feed|video_stats/);
});
