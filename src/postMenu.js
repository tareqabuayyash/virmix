// قائمة إجراءات المنشور (⋯). قائمة واحدة في الصفحة تُملأ عند الفتح، والتنفيذ كله في app.js.
import { esc } from "./lib/text.js";

/** زر ⋯ نفسه في كل بطاقة: منشور نص أو صورة أو فيديو، ومقطع MixCut. */
export const MENU_BUTTON = `<button class="post-more" data-act="menu" type="button" aria-haspopup="menu" aria-expanded="false" aria-controls="postMenu" aria-label="خيارات المنشور"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="5" cy="12" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="19" cy="12" r="1.8"/></svg></button>`;

const GAP = 8;
const SUBMENU_WIDTH = 190;
/** تمرير أقصر من هذا لا يغلق القائمة: قد يكون بقية حركة سبقت الضغط. */
const SCROLL_TOLERANCE = 12;

const ICONS = {
  save: "M7 4h10a1 1 0 0 1 1 1v15l-6-4-6 4V5a1 1 0 0 1 1-1z",
  mute: "M9.5 5.4A5.5 5.5 0 0 1 17.5 10v3.5M6.5 9.5V14L5 17h12M10 20h4M4 4l16 16",
  hide: "M9.9 5.3A9.7 9.7 0 0 1 21 12a13 13 0 0 1-2.2 3M6.3 7.2A13 13 0 0 0 3 12a9.8 9.8 0 0 0 13 5.6M10 10a3 3 0 0 0 4 4M4 4l16 16",
  report: "M6 21V4h11l-2 4 2 4H6",
  block: "M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16M6.4 6.4l11.2 11.2",
  del: "M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13M10.5 11v5M13.5 11v5"
};
const icon = (name) => `<svg class="nav-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="${ICONS[name]}"/></svg>`;

function muteHint(until) {
  if (!until) return "";
  if (until === "always") return "مكتوم دائماً";
  return `مكتوم حتى ${new Date(until).toLocaleString("ar", { weekday: "long", hour: "2-digit", minute: "2-digit" })}`;
}

/** الخيارات نفسها لكل أنواع البطاقات. ما لا يصح لصاحب البطاقة أو لمصدرها يُحذف بالعلامات، لا بقائمة أخرى. */
export function postGroups({ saved, mutedUntil, muteNote, canReport, canBlock, canDelete }) {
  const mute = (option, label) => ({ act: "mute", option, label });
  return [
    [
      { act: "save", label: saved ? "إزالة من المحفوظات" : "حفظ المنشور" },
      {
        act: "mute", label: "كتم الإشعارات", hint: muteHint(mutedUntil),
        submenu: {
          items: [mute("hour", "ساعة واحدة"), mute("day", "يوم واحد"), mute("always", "دائماً"), ...(mutedUntil ? [mute("off", "إلغاء الكتم")] : [])],
          note: muteNote
        }
      },
      { act: "hide", label: "إخفاء المنشور" }
    ],
    [
      ...(canReport ? [{ act: "report", label: "إبلاغ عن المنشور", danger: true }] : []),
      ...(canBlock ? [{ act: "block", label: "حظر صاحب المنشور" }] : []),
      ...(canDelete ? [{ act: "del", label: "حذف المنشور" }] : [])
    ]
  ];
}

/** تصطف مع حافة الزر اليسرى، وتبقى داخل الشاشة. تفتح إلى أعلى إن لم تتسع أسفل الزر. */
export function placeMenu(trigger, menu, view) {
  const left = Math.min(Math.max(trigger.left, GAP), Math.max(GAP, view.width - menu.width - GAP));
  const below = trigger.bottom + 4;
  const above = trigger.top - 4 - menu.height;
  const fitsBelow = below + menu.height <= view.height - GAP;
  const top = fitsBelow || above < view.top + GAP ? Math.min(below, view.height - GAP - menu.height) : above;
  return { left, top: Math.max(view.top + GAP, top) };
}

/** جهة القائمة الفرعية: اليسار أولاً كما في RTL، ثم اليمين، وإلا تُفتح داخل القائمة نفسها (الهاتف). */
export function submenuSide(menu, viewWidth) {
  if (menu.left - SUBMENU_WIDTH - GAP >= 0) return "left";
  if (menu.right + SUBMENU_WIDTH + GAP <= viewWidth) return "right";
  return "inline";
}

const itemHtml = ({ act, option, label, hint, danger, submenu }) => submenu
  ? `<div class="post-menu-sub">
      <button class="post-menu-item" data-submenu type="button" role="menuitem" tabindex="-1" aria-haspopup="menu" aria-expanded="false">
        ${icon(act)}<span>${esc(label)}${hint ? `<small>${esc(hint)}</small>` : ""}</span>
        <svg class="nav-icon chevron" viewBox="0 0 24 24" aria-hidden="true"><path d="m14 7-5 5 5 5"/></svg>
      </button>
      <div class="post-submenu" role="menu" aria-label="${esc(label)}" hidden>
        ${submenu.items.map(itemHtml).join("")}
        <p>${esc(submenu.note)}</p>
      </div>
    </div>`
  : `<button class="post-menu-item ${danger ? "danger" : ""}" data-menu-act="${esc(act)}" ${option ? `data-option="${esc(option)}"` : ""} type="button" role="menuitem" tabindex="-1">
      ${option ? "" : icon(act)}<span>${esc(label)}</span>
    </button>`;

/**
 * getGroups(postId): مجموعات من { act, label, danger?, submenu? }، ويفصل بينها خط.
 * onSelect({ act, option, postId }).
 */
