// شارات الحسابات: الرسم والاسم والوصف في مكان واحد، وجلبها من الخادم (20270120). الخادم وحده يمنحها ويقرر ما يظهر.
import { esc } from "./text.js";

const TIMEOUT_MS = 10000;
const MAX_REFS = 100;
/** الخلاصة والمقاطع والملف تُرسم على دفعات متقاربة: تُجمع أسئلتها. */
const GATHER_MS = 150;
/** قبل الهجرة: لا شارات ولا سؤال ثانٍ. */
const MISSING = ["PGRST202", "42883", "42501"];

/**
 * الأشكال مختلفة لا الألوان وحدها، كي تُميَّز دون رؤية اللون. مبسّطة من رسوم planArt.js إلى 16 بكسل: المصافحة صارت قلباً بخط اليد.
 * ألوان مسطّحة: الشارة تتكرر في الصفحة، والتدرّج يحتاج معرّفاً لا يتكرر.
 */
export const BADGES = {
  supporter: {
    name: "داعم المنصة", note: "يساهم في استمرار VirMix",
    art: '<path fill="#c9801f" d="M8 14.6 1.9 8.5A4.1 4.1 0 0 1 7.7 2.7L8 3l.3-.3a4.1 4.1 0 0 1 5.8 5.8z"/><path fill="none" stroke="#fff" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round" d="M8.2 3.3 5.6 5.9c-.9.9.4 2.3 1.3 1.5l1.7-1.5 3.7 3.6"/>'
  },
  verified: {
    name: "حساب موثّق", note: "راجع فريق VirMix هذا الحساب",
    art: '<path fill="#1a73e8" d="m8 .4 1.9 1.5 2.4-.2.8 2.3 2 1.3L14.4 8l.7 2.7-2 1.3-.8 2.3-2.4-.2L8 15.6l-1.9-1.5-2.4.2-.8-2.3-2-1.3L1.6 8 .9 5.3l2-1.3.8-2.3 2.4.2z"/><path fill="none" stroke="#fff" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" d="m5.1 8.2 2 2 3.9-4.1"/>'
  },
  pro: {
    name: "مبدع Pro", note: "صانع محتوى مشترك في Pro",
    art: '<path fill="#c0800f" d="M1.9 5.2c1.1 2 2.2 3.1 3.2 3.1C6.3 8.3 7.3 6.3 8 3.7c.7 2.6 1.7 4.6 2.9 4.6 1 0 2.1-1.1 3.2-3.1l-1.3 8.3c-.1.4-.4.7-.8.7H4c-.4 0-.7-.3-.8-.7z"/><g fill="#c0800f"><circle cx="8" cy="2.8" r="1.5"/><circle cx="1.7" cy="4.6" r="1.3"/><circle cx="14.3" cy="4.6" r="1.3"/></g><path fill="none" stroke="#fff" stroke-width="1" stroke-linecap="round" d="M4.6 11.7h6.8"/>'
  }
};

/** نص فارغ لمن لا شارة له أو لقيمة غير معروفة. */
export function badgeHtml(tier) {
  const badge = Object.hasOwn(BADGES, tier ?? "") ? BADGES[tier] : null;
  return badge ? `<span class="badge" data-badge="${tier}" role="img" aria-label="${badge.name}"><svg viewBox="0 0 16 16" aria-hidden="true">${badge.art}</svg></span>` : "";
}

/**
 * ref: معرّف الحساب أو مفتاح ملفه أو معرّف مقطعه. الاسم يُرسم فوراً، والشارة تظهر في مكانها حين تصل.
 * المراجع التي تُطلب معاً تُجمع في طلب واحد.
 */
export function createBadges(doc = globalThis.document, gatherMs = GATHER_MS) {
  let client = null;
  let known = new Map();
  let asked = new Set();
  let waiting = [];

  async function load() {
    const current = client;
    const refs = waiting.splice(0, MAX_REFS);
    if (!current || !refs.length) return;
    if (waiting.length) setTimeout(load);
    let data = null;
    try {
      const reply = await current.rpc("public_badges", { p_refs: refs }).abortSignal(AbortSignal.timeout(TIMEOUT_MS));
      if (client !== current) return;
      if (reply.error && MISSING.includes(reply.error.code)) client = null;
      else if (!reply.error) data = reply.data;
    } catch { /* الاسم يبقى دون شارة */ }
    if (client !== current) return;
    // تعذّر الطلب: يُعاد السؤال مع الرسم التالي
    if (!data) return refs.forEach(ref => asked.delete(ref));
    for (const { ref, badge } of data) {
      known.set(ref, badge);
      for (const slot of doc.querySelectorAll(`[data-badge-ref="${ref}"]`)) slot.innerHTML = badgeHtml(badge);
    }
  }

  function of(ref) {
    if (client && !asked.has(ref)) {
      asked.add(ref);
      if (waiting.push(ref) === 1) setTimeout(load, gatherMs);
    }
    return badgeHtml(known.get(ref));
  }

  return {
    /** حساب آخر أو خروج: لا يبقى شيء مما عُرف. */
    setClient(next) {
      client = next;
      known = new Map();
      asked = new Set();
      waiting = [];
    },
    /** بعد الاسم مباشرة داخل HTML. */
    slot: (ref) => (ref ? `<span class="badge-slot" data-badge-ref="${esc(ref)}">${of(ref)}</span>` : ""),
    /** لعنصر ثابت في الصفحة. null: لا شارة. */
    mark(element, ref) {
      if (ref) element.dataset.badgeRef = ref;
      else delete element.dataset.badgeRef;
      element.innerHTML = ref ? of(ref) : "";
    }
  };
}

/** نسخة واحدة للصفحة كلها. */
export const badges = createBadges();

/** الوصف القصير عند المرور أو الضغط. داخل زر (صف محادثة مثلاً) يبقى الضغط للزر. */
export function initBadgeTips() {
  const tip = document.createElement("div");
  tip.className = "badge-tip";
  tip.setAttribute("role", "status");
  tip.hidden = true;
  document.body.append(tip);
  let shown = null;

  function hide() {
    tip.hidden = true;
    shown = null;
  }
  function show(element) {
    const { name, note } = BADGES[element.dataset.badge];
    shown = element;
    tip.innerHTML = `<strong>${name}:</strong> ${note}`;
    tip.hidden = false;
    const at = element.getBoundingClientRect();
    const edge = document.documentElement.clientWidth - tip.offsetWidth - 8;
    tip.style.left = `${Math.max(8, Math.min(at.left + at.width / 2 - tip.offsetWidth / 2, edge))}px`;
    tip.style.top = `${at.top - tip.offsetHeight - 6 < 8 ? at.bottom + 6 : at.top - tip.offsetHeight - 6}px`;
  }

  document.addEventListener("pointerover", ({ target, pointerType }) => {
    if (pointerType !== "mouse") return;
    const badge = target.closest?.(".badge");
    if (badge) show(badge);
    else if (shown) hide();
  });
  document.addEventListener("click", ({ target }) => {
    const badge = target.closest?.(".badge");
    if (badge && !badge.closest("button,a")) show(badge);
    else if (shown) hide();
  });
  document.addEventListener("keydown", ({ key }) => { if (key === "Escape") hide(); });
  addEventListener("scroll", hide, { passive: true, capture: true });
}
