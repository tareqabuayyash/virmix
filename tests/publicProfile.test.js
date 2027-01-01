import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { profileHref, profileSource } from "../src/lib/profileRoute.js";
import { createProfileApi, relationOf } from "../src/lib/publicProfiles.js";
import { PROFILE_TABS } from "../src/lib/profileContent.js";
import { clipTileHtml, followersText, friendsText, profileActions, PUBLIC_TABS } from "../src/publicProfile.js";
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
  it("التبويبات بأسماء الصفحة الشخصية، والمحفوظات لا تطلب شيئاً", () => {
    expect(Object.entries(PUBLIC_TABS)).toEqual([["الكل", "الكل"], ["ريلز", "MixCut"], ["نقاش", "النقاشات"], ["محفوظ", "المحفوظات"]]);
    expect(Object.keys(PUBLIC_TABS)).toEqual(PROFILE_TABS);
    expect(read("src/publicProfile.js")).not.toMatch(/saved|savedClips|localStorage/);
  });
  it("المقطع كاملاً في 9:16 دون قص، والصفحة لا تعرض عدد أصدقاء غير معروف", () => {
    const css = read("src/profileCard.css");
    expect(css).toMatch(/#publicProfile \.showcase-clip img\{object-fit:contain\}/);
    expect(css).toMatch(/\.public-actions \.btn\{[^}]*min-height:48px/);
    // بقوة قاعدة الزر الفعّال نفسها، فلا يبدو المعطّل فعّالاً
    expect(css).toMatch(/\.public-actions \.btn\.ghost\[aria-disabled="true"\]\{[^}]*dashed/);
    expect([undefined, null, 0, 1, 2, 3, 45].map(friendsText)).toEqual(["", "", "", "صديق واحد", "صديقان", "3 أصدقاء", "45 صديقاً"]);
  });
  it("لا تعديل ولا نشر ولا رؤية، والوصف مهرَّب", () => {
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
  it("الصداقة والرسالة والمنشورات بالمفتاح، بمعاملات 20270116", async () => {
    const sql = read("supabase/migrations/20270116_profile_social.sql");
    const client = fake({ profile_social: { data: [{ friendship: "sent", friends_count: 2 }] }, set_friendship: { data: "sent" }, start_profile_chat: { data: "chat" } });
    const api = createProfileApi(client);
    expect(await api.graph.getRelationshipState(KEY)).toEqual({ friendshipStatus: "pending", isRequester: true });
    for (const name of ["sendFriendRequest", "acceptFriendRequest", "cancelOrRemoveFriend"]) await api.graph[name](KEY);
    expect(client.calls.slice(1).map(([, params]) => params.p_action)).toEqual(["request", "accept", "end"]);
    expect([await api.chat(KEY), await api.posts(KEY)]).toEqual(["chat", { posts: [], next: null }]);
    for (const [name, params] of client.calls) {
      const signature = new RegExp(`create or replace function public\\.${name}\\(([^)]*)\\)`).exec(sql)[1];
      expect(Object.keys(params)).toEqual([...signature.matchAll(/p_\w+/g)].map(([each]) => each));
    }
    expect([relationOf("accepted").friendshipStatus, relationOf("x"), relationOf(undefined)]).toEqual(["accepted", null, null]);
  });
  it("قبل 20270116: لا غلاف ولا عدد أصدقاء، دون خطأ", async () => {
    expect(await createProfileApi(fake({ profile_social: MISSING })).social(KEY)).toBeNull();
    await expect(createProfileApi(fake({ profile_social: { error: { code: "x" } } })).social(KEY)).rejects.toMatchObject({ code: "failed" });
  });
  it("قبل 20270115: ملف الناشر من 20270114 دون متابعة، والمفتاح غير متاح", async () => {
    const api = createProfileApi(fake({ open_profile: MISSING, author_profile: { data: [{ display_name: "ليلى" }] } }));
    expect(profileActions(await api.open({ clip: KEY }), { signedIn: true, following: false })).toEqual([]);
    await expect(api.open({ key: KEY })).rejects.toMatchObject({ code: "unavailable" });
  });
});

describe("المتابعة", () => {
  const person = { profile_key: KEY, is_me: false };
  const labels = (options) => profileActions(person, { signedIn: true, following: false, ...options }).map(({ label }) => label);
  const off = (options) => profileActions(person, { signedIn: true, following: false, ...options }).filter(action => action.off).map(({ id }) => id);
  const relation = (friendshipStatus, isRequester = false) => ({ friendshipStatus, isRequester, isFollowing: false });
  it("لا أزرار في ملفك، والزائر يُرسل إلى الدخول من الثلاثة", () => {
    expect(profileActions({ ...person, is_me: true }, { signedIn: true, following: false })).toEqual([]);
    expect(profileActions(person, { signedIn: false, following: false }).map(({ id, auth, off: disabled }) => [id, auth, disabled])).toEqual([["follow", true, undefined], ["friend", true, false], ["message", true, false]]);
  });
  it("تسميات كل حالة، والإزالة بضغطتين", () => {
    expect(labels({ relation: relation("none"), reachable: true })).toEqual(["متابعة", "إضافة صديق", "رسالة"]);
    expect(labels({ following: true, relation: relation("pending", true), reachable: true })).toEqual(["متابَع", "تم الإرسال", "رسالة"]);
    expect(labels({ relation: relation("pending"), reachable: true })).toEqual(["متابعة", "قبول", "رفض", "رسالة"]);
    const typed = (account_type, options) => profileActions({ ...person, account_type }, { signedIn: true, following: false, reachable: true, relation: relation("none"), ...options }).map(({ id }) => id);
    expect([typed("personal"), typed("personal", { relation: relation("pending") }), typed("merchant"), typed("merchant", { following: true })])
      .toEqual([["friend", "message"], ["friend", "decline", "message"], ["follow", "message"], ["follow", "message"]]);
    expect(typed("brand", { signedIn: false, relation: null })).toEqual(["follow", "message"]);
    expect(labels({ relation: relation("accepted"), reachable: true })[1]).toBe("أصدقاء");
    expect(labels({ relation: relation("accepted"), reachable: true, confirming: true })[1]).toBe("تأكيد الإزالة");
    expect(read("src/publicProfile.js")).not.toMatch(/\b(confirm|alert|prompt)\(/);
  });
  it("معرّف الحساب غير معروف: الصداقة والرسالة معطّلتان، والمتابعة تعمل", () => {
    expect(off({})).toEqual(["friend", "message"]);
    expect(off({ reachable: true })).toEqual(["friend"]);
    expect(off({ relation: relation("none"), reachable: true })).toEqual([]);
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
