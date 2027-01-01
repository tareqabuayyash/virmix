import { readFileSync } from "node:fs";
import { expect, it, vi } from "vitest";
import { BADGES, badgeHtml, createBadges } from "../src/lib/badges.js";
import { plansHtml } from "../src/plans.js";

const read = (path) => readFileSync(path, "utf8");
const [A, B] = ["a", "b"].map(each => each.repeat(8));
const fakeDoc = () => {
  const slots = {};
  return { slots, querySelectorAll: (selector) => { const ref = /"(.+)"/.exec(selector)[1]; return [slots[ref] ??= { innerHTML: "" }]; } };
};
const client = (reply) => ({ rpc: vi.fn(() => ({ abortSignal: async () => reply })) });
const settle = () => new Promise(resolve => setTimeout(resolve, 5));

it("ثلاث شارات SVG محلية لها اسم، ولا شيء لقيمة غير معروفة", () => {
  expect(Object.keys(BADGES)).toEqual(["supporter", "verified", "pro"]);
  for (const tier of Object.keys(BADGES)) {
    expect(badgeHtml(tier)).toContain(`role="img" aria-label="${BADGES[tier].name}"`);
    expect(badgeHtml(tier)).not.toMatch(/https?:|url\(|<image|<use|style=|\son\w+=| id=/);
  }
  expect([null, undefined, "none", "admin", "constructor", "<b>"].map(badgeHtml)).toEqual(Array(6).fill(""));
  expect(read("src/styles.css")).toMatch(/\.badge\{[^}]*width:16px;height:16px/);
});

it("طلب واحد لكل المراجع، والشارة تملأ مكانها حين تصل، ثم تُرسم فوراً", async () => {
  const doc = fakeDoc();
  const badges = createBadges(doc, 0);
  const server = client({ data: [{ ref: A, badge: "pro" }] });
  badges.setClient(server);
  expect(badges.slot(A)).toBe(`<span class="badge-slot" data-badge-ref="${A}"></span>`);
  badges.slot(B);
  badges.slot(A);
  await settle();
  expect(server.rpc.mock.calls).toEqual([["public_badges", { p_refs: [A, B] }]]);
  expect(doc.slots[A].innerHTML).toBe(badgeHtml("pro"));
  expect(badges.slot(A)).toContain('data-badge="pro"');
  expect(badges.slot(null)).toBe("");
  badges.setClient(null);
  expect(badges.slot(A)).not.toContain("data-badge=");
});

it("قبل الهجرة سؤال واحد ثم صمت، والانقطاع يُعاد مع الرسم التالي", async () => {
  const missing = client({ error: { code: "PGRST202" } });
  const badges = createBadges(fakeDoc(), 0);
  badges.setClient(missing);
  badges.slot(A);
  await settle();
  badges.slot(B);
  await settle();
  expect(missing.rpc).toHaveBeenCalledTimes(1);
  const offline = client({ error: { code: "", message: "x" } });
  badges.setClient(offline);
  badges.slot(A);
  await settle();
  badges.slot(A);
  await settle();
  expect(offline.rpc).toHaveBeenCalledTimes(2);
});

it("الشارات للعرض فقط: لا زر شراء ولا سعر ولا متجر، ولا أداة دفع في المشروع", () => {
  const html = plansHtml();
  expect(html.match(/قريباً عبر المتاجر/g)).toHaveLength(3);
  expect(html.match(/<summary[^>]*>التفاصيل<\/summary>/g)).toHaveLength(3);
  // "التفاصيل" تفتح النص داخل البطاقة: لا زر ولا رابط ولا نموذج
  expect(html).not.toMatch(/<button|<a |<form|[$€]|ر\.س|USD|SAR|السعر|شهرياً|الأكثر طلباً|متجر VirMix|شراء|اشترك/);
  // ثلاثة رسوم للزينة بلا ملف يُحمَّل، ومعرّفات تدرّجها لا تتكرر في الصفحة
  expect(html.match(/class="plan-art"[^>]*aria-hidden="true"/g)).toHaveLength(3);
  expect(html).not.toMatch(/<img|xlink|href=/);
  const ids = [...html.matchAll(/ id="([^"]+)"/g)].map(([, id]) => id);
  expect(new Set(ids).size).toBe(ids.length);
  for (const [, id] of html.matchAll(/url\(#(\w+)\)/g)) expect(ids).toContain(id);
  // الشارة الفعلية بجانب الاسم تظهر في التفاصيل
  for (const tier of ["supporter", "verified", "pro"]) expect(html).toContain(badgeHtml(tier));
  const verified = html.slice(html.indexOf('data-plan="verified"'), html.indexOf('data-plan="pro"'));
  expect(verified.slice(0, verified.indexOf("<details>"))).toContain("تُمنح بعد مراجعة الحساب، لا بالدفع وحده");
  const packages = JSON.parse(read("package.json"));
  expect(Object.keys({ ...packages.dependencies, ...packages.devDependencies }).join()).not.toMatch(/stripe|revenuecat|purchases|billing|admob|paypal/i);
  expect(read("src/plans.js")).not.toMatch(/fetch\(|\.rpc\(|https?:/);
});

it("الشارة بجانب الاسم من عائلة بطاقة الإعدادات: أزرق للتوثيق، ولا وصف لون قديم", () => {
  expect(badgeHtml("verified")).toContain("#1a73e8");
  expect(new Set(Object.values(BADGES).map(({ art }) => art)).size).toBe(3);
  expect(plansHtml()).not.toMatch(/نحاسية|فضية|ذهبية/);
  expect(plansHtml().match(/تظهر بجانب اسمك هكذا/g)).toHaveLength(3);
});

it("المكوّن نفسه في الملف والخلاصة والرسائل", () => {
  for (const file of ["app", "clips", "publicProfile", "profileCard", "inbox"]) expect(read(`src/${file}.js`), file).toMatch(/badges\.(slot|mark)\(/);
});
