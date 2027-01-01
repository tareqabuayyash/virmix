import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { clipTileHtml, createAuthorApi } from "../src/authorProfile.js";
import { authorView } from "../src/lib/clipAuthors.js";

const read = (path) => readFileSync(path, "utf8");
const user = (n) => `00000000-0000-4000-8000-00000000000${n}`;
const clipId = (n) => `00000000-0000-4000-9000-${String(n).padStart(12, "0")}`;
const [A, B, C] = [1, 2, 3].map(user);
const FILE = "20270114_public_author_profile";

describe("قاعدة البيانات", () => {
  let db;
  let posts;
  const apply = (name) => db.exec(read(`supabase/migrations/${name}.sql`));
  const as = (id, sql, params) => db.transaction(async (tx) => {
    await tx.query("select set_config('request.jwt.claims', $1, true)", [id ? JSON.stringify({ sub: id }) : ""]);
    await tx.exec(`set local role ${id ? "authenticated" : "anon"}`);
    return (await tx.query(sql, params)).rows;
  });
  const names = async (by, ids = [clipId(1)]) => (await as(by, "select * from mixcut_authors($1::uuid[])", [ids])).map(({ display_name: name }) => name);
  const profile = (by, { clip = null, post = null } = {}) => as(by, "select * from author_profile($1, $2)", [clip, post]);
  const clips = async (by, { clip = null, post = null } = {}) => (await as(by, "select * from author_clips($1, $2)", [clip, post])).map(({ caption }) => caption);
  const everything = async (by, source) => [await profile(by, source), await clips(by, source)];
  const policies = async () => (await db.query("select schemaname, tablename, policyname, qual, with_check from pg_policies order by 1, 2, 3")).rows;
  const addClip = (n, owner, status = "ready") => db.query(
    "insert into mixcuts (id, user_id, status, caption, provider, video_ref, idempotency_key, created_at) values ($1, $2, $3, $4, 'cloudflare', md5($4), gen_random_uuid(), now() - $5 * interval '1 minute')",
    [clipId(n), owner, status, `م${n}`, n]);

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
    for (const name of ["20261224_inbox_foundation", "20261225_profiles_and_direct_conversations", "20261226_mixcut_schema", "20261227_safety_and_account_deletion", "20261228_mixcut_safety",
      "20261229_profiles_onboarding", "20270101_mixcut_moderation", "20270102_mixcut_cloudflare", "20270103_social_graph", "20270107_posts", "20270108_post_visibility", "20270109_post_safety",
      "20270110_authenticated_public_posts", "20270113_mixcut_authors"]) await apply(name);
    const before = await policies();
    for (let i = 0; i < 2; i++) await apply(FILE);
    expect(await policies()).toEqual(before);
  }, 60000);
  afterAll(() => db?.close());
  beforeEach(async () => {
    await db.exec("delete from auth.users; delete from reports");
    await db.query("insert into auth.users select id, 'private@example.com' from unnest($1::uuid[]) id", [[A, B, C]]);
    await db.query("insert into profiles (id, display_name, bio) values ($1, 'ليلى', 'مصورة') on conflict (id) do update set display_name = 'ليلى', bio = 'مصورة'", [A]);
    await addClip(1, A);
    await addClip(2, A, "processing");
    await addClip(3, A, "removed");
    await addClip(4, C);
    for (const [n, body] of [[1, "عام"], [2, "خاص"]]) await as(A, "insert into posts (client_id, body) values ($1, $2)", [`p-170000000000${n}`, body]);
    await as(A, "update posts set visibility = 'public' where client_id = 'p-1700000000001'");
    posts = (await db.query("select id from posts order by client_id")).rows.map(({ id }) => id);
  });

  it("الزائر والمسجّل: الاسم والصورة والنبذة والمقاطع الجاهزة وحدها، دون معرّف أو بريد", async () => {
    for (const by of [null, B]) {
      expect(await names(by, [clipId(1), clipId(2), clipId(3)])).toEqual(["ليلى"]);
      expect(await everything(by, { clip: clipId(1) })).toEqual([[{ display_name: "ليلى", avatar_url: null, bio: "مصورة" }], ["م1"]]);
    }
    const [row] = await as(null, "select * from author_clips($1)", [clipId(1)]);
    expect(Object.keys(row).filter(key => /user|owner|author|email/.test(key))).toEqual([]);
    expect(JSON.stringify(row)).not.toContain(A);
  });

  it("مقطع غير جاهز أو مُزال أو غير موجود لا يفتح ملفاً", async () => {
    for (const clip of [clipId(2), clipId(3), clipId(9), null]) expect(await everything(null, { clip })).toEqual([[], []]);
  });

  it("الحظر في أي اتجاه يحجب الاسم والملف والمقاطع، ولا يمس غيرهما", async () => {
    await as(A, "select block_user($1)", [B]);
    await as(C, "select block_user($1)", [A]);
    for (const by of [B, C]) {
      expect(await names(by)).toEqual([]);
      for (const source of [{ clip: clipId(1) }, { post: posts[0] }]) expect(await everything(by, source)).toEqual([[], []]);
    }
    expect([await names(A), await names(null)]).toEqual([["ليلى"], ["ليلى"]]);
  });

  it("من منشور: العام للمسجّل وحده. الخاص والمُزال والمُبلَّغ عنه لا يفتح شيئاً", async () => {
    const [open, secret] = posts;
    expect(await everything(B, { post: open })).toEqual([[{ display_name: "ليلى", avatar_url: null, bio: "مصورة" }], ["م1"]]);
    expect(await everything(null, { post: open })).toEqual([[], []]);
    expect(await everything(B, { post: secret })).toEqual([[], []]);
    await as(B, "select report_post($1, 'spam')", [open]);
    expect(await profile(B, { post: open })).toEqual([]);
    await db.exec("update posts set removed_at = now()");
    expect(await profile(C, { post: open })).toEqual([]);
  });

  it("المساعد الداخلي ممنوع، فلا يُستخرج منه معرّف الحساب، والجداول كما كانت", async () => {
    for (const by of [null, B]) {
      await expect(as(by, "select private.public_author($1, null)", [clipId(1)])).rejects.toMatchObject({ code: "42501" });
      await expect(as(by, "select user_id from mixcuts")).rejects.toMatchObject({ code: "42501" });
    }
    await expect(as(null, "select * from posts")).rejects.toMatchObject({ code: "42501" });
    await expect(names(null, Array(51).fill(clipId(1)))).rejects.toMatchObject({ code: "PT400" });
  });

  it("الصفحات 12 دون تكرار", async () => {
    for (let n = 10; n < 40; n++) await addClip(n, A);
    const all = [];
    for (let last = null; ;) {
      const page = await as(null, "select * from author_clips($1, null, $2, $3)", [clipId(1), last?.created_at ?? null, last?.id ?? null]);
      all.push(...page.map(({ id }) => id));
      last = page.at(-1);
      if (page.length < 12) break;
    }
    expect([all.length, new Set(all).size]).toEqual([31, 31]);
  });
});

