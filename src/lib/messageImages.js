// صور الرسائل الخاصة على الخادم (20270117): حجز، ثم رفع، ثم إرسال. العضوية والحظر والحدود يفرضها الخادم.
const TIMEOUT_MS = 20000;
const BUCKET = "message-images";
const MISSING = ["PGRST202", "PGRST205", "42883", "42P01"];
/** نص الرسالة حين لا يُكتب مع الصورة شيء، كما في send_image_message. */
export const IMAGE_ONLY = "📷 صورة";

const fail = (code) => Object.assign(new Error(code), { code });

export function createMessageImages({ client, userId }) {
  const files = () => client.storage.from(BUCKET);
  const pathOf = ({ senderId, conversationId, idempotencyKey }) => `${senderId}/${conversationId}/${idempotencyKey}.jpg`;

  async function call(name, params) {
    const { data, error, status } = await client.rpc(name, params).abortSignal(AbortSignal.timeout(TIMEOUT_MS));
    if (!error) return data;
    if (MISSING.includes(error.code)) throw fail("image_unavailable");
    throw fail(status === 429 ? "too_fast" : /^[a-z_]+$/.test(error.message) ? error.message : "offline");
  }

  return {
    /** المفتاح نفسه عند إعادة المحاولة: لا ملف ثانٍ ولا رسالة ثانية ولا استهلاك للحد. يعيد معرّف الرسالة. */
    async send(conversationId, body, blob, idempotencyKey) {
      const key = { p_conversation_id: conversationId, p_idempotency_key: idempotencyKey };
      const path = await call("prepare_message_image", key);
      const { error } = await files().upload(path, blob, { contentType: "image/jpeg", upsert: false });
      try {
        return (await call("send_image_message", { p_conversation_id: conversationId, p_body: body, p_idempotency_key: idempotencyKey })).id;
      } catch (reason) {
        // فشل الرفع لا يُحكم به وحده: قد يكون الملف أو الرسالة وصلا في محاولة سابقة، والخادم يعرف
        throw error && ["image_missing", "offline"].includes(reason.code) ? fail("image_upload") : reason;
      }
    },
    /** معرّفات الرسائل التي لها صورة. قبل الهجرة أو عند انقطاع: لا شيء، ويبقى نص الرسالة. */
    async among(ids) {
      if (!ids.length) return new Set();
      const { data, error } = await client.from("message_images").select("message_id").in("message_id", ids).abortSignal(AbortSignal.timeout(TIMEOUT_MS));
      return new Set(error ? [] : data.map(row => row.message_id));
    },
    async open(message) {
      const { data, error } = await files().download(pathOf(message));
      if (error) throw fail("image_open");
      return data;
    },
    /** ملف رُفع ولم تُرسل رسالته. الفشل لا يهم: لا يراه أحد غير صاحبه. */
    cancel: (conversationId, idempotencyKey) => files().remove([pathOf({ senderId: userId, conversationId, idempotencyKey })]).catch(() => {})
  };
}

/** قبل حذف الحساب: حذفه لا يحذف ملفات Storage. يرمي إن تعذّر. المجلد: <المستخدم>/<المحادثة>/<الملف>. */
export const createFileCleaner = (bucket) => async function removeAll(client, userId) {
  const files = client.storage.from(bucket);
  async function names(folder) {
    const { data, error } = await files.list(folder, { limit: 100 });
    if (error && /not found/i.test(error.message ?? "")) return []; // قبل الهجرة
    if (error) throw fail("failed");
    return data.map(({ name }) => `${folder}/${name}`);
  }
  for (;;) {
    const folders = await names(userId);
    if (!folders.length) return;
    for (const folder of folders) {
      const paths = await names(folder);
      if (!paths.length) continue;
      const removed = await files.remove(paths);
      if (removed.error || !removed.data?.length) throw fail("failed");
    }
  }
};
export const removeMessageImages = createFileCleaner(BUCKET);
