import { readdirSync, readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, expect, it } from "vitest";

const uuid = (kind, n) => `00000000-0000-4000-${kind}-${String(n).padStart(12, "0")}`;
const USERS = [1, 2, 3, 4, 5, 6].map(n => uuid(8000, n));
const POSTS = USERS.slice(0, 3).map((_, i) => uuid(9000, i));
const CLIPS = USERS.slice(0, 3).map((_, i) => uuid("a000", i));
const FILE = "20270129_interaction_counters.sql";
const read = (name) => readFileSync(`supabase/migrations/${name}`, "utf8");
const body = (file, name) => { const sql = read(file); const at = sql.indexOf(`create or replace function public.${name}(`); return sql.slice(at, sql.indexOf("\n$$;", at) + 4); };
let db;
const as = (id, sql, params) => db.transaction(async (tx) => {
  await tx.query("select set_config('request.jwt.claims', $1, true)", [id ? JSON.stringify({ sub: id }) : ""]);
  await tx.exec(`set local role ${id ? "authenticated" : "anon"}`);
  return (await tx.query(sql, params)).rows;
});
const sorted = (rows) => rows.map(row => JSON.stringify(row)).sort();
/** ما تعيده الدوال السابقة هو المرجع، لكل قارئ. */
async function compare(step) {
  for (const by of USERS) {
    if (!(await db.query("select 1 from auth.users where id = $1", [by])).rows.length) continue;
    for (const [name, ids] of [["post_stats", POSTS], ["clip_comment_counts", CLIPS], ["clip_comment_previews", CLIPS]]) {
      const [next, before] = [await as(by, `select * from ${name}($1)`, [ids]), await as(by, `select * from old_${name}($1)`, [ids])];
      expect([step, name, by, sorted(next)]).toEqual([step, name, by, sorted(before)]);
    }
  }
}
/** المحفوظ نفسه مطابق لعدّ كامل: خطأ مؤقت يُلغي خطأ آخر لا يمر. */
const drift = async () => (await db.query(`
  select 'post' k, p.id from posts p left join private.post_counters c on c.post_id = p.id
  where (coalesce(c.likes_count, 0), coalesce(c.comments_count, 0)) is distinct from (
    (select count(*)::int from post_likes l where l.post_id = p.id),
    (select count(*)::int from post_comments x where x.post_id = p.id and x.removed_at is null and not private.is_blocked_between(p.author_id, x.author_id)))
  union all select 'clip', m.id from mixcuts m left join private.clip_counters c on c.mixcut_id = m.id
  where coalesce(c.comments_count, 0) <> (select count(*)::int from mixcut_comments x where x.mixcut_id = m.id and x.removed_at is null and not private.is_blocked_between(m.user_id, x.author_id))`)).rows;
// مولّد ثابت: فشل يتكرر بالخطوات نفسها
let seed = 7;
const pick = (list) => { seed = (seed * 1103515245 + 12345) % 2147483648; return list[Math.floor(seed / 65536) % list.length]; };
const addUser = async (id, i) => {
  await db.query("insert into auth.users values ($1, 'x')", [id]);
  await db.query("update profiles set display_name = $2, onboarding_completed = true where id = $1", [id, `شخص ${i}`]);
};
async function content() {
  for (const [i, id] of POSTS.entries()) await db.query("insert into posts (id, client_id, author_id, body, visibility) values ($1, $2, $3, 'نص', 'public')", [id, `p-170000000000${i}`, USERS[i]]);
  for (const [i, id] of CLIPS.entries()) await db.query("insert into mixcuts (id, user_id, status, caption, provider, video_ref, idempotency_key) values ($1, $2, 'ready', 'م', 'cloudflare', md5($3), gen_random_uuid())", [id, USERS[i], `v${i}`]);
}

