// اختيارات قائمة المنشور على هذا الجهاز: المنشورات المخفية، وكتم الإشعارات لكل منشور.
const KEY = "virmix_post_prefs_v1";
const HOUR = 60 * 60 * 1000;
/** مدة الكتم بالمللي ثانية. null: دائماً. */
export const MUTE_FOR = { hour: HOUR, day: 24 * HOUR, always: null };

export function createPostPrefs(storage, now = Date.now) {
  function read() {
    let data = null;
    try { data = JSON.parse(storage.getItem(KEY)); } catch { /* بيانات تالفة: نبدأ من جديد */ }
    const muted = data?.muted && typeof data.muted === "object" ? data.muted : {};
    return {
      hidden: Array.isArray(data?.hidden) ? data.hidden : [],
      // المنتهي يُهمل عند القراءة، ويُحذف مع أول حفظ
      muted: Object.fromEntries(Object.entries(muted).filter(([, until]) => until === "always" || until > now()))
    };
  }
  const update = (change) => storage.setItem(KEY, JSON.stringify({ ...read(), ...change }));

  return {
    hide: (id) => update({ hidden: [...new Set([...read().hidden, id])] }),
    hiddenCount: () => read().hidden.length,
    showHidden: () => update({ hidden: [] }),
    filter(posts) {
      const hidden = new Set(read().hidden);
      return hidden.size ? posts.filter(({ id }) => !hidden.has(id)) : posts;
    },
    /** duration: مفتاح من MUTE_FOR. */
    mute: (id, duration) => update({ muted: { ...read().muted, [id]: MUTE_FOR[duration] === null ? "always" : now() + MUTE_FOR[duration] } }),
    unmute(id) {
      const { [id]: _removed, ...muted } = read().muted;
      update({ muted });
    },
    /** وقت انتهاء الكتم، أو "always"، أو null إذا لم يكن مكتوماً. */
    mutedUntil: (id) => read().muted[id] ?? null
  };
}
