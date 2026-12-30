// عرض MixCut بملء الشاشة فوق الصفحة الحالية. المشغّل نفسه في mixcut.html، دون مغادرة الصفحة: التبويب والمسودة يبقيان كما هما.
import page from "../mixcut.html?raw";
import { initMixCut } from "./mixcut/mixcut.js";

// المقتطف من الصفحة نفسها، فلا توجد نسخة ثانية تختلف عنها. العنصر div لأن الصفحة لها main
const MARKUP = `<div class="mixcut">${/<main class="mixcut"[^>]*>([^]*)<\/main>/.exec(page)[1]}</div>`;

/** watch وauthorOf وcomments وsaves كما في initMixCut. onProfile: يُستدعى بعد إغلاق العرض. onClose(changed): أُغلق العرض، وchanged إن نُشر مقطع أو أُخفي. */
export function createMixcutView({ cdnHost, watch, authorOf, comments, saves, onProfile, onClose }) {
  let client = null;
  let dialog = null;
  /** null: لا مشغّل يعمل. */
  let stop = null;
  let startId = null;
  let changed = false;
  let goToProfile = false;

  const isOpen = () => Boolean(dialog?.open);

  function build() {
    dialog = document.createElement("dialog");
    dialog.className = "mixcut-view";
    dialog.setAttribute("aria-label", "مقاطع MixCut");
    document.body.append(dialog);
    dialog.addEventListener("click", (event) => {
      if (!event.target.closest('[data-mixcut="back"]')) return;
      event.preventDefault();
      history.back();
    });
    // Escape يمر بالسجل أيضاً، فلا تبقى خطوة رجوع زائدة. نافذة الإبلاغ داخله لها إلغاؤها
    dialog.addEventListener("cancel", (event) => {
      if (event.target !== dialog) return;
      event.preventDefault();
      history.back();
    });
    addEventListener("popstate", () => { if (isOpen() && !history.state?.mixcutView) close(); });
  }

  function start() {
    if (stop || !client || !isOpen()) return;
    stop = initMixCut({
      client, cdnHost, startId, watch, authorOf, comments, saves, root: dialog.querySelector(".mixcut"),
      onChange: () => { changed = true; },
      onProfile() {
        goToProfile = true;
        history.back();
      }
    });
  }

  /** رفع جارٍ من "نشر مقطع"، أو ملف أو وصف لم يُنشر بعد: يبقى كما هو ويظهر عند الفتح التالي. */
  function hasPublishWork() {
    const part = (name) => dialog.querySelector(`[data-publish="${name}"]`);
    return Boolean(part("close")?.disabled || part("file")?.files.length || part("captionInput")?.value.trim());
  }

  function close() {
    dialog.close();
    if (!hasPublishWork()) {
      stop?.();
      stop = null;
      dialog.innerHTML = "";
    }
    onClose(changed);
    changed = false;
    if (goToProfile) onProfile();
    goToProfile = false;
  }

  return {
    /** id: المقطع الذي يبدأ منه العرض. دونه يبدأ من أول مقطع متاح. */
    open(id = null) {
      if (!dialog) build();
      if (isOpen()) return;
      if (!stop) {
        startId = id;
        dialog.innerHTML = MARKUP;
      }
      dialog.showModal();
      history.pushState({ mixcutView: true }, "");
      start();
    },
    /** الاتصال قد يصل بعد فتح العرض، فيبدأ حينها. */
    setClient(next) {
      client = next;
      start();
    }
  };
}
