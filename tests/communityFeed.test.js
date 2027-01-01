import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createCommunityFeed, extrasHtml, imageLink, linkHtml, stateHtml } from "../src/communityFeed.js";
import { createModeration } from "../src/lib/moderation.js";
import { serverRef } from "../src/lib/postSafety.js";
import { visibilityOf } from "../src/lib/posts.js";
import { createPublicPosts, PAGE_SIZE, toPublicPost } from "../src/lib/publicPosts.js";

const user = (n) => `00000000-0000-4000-8000-00000000000${n}`;
const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const [A, B, C] = [1, 2, 3].map(user);
const row = (n, extra = {}) => ({
  id: uuid(100 + n), author_id: B, kind: "منشور", body: `نص ${n}`, media_url: null, has_image: false, repost_clip: null, repost_post: null,
  visibility: "public", removed_at: null, created_at: "2027-01-01T10:00:00Z", ...extra
});

/** عميل Supabase مصغّر: كل طلب يعيد الرد التالي، والاستدعاءات مسجّلة. */
function fakeClient(...answers) {
  const calls = [];
  const reply = () => ({ data: [], error: null, ...answers.shift() });
  const from = (table) => {
    const query = new Proxy({}, { get: (_, name) => (...args) => {
      if (name === "abortSignal") return Promise.resolve(reply());
      calls.push([table, name, ...args]);
      return query;
    } });
    return query;
  };
  return { calls, from, rpc: (name, params) => { calls.push(["rpc", name, params]); return { abortSignal: async () => reply() }; } };
}

describe("القراءة", () => {
  it("تطلب العام من غيرك وحده، وتشترط وجود الحماية، وتسمّي أصحابه", async () => {
    const client = fakeClient({ data: [row(1)] }, { data: [{ id: B, display_name: " ليلى ", avatar_url: "https://evil.test/x.jpg" }] });
    const { posts, next } = await createPublicPosts(client, A).page();
    const filters = client.calls.filter(([, name]) => ["eq", "is", "neq"].includes(name)).map(([, ...rest]) => rest);
    expect(filters).toEqual([["eq", "visibility", "public"], ["is", "removed_at", null], ["neq", "author_id", A]]);
    expect(posts[0]).toMatchObject({ id: `s-${uuid(101)}`, author: "ليلى", avatarUrl: null, server: { id: uuid(101), authorId: B } });
    expect([next, visibilityOf(posts[0]), serverRef(posts[0]) !== null]).toEqual([null, "public", true]);
  });

  it("صف خاص أو لك لا يُعرض ولو أعاده الخادم خطأً، وغياب الأسماء لا يمنع القراءة", async () => {
    const client = fakeClient({ data: [row(1, { visibility: "private" }), row(2, { author_id: A }), row(3)] }, { error: { code: "x", message: "x" } });
    expect((await createPublicPosts(client, A).page()).posts.map(({ text, author }) => [text, author])).toEqual([["نص 3", "مستخدم"]]);
  });

  it("قبل أي من الهجرتين: غير متاح، لا خطأ عام. والانقطاع خطأ يُعاد", async () => {
    for (const [code, expected] of [["42703", "unavailable"], ["PGRST205", "unavailable"], ["42501", "unavailable"], ["", "failed"]]) {
      await expect(createPublicPosts(fakeClient({ error: { code, message: "x" } }), A).page()).rejects.toMatchObject({ code: expected });
    }
  });

  it("الصفحة التالية تبدأ بعد آخر صف", async () => {
    const client = fakeClient({ data: Array.from({ length: PAGE_SIZE }, (_, i) => row(i)) });
    const { next } = await createPublicPosts(client, A).page();
    expect(next).toEqual({ created_at: "2027-01-01T10:00:00Z", id: uuid(100 + PAGE_SIZE - 1) });
    await createPublicPosts(client, A).page(next);
    expect(client.calls.find(([, name]) => name === "or")[2]).toBe(`created_at.lt."${next.created_at}",and(created_at.eq."${next.created_at}",id.lt.${next.id})`);
  });
});

