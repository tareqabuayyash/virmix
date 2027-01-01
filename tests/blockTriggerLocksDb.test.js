import { readdirSync, readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, expect, it } from "vitest";

const user = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const [A, B, C] = [1, 2, 3].map(user);
const [POST, MINE, CLIP] = [1, 2, 3].map(n => `00000000-0000-4000-9000-${String(n).padStart(12, "0")}`);
const FILE = "20270130_block_trigger_locks.sql";
const read = (name) => readFileSync(`supabase/migrations/${name}`, "utf8");
let db;
const as = (id, sql, params) => db.transaction(async (tx) => {
  await tx.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: id })]);
  await tx.exec("set local role authenticated");
  return (await tx.query(sql, params)).rows;
});
const drift = async () => (await db.query("select * from private.counter_drift()")).rows;
/** أقفال الشخصين التي يأخذها حذف الحساب، داخل معاملته. ثم يُلغى الحذف. */
async function locksOfDeletion(id) {
  let held;
  await db.transaction(async (tx) => {
    await tx.query("delete from auth.users where id = $1", [id]);
    held = (await tx.query("select count(*)::int n from pg_locks where locktype = 'advisory'")).rows[0].n;
    await tx.rollback();
  });
  return held;
}
let before;

beforeAll(async () => {
  db = new PGlite();
  await db.exec(/await db\.exec\(`(create role anon;[^`]*)`\)/.exec(readFileSync("tests/peopleSearchDb.test.js", "utf8"))[1]);
  for (const name of readdirSync("supabase/migrations").filter(each => each.endsWith(".sql") && each < FILE).sort()) await db.exec(read(name));
  for (let n = 1; n <= 60; n++) await db.query("insert into auth.users values ($1, 'x')", [user(n)]);
  for (const [id, owner, n] of [[POST, B, 1], [MINE, A, 2]]) await db.query("insert into posts (id, client_id, author_id, body, visibility) values ($1, $2, $3, 'نص', 'public')", [id, `p-170000000000${n}`, owner]);
  await db.query("insert into mixcuts (id, user_id, status, caption, provider, video_ref, idempotency_key) values ($1, $2, 'ready', 'م', 'cloudflare', md5('v'), gen_random_uuid())", [CLIP, B]);
  for (const by of [A, C]) {
    await as(by, "select * from set_post_like($1, true)", [POST]);
    await as(by, "select * from add_post_comment($1, gen_random_uuid(), 'تعليق')", [POST]);
    await as(by, "select * from add_clip_comment($1, gen_random_uuid(), 'تعليق')", [CLIP]);
  }
  await as(C, "select * from add_post_comment($1, gen_random_uuid(), 'تعليق')", [MINE]);
  for (let n = 10; n < 60; n++) await as(user(n), "select block_user($1)", [A]);
  before = await locksOfDeletion(A);
  for (let i = 0; i < 2; i++) await db.exec(read(FILE));
}, 60000);
afterAll(() => db?.close());

it("حذف حساب محظور لا يأخذ قفلاً لكل من حظره", async () => {
  // الخلل كما كان: قفل لكل حظر
  expect(before).toBe(50);
  expect(await locksOfDeletion(A)).toBe(0);
});

it("الحظر وإلغاؤه يعدّلان الأعداد كما كانا، والحظر المتبادل يبقى بعد إلغاء أحدهما", async () => {
  const count = async () => (await as(C, "select comments_count n from post_stats($1)", [[POST]]))[0].n + (await as(C, "select comments_count n from clip_comment_counts($1)", [[CLIP]]))[0].n;
  const seen = [await count()];
  for (const [by, call, target] of [[B, "block_user", A], [A, "block_user", B], [B, "unblock_user", A], [A, "unblock_user", B]]) {
    await as(by, `select ${call}($1)`, [target]);
    seen.push(await count());
    expect(await drift()).toEqual([]);
  }
  expect(seen).toEqual([4, 2, 2, 2, 4]);
});

it("حذف حساب له حظر وتعليقات: لا انحراف", async () => {
  await as(B, "select block_user($1)", [A]);
  await db.query("delete from auth.users where id = $1", [A]);
  expect(await drift()).toEqual([]);
  expect((await as(C, "select likes_count, comments_count from post_stats($1)", [[POST]]))[0]).toEqual({ likes_count: 1, comments_count: 1 });
});

it("الفحص يكشف كل نوع من الانحراف ومنه علامة خاطئة، ولا يصلحه، ولا يصل إليه المتصفح", async () => {
  await db.exec("update private.post_counters set likes_count = likes_count + 3; delete from private.clip_counters");
  await db.query("update post_comments set owner_blocked = true where post_id = $1", [POST]);
  const expected = [["clip_comments", CLIP, 0, 1], ["post_comments", POST, 0, 1], ["post_likes", POST, 4, 1]].map(([kind, target_id, stored, actual]) => ({ kind, target_id, stored, actual }));
  for (let i = 0; i < 2; i++) expect(await drift()).toEqual(expected);
  await expect(as(C, "select * from private.counter_drift()")).rejects.toMatchObject({ code: "42501" });
});
