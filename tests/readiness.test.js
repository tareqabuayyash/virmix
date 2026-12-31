import { existsSync, readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { clearDeviceData, createModeration, isSameName, REASONS } from "../src/lib/moderation.js";
import { mockPosts } from "../src/mocks/fixtures.js";

const read = (file) => readFileSync(file, "utf8");
const memoryStorage = (entries = {}) => {
  const store = new Map(Object.entries(entries));
  return {
    get length() { return store.size; },
    key: i => [...store.keys()][i],
    getItem: k => store.get(k) ?? null,
    setItem: (k, v) => void store.set(k, v),
    removeItem: k => void store.delete(k)
  };
};

describe("PWA", () => {
  const manifest = JSON.parse(read("manifest.json"));

  it("start_url وscope يشيران إلى جذر النطاق", () => {
    for (const key of ["start_url", "scope"]) {
      expect(new URL(manifest[key], "https://virmix.app/manifest.json").href).toBe("https://virmix.app/");
    }
  });

  it("الأيقونات موجودة بمقاسها المعلن، ومنها maskable", () => {
    for (const { src, sizes } of manifest.icons) {
      const png = readFileSync(`public/${src}`);
      expect(`${png.readUInt32BE(16)}x${png.readUInt32BE(20)}`).toBe(sizes);
    }
    const sizesOf = (purpose) => manifest.icons.filter(i => i.purpose === purpose).map(i => i.sizes);
    expect(sizesOf("any")).toEqual(["192x192", "512x512"]);
    expect(sizesOf("maskable")).toEqual(["192x192", "512x512"]);
  });

  it("لون شريط المتصفح مطابق للشريط العلوي في كل الصفحات", () => {
    const brand = /--brand:(#\w+)/.exec(read("src/theme.css"))[1];
    expect(manifest.theme_color).toBe(brand);
    for (const page of ["index.html", "public/privacy.html", "public/terms.html", "public/delete-account.html", "public/offline.html"]) {
      expect(read(page)).toContain(`<meta name="theme-color" content="${brand}" />`);
      expect(read(page)).toContain('rel="icon" href="./icon.svg"');
    }
  });

  it("assetlinks.json بصيغة صالحة", () => {
    const [{ relation, target }] = JSON.parse(read("public/.well-known/assetlinks.json"));
    expect(relation).toEqual(["delegate_permission/common.handle_all_urls"]);
    expect(target.namespace).toBe("android_app");
    expect(target.sha256_cert_fingerprints).not.toHaveLength(0);
    for (const fingerprint of target.sha256_cert_fingerprints) {
      expect(fingerprint).toMatch(/^(REPLACE_WITH_SHA256_\w+|([0-9A-F]{2}:){31}[0-9A-F]{2})$/);
    }
  });

  it("إعدادات أندرويد متسقة مع الموقع", () => {
    const twa = JSON.parse(read("android/twa-manifest.json"));
    const [{ target }] = JSON.parse(read("public/.well-known/assetlinks.json"));
    expect(twa).toMatchObject({ packageId: "app.virmix.twa", host: read("CNAME").trim(), startUrl: "/", display: manifest.display });
    expect(target.package_name).toBe(twa.packageId);
    expect([twa.themeColor, twa.backgroundColor].map(c => c.toLowerCase())).toEqual([manifest.theme_color, manifest.background_color]);
    for (const url of [twa.iconUrl, twa.maskableIconUrl]) {
      expect(new URL(url).host).toBe(twa.host);
      expect(existsSync(`public${new URL(url).pathname}`)).toBe(true);
    }
  });
});

it("الشريط السفلي أربعة تبويبات، والقائمة الجانبية تشملها بالتسمية نفسها، ولا شريط فلاتر", () => {
  const html = read("index.html");
  const nav = (id) => html.slice(html.indexOf(`id="${id}"`), html.indexOf("</nav>", html.indexOf(`id="${id}"`)));
  const items = (id) => [...nav(id).matchAll(/data-tab="([^"]+)"[^>]*>(<svg.*?<\/svg>)([^<]+)</g)].map(([, tab, icon, label]) => ({ tab, icon, label }));
  const labels = (id) => Object.fromEntries(items(id).map(({ tab, label }) => [tab, label]));
  const icon = (id, wanted) => items(id).find(({ tab }) => tab === wanted).icon;

  expect(items("bottomNav").map(({ label }) => label)).toEqual(["الكل", "المجتمع", "MixCut", "التحليلات", "الرسائل"]);
  expect(labels("sideNav")).toEqual({
    ...labels("bottomNav"), الكل: "الرئيسية", نقاش: "النقاشات", محفوظ: "المحفوظات", حسابي: "حسابي", إعدادات: "الإعدادات"
  });
  // أيقونة التبويب واحدة في الشريطين، ولا يتشارك تبويبان أيقونة
  for (const { tab, icon: svg } of items("bottomNav")) expect(svg).toBe(icon("sideNav", tab));
  expect(new Set(items("sideNav").map(({ icon: svg }) => svg)).size).toBe(items("sideNav").length);
  expect(html).toContain('id="inboxView"');
  expect(html).not.toMatch(/id="chips"|class="chip[ "]/);
});

it("كل الروابط الداخلية تشير إلى صفحات موجودة", () => {
  const pages = ["index.html", ...readdirSync("public").filter(f => f.endsWith(".html")).map(f => `public/${f}`)];
  for (const page of pages) {
    for (const [, href] of read(page).matchAll(/<a [^>]*href="\.\/([^"#?]*)/g)) {
      expect(href === "" || existsSync(href) || existsSync(`public/${href}`), `${page} → ${href}`).toBe(true);
    }
  }
});

describe("الإبلاغ والحظر", () => {
  it("الإبلاغ يخفي المنشور ويبقى بعد إعادة الفتح، ويمكن التراجع", () => {
    const storage = memoryStorage();
    createModeration(storage).report("mock-post", "other");
    createModeration(storage).report("mock-post", "other");
    const reopened = createModeration(storage);
    expect(reopened.reportCount()).toBe(1);
    expect(reopened.filter(mockPosts).map(p => p.id)).toEqual(["mock-reel"]);
    reopened.clearReports();
    expect(reopened.filter(mockPosts)).toEqual(mockPosts);
  });

  it("بلاغ عن حساب: مرة لكل حساب، ولا يُحسب منشوراً مخفياً ولا يمحوه إظهار المنشورات", () => {
    const moderation = createModeration(memoryStorage());
    moderation.reportAccount("mock-user", "spam");
    moderation.reportAccount("mock-user", "harassment");
    expect([moderation.reportCount(), moderation.reportedPosts()]).toEqual([1, 0]);
    expect(moderation.filter(mockPosts)).toEqual(mockPosts);
    moderation.clearReports();
    expect(moderation.reportCount()).toBe(1);
  });

  it("الحظر يخفي المنشورات والتعليقات دون تعديل الأصل", () => {
    const moderation = createModeration(memoryStorage());
    const before = structuredClone(mockPosts);
    moderation.block(" مستخدم تجريبي ");
    moderation.block("مستخدم تجريبي");
    expect(moderation.blocked()).toHaveLength(1);
    const visible = moderation.filter(mockPosts);
    expect(visible.map(p => [p.id, p.comments.length])).toEqual([["mock-reel", 0]]);
    expect(mockPosts).toEqual(before);
    moderation.unblock("مستخدم تجريبي");
    expect(moderation.filter(mockPosts)).toEqual(mockPosts);
  });

  it("بيانات تالفة لا تعطّل العرض", () => {
    expect(createModeration(memoryStorage({ virmix_moderation_v1: "{x" })).filter(mockPosts)).toEqual(mockPosts);
    expect(isSameName("Ali ", "ali")).toBe(true);
  });
});

it("حذف بيانات الجهاز لا يمس مواقع أخرى على النطاق", () => {
  const storage = memoryStorage({ virmix_pro_v1: "1", "virmix_inbox_v1:u": "1", "sb-mock-auth-token": "1", other_app: "1" });
  clearDeviceData(storage);
  expect([storage.length, storage.key(0)]).toEqual([1, "other_app"]);
});

it("الصفحات القانونية متسقة: بريد التواصل والعمر ومدة الحذف", () => {
  const [privacy, terms, deletion] = ["privacy", "terms", "delete-account"].map(name => read(`public/${name}.html`));
  const contacts = [privacy, terms, deletion].map(page => /href="mailto:([^"]+)"/.exec(page)?.[1]);
  expect(contacts[0]).toMatch(/^\S+@\S+$/);
  expect(new Set(contacts).size).toBe(1);
  for (const page of [privacy, terms]) expect(page).toContain("13 سنة فأكثر");
  for (const page of [privacy, terms, deletion]) expect(page).toContain("مدة أقصاها 30 يوماً");
});

it("قائمة الحساب تعيد استخدام المعالجات الحالية، دون معرّفات مكررة أو أزرار مكررة في بطاقة الملف", () => {
  const html = read("index.html");
  const between = (start, end) => html.slice(html.indexOf(start), html.indexOf(end, html.indexOf(start)));
  const menu = between('id="accountMenu"', "</div>");
  for (const hook of ["data-later-open", 'data-tab="إعدادات"', "data-sign-out"]) expect(menu).toContain(hook);
  const actions = between('class="identity-actions"', "</div>");
  expect(actions).toContain('id="openEditBtn"');
  expect(actions).not.toMatch(/data-later-open|data-tab|data-sign-out/);
  // مدخل المحفوظات في الملف واحد: تبويب المحتوى، لا زر بجانب التعديل
  expect(html.slice(html.indexOf('id="profilePage"'), html.indexOf('id="settingsPage"')).match(/المحفوظات</g)).toHaveLength(1);
  const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map(([, id]) => id);
  expect(ids.filter((id, i) => ids.indexOf(id) !== i)).toEqual([]);
});

it("قائمة الحساب خارج الشريط العلوي وحاويات القص: تفاصيل حسابي ثم إعداد الحساب ثم الخروج", () => {
  const html = read("index.html");
  expect(html.indexOf('id="accountMenu"')).toBeGreaterThan(html.indexOf("</header>"));
  expect(html.indexOf('id="accountMenu"')).toBeLessThan(html.indexOf("<main"));
  const items = html.slice(html.indexOf('id="accountMenu"'), html.indexOf("</div>", html.indexOf('id="accountMenu"')));
  expect([...items.matchAll(/<button[^>]*>([^<]+)</g)].map(([, label]) => label)).toEqual(["تفاصيل حسابي", "إعداد الحساب", "تسجيل الخروج"]);
  expect(html).not.toContain("تفاصيل إضافية");
  // المحفوظات باقية في القائمة الجانبية
  expect(html.slice(html.indexOf('id="sideNav"'))).toMatch(/data-tab="محفوظ"/);
  const layer = (css, selector) => Number(new RegExp(`${selector.replace(".", "\\.")}\\{[^}]*z-index:(\\d+)`).exec(css)[1]);
  const menu = layer(read("src/home.css"), ".post-menu");
  for (const selector of [".topbar", ".bottom-nav"]) expect(menu).toBeGreaterThan(layer(read("src/styles.css"), selector));
});

it("اسم الناشر رابط لصاحبه فقط، ومقطع الآخرين لا يكشف شيئاً ولا يفتح صفحة خطأ", () => {
  const app = read("src/app.js");
  expect(app).toContain('${isOwn(p) ? authorLink(p.author) : ""}');
  const author = app.slice(app.indexOf("function authorOfClip"), app.indexOf("\n}", app.indexOf("function authorOfClip")));
  const [others, own] = author.split("\n").filter(line => line.includes("return"));
  expect(others).toContain("linked: false");
  expect(own).toContain("linked: true");
  expect(read("src/clips.js")).not.toMatch(/user_id|owner_id/);
});

it("شريحة الحساب تنقل إلى الصفحة الشخصية مباشرة، والقائمة من زر خيارات داخلها", () => {
  const html = read("index.html");
  const tag = (id) => new RegExp(`<button[^>]*id="${id}"[^>]*>`).exec(html)[0];
  expect(tag("profileBtn")).toContain('data-tab="حسابي"');
  expect(tag("profileBtn")).not.toMatch(/aria-haspopup|aria-controls|aria-expanded/);
  expect(tag("accountMenuBtn")).toMatch(/aria-label="خيارات الحساب" aria-haspopup="menu" aria-expanded="false" aria-controls="accountMenu"/);
  expect(html.indexOf('id="accountMenuBtn"')).toBeGreaterThan(html.indexOf('id="profilePage"'));
  expect(html.indexOf('id="accountMenuBtn"')).toBeLessThan(html.indexOf('id="settingsPage"'));
  expect(read("src/accountMenu.js")).toContain('getElementById("accountMenuBtn")');
  // لا معالج يشير إلى عنصر حُذف
  for (const file of ["src/app.js", "src/accountMenu.js", "src/profileLater.js", "src/auth.js"]) expect(read(file)).not.toMatch(/accountProfile|accountSaved/);
});

it("واجهة واحدة: هيدر وقائمة جانبية وشريط سفلي وخلاصة، كل منها مرة، والمنشورات في عمود قراءة على الكمبيوتر", () => {
  const html = read("index.html");
  for (const mark of ["<header", "<main", 'id="sideNav"', 'id="bottomNav"', 'id="feedView"', 'id="feed"']) expect(html.split(mark)).toHaveLength(2);
  expect(html).not.toContain("<iframe");
  expect(read("src/home.css")).toMatch(/@media\(min-width:921px\)\{\s*#feed,#homeComposer,#laterCard\{max-width:640px;margin-inline:auto\}/);
});
