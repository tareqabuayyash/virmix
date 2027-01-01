import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";

const user = (n) => `00000000-0000-4000-8000-00000000000${n}`;
const clipId = (n) => `00000000-0000-4000-9000-${String(n).padStart(12, "0")}`;
const [A, B, C, D] = [1, 2, 3, 4].map(user);
const FILE = "20270115_profile_follow_search";
let db;
const apply = (name) => db.exec(readFileSync(`supabase/migrations/${name}.sql`, "utf8"));
const as = (id, sql, params) => db.transaction(async (tx) => {
  await tx.query("select set_config('request.jwt.claims', $1, true)", [id ? JSON.stringify({ sub: id }) : ""]);
  await tx.exec(`set local role ${id ? "authenticated" : "anon"}`);
  return (await tx.query(sql, params)).rows;
});
const people = async (by, q) => (await as(by, "select * from search_people($1)", [q])).map(({ display_name: name }) => name);
const posts = async (by, q) => (await as(by, "select * from search_posts($1)", [q])).map(({ body }) => body);
const clips = async (by, q) => (await as(by, "select * from search_clips($1)", [q])).map(({ caption }) => caption);
const keyOf = async (id) => (await db.query("select private.profile_key($1) as key", [id])).rows[0].key;
const open = async (by, key) => (await as(by, "select * from open_profile($1)", [key]))[0];
const follow = async (by, key, on = true) => (await as(by, "select * from set_follow($1, $2)", [key, on]))[0];
const block = (by, target) => as(by, "select block_user($1)", [target]);
const policies = async () => (await db.query("select schemaname, tablename, policyname, qual, with_check from pg_policies order by 1, 2, 3")).rows;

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
  for (const name of ["20261224_inbox_foundation", "20261225_profiles_and_direct_conversations", "20261226_mixcut_schema", "20261227_safety_and_account_deletion", "20261228_mixcut_safety",
    "20261229_profiles_onboarding", "20261230_usernames_and_details", "20270101_mixcut_moderation", "20270102_mixcut_cloudflare", "20270103_social_graph", "20270107_posts", "20270108_post_visibility",
    "20270109_post_safety", "20270110_authenticated_public_posts"]) await apply(name);
  await expect(apply(FILE)).rejects.toThrow("is missing");
  await db.exec("rollback");
  await apply("20270114_public_author_profile");
  const before = await policies();
  for (let i = 0; i < 2; i++) await apply(FILE);
  expect(await policies()).toEqual(before);
}, 60000);
afterAll(() => db?.close());
beforeEach(async () => {
  await db.exec("delete from auth.users; delete from reports");
  for (const [id, email, name, handle] of [[A, "esmen@live.test", "أحمد الفنّان", "esment1"], [B, "b@x.test", "ليلى", "test_b"], [C, "c@x.test", "فاطمة 100%", null], [D, "d@x.test", "أحمد الجديد", null]]) {
    await db.query("insert into auth.users values ($1, $2)", [id, email]);
    await db.query("insert into profiles (id, display_name, onboarding_completed) values ($1, $2, $3) on conflict (id) do update set display_name = $2, onboarding_completed = $3", [id, name, id !== D]);
    if (handle) await as(id, "select claim_username($1)", [handle]);
  }
  for (const [n, owner, status, caption] of [[1, A, "ready", "غروب البحر"], [2, A, "processing", "غروب مخفي"], [3, B, "ready", "قهوة"]]) {
    await db.query("insert into mixcuts (id, user_id, status, caption, provider, video_ref, idempotency_key) values ($1, $2, $3, $4, 'cloudflare', md5($4), gen_random_uuid())", [clipId(n), owner, status, caption]);
  }
  for (const [n, body] of [[1, "قصة عامة عن السفر"], [2, "قصة خاصة عن السفر"]]) await as(A, "insert into posts (client_id, body) values ($1, $2)", [`p-170000000000${n}`, body]);
  await as(A, "update posts set visibility = 'public' where client_id = 'p-1700000000001'");
});

it("البحث عن حساب: الاسم الظاهر واسم المستخدم، ومن جلسة حساب آخر", async () => {
  for (const q of ["أحمد", "احمد", "الفنان", "أحْمَد", "esment1", "@esment1", "ESMEN", "  esm "]) expect(await people(B, q)).toEqual(["أحمد الفنّان"]);
  expect(await people(B, "فاطمه")).toEqual(["فاطمة 100%"]);
  const [row] = await as(B, "select * from search_people('esment1')");
  expect(Object.keys(row)).toEqual(["profile_key", "display_name", "username", "avatar_url"]);
  expect(JSON.stringify(row)).not.toContain(A);
});

