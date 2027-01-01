import { expect, it, vi } from "vitest";
import { createClips, matchClips } from "../src/clips.js";
import { viewsText } from "../src/lib/viewsText.js";

const REF = "0123456789abcdef0123456789abcdef";
const clip = (id, minute, change) => ({
  id, provider: "cloudflare", video_ref: REF, caption: `مقطع ${id}`, created_at: new Date(Date.UTC(2026, 11, 29, 12, minute)).toISOString(), ...change
});

it("المقاطع في الكل وMixCut فقط، والبحث في الوصف", () => {
  const list = [clip("a", 1, { caption: "شريك نجح" }), clip("b", 2)];
  const ids = (options) => matchClips(list, options).map(({ id }) => id);
  expect([ids({ tab: "الكل" }), ids({ tab: "ريلز" })]).toEqual([["a", "b"], ["a", "b"]]);
  for (const tab of ["منشور", "نقاش", "محفوظ"]) expect(ids({ tab })).toEqual([]);
  expect([ids({ tab: "ريلز", query: " شريك " }), ids({ tab: "ريلز", query: "MixCut" }), ids({ tab: "ريلز", query: "zzz" })]).toEqual([["a"], ["a", "b"], []]);
});

it("عدد المشاهدات مختصر وبصيغة عربية صحيحة", () => {
  // Intl قد يعطي أرقاماً مشرقية، ويضع مسافة غير قابلة للكسر: المهم القيمة والكلمة
  const latin = (text) => text.replace(/[٠-٩]/g, (d) => "٠١٢٣٤٥٦٧٨٩".indexOf(d)).replace("٫", ".").replace(/\s/g, " ");
  expect([0, 1, 2, 3, 10, 11, 99, 100, 999, 1234, 15300, 1200000].map(count => latin(viewsText(count)))).toEqual([
    "لا مشاهدات بعد", "مشاهدة واحدة", "مشاهدتان", "3 مشاهدات", "10 مشاهدات", "11 مشاهدة", "99 مشاهدة", "100 مشاهدة", "999 مشاهدة",
    "1.2 ألف مشاهدة", "15 ألف مشاهدة", "1.2 مليون مشاهدة"
  ]);
});

it("عدد غائب أو تالف لا يُعرض صفراً", () => {
  for (const count of [undefined, null, "7", -1, 1.5, NaN]) expect(viewsText(count)).toBe("");
});

/** عميل وهمي: rpc للتغذية ومقاطعي، وfrom لعرض mixcut_cards. */
function fakeClient({ feed = [], mine = [], cards = [], error = null }) {
  const asked = [];
  const answer = (data) => ({ abortSignal: async () => ({ data, error, status: error ? 400 : 200 }) });
  const query = { select: (columns) => { asked.columns = columns; return query; }, in: (_column, ids) => { asked.push(ids); return query; }, order: () => answer(cards) };
  return { asked, rpc: (name) => (name === "get_mixcut_feed_v1" ? { abortSignal: async () => ({ data: null, error: { code: "PGRST202", message: "missing" }, status: 404 }) } : answer(name === "mixcut_feed" ? feed : mine)), from: () => query };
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
  expect([...client.asked]).toEqual([["a"]]);
  expect(client.asked.columns).toContain("views_count");
  expect([clips.isMine("a"), clips.isMine("b")]).toEqual([true, false]);
});

it("فشل التحميل حالة خطأ، لا قائمة فارغة", async () => {
  expect((await load(fakeClient({ error: { message: "x" } }))).status).toBe("error");
});
