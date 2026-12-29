import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { normalizePosts } from "../src/lib/posts.js";
import { isOwnProfile, profileBadge, statsHtml } from "../src/lib/profile.js";
import { defaultProfile, seedPosts } from "../src/mocks/seed.js";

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

it("الاسم الافتراضي \"مستخدم\" في كل مكان", () => {
  const html = readFileSync("index.html", "utf8");
  expect(defaultProfile.name).toBe("مستخدم");
  expect(seedPosts().map(p => p.author)).toEqual([defaultProfile.name]);
  expect(normalizePosts([{ text: "x" }])[0].author).toBe(defaultProfile.name);
  expect(html).not.toMatch(/مساحة شبابية/);
  expect(defaultProfile.bio).toBe("");
});

it("الإحصائيات الخاصة لصاحب الحساب وحده، ولو وصلت قيمها", () => {
  const values = { followers: 2, following: 0, posts: 5, saved: 1, reports: 3, blocked: 4 };
  const keys = (html) => [...html.matchAll(/data-stat="(\w+)"/g)].map(([, key]) => key);
  expect(keys(statsHtml(values, { isOwn: true }))).toEqual(["followers", "following", "posts", "saved", "reports", "blocked"]);
  const visitor = statsHtml(values, { isOwn: false });
  expect(keys(visitor)).toEqual(["followers", "following", "posts"]);
  expect(visitor).not.toMatch(/محفوظ|بلاغ|محظور/);
});

it("الرقم الغائب ليس صفراً", () => {
  expect(statsHtml({ following: 0 }, { isOwn: false }).match(/—|<dd>0/g)).toEqual(["—", "<dd>0", "—"]);
});

it("ملكية الملف: زائر على جهازه، وصاحب الحساب، وغيره", () => {
  expect([isOwnProfile(null, undefined), isOwnProfile("a", "a"), isOwnProfile("a", "b"), isOwnProfile("a", null)]).toEqual([true, true, false, false]);
});
