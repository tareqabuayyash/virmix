// إعادة النشر في الملف: منشور عادي على هذا الجهاز، يحمل مرجع الأصل وحده { kind, id }.
// لا نسخة من نص الأصل أو صورته: ما حُذف أو حُظر صاحبه يختفي من المشاركة أيضاً.

export const MAX_REPOST_COMMENT = 200;
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** مرجع الأصل، أو null لمنشور عادي أو مرجع تالف (من نسخة احتياطية معدّلة مثلاً). */
export function repostOf(post) {
  const { kind, id } = post?.repost ?? {};
  if (typeof id !== "string" || !id) return null;
  return kind === "post" || (kind === "clip" && UUID.test(id)) ? { kind, id } : null;
}

/** مشاركة منشور هو نفسه مشاركة تشير إلى الأصل، فلا تتداخل المشاركات. */
export const sourceOf = (post) => repostOf(post) ?? { kind: "post", id: post.id };

/** إعجاباته وتعليقاته له وحده، تبدأ من الصفر، وما للأصل يبقى كما هو. */
export function createRepost({ source, comment = "", author, owner, now = Date.now() }) {
  return {
    id: `p-${now}`, author, type: "منشور", text: [...comment.trim()].slice(0, MAX_REPOST_COMMENT).join(""), media: "",
    time: new Date(now).toLocaleTimeString("ar", { hour: "2-digit", minute: "2-digit" }),
    likes: 0, liked: false, saved: false, comments: [], owner, repost: { kind: source.kind, id: source.id }
  };
}

/** معرّفات المقاطع المشاركة، الأحدث أولاً. */
export const sharedClipIds = (posts) =>
  [...new Set(posts.map(repostOf).filter(ref => ref?.kind === "clip").map(({ id }) => id))].slice(0, 100);

/** الخادم لا يكشف صاحب المقطع لغيره، فاسمه null ما لم يكن مقطع المستخدم نفسه. */
export const clipLabel = (name) => `مشاركة من ${name ?? "مجتمع VirMix"} / MixCut`;
export const postLabel = (name) => `مشاركة من ${name}`;
