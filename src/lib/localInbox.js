import { InboxRepository } from "../generated/InboxRepository.js";
import { mockConversations, mockUserId } from "../mocks/inbox.js";

export const MAX_MESSAGE = 2000;

/** طبقة محلية: InboxRepository دون عميل، فلا اتصال بالشبكة. */
export function createLocalInbox(storage) {
  const repository = new InboxRepository({ userId: mockUserId, storage });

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
      items: items.map(m => ({ ...m, mine: m.senderId === mockUserId })),
      nextCursor: page.nextCursor
    };
  }

  async function conversations() {
    const list = await Promise.all(mockConversations.map(async ({ id, name }) => (
      { id, name, last: (await messages(id, { limit: 1 })).items[0] }
    )));
    return list.sort((a, b) => Date.parse(b.last.createdAt) - Date.parse(a.last.createdAt));
  }

  async function send(conversationId, text, idempotencyKey) {
    mocksOf(conversationId);
    return repository.send(conversationId, text, idempotencyKey);
  }

  return { conversations, messages, send };
}
