import { readFileSync } from "node:fs";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { buildInbox } from "../scripts/build-inbox.mjs";
import { createLocalInbox, MAX_MESSAGE } from "../src/lib/localInbox.js";

const CHAT = "mock-chat-2";
const KEY = "00000000-0000-4000-8000-0000000000a1";
const fetchSpy = vi.fn();
let storage;

beforeEach(() => {
  const store = new Map();
  storage = {
    getItem: k => store.get(k) ?? null,
    setItem: (k, v) => void store.set(k, v),
    removeItem: k => void store.delete(k)
  };
  vi.stubGlobal("fetch", fetchSpy);
});
afterEach(() => {
  expect(fetchSpy).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
});

it("ملف المتصفح مطابق لـ InboxRepository.ts (وإلا شغّل npm run build:inbox)", () => {
  expect(readFileSync("src/generated/InboxRepository.js", "utf8")).toBe(buildInbox());
});

it("الرسالة تُقرأ بعد إعادة الفتح ولا تتكرر بالمفتاح نفسه", async () => {
  await Promise.all([1, 2].map(() => createLocalInbox(storage).send(CHAT, "مرحباً", KEY)));
  await createLocalInbox(storage).send(CHAT, "مرحباً", KEY);

  const reopened = createLocalInbox(storage);
  const { items } = await reopened.messages(CHAT);
  expect(items.map(m => [m.body, m.mine])).toEqual([["مرحباً", true], ["شاهدت الريل الأخير، عمل جميل.", false]]);
  expect((await reopened.conversations())[0].id).toBe(CHAT);
});

it("حد الرسالة 2000 حرف", async () => {
  const inbox = createLocalInbox(storage);
  await expect(inbox.send(CHAT, "ب".repeat(MAX_MESSAGE))).resolves.toBeTruthy();
  await expect(inbox.send(CHAT, "ب".repeat(MAX_MESSAGE + 1))).rejects.toThrow("message_too_long");
});
