import { createHash, createHmac } from "node:crypto";
import { beforeEach, expect, it, vi } from "vitest";
import { createHandler, HttpError, parseOrigins, readConfig, type Database } from "../supabase/functions/mixcut/mixcut_sign_and_webhook";

// قيم وهمية للاختبار فقط
const config = { libraryId: "133", apiKey: "mock-api", webhookSecret: "mock-read-only", allowedOrigins: ["https://virmix.app"] };
const GUID = "00000000-0000-4000-8000-0000000000b1";
const KEY = "00000000-0000-4000-8000-0000000000a1";
const intent = { idempotencyKey: KEY, caption: "وصف", durationSec: 20, sizeBytes: 1000, type: "video/mp4" };

let db: { [K in keyof Database]: ReturnType<typeof vi.fn> };
let provider: ReturnType<typeof vi.fn>;
let handler: (request: Request) => Promise<Response>;

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  db = {
    reserveUpload: vi.fn(async () => ({ id: "mixcut-1", video_ref: null })),
    attachVideo: vi.fn(async (_id: string, ref: string) => ref),
    findProcessing: vi.fn(async (user: string) => (user === "user-1" ? GUID : null)),
    applyWebhook: vi.fn(async () => "applied")
  };
  provider = vi.fn(async (_url: string, init: RequestInit) => Response.json(init.method === "POST"
    ? { guid: GUID }
    : { length: 20, hasMP4Fallback: true, availableResolutions: "240p,480p,720p,1080p" }));
  handler = createHandler({
    config, db: db as unknown as Database, fetch: provider as unknown as typeof fetch, now: () => 1_000_000,
    getUserId: async (token) => (token === "good" ? "user-1" : null)
  });
});

const post = (route: string, body: string, headers: Record<string, string>) =>
  handler(new Request(`https://x.supabase.co/functions/v1/mixcut/${route}`, { method: "POST", body, headers }));
const askIntent = (body: unknown = intent, token = "good") =>
  post("upload-intent", JSON.stringify(body), { authorization: `Bearer ${token}`, origin: "https://virmix.app" });

function sendWebhook(change: Record<string, unknown> = {}, secret = config.webhookSecret) {
  const body = JSON.stringify({ IsLiveStreamWebhook: false, VideoLibraryId: 133, VideoGuid: GUID, Status: 3, EventId: "e1", ...change });
  return post("webhook", body, {
    "x-bunnystream-signature-version": "v1", "x-bunnystream-signature-algorithm": "hmac-sha256",
    "x-bunnystream-signature": createHmac("sha256", secret).update(body).digest("hex")
  });
}

it("التوقيع مطابق لمواصفة Bunny ولا يكشف المفاتيح", async () => {
  const response = await askIntent();
  const text = await response.text();
  const { upload } = JSON.parse(text);
  expect(response.status).toBe(200);
  expect(response.headers.get("access-control-allow-origin")).toBe("https://virmix.app");
  expect(upload.headers.AuthorizationSignature)
    .toBe(createHash("sha256").update(`133mock-api${upload.headers.AuthorizationExpire}${GUID}`).digest("hex"));
  expect(upload.headers.AuthorizationExpire).toBe("4600");
  expect(text).not.toContain("mock-");
});

it("إعادة الطلب لا تنشئ فيديو ثانياً", async () => {
  db.reserveUpload.mockResolvedValue({ id: "mixcut-1", video_ref: GUID });
  expect((await askIntent()).status).toBe(200);
  expect(provider).not.toHaveBeenCalled();
});

it("الطلب المتزامن الخاسر يستخدم الفيديو الفائز ويحذف الزائد", async () => {
  const winner = "00000000-0000-4000-8000-0000000000b2";
  db.attachVideo.mockResolvedValue(winner);
  expect((await (await askIntent()).json()).upload.headers.VideoId).toBe(winner);
  expect(provider.mock.calls.at(-1)).toMatchObject([expect.stringContaining(GUID), { method: "DELETE" }]);
});

