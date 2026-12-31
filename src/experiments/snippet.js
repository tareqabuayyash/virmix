// فحص كود بطاقة منسوخة قبل نقلها إلى الموقع. نصي فقط: لا يُنفَّذ الكود هنا.
export const idsOf = (html) => [...html.matchAll(/\sid\s*=\s*["']?([^"'\s>]+)/gi)].map(([, id]) => id);

/** يعيد قائمة ملاحظات. فارغة: لا مشكلة معروفة. siteIds: معرّفات صفحة الموقع. */
export function checkSnippet({ html, css }, siteIds) {
  const issues = [];
  const ids = idsOf(html);
  const repeated = [...new Set(ids.filter((id, i) => ids.indexOf(id) !== i))];
  const clashing = [...new Set(ids.filter(id => siteIds.includes(id)))];
  if (repeated.length) issues.push(`معرّفات مكررة داخل الكرت: ${repeated.join("، ")}`);
  if (clashing.length) issues.push(`معرّفات مستخدمة في الموقع: ${clashing.join("، ")}`);
  const text = html.replace(/<(style|script)\b[^]*?<\/\1>/gi, " ").replace(/<[^>]*>/g, " ");
  const numbers = [...new Set(text.match(/[\d٠-٩][\d٠-٩.,٬٫]*\s?(?:[KMB]\b|ألف|مليون)?/g) ?? [])].map(each => each.trim());
  if (numbers.length) issues.push(`أرقام ثابتة في النص، اربطها ببيانات حقيقية أو احذفها: ${numbers.join("، ")}`);
  if (/<script\b|\son\w+\s*=/i.test(html)) issues.push("فيه JavaScript: لا يعمل في المعاينة، وراجعه قبل النقل");
  if (/https?:\/\/|@import/i.test(html.replace(/xmlns(:\w+)?="[^"]*"/g, "") + css.replace(/\/\*[^]*?\*\//g, ""))) issues.push("يطلب ملفات من مواقع أخرى");
  // قاعدة على وسم عام تغيّر الموقع كله بعد النقل
  const broad = [...new Set([...css.replace(/\/\*[^]*?\*\//g, "").matchAll(/(?:^|[},])\s*(\*|html|body|button|a|p|div|span|input|svg|h[1-6])\s*(?=[{,:])/gi)].map(([, tag]) => tag))];
  if (broad.length) issues.push(`قواعد CSS على وسوم عامة تمس بقية الصفحة: ${broad.join("، ")}`);
  return issues;
}

/** صفحة المعاينة. الإطار sandbox يمنع التنفيذ، وCSP يمنع الشبكة. */
export const previewDocument = ({ html, css }) => `<!DOCTYPE html><html lang="ar" dir="rtl"><head><meta charset="UTF-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:"><style>body{display:grid;place-items:center;min-height:100vh;margin:0;padding:16px;box-sizing:border-box;font-family:system-ui,sans-serif}</style><style>${css.replace(/<\/style/gi, "<\\/style")}</style></head><body>${html}</body></html>`;
