// لوحة "مشاركة في ملفي": واحدة للخلاصة والملف وعرض MixCut. الشكل في repost.css.
import { MAX_REPOST_COMMENT } from "./lib/reposts.js";

const icon = (path) => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${path}"/></svg>`;

/** مدة ظهور "نُشر في ملفك" قبل أن تُغلق اللوحة وحدها. */
const DONE_MS = 1800;

/** للمقاطع: يُحسب في ترتيبها (clips.js). */
const shared = (url) => document.dispatchEvent(new CustomEvent("virmix:shared", { detail: { url } }));

let closeTimer;
let dialog = null;
let current = null;
const $ = (name) => dialog.querySelector(`[data-repost="${name}"]`);

const KINDS = { video: "فيديو", image: "صورة", text: "نص" };

async function copyLink() {
  const job = current;
  try {
    await navigator.clipboard.writeText(job.url);
    shared(job.url);
    if (current === job) dialog.close();
    job.toast("نُسخ الرابط");
  } catch {
    if (!dialog.open || current !== job) return;
    // المتصفح منع النسخ: يظهر الرابط محدداً داخل اللوحة نفسها، لا في نافذة من المتصفح
    $("manual").hidden = false;
    $("link").value = job.url;
    $("link").focus();
    $("link").select();
  }
}

function toggleMenu(open) {
  $("menu").hidden = !open;
  $("more").setAttribute("aria-expanded", String(open));
}

/** idle أو busy أو done أو error. الشكل كله في repost.css من data-state. */
function setState(state) {
  dialog.dataset.state = state;
  $("publish").disabled = state === "busy";
  $("publish").setAttribute("aria-busy", String(state === "busy"));
  $("publishText").textContent = { busy: "جارٍ النشر…", error: "إعادة المحاولة" }[state] ?? "نشر في ملفي";
  $("error").textContent = state === "error" ? "لم تُنشر المشاركة: مساحة المتصفح ممتلئة" : "";
  $("status").textContent = state === "done" ? "نُشر في ملفك" : "";
}

async function publish(event) {
  event.preventDefault();
  if (["busy", "done"].includes(dialog.dataset.state)) return;
  const job = current;
  setState("busy");
  // يرسم المتصفح "جارٍ النشر" قبل الحفظ
  await new Promise(resolve => { setTimeout(resolve, 30); });
  const seen = () => dialog.open && current === job;
  try {
    await job.onPublish($("comment").value);
  } catch {
    if (seen()) setState("error");
    else job.toast("لم تُنشر المشاركة: مساحة المتصفح ممتلئة");
    return;
  }
  shared(job.url);
  // أُغلقت اللوحة أثناء النشر: الرسالة تظهر في الصفحة
  if (!seen()) return job.toast("نُشر في ملفك");
  job.done = true;
  setState("done");
  $("close").focus();
  closeTimer = setTimeout(() => dialog.close(), DONE_MS);
}

const showCount = () => { $("count").textContent = `${$("comment").value.length} / ${MAX_REPOST_COMMENT}`; };

