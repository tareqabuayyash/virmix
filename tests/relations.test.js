import { expect, it, vi } from "vitest";
import { createProfileApi, SUGGESTIONS_PAGE } from "../src/lib/publicProfiles.js";
import { relationKind, suggestionButtons } from "../src/lib/relations.js";

const labels = (account_type, relation) => suggestionButtons({ account_type, relation }).map(({ label }) => label);

it("نوع العلاقة من نوع الحساب", () => {
  expect(["personal", "merchant", "creator", "brand", null, undefined, "x"].map(relationKind)).toEqual(["friend", "follow", "follow", "follow", null, null, null]);
});

it("زر المقترحات لكل حالة", () => {
  for (const type of ["personal", null]) {
    expect(["none", "following", "pending_sent", "pending_received", "friends"].map(relation => labels(type, relation)))
      .toEqual([["إضافة صديق"], ["إضافة صديق"], ["تم الإرسال"], ["قبول", "رفض"], ["أصدقاء"]]);
  }
  for (const type of ["merchant", "creator", "brand"]) {
    expect(["none", "following", "friends"].map(relation => labels(type, relation))).toEqual([["متابعة"], ["متابَع"], ["متابعة"]]);
  }
});

it("كل ضغطة تقود إلى حالة زرها التالي، والأصدقاء بلا فعل", () => {
  const walk = (type, relation, run) => suggestionButtons({ account_type: type, relation }).find(each => each.run === run).next;
  expect([walk("brand", "none", "follow"), walk("brand", "following", "unfollow")]).toEqual(["following", "none"]);
  expect([walk("personal", "none", "request"), walk("personal", "pending_sent", "end"), walk("personal", "pending_received", "accept"), walk("personal", "pending_received", "end")])
    .toEqual(["pending_sent", "none", "friends", "none"]);
  expect(suggestionButtons({ account_type: "personal", relation: "friends" })[0].run).toBeNull();
});

const fake = (replies) => {
  const calls = [];
  const rpc = (name, params) => ({ abortSignal: async () => { calls.push([name, params]); return replies[name]; } });
  return { api: createProfileApi({ rpc }), calls };
};

it("القائمة بطلب واحد، والمؤشر من آخر صف في صفحة مكتملة", async () => {
  const people = Array.from({ length: SUGGESTIONS_PAGE }, (_, i) => ({ id: `k${i}`, created_at: `t${i}` }));
  const { api, calls } = fake({ get_community_suggestions: { data: people } });
  const { next } = await api.suggestions();
  expect(next).toEqual({ created_at: "t19", id: "k19" });
  await api.suggestions(next);
  expect(calls).toEqual([["get_community_suggestions", { p_limit: 20, p_cursor: null, p_cursor_id: null }], ["get_community_suggestions", { p_limit: 20, p_cursor: "t19", p_cursor_id: "k19" }]]);
  expect((await fake({ get_community_suggestions: { data: people.slice(1) } }).api.suggestions()).next).toBeNull();
  await expect(fake({ get_community_suggestions: { error: { code: "PGRST202" } } }).api.suggestions()).rejects.toMatchObject({ code: "unavailable" });
});

it("الحالة بعد الفعل من رد الخادم لا من التوقع", async () => {
  const { api } = fake({ set_follow: { data: [{ is_following: true, followers_count: 8 }] }, set_friendship: { data: "received" } });
  expect([await api.relate("k", "follow"), await api.relate("k", "request")]).toEqual([{ relation: "following", followers_count: 8 }, { relation: "pending_received" }]);
});

it("القسم: تحديث فوري، وتراجع عند الفشل، وضغطة ثانية أثناء الطلب لا أثر لها", async () => {
  // عنصر بديل: ما يلزم createSuggestions وحده
  const listeners = {};
  const root = { hidden: true, innerHTML: "", contains: () => false, addEventListener: (name, fn) => { listeners[name] = fn; }, querySelector: () => ({ scrollLeft: 0 }) };
  vi.stubGlobal("document", { activeElement: null });
  vi.stubGlobal("CSS", { escape: String });
  const { createSuggestions } = await import("../src/suggestions.js");
  const toast = vi.fn();
  let finish;
  const api = {
    suggestions: vi.fn(async () => ({ people: [{ id: "k", display_name: "<b>", account_type: "brand", followers_count: 4, relation: "none", avatar_url: null }], next: null })),
    relate: vi.fn(() => new Promise((resolve, reject) => { finish = { resolve, reject }; }))
  };
  const section = createSuggestions({ root, toast, paintAvatar: vi.fn() });
  const settle = () => new Promise(resolve => setTimeout(resolve));
  const press = (run) => listeners.click({ target: { closest: () => ({ dataset: { relate: run }, closest: () => ({ dataset: { suggestion: "k" } }) }) } });
  section.setApi(api);
  expect(api.suggestions).not.toHaveBeenCalled();
  section.show(true);
  await settle();
  expect(root.hidden).toBe(false);
  expect(root.innerHTML).toContain("&lt;b&gt;");
  press("follow");
  press("follow");
  press("unfollow");
  expect(api.relate).toHaveBeenCalledOnce();
  expect(root.innerHTML).toMatch(/aria-disabled="true"[^>]*>متابَع/);
  finish.reject(Object.assign(new Error(), { code: "failed" }));
  await settle();
  expect(root.innerHTML).toMatch(/>متابعة</);
  expect(toast).toHaveBeenCalledWith("تعذّر الاتصال، ولم يتغير شيء");
  press("follow");
  finish.resolve({ relation: "following", followers_count: 5 });
  await settle();
  expect(root.innerHTML).toMatch(/>متابَع</);
  section.show(false);
  section.show(true);
  await settle();
  // العودة إلى الصفحة لا تعيد الطلب
  expect(api.suggestions).toHaveBeenCalledOnce();
  vi.unstubAllGlobals();
});
