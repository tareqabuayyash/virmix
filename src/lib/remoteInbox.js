import { cleanArabicText, InboxRepository } from "../generated/InboxRepository.js";
import { createSocialGraph } from "../socialGraph.js";
import { createMessageImages, IMAGE_ONLY } from "./messageImages.js";
import { createHiddenMessages } from "./moderation.js";

const TIMEOUT_MS = 8000;
/** مطابق لقيد الجدول messages. */
const MAX_MESSAGE = 2000;

/** حين لا يتاح الملف العام: قبل هجرة 20270103، أو لمن حظرك. دون جزء من معرّف الحساب. */
const NO_NAME = "مستخدم";

/** صندوق الوارد من Supabase لمستخدم مسجّل الدخول. صلاحيات القراءة والإرسال تفرضها RLS. */
export function createRemoteInbox({ client, userId, storage }) {
  const repository = new InboxRepository({ userId, storage, client, timeoutMs: TIMEOUT_MS });
  const hidden = createHiddenMessages(storage, `virmix_inbox_hidden_v1:${userId}`);
  const images = createMessageImages({ client, userId });

  /** آخر ما فُتح من كل محادثة، على هذا الجهاز وحده: الطرف الآخر لا يعرف أنك قرأت. */
  const seenKey = `virmix_inbox_seen_v1:${userId}`;
  function seen() {
    try { return JSON.parse(storage.getItem(seenKey)) ?? {}; } catch { return {}; }
  }
  function markSeen(id, createdAt) {
    try { storage.setItem(seenKey, JSON.stringify({ ...seen(), [id]: createdAt })); } catch { /* تبقى معلّمة جديدة */ }
  }

  /** أخطاء PTxxx تصل برسالة ثابتة مثل rate_limited، وهي مفتاح نص الخطأ في الواجهة. */
  async function rpc(name, args) {
    const { error } = await client.rpc(name, args).abortSignal(AbortSignal.timeout(TIMEOUT_MS));
    if (error) throw Object.assign(new Error(error.message), { code: error.message });
  }

  /** الملف العام للآخرين: الاسم والصورة والنبذة فقط. فشله لا يمنع عرض القائمة. */
  async function publicProfiles(ids) {
    const known = ids.filter(Boolean).slice(0, 100);
    if (!known.length) return new Map();
    try {
      const { data, error } = await client.rpc("public_profiles", { p_ids: known }).abortSignal(AbortSignal.timeout(TIMEOUT_MS));
      return new Map(error ? [] : data.map(row => [row.id, row]));
    } catch { return new Map(); }
  }

  async function conversations() {
    const { data, error } = await client
      .from("conversations")
      .select("id,created_by,last_message_at,conversation_members(user_id),messages(id,body,sender_id,created_at)")
      .order("last_message_at", { ascending: false })
      .order("created_at", { referencedTable: "messages", ascending: false })
      .limit(1, { referencedTable: "messages" })
      .limit(50)
      .abortSignal(AbortSignal.timeout(TIMEOUT_MS));
    if (error) throw new Error(error.message);

    const peerOf = (c) => c.conversation_members.find(m => m.user_id !== userId)?.user_id ?? null;
    // محادثة فتحها غيرك ولم يكتب فيها شيئاً: لا تظهر لك
    const active = data.filter(c => c.messages.length || c.created_by === userId);
    const profiles = await publicProfiles(active.map(peerOf));
    const opened = seen();
    return active.map(c => {
      const peerId = peerOf(c);
      const profile = profiles.get(peerId);
      return {
        id: c.id,
        name: profile?.display_name ?? (peerId ? NO_NAME : "محادثة"),
        peerId,
        bio: profile?.bio ?? "",
        avatarUrl: profile?.avatar_url ?? null,
        unread: Boolean(c.messages[0]) && c.messages[0].sender_id !== userId && !(Date.parse(opened[c.id]) >= Date.parse(c.messages[0].created_at)),
        at: c.messages[0]?.created_at ?? null,
        last: c.messages[0] && hidden.has(c.messages[0].id) ? { body: "رسالة أبلغتَ عنها" } : c.messages[0] ?? null
      };
    });
  }

  async function messages(conversationId, options) {
    const page = await repository.list(conversationId, options);
    const withImage = page.source === "remote" ? await images.among(page.items.filter(m => m.status === "sent").map(m => m.id)).catch(() => new Set()) : new Set();
    const newest = page.items.find(m => m.status === "sent");
    if (!options?.cursor && newest) markSeen(conversationId, newest.createdAt);
    return {
      ...page,
      items: hidden.filter(page.items).map(m => {
        const image = withImage.has(m.id);
        return { ...m, mine: m.senderId === userId, image, body: image && m.body === IMAGE_ONLY ? "" : m.body };
      })
    };
  }

  async function blocked() {
    const { data, error } = await client
      .from("user_blocks")
      .select("blocked_id")
      .order("created_at", { ascending: false })
      .limit(200)
      .abortSignal(AbortSignal.timeout(TIMEOUT_MS));
    if (error) throw new Error(error.message);
    const profiles = await publicProfiles(data.map(row => row.blocked_id));
    return data.map(({ blocked_id: id }) => ({ id, name: profiles.get(id)?.display_name ?? NO_NAME }));
  }

  async function report(messageId, reason, { image = false } = {}) {
    await rpc(image ? "report_image_message" : "report_message", { p_message_id: messageId, p_reason: reason });
    hidden.add(messageId);
  }

  return {
    userId,
    graph: createSocialGraph({ client, userId }),
    conversations,
    messages,
    send: (conversationId, text, key) => repository.send(conversationId, text, key),
    // الإخفاء ومنع الإرسال في الاتجاهين تفرضهما قاعدة البيانات
    block: (peerId) => rpc("block_user", { p_user_id: peerId }),
    unblock: (peerId) => rpc("unblock_user", { p_user_id: peerId }),
    blocked,
    report,
    /** محادثة مع شخص، الموجودة أو جديدة. الحد اليومي (10) تفرضه القاعدة. يعيد معرّفها. */
    async start(peerId) {
      const { data, error } = await client.rpc("start_direct_conversation", { p_other_user_id: peerId }).abortSignal(AbortSignal.timeout(TIMEOUT_MS));
      if (error) throw Object.assign(new Error(error.message), { code: error.message });
      return data;
    },
    /** نص فارغ مسموح مع الصورة. */
    async sendImage(conversationId, text, blob, key) {
      const body = cleanArabicText(text);
      if ([...body].length > MAX_MESSAGE) throw Object.assign(new Error("message_too_long"), { code: "message_too_long" });
      return images.send(conversationId, body, blob, key);
    },
    openImage: (message) => images.open(message),
    cancelImage: images.cancel,
    discard: (key) => repository.discard(key),
    clearLocal() {
      repository.clearLocal();
      storage.removeItem(seenKey);
    },
    listPending: () => repository.listPending(),
    // لا يستدعيها التطبيق أبداً: تُشغَّل يدوياً من وحدة التحكم (docs/README.md)
    flushPending: () => repository.flushPending()
  };
}
