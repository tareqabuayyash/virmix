// محتوى تبويبات الصفحة الشخصية. المنشورات على الجهاز، والمقاطع من الخادم، في قائمة واحدة الأحدث أولاً.
import { clipSignals, postSignals } from "./rank.js";

/** قيم الأنواع المحفوظة في المنشورات نفسها. "الرسائل" زر ينقل إلى صفحتها، لا تبويب محتوى. */
export const PROFILE_TABS = ["الكل", "ريلز", "نقاش", "محفوظ"];

export const EMPTY_TEXT = {
  الكل: "لا منشورات بعد. اكتب أول منشور من الصندوق أعلاه.",
  ريلز: "لا مقاطع منشورة بعد.",
  نقاش: "لا نقاشات بعد.",
  محفوظ: "لا محفوظات بعد. احفظ منشوراً أو مقطعاً ليظهر هنا."
};

/**
 * posts: منشورات صاحب الملف. savedPosts: ما حفظه، ولو كان لغيره. يعيد [{ post } أو { clip }].
 * منشور بلا وقت معروف (الترحيب) يأتي في الآخر.
 */
export function profileItems(tab, { posts, clips, savedPosts, savedClips }) {
  const [shownPosts, shownClips] = tab === "محفوظ" ? [savedPosts, savedClips]
    : tab === "الكل" ? [posts, clips]
      : [posts.filter(({ type }) => type === tab), tab === "ريلز" ? clips : []];
  return [
    ...shownPosts.map(post => ({ post, at: postSignals(post).createdAt ?? 0 })),
    ...shownClips.map(clip => ({ clip, at: clipSignals(clip).createdAt ?? 0 }))
  ].sort((a, b) => b.at - a.at).map(({ at: _at, ...item }) => item);
}
