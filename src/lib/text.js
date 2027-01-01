export const esc = (s = "") => String(s).replace(/[&<>"']/g, m => (
  { "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;" }[m]
));

/** حجم ملف للقراءة. دون ميغابايت يُكتب بالكيلوبايت، فلا يظهر "0.0 ميغابايت" لصورة صغيرة. */
export function fileSize(bytes) {
  if (!(bytes > 0)) return "";
  const kilobytes = Math.max(1, Math.round(bytes / 1024));
  return kilobytes < 1024 ? `${kilobytes} كيلوبايت` : `${(bytes / 1024 / 1024).toFixed(1)} ميغابايت`;
}

export const hasText = (v) => typeof v === "string" && v.trim() !== "";
