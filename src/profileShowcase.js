// "مقاطع مختارة" في الصفحة الشخصية: صور مصغّرة لأكثر مقاطعك مشاهدة. صور فقط: لا بث حتى يُفتح المقطع في MixCut.
import { clipSignals } from "./lib/rank.js";
import { esc } from "./lib/text.js";

export const SHOWCASE_MAX = 12;
/** ما يظهر قبل "عرض الكل": صفان على الهاتف وصف على الشاشة الواسعة. */
export const SHOWCASE_FIRST = 6;
/** أقل من هذا يكرر القائمة تحته بلا فائدة. */
export const SHOWCASE_MIN = 3;

/** الأكثر مشاهدة، ثم إعجاباً، ثم الأحدث. */
export function pickShowcase(clips) {
  if (clips.length < SHOWCASE_MIN) return [];
  return clips.map(clip => ({ clip, ...clipSignals(clip) }))
    .sort((a, b) => b.views - a.views || b.likes - a.likes || (b.createdAt ?? 0) - (a.createdAt ?? 0))
    .slice(0, SHOWCASE_MAX).map(({ clip }) => clip);
}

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
  return `<div class="showcase-head"><h3 id="showcaseTitle">مقاطع مختارة</h3><p class="muted">الأكثر مشاهدة</p></div>
    <ul class="showcase-grid" id="showcaseGrid">${tiles}</ul>
    ${picked.length > SHOWCASE_FIRST ? `<button class="btn sm ghost" data-showcase-toggle type="button" aria-expanded="${expanded}" aria-controls="showcaseGrid">${expanded ? "عرض أقل" : `عرض المقاطع المختارة كلها (${picked.length})`}</button>` : ""}`;
}

/** root: قسم فارغ في الصفحة. open(id): يفتح المقطع في MixCut. */
export function createShowcase(root, { open, poster, viewsText }) {
  let expanded = false;
  let picked = [];
  let shown = "";

  function paint() {
    root.hidden = !picked.length;
    const html = picked.length ? showcaseHtml(picked, { expanded, poster, viewsText }) : "";
    // الصفحة تُرسم كثيراً: لا تُبنى الصور ولا يضيع التركيز دون تغيير
    if (html === shown) return;
    shown = html;
    root.innerHTML = html;
  }

  root.addEventListener("click", ({ target }) => {
    const clip = target.closest("[data-showcase]");
    if (clip) return open(clip.dataset.showcase);
    if (!target.closest("[data-showcase-toggle]")) return;
    expanded = !expanded;
    paint();
    root.querySelector("[data-showcase-toggle]").focus({ preventScroll: true });
    if (!expanded) root.scrollIntoView({ block: "nearest" });
  });

  return {
    render(clips) {
      picked = pickShowcase(clips);
      paint();
    }
  };
}
