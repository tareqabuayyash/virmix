import { expect, it, vi } from "vitest";
import { createCoverStore } from "../src/lib/coverStore.js";
import { readFileSync } from "node:fs";
import { checkAvatarFile, cropTo, PHOTO_TYPES, safeAvatarUrl, uploadAvatar } from "../src/lib/avatar.js";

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

it("الغلاف: منفصل لكل حساب، ولا يُعرض ما ليس صورة JPEG، وامتلاء المساحة خطأ واضح", async () => {
  const store = new Map();
  const storage = { getItem: k => store.get(k) ?? null, setItem: (k, v) => void store.set(k, v), removeItem: k => void store.delete(k) };
  const covers = createCoverStore(storage);
  await covers.save("u1", new Blob([new Uint8Array(20000).fill(200)]));
  expect(covers.get("u1")).toMatch(/^data:image\/jpeg;base64,/);
  expect([covers.get("u2"), covers.get(undefined)]).toEqual([null, null]);
  covers.remove("u1");
  expect(covers.get("u1")).toBeNull();
  store.set("virmix_cover_v1:u1", 'data:text/html,") evil');
  expect(covers.get("u1")).toBeNull();
  const full = createCoverStore({ ...storage, setItem() { throw new Error("quota"); } });
  await expect(full.save("u1", new Blob(["x"]))).rejects.toMatchObject({ code: "cover_storage" });
});
