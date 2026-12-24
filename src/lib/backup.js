import { hasText } from "./text.js";

// يفحص ملف النسخة الاحتياطية كاملاً قبل حفظ أي شيء منه
export function checkBackup(data) {
  const hasPosts = Array.isArray(data?.posts);
  const hasProfile = data?.profile != null;
  let error = null;
  if (!hasPosts && !hasProfile) error = "no-data";
  else if (hasProfile && !hasText(data.profile.name)) error = "no-name";
  return { hasPosts, hasProfile, error };
}
