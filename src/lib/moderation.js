// إبلاغ وحظر على هذا الجهاز فقط. لا خادم يستقبل البلاغات بعد.
const KEY = "virmix_moderation_v1";
export const REASONS = ["مزعج أو احتيال", "إساءة أو تحرش", "عنف أو كراهية", "محتوى جنسي", "يعرّض قاصراً للخطر", "سبب آخر"];

const nameKey = (name) => String(name ?? "").normalize("NFKC").trim().toLowerCase();

export function createModeration(storage) {
  function read() {
    let data = null;
    try { data = JSON.parse(storage.getItem(KEY)); } catch { /* بيانات تالفة: نبدأ من جديد */ }
    return {
      reports: Array.isArray(data?.reports) ? data.reports : [],
      blocked: Array.isArray(data?.blocked) ? data.blocked : []
    };
  }
  const update = (change) => storage.setItem(KEY, JSON.stringify({ ...read(), ...change }));

  return {
    blocked: () => read().blocked,
    reportCount: () => read().reports.length,
    report(postId, reason) {
      const others = read().reports.filter(r => r.postId !== postId);
      update({ reports: [...others, { postId, reason, at: new Date().toISOString() }] });
    },
    clearReports: () => update({ reports: [] }),
    block(name) {
      const { blocked } = read();
      if (nameKey(name) && !blocked.some(b => nameKey(b) === nameKey(name))) update({ blocked: [...blocked, name] });
    },
    unblock: (name) => update({ blocked: read().blocked.filter(b => nameKey(b) !== nameKey(name)) }),
    /** يخفي المنشورات المُبلَّغ عنها، ومنشورات المحظورين وتعليقاتهم. لا يحذف شيئاً. */
    filter(posts) {
      const { reports, blocked } = read();
      const reported = new Set(reports.map(r => r.postId));
      const names = new Set(blocked.map(nameKey));
      return posts
        .filter(p => !reported.has(p.id) && !names.has(nameKey(p.author)))
        .map(p => names.size && p.comments ? { ...p, comments: p.comments.filter(c => !names.has(nameKey(c?.author))) } : p);
    }
  };
}

export const isSameName = (a, b) => nameKey(a) === nameKey(b);

/** يمسح مفاتيح VirMix وجلسة الدخول دون بيانات المواقع الأخرى على النطاق نفسه. */
export function clearDeviceData(storage) {
  const keys = Array.from({ length: storage.length }, (_, i) => storage.key(i));
  for (const key of keys) if (/^virmix_|^sb-.+-auth-token/.test(key)) storage.removeItem(key);
}
