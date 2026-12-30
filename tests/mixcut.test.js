import { readFileSync } from "node:fs";
import { expect, it, vi } from "vitest";
import { createApi } from "../src/mixcut/api.js";
import { readMixcutConfig } from "../src/lib/config.js";
import {
  backoffMs, checkFile, checkVideo, createFeed, createLike, createPoller, mixcutError, pendingClips, sharedId, shareUrl, windowState, withRetry
} from "../src/mixcut/core.js";
import { createPublisher, uploadMessage } from "../src/mixcut/publisher.js";
import { playback } from "../src/mixcut/stream.js";
import { createUpload, newKey } from "../src/mixcut/upload.js";

const noSleep = { sleep: async () => {} };

it.each([
  [{ name: "a.mp4", type: "video/mp4", size: 10 }, null],
  [{ name: "a.WEBM", type: "", size: 10 }, null],
  [{ name: "a.webm", type: "video/webm;codecs=vp9", size: 10 }, null],
  [{ name: "a.mov", type: "video/quicktime", size: 10 }, null],
  [{ name: "a.MOV", type: "", size: 10 }, null],
  [{ name: "a.avi", type: "video/x-msvideo", size: 10 }, "invalid_type"],
  [{ name: "a.mp4", type: "video/mp4", size: 0 }, "invalid_size"],
  [{ name: "a.mp4", type: "video/mp4", size: 101 * 1024 * 1024 }, "invalid_size"]
])("checkFile: %j", (file, expected) => expect(checkFile(file)).toBe(expected));

it.each([
  [{ duration: 20, width: 1080, height: 1920 }, null],
  [{ duration: 30.4, width: 720, height: 1280 }, null],
  [{ duration: 14, width: 720, height: 1280 }, "invalid_duration"],
  [{ duration: 31, width: 720, height: 1280 }, "invalid_duration"],
  [{ duration: Infinity, width: 720, height: 1280 }, "unreadable"],
  [{ duration: 20, width: 1920, height: 1080 }, "invalid_ratio"]
])("checkVideo: %j", (video, expected) => expect(checkVideo(video)).toBe(expected));

it("إعادة المحاولة للأعطال المؤقتة فقط", async () => {
  const flaky = vi.fn().mockRejectedValueOnce(mixcutError("x", 0)).mockRejectedValueOnce(mixcutError("x", 503)).mockResolvedValue("ok");
  expect(await withRetry(flaky, noSleep)).toBe("ok");
  for (const status of [400, 401, 429]) {
    const task = vi.fn().mockRejectedValue(mixcutError("x", status));
    await expect(withRetry(task, noSleep)).rejects.toMatchObject({ status });
    expect(task).toHaveBeenCalledTimes(1);
  }
  expect([0, 1, 9].map(n => backoffMs(n, () => 1))).toEqual([500, 1000, 8000]);
});

it("التصفح بالمؤشر دون تكرار أو جلب مزدوج", async () => {
  const row = (n) => ({ id: `m${n}`, created_at: `t${n}` });
  const fetchPage = vi.fn()
    .mockResolvedValueOnce([row(5), row(4)])
    .mockResolvedValueOnce([row(4), row(3)])
    .mockResolvedValueOnce([row(2)]);
  const feed = createFeed(fetchPage, 2);
  expect(feed.unique([row(4)])).toHaveLength(1);
  const [first, second] = await Promise.all([feed.next(), feed.next()]);
  expect([first, second]).toEqual([[row(5)], []]);
  expect(await feed.next()).toEqual([row(3)]);
  expect(fetchPage).toHaveBeenLastCalledWith({ createdAt: "t4", id: "m4" }, 2);
  expect(await feed.next()).toEqual([row(2)]);
  expect(feed.done).toBe(true);
  await feed.next();
  expect(fetchPage).toHaveBeenCalledTimes(3);
});

it("فشل الجلب لا يحرّك المؤشر", async () => {
  const fetchPage = vi.fn().mockRejectedValueOnce(mixcutError("x")).mockResolvedValueOnce([]);
  const feed = createFeed(fetchPage);
  await expect(feed.next()).rejects.toThrow();
  await feed.next();
  expect(fetchPage.mock.calls.map(([cursor]) => cursor)).toEqual([null, null]);
});

it("نافذة الذاكرة", () => {
  expect([3, 4, 5, 6, 7].map(i => windowState(i, 5))).toEqual(["far", "near", "active", "near", "far"]);
});

