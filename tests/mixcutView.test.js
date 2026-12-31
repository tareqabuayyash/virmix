import { readFileSync } from "node:fs";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const stop = vi.hoisted(() => vi.fn());
const initMixCut = vi.hoisted(() => vi.fn(() => stop));
vi.mock("../src/mixcut/mixcut.js", () => ({ initMixCut }));
const { createMixcutView } = await import("../src/mixcutView.js");

const app = readFileSync("src/app.js", "utf8");
let covers, dialog, listeners, entries, publishCard, onClose, view;

beforeEach(() => {
  initMixCut.mockClear();
  stop.mockClear();
  listeners = {};
  covers = [];
  entries = [{ tab: "الكل" }];
  dialog = {
    root: null, open: false, setAttribute() {},
    get innerHTML() { return this.root?.innerHTML ?? ""; },
    replaceChildren(root = null) { this.root = root; },
    showModal() { this.open = true; }, close() { this.open = false; },
    addEventListener: (type, listener) => { listeners[type] = listener; },
  };
  // لكل مشغّل بطاقة نشر خاصة به، وpublishCard بطاقة الأحدث
  const createRoot = () => {
    const card = publishCard = { close: { disabled: false }, file: { files: [] }, captionInput: { value: "" } };
    return { innerHTML: "", remove() { covers.splice(covers.indexOf(this), 1); }, querySelector: (selector) => card[/data-publish="(\w+)"/.exec(selector)[1]] };
  };
  vi.stubGlobal("document", { createElement: (tag) => (tag === "dialog" ? dialog : createRoot()), body: { append: (el) => { if (el.className === "mixcut-shield") covers.push(el); } } });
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
  view.setClient({}, "u1");
  for (const write of [(card) => card.file.files.push({}), (card) => { card.captionInput.value = "وصف"; }]) {
    view.open();
    const { root } = dialog;
    const card = publishCard;
    write(card);
    stop.mockClear();
    history.back();
    expect([dialog.open, dialog.root, stop.mock.calls.length]).toEqual([false, null, 0]);
    view.open();
    expect(dialog.root).toBe(root);
    Object.assign(card, { file: { files: [] }, captionInput: { value: "" } });
    history.back();
    expect(stop).toHaveBeenCalledTimes(1);
  }
});

it("مع وجود مسودة، بطاقة مقطع في \"الكل\" تفتح المقطع نفسه، والمسودة تعود من التبويب", () => {
  view.setClient({}, "u1");
  view.open();
  const { root } = dialog;
  publishCard.captionInput.value = "وصف";
  history.back();
  view.open("clip-5");
  expect(dialog.root).not.toBe(root);
  expect(initMixCut.mock.calls.at(-1)[0].startId).toBe("clip-5");
  history.back();
  view.open();
  expect(dialog.root).toBe(root);
});

it("الخروج أو تبديل الحساب يحذف المسودة فوراً، وتجديد الجلسة لا يمسها", () => {
  for (const next of [null, "u2"]) {
    view.setClient({}, "u1");
    view.open();
    const { root } = dialog;
    publishCard.captionInput.value = "خاص";
    history.back();
    view.setClient({}, "u1");
    stop.mockClear();
    view.setClient({}, next);
    expect(stop).toHaveBeenCalledTimes(1);
    view.open();
    expect(dialog.root).not.toBe(root);
    history.back();
  }
  // والعرض مفتوح: يبدأ من جديد للحساب الجديد دون ما كُتب
  view.open();
  const { root } = dialog;
  publishCard.captionInput.value = "خاص";
  view.setClient({}, "u3");
  expect([dialog.open, dialog.root === root, publishCard.captionInput.value]).toEqual([true, false, ""]);
  expect(initMixCut.mock.calls.at(-1)[0].root).toBe(dialog.root);
  expect(app).toContain("mixcutView.setClient(client, account?.userId ?? null)");
});

it("ضغطات متكررة على الرجوع قبل الإغلاق: خطوة واحدة فقط في السجل", () => {
  let pending = 0;
  history.back = () => { pending++; };
  const arrive = () => { entries.pop(); listeners.popstate(); };
  view.setClient({});
  for (let round = 1; round <= 2; round++) {
    view.open();
    press('[data-mixcut="back"]');
    press('[data-mixcut="back"]');
    listeners.cancel({ target: dialog, preventDefault() {} });
    expect(pending).toBe(round);
    arrive();
    expect([dialog.open, entries.length]).toEqual([false, 1]);
  }
});

it("بعد تحديث الصفحة والعرض مفتوح: خطوة قديمة في السجل لا تمنع أول رجوع", () => {
  entries.push({ mixcutView: "من قبل التحديث" });
  view.setClient({});
  view.open();
  press('[data-mixcut="back"]');
  expect([dialog.open, entries.length]).toEqual([false, 2]);
  view.open();
  const ids = entries.map(state => state.mixcutView);
  expect(new Set(ids).size).toBe(ids.length);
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

it("بعد الرجوع بالزر غطاء قصير يستقبل الضغطة الثانية، لا بعد رجوع الهاتف أو Escape", () => {
  vi.useFakeTimers();
  view.setClient({});
  view.open();
  press('[data-mixcut="back"]');
  expect([dialog.open, covers.length]).toEqual([false, 1]);
  vi.advanceTimersByTime(400);
  expect(covers).toHaveLength(0);
  for (const leave of [() => history.back(), () => listeners.cancel({ target: dialog, preventDefault() {} })]) {
    view.open();
    leave();
    expect([dialog.open, covers.length]).toEqual([false, 0]);
  }
  vi.useRealTimers();
  expect(readFileSync("src/mixcut/mixcut.css", "utf8")).toMatch(/\.mixcut-shield\{position:fixed;inset:0;z-index:\d+\}/);
});
