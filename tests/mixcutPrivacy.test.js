import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

// Postgres فعلي داخل Node: تُختبر السياسات نفسها، لا نص الهجرات
const user = (n) => `00000000-0000-4000-8000-0000000000${n}`;
const [CREATOR, VIEWER, OTHER] = [11, 12, 13].map(user);
const CLIPS = { ready: user(21), processing: user(22), failed: user(23), removed: user(24), otherReady: user(25) };
const HIDDEN = ["processing", "failed", "removed"];

let db;

/** بصلاحيات المتصفح. id = null: زائر دون حساب. */
const as = (id, sql, params) => db.transaction(async (tx) => {
  await tx.query("select set_config('request.jwt.claims', $1, true)", [id ? JSON.stringify({ sub: id }) : ""]);
  await tx.exec(`set local role ${id ? "authenticated" : "anon"}`);
  return (await tx.query(sql, params)).rows;
});

const nameOf = (id) => Object.keys(CLIPS).find(name => CLIPS[name] === id);
/** ما يراه المستخدم من كل مسار قراءة: التغذية، والعرض، والجدول مباشرة، ورابط المشاركة لكل مقطع. */
async function visible(id) {
  const names = (rows) => rows.map(row => nameOf(row.id)).sort();
  const shared = [];
  for (const clip of Object.values(CLIPS)) shared.push(...await as(id, "select id from mixcut_get($1)", [clip]));
  return {
    feed: names(await as(id, "select id from mixcut_feed()")),
    cards: names(await as(id, "select id from mixcut_cards")),
    table: names(await as(id, "select id from mixcuts")),
    shared: names(shared)
  };
}
const everywhere = (...names) => ({ feed: names, cards: names, table: names, shared: names });
const setStatus = (id, status) => db.query("update mixcuts set status = $2 where id = $1", [id, status]);

