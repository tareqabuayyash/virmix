// الملف العام لناشر: الاسم والصورة والنبذة ومقاطعه الجاهزة (20270114). قراءة فقط: لا تعديل ولا نشر ولا رؤية هنا. الشكل في authorProfile.css.
// تستخدمه الصفحة الرئيسية وmixcut.html، فوق أي عرض مفتوح.
import { esc } from "./lib/text.js";
import { viewsText } from "./lib/viewsText.js";
import { playback } from "./mixcut/stream.js";
import { paintLoadedAvatar } from "./onboarding.js";

const TIMEOUT_MS = 10000;
const PAGE = 12;
const NO_NAME = "مستخدم";
/** PGRST202 و42883: قبل الهجرة. 42501: الزائر قبلها. */
const MISSING = ["PGRST202", "42883", "42501"];

export const PROFILE_MESSAGES = {
  loading: "جارٍ التحميل…",
  gone: "هذا الملف غير متاح",
  unavailable: "الملفات العامة غير متاحة بعد",
  failed: "تعذّر التحميل. تحقق من الاتصال."
};

/** source: { clip } أو { post }: معرّف مقطع أو منشور للناشر. الخادم لا يرسل معرّف الحساب. */
export function createAuthorApi(getClient, cdnHost) {
  async function call(name, source, more = {}) {
    const client = getClient();
    if (!client) throw Object.assign(new Error("offline"), { code: "failed" });
    const { data, error } = await client.rpc(name, { p_mixcut_id: source.clip ?? null, p_post_id: source.post ?? null, ...more })
      .abortSignal(AbortSignal.timeout(TIMEOUT_MS));
    if (error) throw Object.assign(new Error(error.message), { code: MISSING.includes(error.code) ? "unavailable" : "failed" });
    return data;
  }
  return {
    /** null: غير موجود أو محجوب. */
    profile: async (source) => (await call("author_profile", source))[0] ?? null,
    /** next: لآخر صفحة null. مقاطع المصدر القديم لا تُعرض. */
    async clips(source, after = null) {
      const rows = await call("author_clips", source, { p_before: after?.created_at ?? null, p_before_id: after?.id ?? null });
      const last = rows.at(-1);
      return { clips: rows.filter(clip => playback(clip, cdnHost)), next: rows.length === PAGE ? { created_at: last.created_at, id: last.id } : null };
    }
  };
}

export function clipTileHtml(clip, cdnHost) {
  const caption = clip.caption || "مقطع بلا وصف";
  const views = viewsText(clip.views_count);
  return `<li><button class="author-clip" data-author-open="${esc(clip.id)}" type="button" aria-label="تشغيل: ${esc(caption)}${views && `، ${views}`}">
      <img src="${esc(playback(clip, cdnHost).poster)}" alt="" loading="lazy" onerror="this.remove()" />
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.5v13l11-6.5z"/></svg>
      ${clip.views_count > 0 ? `<span>${views}</span>` : ""}
    </button></li>`;
}

const MARKUP = `
  <header class="author-bar">
    <button class="author-back" data-author="back" type="button" aria-label="رجوع"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"/></svg></button>
    <p>الملف الشخصي</p>
  </header>
  <div class="author-state"><p data-author="message" role="status"></p><button class="author-btn" data-author="retry" type="button" hidden>إعادة المحاولة</button></div>
  <div data-author="body" hidden>
    <div class="author-cover"></div>
    <div class="author-head">
      <div class="author-avatar" data-author="avatar" aria-hidden="true"></div>
      <h2 id="authorName"><bdi data-author="name"></bdi></h2>
      <p class="author-bio" data-author="bio" dir="auto"></p>
    </div>
    <section aria-labelledby="authorClipsTitle">
      <h3 id="authorClipsTitle">مقاطع MixCut</h3>
      <ul class="author-grid" data-author="grid"></ul>
      <p class="author-empty" data-author="empty" role="status"></p>
      <button class="author-btn" data-author="more" type="button" hidden>عرض مقاطع أقدم</button>
    </section>
  </div>`;

