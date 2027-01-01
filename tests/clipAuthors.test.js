import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createClipAuthors } from "../src/lib/clipAuthors.js";
import { visibilityHtml } from "../src/visibilityMenu.js";

const read = (path) => readFileSync(path, "utf8");
const user = (n) => `00000000-0000-4000-8000-00000000000${n}`;
const [A, B, C] = [1, 2, 3].map(user);
const [READY, REMOVED, PROCESSING] = [4, 5, 6].map(user);

describe("قاعدة البيانات", () => {
  let db;
  const as = (id, sql, params) => db.transaction(async (tx) => {
    await tx.query("select set_config('request.jwt.claims', $1, true)", [id ? JSON.stringify({ sub: id }) : ""]);
    await tx.exec(`set local role ${id ? "authenticated" : "anon"}`);
    return (await tx.query(sql, params)).rows;
  });
  const authors = (by, ids = [READY, REMOVED, PROCESSING]) => as(by, "select * from mixcut_authors($1::uuid[])", [ids]);
  const policies = async () => (await db.query("select tablename, policyname, qual from pg_policies order by 1, 2")).rows;

  beforeAll(async () => {
    db = new PGlite();
    await db.exec(`create role anon; create role authenticated; create role service_role; create schema auth; create table auth.users (id uuid primary key, email text);
      create function auth.uid() returns uuid language sql stable as $$ select (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')::uuid $$;
      create schema storage; create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
      create table storage.objects (id uuid, bucket_id text, name text); alter table storage.objects enable row level security;
      create function storage.foldername(name text) returns text[] language sql as $$ select string_to_array(name, '/') $$;
      grant usage on schema auth, public to anon, authenticated;
      alter default privileges in schema public grant all on tables to anon, authenticated;
      alter default privileges in schema public grant execute on functions to anon, authenticated;`);
    for (const name of ["20261224_inbox_foundation", "20261225_profiles_and_direct_conversations", "20261226_mixcut_schema", "20261227_safety_and_account_deletion",
      "20261228_mixcut_safety", "20261229_profiles_onboarding", "20270101_mixcut_moderation", "20270102_mixcut_cloudflare", "20270103_social_graph"]) await db.exec(read(`supabase/migrations/${name}.sql`));
    const before = await policies();
    for (let i = 0; i < 2; i++) await db.exec(read("supabase/migrations/20270113_mixcut_authors.sql"));
    expect(await policies()).toEqual(before);
  }, 60000);
  afterAll(() => db?.close());
  beforeEach(async () => {
    await db.exec("delete from auth.users");
    await db.query("insert into auth.users select id, 'private@example.com' from unnest($1::uuid[]) id", [[A, B, C]]);
    await db.query("insert into profiles (id, display_name) values ($1, 'ليلى') on conflict (id) do update set display_name = 'ليلى'", [A]);
    for (const [id, status] of [[READY, "ready"], [REMOVED, "removed"], [PROCESSING, "processing"]]) {
      await db.query("insert into mixcuts (id, user_id, status, provider, video_ref, idempotency_key) values ($1::uuid, $2, $3, 'cloudflare', md5($1::uuid::text), gen_random_uuid())", [id, A, status]);
    }
  });

  it("المسجّل يرى اسم ناشر المقطع المنشور وحده، دون معرّف أو بريد", async () => {
    expect(await authors(B)).toEqual([{ mixcut_id: READY, display_name: "ليلى", avatar_url: null }]);
  });
  it("الزائر مرفوض، وحد المعرّفات 50", async () => {
    await expect(authors(null)).rejects.toMatchObject({ code: "42501" });
    await expect(authors(B, Array(51).fill(READY))).rejects.toMatchObject({ code: "PT400" });
  });
  it("الحظر في أي اتجاه يخفي الاسم، ولا يمس غيرهما", async () => {
    await as(A, "select block_user($1)", [B]);
    await as(C, "select block_user($1)", [A]);
    expect([await authors(B), await authors(C), (await authors(A)).length]).toEqual([[], [], 1]);
  });
});

describe("الواجهة", () => {
  const tick = () => new Promise(resolve => setTimeout(resolve, 5));
  function setup(answer) {
    const asked = [];
    const onChange = vi.fn();
    const authors = createClipAuthors({ onChange });
    const client = { rpc: (name, { p_ids: ids }) => { asked.push([name, ids]); return { abortSignal: async () => answer(ids) }; } };
    return { asked, onChange, authors, client };
  }

  it("طلب واحد لكل المقاطع، دون تكرار، وصورة من موقع خارجي تُهمل", async () => {
    const { asked, onChange, authors, client } = setup(() => ({ data: [{ mixcut_id: "a", display_name: " ليلى ", avatar_url: "https://track.test/x.png" }] }));
    expect(authors.of("a")).toBeNull();
    await tick();
    expect(asked).toEqual([]);
    authors.setClient(client);
    expect(["a", "b", "a"].map(authors.of)).toEqual([undefined, undefined, undefined]);
    await tick();
    expect([asked, onChange.mock.calls.length]).toEqual([[["mixcut_authors", ["a", "b"]]], 1]);
    expect([authors.of("a"), authors.of("b")]).toEqual([{ name: "ليلى", avatarUrl: null }, null]);
    authors.setClient(null);
    expect(authors.of("a")).toBeNull();
  });

  it("بعد التحديث يُنسى اسم لم يعد الخادم يكشفه", async () => {
    let rows = [{ mixcut_id: "a", display_name: "ليلى" }];
    const { authors, client } = setup(() => ({ data: rows }));
    authors.setClient(client);
    authors.of("a");
    await tick();
    rows = [];
    authors.refresh();
    expect(authors.of("a")).toMatchObject({ name: "ليلى" });
    await tick();
    expect(authors.of("a")).toBeNull();
  });

  it("قبل الهجرة: سؤال واحد ثم يبقى الاسم العام", async () => {
    const { asked, onChange, authors, client } = setup(() => ({ error: { code: "PGRST202" } }));
    authors.setClient(client);
    authors.of("a");
    await tick();
    authors.refresh();
    authors.of("a");
    await tick();
    // رسم واحد: الاسم العام يحل محل مكان الانتظار
    expect([asked.length, onChange.mock.calls.length, authors.of("a")]).toEqual([1, 1, null]);
  });
});

it("شارة المقطع عامة، ومنشور الترحيب بلا شارة", () => {
  expect(visibilityHtml("public", { label: "مقطع عام" })).toMatch(/<span class="post-visibility" role="img" title="مقطع عام"/);
  expect(visibilityHtml("private", { editable: true, busy: true })).toMatch(/أنا فقط\. تغيير"[^>]*aria-busy="true"/);
  expect(read("src/app.js")).toContain('${isWelcome(p) ? "" : visibilityHtml(');
});

it("ملف الزائر: الدخول وإنشاء الحساب مكان التعديل والنشر", () => {
  const html = read("index.html");
  expect(html).toMatch(/id="profileLoginBtn" data-auth-open="signIn" type="button" hidden>تسجيل الدخول</);
  expect(html).toMatch(/id="profileSignUpBtn" data-auth-open="signUp" type="button" hidden>إنشاء حساب</);
  const app = read("src/app.js");
  const guest = app.slice(app.indexOf("function renderGuest"), app.indexOf("function renderProfilePage"));
  expect(guest).toMatch(/\["openEditBtn", "profileComposer"\][^\n]*hidden = guest/);
});