beforeAll(async () => {
  db = new PGlite();
  // ما يوفره Supabase قبل الهجرات، ومنه صلاحياته الافتراضية الواسعة
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema auth; create table auth.users (id uuid primary key, email text);
    create function auth.uid() returns uuid language sql stable as
      $$ select (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')::uuid $$;
    grant usage on schema auth, public to anon, authenticated;
    alter default privileges in schema public grant all on tables to anon, authenticated;
    alter default privileges in schema public grant execute on functions to anon, authenticated;
  `);
  for (const name of [
    "20261224_inbox_foundation", "20261225_profiles_and_direct_conversations", "20261226_mixcut_schema", "20261227_safety_and_account_deletion",
    "20261228_mixcut_safety", "20270101_mixcut_moderation", "20270102_mixcut_cloudflare", "20270104_mixcut_views"
  ]) await db.exec(readFileSync(`supabase/migrations/${name}.sql`, "utf8"));
  await db.query("insert into auth.users select id from unnest($1::uuid[]) id", [[CREATOR, VIEWER, OTHER]]);
}, 60000);
afterAll(() => db?.close());

beforeEach(async () => {
  await db.exec("truncate mixcuts, mixcut_likes, private.mixcut_views, user_blocks, reports, webhook_events cascade");
  for (const [name, id] of Object.entries(CLIPS)) {
    await db.query(
      `insert into mixcuts (id, user_id, status, caption, video_ref, idempotency_key) values ($1, $2, $3, $4, $5, gen_random_uuid())`,
      [id, name === "otherReady" ? OTHER : CREATOR, name === "otherReady" ? "ready" : name, name, `ref-${name}`]
    );
  }
});

describe("المقطع غير الجاهز لا يظهر في أي مسار", () => {
  it("الزائر والمستخدم الآخر وصاحب المقطع يرون الجاهز فقط", async () => {
    for (const id of [null, VIEWER, CREATOR]) expect(await visible(id)).toEqual(everywhere("otherReady", "ready"));
  });

  it("قائمة صاحب المقطع بكل حالاتها له وحده، وممنوعة على الزائر", async () => {
    const mine = async (id) => (await as(id, "select status from mixcut_mine()")).map(({ status }) => status).sort();
    expect(await mine(CREATOR)).toEqual(["failed", "processing", "ready", "removed"]);
    expect(await mine(VIEWER)).toEqual([]);
    await expect(mine(null)).rejects.toMatchObject({ code: "42501" });
  });

  it("الإعجاب والمشاهدة والإبلاغ والحظر لا تكشف وجوده", async () => {
    for (const clip of HIDDEN.map(name => CLIPS[name])) {
      await expect(as(VIEWER, "select mixcut_set_like($1, true)", [clip])).rejects.toMatchObject({ code: "PT404" });
      await expect(as(VIEWER, "select report_mixcut($1, 'spam')", [clip])).rejects.toMatchObject({ code: "PT404" });
      await expect(as(VIEWER, "select block_mixcut_creator($1)", [clip])).rejects.toMatchObject({ code: "PT404" });
      expect(await as(VIEWER, "select mixcut_record_view($1) as counted", [clip])).toEqual([{ counted: false }]);
    }
  });

  it("إزالة مقطع منشور تخفيه فوراً، وإشعار متأخر لا يعيده", async () => {
    await setStatus(CLIPS.ready, "removed");
    expect(await visible(null)).toEqual(everywhere("otherReady"));
    const { rows } = await db.query("select mixcut_apply_webhook('late', 'cloudflare', 'ref-ready', 'ready', 20) as result");
    expect(rows).toEqual([{ result: "ignored" }]);
    expect(await visible(VIEWER)).toEqual(everywhere("otherReady"));
  });

  it("لا أحد يغيّر الحالة من المتصفح، ولا صاحب المقطع، ولا يُقرأ معرّف صاحبه", async () => {
    for (const id of [CREATOR, VIEWER, null]) {
      await expect(as(id, "update mixcuts set status = 'ready'")).rejects.toMatchObject({ code: "42501" });
      await expect(as(id, "select user_id from mixcuts")).rejects.toMatchObject({ code: "42501" });
    }
  });
});

describe("حظر صاحب المقطع", () => {
  it("تختفي كل مقاطعه عن الحاظر وحده، وتعود بعد إلغاء الحظر", async () => {
    await as(VIEWER, "select block_mixcut_creator($1)", [CLIPS.ready]);
    expect(await visible(VIEWER)).toEqual(everywhere("otherReady"));
    for (const id of [OTHER, null]) expect(await visible(id)).toEqual(everywhere("otherReady", "ready"));

    await as(VIEWER, "select unblock_user($1)", [CREATOR]);
    expect(await visible(VIEWER)).toEqual(everywhere("otherReady", "ready"));
  });

  it("مقطع يُنشر بعد الحظر يبقى مخفياً عن الحاظر", async () => {
    await as(VIEWER, "select block_mixcut_creator($1)", [CLIPS.ready]);
    await setStatus(CLIPS.processing, "ready");
    expect(await visible(VIEWER)).toEqual(everywhere("otherReady"));
    expect(await visible(OTHER)).toEqual(everywhere("otherReady", "processing", "ready"));
  });

  it("قائمة الحظر لصاحبها وحده", async () => {
    await as(VIEWER, "select block_mixcut_creator($1)", [CLIPS.ready]);
    const blocks = async (id) => (await as(id, "select 1 from user_blocks")).length;
    expect([await blocks(VIEWER), await blocks(CREATOR)]).toEqual([1, 0]);
  });
});

describe("الإبلاغ عن مقطع", () => {
  it("يختفي المقطع وحده عن المبلّغ وحده، والتكرار لا يضيف بلاغاً", async () => {
    await as(VIEWER, "select report_mixcut($1, 'spam')", [CLIPS.ready]);
    await as(VIEWER, "select report_mixcut($1, 'spam')", [CLIPS.ready]);
    expect(await visible(VIEWER)).toEqual(everywhere("otherReady"));
    for (const id of [OTHER, CREATOR, null]) expect(await visible(id)).toEqual(everywhere("otherReady", "ready"));
    expect((await db.query("select count(*)::int as n from reports")).rows).toEqual([{ n: 1 }]);
  });

  it("البلاغات لا يقرؤها أي مستخدم، ولا المبلّغ أو المبلَّغ عنه", async () => {
    await as(VIEWER, "select report_mixcut($1, 'spam')", [CLIPS.ready]);
    for (const id of [VIEWER, CREATOR, null]) await expect(as(id, "select * from reports")).rejects.toMatchObject({ code: "42501" });
  });
});
