export const esc = (s = "") => String(s).replace(/[&<>"']/g, m => (
  { "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;" }[m]
));

export const hasText = (v) => typeof v === "string" && v.trim() !== "";
