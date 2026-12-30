// أعداد لوحة التحليلات: حدود الفترة، والقراءة من Supabase، ونسبة التغير. دون DOM.
const DAY = 24 * 60 * 60 * 1000;
const TIMEOUT_MS = 10000;

export const METRICS = ["views", "engagement", "followers"];
export const PERIODS = [30, 7, 1];
export const DEFAULT_PERIOD = 30;

/** "اليوم" من منتصف الليل بتوقيت المستخدم، وغيره آخر N يوماً حتى الآن. */
export function periodStart(days, now = new Date()) {
  if (days === 1) return new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return new Date(now.getTime() - days * DAY);
}

/**
 * direction: up أو down أو same، أو null إن لم توجد فترة سابقة تُقارن بها.
 * percent = null مع up: بدأ من صفر، فلا نسبة صحيحة له.
 */
export function change(current, previous) {
  if (!Number.isFinite(current) || !Number.isFinite(previous)) return { direction: null, percent: null };
  if (previous <= 0) return { direction: current > 0 ? "up" : null, percent: null };
  if (current === previous) return { direction: "same", percent: 0 };
  return { direction: current > previous ? "up" : "down", percent: Math.abs(current - previous) / previous * 100 };
}

/**
 * إجمالي مشاهدات مقاطع صاحب الحساب وإعجاباتها، من الخادم مباشرة: قائمة الصفحة قد لا تكون وصلت بعد.
 * mixcut_mine تعيد آخر 20 مقطعاً، فالإجمالي لها وحدها. حساب بلا مقاطع: صفر. تعذّرت القراءة: null.
 */
export async function clipTotals(client) {
  const read = async (query) => {
    const { data, error } = await query.abortSignal(AbortSignal.timeout(TIMEOUT_MS));
    if (error) throw error;
    return data;
  };
  try {
    const ids = (await read(client.rpc("mixcut_mine"))).filter(({ status }) => status === "ready").map(({ id }) => id);
    const cards = ids.length ? await read(client.from("mixcut_cards").select("views_count,likes_count").in("id", ids)) : [];
    const sum = (key) => cards.reduce((total, card) => total + card[key], 0);
    return { views: sum("views_count"), engagement: sum("likes_count") };
  } catch {
    return { views: null, engagement: null };
  }
}

const isCount = (value) => Number.isInteger(value) && value >= 0;
/** الدالة أو جداولها غير موجودة: الهجرة لم تُطبَّق بعد. */
const NOT_INSTALLED = ["PGRST202", "42883", "42P01"];

/**
 * { mode: "period", metrics } أو { mode: "totals", metrics } إن لم تُفعَّل بيانات الفترات بعد.
 * getTotals تعيد { views, engagement, followers }، والمجهول منها null. أي عطل آخر يُرمى.
 */
export async function loadAnalytics({ client, getTotals }, days, now = new Date()) {
  const { data, error } = await client.rpc("creator_analytics", { p_since: periodStart(days, now).toISOString(), p_days: days })
    .abortSignal(AbortSignal.timeout(TIMEOUT_MS));
  if (error && NOT_INSTALLED.includes(error.code)) {
    const totals = await getTotals();
    return {
      mode: "totals",
      metrics: Object.fromEntries(METRICS.map(key => [key, { current: isCount(totals[key]) ? totals[key] : null, previous: null }]))
    };
  }
  if (error) throw new Error(error.code || "analytics_failed");
  if (!METRICS.every(key => isCount(data?.[key]?.current) && isCount(data[key].previous))) throw new Error("invalid_response");
  return { mode: "period", metrics: Object.fromEntries(METRICS.map(key => [key, data[key]])) };
}
