import { readdirSync, readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";

const user = (n) => `00000000-0000-4000-8000-00000000000${n}`;
const key = (n) => `00000000-0000-4000-9000-${String(n).padStart(12, "0")}`;
const [A, B, C] = [1, 2, 3].map(user);
const FILE = "20270119_lock_sent_message_images.sql";
let db;
let added;
let chat;
const apply = (name) => db.exec(readFileSync(`supabase/migrations/${name}`, "utf8"));
const as = (id, sql, params) => db.transaction(async (tx) => {
  await tx.query("select set_config('request.jwt.claims', $1, true)", [id ? JSON.stringify({ sub: id }) : ""]);
  await tx.exec(`set local role ${id ? "authenticated" : "anon"}`);
  return (await tx.query(sql, params)).rows;
});
const prepare = async (by, n, to = chat) => (await as(by, "select prepare_message_image($1, $2) as path", [to, key(n)]))[0].path;
const upload = (by, path) => as(by, "insert into storage.objects (bucket_id, name) values ('message-images', $1)", [path]);
const sendImage = async (by, n, body = "", to = chat) => (await as(by, "select * from send_image_message($1, $2, $3)", [to, body, key(n)]))[0];
async function image(by, n, body) {
  const path = await prepare(by, n);
  await upload(by, path);
  return { path, message: await sendImage(by, n, body) };
}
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
    create table storage.objects (id uuid default gen_random_uuid(), bucket_id text, name text, unique (bucket_id, name)); alter table storage.objects enable row level security;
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
  await db.exec("delete from public.conversations; delete from auth.users; delete from reports; delete from storage.objects");
  for (const id of [A, B, C]) {
    await db.query("insert into auth.users values ($1, 'x')", [id]);
    await db.query("insert into profiles (id, display_name, onboarding_completed) values ($1, 'س', true) on conflict (id) do update set onboarding_completed = true", [id]);
  }
  const { rows: [{ k }] } = await db.query("select private.profile_key($1) k", [B]);
  chat = (await as(A, "select start_profile_chat($1) as id", [k]))[0].id;
});

const remove = (by, path) => as(by, "delete from storage.objects where name = $1", [path]);
const refused = { code: "42501" };

it("إضافة فقط: دالة وسياسة، ولا شيء سابق تغيّر", () => {
  const none = { lost: 0, more: 0 };
  expect(added).toEqual({ functions: { lost: 0, more: 1 }, policies: { lost: 0, more: 1 }, triggers: none, tables: none, columns: none, constraints: none, buckets: none });
});

it("الصورة المرسلة لا تُستبدل بعد حذفها، والتي لم تُرسل تُعاد", async () => {
  const { path } = await image(A, 1, "");
  await remove(A, path);
  await expect(upload(A, path)).rejects.toMatchObject(refused);
  const draft = await prepare(A, 2);
  await upload(A, draft);
  await remove(A, draft);
  await upload(A, draft);
  expect((await sendImage(A, 2)).id).toBeTruthy();
  // إعادة الإرسال بعد ضياع الرد تعيد الرسالة نفسها
  expect((await sendImage(A, 2)).id).toBe((await sendImage(A, 2)).id);
});

it("الطرف الآخر يرسل بالمفتاح نفسه، والمجلدات الأخرى واسم غير صالح كما كانت", async () => {
  await image(A, 1, "");
  await image(B, 1, "");
  await as(A, "insert into storage.objects (bucket_id, name) values ('avatars', $1)", [`${A}/avatar.jpg`]);
  await expect(upload(A, "x/../y.jpg")).rejects.toMatchObject(refused);
  await expect(upload(null, `${A}/a/b.jpg`)).rejects.toMatchObject(refused);
});
