// لوحة تعليقات المقطع: واحدة للخلاصة والملف وعرض MixCut. الشكل في comments.css.
import { badges } from "./lib/badges.js";
import { prepareCommentImage, PHOTO_TYPES, safeAvatarUrl } from "./lib/avatar.js";
import { commentMessage, commentParts, COMMENT_ERRORS, COMMENTS_PAGE, MAX_COMMENT, MAX_MENTIONS, mentionAt, mentionsIn } from "./lib/clipComments.js";
import { esc } from "./lib/text.js";
import { paintLoadedAvatar } from "./onboarding.js";

const NO_NAME = "مستخدم";
const SUGGEST_MS = 200;
const lengthOf = (text) => [...text.trim()].length;
const letterOf = (name) => [...name][0].toUpperCase();
const formatTime = (iso) => new Date(iso).toLocaleString("ar", { dateStyle: "short", timeStyle: "short" });
const icon = (path) => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${path}"/></svg>`;
const profileLink = (key, text, kind) => `<a class="${kind}" href="./?u=${esc(key)}" data-profile-key="${esc(key)}">${text}</a>`;

/** image: رابط blob لصورة طلب القارئ إظهارها. author_key = null: تعليق أُرسل للتو، ومفتاح صاحبه يصل مع القراءة التالية. */
export function commentHtml({ id, author_key: key, author_name: author, is_mine: mine, body, image_path: path, mentions, created_at: at }, image = null) {
  const name = author?.trim() || NO_NAME;
  const text = commentParts(body, mentions).map(({ text: words, handle, key: to }) => {
    if (!handle) return esc(words);
    // العلامة @ تبقى يسار الاسم اللاتيني داخل نص عربي
    const word = `<bdi dir="ltr">${esc(words)}</bdi>`;
    return to ? profileLink(to, word, "comment-mention") : word;
  }).join("");
  return `<li class="comment" data-comment="${esc(id)}">
      <div class="comment-head">${key ? profileLink(key, `<bdi>${esc(name)}</bdi>`, "comment-author") + badges.slot(key) : `<span class="comment-author"><bdi>${esc(name)}</bdi></span>`}<time datetime="${esc(at)}">${esc(formatTime(at))}</time>
        <button class="comment-act" data-comment-act="${mine ? "remove" : "report"}" type="button">${mine ? "حذف" : "إبلاغ"}</button></div>
      ${text ? `<p dir="auto">${text}</p>` : ""}
      ${image ? `<img src="${esc(image)}" alt="صورة في تعليق ${esc(name)}" />` : path ? '<button class="comment-show" data-comment-act="image" type="button">إظهار الصورة</button>' : ""}
    </li>`;
}

const MARKUP = `
  <div class="comments-head">
    <h2 id="commentsTitle">التعليقات</h2>
    <button class="comments-icon" data-part="close" type="button" aria-label="إغلاق">${icon("M6 6l12 12M18 6 6 18")}</button>
  </div>
  <div class="comments-log" data-part="log" tabindex="0" role="region" aria-label="قائمة التعليقات">
    <p class="comments-note" data-part="note" role="status"></p>
    <ul data-part="list"></ul>
    <button class="comments-more" data-part="more" type="button" hidden>عرض تعليقات أقدم</button>
  </div>
  <form class="comments-form" data-part="form" novalidate>
    <ul class="comments-people" data-part="people" id="commentPeople" role="listbox" aria-label="اقتراحات الإشارة" hidden></ul>
    <p class="comments-error" data-part="error" role="alert"></p>
    <div class="comments-photo" data-part="photo" hidden>
      <img data-part="preview" alt="معاينة الصورة" />
      <span data-part="photoNote" role="status"></span>
      <button class="comments-icon" data-part="detach" type="button" aria-label="إزالة الصورة">${icon("M6 6l12 12M18 6 6 18")}</button>
    </div>
    <div class="comments-row">
      <label class="comments-attach"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 4h14a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1M4 16l5-5 5 5 2-2 4 4"/><circle cx="15.5" cy="8.5" r="1.5"/></svg><input data-part="file" type="file" accept="${PHOTO_TYPES}" aria-label="إرفاق صورة" /></label>
      <input data-part="text" type="text" dir="auto" maxlength="${MAX_COMMENT}" placeholder="اكتب تعليقاً... @ للإشارة" aria-label="تعليق على المقطع" autocomplete="off" enterkeyhint="send"
        role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="commentPeople" />
      <button class="comments-send" data-part="send" type="submit">إرسال</button>
    </div>
    <p class="comments-count" data-part="count" dir="ltr" aria-hidden="true"></p>
  </form>`;

