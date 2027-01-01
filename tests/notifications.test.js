import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createPoller, IDLE_MS, MAX_POLL_MS, POLL_MS } from "../src/lib/poller.js";
import { createSeenChats } from "../src/lib/seenChats.js";
import { incomingRequests, liveEvents, panelHtml } from "../src/notifications.js";

const read = (path) => readFileSync(path, "utf8");

describe("السؤال الدوري", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });
  function setup(run = vi.fn(async () => {})) {
    const doc = Object.assign(new EventTarget(), { hidden: false });
    const win = Object.assign(new EventTarget(), { navigator: { onLine: true } });
    const poller = createPoller({ run, doc, win, random: () => 0.5 });
    const fire = (target, type, change) => { Object.assign(...change); target.dispatchEvent(new Event(type)); };
    return {
      run, poller, touch: () => doc.dispatchEvent(new Event("pointerdown")),
      show: (on) => fire(doc, "visibilitychange", [doc, { hidden: !on }]),
      net: (on) => fire(win, on ? "online" : "offline", [win.navigator, { onLine: on }])
    };
  }

  it("كل 45 ثانية، ولا شيء قبل البدء أو بعد الخروج", async () => {
    const { run, poller } = setup();
    await vi.advanceTimersByTimeAsync(POLL_MS * 3);
    expect(run).toHaveBeenCalledTimes(0);
    await poller.start();
    await vi.advanceTimersByTimeAsync(POLL_MS * 2);
    expect(run).toHaveBeenCalledTimes(3);
    poller.stop();
    await vi.advanceTimersByTimeAsync(POLL_MS * 5);
    expect(run).toHaveBeenCalledTimes(3);
  });

  it("يتوقف في الخلفية، ويسأل مرة عند العودة، وعودة سريعة لا تكرر", async () => {
    const { run, poller, show } = setup();
    await poller.start();
    show(false);
    await vi.advanceTimersByTimeAsync(POLL_MS * 20);
    expect(run).toHaveBeenCalledTimes(1);
    show(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(run).toHaveBeenCalledTimes(2);
    show(false);
    show(true);
    await vi.advanceTimersByTimeAsync(1000);
    expect(run).toHaveBeenCalledTimes(2);
  });

  it("الفشل يباعد المحاولات حتى 10 دقائق، والنجاح يعيدها", async () => {
    let broken = true;
    const { run, poller, touch } = setup(vi.fn(async () => { if (broken) throw new Error("x"); }));
    await poller.start();
    const gaps = [];
    for (let last = Date.now(); gaps.length < 6;) {
      const calls = run.mock.calls.length;
      while (run.mock.calls.length === calls) {
        touch();
        await vi.advanceTimersByTimeAsync(5000);
      }
      gaps.push(Date.now() - last);
      last = Date.now();
    }
    expect(gaps).toEqual([90000, 180000, 360000, MAX_POLL_MS, MAX_POLL_MS, MAX_POLL_MS]);
    broken = false;
    await poller.now();
    const calls = run.mock.calls.length;
    await vi.advanceTimersByTimeAsync(POLL_MS);
    expect(run).toHaveBeenCalledTimes(calls + 1);
  });

  it("دون إنترنت لا سؤال، ومع عودته فوراً", async () => {
    const { run, poller, net } = setup();
    await poller.start();
    net(false);
    await vi.advanceTimersByTimeAsync(POLL_MS * 4);
    expect(run).toHaveBeenCalledTimes(1);
    net(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(run).toHaveBeenCalledTimes(2);
  });

  it("مستخدم ترك الصفحة مفتوحة: يتوقف بعد 10 دقائق، ويعود مع أول لمسة", async () => {
    const { run, poller, touch } = setup();
    await poller.start();
    await vi.advanceTimersByTimeAsync(IDLE_MS * 3);
    const calls = run.mock.calls.length;
    expect(calls).toBeLessThan(IDLE_MS / POLL_MS + 2);
    await vi.advanceTimersByTimeAsync(IDLE_MS);
    expect(run).toHaveBeenCalledTimes(calls);
    touch();
    await vi.advanceTimersByTimeAsync(0);
    expect(run).toHaveBeenCalledTimes(calls + 1);
  });

  it("طلب واحد في كل وقت مهما تكرر الضغط", async () => {
    let release;
    const { run, poller } = setup(vi.fn(() => new Promise(resolve => { release = resolve; })));
    const asks = [poller.now(), poller.now(), poller.now()];
    release();
    expect(await Promise.all(asks)).toEqual([true, true, true]);
    expect(run).toHaveBeenCalledTimes(1);
  });
});

