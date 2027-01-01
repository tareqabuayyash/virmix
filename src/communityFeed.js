// تبويب "المجتمع": منشورات الآخرين العامة، للمسجّلين. تبقى في الذاكرة فقط ولا تُحفظ على الجهاز.
import { esc } from "./lib/text.js";
import { serverRef } from "./lib/postSafety.js";

const STATES = {
  signedOut: ["منشورات المجتمع للمسجّلين", "سجّل الدخول لقراءة ما ينشره الآخرون للجميع.", '<button class="btn sm" data-auth-open="signIn" type="button">تسجيل الدخول</button>'],
  loading: ["", "جارٍ تحميل المنشورات…", ""],
  unavailable: ["قريباً", "منشورات المجتمع غير متاحة بعد. نجهّز الإبلاغ والحظر قبل فتحها.", ""],
  error: ["", "تعذّر تحميل المنشورات.", '<button class="btn sm ghost" data-community="retry" type="button">إعادة المحاولة</button>'],
  empty: ["لا منشورات بعد", "عندما ينشر أحد للجميع يظهر منشوره هنا.", ""]
};
export function stateHtml(state) {
  const [title, text, action] = STATES[state];
  return `<div class="card feed-state community-state" role="status">${title ? `<strong>${title}</strong>` : ""}<p class="muted">${text}</p>${action}</div>`;
}

/** رابط من شخص آخر لا يُحمَّل تلقائياً: تحميل صورته يكشف عنوان جهاز القارئ لموقع يختاره الناشر. */
export function linkHtml(link) {
  try {
    const url = new URL(link);
    if (!["https:", "http:"].includes(url.protocol)) return "";
    return `<a class="community-link" href="${esc(url.href)}" target="_blank" rel="noopener noreferrer nofollow ugc">فتح رابط خارجي: <bdi dir="ltr">${esc(url.hostname)}</bdi></a>`;
  } catch { return ""; }
}

/** رابط صورة صريح عبر https، أو null. SVG مستبعد، وما لا يُعرف نوعه يبقى رابطاً. */
export function imageLink(link) {
  try {
    const url = new URL(link);
    return url.protocol === "https:" && !url.username && /\.(jpe?g|png|webp|gif|avif)$/i.test(url.pathname) ? url : null;
  } catch { return null; }
}

/**
 * الصورة بطلب القارئ لكل منشور وحده. قبل الضغط لا يوجد أي عنصر يحمل رابطها.
 * host: موقع خارجي، أو null لصورة مرفوعة إلى VirMix. src: ما يُعرض عند الظهور.
 */
function imageHtml({ src, host }, state) {
  const shown = Boolean(state);
  const box = {
    loading: '<div class="media-box remote" role="status" aria-label="جارٍ تحميل الصورة"></div>',
    failed: '<div class="media-box remote failed"></div>',
    shown: src && `<div class="media-box remote"><img src="${esc(src)}" alt="${host ? `صورة من ${esc(host)}` : "صورة المنشور"}" referrerpolicy="no-referrer" /></div>`
  }[state] ?? "";
  return `<div class="community-image">
      <button class="btn sm ghost" data-community="image" type="button" aria-expanded="${shown}">${shown ? "إخفاء الصورة" : "إظهار الصورة"}</button>
      ${!shown && host ? `<p class="muted">من موقع خارجي. عند إظهارها يتصل جهازك بـ <bdi dir="ltr">${esc(host)}</bdi>، فيعرف عنوانه.</p>` : ""}
      ${box}
    </div>`;
}

/** ما بعد نص المنشور. الإعجاب والتعليق على منشورات الآخرين لا مكان لهما على الخادم بعد. */
export function extrasHtml({ link, hasImage, clip, sharesPost }, { imageState = null, imageUrl = null } = {}) {
  const image = imageLink(link);
  const parts = [
    clip && `<button class="btn sm ghost" data-act="source" data-source="${esc(clip)}" type="button">فتح المقطع المشارَك في MixCut</button>`,
    sharesPost && '<p class="muted">يشارك منشوراً لا يُعرض هنا.</p>',
    hasImage && imageHtml({ src: imageUrl, host: null }, imageState),
    !hasImage && image && imageHtml({ src: image.href, host: image.hostname }, imageState),
    link && linkHtml(link)
  ].filter(Boolean).join("");
  return `<div class="community-extras">${parts}</div>`;
}

