import { expect, it, vi } from "vitest";
import { createClips, matchClips, mergeByTime } from "../src/clips.js";

const REF = "0123456789abcdef0123456789abcdef";
const clip = (id, minute, change) => ({
  id, provider: "cloudflare", video_ref: REF, caption: `مقطع ${id}`, created_at: new Date(Date.UTC(2026, 11, 29, 12, minute)).toISOString(), ...change
});
const post = (minute) => ({ id: `p-${Date.UTC(2026, 11, 29, 12, minute)}` });

it("المقاطع في الكل وMixCut فقط، والبحث في الوصف", () => {
  const list = [clip("a", 1, { caption: "شريك نجح" }), clip("b", 2)];
  const ids = (options) => matchClips(list, options).map(({ id }) => id);
  expect([ids({ tab: "الكل" }), ids({ tab: "ريلز" })]).toEqual([["a", "b"], ["a", "b"]]);
  for (const tab of ["منشور", "نقاش", "محفوظ"]) expect(ids({ tab })).toEqual([]);
  expect([ids({ tab: "ريلز", query: " شريك " }), ids({ tab: "ريلز", query: "MixCut" }), ids({ tab: "ريلز", query: "zzz" })]).toEqual([["a"], ["a", "b"], []]);
});

it("الدمج بالأحدث، ومنشور الترحيب بلا وقت آخراً", () => {
  const seed = { id: "seed-1" };
  const merged = mergeByTime([post(5), post(1), seed], [clip("new", 9), clip("mid", 3), clip("old", 0)]);
  expect(merged.map(({ post: each, clip: other }) => (each ?? other).id)).toEqual(["new", post(5).id, "mid", post(1).id, "old", "seed-1"]);
});

/** عميل وهمي: rpc للتغذية ومقاطعي، وfrom لعرض mixcut_cards. */
function fakeClient({ feed = [], mine = [], cards = [], error = null }) {
  const asked = [];
  const answer = (data) => ({ abortSignal: async () => ({ data, error, status: error ? 400 : 200 }) });
  const query = { select: () => query, in: (_column, ids) => { asked.push(ids); return query; }, order: () => answer(cards) };
  return { asked, rpc: (name) => answer(name === "mixcut_feed" ? feed : mine), from: () => query };
}
const load = async (client, userId = null) => {
  const clips = createClips({ cdnHost: "customer-x.cloudflarestream.com", onChange: vi.fn() });
  clips.setClient(client, userId);
  await vi.waitFor(() => expect(clips.status).not.toBe("loading"));
  await new Promise(resolve => setTimeout(resolve));
  return clips;
};

it("الزائر يرى المقاطع العامة، ومقطع المصدر القديم لا يظهر معطّلاً", async () => {
  const clips = await load(fakeClient({ feed: [clip("a", 2), clip("old", 1, { provider: "bunny" })] }));
  expect([clips.items().map(({ id }) => id), clips.mine(), clips.status]).toEqual([["a"], [], "ready"]);
});

it("مقاطعي: الجاهز وحده من مقاطع صاحب الحساب", async () => {
  const client = fakeClient({ mine: [{ id: "a", status: "ready" }, { id: "b", status: "processing" }, { id: "c", status: "removed" }], cards: [clip("a", 1)] });
  const clips = await load(client, "me");
  await vi.waitFor(() => expect(clips.mine()).toHaveLength(1));
  expect(client.asked).toEqual([["a"]]);
  expect([clips.isMine("a"), clips.isMine("b")]).toEqual([true, false]);
});

it("فشل التحميل حالة خطأ، لا قائمة فارغة", async () => {
  expect((await load(fakeClient({ error: { message: "x" } }))).status).toBe("error");
});
