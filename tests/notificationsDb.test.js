import { readdirSync, readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";

const user = (n) => `00000000-0000-4000-8000-00000000000${n}`;
const [A, B, C] = [1, 2, 3].map(user);
const FILE = "20270118_live_notifications.sql";
let db;
let added;
const apply = (name) => db.exec(readFileSync(`supabase/migrations/${name}`, "utf8"));
const as = (id, sql, params) => db.transaction(async (tx) => {
  await tx.query("select set_config('request.jwt.claims', $1, true)", [id ? JSON.stringify({ sub: id }) : ""]);
  await tx.exec(`set local role ${id ? "authenticated" : "anon"}`);
  return (await tx.query(sql, params)).rows;
});
const mine = async (by) => (await as(by, "select * from my_notifications()")).map(row => `${row.kind}:${row.display_name}`).sort();
const keyOf = async (id) => (await db.query("select private.profile_key($1) as key", [id])).rows[0].key;
const friend = async (by, to, action) => as(by, "select set_friendship($1, $2)", [await keyOf(to), action]);
const chat = async (by, to) => (await as(by, "select start_profile_chat($1) as id", [await keyOf(to)]))[0].id;
const say = (by, id, body = "نص") => as(by, "select send_message_idempotent($1, $2, gen_random_uuid())", [id, body]);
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
  await db.exec("delete from public.conversations; delete from auth.users");
  for (const [id, name] of [[A, "أحمد"], [B, "ليلى"], [C, "فاطمة"]]) {
    await db.query("insert into auth.users values ($1, 'x')", [id]);
    await db.query("insert into profiles (id, display_name) values ($1, $2) on conflict (id) do update set display_name = $2", [id, name]);
  }
});

it("إضافة فقط: دالة واحدة، ولا جدول أو سياسة أو trigger", () => {
  const none = { lost: 0, more: 0 };
  expect(added).toEqual({ functions: { lost: 0, more: 1 }, policies: none, triggers: none, tables: none, constraints: none });
});

it("طلب الصداقة للمستقبِل، والقبول للمرسل، ولا شيء بعد الإنهاء", async () => {
  await friend(A, B, "request");
  expect([await mine(A), await mine(B), await mine(C)]).toEqual([[], ["request:أحمد"], []]);
  await friend(B, A, "accept");
  expect([await mine(A), await mine(B)]).toEqual([["accepted:ليلى"], []]);
  await friend(A, B, "end");
  expect(await mine(A)).toEqual([]);
});

it("القبول القديم لا يظهر", async () => {
  await friend(A, B, "request");
  await friend(B, A, "accept");
  await db.exec("alter table friendships disable trigger touch_friendship; update friendships set updated_at = now() - interval '8 days'; alter table friendships enable trigger touch_friendship");
  expect(await mine(A)).toEqual([]);
});

it("الرسائل: سطر لكل محادثة مهما كثرت، ويختفي بعد الرد، ولا نص ولا معرّف حساب", async () => {
  const [ab, ca] = [await chat(A, B), await chat(C, A)];
  expect(await mine(B)).toEqual([]);
  for (let i = 0; i < 4; i++) await say(A, ab, "سر");
  await say(C, ca);
  expect([await mine(A), await mine(B)]).toEqual([["message:فاطمة"], ["message:أحمد"]]);
  const [row] = await as(B, "select * from my_notifications()");
  expect(Object.keys(row)).toEqual(["kind", "ref", "display_name", "avatar_url", "happened_at"]);
  expect(row.ref).toBe(ab);
  expect(JSON.stringify(row)).not.toMatch(new RegExp(`سر|${A}`));
  await say(B, ab);
  expect([await mine(A), await mine(B)]).toEqual([["message:فاطمة", "message:ليلى"], []]);
});

it("الحظر في أي اتجاه يُسكت كل شيء عن الطرفين، ولا يمس غيرهما", async () => {
  for (const [by, target] of [[A, B], [B, A]]) {
    await db.exec("delete from user_blocks; delete from friendships; delete from conversations");
    const [ab, ba] = [await chat(A, B), await chat(C, B)];
    await say(A, ab);
    await say(C, ba);
    await friend(A, B, "request");
    expect(await mine(B)).toEqual(["message:أحمد", "message:فاطمة", "request:أحمد"]);
    await as(by, "select block_user($1)", [target]);
    expect([await mine(A), await mine(B)]).toEqual([[], ["message:فاطمة"]]);
  }
});

it("الزائر مرفوض", async () => {
  await expect(mine(null)).rejects.toMatchObject({ code: "42501" });
});