it.each([
  ["مدة", { durationSec: 40 }], ["صيغة", { type: "video/x-msvideo" }], ["حجم", { sizeBytes: 1e9 }],
  ["مفتاح", { idempotencyKey: "x" }], ["وصف", { caption: "أ".repeat(301) }]
])("يرفض %s خاطئة قبل أي أثر", async (_label, change) => {
  expect((await askIntent({ ...intent, ...change })).status).toBe(400);
  expect(db.reserveUpload).not.toHaveBeenCalled();
});

it("يرفض غير المسجّل، ويمرّر حد الرفع", async () => {
  expect((await askIntent(intent, "bad")).status).toBe(401);
  db.reserveUpload.mockRejectedValue(new HttpError(429, "rate_limited"));
  expect((await askIntent()).status).toBe(429);
  expect(provider).not.toHaveBeenCalled();
});

it("Webhook بتوقيع خاطئ أو ناقص لا يغيّر شيئاً", async () => {
  expect((await sendWebhook({}, "wrong")).status).toBe(401);
  expect((await post("webhook", "{}", {})).status).toBe(401);
  expect(db.applyWebhook).not.toHaveBeenCalled();
});

it("Webhook الاكتمال يثبّت المدة وأعلى دقة حتى 720", async () => {
  expect((await sendWebhook()).status).toBe(200);
  expect(db.applyWebhook).toHaveBeenCalledWith({ eventId: "bunny:e1", videoRef: GUID, status: "ready", durationSec: 20, rendition: 720 });
});

it.each([[5, "failed"], [8, "failed"], [32, "deleted"]])("الحالة %i تعني %s", async (Status, status) => {
  await sendWebhook({ Status });
  expect(db.applyWebhook).toHaveBeenCalledWith(expect.objectContaining({ status }));
});

it("يتجاهل الحالات الوسيطة وأي حدث لا يخص فيديو مسجَّلاً", async () => {
  for (const change of [{ Status: 2 }, { Status: 4 }, { IsLiveStreamWebhook: true }]) {
    expect(await (await sendWebhook(change)).json()).toEqual({ result: "ignored" });
  }
  expect((await sendWebhook({ VideoLibraryId: 999 })).status).toBe(400);
  expect(db.applyWebhook).not.toHaveBeenCalled();
});

it("إشعار اكتمال دقة ينشر المقطع فقط إذا انتهى الترميز كله، وبالفحوص نفسها", async () => {
  const video = { status: 4, length: 20, hasMP4Fallback: true, availableResolutions: "360p,720p" };
  // ما زال يُرمَّز، أو لا MP4 بعد: يُنتظر الإشعار التالي دون خطأ
  for (const change of [{ status: 3 }, { hasMP4Fallback: false }]) {
    provider.mockResolvedValueOnce(Response.json({ ...video, ...change }));
    const response = await sendWebhook({ Status: 4 });
    expect([response.status, await response.json()]).toEqual([200, { result: "ignored" }]);
  }
  expect(db.applyWebhook).not.toHaveBeenCalled();
  expect((await sendWebhook({ Status: 4 }, "wrong")).status).toBe(401);

  provider.mockResolvedValueOnce(Response.json(video));
  await sendWebhook({ Status: 4 });
  expect(db.applyWebhook).toHaveBeenLastCalledWith(expect.objectContaining({ status: "ready", rendition: 720 }));

  provider.mockResolvedValueOnce(Response.json({ ...video, length: 300 }));
  await sendWebhook({ Status: 4 });
  expect(db.applyWebhook).toHaveBeenLastCalledWith(expect.objectContaining({ status: "failed" }));
});

it("يطلب من Bunny دقتين فقط، إحداهما الأعلى المعروضة", async () => {
  const { upload } = await (await askIntent()).json();
  expect(upload.headers.EnabledResolutions).toBe("360p,720p");
});

it("مدة فعلية مخالفة: يفشل المقطع ويُحذف من المزوّد", async () => {
  provider.mockImplementation(async () => Response.json({ length: 300, hasMP4Fallback: true, availableResolutions: "720p" }));
  await sendWebhook();
  expect(db.applyWebhook).toHaveBeenCalledWith(expect.objectContaining({ status: "failed" }));
  expect(provider).toHaveBeenLastCalledWith(expect.any(String), expect.objectContaining({ method: "DELETE" }));
});

