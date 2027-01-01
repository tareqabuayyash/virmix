import { readFileSync } from "node:fs";
import { expect, it, vi } from "vitest";
import { createMessageImages, IMAGE_ONLY, removeMessageImages } from "../src/lib/messageImages.js";
import { createRemoteInbox } from "../src/lib/remoteInbox.js";

const read = (path) => readFileSync(path, "utf8");
const sql = read("supabase/migrations/20270117_text_image_messaging.sql");
const [ME, PEER, CHAT, KEY] = [1, 2, 3, 4].map(n => `00000000-0000-4000-8000-00000000000${n}`);
const memory = () => {
  const store = new Map();
  return { getItem: k => store.get(k) ?? null, setItem: (k, v) => void store.set(k, v), removeItem: k => void store.delete(k) };
};
const reply = (data, error = null, status = error ? 400 : 200) => ({ abortSignal: async () => ({ data, error, status }) });

function fake({ rpc = {}, upload = { error: null } } = {}) {
  const calls = [];
  const files = { upload: vi.fn(async (...args) => { calls.push(["upload", args[0]]); return upload; }), remove: vi.fn(async (paths) => ({ data: paths })), download: vi.fn(async () => ({ data: "blob" })) };
  return {
    calls, files, storage: { from: (bucket) => { calls.bucket = bucket; return files; } },
    rpc: (name, params) => { calls.push([name, params]); return rpc[name] ?? reply(name === "prepare_message_image" ? "a/b/c.jpg" : { id: "m1" }); }
  };
}

it("الصورة: حجز ثم رفع ثم إرسال، بالمفتاح نفسه ومعاملات الهجرة", async () => {
  const client = fake();
  expect(await createMessageImages({ client, userId: ME }).send(CHAT, "", "blob", KEY)).toBe("m1");
  expect(client.calls.map(([name]) => name)).toEqual(["prepare_message_image", "upload", "send_image_message"]);
  expect([client.calls.bucket, client.calls[1][1]]).toEqual(["message-images", "a/b/c.jpg"]);
  for (const [name, params] of client.calls.filter(([each]) => each !== "upload")) {
    const signature = new RegExp(`create or replace function public\\.${name}\\(([^)]*)\\)`).exec(sql)[1];
    expect(Object.keys(params).sort()).toEqual([...signature.matchAll(/p_\w+/g)].map(([each]) => each).sort());
  }
  expect(sql).toContain(`'${IMAGE_ONLY}'`);
});

it("ملف وصل في محاولة سابقة لا يوقف الإرسال، وفشل الرفع يقرره الخادم", async () => {
  const again = fake({ upload: { error: { message: "The resource already exists" } } });
  await createMessageImages({ client: again, userId: ME }).send(CHAT, "", "blob", KEY);
  expect(again.calls.at(-1)[0]).toBe("send_image_message");
  const broken = fake({ upload: { error: { message: "x" } }, rpc: { send_image_message: reply(null, { message: "image_missing" }, 409) } });
  await expect(createMessageImages({ client: broken, userId: ME }).send(CHAT, "", "blob", KEY)).rejects.toMatchObject({ code: "image_upload" });
  // الرسالة وصلت وضاع الرد، والخادم يرفض إعادة رفع صورة أُرسلت (20270119): تنجح دون رسالة ثانية
  const locked = fake({ upload: { error: { message: "new row violates row-level security policy" } } });
  await createMessageImages({ client: locked, userId: ME }).send(CHAT, "", "blob", KEY);
  expect(locked.calls.at(-1)[0]).toBe("send_image_message");
});

