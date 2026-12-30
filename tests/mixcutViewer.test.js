import { readFileSync } from "node:fs";
import { expect, it, vi } from "vitest";
import { createClipActions } from "../src/clipActions.js";
import { captionParts } from "../src/mixcut/mixcut.js";
import { setupSheets } from "../src/mixcut/sheets.js";

const html = readFileSync("mixcut.html", "utf8");
const css = readFileSync("src/mixcut/mixcut.css", "utf8");
const between = (start, end) => html.slice(html.indexOf(start), html.indexOf(end, html.indexOf(start)));

it("شريط التفاعل بترتيبه، والإبلاغ والحظر داخل المزيد وحده", () => {
  const rail = between('class="mixcut-actions"', "</div>");
  expect([...rail.matchAll(/data-part="(like|comment|share|more|save|report|block)"/g)].map(([, part]) => part)).toEqual(["like", "comment", "share", "more"]);
  expect(rail).not.toMatch(/إبلاغ|حظر/);
  const more = between('data-mixcut="moreDialog"', "</dialog>");
  expect(more).toMatch(/moreReport[^]*إبلاغ عن المقطع[^]*moreBlock[^]*حظر صاحب المقطع/);
});

it("الشريط العلوي: رجوع واسم MixCut وصوت ونشر، وكل زر بلا نص له اسم", () => {
  const bar = between('class="mixcut-bar"', "</header>");
  const names = [...bar.matchAll(/<(?:a|button) class="mixcut-round"[^>]*aria-label="([^"]+)"/g)].map(([, name]) => name);
  expect(names).toEqual(["رجوع", "الصوت", "نشر مقطع"]);
  expect(css).toMatch(/\.mixcut-bar\{[^}]*safe-area-inset-top[^}]*linear-gradient/);
});

it("الفيديو يملأ الشاشة، والأزرار 44 بكسل على الأقل داخل المناطق الآمنة", () => {
  expect(css).toMatch(/\.mixcut-frame video\{[^}]*object-fit:cover/);
  expect(css).toMatch(/\.mixcut-card\{[^}]*max-width:calc\(100dvh \* 9 \/ 16\)/);
  expect(css).toMatch(/\.mixcut-actions\{[^}]*safe-area-inset-bottom/);
  expect(Number(/\.mixcut-actions button\{[^}]*height:(\d+)px/.exec(css)[1])).toBeGreaterThanOrEqual(44);
  expect(css).not.toMatch(/#f472b6|#be185d/);
});

it("الكلمات المفتاحية تُميَّز، والنص كله يبقى كما كتبه صاحبه", () => {
  const caption = "رحلة <b>البحر</b> #صيف_2027 و#Sea!";
  const parts = captionParts(caption);
  expect(parts.filter(({ tag }) => tag).map(({ text }) => text)).toEqual(["#صيف_2027", "#Sea"]);
  expect(parts.map(({ text }) => text).join("")).toBe(caption);
  expect([captionParts(""), captionParts(null), captionParts("# وحدها").some(({ tag }) => tag)]).toEqual([[], [], false]);
});

function fakeSheets(comments) {
  const made = {};
  const $ = (name) => made[name] ??= {
    value: "", textContent: "", hidden: false, open: false, rows: [], listeners: {},
    addEventListener(type, listener) { this.listeners[type] = listener; },
    fire(type) { this.listeners[type]({ target: this, preventDefault() {} }); },
    showModal() { this.open = true; }, close() { this.open = false; }, reset() { made.commentInput.value = ""; },
    replaceChildren(...rows) { this.rows = rows; }
  };
  vi.stubGlobal("document", { createElement: () => ({ append() {} }) });
  const calls = { onReport: vi.fn(), onBlock: vi.fn() };
  return { $, calls, sheets: setupSheets({ $, comments, ...calls }) };
}

it("المزيد: يُغلق ثم يفتح الإبلاغ أو الحظر للمقطع نفسه، والضغط خارجه يغلقه", () => {
  const { $, calls, sheets } = fakeSheets(null);
  sheets.more({ id: "a" });
  $("moreReport").fire("click");
  expect([$("moreDialog").open, calls.onReport.mock.calls]).toEqual([false, [[{ id: "a" }]]]);
  sheets.more({ id: "b" });
  $("moreBlock").fire("click");
  expect(calls.onBlock).toHaveBeenCalledWith({ id: "b" });
  sheets.more({ id: "c" });
  $("moreDialog").fire("click");
  expect($("moreDialog").open).toBe(false);
  vi.unstubAllGlobals();
});

it("التعليقات: مخزن الخلاصة نفسه، والعدد يتحدث، وامتلاء المساحة رسالة لا فقدان", () => {
  const store = new Map();
  let full = false;
  const storage = {
    getItem: key => store.get(key) ?? null,
    setItem(key, value) { if (full) throw new Error("quota"); store.set(key, value); }
  };
  const { comments } = createClipActions({ setLike() {}, signedIn: () => true, storage, toast() {}, getName: () => "طارق" });
  const { $, sheets } = fakeSheets(comments);
  const added = vi.fn();
  sheets.comments({ id: "a" }, added);
  expect([$("commentsDialog").open, $("commentEmpty").hidden]).toEqual([true, false]);
  $("commentInput").value = "جميل";
  $("commentForm").fire("submit");
  expect(comments.list("a")).toEqual([{ author: "طارق", text: "جميل" }]);
  expect([$("commentList").rows.length, $("commentEmpty").hidden, $("commentInput").value, added.mock.calls.length]).toEqual([1, true, "", 1]);
  expect(JSON.parse(store.get("virmix_clip_comments_v1")).a).toHaveLength(1);
  full = true;
  $("commentInput").value = "ثانٍ";
  $("commentForm").fire("submit");
  expect($("commentError").textContent).toContain("ممتلئة");
  expect([$("commentInput").value, added.mock.calls.length]).toEqual(["ثانٍ", 1]);
  vi.unstubAllGlobals();
});

it("لا متابعة أو حفظ أو اسم مختلق: ما لا يدعمه الخادم لا يظهر له زر", () => {
  expect(html).not.toMatch(/متابعة|data-part="(save|follow)"/);
  expect(readFileSync("src/mixcut/mixcut.js", "utf8")).toContain("مقطع من مجتمع VirMix");
});
