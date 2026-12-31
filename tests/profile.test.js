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

it("بطاقة الملف: ثلاثة أعداد عامة فقط، دون نصوص تقنية", () => {
  const html = statsHtml({ followers: 2, following: 0, friends: 4, posts: 5, saved: 1, reports: 3, blocked: 4 });
  expect([...html.matchAll(/data-stat="(\w+)"/g)].map(([, key]) => key)).toEqual(["posts", "friends", "followers"]);
  expect(html).not.toMatch(/محفوظ|بلاغ|محظور/);
  const page = readFileSync("index.html", "utf8");
  const card = page.slice(page.indexOf('id="profilePage"'), page.indexOf('id="profileComposer"'));
  expect(card).not.toMatch(/متزامن|مسجّل الدخول|على هذا الجهاز|identity-note|identity-status/);
});

it("الرقم الغائب ليس صفراً", () => {
  expect(statsHtml({ friends: 0 }).match(/—|<dd>0/g)).toEqual(["—", "<dd>0", "—"]);
});

it("ملكية الملف: زائر على جهازه، وصاحب الحساب، وغيره", () => {
  expect([isOwnProfile(null, undefined), isOwnProfile("a", "a"), isOwnProfile("a", "b"), isOwnProfile("a", null)]).toEqual([true, true, false, false]);
});
