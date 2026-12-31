// "مقاطع مختارة" في الصفحة الشخصية: صور مصغّرة لأكثر مقاطعك مشاهدة. صور فقط: لا بث حتى يُفتح المقطع في MixCut.
import { clipSignals } from "./lib/rank.js";
import { esc } from "./lib/text.js";

export const SHOWCASE_MAX = 12;
/** ما يظهر قبل "عرض الكل": صفان على الهاتف وصف على الشاشة الواسعة. */
export const SHOWCASE_FIRST = 6;
/** أقل من هذا يكرر القائمة تحته بلا فائدة، فتظهر رسالة قصيرة مكانه. */
export const SHOWCASE_MIN = 3;

/** الأكثر مشاهدة، ثم إعجاباً، ثم الأحدث. */
export function pickShowcase(clips) {
  if (clips.length < SHOWCASE_MIN) return [];
  return clips.map(clip => ({ clip, ...clipSignals(clip) }))
    .sort((a, b) => b.views - a.views || b.likes - a.likes || (b.createdAt ?? 0) - (a.createdAt ?? 0))
    .slice(0, SHOWCASE_MAX).map(({ clip }) => clip);
}

const moreText = (rest) => (rest === 1 ? "عرض مقطع آخر" : rest === 2 ? "عرض مقطعين آخرين" : `عرض ${rest} مقاطع أخرى`);

/** poster(clip): رابط الصورة. viewsText(count): نص المشاهدات. */
export function showcaseHtml(picked, { expanded, poster, viewsText }) {
  const tiles = picked.map((clip, index) => {
    const caption = clip.caption || "مقطع بلا وصف";
    const views = viewsText(clip.views_count);
    return `<li${!expanded && index >= SHOWCASE_FIRST ? " hidden" : ""}><button class="showcase-clip" data-showcase="${esc(clip.id)}" type="button" aria-label="فتح المقطع في MixCut: ${esc(caption)}${views && `، ${views}`}">
        <img src="${esc(poster(clip))}" alt="" loading="lazy" onerror="this.remove()" />
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.5v13l11-6.5z"/></svg>
        ${clip.views_count > 0 ? `<span class="showcase-views">${views}</span>` : ""}
      </button></li>`;
  }).join("");
  const rest = picked.length - SHOWCASE_FIRST;
  return `<ul class="showcase-grid" id="showcaseGrid">${tiles}</ul>
    ${rest > 0 ? `<button class="btn sm ghost showcase-more" data-showcase-act="toggle" type="button" aria-expanded="${expanded}" aria-controls="showcaseGrid"><span>${expanded ? "عرض أقل" : moreText(rest)}</span><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg></button>` : ""}`;
}

/** ما يظهر بدل المقاطع. count: عدد المنشور منها. */
export function showcaseStateHtml(status, count = 0) {
  if (status === "loading") {
    return `<div class="showcase-grid showcase-loading" aria-hidden="true">${"<span></span>".repeat(SHOWCASE_FIRST)}</div><p class="sr-only" role="status">جارٍ تحميل مقاطعك</p>`;
  }
  if (status === "error") {
    return `<p class="showcase-note" role="status">تعذّر تحميل مقاطعك. تحقق من الاتصال.</p>
      <button class="btn sm ghost showcase-more" data-showcase-act="retry" type="button">إعادة المحاولة</button>`;
  }
  const have = ["لا مقاطع منشورة بعد.", "لديك مقطع واحد.", "لديك مقطعان."][count];
  return `<p class="showcase-note">${have} انشر ${SHOWCASE_MIN} مقاطع أو أكثر ليظهر هنا الأكثر مشاهدة.</p>`;
}

/** root: قسم فارغ في الصفحة. open(id): يفتح المقطع في MixCut. retry: يعيد طلب المقاطع. */
export function createShowcase(root, { open, retry, poster, viewsText }) {
  let expanded = false;
  let clips = [];
  let status = null;
  let shown = "";

  function paint() {
    root.hidden = !status;
    const picked = pickShowcase(clips);
    const body = !status ? "" : picked.length ? showcaseHtml(picked, { expanded, poster, viewsText }) : showcaseStateHtml(status, clips.length);
    // الصفحة تُرسم كثيراً: لا تُبنى الصور ولا يضيع التركيز دون تغيير
    if (body === shown) return;
    shown = body;
    root.innerHTML = body && `<div class="showcase-head"><h3 id="showcaseTitle">مقاطع مختارة</h3><p class="muted">${picked.length ? "الأكثر مشاهدة • " : ""}قسم لك وحدك</p></div>${body}`;
  }

  root.addEventListener("click", ({ target }) => {
    const clip = target.closest("[data-showcase]");
    if (clip) return open(clip.dataset.showcase);
    const act = target.closest("[data-showcase-act]")?.dataset.showcaseAct;
    if (act === "retry") return retry();
    if (act !== "toggle") return;
    expanded = !expanded;
    paint();
    root.querySelector("[data-showcase-act]").focus({ preventScroll: true });
    if (!expanded) root.scrollIntoView({ block: "nearest" });
  });

  return {
    /** nextStatus: loading أو ready أو error، أو null لإخفاء القسم. */
    render(nextClips, nextStatus) {
      clips = nextClips;
      status = nextStatus;
      paint();
    }
  };
}
