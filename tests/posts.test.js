import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createPostSync, fromRow, mergePosts, toRow } from "../src/lib/postSync.js";
import { createRemotePosts, removePostImages } from "../src/lib/remotePosts.js";

const user = (n) => `00000000-0000-4000-8000-00000000000${n}`;
const [A, B] = [1, 2].map(user);
const CLIP = user(9);
const pid = (n) => `p-${1700000000000 + n}`;
const migration = (name) => readFileSync(`supabase/migrations/${name}.sql`, "utf8");
const IMAGE = "data:image/jpeg;base64,/9j/4AAQ";

describe("قاعدة البيانات", () => {
  let db;
  const as = (id, sql, params) => db.transaction(async (tx) => {
    await tx.query("select set_config('request.jwt.claims', $1, true)", [id ? JSON.stringify({ sub: id }) : ""]);
    await tx.exec(`set local role ${id ? "authenticated" : "anon"}`);
    return tx.query(sql, params);
  });
  const rows = async (...args) => (await as(...args)).rows;
  const changed = async (...args) => (await as(...args)).affectedRows;
  const add = (by, n, fields = { body: "نص" }) => {
    const names = Object.keys(fields);
    return as(by, `insert into posts (client_id, ${names}) values ($1, ${names.map((_, i) => `$${i + 2}`)})`, [pid(n), ...Object.values(fields)]);
  };
  const putImage = (by, path) => as(by, "insert into storage.objects (bucket_id, name) values ('post-images', $1)", [path]);

  beforeAll(async () => {
    db = new PGlite();
    // ما يوفره Supabase قبل الهجرات، ومنه الصلاحيات الافتراضية الواسعة
    await db.exec(`
      create role anon; create role authenticated; create role service_role;
      create schema auth; create table auth.users (id uuid primary key, email text);
      create function auth.uid() returns uuid language sql stable as
        $$ select (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')::uuid $$;
      create schema storage;
      create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
      create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text, unique (bucket_id, name));
      alter table storage.objects enable row level security;
      grant usage on schema auth, public, storage to anon, authenticated;
      grant all on storage.objects to anon, authenticated;
      alter default privileges in schema public grant all on tables to anon, authenticated;
      alter default privileges in schema public grant execute on functions to anon, authenticated;
    `);
    await db.exec(migration("20261224_inbox_foundation"));
    // مرتان: الهجرة آمنة التكرار
    for (let i = 0; i < 2; i++) await db.exec(migration("20270107_posts"));
  }, 60000);
  afterAll(() => db?.close());
  beforeEach(async () => {
    await db.exec("delete from auth.users; truncate storage.objects");
    await db.query("insert into auth.users select id from unnest($1::uuid[]) id", [[A, B]]);
  });

  it("المنشور لصاحبه وحده: غيره والزائر لا يقرآنه ولا يحذفانه", async () => {
    await add(A, 1);
    expect(await rows(A, "select client_id, author_id from posts")).toEqual([{ client_id: pid(1), author_id: A }]);
    expect(await rows(B, "select * from posts")).toEqual([]);
    expect(await changed(B, "delete from posts")).toBe(0);
    for (const sql of ["select * from posts", "delete from posts", "select * from deleted_posts", `insert into posts (client_id, body) values ('${pid(1)}', 'x')`]) {
      await expect(as(null, sql)).rejects.toMatchObject({ code: "42501" });
    }
    expect(await rows(A, "select 1 from posts")).toHaveLength(1);
  });

  it("لا انتحال ولا تزوير تاريخ ولا تعديل بعد النشر، وسجل الحذف للقراءة فقط", async () => {
    await expect(add(A, 1, { body: "x", author_id: B })).rejects.toMatchObject({ code: "42501" });
    await expect(add(A, 1, { body: "x", created_at: "2000-01-01" })).rejects.toMatchObject({ code: "42501" });
    await add(A, 1);
    await expect(as(A, "update posts set body = 'y'")).rejects.toMatchObject({ code: "42501" });
    await expect(as(A, "insert into deleted_posts (author_id, client_id) values ($1, 'x')", [B])).rejects.toMatchObject({ code: "42501" });
    await expect(as(A, "delete from deleted_posts")).rejects.toMatchObject({ code: "42501" });
  });

  it("المحتوى مقيّد على الخادم، لا في الواجهة وحدها", async () => {
    for (const fields of [
      { body: "ن".repeat(601) }, { body: "" }, { body: "x", kind: "إعلان" }, { media_url: "javascript:alert(1)" },
      { body: "x", repost_post: "x),or(1" }, { repost_post: pid(5), repost_clip: CLIP }, { has_image: true, media_url: "https://a.test/x" }
    ]) await expect(add(A, 1, fields)).rejects.toMatchObject({ code: "23514" });
    await expect(as(A, "insert into posts (client_id, body) values ('../../x', 'y')")).rejects.toMatchObject({ code: "23514" });
    await add(A, 1, { body: "ن".repeat(600) });
    await add(A, 2, { repost_clip: CLIP });
  });

  it("المعرّف نفسه لحسابين مستقل، ولحساب واحد لا يتكرر", async () => {
    await add(A, 1);
    await add(B, 1);
    await expect(add(A, 1)).rejects.toMatchObject({ code: "23505" });
  });

  it("المحذوف لا يبقى محتواه، ولا يعيد جهاز قديم رفعه، ولا يظهر سجله لغير صاحبه", async () => {
    await add(A, 1);
    expect(await changed(A, "delete from posts where client_id = $1", [pid(1)])).toBe(1);
    expect(await rows(A, "select client_id from deleted_posts")).toEqual([{ client_id: pid(1) }]);
    expect(await rows(B, "select * from deleted_posts")).toEqual([]);
    await expect(add(A, 1)).rejects.toMatchObject({ code: "PT410", message: "post_deleted" });
    await add(B, 1);
  });

  it("حذف الحساب يحذف منشوراته وسجلها معاً", async () => {
    await add(A, 1);
    await add(A, 2);
    await as(A, "delete from posts where client_id = $1", [pid(1)]);
    await db.query("delete from auth.users where id = $1", [A]);
    expect((await db.query("select 1 from posts union all select 1 from deleted_posts")).rows).toEqual([]);
  });

  it("الحد اليومي يحسب المحذوف أيضاً، ولا يمس حساباً آخر", async () => {
    await db.exec(`alter table posts disable trigger guard_post;
      insert into posts (author_id, client_id, body) select '${A}', 'p-' || (1600000000000 + g), 'x' from generate_series(1, 300) g;
      alter table posts enable trigger guard_post;`);
    await as(A, "delete from posts where client_id = 'p-1600000000001'");
    await expect(add(A, 1)).rejects.toMatchObject({ code: "PT429" });
    // إعادة إرسال منشور وصل سابقاً ليست منشوراً جديداً
    await expect(as(A, "insert into posts (client_id, body) values ('p-1600000000002', 'x')")).rejects.toMatchObject({ code: "23505" });
    await add(B, 1);
  });

  it("الصور: مجلد خاص، والرفع لمنشور ينتظر صورته فقط، ولا يصل إليها غير صاحبها", async () => {
    expect((await db.query("select public, allowed_mime_types from storage.buckets where id = 'post-images'")).rows).toEqual([{ public: false, allowed_mime_types: ["image/jpeg"] }]);
    await add(A, 1, { body: "صورة", has_image: true });
    await add(A, 2);
    await putImage(A, `${A}/${pid(1)}.jpg`);
    for (const [by, path] of [[A, `${A}/${pid(2)}.jpg`], [A, `${A}/x.jpg`], [A, `${B}/${pid(1)}.jpg`], [B, `${A}/${pid(1)}.jpg`], [B, `${B}/${pid(1)}.jpg`], [null, `${A}/${pid(1)}.jpg`]]) {
      await expect(putImage(by, path)).rejects.toMatchObject({ code: "42501" });
    }
    const count = async (by) => (await rows(by, "select 1 from storage.objects")).length;
    expect([await count(A), await count(B), await count(null)]).toEqual([1, 0, 0]);
    expect(await changed(B, "delete from storage.objects")).toBe(0);
    expect(await changed(A, "delete from storage.objects")).toBe(1);
  });

  it("دوال الحماية لا تُستدعى من المتصفح", async () => {
    for (const name of ["guard_post", "remember_deleted_post"]) await expect(as(A, `select private.${name}()`)).rejects.toMatchObject({ code: "42501" });
  });
});

