import { hasText } from "./text.js";

export const normalizePosts = (list) => (Array.isArray(list) ? list : [])
  .filter(p => p && typeof p === "object")
  .map(p => hasText(p.author) ? p : { ...p, author: "مستخدم" });

/**
 * للعرض فقط: لا حقل رؤية على الخادم بعد، وRLS تحصر المنشور بصاحبه. لا يُبنى عليها قرار وصول.
 * قيمة غائبة أو غير معروفة: public.
 */
export const visibilityOf = (post) => (post?.visibility === "friends" ? "friends" : "public");

const KEY = "virmix_pro_v1";

/** المنشورات على هذا الجهاز. seed(): ما يُحفظ عند أول تشغيل. save يرمي إن امتلأت مساحة المتصفح. */
export function createPostStore(storage, seed) {
  const save = (list) => storage.setItem(KEY, JSON.stringify(normalizePosts(list)));
  return {
    save,
    load() {
      try {
        const raw = storage.getItem(KEY);
        if (raw !== null) return normalizePosts(JSON.parse(raw));
        const first = seed();
        storage.setItem(KEY, JSON.stringify(first));
        return first;
      } catch { return []; }
    }
  };
}
