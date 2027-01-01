// "أشخاص مقترحون" أعلى صفحة المجتمع بثلاثة أقسام. صفحة واحدة لكل قسم بطلب واحد، وتبقى في الذاكرة دقيقتين. الشكل في profileCard.css.
import { suggestionButtons } from "./lib/relations.js";
import { esc } from "./lib/text.js";

const NO_NAME = "مستخدم";
/** تنقّل سريع بين الصفحات أو الأقسام لا يعيد الطلب. بعدها تُحدَّث القائمة، والسابقة ظاهرة حتى يصل الرد. */
export const FRESH_MS = 120000;
export const KINDS = { all: "الكل", friends: "أصدقاء مقترحون", follow: "حسابات للمتابعة" };
const EMPTY = { all: "لا مقترحات جديدة الآن.", friends: "لا أصدقاء مقترحين الآن.", follow: "لا حسابات جديدة للمتابعة الآن." };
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
const SKELETON = `<ul class="suggestion-skeleton" aria-hidden="true">${"<li></li>".repeat(4)}</ul><p class="sr-only" role="status">جارٍ تحميل المقترحات…</p>`;

/** root: قسم مخفي في index.html. paintAvatar(element, url, letter). */
export function createSuggestions({ root, toast, paintAvatar, now = Date.now }) {
  /** createProfileApi للمسجّل، أو null. */
  let api = null;
  let visible = false;
  let kind = "all";
  /** false: خادم قبل 20270126، فقسم واحد. */
  let kinds = true;
  /** قبل 20270124: لا قسم. */
  let missing = false;
  /** شخص واحد في أكثر من قسم: الحالة نفسها فيها كلها. */
  const people = new Map();
  /** القسم ← { ids, next, at, loading, failed }. at = null: لم يُحمَّل. */
  const pages = new Map();
  const busy = new Set();

  const pageOf = (name) => {
    if (!pages.has(name)) pages.set(name, { ids: [], next: null, at: null, loading: false, failed: false });
    return pages.get(name);
  };
  const rowOf = (id) => root.querySelector(`[data-suggestion="${CSS.escape(id)}"]`);

  function bodyHtml(page) {
    if (page.ids.length) {
      return `<ul>${page.ids.map(id => personHtml(people.get(id), busy.has(id))).join("")}${
        page.next ? `<li class="suggestion-more"><button class="btn sm ghost" data-suggestions-more type="button"${page.loading ? ' aria-disabled="true" aria-busy="true"' : ""}>${page.loading ? "جارٍ التحميل…" : "تحميل المزيد"}</button></li>` : ""}</ul>`;
    }
    if (page.failed) return '<p class="muted" role="status">تعذّر تحميل المقترحات. تحقق من الاتصال.</p><button class="btn sm ghost" data-suggestions-retry type="button">إعادة المحاولة</button>';
    return page.at === null ? SKELETON : `<p class="muted" role="status">${EMPTY[kind]}</p>`;
  }

  function paint({ top = false } = {}) {
    root.hidden = !visible || !api || missing;
    if (root.hidden) return;
    const page = pageOf(kind);
    const scroll = top ? 0 : root.querySelector("ul")?.scrollLeft ?? 0;
    const active = root.contains(document.activeElement) ? document.activeElement : null;
    const { relate, suggestionKind } = active?.dataset ?? {};
    const more = active && "suggestionsMore" in active.dataset;
    const focused = active?.closest("[data-suggestion]")?.dataset.suggestion;
    root.innerHTML = `<h2 id="suggestionsTitle">أشخاص مقترحون</h2>${kinds ? `<div class="suggestion-kinds" role="group" aria-label="أقسام المقترحات">${Object.entries(KINDS).map(([name, label]) =>
      `<button data-suggestion-kind="${name}" type="button" aria-pressed="${name === kind}">${label}</button>`).join("")}</div>` : ""}${bodyHtml(page)}`;
    for (const id of page.ids) {
      const person = people.get(id);
      if (person.avatar_url) paintAvatar(rowOf(id).querySelector(".mini-ava"), person.avatar_url, [...nameOf(person)][0].toUpperCase());
    }
    const list = root.querySelector("ul");
    if (list) list.scrollLeft = scroll;
    const again = suggestionKind ? root.querySelector(`[data-suggestion-kind="${suggestionKind}"]`)
      : focused ? rowOf(focused)?.querySelector(relate ? "button" : "a") ?? rowOf(focused)?.querySelector("a")
        : more ? root.querySelector("[data-suggestions-more]") : null;
    again?.focus({ preventScroll: true });
  }

  /** more: الصفحة التالية. دونها: أول صفحة من جديد، والظاهر يبقى حتى يصل الرد. */
  async function load({ more = false } = {}) {
    const name = kind;
    const page = pageOf(name);
    if (!api || missing || page.loading) return;
    const current = api;
    page.loading = true;
    page.failed = false;
    if (more || !page.ids.length) paint();
    const before = page.ids.length;
    try {
      const reply = await current.suggestions({ kind: name, after: more ? page.next : null });
      if (api !== current) return;
      kinds = reply.kinds;
      for (const person of reply.people) {
        // طلب جارٍ على هذا الشخص: حالته عندنا أحدث من الرد
        if (!busy.has(person.id)) people.set(person.id, { ...people.get(person.id), ...person });
      }
      const ids = reply.people.map(({ id }) => id);
      page.ids = more ? [...new Set([...page.ids, ...ids])] : ids;
      page.next = reply.next;
      page.at = now();
    } catch (error) {
      if (api !== current) return;
      missing = error.code === "unavailable";
      page.failed = true;
      if (more) toast("تعذّر تحميل المزيد. تحقق من الاتصال");
    } finally { page.loading = false; }
    if (name !== kind) return;
    paint();
    // آخر صفحة: الزر اختفى، فينتقل التركيز إلى أول من أُضيف
    if (more && !page.next && page.ids.length > before && document.activeElement === document.body) rowOf(page.ids[before])?.querySelector("a")?.focus({ preventScroll: true });
  }

  /** القسم الظاهر إن لم يُحمَّل أو قَدُم. */
  function freshen() {
    const { at } = pageOf(kind);
    if (visible && (at === null || now() - at >= FRESH_MS) && !busy.size) void load();
  }

  /** تظهر النتيجة فوراً، وتعود الحالة السابقة إن فشل الطلب. ضغطة ثانية أثناء الطلب لا أثر لها. */
  async function relate(id, run) {
    const person = people.get(id);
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
        if (error.code === "profile_not_found") for (const page of pages.values()) page.ids = page.ids.filter(each => each !== id);
      }
    }
    if (api !== current) return;
    busy.delete(id);
    paint();
  }

  root.addEventListener("click", ({ target }) => {
    const button = target.closest("button");
    if (!button) return;
    const { relate: run, suggestionKind } = button.dataset;
    if (run) void relate(button.closest("[data-suggestion]").dataset.suggestion, run);
    else if (suggestionKind) {
      if (suggestionKind === kind) return;
      kind = suggestionKind;
      paint({ top: true });
      freshen();
    } else if ("suggestionsMore" in button.dataset) void load({ more: true });
    else if ("suggestionsRetry" in button.dataset) void load();
  });

  function reset(nextApi) {
    // نسخة جديدة حتى للحساب نفسه: رد طلب سابق لا يُكتب فوقها
    api = nextApi && { ...nextApi };
    kind = "all";
    kinds = true;
    missing = false;
    people.clear();
    pages.clear();
    busy.clear();
    paint();
    freshen();
  }

  return {
    setApi: reset,
    /** بعد حظر. */
    reload() { reset(api); },
    show(on) {
      if (on === visible) return;
      visible = on;
      paint();
      freshen();
    }
  };
}