const post = (n, extra = {}) => ({ id: pid(n), author: "طارق", type: "منشور", text: `نص ${n}`, media: "", time: "", likes: 0, liked: false, saved: false, comments: [], ...extra });

describe("المزامنة", () => {
  /** خادم في الذاكرة بقواعد الهجرة نفسها. online = false: كل طلب يفشل. */
  function fakeServer() {
    const server = { rows: new Map(), images: new Map(), deleted: new Set(), online: true, missing: false, calls: 0 };
    const check = () => {
      server.calls++;
      if (server.missing) throw Object.assign(new Error("x"), { code: "unavailable" });
      if (!server.online) throw Object.assign(new Error("x"), { code: "failed" });
    };
    server.remote = {
      async list() { check(); return { rows: [...server.rows.values()], deleted: [...server.deleted] }; },
      async add(row) {
        check();
        if (server.deleted.has(row.client_id)) throw Object.assign(new Error("x"), { code: "deleted" });
        if (row.body.length > 600) throw Object.assign(new Error("x"), { code: "invalid" });
        if (!server.rows.has(row.client_id)) server.rows.set(row.client_id, row);
      },
      async addImage(id, blob) { check(); server.images.set(id, blob); },
      async remove(id) { check(); server.images.delete(id); if (server.rows.delete(id)) server.deleted.add(id); }
    };
    return server;
  }
  function device(server, posts = [], userId = A) {
    const kept = new Map();
    let list = posts;
    const storage = { getItem: k => kept.get(k) ?? null, setItem: (k, v) => void kept.set(k, v) };
    const store = { load: () => structuredClone(list), save: (next) => { list = structuredClone(next); } };
    const sync = createPostSync({ store, storage, getName: () => "طارق", onChange() {} });
    return {
      sync, store, ids: () => list.map(({ id }) => id), login: () => sync.setAccount({ userId, remote: server.remote }),
      publish(item) { store.save([{ ...item, owner: userId }, ...list]); return sync.sync(); },
      async remove(id) { const gone = list.find(p => p.id === id); store.save(list.filter(p => p.id !== id)); sync.remove(gone); await vi.waitFor(() => expect(JSON.parse(kept.get([...kept.keys()][0]))).toEqual([])); }
    };
  }

  it("ما يُنشر على جهاز يظهر على الآخر، والصورة تُرفع، والمشاركة تبقى مرتبطة بأصلها", async () => {
    const server = fakeServer();
    const [laptop, phone] = [device(server), device(server)];
    await laptop.login();
    await laptop.publish(post(1, { media: IMAGE }));
    await laptop.publish(post(2, { text: "", repost: { kind: "clip", id: CLIP } }));
    await phone.login();
    expect(phone.ids()).toEqual([pid(2), pid(1)]);
    const [repost, image] = phone.store.load();
    expect(repost).toMatchObject({ repost: { kind: "clip", id: CLIP }, author: "طارق", owner: A, synced: true, likes: 0 });
    expect([image.image, image.media, server.images.get(pid(1)).type]).toEqual([true, "", "image/jpeg"]);
  });

  it("دون اتصال: النشر والحذف فوريان على الجهاز، ويصلان عند عودته", async () => {
    const server = fakeServer();
    const laptop = device(server);
    await laptop.login();
    await laptop.publish(post(1));
    server.online = false;
    await laptop.publish(post(2));
    expect([laptop.sync.status, laptop.ids()]).toEqual(["error", [pid(2), pid(1)]]);
    laptop.store.save(laptop.store.load().filter(p => p.id !== pid(1)));
    laptop.sync.remove(post(1, { owner: A }));
    await vi.waitFor(() => expect(server.calls).toBeGreaterThan(4));
    server.online = true;
    await laptop.sync.sync();
    await vi.waitFor(() => expect([[...server.rows.keys()], [...server.deleted]]).toEqual([[pid(2)], [pid(1)]]));
    expect(laptop.ids()).toEqual([pid(2)]);
  });

  it("الحذف يصل إلى الجهاز الآخر، ولا يعيده جهاز لم يكن متصلاً", async () => {
    const server = fakeServer();
    const [laptop, phone] = [device(server), device(server)];
    await laptop.login();
    await laptop.publish(post(1));
    await phone.login();
    await laptop.remove(pid(1));
    await phone.sync.sync();
    expect([phone.ids(), server.rows.size]).toEqual([[], 0]);
    const old = device(server, [post(1, { owner: A, synced: false })]);
    await old.login();
    expect([old.ids(), server.rows.size]).toEqual([[], 0]);
  });

  it("خادم فارغ لا يمحو ما على الجهاز: الغائب يُرفع من جديد", async () => {
    const server = fakeServer();
    const laptop = device(server, [post(1, { owner: A, synced: true, liked: true })]);
    await laptop.login();
    expect(laptop.store.load()[0]).toMatchObject({ id: pid(1), synced: false, liked: true });
    await laptop.sync.sync();
    expect([...server.rows.keys()]).toEqual([pid(1)]);
  });

  it("المنشورات القديمة لا تُرفع دون موافقة، ومنشورات حساب آخر لا تُرفع أبداً", async () => {
    const server = fakeServer();
    const laptop = device(server, [post(3), post(2, { owner: B }), { ...post(0), id: "seed-1" }]);
    await laptop.login();
    expect(server.rows.size).toBe(0);
    await laptop.sync.adopt([pid(3), pid(2)]);
    expect([...server.rows.keys()]).toEqual([pid(3)]);
    expect(laptop.store.load()[1].owner).toBe(B);
  });

  it("دون الهجرة: كل شيء يبقى على الجهاز دون طلبات متكررة. ومنشور مرفوض لا يوقف غيره", async () => {
    const off = fakeServer();
    off.missing = true;
    const phone = device(off);
    await phone.login();
    await phone.publish(post(1));
    expect([phone.sync.status, phone.ids(), off.calls]).toEqual(["unavailable", [pid(1)], 1]);
    const server = fakeServer();
    const laptop = device(server, [post(2, { owner: A }), post(1, { owner: A, text: "x".repeat(700) })]);
    await laptop.login();
    expect([[...server.rows.keys()], laptop.ids(), laptop.sync.status]).toEqual([[pid(2)], [pid(2), pid(1)], "synced"]);
  });

  it("خروج أثناء المزامنة: لا يُكتب شيء من الحساب السابق", async () => {
    const server = fakeServer();
    await server.remote.add(toRow(post(1)));
    const phone = device(server);
    const login = phone.login();
    phone.sync.setAccount(null);
    await login;
    expect([phone.ids(), phone.sync.status]).toEqual([[], "off"]);
  });

  it("الذهاب والعودة يحفظ المحتوى، ومنشور قيد الحذف لا يعود من الخادم", () => {
    const original = post(1, { type: "نقاش", media: "https://a.test/x.png" });
    expect(fromRow(toRow(original), { userId: A, author: "طارق" })).toMatchObject({ id: original.id, type: "نقاش", text: original.text, media: original.media });
    expect(toRow(post(1, { media: "javascript:x", type: "غيره" }))).toMatchObject({ media_url: null, kind: "منشور" });
    expect(mergePosts([], { rows: [toRow(post(1))], deleted: [], pending: [pid(1)], userId: A, author: "" })).toEqual([]);
  });
});

