import { readFileSync } from "node:fs";
import { expect, it, vi } from "vitest";
import { createClipActions } from "../src/clipActions.js";
import { commentHtml } from "../src/commentsSheet.js";
import { commentMessage, commentParts, createClipCommentsApi, createCommentCounts, mentionAt, mentionsIn, removeCommentImages } from "../src/lib/clipComments.js";
import { liveEvents, panelHtml } from "../src/notifications.js";

const read = (path) => readFileSync(path, "utf8");
const sql = read("supabase/migrations/20270122_clip_comments.sql") + read("supabase/migrations/20270123_comment_previews.sql");
const settle = (ms = 5) => new Promise(resolve => setTimeout(resolve, ms));
const comment = (change) => ({ id: "c1", author_key: "k1", author_name: "ليلى", is_mine: false, body: "مرحباً", image_path: null, mentions: [], created_at: "2027-01-01T10:00:00Z", ...change });

it("الإشارة: مرة لكل اسم، ولا بريد ولا اسم قصير، وبالنمط نفسه على الخادم", () => {
  expect(mentionsIn("شكراً @Maha و@maha، @omar_1! me@salem.com @ab @@x1y")).toEqual(["maha", "omar_1"]);
  expect(sql).toContain("(?:^|[^a-zA-Z0-9_@.])@([a-zA-Z][a-zA-Z0-9_]{2,19})(?![a-zA-Z0-9_])");
  expect(commentParts("أهلاً @Maha و@nobody", [{ username: "maha", key: "k" }])).toEqual([
    { text: "أهلاً " }, { text: "@Maha", handle: true, key: "k" }, { text: " و" }, { text: "@nobody", handle: true, key: null }]);
});

it("الاقتراح للكلمة التي تُكتب الآن وحدها", () => {
  expect(mentionAt("شكراً @ma", 9)).toEqual({ start: 6, prefix: "ma" });
  expect(mentionAt("@", 1)).toEqual({ start: 0, prefix: "" });
  for (const [text, caret] of [["a@b", 3], ["@maha نص", 8], ["نص", 2]]) expect(mentionAt(text, caret)).toBeNull();
});

