import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createHandler } from "../supabase/functions/mixcut/mixcut_sign_and_webhook";

// الدالة الفعلية فوق Postgres فعلي، وCloudflare وحده وهمي
const SECRET = "mock-cleanup-secret-of-32-characters";
const user = (n) => `00000000-0000-4000-8000-0000000000${n}`;
const [OWNER, OTHER] = [11, 12].map(user);
const CLIP = user(21);
const OTHER_CLIP = user(22);
const REF = "a".repeat(32);
const OTHER_REF = "b".repeat(32);
const MIGRATION = readFileSync("supabase/migrations/20270105_media_deletion.sql", "utf8");

let db;
/** ملفات Cloudflare الموجودة، وحالة مفروضة على الردود عند اختبار الأعطال. */
let stored;
let forced;
let requests;

const rows = async (sql, params) => (await db.query(sql, params)).rows;
const as = (role, id, sql, params) => db.transaction(async (tx) => {
  await tx.query("select set_config('request.jwt.claims', $1, true)", [
    id ? JSON.stringify({ sub: id, amr: [{ method: "password", timestamp: Math.floor(Date.now() / 1000) }] }) : ""
  ]);
  await tx.exec(`set local role ${role}`);
  return (await tx.query(sql, params)).rows;
});
const service = (sql, params) => as("service_role", null, sql, params);
const queue = () => rows("select video_ref, attempts, last_error, deleted_at is not null as done from private.media_deletion_queue order by video_ref");
const setStatus = (status, id = CLIP) => rows("update mixcuts set status = $2 where id = $1", [id, status]);
const statusOf = async (id = CLIP) => (await rows("select status from mixcuts where id = $1", [id]))[0]?.status;
/** يجعل كل المؤجل مستحقاً الآن. */
const waitForRetry = () => rows("update private.media_deletion_queue set next_attempt_at = now() where deleted_at is null");

const handler = createHandler({
  config: { accountId: "acc", apiToken: "token", webhookSecret: "", cleanupSecret: SECRET, allowedOrigins: [], missing: [] },
  getUserId: async () => null,
  db: {
    claimDeletions: async (limit) => (await service("select * from mixcut_claim_media_deletions($1) as ref", [limit])).map(({ ref }) => ref),
    finishDeletion: async (ref, error) => { await service("select mixcut_finish_media_deletion($1, $2)", [ref, error]); }
  },
  fetch: async (url, { method }) => {
    const ref = url.split("/").pop();
    requests.push(`${method} ${ref}`);
    if (forced) return new Response("{}", { status: forced });
    return new Response("{}", { status: stored.delete(ref) ? 200 : 404 });
  }
});
const cleanup = async () => (await handler(new Request("https://x/functions/v1/mixcut/cleanup", {
  method: "POST", headers: { "x-cleanup-secret": SECRET }
}))).json();

beforeAll(async () => {
  db = new PGlite();
  await db.exec(`
    create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth; create table auth.users (id uuid primary key, email text);
    create function auth.uid() returns uuid language sql stable as
      $$ select (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')::uuid $$;
    grant usage on schema auth, public to anon, authenticated, service_role;
    alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
    alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
  `);
  for (const name of [
    "20261224_inbox_foundation", "20261225_profiles_and_direct_conversations", "20261226_mixcut_schema", "20261227_safety_and_account_deletion",
    "20261228_mixcut_safety", "20270101_mixcut_moderation", "20270102_mixcut_cloudflare", "20270104_mixcut_views"
  ]) await db.exec(readFileSync(`supabase/migrations/${name}.sql`, "utf8"));
  await db.exec(MIGRATION);
}, 60000);
afterAll(() => db?.close());

