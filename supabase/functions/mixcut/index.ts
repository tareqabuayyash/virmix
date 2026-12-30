// نقطة تشغيل Edge Function. كل المفاتيح من أسرار Supabase ولا يصل أي منها إلى المتصفح.
import { createClient } from "npm:@supabase/supabase-js@2.121.0";
import { createHandler, HttpError, readConfig } from "./mixcut_sign_and_webhook.ts";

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
  config: readConfig((name) => Deno.env.get(name)),
  async getUserId(token) {
    const { data, error } = await admin.auth.getUser(token);
    if (!error) return data.user.id;
    // عطل في خدمة الدخول ليس جلسة منتهية، فلا يُطلب من المستخدم تسجيل الدخول من جديد
    if (!error.status || error.status >= 500) throw new HttpError(503, "auth_unavailable");
    return null;
  },
  db: {
    reserveUpload: (userId, key, caption, durationSec) => rpc("mixcut_reserve_upload", {
      p_user_id: userId, p_idempotency_key: key, p_caption: caption, p_duration_sec: durationSec
    }),
    setVideo: (id, videoRef) => rpc("mixcut_set_video", { p_id: id, p_video_ref: videoRef }),
    async findProcessing(userId, id) {
      const { data, error } = await admin.from("mixcuts").select("video_ref")
        .eq("id", id).eq("user_id", userId).eq("status", "processing")
        .abortSignal(AbortSignal.timeout(8000)).maybeSingle();
      if (!error) return data?.video_ref ?? null;
      console.error("mixcut: database findProcessing", error.code);
      throw new HttpError(503, "database_error");
    },
    claimDeletions: (limit) => rpc("mixcut_claim_media_deletions", { p_limit: limit }),
    finishDeletion: (videoRef, error) => rpc("mixcut_finish_media_deletion", { p_video_ref: videoRef, p_error: error }),
    applyWebhook: (event) => rpc("mixcut_apply_webhook", {
      p_event_id: event.eventId, p_provider: "cloudflare", p_video_ref: event.videoRef, p_status: event.status,
      p_duration_sec: event.durationSec ?? null
    })
  },
  fetch
}));
