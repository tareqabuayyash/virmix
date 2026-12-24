import { expect, it } from "vitest";
import { InboxRepository, type InboxClient } from "../src/repositories/InboxRepository";

const USER = "00000000-0000-4000-8000-000000000001";
const CONVERSATION = "00000000-0000-4000-8000-0000000000c1";
const KEY = "00000000-0000-4000-8000-0000000000a1";

it("لا تتكرر الرسالة عند تكرار idempotencyKey حتى لو ضاع رد الخادم", async () => {
  // خادم وهمي بقيد send_message_idempotent نفسه: سجل واحد لكل مفتاح
  const rows = new Map<string, Record<string, unknown>>();
  const keysReceived: unknown[] = [];
  let dropResponse = true;
  const client = {
    rpc: (_fn: string, args: Record<string, unknown>) => ({
      abortSignal: async () => {
        const key = args.p_idempotency_key as string;
        keysReceived.push(key);
        if (!rows.has(key)) {
          rows.set(key, {
            id: crypto.randomUUID(), conversation_id: args.p_conversation_id, sender_id: USER,
            body: args.p_body, idempotency_key: key, created_at: "2026-12-24T10:00:00.123456+00:00"
          });
        }
        if (dropResponse) throw new TypeError("Failed to fetch");
        return { data: rows.get(key), error: null, status: 200 };
      }
    })
  } as unknown as InboxClient;

  const store = new Map<string, string>();
  const storage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k)
  };
  const inbox = new InboxRepository({ userId: USER, storage, client });

  // حفظها الخادم لكن الرد ضاع، فتبقى معلّقة محلياً
  const first = await inbox.send(CONVERSATION, "مرحباً", KEY);
  expect(first.status).toBe("pending");

  // ضغطتان متزامنتان ثم محاولة لاحقة، كلها بالمفتاح نفسه
  dropResponse = false;
  const [second, third] = await Promise.all([
    inbox.send(CONVERSATION, "مرحباً", KEY),
    inbox.send(CONVERSATION, "مرحباً", KEY)
  ]);
  const fourth = await inbox.send(CONVERSATION, "مرحباً", KEY);

  expect(rows.size).toBe(1);
  expect(keysReceived).toEqual([KEY, KEY]);
  expect(second).toMatchObject({ status: "sent", id: rows.get(KEY)?.id });
  expect(third).toEqual(second);
  expect(fourth).toEqual(second);
  expect(JSON.parse([...store.values()][0])).toEqual([second]);
});
