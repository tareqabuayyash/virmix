// المقاطع المحفوظة على هذا الجهاز، كالمنشورات المحفوظة. المعرّفات وحدها: المقطع نفسه يُقرأ من الخادم، فما أُزيل لا يظهر.
const KEY = "virmix_saved_clips_v1";
/** الأقدم يخرج أولاً. المعرّفات تُرسل في طلب واحد، فطولها محدود. */
const MAX_SAVED = 100;

export function createSavedClips(storage) {
  function ids() {
    try {
      const data = JSON.parse(storage.getItem(KEY));
      return Array.isArray(data) ? data.filter(id => typeof id === "string") : [];
    } catch { return []; }
  }
  return {
    /** الأحدث حفظاً أولاً. */
    ids,
    has: (id) => ids().includes(id),
    /** يعيد الحالة الجديدة. يرمي إن امتلأت مساحة المتصفح. */
    toggle(id) {
      const rest = ids().filter(each => each !== id);
      const saved = rest.length === ids().length;
      storage.setItem(KEY, JSON.stringify(saved ? [id, ...rest].slice(0, MAX_SAVED) : rest));
      return saved;
    }
  };
}
