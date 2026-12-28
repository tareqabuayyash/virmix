import { mixcutError, withRetry } from "./core.js";

const TIMEOUT_MS = 10000;
const timeout = () => AbortSignal.timeout(TIMEOUT_MS);

/** كل نداءات Supabase الخاصة بـ MixCut، مع إعادة المحاولة وتجديد الجلسة. */
export function createApi(client) {
  async function once(request) {
    const { data, error, status } = await request();
    if (!error) return data;
    // أخطاء Edge Functions تحمل الاستجابة في context
    const response = error.context instanceof Response ? error.context : null;
    const body = response ? await response.json().catch(() => null) : null;
    throw mixcutError(body?.error ?? error.message, response?.status ?? status ?? 0);
  }

  async function call(request, options) {
    try {
      return await withRetry(() => once(request), options);
    } catch (error) {
      if (error.status !== 401) throw error;
      const { error: expired } = await client.auth.refreshSession();
      if (expired) throw mixcutError("session_expired", 401);
      return withRetry(() => once(request), options);
    }
  }

  const rpc = (name, args) => call(() => client.rpc(name, args).abortSignal(timeout()));

  return {
    isSignedIn: async () => Boolean((await client.auth.getSession()).data.session),
    feed: (cursor, limit) => rpc("mixcut_feed", {
      p_before_created_at: cursor?.createdAt ?? null, p_before_id: cursor?.id ?? null, p_limit: limit
    }),
    get: async (id) => (await rpc("mixcut_get", { p_id: id }))[0] ?? null,
    mine: () => rpc("mixcut_mine"),
    setLike: (id, liked) => rpc("mixcut_set_like", { p_mixcut_id: id, p_liked: liked }),
    // آمنتان للتكرار: قاعدة البيانات تتجاهل البلاغ والحظر المكررين
    report: (id, reason) => rpc("report_mixcut", { p_mixcut_id: id, p_reason: reason }),
    block: (id) => rpc("block_mixcut_creator", { p_mixcut_id: id }),
    /** يسأل الدالة عن مقطع قيد المعالجة. دون إعادة محاولة أو تجديد جلسة، فالتحديث الدوري يعيدها. */
    checkStatus: (id) => once(() => client.functions.invoke("mixcut/status", { body: { mixcutId: id }, timeout: TIMEOUT_MS })),
    uploadIntent: (body) => call(() => client.functions.invoke("mixcut/upload-intent", { body, timeout: TIMEOUT_MS * 2 }))
  };
}
