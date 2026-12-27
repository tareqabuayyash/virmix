import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { cleanProfile, createProfileRemote, createProfileStore, savedSessionUserId } from "../src/lib/profileStore.js";

const memoryStorage = (entries = {}) => {
  const store = new Map(Object.entries(entries).map(([k, v]) => [k, JSON.stringify(v)]));
  return {
    getItem: k => store.get(k) ?? null,
    setItem: (k, v) => void store.set(k, v),
    removeItem: k => void store.delete(k)
  };
};

/** صف واحد في profiles مع شرط updated_at، كما في createProfileRemote. */
function fakeRemote(name = "مستخدم", bio = "", onboarded = true) {
  let version = 1;
  const row = () => ({
    display_name: name, bio, avatar_url: null, onboarding_completed: onboarded, updated_at: `t${version}`
  });
  return {
    fetch: vi.fn(async () => row()),
    update: vi.fn(async (profile, base) => {
      if (base !== `t${version}`) return null;
      ({ name, bio } = profile);
      version++;
      return row();
    }),
    editElsewhere(newName) { name = newName; version++; },
    row
  };
}

it("النبذة الافتراضية القديمة المحفوظة في المتصفح لا تعود بعد التحديث", () => {
  const storage = memoryStorage({ virmix_profile_v1: { name: "سارة", bio: "مساحة شبابية • تفاعل حقيقي" } });
  expect(createProfileStore(storage).get()).toMatchObject({ name: "سارة", bio: "" });
  const store = createProfileStore(storage);
  store.save({ name: "سارة", bio: "" });
  expect(createProfileStore(storage).get()).toMatchObject({ name: "سارة", bio: "" });
});

it("التنظيف مطابق لقيود قاعدة البيانات", () => {
  expect(cleanProfile({ name: ` a\u202Eb\n${"ن".repeat(60)}`, bio: "😀".repeat(130) })).toEqual({
    name: `a b ${"ن".repeat(36)}`, bio: "😀".repeat(120)
  });
  expect(cleanProfile({})).toEqual({ name: "", bio: "" });
});

describe("المزامنة", () => {
  it("حساب غير مكتمل: لا يُرفع شيء تلقائياً، وملف الزائر مسودة للنموذج", async () => {
    const remote = fakeRemote("مستخدم", "", false);
    const store = createProfileStore(memoryStorage({ virmix_profile_v1: { name: "سارة", bio: "نبذة" } }));
    store.setAccount("u1", remote);
    expect(store.isOnboarded("u1")).toBe(false);
    await store.sync();
    expect(remote.update).not.toHaveBeenCalled();
    expect(store.isOnboarded("u1")).toBe(false);
    expect(store.guest()).toMatchObject({ name: "سارة", bio: "نبذة" });
  });

  it("الاكتمال يُحفظ لكل حساب على حدة، ويبقى بعد إعادة الفتح وبعد تعديل دون اتصال", async () => {
    const storage = memoryStorage();
    const store = createProfileStore(storage);
    store.accept("u1", fakeRemote("ليان").row());
    store.setAccount("u1", fakeRemote("ليان"));
    store.save({ name: "ليان", bio: "جديدة" });
    const reopened = createProfileStore(storage);
    expect([reopened.isOnboarded("u1"), reopened.isOnboarded("u2")]).toEqual([true, false]);
  });

  it("حساب له ملف: نسخة الخادم تظهر، وملف الزائر لا يُكتب فوقه أو به", async () => {
    const storage = memoryStorage({ virmix_profile_v1: { name: "زائر", bio: "" } });
    const remote = fakeRemote("ليان", "من الخادم");
    const store = createProfileStore(storage);
    store.setAccount("u1", remote);
    await store.sync();
    expect(store.get()).toMatchObject({ name: "ليان", bio: "من الخادم" });
    expect(remote.update).not.toHaveBeenCalled();
    store.setAccount(null);
    expect(store.get()).toMatchObject({ name: "زائر", bio: "" });
  });

  it("تعديل دون اتصال يبقى بعد إعادة الفتح ويُرفع لاحقاً", async () => {
    const storage = memoryStorage();
    const remote = fakeRemote("ليان");
    const store = createProfileStore(storage);
    store.setAccount("u1", remote);
    await store.sync();
    remote.fetch.mockRejectedValueOnce(new Error("offline"));
    store.save({ name: "ليان", bio: "جديدة" });
    await expect(store.sync()).rejects.toThrow("offline");

    const reopened = createProfileStore(storage);
    reopened.setAccount("u1", remote);
    expect(reopened.get().bio).toBe("جديدة");
    expect(await reopened.sync()).toBe("synced");
    expect(remote.row().bio).toBe("جديدة");
  });

  it("تعديل أحدث من جهاز آخر لا يُمحى", async () => {
    const remote = fakeRemote("ليان");
    const store = createProfileStore(memoryStorage());
    store.setAccount("u1", remote);
    await store.sync();
    remote.editElsewhere("ليان من الهاتف");
    store.save({ name: "قديم", bio: "" });
    expect(await store.sync()).toBe("conflict");
    expect(store.get().name).toBe("ليان من الهاتف");
    expect(remote.row().display_name).toBe("ليان من الهاتف");
  });

  it("حفظان متتاليان: يبقى الأخير على الخادم ومحلياً", async () => {
    const remote = fakeRemote("ليان");
    const store = createProfileStore(memoryStorage());
    store.setAccount("u1", remote);
    await store.sync();
    store.save({ name: "أول", bio: "" });
    const first = store.sync();
    store.save({ name: "ثانٍ", bio: "" });
    await Promise.all([first, store.sync()]);
    expect([store.get().name, remote.row().display_name]).toEqual(["ثانٍ", "ثانٍ"]);
  });

  it("تبديل الحساب أثناء المزامنة لا يخلط الملفين", async () => {
    const store = createProfileStore(memoryStorage());
    store.setAccount("u1", fakeRemote("أول"));
    const pending = store.sync();
    store.setAccount("u2", fakeRemote("ثانٍ"));
    await Promise.all([pending, store.sync()]);
    expect(store.get().name).toBe("ثانٍ");
    store.setAccount("u1", fakeRemote("أول"));
    expect(store.get().name).toBe("أول");
  });
});

