// عرض MixCut بملء الشاشة فوق الصفحة الحالية. المشغّل نفسه في mixcut.html، دون مغادرة الصفحة: التبويب والمسودة يبقيان كما هما.
import page from "../mixcut.html?raw";
import { initMixCut } from "./mixcut/mixcut.js";

// محتوى المقتطف من الصفحة نفسها، فلا توجد نسخة ثانية تختلف عنه
const MARKUP = /<main class="mixcut"[^>]*>([^]*)<\/main>/.exec(page)[1];

/** ضغطة الرجوع الثانية تصل بعد إغلاق العرض، فتصيب ما كان تحته كحقل البحث. */
const SHIELD_MS = 400;

/** watch وauthorOf وonAuthor وcomments وsaves وlikes وsound وrepost كما في initMixCut. onProfile: يُستدعى بعد إغلاق العرض. onClose(changed): أُغلق العرض، وchanged إن نُشر مقطع أو أُخفي. */
export function createMixcutView({ cdnHost, watch, authorOf, onAuthor, comments, saves, likes, sound, repost, onProfile, onClose }) {
  let client = null;
  let userId = null;
  let dialog = null;
  /** المشغّل المعروض: { root, startId, stop }. stop = null: ينتظر الاتصال. */
  let current = null;
  /** مشغّل أُغلق وفيه مقطع لم يُنشر. يعود عند فتح التبويب، ويُحذف مع تغيّر الحساب. */
  let draft = null;
  /** يميّز هذا الفتح في سجل المتصفح عن خطوة بقيت من فتح سابق أو من قبل تحديث الصفحة. */
  let entry = null;
  let leaving = false;
  let byTap = false;
  let changed = false;
  let goToProfile = false;

  const isOpen = () => Boolean(dialog?.open);

  /** الإغلاق يتم مع popstate لا فوراً: ضغطة ثانية قبله ترجع خطوة أخرى، فتُخرج من الموقع. */
  function leave({ tap = false } = {}) {
    if (leaving) return;
    leaving = true;
    byTap = tap;
    history.back();
  }

  function build() {
    dialog = document.createElement("dialog");
    dialog.className = "mixcut-view";
    dialog.setAttribute("aria-label", "مقاطع MixCut");
    document.body.append(dialog);
    dialog.addEventListener("click", (event) => {
      if (!event.target.closest('[data-mixcut="back"]')) return;
      event.preventDefault();
      leave({ tap: true });
    });
    // Escape يمر بالسجل أيضاً، فلا تبقى خطوة رجوع زائدة. نافذة الإبلاغ داخله لها إلغاؤها
    dialog.addEventListener("cancel", (event) => {
      if (event.target !== dialog) return;
      event.preventDefault();
      leave();
    });
    addEventListener("popstate", () => { if (isOpen() && history.state?.mixcutView !== entry) close(); });
  }

  function show(player) {
    current = player;
    dialog.replaceChildren(player.root);
  }

  function create(startId) {
    // div لا main: الصفحة لها main
    const root = document.createElement("div");
    root.className = "mixcut";
    root.innerHTML = MARKUP;
    return { root, startId, stop: null };
  }

  function start() {
    if (!current || current.stop || !client || !isOpen()) return;
    current.stop = initMixCut({
      client, cdnHost, startId: current.startId, watch, authorOf, onAuthor, comments, saves, likes, sound, repost, root: current.root,
      onChange: () => { changed = true; },
      onProfile() {
        goToProfile = true;
        leave({ tap: true });
      }
    });
  }

  /** رفع جارٍ من "نشر مقطع"، أو ملف أو وصف لم يُنشر بعد. */
  function hasPublishWork({ root }) {
    const part = (name) => root.querySelector(`[data-publish="${name}"]`);
    return Boolean(part("close")?.disabled || part("file")?.files.length || part("captionInput")?.value.trim());
  }

  /** عنصر فوق الصفحة لا مستمع نقرات: حقل البحث يأخذ التركيز قبل حدث click. */
  function shield() {
    const cover = document.createElement("div");
    cover.className = "mixcut-shield";
    document.body.append(cover);
    setTimeout(() => cover.remove(), SHIELD_MS);
  }

  /** مسودة النشر تُحفظ لفتح لاحق، وغيرها يتوقف. */
  function retire() {
    if (hasPublishWork(current)) {
      // مسودة أحدث تحل محل السابقة
      draft?.stop?.();
      draft = current;
    } else current.stop?.();
    current = null;
  }

  function close() {
    if (byTap) shield();
    byTap = false;
    dialog.close();
    retire();
    dialog.replaceChildren();
    leaving = false;
    onClose(changed);
    changed = false;
    if (goToProfile) onProfile();
    goToProfile = false;
  }

  return {
    /** id: المقطع الذي يبدأ منه العرض، ومسودة النشر تبقى لفتح لاحق. دونه: المسودة إن وُجدت، وإلا أول مقطع متاح. والعرض المفتوح ينتقل إلى id. */
    open(id = null) {
      if (!dialog) build();
      if (isOpen()) {
        if (!id) return;
        retire();
        show(create(id));
        return start();
      }
      if (draft && !id) {
        show(draft);
        draft = null;
      } else show(create(id));
      dialog.showModal();
      entry = `${Date.now()}-${Math.random()}`;
      history.pushState({ mixcutView: entry }, "");
      start();
    },
    /** الاتصال قد يصل بعد فتح العرض، فيبدأ حينها. حساب آخر أو خروج: لا يبقى شيء من الحساب السابق. */
    setClient(next, nextUserId = null) {
      if (nextUserId !== userId) {
        draft?.stop?.();
        draft = null;
        if (current?.stop) {
          current.stop();
          show(create(current.startId));
        }
      }
      client = next;
      userId = nextUserId;
      start();
    }
  };
}