it("الإعجاب يظهر فوراً ويتراجع عند الفشل", async () => {
  const states = [];
  const like = createLike({ liked: false, count: 7 }, async () => { throw mixcutError("x"); }, (s, e) => states.push([s.liked, s.count, Boolean(e)]));
  await like.toggle();
  expect(states).toEqual([[true, 8, false], [false, 7, true]]);
});

it("الضغط السريع يُدمج وينتهي بآخر حالة مطلوبة", async () => {
  const send = vi.fn(async (liked) => ({ liked, likes_count: liked ? 8 : 7 }));
  let last;
  const like = createLike({ liked: false, count: 7 }, send, (s) => { last = s; });
  await Promise.all([like.toggle(), like.toggle(), like.toggle()]);
  expect(last).toEqual({ liked: true, count: 8 });
  expect(send).toHaveBeenCalledTimes(1);
});

it("روابط المشاركة والتشغيل", () => {
  const id = "00000000-0000-4000-8000-000000000001";
  const url = shareUrl(id, "https://example.com/virmix/mixcut.html?v=old#x");
  expect(url).toBe(`https://example.com/virmix/mixcut.html?v=${id}`);
  expect(sharedId(new URL(url).search)).toBe(id);
  expect(sharedId("?v=<script>")).toBeNull();
  const clip = { provider: "cloudflare", video_ref: "0123456789abcdef0123456789abcdef" };
  expect(playback(clip, "customer-x1.cloudflarestream.com")).toEqual({
    src: "https://customer-x1.cloudflarestream.com/0123456789abcdef0123456789abcdef/manifest/video.m3u8",
    poster: "https://customer-x1.cloudflarestream.com/0123456789abcdef0123456789abcdef/thumbnails/thumbnail.jpg?height=640"
  });
  for (const change of [{ provider: "bunny" }, { video_ref: "../x" }, { video_ref: null }]) {
    expect(playback({ ...clip, ...change }, "cdn.example.com")).toBeNull();
  }
});

it("إعداد MixCut مستقل عن إيقاف الرسائل", () => {
  const env = {
    SUPABASE_URL: "https://example.supabase.co", SUPABASE_ANON_KEY: "sb_publishable_mock",
    ENABLE_MESSAGING_PULL: "false", MIXCUT_CDN_HOST: "customer-mock1.cloudflarestream.com"
  };
  expect(readMixcutConfig(env).cdnHost).toBe("customer-mock1.cloudflarestream.com");
  expect(readMixcutConfig({ ...env, MIXCUT_CDN_HOST: "" })).toBeNull();
  expect(readMixcutConfig(undefined)).toBeNull();
  expect(readMixcutConfig({ ...env, MIXCUT_CDN_HOST: "https://customer-mock1.cloudflarestream.com/" }).cdnHost).toBe("customer-mock1.cloudflarestream.com");
  // قيمة المصدر السابق لا توقف نشر الموقع
  expect(readMixcutConfig({ ...env, MIXCUT_CDN_HOST: "vz-mock.b-cdn.net" })).toBeNull();
  expect(() => readMixcutConfig({ ...env, MIXCUT_CDN_HOST: "https://x.net/a" })).toThrow("host name");
});

it("الإبلاغ والحظر يستدعيان دالتي قاعدة البيانات، ورمز الخطأ يصل إلى الواجهة", async () => {
  const rpc = vi.fn(() => ({ abortSignal: async () => ({ data: null, error: null, status: 204 }) }));
  const api = createApi({ rpc });
  await api.report("m1", "spam");
  await api.block("m1");
  expect(rpc.mock.calls).toEqual([
    ["report_mixcut", { p_mixcut_id: "m1", p_reason: "spam" }],
    ["block_mixcut_creator", { p_mixcut_id: "m1" }]
  ]);
  rpc.mockReturnValue({ abortSignal: async () => ({ error: { message: "own_content" }, status: 400 }) });
  await expect(api.report("m1", "spam")).rejects.toMatchObject({ code: "own_content", status: 400 });
});

it("هجرة الإشراف: معاملة واحدة، لا تمس غير MixCut، والعرض العام لا يعرض إلا ready", () => {
  const code = readFileSync("supabase/migrations/20270101_mixcut_moderation.sql", "utf8").replace(/--.*$/gm, "").trim();
  expect(code.startsWith("begin;") && code.endsWith("commit;")).toBe(true);
  expect(code).not.toMatch(/public\.(messages|conversations|profiles|user_blocks)|storage\.|block_user/);
  expect(code.match(/(insert into|update|delete from|alter table) public\.\w+/g)
    .every(target => /public\.(mixcuts|webhook_events)$/.test(target))).toBe(true);
  const schema = readFileSync("supabase/migrations/20261226_mixcut_schema.sql", "utf8");
  expect(schema).toContain("using (status = 'ready')");
  expect(schema).toContain("where m.status = 'ready'");
});

