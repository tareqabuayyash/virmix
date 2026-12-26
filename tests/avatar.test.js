import { expect, it, vi } from "vitest";
import { checkAvatarFile, cropSquare, safeAvatarUrl, uploadAvatar } from "../src/lib/avatar.js";

const PUBLIC = "https://example.supabase.co/storage/v1/object/public/avatars/u1/avatar.jpg";

it("فحص الملف وقصّه مربعاً من الوسط", () => {
  expect(checkAvatarFile({ type: "image/png", size: 10 })).toBeNull();
  expect(checkAvatarFile({ type: "image/svg+xml", size: 10 })).toBe("avatar_type");
  expect(checkAvatarFile({ type: "image/jpeg", size: 16 * 1024 * 1024 })).toBe("avatar_size");
  expect(cropSquare(1080, 1920)).toEqual({ x: 0, y: 420, side: 1080 });
  expect(cropSquare(1920, 1080)).toEqual({ x: 420, y: 0, side: 1080 });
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