describe("createProfileRemote", () => {
  const setup = (result = { data: { ok: true }, error: null }) => {
    const calls = [];
    const query = new Proxy({}, {
      get: (_target, method) => (...args) => {
        calls.push([method, ...args]);
        return method === "maybeSingle" ? Promise.resolve(result) : query;
      }
    });
    return { calls, remote: createProfileRemote({ from: (table) => { calls.push(["from", table]); return query; } }, "u1") };
  };

  it("القراءة: صف واحد بالمفتاح الأساسي وأعمدة محددة", async () => {
    const { calls, remote } = setup();
    await remote.fetch();
    expect(calls.map(([method]) => method)).toEqual(["from", "select", "eq", "abortSignal", "maybeSingle"]);
    expect(calls).toContainEqual(["eq", "id", "u1"]);
    expect(calls).toContainEqual(["select", "display_name,bio,avatar_url,onboarding_completed,updated_at,cover_url"]);
  });

  it("التعديل مشروط بصاحب الصف وبآخر نسخة، ولا يرسل حقولاً أخرى", async () => {
    const { calls, remote } = setup({ data: null, error: null });
    expect(await remote.update({ name: "", bio: "ب" }, "t1")).toBeNull();
    expect(calls).toContainEqual(["update", { display_name: "مستخدم", bio: "ب" }]);
    expect(calls.filter(([method]) => method === "eq")).toEqual([["eq", "id", "u1"], ["eq", "updated_at", "t1"]]);
  });

  it("إكمال الحساب: القيم الافتراضية والعلامة في تحديث واحد", async () => {
    const { calls, remote } = setup();
    await remote.completeOnboarding({ name: "", bio: "", avatarUrl: null });
    expect(calls.filter(([method]) => method === "update")).toEqual([
      ["update", { display_name: "مستخدم", bio: "منصة عربية", onboarding_completed: true }]
    ]);
    expect(calls).toContainEqual(["eq", "id", "u1"]);
  });

  it("تحديث لم يطابق صفاً، أو رفضه الخادم، لا يُعدّ نجاحاً", async () => {
    await expect(setup({ data: null, error: null }).remote.completeOnboarding({})).rejects.toThrow("profile_missing");
    await expect(setup({ data: null, error: { message: "denied", code: "42501" } }).remote.completeOnboarding({}))
      .rejects.toMatchObject({ code: "42501" });
  });
});

