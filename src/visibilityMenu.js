// قائمة الرؤية من الأيقونة بجانب وقت المنشور، لصاحبه وحده: "أنا فقط" أو "الجميع".
import { placeMenu } from "./postMenu.js";

const SHAPES = {
  private: '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
  public: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c5 5.4 5 12.6 0 18M12 3c-5 5.4-5 12.6 0 18"/>'
};
const LABELS = { private: "أنا فقط", public: "الجميع" };
const icon = (value) => `<svg viewBox="0 0 24 24" aria-hidden="true">${SHAPES[value]}</svg>`;

/** editable: زر لصاحب المنشور. وإلا أيقونة للعرض فقط. busy: تغيير ينتظر الخادم، والأيقونة ما زالت للقيمة المحفوظة. */
export function visibilityHtml(value, { editable = false, busy = false, label = `من يرى المنشور: ${LABELS[value]}` } = {}) {
  return editable
    ? `<button class="post-visibility" data-act="visibility" type="button" title="${label}" aria-label="${label}. تغيير" aria-haspopup="menu" aria-expanded="false" aria-controls="visibilityMenu"${busy ? ' aria-busy="true"' : ""}>${icon(value)}</button>`
    : `<span class="post-visibility" role="img" title="${label}" aria-label="${label}">${icon(value)}</span>`;
}

/** onSelect(postId, value) عند اختيار قيمة مختلفة. */
export function createVisibilityMenu({ onSelect }) {
  const menu = document.createElement("div");
  menu.className = "post-menu visibility-menu";
  menu.id = "visibilityMenu";
  menu.hidden = true;
  menu.setAttribute("role", "menu");
  menu.setAttribute("aria-label", "من يرى المنشور");
  document.body.append(menu);
  let trigger = null;
  let postId = null;
  let current = null;
  let openedAt = 0;

  function close({ focus = false } = {}) {
    if (menu.hidden) return;
    menu.hidden = true;
    trigger.setAttribute("aria-expanded", "false");
    // الخلاصة قد يُعاد رسمها أثناء الفتح، فيُبحث عن الزر من جديد
    if (focus) document.querySelector(`.post[data-id="${CSS.escape(postId)}"] [data-act="visibility"]`)?.focus({ preventScroll: true });
  }

  function open(button, id, value) {
    const again = !menu.hidden && trigger === button;
    close();
    if (again) return;
    [trigger, postId, current, openedAt] = [button, id, value, scrollY];
    menu.innerHTML = Object.keys(LABELS).map(each =>
      `<button class="post-menu-item" data-visibility="${each}" type="button" role="menuitemradio" aria-checked="${each === value}" tabindex="-1">${icon(each)}<span>${LABELS[each]}</span></button>`).join("");
    menu.hidden = false;
    button.setAttribute("aria-expanded", "true");
    const at = button.getBoundingClientRect();
    // الحافتان اليمنيان على خط واحد، فتنفتح القائمة إلى داخل البطاقة
    const { left, top } = placeMenu({ left: at.right - menu.offsetWidth, top: at.top - 6, bottom: at.bottom + 6 },
      { width: menu.offsetWidth, height: menu.offsetHeight }, {
        width: document.documentElement.clientWidth,
        height: innerHeight - document.getElementById("bottomNav").offsetHeight,
        top: document.querySelector(".topbar").getBoundingClientRect().bottom
      });
    menu.style.left = `${left}px`;
    menu.style.top = `${top}px`;
    menu.querySelector('[aria-checked="true"]').focus({ preventScroll: true });
  }

  menu.addEventListener("click", (e) => {
    const value = e.target.closest("[data-visibility]")?.dataset.visibility;
    if (!value) return;
    close({ focus: true });
    if (value !== current) onSelect(postId, value);
  });
  menu.addEventListener("keydown", (e) => {
    if (e.key === "Tab") return close();
    if (!["ArrowDown", "ArrowUp"].includes(e.key)) return;
    e.preventDefault();
    [...menu.children].find(item => item !== document.activeElement).focus();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || menu.hidden) return;
    e.preventDefault();
    close({ focus: true });
  });
  document.addEventListener("pointerdown", (e) => {
    if (!menu.contains(e.target) && !trigger?.contains(e.target)) close();
  }, true);
  addEventListener("scroll", () => { if (Math.abs(scrollY - openedAt) > 12) close(); }, { passive: true });
  addEventListener("resize", () => close());

  return { open };
}
