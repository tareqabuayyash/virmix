// تغذية MixCut المرتبة على الخادم (20270121)، مع عودة آمنة إلى mixcut_feed: الأحدث أولاً.
/** حد get_mixcut_feed_v1. بعده تنتهي القائمة حتى التحديث التالي. */
const MAX_SHOWN = 300;

/**
 * rpc(name, args): وعد، ويرمي خطأ يحمل status. يعيد دالة بشكل createFeed: (cursor, limit) => صفحة. cursor = null: بداية جديدة.
 * الخادم لا يحفظ موضع القارئ، فتُرسل معه المقاطع التي ظهرت.
 */
export function createRankedFeed(rpc) {
  /** false: الدالة غير موجودة أو أوقفها المشرف، فلا تُطلب مرة أخرى في هذه الصفحة. */
  let available = true;
  let shown = [];
  /** غير null: تعذّر الترتيب في منتصف القائمة، فتكملها التغذية الزمنية من أولها. المكرر يحذفه createFeed. */
  let chronological = null;

  async function newest(limit) {
    const page = await rpc("mixcut_feed", { p_before_created_at: chronological.createdAt, p_before_id: chronological.id, p_limit: limit });
    const last = page.at(-1);
    if (last) chronological = { createdAt: last.created_at, id: last.id };
    return page;
  }

  return async function feed(cursor, limit) {
    if (!cursor) {
      shown = [];
      chronological = available ? null : { createdAt: null, id: null };
    }
    if (chronological) return newest(limit);
    if (shown.length >= MAX_SHOWN) return [];
    try {
      const page = await rpc("get_mixcut_feed_v1", { p_limit: limit, p_shown: shown });
      shown = [...shown, ...page.map(({ id }) => id)].slice(0, MAX_SHOWN);
      return page;
    } catch (error) {
      // دون اتصال أو بجلسة منتهية: لن تنجح الأخرى أيضاً
      if (!error.status || error.status === 401) throw error;
      if (error.status === 404) available = false;
      chronological = { createdAt: null, id: null };
      return newest(limit);
    }
  };
}
