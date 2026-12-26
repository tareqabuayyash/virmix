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
