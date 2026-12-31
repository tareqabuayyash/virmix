import { hasText } from "./text.js";

/** كلمات لا تكتمل وحدها: "عبد الرحمن" و"أبو علي" اسم أول واحد. */
const NAME_PREFIXES = ["عبد", "أبو", "ابو", "أبي", "أم", "ام", "ابن", "بن", "بنت", "آل", "أمة"];

/** الاسم الأول كاملاً، للشريط العلوي على الهاتف بدل اسم مقطوع. */
export function shortName(name) {
  const words = name.trim().split(/\s+/);
  let end = 1;
  while (end < words.length && NAME_PREFIXES.includes(words[end - 1])) end++;
  return words.slice(0, end).join(" ");
}

/** شارة الهيدر. دون اسم محفوظ لا يُعرض الاسم الافتراضي كأنه اسم المستخدم. */
export function profileBadge(saved) {
  const name = hasText(saved?.name) ? saved.name.trim() : null;
  return { name, label: name ?? "حسابي", initial: name ? [...name][0].toUpperCase() : null };
}

/** المحفوظ والبلاغات والمحظورون ليست من بطاقة الملف: مكانها تبويب المحفوظات والإعدادات. */
const STATS = ["posts", "friends", "followers"];
const STAT_LABELS = {
  ar: { posts: "المنشورات", friends: "الأصدقاء", followers: "المتابعون", unknown: "غير متاح بعد" },
  en: { posts: "Posts", friends: "Friends", followers: "Followers", unknown: "Not available yet" }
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