it("البريد لا يوصل إلى حساب، والرموز حروف عادية، والقصير والفارغ بلا نتيجة", async () => {
  for (const q of ["esmen@live.test", "live.test", "%%", "__", "%", "ا", "", null, "' or 1=1 --"]) expect(await people(B, q)).toEqual([]);
  expect(await people(B, "0%")).toEqual(["فاطمة 100%"]);
  expect([await posts(B, "%%"), await clips(B, "__")]).toEqual([[], []]);
});

it("حساب لم يكتمل لا يظهر، والزائر يبحث في المقاطع وحدها", async () => {
  expect(await people(B, "الجديد")).toEqual([]);
  for (const call of ["search_people('أحمد')", "search_posts('قصة')", `set_follow('${await keyOf(A)}', true)`]) await expect(as(null, `select * from ${call}`)).rejects.toMatchObject({ code: "42501" });
  expect(await clips(null, "غروب")).toEqual(["غروب البحر"]);
});

it("المنشورات: العام للمسجّل وحده، دون الخاص والمُزال", async () => {
  expect([await posts(B, "السفر"), await posts(A, "السفر")]).toEqual([["قصة عامة عن السفر"], []]);
  await db.exec("update posts set removed_at = now()");
  expect(await posts(B, "السفر")).toEqual([]);
});

it("الحظر في أي اتجاه يخفي الحساب ومحتواه وملفه، ويمنع المتابعة وينهيها", async () => {
  const key = await keyOf(A);
  await follow(B, key);
  await block(A, B);
  await block(C, A);
  for (const by of [B, C]) {
    expect([await people(by, "أحمد"), await posts(by, "السفر"), await clips(by, "غروب"), await open(by, key)]).toEqual([[], [], [], undefined]);
    expect(await as(by, "select * from profile_clips($1)", [key])).toEqual([]);
    await expect(follow(by, key)).rejects.toMatchObject({ code: "PT404", message: "profile_not_found" });
  }
  expect((await db.query("select 1 from follows")).rows).toEqual([]);
  // غير الموجود: الرد نفسه
  await expect(follow(B, clipId(99))).rejects.toMatchObject({ code: "PT404", message: "profile_not_found" });
});

it("المتابعة: مرة واحدة، والعدد للجميع، والإلغاء، ولا متابعة للنفس", async () => {
  const key = await keyOf(A);
  expect(await open(B, key)).toMatchObject({ profile_key: key, display_name: "أحمد الفنّان", username: "esment1", followers_count: 0, is_me: false, is_following: false });
  expect([await follow(B, key), await follow(B, key), await follow(C, key)]).toEqual([1, 1, 2].map(n => ({ is_following: true, followers_count: n })));
  expect(await open(B, key)).toMatchObject({ followers_count: 2, is_following: true });
  expect(await open(null, key)).toMatchObject({ followers_count: 2, is_following: false, is_me: false });
  expect([await follow(B, key, false), await follow(B, key, false)]).toEqual([1, 1].map(n => ({ is_following: false, followers_count: n })));
  expect((await open(A, key)).is_me).toBe(true);
  await expect(follow(A, key)).rejects.toMatchObject({ message: "own_profile" });
});

it("المفتاح ثابت، ويُفتح الملف به أو بمقطع أو بمنشور، والزائر يرى من نشر مقطعاً وحده", async () => {
  const key = await keyOf(A);
  const [byClip] = await as(null, "select * from open_profile(null, $1)", [clipId(1)]);
  const [{ id: post }] = (await db.query("select id from posts where visibility = 'public'")).rows;
  const [byPost] = await as(B, "select * from open_profile(null, null, $1)", [post]);
  expect([byClip.profile_key, byPost.profile_key]).toEqual([key, key]);
  expect((await as(null, "select * from profile_clips($1)", [key])).map(({ caption }) => caption)).toEqual(["غروب البحر"]);
  const quiet = await keyOf(C);
  expect([await open(null, quiet), (await open(B, quiet)).display_name]).toEqual([undefined, "فاطمة 100%"]);
  expect(await as(B, "select * from open_profile()")).toEqual([]);
});

it("الحد: 40 بحثاً في الدقيقة لكل حساب، والجداول الداخلية ممنوعة", async () => {
  for (let i = 0; i < 40; i++) await people(B, "أحمد");
  await expect(people(B, "أحمد")).rejects.toMatchObject({ code: "PT429", message: "rate_limited" });
  expect(await people(C, "أحمد")).toHaveLength(1);
  for (const sql of ["select * from private.profile_keys", "select * from private.searches", `select private.visible_user('${A}')`, `select private.profile_key('${A}')`]) {
    await expect(as(B, sql)).rejects.toMatchObject({ code: "42501" });
  }
});
