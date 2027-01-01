import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createSocialGraph } from "../src/socialGraph.js";

const user = (n) => `00000000-0000-4000-8000-00000000000${n}`;
const [A, B, C] = [1, 2, 3].map(user);
const migration = (name) => readFileSync(`supabase/migrations/${name}.sql`, "utf8");

// Postgres فعلي داخل Node، فتُختبر القيود وRLS نفسها لا نصها
describe("قاعدة البيانات", () => {
  let db;

  /** ينفّذ بصلاحيات المتصفح لمستخدم مسجّل. id = null: زائر. */
  const as = (id, sql, params) => db.transaction(async (tx) => {
    await tx.query("select set_config('request.jwt.claims', $1, true)", [id ? JSON.stringify({ sub: id }) : ""]);
    await tx.exec(`set local role ${id ? "authenticated" : "anon"}`);
    return tx.query(sql, params);
  });
  const rows = async (...args) => (await as(...args)).rows;
  const changed = async (...args) => (await as(...args)).affectedRows;
  const follow = (from, to, by = from) => as(by, "insert into follows (follower_id, following_id) values ($1, $2)", [from, to]);
  const request = (from, to, by = from) => as(by, "insert into friendships (requester_id, addressee_id) values ($1, $2)", [from, to]);
  const accept = (by) => changed(by, "update friendships set status = 'accepted'");
  const block = (by, target) => as(by, "select block_user($1)", [target]);

  beforeAll(async () => {
    db = new PGlite();
    // ما يوفره Supabase قبل الهجرات، ومنه الصلاحيات الافتراضية الواسعة
    await db.exec(`
      create role anon; create role authenticated; create role service_role;
      create schema auth; create table auth.users (id uuid primary key, email text);
      create function auth.uid() returns uuid language sql stable as
        $$ select (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')::uuid $$;
      grant usage on schema auth, public to anon, authenticated;
      alter default privileges in schema public grant all on tables to anon, authenticated;
      alter default privileges in schema public grant execute on functions to anon, authenticated;
    `);
    for (const name of ["20261224_inbox_foundation", "20261225_profiles_and_direct_conversations", "20261227_safety_and_account_deletion"]) {
      await db.exec(migration(name));
    }
    await db.exec("alter table public.profiles add column avatar_url text"); // من 20261229، وبقيتها تحتاج Storage
    // مرتان: الهجرة آمنة التكرار
    for (let i = 0; i < 2; i++) await db.exec(migration("20270103_social_graph"));
    await db.query("insert into auth.users select id, 'secret@example.com' from unnest($1::uuid[]) id", [[A, B, C]]);
  }, 60000);
  afterAll(() => db?.close());
  beforeEach(() => db.exec("truncate follows, friendships, user_blocks"));

  it("متابعة النفس وصداقة النفس مرفوضتان", async () => {
    await expect(follow(A, A)).rejects.toMatchObject({ code: "23514" });
    await expect(request(A, A)).rejects.toMatchObject({ code: "23514" });
  });

  it("المتابعة: مرة واحدة، باسم صاحبها فقط، وفي اتجاه مستقل", async () => {
    await follow(A, B);
    await expect(follow(A, B)).rejects.toMatchObject({ code: "23505" });
    await expect(follow(B, C, A)).rejects.toMatchObject({ code: "42501" });
    await follow(B, A);
    expect(await changed(B, "delete from follows where follower_id = $1", [A])).toBe(0);
    expect(await changed(A, "delete from follows where follower_id = $1", [A])).toBe(1);
  });

  it("لا يتكرر طلب الصداقة في أي اتجاه", async () => {
    await request(A, B);
    await expect(request(A, B)).rejects.toMatchObject({ code: "23505" });
    await expect(request(B, A)).rejects.toMatchObject({ code: "23505" });
  });

  it("القبول للمستقبِل وحده، ولا تعود الصداقة إلى الانتظار", async () => {
    await expect(request(B, C, A)).rejects.toMatchObject({ code: "42501" });
    await request(A, B);
    expect([await accept(A), await accept(C), await accept(B), await accept(B)]).toEqual([0, 0, 1, 0]);
    expect(await rows(A, "select status, updated_at > created_at as touched from friendships")).toEqual([{ status: "accepted", touched: true }]);
  });

  it("لا يُنشئ المتصفح صداقة مقبولة أو محظورة، ولا يزوّر التاريخ أو الطرف", async () => {
    await expect(as(A, "insert into friendships (requester_id, addressee_id, status) values ($1, $2, 'accepted')", [A, B])).rejects.toMatchObject({ code: "42501" });
    await expect(as(A, "insert into follows values ($1, $2, '2000-01-01')", [A, B])).rejects.toMatchObject({ code: "42501" });
    await request(A, B);
    await expect(as(B, "update friendships set status = 'blocked'")).rejects.toMatchObject({ code: "42501" });
    await expect(as(B, "update friendships set requester_id = $1", [C])).rejects.toMatchObject({ code: "42501" });
  });

  it("القراءة للطرفين فقط، والحذف لأي منهما", async () => {
    await follow(A, B);
    await request(A, B);
    for (const table of ["follows", "friendships"]) {
      const counts = await Promise.all([A, B, C].map(async id => (await rows(id, `select 1 from ${table}`)).length));
      expect(counts).toEqual([1, 1, 0]);
      await expect(as(null, `select 1 from ${table}`)).rejects.toMatchObject({ code: "42501" });
    }
    expect(await changed(C, "delete from friendships")).toBe(0);
    expect(await changed(B, "delete from friendships")).toBe(1);
  });

  it("الحظر ينهي العلاقات في الاتجاهين ويمنع الجديدة منهما", async () => {
    await follow(A, B);
    await follow(B, A);
    await follow(B, C);
    await request(A, B);
    await block(A, B);
    expect((await db.query("select following_id from follows")).rows).toEqual([{ following_id: C }]);
    expect((await db.query("select 1 from friendships")).rows).toEqual([]);
    for (const [from, to] of [[A, B], [B, A]]) {
      await expect(follow(from, to)).rejects.toMatchObject({ code: "PT403" });
      await expect(request(from, to)).rejects.toMatchObject({ code: "PT403" });
    }
  });

  it("الحد اليومي لطلبات الصداقة", async () => {
    await db.exec(`
      insert into auth.users select gen_random_uuid() from generate_series(1, 50);
      alter table friendships disable trigger guard_friendship;
      insert into friendships (requester_id, addressee_id) select '${A}', id from auth.users where id not in ('${A}', '${B}', '${C}') limit 50;
      alter table friendships enable trigger guard_friendship;
    `);
    await expect(request(A, B)).rejects.toMatchObject({ code: "PT429" });
    await request(B, A);
  });

  it("الملف العام: أربعة حقول للمسجّلين، ويختفي عمّن حُظر، وprofiles نفسه يبقى مغلقاً", async () => {
    const read = (by, ids) => rows(by, "select * from public_profiles($1::uuid[])", [ids]);
    expect(await read(A, [B])).toEqual([{ id: B, display_name: "مستخدم", avatar_url: null, bio: "" }]);
    expect(await rows(A, "select id from profiles")).toEqual([{ id: A }]);
    await expect(read(null, [B])).rejects.toMatchObject({ code: "42501" });
    await expect(read(A, Array(101).fill(B))).rejects.toMatchObject({ code: "PT400" });
    await block(B, A);
    expect([(await read(A, [B])).length, (await read(B, [A])).length]).toEqual([0, 1]);
  });
});

