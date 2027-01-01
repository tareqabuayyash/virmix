// اقتراحات @ لأي حقل تعليق: لوحة المفاتيح واللمس وقارئ الشاشة. الشكل .comments-people في comments.css.
import { safeAvatarUrl } from "./lib/avatar.js";
import { mentionAt, mentionsIn } from "./lib/clipComments.js";
import { esc } from "./lib/text.js";
import { paintLoadedAvatar } from "./onboarding.js";

const SUGGEST_MS = 200;
const nameOf = ({ display_name: name }) => name?.trim() || "مستخدم";
const letterOf = (person) => [...nameOf(person)][0].toUpperCase();
let serial = 0;

/** list: عنصر ul فارغ role=listbox. suggest(prefix): وعد بـ [{ username, display_name, avatar_url }]. الاختيار يطلق input على الحقل. */
export function attachMentions({ input, list, suggest }) {
  const id = list.id || `mentionList${++serial}`;
  list.id = id;
  for (const [name, value] of Object.entries({ role: "combobox", "aria-autocomplete": "list", "aria-expanded": "false", "aria-controls": id })) input.setAttribute(name, value);
  let people = [];
  let picked = -1;
  let asking = null;

  /** true: كانت مفتوحة. */
  function hide() {
    clearTimeout(asking);
    const open = !list.hidden;
    people = [];
    picked = -1;
    list.hidden = true;
    input.setAttribute("aria-expanded", "false");
    input.removeAttribute("aria-activedescendant");
    return open;
  }
  function showPicked() {
    [...list.children].forEach((row, i) => { row.setAttribute("aria-selected", String(i === picked)); });
    input.setAttribute("aria-activedescendant", `${id}-${picked}`);
    list.children[picked]?.scrollIntoView({ block: "nearest" });
  }
  function ask() {
    clearTimeout(asking);
    const word = mentionAt(input.value, input.selectionStart);
    if (!word) return void hide();
    asking = setTimeout(async () => {
      const rows = await suggest(word.prefix).catch(() => []);
      const now = mentionAt(input.value, input.selectionStart);
      // كُتب غيرها أو أُغلق الحقل أثناء السؤال
      if (now?.prefix !== word.prefix || document.activeElement !== input) return;
      // من أُشير إليه في التعليق لا يُقترح ثانية
      const used = mentionsIn(input.value.slice(0, now.start) + input.value.slice(now.start + now.prefix.length + 1));
      people = (rows ?? []).filter(({ username }) => !used.includes(username));
      if (!people.length) return void hide();
      list.innerHTML = people.map((person, i) => `<li id="${id}-${i}" data-person="${i}" role="option" aria-selected="false">
          <span class="mini-ava" aria-hidden="true">${esc(letterOf(person))}</span><span><bdi>${esc(nameOf(person))}</bdi><small dir="ltr">@${esc(person.username)}</small></span></li>`).join("");
      people.forEach((person, i) => {
        const url = safeAvatarUrl(person.avatar_url);
        if (url) paintLoadedAvatar(list.children[i].querySelector(".mini-ava"), url, letterOf(person));
      });
      list.hidden = false;
      input.setAttribute("aria-expanded", "true");
      picked = 0;
      showPicked();
    }, SUGGEST_MS);
  }
  function choose(index) {
    const { value, selectionStart } = input;
    const word = mentionAt(value, selectionStart);
    const person = people[index];
    hide();
    if (!word || !person) return;
    const before = `${value.slice(0, word.start)}@${person.username} `;
    input.value = before + value.slice(selectionStart).replace(/^ /, "");
    input.focus();
    input.setSelectionRange(before.length, before.length);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  }

  input.addEventListener("input", ask);
  input.addEventListener("blur", () => setTimeout(hide, 150));
  input.addEventListener("keydown", (event) => {
    if (list.hidden || event.isComposing) return;
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (step) picked = (picked + step + people.length) % people.length;
    else if (event.key === "Enter" || event.key === "Tab") choose(picked);
    else return;
    event.preventDefault();
    if (step) showPicked();
  });
  // الضغط لا يأخذ التركيز من الحقل، فلا تُغلق لوحة المفاتيح
  list.addEventListener("pointerdown", (event) => event.preventDefault());
  list.addEventListener("click", ({ target }) => {
    const row = target.closest("[data-person]");
    if (row) choose(Number(row.dataset.person));
  });
  return { hide };
}
