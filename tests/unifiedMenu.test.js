import { readdirSync, readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createCommunityFeed } from "../src/communityFeed.js";
import { createPublicPosts } from "../src/lib/publicPosts.js";
import { createSavedClips, SAVED_POSTS_KEY } from "../src/lib/savedClips.js";
import { MENU_BUTTON, postGroups } from "../src/postMenu.js";

const read = (path) => readFileSync(path, "utf8");
const labels = (over) => postGroups({ saved: false, mutedUntil: null, muteNote: "", canReport: true, canBlock: false, canDelete: false, ...over }).flat().map(({ label }) => label);
const memory = () => {
  const store = new Map();
  return { getItem: k => store.get(k) ?? null, setItem: (k, v) => void store.set(k, v) };
};

it("الخيارات نفسها وبالترتيب نفسه، والحذف لصاحب المنشور وحده", () => {
  const shared = ["حفظ المنشور", "كتم الإشعارات", "إخفاء المنشور"];
  expect(labels({ canDelete: true })).toEqual([...shared, "إبلاغ عن المنشور", "حذف المنشور"]);
  expect(labels({ canBlock: true })).toEqual([...shared, "إبلاغ عن المنشور", "حظر صاحب المنشور"]);
  expect(labels({ saved: true })[0]).toBe("إزالة من المحفوظات");
  const mute = (mutedUntil) => postGroups({ mutedUntil })[0][1];
  expect([mute(null).submenu.items.length, mute("always").submenu.items.at(-1).option, mute("always").hint]).toEqual([3, "off", "مكتوم دائماً"]);
});

it("زر واحد وقائمة واحدة: لا نسخة ثانية في أي ملف، وMixCut نفسه لم يُلمس", () => {
  const files = readdirSync("src").filter(name => name.endsWith(".js")).map(name => read(`src/${name}`));
  expect(files.filter(code => code.includes('class="post-more"'))).toHaveLength(1);
  expect(files.filter(code => code.includes('label: "إخفاء المنشور"'))).toHaveLength(1);
  for (const file of ["src/app.js", "src/clips.js"]) expect(read(file)).toContain('<div class="post-corner">${MENU_BUTTON}${copyLinkHtml(');
  expect(MENU_BUTTON).toContain('data-act="menu"');
  expect(read("src/clips.js")).toContain("el.dataset.id = clip.id");
});

it("منشورات الآخرين المحفوظة: المعرّف وحده على الجهاز، والمحتوى من الخادم مرة، وما غاب منه لا يظهر", async () => {
  const id = (n) => `00000000-0000-4000-8000-00000000000${n}`;
  const post = (n) => ({ id: `s-${id(n)}`, text: "سر", server: { id: id(n), authorId: id(9) } });
  const storage = memory();
  const saves = createSavedClips(storage, SAVED_POSTS_KEY);
  saves.toggle(id(1));
  saves.toggle(id(2));
  const source = { many: vi.fn(async () => [post(1)]), page: async () => ({ posts: [], next: null }) };
  const onChange = vi.fn();
  const feed = createCommunityFeed({ onChange, saves });
  expect(feed.saved()).toEqual([]);
  feed.setSource(source);
  feed.saved();
  feed.saved();
  await new Promise(resolve => setTimeout(resolve));
  expect(source.many.mock.calls).toEqual([[[id(2), id(1)]]]);
  expect(feed.saved().map(each => each.id)).toEqual([post(1).id]);
  expect(feed.find(post(1).id)).toBeTruthy();
  expect([feed.toggleSaved(post(3)), feed.isSaved(post(3)), feed.saved()[0].id]).toEqual([true, true, post(3).id]);
  expect(storage.getItem(SAVED_POSTS_KEY)).not.toContain("سر");
  // حظر صاحبها
  feed.drop(({ authorId }) => authorId === id(9));
  expect(feed.saved()).toEqual([]);
});