/** onOpenClip(id): بعد إغلاق الملف. onShow وonHide: لإيقاف ما يعمل خلفه. */
export function createAuthorProfile({ getClient, cdnHost, onOpenClip, onShow = () => {}, onHide = () => {} }) {
  const api = createAuthorApi(getClient, cdnHost);
  let dialog = null;
  let source = null;
  let next = null;
  /** خطوة هذا الفتح في سجل المتصفح: زر الرجوع في الهاتف يغلق الملف وحده. */
  let entry = null;
  let after = null;
  let done = null;
  const $ = (name) => dialog.querySelector(`[data-author="${name}"]`);

  function leave(then = null) {
    if (after) return;
    after = { then };
    history.back();
  }

  function say(code) {
    $("message").textContent = code ? PROFILE_MESSAGES[code] : "";
    $("message").parentElement.hidden = !code;
    $("retry").hidden = code !== "failed";
    $("body").hidden = Boolean(code);
  }

  async function loadClips(current) {
    const from = next;
    $("more").setAttribute("aria-busy", "true");
    try {
      const page = await api.clips(current, from);
      if (source !== current) return;
      $("grid").insertAdjacentHTML("beforeend", page.clips.map(clip => clipTileHtml(clip, cdnHost)).join(""));
      next = page.next;
      $("more").textContent = "عرض مقاطع أقدم";
      $("more").hidden = !next;
      $("empty").textContent = $("grid").children.length || next ? "" : "لا مقاطع منشورة بعد.";
    } catch {
      if (source !== current) return;
      $("empty").textContent = "تعذّر تحميل المقاطع.";
      $("more").textContent = "إعادة المحاولة";
      $("more").hidden = false;
    } finally {
      if (source === current) $("more").removeAttribute("aria-busy");
    }
  }

  async function load() {
    const current = source;
    next = null;
    $("grid").replaceChildren();
    $("empty").textContent = "";
    $("more").hidden = true;
    say("loading");
    try {
      const person = await api.profile(current);
      if (source !== current) return;
      if (!person) return say("gone");
      const name = person.display_name?.trim() || NO_NAME;
      $("name").textContent = name;
      $("bio").textContent = person.bio?.trim() ?? "";
      paintLoadedAvatar($("avatar"), person.avatar_url, [...name][0].toUpperCase());
      say(null);
      await loadClips(current);
    } catch (error) {
      if (source === current) say(error.code === "unavailable" ? "unavailable" : "failed");
    }
  }

  function build() {
    dialog = document.createElement("dialog");
    dialog.className = "author-page";
    dialog.dir = "rtl";
    dialog.setAttribute("aria-label", "الملف الشخصي");
    dialog.dataset.nosnippet = "";
    dialog.innerHTML = MARKUP;
    document.body.append(dialog);
    dialog.addEventListener("click", ({ target }) => {
      if (target === dialog) return leave();
      const clip = target.closest("[data-author-open]");
      if (clip) return leave(() => onOpenClip(clip.dataset.authorOpen));
      const act = target.closest("button")?.dataset.author;
      if (act === "back") leave();
      else if (act === "retry") load();
      else if (act === "more" && $("more").getAttribute("aria-busy") !== "true") loadClips(source);
    });
    dialog.addEventListener("cancel", (event) => {
      event.preventDefault();
      leave();
    });
    addEventListener("popstate", () => {
      if (!dialog.open || history.state?.authorProfile === entry) return;
      const then = after?.then;
      after = null;
      source = null;
      dialog.close();
      // فتح مقطع يكمل بعد الإغلاق، فلا يعود تشغيل ما كان خلف الملف لحظة
      if (then) then();
      else {
        onHide();
        done?.();
      }
      done = null;
    });
  }

  return {
    /** closed: يُستدعى إن عاد القارئ إلى ما كان خلف الملف. */
    open(nextSource, closed = null) {
      if (!dialog) build();
      if (dialog.open) return;
      source = nextSource;
      done = closed;
      onShow();
      dialog.showModal();
      dialog.scrollTop = 0;
      entry = `${Date.now()}-${Math.random()}`;
      // حالة ما تحته تبقى، فلا يظن عرض MixCut أنه أُغلق
      history.pushState({ ...history.state, authorProfile: entry }, "");
      load();
    }
  };
}
