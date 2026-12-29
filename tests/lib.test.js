import { describe, expect, it } from "vitest";
import { checkBackup } from "../src/lib/backup.js";
import { parseMedia } from "../src/lib/media.js";
import { normalizePosts } from "../src/lib/posts.js";
import { esc } from "../src/lib/text.js";
import { mockBackup, mockPosts, mockProfile } from "../src/mocks/fixtures.js";
import { postSchema } from "./schemas.js";

describe("normalizePosts", () => {
  it("لا يغيّر المنشورات السليمة", () => {
    expect(normalizePosts(mockPosts)).toEqual(mockPosts);
  });
  it.each([undefined, "", "  ", 5])("يعوّض author غير الصالح: %j", (author) => {
    const [post] = normalizePosts([{ ...mockPosts[0], author }]);
    expect(post.author).toBe("مستخدم");
    expect(postSchema.safeParse(post).success).toBe(true);
  });
  it("يتجاهل العناصر التالفة", () => {
    expect(normalizePosts([null, "x", mockPosts[0]])).toEqual([mockPosts[0]]);
    expect(normalizePosts({})).toEqual([]);
  });
});

describe("checkBackup", () => {
  it("يقبل نسخة كاملة أو جزئية", () => {
    expect(checkBackup(mockBackup).error).toBeNull();
    expect(checkBackup({ posts: [] }).error).toBeNull();
    expect(checkBackup({ profile: mockProfile }).error).toBeNull();
  });
  it("يرفض ملفاً شخصياً بلا اسم حتى مع وجود منشورات", () => {
    expect(checkBackup({ posts: mockPosts, profile: { bio: "x" } }).error).toBe("no-name");
    expect(checkBackup({ profile: { name: " " } }).error).toBe("no-name");
  });
  it.each([null, {}, [], "x"])("يرفض ملفاً بلا بيانات: %j", (data) => {
    expect(checkBackup(data).error).toBe("no-data");
  });
});

describe("parseMedia", () => {
  it.each([
    ["https://youtu.be/mock123", 'src="https://www.youtube.com/embed/mock123"'],
    ["https://www.youtube.com/watch?v=mock123", 'src="https://www.youtube.com/embed/mock123"'],
    ["https://www.youtube.com/shorts/mock123", 'src="https://www.youtube.com/embed/mock123"'],
    ["https://example.com/clip.mp4", '<video src="https://example.com/clip.mp4"'],
    ["https://example.com/photo.jpg", '<img src="https://example.com/photo.jpg"']
  ])("%s", (url, expected) => {
    expect(parseMedia(url)).toContain(expected);
  });
  it("صورة من الجهاز: JPEG وحدها، دون أي نص يخرج من السمة", () => {
    expect(parseMedia("data:image/jpeg;base64,/9j/4AAQ==")).toContain('<img src="data:image/jpeg;base64,/9j/4AAQ=="');
    for (const url of ["data:image/svg+xml;base64,PHN2Zz4=", "data:text/html,x", 'data:image/jpeg;base64,AA" onerror="x']) {
      expect(parseMedia(url)).toBe("");
    }
  });
  it.each(["", "نص عادي", "javascript:alert(1)"])("يتجاهل الرابط غير الصالح: %j", (url) => {
    expect(parseMedia(url)).toBe("");
  });
});

it("esc يعطّل وسوم HTML", () => {
  expect(esc(`<img onerror="x('&')">`)).toBe("&lt;img onerror=&quot;x(&#39;&amp;&#39;)&quot;&gt;");
});
