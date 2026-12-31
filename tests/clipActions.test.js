import { readFileSync } from "node:fs";
import { expect, it, vi } from "vitest";
import { createClipActions, createClipComments, shareLink } from "../src/clipActions.js";
import { clipSignals, rankItems } from "../src/lib/rank.js";
import { createLike } from "../src/mixcut/core.js";

const memory = (values = {}) => {
  const store = new Map(Object.entries(values));
  return { getItem: k => store.get(k) ?? null, setItem: (k, v) => void store.set(k, v) };
};
const link = { url: "https://virmix.app/mixcut.html?v=a", text: "وصف" };
const fails = (name) => vi.fn(async () => { throw Object.assign(new Error(name), { name }); });

it("المشاركة: نافذة الهاتف، والنسخ لغيره", async () => {
  const nav = { share: vi.fn(async () => {}), clipboard: { writeText: vi.fn(async () => {}) } };
  expect(await shareLink(link, { nav, touch: true })).toBe("shared");
  expect(nav.share).toHaveBeenCalledWith({ title: "MixCut", ...link });
  expect(nav.clipboard.writeText).not.toHaveBeenCalled();
  expect(await shareLink(link, { nav, touch: false })).toBe("copied");
  expect(nav.clipboard.writeText).toHaveBeenCalledWith(link.url);
});

it("المشاركة: الإلغاء لا ينسخ، وتعذّر النافذة ينسخ، ومنع النسخ يُبلَّغ", async () => {
  const clipboard = { writeText: vi.fn(async () => {}) };
  expect(await shareLink(link, { nav: { share: fails("AbortError"), clipboard }, touch: true })).toBe("cancelled");
  expect(clipboard.writeText).not.toHaveBeenCalled();
  expect(await shareLink(link, { nav: { share: fails("NotAllowedError"), clipboard }, touch: true })).toBe("copied");
  expect(await shareLink(link, { nav: { clipboard: { writeText: fails("NotAllowedError") } }, touch: true })).toBe("failed");
  expect(await shareLink(link, { nav: {}, touch: false })).toBe("failed");
});

it("التعليقات: لكل مقطع قائمته وتبقى بعد إعادة الفتح، والفارغ يُهمل والطويل يُقص", () => {
  const storage = memory();
  const comments = createClipComments(storage);
  comments.add("a", { author: "سارة", text: "  جميل  " });
  comments.add("a", { author: "سارة", text: "   " });
  comments.add("b", { author: "علي", text: "ا".repeat(400) });
  const reopened = createClipComments(storage);
  expect(reopened.list("a")).toEqual([{ author: "سارة", text: "جميل" }]);
  expect(reopened.list("b")[0].text).toHaveLength(300);
  expect(reopened.list("c")).toEqual([]);
  expect(createClipComments(memory({ virmix_clip_comments_v1: "تالف" })).list("a")).toEqual([]);
});

it("الإعجاب يظهر فوراً ويعود عند الفشل", async () => {
  const seen = [];
  const like = createLike({ liked: false, count: 4 }, fails("offline"), (state, error) => seen.push([state, Boolean(error)]));
  await like.toggle();
  expect(seen).toEqual([[{ liked: true, count: 5 }, false], [{ liked: false, count: 4 }, true]]);
});

it("المقطع لا يقفز عند الإعجاب، والشريط لا يعيد رسم الخلاصة", () => {
  const now = Date.UTC(2026, 11, 29);
  const scores = new Map();
  const order = (likes) => rankItems([
    { signals: clipSignals({ id: "new", created_at: new Date(now).toISOString() }) },
    { signals: clipSignals({ id: "liked", created_at: new Date(now - 3600000).toISOString(), likes_count: likes }) }
  ], { now, scores }).map(({ signals }) => signals.id);
  expect([order(0), order(1000)]).toEqual([["new", "liked"], ["new", "liked"]]);
  expect(readFileSync("src/clipActions.js", "utf8")).not.toMatch(/renderFeed|onChange:/);
});

