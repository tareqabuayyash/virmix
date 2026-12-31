import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, expect, it } from "vitest";

const user = (n) => `00000000-0000-4000-8000-00000000000${n}`;
const [A, B, C] = [1, 2, 3].map(user);
let db;
const apply = (name) => db.exec(readFileSync(`supabase/migrations/${name}.sql`, "utf8"));
/** id = null: زائر. */
const as = (id, sql) => db.transaction(async (tx) => {
  await tx.query("select set_config('request.jwt.claims', $1, true)", [id ? JSON.stringify({ sub: id }) : ""]);
  await tx.exec(`set local role ${id ? "authenticated" : "anon"}`);
  return tx.query(sql);
});
const seen = async (by) => (await as(by, "select body from posts order by body")).rows.map(({ body }) => body);
const policies = async () => (await db.query("select policyname, cmd, permissive, roles::text, qual, with_check from pg_policies where tablename = 'posts' order by 1")).rows;

beforeAll(async () => {
  db = new PGlite();
  await db.exec(`create role anon; create role authenticated; create role service_role; create schema auth; create table auth.users (id uuid primary key, email text);
    create function auth.uid() returns uuid language sql stable as $$ select (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')::uuid $$;
    create schema storage; create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
    create table storage.objects (id uuid, bucket_id text, name text); alter table storage.objects enable row level security;
    grant usage on schema auth, public to anon, authenticated; alter default privileges in schema public grant all on tables to anon, authenticated;`);
  for (const name of ["20261224_inbox_foundation", "20261225_profiles_and_direct_conversations", "20261227_safety_and_account_deletion", "20270107_posts", "20270108_post_visibility"]) await apply(name);
  await db.query("insert into auth.users select id from unnest($1::uuid[]) id", [[A, B, C]]);
  for (const [n, author, body] of [[1, A, "أ عام"], [2, A, "أ خاص"], [3, B, "ب عام"]]) {
    await as(author, `insert into posts (client_id, body) values ('p-170000000000${n}', '${body}')`);
    if (/عام/.test(body)) await as(author, `update posts set visibility = 'public' where client_id = 'p-170000000000${n}'`);
  }
}, 60000);
afterAll(() => db?.close());

it("يشترط الحماية أولاً، ثم يغلق الزائر دون أن يغيّر أي سياسة موجودة", async () => {
  await expect(apply("20270110_authenticated_public_posts")).rejects.toThrow("report_post");
  await db.exec("rollback");
  await apply("20270109_post_safety");
  expect(await seen(null)).toEqual(["أ عام", "ب عام"]); // الفجوة قبل هذا الملف
  const before = await policies();
  // مرتان: آمنة التكرار
  for (let i = 0; i < 2; i++) await apply("20270110_authenticated_public_posts");
  await expect(seen(null)).rejects.toMatchObject({ code: "42501" });
  const after = await policies();
  expect(after.filter(({ policyname }) => policyname !== "visitors read no posts")).toEqual(before);
  expect(after).toHaveLength(before.length + 1);
});

it("الزائر مرفوض من كل عمود وكل عملية", async () => {
  for (const sql of ["select client_id from posts", "select count(*) from posts", "insert into posts (client_id, body) values ('p-1700000000009', 'x')", "update posts set visibility = 'public'", "delete from posts"]) {
    await expect(as(null, sql)).rejects.toMatchObject({ code: "42501" });
  }
});

it("المسجّل يقرأ العام وخاصّه، والحظر سارٍ في الاتجاهين", async () => {
  expect([await seen(A), await seen(B), await seen(C)]).toEqual([["أ خاص", "أ عام", "ب عام"], ["أ عام", "ب عام"], ["أ عام", "ب عام"]]);
  await as(A, `select block_user('${B}')`);
  expect([await seen(A), await seen(B), await seen(C)]).toEqual([["أ خاص", "أ عام"], ["ب عام"], ["أ عام", "ب عام"]]);
  await as(A, `select unblock_user('${B}')`);
});

it("إعادة تشغيل 20270108 بالخطأ تعيد المنحة، ولا تعيد القراءة", async () => {
  await apply("20270108_post_visibility");
  expect([await seen(null), await seen(C)]).toEqual([[], ["أ عام", "ب عام"]]);
  await apply("20270110_authenticated_public_posts");
  await expect(seen(null)).rejects.toMatchObject({ code: "42501" });
});
