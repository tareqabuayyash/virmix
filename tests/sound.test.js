import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createFeedPreview } from "../src/feedPreview.js";
import { createSoundPref, playWithSound, SOUND_KEY } from "../src/lib/soundPref.js";

const streams = vi.hoisted(() => []);
vi.mock("../src/mixcut/stream.js", () => ({
  playback: () => null,
  attach: (_video, src, fail) => { const stream = { src, fail, ready: Promise.resolve(), stop: vi.fn() }; streams.push(stream); return stream; }
}));

const memory = (values = {}) => {
  const store = new Map(Object.entries(values));
  return { getItem: key => store.get(key) ?? null, setItem: (key, value) => void store.set(key, value) };
};
const denied = () => Object.assign(new Error("x"), { name: "NotAllowedError" });

describe("التفضيل", () => {
  it("مكتوم افتراضياً، ويُحفظ بمفتاح واحد ويبقى بعد إعادة الفتح", () => {
    const storage = memory();
    expect(createSoundPref(storage).on).toBe(false);
    createSoundPref(storage).set(true);
    expect([SOUND_KEY, storage.getItem("virmix_sound_pref"), createSoundPref(storage).on]).toEqual(["virmix_sound_pref", "on", true]);
    expect(createSoundPref(memory({ [SOUND_KEY]: "تالف" })).on).toBe(false);
  });

  it("فتح MixCut يشغّل الصوت ويحفظه، ولا يلغي كتماً اختاره المستخدم", () => {
    const fresh = memory();
    createSoundPref(fresh).requestByOpening();
    expect(fresh.getItem(SOUND_KEY)).toBe("on");
    const quiet = memory({ [SOUND_KEY]: "off" });
    createSoundPref(quiet).requestByOpening();
    expect(quiet.getItem(SOUND_KEY)).toBe("off");
  });

  it("تخزين ممنوع: الاختيار يعمل لهذه الزيارة دون خطأ", () => {
    const blocked = { getItem() { throw new Error("x"); }, setItem() { throw new Error("x"); } };
    const pref = createSoundPref(blocked);
    pref.set(true);
    expect(pref.on).toBe(true);
  });
});

describe("التشغيل", () => {
  const video = (...results) => ({ muted: null, tries: [], play() { this.tries.push(this.muted); const next = results.shift(); return next ? Promise.reject(next) : Promise.resolve(); } });

  it("المنع يعيد المحاولة مكتوماً مرة واحدة، وغيره لا يُعاد", async () => {
    const cases = [
      [[], true, "sound", [false]], [[], false, "muted", [true]],
      [[denied()], true, "blocked", [false, true]], [[denied(), denied()], true, "failed", [false, true]],
      [[denied()], false, "failed", [true]], [[new Error("x")], true, "failed", [false]],
      [[Object.assign(new Error("x"), { name: "AbortError" })], true, "interrupted", [false]]
    ];
    for (const [results, wanted, expected, tries] of cases) {
      const element = video(...results);
      expect([await playWithSound(element, wanted), element.tries]).toEqual([expected, tries]);
    }
  });
});

