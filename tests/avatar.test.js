import { describe, expect, it, vi } from "vitest";
import { createCoverStore } from "../src/lib/coverStore.js";
import { readFileSync } from "node:fs";
import { paintLoadedAvatar } from "../src/onboarding.js";
import { checkAvatarFile, cropTo, PHOTO_TYPES, safeAvatarUrl, safeCoverUrl, uploadAvatar, uploadCover } from "../src/lib/avatar.js";

const PUBLIC = "https://example.supabase.co/storage/v1/object/public/avatars/u1/avatar.jpg";

it("فحص الملف وقصّه من الوسط بأي نسبة", () => {
  expect(checkAvatarFile({ type: "image/png", size: 10 })).toBeNull();
  expect(checkAvatarFile({ type: "image/svg+xml", size: 10 })).toBe("avatar_type");
  expect(checkAvatarFile({ type: "image/jpeg", size: 16 * 1024 * 1024 })).toBe("avatar_size");
  expect(checkAvatarFile({ type: "image/heic", size: 10 })).toBe("avatar_type");
  expect(cropTo(1080, 1920, 1)).toEqual({ x: 0, y: 420, width: 1080, height: 1080 });
  expect(cropTo(1920, 1080, 1)).toEqual({ x: 420, y: 0, width: 1080, height: 1080 });
  expect(cropTo(1200, 1200, 3)).toEqual({ x: 0, y: 400, width: 1200, height: 400 });
  expect(cropTo(4000, 400, 3)).toEqual({ x: 1400, y: 0, width: 1200, height: 400 });
});

it("لا يُقبل إلا رابط من مجلد الصور", () => {
  expect(safeAvatarUrl(`${PUBLIC}?v=1`)).toBe(`${PUBLIC}?v=1`);
  for (const url of [null, "", "javascript:alert(1)", "https://evil.example/a.jpg", PUBLIC.replace("https", "http")]) {
    expect(safeAvatarUrl(url)).toBeNull();
  }
});

it("الرفع إلى مسار الحساب نفسه، والفشل لا يعيد رابطاً", async () => {
  const upload = vi.fn(async () => ({ error: null }));
  const files = { upload, getPublicUrl: () => ({ data: { publicUrl: PUBLIC } }) };
  const client = { storage: { from: () => files } };
  expect(await uploadAvatar(client, "u1", "blob", () => 5)).toBe(`${PUBLIC}?v=5`);
  expect(upload).toHaveBeenCalledWith("u1/avatar.jpg", "blob", { contentType: "image/jpeg", upsert: true });
  upload.mockResolvedValue({ error: { message: "x" } });
  await expect(uploadAvatar(client, "u1", "blob")).rejects.toMatchObject({ code: "avatar_upload" });
});

it("كل حقول الصور تقبل الصيغ المسموحة نفسها", () => {
  const accepts = [...readFileSync("index.html", "utf8").matchAll(/accept="(image[^"]*)"/g)].map(([, list]) => list);
  expect(accepts.length).toBeGreaterThan(0);
  expect(new Set(accepts)).toEqual(new Set([PHOTO_TYPES]));
});