beforeEach(async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  await db.exec("truncate auth.users, webhook_events, private.media_deletion_queue cascade");
  await rows("insert into auth.users select id from unnest($1::uuid[]) id", [[OWNER, OTHER]]);
  for (const [id, owner, ref] of [[CLIP, OWNER, REF], [OTHER_CLIP, OTHER, OTHER_REF]]) {
    await rows("insert into mixcuts (id, user_id, status, video_ref, idempotency_key) values ($1, $2, 'ready', $3, gen_random_uuid())", [id, owner, ref]);
  }
  stored = new Set([REF, OTHER_REF]);
  forced = null;
  requests = [];
});

describe("إزالة مقطع", () => {
  it("ملفه وحده يُحذف، والمقطع يبقى removed ولا يعيده إشعار متأخر", async () => {
    await setStatus("removed");
    expect(await queue()).toEqual([{ video_ref: REF, attempts: 0, last_error: null, done: false }]);
    expect(await cleanup()).toEqual({ deleted: 1, failed: 0 });
    expect([...stored]).toEqual([OTHER_REF]);

    expect(await service("select mixcut_apply_webhook('late', 'cloudflare', $1, 'ready', 20) as result", [REF])).toEqual([{ result: "ignored" }]);
    expect([await statusOf(), await statusOf(OTHER_CLIP)]).toEqual(["removed", "ready"]);
  });

  it("مقطع أُزيل وهو قيد المعالجة: يُحذف ملفه ولا يُنشر بعدها", async () => {
    await rows("update mixcuts set status = 'processing' where id = $1", [CLIP]);
    await setStatus("removed");
    await service("select mixcut_apply_webhook('e', 'cloudflare', $1, 'ready', 20)", [REF]);
    expect(await cleanup()).toEqual({ deleted: 1, failed: 0 });
    expect(await statusOf()).toBe("removed");
  });

  it("الاستعادة قبل الحذف تلغيه، وبعد بدئه تُرفض", async () => {
    await setStatus("removed");
    await setStatus("ready");
    expect(await queue()).toEqual([]);
    expect(await cleanup()).toEqual({ deleted: 0, failed: 0 });
    expect(stored.has(REF)).toBe(true);

    await setStatus("removed");
    await cleanup();
    await expect(setStatus("ready")).rejects.toMatchObject({ code: "PT409" });
    // ولا بالالتفاف عبر حالة أخرى
    await setStatus("failed");
    await expect(setStatus("ready")).rejects.toMatchObject({ code: "PT409" });
    expect(await statusOf()).toBe("failed");
  });

  it("بقية التغييرات لا تحذف شيئاً: الفشل، والإعجاب، والمشاهدة", async () => {
    await rows("update mixcuts set likes_count = 3, views_count = 9 where id = $1", [CLIP]);
    await setStatus("failed");
    expect(await queue()).toEqual([]);
  });
});

describe("حذف الحساب", () => {
  it("كل ملفات صاحبه تُحذف، دون أن يبقى أثر لهويته أو يُمس غيره", async () => {
    await rows("insert into mixcuts (user_id, status, video_ref, idempotency_key) values ($1, 'processing', $2, gen_random_uuid())", [OWNER, "c".repeat(32)]);
    stored.add("c".repeat(32));
    await as("authenticated", OWNER, "select delete_my_account()");
    expect((await queue()).map(({ video_ref: ref }) => ref)).toEqual([REF, "c".repeat(32)]);
    expect(await cleanup()).toEqual({ deleted: 2, failed: 0 });
    expect([...stored]).toEqual([OTHER_REF]);
    const columns = await rows("select column_name as name from information_schema.columns where table_name = 'media_deletion_queue'");
    expect(columns.map(({ name }) => name).filter(name => /user|owner|email|caption/.test(name))).toEqual([]);
  });

  it("مقطع أُزيل وحُذف ملفه قبل حذف الحساب لا يُطلب حذفه ثانية", async () => {
    await setStatus("removed");
    await cleanup();
    await as("authenticated", OWNER, "select delete_my_account()");
    expect(await cleanup()).toEqual({ deleted: 0, failed: 0 });
    expect(requests).toEqual([`DELETE ${REF}`]);
  });
});

