import { readdirSync, readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, expect, it } from "vitest";

const user = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const [A, B, C, D] = [1, 2, 3, 4].map(user);
const FILE = "20270126_community_suggestions.sql";
let db;
const apply = (name) => db.exec(readFileSync(`supabase/migrations/${name}`, "utf8"));
const as = (id, sql, params) => db.transaction(async (tx) => {
  await tx.query("select set_config('request.jwt.claims', $1, true)", [id ? JSON.stringify({ sub: id }) : ""]);
  await tx.exec(`set local role ${id ? "authenticated" : "anon"}`);
  return tx.query(sql, params);
});
const rows = async (...args) => (await as(...args)).rows;
const keyOf = async (id) => (await db.query("select private.profile_key($1) as key", [id])).rows[0].key;
const follow = (by, id) => as(by, "insert into follows (follower_id, following_id) values ($1, $2)", [by, id]);
const request = (by, id) => as(by, "insert into friendships (requester_id, addressee_id) values ($1, $2)", [by, id]);
const setType = (id, type) => db.query("update profiles set account_type = $2 where id = $1", [id, type]);
const suggest = (by, kind = "all", limit = 20, ...cursor) => rows(by, "select * from get_community_suggestions($1, $2, $3, $4)", [limit, cursor[0] ?? null, cursor[1] ?? null, kind]);
const names = async (...args) => (await suggest(...args)).map(({ display_name: name }) => name);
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
  for (let i = 0; i < 2; i++) await apply(FILE);
}, 60000);
afterAll(() => db?.close());

const clean = async () => {
  await db.exec("delete from auth.users; delete from reports");
  for (const [id, name, type] of [[A, "أنا", "personal"], [B, "شخصي", "personal"], [C, "بلا نوع", null], [D, "متجر", "merchant"]]) {
    await addUser(id, name);
    await setType(id, type);
  }
};

it("الأقسام حسب زر الحساب، ومن لم يختر نوعه مع الأصدقاء", async () => {
  await clean();
  expect((await names(A)).sort()).toEqual(["بلا نوع", "شخصي", "متجر"].sort());
  expect((await names(A, "friends")).sort()).toEqual(["بلا نوع", "شخصي"].sort());
  expect(await names(A, "follow")).toEqual(["متجر"]);
  await expect(suggest(A, "spam")).rejects.toMatchObject({ message: "invalid_kind" });
  await expect(suggest(null)).rejects.toMatchObject({ code: "42501" });
});

it("نداء الواجهة السابقة دون p_kind يعمل، والدالة واحدة غير ملتبسة", async () => {
  await clean();
  expect(await rows(A, "select id from get_community_suggestions(p_limit => 20, p_cursor => null, p_cursor_id => null)")).toHaveLength(3);
  expect((await db.query("select proacl::text a from pg_proc where proname = 'get_community_suggestions'")).rows.map(({ a }) => /(^|[{,])(anon)?=X/.test(a))).toEqual([false]);
});

it("المرتبطون والمحظورون مستبعدون، والطلب الوارد يبقى بحالته، والعدد من العمود المخزّن", async () => {
  await clean();
  const [E, F, G, H] = [5, 6, 7, 8].map(user);
  for (const [id, name] of [[E, "طلبي"], [F, "صديق"], [G, "حظرته"], [H, "حظرني"]]) await addUser(id, name);
  await request(A, E);
  await request(F, A);
  await as(A, "update friendships set status = 'accepted'");
  await request(B, A);
  await request(C, A);
  await as(A, "update friendships set status = 'declined' where requester_id = $1", [C]);
  await as(A, "select block_user($1)", [G]);
  await as(H, "select block_user($1)", [A]);
  await follow(E, D);
  expect((await suggest(A)).map(({ display_name: name, relation, followers_count: count }) => [name, relation, count]).sort()).toEqual([["شخصي", "pending_received", 0], ["متجر", "none", 1]].sort());
  await follow(A, D);
  expect(await names(A, "follow")).toEqual([]);
  expect(JSON.stringify(await suggest(A))).not.toContain("00000000-0000-4000-8000");
});

it("صفحات كل قسم بالمؤشر دون تكرار أو فقد، ولو انضم كثيرون في اللحظة نفسها", async () => {
  await clean();
  for (let n = 10; n < 40; n++) {
    await addUser(user(n), `ش${n}`, n % 2 ? "2027-01-02" : "2027-01-03");
    await setType(user(n), n % 3 ? "personal" : "brand");
  }
  for (const [kind, total] of [["all", 33], ["friends", 22], ["follow", 11]]) {
    const seen = [];
    for (let cursor = [], page; ; cursor = [page.at(-1).created_at, page.at(-1).id]) {
      page = await suggest(A, kind, 5, ...cursor);
      seen.push(...page.map(({ id }) => id));
      if (page.length < 5) break;
    }
    expect([kind, seen.length, new Set(seen).size]).toEqual([kind, total, total]);
  }
});

it("قسم نادر بين كثيرين يُقرأ من فهرسه دون فرز أو مسح", async () => {
  await clean();
  await db.exec(`set session_replication_role = replica;
    insert into auth.users select ('10000000-0000-4000-8000-' || lpad(g::text, 12, '0'))::uuid, 'x' from generate_series(1, 20000) g;
    insert into profiles (id, onboarding_completed, account_type, created_at) select ('10000000-0000-4000-8000-' || lpad(g::text, 12, '0'))::uuid, true, case when g % 1000 = 0 then 'brand' else 'personal' end, now() - g * interval '1 minute' from generate_series(1, 20000) g;
    set session_replication_role = origin; analyze profiles;`);
  const plan = (await db.query(`explain select f.id from profiles f where f.onboarding_completed and f.id <> '${A}' and (case when f.account_type in ('merchant', 'creator', 'brand') then 'follow' else 'friends' end) = 'follow'
    and (f.created_at, f.id) < (now(), '${A}') order by f.created_at desc, f.id desc limit 20`)).rows.map(row => row["QUERY PLAN"]).join("\n");
  expect(plan).toContain("profiles_suggestions_kind_idx");
  expect(plan).not.toMatch(/Sort|Seq Scan/);
  expect(await suggest(A, "follow")).toHaveLength(20);
}, 30000);
