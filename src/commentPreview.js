// أفضل 3 تعليقات داخل بطاقة المقطع في الرئيسية، وحقل "علّق" بسطر واحد. لا نافذة: القائمة الكاملة والصورة من زر "تعليقات" (commentsSheet.js).
import { commentHtml } from "./commentsSheet.js";
import { commentMessage, COMMENT_ERRORS, MAX_COMMENT, MAX_MENTIONS, mentionsIn } from "./lib/clipComments.js";
import { attachMentions } from "./mentionBox.js";

/**
 * api: createClipCommentsApi. counts: createCommentCounts، ومنه المعاينة التي وصلت مع أعداد الخلاصة: لا طلب لكل بطاقة.
 * onReport كما في createCommentsSheet. onSent(): أُرسل تعليق.
 */
export function createCommentPreview({ clipId, api, counts, toast, getName, onReport, onSent }) {
  const el = document.createElement("div");
  el.className = "comment-preview";
  el.hidden = true;
  el.innerHTML = `
    <ul data-preview="list" aria-label="من التعليقات"></ul>
    <button class="preview-open" data-preview="open" type="button" aria-expanded="false">علّق</button>
    <form class="preview-form" data-preview="form" novalidate hidden>
      <ul class="comments-people" data-preview="people" role="listbox" aria-label="اقتراحات الإشارة" hidden></ul>
      <input data-preview="text" type="text" dir="auto" maxlength="${MAX_COMMENT}" placeholder="اكتب تعليقاً... @ للإشارة" aria-label="تعليق على المقطع" autocomplete="off" enterkeyhint="send" />
      <button class="comments-send" data-preview="send" type="submit" disabled>إرسال</button>
    </form>
    <p class="comments-error" data-preview="error" role="alert"></p>`;
  const part = Object.fromEntries([...el.querySelectorAll("[data-preview]")].map(element => [element.dataset.preview, element]));
  const images = new Map();
  let painted = null;
  let draftId = null;
  let sending = false;
  const people = attachMentions({ input: part.text, list: part.people, suggest: (prefix) => api.suggest(clipId, prefix) });

  function render() {
    el.hidden = false;
    const html = counts.best(clipId).map(comment => commentHtml(comment, images.get(comment.id))).join("");
    // إعادة رسم بلا جديد لا تلمس القائمة: لا يضيع تركيز ولا "تأكيد الحذف"
    if (html === painted) return;
    painted = html;
    part.list.innerHTML = html;
    part.list.hidden = !html;
  }
  function showDraft() {
    const length = [...part.text.value.trim()].length;
    const many = mentionsIn(part.text.value).length > MAX_MENTIONS;
    part.error.textContent = many ? COMMENT_ERRORS.too_many_mentions : "";
    part.send.disabled = sending || many || !length || length > MAX_COMMENT;
  }
  function toggle(open) {
    part.form.hidden = !open;
    part.open.hidden = open;
    part.open.setAttribute("aria-expanded", String(open));
    (open ? part.text : part.open).focus({ preventScroll: true });
  }

  part.open.addEventListener("click", () => toggle(true));
  part.text.addEventListener("input", () => {
    draftId = null;
    showDraft();
  });
  part.text.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    event.stopPropagation();
    // الاقتراحات أولاً، ثم الحقل. ما كُتب يبقى
    if (!people.hide()) toggle(false);
  });
  part.form.addEventListener("submit", async (event) => {
    event.preventDefault();
    event.stopPropagation();
    if (part.send.disabled) return;
    const body = part.text.value.trim();
    // المعرّف نفسه حتى ينجح الإرسال أو يتغير النص
    draftId ??= crypto.randomUUID();
    sending = true;
    people.hide();
    showDraft();
    part.send.setAttribute("aria-busy", "true");
    try {
      const saved = await api.add(clipId, draftId, body);
      draftId = null;
      if (part.text.value.trim() === body) part.text.value = "";
      counts.add(clipId, 1, { ...saved, author_key: null, author_name: getName(), is_mine: true, body });
      onSent();
    } catch (error) {
      sending = false;
      showDraft();
      part.error.textContent = commentMessage(error);
      return;
    } finally { part.send.removeAttribute("aria-busy"); }
    sending = false;
    showDraft();
  });
  part.list.addEventListener("click", async (event) => {
    // الاسم والإشارة روابط ينفّذها معالج app.js
    const button = event.target.closest("[data-comment-act]");
    if (!button || button.disabled) return;
    const comment = counts.best(clipId).find(({ id }) => id === button.closest("[data-comment]").dataset.comment);
    const act = button.dataset.commentAct;
    if (act === "report") return onReport(comment, () => counts.add(clipId, -1));
    if (act === "remove" && button.dataset.sure !== "true") {
      button.dataset.sure = "true";
      button.textContent = "تأكيد الحذف";
      return;
    }
    button.disabled = true;
    try {
      if (act === "image") {
        images.set(comment.id, URL.createObjectURL(await api.image(comment.image_path)));
        return render();
      }
      await api.remove(comment.id).catch((error) => { if (error.code !== "comment_not_found") throw error; });
      counts.add(clipId, -1);
      part.open.focus({ preventScroll: true });
    } catch (error) {
      painted = null;
      render();
      toast(commentMessage(error));
    }
  });
  return { el, render };
}
