// قائمة الحساب تحت شارة الاسم. تفتح وتغلق فقط: كل عنصر فيها ينفّذه معالجه الموجود
// ([data-tab] في app.js، و[data-later-open] في profileLater.js، و[data-sign-out] في auth.js).
import { placeMenu } from "./postMenu.js";

export function initAccountMenu() {
  const trigger = document.getElementById("profileBtn");
  const menu = document.getElementById("accountMenu");
  const items = () => [...menu.querySelectorAll("[role=menuitem]:not([hidden])")];

  function close({ focus = false } = {}) {
    if (menu.hidden) return;
    menu.hidden = true;
    trigger.setAttribute("aria-expanded", "false");
    if (focus) trigger.focus();
  }

  trigger.addEventListener("click", () => {
    if (!menu.hidden) return close();
    menu.hidden = false;
    trigger.setAttribute("aria-expanded", "true");
    const view = { width: document.documentElement.clientWidth, height: innerHeight, top: 0 };
    const { left, top } = placeMenu(trigger.getBoundingClientRect(), menu.getBoundingClientRect(), view);
    menu.style.left = `${left}px`;
    menu.style.top = `${top + 4}px`;
    items()[0].focus({ preventScroll: true });
  });
  // التركيز يعود إلى الشارة قبل تنفيذ العنصر، فتعيده إليها أي نافذة يفتحها
  menu.addEventListener("click", (e) => { if (e.target.closest("[role=menuitem]")) close({ focus: true }); });

  menu.addEventListener("keydown", (e) => {
    if (e.key === "Tab") return close();
    const list = items();
    const at = list.indexOf(document.activeElement);
    const next = {
      ArrowDown: list[(at + 1) % list.length], ArrowUp: list.at(at - 1), Home: list[0], End: list.at(-1)
    }[e.key];
    if (!next) return;
    e.preventDefault();
    next.focus();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || menu.hidden) return;
    e.preventDefault();
    close({ focus: true });
  });
  document.addEventListener("pointerdown", (e) => {
    if (!menu.contains(e.target) && !trigger.contains(e.target)) close();
  }, true);

  // الموضع محسوب للعرض الحالي: تدوير الهاتف يغيّره
  addEventListener("resize", () => close());

  return { close };
}
