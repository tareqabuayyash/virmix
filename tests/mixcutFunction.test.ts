import { createHmac } from "node:crypto";
import { beforeEach, expect, it, vi } from "vitest";
import {
  createHandler, HttpError, parseOrigins, readConfig, type Database
} from "../supabase/functions/mixcut/mixcut_sign_and_webhook";

// قيم وهمية للاختبار فقط
const config = { accountId: "mock-account", apiToken: "mock-token", webhookSecret: "mock-hook", cleanupSecret: "mock-cleanup-secret-of-32-characters", allowedOrigins: ["https://virmix.app"], missing: [] };
const VIDEO = "0123456789abcdef0123456789abcdef";
const KEY = "00000000-0000-4000-8000-0000000000a1";
const MIXCUT = "00000000-0000-4000-8000-0000000000b1";
const UPLOAD_URL = "https://upload.cloudflarestream.com/tus/mock?tusv2=true";
const intent = { idempotencyKey: KEY, caption: "وصف", durationSec: 20, sizeBytes: 1000, type: "video/mp4" };
const ready = { uid: VIDEO, readyToStream: true, status: { state: "ready", pctComplete: "39.000000" }, duration: 20.4 };

let db: { [K in keyof Database]: ReturnType<typeof vi.fn> };
let cloudflare: ReturnType<typeof vi.fn>;
let video: Record<string, unknown>;
let handler: (request: Request) => Promise<Response>;

const make = (change = {}) => createHandler({
  config: { ...config, ...change }, db: db as unknown as Database, fetch: cloudflare as unknown as typeof fetch,
  getUserId: async (token) => (token === "good" ? "user-1" : null)
});

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  video = ready;
  db = {
    reserveUpload: vi.fn(async () => ({ id: MIXCUT })),
    setVideo: vi.fn(async () => null),
    findProcessing: vi.fn(async (user: string) => (user === "user-1" ? VIDEO : null)),
    claimDeletions: vi.fn(async () => []),
    finishDeletion: vi.fn(async () => {}),
    applyWebhook: vi.fn(async () => "applied")
  };
  cloudflare = vi.fn(async (_url: string, { method }: RequestInit) => method === "POST"
    ? new Response(null, { status: 201, headers: { location: UPLOAD_URL, "stream-media-id": VIDEO } })
    : Response.json({ success: true, result: video }));
  handler = make();
});

const post = (route: string, body: string, headers: Record<string, string> = {}, to = handler) =>
  to(new Request(`https://x.supabase.co/functions/v1/mixcut/${route}`, { method: "POST", body, headers }));
const signedIn = (token = "good") => ({ authorization: `Bearer ${token}`, origin: "https://virmix.app" });
const askIntent = (body: unknown = intent, token?: string) => post("upload-intent", JSON.stringify(body), signedIn(token));
const askStatus = (mixcutId: unknown = MIXCUT, token?: string) => post("status", JSON.stringify({ mixcutId }), signedIn(token));
const calls = (method: string) => cloudflare.mock.calls.filter(([, init]) => init.method === method);

function sendWebhook(change: Record<string, unknown> = {}, secret = config.webhookSecret) {
  const body = JSON.stringify({ ...ready, ...change });
  const sig1 = createHmac("sha256", secret).update(`1230811200.${body}`).digest("hex");
  return post("webhook", body, { "webhook-signature": `time=1230811200,sig1=${sig1}` });
}

it("رابط رفع لمرة واحدة بحدود يفرضها Cloudflare، ولا يكشف الرمز", async () => {
  const response = await askIntent();
  const text = await response.text();
  expect([response.status, response.headers.get("access-control-allow-origin")]).toEqual([200, "https://virmix.app"]);
  expect(JSON.parse(text)).toEqual({ mixcutId: MIXCUT, upload: { uploadUrl: UPLOAD_URL, chunkSize: 10 * 1024 * 1024 } });
  expect(text).not.toContain("mock-token");

  const [url, { headers }] = calls("POST")[0]!;
  expect(url).toBe("https://api.cloudflare.com/client/v4/accounts/mock-account/stream?direct_user=true");
  expect(headers).toMatchObject({ Authorization: "Bearer mock-token", "Tus-Resumable": "1.0.0", "Upload-Length": "1000" });
  const metadata = Object.fromEntries(headers["Upload-Metadata"].split(",").map((pair: string) => {
    const [key, value] = pair.split(" ");
    return [key, atob(value!)];
  }));
  expect(metadata).toEqual({ name: MIXCUT, maxDurationSeconds: "31", encodingmode: "previewFirst" });
  expect(db.setVideo).toHaveBeenCalledWith(MIXCUT, VIDEO);
  expect(calls("DELETE")).toHaveLength(0);
});

