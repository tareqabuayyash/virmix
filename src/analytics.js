// لوحة "التحليلات" داخل الصفحة الرئيسية. تقرأ فقط، ولا تطلب شيئاً قبل فتح التبويب.
import { change, DEFAULT_PERIOD, loadAnalytics, METRICS } from "./lib/analytics.js";

const CARDS = {
  views: { label: "الوصول / المشاهدات", about: "مشاهدات مقاطعك" },
  engagement: { label: "التفاعل", about: "إعجابات مقاطعك" },
  followers: { label: "صافي المتابعين", about: "متابعون جدد", total: "كل متابعيك" }
};
/** تُكتب مرة واحدة أسفل البطاقات، لا داخل كل بطاقة. */
const VERSUS = { 30: "النسب مقارنة بالـ30 يوماً السابقة.", 7: "النسب مقارنة بالـ7 أيام السابقة.", 1: "النسب مقارنة بالأمس حتى هذه الساعة." };

/** مسافة عادية بدل غير القاطعة: "123 مليون" يلتف داخل البطاقة الضيقة ولا يخرج منها. */
const format = (number, options) => number.toLocaleString("ar", options).replace(/\u00a0/g, " ");

function badgeHtml({ current, previous }) {
  const { direction, percent } = change(current, previous);
  if (previous === null) return `<span class="stat-badge"><span aria-hidden="true">–</span><span class="sr-only">لا مقارنة بعد</span></span>`;
  // صفر في الفترتين ثبات أيضاً، بلا نسبة
  if (!direction || direction === "same") return `<span class="stat-badge"><span aria-hidden="true">–</span> ثابت</span>`;
  const up = direction === "up";
  const amount = percent === null ? "جديد" : percent < 1 ? "&lt;1%" : percent > 999 ? "كبير" : `${format(Math.round(percent))}%`;
  // السهم زخرفي لقارئ الشاشة، والكلمة بديله
  return `<span class="stat-badge ${direction}"><span aria-hidden="true">${up ? "↑" : "↓"}</span><span class="sr-only">${up ? "ارتفاع" : "انخفاض"}</span> <bdi>${amount}</bdi></span>`;
}

function cardHtml(key, { status, result }) {
  const { label, about, total = about } = CARDS[key];
  const loading = status === "loading";
  const metric = result?.metrics[key];
  const totals = result?.mode === "totals";
  const value = loading ? `<span class="stat-skeleton" aria-hidden="true"></span>`
    : metric.current === null ? `<span class="stat-unknown">غير متاح</span>`
      : `<bdi>${format(metric.current, metric.current < 10000 ? {} : { notation: "compact" })}</bdi>`;
  const badge = loading ? `<span class="stat-skeleton small" aria-hidden="true"></span>` : badgeHtml(metric);
  return `<div class="stat-card" data-metric="${key}">
    <dt>${label}</dt><dd class="stat-value">${value}</dd>
    <dd class="stat-foot">${badge}<span class="stat-about">${totals ? total : about}</span></dd>
  </div>`;
}

/** state: { status: "signedOut" | "loading" | "error" | "ready", days, result, canLogin } */
export function panelHtml(state) {
  if (state.status === "signedOut") {
    return `<div class="stat-message"><p>التحليلات خاصة بحسابك. سجّل الدخول لتراها.</p>${state.canLogin ? `<button class="btn sm" data-auth-open="signIn" type="button">تسجيل الدخول</button>` : ""}</div>`;
  }
  if (state.status === "error") {
    return `<div class="stat-message" role="status"><p>تعذّر تحميل التحليلات.</p><button class="btn sm ghost" data-analytics-retry type="button">إعادة المحاولة</button></div>`;
  }
  const { status, result } = state;
  const empty = result?.mode === "period" && METRICS.every(key => !result.metrics[key].current);
  const note = status === "loading" ? "جارٍ تحميل التحليلات…"
    : result.mode === "totals" ? "بيانات الفترات غير متاحة بعد. الأعداد إجمالية لآخر 20 مقطعاً."
      : empty ? "لا نشاط في هذه الفترة بعد."
        : METRICS.some(key => result.metrics[key].previous) ? VERSUS[state.days] : "";
  return `<dl class="stat-grid">${METRICS.map(key => cardHtml(key, state)).join("")}</dl><p class="muted stat-note" role="status">${note}</p>`;
}

/**
 * root: عنصر #analyticsPanel. getTotals: الأعداد الإجمالية المعروفة، بديل عن بيانات الفترات.
 * show تُستدعى مع كل رسم للصفحة: الطلب عند الفتح أو تغيّر الحساب أو الفترة فقط.
 */
export function createAnalytics({ root, getTotals }) {
  const body = root.querySelector("[data-analytics-body]");
  let account = null;
  let canLogin = false;
  let days = DEFAULT_PERIOD;
  let open = false;
  // نتيجة طلب سبق تغيير الفترة أو الحساب تُهمل
  let turn = 0;

  function paint(state) {
    body.innerHTML = panelHtml({ days, canLogin, ...state });
    body.setAttribute("aria-busy", String(state.status === "loading"));
    for (const button of root.querySelectorAll("[data-period]")) {
      button.setAttribute("aria-pressed", String(Number(button.dataset.period) === days));
      button.disabled = !account;
    }
  }

  async function load() {
    const current = ++turn;
    if (!account) return paint({ status: "signedOut" });
    paint({ status: "loading" });
    let state;
    try {
      state = { status: "ready", result: await loadAnalytics({ client: account.client, getTotals }, days) };
    } catch {
      state = { status: "error" };
    }
    if (current === turn) paint(state);
  }

  root.addEventListener("click", (event) => {
    const period = event.target.closest("[data-period]");
    if (period && Number(period.dataset.period) !== days) {
      days = Number(period.dataset.period);
      load();
    } else if (event.target.closest("[data-analytics-retry]")) load();
  });

  return {
    show(visible) {
      root.hidden = !visible;
      if (visible && !open) load();
      if (!visible) turn++;
      open = visible;
    },
    /** next = null: لا حساب. loginAvailable: الدخول ممكن في هذه النسخة. */
    setAccount(next, loginAvailable) {
      account = next;
      canLogin = loginAvailable;
      if (open) load();
      else turn++;
    }
  };
}
