import { hasText } from "./text.js";

export const normalizePosts = (list) => (Array.isArray(list) ? list : [])
  .filter(p => p && typeof p === "object")
  .map(p => hasText(p.author) ? p : { ...p, author: "مستخدم" });

/**
 * private ما لم يؤكد الخادم أنه عام: منشور قديم، أو لم يصل بعد، أو قيمته غير معروفة. الحماية نفسها في RLS (20270108).
 */
export const visibilityOf = (post) => (post?.synced === true && post.visibility === "public" ? "public" : "private");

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
