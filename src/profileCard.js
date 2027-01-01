/* From Uiverse.io by andrew-demchenk0 - https://uiverse.io/andrew-demchenk0/chatty-hound-50
   MIT License, Copyright (c) Frank Esteban, andrew-demchenk0 (A) */
// بطاقة شخص آخر بثلاثة أزرار: متابعة، صداقة، رسالة.
import { badges } from "./lib/badges.js";
import { relationActions } from "./lib/relations.js";
import { paintAvatar } from "./onboarding.js";
import { isOwnProfile, statsHtml } from "./lib/profile.js";
import { esc } from "./lib/text.js";

const TEXT = {
  ar: {
    follow: "متابعة", following: "متابَع", add: "إضافة صديق", pending: "تم الإرسال", accept: "قبول", friends: "أصدقاء", message: "إرسال رسالة",
    close: "إغلاق", decline: "رفض الطلب", report: "إبلاغ عن الحساب", incoming: "أرسل إليك طلب صداقة",
    unfriend: (name) => `إزالة ${name} من الأصدقاء؟`,
    unavailable: "المتابعة والصداقة غير متاحتين بعد",
    failed: "تعذّر الاتصال، ولم يتغير شيء. حاول مرة أخرى",
    load: "تعذّر تحميل الحالة. اضغط الزر لإعادة المحاولة",
    not_allowed: "لا يمكن تنفيذ هذا مع هذا الحساب",
    rate_limited: "وصلت إلى الحد اليومي. حاول لاحقاً",
    request_gone: "لم يعد الطلب موجوداً"
  },
  en: {
    follow: "Follow", following: "Following", add: "Add Friend", pending: "Pending", accept: "Accept", friends: "Friends", message: "Send Message",
    close: "Close", decline: "Decline request", report: "Report account", incoming: "Sent you a friend request",
    unfriend: (name) => `Remove ${name} from friends?`,
    unavailable: "Following and friends aren't available yet",
    failed: "Couldn't connect, so nothing changed. Try again",
    load: "Couldn't load the status. Press the button to retry",
    not_allowed: "You can't do this with this account",
    rate_limited: "You've reached today's limit. Try later",
    request_gone: "That request is no longer there"
  }
};

const PERSON = '<circle cx="9.5" cy="8" r="3.5"/><path d="M3 19.5c0-3.5 2.9-5.5 6.5-5.5 1.6 0 3 .4 4.1 1.1"/>';
const CHECK = `${PERSON}<path d="m15 17.5 2.2 2.2 4.3-4.4"/>`;
const PLUS = `${PERSON}<path d="M18 14.5v6M15 17.5h6"/>`;
const ICONS = {
  follow: PLUS, following: CHECK, add: PLUS, accept: CHECK, friends: CHECK,
  pending: `${PERSON}<circle cx="18" cy="17.5" r="3.5"/><path d="M18 16v1.7l1 .8"/>`,
  message: '<path d="M4 5h16a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1h-8l-5 4v-4H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1zM8 9.5h8M8 13h5"/>'
};

const isIncoming = (state) => state?.friendshipStatus === "pending" && !state.isRequester;

function friendLabel(state) {
  if (state?.friendshipStatus === "accepted") return "friends";
  if (state?.friendshipStatus !== "pending") return "add";
  return state.isRequester ? "pending" : "accept";
}

/**
 * المتابعة أو الصداقة حسب نوع الحساب (relations.js)، ثم الرسالة. state = null: الحالة غير معروفة، فالرسالة وحدها متاحة.
 * @param {import("./socialGraph.js").Relationship | null} state
 */
export function cardActions(state, accountType) {
  const friend = friendLabel(state);
  const shown = relationActions(accountType, state);
  return [
    { action: "follow", label: state?.isFollowing ? "following" : "follow", on: Boolean(state?.isFollowing), disabled: !state },
    { action: "friend", label: friend, on: friend === "friends" || friend === "accept", disabled: !state },
    { action: "message", label: "message", on: false, disabled: false }
  ].filter(({ action }) => action === "message" || shown.includes(action));
}

/** أثر الضغط على زر: الحالة المتوقعة فوراً، والطلب الذي يثبّتها. */
export function planAction(action, state, graph, id) {
  if (action === "follow") {
    const isFollowing = !state.isFollowing;
    return { next: { ...state, isFollowing }, run: () => graph.toggleFollow(id, isFollowing) };
  }
  if (action === "friend" && state.friendshipStatus === "none") {
    return { next: { ...state, friendshipStatus: "pending", isRequester: true }, run: () => graph.sendFriendRequest(id) };
  }
  if (action === "friend" && isIncoming(state)) {
    return { next: { ...state, friendshipStatus: "accepted" }, run: () => graph.acceptFriendRequest(id) };
  }
  return { next: { ...state, friendshipStatus: "none", isRequester: false }, run: () => graph.cancelOrRemoveFriend(id) };
}

