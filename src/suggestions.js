// "أشخاص مقترحون" أعلى صفحة المجتمع. طلب واحد للقائمة بحالاتها، مرة في الجلسة. الشكل في profileCard.css.
import { suggestionButtons } from "./lib/relations.js";
import { esc } from "./lib/text.js";

const NO_NAME = "مستخدم";
const ERRORS = {
  rate_limited: "وصلت إلى الحد اليومي. حاول لاحقاً",
  not_allowed: "لا يمكن تنفيذ هذا مع هذا الحساب",
  request_gone: "لم يعد الطلب موجوداً",
  profile_not_found: "هذا الملف لم يعد متاحاً"
};
const followers = new Intl.NumberFormat("ar", { notation: "compact" });
const nameOf = ({ display_name: name }) => name?.trim() || NO_NAME;

const personHtml = (person, busy) => {
  const name = nameOf(person);
  return `<li data-suggestion="${esc(person.id)}">
      <a class="suggestion-person" href="?u=${esc(person.id)}" data-profile-key="${esc(person.id)}">
        <span class="mini-ava" aria-hidden="true">${esc([...name][0].toUpperCase())}</span>
        <strong><bdi>${esc(name)}</bdi></strong>
        <span class="muted">${person.followers_count ? `المتابعون: ${followers.format(person.followers_count)}` : "عضو في VirMix"}</span>
      </a>
      <div class="suggestion-actions">${suggestionButtons(person).map(({ run, label, title = label, on, quiet }) => run
        ? `<button class="btn sm${on || quiet ? " ghost" : ""}" data-relate="${run}" type="button" aria-label="${title}: ${esc(name)}"${busy ? ' aria-disabled="true" aria-busy="true"' : ""}>${label}</button>`
        : `<span class="suggestion-friend">${label}</span>`).join("")}</div>
    </li>`;
};

/** root: قسم مخفي في index.html. paintAvatar(element, url, letter). */
export function createSuggestions({ root, toast, paintAvatar }) {
  /** createProfileApi للمسجّل، أو null. */
  let api = null;
  let people = [];
  let next = null;
  let status = "idle";
  let visible = false;
  const busy = new Set();

  function paint() {
    root.hidden = !visible || !people.length;
    if (root.hidden) return;
    const list = root.querySelector("ul");
    const scroll = list?.scrollLeft ?? 0;
    const active = root.contains(document.activeElement) ? document.activeElement : null;
    const focused = active?.closest("[data-suggestion]")?.dataset.suggestion;
    root.innerHTML = `<h2 id="suggestionsTitle">أشخاص مقترحون</h2><ul>${people.map(person => personHtml(person, busy.has(person.id))).join("")}${
      next ? `<li class="suggestion-more"><button class="btn sm ghost" data-suggestions-more type="button"${status === "loading" ? ' aria-busy="true"' : ""}>عرض المزيد</button></li>` : ""}</ul>`;
    for (const person of people) {
      if (person.avatar_url) paintAvatar(rowOf(person.id).querySelector(".mini-ava"), person.avatar_url, [...nameOf(person)][0].toUpperCase());
    }
    root.querySelector("ul").scrollLeft = scroll;
    if (focused && active.dataset.relate) (rowOf(focused)?.querySelector("button") ?? rowOf(focused)?.querySelector("a"))?.focus({ preventScroll: true });
  }
  const rowOf = (id) => root.querySelector(`[data-suggestion="${CSS.escape(id)}"]`);

  async function load() {
    if (!api || status === "loading") return;
    const current = api;
    status = "loading";
    try {
      const page = await current.suggestions(next);
      if (api !== current) return;
      const known = new Set(people.map(({ id }) => id));
      people = [...people, ...page.people.filter(({ id }) => !known.has(id))];
      next = page.next;
      status = "ready";
    } catch (error) {
      if (api !== current) return;
      // قبل 20270124 لا قسم. انقطاع الاتصال: يُعاد عند فتح الصفحة من جديد أو من الزر
      status = error.code === "unavailable" ? "ready" : "idle";
      if (people.length) toast("تعذّر تحميل المزيد. تحقق من الاتصال");
    }
    paint();
  }

  /** تظهر النتيجة فوراً، وتعود الحالة السابقة إن فشل الطلب. ضغطة ثانية أثناء الطلب لا أثر لها. */
  async function relate(id, run) {
    const person = people.find(each => each.id === id);
    const action = person && suggestionButtons(person).find(each => each.run === run);
    if (!action || busy.has(id)) return;
    const current = api;
    const before = { relation: person.relation, followers_count: person.followers_count };
    busy.add(id);
    person.relation = action.next;
    if (run === "follow") person.followers_count++;
    if (run === "unfollow") person.followers_count = Math.max(0, person.followers_count - 1);
    paint();
    try {
      // الخادم هو المرجع: طلبان متقابلان قد ينتهيان بحالة أخرى
      Object.assign(person, await current.relate(id, run));
    } catch (error) {
      Object.assign(person, before);
      if (api === current) {
        toast(ERRORS[error.code] ?? "تعذّر الاتصال، ولم يتغير شيء");
        if (error.code === "profile_not_found") people = people.filter(each => each !== person);
      }
    }
    if (api !== current) return;
    busy.delete(id);
    paint();
  }

  root.addEventListener("click", ({ target }) => {
    const button = target.closest("button");
    if (!button) return;
    if (button.dataset.relate) void relate(button.closest("[data-suggestion]").dataset.suggestion, button.dataset.relate);
    else if ("suggestionsMore" in button.dataset) void load();
  });

  function reset(nextApi) {
    // نسخة جديدة حتى للحساب نفسه: رد طلب سابق لا يُكتب فوقها
    api = nextApi && { ...nextApi };
    people = [];
    next = null;
    status = "idle";
    busy.clear();
    paint();
    if (visible) void load();
  }

  return {
    setApi: reset,
    /** بعد حظر. */
    reload() { reset(api); },
    show(on) {
      if (on === visible) return;
      visible = on;
      paint();
      if (on && status === "idle" && !people.length) void load();
    }
  };
}