describe("القائمة", () => {
  const post = (n, extra) => toPublicPost(row(n, extra), { display_name: extra?.name ?? "ليلى" });

  it("الزائر: لا طلب إطلاقاً، ودعوة للدخول", async () => {
    const onChange = vi.fn();
    const feed = createCommunityFeed({ onChange });
    feed.setSource(null);
    await feed.refresh();
    expect([feed.status, feed.posts(), onChange.mock.calls.length]).toEqual(["signedOut", [], 0]);
    expect(stateHtml("signedOut")).toContain('data-auth-open="signIn"');
    feed.setSource(null, { waiting: true });
    expect(feed.status).toBe("loading");
  });

  it("خروج أثناء التحميل: لا تظهر منشورات الجلسة السابقة", async () => {
    let release;
    const feed = createCommunityFeed({ onChange() {} });
    feed.setSource({ page: () => new Promise(resolve => { release = resolve; }) });
    const loading = feed.refresh();
    feed.setSource(null);
    release({ posts: [post(1)], next: null });
    await loading;
    expect([feed.status, feed.posts()]).toEqual(["signedOut", []]);
  });

  it("المزيد دون تكرار، والانقطاع يبقي ما ظهر، وغياب الحماية يخفيه", async () => {
    const page = vi.fn().mockResolvedValueOnce({ posts: [post(1), post(2)], next: "n" }).mockResolvedValueOnce({ posts: [post(2), post(3)], next: null })
      .mockRejectedValueOnce(Object.assign(new Error(), { code: "failed" })).mockRejectedValueOnce(Object.assign(new Error(), { code: "unavailable" }));
    const feed = createCommunityFeed({ onChange() {} });
    feed.setSource({ page });
    await feed.refresh();
    await feed.more();
    expect([feed.posts().map(({ text }) => text), feed.hasMore]).toEqual([["نص 1", "نص 2", "نص 3"], false]);
    await feed.refresh();
    expect([feed.status, feed.posts().length]).toEqual(["error", 3]);
    await feed.refresh();
    expect([feed.status, feed.posts().length]).toEqual(["unavailable", 0]);
  });

  it("المحظور يختفي كله، والمُبلَّغ عنه وحده، والحظر المحلي بالاسم يُحترم", async () => {
    const feed = createCommunityFeed({ onChange() {} });
    feed.setSource({ page: async () => ({ posts: [post(1), post(2), post(3, { author_id: C, name: "ن" }), post(4, { author_id: C, name: "ن" })], next: null }) });
    await feed.refresh();
    feed.drop(ref => ref.authorId === B);
    expect(feed.posts().map(({ text }) => text)).toEqual(["نص 3", "نص 4"]);
    feed.drop(ref => ref.id === uuid(103));
    expect(feed.posts().map(({ text }) => text)).toEqual(["نص 4"]);
    const store = new Map();
    const moderation = createModeration({ getItem: k => store.get(k) ?? null, setItem: (k, v) => void store.set(k, v) });
    moderation.block("ن");
    expect(moderation.filter(feed.posts())).toEqual([]);
  });
});

it("محتوى الغرباء: لا صورة خارجية تُحمَّل، ولا رابط غير http، ولا HTML", () => {
  const html = extrasHtml({ link: "https://track.test/a.png?u=<b>", hasImage: true, clip: null, sharesPost: true });
  expect(html).not.toMatch(/<img|<iframe|<video|<b>/);
  expect(html).toContain('rel="noopener noreferrer nofollow ugc"');
  for (const link of ["javascript:alert(1)", "data:text/html,x", "x"]) expect(linkHtml(link)).toBe("");
});

it("قائمة منشور المجتمع: الإبلاغ والحظر على الخادم، والصفحة لا تتسع أفقياً", () => {
  const app = readFileSync("src/app.js", "utf8");
  // البلاغ والحظر من مسار الخادم لمنشور الخادم، ولا حذف دون نسخة لصاحبه
  expect(app).toContain("if (serverRef(post)) return reportServerPost(post);");
  expect(app).toContain("if (serverRef(post)) return blockServerAuthor(post);");
  expect(app).toContain('canDelete: own && kind !== "server"');
  expect(app).toContain("postPrefs.filter(moderation.filter(community.posts()))");
  expect(readFileSync("src/home.css", "utf8")).toMatch(/\.community-link\{[^}]*max-width:100%[^}]*overflow-wrap:anywhere/);
});