describe("cover_url في المزامنة", () => {
  const COVER = "https://example.supabase.co/storage/v1/object/public/covers/u1/cover.jpg?v=1";

  it("يبقى بعد المزامنة وتعديل الاسم، ولا يظهر للزائر أو لحساب آخر", async () => {
    const remote = fakeRemote("ليان");
    const withCover = (row) => row && { ...row, cover_url: COVER };
    const server = { fetch: async () => withCover(await remote.fetch()), update: async (...args) => withCover(await remote.update(...args)) };
    const store = createProfileStore(memoryStorage());
    store.setAccount("u1", server);
    await store.sync();
    store.save({ name: "ليان ٢", bio: "" });
    expect(store.get().coverUrl).toBe(COVER);
    await store.sync();
    expect(store.get()).toMatchObject({ name: "ليان ٢", coverUrl: COVER });
    expect([store.coverUrl("u2"), store.coverUrl(null)]).toEqual([null, null]);
    store.setAccount(null);
    expect(store.get()?.coverUrl ?? null).toBeNull();
  });

  it("صف بلا العمود لا يمحو المعروف، وnull من الخادم يمحوه", () => {
    const store = createProfileStore(memoryStorage());
    const row = fakeRemote("ليان").row();
    store.accept("u1", { ...row, cover_url: COVER });
    store.accept("u1", row);
    expect(store.coverUrl("u1")).toBe(COVER);
    store.accept("u1", { ...row, cover_url: null });
    expect(store.coverUrl("u1")).toBeNull();
  });

  it("قبل الهجرة: يُعاد الطلب دون العمود مرة واحدة، فلا تتعطل المزامنة", async () => {
    const selects = [];
    const query = (columns) => ({
      eq: () => query(columns), abortSignal: () => query(columns),
      maybeSingle: async () => columns.includes("cover_url") ? { error: { code: "42703", message: "x" } } : { data: { ok: true } }
    });
    const remote = createProfileRemote({ from: () => ({ select: (columns) => { selects.push(columns); return query(columns); } }) }, "u1");
    expect(await remote.fetch()).toEqual({ ok: true });
    await remote.fetch();
    expect(selects.map(columns => columns.includes("cover_url"))).toEqual([true, false, false]);
  });

  it("الهجرة لا تمس avatars أو الرسائل، وتمنح عمود الغلاف وحده", () => {
    const code = readFileSync("supabase/migrations/20261231_profile_cover.sql", "utf8").replace(/--.*$/gm, "");
    expect(code).not.toMatch(/'avatars'|avatar_url|public\.(messages|conversation)|drop (table|column)/);
    expect(code.match(/grant [^;]+;/g)).toEqual(["grant update (cover_url) on public.profiles to authenticated;"]);
    expect(code.match(/auth\.uid\(\)/g)).toHaveLength(5);
  });
});

it("لا استعلام في profiles بعمود user_id، في الواجهة أو الهجرات", () => {
  const files = ["src/app.js", "src/onboarding.js", "src/inbox.js", "src/lib/profileStore.js", "src/lib/avatar.js"];
  for (const file of files) {
    const statements = readFileSync(file, "utf8").match(/from\("profiles"\)[\s\S]*?;/g) ?? [];
    for (const statement of statements) expect(statement).not.toContain("user_id");
  }
  expect(readFileSync("src/lib/profileStore.js", "utf8")).not.toContain("user_id");
  for (const file of ["20261225_profiles_and_direct_conversations.sql", "20261229_profiles_onboarding.sql", "20261231_profile_cover.sql"]) {
    const statements = readFileSync(`supabase/migrations/${file}`, "utf8").match(/^.*public\.profiles[^;]*;/gm);
    for (const statement of statements) expect(statement).not.toContain("user_id");
  }
});

it("معرّف الجلسة المحفوظة قبل تحميل supabase-js", () => {
  const storage = (entries) => ({
    length: entries.length, key: i => entries[i][0], getItem: k => Object.fromEntries(entries)[k] ?? null
  });
  expect(savedSessionUserId(storage([["x", "1"], ["sb-ref-auth-token", JSON.stringify({ user: { id: "u1" } })]]))).toBe("u1");
  expect(savedSessionUserId(storage([["sb-ref-auth-token", "{broken"]]))).toBeNull();
  expect(savedSessionUserId(storage([]))).toBeNull();
});