describe("الأحداث", () => {
  const row = (kind, ref, extra) => ({ kind, ref, display_name: "ليلى", avatar_url: null, happened_at: "2027-01-01T10:00:00Z", ...extra });
  const client = (reply) => ({ rpc: vi.fn(() => ({ abortSignal: async () => reply })) });

  it("سطر واحد لكل حدث، وصورة خارجية تُهمل، وقبل الهجرة null لا خطأ", async () => {
    const events = await liveEvents(client({ data: [row("message", "c"), row("message", "c"), row("request", "k", { avatar_url: "https://track.test/x.png", display_name: " " })] }));
    expect(events.map(({ kind, ref, name, avatarUrl }) => [kind, ref, name, avatarUrl])).toEqual([["message", "c", "ليلى", null], ["request", "k", "مستخدم", null]]);
    expect(await liveEvents(client({ error: { code: "PGRST202" } }))).toBeNull();
    await expect(liveEvents(client({ error: { message: "x" } }))).rejects.toThrow("x");
    expect(read("supabase/migrations/20270118_live_notifications.sql")).toContain("create or replace function public.my_notifications()");
  });

  it("قبل الهجرة: الطلبات الواردة وحدها، وتعذّر الأسماء لا يخفيها", async () => {
    const filters = [];
    const query = { select: () => query, eq: (...args) => { filters.push(args); return query; }, order: () => query, limit: () => query, abortSignal: async () => ({ data: [{ requester_id: "a" }] }) };
    expect(await incomingRequests({ from: () => query, rpc: () => ({ abortSignal: async () => { throw new Error("x"); } }) }, "me")).toEqual([{ kind: "request", ref: "a", name: "مستخدم", avatarUrl: null }]);
    expect(filters).toEqual([["addressee_id", "me"], ["status", "pending"]]);
  });

  it("التجميع: 3 محادثات ثم سطر، وقبولان ثم سطر، والاسم مهرَّب", () => {
    const many = (kind, count) => Array.from({ length: count }, (_, i) => ({ kind, ref: `${kind}${i}`, name: "ليلى" }));
    const html = panelHtml({ messages: many("message", 8), requests: many("request", 2), accepted: many("accepted", 4) });
    expect(html.match(/data-notify="chat"/g)).toHaveLength(3);
    expect(html).toContain("5 محادثات أخرى فيها جديد");
    expect(html.match(/data-notify="accept"/g)).toHaveLength(2);
    expect(html).toContain("وشخصان آخران قبلا طلب صداقتك");
    expect(panelHtml({})).toContain("لا إشعارات جديدة");
    expect(panelHtml({ requests: [{ kind: "request", ref: "a", name: "<b>x</b>" }] })).not.toContain("<b>x");
    expect(panelHtml({ requests: many("request", 1), linked: false })).not.toContain("data-profile-key");
  });

  it("علامة القراءة على الجهاز وحده، ولا ترجع إلى الوراء", () => {
    const store = new Map();
    const storage = { getItem: k => store.get(k) ?? null, setItem: (k, v) => void store.set(k, v), removeItem: k => void store.delete(k) };
    const seen = createSeenChats(storage, "me");
    expect(seen.isNew("c", "2027-01-01T10:00:00Z")).toBe(true);
    seen.mark("c", "2027-01-01T10:00:00Z");
    seen.mark("c", "2026-01-01T10:00:00Z");
    expect([seen.isNew("c", "2027-01-01T10:00:00+00:00"), seen.isNew("c", "2027-01-01T10:00:01Z")]).toEqual([false, true]);
  });

  it("داخل المنصة فقط: لا Realtime ولا Push ولا صوت", () => {
    const code = ["src/notifications.js", "src/lib/poller.js", "src/lib/seenChats.js", "public/sw.js"].map(read).join("\n");
    expect(code).not.toMatch(/\.channel\(|\.subscribe\(|new Notification\(|requestPermission|pushManager|addEventListener\("push"|new Audio|setInterval/);
  });
});