it("الحذف لصاحب التعليق وحده، والإبلاغ لغيره، والنص مهرَّب، والصورة لا تُحمَّل وحدها", () => {
  const [mine, other] = [commentHtml(comment({ is_mine: true })), commentHtml(comment())];
  expect([mine.includes('data-comment-act="remove"'), mine.includes('"report"'), other.includes('"remove"'), other.includes('data-comment-act="report"')]).toEqual([true, false, false, true]);
  const evil = commentHtml(comment({ author_name: "<b>x", body: "<img src=x> @maha", image_path: "a/b/c.jpg", mentions: [{ username: "maha", key: '"><i' }] }));
  expect(evil).not.toMatch(/<b>x|<img|"><i/);
  expect(evil).toContain("إظهار الصورة");
  expect(evil).not.toContain("a/b/c.jpg");
  expect(commentHtml(comment({ author_key: null }))).not.toContain("data-profile-key");
});

function fakeClient({ rpc = {}, upload = null } = {}) {
  const calls = [];
  const files = {
    upload: vi.fn(async (path) => { calls.push(["upload", path]); return { error: upload }; }),
    remove: vi.fn(async (paths) => { calls.push(["remove", paths]); return { data: paths }; })
  };
  return {
    calls, storage: { from: (bucket) => { calls.bucket = bucket; return files; } },
    rpc: (name, params) => { calls.push([name, params]); return { abortSignal: async () => rpc[name] ?? { data: null } }; }
  };
}
const names = (client) => client.calls.map(([name]) => name);

it("أسماء معاملات كل نداء تطابق الترحيل", async () => {
  const client = fakeClient({ rpc: { add_clip_comment: { data: [{ id: "c" }] }, prepare_comment_image: { data: "me/clip/k.jpg" }, delete_clip_comment: { data: "me/clip/k.jpg" }, stale_comment_images: { data: ["old.jpg"] } } });
  const api = createClipCommentsApi({ client, userId: "me" });
  await api.overview(["a"]);
  await api.page("a");
  await api.add("a", "k", "نص", "blob");
  await api.remove("c");
  await api.suggest("a", "m");
  await api.report("c", "spam");
  await api.block("c");
  await api.sweep();
  for (const [name, params] of client.calls.filter(([, params]) => params && !Array.isArray(params) && typeof params === "object")) {
    const signature = new RegExp(`create or replace function public\\.${name}\\(([^)]*)\\)`).exec(sql)[1];
    expect(Object.keys(params).sort(), name).toEqual([...signature.matchAll(/p_\w+/g)].map(([each]) => each).sort());
  }
  expect(client.calls.bucket).toBe("comment-images");
});

it("صورة التعليق تُحذف مع التعليق، وما بقي يتيماً يُنظَّف، وحذف الحساب يشملها", async () => {
  const client = fakeClient({ rpc: { delete_clip_comment: { data: "me/a/k.jpg" }, stale_comment_images: { data: ["me/a/old.jpg"] } } });
  const api = createClipCommentsApi({ client, userId: "me" });
  await api.remove("c");
  await api.sweep();
  expect(client.calls.filter(([name]) => name === "remove").map(([, paths]) => paths)).toEqual([["me/a/k.jpg"], ["me/a/old.jpg"]]);
  const text = fakeClient({ rpc: { delete_clip_comment: { data: null } } });
  await createClipCommentsApi({ client: text, userId: "me" }).remove("c");
  expect(names(text)).toEqual(["delete_clip_comment"]);
  const list = vi.fn().mockResolvedValueOnce({ data: [{ name: "clip" }] }).mockResolvedValueOnce({ data: [{ name: "x.jpg" }] }).mockResolvedValue({ data: [] });
  const remove = vi.fn(async (paths) => ({ data: paths }));
  await removeCommentImages({ storage: { from: () => ({ list, remove }) } }, "me");
  expect(remove.mock.calls).toEqual([[["me/clip/x.jpg"]]]);
  expect(read("src/inbox.js")).toContain("removeCommentImages(client, userId)");
});

it("فشل الرفع يقرره الخادم، وكل رفض له رسالة لا تكشف تفاصيله", async () => {
  const lost = fakeClient({ upload: { message: "x" }, rpc: { prepare_comment_image: { data: "p" }, add_clip_comment: { data: [{ id: "c" }] } } });
  expect(await createClipCommentsApi({ client: lost, userId: "me" }).add("a", "k", "", "blob")).toEqual({ id: "c" });
  const missing = fakeClient({ upload: { message: "x" }, rpc: { add_clip_comment: { error: { message: "image_missing" } } } });
  await expect(createClipCommentsApi({ client: missing, userId: "me" }).add("a", "k", "", "blob")).rejects.toMatchObject({ code: "image_upload" });
  for (const [, code] of sql.matchAll(/raise exception '(\w+)' using errcode/g)) {
    if (["too_many_ids", "image_missing"].includes(code)) continue;
    expect(commentMessage({ code }), code).not.toMatch(/[a-z]{4,}/);
  }
  const odd = fakeClient({ rpc: { clip_comments_page: { error: { message: 'relation "x" does not exist' } } } });
  await expect(createClipCommentsApi({ client: odd, userId: "me" }).page("a")).rejects.toMatchObject({ code: "failed" });
});

it("الأعداد والمعاينات في طلب واحد للخلاصة كلها، وتعليقك يظهر فوراً دون طلب، والحذف يقرأ البديل", async () => {
  const best = [1, 2, 3].map(n => comment({ id: `c${n}` }));
  const api = { overview: vi.fn(async (ids) => ids.filter(id => id !== "hidden").map(id => ({ mixcut_id: id, comments_count: 5, comments: best }))), sweep: vi.fn() };
  const counts = createCommentCounts({ onChange: vi.fn(), gatherMs: 0 });
  counts.setApi(api);
  expect([counts.of("a"), counts.of("b"), counts.of("hidden"), counts.ready, counts.best("a")]).toEqual([0, 0, 0, false, []]);
  await settle();
  expect([api.overview.mock.calls, counts.ready, counts.of("a"), counts.best("hidden"), api.sweep.mock.calls.length]).toEqual([[[["a", "b", "hidden"]]], true, 5, [], 1]);
  counts.add("a", 1, comment({ id: "mine" }));
  expect([counts.of("a"), counts.best("a").map(({ id }) => id)]).toEqual([6, ["mine", "c1", "c2"]]);
  await settle();
  expect(api.overview).toHaveBeenCalledTimes(1);
  counts.add("a", -1);
  await settle();
  expect(api.overview.mock.calls.at(-1)).toEqual([["a"]]);
  expect(counts.best("a").map(({ id }) => id)).toEqual(["c1", "c2", "c3"]);
  const old = { overview: vi.fn(async () => { throw Object.assign(new Error(), { code: "unavailable" }); }) };
  counts.setApi(old);
  counts.of("a");
  await settle();
  counts.of("b");
  await settle();
  expect([counts.ready, old.overview.mock.calls.length]).toEqual([false, 1]);
});

it("قبل 20270123 العدد وحده، ولا يُسأل عن المعاينة مرة أخرى", async () => {
  const client = fakeClient({ rpc: { clip_comment_previews: { error: { code: "PGRST202" } }, clip_comment_counts: { data: [{ mixcut_id: "a", comments_count: 2 }] } } });
  const api = createClipCommentsApi({ client, userId: "me" });
  expect(await api.overview(["a"])).toEqual([{ mixcut_id: "a", comments_count: 2 }]);
  await api.overview(["b"]);
  expect(names(client)).toEqual(["clip_comment_previews", "clip_comment_counts", "clip_comment_counts"]);
  const offline = fakeClient({ rpc: { clip_comment_previews: { error: { message: "x" } } } });
  await expect(createClipCommentsApi({ client: offline, userId: "me" }).overview(["a"])).rejects.toMatchObject({ code: "failed" });
});

it("المعاينة في بطاقة الرئيسية وحدها، دون نافذة أو صورة تلقائية", () => {
  const code = read("src/commentPreview.js");
  expect(code).not.toMatch(/showModal|createElement\("dialog"|<img/);
  expect(read("src/clips.js")).toContain('createCard(clip, place === "feed")');
  const shown = commentHtml(comment({ image_path: "a/b/c.jpg" }));
  expect(shown).not.toContain("<img");
  expect(shown).toContain('data-comment-act="image"');
});

it("قبل الخادم لوحة الجهاز، وبعده اللوحة المشتركة وعددها", () => {
  const store = new Map();
  const server = { ready: false, count: vi.fn(() => 7), open: vi.fn() };
  const { comments } = createClipActions({ setLike() {}, signedIn: () => true, storage: { getItem: k => store.get(k) ?? null, setItem: (k, v) => void store.set(k, v) }, toast() {}, getName: () => "", server });
  comments.add("a", "محلي");
  expect([comments.count("a"), comments.open("a"), server.open.mock.calls.length]).toEqual([1, false, 0]);
  server.ready = true;
  expect([comments.count("a"), comments.open("a"), server.open.mock.calls]).toEqual([7, true, [["a"]]]);
});

it("الجرس: طلب واحد يضم الإشارات، وقبل الترحيل يُسأل القديم وحده بعدها", async () => {
  const row = { kind: "mention", ref: "c1", target: "clip", display_name: "ليلى", avatar_url: null, happened_at: "2027-01-01T10:00:00Z" };
  const rpc = vi.fn(() => ({ abortSignal: async () => ({ data: [row] }) }));
  expect((await liveEvents({ rpc }))[0]).toMatchObject({ kind: "mention", ref: "c1", target: "clip" });
  expect(rpc.mock.calls).toEqual([["my_notifications_v2"]]);
  const old = { rpc: vi.fn((name) => ({ abortSignal: async () => (name === "my_notifications_v2" ? { error: { code: "PGRST202" } } : { data: [] }) })) };
  await liveEvents(old);
  await liveEvents(old);
  expect(old.rpc.mock.calls.map(([name]) => name)).toEqual(["my_notifications_v2", "my_notifications", "my_notifications"]);
  const html = panelHtml({ mentions: Array.from({ length: 5 }, (_, i) => ({ kind: "mention", ref: `c${i}`, name: "<b>" })) });
  expect(html.match(/data-notify="mention"/g)).toHaveLength(3);
  expect(html).toContain("وإشارتان أخريان إليك");
  expect(html).not.toContain("<b>");
});

it("الخصوصية: الصفحة تذكر التعليقات وصورها والإشارات، ولا بريد أو Push أو مزوّد فيديو للصور", () => {
  const privacy = read("public/privacy.html");
  expect(privacy).toMatch(/التعليقات على المقاطع[^<]*<\/strong>[^<]*صورة واحدة[^<]*إشعار داخل VirMix فقط/);
  const code = ["src/lib/clipComments.js", "src/commentsSheet.js"].map(read).join("\n");
  expect(code).not.toMatch(/cloudflare|pushManager|new Notification|functions\.invoke|getPublicUrl/i);
});
