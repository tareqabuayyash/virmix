/* From Uiverse.io by andrew-demchenk0 - https://uiverse.io/andrew-demchenk0/chatty-hound-50
   MIT License, Copyright (c) Frank Esteban, andrew-demchenk0 (A) */
// بطاقة شخص آخر بثلاثة أزرار: متابعة، صداقة، رسالة.
import { paintAvatar, paintCover } from "./onboarding.js";
import { esc } from "./lib/text.js";

const TEXT = {
  ar: {
    follow: "متابعة", following: "متابَع", none: "إضافة صديق", pending: "قيد الانتظار", friends: "أصدقاء", message: "رسالة",
    close: "إغلاق", soon: "المتابعة والصداقة غير متاحتين بعد", failed: "تعذّر التنفيذ. حاول مرة أخرى",
    unfriend: (name) => `إزالة ${name} من الأصدقاء؟`
  },
  en: {
    follow: "Follow", following: "Following", none: "Add Friend", pending: "Pending", friends: "Friends", message: "Message",
    close: "Close", soon: "Following and friends aren't available yet", failed: "That didn't work. Try again",
    unfriend: (name) => `Remove ${name} from friends?`
  }
};

const PERSON = '<circle cx="9.5" cy="8" r="3.5"/><path d="M3 19.5c0-3.5 2.9-5.5 6.5-5.5 1.6 0 3 .4 4.1 1.1"/>';
const CHECK = `${PERSON}<path d="m15 17.5 2.2 2.2 4.3-4.4"/>`;
const PLUS = `${PERSON}<path d="M18 14.5v6M15 17.5h6"/>`;
const ICONS = {
  follow: PLUS, following: CHECK, none: PLUS, friends: CHECK,
  pending: `${PERSON}<circle cx="18" cy="17.5" r="3.5"/><path d="M18 16v1.7l1 .8"/>`,
  message: '<path d="M4 5h16a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1h-8l-5 4v-4H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1zM8 9.5h8M8 13h5"/>'
};

/**
 * الأزرار الثلاثة بحالتها. state = null: لا يوجد مصدر للمتابعة والصداقة، فلا يُعرض زر يوهم بأنه يعمل.
 * @param {{ following: boolean, friend: "none" | "pending" | "friends" } | null} state
 */
export function cardActions(state) {
  return [
    { action: "follow", label: state?.following ? "following" : "follow", on: Boolean(state?.following), disabled: !state },
    { action: "friend", label: state?.friend ?? "none", on: state?.friend === "friends", disabled: !state },
    { action: "message", label: "message", on: false, disabled: false }
  ];
}

/**
 * يرسم البطاقة داخل root.
 * person: { id, name, bio?, avatarUrl?, coverUrl? }
 * relations: مصدر المتابعة والصداقة عند توفره. كل دالة تعيد الحالة الجديدة كاملة:
 *   { get(id), setFollowing(id, on), setFriend(id, on) }. setFriend(id, false) تلغي الطلب أو الصداقة.
 */
export async function renderProfileCard(root, { person, relations = null, lang = "ar", onMessage, onClose, toast }) {
  const t = TEXT[lang] ?? TEXT.ar;
  let state = null;
  let busy = false;

  root.innerHTML = `
    <article class="person-card" lang="${lang === "en" ? "en" : "ar"}" dir="${lang === "en" ? "ltr" : "rtl"}">
      <button class="person-close" data-card="close" type="button" aria-label="${t.close}">×</button>
      <div class="cover"></div>
      <div class="person-body">
        <div class="avatar" aria-hidden="true"></div>
        <h2 id="personName"><bdi>${esc(person.name)}</bdi></h2>
        ${person.bio ? `<p class="person-bio" dir="auto">${esc(person.bio)}</p>` : ""}
        <div class="brand-rule" aria-hidden="true">VirMix</div>
        <div class="person-actions"></div>
        ${relations ? "" : `<p class="person-note muted">${t.soon}</p>`}
      </div>
    </article>`;
  paintCover(root.querySelector(".cover"), person.coverUrl);
  paintAvatar(root.querySelector(".avatar"), person.avatarUrl, ([...person.name.trim()][0] ?? "م").toUpperCase());

  const actions = root.querySelector(".person-actions");
  function renderActions() {
    const focused = actions.contains(document.activeElement) ? document.activeElement.dataset.card : null;
    actions.innerHTML = cardActions(state).map(({ action, label, on, disabled }) => `
      <button${on ? ' class="on"' : ""} data-card="${action}" type="button"${disabled ? ' aria-disabled="true"' : ""}>
        <svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[label]}</svg><span>${t[label]}</span>
      </button>`).join("");
    if (focused) actions.querySelector(`[data-card="${focused}"]`).focus();
  }

  async function change(run) {
    if (busy) return;
    busy = true;
    try {
      state = await run();
      renderActions();
    } catch {
      toast(t.failed);
    } finally {
      busy = false;
    }
  }

  // onclick لا addEventListener: العنصر نفسه يُعاد استخدامه لكل بطاقة
  root.onclick = (e) => {
    const button = e.target.closest("[data-card]");
    if (!button) return;
    const { card } = button.dataset;
    if (card === "close") return onClose();
    if (card === "message") return onMessage();
    if (!state) return toast(relations ? t.failed : t.soon);
    if (card === "follow") return void change(() => relations.setFollowing(person.id, !state.following));
    if (state.friend === "friends" && !confirm(t.unfriend(person.name))) return;
    void change(() => relations.setFriend(person.id, state.friend === "none"));
  };

  renderActions();
  if (relations) await change(() => relations.get(person.id));
}
