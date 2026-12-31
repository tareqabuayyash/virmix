// إعجابات المنشورات العامة وتعليقاتها على الخادم (20270112). كل شرط وصول وكل حد يفرضه الخادم لا هذا الملف.
const TIMEOUT_MS = 10000;
const MISSING = ["PGRST202", "42883"];
const KNOWN = ["post_not_found", "comment_not_found", "rate_limited", "invalid_comment", "own_content", "not_authenticated"];
export const MAX_COMMENT = 300;
export const COMMENTS_PAGE = 10;
const MAX_IDS = 50;

export const INTERACTION_ERRORS = {
  unavailable: "التفاعل غير متاح بعد",
  post_not_found: "لم يعد هذا المنشور متاحاً",
  comment_not_found: "لم يعد هذا التعليق متاحاً",
  rate_limited: "محاولات كثيرة. انتظر قليلاً ثم أعد المحاولة",
  invalid_comment: `اكتب تعليقاً حتى ${MAX_COMMENT} حرف`,
  own_content: "هذا تعليقك. يمكنك حذفه",
  not_authenticated: "سجّل الدخول أولاً",
  failed: "تعذّر الإرسال. تحقق من الاتصال وأعد المحاولة"
};

export function createInteractions(client) {
  async function call(name, params) {
    const { data, error } = await client.rpc(name, params).abortSignal(AbortSignal.timeout(TIMEOUT_MS));
    if (!error) return data;
    const code = MISSING.includes(error.code) ? "unavailable" : KNOWN.includes(error.message) ? error.message : "failed";
    throw Object.assign(new Error(code), { code });
  }
  return {
    /** منشور لا يحق للقارئ يغيب من الرد. */
    async stats(ids) {
      const rows = [];
      for (let i = 0; i < ids.length; i += MAX_IDS) rows.push(...await call("post_stats", { p_ids: ids.slice(i, i + MAX_IDS) }));
      return rows;
    },
    /** بشكل رد createLike: { liked, likes_count }. */
    setLike: async (postId, liked) => (await call("set_post_like", { p_post_id: postId, p_liked: liked }))[0],
    comments: (postId, after = null) =>
      call("post_comments_page", { p_post_id: postId, p_before: after?.created_at ?? null, p_before_id: after?.id ?? null }),
    /** clientId ثابت لكل تعليق: إعادة الإرسال لا تكرره. */
    addComment: async (postId, clientId, body) => (await call("add_post_comment", { p_post_id: postId, p_client_id: clientId, p_body: body }))[0],
    removeComment: (id) => call("delete_post_comment", { p_comment_id: id }),
    reportComment: (id, reason) => call("report_comment", { p_comment_id: id, p_reason: reason })
  };
}
