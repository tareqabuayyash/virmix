import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { profileBadge, shortName } from "../src/lib/profile.js";
import { pickShowcase, showcaseHtml, showcaseStateHtml, SHOWCASE_FIRST, SHOWCASE_MAX } from "../src/profileShowcase.js";

const read = (path) => readFileSync(path, "utf8");
const clip = (n, extra = {}) => ({ id: `c${n}`, caption: `مقطع ${n}`, views_count: n, likes_count: 0, created_at: new Date(n * 1000).toISOString(), ...extra });
const many = (count) => Array.from({ length: count }, (_, i) => clip(i + 1));
const options = { expanded: false, poster: ({ id }) => `https://cdn.test/${id}.jpg`, viewsText: (n) => `${n} مشاهدة` };

it("الاسم القصير: كلمة كاملة، والاسم المركّب لا يُقسم", () => {
  for (const [name, short] of [
    ["سارة التجريبية", "سارة"], ["عبد الرحمن محمد", "عبد الرحمن"], ["أبو عبد الله الهاشمي", "أبو عبد الله"], ["  Tareq  Abu ", "Tareq"], ["طارق", "طارق"], ["عبد", "عبد"]
  ]) expect(shortName(name)).toBe(short);
  expect(shortName(profileBadge(null).label)).toBe("حسابي");
});

it("الاسم الكامل يبقى لقارئ الشاشة، وعلى الهاتف يظهر القصير وحده", () => {
  expect(read("src/app.js")).toContain("`الصفحة الشخصية: ${badge.name}`");
  const css = read("src/styles.css");
  expect(css).toContain("#chipShort{display:none}\n.profile-chip bdi");
  expect(css).toMatch(/max-width:480px\)\{[^@]*#chipLabel\{display:none\}\s*#chipShort\{display:block/);
});

it("المختار: 12 على الأكثر، الأكثر مشاهدة ثم إعجاباً ثم الأحدث، ولا قسم لأقل من 3", () => {
  expect(pickShowcase(many(2))).toEqual([]);
  const picked = pickShowcase(many(20));
  expect(picked).toHaveLength(SHOWCASE_MAX);
  expect(picked[0].id).toBe("c20");
  const ties = [clip(1, { views_count: 5 }), clip(2, { views_count: 5 }), clip(3, { views_count: 5, likes_count: 1 }), clip(4, { views_count: undefined })];
  expect(pickShowcase(ties).map(({ id }) => id)).toEqual(["c3", "c2", "c1", "c4"]);
});

it("ستة ثم الباقي بزر، صور فقط دون بث، والوصف مهرَّب", () => {
  const html = showcaseHtml(pickShowcase(many(20)), options);
  expect(html.match(/<li hidden>/g)).toHaveLength(SHOWCASE_MAX - SHOWCASE_FIRST);
  expect(html).toContain("عرض 6 مقاطع أخرى");
  expect(showcaseHtml(many(7), options)).toContain("عرض مقطع آخر");
  expect(showcaseHtml(many(8), options)).toContain("عرض مقطعين آخرين");
  expect(html).not.toMatch(/<video|m3u8|data-act="share"/);
  expect(html.match(/loading="lazy"/g)).toHaveLength(SHOWCASE_MAX);
  expect(showcaseHtml(pickShowcase(many(20)), { ...options, expanded: true })).not.toContain("<li hidden>");
  expect(showcaseHtml(many(4), options)).not.toContain("data-showcase-act");
  expect(showcaseHtml([clip(1, { caption: '"><img src=x>' })], options)).not.toContain("<img src=x>");
});

it("مقاطع صاحب الملف وحدها، بعد البطاقة، وشبكة لا تمرّر أفقياً", () => {
  expect(read("src/app.js")).toContain('showcase.render(clips.mine(), profileTab === "الكل" ? clips.mineStatus : null)');
  const html = read("index.html");
  expect(html.indexOf('id="profileTabs"')).toBeLessThan(html.indexOf('id="showcase"'));
  expect(html.indexOf('id="showcase"')).toBeLessThan(html.indexOf('id="profileClips"'));
  expect(read("src/profileCard.css")).toMatch(/\.showcase-grid\{display:grid;grid-template-columns:repeat\(6,minmax\(0,1fr\)\)/);
});

it("التحميل والفشل والفراغ: لكل حالة شكلها، وزر الإعادة عند الفشل وحده", () => {
  const states = [["loading"], ["error"], ["ready", 0], ["ready", 1], ["ready", 2]].map(args => showcaseStateHtml(...args));
  expect(new Set(states).size).toBe(5);
  expect(states[0]).toContain('role="status">جارٍ تحميل مقاطعك');
  expect(states.map(html => html.includes('data-showcase-act="retry"'))).toEqual([false, true, false, false, false]);
  expect(states[4]).toContain("لديك مقطعان. انشر 3 مقاطع");
});

it("القسم لصاحب الملف وحده: لا يظهر في بطاقة شخص آخر أو المجتمع", () => {
  for (const name of ["src/profileCard.js", "src/communityFeed.js"]) expect(read(name)).not.toMatch(/showcase/i);
  expect(read("src/clips.js")).toContain("get mineStatus() { return userId && cdnHost ? mineStatus : null; }");
  expect(read("src/profileShowcase.js")).toContain("قسم لك وحدك");
});

it("التنقل لا يقف تحت الشريط العلوي الثابت", () => {
  expect(read("src/home.css")).toMatch(/html\{scroll-padding:76px 0 16px\}/);
});