it("كل عنصر تطلبه نافذتا الإبلاغ والحظر موجود في الصفحة", () => {
  const html = readFileSync("mixcut.html", "utf8");
  const code = ["moderation", "mixcut", "sheets"].map(name => readFileSync(`src/mixcut/${name}.js`, "utf8")).join("");
  for (const [, name] of code.matchAll(/\$\("(\w+)"\)/g)) expect(html).toContain(`data-mixcut="${name}"`);
  const publish = readFileSync("src/mixcut/publish.js", "utf8");
  for (const [, name] of publish.matchAll(/\$\("(\w+)"\)/g)) expect(publish).toContain(`data-publish="${name}"`);
  for (const [, name] of code.matchAll(/part\("(\w+)"\)/g)) expect(html).toContain(`data-part="${name}"`);
});

it("مفتاح الرفع صالح دون crypto.randomUUID، كما في موقع مفتوح عبر http", () => {
  const V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
  const insecure = { getRandomValues: (bytes) => crypto.getRandomValues(bytes) };
  const keys = Array.from({ length: 50 }, () => newKey(insecure));
  for (const key of [...keys, newKey()]) expect(key).toMatch(V4);
  expect(new Set(keys).size).toBe(50);
});

it("فشل بدء الرفع يصل كخطأ وعد، وإعادة المحاولة تستخدم المفتاح نفسه", async () => {
  const uploadIntent = vi.fn(async () => { throw mixcutError("internal", 503); });
  const upload = createUpload({ file: { name: "a.mp4", type: "video/mp4", size: 5 }, durationSec: 20, caption: "", api: { uploadIntent } });
  await expect(upload.start()).rejects.toMatchObject({ status: 503 });
  await expect(upload.start()).rejects.toMatchObject({ status: 503 });
  const keys = uploadIntent.mock.calls.map(([body]) => body.idempotencyKey);
  expect(keys[0]).toBeTruthy();
  expect(keys[0]).toBe(keys[1]);
});

