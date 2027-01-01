// شريط الإعجاب والتعليق على منشور عام: منشورات المجتمع، ومنشوراتك العامة. التعليق نص فقط: لا رابط يُفتح ولا صورة تُحمَّل.
import { COMMENTS_PAGE, INTERACTION_ERRORS, MAX_COMMENT } from "./lib/interactions.js";
import { esc } from "./lib/text.js";
import { createLike } from "./mixcut/core.js";

const NO_NAME = "مستخدم";
const lengthOf = (text) => [...text.trim()].length;
const formatTime = (iso) => new Date(iso).toLocaleString("ar", { dateStyle: "short", timeStyle: "short" });

export function commentHtml({ id, author_id: authorId, author_name: name, body, created_at: at }, userId) {
  const own = authorId === userId;
  return `<li class="c-item" data-comment="${esc(id)}">
      <div class="ix-head"><strong><bdi>${esc(name?.trim() || NO_NAME)}</bdi></strong> <span class="muted">${esc(formatTime(at))}</span>
        <button class="link-btn" data-ix="${own ? "remove" : "report"}" type="button">${own ? "حذف" : "إبلاغ"}</button></div>
      <p dir="auto">${esc(body)}</p>
    </li>`;
}

/**
 * onReport(comment): نافذة الإبلاغ. onReady: عُرف أن الخادم يدعم التفاعل، فتُرسم منشوراتك العامة به.
 * getName: اسم صاحب الحساب لتعليق أُرسل للتو.
 */
