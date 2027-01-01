import { readFileSync } from "node:fs";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createCommunityFeed } from "../src/communityFeed.js";
import { copyLinkHtml, copyText, initCopyLinks } from "../src/copyLink.js";
import { linkedPostId, postUrl } from "../src/lib/postLink.js";
import { createPublicPosts } from "../src/lib/publicPosts.js";

const ID = "00000000-0000-4000-8000-000000000101";
const [OTHER, B] = [102, 2].map(n => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`);
const read = (path) => readFileSync(path, "utf8");
beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

function fakeDoc(result = true) {
  const field = { setAttribute() {}, select: vi.fn(), setSelectionRange: vi.fn(), remove: vi.fn() };
  const held = { focus: vi.fn() };
  return { field, held, activeElement: held, createElement: () => field, body: { append: vi.fn() }, execCommand: vi.fn(() => { if (result === "throws") throw new Error(); return result; }) };
}

it("النسخ: الحافظة أولاً، ثم الحقل المؤقت الذي يُزال ويعود التركيز", async () => {
  const writeText = vi.fn(async () => {});
  const doc = fakeDoc();
  expect(await copyText("u", { clipboard: { writeText }, doc })).toBe(true);
  expect([writeText.mock.calls, doc.body.append.mock.calls.length]).toEqual([[["u"]], 0]);
  // بلا Clipboard API، أو رفضها المتصفح
  for (const clipboard of [undefined, { writeText: async () => { throw new Error(); } }]) {
    const old = fakeDoc();
    expect(await copyText("u", { clipboard, doc: old })).toBe(true);
    expect([old.field.value, old.execCommand.mock.calls, old.field.remove.mock.calls.length, old.held.focus.mock.calls.length]).toEqual(["u", [["copy"]], 1, 1]);
  }
  for (const result of [false, "throws"]) {
    const broken = fakeDoc(result);
    expect(await copyText("u", { clipboard: undefined, doc: broken })).toBe(false);
    expect(broken.field.remove).toHaveBeenCalled();
  }
});

function setup({ link, copied = true }) {
  let click;
  const marks = new Set();
  const button = { dataset: { copyLink: "post", copyId: "p-1" }, classList: { add: (name) => marks.add(name), remove: (name) => marks.delete(name) } };
  const toast = vi.fn();
  const copy = vi.fn(async () => copied);
  initCopyLinks({ getLink: vi.fn(() => link), toast, copy, doc: { addEventListener: (_type, listener) => { click = listener; } } });
  return { marks, toast, copy, press: () => click({ target: { closest: () => button } }), outside: () => click({ target: { closest: () => null } }) };
}

it("العلامة ✓ مؤقتة، وضغطة ثانية تمدّها", async () => {
  const { marks, toast, copy, press, outside } = setup({ link: { url: "https://x.test/" } });
  await outside();
  expect(copy).not.toHaveBeenCalled();
  await press();
  expect([copy.mock.calls, toast.mock.calls, marks.has("copied")]).toEqual([[["https://x.test/"]], [["نُسخ الرابط"]], true]);
  vi.advanceTimersByTime(1000);
  await press();
  vi.advanceTimersByTime(1000);
  expect(marks.has("copied")).toBe(true);
  vi.advanceTimersByTime(900);
  expect(marks.has("copied")).toBe(false);
});

it("بلا رابط أو فشل النسخ: رسالة صادقة ولا ✓", async () => {
  const hidden = setup({ link: { reason: "خاص" } });
  await hidden.press();
  expect([hidden.copy.mock.calls.length, hidden.toast.mock.calls, hidden.marks.size]).toEqual([0, [["خاص"]], 0]);
  const blocked = setup({ link: { url: "u" }, copied: false });
  await blocked.press();
  expect([blocked.toast.mock.calls[0][0], blocked.marks.size]).toEqual(["منع المتصفح النسخ. حاول مرة أخرى", 0]);
});

it("رابط المنشور يعود إلى معرّفه، وغير الصالح يُهمل", () => {
  const url = postUrl(ID, "https://virmix.app/?u=x#y");
  expect(url).toBe(`https://virmix.app/?post=${ID}`);
  expect(linkedPostId(new URL(url).search)).toBe(ID);
  for (const search of ["", "?post=", "?post=1", `?post=${ID}'--`, `?u=${ID}`]) expect(linkedPostId(search)).toBeNull();
});

it("الزر على كل بطاقة، بأيقونة خطية و44 بكسل، والاسم مهرَّب", () => {
  expect(read("src/app.js")).toContain('copyLinkHtml("post", p.id)');
  expect(read("src/clips.js")).toContain('copyLinkHtml("clip", clip.id)');
  expect(copyLinkHtml("post", '"><i')).not.toContain("<i");
  expect(read("src/home.css")).toMatch(/\.copy-link\{[^}]*width:44px;height:44px/);
  expect(read("src/home.css")).toMatch(/\.copy-link svg\{[^}]*fill:none;stroke:currentColor;stroke-width:1\.8/);
});

const row = (change) => ({ id: ID, author_id: "b", client_id: "p-1", kind: "منشور", body: "نص", media_url: null, has_image: false, repost_clip: null, repost_post: null, visibility: "public", removed_at: null, created_at: "2027-01-01T10:00:00Z", ...change });
function client(data) {
  const filters = [];
  const query = new Proxy({}, { get: (_, name) => (...args) => {
    if (name === "abortSignal") return Promise.resolve({ data, error: null });
    filters.push([name, ...args]);
    return query;
  } });
  return { filters, from: () => query, rpc: () => ({ abortSignal: async () => ({ data: [{ id: "b", display_name: "ليلى" }] }) }) };
}

it("قراءة منشور الرابط: العام وحده، والخاص وغير الموجود سواء", async () => {
  const found = client([row()]);
  expect(await createPublicPosts(found, "me").one(ID)).toMatchObject({ id: `s-${ID}`, author: "ليلى" });
  expect(found.filters.slice(1)).toEqual([["eq", "id", ID], ["eq", "visibility", "public"], ["is", "removed_at", null], ["limit", 1]]);
  expect(await createPublicPosts(client([]), "me").one(ID)).toBeNull();
  expect(await createPublicPosts(client([row({ visibility: "private" })]), "me").one(ID)).toBeNull();
});

it("المنشور المفتوح من رابطه مرة واحدة أعلى القائمة، ينتظر الدخول، ويختفي مع الحظر", async () => {
  vi.useRealTimers();
  const post = (id, authorId = B) => ({ id: `s-${id}`, synced: true, visibility: "public", server: { id, authorId } });
  const source = { one: vi.fn(async () => post(ID)), page: async () => ({ posts: [post(ID), post(OTHER)], next: null }) };
  const feed = createCommunityFeed({ onChange: vi.fn() });
  feed.link(ID);
  expect([feed.linked.status, source.one.mock.calls.length]).toEqual(["loading", 0]);
  feed.setSource(source);
  await feed.refresh();
  expect([feed.linked.status, feed.posts().map(({ id }) => id), feed.find(`s-${ID}`) !== undefined]).toEqual(["ready", [`s-${OTHER}`], true]);
  feed.drop(ref => ref.id === ID);
  expect([feed.linked, feed.find(`s-${ID}`)]).toEqual([null, undefined]);
  source.one.mockResolvedValueOnce(null);
  feed.link(ID);
  await new Promise(resolve => setTimeout(resolve));
  expect(feed.linked.status).toBe("gone");
  feed.link(null);
  expect(feed.linked).toBeNull();
});
