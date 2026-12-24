import { esc } from "./text.js";

export function parseMedia(url) {
  if (!url) return "";
  try {
    const u = new URL(url);
    if (!["https:", "http:"].includes(u.protocol)) return "";
    const yt = u.hostname.includes("youtu.be")
      ? u.pathname.slice(1)
      : u.searchParams.get("v");
    if (u.hostname.includes("youtube.com") && u.pathname.includes("/shorts/")) {
      const id = u.pathname.split("/shorts/")[1]?.split("/")[0];
      if (id) return `<div class="media-box"><iframe src="https://www.youtube.com/embed/${esc(id)}" allowfullscreen loading="lazy"></iframe></div>`;
    }
    if (yt) {
      return `<div class="media-box"><iframe src="https://www.youtube.com/embed/${esc(yt)}" allowfullscreen loading="lazy"></iframe></div>`;
    }
    if (/\.(mp4|webm|ogg)(\?|$)/i.test(u.pathname)) {
      return `<div class="media-box"><video src="${esc(u.href)}" controls playsinline preload="metadata"></video></div>`;
    }
    return `<div class="media-box"><img src="${esc(u.href)}" alt="مرفق" loading="lazy" onerror="this.parentElement.style.display='none'" /></div>`;
  } catch { return ""; }
}
