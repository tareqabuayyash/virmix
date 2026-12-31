import { readdirSync, readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { createApi } from "../src/mixcut/api.js";
import { createLabStorage, LAB_PREFIX } from "../src/experiments/labStorage.js";
import { createMockClient } from "../src/experiments/mockClient.js";
import { checkSnippet, idsOf, previewDocument } from "../src/experiments/snippet.js";
import { createSoundPref, SOUND_KEY } from "../src/lib/soundPref.js";

const read = (path) => readFileSync(path, "utf8");
const PAGES = ["experiments.html", "experiments-mixcut.html"];
const CODE = readdirSync("src/experiments").filter(file => file.endsWith(".js")).map(file => read(`src/experiments/${file}`)).join("\n");

it("محجوبة عن الفهرسة، ولا يشير إليها الموقع أو خريطته", () => {
  for (const page of PAGES) expect(read(page)).toContain('<meta name="robots" content="noindex, nofollow" />');
  for (const file of ["index.html", "mixcut.html", "public/sitemap.xml", "public/robots.txt"]) expect(read(file)).not.toContain("experiments");
});

it("شارة المختبر وزر الرجوع، ولا معرّفات مكررة أو متعارضة مع الموقع", () => {
  const html = read("experiments.html");
  expect(html).toMatch(/class="lab-back" href="\.\/">[^<]*الرئيسية[^]*class="lab-badge">[^<]*مختبر تجارب/);
  const ids = idsOf(html);
  expect(new Set(ids).size).toBe(ids.length);
  expect(ids.filter(id => idsOf(read("index.html")).includes(id))).toEqual([]);
});

it("معزولة: لا Supabase ولا إعدادات بيئة ولا كتابة في مفاتيح الموقع", () => {
  expect(CODE).not.toMatch(/supabase-js|import\.meta\.env|createProfileStore|fetch\(|localStorage\.(setItem|removeItem|clear)/);
  const store = new Map([[SOUND_KEY, "off"]]);
  const storage = { getItem: key => store.get(key) ?? null, setItem: (key, value) => void store.set(key, value), removeItem: key => void store.delete(key) };
  const lab = createLabStorage(storage);
  createSoundPref(lab).set(true);
  expect(Object.fromEntries(store)).toEqual({ [SOUND_KEY]: "off", [LAB_PREFIX + SOUND_KEY]: "on" });
  lab.removeItem(SOUND_KEY);
  expect(store.get(SOUND_KEY)).toBe("off");
  // "مسح بيانات الجهاز" في الموقع يشملها
  expect(LAB_PREFIX).toMatch(/^virmix_/);
});

it("العميل البديل يكفي واجهة MixCut، والرفع مرفوض فيه", async () => {
  const api = createApi(createMockClient());
  const clips = await api.feed(null, 10);
  expect(clips.length).toBeGreaterThan(3);
  expect(clips.every(({ likes_count: likes, views_count: views, caption }) => likes === 0 && views === 0 && !/\d/.test(caption))).toBe(true);
  expect(await api.setLike(clips[0].id, true)).toEqual({ liked: true, likes_count: 1 });
  await api.report(clips[1].id, "spam");
  expect((await api.feed(null, 10)).some(({ id }) => id === clips[1].id)).toBe(false);
  await expect(api.uploadIntent({})).rejects.toMatchObject({ code: "not_configured" });
});

it("فحص الكرت: معرّفات وأرقام وسكربت وقواعد عامة، والسليم بلا ملاحظات", () => {
  const good = { html: '<div class="card-a"><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"></svg><p>مرحباً</p></div>', css: "/* From Uiverse.io - https://uiverse.io/x */ .card-a p{color:red} .card-a:hover{top:0}" };
  expect(checkSnippet(good, ["feed"])).toEqual([]);
  const issues = checkSnippet({ html: '<div id="feed"><b id="x"></b><i id="x">123 مليون</i><script>1</script></div>', css: "button{color:red} .a,p{top:0} .b{background:url(https://a.b/c)}" }, ["feed"]).join("\n");
  for (const part of ["مكررة داخل الكرت: x", "في الموقع: feed", "123 مليون", "JavaScript", "مواقع أخرى", "button، p"]) expect(issues).toContain(part);
});

it("المعاينة في إطار بلا تنفيذ أو شبكة", () => {
  expect(read("experiments.html")).toMatch(/data-lab="preview"[^>]*sandbox=""/);
  const doc = previewDocument({ html: "<p>x</p>", css: "</style><script>1</script>" });
  expect(doc).toContain("default-src 'none'");
  expect(doc).not.toContain("</style><script>");
});

it("النسختان طبقة منفصلة: أصنافهما ببادئة خاصة، ولا أثر لهما في نسخة الموقع", () => {
  const css = read("src/experiments/variants.css").replace(/\/\*[^]*?\*\//g, "");
  const classes = new Set([...css.matchAll(/\.([a-z][\w-]*)/g)].map(([, name]) => name));
  for (const name of classes) expect(name).toMatch(/^(lab|vx|mixcut)-/);
  // كل قاعدة على صنف من الموقع مقيّدة بنسخة، فاختيار "الموقع الآن" يعرضه كما هو
  for (const [, selector] of css.matchAll(/(?:^|\})\s*([^{}@]+)\{/g)) {
    if (/\.mixcut-/.test(selector)) expect(selector).toMatch(/data-variant="(calm|bold)"|\.vx-retrying/);
  }
  expect(css).toMatch(/prefers-reduced-motion:reduce/);
  expect(read("src/experiments/variants.js")).toMatch(/if \(name === "now"\) return;/);
});

it("إطار الهاتف يشغّل وحدات الموقع نفسها، وكود الموقع لا يعرف المختبر", () => {
  const frame = read("src/experiments/mixcutFrame.js");
  for (const module of ["../clips.js", "../composer.js", "../mixcutView.js", "../lib/soundPref.js"]) expect(frame).toContain(`from "${module}"`);
  for (const file of ["src/app.js", "src/clips.js", "src/composer.js", "src/mixcutView.js", "src/feedPreview.js", "src/mixcut/mixcut.js"]) expect(read(file)).not.toContain("experiments");
});
