// بطاقات الشارات الثلاث في الإعدادات. عرض فقط: لا شراء ولا أسعار ولا اتصال بأي متجر. الشكل في settings.css.
import { BADGES, badgeHtml } from "./lib/badges.js";
import { planArt } from "./planArt.js";

// أول نقطة تصف الشارة الصغيرة كما تظهر بجانب الاسم، ويُعرض رسمها الفعلي بعدها
const PLANS = [
  { tier: "supporter", summary: "لمن يساهم في استمرار المنصة.", points: ["شارة نحاسية بجانب اسمك", "مساهمة في استمرار المنصة"] },
  { tier: "verified", summary: "تُمنح بعد مراجعة الحساب، لا بالدفع وحده.", points: ["شارة فضية بجانب اسمك", "يراجع فريق VirMix الحساب قبل منحها"] },
  { tier: "pro", summary: "لصنّاع المقاطع.", points: ["شارة ذهبية بجانب اسمك", "حدود الرفع تُعلن مع الإطلاق"] }
];

export const plansHtml = () => `<div class="set-head"><span class="set-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M12 3a6 6 0 1 0 0 12 6 6 0 0 0 0-12M8.5 14 7 21l5-2.5L17 21l-1.5-7"/></svg></span><div><h3 id="plansTitle">شارات VirMix</h3><p class="muted">شارة تظهر بجانب اسمك. غير متاحة بعد.</p></div></div>
  <ul class="plans">${PLANS.map(({ tier, summary, points }) => `
    <li class="plan" data-plan="${tier}">
      ${planArt(tier)}
      <h4>${BADGES[tier].name}</h4>
      <p class="plan-summary">${summary}</p>
      <span class="plan-status">قريباً عبر المتاجر</span>
      <details>
        <summary aria-label="التفاصيل: ${BADGES[tier].name}">التفاصيل</summary>
        <ul>${points.map((point, i) => `<li>${point}${i ? "" : ` ${badgeHtml(tier)}`}</li>`).join("")}</ul>
      </details>
    </li>`).join("")}
  </ul>`;
