import { readFileSync } from "node:fs";
import { expect, it, vi } from "vitest";
import { createClipActions } from "../src/clipActions.js";
import { createSavedClips } from "../src/lib/savedClips.js";
import { authorAction, captionParts } from "../src/mixcut/mixcut.js";
import { setupSheets } from "../src/mixcut/sheets.js";

const html = readFileSync("mixcut.html", "utf8");
const css = readFileSync("src/mixcut/mixcut.css", "utf8");
const between = (start, end) => html.slice(html.indexOf(start), html.indexOf(end, html.indexOf(start)));

it("شريط التفاعل بترتيبه، والإبلاغ والحظر داخل المزيد وحده", () => {
  const rail = between('class="mixcut-actions"', "</div>");
  expect([...rail.matchAll(/data-part="(like|comment|share|more|save|report|block)"/g)].map(([, part]) => part)).toEqual(["like", "comment", "share", "save", "more"]);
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

it("الكمبيوتر: الفيديو في صف وحده بين الشريط العلوي والوصف، والأزرار 44 بكسل على الأقل داخل المناطق الآمنة", () => {
  expect(css).toMatch(/\.mixcut-frame video\{[^}]*object-fit:cover/);
  expect(css).toMatch(/\.mixcut-frame video\{[^}]*aspect-ratio:9\/16/);
  for (const [part, row] of [["frame", 2], ["tap", 2], ["info", 3]]) expect(css).toMatch(new RegExp(`\\.mixcut-${part}\\{grid-area:${row}/1`));
  expect(css).toMatch(/\.mixcut-card\{[^}]*max-width:calc\(100dvh \* 9 \/ 16\)/);
  // الشريط والوصف على هامش سفلي واحد، فوق المنطقة الآمنة
  expect(css).toMatch(/--mc-bottom:calc\(36px \+ env\(safe-area-inset-bottom\)\)/);
  for (const part of ["info", "actions"]) expect(css).toMatch(new RegExp(`\\.mixcut-${part}\\{[^}]*var\\(--mc-bottom\\)`));
  for (const [, height] of css.matchAll(/grid-auto-rows:(\d+)px/g)) expect(Number(height)).toBeGreaterThanOrEqual(44);
  expect(css).not.toMatch(/#f472b6|#be185d/);
});

it("الهاتف العمودي: الفيديو يملأ الشاشة، والطبقات فوقه بتعتيم، ولا أثر على صفحة النشر", () => {
  const start = css.indexOf("@media(max-width:600px) and (orientation:portrait){");
  const phone = css.slice(start, css.indexOf("\n}", start));
  expect(phone).toContain(".mixcut-card{max-width:none}");
  expect(phone).toContain(".mixcut-frame,.mixcut-tap,.mixcut-error{grid-row:1/-1}");
  expect(phone).toMatch(/\.mixcut-frame video\{position:absolute;inset:0;width:100%;height:100%;aspect-ratio:auto;border-radius:0\}/);
  for (const part of ["mixcut-info", "mixcut:not\\(.publishing\\) \\.mixcut-bar"]) expect(phone).toMatch(new RegExp(`\\.${part}\\{[^}]*linear-gradient`));
  // المناطق الآمنة من القواعد الأساسية: لا تُلغى هنا
  expect(phone).not.toMatch(/padding:|safe-area|--mc-(start|end|bottom)/);
  expect(html).toContain("viewport-fit=cover");
  expect(css).toContain("position:relative;height:100dvh");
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

it("لوحة التعليقات: إغلاق بأيقونة لها اسم، وزر إرسال واحد داخل شريط الحقل، وملاحظة التخزين باقية", () => {
  const sheet = between('data-mixcut="commentsDialog"', "</dialog>");
  expect(sheet).toMatch(/<h2>التعليقات<\/h2>\s*<button class="mixcut-round" data-mixcut="closeComments" type="button" aria-label="إغلاق"><svg/);
  expect(sheet.match(/type="submit"/g)).toHaveLength(1);
  expect(sheet).toContain("تعليقات المقاطع تُحفظ على هذا الجهاز فقط");
  expect(css).toMatch(/\.mixcut-sheet-body\{[^}]*var\(--mc-bottom\)/);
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

it("صاحب المقطع: \"ملفي الشخصي\" لمقاطعي وحدها، و\"متابعة\" لغيري بحالة غير متاحة", () => {
  expect(authorAction({ name: "طارق", linked: true })).toBe("profile");
  expect(authorAction({ name: "مقطع من مجتمع VirMix", linked: false })).toBe("follow");
  expect(authorAction(undefined)).toBeNull();
  const author = between('class="mixcut-author"', "</div>");
  expect(author).toMatch(/data-part="profile" type="button" hidden><span>ملفي الشخصي/);
  expect(author).toMatch(/data-part="follow" type="button" aria-disabled="true" hidden><span>متابعة/);
  // شارة بلا إطار، ومساحة اللمس كاملة
  expect(css).toMatch(/\.mixcut-author button\{[^}]*min-width:44px;min-height:44px[^}]*border:0/);
});

it("ثبات الشريط: كل زر أيقونة واحدة وسطر نص واحد في خلية متساوية", () => {
  const buttons = between('class="mixcut-actions"', "</div>").split("<button").slice(1);
  expect(buttons).toHaveLength(5);
  for (const button of buttons) expect([button.match(/<svg/g).length, button.match(/<span/g).length]).toEqual([1, 1]);
  expect(css).toMatch(/\.mixcut-actions button\{[^}]*grid-template-rows:26px 16px/);
});

it("الحفظ على الجهاز: يبقى، والأحدث أولاً، وله حد، والتالف يُهمل", () => {
  const store = new Map();
  const storage = { getItem: key => store.get(key) ?? null, setItem: (key, value) => void store.set(key, value) };
  const saves = createSavedClips(storage);
  expect([saves.toggle("a"), saves.toggle("b"), saves.has("a")]).toEqual([true, true, true]);
  expect(createSavedClips(storage).ids()).toEqual(["b", "a"]);
  expect([saves.toggle("a"), saves.ids()]).toEqual([false, ["b"]]);
  for (let i = 0; i < 120; i++) saves.toggle(`c${i}`);
  expect([saves.ids().length, saves.ids()[0], saves.has("b")]).toEqual([100, "c119", false]);
  store.set("virmix_saved_clips_v1", "تالف");
  expect(saves.ids()).toEqual([]);
});
