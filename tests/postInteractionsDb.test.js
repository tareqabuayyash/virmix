import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";

const user = (n) => `00000000-0000-4000-8000-00000000000${n}`;
const uuid = (n) => `00000000-0000-4000-9000-${String(n).padStart(12, "0")}`;
const [A, B, C] = [1, 2, 3].map(user);
const FILE = "20270112_post_interactions";
let db;
/** منشورا A: عام وخاص. */
let open;
let secret;
const apply = (name) => db.exec(readFileSync(`supabase/migrations/${name}.sql`, "utf8"));
/** id = null: زائر. */
const as = (id, sql, params) => db.transaction(async (tx) => {
  await tx.query("select set_config('request.jwt.claims', $1, true)", [id ? JSON.stringify({ sub: id }) : ""]);
  await tx.exec(`set local role ${id ? "authenticated" : "anon"}`);
  return (await tx.query(sql, params)).rows;
});
const like = async (by, on = true, post = open) => (await as(by, "select * from set_post_like($1, $2)", [post, on]))[0];
const comment = async (by, n, body = `تعليق ${n}`, post = open) => (await as(by, "select * from add_post_comment($1, $2, $3)", [post, uuid(n), body]))[0]?.id;
const comments = async (by, post = open) => (await as(by, "select body from post_comments_page($1)", [post])).map(({ body }) => body);
const stats = async (by, ids = [open, secret]) => as(by, "select * from post_stats($1::uuid[])", [ids]);
const block = (by, target) => as(by, "select block_user($1)", [target]);

beforeAll(async () => {
  db = new PGlite();
  await db.exec(`create role anon; create role authenticated; create role service_role; create schema auth; create table auth.users (id uuid primary key, email text);
    create function auth.uid() returns uuid language sql stable as $$ select (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')::uuid $$;
    create schema storage; create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
    create table storage.objects (id uuid, bucket_id text, name text); alter table storage.objects enable row level security;
    grant usage on schema auth, public to anon, authenticated;
    alter default privileges in schema public grant all on tables to anon, authenticated;
    alter default privileges in schema public grant execute on functions to anon, authenticated;`);
  for (const name of ["20261224_inbox_foundation", "20261225_profiles_and_direct_conversations", "20261227_safety_and_account_deletion", "20270107_posts", "20270108_post_visibility", "20270109_post_safety"]) await apply(name);
  await expect(apply(FILE)).rejects.toThrow("protections are missing");
  await db.exec("rollback");
  await apply("20270110_authenticated_public_posts");
  // مرتان: آمنة التكرار
  for (let i = 0; i < 2; i++) await apply(FILE);
}, 60000);
afterAll(() => db?.close());
beforeEach(async () => {
  await db.exec("delete from auth.users; delete from reports");
  await db.query("insert into auth.users select id from unnest($1::uuid[]) id", [[A, B, C]]);
  for (const [n, body] of [[1, "عام"], [2, "خاص"]]) await as(A, "insert into posts (client_id, body) values ($1, $2)", [`p-170000000000${n}`, body]);
  await as(A, "update posts set visibility = 'public' where client_id = 'p-1700000000001'");
  [open, secret] = (await db.query("select id from posts order by client_id")).rows.map(({ id }) => id);
});

it("الزائر مرفوض من كل دالة، ولا أحد يصل إلى الجداول مباشرة", async () => {
  for (const call of [`post_stats('{${open}}')`, `post_comments_page('${open}')`, `set_post_like('${open}', true)`, `add_post_comment('${open}', '${uuid(1)}', 'x')`, `delete_post_comment('${uuid(1)}')`, `report_comment('${uuid(1)}', 'spam')`]) {
    await expect(as(null, `select * from ${call}`)).rejects.toMatchObject({ code: "42501" });
  }
  for (const by of [null, B]) for (const table of ["post_likes", "post_comments", "private.post_actions"]) {
    for (const sql of [`select * from ${table}`, `delete from ${table}`]) await expect(as(by, sql)).rejects.toMatchObject({ code: "42501" });
  }
  for (const call of [`can_read_post('${open}')`, `can_interact('${open}')`, "count_action('like', 999, 999)"]) {
    await expect(as(B, `select private.${call}`)).rejects.toMatchObject({ code: "42501" });
  }
});