describe("معاينة الخلاصة", () => {
  let observe, doc, videos, blockSound, preview, storage, sound, watch;

  function element(tag) {
    const listeners = {};
    const el = {
      tag, isConnected: true, hidden: false, muted: false, paused: true, attributes: {}, classes: new Set(),
      classList: { add: name => el.classes.add(name), remove: name => el.classes.delete(name) },
      setAttribute(name, value) { this.attributes[name] = value; }, getAttribute(name) { return this.attributes[name] ?? null; }, removeAttribute() {},
      addEventListener(type, listener) { listeners[type] = listener; }, fire: (type, event) => listeners[type]?.(event),
      append() {}, prepend() {}, remove() { this.removed = true; }, load() {}, pause() { this.paused = true; },
      play() { if (blockSound && !this.muted) return Promise.reject(denied()); this.paused = false; return Promise.resolve(); }
    };
    if (tag === "video") videos.push(el);
    if (tag === "button") doc.buttons.push(el);
    return el;
  }
  const settle = async () => { await vi.advanceTimersByTimeAsync(300); };
  const see = async (...pairs) => { observe(pairs.map(([target, intersectionRatio]) => ({ target, intersectionRatio }))); await settle(); };
  const add = (id) => { const frame = element("div"); preview.add(frame, { urls: { src: id, poster: "" }, id }); return frame; };

  beforeEach(() => {
    vi.useFakeTimers();
    streams.length = 0;
    videos = [];
    blockSound = false;
    const listeners = {};
    doc = { buttons: [], hidden: false, dialog: null, createElement: element, querySelector: () => doc.dialog, addEventListener: (type, listener) => { listeners[type] = listener; }, fire: (type, event) => listeners[type](event) };
    vi.stubGlobal("document", doc);
    vi.stubGlobal("matchMedia", () => ({ matches: false }));
    vi.stubGlobal("IntersectionObserver", class { constructor(callback) { observe = callback; } observe() {} unobserve() {} });
    storage = memory();
    sound = createSoundPref(storage);
    watch = vi.fn();
    preview = createFeedPreview({ sound, watch });
  });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

  it("المقطع الظاهر وحده يعمل مكتوماً، وما خرج من الشاشة يُفرَّغ", async () => {
    const [a, b] = [add("a"), add("b")];
    await see([a, 1], [b, 0.3]);
    expect([videos.length, videos[0].muted, videos[0].paused, doc.buttons[0].hidden, doc.buttons[0].attributes["aria-pressed"]]).toEqual([1, true, false, false, "false"]);
    await see([a, 0.2], [b, 0.9]);
    expect([videos.length, videos[0].removed, streams[0].stop.mock.calls.length, streams[1].src, doc.buttons[0].hidden]).toEqual([2, true, 1, "b", true]);
    expect(watch).not.toHaveBeenCalled();
  });

  it("زر الصوت: يحفظ ويشغّل فوراً، والمقطع التالي يبدأ بالصوت، والكتم يُحفظ", async () => {
    const [a, b] = [add("a"), add("b")];
    await see([a, 1]);
    doc.buttons[0].fire("click");
    await settle();
    expect([videos[0].muted, storage.getItem(SOUND_KEY), doc.buttons[0].attributes["aria-pressed"], watch.mock.calls.length]).toEqual([false, "on", "true", 1]);
    await see([a, 0], [b, 1]);
    expect(videos[1].muted).toBe(false);
    doc.buttons[1].fire("click");
    await settle();
    expect([videos[1].muted, storage.getItem(SOUND_KEY), doc.buttons[1].attributes["aria-pressed"]]).toEqual([true, "off", "false"]);
  });

  it("المتصفح يمنع الصوت: يعمل مكتوماً والتفضيل باقٍ، وأول نقرة تعيد الصوت", async () => {
    sound.set(true);
    blockSound = true;
    await see([add("a"), 1]);
    expect([videos[0].muted, videos[0].paused, storage.getItem(SOUND_KEY), doc.buttons[0].attributes["aria-pressed"]]).toEqual([true, false, "on", "false"]);
    blockSound = false;
    doc.fire("click", { target: { closest: () => null } });
    await settle();
    expect([videos[0].muted, doc.buttons[0].attributes["aria-pressed"]]).toEqual([false, "true"]);
  });

  it("لا معاينة خلف MixCut أو نافذة مفتوحة، ولا لمن يطلب تقليل الحركة", async () => {
    const a = add("a");
    doc.dialog = {};
    await see([a, 1]);
    expect(videos).toHaveLength(0);
    doc.dialog = null;
    doc.fire("close");
    await settle();
    expect(videos).toHaveLength(1);
    preview.suspend();
    await see([a, 1]);
    expect([videos.length, videos[0].removed]).toEqual([1, true]);
    preview.resume();
    await settle();
    expect(videos).toHaveLength(2);
    preview.suspend();
    vi.stubGlobal("matchMedia", () => ({ matches: true }));
    preview.resume();
    await settle();
    expect(videos).toHaveLength(2);
  });
});

it("العرض والخلاصة يتشاركان التفضيل نفسه، ولا كتم مفروض بعد التفاعل", () => {
  const app = readFileSync("src/app.js", "utf8");
  expect(app.match(/createSoundPref\(/g)).toHaveLength(1);
  expect(app).toMatch(/createClips\(\{[^}]*sound\n?\}/);
  expect(app).toMatch(/createMixcutView\(\{[^;]*likes: clips\.likes, sound,/);
  expect(app).toMatch(/preview\.suspend\(\);\s+sound\.requestByOpening\(\);\s+mixcutView\.open/);
  expect(readFileSync("src/mixcut/mixcut.js", "utf8")).not.toMatch(/setMuted|let muted/);
});

it("اللمسة التي تعيد الصوت في MixCut لا توقف الفيديو", () => {
  const code = readFileSync("src/mixcut/mixcut.js", "utf8");
  const tap = code.slice(code.indexOf('part("tap").addEventListener'));
  expect(tap.indexOf("if (soundBlocked(card.video)) return;")).toBeGreaterThan(0);
  expect(tap.indexOf("if (soundBlocked(card.video)) return;")).toBeLessThan(tap.indexOf("card.video.pause()"));
});
