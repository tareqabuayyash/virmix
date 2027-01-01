// نموذج تعديل الملف داخل بطاقة الملف نفسها. الشكل في profileCard.css، وحفظ الاسم والنبذة في app.js كما كان.
import { esc } from "./lib/text.js";

/** الحالة على المنصة: خيارات ثابتة. المفتاح هو ما يُحفظ. */
export const ACCOUNT_TYPES = {
  merchant: { label: "تاجر", icon: '<path fill-rule="evenodd" d="M3 5a2 2 0 0 1 2-2h6.6a2 2 0 0 1 1.4.6l7.4 7.4a2 2 0 0 1 0 2.8l-6.6 6.6a2 2 0 0 1-2.8 0L3.6 13a2 2 0 0 1-.6-1.4zm5 4.5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3"/>' },
  creator: { label: "منشئ محتوى", icon: '<path fill-rule="evenodd" d="M6 3h12a3 3 0 0 1 3 3v12a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3V6a3 3 0 0 1 3-3m6 4-1.5 3.1-3.4.5 2.4 2.4-.5 3.4 3-1.6 3 1.6-.5-3.4 2.4-2.4-3.4-.5z"/>' },
  brand: { label: "علامة تجارية", icon: '<path d="M4.5 3h15L22 8.5a3 3 0 0 1-5 2.2 3 3 0 0 1-5 0 3 3 0 0 1-5 0 3 3 0 0 1-5-2.2z"/><path d="M4 13.2a5 5 0 0 0 3-.8 5 5 0 0 0 5 0 5 5 0 0 0 5 0 5 5 0 0 0 3 .8V20a1 1 0 0 1-1 1h-4v-4h-6v4H5a1 1 0 0 1-1-1z"/>' },
  personal: { label: "حساب شخصي", icon: '<circle cx="12" cy="8" r="4.5"/><path d="M3.5 20.5C4 16 7.5 14 12 14s8 2 8.5 6.5z"/>' }
};
export const DEFAULT_TYPE = "personal";
export const accountType = (value) => (Object.hasOwn(ACCOUNT_TYPES, value ?? "") ? value : DEFAULT_TYPE);

/** الملف العام ظاهر للجميع، ولا يوجد على الخادم خيار آخر يُطبَّق. فلا يُعرض غيره. */
export const AUDIENCES = { all: { label: "الكل", icon: '<path fill="none" stroke="currentColor" stroke-width="1.8" d="M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18M3 12h18M12 3c5 5.4 5 12.6 0 18M12 3c-5 5.4-5 12.6 0 18"/>' } };

/** قائمة منسدلة بأيقونات: لوحة المفاتيح واللمس وقارئ الشاشة. text(option): نص الزر المغلق. */
export function createSelect({ button, list, options, text = ({ label }) => esc(label) }) {
  const keys = Object.keys(options);
  let value = keys[0];
  let active = 0;
  const icon = (key) => `<svg viewBox="0 0 24 24" aria-hidden="true">${options[key].icon}</svg>`;
  list.innerHTML = keys.map(key => `<li id="${list.id}-${key}" data-value="${key}" role="option">${icon(key)}<span>${esc(options[key].label)}</span></li>`).join("");

  function paint() {
    button.querySelector("[data-icon]")?.replaceChildren();
    const slot = button.querySelector("[data-icon]");
    if (slot) slot.innerHTML = icon(value);
    button.querySelector("[data-text]").innerHTML = text(options[value]);
    [...list.children].forEach((row, i) => {
      row.setAttribute("aria-selected", String(keys[i] === value));
      row.classList.toggle("active", i === active);
    });
    if (list.hidden) button.removeAttribute("aria-activedescendant");
    else button.setAttribute("aria-activedescendant", `${list.id}-${keys[active]}`);
  }
  function toggle(open) {
    list.hidden = !open;
    button.setAttribute("aria-expanded", String(open));
    active = keys.indexOf(value);
    paint();
    // على الهاتف قد تُفتح خلف الشريط السفلي
    if (open) list.scrollIntoView({ block: "nearest" });
  }
  function set(next) {
    if (Object.hasOwn(options, next ?? "")) value = next;
    toggle(false);
  }

  button.addEventListener("click", () => toggle(list.hidden));
  button.addEventListener("keydown", (event) => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (list.hidden) {
      if (!step) return;
      event.preventDefault();
      return toggle(true);
    }
    if (step) active = (active + step + keys.length) % keys.length;
    else if (event.key === "Enter" || event.key === " ") set(keys[active]);
    else if (event.key === "Escape") toggle(false);
    else return;
    event.preventDefault();
    paint();
  });
  // الضغط لا يأخذ التركيز من الزر، فلا يسبق إغلاقُ blur الاختيارَ
  list.addEventListener("pointerdown", (event) => event.preventDefault());
  list.addEventListener("click", ({ target }) => {
    const row = target.closest("[data-value]");
    if (row) set(row.dataset.value);
  });
  button.addEventListener("blur", () => toggle(false));
  toggle(false);
  return { set, paint, get value() { return value; } };
}

/** الحالة في بيانات المستخدم لدى Supabase Auth: يقرؤها ويغيّرها صاحب الحساب وحده، ولا تُبنى عليها صلاحية. */
export function createTypeStore(storage) {
  const key = (account) => `virmix_account_type_v1:${account?.userId ?? "guest"}`;
  const keep = (account, type) => { try { storage.setItem(key(account), type); } catch { /* تبقى في الحساب */ } };
  return {
    cached(account) { try { return accountType(storage.getItem(key(account))); } catch { return DEFAULT_TYPE; } },
    async load(account) {
      if (!account) return this.cached(null);
      const { data } = await account.client.auth.getSession();
      const saved = data.session?.user?.user_metadata?.account_type;
      if (saved) keep(account, accountType(saved));
      return saved ? accountType(saved) : this.cached(account);
    },
    /** يرمي إن لم يصل إلى الحساب. */
    async save(account, type) {
      if (account) {
        const { error } = await account.client.auth.updateUser({ data: { account_type: accountType(type) } });
        if (error) throw error;
      }
      keep(account, accountType(type));
    }
  };
}

/** getName: الاسم المحفوظ، يظهر مع الحالة في الزر المغلق. */
export function createProfileEdit({ getName }) {
  const $ = (id) => document.getElementById(id);
  const form = $("profileEdit");
  const showCount = () => { $("bioCount").textContent = `${[...$("inBio").value].length} / ${$("inBio").maxLength}`; };
  const type = createSelect({
    button: $("typeBtn"), list: $("typeList"), options: ACCOUNT_TYPES,
    text: ({ label }) => `<bdi>${esc(getName())}</bdi> - ${esc(label)}`
  });
  createSelect({ button: $("audienceBtn"), list: $("audienceList"), options: AUDIENCES });
  $("inBio").addEventListener("input", showCount);

  return {
    open({ name, bio, accountType: saved }) {
      $("inName").value = name;
      $("inBio").value = bio;
      showCount();
      type.set(saved);
      form.hidden = false;
      $("inName").focus();
    },
    /** البطاقة تعود إلى العرض: إخفاء النموذج وحده يعيد بقيتها (profileCard.css). */
    close() {
      form.hidden = true;
      $("openEditBtn").focus();
    },
    /** وصلت الحالة من الحساب بعد الفتح، ولم يغيّرها المستخدم بعد. */
    setType(value, previous) { if (!form.hidden && type.value === previous) type.set(value); },
    get accountType() { return type.value; }
  };
}
