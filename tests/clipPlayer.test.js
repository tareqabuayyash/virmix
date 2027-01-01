import { readFileSync } from "node:fs";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createClipPlayer } from "../src/clipPlayer.js";
import { createSoundPref, SOUND_KEY } from "../src/lib/soundPref.js";

const native = vi.hoisted(() => ({ safari: true, ready: null, fail: null }));
vi.mock("../src/mixcut/stream.js", () => ({
  attach(video, src, fail) {
    native.fail = fail;
    // سفاري يضبط المصدر فوراً، وغيره ينتظر hls.js
    if (native.safari) video.attributes.src = src;
    return { ready: native.safari ? Promise.resolve() : new Promise(resolve => { native.ready = resolve; }), stop: vi.fn() };
  }
}));

let store, sound, videos, buttons, blocked, touch, onPlay, onError, onStart, frame, button, player;
/** اللمسة: الصوت مسموح أثناء معالج النقر المتزامن وحده، كما في سفاري. */
let inTouch;

function element(tag) {
  const listeners = {};
  const el = {
    tag, attributes: {}, hidden: false, paused: true, silent: false, classes: new Set(),
    classList: { toggle: (name, on) => { if (on) el.classes.add(name); else el.classes.delete(name); } },
    setAttribute(name, value) { this.attributes[name] = value; }, getAttribute(name) { return this.attributes[name] ?? null; },
    removeAttribute(name) { delete this.attributes[name]; }, append() {}, prepend() {}, remove() { this.removed = true; }, load() {}, focus() {},
    addEventListener(type, listener) { listeners[type] = listener; }, fire: (type) => listeners[type]?.(),
    // المتصفح يرسل volumechange بعد لحظة من تغيير الكتم، ولو غيّره الكود
    get muted() { return el.silent; }, set muted(value) { if (el.silent !== value) queueMicrotask(() => el.fire("volumechange")); el.silent = value; },
    pause() { this.paused = true; this.fire("pause"); },
    play() {
      if (!this.muted && (blocked || !inTouch)) return Promise.reject(Object.assign(new Error("x"), { name: "NotAllowedError" }));
      this.paused = false;
      return Promise.resolve();
    }
  };
  if (tag === "video") videos.push(el);
  if (tag === "button") buttons.push(el);
  return el;
}
const tap = async (el) => {
  inTouch = true;
  el.fire("click");
  inTouch = false;
  await new Promise(resolve => setTimeout(resolve));
};
const state = () => [videos.at(-1).paused, videos.at(-1).muted, buttons[1].attributes["aria-pressed"], store.get(SOUND_KEY)];

beforeEach(() => {
  native.safari = true;
  store = new Map();
  [videos, buttons, blocked, inTouch] = [[], [], false, false];
  touch = true;
  vi.stubGlobal("document", { createElement: element });
  vi.stubGlobal("matchMedia", () => ({ matches: touch }));
  sound = createSoundPref({ getItem: key => store.get(key) ?? null, setItem: (key, value) => void store.set(key, value) });
  [onPlay, onError, onStart] = [vi.fn(), vi.fn(), vi.fn()];
  frame = element("div");
  button = element("button");
  button.attributes["aria-label"] = "تشغيل المقطع";
});
afterEach(() => vi.unstubAllGlobals());
const make = () => { player = createClipPlayer({ frame, button, urls: { src: "s", poster: "p" }, sound, onStart, onPlay, onError }); };

it("سفاري: أول لمسة تشغّل المقطع بصوته داخل اللمسة نفسها وتحفظ التفضيل", async () => {
  make();
  await tap(button);
  expect(state()).toEqual([false, false, "true", "on"]);
  expect([videos[0].controls, videos[0].playsInline, button.hidden, buttons[1].hidden]).toEqual([false, true, false, false]);
  expect([onStart.mock.calls.length, onPlay.mock.calls.length]).toEqual([1, 1]);
});

it("زر الصوت يكتم ويفتح ويحفظ، دون أن يوقف المقطع", async () => {
  make();
  await tap(button);
  await tap(buttons[1]);
  expect(state()).toEqual([false, true, "false", "off"]);
  await tap(buttons[1]);
  expect(state()).toEqual([false, false, "true", "on"]);
});

it("من كتم الصوت سابقاً يبدأ مقطعه مكتوماً", async () => {
  sound.set(false);
  make();
  await tap(button);
  expect(state()).toEqual([false, true, "false", "off"]);
});

it("سفاري منع الصوت: يعمل مكتوماً والتفضيل باقٍ، ولمسة زر الصوت تفتحه", async () => {
  blocked = true;
  make();
  await tap(button);
  expect(state()).toEqual([false, true, "false", "on"]);
  blocked = false;
  await tap(buttons[1]);
  expect(state()).toEqual([false, false, "true", "on"]);
});

it("اللمسة الثانية توقف، والثالثة تكمل، وتغيير الصوت أثناء الإيقاف لا يشغّله", async () => {
  make();
  await tap(button);
  expect(button.attributes["aria-label"]).toBe("إيقاف المقطع");
  await tap(button);
  expect([videos[0].paused, button.attributes["aria-label"]]).toEqual([true, "تشغيل المقطع"]);
  await tap(buttons[1]);
  expect(state()).toEqual([true, true, "false", "off"]);
  await tap(button);
  expect(state()).toEqual([false, true, "false", "off"]);
});

it("سطح المكتب: أزرار المتصفح باقية، وكتمها يُحفظ في التفضيل نفسه", async () => {
  touch = false;
  make();
  await tap(button);
  expect([videos[0].controls, button.hidden]).toEqual([true, true]);
  videos[0].muted = true;
  await Promise.resolve();
  expect(state()).toEqual([false, true, "false", "off"]);
});

it("فشل المقطع: يعود زر التشغيل برسالة، ولا يبقى زر صوت أو فيديو", async () => {
  make();
  await tap(button);
  native.fail();
  expect([player.video, videos[0].removed, button.hidden, buttons[1].hidden]).toEqual([null, true, false, true]);
  expect(onError.mock.calls.at(-1)[0]).toContain("تعذّر تشغيل المقطع");
});

it("زر V: يفتح الرئيسية كاملة من أعلاها، بمساحة لمس 44", () => {
  const app = readFileSync("src/app.js", "utf8");
  expect(readFileSync("index.html", "utf8")).toMatch(/id="homeBtn" data-tab="الكل"/);
  expect(app).toMatch(/if \(nav\.id === "homeBtn"\) document\.getElementById\("q"\)\.value = queryText = "";\s+search\.set\(queryText\);\s+renderFeed\(\);/);
  expect(app).toMatch(/nav\.matches\("#homeBtn,[^"]*"\)\) scrollTo\(\{ top: 0 \}\)/);
  expect(readFileSync("src/home.css", "utf8")).toMatch(/\.topbar \.brand\{min-width:44px;min-height:44px/);
});
