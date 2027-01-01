import { readFileSync } from "node:fs";
import { expect, it, vi } from "vitest";
import { createRemoteInbox, THREADS_PAGE } from "../src/lib/remoteInbox.js";

const ME = "00000000-0000-4000-8000-000000000001";
const PEER = "00000000-0000-4000-8000-000000000002";
const CHAT = "00000000-0000-4000-8000-0000000000c1";
const read = (path) => readFileSync(path, "utf8");
const memory = () => {
  const store = new Map();
  return { getItem: k => store.get(k) ?? null, setItem: (k, v) => void store.set(k, v), removeItem: k => void store.delete(k) };
};
const row = (over) => ({
  id: CHAT, folder: "inbox", unread_count: 2, active_at: "2027-01-05T10:00:00.123456+00:00", last_id: "m2", last_preview: "مرحباً", last_mine: false,
  peer_id: PEER, display_name: "ليلى", bio: "", avatar_url: null, account_type: "personal", ...over
});
const message = (id, at, sender = PEER) => ({ id, conversation_id: CHAT, sender_id: sender, body: "نص", idempotency_key: id, created_at: at });

/** رسائل الجدول، وردود الدوال بالاسم. */
function setup({ rpcs = {}, messages = [] } = {}) {
  const calls = [];
  const query = (data) => new Proxy({}, { get: (_t, name) => (name === "abortSignal" ? async () => ({ data, error: null, status: 200 }) : () => query(data)) });
  const client = {
    from: (table) => query(table === "messages" ? messages : []),
    rpc: (name, args) => ({ abortSignal: async () => {
      calls.push([name, args]);
      const reply = rpcs[name];
      return reply?.error ? { data: null, error: reply.error, status: 400 } : { data: reply ?? null, error: null, status: 200 };
    } })
  };
  return { calls, inbox: createRemoteInbox({ client, userId: ME, storage: memory() }) };
}

it("القائمة والأسماء والشارتان في طلب واحد، والمؤشر من آخر صف في صفحة مكتملة", async () => {
  const full = Array.from({ length: THREADS_PAGE }, (_, i) => row({ id: `c${i}`, active_at: `t${i}` }));
  const { inbox, calls } = setup({ rpcs: { my_inbox: { threads: full, unread: { inbox: 3, requests: 1 } } } });
  const page = await inbox.threads({ folder: "requests" });
  expect(page.unread).toEqual({ inbox: 3, requests: 1 });
  expect(page.next).toEqual({ at: "t19", id: "c19" });
  expect(page.items[0]).toMatchObject({ name: "ليلى", peerId: PEER, unread: 2, last: { body: "مرحباً", mine: false } });
  await inbox.threads({ folder: "requests", after: page.next });
  expect(calls).toEqual([
    ["my_inbox", { p_folder: "requests", p_limit: 20, p_cursor: null, p_cursor_id: null }],
    ["my_inbox", { p_folder: "requests", p_limit: 20, p_cursor: "t19", p_cursor_id: "c19" }]
  ]);
});

it("الفتح يصفّر العدّاد حتى آخر رسالة ظهرت، مرة واحدة، ولا طلب دون جديد", async () => {
  const messages = [message("00000000-0000-4000-8000-0000000000a2", "2027-01-05T10:00:00.123456+00:00")];
  const { inbox, calls } = setup({ rpcs: { my_inbox: { threads: [row()], unread: { inbox: 1, requests: 0 } } }, messages });
  await inbox.threads();
  await inbox.messages(CHAT);
  await inbox.messages(CHAT);
  const marks = () => calls.filter(([name]) => name === "mark_conversation_read");
  expect(marks()).toEqual([["mark_conversation_read", { p_conversation_id: CHAT, p_seen_at: "2027-01-05T10:00:00.123456+00:00" }]]);
  // وصلت واحدة والمحادثة مفتوحة
  messages.unshift(message("00000000-0000-4000-8000-0000000000a3", "2027-01-05T10:01:00+00:00"));
  await inbox.messages(CHAT);
  expect(marks()).toHaveLength(2);
  // رسالتي: الخادم صفّره عند الإرسال
  messages.unshift(message("00000000-0000-4000-8000-0000000000a4", "2027-01-05T10:02:00+00:00", ME));
  await inbox.messages(CHAT);
  expect(marks()).toHaveLength(2);
});

it("قبل 20270125: القائمة السابقة دون مجلدات، ويُسأل عن الدالة مرة واحدة", async () => {
  const { inbox, calls } = setup({ rpcs: { my_inbox: { error: { code: "PGRST202", message: "x" } } } });
  expect(await inbox.threads()).toEqual({ items: [], next: null, unread: null });
  await inbox.threads();
  expect(calls.filter(([name]) => name === "my_inbox")).toHaveLength(1);
  const broken = setup({ rpcs: { my_inbox: { error: { code: "", message: "TimeoutError" } } } });
  await expect(broken.inbox.threads()).rejects.toThrow("TimeoutError");
});

it("نص فقط في التبويب: لا فيديو ولا مكالمات ولا فقاعات، وإرفاق الصور مخفي", () => {
  const code = ["src/inbox.js", "src/lib/remoteInbox.js", "supabase/migrations/20270125_classic_inbox.sql"].map(read).join("\n");
  expect(code).not.toMatch(/RTCPeer|getUserMedia|MediaRecorder|video\/|\.channel\(|count\(\*\) from public\.messages/);
  expect(read("src/inbox.js")).toContain('$("inboxAttach").hidden = TEXT_ONLY');
  const html = read("index.html");
  const view = html.slice(html.indexOf('id="inboxView"'), html.indexOf('id="profilePage"'));
  const order = ["inboxFolders", 'data-folder="inbox"', 'data-folder="requests"', "inboxChats", "inboxThread", "inboxOlder", "inboxForm"].map(mark => view.indexOf(mark));
  expect(order).not.toContain(-1);
  expect(order).toEqual([...order].sort((a, b) => a - b));
});
