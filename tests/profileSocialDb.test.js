import { readdirSync, readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";

const user = (n) => `00000000-0000-4000-8000-00000000000${n}`;
const [A, B, C] = [1, 2, 3].map(user);
const FILE = "20270116_profile_social.sql";
let db;
let added;
const apply = (name) => db.exec(readFileSync(`supabase/migrations/${name}`, "utf8"));
const as = (id, sql, params) => db.transaction(async (tx) => {
  await tx.query("select set_config('request.jwt.claims', $1, true)", [id ? JSON.stringify({ sub: id }) : ""]);
  await tx.exec(`set local role ${id ? "authenticated" : "anon"}`);
  return (await tx.query(sql, params)).rows;
});
const keyOf = async (id) => (await db.query("select private.profile_key($1) as key", [id])).rows[0].key;
const social = async (by, key) => (await as(by, "select * from profile_social($1)", [key]))[0];
const friend = async (by, key, action) => (await as(by, "select set_friendship($1, $2) as state", [key, action]))[0].state;
const chat = async (by, key) => (await as(by, "select start_profile_chat($1) as id", [key]))[0].id;
const posts = async (by, key) => (await as(by, "select * from profile_posts($1)", [key])).map(({ body }) => body);
/** كل ما كان قبل الهجرة: الدوال وصلاحياتها والسياسات والمشغّلات والأعمدة والقيود وصلاحيات الجداول. */
const snapshot = async () => {
  const queries = {
    functions: "select p.oid::regprocedure::text n, pg_get_functiondef(p.oid) d, p.proacl::text a from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname in ('public','private') and p.prokind = 'f'",
    policies: "select * from pg_policies",
    triggers: "select pg_get_triggerdef(oid) d from pg_trigger where not tgisinternal",
    tables: "select c.oid::regclass::text t, c.relacl::text a, c.relrowsecurity r from pg_class c join pg_namespace s on s.oid = c.relnamespace where s.nspname in ('public','private')",
    columns: "select attrelid::regclass::text t, attname, atttypid, attacl::text a from pg_attribute a join pg_class c on c.oid = a.attrelid join pg_namespace s on s.oid = c.relnamespace where s.nspname in ('public','private') and attnum > 0",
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
  await db.exec("delete from public.conversations; delete from auth.users; delete from reports");
  for (const [id, name] of [[A, "أحمد"], [B, "ليلى"], [C, "فاطمة"]]) {
    await db.query("insert into auth.users values ($1, $2)", [id, `${name}@x.test`]);
    await db.query("insert into profiles (id, display_name, onboarding_completed) values ($1, $2, true) on conflict (id) do update set display_name = $2, onboarding_completed = true", [id, name]);
  }
  await db.query("insert into mixcuts (user_id, status, caption, provider, video_ref, idempotency_key) values ($1, 'ready', 'م', 'cloudflare', md5('a'), gen_random_uuid())", [A]);
  for (const [n, body] of [[1, "عام"], [2, "خاص"]]) await as(A, "insert into posts (client_id, body) values ($1, $2)", [`p-170000000000${n}`, body]);
  await as(A, "update posts set visibility = 'public' where client_id = 'p-1700000000001'");
});

it("إضافة فقط: لا شيء سابق تغيّر أو حُذف", () => {
  const none = { lost: 0, more: 0 };
  expect(added).toEqual({ functions: { lost: 0, more: 5 }, policies: none, triggers: none, tables: none, columns: none, constraints: none });
});

it("الطلب والقبول والإنهاء من الجهتين، والعدد من المقبول وحده", async () => {
  const [a, b] = [await keyOf(A), await keyOf(B)];
  expect([await friend(B, a, "request"), await friend(B, a, "request")]).toEqual(["sent", "sent"]);
  expect([(await social(B, a)).friendship, (await social(A, b)).friendship, (await social(C, a)).friendship]).toEqual(["sent", "received", "none"]);
  expect((await social(C, a)).friends_count).toBe(0);
  // طلب مقابل لا يقبل تلقائياً، والمرسل لا يقبل طلبه
  expect(await friend(A, b, "request")).toBe("received");
  await expect(friend(B, a, "accept")).rejects.toMatchObject({ message: "request_gone" });
  expect([await friend(A, b, "accept"), await friend(A, b, "accept")]).toEqual(["accepted", "accepted"]);
  expect([await social(null, a), await social(C, b)]).toMatchObject([{ friends_count: 1, friendship: "none" }, { friends_count: 1, friendship: "none" }]);
  expect([await friend(B, a, "end"), await friend(B, a, "end")]).toEqual(["none", "none"]);
  await expect(friend(A, b, "accept")).rejects.toMatchObject({ message: "request_gone" });
  await expect(friend(B, a, "blocked")).rejects.toMatchObject({ message: "invalid_value" });
});

it("الرسالة: المحادثة نفسها في كل مرة، ولا محادثة مع النفس", async () => {
  const [a, b] = [await keyOf(A), await keyOf(B)];
  const id = await chat(B, a);
  expect([await chat(B, a), await chat(A, b)]).toEqual([id, id]);
  for (const action of [chat(A, a), friend(A, a, "request")]) await expect(action).rejects.toMatchObject({ message: "own_profile" });
});

it("المنشورات: العام وحده للمسجّل، دون المُزال والمُبلَّغ عنه", async () => {
  const a = await keyOf(A);
  expect(await posts(B, a)).toEqual(["عام"]);
  await as(B, "select report_post(id, 'spam') from profile_posts($1)", [a]);
  expect([await posts(B, a), await posts(C, a)]).toEqual([[], ["عام"]]);
  await db.exec("update posts set removed_at = now()");
  expect(await posts(C, a)).toEqual([]);
});

it("الحظر في أي اتجاه يمنع كل شيء، والرد نفسه لغير الموجود", async () => {
  const a = await keyOf(A);
  await friend(B, a, "request");
  await as(A, "select block_user($1)", [B]);
  await as(C, "select block_user($1)", [A]);
  for (const by of [B, C]) {
    expect([await social(by, a), await posts(by, a)]).toEqual([undefined, []]);
    for (const action of [friend(by, a, "request"), friend(by, a, "end"), chat(by, a)]) await expect(action).rejects.toMatchObject({ code: "PT404", message: "profile_not_found" });
  }
  await expect(chat(B, user(9))).rejects.toMatchObject({ code: "PT404", message: "profile_not_found" });
});

it("الزائر: الغلاف والعدد لمن نشر مقطعاً وحده، ولا فعل ولا منشورات", async () => {
  const [a, c] = [await keyOf(A), await keyOf(C)];
  expect(Object.keys(await social(null, a))).toEqual(["cover_url", "friends_count", "friendship"]);
  expect(await social(null, c)).toBeUndefined();
  for (const call of [`set_friendship('${a}', 'request')`, `start_profile_chat('${a}')`, `profile_posts('${a}')`]) await expect(as(null, `select * from ${call}`)).rejects.toMatchObject({ code: "42501" });
  await expect(as(B, "select private.friendship_with($1)", [A])).rejects.toMatchObject({ code: "42501" });
});

it("الحدود الموجودة تسري: 10 محادثات جديدة يومياً", async () => {
  for (let n = 10; n < 21; n++) {
    const id = `00000000-0000-4000-8000-0000000000${n}`;
    await db.query("insert into auth.users values ($1, 'x')", [id]);
    await db.query("insert into profiles (id, display_name) values ($1, 'س') on conflict (id) do nothing", [id]);
    if (n < 20) await chat(B, await keyOf(id));
    else await expect(chat(B, await keyOf(id))).rejects.toMatchObject({ message: "rate_limited" });
  }
});