it("إعجاب واحد لكل مقطع: العرض والبطاقات يتحدثون معاً، والفشل يعيدهم معاً", async () => {
  const setLike = vi.fn(async (_id, liked) => ({ liked, likes_count: liked ? 5 : 4 }));
  const { likes } = createClipActions({ setLike, signedIn: () => true, storage: memory(), toast() {}, getName: () => "" });
  const clip = { id: "a", liked_by_me: false, likes_count: 4 };
  const seen = { viewer: [], card: [], other: [] };
  const viewer = likes.bind(clip, (state) => seen.viewer.push(state));
  const card = likes.bind(clip, (state, error) => seen.card.push(error ? { ...state, error: error.name } : state));
  likes.bind({ ...clip, id: "b" }, (state) => seen.other.push(state));
  const [off, on] = [{ liked: false, count: 4 }, { liked: true, count: 5 }];
  expect([seen.viewer, seen.card]).toEqual([[off], [off]]);
  await viewer.toggle();
  expect(setLike.mock.calls).toEqual([["a", true]]);
  expect([seen.viewer.at(-1), seen.card.at(-1), seen.card[1]]).toEqual([on, on, on]);
  setLike.mockRejectedValueOnce(Object.assign(new Error("x"), { name: "offline" }));
  await card.toggle();
  expect([seen.viewer.at(-1), seen.card.at(-1)]).toEqual([on, { ...on, error: "offline" }]);
  // بطاقة أُزيلت لا تُحدَّث، ومن يُفتح لاحقاً يبدأ من الحالة الحالية لا من بيانات قديمة
  viewer.release();
  const count = seen.viewer.length;
  await card.toggle();
  expect([seen.viewer.length, seen.card.at(-1)]).toEqual([count, off]);
  await card.toggle();
  likes.bind(clip, (state) => seen.viewer.push(state));
  expect(seen.viewer.at(-1)).toEqual(on);
  expect(seen.other).toEqual([off]);
});

it("مشاركة البطاقة: نافذة النظام أولاً، ونسخ الرابط مباشرة من المزيد", () => {
  const source = readFileSync("src/clipActions.js", "utf8");
  expect(source).toMatch(/onShare: \(\) => share\(clip, true\), onCopy: \(\) => share\(clip, false\)/);
  const sheet = readFileSync("src/shareSheet.js", "utf8");
  for (const label of ["مشاركة", "المزيد", "نسخ الرابط", "فتح في MixCut"]) expect(sheet).toContain(`["${label}"`);
  expect(sheet).toContain('aria-label="إغلاق"');
});

it("لوحتا المشاركة: الأساسي عنابي و\"المزيد\" أهدأ، بارتفاع ومسافة واحدة", () => {
  const card = readFileSync("src/home.css", "utf8");
  const view = readFileSync("src/mixcut/mixcut.css", "utf8");
  for (const css of [card, view]) {
    expect(css).toMatch(/share-options\{display:grid;grid-template-columns:1fr 1fr;gap:12px\}/);
    const height = Number(/(?:\.share-option|\.mixcut-share-options \.mixcut-option)\{[^}]*?[;{]height:(\d+)px/.exec(css)[1]);
    expect(height).toBeGreaterThanOrEqual(56);
    expect(height).toBeLessThanOrEqual(60);
  }
  expect(card).toMatch(/\.share-option\[data-share="share"\]\{[^}]*background:var\(--brand\)/);
  expect(view).toMatch(/\.mixcut-option:first-child\{[^}]*background:var\(--mc-acc\)/);
  const page = readFileSync("mixcut.html", "utf8");
  expect(page).toMatch(/data-mixcut="shareMore"[^]*?<\/svg>المزيد<\/button>/);
  expect(page + readFileSync("src/shareSheet.js", "utf8")).not.toContain("خيارات أخرى");
});
