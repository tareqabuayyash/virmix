import { readFileSync } from "node:fs";
import { expect, it, vi } from "vitest";
import { createClipComments, shareLink } from "../src/clipActions.js";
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
