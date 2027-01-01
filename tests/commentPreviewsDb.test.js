import { readdirSync, readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";

const user = (n) => `00000000-0000-4000-8000-00000000000${n}`;
const [A, B, C, D] = [1, 2, 3, 4].map(user);
const FILE = "20270123_comment_previews.sql";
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
const block = (by, target) => as(by, "select block_user($1)", [target]);
const prepare = async (by, n) => (await as(by, "select prepare_comment_image($1, $2) as path", [clip, key(n)]))[0].path;
const upload = (by, path) => as(by, "insert into storage.objects (bucket_id, name) values ('comment-images', $1)", [path]);
const DENIED = { code: "42501" };

const previews = async (by, ids = [clip]) => as(by, "select * from clip_comment_previews($1)", [ids]);
const best = async (by) => (await previews(by))[0]?.comments.map(({ body }) => body);
/** تعليق قديم: الأحدث لا يكفي وحده ليظهر. */
const age = (id, hours) => db.query("update mixcut_comments set created_at = now() - $2 * interval '1 hour' where id = $1", [id, hours]);

it("إضافة فقط: دالة واحدة، وللمسجّلين وحدهم", async () => {
  const none = { lost: 0, more: 0 };
  expect(added).toEqual({ functions: { lost: 0, more: 1 }, policies: none, triggers: none, tables: none, columns: none, constraints: none, buckets: none });
  await expect(previews(null)).rejects.toMatchObject(DENIED);
  await expect(previews(B, Array(51).fill(clip))).rejects.toMatchObject({ code: "PT400" });
  expect(readFileSync(`supabase/migrations/${FILE}`, "utf8").replace(/^\\s*--.*$/gm, "")).not.toMatch(/badge|video_events|ranking|get_mixcut_feed/);
});

it("ثلاثة على الأكثر مع العدد الكامل: صاحب المقطع ومن تتابعه أولاً، ثم النص قبل الصورة، ثم الأحدث", async () => {
  await age((await add(A, "صاحب المقطع")).id, 50);
  await age((await add(C, "متابَعة")).id, 40);
  await add(D, "حديث 1");
  await age((await add(D, "حديث 2")).id, 1);
  await upload(D, await prepare(D, 500));
  await add(D, "", { n: 500, image: true });
  const [row] = await previews(B);
  expect([row.comments_count, row.comments.map(({ body }) => body)]).toEqual([5, ["صاحب المقطع", "حديث 1", "حديث 2"]]);
  await as(B, "insert into follows (follower_id, following_id) values (auth.uid(), $1)", [C]);
  expect(await best(B)).toEqual(["متابَعة", "صاحب المقطع", "حديث 1"]);
  await db.exec("delete from mixcut_comments where body <> ''");
  const [{ comments: [only] }] = await previews(B);
  expect([only.image_path, only.is_mine, only.author_key]).toEqual([`${D}/${clip}/${key(500)}.jpg`, false, await keyOf(D)]);
});

it("الشكل نفسه كصفحة التعليقات، وعدة مقاطع في طلب واحد، ومقطع بلا تعليقات صفر", async () => {
  await add(C, "أهلاً @salem");
  const empty = (await db.query("insert into mixcuts (user_id, status, caption, video_ref, provider, rendition, duration_sec, idempotency_key) values ($1, 'ready', 'x', md5(random()::text), 'cloudflare', 720, 16, gen_random_uuid()) returning id", [A])).rows[0].id;
  const rows = await previews(B, [clip, empty]);
  expect(Object.fromEntries(rows.map(row => [row.mixcut_id, [row.comments_count, row.comments.length]]))).toEqual({ [clip]: [1, 1], [empty]: [0, 0] });
  const [page] = await as(B, "select * from clip_comments_page($1)", [clip]);
  const [shown] = rows.find(row => row.mixcut_id === clip).comments;
  expect(Object.keys(shown).sort()).toEqual(Object.keys(page).sort());
  expect(shown.mentions).toEqual(page.mentions);
});

it("الحظر في الاتجاهين والبلاغ والإزالة تخفي من المعاينة والعدد معاً", async () => {
  for (const [by, target] of [[B, C], [C, B]]) {
    await db.exec("delete from user_blocks; delete from mixcut_comments; delete from private.post_actions");
    await add(C, "محظور");
    await add(D, "ظاهر");
    await block(by, target);
    const [row] = await previews(B);
    expect([row.comments_count, row.comments.map(({ body }) => body)]).toEqual([1, ["ظاهر"]]);
  }
  const { id } = await add(D, "مُبلَّغ عنه");
  await as(B, "select report_clip_comment($1, 'spam')", [id]);
  expect(await best(B)).toEqual(["ظاهر"]);
  await db.exec("update mixcut_comments set removed_at = now()");
  expect((await previews(B))[0]).toMatchObject({ comments_count: 0, comments: [] });
  await block(A, B);
  expect(await previews(B)).toEqual([]);
});
