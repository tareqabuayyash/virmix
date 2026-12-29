// إبلاغ وحظر المنشورات على هذا الجهاز فقط، لأن المنشورات نفسها محلية. الرسائل لها مسار الخادم في remoteInbox.js
const KEY = "virmix_moderation_v1";
/** المفاتيح مطابقة لقيود جدول reports في قاعدة البيانات. */
export const REASONS = {
  spam: "مزعج أو احتيال",
  harassment: "إساءة أو تحرش",
  violence: "عنف أو كراهية",
  sexual: "محتوى جنسي",
  minor_safety: "يعرّض قاصراً للخطر",
  other: "سبب آخر"
};

const nameKey = (name) => String(name ?? "").normalize("NFKC").trim().toLowerCase();

export function createModeration(storage) {
  function read() {
    let data = null;
    try { data = JSON.parse(storage.getItem(KEY)); } catch { /* بيانات تالفة: نبدأ من جديد */ }
    return {
      reports: Array.isArray(data?.reports) ? data.reports : [],
      accounts: Array.isArray(data?.accounts) ? data.accounts : [],
      blocked: Array.isArray(data?.blocked) ? data.blocked : []
    };
  }
  const update = (change) => storage.setItem(KEY, JSON.stringify({ ...read(), ...change }));

  return {
    blocked: () => read().blocked,
    /** كل البلاغات على هذا الجهاز: منشورات وحسابات. */
    reportCount: () => read().reports.length + read().accounts.length,
    reportedPosts: () => read().reports.length,
    /** لا جهة تستقبل بلاغات الحسابات بعد، فتُحفظ هنا. بلاغ جديد عن الحساب نفسه يحل محل السابق. */
    reportAccount(userId, reason) {
      const others = read().accounts.filter(r => r.userId !== userId);
      update({ accounts: [...others, { userId, reason, at: new Date().toISOString() }] });
    },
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

/** معرّفات الرسائل التي أبلغ عنها المستخدم، فتبقى مخفية عنه بعد إعادة الفتح. لا تحفظ نص الرسالة. */
export function createHiddenMessages(storage, key) {
  const read = () => {
    try {
      const ids = JSON.parse(storage.getItem(key));
      return Array.isArray(ids) ? ids : [];
    } catch { return []; }
  };
  return {
    add: (id) => storage.setItem(key, JSON.stringify([...new Set([...read(), id])].slice(-500))),
    has(id) { return read().includes(id); },
    filter(messages) {
      const ids = new Set(read());
      return ids.size ? messages.filter(m => !ids.has(m.id)) : messages;
    }
  };
}

export const isSameName = (a, b) => nameKey(a) === nameKey(b);

/** يمسح مفاتيح VirMix وجلسة الدخول دون بيانات المواقع الأخرى على النطاق نفسه. */
export function clearDeviceData(storage) {
  const keys = Array.from({ length: storage.length }, (_, i) => storage.key(i));
  for (const key of keys) if (/^virmix_|^sb-.+-auth-token/.test(key)) storage.removeItem(key);
}
