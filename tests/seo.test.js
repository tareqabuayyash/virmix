import { existsSync, readFileSync, statSync } from "node:fs";
import { expect, it } from "vitest";

const read = (path) => readFileSync(path, "utf8");
const SITE = `https://${read("CNAME").trim()}/`;
const HOME = read("index.html");
const PUBLIC = { "": "index.html", "mixcut.html": "mixcut.html", "privacy.html": "public/privacy.html", "terms.html": "public/terms.html", "delete-account.html": "public/delete-account.html" };
const meta = (html, name) => new RegExp(`<meta (?:name|property)="${name}" content="([^"]*)"`).exec(html)?.[1];
const canonical = (html) => /<link rel="canonical" href="([^"]+)"/.exec(html)?.[1];
/** أبعاد الصورة من ترويسة PNG أو من مقطع SOF في JPEG. */
function size(path) {
  const data = readFileSync(path);
  if (data[0] === 0x89) return [data.readUInt32BE(16), data.readUInt32BE(20)];
  let at = 2;
  while (data[at + 1] < 0xc0 || data[at + 1] > 0xc2) at += 2 + data.readUInt16BE(at + 2);
  return [data.readUInt16BE(at + 7), data.readUInt16BE(at + 5)];
}

/** النص خارج data-nosnippet: ما يستطيع Google أن يأخذه مقتطفاً. الوسم يعمل على div وsection وspan فقط. */
function snippetText(html) {
  const VOID = new Set(["input", "img", "br", "link", "meta", "path", "rect", "circle", "hr"]);
  const body = html.slice(html.indexOf("<body"), html.indexOf("</body>")).replace(/<!--[^]*?-->/g, "").replace(/<(script|style|template|noscript)\b[^]*?<\/\1>/g, "");
  const stack = [];
  let text = "";
  for (const [, close, tag, attributes, , words] of body.matchAll(/<(\/?)([a-z0-9]+)((?:"[^"]*"|[^>"])*?)(\/?)>|([^<]+)/g)) {
    if (words !== undefined) { if (!stack.some(({ off }) => off)) text += words; continue; }
    if (close) { expect(stack.pop()?.tag).toBe(tag); continue; }
    const off = /\sdata-nosnippet/.test(attributes);
    if (off) expect(["div", "section", "span"]).toContain(tag);
    if (!VOID.has(tag) && !/\/$/.test(attributes)) stack.push({ tag, off });
  }
  return text.replace(/\s+/g, " ").trim();
}

it("الرئيسية: العنوان والوصف والرابط المعتمد، ومفتوحة للفهرسة", () => {
  expect(HOME).toContain("<title>VirMix | منصة التواصل الاجتماعي العربية</title>");
  expect(meta(HOME, "description")).toBe("اكتشف VirMix، منصة التواصل الاجتماعي العربية التي تجمع مقاطع الفيديو القصيرة والمنشورات والنقاشات والتواصل مع الأصدقاء في مساحة واحدة.");
  expect(canonical(HOME)).toBe(SITE);
  expect(HOME).toContain('<html lang="ar" dir="rtl">');
  expect(meta(HOME, "robots")).toMatch(/^index/);
  expect(HOME.match(/<h1\b/g)).toHaveLength(1);
});

it("كل صفحة عامة: عنوان ووصف مختلفان ورابط معتمد، وصفحة عدم الاتصال خارج الفهرسة", () => {
  const pages = Object.entries(PUBLIC).map(([path, file]) => ({ path, html: read(file) }));
  for (const { path, html } of pages) {
    expect(canonical(html)).toBe(SITE + path);
    expect(html).not.toMatch(/noindex/);
    expect(html).toContain('lang="ar" dir="rtl"');
  }
  for (const pick of [html => /<title>([^<]+)/.exec(html)[1], html => meta(html, "description")]) {
    expect(new Set(pages.map(({ html }) => pick(html)).filter(Boolean)).size).toBe(pages.length);
  }
  expect(meta(read("public/offline.html"), "robots")).toBe("noindex");
});

it("رسائل الواجهة لا تصلح مقتطفاً: لا اتصال ولا دخول ولا حساب ولا نوافذ", () => {
  const text = snippetText(HOME);
  expect(text).toContain("منصة التواصل الاجتماعي العربية");
  expect(text).not.toMatch(/اتصال|دخول|هذا الجهاز|كلمة السر|بم تفكر|تعذّر|الإطلاق|بلاغ|إنشاء حساب/);
  // الرسائل نفسها باقية في الصفحة ويتحكم بها app.js
  expect(HOME).toMatch(/id="netBanner" role="status" data-nosnippet hidden>لا يوجد اتصال/);
});

it("خريطة الموقع وrobots.txt: الصفحات العامة وحدها، والملفات اللازمة للعرض غير محجوبة", () => {
  const listed = [...read("public/sitemap.xml").matchAll(/<loc>([^<]+)<\/loc>/g)].map(([, url]) => url);
  expect(listed).toEqual(Object.keys(PUBLIC).map(path => SITE + path));
  const robots = read("public/robots.txt");
  expect(robots).toContain(`Sitemap: ${SITE}sitemap.xml`);
  expect(robots).not.toMatch(/^Disallow: *\S/m);
});

it("الصور: ملفات موجودة بالأبعاد المعلنة، وبأيقونة من مضاعفات 48 كما يطلب Google", () => {
  for (const file of ["index.html", "mixcut.html"]) {
    const html = read(file);
    expect(meta(html, "og:url")).toBe(canonical(html));
    expect(meta(html, "og:title")).toBe(/<title>([^<]+)/.exec(html)[1]);
    expect(meta(html, "og:description")).toBe(meta(html, "description"));
    const image = meta(html, "og:image");
    expect(image.startsWith(SITE)).toBe(true);
    expect(size(image.replace(SITE, "public/"))).toEqual([Number(meta(html, "og:image:width")), Number(meta(html, "og:image:height"))]);
    expect(html).toContain('href="./favicon.ico"');
  }
  expect(size("public/favicon-96.png")).toEqual([96, 96]);
  expect([...readFileSync("public/favicon.ico").subarray(0, 6)]).toEqual([0, 0, 1, 0, 3, 0]);
  expect(statSync("public/og-image.jpg").size).toBeLessThan(300 * 1024);
});

it("البيانات المنظمة: المنظمة والموقع بالاسم والرابط والشعار فقط", () => {
  const data = JSON.parse(/<script type="application\/ld\+json">([^]*?)<\/script>/.exec(HOME)[1]);
  const [organization, website] = data["@graph"];
  expect(data["@graph"].map(item => item["@type"])).toEqual(["Organization", "WebSite"]);
  for (const item of [organization, website]) expect(item).toMatchObject({ name: "VirMix", url: SITE });
  expect(existsSync(organization.logo.url.replace(SITE, "public/"))).toBe(true);
  expect(website.publisher["@id"]).toBe(organization["@id"]);
  expect(JSON.stringify(data)).not.toMatch(/rating|review|sameAs|telephone|address/i);
});
