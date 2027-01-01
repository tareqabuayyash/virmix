// أحداث المشاهدة لترتيب MixCut (20270121): تُجمع في الذاكرة وتُرسل دفعات. للمسجّلين فقط، والخادم يحسب الإكمال والتخطي.
/** أقل تشغيل يُعدّ مشاهدة: مرور سريع قبل أن يبدأ الفيديو ليس تخطياً. */
const MIN_WATCH_MS = 250;
/** فرق أكبر بين تحديثين قفزة في الفيديو لا تشغيل. */
const MAX_STEP = 2;
export const FLUSH_MS = 30000;
/** يُرسل قبل الموعد إذا اجتمع هذا العدد. */
export const FLUSH_AT = 10;
/** حد record_video_events. */
const MAX_BATCH = 20;
const MAX_PENDING = 100;

/** send(events): وعد. يرمي خطأ فيه missing = true إن لم تكن الدالة موجودة، فيتوقف الجمع. */
export function createWatchEvents({ send, doc = globalThis.document }) {
  /** المعرّف ← { watch_ms, saved, shared, commented, dirty, video } */
  let clips = new Map();
  let timer = null;
  let sending = false;
  let stopped = false;

  const entry = (id) => {
    if (!clips.has(id)) clips.set(id, { watch_ms: 0, dirty: false, video: null });
    return clips.get(id);
  };
  const isPlaying = ({ video }) => Boolean(video && !video.paused && !video.ended);
  /** المقطع العامل الآن ينتظر: إرساله في ثانيته الأولى يسجله تخطياً. */
  const ready = (all) => [...clips].filter(([, clip]) => clip.dirty && (all || !isPlaying(clip)));

  function changed(clip) {
    clip.dirty = true;
    if (stopped) return;
    if (ready(false).length >= FLUSH_AT) flush();
    else timer ??= setTimeout(flush, FLUSH_MS);
  }

  /** all: الصفحة تُغلق أو تُخفى، فلا فرصة ثانية. */
  async function flush({ all = false } = {}) {
    clearTimeout(timer);
    timer = null;
    if (stopped || sending) return;
    const batch = ready(all).slice(0, MAX_BATCH);
    if (!batch.length) {
      if (ready(true).length) timer = setTimeout(flush, FLUSH_MS);
      return;
    }
    sending = true;
    for (const [, clip] of batch) clip.dirty = false;
    try {
      await send(batch.map(([id, { watch_ms, saved, shared, commented }]) => ({
        id, watch_ms: Math.round(watch_ms), ...(saved && { saved }), ...(shared && { shared }), ...(commented && { commented })
      })));
    } catch (error) {
      if (error.missing) stop();
      // انقطاع: تُعاد مع الدفعة التالية، وتكرارها على الخادم لا يزيد شيئاً. الأقدم يسقط قبل أن تكبر الذاكرة
      else for (const [, clip] of batch) clip.dirty = true;
      for (const id of [...clips.keys()].slice(0, Math.max(0, clips.size - MAX_PENDING))) clips.delete(id);
    } finally { sending = false; }
    if (!stopped && ready(true).length) timer ??= setTimeout(flush, FLUSH_MS);
  }

  const onHide = () => { if (doc.hidden) flush({ all: true }); };
  doc?.addEventListener("visibilitychange", onHide);

  function stop() {
    stopped = true;
    clearTimeout(timer);
    timer = null;
    clips = new Map();
    doc?.removeEventListener("visibilitychange", onHide);
  }

  return {
    flush,
    /** حساب آخر أو خروج: لا يُرسل شيء باسم غير صاحبه. */
    stop,
    watch(video, id) {
      if (stopped) return;
      let last = null;
      video.addEventListener("timeupdate", () => {
        const step = last === null ? 0 : video.currentTime - last;
        last = video.currentTime;
        if (stopped || video.paused || video.seeking || step <= 0 || step > MAX_STEP) return;
        const clip = entry(id);
        clip.video = video;
        clip.watch_ms += step * 1000;
        if (clip.watch_ms >= MIN_WATCH_MS && !clip.dirty) changed(clip);
      });
      video.addEventListener("seeking", () => { last = null; });
    },
    /** kind: saved أو shared أو commented. */
    mark(id, kind) {
      if (stopped) return;
      const clip = entry(id);
      if (clip[kind]) return;
      clip[kind] = true;
      changed(clip);
    }
  };
}
