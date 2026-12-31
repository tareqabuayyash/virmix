import { readFileSync, readdirSync } from "node:fs";
import { expect, it, vi } from "vitest";
import { sharePreview } from "../src/lib/media.js";
import { createPostStore } from "../src/lib/posts.js";
import { profileItems } from "../src/lib/profileContent.js";
import { clipLabel, createRepost, postLabel, repostOf, sharedClipIds, sourceOf } from "../src/lib/reposts.js";

const CLIP = "00000000-0000-4000-8000-0000000000aa";
const read = (path) => readFileSync(path, "utf8");
const memory = () => {
  const store = new Map();
  return { getItem: k => store.get(k) ?? null, setItem: (k, v) => void store.set(k, v) };
};

it("المشاركة منشور مستقل يحمل مرجع الأصل وحده، دون نسخة منه", () => {
  const repost = createRepost({ source: { kind: "clip", id: CLIP, caption: "سر" }, comment: "  جميل  ", author: "طارق", now: 5000 });
  expect(repost).toMatchObject({ id: "p-5000", author: "طارق", type: "منشور", text: "جميل", media: "", likes: 0, liked: false, saved: false, comments: [] });
  expect(repost.repost).toEqual({ kind: "clip", id: CLIP });
  expect([...createRepost({ source: { kind: "post", id: "p-1" }, comment: "ن".repeat(300), author: "أ" }).text]).toHaveLength(200);
  expect(createRepost({ source: { kind: "post", id: "p-1" }, author: "أ" }).text).toBe("");
});

it("مشاركة المشاركة تشير إلى الأصل، والمرجع التالف يُهمل", () => {
  const post = { id: "p-1" };
  const repost = createRepost({ source: sourceOf(post), author: "أ", now: 2 });
  expect(sourceOf(post)).toEqual({ kind: "post", id: "p-1" });
  expect(sourceOf(repost)).toEqual({ kind: "post", id: "p-1" });
  for (const bad of [undefined, null, {}, { kind: "clip", id: "x),or(1" }, { kind: "other", id: "a" }, { kind: "post", id: 5 }, { kind: "post", id: "" }]) {
    expect(repostOf({ id: "p", repost: bad })).toBeNull();
  }
  const clip = createRepost({ source: { kind: "clip", id: CLIP }, author: "أ" });
  expect(sharedClipIds([clip, clip, repost, post])).toEqual([CLIP]);
});

it("الحفظ لا يغيّر الأصل ولا إعجاباته وتعليقاته، والمشاركة تظهر أعلى ملف صاحبها", () => {
  const source = { id: "p-1000", author: "ليلى", type: "نقاش", text: "سؤال", media: "", likes: 3, liked: true, saved: true, comments: [{ author: "ن", text: "ت" }] };
  const store = createPostStore(memory(), () => [source]);
  store.save([createRepost({ source: sourceOf(source), author: "طارق", now: 2000 }), ...store.load()]);
  const [repost, original] = store.load();
  expect(original).toEqual(source);
  expect(repostOf(repost)).toEqual({ kind: "post", id: "p-1000" });
  const items = profileItems("الكل", { posts: [repost], clips: [{ id: "c", created_at: new Date(1500).toISOString() }], savedPosts: [], savedClips: [] });
  expect(items.map(({ post, clip }) => (post ?? clip).id)).toEqual(["p-2000", "c"]);
});

it("امتلاء المساحة يصل إلى اللوحة، فلا تُغلق ويضيع التعليق", () => {
  const full = { getItem: () => "[]", setItem: vi.fn(() => { throw new Error("quota"); }) };
  expect(() => createPostStore(full, () => []).save([])).toThrow("quota");
  const sheet = read("src/repostSheet.js");
  // الفشل يُظهر الخطأ ويعيد قبل أي إغلاق أو رسالة نجاح
  expect(sheet).toMatch(/await job\.onPublish\([^]*?catch \{[^}]*setState\("error"\);[^}]*return;\n  \}[^]*?setState\("done"\)/);
});

it("إشارة المصدر: صاحب المقطع لا يُذكر إلا لمقطع المستخدم نفسه", () => {
  expect([clipLabel("طارق"), clipLabel(null), postLabel("ليلى")]).toEqual(["مشاركة من طارق / MixCut", "مشاركة من مجتمع VirMix / MixCut", "مشاركة من ليلى"]);
});

