// نقطة تشغيل Edge Function. كل المفاتيح من أسرار Supabase ولا يصل أي منها إلى المتصفح.
import { createClient } from "npm:@supabase/supabase-js@2.121.0";
import { createHandler, HttpError } from "./mixcut_sign_and_webhook.ts";

const env = (name: string) => {
  const value = Deno.env.get(name);
  if (!value) throw new Error(`Missing ${name}`);
  return value;
};

// يضيفهما Supabase تلقائياً داخل Edge Functions. المفتاح يستدعي دوال mixcut_* الخادمية فقط.
const admin = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), {
  auth: { persistSession: false, autoRefreshToken: false }
});

async function rpc(name: string, args: Record<string, unknown>) {
  const { data, error } = await admin.rpc(name, args).abortSignal(AbortSignal.timeout(8000));
  if (!error) return data;
  // رموز PTxxx من قاعدة البيانات هي حالات HTTP نفسها
  const status = /^PT(4\d\d)$/.exec(error.code ?? "")?.[1];
  if (status) throw new HttpError(Number(status), error.message);
  console.error("mixcut: database", name, error.code);
  throw new HttpError(503, "database_error");
}

Deno.serve(createHandler({
  config: {
    libraryId: env("BUNNY_LIBRARY_ID"),
    apiKey: env("BUNNY_API_KEY"),
    webhookSecret: env("BUNNY_READ_ONLY_API_KEY"),
    allowedOrigins: env("MIXCUT_ALLOWED_ORIGINS").split(",").map((origin) => origin.trim())
  },
  async getUserId(token) {
    const { data, error } = await admin.auth.getUser(token);
    return error ? null : data.user.id;
  },
  db: {
    reserveUpload: (userId, key, caption, durationSec) => rpc("mixcut_reserve_upload", {
      p_user_id: userId, p_idempotency_key: key, p_caption: caption, p_duration_sec: durationSec
    }),
    attachVideo: (id, videoRef) => rpc("mixcut_attach_video", { p_id: id, p_video_ref: videoRef }),
    applyWebhook: (event) => rpc("mixcut_apply_webhook", {
      p_event_id: event.eventId, p_provider: "bunny", p_video_ref: event.videoRef, p_status: event.status,
      p_duration_sec: event.durationSec ?? null, p_rendition: event.rendition ?? null
    })
  },
  fetch
}));
