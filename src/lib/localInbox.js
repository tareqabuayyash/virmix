import { InboxRepository } from "../generated/InboxRepository.js";
import { mockConversations, mockUserId } from "../mocks/inbox.js";
import { createHiddenMessages } from "./moderation.js";

export const MAX_MESSAGE = 2000;
const BLOCKED_KEY = "virmix_inbox_blocked_v1";

/** طبقة محلية: InboxRepository دون عميل، فلا اتصال بالشبكة. */
export function createLocalInbox(storage) {
  const repository = new InboxRepository({ userId: mockUserId, storage });

  const hidden = createHiddenMessages(storage, "virmix_inbox_hidden_v1");
  const blockedIds = () => {
    try {
      const ids = JSON.parse(storage.getItem(BLOCKED_KEY));
      return Array.isArray(ids) ? ids : [];
    } catch { return []; }
  };
  const saveBlocked = (ids) => storage.setItem(BLOCKED_KEY, JSON.stringify(ids));

  const mocksOf = (conversationId) => {
    const chat = mockConversations.find(c => c.id === conversationId);
    if (!chat) throw new Error("unknown_conversation");
    return chat.messages;
  };

  /** الأحدث أولاً. الرسائل الوهمية تُعرض بعد آخر صفحة ولا تُحفظ في المستودع. */
  async function messages(conversationId, { cursor = null, limit = 20 } = {}) {
    const mocks = mocksOf(conversationId);
    const page = await repository.list(conversationId, { cursor, limit });
    const items = page.nextCursor ? page.items : [...page.items, ...mocks];
    return {
      items: hidden.filter(items).map(m => ({ ...m, mine: m.senderId === mockUserId })),
      nextCursor: page.nextCursor
    };
  }

  async function conversations() {
    const blocked = blockedIds();
    const list = await Promise.all(mockConversations.filter(c => !blocked.includes(c.id)).map(async ({ id, name }) => (
      { id, name, peerId: id, last: (await messages(id, { limit: 1 })).items[0] ?? null }
    )));
    const time = ({ last }) => (last ? Date.parse(last.createdAt) : 0);
    return list.sort((a, b) => time(b) - time(a));
  }

  async function send(conversationId, text, idempotencyKey) {
    mocksOf(conversationId);
    if (blockedIds().includes(conversationId)) throw Object.assign(new Error("not_allowed"), { code: "not_allowed" });
    return repository.send(conversationId, text, idempotencyKey);
  }

  return {
    conversations,
    messages,
    send,
    // كل محادثة وهمية مع شخص واحد، فمعرّفها يقوم مقام معرّفه
    block: async (peerId) => saveBlocked([...new Set([...blockedIds(), peerId])]),
    unblock: async (peerId) => saveBlocked(blockedIds().filter(id => id !== peerId)),
    blocked: async () => mockConversations.filter(c => blockedIds().includes(c.id)).map(({ id, name }) => ({ id, name })),
    report: async (messageId) => hidden.add(messageId)
  };
}
