// لوحة "مشاركة في ملفي": واحدة للخلاصة والملف وعرض MixCut. الشكل في repost.css.
import { MAX_REPOST_COMMENT } from "./lib/reposts.js";

const icon = (path) => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${path}"/></svg>`;

let dialog = null;
let current = null;
const $ = (name) => dialog.querySelector(`[data-repost="${name}"]`);

async function copyLink({ url, toast }) {
  try {
    await navigator.clipboard.writeText(url);
    toast("نُسخ الرابط");
  } catch {
    // المتصفح منع النسخ: يبقى الرابط قابلاً للنسخ يدوياً
    prompt("انسخ رابط المقطع:", url);
  }
}

function toggleMenu(open) {
  $("menu").hidden = !open;
  $("more").setAttribute("aria-expanded", String(open));
}

function publish(event) {
  event.preventDefault();
  try {
    current.onPublish($("comment").value);
  } catch {
    $("error").textContent = "لم تُنشر المشاركة: مساحة المتصفح ممتلئة";
    return;
  }
  dialog.close();
  current.onDone?.();
  current.toast("نُشر في ملفك");
}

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
        <div class="repost-source"><strong data-repost="label"></strong><p data-repost="text" dir="auto"></p></div>
      </div>
      <textarea data-repost="comment" rows="2" maxlength="${MAX_REPOST_COMMENT}" dir="auto" placeholder="أضف تعليقاً (اختياري)" aria-label="تعليقك على المشاركة، اختياري"></textarea>
      <p class="repost-error" data-repost="error" role="alert"></p>
      <button class="repost-publish" data-repost="publish" type="submit">نشر في ملفي</button>
      <p class="repost-note">تُحفظ المشاركة على هذا الجهاز كبقية منشوراتك، ولا يراها غيرك بعد.</p>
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
  $("copy").addEventListener("click", () => {
    dialog.close();
    copyLink(current);
  });
  $("close").addEventListener("click", () => dialog.close());
  $("form").addEventListener("submit", publish);
}

/**
 * label: إشارة المصدر. image: رابط صورة أو null. clip: صورة طولية وعلامة تشغيل. url: رابط عام للأصل، ودونه تختفي "خيارات أخرى".
 * onPublish(comment): يرمي إن تعذّر الحفظ، فتبقى اللوحة وما كُتب فيها. onDone: بعد الإغلاق إثر النشر.
 */
export function openRepostSheet({ label, text = "", image = null, clip = false, url = null, toast, onPublish, onDone }) {
  if (!dialog) build();
  current = { url, toast, onPublish, onDone };
  $("form").reset();
  $("error").textContent = "";
  toggleMenu(false);
  $("more").hidden = !url;
  $("label").textContent = label;
  $("text").textContent = text || (clip ? "مقطع بلا وصف" : "");
  const thumb = $("thumb");
  thumb.className = `repost-thumb${clip ? " clip" : ""}`;
  thumb.hidden = !clip && !image;
  thumb.innerHTML = clip ? icon("M8 5.5v13l11-6.5z") : "";
  if (image) {
    const picture = document.createElement("img");
    picture.alt = "";
    picture.onerror = () => picture.remove();
    picture.src = image;
    thumb.prepend(picture);
  }
  dialog.showModal();
  $("publish").focus();
}
