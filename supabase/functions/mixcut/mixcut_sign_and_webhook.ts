// الطبقة الخلفية لـ MixCut: توقيع الرفع، واستقبال Webhook، وفحص حالة مقطع يطلبه صاحبه. فيديو مسجَّل فقط، لا بث مباشر.
// كل الاعتماديات تُحقن من index.ts، فلا مفاتيح هنا ويمكن اختبار الملف دون شبكة.

const TUS_ENDPOINT = "https://video.bunnycdn.com/tusupload";
const API = "https://video.bunnycdn.com/library";
const SIGNATURE_TTL_SEC = 60 * 60;
const TIMEOUT_MS = 8000;
const MAX_BODY_BYTES = 8 * 1024;
export const LIMITS = { minSec: 15, maxSec: 30, maxBytes: 100 * 1024 * 1024, maxHeight: 720, caption: 300 };

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const TYPES = ["video/mp4", "video/quicktime", "video/webm"];
// ليست بديلاً عن الدخول: كل طلب من المتصفح يحمل رمز جلسة. http مشمول لأن النطاق ما زال يُفتح به
const DEFAULT_ORIGINS = "https://virmix.app,http://virmix.app";

export type Config = {
  libraryId: string;
  /** مفتاح مكتبة Stream: للإنشاء والتوقيع. */
  apiKey: string;
  /** Read-Only API key للمكتبة نفسها: يوقّع به Bunny الـ Webhooks. */
  webhookSecret: string;
  allowedOrigins: string[];
  /** أسماء الأسرار الناقصة، لا قيمها. */
  missing?: string[];
};

