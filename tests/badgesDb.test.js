import { readdirSync, readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";

const user = (n) => `00000000-0000-4000-8000-00000000000${n}`;
const [A, B, C] = [1, 2, 3].map(user);
const FILE = "20270120_account_badges.sql";
let db;
let added;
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

const grant = (id, tier, { verified = false, ends = null } = {}) => db.query(
  "insert into account_badges (user_id, badge_tier, is_verified, subscription_ends_at) values ($1, $2, $3, now() + $4::interval) on conflict (user_id) do update set badge_tier = excluded.badge_tier, is_verified = excluded.is_verified, subscription_ends_at = excluded.subscription_ends_at",
  [id, tier, verified, ends]);
const shown = async (by, refs) => Object.fromEntries((await as(by, "select * from public_badges($1)", [refs])).map(({ ref, badge }) => [ref, badge]));
const clip = async (id) => (await db.query("insert into mixcuts (user_id, status, caption, video_ref, provider, duration_sec, idempotency_key) values ($1, 'ready', 'x', md5(random()::text), 'cloudflare', 16, gen_random_uuid()) returning id", [id])).rows[0].id;
const DENIED = { code: "42501" };

it("إضافة فقط: جدول ودالتان وtrigger وسياسة قراءة، ولا شيء سابق تغيّر", () => {
  expect(Object.values(added).map(({ lost }) => lost)).toEqual(Object.values(added).map(() => 0));
  expect([added.functions.more, added.policies.more, added.triggers.more, added.tables.more]).toEqual([2, 1, 1, 2]); // الجدول وفهرس مفتاحه
});

it("صاحب الحساب لا يكتب شيئاً من شارته، ولا الزائر، والخادم يكتب", async () => {
  await grant(A, "supporter");
  for (const by of [A, B, null]) {
    for (const sql of ["update account_badges set badge_tier = 'pro'", "update account_badges set is_verified = true", "update account_badges set daily_video_limit = 200",
      "update account_badges set subscription_ends_at = null", "delete from account_badges", "insert into account_badges (user_id, badge_tier) values (auth.uid(), 'pro')"]) {
      await expect(as(by, sql)).rejects.toMatchObject(DENIED);
    }
  }
  // لا تكفي ثغرة في الإذن وحده: لا سياسة كتابة
  await db.exec("grant insert, update, delete on account_badges to authenticated");
  await as(A, "update account_badges set badge_tier = 'pro'");
  await as(A, "delete from account_badges");
  await expect(as(B, "insert into account_badges (user_id, badge_tier) values (auth.uid(), 'pro')")).rejects.toMatchObject(DENIED);
  await db.exec("revoke insert, update, delete on account_badges from authenticated");
  expect((await db.query("select badge_tier from account_badges")).rows).toEqual([{ badge_tier: "supporter" }]);
  const { rows: [can] } = await db.query("select has_table_privilege('service_role', 'account_badges', 'update') as u, has_table_privilege('service_role', 'account_badges', 'insert') as i");
  expect(can).toEqual({ u: true, i: true });
});

it("صاحب الحساب يقرأ صفه وحده، وغيره يرى الشارة دون التاريخ أو الحد", async () => {
  await grant(A, "pro", { ends: "5 days" });
  await grant(B, "supporter");
  expect((await as(A, "select user_id from account_badges"))).toEqual([{ user_id: A }]);
  await expect(as(null, "select * from account_badges")).rejects.toMatchObject(DENIED);
  const rows = await as(C, "select * from public_badges($1)", [[A, B, C]]);
  expect(rows.map(row => Object.keys(row).join())).toEqual(["ref,badge", "ref,badge"]);
  await expect(as(C, "select private.shown_badge($1)", [A])).rejects.toMatchObject(DENIED);
});

it("الشارة الظاهرة: الأعلى أولاً، والمنتهي لا يظهر، والتوثيق بلا اشتراك يبقى", async () => {
  for (const [tier, options, badge] of [["none", {}, undefined], ["supporter", {}, "supporter"], ["pro", { verified: true }, "pro"], ["pro", { ends: "-1 hour" }, undefined],
    ["pro", { ends: "-1 hour", verified: true }, "verified"], ["supporter", { verified: true }, "verified"], ["verified", { verified: true, ends: "1 day" }, "verified"],
    ["verified", { verified: true, ends: "-1 day" }, undefined], ["none", { verified: true }, "verified"]]) {
    await grant(A, tier, options);
    expect((await shown(B, [A]))[A], `${tier} ${JSON.stringify(options)}`).toBe(badge);
  }
});

it("القيود: موثّق يشترط المراجعة، ولا باقة أو حد غير معروف", async () => {
  await expect(grant(A, "verified")).rejects.toMatchObject({ code: "23514" });
  await expect(grant(A, "gold")).rejects.toMatchObject({ code: "23514" });
  await grant(A, "pro");
  await expect(db.query("update account_badges set daily_video_limit = -1")).rejects.toMatchObject({ code: "23514" });
});

it("المراجع الثلاثة، والزائر بالملف والمقطع لا بمعرّف الحساب، والحظر يخفي في الاتجاهين", async () => {
  await grant(A, "pro");
  const [video, key] = [await clip(A), await keyOf(A)];
  expect(await shown(B, [A, key, video, C])).toEqual({ [A]: "pro", [key]: "pro", [video]: "pro" });
  expect(await shown(null, [A, key, video])).toEqual({ [key]: "pro", [video]: "pro" });
  for (const [by, target] of [[A, B], [B, A]]) {
    await db.exec("delete from user_blocks");
    await as(by, "select block_user($1)", [target]);
    expect(await shown(B, [A, key, video])).toEqual({});
    expect(await shown(A, [A])).toEqual({ [A]: "pro" });
  }
  await expect(shown(B, Array(101).fill(A))).rejects.toMatchObject({ code: "PT400" });
});
