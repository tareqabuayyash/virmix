import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { profileBadge } from "../src/lib/profile.js";

it.each([
  [null, { name: null, label: "حسابي", initial: null }],
  [{ name: "  " }, { name: null, label: "حسابي", initial: null }],
  [{ name: 5 }, { name: null, label: "حسابي", initial: null }],
  [{ name: " سارة " }, { name: "سارة", label: "سارة", initial: "س" }],
  [{ name: "ali" }, { name: "ali", label: "ali", initial: "A" }],
  [{ name: "😀x" }, { name: "😀x", label: "😀x", initial: "😀" }]
])("profileBadge: %j", (saved, expected) => expect(profileBadge(saved)).toEqual(expected));

it("الصفحات القانونية تسمّي زر الحساب كما يظهر في الواجهة", () => {
  for (const page of ["privacy", "terms", "delete-account"]) {
    const text = readFileSync(`public/${page}.html`, "utf8");
    expect(text).toContain('"حسابي"');
    expect(text).not.toContain('"الملف"');
  }
});