it("لكل رفض رسالته، وقبل الهجرة يبقى النص متاحاً", async () => {
  const inbox = read("src/inbox.js");
  for (const [answer, code] of [
    [reply(null, { code: "PT403", message: "image_limit" }, 403), "image_limit"], [reply(null, { code: "PT403", message: "not_allowed" }, 403), "not_allowed"],
    [reply(null, { code: "PT429", message: "rate_limited" }, 429), "too_fast"], [reply(null, { code: "PGRST202", message: "x" }, 404), "image_unavailable"],
    [reply(null, { message: "TypeError: Failed to fetch" }, 0), "offline"]
  ]) {
    await expect(createMessageImages({ client: fake({ rpc: { prepare_message_image: answer } }), userId: ME }).send(CHAT, "", "blob", KEY)).rejects.toMatchObject({ code });
    expect(inbox).toMatch(new RegExp(`\\n  ${code}: "`));
  }
  expect(inbox).toMatch(/\n {2}daily_limit: "/);
});

it("حذف الحساب يحذف صور كل المحادثات، ويرمي إن تعذّر", async () => {
  const tree = { [ME]: ["c1", "c2"], [`${ME}/c1`]: ["a.jpg"], [`${ME}/c2`]: ["b.jpg"] };
  const files = {
    list: async (folder) => ({ data: (tree[folder] ?? []).map(name => ({ name })) }),
    remove: async (paths) => { for (const path of paths) { const folder = path.slice(0, path.lastIndexOf("/")); delete tree[folder]; tree[ME] = tree[ME].filter(name => `${ME}/${name}` !== folder); } return { data: paths }; }
  };
  await removeMessageImages({ storage: { from: () => files } }, ME);
  expect(tree).toEqual({ [ME]: [] });
  await expect(removeMessageImages({ storage: { from: () => ({ list: async () => ({ error: { message: "x" } }) }) } }, ME)).rejects.toMatchObject({ code: "failed" });
  expect(read("src/inbox.js")).toContain("removeMessageImages(client, userId)");
});

it("القائمة: الجديد يُعرف على هذا الجهاز وحده، ومحادثة لم يكتب فيها غيرك لا تظهر، ولا جزء من معرّف في الاسم", async () => {
  const row = (id, by, last) => ({ id, created_by: by, conversation_members: [{ user_id: ME }, { user_id: PEER }], messages: last ? [last] : [] });
  const message = (sender) => ({ id: "m", body: "نص", sender_id: sender, created_at: "2027-01-01T10:00:00Z" });
  const data = [row("new", PEER, message(PEER)), row("mine", ME, message(ME)), row("opened-by-me", ME), row("empty", PEER)];
  const query = { select: () => query, order: () => query, limit: () => query, abortSignal: async () => ({ data, error: null }) };
  const inbox = createRemoteInbox({ client: { from: () => query, rpc: () => reply([]) }, userId: ME, storage: memory() });
  const chats = await inbox.conversations();
  expect(chats.map(({ id, unread }) => [id, unread])).toEqual([["new", true], ["mine", false], ["opened-by-me", false]]);
  expect(chats[0].name).toBe("مستخدم");
});

it("نص وصور فقط، دون Realtime أو فيديو أو صوت، والصورة بضغطة", () => {
  const code = ["src/inbox.js", "src/lib/remoteInbox.js", "src/lib/messageImages.js"].map(read).join("\n");
  expect(code).not.toMatch(/\.channel\(|\.subscribe\(|setInterval|<video|<audio|getUserMedia|RTCPeer/);
  expect(read("index.html")).toMatch(/id="inboxFile" type="file" accept="image\/png,image\/jpeg,image\/webp"/);
  expect(code).toContain("data-open-image");
  expect(code).not.toMatch(/last_seen|read_at|آخر ظهور/);
});

it("حذف رسالة لم تُرسل لا يمس المُرسلة", async () => {
  const storage = memory();
  const inbox = createRemoteInbox({ client: { rpc: () => reply(null, { message: "offline" }, 0) }, userId: ME, storage });
  await inbox.send(CHAT, "معلّقة", KEY);
  expect(inbox.listPending()).toHaveLength(1);
  inbox.discard(KEY);
  expect(inbox.listPending()).toEqual([]);
});
