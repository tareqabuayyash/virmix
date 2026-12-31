import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { EMPTY_TEXT, PROFILE_TABS, profileItems } from "../src/lib/profileContent.js";

const read = (path) => readFileSync(path, "utf8");
const html = read("index.html");
const inOrder = (text, marks) => {
  const at = marks.map(mark => text.indexOf(mark));
  expect(at).not.toContain(-1);
  expect(at).toEqual([...at].sort((a, b) => a - b));
};

describe("محتوى تبويبات الملف", () => {
  const post = (id, type, extra = {}) => ({ id, type, likes: 0, comments: [], ...extra });
  const old = post("p-1000", "نقاش");
  const recent = post("p-3000", "منشور");
  const seed = post("seed-1", "نقاش");
  const reel = post("p-500", "ريلز");
  const other = post("p-9000", "منشور", { saved: true });
  const clip = { id: "c1", created_at: new Date(2000).toISOString() };
  const kept = { id: "c2", created_at: new Date(1).toISOString() };
  const source = { posts: [seed, old, recent, reel], clips: [clip], savedPosts: [other], savedClips: [kept] };
  const ids = (tab) => profileItems(tab, source).map(item => (item.post ?? item.clip).id);

  it("الكل: المنشورات والمقاطع معاً، الأحدث أولاً، ومنشور بلا وقت في الآخر", () => {
    expect(ids("الكل")).toEqual(["p-3000", "c1", "p-1000", "p-500", "seed-1"]);
  });
  it("كل تبويب يعرض نوعه وحده، والمحفوظات تشمل منشورات غيرك", () => {
    expect(ids("ريلز")).toEqual(["c1", "p-500"]);
    expect(ids("نقاش")).toEqual(["p-1000", "seed-1"]);
    expect(ids("محفوظ")).toEqual(["p-9000", "c2"]);
  });
  it("لكل تبويب رسالة فراغ", () => {
    expect(Object.keys(EMPTY_TEXT)).toEqual(PROFILE_TABS);
  });
});

describe("بطاقة الملف", () => {
  const card = html.slice(html.indexOf('class="card identity"'), html.indexOf("</article>", html.indexOf('class="card identity"')));

  it("الترتيب: غلاف، صورة، اسم، نبذة، أزرار، أعداد، تبويبات", () => {
    inOrder(card, ['id="idCover"', 'id="idAvatar"', 'id="idName"', 'id="idBio"', 'class="identity-actions"', 'id="idStats"', 'id="profileTabs"']);
  });
  it("التبويبات الخمسة بترتيبها، والرسائل تنقل إلى صفحتها", () => {
    const tabs = card.slice(card.indexOf('id="profileTabs"'));
    expect([...tabs.matchAll(/<\/svg>([^<]+)<\/button>/g)].map(([, label]) => label)).toEqual(["الكل", "MixCut", "النقاشات", "المحفوظات", "الرسائل"]);
    expect([...tabs.matchAll(/data-profile-tab="([^"]+)"/g)].map(([, tab]) => tab)).toEqual(PROFILE_TABS);
    expect(tabs).toContain('data-tab="رسائل"');
    expect(tabs.match(/aria-pressed="true"/g)).toHaveLength(1);
    // المؤشر للتبويب النشط وحده
    expect(read("src/profileCard.css").match(/\.profile-tabs[^{]*::(?:before|after)\{/g)).toEqual(['.profile-tabs button[aria-pressed="true"]::after{']);
  });
  it("ملفك لا يعرض المتابعة أو الصداقة أو الرسالة", () => {
    expect(card).not.toMatch(/متابعة<|إضافة صداقة|إرسال رسالة/);
  });
  it("بطاقة شخص آخر: الأزرار الثلاثة قبل الأعداد", () => {
    const source = read("src/profileCard.js");
    for (const label of ["متابعة", "إضافة صداقة", "إرسال رسالة"]) expect(source).toContain(`"${label}"`);
    inOrder(source.slice(source.indexOf("root.innerHTML")), ['class="cover"', 'class="avatar"', 'id="personName"', "person-bio", 'class="person-actions"', 'class="identity-stats"']);
  });
});

it("القائمة الجانبية: عنصر نشط واحد بلون الهوية، وaria-current يتبعه", () => {
  const css = read("src/home.css");
  expect(css).toMatch(/\.side-left \.nav-btn\.active[^{]*\{background:var\(--brand\);color:#fff\}/);
  expect(read("src/app.js")).toContain('setAttribute("aria-current", "page")');
  const nav = html.slice(html.indexOf('id="sideNav"'), html.indexOf("</nav>", html.indexOf('id="sideNav"')));
  expect(nav.match(/class="nav-icon"/g)).toHaveLength(nav.match(/<button/g).length);
});

it("إعداد الحساب وتسجيل الخروج في قائمة ملفك وحدها، بالمعالجات الموجودة", () => {
  const menu = html.slice(html.indexOf('id="accountMenu"'), html.indexOf("</div>", html.indexOf('id="accountMenu"')));
  expect(menu).toMatch(/data-tab="إعدادات" type="button" role="menuitem" tabindex="-1">إعداد الحساب</);
  // مخفي حتى يُعرف أن هناك جلسة: auth.js يظهره
  expect(menu).toMatch(/data-sign-out type="button" role="menuitem" tabindex="-1" hidden>تسجيل الخروج</);
  expect(html.match(/>إعداد الحساب</g)).toHaveLength(1);
  // بطاقة شخص آخر لا تعرض أياً منهما ولا زر القائمة
  expect(read("src/profileCard.js")).not.toMatch(/إعداد الحساب|تسجيل الخروج|data-sign-out|accountMenu/);
});