it("عطل المزوّد أو إعداد ناقص يعيد 5xx كي يُعاد الحدث، ولا يُسجَّل", async () => {
  provider.mockRejectedValueOnce(new TypeError("network"));
  expect((await sendWebhook()).status).toBe(502);
  provider.mockResolvedValueOnce(Response.json({ length: 20, hasMP4Fallback: false, availableResolutions: "720p" }));
  expect((await sendWebhook()).status).toBe(503);
  expect(db.applyWebhook).not.toHaveBeenCalled();
});

it("CORS للنطاقات المسموحة فقط", async () => {
  const options = (origin: string) => handler(new Request("https://x/mixcut/upload-intent", { method: "OPTIONS", headers: { origin } }));
  expect((await options("https://virmix.app")).headers.get("access-control-allow-origin")).toBe("https://virmix.app");
  expect((await options("https://evil.example")).headers.get("access-control-allow-origin")).toBeNull();
});

const askStatus = (mixcutId: unknown = KEY, token = "good") =>
  post("status", JSON.stringify({ mixcutId }), { authorization: `Bearer ${token}`, origin: "https://virmix.app" });
const encoded = { status: 4, length: 20, hasMP4Fallback: true, availableResolutions: "360p,720p" };

it("فحص الحالة ينشر المقطع دون Webhook، وبالفحوص نفسها", async () => {
  provider.mockResolvedValueOnce(Response.json({ ...encoded, status: 3 }));
  expect(await (await askStatus()).json()).toEqual({ result: "processing" });
  expect(db.applyWebhook).not.toHaveBeenCalled();

  provider.mockResolvedValueOnce(Response.json(encoded));
  const response = await askStatus();
  expect(response.headers.get("access-control-allow-origin")).toBe("https://virmix.app");
  expect(db.applyWebhook).toHaveBeenLastCalledWith({ eventId: `check:${GUID}`, videoRef: GUID, status: "ready", durationSec: 20, rendition: 720 });

  for (const change of [{ length: 300 }, { status: 5 }]) {
    provider.mockResolvedValueOnce(Response.json({ ...encoded, ...change }));
    await askStatus();
    expect(db.applyWebhook).toHaveBeenLastCalledWith(expect.objectContaining({ status: "failed" }));
  }
  provider.mockResolvedValueOnce(Response.json({ ...encoded, hasMP4Fallback: false }));
  expect((await askStatus()).status).toBe(503);
});

it("فحص الحالة لصاحب المقطع وحده، ولمقطع قيد المعالجة", async () => {
  expect((await askStatus(KEY, "bad")).status).toBe(401);
  expect((await askStatus("x")).status).toBe(400);
  expect(db.findProcessing).not.toHaveBeenCalled();
  db.findProcessing.mockResolvedValue(null);
  expect(await (await askStatus()).json()).toEqual({ result: "ignored" });
  expect(db.findProcessing).toHaveBeenCalledWith("user-1", KEY);
  expect(provider).not.toHaveBeenCalled();
});

it("النطاقات تُطبَّع كما يرسلها المتصفح، وغير الصالح يُهمل", () => {
  expect(parseOrigins('"https://virmix.app/", http://VIRMIX.app ,x')).toEqual(["https://virmix.app", "http://virmix.app"]);
});

it("سر ناقص: رد واضح مع CORS بدل دالة لا تعمل، ولا يُعاد اسمه للمتصفح", async () => {
  const missing = readConfig((name) => ({ BUNNY_LIBRARY_ID: "133", BUNNY_API_KEY: "k" })[name]);
  expect(missing.missing).toEqual(["BUNNY_READ_ONLY_API_KEY"]);
  expect(missing.allowedOrigins).toEqual(["https://virmix.app", "http://virmix.app"]);
  const broken = createHandler({ config: missing, db: db as unknown as Database, fetch, getUserId: async () => "user-1" });
  const response = await broken(new Request("https://x/mixcut/upload-intent", { method: "POST", body: "{}", headers: { origin: "https://virmix.app" } }));
  expect([response.status, response.headers.get("access-control-allow-origin")]).toEqual([503, "https://virmix.app"]);
  expect(await response.json()).toEqual({ error: "not_configured" });
});
