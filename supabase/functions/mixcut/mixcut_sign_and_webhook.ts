// الطبقة الخلفية لـ MixCut على Cloudflare Stream: رابط الرفع، واستقبال Webhook، وفحص حالة مقطع يطلبه صاحبه،
// وحذف ملفات المقاطع المُزالة والحسابات المحذوفة.
// فيديو مسجَّل فقط، لا بث مباشر. كل الاعتماديات تُحقن من index.ts، فيمكن اختبار الملف دون شبكة.

const API = "https://api.cloudflare.com/client/v4/accounts";
const TIMEOUT_MS = 8000;
const MAX_BODY_BYTES = 16 * 1024;
export const LIMITS = { minSec: 15, maxSec: 30, maxBytes: 100 * 1024 * 1024, caption: 300 };
// ثانية سماح لتقريب المدة
const MAX_DURATION_SEC = LIMITS.maxSec + 1;
/** Cloudflare يشترط 5 ميغابايت على الأقل ومن مضاعفات 256 كيلوبايت. الأصغر يفقد أقل عند انقطاع الشبكة. */
const CHUNK_BYTES = 10 * 1024 * 1024;

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const VIDEO_ID = /^[0-9a-f]{32}$/;
const TYPES = ["video/mp4", "video/quicktime", "video/webm"];
// ليست بديلاً عن الدخول: كل طلب من المتصفح يحمل رمز جلسة
const DEFAULT_ORIGINS = "https://virmix.app";

export type Config = {
  accountId: string;
  /** رمز API بصلاحية Stream: Edit فقط. */
  apiToken: string;
  /** يعيده Cloudflare عند تسجيل رابط الـ Webhook. فارغ: يعمل النشر عبر فحص الحالة وحده. */
  webhookSecret: string;
  /** يرسله مجدول Supabase مع طلب cleanup. فارغ أو أقصر من 32 محرفاً: المسار مغلق. */
  cleanupSecret: string;
  allowedOrigins: string[];
  /** أسماء الأسرار الناقصة، لا قيمها. */
  missing: string[];
};

