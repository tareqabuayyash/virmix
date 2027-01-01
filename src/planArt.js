// رسوم بطاقات الشارات في الإعدادات وحدها: مصافحة، وتوثيق، وتاج. SVG داخل الصفحة، فلا ملف يُحمَّل.
// الشارة الصغيرة بجانب الأسماء نسخة مبسّطة منها في lib/badges.js: تغيير أحدهما يستلزم الآخر.
const gradient = (id, stops, angle = 'x1="0" y1="0" x2="0" y2="1"') =>
  `<linearGradient id="${id}" ${angle}>${stops.map(([at, color]) => `<stop offset="${at}" stop-color="${color}"/>`).join("")}</linearGradient>`;

/** حافة متموّجة: رؤوس بالتناوب بين نصفي القطر، وزواياها تُدوَّر بسُمك الخط. */
function seal(points, outer, inner) {
  const at = (i) => {
    const angle = Math.PI * i / points - Math.PI / 2;
    const radius = i % 2 ? inner : outer;
    return `${(32 + radius * Math.cos(angle)).toFixed(2)} ${(32 + radius * Math.sin(angle)).toFixed(2)}`;
  };
  return `M${Array.from({ length: points * 2 }, (_, i) => at(i)).join("L")}Z`;
}

const finger = (x, y) => `<rect x="${x - 3.1}" y="${y - 4.3}" width="6.2" height="8.6" rx="3.1" transform="rotate(45 ${x} ${y})"/>`;

const ART = {
  supporter: {
    back: "#f9e9d8",
    defs: gradient("artHands", [[0, "#f2b950"], [0.55, "#dd9a35"], [1, "#bd7420"]]),
    // الحدود بلون الخلفية: تفصل اليدين والأصابع دون رسم ثانٍ
    body: `<g fill="url(#artHands)" stroke="#f9e9d8" stroke-width="1.7" stroke-linejoin="round" stroke-linecap="round">
      <path d="M33 18.2C26.5 11.2 14 12.6 10.2 20.6c-2.6 5.6-.9 11.6 4.3 16.9l6.2-4.3L36 49.2c2.2 1.2 4.9-.2 5.1-2.7 2.4.5 4.5-1.3 4.4-3.9 2.5.2 4.5-2 4-4.6l.5-.5c5.2-5.3 6.4-11.3 3.8-16.900C50 12.6 39.5 11.2 33 18.200z"/>
      <path fill="none" d="m33 18.2-9.3 8.200c-3.1 3.1.9 7.8 4.5 5.100l7.5-6.2 14 12.900M37.2 34.400l8 7.800M33.2 39l7.6 7.2"/>
      ${finger(18.4, 37.4)}${finger(23, 41.9)}${finger(27.6, 46.3)}${finger(32, 50.3)}</g>`
  },
  verified: {
    back: "#d9e8f9",
    defs: gradient("artSeal", [[0, "#2fa8f5"], [1, "#1766ea"]], 'x1="0" y1="0" x2="1" y2="1"'),
    body: `<path d="${seal(14, 21.5, 18.8)}" fill="url(#artSeal)" stroke="#4db2f7" stroke-width="2.4" stroke-linejoin="round"/>
      <path d="m23.8 32.8 5.6 5.600L40.6 26" fill="none" stroke="#fff" stroke-width="4.6" stroke-linecap="round" stroke-linejoin="round"/>`
  },
  pro: {
    back: "#f7e1e0",
    defs: gradient("artCrown", [[0, "#f6cd52"], [0.6, "#dfa026"], [1, "#b97a14"]]),
    body: `<g stroke="#a86a10" stroke-width=".9" stroke-linejoin="round">
      <path fill="#c98a1c" d="M20.5 22.5 29 36h6l8.5-13.500L48 38H16z"/><circle cx="20.5" cy="22" r="2.2" fill="#dfa026"/><circle cx="43.5" cy="22" r="2.2" fill="#dfa026"/>
      <path fill="url(#artCrown)" d="M11 24.500c3.5 6 7.8 10 11.5 10S29.5 27 32 18c2.5 9 5.8 16.5 9.5 16.500s8-4 11.5-10L49.3 47.500c-4.6 2.7-30 2.7-34.6 0z"/>
      <ellipse cx="32" cy="46.8" rx="16" ry="2.7" fill="#8f5a0c"/>
      <path fill="none" stroke="#f9dd85" stroke-width="1.5" stroke-linecap="round" d="M14.8 40.300c6 2.3 28.4 2.3 34.4 0"/>
      <circle cx="32" cy="16.3" r="3" fill="#f0bd3e"/><circle cx="10.7" cy="22.8" r="2.8" fill="#f0bd3e"/><circle cx="53.3" cy="22.8" r="2.8" fill="#f0bd3e"/></g>`
  }
};

/** للزينة: اسم الشارة مكتوب تحتها. */
export const planArt = (tier) => `<svg class="plan-art" viewBox="0 0 64 64" aria-hidden="true"><defs>${ART[tier].defs}</defs><circle cx="32" cy="32" r="32" fill="${ART[tier].back}"/>${ART[tier].body}</svg>`;
