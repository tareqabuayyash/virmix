import { readFileSync } from "node:fs";
import { expect, it, vi } from "vitest";
import { ENV_NAMES, readConfig } from "../src/lib/config.js";
import { createRemoteInbox } from "../src/lib/remoteInbox.js";

const ME = "00000000-0000-4000-8000-000000000001";
const CHAT = "00000000-0000-4000-8000-0000000000c1";
const url = "https://example.supabase.co";
const fakeJwt = (role) => `x.${btoa(JSON.stringify({ role }))}.x`;

const memoryStorage = () => {
  const store = new Map();
  return {
    getItem: k => store.get(k) ?? null,
    setItem: (k, v) => void store.set(k, v),
    removeItem: k => void store.delete(k)
  };
};

it("الإعدادات: محلي دون متغيرات، ويرفض المفاتيح السرية", () => {
  expect(readConfig(undefined)).toBeNull();
  expect(readConfig({ SUPABASE_URL: url, SUPABASE_ANON_KEY: "replace_with_public_anon_key" })).toBeNull();
  expect(readConfig({ SUPABASE_URL: url, SUPABASE_ANON_KEY: fakeJwt("anon"), ENABLE_MESSAGING_PULL: "false" })).toBeNull();
  expect(readConfig({ SUPABASE_URL: url, SUPABASE_ANON_KEY: fakeJwt("anon") })).toEqual({ url, key: fakeJwt("anon") });
  for (const key of [fakeJwt("service_role"), "sb_secret_mock", "unknown"]) {
    expect(() => readConfig({ SUPABASE_URL: url, SUPABASE_ANON_KEY: key })).toThrow("public key");
  }
  expect(() => readConfig({ SUPABASE_URL: "http://example.com", SUPABASE_ANON_KEY: fakeJwt("anon") })).toThrow("https");
});

it("ملف النشر يمرّر المتغيرات بالأسماء التي يقرؤها الكود", () => {
  const workflow = readFileSync(".github/workflows/deploy.yml", "utf8");
  for (const name of ENV_NAMES) expect(workflow).toMatch(new RegExp(`^\\s+${name}: \\S`, "m"));
});

it("المعلّق لا يُرسل إلا عند استدعاء flushPending، ومرة واحدة", async () => {
  let online = false;
  const rpc = vi.fn((_name, args) => ({
    abortSignal: async () => online
      ? { status: 200, error: null, data: {
          id: crypto.randomUUID(), conversation_id: args.p_conversation_id, sender_id: ME, body: args.p_body,
          idempotency_key: args.p_idempotency_key, created_at: "2026-12-24T10:00:00+00:00" } }
      : { status: 0, error: { message: "offline" }, data: null }
  }));
  const storage = memoryStorage();
  const open = () => createRemoteInbox({ client: { rpc }, userId: ME, storage });

  expect((await open().send(CHAT, "معلّقة")).status).toBe("pending");
  expect(await open().flushPending()).toEqual({ sent: 0, failed: 0, pending: 1 });

  online = true;
  rpc.mockClear();
  const inbox = open();
  expect(inbox.listPending().map(m => m.body)).toEqual(["معلّقة"]);
  expect(rpc).not.toHaveBeenCalled();

  expect(await inbox.flushPending()).toEqual({ sent: 1, failed: 0, pending: 0 });
  expect(await inbox.flushPending()).toEqual({ sent: 0, failed: 0, pending: 0 });
  expect(rpc).toHaveBeenCalledTimes(1);
});
