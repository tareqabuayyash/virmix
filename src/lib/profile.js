import { hasText } from "./text.js";

/** شارة الهيدر. دون اسم محفوظ لا يُعرض الاسم الافتراضي كأنه اسم المستخدم. */
export function profileBadge(saved) {
  const name = hasText(saved?.name) ? saved.name.trim() : null;
  return { name, label: name ?? "حسابي", initial: name ? [...name][0].toUpperCase() : null };
}

export const ACCOUNT_STATUS = {
  local: "حساب محلي على هذا الجهاز",
  signedOut: "غير مسجّل الدخول. ملفك ومنشوراتك على هذا الجهاز فقط",
  syncing: "مسجّل الدخول. جارٍ مزامنة الملف…",
  synced: "مسجّل الدخول. الملف متزامن مع حسابك",
  pending: "مسجّل الدخول. تعديلاتك محفوظة هنا وستُزامَن لاحقاً"
};

const PUBLIC_STATS = ["followers", "following", "posts"];
const PRIVATE_STATS = ["saved", "reports", "blocked"];
const STAT_LABELS = {
  ar: { followers: "متابعين", following: "يتابع", posts: "منشور", saved: "محفوظ", reports: "بلاغ", blocked: "محظور", unknown: "غير متاح بعد" },
  en: { followers: "Followers", following: "Following", posts: "Posts", saved: "Saved", reports: "Reports", blocked: "Blocked", unknown: "Not available yet" }
};

/** ownerId = null: ملف الزائر على جهازه. الزائر لا يملك ملف أي حساب. */
export const isOwnProfile = (ownerId, viewerId) => (ownerId ?? null) === (viewerId ?? null);

/**
 * صف الإحصائيات. المحفوظ والبلاغات والمحظورون لصاحب الحساب وحده، ولو وصلت قيمها.
 * القيمة الغائبة تظهر "—": الصفر يعني أن الرقم معروف.
 */
export function statsHtml(values, { isOwn, lang = "ar" }) {
  const t = STAT_LABELS[lang] ?? STAT_LABELS.ar;
  return (isOwn ? [...PUBLIC_STATS, ...PRIVATE_STATS] : PUBLIC_STATS).map((key) => {
    const value = Number.isFinite(values[key]) ? values[key] : `<span aria-label="${t.unknown}" role="img">—</span>`;
    return `<div data-stat="${key}"><dt>${t[key]}</dt><dd>${value}</dd></div>`;
  }).join("");
}
