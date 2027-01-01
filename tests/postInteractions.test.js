import { readFileSync } from "node:fs";
import { expect, it, vi } from "vitest";
import { createInteractions, INTERACTION_ERRORS, MAX_COMMENT } from "../src/lib/interactions.js";
import { fromRow, mergePosts, toRow } from "../src/lib/postSync.js";
import { commentHtml, createPostInteractions } from "../src/postInteractions.js";

const read = (path) => readFileSync(path, "utf8");
const [A, B] = ["a", "b"];
const comment = (extra) => ({ id: "c1", author_id: B, author_name: "ليلى", body: "نص", created_at: "2027-01-01T10:00:00Z", ...extra });

it("الطلبات بأسماء الدوال في الهجرة ومعاملاتها، ولا وصول مباشر إلى جدول", async () => {
  const sql = read("supabase/migrations/20270112_post_interactions.sql");
  const calls = [];
  const api = createInteractions({ rpc: (name, params) => { calls.push([name, params]); return { abortSignal: async () => ({ data: [{}] }) }; } });
  await api.stats(["p"]);
  await api.setLike("p", true);
  await api.comments("p", { created_at: "t", id: "c", body: "x" });
  await api.addComment("p", "k", "نص");
  await api.removeComment("c");
  await api.reportComment("c", "spam");
  for (const [name, params] of calls) {
    const signature = new RegExp(`create or replace function public\\.${name}\\(([^)]*)\\)`).exec(sql)[1];
    expect(Object.keys(params)).toEqual([...signature.matchAll(/p_\w+/g)].map(([each]) => each));
  }
  expect(calls).toHaveLength(6);
  expect(read("src/lib/interactions.js")).not.toContain(".from(");
});

it("أكثر من 50 منشوراً على دفعات، ولكل خطأ رسالة", async () => {
  const sizes = [];
  const ok = createInteractions({ rpc: (_, { p_ids: ids }) => { sizes.push(ids.length); return { abortSignal: async () => ({ data: [] }) }; } });
  await ok.stats(Array(120).fill("p"));
  expect(sizes).toEqual([50, 50, 20]);
  for (const [error, code] of [[{ code: "PGRST202" }, "unavailable"], [{ message: "rate_limited" }, "rate_limited"], [{ message: "post_not_found" }, "post_not_found"], [{ message: "TimeoutError" }, "failed"]]) {
    await expect(createInteractions({ rpc: () => ({ abortSignal: async () => ({ error }) }) }).stats(["p"])).rejects.toMatchObject({ code });
    expect(INTERACTION_ERRORS[code]).toBeTruthy();
  }
});

it("التعليق نص فقط: لا HTML ولا صورة ولا رابط يُفتح، والحذف لك والإبلاغ لغيرك", () => {
  const html = commentHtml(comment({ author_name: "<b>x</b>", body: '<img src="https://t.test/a.png"> https://t.test/a.png' }), A);
  expect(html).not.toMatch(/<img|<b>|<a |href=|src="/);
  expect(html).toContain('data-ix="report"');
  expect(html).not.toContain('data-ix="remove"');
  expect(commentHtml(comment({ author_id: A }), A)).toMatch(/data-ix="remove"[^]*حذف/);
  expect(commentHtml(comment({ author_name: null }), A)).toContain("مستخدم");
});

it("الزائر: لا طلب. وقبل الهجرة: سؤال واحد، ثم يبقى التفاعل المحلي", async () => {
  const onReady = vi.fn();
  const ui = createPostInteractions({ toast() {}, getName: () => "", onReport() {}, onReady });
  expect(ui.serves("p")).toBe(false);
  const stats = vi.fn(async () => { throw Object.assign(new Error(), { code: "unavailable" }); });
  ui.setAccount({ stats }, A);
  expect([ui.serves(undefined), ui.serves("p"), ui.serves("p")]).toEqual([false, false, false]);
  await vi.waitFor(() => expect(stats).toHaveBeenCalledTimes(1));
  await Promise.resolve();
  expect([ui.serves("q"), stats.mock.calls.length, onReady.mock.calls.length]).toEqual([false, 1, 0]);
  ui.setAccount({ stats: async () => [] }, B);
  ui.serves("p");
  await vi.waitFor(() => expect(onReady).toHaveBeenCalledTimes(1));
  expect(ui.serves("p")).toBe(true);
  ui.setAccount(null);
  expect(ui.serves("p")).toBe(false);
});

it("معرّف الخادم يصل إلى منشورك، ويزول إن غاب عنه", () => {
  const post = { id: "p-1700000000001", owner: A, synced: true, text: "x", media: "" };
  const rows = [{ ...toRow(post), id: "uuid", visibility: "public" }];
  const [kept] = mergePosts([post], { rows, deleted: [], pending: [], userId: A, author: "" });
  expect([kept.remoteId, fromRow(rows[0], { userId: A, author: "" }).remoteId]).toEqual(["uuid", "uuid"]);
  expect(mergePosts([kept], { rows: [], deleted: [], pending: [], userId: A, author: "" })[0].remoteId).toBeUndefined();
});

it("الحد نفسه في الواجهة والخادم، والتخطيط لا يتسع أفقياً", () => {
  expect(read("supabase/migrations/20270112_post_interactions.sql")).toContain(`char_length(v_body) not between 1 and ${MAX_COMMENT}`);
  const css = read("src/home.css");
  expect(css).toMatch(/\.ix-list p\{[^}]*overflow-wrap:anywhere/);
  expect(css).toMatch(/\.ix-head\{[^}]*flex-wrap:wrap/);
});

it("انقطاع عند أول سؤال لا يعني أن الخادم لا يدعم التفاعل: يُسأل من جديد", async () => {
  const stats = vi.fn(async () => { throw Object.assign(new Error(), { code: "failed" }); });
  const onReady = vi.fn();
  const ui = createPostInteractions({ toast() {}, getName: () => "", onReport() {}, onReady });
  ui.setAccount({ stats }, A);
  expect([ui.serves("p"), ui.serves("p")]).toEqual([false, false]);
  await vi.waitFor(() => expect(stats).toHaveBeenCalledTimes(1));
  await new Promise(resolve => setTimeout(resolve));
  stats.mockResolvedValue([]);
  ui.serves("p");
  await vi.waitFor(() => expect(onReady).toHaveBeenCalledOnce());
  expect(ui.serves("p")).toBe(true);
});
