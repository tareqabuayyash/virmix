import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { visibilityOf } from "../src/lib/posts.js";
import { createPostSync, mergePosts, toRow } from "../src/lib/postSync.js";
import { createRemotePosts } from "../src/lib/remotePosts.js";

const user = (n) => `00000000-0000-4000-8000-00000000000${n}`;
const [A, B] = [1, 2].map(user);
const pid = (n) => `p-${1700000000000 + n}`;
const migration = (name) => readFileSync(`supabase/migrations/${name}.sql`, "utf8");

describe("قاعدة البيانات", () => {
  let db;
  const as = (id, sql, params) => db.transaction(async (tx) => {
    await tx.query("select set_config('request.jwt.claims', $1, true)", [id ? JSON.stringify({ sub: id }) : ""]);
    await tx.exec(`set local role ${id ? "authenticated" : "anon"}`);
    return tx.query(sql, params);
  });
  const add = (by, n) => as(by, "insert into posts (client_id, body) values ($1, 'نص')", [pid(n)]);
  const set = async (by, n, value) => (await as(by, "update posts set visibility = $2 where client_id = $1", [pid(n), value])).affectedRows;
  const seen = async (by) => (await as(by, "select client_id, visibility from posts order by client_id")).rows.map(row => `${row.client_id.slice(-1)}:${row.visibility}`);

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
    `);
    for (const name of ["20261224_inbox_foundation", "20270107_posts"]) await db.exec(migration(name));
    await db.query("insert into auth.users select id from unnest($1::uuid[]) id", [[A, B]]);
    await add(A, 0); // منشور سبق الهجرة
    // مرتان: الهجرة آمنة التكرار
    for (let i = 0; i < 2; i++) await db.exec(migration("20270108_post_visibility"));
  }, 60000);
  afterAll(() => db?.close());
  beforeEach(() => db.exec("delete from posts where client_id <> 'p-1700000000000'; truncate deleted_posts; update posts set visibility = 'private'"));

  it("المنشور القديم والجديد خاصان: لا يراهما مستخدم آخر أو زائر", async () => {
    await add(A, 1);
    expect([await seen(A), await seen(B), await seen(null)]).toEqual([["0:private", "1:private"], [], []]);
  });

  it("العام يقرؤه الجميع، والعودة إلى الخاص تحجبه فوراً", async () => {
    await add(A, 1);
    expect(await set(A, 1, "public")).toBe(1);
    expect([await seen(A), await seen(B), await seen(null)]).toEqual([["0:private", "1:public"], ["1:public"], ["1:public"]]);
    expect(await set(A, 1, "private")).toBe(1);
    expect([await seen(B), await seen(null)]).toEqual([[], []]);
  });

  it("غير الصاحب لا يغيّر الرؤية ولا يحذف، حتى المنشور العام", async () => {
    await set(A, 0, "public");
    expect(await set(B, 0, "private")).toBe(0);
    expect((await as(B, "delete from posts")).affectedRows).toBe(0);
    for (const sql of ["update posts set visibility = 'private'", "delete from posts"]) await expect(as(null, sql)).rejects.toMatchObject({ code: "42501" });
    expect(await seen(A)).toEqual(["0:public"]);
  });

  it("الرؤية وحدها قابلة للتعديل، وبقيمتين فقط، ولا يُنشر عاماً مباشرة", async () => {
    await expect(set(A, 0, "friends")).rejects.toMatchObject({ code: "23514" });
    await expect(as(A, "update posts set body = 'x'")).rejects.toMatchObject({ code: "42501" });
    await expect(as(A, "update posts set author_id = $1", [B])).rejects.toMatchObject({ code: "42501" });
    await expect(as(A, "insert into posts (client_id, body, visibility) values ('p-1700000000005', 'x', 'public')")).rejects.toMatchObject({ code: "42501" });
  });

  it("الزائر لا يقرأ معرّف الصاحب، والحذف ما زال يعمل للعام", async () => {
    await set(A, 0, "public");
    for (const column of ["author_id", "id"]) await expect(as(null, `select ${column} from posts`)).rejects.toMatchObject({ code: "42501" });
    await add(A, 1);
    await set(A, 1, "public");
    expect((await as(A, "delete from posts where client_id = $1", [pid(1)])).affectedRows).toBe(1);
    await expect(as(null, "select * from deleted_posts")).rejects.toMatchObject({ code: "42501" });
  });
});

const post = (n, extra = {}) => ({ id: pid(n), author: "طارق", type: "منشور", text: "نص", media: "", owner: A, synced: true, ...extra });

it("أنا فقط ما لم يؤكد الخادم أنه عام: القديم والناقص وغير المعروف وغير المحفوظ", () => {
  expect(visibilityOf(post(1, { visibility: "public" }))).toBe("public");
  for (const item of [null, undefined, {}, { text: "قديم" }, post(1), post(1, { visibility: "private" }), post(1, { visibility: "friends" }), post(1, { visibility: "public", synced: false }), { visibility: "public" }]) {
    expect(visibilityOf(item)).toBe("private");
  }
});

describe("التبديل", () => {
  function setup({ fail = false, canShare = true } = {}) {
    let list = [post(1)];
    const server = { visibility: "private", fail, hold: null };
    const remote = {
      list: vi.fn(async () => ({ rows: [{ ...toRow(post(1)), ...(canShare && { visibility: server.visibility }) }], deleted: [], canShare })),
      setVisibility: vi.fn(async (_id, value) => {
        await server.hold;
        if (server.fail) throw new Error("x");
        server.visibility = value;
      })
    };
    const shown = [];
    const sync = createPostSync({
      store: { load: () => structuredClone(list), save: (next) => { list = structuredClone(next); } },
      storage: { getItem: () => null, setItem() {} }, getName: () => "طارق", onChange: () => shown.push(visibilityOf(list[0]))
    });
    return { server, remote, sync, shown, current: () => visibilityOf(list[0]), item: () => list[0], login: () => sync.setAccount({ userId: A, remote }) };
  }

  it("لا يتغير قبل تأكيد الخادم، والعودة إلى الخاص كذلك", async () => {
    const { server, sync, current, login } = setup();
    await login();
    expect(current()).toBe("private");
    const saving = sync.setVisibility(pid(1), "public");
    expect([current(), server.visibility, sync.isChanging(pid(1))]).toEqual(["private", "private", true]);
    expect([await saving, server.visibility, current(), sync.isChanging(pid(1))]).toEqual([true, "public", "public", false]);
    expect([await sync.setVisibility(pid(1), "private"), server.visibility, current()]).toEqual([true, "private", "private"]);
  });

  it("فشل الحفظ: القيمة المحفوظة هي الظاهرة طوال الوقت، في الاتجاهين", async () => {
    const { server, sync, shown, current, login } = setup({ fail: true });
    await login();
    shown.length = 0;
    expect(await sync.setVisibility(pid(1), "public")).toBe(false);
    expect([new Set(shown), current()]).toEqual([new Set(["private"]), "private"]);
    server.fail = false;
    await sync.setVisibility(pid(1), "public");
    server.fail = true;
    expect([await sync.setVisibility(pid(1), "private"), current(), server.visibility]).toEqual([false, "public", "public"]);
  });

  it("ضغطة ثانية أثناء الحفظ تُهمل، ومزامنة متزامنة لا تعيد القيمة القديمة", async () => {
    const { server, remote, sync, current, login } = setup();
    await login();
    let release;
    server.hold = new Promise(resolve => { release = resolve; });
    const saving = sync.setVisibility(pid(1), "public");
    expect(await sync.setVisibility(pid(1), "private")).toBe(false);
    const syncing = sync.sync();
    await vi.waitFor(() => expect(remote.list.mock.calls.length).toBeGreaterThan(1));
    expect(current()).toBe("private");
    release();
    await Promise.all([saving, syncing]);
    expect([current(), remote.setVisibility.mock.calls.length]).toEqual(["public", 1]);
  });

  it("منشور أو حذف عالق لا يقفل رؤية المنشورات المحفوظة، ولا يُعد العالق محفوظاً", async () => {
    const fail = (code) => vi.fn(async () => { throw Object.assign(new Error(code), { code }); });
    const ok = () => vi.fn(async () => {});
    const IMAGE = "data:image/jpeg;base64,AAAA";
    const cases = {
      "صورة لا تُرفع": { add: ok(), addImage: fail("failed") },
      "الحد اليومي": { add: fail("rate_limited"), addImage: ok() },
      "رفض الصف": { add: fail("failed"), addImage: ok() },
      "حذف عالق": { add: ok(), addImage: ok(), remove: fail("failed") }
    };
    for (const [name, parts] of Object.entries(cases)) {
      let list = [post(3, { synced: false }), post(2, { synced: false, media: IMAGE }), post(1)];
      const deletes = JSON.stringify(parts.remove ? [pid(9)] : []);
      const rows = [1, 2, 9].map(n => ({ ...toRow(post(n)), visibility: "private" }));
      const remote = { ...parts, list: async () => ({ rows, deleted: [], canShare: true }), setVisibility: vi.fn(async () => {}) };
      const sync = createPostSync({
        store: { load: () => structuredClone(list), save: (next) => { list = structuredClone(next); } },
        storage: { getItem: () => deletes, setItem() {} }, getName: () => "طارق", onChange() {}
      });
      await sync.setAccount({ userId: A, remote });
      const at = (n) => list.find(({ id }) => id === pid(n));
      expect([sync.status, sync.canChange(at(1))], name).toEqual(["error", true]);
      expect([await sync.setVisibility(pid(1), "public"), visibilityOf(at(1))], name).toEqual([true, "public"]);
      if (parts.remove) {
        expect(at(9), name).toBeUndefined();
        continue;
      }
      // صفه على الخادم دون صورته: يبقى منتظراً بصورته، ولا يُفتح مبدّله
      expect([at(2).synced, at(2).media, sync.canChange(at(2))], name).toEqual([false, IMAGE, false]);
      // ما بعد الصورة العالقة يُرفع، وما بعد الحد ينتظر
      expect(remote.add.mock.calls.length, name).toBe(name === "صورة لا تُرفع" ? 2 : 1);
      // زال العطل: يكتمل العالق
      remote.add = ok();
      remote.addImage = ok();
      await sync.sync();
      expect([sync.status, at(2).synced, remote.addImage.mock.calls.length], name).toEqual(["synced", true, 1]);
    }
  });

  it("الزر لصاحب منشور محفوظ على خادم يدعم الرؤية فقط", async () => {
    const { sync, item, login } = setup();
    expect(sync.canChange(item())).toBe(false);
    await login();
    expect([item(), post(1, { owner: B }), post(1, { synced: false }), { id: pid(1) }].map(sync.canChange)).toEqual([true, false, false, false]);
    const old = setup({ canShare: false });
    await old.login();
    expect([old.sync.canChange(old.item()), old.current(), old.sync.status]).toEqual([false, "private", "synced"]);
  });
});

it("المزامنة: منشور غاب عن الخادم يعود خاصاً", () => {
  const [kept] = mergePosts([post(1, { visibility: "public" })], { rows: [], deleted: [], pending: [], userId: A, author: "" });
  expect([kept.synced, visibilityOf(kept)]).toEqual([false, "private"]);
});

it("المزامنة تطلب منشورات صاحب الحساب وحده: RLS تسمح بقراءة العام من غيره", async () => {
  const filters = [];
  const client = (columnMissing) => ({
    from: (table) => {
      let columns;
      const query = {
        select(value) { columns = value; return query; }, eq(...args) { filters.push([table, ...args]); return query; }, order: () => query, range: () => query, update: () => query,
        abortSignal: async () => (columnMissing && /visibility/.test(columns) ? { error: { code: "42703" } } : { data: [] })
      };
      return query;
    }
  });
  expect(await createRemotePosts(client(false), A).list()).toEqual({ rows: [], deleted: [], canShare: true });
  expect(filters).toEqual([["posts", "author_id", A], ["deleted_posts", "author_id", A]]);
  expect(await createRemotePosts(client(true), A).list()).toMatchObject({ canShare: false });
  await expect(createRemotePosts(client(false), A).setVisibility(pid(1), "public")).rejects.toMatchObject({ code: "failed" });
});

it("الخصوصية والشروط تصفان الخيارين كما يعملان، وما لم يكتمل", () => {
  for (const page of ["privacy", "terms"]) {
    const text = readFileSync(`public/${page}.html`, "utf8");
    for (const part of ['"أنا فقط"', '"الجميع"', '"المجتمع"', "يدوياً"]) expect(text).toContain(part);
    expect(text).not.toMatch(/لا يراها (غيرك بعد|مستخدم آخر\. يُحذف)/);
  }
});
