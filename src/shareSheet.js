// لوحة المشاركة لبطاقات المقاطع في الخلاصة والملف. لعرض MixCut لوحته في mixcut.html بألوانه.

const icon = (path) => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${path}"/></svg>`;
const OPTIONS = {
  share: ["مشاركة", "M20.5 3.5 10 14M20.5 3.5 14 20.5 10 14 3.5 10z"],
  more: ["المزيد", "M5 12h.01M12 12h.01M19 12h.01"],
  copy: ["نسخ الرابط", "M10 14a4 4 0 0 0 6 .4l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-6-.4l-3 3a4 4 0 0 0 5.7 5.7l1-1"],
  open: ["فتح في MixCut", "M6 3h12v18H6zM10.5 9v6l4.5-3z"]
};
const option = (act) => `<button class="share-option" data-share="${act}" type="button">${icon(OPTIONS[act][1])}${OPTIONS[act][0]}</button>`;

let dialog = null;
let actions = {};

function build() {
  dialog = document.createElement("dialog");
  dialog.className = "share-sheet";
  dialog.setAttribute("aria-label", "مشاركة المقطع");
  dialog.innerHTML = `
    <div class="share-body">
      <div class="share-head"><h2>مشاركة المقطع</h2><button class="share-close" data-share="close" type="button" aria-label="إغلاق">${icon("M6 6l12 12M18 6 6 18")}</button></div>
      <div class="share-options">${option("share")}${option("more")}</div>
      <div class="share-options" hidden>${option("copy")}${option("open")}</div>
    </div>`;
  const [main, extra] = dialog.querySelectorAll(".share-options");
  dialog.addEventListener("click", (event) => {
    const act = event.target.closest("[data-share]")?.dataset.share;
    if (act === "more") {
      main.hidden = true;
      extra.hidden = false;
      extra.querySelector("button").focus();
    } else if (act || event.target === dialog) {
      // الإغلاق أولاً يعيد التركيز إلى زر البطاقة، والإجراء يبقى داخل النقرة نفسها كما تشترط المشاركة
      dialog.close();
      actions[act]?.();
    }
  });
  document.body.append(dialog);
  return () => { main.hidden = false; extra.hidden = true; };
}
let reset;

/** onShare وonCopy وonOpen: إجراءات المقطع. Escape والنقر خارج اللوحة يغلقانها دون إجراء. */
export function openShareSheet({ onShare, onCopy, onOpen }) {
  reset ??= build();
  actions = { share: onShare, copy: onCopy, open: onOpen };
  reset();
  dialog.showModal();
  dialog.querySelector('[data-share="share"]').focus();
}