it("الإعجاب مرة واحدة مهما تكرر، ويُلغى، ولا يُكشف من أعجب", async () => {
  expect([await like(B), await like(B), await like(C)]).toEqual([{ liked: true, likes_count: 1 }, { liked: true, likes_count: 1 }, { liked: true, likes_count: 2 }]);
  expect(await stats(A)).toEqual([
    { post_id: open, likes_count: 2, liked_by_me: false, comments_count: 0 }, { post_id: secret, likes_count: 0, liked_by_me: false, comments_count: 0 }
  ]);
  expect(await stats(B)).toEqual([{ post_id: open, likes_count: 2, liked_by_me: true, comments_count: 0 }]);
  expect([await like(B, false), await like(B, false)]).toEqual([{ liked: false, likes_count: 1 }, { liked: false, likes_count: 1 }]);
});

it("الخاص والمُزال والمُبلَّغ عنه وغير الموجود: لا تفاعل ولا قراءة، برد واحد", async () => {
  const closed = async (by, post) => {
    for (const action of [like(by, true, post), comment(by, 9, "x", post), comments(by, post)]) await expect(action).rejects.toMatchObject({ code: "PT404", message: "post_not_found" });
    expect(await stats(by, [post])).toEqual([]);
  };
  await closed(B, secret);
  await closed(B, uuid(5));
  await expect(like(A, true, secret)).rejects.toMatchObject({ code: "PT404" });
  await as(B, "select report_post($1, 'spam')", [open]);
  await closed(B, open);
  await db.exec("update posts set removed_at = now()");
  await closed(C, open);
});

it("الحظر في أي اتجاه: لا قراءة ولا تفاعل بين القارئ وصاحب المنشور", async () => {
  await comment(B, 1);
  await block(A, B);
  for (const action of [like(B), comment(B, 2), comments(B)]) await expect(action).rejects.toMatchObject({ code: "PT404" });
  // تعليق من حظره صاحب المنشور يختفي عن الجميع، لا عن صاحبه وحده
  expect([await comments(A), await comments(C), (await stats(C))[0].comments_count]).toEqual([[], [], 0]);
  await as(A, "select unblock_user($1)", [B]);
  await block(B, A);
  await expect(comments(B)).rejects.toMatchObject({ code: "PT404" });
  expect(await comments(A)).toEqual([]);
});

it("معلّقان بينهما حظر لا يرى أحدهما الآخر، والبقية ترى الاثنين", async () => {
  await comment(B, 1, "من ب");
  await comment(C, 2, "من ج");
  await block(B, C);
  expect([(await comments(A)).sort(), await comments(B), await comments(C)]).toEqual([["من ب", "من ج"], ["من ب"], ["من ج"]]);
  expect([await stats(A), await stats(B), await stats(C)].map(([{ comments_count: n }]) => n)).toEqual([2, 1, 1]);
});

it("التعليق: الطول والفراغ والمحارف المخفية، وإعادة الإرسال لا تكرره", async () => {
  for (const [n, body] of [[1, ""], [2, "   \n "], [3, "ن".repeat(301)], [4, null], [5, "\u202E\u2066"]]) {
    await expect(comment(B, n, body)).rejects.toMatchObject({ message: "invalid_comment" });
  }
  await comment(B, 6, "ن".repeat(300));
  const id = await comment(B, 7, "  أهلاً\u202Eبك\nسطر  ");
  expect(await comment(B, 7, "أهلاً")).toBe(id);
  expect((await comments(A))[0]).toBe("أهلاً بك\nسطر");
  expect(await comments(A)).toHaveLength(2);
});