/**
 * getName: اسم صاحب الحساب. onReport(comment, done): نافذة الإبلاغ، وdone(author_key أو null) بعد نجاحها لإخفائه.
 * onCount(clipId, change): تعليق أُضيف أو حُذف.
 */
export function createCommentsSheet({ toast, getName, onReport, onCount }) {
  let dialog = null;
  let part = null;
  let api = null;
  let clipId = null;
  let comments = [];
  let images = new Map();
  let photo = null;
  let draftId = null;
  let sending = false;
  let people = [];
  let picked = -1;
  let asking = null;
  // رد سبق إغلاق اللوحة أو فتحها لمقطع آخر يُهمل
  let turn = 0;

  function build() {
    dialog = document.createElement("dialog");
    dialog.className = "comments-sheet";
    dialog.dir = "rtl";
    dialog.setAttribute("aria-labelledby", "commentsTitle");
    dialog.innerHTML = MARKUP;
    document.body.append(dialog);
    part = Object.fromEntries([...dialog.querySelectorAll("[data-part]")].map(element => [element.dataset.part, element]));

    part.close.addEventListener("click", () => dialog.close());
    dialog.addEventListener("click", ({ target }) => { if (target === dialog) dialog.close(); });
    // Escape يغلق الاقتراحات أولاً
    dialog.addEventListener("cancel", (event) => {
      if (event.target !== dialog || part.people.hidden) return;
      event.preventDefault();
      hidePeople();
    });
    dialog.addEventListener("close", reset);
    part.more.addEventListener("click", () => read(comments.at(-1)));
    part.list.addEventListener("click", onListClick);
    part.form.addEventListener("submit", (event) => {
      event.preventDefault();
      submit();
    });
    part.text.addEventListener("input", () => {
      draftId = null;
      showDraft();
      suggest();
    });
    part.text.addEventListener("keydown", onKey);
    part.text.addEventListener("blur", () => setTimeout(hidePeople, 150));
    // الضغط لا يأخذ التركيز من الحقل، فلا تُغلق لوحة المفاتيح
    part.people.addEventListener("pointerdown", (event) => event.preventDefault());
    part.people.addEventListener("click", ({ target }) => {
      const row = target.closest("[data-person]");
      if (row) choose(Number(row.dataset.person));
    });
    part.file.addEventListener("change", attach);
    part.detach.addEventListener("click", () => {
      // قد تكون رُفعت في محاولة فشل إرسالها
      if (draftId) api.discard(clipId, draftId);
      draftId = null;
      dropPhoto();
      showDraft();
      part.text.focus();
    });
  }

  function dropPhoto() {
    if (photo) URL.revokeObjectURL(photo.url);
    photo = null;
    part.photo.hidden = true;
    part.preview.removeAttribute("src");
    part.photoNote.textContent = "";
    part.file.value = "";
  }

  function reset() {
    turn++;
    for (const url of images.values()) URL.revokeObjectURL(url);
    images = new Map();
    comments = [];
    dropPhoto();
    hidePeople();
    draftId = null;
    sending = false;
    part.text.value = "";
    part.list.replaceChildren();
    part.error.textContent = "";
    part.more.hidden = true;
  }

  function paint() {
    part.list.innerHTML = comments.map(comment => commentHtml(comment, images.get(comment.id))).join("");
    part.note.textContent = comments.length ? "" : "لا تعليقات بعد. كن أول من يعلّق.";
  }

  function showDraft() {
    const length = lengthOf(part.text.value);
    const many = mentionsIn(part.text.value).length > MAX_MENTIONS;
    part.count.textContent = length > MAX_COMMENT - 60 ? `${length} / ${MAX_COMMENT}` : "";
    part.error.textContent = many ? COMMENT_ERRORS.too_many_mentions : "";
    part.send.disabled = sending || many || length > MAX_COMMENT || (!length && !photo);
  }

  async function read(after = null) {
    const current = after ? turn : ++turn;
    if (!comments.length) part.note.textContent = "جارٍ تحميل التعليقات…";
    part.more.disabled = true;
    try {
      const page = await api.page(clipId, after);
      if (current !== turn) return;
      const known = new Set(comments.map(({ id }) => id));
      comments = [...comments, ...page.filter(({ id }) => !known.has(id))];
      part.more.hidden = page.length < COMMENTS_PAGE;
      paint();
    } catch (error) {
      if (current === turn) part.note.textContent = commentMessage(error);
    } finally { part.more.disabled = false; }
  }

  async function attach() {
    const [file] = part.file.files;
    if (!file) return;
    const current = turn;
    const clip = clipId;
    dropPhoto();
    draftId = null;
    part.photo.hidden = false;
    part.photoNote.textContent = "جارٍ تجهيز الصورة…";
    try {
      const blob = await prepareCommentImage(file);
      if (clip !== clipId || !dialog.open) return;
      photo = { blob, url: URL.createObjectURL(blob) };
      part.preview.src = photo.url;
      part.photoNote.textContent = `جاهزة (${Math.max(1, Math.round(blob.size / 1024))} كيلوبايت)`;
      showDraft();
    } catch (error) {
      if (current !== turn) return;
      dropPhoto();
      showDraft();
      part.error.textContent = COMMENT_ERRORS[error.code] ?? COMMENT_ERRORS.avatar_unreadable;
    }
  }

  async function submit() {
    const body = part.text.value.trim();
    if (sending || part.send.disabled) return;
    const [clip, sent, current] = [clipId, photo, turn];
    // المعرّف نفسه حتى ينجح الإرسال أو يتغير المحتوى
    draftId ??= crypto.randomUUID();
    sending = true;
    hidePeople();
    showDraft();
    part.send.setAttribute("aria-busy", "true");
    part.file.disabled = part.detach.disabled = true;
    try {
      const saved = await api.add(clip, draftId, body, sent?.blob);
      onCount(clip, 1);
      if (current !== turn) return;
      // تظهر صورتك من النسخة المحلية دون تنزيلها
      if (sent) images.set(saved.id, URL.createObjectURL(sent.blob));
      comments = [{ ...saved, author_key: null, author_name: getName(), is_mine: true, body }, ...comments.filter(({ id }) => id !== saved.id)];
      draftId = null;
      part.text.value = "";
      dropPhoto();
      paint();
      part.log.scrollTop = 0;
      sending = false;
      showDraft();
    } catch (error) {
      // ما كُتب والصورة يبقيان
      sending = false;
      if (current !== turn) return toast(commentMessage(error));
      showDraft();
      part.error.textContent = commentMessage(error);
    } finally {
      part.send.removeAttribute("aria-busy");
      part.file.disabled = part.detach.disabled = false;
    }
  }

  function drop(matches) {
    const kept = comments.filter(comment => !matches(comment));
    const gone = comments.length - kept.length;
    if (!gone) return;
    comments = kept;
    onCount(clipId, -gone);
    paint();
  }

  async function onListClick(event) {
    const link = event.target.closest("[data-profile-key]");
    if (link) {
      // فوق عرض MixCut: انتقال كامل، فلا يبقى العرض خلف الملف. في الصفحة ينفّذه معالج app.js
      if (document.querySelector(".mixcut-view[open]")) {
        event.preventDefault();
        event.stopPropagation();
        return location.assign(link.href);
      }
      return dialog.close();
    }
    const button = event.target.closest("[data-comment-act]");
    if (!button || button.disabled) return;
    const comment = comments.find(({ id }) => id === button.closest("[data-comment]").dataset.comment);
    const current = turn;
    if (button.dataset.commentAct === "report") {
      return onReport(comment, ({ blocked }) => drop(({ id, author_key: key }) => id === comment.id || (blocked && key === comment.author_key)));
    }
    if (button.dataset.commentAct === "remove" && button.dataset.sure !== "true") {
      // ضغطة ثانية تؤكد، فلا يُحذف تعليق بلمسة خاطئة
      button.dataset.sure = "true";
      button.textContent = "تأكيد الحذف";
      return;
    }
    button.disabled = true;
    try {
      if (button.dataset.commentAct === "image") {
        const blob = await api.image(comment.image_path);
        if (current !== turn) return;
        images.set(comment.id, URL.createObjectURL(blob));
        return paint();
      }
      // حُذف من جهاز آخر: النتيجة المطلوبة نفسها
      await api.remove(comment.id).catch((error) => { if (error.code !== "comment_not_found") throw error; });
      if (current !== turn) return onCount(clipId, 0);
      drop(({ id }) => id === comment.id);
      part.text.focus({ preventScroll: true });
    } catch (error) {
      if (current === turn) paint();
      toast(commentMessage(error));
    }
  }

  // ---------- اقتراحات الإشارة ----------

  function hidePeople() {
    clearTimeout(asking);
    people = [];
    picked = -1;
    part.people.hidden = true;
    part.text.setAttribute("aria-expanded", "false");
    part.text.removeAttribute("aria-activedescendant");
  }
  function showPicked() {
    [...part.people.children].forEach((row, i) => { row.setAttribute("aria-selected", String(i === picked)); });
    part.text.setAttribute("aria-activedescendant", `commentPerson${picked}`);
    part.people.children[picked]?.scrollIntoView({ block: "nearest" });
  }
  function suggest() {
    clearTimeout(asking);
    const word = mentionAt(part.text.value, part.text.selectionStart);
    if (!word) return hidePeople();
    asking = setTimeout(async () => {
      const current = turn;
      const rows = await api.suggest(clipId, word.prefix).catch(() => []);
      const now = mentionAt(part.text.value, part.text.selectionStart);
      if (current !== turn || now?.prefix !== word.prefix) return;
      // من أُشير إليه في التعليق لا يُقترح ثانية
      const used = mentionsIn(part.text.value.slice(0, now.start) + part.text.value.slice(now.start + now.prefix.length + 1));
      people = rows.filter(({ username }) => !used.includes(username));
      if (!people.length) return hidePeople();
      part.people.innerHTML = people.map(({ username, display_name: name }, i) => `<li id="commentPerson${i}" data-person="${i}" role="option" aria-selected="false">
          <span class="mini-ava" aria-hidden="true">${esc(letterOf(name?.trim() || NO_NAME))}</span><span><bdi>${esc(name?.trim() || NO_NAME)}</bdi><small dir="ltr">@${esc(username)}</small></span></li>`).join("");
      people.forEach(({ avatar_url: url, display_name: name }, i) => {
        if (safeAvatarUrl(url)) paintLoadedAvatar(part.people.children[i].querySelector(".mini-ava"), safeAvatarUrl(url), letterOf(name?.trim() || NO_NAME));
      });
      part.people.hidden = false;
      part.text.setAttribute("aria-expanded", "true");
      picked = 0;
      showPicked();
    }, SUGGEST_MS);
  }
  function choose(index) {
    const { value, selectionStart } = part.text;
    const word = mentionAt(value, selectionStart);
    if (!word || !people[index]) return hidePeople();
    const before = `${value.slice(0, word.start)}@${people[index].username} `;
    part.text.value = before + value.slice(selectionStart).replace(/^ /, "");
    part.text.focus();
    part.text.setSelectionRange(before.length, before.length);
    draftId = null;
    hidePeople();
    showDraft();
  }
  function onKey(event) {
    if (part.people.hidden || event.isComposing) return;
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (step) picked = (picked + step + people.length) % people.length;
    else if (event.key === "Enter" || event.key === "Tab") choose(picked);
    else return;
    event.preventDefault();
    if (step) showPicked();
  }

  return {
    /** null عند الخروج: لا يبقى تعليق أو مسودة من الحساب السابق. */
    setApi(next) {
      api = next;
      if (dialog?.open) dialog.close();
    },
    open(id) {
      if (!api) return;
      if (!dialog) build();
      if (dialog.open) dialog.close();
      reset();
      clipId = id;
      showDraft();
      dialog.showModal();
      // لا تُفتح لوحة المفاتيح قبل أن يطلبها القارئ
      part.log.focus({ preventScroll: true });
      read();
    }
  };
}
