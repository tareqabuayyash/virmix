import { readFileSync } from "node:fs";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const publish = vi.hoisted(() => vi.fn(async () => {}));
vi.mock("../src/mixcut/publisher.js", async (original) => ({
  ...await original(),
  readClip: async (file) => ({ file }),
  createPublisher: () => ({ publish, stop() {} })
}));
vi.mock("../src/lib/avatar.js", async (original) => ({ ...await original(), preparePostImage: async () => "data:image/jpeg;base64,AA" }));
const { initComposer } = await import("../src/composer.js");
const { fileSize } = await import("../src/lib/text.js");

const html = readFileSync("index.html", "utf8");
const box = html.slice(html.indexOf('id="composer"'), html.indexOf('id="composerStatus"'));

let elements, publishPost, composer;
/** عنصر وهمي بما يستخدمه الصندوق فقط: لا DOM في بيئة الاختبار. */
function fake(extra = {}) {
  const listeners = {};
  return {
    value: "", textContent: "", files: [], dataset: {}, style: { removeProperty() {} }, classList: { toggle() {}, add() {}, remove() {} },
    setAttribute() {}, removeAttribute() {}, toggleAttribute() {}, focus() {}, offsetParent: {},
    addEventListener: (type, listener) => { listeners[type] = listener; },
    fire: (type, event) => listeners[type]?.(event), ...extra
  };
}
const el = (id) => elements[id] ??= fake();
const settle = () => new Promise(resolve => setTimeout(resolve));
const type = (value) => { el("postText").value = value; el("postText").fire("input"); };
async function pick(id, file) {
  el(id).files = [file];
  el(id).fire("change");
  await settle();
}
const PHOTO = { name: "a.jpg", type: "image/jpeg", size: 1000 };
const VIDEO = { name: "a.mp4", type: "video/mp4", size: 1000 };

beforeEach(() => {
  elements = {};
  const emoji = fake({ dataset: { emoji: "🔥" } });
  elements.composer = fake({ querySelectorAll: () => [emoji], emoji });
  elements.postText = fake({
    selectionStart: 0, selectionEnd: 0,
    setRangeText(added, start, end) { this.value = this.value.slice(0, start) + added + this.value.slice(end); }
  });
  vi.stubGlobal("document", { getElementById: el });
  publish.mockClear();
  publishPost = vi.fn();
  composer = initComposer({ toast() {}, publishPost, videoReady: true, onClipReady() {} });
  composer.setAccount({ userId: "u", client: {} });
});
afterEach(() => vi.unstubAllGlobals());

it("حقل نص واحد، بلا عنوان إضافي أو قائمة أنواع أو شارة خصوصية", () => {
  expect(box.match(/<textarea/g)).toHaveLength(1);
  expect(box).not.toMatch(/<select|<option|type="text"|نقاش/);
  expect(box + readFileSync("src/composer.js", "utf8")).not.toMatch(/جهازك فقط|🔒|🌐|privacy/i);
  expect([...box.matchAll(/<input id="(\w+)" type="file"/g)].map(([, id]) => id)).toEqual(["postImage", "postVideo"]);
  expect(box).toMatch(/maxlength="600"[^]*0 \/ 600[^]*نشر الآن/);
});

