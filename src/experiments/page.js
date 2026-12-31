// مختبر التجارب. لا يستورد عميل Supabase أو أي وحدة تكتب في بيانات الموقع.
import site from "../../index.html?raw";
import { createSoundPref, playWithSound, SOUND_KEY } from "../lib/soundPref.js";
import { createLabStorage } from "./labStorage.js";
import { checkSnippet, idsOf, previewDocument } from "./snippet.js";

const $ = (name) => document.querySelector(`[data-lab="${name}"]`);
const lab = createLabStorage(localStorage);

// ---------- الصوت ----------

const NAMES = { on: "صوت", off: "مكتوم" };
const RESULTS = {
  sound: "يعمل بالصوت", muted: "يعمل مكتوماً", blocked: "المتصفح منع الصوت، فعمل مكتوماً والتفضيل باقٍ", failed: "لم يعمل", interrupted: "توقف قبل أن يبدأ"
};
const showPref = () => {
  $("pref").textContent = NAMES[lab.getItem(SOUND_KEY)] ?? "غير محفوظ";
  $("site").textContent = NAMES[localStorage.getItem(SOUND_KEY)] ?? "غير محفوظ";
};
/** فيديو بلا ملف: يكفي لاختبار القرار نفسه، ومعه محاكاة المنع. */
const fakeVideo = () => ({
  muted: false,
  play() {
    return $("block").checked && !this.muted ? Promise.reject(new DOMException("lab", "NotAllowedError")) : Promise.resolve();
  }
});
const SOUND = {
  async play() { $("result").textContent = RESULTS[await playWithSound(fakeVideo(), createSoundPref(lab).on)]; },
  toggle() { const pref = createSoundPref(lab); pref.set(!pref.on); },
  open() { createSoundPref(lab).requestByOpening(); return SOUND.play(); },
  forget() { lab.removeItem(SOUND_KEY); }
};
document.querySelectorAll("[data-sound]").forEach(button => button.addEventListener("click", async () => {
  await SOUND[button.dataset.sound]();
  showPref();
}));
// إطار الهاتف يكتب التفضيل نفسه
addEventListener("storage", showPref);
showPref();

// ---------- إطار الهاتف ----------

const ABOUT = {
  now: "كما في الموقع: الفيديو يملأ الشاشة وتُقص جوانبه على الهواتف الطويلة.",
  calm: "الفيديو كامل دون قص، والوصف في المساحة تحته. اللمسة التي تعيد الصوت لا توقف الفيديو، والعطل العابر يُعاد تلقائياً مرة واحدة.",
  bold: "الفيديو كامل فوق خلفية مموّهة من صورته، ولمستان للإعجاب، وصوت يدخل بالتدريج، وأزرار تهدأ بعد 3 ثوانٍ."
};
const setup = { variant: "now", policy: "off", fail: "once" };
/** replace: تغيير الخيارات لا يضيف خطوات إلى سجل الرجوع. */
const loadPhone = () => $("phone").contentWindow.location.replace(`./experiments-mixcut.html?${new URLSearchParams(setup)}`);
const press = (group, chosen) => group.forEach(each => each.setAttribute("aria-pressed", String(each === chosen)));

document.querySelectorAll("[data-set]").forEach(button => button.addEventListener("click", () => {
  setup[button.dataset.set] = button.value;
  press(document.querySelectorAll(`[data-set="${button.dataset.set}"]`), button);
  $("about").textContent = ABOUT[setup.variant];
  loadPhone();
}));
const widths = document.querySelectorAll("[data-width]");
widths.forEach(button => button.addEventListener("click", () => {
  $("phone").width = button.dataset.width;
  $("phone").height = button.dataset.height;
  press(widths, button);
}));
$("reload").addEventListener("click", loadPhone);
$("about").textContent = ABOUT.now;

// ---------- البطاقات ----------

$("flip").addEventListener("click", () => {
  const flipped = $("flip").getAttribute("aria-pressed") !== "true";
  $("flip").setAttribute("aria-pressed", String(flipped));
  $("flip").querySelectorAll(".fx-face").forEach((face, i) => face.setAttribute("aria-hidden", String(flipped !== Boolean(i))));
});

const SAMPLE = {
  html: '<article class="demo-card">\n  <h3>عنوان الكرت</h3>\n  <p>استبدل هذا بكود من Uiverse</p>\n</article>',
  css: ".demo-card {\n  padding: 24px;\n  border-radius: 18px;\n  background: #831843;\n  color: #fff;\n}"
};
const siteIds = idsOf(site);
function showSnippet() {
  const snippet = { html: $("html").value, css: $("css").value };
  const issues = checkSnippet(snippet, siteIds);
  $("issues").replaceChildren(...(issues.length ? issues : ["لا مشكلات معروفة"]).map(text => Object.assign(document.createElement("li"), { textContent: text })));
  $("issues").dataset.ok = String(!issues.length);
  $("preview").srcdoc = previewDocument(snippet);
}
for (const name of ["html", "css"]) {
  $(name).value = SAMPLE[name];
  $(name).addEventListener("input", showSnippet);
}
showSnippet();