export function createPostMenu({ getGroups, onSelect }) {
  const menu = document.createElement("div");
  menu.className = "post-menu";
  menu.id = "postMenu";
  menu.hidden = true;
  menu.setAttribute("role", "menu");
  menu.setAttribute("aria-label", "خيارات المنشور");
  document.body.append(menu);

  let postId = null;
  let trigger = null;
  let openedByHover = false;
  let openedAt = 0;

  const submenu = () => menu.querySelector(".post-submenu");
  const opener = () => menu.querySelector("[data-submenu]");
  /** الخيارات الظاهرة في المستوى الذي فيه التركيز. */
  function siblings(item) {
    const level = item?.closest(".post-submenu") ?? menu;
    return [...level.querySelectorAll(".post-menu-item")].filter(each => (each.closest(".post-submenu") ?? menu) === level);
  }

  /** المساحة بين الشريطين العلوي والسفلي. */
  const viewArea = () => ({
    width: document.documentElement.clientWidth,
    height: innerHeight - document.getElementById("bottomNav").offsetHeight,
    top: document.querySelector(".topbar").getBoundingClientRect().bottom
  });

  function place() {
    const { left, top } = placeMenu(trigger.getBoundingClientRect(), { width: menu.offsetWidth, height: menu.offsetHeight }, viewArea());
    menu.style.left = `${left}px`;
    menu.style.top = `${top}px`;
  }

  function showSubmenu(show) {
    if (!opener()) return;
    const sub = submenu();
    sub.hidden = !show;
    opener().setAttribute("aria-expanded", String(show));
    sub.dataset.side = submenuSide(menu.getBoundingClientRect(), viewArea().width);
    sub.style.marginTop = "";
    place();
    // الجانبية قد تكون أطول من المساحة تحتها، فتُرفع حتى تظهر كاملة
    const extra = sub.getBoundingClientRect().bottom - (viewArea().height - GAP);
    if (show && sub.dataset.side !== "inline" && extra > 0) sub.style.marginTop = `${-extra}px`;
  }

  /** الخلاصة يُعاد رسمها أثناء الفتح أو بعد الاختيار، فيُبحث عن الزر من جديد. */
  function focusTrigger() {
    [...document.querySelectorAll(`.post[data-id="${CSS.escape(postId)}"] [data-act="menu"]`)].find(button => button.offsetParent)?.focus({ preventScroll: true });
  }

  function close({ focus = false } = {}) {
    if (menu.hidden) return;
    menu.hidden = true;
    trigger.setAttribute("aria-expanded", "false");
    if (focus) focusTrigger();
  }

  function open(button, id) {
    const again = !menu.hidden && trigger === button;
    close();
    if (again) return;
    trigger = button;
    postId = id;
    openedByHover = false;
    openedAt = scrollY;
    menu.innerHTML = getGroups(id).filter(group => group.length)
      .map(group => `<div role="group">${group.map(itemHtml).join("")}</div>`).join('<hr role="separator" />');
    menu.hidden = false;
    trigger.setAttribute("aria-expanded", "true");
    place();
    menu.querySelector(".post-menu-item").focus({ preventScroll: true });
  }

  menu.addEventListener("click", (e) => {
    if (e.target.closest("[data-submenu]")) {
      // الوقوف بالفأرة فتحها للتو، فالضغط يثبّتها ولا يغلقها
      showSubmenu(openedByHover || submenu().hidden);
      openedByHover = false;
      return;
    }
    const item = e.target.closest("[data-menu-act]");
    if (!item) return;
    const chosen = { act: item.dataset.menuAct, option: item.dataset.option, postId };
    close({ focus: true });
    onSelect(chosen);
    if (document.activeElement === document.body) focusTrigger();
  });

  menu.addEventListener("pointerover", (e) => {
    const item = e.target.closest(".post-menu-item");
    if (e.pointerType !== "mouse" || !item || item.closest(".post-submenu") || !submenu()) return;
    const wanted = item.matches("[data-submenu]");
    if (wanted === submenu().hidden) {
      showSubmenu(wanted);
      openedByHover = wanted;
    }
  });

  menu.addEventListener("keydown", (e) => {
    const item = document.activeElement.closest?.(".post-menu-item");
    const items = siblings(item);
    const at = items.indexOf(item);
    const focus = {
      ArrowDown: () => items[(at + 1) % items.length],
      ArrowUp: () => items[(at - 1 + items.length) % items.length],
      Home: () => items[0],
      End: () => items.at(-1),
      // اليسار يدخل القائمة الفرعية واليمين يخرج منها، كاتجاه القراءة
      ArrowLeft: () => {
        if (!item?.matches("[data-submenu]")) return null;
        showSubmenu(true);
        return submenu().querySelector(".post-menu-item");
      },
      ArrowRight: () => {
        if (!item?.closest(".post-submenu")) return null;
        showSubmenu(false);
        return opener();
      }
    }[e.key];
    if (e.key === "Tab") return close();
    if (!focus) return;
    e.preventDefault();
    focus()?.focus();
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !menu.hidden) {
      e.preventDefault();
      close({ focus: true });
    }
  });
  document.addEventListener("pointerdown", (e) => {
    if (!menu.contains(e.target) && !trigger?.contains(e.target)) close();
  }, true);
  addEventListener("scroll", () => { if (Math.abs(scrollY - openedAt) > SCROLL_TOLERANCE) close(); }, { passive: true });
  addEventListener("resize", () => close());

  return { open, close };
}
