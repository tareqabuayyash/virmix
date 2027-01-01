import { readdirSync, readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";

const user = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const [A, B, C, D] = [1, 2, 3, 4].map(user);
const FILE = "20270124_account_types_relations.sql";
let db;
const apply = (name) => db.exec(readFileSync(`supabase/migrations/${name}`, "utf8"));
const as = (id, sql, params) => db.transaction(async (tx) => {
  await tx.query("select set_config('request.jwt.claims', $1, true)", [id ? JSON.stringify({ sub: id }) : ""]);
  await tx.exec(`set local role ${id ? "authenticated" : "anon"}`);
  return tx.query(sql, params);
});
const rows = async (...args) => (await as(...args)).rows;
const changed = async (...args) => (await as(...args)).affectedRows;
const keyOf = async (id) => (await db.query("select private.profile_key($1) as key", [id])).rows[0].key;
const counts = async (id) => Object.values((await db.query("select followers_count, friends_count from profiles where id = $1", [id])).rows[0]);
const follow = (by, id) => as(by, "insert into follows (follower_id, following_id) values ($1, $2)", [by, id]);
const request = (by, id) => as(by, "insert into friendships (requester_id, addressee_id) values ($1, $2)", [by, id]);
const answer = (by, status) => changed(by, "update friendships set status = $1", [status]);
const friend = async (by, id, action) => (await rows(by, "select set_friendship($1, $2) as state", [await keyOf(id), action]))[0].state;
const setType = (by, type) => changed(by, "update profiles set account_type = $1 where id = $2", [type, by]);
const suggest = (by, ...args) => rows(by, `select * from get_community_suggestions(${args.map((_, i) => `$${i + 1}`).join()})`, args);
const addUser = async (id, name = "س", at = "2027-01-01") => {
  await db.query("insert into auth.users values ($1, 'x@x.test')", [id]);
  await db.query("update profiles set display_name = $2, onboarding_completed = true, created_at = $3 where id = $1", [id, name, at]);
};

beforeAll(async () => {
  db = new PGlite();
  await db.exec(`create role anon; create role authenticated; create role service_role bypassrls; create schema auth; create table auth.users (id uuid primary key, email text);
    create function auth.uid() returns uuid language sql stable as $$ select (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')::uuid $$;
    create schema storage; create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
    create table storage.objects (id uuid, bucket_id text, name text, created_at timestamptz not null default now()); alter table storage.objects enable row level security;
    create function storage.foldername(name text) returns text[] language sql as $$ select string_to_array(name, '/') $$;
    grant usage on schema auth, public to anon, authenticated, service_role;
    alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
    alter default privileges in schema public grant execute on functions to anon, authenticated;`);
  for (const name of readdirSync("supabase/migrations").filter(each => each.endsWith(".sql") && each < FILE).sort()) await apply(name);
  // علاقات سابقة للهجرة: تبقى وتُعدّ
  for (const id of [A, B, C]) await addUser(id);
  await follow(B, A);
  await follow(C, A);
  await request(B, A);
  await answer(A, "accepted");
  await request(C, B);
  for (let i = 0; i < 2; i++) await apply(FILE);
}, 60000);
afterAll(() => db?.close());

it("البيانات السابقة باقية ومعدودة", async () => {
  expect([await counts(A), await counts(B), await counts(C)]).toEqual([[2, 1], [0, 1], [0, 0]]);
  expect((await db.query("select count(*)::int as n, count(distinct id)::int as ids from friendships")).rows).toEqual([{ n: 2, ids: 2 }]);
});

it("الفهارس المطلوبة موجودة، ودون فهرس مكرر بالأعمدة نفسها", async () => {
  const defs = (await db.query("select tablename t, split_part(indexdef, ' USING ', 2) d from pg_indexes where tablename in ('follows', 'friendships')")).rows.map(({ t, d }) => `${t} ${d}`);
  expect(new Set(defs).size).toBe(defs.length);
  for (const def of [
    "follows btree (follower_id, following_id)", "follows btree (following_id, created_at DESC)", "friendships btree (id)",
    "friendships btree (LEAST(requester_id, addressee_id), GREATEST(requester_id, addressee_id))",
    "friendships btree (addressee_id) WHERE (status = 'pending'::text)", "friendships btree (requester_id, status, created_at DESC)"
  ]) expect(defs).toContain(def);
});

const clean = async () => {
  await db.exec("delete from auth.users; delete from reports");
  for (const [id, name] of [[A, "أحمد"], [B, "ليلى"], [C, "فاطمة"], [D, "متجر"]]) await addUser(id, name);
};

it("الحذف بالتتابع يُنقص العدّاد", async () => {
  await db.query("delete from auth.users where id = $1", [B]);
  expect([await counts(A), await counts(C)]).toEqual([[1, 0], [0, 0]]);
});

it("نوع الحساب: يُختار مرة واحدة، ولا يغيّره إلا الخادم", async () => {
  await clean();
  await expect(setType(A, "admin")).rejects.toMatchObject({ code: "23514" });
  expect(await setType(A, "creator")).toBe(1);
  for (const type of ["merchant", null]) await expect(setType(A, type)).rejects.toMatchObject({ code: "PT403", message: "account_type_locked" });
  // القيمة نفسها، وبقية الملف: مسموح
  expect([await setType(A, "creator"), await changed(A, "update profiles set bio = 'نبذة'")]).toEqual([1, 1]);
  expect(await changed(B, "update profiles set account_type = 'brand' where id = $1", [A])).toBe(0);
  for (const column of ["followers_count", "friends_count"]) await expect(as(A, `update profiles set ${column} = 999`)).rejects.toMatchObject({ code: "42501" });
  await expect(as(A, "insert into profiles (id, account_type) values ($1, 'brand')", [user(9)])).rejects.toMatchObject({ code: "42501" });
  await db.transaction(async (tx) => {
    await tx.exec("set local role service_role");
    await tx.query("update profiles set account_type = 'brand' where id = $1", [A]);
  });
  expect((await rows(A, "select account_type from profiles"))[0].account_type).toBe("brand");
});

it("المتابعة والصداقة تحدّثان العدّاد فقط، دون نسخة الملف updated_at", async () => {
  await clean();
  const version = async () => (await db.query("select updated_at::text u from profiles where id = $1", [A])).rows[0].u;
  const before = await version();
  await follow(B, A);
  await follow(C, A);
  await expect(follow(B, A)).rejects.toMatchObject({ code: "23505" });
  expect(await counts(A)).toEqual([2, 0]);
  await request(B, A);
  expect(await counts(A)).toEqual([2, 0]);
  expect(await answer(A, "accepted")).toBe(1);
  expect([await counts(A), await counts(B)]).toEqual([[2, 1], [0, 1]]);
  expect(await rows(C, "select * from set_follow($1, false)", [await keyOf(A)])).toEqual([{ is_following: false, followers_count: 1 }]);
  await as(B, "delete from friendships");
  expect([await counts(A), await counts(B)]).toEqual([[1, 0], [0, 0]]);
  expect(await version()).toBe(before);
  await as(A, "update profiles set bio = 'جديد'");
  expect(await version()).not.toBe(before);
});

it("الحظر ينهي العلاقة في الاتجاهين ويعيد العدّادين", async () => {
  await clean();
  await follow(B, A);
  await follow(A, B);
  await request(B, A);
  await answer(A, "accepted");
  await as(A, "select block_user($1)", [B]);
  expect([await counts(A), await counts(B)]).toEqual([[0, 0], [0, 0]]);
  await expect(as(B, "update friendships set status = 'blocked'")).resolves.toMatchObject({ affectedRows: 0 });
});

it("RLS للصداقة: لا ثالث، والإلغاء للمرسل، والجواب للمستقبل وحده، والحالة blocked لا تُكتب", async () => {
  await clean();
  await request(A, B);
  await expect(request(B, A)).rejects.toMatchObject({ code: "23505" });
  await expect(as(C, "insert into friendships (requester_id, addressee_id) values ($1, $2)", [A, C])).rejects.toMatchObject({ code: "42501" });
  expect(await rows(C, "select * from friendships")).toEqual([]);
  expect([await answer(A, "accepted"), await answer(C, "accepted"), await changed(B, "delete from friendships"), await changed(C, "delete from friendships")]).toEqual([0, 0, 0, 0]);
  await expect(answer(B, "blocked")).rejects.toMatchObject({ code: "42501" });
  expect(await changed(A, "delete from friendships")).toBe(1);
  await expect(as(null, "select * from follows")).rejects.toMatchObject({ code: "42501" });
});

it("الرفض يُحفظ: المرفوض لا يكرر ولا يمحوه، ومن رفض يستطيع أن يبدأ", async () => {
  await clean();
  expect([await friend(A, B, "request"), await friend(B, A, "end")]).toEqual(["sent", "none"]);
  expect((await db.query("select status from friendships")).rows).toEqual([{ status: "declined" }]);
  await expect(friend(A, B, "request")).rejects.toMatchObject({ message: "not_allowed" });
  expect([await friend(A, B, "end"), await changed(A, "delete from friendships")]).toEqual(["none", 0]);
  await expect(friend(A, B, "request")).rejects.toMatchObject({ message: "not_allowed" });
  expect([await friend(B, A, "request"), await friend(A, B, "accept")]).toEqual(["sent", "accepted"]);
  expect([await counts(A), await counts(B)]).toEqual([[0, 1], [0, 1]]);
});

it("الشخصي يُصادَق ولا يُتابَع، والتاجر بالعكس، ومن لم يختر يقبل الاثنين", async () => {
  await clean();
  await setType(A, "personal");
  await setType(D, "merchant");
  await expect(follow(B, A)).rejects.toMatchObject({ message: "not_allowed" });
  await expect(request(B, D)).rejects.toMatchObject({ message: "not_allowed" });
  await request(B, A);
  await follow(B, D);
  await follow(B, C);
  await request(B, C);
  expect(await rows(B, "select account_type, followers_count from open_profile($1)", [await keyOf(D)])).toEqual([{ account_type: "merchant", followers_count: 1 }]);
  expect(await rows(B, "select account_type from public_profiles($1)", [[A]])).toEqual([{ account_type: "personal" }]);
});

it("المقترحات: كل حالة علاقة، دون نفسي أو محظور أو حساب غير مكتمل، ودون كشف معرّف الحساب", async () => {
  await clean();
  const [E, F, G, H] = [5, 6, 7, 8].map(user);
  for (const id of [E, F, G, H]) await addUser(id);
  await setType(D, "merchant");
  await follow(A, D);
  await request(A, B);
  await request(C, A);
  await request(E, A);
  await changed(A, "update friendships set status = 'accepted' where requester_id = $1", [E]);
  await as(A, "select block_user($1)", [F]);
  await as(G, "select block_user($1)", [A]);
  const byKey = new Map(await Promise.all([A, B, C, D, E, F, G, H].map(async (id) => [await keyOf(id), id])));
  await db.query("update profiles set onboarding_completed = false where id = $1", [H]);
  const found = await suggest(A);
  expect(Object.fromEntries(found.map(({ id, relation }) => [byKey.get(id), relation]))).toEqual({ [B]: "pending_sent", [C]: "pending_received", [D]: "following", [E]: "friends" });
  expect(found.find(({ relation }) => relation === "following")).toMatchObject({ display_name: "متجر", account_type: "merchant", followers_count: 1 });
  expect(JSON.stringify(found)).not.toContain("00000000-0000-4000-8000");
  await expect(suggest(null)).rejects.toMatchObject({ code: "42501" });
});

it("الصفحات بالمؤشر: لا تكرار ولا فقد، ولو انضم كثيرون في اللحظة نفسها", async () => {
  await clean();
  for (let n = 10; n < 35; n++) await addUser(user(n), `ش${n}`, n % 2 ? "2027-01-02" : "2027-01-03");
  const seen = [];
  for (let cursor = [], page; ; cursor = [page.at(-1).created_at, page.at(-1).id]) {
    page = await suggest(A, 7, ...cursor);
    seen.push(...page.map(({ id }) => id));
    if (page.length < 7) break;
  }
  expect([seen.length, new Set(seen).size]).toEqual([28, 28]);
  // التوقيع المختصر: المؤشر وحده
  expect(await suggest(A, 50, "2027-01-03")).toHaveLength(15);
  expect([(await suggest(A, 0)).length, (await suggest(A, 999)).length]).toEqual([1, 28]);
});

it("الأداء: المقترحات والعلاقات من الفهارس، دون فرز أو مسح", async () => {
  await clean();
  await db.exec(`set session_replication_role = replica;
    insert into auth.users select ('10000000-0000-4000-8000-' || lpad(g::text, 12, '0'))::uuid, 'x' from generate_series(1, 20000) g;
    insert into profiles (id, onboarding_completed, created_at) select ('10000000-0000-4000-8000-' || lpad(g::text, 12, '0'))::uuid, true, now() - g * interval '1 minute' from generate_series(1, 20000) g;
    insert into follows select ('10000000-0000-4000-8000-' || lpad(g::text, 12, '0'))::uuid, '${A}' from generate_series(1, 20000) g;
    set session_replication_role = origin; update profiles set followers_count = 20000 where id = '${A}'; analyze profiles; analyze follows;`);
  const plan = (await db.query(`explain select f.id from profiles f where f.onboarding_completed and f.id <> '${A}' and (f.created_at, f.id) < (now(), '${A}') order by f.created_at desc, f.id desc limit 20`)).rows.map(row => row["QUERY PLAN"]).join("\n");
  expect(plan).toContain("profiles_suggestions_idx");
  expect(plan).not.toMatch(/Sort|Seq Scan/);
  const started = performance.now();
  await db.query("delete from auth.users where id = $1", [A]);
  expect(performance.now() - started).toBeLessThan(5000);
  expect((await db.query("select count(*)::int n from follows")).rows).toEqual([{ n: 0 }]);
}, 30000);