describe("الصورة الخارجية بطلب القارئ", () => {
  const link = "https://img.test/a.jpg?x=1";

  it("قبل الطلب: زر وتنبيه ورابط، ولا أي عنصر يحمّل الصورة", () => {
    const html = extrasHtml({ link });
    expect(html).not.toMatch(/<img|src=|background|<link|<source|srcset/);
    expect(html).toMatch(/data-community="image" type="button" aria-expanded="false">إظهار الصورة</);
    expect(html).toContain("يتصل جهازك");
    expect(html).toContain("فتح رابط خارجي");
  });

  it("بعد الطلب: الصورة دون إرسال عنوان الصفحة، والرابط باقٍ، وزر للإخفاء", () => {
    const html = extrasHtml({ link }, { imageState: "shown" });
    expect(html.match(/<img /g)).toHaveLength(1);
    expect(html).toMatch(/src="https:\/\/img\.test\/a\.jpg\?x=1"[^>]*referrerpolicy="no-referrer"/);
    expect(html).toMatch(/aria-expanded="true">إخفاء الصورة</);
    expect(html).toContain("فتح رابط خارجي");
  });

  it("ما ليس رابط صورة https صريحاً يبقى رابطاً، حتى لو طُلب إظهاره", () => {
    for (const each of ["http://a.test/x.jpg", "https://a.test/x.svg", "https://a.test/page", "https://u:p@a.test/x.jpg", "https://youtu.be/abc", "javascript:x.jpg", "data:image/png;base64,AA", "x", null]) {
      expect(imageLink(each)).toBeNull();
      expect(extrasHtml({ link: each }, { imageState: "shown" })).not.toContain("<img");
    }
    expect(extrasHtml({ link: 'https://a.test/"onload="x.png' }, { imageState: "shown" })).not.toContain('"onload="x');
  });

  it("صورة لم تُحمَّل: رسالة دون إعادة طلب مع كل رسم، وضغطة جديدة تعيد المحاولة", async () => {
    const [post] = [toPublicPost(row(1, { media_url: link }))];
    const feed = createCommunityFeed({ onChange() {} });
    feed.setSource({ page: async () => ({ posts: [post], next: null }) });
    await feed.refresh();
    feed.imageFailed(post.id);
    expect(feed.image(post.id)).toBeNull();
    feed.toggleImage(post.id);
    feed.imageFailed(post.id);
    const html = extrasHtml(post, { imageState: feed.image(post.id).state });
    expect(html).toContain("remote failed");
    expect(html).not.toContain("<img");
    feed.toggleImage(post.id);
    feed.toggleImage(post.id);
    expect(feed.image(post.id).state).toBe("shown");
  });

  it("الصورة المرفوعة: زر دون تنبيه خارجي، وتُجلب بعد الضغط فقط، وتُحرَّر عند الإخفاء والحظر", async () => {
    expect(extrasHtml({ hasImage: true })).toMatch(/إظهار الصورة</);
    expect(extrasHtml({ hasImage: true })).not.toMatch(/<img|يتصل جهازك/);
    vi.stubGlobal("URL", Object.assign(class extends URL {}, { createObjectURL: vi.fn(() => "blob:x"), revokeObjectURL: vi.fn() }));
    const post = toPublicPost(row(1, { has_image: true, client_id: "p-1700000000001" }));
    expect(post.imagePath).toBe(`${B}/p-1700000000001.jpg`);
    const image = vi.fn(async () => "blob");
    const feed = createCommunityFeed({ onChange() {} });
    feed.setSource({ page: async () => ({ posts: [post], next: null }), image });
    await feed.refresh();
    expect(image).not.toHaveBeenCalled();
    const loading = feed.toggleImage(post.id);
    expect(feed.image(post.id)).toEqual({ state: "loading" });
    await loading;
    expect(feed.image(post.id)).toEqual({ state: "shown", url: "blob:x" });
    expect(extrasHtml(post, { imageState: "shown", imageUrl: "blob:x" })).toMatch(/<img src="blob:x" alt="صورة المنشور"/);
    feed.toggleImage(post.id);
    expect([feed.image(post.id), URL.revokeObjectURL.mock.calls.length]).toEqual([null, 1]);
    // حُظر صاحبها أثناء التحميل
    const late = feed.toggleImage(post.id);
    feed.drop(() => true);
    await late;
    expect([feed.image(post.id), URL.createObjectURL.mock.calls.length]).toEqual([null, 1]);
    vi.unstubAllGlobals();
  });

  it("رفض الخادم للصورة المرفوعة رسالة، والطلب بمسارها نفسه", async () => {
    const download = vi.fn(async () => ({ error: { message: "Object not found" } }));
    const source = createPublicPosts({ storage: { from: (bucket) => ({ download: (path) => download(bucket, path) }) } }, A);
    await expect(source.image({ imagePath: "a/b.jpg" })).rejects.toMatchObject({ code: "failed" });
    expect(download).toHaveBeenCalledWith("post-images", "a/b.jpg");
    const post = toPublicPost(row(1, { has_image: true }));
    const feed = createCommunityFeed({ onChange() {} });
    feed.setSource({ page: async () => ({ posts: [post], next: null }), image: source.image });
    await feed.refresh();
    await feed.toggleImage(post.id);
    expect(feed.image(post.id)).toEqual({ state: "failed" });
  });

  it("لكل منشور وحده، ولا يبقى لمحظور أو بعد الخروج أو لمنشور مجهول", async () => {
    const [one, two] = [1, 2].map(n => toPublicPost(row(n, { media_url: link, author_id: n === 1 ? B : C })));
    const onChange = vi.fn();
    const feed = createCommunityFeed({ onChange });
    const source = { page: async () => ({ posts: [one, two], next: null }) };
    feed.setSource(source);
    await feed.refresh();
    expect([one, two].map(({ id }) => feed.image(id))).toEqual([null, null]);
    feed.toggleImage(one.id);
    expect([one, two].map(({ id }) => feed.image(id)?.state)).toEqual(["shown", undefined]);
    feed.toggleImage(one.id);
    expect(feed.image(one.id)).toBeNull();
    feed.drop(ref => ref.authorId === B);
    onChange.mockClear();
    feed.toggleImage(one.id);
    feed.toggleImage("s-غريب");
    expect([feed.image(one.id), feed.image("s-غريب"), onChange.mock.calls.length]).toEqual([null, null, 0]);
    feed.toggleImage(two.id);
    feed.setSource(null);
    feed.toggleImage(two.id);
    expect(feed.image(two.id)).toBeNull();
  });
});

