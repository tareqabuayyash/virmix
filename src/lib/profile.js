import { hasText } from "./text.js";

/** شارة الهيدر. دون اسم محفوظ لا يُعرض الاسم الافتراضي كأنه اسم المستخدم. */
export function profileBadge(saved) {
  const name = hasText(saved?.name) ? saved.name.trim() : null;
  return { name, label: name ?? "حسابي", initial: name ? [...name][0].toUpperCase() : null };
}

/** المحفوظ والبلاغات والمحظورون ليست من بطاقة الملف: مكانها تبويب المحفوظات والإعدادات. */
const STATS = ["followers", "following", "posts"];
const STAT_LABELS = {
  ar: { followers: "متابعين", following: "يتابع", posts: "منشور", unknown: "غير متاح بعد" },
  en: { followers: "Followers", following: "Following", posts: "Posts", unknown: "Not available yet" }
};

/** ownerId = null: ملف الزائر على جهازه. الزائر لا يملك ملف أي حساب. */
export const isOwnProfile = (ownerId, viewerId) => (ownerId ?? null) === (viewerId ?? null);

/**
 * صف الإحصائيات العامة، نفسه لصاحب الحساب ولغيره.
 * القيمة الغائبة تظهر "—": الصفر يعني أن الرقم معروف.
 */
export function statsHtml(values, { lang = "ar" } = {}) {
  const t = STAT_LABELS[lang] ?? STAT_LABELS.ar;
  return STATS.map((key) => {
    const value = Number.isFinite(values[key]) ? values[key] : `<span aria-label="${t.unknown}" role="img">—</span>`;
    return `<div data-stat="${key}"><dt>${t[key]}</dt><dd>${value}</dd></div>`;
  }).join("");
}