describe("معالجة الطابور", () => {
  it("ملف محذوف مسبقاً (404) اكتمال، والتشغيل المتكرر لا يعيد الطلب", async () => {
    stored.delete(REF);
    await setStatus("removed");
    expect(await cleanup()).toEqual({ deleted: 1, failed: 0 });
    await waitForRetry();
    expect(await cleanup()).toEqual({ deleted: 0, failed: 0 });
    expect(requests).toHaveLength(1);
  });

  it("الفشل يُسجَّل ويُؤجَّل، ثم تنجح المحاولة التالية", async () => {
    await setStatus("removed");
    forced = 500;
    expect(await cleanup()).toEqual({ deleted: 0, failed: 1 });
    expect(await queue()).toEqual([{ video_ref: REF, attempts: 1, last_error: "provider_error", done: false }]);
    forced = null;
    expect(await cleanup()).toEqual({ deleted: 0, failed: 0 });
    await waitForRetry();
    expect(await cleanup()).toEqual({ deleted: 1, failed: 0 });
    expect(await queue()).toEqual([{ video_ref: REF, attempts: 2, last_error: null, done: true }]);
  });

  it("التأجيل يتضاعف من 5 دقائق إلى يوم، ولا يتوقف", async () => {
    await setStatus("removed");
    const minutes = [];
    for (let i = 0; i < 12; i++) {
      await waitForRetry();
      expect(await service("select * from mixcut_claim_media_deletions(10)")).toHaveLength(1);
      const [{ wait }] = await rows("select round(extract(epoch from next_attempt_at - now()) / 60)::int as wait from private.media_deletion_queue");
      minutes.push(wait);
    }
    expect(minutes).toEqual([5, 10, 20, 40, 80, 160, 320, 640, 1280, 1440, 1440, 1440]);
  });

  it("معالج توقف بعد حذف الملف وقبل تسجيله: المحاولة التالية تكمل", async () => {
    await setStatus("removed");
    await service("select * from mixcut_claim_media_deletions(10)");
    stored.delete(REF);
    expect(await cleanup()).toEqual({ deleted: 0, failed: 0 });
    await waitForRetry();
    expect(await cleanup()).toEqual({ deleted: 1, failed: 0 });
  });

  it("لا يُحجز ملف مقطع قائم، ولا مصدر آخر، ولا مرجع تالف", async () => {
    await rows("insert into private.media_deletion_queue (provider, video_ref) values ('cloudflare', $1), ('bunny', $2), ('cloudflare', '../x')", [REF, "d".repeat(32)]);
    expect(await cleanup()).toEqual({ deleted: 0, failed: 0 });
    expect(requests).toEqual([]);
  });

  it("المتصفح لا يقرأ الطابور ولا يشغّل دواله", async () => {
    for (const [role, id] of [["anon", null], ["authenticated", OWNER]]) {
      for (const sql of ["select * from mixcut_claim_media_deletions(1)", "select mixcut_finish_media_deletion('x')", "select * from private.media_deletion_queue"]) {
        await expect(as(role, id, sql)).rejects.toMatchObject({ code: "42501" });
      }
    }
  });
});

it("الهجرة آمنة التكرار، وتُدخل المُزال سابقاً إلى الطابور، ولا تحذف شيئاً", async () => {
  await db.exec("alter table mixcuts disable trigger queue_removed_media");
  await setStatus("removed");
  await db.exec("alter table mixcuts enable trigger queue_removed_media");
  expect(await queue()).toEqual([]);
  await db.exec(MIGRATION);
  await db.exec(MIGRATION);
  expect(await queue()).toEqual([{ video_ref: REF, attempts: 0, last_error: null, done: false }]);
  const code = MIGRATION.replace(/--.*$/gm, "");
  expect(code.trim().startsWith("begin;") && code.trim().endsWith("commit;")).toBe(true);
  expect(code).not.toMatch(/drop (table|column|policy)|truncate|delete from public|row level security/);
});
