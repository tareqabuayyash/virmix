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

/** ما بعد نص المنشور. الصور في مجلد خاص، والإعجاب والتعليق على منشورات الآخرين لا مكان لهما على الخادم بعد. */
export function extrasHtml({ link, hasImage, clip, sharesPost }) {
  const parts = [
    clip && `<button class="btn sm ghost" data-act="source" data-source="${esc(clip)}" type="button">فتح المقطع المشارَك في MixCut</button>`,
    sharesPost && '<p class="muted">يشارك منشوراً لا يُعرض هنا.</p>',
    hasImage && '<p class="muted">فيه صورة لا تظهر للآخرين بعد.</p>',
    link && linkHtml(link)
  ].filter(Boolean).join("");
  return `<div class="community-extras">${parts}</div>`;
}

/** onChange: تغيّرت القائمة أو الحالة. */
export function createCommunityFeed({ onChange }) {
  /** createPublicPosts للمسجّل، أو null. */
  let source = null;
  let posts = [];
  let next = null;
  let status = "signedOut";
  // رد سبق تبديل الحساب أو طلباً أحدث يُهمل
  let turn = 0;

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
    posts: () => posts,
    find: (id) => posts.find(post => post.id === id),
    /** next = null: زائر. waiting: جلسة محفوظة لم يكتمل تحميلها. */
    setSource(value, { waiting = false } = {}) {
      turn++;
      source = value;
      posts = [];
      next = null;
      status = value || waiting ? "loading" : "signedOut";
    },
    /** عند فتح التبويب، فيختفي ما أُزيل أو حُظر صاحبه منذ آخر فتح. */
    refresh: () => load(null),
    more: () => (next ? load(next) : undefined),
    drop(matches) { posts = posts.filter(post => !matches(serverRef(post))); }
  };
}
