// منشورات الحساب على الخادم (20270107_posts.sql). خاصة بصاحبها، وRLS تفرض ذلك لا هذا الملف.
const TIMEOUT_MS = 10000;
const PAGE = 500;
const BUCKET = "post-images";
const COLUMNS = "client_id,kind,body,media_url,has_image,repost_clip,repost_post";
const MISSING = ["42P01", "PGRST205"];
const INVALID = ["23514", "22P02", "22001"];

const postError = (code) => Object.assign(new Error(code), { code });
const pathOf = (userId, clientId) => `${userId}/${clientId}.jpg`;

/** unavailable: الهجرة غير مطبّقة. deleted: حُذف من جهاز آخر. invalid: لن يُقبل مهما أُعيد. */
function codeOf(error) {
  if (MISSING.includes(error.code)) return "unavailable";
  if (INVALID.includes(error.code)) return "invalid";
  if (error.message === "post_deleted") return "deleted";
  return error.message === "rate_limited" ? "rate_limited" : "failed";
}

async function run(query) {
  const { data, error } = await query.abortSignal(AbortSignal.timeout(TIMEOUT_MS));
  if (!error) return data;
  if (error.code === "23505") return null; // وصل في محاولة سابقة
  throw postError(codeOf(error));
}

export function createRemotePosts(client, userId) {
  const files = () => client.storage.from(BUCKET);

  async function all(table, columns) {
    const rows = [];
    for (;;) {
      const page = await run(client.from(table).select(columns).order("client_id").range(rows.length, rows.length + PAGE - 1));
      rows.push(...page);
      if (page.length < PAGE) return rows;
    }
  }

  return {
    async list() {
      // المحذوف أخيراً: منشور حُذف بين الطلبين يظهر في سجل الحذف فلا يُعاد
      const rows = await all("posts", COLUMNS);
      return { rows, deleted: (await all("deleted_posts", "client_id")).map(({ client_id: id }) => id) };
    },
    add: (row) => run(client.from("posts").insert(row)),
    async addImage(clientId, blob) {
      const { error } = await files().upload(pathOf(userId, clientId), blob, { contentType: "image/jpeg", upsert: false });
      if (error && !/exists|duplicate/i.test(error.message ?? "")) throw postError("failed");
    },
    /** الصورة أولاً: إن انقطع الاتصال بعدها يُعاد الحذف كاملاً، ولا تبقى صورة بلا منشور. */
    async remove(clientId) {
      const { error } = await files().remove([pathOf(userId, clientId)]);
      if (error) throw postError("failed");
      await run(client.from("posts").delete().eq("client_id", clientId));
    },
    async image(clientId) {
      const { data, error } = await files().download(pathOf(userId, clientId));
      if (error) throw postError("failed");
      return data;
    }
  };
}

/** قبل حذف الحساب: حذف الحساب لا يحذف ملفات Storage. يرمي إن تعذّر، فلا تبقى صور بلا صاحب. */
export async function removePostImages(client, userId) {
  const files = client.storage.from(BUCKET);
  for (;;) {
    const { data, error } = await files.list(userId, { limit: 100 });
    if (error && /not found/i.test(error.message ?? "")) return; // المجلد غير موجود قبل الهجرة
    if (error) throw postError("failed");
    if (!data.length) return;
    const removed = await files.remove(data.map(({ name }) => `${userId}/${name}`));
    if (removed.error || !removed.data?.length) throw postError("failed");
  }
}