function build() {
  dialog = document.createElement("dialog");
  dialog.className = "repost-sheet";
  dialog.dir = "rtl";
  dialog.setAttribute("aria-labelledby", "repostTitle");
  dialog.innerHTML = `
    <form class="repost-body" data-repost="form">
      <div class="repost-head">
        <h2 id="repostTitle">مشاركة في ملفي</h2>
        <button class="repost-icon" data-repost="more" type="button" aria-label="خيارات أخرى" aria-expanded="false" aria-controls="repostMenu"><span class="repost-dots">${icon("M5 12h.01M12 12h.01M19 12h.01")}</span></button>
        <button class="repost-icon" data-repost="close" type="button" aria-label="إغلاق">${icon("M6 6l12 12M18 6 6 18")}</button>
        <div class="repost-menu" id="repostMenu" data-repost="menu" hidden>
          <button data-repost="copy" type="button">${icon("M10 14a4 4 0 0 0 6 .4l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-6-.4l-3 3a4 4 0 0 0 5.7 5.7l1-1")}نسخ الرابط</button>
        </div>
      </div>
      <div class="repost-preview">
        <div class="repost-thumb" data-repost="thumb"></div>
        <div class="repost-source">
          <span class="repost-kind" data-repost="kind"></span>
          <strong data-repost="label"></strong>
          <p data-repost="text" dir="auto"></p>
          <p class="repost-host" data-repost="host"></p>
        </div>
      </div>
      <div class="repost-field" data-repost="manual" hidden>
        <div class="repost-field-head"><label for="repostLink">انسخ الرابط من هنا</label></div>
        <input id="repostLink" data-repost="link" type="text" dir="ltr" readonly />
      </div>
      <div class="repost-field">
        <div class="repost-field-head"><label for="repostComment">تعليقك <span>(اختياري)</span></label><span data-repost="count" dir="ltr" aria-hidden="true"></span></div>
        <textarea id="repostComment" data-repost="comment" rows="2" maxlength="${MAX_REPOST_COMMENT}" dir="auto" placeholder="ماذا تقول عنه؟"></textarea>
      </div>
      <div class="repost-foot">
        <p class="repost-error" data-repost="error" role="alert"></p>
        <button class="repost-publish" data-repost="publish" type="submit"><span class="repost-spinner" aria-hidden="true"></span><span data-repost="publishText">نشر في ملفي</span></button>
        <p class="repost-note">تظهر لك وحدك افتراضياً.</p>
      </div>
      <div class="repost-done">
        <span class="repost-check">${icon("M5 12.5l4.5 4.5L19 7.5")}</span>
        <p data-repost="status" role="status"></p>
      </div>
    </form>`;
  document.body.append(dialog);

  let pressedOutside = false;
  // تحديد نص ينتهي خارج اللوحة يصل كنقرة عليها، فيُشترط أن تبدأ الضغطة خارجها أيضاً
  dialog.addEventListener("pointerdown", (event) => { pressedOutside = event.target === dialog; });
  dialog.addEventListener("click", (event) => {
    if (event.target === dialog && pressedOutside) return dialog.close();
    if (!event.target.closest('[data-repost="more"]')) toggleMenu(false);
  });
  // Escape يغلق القائمة أولاً إن كانت مفتوحة
  dialog.addEventListener("cancel", (event) => {
    if ($("menu").hidden) return;
    event.preventDefault();
    toggleMenu(false);
    $("more").focus();
  });
  $("more").addEventListener("click", () => {
    toggleMenu($("menu").hidden);
    if (!$("menu").hidden) $("copy").focus();
  });
  $("copy").addEventListener("click", copyLink);
  $("close").addEventListener("click", () => dialog.close());
  $("comment").addEventListener("input", showCount);
  $("form").addEventListener("submit", publish);
  dialog.addEventListener("close", () => {
    clearTimeout(closeTimer);
    if (current.done) current.onDone?.();
  });
}

/**
 * label: إشارة المصدر. kind: video أو image أو text. image: صورة من الجهاز أو من VirMix وحدهما، أو null. host: موقع مرفق خارجي لا يُحمَّل هنا.
 * clip: صورة طولية وعلامة تشغيل. url: رابط عام للأصل، ودونه تختفي "خيارات أخرى".
 * onPublish(comment): يرمي إن تعذّر الحفظ، فتبقى اللوحة وما كُتب فيها. onDone: بعد الإغلاق إثر النشر.
 */
export function openRepostSheet({ label, text = "", clip = false, kind = clip ? "video" : "text", image = null, host = null, url = null, toast, onPublish, onDone }) {
  if (!dialog) build();
  current = { url, toast, onPublish, onDone };
  $("form").reset();
  setState("idle");
  showCount();
  toggleMenu(false);
  $("more").hidden = !url;
  $("manual").hidden = true;
  $("kind").textContent = KINDS[kind];
  $("host").textContent = host ? `مرفق من موقع خارجي لا يُحمَّل هنا: \u2068${host}\u2069` : "";
  $("label").textContent = label;
  $("text").textContent = text || (clip ? "مقطع بلا وصف" : "");
  const thumb = $("thumb");
  // loading: لمعة خفيفة حتى تصل الصورة. وإن تعذّرت تبقى خلفية اللوحة وعلامة التشغيل
  thumb.className = `repost-thumb${clip ? " clip" : ""}${image ? " loading" : ""}`;
  thumb.hidden = !clip && !image;
  thumb.innerHTML = clip ? icon("M8 5.5v13l11-6.5z") : "";
  if (image) {
    const picture = document.createElement("img");
    picture.alt = "";
    picture.onload = () => thumb.classList.remove("loading");
    picture.onerror = () => {
      picture.remove();
      thumb.classList.remove("loading");
    };
    picture.src = image;
    thumb.prepend(picture);
  }
  dialog.showModal();
  $("publish").focus();
}