describe("الواجهة", () => {
  const clip = (extra) => ({ id: "c", provider: "cloudflare", video_ref: "0".repeat(32), caption: "وصف", views_count: 5, created_at: "t", ...extra });
  const client = (answer) => {
    const calls = [];
    return { calls, rpc: (name, params) => { calls.push([name, params]); return { abortSignal: async () => answer }; } };
  };

  it("الطلبات بمعاملات الدوال، والصفحة التالية بعد آخر مقطع", async () => {
    const sql = read(`supabase/migrations/${FILE}.sql`);
    const fake = client({ data: Array(12).fill(clip()) });
    const api = createAuthorApi(() => fake, "cdn.test");
    await api.profile({ clip: "c" });
    expect((await api.clips({ post: "p" })).next).toEqual({ created_at: "t", id: "c" });
    for (const [name, params] of fake.calls) {
      const signature = new RegExp(`create or replace function public\\.${name}\\(([^)]*)\\)`).exec(sql)[1];
      expect(Object.keys(params)).toEqual([...signature.matchAll(/p_\w+/g)].map(([each]) => each));
    }
    expect(fake.calls[1][1]).toMatchObject({ p_mixcut_id: null, p_post_id: "p" });
    expect((await createAuthorApi(() => client({ data: [clip({ provider: "bunny" })] }), "cdn.test").clips({ clip: "c" }))).toEqual({ clips: [], next: null });
  });

  it("قبل الهجرة والمحجوب والفشل: لكل حالة ردها", async () => {
    const api = (answer) => createAuthorApi(() => client(answer), "cdn.test");
    await expect(api({ error: { code: "PGRST202" } }).profile({ clip: "c" })).rejects.toMatchObject({ code: "unavailable" });
    await expect(api({ error: { code: "x" } }).profile({ clip: "c" })).rejects.toMatchObject({ code: "failed" });
    await expect(createAuthorApi(() => null).profile({ clip: "c" })).rejects.toMatchObject({ code: "failed" });
    expect(await api({ data: [] }).profile({ clip: "c" })).toBeNull();
  });

  it("مكان الناشر: فارغ قبل الرد، والاسم العام عند الحجب أو التعذّر وحدهما", () => {
    expect([authorView(undefined).name, authorView(null).name, authorView({ name: "ليلى", avatarUrl: null })]).toEqual(["", "مقطع من مجتمع VirMix", { name: "ليلى", avatarUrl: null, letter: "ل" }]);
  });

  it("الملف العام قراءة فقط: لا تعديل أو نشر أو رؤية، والوصف مهرَّب", () => {
    expect(read("src/authorProfile.js")).not.toMatch(/تعديل الملف|composer|أنا فقط|post-visibility|openEditBtn|data-photo-pick/);
    expect(clipTileHtml(clip({ caption: '"><img src=x>' }), "cdn.test")).not.toContain("<img src=x>");
    const css = read("src/authorProfile.css");
    expect(css).toMatch(/\.author-back\{[^}]*width:44px;height:44px/);
    expect(css).toMatch(/\.author-grid\{[^}]*repeat\(3,minmax\(0,1fr\)\)/);
    for (const page of ["index.html", "mixcut.html"]) expect(read(page)).toContain("./src/authorProfile.css");
  });
});