beforeAll(async () => {
  db = new PGlite();
  const boot = /await db\.exec\(`(create role anon;[^`]*)`\)/.exec(readFileSync("tests/peopleSearchDb.test.js", "utf8"))[1];
  await db.exec(boot);
  for (const name of readdirSync("supabase/migrations").filter(each => each.endsWith(".sql") && each < FILE).sort()) await db.exec(read(name));
  for (const [file, name] of [["20270112_post_interactions.sql", "post_stats"], ["20270122_clip_comments.sql", "clip_comment_counts"], ["20270123_comment_previews.sql", "clip_comment_previews"]]) {
    await db.exec(`${body(file, name).replace(`public.${name}(`, `public.old_${name}(`)} grant execute on function public.old_${name}(uuid[]) to authenticated`);
  }
  // الحدود اليومية ليست موضوع هذا الملف
  await db.exec("create or replace function private.count_action(p_kind text, p_per_minute int, p_per_day int) returns void language sql as 'select 1'");
  for (const [i, id] of USERS.entries()) await addUser(id, i);
  await content();
  // قبل الترحيل: إعجاب وتعليقات وحظر قائم
  for (const by of USERS.slice(1)) await as(by, "select * from set_post_like($1, true)", [POSTS[0]]);
  for (const by of USERS) {
    await as(by, "select * from add_post_comment($1, gen_random_uuid(), 'قديم')", [POSTS[0]]);
    await as(by, "select * from add_clip_comment($1, gen_random_uuid(), 'قديم')", [CLIPS[0]]);
  }
  await as(USERS[0], "select block_user($1)", [USERS[4]]);
  for (let i = 0; i < 2; i++) await db.exec(read(FILE));
}, 60000);
afterAll(() => db?.close());

it("الموجود قبل الترحيل معدود، ومنه ما أخفاه حظر قائم", async () => {
  expect(await drift()).toEqual([]);
  expect((await db.query("select likes_count, comments_count from private.post_counters where post_id = $1", [POSTS[0]])).rows).toEqual([{ likes_count: 5, comments_count: 5 }]);
  await compare("قبل");
});

it("250 خطوة عشوائية: كل قارئ يرى ما كانت الدوال السابقة تعيده، والمحفوظ بلا انحراف", async () => {
  const steps = {
    like: (by) => as(by, "select * from set_post_like($1, true)", [pick(POSTS)]),
    unlike: (by) => as(by, "select * from set_post_like($1, false)", [pick(POSTS)]),
    comment: (by) => as(by, "select * from add_post_comment($1, gen_random_uuid(), 'تعليق')", [pick(POSTS)]),
    clip: (by) => as(by, "select * from add_clip_comment($1, gen_random_uuid(), 'تعليق')", [pick(CLIPS)]),
    // صورة بلا نص: آخر الترتيب في المعاينة
    image: (by) => db.query("insert into mixcut_comments (mixcut_id, author_id, client_id, body, has_image) values ($1, $2, gen_random_uuid(), '', true)", [pick(CLIPS), by]),
    drop: (by) => as(by, "select delete_post_comment(id) from (select c.id from post_comments_page($1) c where c.author_id = $2 limit 1) x", [pick(POSTS), by]),
    dropClip: async (by) => { const [c] = (await db.query("select id from mixcut_comments where author_id = $1 order by id limit 1", [by])).rows; if (c) await as(by, "select delete_clip_comment($1)", [c.id]); },
    remove: () => db.query(`update ${pick(["post_comments", "mixcut_comments"])} set removed_at = case when removed_at is null then now() end where id in (select id from ${"post_comments"} union select id from mixcut_comments order by 1 offset ${pick([0, 1, 2, 3, 4, 5, 6, 7])} limit 2)`),
    block: (by) => as(by, "select block_user($1)", [pick(USERS)]),
    unblock: (by) => as(by, "select unblock_user($1)", [pick(USERS)]),
    follow: (by) => as(by, "insert into follows (follower_id, following_id) values ($1, $2)", [by, pick(USERS)]),
    report: async (by) => { const [c] = await as(by, "select id from post_comments_page($1)", [pick(POSTS)]); if (c) await as(by, "select report_comment($1, 'spam')", [c.id]); },
    reportClip: async (by) => { const [c] = await as(by, "select id from clip_comments_page($1)", [pick(CLIPS)]); if (c) await as(by, "select report_clip_comment($1, 'spam')", [c.id]); }
  };
  const order = ["like", "comment", "clip", "comment", "clip", "image", ...Object.keys(steps)];
  const done = {};
  for (let i = 0; i < 250; i++) {
    const name = pick(order);
    // منع متوقع (محظور، أو نفسه، أو مكرر) ليس فشلاً: المهم ما يبقى بعده
    await steps[name](pick(USERS)).then(() => { done[name] = (done[name] ?? 0) + 1; }, (error) => { expect(error.code).toMatch(/^(PT4|23|P0001)/); });
    if (i % 10 === 9) {
      expect([i, await drift()]).toEqual([i, []]);
      await compare(i);
    }
  }
  expect(Object.keys(done).sort()).toEqual(Object.keys(steps).sort());
}, 60000);

it("رد الإعجاب هو العدد الفعلي، وتكراره لا يزيده", async () => {
  await db.exec("delete from user_blocks; delete from post_likes");
  const like = async (by, on) => (await as(by, "select * from set_post_like($1, $2)", [POSTS[1], on]))[0].likes_count;
  expect([await like(USERS[0], true), await like(USERS[0], true), await like(USERS[2], true), await like(USERS[0], false), await like(USERS[0], false)]).toEqual([1, 1, 2, 1, 1]);
});

it("حذف حساب أو منشور أو مقطع: لا انحراف ولا خطأ، مع حظر متبادل قائم", async () => {
  await as(USERS[5], "select * from add_post_comment($1, gen_random_uuid(), 'وداعاً')", [POSTS[0]]);
  await as(USERS[5], "select block_user($1)", [USERS[0]]);
  await as(USERS[0], "select block_user($1)", [USERS[5]]);
  expect(await drift()).toEqual([]);
  await db.query("delete from auth.users where id = $1", [USERS[5]]);
  expect(await drift()).toEqual([]);
  await compare("بعد حذف حساب");
  await db.query("delete from posts where id = $1", [POSTS[0]]);
  await db.query("delete from mixcuts where id = $1", [CLIPS[0]]);
  await db.query("delete from auth.users where id = $1", [USERS[1]]);
  expect(await drift()).toEqual([]);
  expect((await db.query("select count(*)::int n from private.post_counters k where not exists (select 1 from posts p where p.id = k.post_id)")).rows[0].n).toBe(0);
});

it("لا يصل إلى العدّادات أحد مباشرة، والزائر ممنوع كما كان", async () => {
  await expect(as(USERS[0], "select * from private.post_counters")).rejects.toMatchObject({ code: "42501" });
  for (const call of [`post_stats('{${POSTS[1]}}')`, `set_post_like('${POSTS[1]}', true)`, `clip_comment_counts('{${CLIPS[1]}}')`, `clip_comment_previews('{${CLIPS[1]}}')`]) {
    await expect(as(null, `select * from ${call}`)).rejects.toMatchObject({ code: "42501" });
  }
  const sql = read(FILE);
  const reads = ["public.post_stats", "public.set_post_like", "public.clip_comment_previews", "private.clip_comment_totals"].map(name => sql.slice(sql.indexOf(`function ${name}(`), sql.indexOf("\n$$;", sql.indexOf(`function ${name}(`))));
  // العدّ الباقي محدود بما أخفاه القارئ
  for (const code of reads) expect((code.match(/count\(\*\)/g) ?? []).length).toBeLessThanOrEqual(code.includes("with mine as") ? 1 : 0);
});
