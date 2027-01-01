import { afterEach, describe, expect, it, vi } from "vitest";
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

it("القائمة بطلب واحد، والمؤشر من آخر صف في صفحة مكتملة، وقبل 20270126 القائمة كلها", async () => {
  const people = Array.from({ length: SUGGESTIONS_PAGE }, (_, i) => ({ id: `k${i}`, created_at: `t${i}` }));
  const { api, calls } = fake({ get_community_suggestions: { data: people } });
  const { next, kinds } = await api.suggestions();
  expect([next, kinds]).toEqual([{ created_at: "t19", id: "k19" }, true]);
  await api.suggestions({ kind: "follow", after: next });
  expect(calls.map(([, params]) => params)).toEqual([{ p_limit: 20, p_cursor: null, p_cursor_id: null, p_kind: "all" }, { p_limit: 20, p_cursor: "t19", p_cursor_id: "k19", p_kind: "follow" }]);
  expect((await fake({ get_community_suggestions: { data: people.slice(1) } }).api.suggestions()).next).toBeNull();
  // لا دالة أصلاً
  await expect(fake({ get_community_suggestions: { error: { code: "PGRST202" } } }).api.suggestions()).rejects.toMatchObject({ code: "unavailable" });
  // الدالة السابقة: لا تعرف p_kind، ويُسأل مرة واحدة
  const old = [];
  const before = createProfileApi({ rpc: (_name, params) => ({ abortSignal: async () => { old.push("p_kind" in params); return "p_kind" in params ? { error: { code: "PGRST202" } } : { data: people }; } }) });
  expect([(await before.suggestions({ kind: "all" })).kinds, (await before.suggestions()).kinds, old]).toEqual([false, false, [true, false, false]]);
});

it("الحالة بعد الفعل من رد الخادم لا من التوقع", async () => {
  const { api } = fake({ set_follow: { data: [{ is_following: true, followers_count: 8 }] }, set_friendship: { data: "received" } });
  expect([await api.relate("k", "follow"), await api.relate("k", "request")]).toEqual([{ relation: "following", followers_count: 8 }, { relation: "pending_received" }]);
});

describe("قسم المقترحات", () => {
  // عنصر بديل: ما يلزم createSuggestions وحده
  const setup = async (suggestions) => {
    const listeners = {};
    const root = { hidden: true, innerHTML: "", contains: () => false, addEventListener: (name, fn) => { listeners[name] = fn; }, querySelector: () => ({ scrollLeft: 0 }) };
    vi.stubGlobal("document", { activeElement: null });
    vi.stubGlobal("CSS", { escape: String });
    const { createSuggestions, FRESH_MS } = await import("../src/suggestions.js");
    const clock = { at: 1000 };
    const toast = vi.fn();
    const api = { suggestions: vi.fn(suggestions), relate: vi.fn(() => new Promise((resolve, reject) => { api.finish = { resolve, reject }; })) };
    const section = createSuggestions({ root, toast, paintAvatar: vi.fn(), now: () => clock.at });
    const press = (dataset, id = "k") => listeners.click({ target: { closest: () => ({ dataset, closest: () => ({ dataset: { suggestion: id } }) }) } });
    return { root, toast, api, section, press, clock, FRESH_MS, settle: () => new Promise(resolve => setTimeout(resolve)) };
  };
  const person = (over) => ({ id: "k", display_name: "<b>", account_type: "brand", followers_count: 4, relation: "none", avatar_url: null, ...over });
  afterEach(() => vi.unstubAllGlobals());

  it("تحديث فوري، وتراجع عند الفشل، وضغطة ثانية أثناء الطلب لا أثر لها", async () => {
    const { root, toast, api, section, press, settle } = await setup(async () => ({ people: [person()], next: null, kinds: true }));
    section.setApi(api);
    expect(api.suggestions).not.toHaveBeenCalled();
    section.show(true);
    // يظهر فوراً، قبل وصول الرد
    expect(root.hidden).toBe(false);
    expect(root.innerHTML).toContain("suggestion-skeleton");
    await settle();
    expect(root.innerHTML).toContain("&lt;b&gt;");
    for (const relate of ["follow", "follow", "unfollow"]) press({ relate });
    expect(api.relate).toHaveBeenCalledOnce();
    expect(root.innerHTML).toMatch(/aria-disabled="true"[^>]*>متابَع/);
    api.finish.reject(Object.assign(new Error(), { code: "failed" }));
    await settle();
    expect(root.innerHTML).toMatch(/>متابعة</);
    expect(root.innerHTML).toContain("المتابعون: 4");
    expect(toast).toHaveBeenCalledWith("تعذّر الاتصال، ولم يتغير شيء");
    press({ relate: "follow" });
    api.finish.resolve({ relation: "following", followers_count: 5 });
    await settle();
    expect(root.innerHTML).toMatch(/>متابَع</);
  });

  it("الأقسام: طلب واحد لكل قسم خلال المدة، والحالة نفسها فيها كلها، ثم تحديث", async () => {
    const { root, api, section, press, settle, clock, FRESH_MS } = await setup(async () => ({ people: [person()], next: null, kinds: true }));
    section.setApi(api);
    section.show(true);
    await settle();
    press({ relate: "follow" });
    api.finish.resolve({ relation: "following", followers_count: 5 });
    await settle();
    api.suggestions.mockImplementation(async () => ({ people: [person({ relation: "following", followers_count: 5 })], next: null, kinds: true }));
    press({ suggestionKind: "follow" });
    await settle();
    expect(root.innerHTML).toMatch(/>متابَع</);
    press({ suggestionKind: "all" });
    section.show(false);
    section.show(true);
    press({ suggestionKind: "follow" });
    await settle();
    expect(api.suggestions.mock.calls).toEqual([[{ kind: "all", after: null }], [{ kind: "follow", after: null }]]);
    clock.at += FRESH_MS;
    section.show(false);
    section.show(true);
    await settle();
    expect(api.suggestions).toHaveBeenCalledTimes(3);
  });

  it("تحميل المزيد بالمؤشر دون تكرار، والفشل يبقي الظاهر، وقبل الترحيلات لا أقسام أو لا قسم", async () => {
    const replies = [{ people: [person({ id: "a" })], next: { id: "a" }, kinds: true }, null, { people: [person({ id: "a" }), person({ id: "b" })], next: null, kinds: true }];
    const { root, toast, api, section, press, settle } = await setup(async () => replies.shift() ?? Promise.reject(Object.assign(new Error(), { code: "failed" })));
    section.setApi(api);
    section.show(true);
    await settle();
    press({ suggestionsMore: "" });
    await settle();
    expect(toast).toHaveBeenCalledOnce();
    expect(root.innerHTML).toContain("تحميل المزيد");
    press({ suggestionsMore: "" });
    press({ suggestionsMore: "" });
    await settle();
    expect(api.suggestions).toHaveBeenCalledTimes(3);
    expect(api.suggestions).toHaveBeenLastCalledWith({ kind: "all", after: { id: "a" } });
    expect(root.innerHTML.match(/<li data-suggestion/g)).toHaveLength(2);
    section.setApi({ ...api, suggestions: async () => ({ people: [person()], next: null, kinds: false }) });
    await settle();
    expect(root.innerHTML).not.toContain("data-suggestion-kind");
    section.setApi({ ...api, suggestions: async () => { throw Object.assign(new Error(), { code: "unavailable" }); } });
    await settle();
    expect(root.hidden).toBe(true);
    section.setApi(null);
    expect(root.hidden).toBe(true);
  });
});