/** http مرفوض لأنه يكشف رمز الجلسة، إلا localhost للتطوير. "https://virmix.app/" أو القيمة بين علامتي اقتباس تصبح https://virmix.app، كما يرسلها المتصفح. */
export function parseOrigins(text: string): string[] {
  return text.split(",").flatMap((item) => {
    try {
      const { origin, protocol, hostname } = new URL(item.replace(/["'\s]/g, ""));
      return protocol === "https:" || hostname === "localhost" ? [origin] : [];
    } catch { return []; }
  });
}

/** السر الناقص لا يوقف الدالة عند الإقلاع: ردّها دون ترويسات CORS يظهر في المتصفح كخطأ CORS مضلل. */
export function readConfig(env: (name: string) => string | undefined): Config {
  const missing: string[] = [];
  const need = (name: string) => {
    const value = env(name)?.trim();
    if (!value) missing.push(name);
    return value ?? "";
  };
  return {
    accountId: need("CLOUDFLARE_ACCOUNT_ID"),
    apiToken: need("CLOUDFLARE_STREAM_TOKEN"),
    webhookSecret: env("CLOUDFLARE_WEBHOOK_SECRET")?.trim() ?? "",
    cleanupSecret: env("MIXCUT_CLEANUP_SECRET")?.trim() ?? "",
    allowedOrigins: parseOrigins(env("MIXCUT_ALLOWED_ORIGINS")?.trim() || DEFAULT_ORIGINS),
    missing
  };
}

export interface Database {
  /** يعيد معرّف المقطع. المفتاح نفسه يعيد المقطع نفسه. */
  reserveUpload(userId: string, key: string, caption: string, durationSec: number): Promise<{ id: string }>;
  /** يربط الفيديو الجديد بالمقطع ويعيد مرجع السابق إن وُجد. */
  setVideo(id: string, videoRef: string): Promise<string | null>;
  /** مرجع الفيديو إن كان المقطع لهذا المستخدم وما زال قيد المعالجة، وإلا null. */
  findProcessing(userId: string, id: string): Promise<string | null>;
  /** يحجز ملفات حان حذفها ويعيد مراجعها. ما لا يُنهى يعود وحده بعد مهلة. */
  claimDeletions(limit: number): Promise<string[]>;
  /** error = null: حُذف الملف. غير ذلك رمز يُحفظ وتُعاد المحاولة لاحقاً. */
  finishDeletion(videoRef: string, error: string | null): Promise<void>;
  applyWebhook(event: { eventId: string; videoRef: string; status: "ready" | "failed"; durationSec?: number }): Promise<string>;
}

export type Dependencies = {
  config: Config;
  db: Database;
  /** يتحقق من رمز الجلسة لدى Supabase Auth ويعيد معرّف المستخدم. */
  getUserId(token: string): Promise<string | null>;
  fetch: typeof fetch;
};

export class HttpError extends Error {
  readonly status: number;
  constructor(status: number, code: string) {
    super(code);
    this.status = status;
  }
}

export function createHandler(deps: Dependencies) {
  return async (request: Request): Promise<Response> => {
    const cors = corsHeaders(request, deps.config.allowedOrigins);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
    try {
      if (request.method !== "POST") throw new HttpError(405, "method_not_allowed");
      if (deps.config.missing.length) {
        console.error("mixcut: missing secrets", deps.config.missing.join(", "));
        throw new HttpError(503, "not_configured");
      }
      const route = new URL(request.url).pathname.split("/").pop();
      if (route === "upload-intent") return json(await uploadIntent(request, deps), 200, cors);
      if (route === "status") return json(await checkStatus(request, deps), 200, cors);
      if (route === "webhook") return json(await webhook(request, deps), 200, {});
      if (route === "cleanup") return json(await cleanup(request, deps), 200, {});
      throw new HttpError(404, "not_found");
    } catch (error) {
      if (error instanceof HttpError) return json({ error: error.message }, error.status, cors);
      // الاسم فقط: رسالة الخطأ قد تحوي بيانات الطلب
      console.error("mixcut: unexpected", error instanceof Error ? error.name : "unknown");
      return json({ error: "internal" }, 500, cors);
    }
  };
}

async function requireUser(request: Request, deps: Dependencies): Promise<string> {
  const token = /^Bearer (.+)$/.exec(request.headers.get("authorization") ?? "")?.[1];
  const userId = token ? await deps.getUserId(token) : null;
  if (!userId) throw new HttpError(401, "not_authenticated");
  return userId;
}

// ---------- رابط الرفع ----------

async function uploadIntent(request: Request, deps: Dependencies) {
  const userId = await requireUser(request, deps);
  const input = parseObject(await readBody(request));
  const { idempotencyKey, caption = "", durationSec, sizeBytes, type } = input;
  if (typeof idempotencyKey !== "string" || !UUID.test(idempotencyKey)) throw new HttpError(400, "invalid_idempotency_key");
  if (typeof type !== "string" || !TYPES.includes(type)) throw new HttpError(400, "invalid_type");
  if (!Number.isInteger(sizeBytes) || (sizeBytes as number) <= 0 || (sizeBytes as number) > LIMITS.maxBytes) {
    throw new HttpError(400, "invalid_size");
  }
  if (!Number.isInteger(durationSec) || (durationSec as number) < LIMITS.minSec || (durationSec as number) > LIMITS.maxSec) {
    throw new HttpError(400, "invalid_duration");
  }
  if (typeof caption !== "string" || [...caption].length > LIMITS.caption) throw new HttpError(400, "invalid_caption");

  const { id } = await deps.db.reserveUpload(userId, idempotencyKey, caption.trim(), durationSec as number);
  const { videoRef, uploadUrl } = await createUpload(id, sizeBytes as number, deps);
  // رابط الرفع يُستخدم مرة ولا يُستعاد، فالطلب المعاد يأخذ فيديو جديداً للمقطع نفسه ويُحذف السابق
  const previous = await deps.db.setVideo(id, videoRef);
  if (previous) await remove(previous, deps);
  return { mixcutId: id, upload: { uploadUrl, chunkSize: CHUNK_BYTES } };
}

/** https://developers.cloudflare.com/stream/uploading-videos/direct-creator-uploads/ */
async function createUpload(mixcutId: string, sizeBytes: number, deps: Dependencies) {
  const metadata = {
    name: mixcutId,
    // يرفض Cloudflare الأطول بنفسه
    maxDurationSeconds: String(MAX_DURATION_SEC),
    // المقطع قابل للتشغيل قبل اكتمال كل الجودات
    encodingmode: "previewFirst"
  };
  const response = await cloudflare(deps, "POST", "?direct_user=true", {
    "Tus-Resumable": "1.0.0",
    "Upload-Length": String(sizeBytes),
    "Upload-Metadata": Object.entries(metadata).map(([key, value]) => `${key} ${btoa(value)}`).join(",")
  });
  const videoRef = response.headers.get("stream-media-id") ?? "";
  const uploadUrl = response.headers.get("location") ?? "";
  if (!VIDEO_ID.test(videoRef) || !uploadUrl.startsWith("https://")) throw new HttpError(502, "provider_error");
  return { videoRef, uploadUrl };
}

// ---------- Webhook ----------
// https://developers.cloudflare.com/stream/manage-video-library/using-webhooks/
// يصل عند جاهزية الفيديو أو فشله، ومعه بيانات الفيديو نفسها.

async function webhook(request: Request, deps: Dependencies) {
  if (!deps.config.webhookSecret) {
    console.error("mixcut: missing secrets CLOUDFLARE_WEBHOOK_SECRET");
    throw new HttpError(503, "not_configured");
  }
  const raw = await readBody(request);
  if (!await validSignature(raw, request.headers.get("webhook-signature") ?? "", deps.config.webhookSecret)) {
    throw new HttpError(401, "invalid_signature");
  }
  const video = parseObject(raw);
  if (typeof video.uid !== "string" || !VIDEO_ID.test(video.uid)) throw new HttpError(400, "invalid_video");
  return { result: await settle(video, video.uid, deps) };
}

// ---------- فحص الحالة بطلب صاحب المقطع ----------
// احتياط للـ Webhook: إشعار لم يصل أو رُفض لا يترك المقطع معلّقاً ما دامت صفحة صاحبه مفتوحة.
// الجاهزية يقررها Cloudflare والفحوص نفسها، لا ما يرسله المتصفح.

async function checkStatus(request: Request, deps: Dependencies) {
  const userId = await requireUser(request, deps);
  const { mixcutId } = parseObject(await readBody(request));
  if (typeof mixcutId !== "string" || !UUID.test(mixcutId)) throw new HttpError(400, "invalid_mixcut");

  const videoRef = await deps.db.findProcessing(userId, mixcutId);
  if (!videoRef) return { result: "ignored" };
  const response = await cloudflare(deps, "GET", `/${videoRef}`);
  const { result: video } = parseObject(await response.text(), 502);
  if (!video || typeof video !== "object") throw new HttpError(502, "provider_error");
  return { result: await settle(video as Record<string, unknown>, videoRef, deps) };
}

/** الحكم على فيديو من بيانات Cloudflare: جاهز، أو فاشل، أو ما زال قيد المعالجة. */
async function settle(video: Record<string, unknown>, videoRef: string, deps: Dependencies): Promise<string> {
  const { state } = (video.status ?? {}) as { state?: unknown };
  const fail = () => deps.db.applyWebhook({ eventId: `cloudflare:${videoRef}:failed`, videoRef, status: "failed" });
  if (state === "error") return fail();

  const duration = Number(video.duration);
  // المدة تبقى -1 حتى يقرأ Cloudflare الملف
  if (video.readyToStream !== true || !(duration > 0)) return "processing";
  const durationSec = Math.round(duration);
  // المدة التي أرسلها المتصفح لا يُوثق بها
  if (durationSec < LIMITS.minSec - 1 || durationSec > MAX_DURATION_SEC) {
    const result = await fail();
    if (result === "applied") await remove(videoRef, deps);
    return result;
  }
  return deps.db.applyWebhook({ eventId: `cloudflare:${videoRef}:ready`, videoRef, status: "ready", durationSec });
}

/** Webhook-Signature: time=1230811200,sig1=<hex>. التوقيع على "<time>.<النص كما وصل>". */
export async function validSignature(raw: string, header: string, secret: string): Promise<boolean> {
  const parts = Object.fromEntries(header.split(",").map((part) => part.trim().split("=", 2)));
  if (!secret || !/^\d+$/.test(parts.time ?? "") || !/^[0-9a-f]{64}$/.test(parts.sig1 ?? "")) return false;
  const bytes = Uint8Array.from((parts.sig1 as string).match(/../g)!, (pair) => parseInt(pair, 16));
  const encode = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", encode.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
  // verify تقارن بزمن ثابت. إعادة إرسال إشعار قديم لا تغيّر شيئاً: الحالة النهائية ثابتة في قاعدة البيانات
  return crypto.subtle.verify("HMAC", key, bytes, encode.encode(`${parts.time}.${raw}`));
}

// ---------- حذف الملفات ----------
// يستدعيه مجدول Supabase كل بضع دقائق. قاعدة البيانات تحدد ما يُحذف، ولا يقبل الطلب مرجعاً من مرسله.

const CLEANUP_BATCH = 10;
/** عطل يخص الحساب أو الخدمة كلها: لا فائدة من تجربة بقية الدفعة الآن. */
const STOPS_BATCH = ["provider_auth", "provider_busy", "provider_unreachable"];

async function cleanup(request: Request, deps: Dependencies) {
  if (deps.config.cleanupSecret.length < 32) {
    console.error("mixcut: missing secrets MIXCUT_CLEANUP_SECRET");
    throw new HttpError(503, "not_configured");
  }
  if (!await sameSecret(request.headers.get("x-cleanup-secret") ?? "", deps.config.cleanupSecret)) {
    throw new HttpError(401, "invalid_secret");
  }
  let deleted = 0;
  let failed = 0;
  let stopped: string | null = null;
  for (const videoRef of await deps.db.claimDeletions(CLEANUP_BATCH)) {
    const error: string | null = stopped ?? await deleteVideo(videoRef, deps);
    if (error && STOPS_BATCH.includes(error)) stopped = error;
    // إن فشل الحفظ بعد حذف الملف: المحاولة التالية تجده 404 فتكتمل
    await deps.db.finishDeletion(videoRef, error);
    if (error) failed++;
    else deleted++;
  }
  return { deleted, failed };
}

/** null: حُذف، أو لم يكن موجوداً. وإلا رمز الخطأ. */
async function deleteVideo(videoRef: string, deps: Dependencies): Promise<string | null> {
  if (!VIDEO_ID.test(videoRef)) return "invalid_ref";
  try {
    await cloudflare(deps, "DELETE", `/${videoRef}`, {}, [404]);
    return null;
  } catch (error) {
    return error instanceof HttpError ? error.message : "unexpected";
  }
}

/** تُقارن بصمتان بطول واحد، فلا يكشف زمن الرد طول السر أو بدايته. */
async function sameSecret(given: string, expected: string): Promise<boolean> {
  const digest = async (text: string) => new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
  const [a, b] = await Promise.all([digest(given), digest(expected)]);
  return a.reduce((difference, byte, i) => difference | (byte ^ b[i]!), 0) === 0;
}

// ---------- أدوات ----------

/** https://developers.cloudflare.com/stream/faq/ : 413 تجاوز السعة المشتراة، و429 كثرة الفيديوهات قيد الترميز. */
const PROVIDER_ERRORS: Record<number, string> = {
  401: "provider_auth", 403: "provider_auth", 413: "provider_quota", 429: "provider_busy"
};

async function cloudflare(deps: Dependencies, method: string, path: string, headers: Record<string, string> = {}, accepted: number[] = []): Promise<Response> {
  let response: Response;
  try {
    response = await deps.fetch(`${API}/${deps.config.accountId}/stream${path}`, {
      method,
      headers: { Authorization: `Bearer ${deps.config.apiToken}`, ...headers },
      signal: AbortSignal.timeout(TIMEOUT_MS)
    });
  } catch {
    throw new HttpError(502, "provider_unreachable");
  }
  if (!response.ok && !accepted.includes(response.status)) {
    // أرقام أخطاء Cloudflare فقط: نص الرد قد يحوي بيانات الحساب
    const codes = (await response.text().catch(() => "")).match(/"code":\s*\d+/g)?.join(" ") ?? "";
    console.error("mixcut: cloudflare", method, response.status, codes);
    throw new HttpError(502, PROVIDER_ERRORS[response.status] ?? "provider_error");
  }
  return response;
}

/** فشل الحذف لا يوقف الطلب. الرفع غير المكتمل ينتهي وحده لدى Cloudflare. */
const remove = (videoRef: string, deps: Dependencies) => deleteVideo(videoRef, deps);

async function readBody(request: Request): Promise<string> {
  if (Number(request.headers.get("content-length") ?? 0) > MAX_BODY_BYTES) throw new HttpError(413, "body_too_large");
  const text = await request.text();
  if (text.length > MAX_BODY_BYTES) throw new HttpError(413, "body_too_large");
  return text;
}

function parseObject(text: string, status = 400): Record<string, unknown> {
  try {
    const value = JSON.parse(text);
    if (value && typeof value === "object" && !Array.isArray(value)) return value;
  } catch { /* يُرفض أدناه */ }
  throw new HttpError(status, "invalid_json");
}

function corsHeaders(request: Request, allowed: string[]): Record<string, string> {
  const origin = request.headers.get("origin");
  const headers: Record<string, string> = { Vary: "Origin" };
  if (origin && allowed.includes(origin)) {
    headers["Access-Control-Allow-Origin"] = origin;
    headers["Access-Control-Allow-Headers"] = "authorization, x-client-info, apikey, content-type";
    headers["Access-Control-Allow-Methods"] = "POST";
  }
  return headers;
}

const json = (body: unknown, status: number, headers: Record<string, string>) =>
  new Response(JSON.stringify(body), { status, headers: { ...headers, "Content-Type": "application/json", "Cache-Control": "no-store" } });
