import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { createPostSafety, SAFETY_ERRORS, serverRef } from "../src/lib/postSafety.js";

const user = (n) => `00000000-0000-4000-8000-00000000000${n}`;
const [A, B, C] = [1, 2, 3].map(user);
const pid = (n) => `p-${1700000000000 + n}`;
const migration = (name) => readFileSync(`supabase/migrations/${name}.sql`, "utf8");
let db;
/** معرّفا منشورين لـ A: عام وخاص. */
let open;
let secret;

const as = (id, sql, params) => db.transaction(async (tx) => {
  await tx.query("select set_config('request.jwt.claims', $1, true)", [id ? JSON.stringify({ sub: id }) : ""]);
  await tx.exec(`set local role ${id ? "authenticated" : "anon"}`);
  return tx.query(sql, params);
});
const seen = async (by) => (await as(by, "select client_id from posts")).rows.length;
const report = (by, id, reason = "spam") => as(by, "select report_post($1, $2)", [id, reason]);
const reports = async () => (await db.query("select reporter_id, reported_user_id, target_type, target_id, reason, snapshot, status from reports")).rows;
const block = (by, target) => as(by, "select block_user($1)", [target]);

beforeAll(async () => {
  db = new PGlite();
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema auth; create table auth.users (id uuid primary key, email text);
    create function auth.uid() returns uuid language sql stable as
      $$ select (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')::uuid $$;
    create schema storage;
    create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
    create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text);
    alter table storage.objects enable row level security;
    grant usage on schema auth, public, storage to anon, authenticated;
    alter default privileges in schema public grant all on tables to anon, authenticated;
    alter default privileges in schema public grant execute on functions to anon, authenticated;
  `);
  for (const name of ["20261224_inbox_foundation", "20261225_profiles_and_direct_conversations", "20261227_safety_and_account_deletion", "20270107_posts", "20270108_post_visibility"]) {
    await db.exec(migration(name));
  }
  // مرتان: آمنة التكرار. ثم 20270108 بعدها: إعادة تشغيله لا تفتح ما أُغلق
  for (let i = 0; i < 2; i++) await db.exec(migration("20270109_post_safety"));
  await db.exec(migration("20270108_post_visibility"));
}, 60000);
afterAll(() => db?.close());
beforeEach(async () => {
  await db.exec("delete from auth.users; delete from reports");
  await db.query("insert into auth.users select id from unnest($1::uuid[]) id", [[A, B, C]]);
  await as(A, "insert into posts (client_id, body, has_image) values ($1, 'عام', true)", [pid(1)]);
  await as(A, "insert into posts (client_id, body) values ($1, 'خاص')", [pid(2)]);
  await as(A, "update posts set visibility = 'public' where client_id = $1", [pid(1)]);
  [open, secret] = (await db.query("select id from posts order by client_id")).rows.map(({ id }) => id);
});

it("الأساس: العام للجميع، والخاص لصاحبه", async () => {
  expect([await seen(A), await seen(B), await seen(null)]).toEqual([2, 1, 1]);
});

it("البلاغ يصل مرة واحدة بنسخة من المحتوى، ويخفي المنشور عن المُبلِّغ وحده", async () => {
  await report(B, open, "harassment");
  await report(B, open, "spam");
  expect(await reports()).toEqual([{
    reporter_id: B, reported_user_id: A, target_type: "post", target_id: open, reason: "harassment", status: "open", snapshot: `عام\nimage: ${A}/${pid(1)}.jpg`
  }]);
  expect([await seen(A), await seen(B), await seen(C), await seen(null)]).toEqual([2, 0, 1, 1]);
});

it("نسخة البلاغ تبقى بعد حذف المنشور، ولا يقرأ البلاغات أي مستخدم", async () => {
  await report(B, open);
  await as(A, "delete from posts where client_id = $1", [pid(1)]);
  expect((await reports())[0].snapshot).toContain("عام");
  for (const by of [A, B, null]) await expect(as(by, "select * from reports")).rejects.toMatchObject({ code: "42501" });
});

it("لا بلاغ من زائر أو على النفس أو بسبب غير معروف، والخاص كأنه غير موجود", async () => {
  await expect(report(null, open)).rejects.toMatchObject({ code: "42501" });
  await expect(report(A, open)).rejects.toMatchObject({ message: "own_content" });
  await expect(report(B, open, "x")).rejects.toMatchObject({ message: "invalid_reason" });
  for (const id of [secret, user(9)]) await expect(report(B, id)).rejects.toMatchObject({ code: "PT404", message: "post_not_found" });
  expect(await reports()).toEqual([]);
});

it("الحظر يخفي المنشورات العامة في الاتجاهين، وإلغاؤه يعيدها، ولا يمس غيرهما", async () => {
  await as(B, "insert into posts (client_id, body) values ($1, 'من ب')", [pid(3)]);
  await as(B, "update posts set visibility = 'public'");
  expect([await seen(A), await seen(B), await seen(C)]).toEqual([3, 2, 2]);
  await block(A, B);
  expect([await seen(A), await seen(B), await seen(C)]).toEqual([2, 1, 2]);
  await expect(report(B, open)).rejects.toMatchObject({ code: "PT404" });
  await as(A, "select unblock_user($1)", [B]);
  expect([await seen(A), await seen(B)]).toEqual([3, 2]);
});

it("الإزالة تخفيه عن الجميع عدا صاحبه، ولا يستطيع أي مستخدم التراجع عنها", async () => {
  await db.query("update posts set removed_at = now() where id = $1", [open]);
  expect([await seen(A), await seen(B), await seen(null)]).toEqual([2, 0, 0]);
  await expect(as(A, "update posts set removed_at = null")).rejects.toMatchObject({ code: "42501" });
  for (const value of ["private", "public"]) await as(A, "update posts set visibility = $1 where client_id = $2", [value, pid(1)]);
  expect([await seen(B), await seen(null)]).toEqual([0, 0]);
  await expect(report(B, open)).rejects.toMatchObject({ code: "PT404" });
  expect((await as(A, "delete from posts where client_id = $1", [pid(1)])).affectedRows).toBe(1);
});

it("الحد اليومي مشترك بين أنواع البلاغات، والرسائل وMixCut باقيان في القيد", async () => {
  await db.query("insert into reports (reporter_id, target_type, target_id, reason, snapshot) select $1, case when g % 2 = 0 then 'message' else 'mixcut' end, gen_random_uuid(), 'spam', '' from generate_series(1, 20) g", [B]);
  await expect(report(B, open)).rejects.toMatchObject({ code: "PT429" });
  await report(C, open);
});

it("الزائر لا يستنتج الصاحب أو الإزالة، والدالة الداخلية لا تكشف حظر الآخرين", async () => {
  for (const column of ["author_id", "removed_at"]) await expect(as(null, `select ${column} from posts`)).rejects.toMatchObject({ code: "42501" });
  await block(A, B);
  expect((await as(C, "select private.hides_post($1, $2) as hidden", [open, A])).rows).toEqual([{ hidden: false }]);
  await expect(as(null, "select private.hides_post($1, $2)", [open, A])).rejects.toMatchObject({ code: "42501" });
});

const ref = (extra) => ({ author: "ليلى", server: { id: user(5), authorId: A, ...extra } });

it("مرجع الخادم: معرّفان صالحان معاً، وإلا فالمنشور محلي", () => {
  expect(serverRef(ref())).toEqual({ id: user(5), authorId: A });
  for (const post of [null, {}, { server: null }, ref({ id: "p-1" }), ref({ authorId: undefined }), ref({ id: "x),or(1" })]) expect(serverRef(post)).toBeNull();
});

it("الخدمة: الأسماء والمعاملات مطابقة للهجرة، ولكل خطأ رسالة", async () => {
  const calls = [];
  const service = (error = null) => createPostSafety({ rpc: (...args) => { calls.push(args); return { abortSignal: async () => ({ error }) }; } });
  await service().report(user(5), "spam");
  await service().block(A);
  expect(calls).toEqual([["report_post", { p_post_id: user(5), p_reason: "spam" }], ["block_user", { p_user_id: A }]]);
  for (const [error, code] of [
    [{ code: "PGRST202", message: "x" }, "unavailable"], [{ code: "PT404", message: "post_not_found" }, "post_not_found"],
    [{ code: "PT429", message: "rate_limited" }, "rate_limited"], [{ code: "", message: "TimeoutError" }, "failed"]
  ]) {
    await expect(service(error).report(user(5), "spam")).rejects.toMatchObject({ code });
    expect(SAFETY_ERRORS[code]).toBeTruthy();
  }
});

it("الواجهة لا تخفي المنشور ولا تعلن نجاحاً قبل رد الخادم، ومنشور الخادم لا يمر بالبلاغ المحلي", () => {
  const app = readFileSync("src/app.js", "utf8");
  const body = (name) => app.slice(app.indexOf(`function ${name}(`), app.indexOf("\n}", app.indexOf(`function ${name}(`)));
  expect(body("reportServerPost")).toMatch(/if \(!\(await onServer\([^\n]*\)\)\) return;\s*dropServerPosts/);
  expect(body("blockServerAuthor")).toMatch(/if \(!\(await onServer\([^\n]*\)\)\) return;\s*dropServerPosts/);
  // "التراجع من الرسائل" وعد صحيح فوراً
  expect(body("blockServerAuthor")).toContain('new Event("virmix:blocked")');
  expect(readFileSync("src/inbox.js", "utf8")).toContain('addEventListener("virmix:blocked", () => renderList())');
  for (const [name, target] of [["reportPost", "reportServerPost"], ["blockAuthor", "blockServerAuthor"]]) {
    expect(body(name)).toMatch(new RegExp(`\\{\\s*if \\(serverRef\\(post\\)\\) return ${target}\\(post\\);`));
  }
});