it("طلبات الخادم: التكرار نجاح، وغياب الجدول معروف، وصور الحساب تُحذف كلها أو يفشل الحذف", async () => {
  const client = (result) => ({ from: () => ({ insert: () => ({ abortSignal: async () => result }) }) });
  await expect(createRemotePosts(client({ error: { code: "23505" } }), A).add({})).resolves.toBeNull();
  for (const [error, code] of [[{ code: "PGRST205" }, "unavailable"], [{ code: "PT410", message: "post_deleted" }, "deleted"], [{ code: "23514" }, "invalid"], [{ code: "", message: "x" }, "failed"]]) {
    await expect(createRemotePosts(client({ error }), A).add({})).rejects.toMatchObject({ code });
  }
  let names = ["a.jpg", "b.jpg"];
  const files = { list: async () => ({ data: names.map(name => ({ name })) }), remove: vi.fn(async (paths) => { names = []; return { data: paths }; }) };
  await removePostImages({ storage: { from: () => files } }, A);
  expect(files.remove).toHaveBeenCalledWith([`${A}/a.jpg`, `${A}/b.jpg`]);
  await removePostImages({ storage: { from: () => ({ list: async () => ({ error: { message: "Bucket not found" } }) }) } }, A);
  await expect(removePostImages({ storage: { from: () => ({ list: async () => ({ error: { message: "network" } }) }) } }, A)).rejects.toMatchObject({ code: "failed" });
});