describe("الخدمة", () => {
  /** يسجّل نداءات العميل، ويعيد النتائج بالترتيب. */
  function setup(...results) {
    const calls = [];
    const from = vi.fn((table) => {
      const query = new Proxy({}, {
        get: (_target, name) => (...args) => {
          if (name === "abortSignal") return Promise.resolve({ data: [], error: null, ...results.shift() });
          calls.push([table, name, ...args]);
          return query;
        }
      });
      return query;
    });
    return { calls, from, graph: createSocialGraph({ client: { from }, userId: A }) };
  }
  const duplicate = { error: { code: "23505", message: "duplicate key" } };

  it("الحالة من الجدولين", async () => {
    const read = (following, friendship) => setup({ data: following }, { data: friendship }).graph.getRelationshipState(B);
    expect(await read([], [])).toEqual({ isFollowing: false, friendshipStatus: "none", isRequester: false });
    expect(await read([{}], [{ requester_id: A, status: "pending" }])).toEqual({ isFollowing: true, friendshipStatus: "pending", isRequester: true });
    expect(await read([], [{ requester_id: B, status: "accepted" }])).toEqual({ isFollowing: false, friendshipStatus: "accepted", isRequester: false });
  });

  it("أعداد المتابعة لصاحب الحساب، وصفر عند غياب العدد", async () => {
    const { graph, calls } = setup({ error: { code: "42703", message: "x" } }, { data: null, count: 7 }, { data: null, count: 5 });
    expect(await graph.getFollowCounts()).toEqual({ followers: 7, friends: 5 });
    const filters = calls.filter(([, name]) => name === "eq");
    expect(filters).toHaveLength(3);
    expect(filters).toEqual(expect.arrayContaining([["follows", "eq", "following_id", A], ["profiles", "eq", "id", A], ["friendships", "eq", "status", "accepted"]]));
    expect(calls).toContainEqual(["friendships", "or", `requester_id.eq.${A},addressee_id.eq.${A}`]);
    // بعد 20270124: صف واحد من profiles دون أي عدّ
    const fast = setup({ data: [{ followers_count: 9, friends_count: 2 }] });
    expect([await fast.graph.getFollowCounts(), fast.from.mock.calls]).toEqual([{ followers: 9, friends: 2 }, [["profiles"]]]);
    await expect(setup({ error: { code: "", message: "TimeoutError" } }).graph.getFollowCounts()).rejects.toMatchObject({ code: "failed" });
  });

  it("المتابعة تنعكس، وتكرارها ليس خطأ", async () => {
    expect(await setup({ data: [] }, {}).graph.toggleFollow(B)).toBe(true);
    expect(await setup({ data: [{}] }, {}).graph.toggleFollow(B)).toBe(false);
    const { graph, calls } = setup(duplicate);
    expect(await graph.toggleFollow(B, true)).toBe(true);
    expect(calls).toEqual([["follows", "insert", { follower_id: A, following_id: B }]]);
  });

  it("طلب مكرر ينجح دون أثر، وقبول طلب أُلغي خطأ واضح", async () => {
    await expect(setup(duplicate).graph.sendFriendRequest(B)).resolves.toBeUndefined();
    await expect(setup({ data: [{ status: "accepted" }] }).graph.acceptFriendRequest(B)).resolves.toBeUndefined();
    await expect(setup({ data: [] }).graph.acceptFriendRequest(B)).rejects.toMatchObject({ code: "request_gone" });
  });

  it("النفس ومعرّف غير صالح يُرفضان قبل أي طلب", async () => {
    const { graph, from } = setup();
    for (const [name, run] of Object.entries(graph)) {
      if (name === "getFollowCounts") continue; // بلا مستخدم آخر
      for (const id of [A, "x),or(1", undefined]) await expect(run(id)).rejects.toMatchObject({ code: "invalid_user" });
    }
    expect(from).not.toHaveBeenCalled();
  });

  it("رموز الأخطاء، ومنها غياب الهجرة", async () => {
    for (const [error, code] of [
      [{ code: "PGRST205", message: "x" }, "unavailable"], [{ code: "PT403", message: "not_allowed" }, "not_allowed"],
      [{ code: "PT429", message: "rate_limited" }, "rate_limited"], [{ code: "", message: "TimeoutError" }, "failed"]
    ]) await expect(setup({ error }).graph.toggleFollow(B, true)).rejects.toMatchObject({ code });
  });
});
