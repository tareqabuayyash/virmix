// شريط التفاعل تحت المقطع: إعجاب على الخادم (mixcut_set_like الحالية)، وتعليق على هذا الجهاز، ومشاركة في الملف.
import { esc } from "./lib/text.js";
import { createLike } from "./mixcut/core.js";
import { messageOf } from "./mixcut/publisher.js";

const COMMENTS_KEY = "virmix_clip_comments_v1";
const MAX_COMMENT = 300;

/** لا جدول تعليقات على الخادم بعد، فتبقى على الجهاز كتعليقات المنشورات. يرمي إن امتلأت مساحة المتصفح. */
export function createClipComments(storage) {
  function read() {
    try {
      const data = JSON.parse(storage.getItem(COMMENTS_KEY));
      return data && typeof data === "object" && !Array.isArray(data) ? data : {};
    } catch { return {}; }
  }
  const list = (id) => (Array.isArray(read()[id]) ? read()[id] : []);
  return {
    list,
    add(id, { author, text }) {
      const clean = [...text.trim()].slice(0, MAX_COMMENT).join("");
      if (!clean) return;
      storage.setItem(COMMENTS_KEY, JSON.stringify({ ...read(), [id]: [...list(id), { author, text: clean }] }));
    }
  };
}

/**
 * preview(clip): { el, render } معاينة التعليقات، في بطاقة الرئيسية وحدها.
 * server: { ready, count(id), open(id) } لتعليقات الخادم (20270122). قبل ready، وللزائر: تعليقات هذا الجهاز.
 * setLike(id, liked) من واجهة MixCut. getName: اسم صاحب التعليق. signedIn: الإعجاب يحتاج حساباً. share(clip): لوحة المشاركة.
 */
export function createClipActions({ setLike, signedIn, storage, toast, getName, share, onComment = () => {}, server = null, preview = null }) {
  const comments = createClipComments(storage);
  /** حالة واحدة لكل مقطع، تشترك فيها بطاقتاه في الخلاصة والملف، وعرض MixCut. */
  const clips = new Map();

  function stateOf(clip) {
    if (!clips.has(clip.id)) {
      const entry = { liked: Boolean(clip.liked_by_me), count: clip.likes_count ?? 0, bars: new Set() };
      entry.like = createLike({ liked: entry.liked, count: entry.count }, (liked) => setLike(clip.id, liked), ({ liked, count }, error) => {
        Object.assign(entry, { liked, count });
        entry.bars.forEach(bar => bar.render(error));
        if (error) toast(messageOf(error));
      });
      clips.set(clip.id, entry);
    }
    return clips.get(clip.id);
  }

  /** عنصر جديد للشريط. لا يعيد رسم الخلاصة، فلا يتحرك المقطع من مكانه. home: بطاقة الرئيسية. */
  function createBar(clip, { home = false } = {}) {
    const entry = stateOf(clip);
    const el = document.createElement("div");
    el.className = "clip-bar";
    el.innerHTML = `
      <div class="post-actions">
        <button class="act-btn" data-act="like" type="button"></button>
        <button class="act-btn" data-act="commentToggle" type="button" aria-expanded="false"></button>
        <button class="act-btn" data-act="share" type="button" aria-haspopup="dialog">مشاركة</button>
      </div>
      <div class="comments">
        <div class="clip-comments"></div>
        <form class="c-form">
          <input type="text" maxlength="${MAX_COMMENT}" placeholder="اكتب تعليقاً..." aria-label="تعليق على المقطع" required />
          <button class="btn sm" type="submit">إرسال</button>
        </form>
        <p class="muted clip-comments-note">تعليقات المقاطع تُحفظ على هذا الجهاز فقط، ولا يراها غيرك بعد.</p>
      </div>`;
    const part = (act) => el.querySelector(`[data-act="${act}"]`);
    const panel = el.querySelector(".comments");
    const best = home ? preview?.(clip) : null;
    if (best) el.append(best.el);

    function render() {
      part("like").textContent = `إعجاب (${entry.count})`;
      part("like").classList.toggle("on", entry.liked);
      part("like").setAttribute("aria-pressed", String(entry.liked));
      // السؤال عن العدد هو ما يكشف أن الخادم جاهز
      const count = server?.count(clip.id) ?? 0;
      if (server?.ready) {
        part("commentToggle").textContent = `تعليقات (${count})`;
        part("commentToggle").removeAttribute("aria-expanded");
        part("commentToggle").setAttribute("aria-haspopup", "dialog");
        panel.classList.remove("open");
        best?.render();
        return;
      }
      const list = comments.list(clip.id);
      part("commentToggle").textContent = `تعليقات (${list.length})`;
      el.querySelector(".clip-comments").innerHTML = list.map(({ author, text }) =>
        `<div class="c-item"><strong>${esc(author)}:</strong> ${esc(text)}</div>`).join("");
    }

    // الأزرار بأسماء أزرار المنشورات لتأخذ شكلها، ومعالج المنشورات في app.js لا يخصها
    el.addEventListener("click", (e) => {
      const act = e.target.closest("[data-act]")?.dataset.act;
      if (!act) return;
      e.stopPropagation();
      if (act === "share") return share(clip);
      if (act === "commentToggle") {
        if (server?.ready) return server.open(clip.id);
        part(act).setAttribute("aria-expanded", String(panel.classList.toggle("open")));
        return;
      }
      if (!signedIn()) return toast("سجّل الدخول للإعجاب بالمقطع");
      entry.like.toggle();
    });
    el.addEventListener("submit", (e) => {
      e.preventDefault();
      e.stopPropagation();
      const input = el.querySelector("input");
      try {
        comments.add(clip.id, { author: getName(), text: input.value });
        onComment(clip.id);
      } catch {
        return toast("لم يُحفظ التعليق: مساحة المتصفح ممتلئة");
      }
      input.value = "";
      entry.bars.forEach(bar => bar.render());
    });

    entry.bars.add({ render });
    render();
    return el;
  }

  /** إعجاب المقطع نفسه لعرض MixCut: render({ liked, count }, error) مع كل تغيّر من أي مكان. release عند إزالة البطاقة. */
  createBar.likes = {
    bind(clip, render) {
      const entry = stateOf(clip);
      const bar = { render: (error) => render({ liked: entry.liked, count: entry.count }, error) };
      entry.bars.add(bar);
      bar.render();
      return { toggle: () => entry.like.toggle(), release: () => entry.bars.delete(bar) };
    }
  };

  /** التعليقات نفسها لعرض MixCut. عدد البطاقة في الخلاصة يتحدث معها. */
  createBar.comments = {
    list: comments.list,
    count: (id) => { const count = server?.count(id) ?? 0; return server?.ready ? count : comments.list(id).length; },
    /** false: تعليقات الجهاز، تعرضها لوحة MixCut نفسها. */
    open(id) {
      if (!server?.ready) return false;
      server.open(id);
      return true;
    },
    add(id, text) {
      comments.add(id, { author: getName(), text });
      onComment(id);
      clips.get(id)?.bars.forEach(bar => bar.render());
    }
  };
  /** وصلت أعداد الخادم أو تغيّرت. */
  createBar.refresh = () => { for (const { bars } of clips.values()) bars.forEach(bar => bar.render()); };
  return createBar;
}
