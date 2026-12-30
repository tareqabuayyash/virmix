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
    fire: (type) => listeners[type]?.(), ...extra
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

it("حقل نص واحد، بلا عنوان إضافي أو قائمة أنواع، وشارة خصوصية واحدة", () => {
  expect(box.match(/<textarea/g)).toHaveLength(1);
  expect(box).not.toMatch(/<select|<option|type="text"|نقاش/);
  expect(box.match(/class="composer-privacy"/g)).toHaveLength(1);
  expect([...box.matchAll(/<input id="(\w+)" type="file"/g)].map(([, id]) => id)).toEqual(["postImage", "postVideo"]);
  expect(box).toMatch(/maxlength="600"[^]*0 \/ 600[^]*نشر الآن/);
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

it("الفيديو يذهب إلى MixCut وحده، والشارة تتبع من يرى المحتوى", async () => {
  expect(el("composerPrivacy").textContent).toContain("على جهازك فقط");
  await pick("postVideo", VIDEO);
  expect(el("composerPrivacy").textContent).toContain("عام");
  type("وصف");
  el("publishBtn").fire("click");
  await settle();
  expect(publish.mock.calls[0][0]).toMatchObject({ clip: { file: VIDEO }, caption: "وصف" });
  expect(publishPost).not.toHaveBeenCalled();
  expect(el("composerPrivacy").textContent).toContain("على جهازك فقط");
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
  expect(el("attachVideo").hidden).toBe(true);
});
