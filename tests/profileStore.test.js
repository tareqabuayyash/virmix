import { describe, expect, it, vi } from "vitest";
import { cleanProfile, createProfileRemote, createProfileStore } from "../src/lib/profileStore.js";

const memoryStorage = (entries = {}) => {
  const store = new Map(Object.entries(entries).map(([k, v]) => [k, JSON.stringify(v)]));
  return {
    getItem: k => store.get(k) ?? null,
    setItem: (k, v) => void store.set(k, v),
    removeItem: k => void store.delete(k)
  };
};

/** صف واحد في profiles مع شرط updated_at، كما في createProfileRemote. */
function fakeRemote(name = "مستخدم", bio = "") {
  let version = 1;
  const row = () => ({ display_name: name, bio, updated_at: `t${version}` });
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
  expect(createProfileStore(storage).get()).toEqual({ name: "سارة", bio: "" });
  const store = createProfileStore(storage);
  store.save({ name: "سارة", bio: "" });
  expect(createProfileStore(storage).get()).toEqual({ name: "سارة", bio: "" });
});

it("التنظيف مطابق لقيود قاعدة البيانات", () => {
  expect(cleanProfile({ name: ` a\u202Eb\n${"ن".repeat(60)}`, bio: "😀".repeat(130) })).toEqual({
    name: `a b ${"ن".repeat(36)}`, bio: "😀".repeat(120)
  });
  expect(cleanProfile({})).toEqual({ name: "", bio: "" });
});

describe("المزامنة", () => {
  it("أول دخول لحساب فارغ يرفع ما كتبه المستخدم قبل التسجيل", async () => {
    const remote = fakeRemote();
    const store = createProfileStore(memoryStorage({ virmix_profile_v1: { name: "سارة", bio: "نبذة" } }));
    store.setAccount("u1", remote);
    expect(store.get()).toEqual({ name: "سارة", bio: "نبذة" });
    expect(await store.sync()).toBe("synced");
    expect(remote.row()).toMatchObject({ display_name: "سارة", bio: "نبذة" });
  });

  it("حساب له ملف: نسخة الخادم تظهر، وملف الزائر لا يُكتب فوقه أو به", async () => {
    const storage = memoryStorage({ virmix_profile_v1: { name: "زائر", bio: "" } });
    const remote = fakeRemote("ليان", "من الخادم");
    const store = createProfileStore(storage);
    store.setAccount("u1", remote);
    await store.sync();
    expect(store.get()).toEqual({ name: "ليان", bio: "من الخادم" });
    expect(remote.update).not.toHaveBeenCalled();
    store.setAccount(null);
    expect(store.get()).toEqual({ name: "زائر", bio: "" });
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

it("التحديث مشروط بصاحب الصف وبآخر نسخة، ولا يرسل حقولاً أخرى", async () => {
  const calls = [];
  const query = new Proxy({}, {
    get: (_target, method) => (...args) => {
      calls.push([method, ...args]);
      return method === "maybeSingle" ? Promise.resolve({ data: null, error: null }) : query;
    }
  });
  await createProfileRemote({ from: () => query }, "u1").update({ name: "", bio: "ب" }, "t1");
  expect(calls).toContainEqual(["update", { display_name: "مستخدم", bio: "ب" }]);
  expect(calls).toContainEqual(["eq", "id", "u1"]);
  expect(calls).toContainEqual(["eq", "updated_at", "t1"]);
});
