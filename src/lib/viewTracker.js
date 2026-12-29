/** ثواني التشغيل الفعلي التي تجعلها مشاهدة. */
export const VIEW_SECONDS = 3;
// فرق أكبر بين تحديثين متتاليين قفزة في الفيديو لا تشغيل
const MAX_STEP = 2;
const MAX_SAVED = 500;

/**
 * يسجّل مشاهدة المقطع مرة واحدة لكل متصفح وحساب. الخادم يمنع التكرار أيضاً، فالحفظ هنا يوفّر الطلبات فقط.
 * send(id): وعد. storageKey يخص الحساب، فلا تُحتسب مشاهدة حساب على آخر في الجهاز نفسه.
 */
export function createViewTracker({ send, storage, storageKey }) {
  // يُسجَّل قبل الإرسال: مهما تكرر التشغيل لا يخرج طلب ثانٍ في هذه الصفحة
  const sent = new Set(readSaved());

  function readSaved() {
    try {
      const ids = JSON.parse(storage.getItem(storageKey));
      return Array.isArray(ids) ? ids : [];
    } catch { return []; }
  }

  async function record(id) {
    if (sent.has(id)) return;
    sent.add(id);
    try {
      await send(id);
      storage.setItem(storageKey, JSON.stringify([...new Set([...readSaved(), id])].slice(-MAX_SAVED)));
    } catch { /* لم تصل: لا تُحفظ، فتُرسل في زيارة تالية. العرض لا يتأثر */ }
  }

  return {
    /** يجمع ما عُرض فعلاً: الإيقاف والتقديم والإعادة من البداية لا تُحسب وقتاً. */
    watch(video, id) {
      if (sent.has(id)) return;
      let watched = 0;
      let last = null;
      const onTime = () => {
        const step = last === null ? 0 : video.currentTime - last;
        last = video.currentTime;
        if (video.paused || video.seeking || step <= 0 || step > MAX_STEP) return;
        watched += step;
        if (watched < VIEW_SECONDS) return;
        video.removeEventListener("timeupdate", onTime);
        record(id);
      };
      video.addEventListener("timeupdate", onTime);
      video.addEventListener("seeking", () => { last = null; });
    }
  };
}