/** onChange: تغيّرت القائمة أو الحالة. saves: createSavedClips لمعرّفات المنشورات المحفوظة على هذا الجهاز. */
export function createCommunityFeed({ onChange, saves = null }) {
  /** createPublicPosts للمسجّل، أو null. */
  let source = null;
  let posts = [];
  /** نتائج البحث: لها أزرار منشورات المجتمع نفسها. */
  let found = [];
  /** منشورات محفوظة وصلت من الخادم. keptAsked: طُلبت في هذه الجلسة. */
  let kept = [];
  let keptAsked = false;
  let next = null;
  let status = "signedOut";
  // رد سبق تبديل الحساب أو طلباً أحدث يُهمل
  let turn = 0;
  /** منشورات طلب القارئ إظهار صورتها: { state, url }، وstate: loading أو shown أو failed. في الذاكرة فقط، ولهذه الجلسة وحدها. */
  const revealed = new Map();

  /** منشور فُتح من رابطه: { id, status, post }، وstatus: loading أو ready أو gone أو error. null: لا رابط. */
  let linked = null;

  const find = (id) => [...(linked?.post ? [linked.post] : []), ...posts, ...found, ...kept].find(post => post.id === id);

  function conceal(id) {
    const { url } = revealed.get(id) ?? {};
    if (url) URL.revokeObjectURL(url);
    return revealed.delete(id);
  }

  /** الصورة المرفوعة تُجلب بجلسة القارئ، والخادم يقرر (20270111). */
  async function fetchImage(post) {
    const from = source;
    const mark = { state: "loading" };
    revealed.set(post.id, mark);
    onChange();
    const blob = await from.image(post).catch(() => null);
    // أُخفيت أو حُظر صاحبها أو خرج المستخدم أثناء التحميل
    if (revealed.get(post.id) !== mark) return;
    revealed.set(post.id, blob ? { state: "shown", url: URL.createObjectURL(blob) } : { state: "failed" });
    onChange();
  }

  async function loadLinked() {
    const mine = linked;
    if (!source || !mine) return;
    const from = source;
    const post = await from.one(mine.id).catch(() => undefined);
    if (linked !== mine || source !== from) return;
    // انقطاع أثناء التحديث يُبقي ما ظهر
    if (post === undefined) mine.status = mine.post ? "ready" : "error";
    else Object.assign(mine, { post, status: post ? "ready" : "gone" });
    onChange();
  }

  async function loadKept() {
    const from = source;
    const ids = saves?.ids() ?? [];
    if (!from || !ids.length) return;
    keptAsked = true;
    const list = await from.many(ids).catch(() => null);
    if (source !== from) return;
    // انقطاع: يُعاد مع أول رسم لاحق بعد التحديث
    if (!list) return void (keptAsked = false);
    kept = list;
    onChange();
  }

  async function load(after) {
    if (!source) return;
    turn++;
    const current = turn;
    if (!posts.length) status = "loading";
    onChange();
    try {
      const page = await source.page(after);
      if (current !== turn) return;
      const known = new Set(after ? posts.map(({ id }) => id) : []);
      posts = [...(after ? posts : []), ...page.posts.filter(({ id }) => !known.has(id))];
      next = page.next;
      status = "ready";
    } catch (error) {
      if (current !== turn) return;
      // انقطاع أثناء التحديث يُبقي ما ظهر. وغياب الحماية لا يُبقي شيئاً
      if (error.code === "unavailable") posts = [];
      status = error.code === "unavailable" ? "unavailable" : "error";
    }
    onChange();
  }

  return {
    get status() { return status; },
    get hasMore() { return Boolean(next); },
    /** دون المنشور المفتوح من رابطه: يظهر مرة واحدة أعلى القائمة. */
    posts: () => (linked?.post ? posts.filter(({ id }) => id !== linked.post.id) : posts),
    get linked() { return linked; },
    /** معرّف المنشور على الخادم، أو null. يُقرأ الآن إن كان الاتصال جاهزاً، وإلا مع refresh. */
    link(id) {
      if (linked?.id === id || (!linked && !id)) return;
      linked = id ? { id, status: "loading", post: null } : null;
      loadLinked();
    },
    find,
    setFound(list) { found = list; },
    /** المحفوظ بترتيب الحفظ. أول نداء يطلبه من الخادم. */
    saved() {
      if (!keptAsked) loadKept();
      return (saves?.ids() ?? []).map(id => kept.find(({ server }) => server.id === id)).filter(Boolean);
    },
    isSaved: (post) => Boolean(saves?.has(serverRef(post)?.id)),
    /** يعيد الحالة الجديدة. يرمي إن امتلأت مساحة المتصفح. */
    toggleSaved(post) {
      const on = saves.toggle(serverRef(post).id);
      if (on && !kept.some(({ id }) => id === post.id)) kept = [...kept, post];
      return on;
    },
    /** next = null: زائر. waiting: جلسة محفوظة لم يكتمل تحميلها. */
    setSource(value, { waiting = false } = {}) {
      [...revealed.keys()].forEach(conceal);
      turn++;
      source = value;
      if (linked) linked = { id: linked.id, status: "loading", post: null };
      found = [];
      kept = [];
      keptAsked = false;
      posts = [];
      next = null;
      status = value || waiting ? "loading" : "signedOut";
    },
    /** عند فتح التبويب، فيختفي ما أُزيل أو حُظر صاحبه منذ آخر فتح. */
    refresh() {
      loadLinked();
      return load(null);
    },
    more: () => (next ? load(next) : undefined),
    /** { state, url } أو null. */
    image: (id) => revealed.get(id) ?? null,
    /** محاولة واحدة لكل ضغطة: إعادة رسم القائمة لا تعيد الاتصال بموقع لم يستجب. */
    imageFailed(id) {
      if (revealed.get(id)?.state !== "shown") return;
      conceal(id);
      revealed.set(id, { state: "failed" });
      onChange();
    },
    toggleImage(id) {
      const post = find(id);
      if (!post) return undefined;
      if (!conceal(id)) {
        if (post.hasImage) return fetchImage(post);
        revealed.set(id, { state: "shown" });
      }
      return onChange();
    },
    drop(matches) {
      posts = posts.filter(post => !matches(serverRef(post)));
      found = found.filter(post => !matches(serverRef(post)));
      kept = kept.filter(post => !matches(serverRef(post)));
      if (linked?.post && matches(serverRef(linked.post))) linked = null;
      for (const id of [...revealed.keys()]) if (!find(id)) conceal(id);
    }
  };
}