it("اختيار الفيديو لا يعتمد على تحميل كود لاحق، قد يُحذف مع نشر جديد", () => {
  for (const file of ["src/composer.js", "src/mixcut/publisher.js"]) expect(readFileSync(file, "utf8")).not.toMatch(/import\(/);
});

it("أداة الرفع لم تُحمَّل: سبب واضح، ولا يُحجز مقطع على الخادم", async () => {
  vi.doMock("tus-js-client", () => { throw new Error("404"); });
  const uploadIntent = vi.fn();
  const upload = createUpload({ file: { name: "a.mp4", type: "video/mp4", size: 5 }, durationSec: 20, caption: "", api: { uploadIntent } });
  const error = await upload.start().catch(each => each);
  vi.doUnmock("tus-js-client");
  expect(error.code).toBe("uploader_missing");
  expect(uploadMessage(error, true)).toContain("حدّث الصفحة");
  expect(uploadIntent).not.toHaveBeenCalled();
});

it("بعد فشل: الملف نفسه يكمل رفعه، والملف الجديد لا يرث رفع السابق", async () => {
  vi.stubGlobal("document", { addEventListener() {} });
  vi.stubGlobal("addEventListener", () => {});
  vi.stubGlobal("removeEventListener", () => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  const uploadIntent = vi.fn(async () => { throw mixcutError("provider_error", 502); });
  const publisher = createPublisher({ api: { uploadIntent }, onResult() {} });
  const clip = (name, size) => ({ file: { name, type: "video/mp4", size }, durationSec: 20 });
  const first = clip("a.mp4", 5);
  for (const [each, caption] of [[first, "x"], [first, "x"], [clip("b.mp4", 9), "x"], [first, "y"]]) {
    await expect(publisher.publish({ clip: each, caption, onProgress() {} })).rejects.toMatchObject({ code: "provider_error" });
  }
  vi.unstubAllGlobals();
  const sent = uploadIntent.mock.calls.map(([body]) => body);
  expect(sent.map(({ sizeBytes }) => sizeBytes)).toEqual([5, 5, 9, 5]);
  expect(sent[0].idempotencyKey).toBe(sent[1].idempotencyKey);
  expect(new Set(sent.map(({ idempotencyKey }) => idempotencyKey)).size).toBe(3);
});

it("رسالة فشل الرفع تصف السبب", () => {
  const texts = [["upload_failed", 0], ["x", 404], ["x", 503], ["x", 0], ["x", 400], ["rate_limited", 429]]
    .map(([code, status]) => uploadMessage(mixcutError(code, status), true));
  expect(new Set(texts).size).toBe(texts.length);
  expect(uploadMessage(mixcutError("x"), false)).toContain("لا يوجد اتصال");
});

it("كل رمز عطل ترسله الدالة له رسالة تذكره، ومنها ما لا تفيد إعادته تلقائياً", async () => {
  const code = readFileSync("supabase/functions/mixcut/mixcut_sign_and_webhook.ts", "utf8") + readFileSync("supabase/functions/mixcut/index.ts", "utf8");
  const codes = new Set(code.match(/"(provider_\w+|database_error|auth_unavailable)"/g).map(each => each.slice(1, -1)));
  expect(codes.size).toBe(7);
  for (const each of codes) expect(uploadMessage(mixcutError(each, 502), true)).toContain(`(الرمز: ${each})`);

  const tries = async (each) => {
    const task = vi.fn(async () => { throw mixcutError(each, 502); });
    await withRetry(task, { sleep: async () => {} }).catch(() => {});
    return task.mock.calls.length;
  };
  expect([await tries("provider_auth"), await tries("provider_quota"), await tries("provider_unreachable")]).toEqual([1, 1, 3]);
});

it("ينتظر المقطع قيد المعالجة وحده، ولا ينتظر رفعاً عالقاً إلى الأبد", () => {
  const now = Date.parse("2026-12-28T12:00:00Z");
  const item = (status, minutesAgo) => ({ status, created_at: new Date(now - minutesAgo * 60000).toISOString() });
  const statuses = (items) => pendingClips(items, now).map(({ status }) => status);
  expect(statuses([item("ready", 1), item("processing", 2)])).toEqual(["processing"]);
  expect(statuses([item("ready", 1), item("failed", 1), item("removed", 1)])).toEqual([]);
  expect(statuses([item("processing", 31)])).toEqual([]);
});

it("التحديث الدوري كل 5 ثوانٍ، ويتوقف وحده أو بالطلب، دون طلبات متداخلة", async () => {
  vi.useFakeTimers();
  try {
    const task = vi.fn().mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    createPoller(task).start();
    await vi.advanceTimersByTimeAsync(4999);
    expect(task).toHaveBeenCalledTimes(0);
    await vi.advanceTimersByTimeAsync(60000);
    expect(task).toHaveBeenCalledTimes(2);

    // إيقاف أثناء طلب معلّق لا يعيد الجدولة
    let finish;
    const slow = vi.fn(() => new Promise(resolve => { finish = resolve; }));
    const poller = createPoller(slow);
    poller.start();
    await vi.advanceTimersByTimeAsync(30000);
    expect(slow).toHaveBeenCalledTimes(1);
    poller.stop();
    finish(true);
    await vi.advanceTimersByTimeAsync(30000);
    expect(slow).toHaveBeenCalledTimes(1);
  } finally {
    vi.useRealTimers();
  }
});

it("هجرة Cloudflare: معاملة واحدة، لا تمس السياسات أو صفوف المقاطع", () => {
  const code = readFileSync("supabase/migrations/20270102_mixcut_cloudflare.sql", "utf8").replace(/--.*$/gm, "").trim();
  expect(code.startsWith("begin;") && code.endsWith("commit;")).toBe(true);
  expect(code).not.toMatch(/policy|row level security|delete from|drop table|drop column|public\.(messages|profiles)/);
  expect(code.match(/update public\.mixcuts[^;]+;/g)).toEqual(["update public.mixcuts set video_ref = p_video_ref, provider = 'cloudflare' where id = p_id;"]);
});

it("لا أثر لمصدر فيديو آخر في الواجهة أو الدالة", () => {
  for (const file of ["src/mixcut/mixcut.js", "src/mixcut/publish.js", "src/mixcut/publisher.js", "src/mixcut/upload.js", "src/mixcut/stream.js", "src/mixcut/api.js", "supabase/functions/mixcut/index.ts", "supabase/functions/mixcut/mixcut_sign_and_webhook.ts"]) {
    expect(readFileSync(file, "utf8")).not.toMatch(/bunny|b-cdn|mux/i);
  }
});