it("قراءة المحفوظ تشترط العام غير المُزال", async () => {
  const calls = [];
  const query = new Proxy({}, { get: (_t, name) => (...args) => { calls.push([name, ...args]); return name === "abortSignal" ? Promise.resolve({ data: [] }) : query; } });
  await createPublicPosts({ from: () => query, rpc: () => query }, "me").many(["a"]);
  expect(calls).toEqual(expect.arrayContaining([["in", "id", ["a"]], ["eq", "visibility", "public"], ["is", "removed_at", null]]));
});

describe("حذف المقطع على الخادم", () => {
  const user = (n) => `00000000-0000-4000-8000-00000000000${n}`;
  const clip = (n) => `00000000-0000-4000-9000-00000000000${n}`;
  const [A, B] = [1, 2].map(user);
  const FILE = "20270127_delete_own_clip.sql";
  let db;
  const as = (id, sql, params) => db.transaction(async (tx) => {
    await tx.query("select set_config('request.jwt.claims', $1, true)", [id ? JSON.stringify({ sub: id }) : ""]);
    await tx.exec(`set local role ${id ? "authenticated" : "anon"}`);
    return (await tx.query(sql, params)).rows;
  });
  const remove = (by, id) => as(by, "select delete_my_mixcut($1)", [id]);

  beforeAll(async () => {
    db = new PGlite();
    await db.exec(`create role anon; create role authenticated; create role service_role; create schema auth; create table auth.users (id uuid primary key, email text);
      create function auth.uid() returns uuid language sql stable as $$ select (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')::uuid $$;
      create schema storage; create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
      create table storage.objects (id uuid, bucket_id text, name text, created_at timestamptz not null default now()); alter table storage.objects enable row level security;
      create function storage.foldername(name text) returns text[] language sql as $$ select string_to_array(name, '/') $$;
      grant usage on schema auth, public to anon, authenticated;
      alter default privileges in schema public grant all on tables to anon, authenticated;
      alter default privileges in schema public grant execute on functions to anon, authenticated;`);
    for (const name of readdirSync("supabase/migrations").filter(each => each.endsWith(".sql") && each < FILE).sort()) await db.exec(read(`supabase/migrations/${name}`));
    for (let i = 0; i < 2; i++) await db.exec(read(`supabase/migrations/${FILE}`));
    for (const id of [A, B]) await db.query("insert into auth.users values ($1, 'x')", [id]);
    for (const [n, owner, status] of [[1, A, "ready"], [2, B, "ready"], [3, A, "removed"]]) {
      await db.query("insert into mixcuts (id, user_id, status, caption, provider, video_ref, idempotency_key) values ($1, $2, $3, 'م', 'cloudflare', md5($4), gen_random_uuid())", [clip(n), owner, status, clip(n)]);
    }
    await as(B, "select mixcut_set_like($1, true)", [clip(1)]);
    await as(B, "select report_mixcut($1, 'spam')", [clip(1)]);
  }, 60000);
  afterAll(() => db?.close());

  it("صاحبه وحده، ومع ما تعلّق به، وملفه إلى طابور الحذف، والبلاغ يبقى", async () => {
    for (const id of [clip(2), clip(3), clip(9)]) await expect(remove(A, id)).rejects.toMatchObject({ code: "PT404", message: "mixcut_not_found" });
    await expect(remove(null, clip(1))).rejects.toMatchObject({ code: "42501" });
    await expect(as(A, "delete from mixcuts")).rejects.toMatchObject({ code: "42501" });
    await remove(A, clip(1));
    const count = async (sql) => (await db.query(sql)).rows[0].n;
    expect(await count("select count(*)::int n from mixcuts")).toBe(2);
    expect(await count("select count(*)::int n from mixcut_likes")).toBe(0);
    expect(await count(`select count(*)::int n from private.media_deletion_queue where video_ref = md5('${clip(1)}')`)).toBe(1);
    expect(await count("select count(*)::int n from reports")).toBe(1);
  });
});