it("معاينة المشاركة: فيديو وصورة ونص، والمرفق الخارجي يُذكر موقعه ولا يُحمَّل", () => {
  const image = "data:image/jpeg;base64,AAAA";
  expect(sharePreview(image)).toEqual({ kind: "image", image, host: null });
  expect(sharePreview("https://a.test/x.png")).toEqual({ kind: "image", image: null, host: "a.test" });
  for (const url of ["https://a.test/x.mp4", "https://youtu.be/abc"]) expect(sharePreview(url)).toMatchObject({ kind: "video", image: null });
  for (const url of ["javascript:alert(1)", "data:image/svg+xml,x", "", undefined]) expect(sharePreview(url)).toEqual({ kind: "text", image: null, host: null });
  const app = read("src/app.js");
  expect(app).toContain('${sharePreview(source.media).host ? linkHtml(source.media) : mediaHtml(source)}');
  expect(read("src/repostSheet.js")).toContain('{ video: "فيديو", image: "صورة", text: "نص" }');
});

it("النسخ الممنوع يُكمَل داخل اللوحة، دون نافذة من المتصفح", () => {
  const sheet = read("src/repostSheet.js");
  expect(sheet).not.toMatch(/\b(prompt|alert|confirm|open)\(/);
  expect(sheet).toMatch(/catch \{[^]*?\$\("manual"\)\.hidden = false;[^]*?select\(\)/);
});

it("لا نافذة مشاركة للنظام في أي ملف، وكل أزرار المشاركة تفتح اللوحة نفسها", () => {
  const files = readdirSync("src", { recursive: true }).filter(name => name.endsWith(".js"));
  for (const name of files) expect(read(`src/${name}`)).not.toMatch(/\bnav(igator)?\.share\b/);
  for (const name of ["src/app.js", "src/clips.js", "src/mixcut/mixcut.js"]) expect(read(name)).toContain("openRepostSheet({");
  const sheet = read("src/repostSheet.js");
  for (const text of ["نشر في ملفي", "نسخ الرابط", 'aria-label="إغلاق"', 'aria-label="خيارات أخرى"']) expect(sheet).toContain(text);
  expect(read("src/repost.css")).toMatch(/\.repost-publish\{[^}]*background:var\(--r-brand\)/);
  for (const page of ["index.html", "mixcut.html"]) expect(read(page)).toContain("./src/repost.css");
});

it("اللوحة: معاينة 9:16 من صورة العنصر، وحالات داخلها، وزر النشر ظاهر دائماً", () => {
  const css = read("src/repost.css");
  const sheet = read("src/repostSheet.js");
  expect(css).toMatch(/\.repost-thumb\.clip\{aspect-ratio:9\/16/);
  expect(css).toMatch(/\.repost-sheet\{[^}]*safe-area-inset-bottom[^}]*background:#fff/);
  expect(css).toMatch(/\.repost-foot\{position:sticky;bottom:0/);
  expect(css).toMatch(/\.repost-sheet textarea\{[^}]*font-size:16px/);
  for (const text of ["جارٍ النشر…", "نُشر في ملفك", "إعادة المحاولة", 'role="alert"', 'role="status"']) expect(sheet).toContain(text);
  // المعاينة صورة فقط: لا مشغّل ثانٍ ولا مصدر بث هنا
  expect(sheet).not.toMatch(/<video|createElement\("video"\)|\.m3u8|attach\(/);
});

it("رأس المشاركة: صورة من شارك وحده، والأصل المضمّن لا يأخذها، والمنشور العادي كما هو", () => {
  const app = read("src/app.js");
  expect(app).toContain('class="mini-ava"${repostOf(p) && isOwn(p) ? " data-sharer" : ""}');
  const paint = app.slice(app.indexOf("function paintSharers("), app.indexOf("function postHtml("));
  expect(paint).toContain("paintLoadedAvatar(avatar, profileStore.get()?.avatarUrl, letter)");
  for (const root of ["feed", "list"]) expect(app).toContain(`paintSharers(${root});`);
  const embedded = app.slice(app.indexOf("function repostHtml("), app.indexOf("const sharerAvatars"));
  expect(embedded).not.toMatch(/data-sharer|avatarUrl/);
});
