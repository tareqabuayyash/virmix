import { readFileSync } from "node:fs";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const stop = vi.hoisted(() => vi.fn());
const initMixCut = vi.hoisted(() => vi.fn(() => stop));
vi.mock("../src/mixcut/mixcut.js", () => ({ initMixCut }));
const { createMixcutView } = await import("../src/mixcutView.js");

const app = readFileSync("src/app.js", "utf8");
let dialog, listeners, entries, publishCard, onClose, view;

beforeEach(() => {
  initMixCut.mockClear();
  stop.mockClear();
  publishCard = { close: { disabled: false }, file: { files: [] }, captionInput: { value: "" } };
  listeners = {};
  entries = [{ tab: "الكل" }];
  dialog = {
    innerHTML: "", open: false, setAttribute() {},
    showModal() { this.open = true; }, close() { this.open = false; },
    addEventListener: (type, listener) => { listeners[type] = listener; },
    querySelector: (selector) => selector === ".mixcut" ? { root: true } : publishCard[/data-publish="(\w+)"/.exec(selector)[1]]
  };
  vi.stubGlobal("document", { createElement: () => dialog, body: { append() {} } });
  vi.stubGlobal("addEventListener", (type, listener) => { listeners[type] = listener; });
  vi.stubGlobal("history", {
    get state() { return entries.at(-1); },
    pushState: (state) => entries.push(state),
    back() { entries.pop(); listeners.popstate(); }
  });
  onClose = vi.fn();
  view = createMixcutView({ cdnHost: "cdn", watch() {}, onClose });
});
afterEach(() => vi.unstubAllGlobals());

const press = (selector) => listeners.click({ target: { closest: (wanted) => wanted === selector }, preventDefault() {} });

it("الدخول المباشر: مشغّل mixcut.html نفسه بملء الشاشة من أول مقطع، دون مغادرة الصفحة", () => {
  view.setClient({});
  expect(initMixCut).not.toHaveBeenCalled();
  view.open();
  expect(dialog.open).toBe(true);
  expect(dialog.innerHTML).toMatch(/data-mixcut="back"[^]*data-mixcut="feed"[^]*data-part="retry"/);
  expect(dialog.innerHTML).not.toMatch(/<main|<script|فتح الصفحة/);
  expect(initMixCut.mock.calls[0][0]).toMatchObject({ cdnHost: "cdn", startId: null });
});

it("من بطاقة مقطع: يبدأ من المقطع نفسه", () => {
  view.setClient({});
  view.open("clip-7");
  expect(initMixCut.mock.calls[0][0].startId).toBe("clip-7");
});

it("فُتح قبل وصول الاتصال: يبدأ عند وصوله، مرة واحدة", () => {
  view.open();
  expect(initMixCut).not.toHaveBeenCalled();
  view.setClient({});
  view.setClient({});
  expect(initMixCut).toHaveBeenCalledTimes(1);
});

it("زر الرجوع ورجوع الهاتف وEscape: كلها تغلق العرض دون خطوة زائدة في السجل", () => {
  view.setClient({});
  const ways = [
    () => press('[data-mixcut="back"]'),
    () => history.back(),
    () => listeners.cancel({ target: dialog, preventDefault() {} })
  ];
  for (const leave of ways) {
    view.open();
    leave();
    expect([dialog.open, entries.length, dialog.innerHTML]).toEqual([false, 1, ""]);
  }
  expect(stop).toHaveBeenCalledTimes(3);
  // إلغاء نافذة الإبلاغ داخل العرض لا يغلقه
  view.open();
  listeners.cancel({ target: {}, preventDefault() {} });
  expect(dialog.open).toBe(true);
});

it("الخلاصة تُحدَّث فقط إن نُشر مقطع أو أُخفي، والرفع الجاري لا يُلغى بالرجوع", () => {
  view.setClient({});
  view.open();
  history.back();
  expect(onClose).toHaveBeenLastCalledWith(false);
  view.open();
  initMixCut.mock.calls.at(-1)[0].onChange();
  publishCard.close.disabled = true;
  stop.mockClear();
  history.back();
  expect(onClose).toHaveBeenLastCalledWith(true);
  expect(stop).not.toHaveBeenCalled();
  const started = initMixCut.mock.calls.length;
  view.open();
  expect(initMixCut).toHaveBeenCalledTimes(started);
});

it("مسودة نشر المقطع: ملف أو وصف لم يُنشر يبقى بعد الرجوع، والفارغة تُغلق", () => {
  view.setClient({});
  for (const draft of [{ file: { files: [{}] } }, { captionInput: { value: "وصف" } }]) {
    view.open();
    const empty = publishCard;
    publishCard = { ...empty, ...draft };
    stop.mockClear();
    history.back();
    expect([dialog.open, stop.mock.calls.length, dialog.innerHTML !== ""]).toEqual([false, 0, true]);
    publishCard = empty;
    view.open();
    history.back();
    expect([stop.mock.calls.length, dialog.innerHTML]).toEqual([1, ""]);
  }
});

it("الملف الشخصي يُفتح بعد إغلاق العرض، لا فوقه", () => {
  const onProfile = vi.fn(() => expect(dialog.open).toBe(false));
  view = createMixcutView({ cdnHost: "cdn", onClose, onProfile });
  view.setClient({});
  view.open();
  initMixCut.mock.calls.at(-1)[0].onProfile();
  expect([onProfile.mock.calls.length, entries.length]).toEqual([1, 1]);
  view.open();
  history.back();
  expect(onProfile).toHaveBeenCalledTimes(1);
});

it("تبويب MixCut يفتح العرض دون تبديل التبويب الحالي، ولا بطاقة وسيطة", () => {
  expect(app + readFileSync("index.html", "utf8")).not.toMatch(/>فتح الصفحة<|تصفّح المقاطع ملء الشاشة/);
  const handler = app.slice(app.indexOf('closest("[data-tab]")'));
  expect(handler.indexOf("return openMixcut()")).toBeGreaterThan(0);
  expect(handler.indexOf("return openMixcut()")).toBeLessThan(handler.indexOf("activeTab = nav.dataset.tab"));
});

it("العرض: أزرار 44 بكسل على الأقل، واللون العنابي، وتمرير عمودي", () => {
  const css = readFileSync("src/mixcut/mixcut.css", "utf8");
  expect(css).toMatch(/\.mixcut-round\{[^}]*width:44px;height:44px/);
  expect(css).toContain("--mc-acc:#80143e");
  expect(css).toMatch(/\.mixcut-feed\{[^}]*overflow-y:auto;scroll-snap-type:y mandatory/);
});
