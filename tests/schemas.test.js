import { describe, expect, it } from "vitest";
import { defaultProfile, seedPosts } from "../src/mocks/seed.js";
import { mockBackup, mockPosts, mockProfile } from "../src/mocks/fixtures.js";
import { backupSchema, postSchema, profileSchema } from "./schemas.js";

describe("البيانات الوهمية تطابق المخططات", () => {
  it("بيانات الترحيب", () => {
    expect(() => backupSchema.parse({ profile: defaultProfile, posts: seedPosts() })).not.toThrow();
  });
  it("بيانات الاختبار", () => {
    expect(() => backupSchema.parse(mockBackup)).not.toThrow();
  });
});

describe("المخططات ترفض البيانات الخاطئة", () => {
  it.each([
    ["author فارغ", { author: "  " }],
    ["نوع غير معروف", { type: "بث مباشر" }],
    ["إعجابات سالبة", { likes: -1 }],
    ["نص أطول من 600", { text: "أ".repeat(601) }],
    ["رابط غير آمن", { media: "javascript:alert(1)" }]
  ])("%s", (_label, change) => {
    expect(postSchema.safeParse({ ...mockPosts[0], ...change }).success).toBe(false);
  });
  it("ملف شخصي بلا اسم", () => {
    expect(profileSchema.safeParse({ ...mockProfile, name: "" }).success).toBe(false);
  });
});
