import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { profileHref, profileSource } from "../src/lib/profileRoute.js";
import { createProfileApi } from "../src/lib/publicProfiles.js";
import { clipTileHtml, followersText, profileActions } from "../src/publicProfile.js";
import { createSearch, isEmailLike, peopleHtml } from "../src/search.js";

const read = (path) => readFileSync(path, "utf8");
const KEY = "00000000-0000-4000-8000-0000000000aa";
const fake = (answers) => {
  const calls = [];
  return { calls, rpc: (name, params) => { calls.push([name, params]); return { abortSignal: async () => answers[name] ?? { data: [] } }; } };
};
const MISSING = { error: { code: "PGRST202" } };

describe("الرابط", () => {
  it("معامل على الصفحة نفسها، فلا 404 مع التحديث، والتالف يُهمل", () => {
    for (const source of [{ key: KEY }, { clip: KEY }, { post: KEY }]) expect(profileSource(new URL(profileHref(source), "https://virmix.app/").search)).toEqual(source);
    expect(new URL(profileHref({ key: KEY }), "https://virmix.app/").pathname).toBe("/");
    for (const search of ["", "?admin", "?u=", "?u=1),or(1", "?u=<b>"]) expect(profileSource(search)).toBeNull();
  });
  it("صفحة داخل التخطيط لا نافذة، وتُفتح عند تحميل الرابط", () => {
    const html = read("index.html");
    expect(html.indexOf('<section id="publicProfile"')).toBeGreaterThan(html.indexOf('<main class="layout">'));
    expect(read("src/publicProfile.js")).not.toMatch(/<dialog|createElement\("dialog"\)|showModal/);
    expect(read("src/app.js")).toContain("if (profileSource(location.search)) showPublic(profileSource(location.search));");
  });
  it("قراءة ومتابعة فقط، والوصف مهرَّب", () => {
    expect(read("src/publicProfile.js")).not.toMatch(/تعديل الملف|أنا فقط|post-visibility|openEditBtn|data-photo-pick/);
    expect(clipTileHtml({ id: "c", provider: "cloudflare", video_ref: "0".repeat(32), caption: '"><img src=x>' }, "cdn.test")).not.toContain("<img src=x>");
  });
});

describe("الخدمة", () => {
  it("المعاملات كما في الهجرة", async () => {
    const sql = read("supabase/migrations/20270115_profile_follow_search.sql");
    const client = fake({ open_profile: { data: [{}] }, set_follow: { data: [{ is_following: true, followers_count: 3 }] } });
    const api = createProfileApi(client);
    await api.open({ key: KEY });
    await api.clips({ key: KEY });
    expect(await api.follow(KEY, true)).toEqual({ liked: true, likes_count: 3 });
    await api.people("أ");
    await api.searchClips("أ");
    await api.searchPosts("أ");
    expect(client.calls).toHaveLength(6);
    for (const [name, params] of client.calls) {
      const signature = new RegExp(`create or replace function public\\.${name}\\(([^)]*)\\)`).exec(sql)[1];
      expect(Object.keys(params)).toEqual([...signature.matchAll(/p_\w+/g)].map(([each]) => each));
    }
  });
  it("قبل 20270115: ملف الناشر من 20270114 دون متابعة، والمفتاح غير متاح", async () => {
    const api = createProfileApi(fake({ open_profile: MISSING, author_profile: { data: [{ display_name: "ليلى" }] } }));
    expect(profileActions(await api.open({ clip: KEY }), { signedIn: true, following: false })).toEqual([]);
    await expect(api.open({ key: KEY })).rejects.toMatchObject({ code: "unavailable" });
  });
});

describe("المتابعة", () => {
  const person = { profile_key: KEY, is_me: false };
  it("لا زر في ملفك، والزائر يُرسل إلى الدخول", () => {
    expect(profileActions({ ...person, is_me: true }, { signedIn: true, following: false })).toEqual([]);
    expect(profileActions(person, { signedIn: false, following: false })).toMatchObject([{ id: "follow", label: "متابعة", auth: true }]);
    expect(profileActions(person, { signedIn: true, following: true })).toMatchObject([{ label: "متابَع", title: "إلغاء المتابعة", on: true, auth: false }]);
  });
  it("العدد الغائب لا يُعرض صفراً", () => {
    expect([undefined, null, 0, 1, 2, 3].map(followersText)).toEqual(["", "", "لا متابِعين بعد", "متابِع واحد", "متابِعان", "3 متابِعين"]);
  });
});

describe("البحث", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });
  const setup = (over = {}) => {
    const api = { people: vi.fn(async () => [{ profile_key: KEY, display_name: "أحمد", username: "esment1" }]), searchPosts: vi.fn(async () => []), searchClips: vi.fn(async () => []), ...over };
    const onChange = vi.fn();
    return { api, onChange, search: createSearch({ onChange }) };
  };

  it("طلب واحد بعد توقف الكتابة، ورد كلمة سابقة يُهمل", async () => {
    let release;
    const { api, search } = setup();
    search.setApi(api, true);
    for (const text of ["أ", "أح", "أحم"]) search.set(text);
    await vi.advanceTimersByTimeAsync(400);
    expect(api.people.mock.calls).toEqual([["أحم"]]);
    expect(search.results.people).toHaveLength(1);
    api.people.mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
    search.set("قديم");
    await vi.advanceTimersByTimeAsync(400);
    search.set("ا");
    release([{ profile_key: "old" }]);
    await vi.advanceTimersByTimeAsync(400);
    expect([search.active, search.status, search.results.people]).toEqual([false, "idle", []]);
  });
  it("الزائر: المقاطع وحدها ودعوة للدخول", async () => {
    const { api, search } = setup();
    search.setApi(api, false);
    search.set("بحر");
    await vi.advanceTimersByTimeAsync(400);
    expect([api.people, api.searchPosts, api.searchClips].map(each => each.mock.calls.length)).toEqual([0, 0, 1]);
    expect(peopleHtml(search)).toContain('data-auth-open="signIn"');
  });
  it("الفشل لا يُعرض كأنه لا نتائج، والحد له رسالة، والخروج يمحو النتائج", async () => {
    for (const [code, text] of [["failed", "تعذّر البحث"], ["rate_limited", "عمليات بحث كثيرة"], ["unavailable", "غير متاح بعد"]]) {
      const { api, search } = setup({ people: async () => { throw Object.assign(new Error(), { code }); } });
      search.setApi(api, true);
      search.set("أحمد");
      await vi.advanceTimersByTimeAsync(400);
      expect(peopleHtml(search)).toContain(text);
      expect(peopleHtml(search)).not.toContain("لا حساب بهذا الاسم");
    }
    const { api, search } = setup();
    search.setApi(api, true);
    search.set("أحمد");
    await vi.advanceTimersByTimeAsync(400);
    search.setApi(null, false);
    expect(search.results.people).toEqual([]);
  });
  it("البريد يُشرح ولا يُبحث به، والاسم مهرَّب", () => {
    expect(["a@b.test", "a@", "@name", "اسم"].map(isEmailLike)).toEqual([true, true, false, false]);
    const html = peopleHtml({ results: { people: [{ profile_key: KEY, display_name: "<b>x</b>" }] }, status: "ready", signedIn: true, query: "xx" });
    expect(html).not.toContain("<b>x");
    expect(html).toContain(`href="?u=${KEY}"`);
  });
});
