/** أوزان ترتيب الخلاصة وتبويب MixCut. كل الضبط من هنا. */
export const RANKING = {
  freshnessWeight: 1.5,
  /** تنخفض الحداثة إلى النصف كل هذه المدة. */
  halfLifeHours: 24,
  engagementWeight: 0.35,
  /** التعليق أثقل من الإعجاب. */
  commentWeight: 1.5,
  /** أقل مقام لنسبة التفاعل: لا قسمة على صفر، ولا إعجاب واحد بمشاهدة واحدة يساوي 100%. */
  minViews: 20,
  /** خصم من درجة عنصر يلي عنصراً للمنشئ نفسه. 0 يلغيه. */
  sameCreatorPenalty: 0.25
};

const HOUR_MS = 3600000;
const count = (value) => Number.isFinite(value) && value > 0 ? value : 0;

/**
 * ما يحتاجه الترتيب من منشور محلي أو مقطع. العدد الغائب 0، والوقت أو المنشئ الغائب null: لا يُخمَّن شيء.
 * معرّف المنشور المحلي يحمل وقته: p-1735500000000. منشورات الترحيب بلا وقت.
 */
export function postSignals(post, creator = null) {
  const created = Number(/^p-(\d+)$/.exec(post.id)?.[1]);
  return {
    id: post.id, creator, createdAt: Number.isFinite(created) ? created : null,
    likes: count(post.likes), comments: count(post.comments?.length), views: 0
  };
}
export function clipSignals(clip, creator = null) {
  const created = Date.parse(clip.created_at);
  return {
    id: clip.id, creator, createdAt: Number.isFinite(created) ? created : null,
    likes: count(clip.likes_count), comments: 0, views: count(clip.views_count)
  };
}

/** درجة العنصر وحده، قبل خصم التكرار. */
export function scoreItem({ createdAt, likes, comments, views }, now, weights = RANKING) {
  const ageHours = createdAt === null ? Infinity : Math.max(0, now - createdAt) / HOUR_MS;
  const freshness = 0.5 ** (ageHours / weights.halfLifeHours);
  const engagement = Math.min(1, (likes + comments * weights.commentWeight) / Math.max(views, weights.minViews));
  return weights.freshnessWeight * freshness + weights.engagementWeight * engagement;
}

/**
 * يعيد العناصر { signals, ... } مرتبة. التعادل للأحدث، ثم للترتيب الأصلي.
 * scores: درجات محفوظة بالمعرّف، كي لا يقفز العنصر من مكانه عند الإعجاب به.
 */
export function rankItems(items, { now, weights = RANKING, scores = new Map() }) {
  const scoreOf = ({ signals }) => {
    if (!scores.has(signals.id)) scores.set(signals.id, scoreItem(signals, now, weights));
    return scores.get(signals.id);
  };
  const rest = [...items].sort((a, b) => scoreOf(b) - scoreOf(a) || (b.signals.createdAt ?? 0) - (a.signals.createdAt ?? 0));
  const ranked = [];
  let last = null;
  while (rest.length) {
    let pick = 0;
    if (last !== null && rest[0].signals.creator === last) {
      const other = rest.findIndex(({ signals }) => signals.creator !== last);
      if (other > 0 && scoreOf(rest[other]) > scoreOf(rest[0]) * (1 - weights.sameCreatorPenalty)) pick = other;
    }
    const [item] = rest.splice(pick, 1);
    last = item.signals.creator;
    ranked.push(item);
  }
  return ranked;
}