it("المحاولة الجديدة تستبدل فيديو المحاولة السابقة وتحذفه، وفشل الحذف لا يوقفها", async () => {
  const previous = "f".repeat(32);
  db.setVideo.mockResolvedValue(previous);
  cloudflare.mockImplementation(async (_url, { method }) => method === "DELETE"
    ? new Response(null, { status: 500 })
    : new Response(null, { status: 201, headers: { location: UPLOAD_URL, "stream-media-id": VIDEO } }));
  expect((await askIntent()).status).toBe(200);
  expect(calls("DELETE")[0]![0]).toContain(`/stream/${previous}`);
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
  expect(cloudflare).not.toHaveBeenCalled();
});

it.each([
  [401, "provider_auth"], [403, "provider_auth"], [413, "provider_quota"], [429, "provider_busy"], [400, "provider_error"], [500, "provider_error"]
])("رفض Cloudflare %i يصل إلى الواجهة كرمز %s، وسببه في السجل دون نص الرد", async (status, code) => {
  cloudflare.mockResolvedValue(Response.json({ errors: [{ code: 10011, message: "secret detail" }] }, { status }));
  const response = await askIntent();
  expect([response.status, await response.json()]).toEqual([502, { error: code }]);
  expect(console.error).toHaveBeenCalledWith("mixcut: cloudflare", "POST", status, '"code":10011');
});

it("عطل Cloudflare أو رد ناقص منه يعيد 502", async () => {
  cloudflare.mockRejectedValueOnce(new TypeError("network"));
  expect((await askIntent()).status).toBe(502);
  cloudflare.mockResolvedValueOnce(new Response(null, { status: 403 }));
  expect((await askIntent()).status).toBe(502);
  cloudflare.mockResolvedValueOnce(new Response(null, { status: 201 }));
  expect((await askIntent()).status).toBe(502);
  expect(db.setVideo).not.toHaveBeenCalled();
});

it("Webhook بتوقيع خاطئ أو ناقص لا يغيّر شيئاً", async () => {
  expect((await sendWebhook({}, "wrong")).status).toBe(401);
  for (const signature of ["", "time=1,sig1=zz", `sig1=${"a".repeat(64)}`]) {
    expect((await post("webhook", "{}", { "webhook-signature": signature })).status).toBe(401);
  }
  expect(db.applyWebhook).not.toHaveBeenCalled();
});

it("Webhook ينشر المقطع من بياناته الموقّعة، ولو لم تكتمل كل الجودات", async () => {
  const response = await sendWebhook();
  expect([response.status, response.headers.get("cache-control")]).toEqual([200, "no-store"]);
  expect(db.applyWebhook).toHaveBeenCalledWith({ eventId: `cloudflare:${VIDEO}:ready`, videoRef: VIDEO, status: "ready", durationSec: 20 });
  expect(cloudflare).not.toHaveBeenCalled();
});

it("فشل المعالجة أو مدة مخالفة: يفشل المقطع، والمخالف يُحذف", async () => {
  await sendWebhook({ readyToStream: false, status: { state: "error" } });
  expect(db.applyWebhook).toHaveBeenLastCalledWith(expect.objectContaining({ status: "failed" }));
  expect(calls("DELETE")).toHaveLength(0);
  for (const duration of [300, 5]) await sendWebhook({ duration });
  expect(db.applyWebhook).toHaveBeenLastCalledWith(expect.objectContaining({ status: "failed" }));
  expect(calls("DELETE")).toHaveLength(2);
});

it("فحص الحالة ينشر المقطع دون Webhook، ولا يستعجل ما لم يجهز", async () => {
  for (const change of [{ readyToStream: false, status: { state: "inprogress" } }, { duration: -1 }]) {
    video = { ...ready, ...change };
    expect(await (await askStatus()).json()).toEqual({ result: "processing" });
  }
  expect(db.applyWebhook).not.toHaveBeenCalled();
  video = ready;
  expect((await askStatus()).headers.get("access-control-allow-origin")).toBe("https://virmix.app");
  expect(db.applyWebhook).toHaveBeenLastCalledWith(expect.objectContaining({ videoRef: VIDEO, status: "ready", durationSec: 20 }));
});

it("فحص الحالة لصاحب المقطع وحده، ولمقطع قيد المعالجة", async () => {
  expect((await askStatus(MIXCUT, "bad")).status).toBe(401);
  expect((await askStatus("x")).status).toBe(400);
  expect(db.findProcessing).not.toHaveBeenCalled();
  db.findProcessing.mockResolvedValue(null);
  expect(await (await askStatus()).json()).toEqual({ result: "ignored" });
  expect(db.findProcessing).toHaveBeenCalledWith("user-1", MIXCUT);
  expect(cloudflare).not.toHaveBeenCalled();
});

