import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createRankedFeed } from "../src/lib/rankedFeed.js";
import { createWatchEvents, FLUSH_AT, FLUSH_MS } from "../src/lib/watchEvents.js";
import { createFeed } from "../src/mixcut/core.js";

const clips = (...ids) => ids.map((id, i) => ({ id, created_at: new Date(Date.UTC(2027, 0, 1, 0, -i)).toISOString() }));
const fail = (status) => Object.assign(new Error("x"), { status });

describe("التغذية المرتبة والعودة الآمنة", () => {
  /** ranked: صفحات أو أخطاء بالترتيب. */
  function server(ranked, newest = clips("n1", "n2", "a")) {
    return vi.fn(async (name, args) => {
      if (name === "mixcut_feed") {
        const from = args.p_before_id ? newest.findIndex(({ id }) => id === args.p_before_id) + 1 : 0;
        return newest.slice(from, from + args.p_limit);
      }
      const next = ranked.shift() ?? [];
      if (next instanceof Error) throw next;
      return next;
    });
  }
  const names = (rpc) => rpc.mock.calls.map(([name]) => name);
  const ids = (page) => page.map(({ id }) => id);

  it("ترسل ما ظهر بترتيبه، والبداية الجديدة تنساه", async () => {
    const rpc = server([clips("a", "b"), clips("c"), clips("d")]);
    const feed = createRankedFeed(rpc);
    await feed(null, 2);
    await feed({ id: "b" }, 2);
    await feed(null, 2);
    expect(rpc.mock.calls.map(([, { p_shown: shown }]) => shown)).toEqual([[], ["a", "b"], []]);
  });

  it("قبل الهجرة أو عند إيقافها: الأحدث أولاً، ولا سؤال ثانٍ عن المرتبة", async () => {
    const rpc = server([fail(404)]);
    const feed = createRankedFeed(rpc);
    const pages = createFeed(feed, 2);
    expect([ids(await pages.next()), ids(await pages.next()), pages.done]).toEqual([["n1", "n2"], ["a"], true]);
    await feed(null, 2);
    expect(names(rpc)).toEqual(["get_mixcut_feed_v1", "mixcut_feed", "mixcut_feed", "mixcut_feed"]);
  });

  it("عطل في منتصف القائمة تكمله الزمنية دون تكرار، والتحديث يعود إلى المرتبة", async () => {
    const rpc = server([clips("a", "b"), fail(500), clips("a")]);
    const feed = createRankedFeed(rpc);
    const pages = createFeed(feed, 2);
    const shown = [];
    for (let i = 0; i < 3; i++) shown.push(...ids(await pages.next()));
    expect(shown).toEqual(["a", "b", "n1", "n2"]);
    await feed(null, 2);
    expect(names(rpc).at(-1)).toBe("get_mixcut_feed_v1");
  });

  it("دون اتصال أو بجلسة منتهية يظهر الخطأ كما كان", async () => {
    for (const status of [0, 401]) {
      const rpc = server([fail(status)]);
      await expect(createRankedFeed(rpc)(null, 2)).rejects.toMatchObject({ status });
      expect(rpc).toHaveBeenCalledTimes(1);
    }
  });

  it("تنتهي عند حد الخادم بدل رفضه", async () => {
    const rpc = vi.fn(async (_name, { p_shown: shown }) => clips(...Array.from({ length: 20 }, (_, i) => `c${shown.length + i}`)));
    const pages = createFeed(createRankedFeed(rpc), 20);
    while (!pages.done) await pages.next();
    expect(rpc).toHaveBeenCalledTimes(15);
  });
});

describe("تجميع أحداث المشاهدة", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });
  function fakeVideo() {
    const video = Object.assign(new EventTarget(), { currentTime: 0, paused: false, seeking: false, ended: false });
    video.tick = (time) => { video.currentTime = time; video.dispatchEvent(new Event("timeupdate")); };
    video.playTo = (end) => { while (video.currentTime < end) video.tick(video.currentTime + 0.25); };
    return video;
  }
  function setup(send = vi.fn(async () => {})) {
    const doc = Object.assign(new EventTarget(), { hidden: false });
    const events = createWatchEvents({ send, doc });
    return {
      send, events, hide() { doc.hidden = true; doc.dispatchEvent(new Event("visibilitychange")); },
      play(id, seconds, { stop = true } = {}) {
        const video = fakeVideo();
        events.watch(video, id);
        video.tick(0);
        video.playTo(seconds);
        video.paused = stop;
        return video;
      }
    };
  }
  const later = (ms = FLUSH_MS) => vi.advanceTimersByTimeAsync(ms);

  it("طلب واحد لعدة مقاطع، ولا طلب دون جديد", async () => {
    const { send, events, play } = setup();
    play("a", 5);
    play("b", 1);
    events.mark("a", "saved");
    events.mark("a", "saved");
    expect(send).not.toHaveBeenCalled();
    await later();
    expect(send.mock.calls).toEqual([[[{ id: "a", watch_ms: 5000, saved: true }, { id: "b", watch_ms: 1000 }]]]);
    await later(FLUSH_MS * 10);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("المقطع العامل لا يُسجَّل تخطياً، وإخفاء الصفحة يرسله، والإعادة تُجمع والقفز لا", async () => {
    const { send, play, hide } = setup();
    const video = play("a", 1, { stop: false });
    await later();
    expect(send).not.toHaveBeenCalled();
    video.tick(0);
    video.playTo(2);
    video.tick(15);
    hide();
    expect(send.mock.calls[0][0]).toEqual([{ id: "a", watch_ms: 3000 }]);
  });

  it("مرور سريع قبل التشغيل لا يُرسل، وعشرة مقاطع تُرسل فوراً", async () => {
    const { send, play } = setup();
    play("none", 0);
    for (let i = 0; i < FLUSH_AT - 1; i++) play(`c${i}`, 1);
    expect(send).not.toHaveBeenCalled();
    setTimeout(() => {}, 0);
    play("last", 1);
    play("extra", 1);
    await later(0);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][0].map(({ id }) => id)).not.toContain("none");
  });

  it("الانقطاع يعيد الدفعة، وغياب الهجرة يوقف الجمع، والخروج لا يرسل شيئاً", async () => {
    const send = vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValue();
    const first = setup(send);
    first.play("a", 5);
    await later();
    await later();
    expect(send.mock.calls.map(([[event]]) => event.id)).toEqual(["a", "a"]);
    const missing = setup(vi.fn(async () => { throw Object.assign(new Error("x"), { missing: true }); }));
    missing.play("a", 5);
    await later();
    missing.play("b", 5);
    await later(FLUSH_MS * 3);
    expect(missing.send).toHaveBeenCalledTimes(1);
    const left = setup();
    left.play("a", 5);
    left.events.stop();
    left.hide();
    await later();
    expect(left.send).not.toHaveBeenCalled();
  });
});