export function createPostInteractions({ toast, getName, onReport, onReady }) {
  /** createInteractions للمسجّل، أو null. */
  let api = null;
  let userId = null;
  /** null: لم يُسأل الخادم بعد. false: قبل 20270112. */
  let ready = null;
  let asking = false;
  /** عنصر واحد لكل منشور يبقى بين مرات الرسم، فلا يضيع ما يُكتب فيه. */
  const bars = new Map();

  const messageOf = (error) => INTERACTION_ERRORS[error?.code] ?? INTERACTION_ERRORS.failed;

  function createBar(postId) {
    const el = document.createElement("div");
    el.className = "post-interactions";
    el.hidden = true;
    el.innerHTML = `
      <div class="post-actions">
        <button class="act-btn" data-act="like" data-ix="like" type="button" aria-pressed="false">إعجاب (0)</button>
        <button class="act-btn" data-act="commentToggle" data-ix="toggle" type="button" aria-expanded="false">تعليقات (0)</button>
        <span class="ix-extras"></span>
      </div>
      <p class="ix-failed" role="status" hidden><span class="muted">تعذّر تحميل الإعجابات والتعليقات.</span> <button class="btn sm ghost" data-ix="retry" type="button">إعادة المحاولة</button></p>
      <div class="comments">
        <form class="c-form" novalidate>
          <input type="text" maxlength="${MAX_COMMENT}" placeholder="اكتب تعليقاً..." aria-label="تعليق على المنشور" autocomplete="off" />
          <button class="btn sm" type="submit">إرسال</button>
        </form>
        <p class="ix-count muted" dir="ltr" aria-hidden="true"></p>
        <p class="ix-status muted" role="status"></p>
        <ul class="ix-list"></ul>
        <button class="btn sm ghost" data-ix="more" type="button" hidden>عرض تعليقات أقدم</button>
      </div>`;
    const $ = (selector) => el.querySelector(selector);
    const [likeButton, toggle, panel, input, send, status, list, more, failed, retry] =
      ['[data-ix="like"]', '[data-ix="toggle"]', ".comments", "input", '[type="submit"]', ".ix-status", ".ix-list", '[data-ix="more"]', ".ix-failed", '[data-ix="retry"]'].map($);
    const owner = api;
    const bar = { el, extras: $(".ix-extras"), loaded: false, comments: [] };
    let count = 0;
    let like = null;
    let draftId = null;
    // رد قراءة سبقت قراءة أحدث يُهمل
    let turn = 0;

    function showLike({ liked, count: likes }, error) {
      likeButton.textContent = `إعجاب (${likes})`;
      likeButton.classList.toggle("on", liked);
      likeButton.setAttribute("aria-pressed", String(liked));
      if (error) toast(messageOf(error));
    }
    function showCount() { toggle.textContent = `تعليقات (${count})`; }
    function showLength() {
      const length = lengthOf(input.value);
      $(".ix-count").textContent = length > MAX_COMMENT - 60 ? `${length} / ${MAX_COMMENT}` : "";
      send.disabled = !length || length > MAX_COMMENT;
    }
    function paint() {
      list.innerHTML = bar.comments.map(comment => commentHtml(comment, userId)).join("");
      if (bar.loaded) status.textContent = bar.comments.length ? "" : "لا تعليقات بعد. كن أول من يعلّق.";
    }

    async function read(after = null) {
      turn++;
      const current = turn;
      if (!bar.comments.length) status.textContent = "جارٍ تحميل التعليقات…";
      try {
        const page = await owner.comments(postId, after);
        if (current !== turn) return;
        const known = new Set(after ? bar.comments.map(({ id }) => id) : []);
        bar.comments = [...(after ? bar.comments : []), ...page.filter(({ id }) => !known.has(id))];
        bar.loaded = true;
        more.hidden = page.length < COMMENTS_PAGE;
        paint();
      } catch (error) {
        if (current === turn) status.textContent = messageOf(error);
      }
    }

    async function submit() {
      const body = input.value.trim();
      if (!body || lengthOf(body) > MAX_COMMENT || send.getAttribute("aria-busy") === "true") return;
      // المعرّف نفسه حتى ينجح الإرسال أو يتغير النص
      draftId ??= crypto.randomUUID();
      send.setAttribute("aria-busy", "true");
      status.textContent = "";
      try {
        const saved = await owner.addComment(postId, draftId, body);
        if (api !== owner) return;
        draftId = null;
        if (input.value.trim() === body) input.value = "";
        showLength();
        turn++;
        if (!bar.comments.some(({ id }) => id === saved.id)) {
          bar.comments = [{ ...saved, author_id: userId, author_name: getName(), body }, ...bar.comments];
          count++;
        }
        bar.loaded = true;
        showCount();
        paint();
      } catch (error) {
        // ما كُتب يبقى في الحقل
        status.textContent = messageOf(error);
      } finally {
        send.removeAttribute("aria-busy");
      }
    }

    bar.drop = (matches) => {
      const kept = bar.comments.filter(comment => !matches(comment));
      if (kept.length === bar.comments.length) return;
      count = Math.max(0, count - (bar.comments.length - kept.length));
      bar.comments = kept;
      showCount();
      paint();
    };
    async function remove(id, button) {
      // ضغطة ثانية تؤكد، فلا يُحذف تعليق بلمسة خاطئة
      if (button.dataset.sure !== "true") {
        button.dataset.sure = "true";
        button.textContent = "تأكيد الحذف";
        return;
      }
      button.disabled = true;
      try {
        await owner.removeComment(id);
        bar.drop(comment => comment.id === id);
        input.focus({ preventScroll: true });
      } catch (error) {
        paint();
        toast(messageOf(error));
      }
    }

    // الأزرار بأسماء أزرار المنشورات لتأخذ شكلها، ومعالج المنشورات في app.js لا يخصها. أزرار extras تصل إليه
    el.addEventListener("click", (event) => {
      const button = event.target.closest("[data-ix]");
      if (!button) return;
      event.stopPropagation();
      const id = button.closest("[data-comment]")?.dataset.comment;
      const act = button.dataset.ix;
      if (act === "like") like?.toggle();
      else if (act === "toggle") {
        const open = panel.classList.toggle("open");
        toggle.setAttribute("aria-expanded", String(open));
        if (open) read();
      } else if (act === "retry") {
        if (retry.getAttribute("aria-busy") === "true") return;
        retry.setAttribute("aria-busy", "true");
        // ما انقطع عن منشور انقطع عن جيرانه: سؤال واحد للجميع
        load([...bars.keys()]).finally(() => {
          retry.removeAttribute("aria-busy");
          // أول رد ناجح يعيد رسم الخلاصة، فيضيع التركيز
          if (document.activeElement === document.body && failed.hidden) likeButton.focus({ preventScroll: true });
        });
      } else if (act === "more") read(bar.comments.at(-1));
      else if (act === "remove") remove(id, button);
      else if (act === "report") onReport(bar.comments.find(comment => comment.id === id));
    });
    el.addEventListener("submit", (event) => {
      event.preventDefault();
      event.stopPropagation();
      submit();
    });
    input.addEventListener("input", () => {
      draftId = null;
      showLength();
    });

    /** لم تصل الأعداد بعد: لا يختفي الشريط بصمت، ولا يُعرض صفر كأنه حقيقي. ما وصل سابقاً يبقى. */
    bar.fail = () => {
      if (like) return;
      el.hidden = failed.hidden = false;
      likeButton.hidden = toggle.hidden = true;
    };
    bar.update = (row) => {
      el.hidden = !row;
      failed.hidden = true;
      likeButton.hidden = toggle.hidden = false;
      if (!row) return;
      count = row.comments_count;
      const initial = { liked: row.liked_by_me, count: row.likes_count };
      like = createLike(initial, (liked) => owner.setLike(postId, liked), showLike);
      showLike(initial);
      showCount();
    };
    showLength();
    return bar;
  }

  async function load(ids) {
    const current = api;
    try {
      const rows = new Map((await current.stats(ids)).map(row => [row.post_id, row]));
      if (api !== current) return;
      const first = ready !== true;
      ready = true;
      // منشور لم يعد للقارئ حق فيه: يختفي شريطه
      for (const id of ids) bars.get(id)?.update(rows.get(id) ?? null);
      if (first) onReady();
    } catch (error) {
      if (api !== current) return;
      if (error.code === "unavailable") ready = false;
      else {
        // منشوراتي العامة تسأل من جديد مع الرسم التالي
        asking = false;
        for (const id of ids) bars.get(id)?.fail();
      }
    }
  }

  return {
    /** null عند الخروج: لا يبقى تعليق أو مسودة من الحساب السابق. */
    setAccount(next, nextUserId = null) {
      api = next;
      userId = nextUserId;
      ready = null;
      asking = false;
      bars.clear();
    },
    /** هل يُعرض منشورك العام بتفاعل الخادم؟ أول سؤال يفحص الخادم مرة واحدة، ثم يستدعي onReady. */
    serves(postId) {
      if (!api || !postId) return false;
      if (ready === null && !asking) {
        asking = true;
        load([postId]);
      }
      return ready === true;
    },
    /** يملأ أماكن [data-interactions]. ما بداخل المكان من أزرار يُضاف إلى الشريط. */
    mount(root) {
      if (!api || ready === false) return;
      const fresh = [];
      for (const slot of root.querySelectorAll("[data-interactions]")) {
        const id = slot.dataset.interactions;
        if (!bars.has(id)) {
          bars.set(id, createBar(id));
          fresh.push(id);
        }
        const bar = bars.get(id);
        const focused = bar.el.contains(document.activeElement) ? document.activeElement : null;
        bar.extras.replaceChildren(...slot.childNodes);
        slot.replaceWith(bar.el);
        focused?.focus({ preventScroll: true });
      }
      if (fresh.length) load(fresh);
    },
    /** أعداد أحدث لما هو معروض. */
    refresh() { if (api && ready !== false && bars.size) load([...bars.keys()]); },
    /** بعد إبلاغ أو حظر: الخادم يحجبها من الآن. */
    drop(matches) { for (const bar of bars.values()) bar.drop(matches); }
  };
}