describe("الطلب نفسه على Postgres", () => {
  let db;
  const as = (id, sql) => db.transaction(async (tx) => {
    await tx.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: id })]);
    await tx.exec("set local role authenticated");
    return tx.query(sql);
  });
  const FEED = (me) => `select id,author_id,body,visibility,removed_at from posts where visibility = 'public' and removed_at is null and author_id <> '${me}' order by created_at desc, id desc`;
  const seen = async (me) => (await as(me, FEED(me))).rows.map(({ body }) => body).sort();

  beforeAll(async () => {
    db = new PGlite();
    await db.exec(`create role anon; create role authenticated; create role service_role; create schema auth; create table auth.users (id uuid primary key, email text);
      create function auth.uid() returns uuid language sql stable as $$ select (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')::uuid $$;
      create schema storage; create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
      create table storage.objects (id uuid, bucket_id text, name text); alter table storage.objects enable row level security; grant usage on schema auth, public to anon, authenticated;`);
    const apply = (name) => db.exec(readFileSync(`supabase/migrations/${name}.sql`, "utf8"));
    for (const name of ["20261224_inbox_foundation", "20261225_profiles_and_direct_conversations", "20261227_safety_and_account_deletion", "20270107_posts", "20270108_post_visibility"]) await apply(name);
    await db.query("insert into auth.users select id from unnest($1::uuid[]) id", [[A, B, C]]);
    // بعد 20270108 وحده: الطلب يفشل، فالشاشة تبقى مغلقة حتى تصل الحماية
    await expect(as(A, FEED(A))).rejects.toMatchObject({ code: "42703" });
    await apply("20270109_post_safety");
    for (const [n, author, body] of [[1, A, "أ عام"], [2, A, "أ خاص"], [3, B, "ب عام"], [4, C, "ج عام"], [5, B, "ب خاص"]]) {
      await as(author, `insert into posts (client_id, body) values ('p-170000000000${n}', '${body}')`);
      if (/عام/.test(body)) await as(author, `update posts set visibility = 'public' where client_id = 'p-170000000000${n}'`);
    }
  }, 60000);
  afterAll(() => db?.close());

  it("عام الآخرين فقط، والمحظور يغيب في الاتجاهين، والمُبلَّغ عنه والمُزال يغيبان", async () => {
    expect([await seen(A), await seen(B)]).toEqual([["ب عام", "ج عام"], ["أ عام", "ج عام"]]);
    await as(A, `select block_user('${B}')`);
    expect([await seen(A), await seen(B), await seen(C)]).toEqual([["ج عام"], ["ج عام"], ["أ عام", "ب عام"]]);
    await as(A, `select report_post((select id from posts where body = 'ج عام'), 'spam')`);
    expect(await seen(A)).toEqual([]);
    await db.exec("update posts set removed_at = now() where body = 'أ عام'");
    expect(await seen(C)).toEqual(["ب عام"]);
  });
});
