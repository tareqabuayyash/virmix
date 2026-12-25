import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { createEmailAuth } from "../src/lib/emailAuth.js";
import { createLocalInbox } from "../src/lib/localInbox.js";
import { REASONS } from "../src/lib/moderation.js";
import { createRemoteInbox } from "../src/lib/remoteInbox.js";

const ME = "00000000-0000-4000-8000-000000000001";
const PEER = "00000000-0000-4000-8000-000000000002";

const memoryStorage = () => {
  const store = new Map();
  return {
    getItem: k => store.get(k) ?? null,
    setItem: (k, v) => void store.set(k, v),
    removeItem: k => void store.delete(k)
  };
};

it("أسباب البلاغ مطابقة لقيود قاعدة البيانات", () => {
  const sql = readFileSync("supabase/migrations/20261227_safety_and_account_deletion.sql", "utf8");
  const lists = [...sql.matchAll(/reason (?:not )?in \(([^)]+)\)/g)].map(([, list]) => list.match(/\w+/g));
  expect(lists).toHaveLength(2);
  for (const list of lists) expect(list).toEqual(Object.keys(REASONS));
});

describe("الوضع المحلي", () => {
  it("الحظر يخفي المحادثة ويمنع الإرسال، ويبقى بعد إعادة الفتح، ويمكن التراجع", async () => {
    const storage = memoryStorage();
    const [chat, other] = await createLocalInbox(storage).conversations();
    await createLocalInbox(storage).block(chat.peerId);

    const inbox = createLocalInbox(storage);
    expect((await inbox.conversations()).map(c => c.id)).toEqual([other.id]);
    expect(await inbox.blocked()).toEqual([{ id: chat.peerId, name: chat.name }]);
    await expect(inbox.send(chat.id, "مرحباً")).rejects.toMatchObject({ code: "not_allowed" });

    await inbox.unblock(chat.peerId);
    expect(await inbox.conversations()).toHaveLength(2);
  });

  it("الرسالة المُبلَّغ عنها تختفي وحدها، حتى لو كانت الوحيدة", async () => {
    const inbox = createLocalInbox(memoryStorage());
    const { items: [message] } = await inbox.messages("mock-chat-2");
    await inbox.report(message.id, "spam");
    expect((await inbox.messages("mock-chat-2")).items).toEqual([]);
    expect((await inbox.conversations()).find(c => c.id === "mock-chat-2").last).toBeNull();
    expect((await inbox.messages("mock-chat-1")).items).toHaveLength(2);
  });
});

describe("الوضع المتصل", () => {
  const setup = (error = null) => {
    const rpc = vi.fn(() => ({ abortSignal: async () => ({ data: null, error }) }));
    const storage = memoryStorage();
    return { rpc, storage, inbox: createRemoteInbox({ client: { rpc }, userId: ME, storage }) };
  };

  it("الحظر والإبلاغ عبر دوال الخادم فقط", async () => {
    const { rpc, storage, inbox } = setup();
    await inbox.block(PEER);
    await inbox.unblock(PEER);
    await inbox.report("m1", "harassment");
    expect(rpc.mock.calls).toEqual([
      ["block_user", { p_user_id: PEER }],
      ["unblock_user", { p_user_id: PEER }],
      ["report_message", { p_message_id: "m1", p_reason: "harassment" }]
    ]);
    expect(JSON.parse(storage.getItem(`virmix_inbox_hidden_v1:${ME}`))).toEqual(["m1"]);
  });

  it("بلاغ مرفوض لا يخفي الرسالة كأنه وصل", async () => {
    const { storage, inbox } = setup({ message: "rate_limited" });
    await expect(inbox.report("m1", "spam")).rejects.toMatchObject({ code: "rate_limited" });
    expect(storage.getItem(`virmix_inbox_hidden_v1:${ME}`)).toBeNull();
  });
});

describe("حذف الحساب", () => {
  const setup = (signInError = null) => {
    const calls = [];
    const auth = {
      getSession: async () => ({ data: { session: { user: { email: "mock@example.com" } } } }),
      signInWithPassword: async (args) => { calls.push(["signIn", args.email]); return { data: {}, error: signInError }; },
      signOut: async () => { calls.push(["signOut"]); return { error: { code: "user_not_found" } }; }
    };
    const request = vi.fn(async () => { calls.push(["delete"]); return { error: null }; });
    return { calls, request, ...createEmailAuth(auth) };
  };

  it("العبارة ثم كلمة السر ثم الحذف ثم الخروج، بهذا الترتيب", async () => {
    const { calls, request, deleteAccount } = setup();
    await deleteAccount({ password: "mock-pass", phrase: " حذف  حسابي " }, request);
    expect(calls).toEqual([["signIn", "mock@example.com"], ["delete"], ["signOut"]]);
  });

  it("لا يُطلب الحذف دون العبارة أو بكلمة سر خاطئة", async () => {
    const wrongPhrase = setup();
    await expect(wrongPhrase.deleteAccount({ password: "x", phrase: "حذف" }, wrongPhrase.request))
      .rejects.toMatchObject({ code: "delete_confirmation" });
    const wrongPassword = setup({ code: "invalid_credentials" });
    await expect(wrongPassword.deleteAccount({ password: "x", phrase: "حذف حسابي" }, wrongPassword.request))
      .rejects.toMatchObject({ code: "invalid_credentials" });
    expect([...wrongPhrase.request.mock.calls, ...wrongPassword.request.mock.calls]).toEqual([]);
  });

  it("فشل الحذف لا يُسجّل الخروج ولا يظهر كنجاح", async () => {
    const { calls, deleteAccount } = setup();
    await expect(deleteAccount({ password: "x", phrase: "حذف حسابي" }, async () => ({ error: { message: "x" } })))
      .rejects.toMatchObject({ code: "delete_failed" });
    expect(calls).toEqual([["signIn", "mock@example.com"]]);
  });
});
