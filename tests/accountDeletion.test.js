import { readFileSync } from "node:fs";
import { expect, it, vi } from "vitest";
import { removeAccount } from "../src/lib/accountDeletion.js";
import { authMessage } from "../src/lib/emailAuth.js";

const done = async () => ({ data: [], error: null });
/** reply: رد delete_my_account، أو خطأ يُرمى. user: رد getUser. */
function setup({ reply = { error: null }, user = { error: null }, files = [done, done] } = {}) {
  const calls = [];
  const client = {
    rpc: (name) => ({ abortSignal: async () => { calls.push(name); if (reply instanceof Error) throw reply; return reply; } }),
    auth: { getUser: vi.fn(async () => { calls.push("getUser"); if (user instanceof Error) throw user; return user; }) }
  };
  const named = files.map((file, i) => async () => { calls.push(`file${i}`); return file(); });
  return { calls, run: () => removeAccount({ client, files: named }) };
}

it("الملفات كلها ثم الحساب", async () => {
  const { calls, run } = setup();
  expect(await run()).toEqual({ error: null });
  expect(calls).toEqual(["file0", "file1", "delete_my_account"]);
});

it("أي ملف بقي يوقف حذف الحساب: خطأ مرمي، أو خطأ في الرد كما يعيده Storage", async () => {
  for (const file of [async () => { throw new Error("network"); }, async () => ({ data: null, error: { message: "x" } })]) {
    const { calls, run } = setup({ files: [file, done] });
    expect(await run()).toEqual({ error: { message: "images_failed" } });
    expect(calls).toEqual(["file0", "file1"]);
  }
  // مجلد قبل ترحيله
  expect(await setup({ files: [async () => ({ error: { message: "Bucket not found" } })] }).run()).toEqual({ error: null });
});

it("لا يرد قبل أن تنتهي كل الحذوفات، فلا تسابقها إعادة المحاولة", async () => {
  let finished = false;
  const slow = async () => { await new Promise(resolve => setTimeout(resolve, 20)); finished = true; };
  await setup({ files: [async () => { throw new Error("x"); }, slow] }).run();
  expect(finished).toBe(true);
});

it("فشل الحذف: يُسأل الخادم أحُذف الحساب فعلاً، ولا يُخمَّن", async () => {
  const lost = new Error("TimeoutError");
  for (const [user, expected] of [
    [{ error: { code: "user_not_found" } }, null],
    [{ error: null }, { message: "account_kept" }],
    [{ error: { code: "x", status: 0 } }, { message: "account_unknown" }],
    [new Error("network"), { message: "account_unknown" }]
  ]) {
    for (const reply of [lost, { error: { message: "out of shared memory" } }]) expect(await setup({ reply, user }).run()).toEqual({ error: expected });
  }
  const again = setup({ reply: { error: { message: "reauthentication_required" } } });
  expect(await again.run()).toEqual({ error: { message: "reauthentication_required" } });
  expect(again.calls).not.toContain("getUser");
});

it("لكل نتيجة رسالة تقول ما حدث، وكل مجلدات المستخدم مشمولة", () => {
  expect(authMessage({ code: "account_kept" })).toContain("حُذفت صورك، لكن حسابك لم يُحذف");
  expect(authMessage({ code: "images_failed" })).toContain("لم نحذف حسابك");
  expect(new Set(["account_kept", "images_failed", "account_unknown", "delete_failed"].map(code => authMessage({ code }))).size).toBe(4);
  const inbox = readFileSync("src/inbox.js", "utf8");
  const block = inbox.slice(inbox.indexOf("deleteAccount: () =>"), inbox.indexOf("client.auth.onAuthStateChange"));
  for (const remove of ["removeAvatar", "removeCover", "removePostImages", "removeMessageImages", "removeCommentImages"]) expect(block).toContain(remove);
  const buckets = readFileSync("src/lib/avatar.js", "utf8") + ["remotePosts", "messageImages", "clipComments"].map(name => readFileSync(`src/lib/${name}.js`, "utf8")).join("");
  for (const bucket of ["avatars", "covers", "post-images", "message-images", "comment-images"]) expect(buckets).toContain(`"${bucket}"`);
});
