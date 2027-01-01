// قائمة الحساب من السهم بجانب الصورة في الهيدر، ومن زر الخيارات في الصفحة الشخصية. تفتح وتغلق فقط: كل عنصر فيها ينفّذه معالجه الموجود
// ([data-tab] في app.js، و[data-later-open] في profileLater.js، و[data-sign-out] في auth.js).
import { placeMenu } from "./postMenu.js";

/** تمرير أقصر من هذا لا يغلق القائمة: قد يكون بقية حركة سبقت الضغط. */
const SCROLL_TOLERANCE = 12;

export function initAccountMenu() {
  const triggers = [document.getElementById("accountMenuBtn"), document.getElementById("headerMenuBtn")];
  /** الزر الذي فتح القائمة. */
  let [trigger] = triggers;
  const menu = document.getElementById("accountMenu");
  let openedAt = 0;
  const items = () => [...menu.querySelectorAll("[role=menuitem]:not([hidden])")];

  function close({ focus = false } = {}) {
    if (menu.hidden) return;
    menu.hidden = true;
    trigger.setAttribute("aria-expanded", "false");
    if (focus) trigger.focus();
  }

  for (const each of triggers) each.addEventListener("click", () => {
    const again = !menu.hidden && trigger === each;
    close();
    if (again) return;
    trigger = each;
    menu.hidden = false;
    trigger.setAttribute("aria-expanded", "true");
    const view = { width: document.documentElement.clientWidth, height: innerHeight, top: 0 };
    const [button, size] = [trigger.getBoundingClientRect(), menu.getBoundingClientRect()];
    // زر الصفحة في الزاوية اليمنى: الحافتان اليمنيان على خط واحد، فتنفتح القائمة إلى داخل البطاقة
    const { left, top } = placeMenu({ left: button.right - size.width, top: button.top, bottom: button.bottom }, size, view);
    menu.style.left = `${left}px`;
    menu.style.top = `${top + 4}px`;
    openedAt = button.top;
    items()[0].focus({ preventScroll: true });
  });
  // التركيز يعود إلى الزر قبل تنفيذ العنصر، فتعيده إليها أي نافذة يفتحها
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
    if (!menu.contains(e.target) && !triggers.some(each => each.contains(e.target))) close();
  }, true);

  // القائمة ثابتة على الشاشة والزر يتحرك مع الصفحة
  addEventListener("scroll", () => {
    if (!menu.hidden && Math.abs(trigger.getBoundingClientRect().top - openedAt) > SCROLL_TOLERANCE) close();
  }, { passive: true });
  // الموضع محسوب للعرض الحالي: تدوير الهاتف يغيّره
  addEventListener("resize", () => close());

  return { close };
}
