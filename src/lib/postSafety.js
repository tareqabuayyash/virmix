// الإبلاغ عن منشور على الخادم وحظر صاحبه (20261227 و20270109). المنشورات المحلية القديمة لها moderation.js.
const TIMEOUT_MS = 10000;
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const MISSING = ["PGRST202", "42883"];
const KNOWN = ["post_not_found", "rate_limited", "own_content", "not_authenticated"];

export const SAFETY_ERRORS = {
  unavailable: "الإبلاغ عن المنشورات غير متاح بعد، ولم يُرسل شيء. حاول لاحقاً",
  post_not_found: "لم يعد هذا المنشور متاحاً",
  rate_limited: "بلغت الحد اليومي. حاول غداً",
  own_content: "هذا منشورك. يمكنك حذفه أو جعله خاصاً",
  not_authenticated: "سجّل الدخول أولاً",
  failed: "تعذّر الإرسال. تحقق من الاتصال وأعد المحاولة"
};

/** { id, authorId } لمنشور شخص آخر جاء من الخادم، أو null لمنشور محلي أو مرجع تالف. */
export function serverRef(post) {
  const { id, authorId } = post?.server ?? {};
  return UUID.test(id ?? "") && UUID.test(authorId ?? "") ? { id, authorId } : null;
}

export function createPostSafety(client) {
  async function call(name, params) {
    const { error } = await client.rpc(name, params).abortSignal(AbortSignal.timeout(TIMEOUT_MS));
    if (!error) return;
    const code = MISSING.includes(error.code) ? "unavailable" : KNOWN.includes(error.message) ? error.message : "failed";
    throw Object.assign(new Error(code), { code });
  }
  return {
    report: (postId, reason) => call("report_post", { p_post_id: postId, p_reason: reason }),
    /** الحظر نفسه المستخدم في الرسائل: يشملها، ويخفي المنشورات العامة في الاتجاهين. */
    block: (userId) => call("block_user", { p_user_id: userId })
  };
}
