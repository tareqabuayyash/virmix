import { InboxRepository } from "../generated/InboxRepository.js";
import { createSocialGraph } from "../socialGraph.js";
import { createHiddenMessages } from "./moderation.js";

const TIMEOUT_MS = 8000;

// حين لا يتاح الملف العام: قبل هجرة 20270103، أو لمن حظرك
const peerName = (id) => `مستخدم ${id.slice(0, 8)}`;

/** صندوق الوارد من Supabase لمستخدم مسجّل الدخول. صلاحيات القراءة والإرسال تفرضها RLS. */
export function createRemoteInbox({ client, userId, storage }) {
  const repository = new InboxRepository({ userId, storage, client, timeoutMs: TIMEOUT_MS });
  const hidden = createHiddenMessages(storage, `virmix_inbox_hidden_v1:${userId}`);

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
      .select("id,last_message_at,conversation_members(user_id),messages(id,body)")
      .order("last_message_at", { ascending: false })
      .order("created_at", { referencedTable: "messages", ascending: false })
      .limit(1, { referencedTable: "messages" })
      .limit(50)
      .abortSignal(AbortSignal.timeout(TIMEOUT_MS));
    if (error) throw new Error(error.message);

    const peerOf = (c) => c.conversation_members.find(m => m.user_id !== userId)?.user_id ?? null;
    const profiles = await publicProfiles(data.map(peerOf));
    return data.map(c => {
      const peerId = peerOf(c);
      const profile = profiles.get(peerId);
      return {
        id: c.id,
        name: profile?.display_name ?? (peerId ? peerName(peerId) : "محادثة"),
        peerId,
        bio: profile?.bio ?? "",
        avatarUrl: profile?.avatar_url ?? null,
        last: c.messages[0] && hidden.has(c.messages[0].id) ? { body: "رسالة أبلغتَ عنها" } : c.messages[0] ?? null
      };
    });
  }

  async function messages(conversationId, options) {
    const page = await repository.list(conversationId, options);
    return { ...page, items: hidden.filter(page.items).map(m => ({ ...m, mine: m.senderId === userId })) };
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
    return data.map(({ blocked_id: id }) => ({ id, name: profiles.get(id)?.display_name ?? peerName(id) }));
  }

  async function report(messageId, reason) {
    await rpc("report_message", { p_message_id: messageId, p_reason: reason });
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
    clearLocal: () => repository.clearLocal(),
    listPending: () => repository.listPending(),
    // لا يستدعيها التطبيق أبداً: تُشغَّل يدوياً من وحدة التحكم (docs/README.md)
    flushPending: () => repository.flushPending()
  };
}