/** "https://virmix.app/" أو القيمة بين علامتي اقتباس تصبح https://virmix.app، كما يرسلها المتصفح. */
export function parseOrigins(text: string): string[] {
  return text.split(",").flatMap((item) => {
    try { return [new URL(item.replace(/["'\s]/g, "")).origin]; } catch { return []; }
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
    libraryId: need("BUNNY_LIBRARY_ID"),
    apiKey: need("BUNNY_API_KEY"),
    webhookSecret: need("BUNNY_READ_ONLY_API_KEY"),
    allowedOrigins: parseOrigins(env("MIXCUT_ALLOWED_ORIGINS")?.trim() || DEFAULT_ORIGINS),
    missing
  };
}

export type Upload = { id: string; video_ref: string | null };

export interface Database {
  reserveUpload(userId: string, key: string, caption: string, durationSec: number): Promise<Upload>;
  attachVideo(id: string, videoRef: string): Promise<string>;
  /** مرجع الفيديو إن كان المقطع لهذا المستخدم وما زال قيد المعالجة، وإلا null. */
  findProcessing(userId: string, id: string): Promise<string | null>;
  applyWebhook(event: {
    eventId: string; videoRef: string; status: "ready" | "failed" | "deleted";
    durationSec?: number; rendition?: number;
  }): Promise<string>;
}

export type Dependencies = {
  config: Config;
  db: Database;
  /** يتحقق من رمز الجلسة لدى Supabase Auth ويعيد معرّف المستخدم. */
  getUserId(token: string): Promise<string | null>;
  fetch: typeof fetch;
  now?: () => number;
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
      if (deps.config.missing?.length) {
        console.error("mixcut: missing secrets", deps.config.missing.join(", "));
        throw new HttpError(503, "not_configured");
      }
      const route = new URL(request.url).pathname.split("/").pop();
      if (route === "upload-intent") return json(await uploadIntent(request, deps), 200, cors);
      if (route === "status") return json(await checkStatus(request, deps), 200, cors);
      if (route === "webhook") return json(await webhook(request, deps), 200, {});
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

// ---------- توقيع الرفع ----------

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

  const upload = await deps.db.reserveUpload(userId, idempotencyKey, caption.trim(), durationSec as number);
  const videoRef = upload.video_ref ?? await createVideo(upload.id, deps);

  const { libraryId, apiKey } = deps.config;
  const expires = Math.floor((deps.now?.() ?? Date.now()) / 1000) + SIGNATURE_TTL_SEC;
  return {
    mixcutId: upload.id,
    // شكل محايد: الواجهة ترفع بـ TUS إلى أي endpoint دون أن تعرف المزوّد
    upload: {
      endpoint: TUS_ENDPOINT,
      headers: {
        AuthorizationSignature: await sha256Hex(`${libraryId}${apiKey}${expires}${videoRef}`),
        AuthorizationExpire: String(expires),
        LibraryId: libraryId,
        VideoId: videoRef,
        // كل دقة مهمة ترميز مستقلة، والمشغل يعرض واحدة فقط: 720، أو 360 لفيديو أصلي أصغر
        EnabledResolutions: "360p,720p"
      },
      metadata: { filetype: type, title: upload.id }
    }
  };
}

async function createVideo(mixcutId: string, deps: Dependencies): Promise<string> {
  const created = await bunny(deps, "POST", "/videos", { title: mixcutId });
  if (typeof created.guid !== "string") throw new HttpError(502, "provider_error");
  const winner = await deps.db.attachVideo(mixcutId, created.guid);
  // طلب متزامن بالمفتاح نفسه سبقنا: نحذف الفيديو الفارغ الزائد
  if (winner !== created.guid) await bunny(deps, "DELETE", `/videos/${created.guid}`).catch(() => {});
  return winner;
}

// ---------- Webhook ----------
// https://docs.bunny.net/stream/webhooks
// رد 2xx يؤكد الاستلام. 5xx يجعل Bunny يعيد المحاولة نحو أربع ساعات. 4xx الأخرى لا تُعاد.

const FINISHED = 3;
const RESOLUTION_FINISHED = 4;
const FAILED = 5;
const UPLOAD_FAILED = 8;
const DELETED = 32;
/** قيم status في بيانات الفيديو، وترقيمها يختلف عن ترقيم الإشعارات. ملفات MP4 لا تُطلب قبل ENCODED. */
const VIDEO = { ENCODED: 4, ERROR: 5 };

async function webhook(request: Request, deps: Dependencies) {
  const raw = await readBody(request);
  if (!await validSignature(raw, request.headers, deps.config.webhookSecret)) throw new HttpError(401, "invalid_signature");

  const event = parseObject(raw);
  const { VideoGuid: videoRef, Status: status } = event;
  if (event.IsLiveStreamWebhook === true) return { result: "ignored" };
  if (String(event.VideoLibraryId) !== deps.config.libraryId) throw new HttpError(400, "wrong_library");
  if (typeof videoRef !== "string" || !UUID.test(videoRef)) throw new HttpError(400, "invalid_video");

  const eventId = `bunny:${typeof event.EventId === "string" ? event.EventId : `${videoRef}:${status}`}`;
  const apply = async (outcome: "failed" | "deleted") =>
    ({ result: await deps.db.applyWebhook({ eventId, videoRef, status: outcome }) });

  if (status === FAILED || status === UPLOAD_FAILED) return apply("failed");
  if (status === DELETED) return apply("deleted");
  if (status !== FINISHED && status !== RESOLUTION_FINISHED) return { result: "ignored" };

  const video = await bunny(deps, "GET", `/videos/${videoRef}`);
  // اكتمال دقة واحدة لا يكفي وحده: يُقبل إن انتهى ترميز الفيديو كله، وإلا يُنتظر الإشعار التالي
  if (status === RESOLUTION_FINISHED && (video.status !== VIDEO.ENCODED || !bestRendition(video))) return { result: "ignored" };
  return finish(video, videoRef, eventId, deps);
}

// ---------- فحص الحالة بطلب صاحب المقطع ----------
// احتياط للـ Webhook: إشعار لم يصل أو رُفض لا يترك المقطع معلّقاً ما دامت صفحة صاحبه مفتوحة.
// الجاهزية يقررها Bunny والفحوص نفسها، لا ما يرسله المتصفح.

async function checkStatus(request: Request, deps: Dependencies) {
  const userId = await requireUser(request, deps);
  const { mixcutId } = parseObject(await readBody(request));
  if (typeof mixcutId !== "string" || !UUID.test(mixcutId)) throw new HttpError(400, "invalid_mixcut");

  const videoRef = await deps.db.findProcessing(userId, mixcutId);
  if (!videoRef) return { result: "ignored" };
  const video = await bunny(deps, "GET", `/videos/${videoRef}`);
  const eventId = `check:${videoRef}`;
  if (video.status === VIDEO.ERROR) return { result: await deps.db.applyWebhook({ eventId, videoRef, status: "failed" }) };
  if (video.status !== VIDEO.ENCODED) return { result: "processing" };
  return finish(video, videoRef, eventId, deps);
}

/** الحكم النهائي على فيديو اكتمل ترميزه: جاهز، أو مرفوض المدة. مشترك بين الـ Webhook وفحص الحالة. */
async function finish(video: Record<string, unknown>, videoRef: string, eventId: string, deps: Dependencies) {
  const durationSec = Math.round(Number(video.length));
  // المدة التي أرسلها المتصفح لا يُوثق بها. ثانية سماح لتقريب المزوّد
  if (!(durationSec >= LIMITS.minSec - 1 && durationSec <= LIMITS.maxSec + 1)) {
    const result = await deps.db.applyWebhook({ eventId, videoRef, status: "failed" });
    if (result === "applied") await bunny(deps, "DELETE", `/videos/${videoRef}`).catch(() => {});
    return { result };
  }
  const rendition = bestRendition(video);
  if (!rendition) {
    // خطأ في إعداد المكتبة لا في الفيديو: 5xx كي يُعاد الحدث بعد إصلاحه
    console.error("mixcut: no MP4 rendition. Enable MP4 Fallback in the Bunny library.");
    throw new HttpError(503, "mp4_fallback_disabled");
  }
  return { result: await deps.db.applyWebhook({ eventId, videoRef, status: "ready", durationSec, rendition }) };
}

function bestRendition(video: Record<string, unknown>): number | null {
  if (video.hasMP4Fallback !== true) return null;
  const heights = String(video.availableResolutions ?? "").split(",")
    .map((name) => parseInt(name, 10))
    .filter((height) => height > 0 && height <= LIMITS.maxHeight);
  return heights.length ? Math.max(...heights) : null;
}

export async function validSignature(raw: string, headers: Headers, secret: string): Promise<boolean> {
  if (!secret) return false;
  if (headers.get("x-bunnystream-signature-version") !== "v1") return false;
  if (headers.get("x-bunnystream-signature-algorithm") !== "hmac-sha256") return false;
  const signature = headers.get("x-bunnystream-signature") ?? "";
  if (!/^[0-9a-f]{64}$/.test(signature)) return false;
  const bytes = Uint8Array.from(signature.match(/../g)!, (pair) => parseInt(pair, 16));
  const encode = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", encode.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
  // verify تقارن بزمن ثابت
  return crypto.subtle.verify("HMAC", key, bytes, encode.encode(raw));
}

// ---------- أدوات ----------

async function bunny(deps: Dependencies, method: string, path: string, body?: unknown): Promise<Record<string, unknown>> {
  let response: Response;
  try {
    response = await deps.fetch(`${API}/${deps.config.libraryId}${path}`, {
      method,
      headers: { AccessKey: deps.config.apiKey, Accept: "application/json", "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS)
    });
  } catch {
    throw new HttpError(502, "provider_unreachable");
  }
  if (!response.ok) {
    console.error("mixcut: provider", method, response.status);
    throw new HttpError(502, "provider_error");
  }
  return parseObject(await response.text(), 502);
}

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

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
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
