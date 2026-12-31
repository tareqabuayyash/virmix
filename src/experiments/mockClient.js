// بديل عميل Supabase للمختبر: الردود من الذاكرة، ولا يخرج أي طلب إلى الشبكة.
const ref = (letter) => letter.repeat(32);
const id = (n) => `00000000-0000-4000-8000-00000000000${n}`;
export const OWN_CLIP = id(1);
/** يفشل أول تحميل له، ثم يعمل بعد "إعادة المحاولة". */
export const BROKEN_REF = ref("d");

const CAPTIONS = [
  ["a", "مقطع تجريبي لصاحب الحساب، بوصف طويل يلتف على أكثر من سطرين كي نرى زر توسيع الوصف وتباعد شريط التفاعل وشارة الملف الشخصي معاً. #تجربة #MixCut"],
  ["b", "مقطع تجريبي لشخص آخر #تجربة"],
  ["c", ""],
  ["d", "مقطع تجريبي يفشل أول مرة"],
  ["e", "English caption to test direction #lab"]
];

export function createMockClient() {
  const clips = CAPTIONS.map(([letter, caption], i) => ({
    id: id(i + 1), provider: "cloudflare", video_ref: ref(letter), caption, duration_sec: 15, created_at: "2027-01-01T00:00:00Z",
    likes_count: 0, liked_by_me: false, views_count: 0
  }));
  const hidden = new Set();
  const answers = {
    mixcut_feed: ({ p_before_id: before }) => (before ? [] : clips.filter(clip => !hidden.has(clip.id))),
    mixcut_get: ({ p_id: wanted }) => clips.filter(clip => clip.id === wanted),
    mixcut_mine: () => [{ id: OWN_CLIP, status: "ready", caption: "", likes_count: 0, created_at: "2027-01-01T00:00:00Z" }],
    mixcut_record_view: () => false,
    mixcut_set_like({ p_mixcut_id: wanted, p_liked: liked }) {
      const clip = clips.find(each => each.id === wanted);
      Object.assign(clip, { liked_by_me: liked, likes_count: liked ? 1 : 0 });
      return { liked, likes_count: clip.likes_count };
    },
    report_mixcut({ p_mixcut_id: wanted }) { hidden.add(wanted); return null; },
    block_mixcut_creator({ p_mixcut_id: wanted }) { hidden.add(wanted); return null; }
  };
  return {
    auth: {
      getSession: async () => ({ data: { session: { user: { id: "lab" } } } }),
      refreshSession: async () => ({ error: null })
    },
    rpc: (name, args = {}) => ({
      abortSignal: async () => (answers[name] ? { data: answers[name](args), error: null, status: 200 } : { data: null, error: { message: "lab_only" }, status: 400 })
    }),
    // mixcut_cards: قراءة المحفوظ. لا تُستخدم هنا إلا إن حُفظ مقطع
    from: () => {
      const query = { select: () => query, in: (_column, ids) => { query.ids = ids; return query; }, order: () => query };
      query.abortSignal = async () => ({ data: clips.filter(clip => query.ids.includes(clip.id)), error: null });
      return query;
    },
    // النشر والرفع ممنوعان في المختبر
    functions: {
      invoke: async () => ({ data: null, error: { message: "lab", context: new Response(JSON.stringify({ error: "not_configured" }), { status: 503 }) } })
    }
  };
}
