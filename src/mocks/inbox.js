// محادثات وهمية. المعرّفات ليست UUID عمداً، فلا تقبلها قاعدة البيانات الحقيقية.
export const mockUserId = "mock-me";

export const mockConversations = [
  {
    id: "mock-chat-1",
    name: "حساب تجريبي ١",
    messages: [
      { id: "mock-m2", senderId: "mock-peer-1", body: "هذه محادثة وهمية لتجربة الواجهة.", createdAt: "2026-01-02T10:01:00Z" },
      { id: "mock-m1", senderId: "mock-peer-1", body: "أهلاً! كيف حالك؟", createdAt: "2026-01-02T10:00:00Z" }
    ]
  },
  {
    id: "mock-chat-2",
    name: "حساب تجريبي ٢",
    messages: [
      { id: "mock-m3", senderId: "mock-peer-2", body: "شاهدت الريل الأخير، عمل جميل.", createdAt: "2026-01-01T09:00:00Z" }
    ]
  }
];
