// حذف الحساب: الملفات أولاً ثم الحساب. الترتيب مقصود: الصورة الشخصية والغلاف بروابط عامة،
// وانقطاع بعد حذف الحساب كان سيتركهما منشورين بلا صاحب يحذفهما. والعكس يُعاد: كل خطوة هنا تقبل التكرار.
const TIMEOUT_MS = 15000;

/** storage.remove يعيد الخطأ ولا يرميه. مجلد لم يُنشأ بعد: لا شيء يُحذف. */
async function removed(remove) {
  const reply = await remove();
  if (reply?.error && !/not found/i.test(reply.error.message ?? "")) throw reply.error;
}

/** انقطع الرد: قد يكون الخادم حذف الحساب فعلاً، فيُسأل بدل التخمين. null: تعذّر السؤال أيضاً. */
async function isGone(client) {
  try {
    const { error } = await client.auth.getUser();
    return !error ? false : error.code === "user_not_found" ? true : null;
  } catch { return null; }
}

/**
 * files: دوال تحذف ملفات صاحب الجلسة. تعيد { error }، بشكل رد Supabase:
 * images_failed: بقي ملف، فلم يُطلب حذف الحساب. account_kept: حُذفت الملفات وبقي الحساب.
 * account_unknown: لا يُعرف أحُذف الحساب أم لا.
 */
export async function removeAccount({ client, files }) {
  // تنتهي كلها قبل الرد: إعادة المحاولة لا تسابق حذفاً ما زال جارياً
  const results = await Promise.allSettled(files.map(removed));
  if (results.some(({ status }) => status === "rejected")) return { error: { message: "images_failed" } };
  let error;
  try {
    ({ error } = await client.rpc("delete_my_account").abortSignal(AbortSignal.timeout(TIMEOUT_MS)));
  } catch (thrown) { error = thrown; }
  if (!error || error.message === "reauthentication_required") return { error };
  const gone = await isGone(client);
  return { error: gone ? null : { message: gone === null ? "account_unknown" : "account_kept" } };
}
