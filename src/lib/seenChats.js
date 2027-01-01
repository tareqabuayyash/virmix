// آخر ما فُتح من كل محادثة، على هذا الجهاز وحده: لا يصل إلى الخادم، والطرف الآخر لا يعرف أنك قرأت.
// يشترك فيه صندوق الرسائل والجرس، فلا تختلف العلامتان.
export function createSeenChats(storage, userId) {
  const key = `virmix_inbox_seen_v1:${userId}`;
  function read() {
    try { return JSON.parse(storage.getItem(key)) ?? {}; } catch { return {}; }
  }
  return {
    isNew: (id, at) => !(Date.parse(read()[id]) >= Date.parse(at)),
    mark(id, at) {
      const seen = read();
      if (Date.parse(seen[id]) >= Date.parse(at)) return;
      try { storage.setItem(key, JSON.stringify({ ...seen, [id]: at })); } catch { return; /* تبقى معلّمة جديدة */ }
      globalThis.document?.dispatchEvent(new Event("virmix:seen"));
    },
    clear: () => storage.removeItem(key)
  };
}