it("CORS للنطاقات المسموحة فقط، وتُطبَّع كما يرسلها المتصفح", async () => {
  const options = (origin: string) => handler(new Request("https://x/mixcut/upload-intent", { method: "OPTIONS", headers: { origin } }));
  expect((await options("https://virmix.app")).headers.get("access-control-allow-origin")).toBe("https://virmix.app");
  expect((await options("https://evil.example")).headers.get("access-control-allow-origin")).toBeNull();
  expect((await options("http://virmix.app")).headers.get("access-control-allow-origin")).toBeNull();
  expect(parseOrigins('"https://VIRMIX.app/", http://virmix.app ,http://localhost:5173, x')).toEqual(["https://virmix.app", "http://localhost:5173"]);
});

it("سر ناقص: رد واضح مع CORS، والـ Webhook وحده يحتاج سرّه", async () => {
  const partial = readConfig((name) => ({ CLOUDFLARE_ACCOUNT_ID: "a" })[name]);
  expect(partial).toMatchObject({ missing: ["CLOUDFLARE_STREAM_TOKEN"], allowedOrigins: ["https://virmix.app"] });
  const response = await post("upload-intent", "{}", signedIn(), make(partial));
  expect([response.status, response.headers.get("access-control-allow-origin")]).toEqual([503, "https://virmix.app"]);
  expect(await response.json()).toEqual({ error: "not_configured" });

  const noHook = make({ webhookSecret: "" });
  expect((await post("webhook", "{}", {}, noHook)).status).toBe(503);
  expect((await post("upload-intent", JSON.stringify(intent), signedIn(), noHook)).status).toBe(200);
});

const REFS = ["a", "b", "c"].map(letter => letter.repeat(32));
const askCleanup = (secret: string | null = config.cleanupSecret, to = handler) =>
  post("cleanup", "{}", secret === null ? {} : { "x-cleanup-secret": secret }, to);

it("حذف الملفات: السر مطلوب، ودونه لا يُقرأ الطابور ولا تُستدعى Cloudflare", async () => {
  for (const secret of [null, "", "wrong", `${config.cleanupSecret}x`]) expect((await askCleanup(secret)).status).toBe(401);
  // جلسة مستخدم لا تكفي
  expect((await post("cleanup", "{}", signedIn())).status).toBe(401);
  for (const cleanupSecret of ["", "short"]) {
    const response = await askCleanup(cleanupSecret, make({ cleanupSecret }));
    expect([response.status, await response.json()]).toEqual([503, { error: "not_configured" }]);
  }
  expect(db.claimDeletions).not.toHaveBeenCalled();
  expect(cloudflare).not.toHaveBeenCalled();
});

it("حذف الملفات: 200 و404 كلاهما اكتمال، والرد أعداد فقط", async () => {
  db.claimDeletions.mockResolvedValue(REFS.slice(0, 2));
  cloudflare.mockResolvedValueOnce(new Response(null, { status: 200 })).mockResolvedValueOnce(new Response("{}", { status: 404 }));
  const response = await askCleanup();
  expect(await response.json()).toEqual({ deleted: 2, failed: 0 });
  expect(response.headers.get("access-control-allow-origin")).toBeNull();
  expect(calls("DELETE").map(([url]) => url)).toEqual(REFS.slice(0, 2).map(ref => `https://api.cloudflare.com/client/v4/accounts/mock-account/stream/${ref}`));
  expect(db.finishDeletion.mock.calls).toEqual([[REFS[0], null], [REFS[1], null]]);
});

it("حذف الملفات: خطأ ملف لا يوقف غيره، وعطل الخدمة يوقف الدفعة ويؤجلها", async () => {
  db.claimDeletions.mockResolvedValue(REFS);
  cloudflare.mockResolvedValueOnce(new Response(null, { status: 500 })).mockResolvedValue(new Response(null, { status: 200 }));
  expect(await (await askCleanup()).json()).toEqual({ deleted: 2, failed: 1 });
  expect(db.finishDeletion.mock.calls[0]).toEqual([REFS[0], "provider_error"]);

  for (const [status, code] of [[403, "provider_auth"], [429, "provider_busy"]] as const) {
    cloudflare.mockClear();
    db.finishDeletion.mockClear();
    cloudflare.mockResolvedValue(new Response(null, { status }));
    expect(await (await askCleanup()).json()).toEqual({ deleted: 0, failed: 3 });
    expect(cloudflare).toHaveBeenCalledTimes(1);
    expect(db.finishDeletion.mock.calls).toEqual(REFS.map(ref => [ref, code]));
  }
});

it("حذف الملفات: مرجع تالف لا يصل إلى رابط Cloudflare", async () => {
  db.claimDeletions.mockResolvedValue(["../webhook", ""]);
  expect(await (await askCleanup()).json()).toEqual({ deleted: 0, failed: 2 });
  expect(cloudflare).not.toHaveBeenCalled();
});

it("404 خطأ في فحص الحالة، ولا يُعامل كنجاح خارج الحذف", async () => {
  cloudflare.mockResolvedValue(new Response("{}", { status: 404 }));
  expect((await askStatus()).status).toBe(502);
});
