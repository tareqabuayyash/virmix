import { InboxRepository } from "../generated/InboxRepository.js";

const TIMEOUT_MS = 8000;

/** صندوق الوارد من Supabase لمستخدم مسجّل الدخول. صلاحيات القراءة والإرسال تفرضها RLS. */
export function createRemoteInbox({ client, userId, storage }) {
  const repository = new InboxRepository({ userId, storage, client, timeoutMs: TIMEOUT_MS });

  async function conversations() {
    const { data, error } = await client
      .from("conversations")
      .select("id,last_message_at,conversation_members(user_id),messages(body)")
      .order("last_message_at", { ascending: false })
      .order("created_at", { referencedTable: "messages", ascending: false })
      .limit(1, { referencedTable: "messages" })
      .limit(50)
      .abortSignal(AbortSignal.timeout(TIMEOUT_MS));
    if (error) throw new Error(error.message);

    return data.map(c => {
      const peer = c.conversation_members.find(m => m.user_id !== userId);
      return {
        id: c.id,
        // لا يوجد جدول profiles بعد، فيُعرض جزء من المعرّف بدل الاسم
        name: peer ? `مستخدم ${peer.user_id.slice(0, 8)}` : "محادثة",
        last: c.messages[0] ?? null
      };
    });
  }

  async function messages(conversationId, options) {
    const page = await repository.list(conversationId, options);
    return { ...page, items: page.items.map(m => ({ ...m, mine: m.senderId === userId })) };
  }

  return {
    conversations,
    messages,
    send: (conversationId, text, key) => repository.send(conversationId, text, key),
    clearLocal: () => repository.clearLocal(),
    listPending: () => repository.listPending(),
    // لا يستدعيها التطبيق أبداً: تُشغَّل يدوياً من وحدة التحكم (docs/README.md)
    flushPending: () => repository.flushPending()
  };
}