/**
 * يرسم البطاقة داخل root.
 * person: { id, name, bio?, avatarUrl?, accountType?, stats? }. stats: { posts, friends, followers }، والغائب منها يظهر "—".
 * viewerId: صاحب الجلسة. على ملفه نفسه لا تظهر المتابعة أو الرسالة أو الإبلاغ.
 * graph: خدمة socialGraph.js. دونها (الوضع المحلي) تبقى المتابعة والصداقة معطّلتين.
 */
export async function renderProfileCard(root, { person, viewerId = null, graph = null, lang = "ar", onMessage, onReport, onClose }) {
  const t = TEXT[lang] ?? TEXT.ar;
  let state = null;
  const isOwn = isOwnProfile(person.id, viewerId);
  if (isOwn) graph = null;
  let note = graph || isOwn ? "" : t.unavailable;
  let busy = false;

  root.innerHTML = `
    <article class="person-card" lang="${lang === "en" ? "en" : "ar"}" dir="${lang === "en" ? "ltr" : "rtl"}">
      <button class="person-close" data-card="close" type="button" aria-label="${t.close}">×</button>
      <div class="cover"></div>
      <div class="person-body">
        <div class="avatar" aria-hidden="true"></div>
        <h2 id="personName"><bdi>${esc(person.name)}</bdi>${badges.slot(person.id)}</h2>
        ${person.bio ? `<p class="person-bio" dir="auto">${esc(person.bio)}</p>` : ""}
        <div class="person-actions"${isOwn ? " hidden" : ""}></div>
        <p class="person-note muted" role="status"></p>
        <button class="link-btn person-decline" data-card="decline" type="button" hidden>${t.decline}</button>
        <dl class="identity-stats">${statsHtml(person.stats ?? {}, { lang })}</dl>
        ${isOwn ? "" : `<button class="link-btn person-report" data-card="report" type="button" aria-haspopup="dialog"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 21V4h11l-2 4 2 4H6"/></svg>${t.report}</button>`}
      </div>
    </article>`;
  paintAvatar(root.querySelector(".avatar"), person.avatarUrl, ([...person.name.trim()][0] ?? "م").toUpperCase());

  const actions = root.querySelector(".person-actions");
  const status = root.querySelector(".person-note");
  const decline = root.querySelector(".person-decline");
  function render() {
    const focused = actions.contains(document.activeElement) ? document.activeElement.dataset.card : null;
    actions.innerHTML = cardActions(state, person.accountType).map(({ action, label, on, disabled }) => `
      <button class="${on ? "on" : ""}" data-card="${action}" type="button"${disabled ? ' aria-disabled="true"' : ""}${busy && action !== "message" ? ' aria-busy="true"' : ""}>
        <svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[label]}</svg><span>${t[label]}</span>
      </button>`).join("");
    if (focused) (actions.querySelector(`[data-card="${focused}"]`) ?? actions.querySelector("button")).focus();
    status.textContent = note || (isIncoming(state) ? t.incoming : "");
    decline.hidden = !isIncoming(state);
  }

  async function load() {
    busy = true;
    note = "";
    render();
    try {
      state = await graph.getRelationshipState(person.id);
    } catch (error) {
      note = error.code === "unavailable" ? t.unavailable : t.load;
      if (error.code === "unavailable") graph = null;
    }
    busy = false;
    render();
  }

  /** تظهر النتيجة فوراً، وتعود الحالة السابقة إن فشل الطلب. */
  async function act(action) {
    const before = state;
    const { next, run } = planAction(action, state, graph, person.id);
    state = next;
    busy = true;
    note = "";
    render();
    try {
      await run();
      // طلبان متقابلان، أو تغيير من جهاز آخر: الخادم هو المرجع
      if (action === "friend" && next.friendshipStatus === "pending") state = await graph.getRelationshipState(person.id).catch(() => next);
    } catch (error) {
      state = before;
      note = t[error.code] ?? t.failed;
      render();
      // مهلة انتهت قد يكون الخادم نفّذ طلبها، فتُقرأ الحالة الفعلية إن أمكن
      state = await graph.getRelationshipState(person.id).catch(() => before);
      if (note === t.failed && JSON.stringify(state) === JSON.stringify(next)) note = "";
    }
    busy = false;
    render();
  }

  // onclick لا addEventListener: العنصر نفسه يُعاد استخدامه لكل بطاقة
  root.onclick = (e) => {
    const action = e.target.closest("[data-card]")?.dataset.card;
    if (!action) return;
    if (action === "close") return onClose();
    if (action === "message") return onMessage();
    if (action === "report") return onReport();
    if (busy || !graph) return;
    if (!state) return void load();
    if (action === "friend" && state.friendshipStatus === "accepted" && !confirm(t.unfriend(person.name))) return;
    void act(action);
  };

  render();
  if (graph) await load();
}