it("بطاقة واحدة: لا إطار ولا خلفية حول النص أو المرفق أو زري الإرفاق، والأزرار الثلاثة في سطر واحد", () => {
  const css = readFileSync("src/composer.css", "utf8");
  for (const part of [".composer-box", ".attachment", ".attach-btn", ".composer-status"]) {
    const rule = new RegExp(`\\n#composer \\${part}\\{([^}]*)\\}`).exec(css)[1];
    expect(rule, part).not.toMatch(/border:1px|background:var\(--(field|bg|card)\)|box-shadow/);
  }
  const bar = box.slice(box.indexOf('class="composer-bar"'));
  expect([...bar.matchAll(/id="(postImage|attachVideo|postVideo|publishBtn)"/g)].map(([, id]) => id)).toEqual(["postImage", "attachVideo", "postVideo", "publishBtn"]);
  expect(css).toMatch(/#composer\[data-state="open"\]:focus-within\{/);
});

it("الحجم: كيلوبايت للصغير، ولا 0.0 ميغابايت، وللصورة حجم ما سيُحفظ", async () => {
  expect([1, 1000, 43 * 1024, 1023 * 1024, 1024 * 1024, 15.26 * 1024 * 1024].map(fileSize)).toEqual(
    ["1 كيلوبايت", "1 كيلوبايت", "43 كيلوبايت", "1023 كيلوبايت", "1.0 ميغابايت", "15.3 ميغابايت"]);
  expect([0, undefined, NaN, -5].map(fileSize)).toEqual(["", "", "", ""]);
  await pick("postImage", { ...PHOTO, size: 9 * 1024 * 1024 });
  expect(el("attachNote").textContent).toBe("1 كيلوبايت");
  await pick("postVideo", { ...VIDEO, size: 40 * 1024 });
  expect(el("attachNote").textContent).toBe("40 كيلوبايت");
});

it("الخصوصية في الخلفية: لا يرسلها الصندوق، والقاعدة تبدأ كل منشور خاصاً", () => {
  expect(readFileSync("src/composer.js", "utf8") + readFileSync("src/app.js", "utf8").match(/function publishPost[^]*?\n\}/)[0]).not.toMatch(/visibility/);
  expect(readFileSync("supabase/migrations/20270108_post_visibility.sql", "utf8")).toMatch(/visibility[^;]*default 'private'/);
});

const OPEN_ONLY = ["publishBtn", "composerBox", "composerNameRow", "composerClose", "attachVideo"];
const state = () => [elements.composer.dataset.state, el("composerOpen").hidden, ...OPEN_ONLY.map(id => el(id).hidden)];
const COLLAPSED = ["collapsed", false, true, true, true, true, true];
const OPEN = ["open", true, false, false, false, false, false];

it("مطوي افتراضياً: الشريط وزر الصورة فقط، حتى قبل تحميل الكود", () => {
  expect(state()).toEqual(COLLAPSED);
  expect(el("composerOpen").textContent).toBe("بم تفكر؟");
  for (const id of OPEN_ONLY) expect(box).toMatch(new RegExp(`id="${id}"[^>]* hidden>`));
  expect(box).not.toMatch(/id="postImage"[^>]*hidden/);
});

it("النقر أو بدء الكتابة أو اختيار ملف يفتحه، و\"نشر الآن\" يظهر فوراً مغلقاً ثم يُفعَّل", async () => {
  el("composerOpen").fire("keydown", { key: "Tab" });
  el("composerOpen").fire("keydown", { key: "c", ctrlKey: true });
  expect(state()).toEqual(COLLAPSED);
  el("composerOpen").fire("keydown", { key: "م" });
  expect(state()).toEqual(OPEN);
  el("composerClose").fire("click");
  el("composerOpen").fire("click");
  expect([...state(), el("publishBtn").disabled]).toEqual([...OPEN, true]);
  type("نص");
  expect(el("publishBtn").disabled).toBe(false);
  type("");
  el("composerClose").fire("click");
  await pick("postImage", PHOTO);
  expect([...state(), el("attachment").hidden, el("publishBtn").disabled]).toEqual([...OPEN, false, false]);
});

it("الطي والتنقل يبقيان المسودة، والنشر يعيد الشريط فارغاً", async () => {
  el("composerOpen").fire("click");
  type("مسودتي");
  await pick("postImage", PHOTO);
  const slot = { append: vi.fn() };
  composer.moveTo(slot);
  expect(slot.append).toHaveBeenCalledWith(elements.composer);
  expect([el("postText").value, ...state()]).toEqual(["مسودتي", ...OPEN]);
  el("composerClose").fire("click");
  expect([...state(), el("attachment").hidden]).toEqual([...COLLAPSED, true]);
  expect(el("composerOpen").textContent).toBe("مسودة: مسودتي");
  el("composerOpen").fire("click");
  expect([el("postText").value, el("attachment").hidden]).toEqual(["مسودتي", false]);
  el("publishBtn").fire("click");
  expect(publishPost).toHaveBeenCalledWith({ text: "مسودتي", media: "data:image/jpeg;base64,AA" });
  expect([...state(), el("composerOpen").textContent]).toEqual([...COLLAPSED, "بم تفكر؟"]);
});

