// زر نسخ الرابط في الزاوية العلوية اليسرى لكل بطاقة: منشور أو صورة أو مقطع. الشكل في home.css.
import { esc } from "./lib/text.js";

const DONE_MS = 1800;
const LINK = "M10 14a4 4 0 0 0 6 .4l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-6-.4l-3 3a4 4 0 0 0 5.7 5.7l1-1";
const CHECK = "M5 12.5l4.5 4.5L19 7.5";

/** kind: clip أو post. id: كما يفهمه getLink. */
export const copyLinkHtml = (kind, id) => `<button class="copy-link" data-copy-link="${esc(kind)}" data-copy-id="${esc(id)}" type="button" aria-label="${kind === "clip" ? "نسخ رابط المقطع" : "نسخ رابط المنشور"}"><svg viewBox="0 0 24 24" aria-hidden="true"><path class="copy-idle" d="${LINK}"/><path class="copy-done" d="${CHECK}"/></svg></button>`;

/** Clipboard API ترفض خارج HTTPS أو في متصفح داخل تطبيق، فيُنسخ من حقل مؤقت. يعيد true إن نجح أحدهما. */
export async function copyText(text, { clipboard = globalThis.navigator?.clipboard, doc = document } = {}) {
  try {
    await clipboard.writeText(text);
    return true;
  } catch { /* الطريقة الثانية */ }
  const held = doc.activeElement;
  const field = doc.createElement("textarea");
  field.value = text;
  field.readOnly = true;
  field.className = "copy-field";
  field.setAttribute("aria-hidden", "true");
  doc.body.append(field);
  try {
    field.select();
    field.setSelectionRange(0, text.length);
    return doc.execCommand("copy");
  } catch {
    return false;
  } finally {
    field.remove();
    held?.focus?.({ preventScroll: true });
  }
}

/** getLink(kind, id): { url }، أو { reason } حين لا رابط يفتحه غير صاحب المنشور. */
export function initCopyLinks({ getLink, toast, copy = copyText, doc = document }) {
  doc.addEventListener("click", async ({ target }) => {
    const button = target.closest?.("[data-copy-link]");
    if (!button) return;
    const { url, reason } = getLink(button.dataset.copyLink, button.dataset.copyId);
    if (!url) return toast(reason);
    if (!await copy(url)) return toast("منع المتصفح النسخ. حاول مرة أخرى");
    button.classList.add("copied");
    // ضغطة ثانية أثناء ظهور العلامة تمدّها
    const turn = String(Number(button.dataset.turn ?? 0) + 1);
    button.dataset.turn = turn;
    setTimeout(() => { if (button.dataset.turn === turn) button.classList.remove("copied"); }, DONE_MS);
    toast("نُسخ الرابط");
  });
}
