// إعدادات Supabase تأتي من متغيرات البيئة وقت البناء. لا تُكتب أي قيمة هنا.
export const ENV_NAMES = ["SUPABASE_URL", "SUPABASE_ANON_KEY", "ENABLE_MESSAGING_PULL", "MIXCUT_CDN_HOST"];

/** يعيد null إذا لم تُضبط الإعدادات، فيبقى التطبيق على الوضع المحلي. */
export function readConfig(env) {
  return env?.ENABLE_MESSAGING_PULL === "false" ? null : readSupabase(env);
}

/** MixCut مستقل عن الرسائل. حذف MIXCUT_CDN_HOST يوقفه وحده. */
export function readMixcutConfig(env) {
  // تُنسخ القيمة من لوحة Cloudflare أحياناً كرابط كامل
  const cdnHost = env?.MIXCUT_CDN_HOST?.trim().replace(/^https:\/\//, "").replace(/\/$/, "");
  if (!cdnHost || cdnHost.startsWith("replace_with_")) return null;
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(cdnHost)) throw new Error("MIXCUT_CDN_HOST must be a host name only");
  // نطاق مصدر سابق لا يوقف نشر الموقع، بل يبقي MixCut مغلقاً حتى يُصحَّح
  if (!/^customer-[a-z0-9]+\.cloudflarestream\.com$/i.test(cdnHost)) return null;
  const supabase = readSupabase(env);
  return supabase && { ...supabase, cdnHost };
}

function readSupabase(env) {
  const url = env?.SUPABASE_URL?.trim();
  const key = env?.SUPABASE_ANON_KEY?.trim();
  if (!url || !key || key.startsWith("replace_with_")) return null;

  const { protocol, hostname } = new URL(url);
  const isLocal = hostname === "localhost" || hostname === "127.0.0.1";
  if (protocol !== "https:" && !isLocal) throw new Error("SUPABASE_URL must use https");
  if (isPrivilegedKey(key)) throw new Error("SUPABASE_ANON_KEY must be the public key, not a secret one");
  return { url, key };
}

/** المفتاح السري يتجاوز RLS، فيُرفض قبل أن يصل إلى ملفات المتصفح. */
function isPrivilegedKey(key) {
  if (key.startsWith("sb_secret_")) return true;
  if (key.startsWith("sb_publishable_")) return false;
  try {
    const payload = key.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    return JSON.parse(atob(payload)).role !== "anon";
  } catch {
    return true;
  }
}
