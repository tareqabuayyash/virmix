// سياسة أمان المحتوى. تُكتب في الصفحة وقت البناء (vite.config.js) لأن GitHub Pages لا يسمح بترويسات خاصة.
// ما لا تقبله وسوم meta: frame-ancestors وX-Content-Type-Options. مكانهما ترويسات مزوّد أمام الموقع.

/** config وmixcut: من lib/config.js، أو null حين لا تُضبط الإعدادات. */
export function contentPolicy(config, mixcut) {
  const api = config && new URL(config.url).origin;
  // نطاقا الرفع والبث كما تطلبهما وثائق Cloudflare Stream
  const stream = mixcut ? [`https://${mixcut.cdnHost}`, "https://*.cloudflarestream.com", "https://*.videodelivery.net"] : [];
  const rules = {
    "default-src": ["'self'"],
    // لا سكربت داخل الصفحة ولا من موقع آخر: نص المستخدم لا يُنفَّذ ولو أفلت من التهريب
    "script-src": ["'self'"],
    "style-src": ["'self'"],
    "style-src-attr": ["'unsafe-inline'"],
    // https: لصور المنشورات الخارجية التي يطلب القارئ عرضها
    "img-src": ["'self'", "data:", "blob:", "https:"],
    "media-src": ["'self'", "blob:", "https:"],
    "font-src": ["'self'", "data:"],
    "connect-src": ["'self'", api, ...stream],
    "frame-src": ["https://www.youtube.com"],
    // hls.js يعمل من blob
    "worker-src": ["'self'", "blob:"],
    "object-src": ["'none'"],
    "base-uri": ["'none'"],
    "form-action": ["'self'"]
  };
  return Object.entries(rules).map(([name, values]) => [name, ...new Set(values.filter(Boolean))].join(" ")).join("; ");
}