it("فشل رفع الفيديو يُظهر إعادة المحاولة بالملف نفسه، والمسودة باقية", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  publish.mockRejectedValueOnce(new Error("x"));
  await pick("postVideo", VIDEO);
  type("وصف");
  expect(el("attachRetry").hidden).toBe(true);
  el("publishBtn").fire("click");
  await settle();
  expect([el("attachRetry").hidden, el("postText").value, elements.composer.dataset.state]).toEqual([false, "وصف", "open"]);
  el("attachRetry").fire("click");
  await settle();
  expect(publish).toHaveBeenCalledTimes(2);
  expect([el("attachRetry").hidden, ...state()]).toEqual([true, ...COLLAPSED]);
});

it("سطر الاعتماد والترخيص في أعلى كل ملف مكيّف", () => {
  for (const file of ["src/composer.js", "src/composer.css"]) {
    const top = readFileSync(file, "utf8").slice(0, 250);
    expect(top).toContain("From Uiverse.io by RashadGhzi - https://uiverse.io/RashadGhzi/fat-husky-58");
    expect(top).toContain("MIT License, Copyright (c) RashadGhzi (Md.Rashad)");
  }
});

it("الزر مغلق دون محتوى، والنص والصورة يُحفظان كمنشور", async () => {
  expect(el("publishBtn").disabled).toBe(true);
  type("  ");
  expect(el("publishBtn").disabled).toBe(true);
  type("مرحباً");
  el("publishBtn").fire("click");
  expect(publishPost).toHaveBeenLastCalledWith({ text: "مرحباً", media: "" });
  await pick("postImage", PHOTO);
  el("publishBtn").fire("click");
  expect(publishPost).toHaveBeenLastCalledWith({ text: "", media: "data:image/jpeg;base64,AA" });
  expect(publish).not.toHaveBeenCalled();
  // النوع ثابت في app.js، ولا يختاره المستخدم
  expect(readFileSync("src/app.js", "utf8")).toMatch(/function publishPost\(\{ text, media \}\)[^]*?type: "منشور"/);
});

it("الفيديو يذهب إلى MixCut وحده، والعدّاد يتبدل بين 600 و300", async () => {
  expect(el("charCount").textContent).toBe("0 / 600");
  await pick("postVideo", VIDEO);
  expect(el("charCount").textContent).toBe("0 / 300");
  type("وصف");
  el("publishBtn").fire("click");
  await settle();
  expect(publish.mock.calls[0][0]).toMatchObject({ clip: { file: VIDEO }, caption: "وصف" });
  expect(publishPost).not.toHaveBeenCalled();
  expect(el("charCount").textContent).toBe("0 / 600");
});

it("مرفق واحد: اختيار صورة بعد الفيديو يعيده منشوراً", async () => {
  await pick("postVideo", VIDEO);
  await pick("postImage", PHOTO);
  el("publishBtn").fire("click");
  expect([publishPost.mock.calls.length, publish.mock.calls.length]).toEqual([1, 0]);
});

it("الإيموجي يُضاف مكان المؤشر، ولا يتجاوز 600", () => {
  type("نص");
  elements.composer.emoji.fire("click");
  expect([el("postText").value, el("charCount").textContent]).toEqual(["🔥نص", "4 / 600"]);
  type("ا".repeat(599));
  elements.composer.emoji.fire("click");
  expect(el("postText").value).toHaveLength(599);
});

it("الاسم والصورة: الحرف يبقى حتى تُحمَّل الصورة، وكل حساب يستبدل ما قبله", () => {
  const images = [];
  vi.stubGlobal("Image", class { constructor() { images.push(this); } });
  const avatar = elements.composerAvatar = fake();
  const marks = new Set();
  avatar.classList = { toggle: (name, on) => { if (on) marks.add(name); else marks.delete(name); }, contains: (name) => marks.has(name) };
  composer.setProfile({ name: "طارق", avatarUrl: "https://p.supabase.co/storage/v1/object/public/avatars/a.jpg", letter: "ط" });
  expect([el("composerName").textContent, avatar.textContent, marks.has("has-photo")]).toEqual(["طارق", "ط", false]);
  images[0].onload();
  expect([avatar.textContent, marks.has("has-photo")]).toEqual(["", true]);
  composer.setProfile({ name: "مستخدم", avatarUrl: null, letter: "م" });
  expect([el("composerName").textContent, avatar.textContent, marks.has("has-photo")]).toEqual(["مستخدم", "م", false]);
});

it("الفيديو غير مفعّل: زره مخفي", () => {
  initComposer({ toast() {}, publishPost, videoReady: false, onClipReady() {} });
  el("composerOpen").fire("click");
  expect(el("attachVideo").hidden).toBe(true);
});
