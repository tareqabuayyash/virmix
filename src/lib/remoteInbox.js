import { cleanArabicText, InboxRepository } from "../generated/InboxRepository.js";
import { createSocialGraph } from "../socialGraph.js";
import { createMessageImages, IMAGE_ONLY } from "./messageImages.js";
import { createHiddenMessages } from "./moderation.js";
import { createSeenChats } from "./seenChats.js";

const TIMEOUT_MS = 8000;
/** my_inbox غير موجودة: قبل 20270125. */
const MISSING = ["PGRST202", "42883"];
export const THREADS_PAGE = 20;
/** مطابق لقيد الجدول messages. */
const MAX_MESSAGE = 2000;

/** حين لا يتاح الملف العام: قبل هجرة 20270103، أو لمن حظرك. دون جزء من معرّف الحساب. */
const NO_NAME = "مستخدم";

/** صندوق الوارد من Supabase لمستخدم مسجّل الدخول. صلاحيات القراءة والإرسال تفرضها RLS. */
export function createRemoteInbox({ client, userId, storage }) {
  const repository = new InboxRepository({ userId, storage, client, timeoutMs: TIMEOUT_MS });
  const hidden = createHiddenMessages(storage, `virmix_inbox_hidden_v1:${userId}`);
  const images = createMessageImages({ client, userId });

  const seen = createSeenChats(storage, userId);

  /** false: قبل 20270125، فلا مجلدات ولا عدّاد على الخادم. null: لم يُعرف بعد. */
  let folders = null;
  /** ما يعرفه هذا الجهاز عن كل محادثة: { unread, at }، فلا يُرسل طلب "مقروءة" دون جديد. */
  const known = new Map();

  /** أخطاء PTxxx تصل برسالة ثابتة مثل rate_limited، وهي مفتاح نص الخطأ في الواجهة. */
  async function rpc(name, args) {
    const { data, error } = await client.rpc(name, args).abortSignal(AbortSignal.timeout(TIMEOUT_MS));
    if (error) throw Object.assign(new Error(error.message), { code: error.message, missing: MISSING.includes(error.code) });
    return data;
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

  const toThread = (row) => {
    known.set(row.id, { unread: row.unread_count, at: row.last_id && row.active_at });
    return {
      id: row.id,
      folder: row.folder,
      name: row.display_name ?? (row.peer_id ? NO_NAME : "محادثة"),
      peerId: row.peer_id,
      bio: row.bio ?? "",
      avatarUrl: row.avatar_url,
      accountType: row.account_type,
      unread: row.unread_count,
      at: row.last_id && row.active_at,
      last: row.last_id && { body: hidden.has(row.last_id) ? "رسالة أبلغتَ عنها" : row.last_preview, mine: row.last_mine }
    };
  };

  /**
   * صفحة من مجلد: { items, next, unread }. unread: عدد المحادثات غير المقروءة في كل مجلد، أو null قبل 20270125 (قائمة واحدة).
   * next: يُمرَّر كما هو للصفحة التالية، أو null.
   */
  async function threads({ folder = "inbox", after = null } = {}) {
    if (folders === false) return { items: await conversations(), next: null, unread: null };
    try {
      const reply = await rpc("my_inbox", { p_folder: folder, p_limit: THREADS_PAGE, p_cursor: after?.at ?? null, p_cursor_id: after?.id ?? null });
      folders = true;
      const last = reply.threads.at(-1);
      return { items: reply.threads.map(toThread), next: reply.threads.length === THREADS_PAGE ? { at: last.active_at, id: last.id } : null, unread: reply.unread };
    } catch (error) {
      if (!error.missing) throw error;
      folders = false;
      return threads();
    }
  }

  /** محادثة واحدة في أي مجلد، أو null. */
  async function thread(id) {
    if (folders !== false) {
      try {
        const [row] = (await rpc("my_inbox", { p_only: id })).threads;
        folders = true;
        return row ? toThread(row) : null;
      } catch (error) {
        if (!error.missing) throw error;
        folders = false;
      }
    }
    return (await conversations()).find(chat => chat.id === id) ?? null;
  }

  /** يصفّر العدّاد على الخادم حتى آخر رسالة ظهرت، إن كان فيها جديد. الفشل يعيد المحاولة مع الفتحة التالية. */
  function markRead(conversationId, newest) {
    const state = known.get(conversationId);
    if (!folders || !state || (!state.unread && Date.parse(newest.createdAt) <= Date.parse(state.at ?? 0))) return;
    known.set(conversationId, { unread: 0, at: newest.createdAt });
    // الإرسال يصفّره على الخادم
    if (newest.senderId === userId && !state.unread) return;
    rpc("mark_conversation_read", { p_conversation_id: conversationId, p_seen_at: newest.createdAt }).catch(() => known.set(conversationId, { ...state, unread: state.unread || 1 }));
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
    return active.map(c => {
      const peerId = peerOf(c);
      const profile = profiles.get(peerId);
      return {
        id: c.id,
        name: profile?.display_name ?? (peerId ? NO_NAME : "محادثة"),
        peerId,
        bio: profile?.bio ?? "",
        avatarUrl: profile?.avatar_url ?? null,
        accountType: profile?.account_type ?? null,
        unread: Number(Boolean(c.messages[0]) && c.messages[0].sender_id !== userId && seen.isNew(c.id, c.messages[0].created_at)),
        at: c.messages[0]?.created_at ?? null,
        last: c.messages[0] && hidden.has(c.messages[0].id) ? { body: "رسالة أبلغتَ عنها" } : c.messages[0] ?? null
      };
    });
  }

  async function messages(conversationId, options) {
    const page = await repository.list(conversationId, options);
    const withImage = page.source === "remote" ? await images.among(page.items.filter(m => m.status === "sent").map(m => m.id)).catch(() => new Set()) : new Set();
    const newest = page.items.find(m => m.status === "sent");
    if (!options?.cursor && newest) {
      seen.mark(conversationId, newest.createdAt);
      if (page.source === "remote") markRead(conversationId, newest);
    }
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
    threads,
    thread,
    messages,
    /** طلب رسالة إلى الوارد. */
    accept: (conversationId) => rpc("accept_message_request", { p_conversation_id: conversationId }),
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
      seen.clear();
    },
    listPending: () => repository.listPending(),
    // لا يستدعيها التطبيق أبداً: تُشغَّل يدوياً من وحدة التحكم (docs/README.md)
    flushPending: () => repository.flushPending()
  };
}
