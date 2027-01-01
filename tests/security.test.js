import { readdirSync, readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { contentPolicy } from "../src/lib/csp.js";
import { parseMedia } from "../src/lib/media.js";

const read = (path) => readFileSync(path, "utf8");
const sources = readdirSync("src", { recursive: true }).filter(name => /\.(js|ts)$/.test(name)).map(name => `src/${name}`);
const PAGES = ["index.html", "mixcut.html", ...["privacy", "terms", "delete-account", "offline"].map(name => `public/${name}.html`)];

it("سياسة المحتوى: لا سكربت مضمّن، والاتصال بـ Supabase وCloudflare Stream وحدهما", () => {
  const policy = contentPolicy({ url: "https://x.supabase.co/" }, { cdnHost: "customer-a1.cloudflarestream.com" });
  const rule = (name) => policy.split("; ").find(each => each.startsWith(`${name} `));
  expect(rule("script-src")).toBe("script-src 'self'");
  expect(rule("connect-src")).toBe("connect-src 'self' https://x.supabase.co https://customer-a1.cloudflarestream.com https://*.cloudflarestream.com https://*.videodelivery.net");
  expect([rule("object-src"), rule("base-uri")]).toEqual(["object-src 'none'", "base-uri 'none'"]);
  // الصورة والفيديو من الجهاز وhls.js
  for (const name of ["img-src", "media-src", "worker-src"]) expect(rule(name)).toContain("blob:");
  expect(contentPolicy(null, null)).toContain("connect-src 'self';");
  expect(read("vite.config.js")).toContain("Content-Security-Policy");
});

it("لا معالج أحداث أو سكربت داخل النص، فلا تحتاج السياسة استثناء", () => {
  for (const file of [...PAGES, ...sources]) expect(read(file), file).not.toMatch(/\son(error|click|load|input|submit|focus)=["'](?!x\()/);
  for (const file of PAGES) {
    expect(read(file), file).not.toMatch(/<script(?![^>]*(src=|application\/ld\+json))/);
  }
  const REFERRER = '<meta name="referrer" content="strict-origin-when-cross-origin" />';
  expect(read("vite.config.js")).toContain(REFERRER);
  for (const file of PAGES.slice(2)) {
    expect(read(file), file).toContain("default-src 'none'");
    expect(read(file), file).toContain(REFERRER);
  }
});

it("الروابط الخارجية: noopener دائماً، وروابط المستخدمين nofollow ugc", () => {
  for (const file of [...PAGES, ...sources]) {
    for (const [tag] of read(file).matchAll(/<a [^>]*target="_blank"[^>]*>/g)) expect(tag, file).toContain("noopener");
  }
  expect(read("src/communityFeed.js")).toContain('rel="noopener noreferrer nofollow ugc"');
});

it("رابط مرفق خبيث لا يصبح سكربتاً أو إطاراً", () => {
  for (const url of ["javascript:alert(1)", "data:text/html,<script>1</script>", "vbscript:x", "blob:https://x/y", "file:///etc/passwd"]) expect(parseMedia(url)).toBe("");
  expect(parseMedia('https://x.test/a.png?"><script>alert(1)</script>')).not.toMatch(/<script|"><s/);
  expect(parseMedia('https://youtu.be/a"onload="x')).not.toMatch(/"onload/);
});

it("صفحات صاحبها خارج الفهرسة، والملف العام والرئيسية يبقيان", () => {
  const app = read("src/app.js");
  const tabs = /const PRIVATE_TABS = \[(.*)\]/.exec(app)[1];
  for (const tab of ["رسائل", "حسابي", "إعدادات", "محفوظ"]) expect(tabs).toContain(tab);
  expect(tabs).not.toMatch(/PUBLIC_TAB|الكل|COMMUNITY_TAB/);
});

it("رسائل الخطأ من قوائم ثابتة: نص الخادم لا يُعرض، ولا منطق خاص بالمراجعين", () => {
  for (const file of sources) {
    const code = read(file);
    expect(code, file).not.toMatch(/toast\([^;\n]*\berror\.(message|details|hint)/);
    expect(code, file).not.toMatch(/textContent = [^;\n]*\berror\.(message|details|hint)/);
    expect(code, file).not.toMatch(/review_?mode|isReviewer|googlebot|sb_secret_[a-z0-9]{8}/i);
  }
});