it("حذف تعليقك فقط، ولو صار المنشور خاصاً", async () => {
  const id = await comment(B, 1);
  for (const by of [A, C]) await as(by, "select delete_post_comment($1)", [id]);
  expect(await comments(A)).toHaveLength(1);
  await as(A, "update posts set visibility = 'private'");
  await as(B, "select delete_post_comment($1)", [id]);
  expect((await db.query("select 1 from post_comments")).rows).toEqual([]);
});

it("الحد: 5 تعليقات في الدقيقة و30 إعجاباً، والحذف والإلغاء لا يصفّرانه، ولا يمس غيره", async () => {
  const ids = [];
  for (let n = 1; n <= 5; n++) ids.push(await comment(B, n));
  await as(B, "select delete_post_comment($1)", [ids[0]]);
  await expect(comment(B, 6)).rejects.toMatchObject({ code: "PT429", message: "rate_limited" });
  // إعادة إرسال ما وصل لا تُرفض
  expect(await comment(B, 5)).toBe(ids[4]);
  await comment(C, 7);
  for (let n = 0; n < 30; n++) await like(B, n % 2 === 0);
  await expect(like(B)).rejects.toMatchObject({ code: "PT429" });
  await db.exec("update private.post_actions set created_at = now() - interval '2 minutes'");
  await comment(B, 8);
  await db.query("insert into private.post_actions (user_id, kind, created_at) select $1, 'comment', now() - interval '1 hour' from generate_series(1, 94)", [B]);
  await expect(comment(B, 9)).rejects.toMatchObject({ code: "PT429" });
});

it("الإبلاغ عن تعليق يصل بنسخة منه ويخفيه عن المُبلِّغ، والإزالة تخفيه عن الجميع", async () => {
  const id = await comment(B, 1, "مسيء");
  const report = (by, target = id) => as(by, "select report_comment($1, 'harassment')", [target]);
  await report(C);
  expect((await db.query("select reporter_id, reported_user_id, target_type, target_id, snapshot from reports")).rows)
    .toEqual([{ reporter_id: C, reported_user_id: B, target_type: "comment", target_id: id, snapshot: `مسيء\npost: ${open}` }]);
  expect([await comments(C), await comments(A)]).toEqual([[], ["مسيء"]]);
  await expect(report(B)).rejects.toMatchObject({ message: "own_content" });
  await expect(report(A, uuid(9))).rejects.toMatchObject({ code: "PT404" });
  await db.exec("update post_comments set removed_at = now()");
  expect([await comments(A), await comments(B)]).toEqual([[], []]);
  await expect(report(A)).rejects.toMatchObject({ message: "comment_not_found" });
});

it("الصفحات عشرة دون تكرار، وحد المعرّفات 50، وحذف الحساب أو المنشور يزيل التفاعل", async () => {
  await db.query("insert into post_comments (post_id, author_id, client_id, body, created_at) select $1, $2, gen_random_uuid(), 'ت' || g, now() - (g / 3) * interval '1 minute' from generate_series(1, 23) g", [open, B]);
  const all = [];
  for (let last = null; ;) {
    const page = await as(C, "select * from post_comments_page($1, $2, $3)", [open, last?.created_at ?? null, last?.id ?? null]);
    all.push(...page.map(({ body }) => body));
    last = page.at(-1);
    if (page.length < 10) break;
  }
  expect([all.length, new Set(all).size]).toEqual([23, 23]);
  await expect(stats(B, Array(51).fill(open))).rejects.toMatchObject({ code: "PT400" });
  await like(C);
  await db.query("delete from auth.users where id = $1", [B]);
  expect((await stats(A, [open]))[0]).toMatchObject({ likes_count: 1, comments_count: 0 });
  await as(A, "delete from posts");
  expect((await db.query("select 1 from post_likes union all select 1 from post_comments")).rows).toEqual([]);
});
