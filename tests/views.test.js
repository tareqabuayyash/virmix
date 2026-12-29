import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createViewTracker, VIEW_SECONDS } from "../src/lib/viewTracker.js";

describe("العدّاد في الصفحة", () => {
  const memory = () => {
    const store = new Map();
    return { getItem: k => store.get(k) ?? null, setItem: (k, v) => void store.set(k, v) };
  };
  function fakeVideo() {
    const video = Object.assign(new EventTarget(), { currentTime: 0, paused: false, seeking: false });
    video.tick = (time) => { video.currentTime = time; video.dispatchEvent(new Event("timeupdate")); };
    /** تحديث كل ربع ثانية كما في المتصفح. */
    video.playTo = (end) => { while (video.currentTime < end) video.tick(video.currentTime + 0.25); };
    video.seek = (time) => { video.dispatchEvent(new Event("seeking")); video.tick(time); };
    video.tick(0);
    return video;
  }
  const setup = (send = vi.fn(async () => {}), storage = memory(), storageKey = "k") =>
    ({ send, storage, tracker: createViewTracker({ send, storage, storageKey }) });
  const settle = () => new Promise(resolve => setTimeout(resolve));
  function watch(tracker, id = "a") {
    const video = fakeVideo();
    tracker.watch(video, id);
    video.tick(0);
    return video;
  }

  it("تُسجَّل بعد 3 ثوانٍ لا قبلها، ومرة واحدة مهما أُعيد المقطع", () => {
    const { send, tracker } = setup();
    const video = watch(tracker);
    video.playTo(VIEW_SECONDS - 0.25);
    expect(send).not.toHaveBeenCalled();
    video.playTo(16);
    video.tick(0);
    video.playTo(16);
    watch(tracker).playTo(16);
    expect(send.mock.calls).toEqual([["a"]]);
  });

  it("التقديم والإيقاف ليسا تشغيلاً، والمقاطع المتقطعة تُجمع", () => {
    const { send, tracker } = setup();
    const video = watch(tracker);
    video.playTo(1);
    video.seek(10);
    video.tick(14);
    video.paused = true;
    video.tick(14.5);
    video.tick(15);
    expect(send).not.toHaveBeenCalled();
    video.paused = false;
    video.playTo(17);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("لا تتكرر بعد إعادة فتح المتصفح، ولكل حساب مشاهدته", async () => {
    const { send, storage, tracker } = setup();
    watch(tracker).playTo(4);
    await settle();
    watch(setup(send, storage).tracker).playTo(4);
    expect(send).toHaveBeenCalledTimes(1);
    watch(setup(send, storage, "other").tracker).playTo(4);
    expect(send).toHaveBeenCalledTimes(2);
  });

  it("فشل الإرسال لا يكرره في الصفحة نفسها، ويُعاد في زيارة تالية", async () => {
    const { send, storage, tracker } = setup(vi.fn(async () => { throw new Error("offline"); }));
    watch(tracker).playTo(4);
    await settle();
    watch(tracker).playTo(4);
    expect(send).toHaveBeenCalledTimes(1);
    watch(setup(send, storage).tracker).playTo(4);
    expect(send).toHaveBeenCalledTimes(2);
  });
});

describe("العدّاد في قاعدة البيانات", () => {
  const user = (n) => `00000000-0000-4000-8000-00000000000${n}`;
  const [OWNER, A, B] = [1, 2, 3].map(user);
  const [READY, PENDING] = [7, 8].map(user);
  let db;

  const as = (id, sql, params) => db.transaction(async (tx) => {
    await tx.query("select set_config('request.jwt.claims', $1, true)", [id ? JSON.stringify({ sub: id }) : ""]);
    await tx.exec(`set local role ${id ? "authenticated" : "anon"}`);
    return (await tx.query(sql, params)).rows;
  });
  const view = async (by, clip = READY) => (await as(by, "select mixcut_record_view($1) as counted", [clip]))[0].counted;
  const feedCounts = async (by) => (await as(by, "select id, views_count::int as views from mixcut_feed()"));

  beforeAll(async () => {
    db = new PGlite();
    await db.exec(`
      create role anon; create role authenticated; create role service_role;
      create schema auth; create table auth.users (id uuid primary key, email text);
      create function auth.uid() returns uuid language sql stable as
        $$ select (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')::uuid $$;
      grant usage on schema auth, public to anon, authenticated;
      alter default privileges in schema public grant all on tables to anon, authenticated;
      alter default privileges in schema public grant execute on functions to anon, authenticated;
    `);
    // الهجرة الأخيرة مرتان: آمنة التكرار
    for (const name of [
      "20261224_inbox_foundation", "20261225_profiles_and_direct_conversations", "20261226_mixcut_schema", "20261227_safety_and_account_deletion",
      "20261228_mixcut_safety", "20270101_mixcut_moderation", "20270102_mixcut_cloudflare", "20270104_mixcut_views", "20270104_mixcut_views"
    ]) await db.exec(readFileSync(`supabase/migrations/${name}.sql`, "utf8"));
    await db.query("insert into auth.users select id from unnest($1::uuid[]) id", [[OWNER, A, B]]);
    await db.query(`insert into mixcuts (id, user_id, status, video_ref, idempotency_key)
      values ($1, $3, 'ready', 'r1', gen_random_uuid()), ($2, $3, 'processing', 'r2', gen_random_uuid())`, [READY, PENDING, OWNER]);
  }, 60000);
  afterAll(() => db?.close());

  it("مشاهدة واحدة لكل حساب، والعدد يظهر في التغذية الحالية للجميع", async () => {
    expect([await view(A), await view(A), await view(B)]).toEqual([true, false, true]);
    expect(await feedCounts(null)).toEqual([{ id: READY, views: 2 }]);
  });

  it("غير الجاهز أو غير الموجود لا يُحتسب ولا يُكشف", async () => {
    expect([await view(A, PENDING), await view(A, user(9))]).toEqual([false, false]);
    expect((await db.query("select views_count::int as views from mixcuts where id = $1", [PENDING])).rows).toEqual([{ views: 0 }]);
  });

  it("الزائر لا يسجّل، ولا أحد يعدّل العدد مباشرة أو يقرأ من شاهد", async () => {
    await expect(view(null)).rejects.toMatchObject({ code: "42501" });
    await expect(as(A, "update mixcuts set views_count = 999")).rejects.toMatchObject({ code: "42501" });
    await expect(as(OWNER, "select * from private.mixcut_views")).rejects.toMatchObject({ code: "42501" });
  });

  it("حذف حساب المشاهد يحذف سجله ويُبقي العدد", async () => {
    await db.query("delete from auth.users where id = $1", [B]);
    expect((await db.query("select count(*)::int as n from private.mixcut_views")).rows).toEqual([{ n: 1 }]);
    expect(await feedCounts(A)).toEqual([{ id: READY, views: 2 }]);
  });
});