describe("نسخة الجهاز من الغلاف", () => {
  const COVER = "https://example.supabase.co/storage/v1/object/public/covers/u1/cover.jpg";
  const blob = new Blob([new Uint8Array(20000).fill(200)]);
  const setup = () => {
    const store = new Map();
    const storage = { getItem: k => store.get(k) ?? null, setItem: (k, v) => void store.set(k, v), removeItem: k => void store.delete(k) };
    return { store, storage, covers: createCoverStore(storage) };
  };

  it("غلاف الزائر لا يظهر لأي حساب، وغلاف الحساب لا يظهر للزائر", async () => {
    const { covers } = setup();
    await covers.saveGuest(blob);
    expect(covers.get(null)).toMatch(/^data:image\/jpeg;base64,/);
    expect(covers.get("u1")).toBeNull();
    covers.remove(null);
    await covers.cache("u1", `${COVER}?v=1`, blob);
    expect(covers.get(null)).toBeNull();
    expect(covers.get("u2")).toBeNull();
  });

  it("نسخة مؤقتة: تُعرض ما دامت تطابق الخادم، وتغيُّره أو حذفه يتقدّم عليها", async () => {
    const { covers } = setup();
    await covers.cache("u1", `${COVER}?v=1`, blob);
    expect(covers.get("u1", `${COVER}?v=1`)).toMatch(/^data:/);
    expect(covers.get("u1", `${COVER}?v=2`)).toBe(`${COVER}?v=2`);
    expect(covers.get("u1", null)).toBeNull();
  });

  it("غلاف قديم محفوظ على الجهاز قبل cover_url لا يضيع، ورابط الخادم يتقدّم عليه", () => {
    const { store, covers } = setup();
    store.set("virmix_cover_v1:u1", "data:image/jpeg;base64,AAAA");
    expect(covers.get("u1", null)).toBe("data:image/jpeg;base64,AAAA");
    expect(covers.get("u1", COVER)).toBe(COVER);
  });

  it("قيمة غير صالحة لا تُعرض، وامتلاء المساحة خطأ للزائر فقط", async () => {
    const { store, storage, covers } = setup();
    for (const value of ['data:text/html,") evil', "{broken", '{"url":"x","image":"javascript:1"}', "null"]) {
      store.set("virmix_cover_v1:u1", value);
      expect(covers.get("u1")).toBeNull();
    }
    const full = createCoverStore({ ...storage, setItem() { throw new Error("quota"); } });
    await expect(full.saveGuest(blob)).rejects.toMatchObject({ code: "cover_storage" });
    await full.cache("u1", COVER, blob);
    expect(full.get("u1", COVER)).toBe(COVER);
  });

  it("رفع الغلاف إلى مجلده، والسبب الأصلي للفشل يبقى للسجل", async () => {
    const upload = vi.fn(async () => ({ error: null }));
    const from = vi.fn(() => ({ upload, getPublicUrl: () => ({ data: { publicUrl: COVER } }) }));
    expect(await uploadCover({ storage: { from } }, "u1", "blob", () => 5)).toBe(`${COVER}?v=5`);
    expect(from).toHaveBeenCalledWith("covers");
    expect(upload.mock.calls[0][0]).toBe("u1/cover.jpg");
    expect([safeCoverUrl(COVER), safeCoverUrl(PUBLIC), safeAvatarUrl(COVER)]).toEqual([COVER, null, null]);
    upload.mockResolvedValue({ error: { code: "AccessDenied", status: 403 } });
    await expect(uploadCover({ storage: { from } }, "u1", "blob"))
      .rejects.toMatchObject({ code: "cover_upload", cause: { code: "AccessDenied" } });
  });
});

describe("صورة بطاقة المقطع: الصورة بعد تحميلها، والحرف بديل", () => {
  function setup() {
    const classes = new Set();
    const element = {
      dataset: {}, style: {}, textContent: "",
      classList: { toggle: (name, on) => void (on ? classes.add(name) : classes.delete(name)), contains: (name) => classes.has(name) }
    };
    const images = [];
    const paint = (url, letter = "ط") => paintLoadedAvatar(element, url, letter, () => images[images.push({}) - 1]);
    const shown = () => element.style.backgroundImage ? "photo" : element.textContent;
    return { element, images, paint, shown };
  }

  it("الحرف حتى تصل الصورة، ثم الصورة وحدها، ولا تُطلب ثانية مع إعادة الرسم", () => {
    const { element, images, paint, shown } = setup();
    paint(PUBLIC);
    expect([shown(), images[0].src]).toEqual(["ط", PUBLIC]);
    images[0].onload();
    paint(PUBLIC);
    expect([shown(), element.textContent, images.length]).toEqual(["photo", "", 1]);
  });

  it("فشل التحميل أو غياب الصورة أو رابط غريب: الحرف", () => {
    const { images, paint, shown } = setup();
    paint(PUBLIC);
    images[0].onerror?.();
    expect(shown()).toBe("ط");
    for (const url of [null, undefined, "https://evil.example/x.jpg"]) {
      paint(url, "س");
      expect(shown()).toBe("س");
    }
    expect(images).toHaveLength(1);
  });

  it("تغيير الصورة أو إزالتها أثناء التحميل: القديمة لا تعود", () => {
    const { images, paint, shown, element } = setup();
    paint(PUBLIC);
    paint(`${PUBLIC}?v=2`);
    images[1].onload();
    images[0].onload();
    expect(element.style.backgroundImage).toContain("?v=2");
    paint(null);
    expect(shown()).toBe("ط");
  });
});

it("بطاقة المقطع تقرأ الصورة من مصدر الشريط العلوي، دون حرف ثابت في القالب", () => {
  const app = readFileSync("src/app.js", "utf8");
  const body = (name) => app.slice(app.indexOf(`function ${name}(`), app.indexOf("\n}", app.indexOf(`function ${name}(`)));
  for (const name of ["renderHeader", "authorOfClip"]) expect(body(name)).toMatch(/profileStore\.get\(\)/);
  expect(body("authorOfClip")).toContain("avatarUrl");
  expect(readFileSync("src/clips.js", "utf8")).not.toMatch(/mini-ava"[^>]*>M</);
});
