import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";

const user = (n) => `00000000-0000-4000-8000-00000000000${n}`;
const [A, B, C] = [1, 2, 3].map(user);
const [OPEN, SECRET] = ["p-1700000000001", "p-1700000000002"];
const FILE = "20270111_public_post_images";
let db;
const apply = (name) => db.exec(readFileSync(`supabase/migrations/${name}.sql`, "utf8"));
/** id = null: زائر. */
const as = (id, sql, params) => db.transaction(async (tx) => {
  await tx.query("select set_config('request.jwt.claims', $1, true)", [id ? JSON.stringify({ sub: id }) : ""]);
  await tx.exec(`set local role ${id ? "authenticated" : "anon"}`);
  return tx.query(sql, params);
});
const images = async (by) => (await as(by, "select name from storage.objects where bucket_id = 'post-images' order by name")).rows.map(({ name }) => name.split("/")[1]);
const policies = async () => (await db.query("select policyname, cmd, permissive, roles::text, qual, with_check from pg_policies order by schemaname, tablename, 1")).rows;

beforeAll(async () => {
  db = new PGlite();
  await db.exec(`create role anon; create role authenticated; create role service_role; create schema auth; create table auth.users (id uuid primary key, email text);
    create function auth.uid() returns uuid language sql stable as $$ select (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')::uuid $$;
    create schema storage; create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
    create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text, unique (bucket_id, name)); alter table storage.objects enable row level security;
    grant usage on schema auth, public, storage to anon, authenticated; grant all on storage.objects to anon, authenticated;
    alter default privileges in schema public grant all on tables to anon, authenticated;`);
  for (const name of ["20261224_inbox_foundation", "20261225_profiles_and_direct_conversations", "20261227_safety_and_account_deletion", "20270107_posts", "20270108_post_visibility", "20270109_post_safety"]) await apply(name);
  await expect(apply(FILE)).rejects.toThrow("protections are missing");
  await db.exec("rollback");
  await apply("20270110_authenticated_public_posts");
}, 60000);
afterAll(() => db?.close());
beforeEach(async () => {
  await db.exec("delete from auth.users; delete from reports; truncate storage.objects");
  await db.query("insert into auth.users select id from unnest($1::uuid[]) id", [[A, B, C]]);
  for (const id of [OPEN, SECRET]) {
    await as(A, "insert into posts (client_id, body, has_image) values ($1, 'نص', true)", [id]);
    await as(A, "insert into storage.objects (bucket_id, name) values ('post-images', $1)", [`${A}/${id}.jpg`]);
  }
  await as(A, "update posts set visibility = 'public' where client_id = $1", [OPEN]);
});

it("قبل الملف لا يراها غير صاحبها، وبعده صورة العام وحدها للمسجّل، ولا تتغير أي سياسة أخرى", async () => {
  expect([await images(A), await images(B)]).toEqual([[`${OPEN}.jpg`, `${SECRET}.jpg`], []]);
  const before = await policies();
  // مرتان: آمنة التكرار
  for (let i = 0; i < 2; i++) await apply(FILE);
  expect([await images(A), await images(B), await images(null)]).toEqual([[`${OPEN}.jpg`, `${SECRET}.jpg`], [`${OPEN}.jpg`], []]);
  const after = await policies();
  expect(after.filter(({ policyname }) => policyname !== "members read public post images")).toEqual(before);
  expect(after).toHaveLength(before.length + 1);
  expect((await db.query("select public from storage.buckets where id = 'post-images'")).rows).toEqual([{ public: false }]);
});

it("العودة إلى الخاص، والحظر في الاتجاهين، والإبلاغ، والإزالة: كل منها يحجب الصورة فوراً", async () => {
  const block = (by, target) => as(by, "select block_user($1)", [target]);
  await as(A, "update posts set visibility = 'private'");
  expect(await images(B)).toEqual([]);
  await as(A, "update posts set visibility = 'public' where client_id = $1", [OPEN]);
  await block(A, B);
  expect([await images(B), await images(C)]).toEqual([[], [`${OPEN}.jpg`]]);
  await as(A, "select unblock_user($1)", [B]);
  await block(B, A);
  expect(await images(B)).toEqual([]);
  await as(C, "select report_post((select id from posts where client_id = $1), 'sexual')", [OPEN]);
  expect(await images(C)).toEqual([]);
  await as(B, "select unblock_user($1)", [A]);
  expect(await images(B)).toEqual([`${OPEN}.jpg`]);
  await db.exec("update posts set removed_at = now()");
  expect([await images(B), (await images(A)).length]).toEqual([[], 2]);
});

it("قراءة فقط: لا يرفع أو يستبدل أو يحذف صورة غيره", async () => {
  expect((await as(B, "delete from storage.objects")).affectedRows).toBe(0);
  expect((await as(B, "update storage.objects set name = 'x'")).affectedRows).toBe(0);
  await expect(as(B, "insert into storage.objects (bucket_id, name) values ('post-images', $1)", [`${A}/p-1700000000009.jpg`])).rejects.toMatchObject({ code: "42501" });
});

it("اسم ملف غريب أو مجلد آخر: لا يُكشف ولا يوقف القراءة بخطأ", async () => {
  await db.query("insert into storage.objects (bucket_id, name) values ('post-images', 'x'), ('post-images', 'not-a-uuid/p-1700000000001.jpg'), ('avatars', $1), ('other', $1)", [`${A}/${OPEN}.jpg`]);
  expect((await as(B, "select bucket_id, name from storage.objects")).rows).toEqual([{ bucket_id: "post-images", name: `${A}/${OPEN}.jpg` }]);
});
