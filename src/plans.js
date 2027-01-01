// تعريف الباقات الثلاث في الإعدادات. عرض فقط: لا شراء ولا أسعار ولا اتصال بأي متجر.
import { BADGES, badgeHtml } from "./lib/badges.js";

const PLANS = [
  { tier: "supporter", points: ["شارة نحاسية بجانب اسمك", "مساهمة في استمرار المنصة"] },
  { tier: "verified", points: ["شارة فضية بجانب اسمك", "تُمنح بعد مراجعة الحساب، لا بالدفع وحده"] },
  { tier: "pro", points: ["شارة ذهبية بجانب اسمك", "لصنّاع المقاطع، وحدود الرفع تُعلن مع الإطلاق"] }
];

export const plansHtml = () => `<h3 id="plansTitle">شارات VirMix</h3>
  <p class="muted">الباقات غير متاحة للشراء بعد.</p>
  <ul class="plans">${PLANS.map(({ tier, points }) => `
    <li class="plan" data-plan="${tier}">
      <strong>${badgeHtml(tier)} ${BADGES[tier].name}</strong>
      <ul>${points.map(point => `<li>${point}</li>`).join("")}</ul>
      <button class="btn sm ghost" type="button" disabled>قريباً عبر المتاجر</button>
    </li>`).join("")}
  </ul>`;
