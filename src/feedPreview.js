// معاينة المقاطع داخل الخلاصة: المقطع الظاهر وحده يعمل، والضغط عليه يفتح MixCut كما كان.
import { playWithSound } from "./lib/soundPref.js";
import { attach } from "./mixcut/stream.js";

const VISIBLE = 0.6;
/** تمرير سريع لا يبدأ تحميل كل ما يمر به. */
const SETTLE_MS = 250;

const SOUND_ICON = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5z"/><path class="on" d="M15.5 9a4.2 4.2 0 0 1 0 6M18 6.5a7.8 7.8 0 0 1 0 11"/><path class="off" d="m16 9.5 5 5M21 9.5l-5 5"/></svg>`;

/** من يطلب تقليل الحركة أو توفير البيانات تبقى له الصورة وزر التشغيل. */
export const previewAllowed = () =>
  !matchMedia("(prefers-reduced-motion: reduce)").matches && !navigator.connection?.saveData;

/** sound: من createSoundPref. watch(video, id): يحتسب المشاهدة، بعد تشغيل المستخدم للصوت لا مع المعاينة وحدها. */
export function createFeedPreview({ sound, watch }) {
  /** frame ← { urls, id, toggle, ratio } */
  const cards = new Map();
  /** { frame, video, stream, watched } للمعاينة العاملة. */
  let current = null;
  let suspended = false;
  let timer = null;
  let observer = null;

  /** مع أول بطاقة: زائر دون مقاطع لا يحتاج شيئاً من هذا. */
  function listen() {
    observer = new IntersectionObserver(onVisible, { threshold: [0, VISIBLE, 1] });
    // منع المتصفح الصوت لأن المستخدم لم يتفاعل بعد: أول نقرة في الصفحة تعيده. زر الصوت له معالجه
    document.addEventListener("click", (event) => {
      if (!current || suspended || !sound.on || !current.video.muted || event.target.closest(".clip-sound")) return;
      play();
    });
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) current?.video.pause();
      else if (current) play();
      else schedule();
    });
    // أُغلقت نافذة كانت تغطي الخلاصة، كشاشة الدخول
    document.addEventListener("close", schedule, true);
  }

  function onVisible(entries) {
    for (const { target, intersectionRatio } of entries) if (cards.has(target)) cards.get(target).ratio = intersectionRatio;
    if (current && cards.get(current.frame).ratio < VISIBLE) stop();
    schedule();
  }

  function schedule() {
    clearTimeout(timer);
    timer = setTimeout(pick, SETTLE_MS);
  }

  function pick() {
    if (suspended || document.hidden || current || !previewAllowed() || document.querySelector("dialog[open]")) return;
    const [best] = [...cards].filter(([frame, { ratio }]) => ratio >= VISIBLE && frame.isConnected).sort(([, a], [, b]) => b.ratio - a.ratio);
    if (best) start(...best);
  }

  function start(frame, { urls }) {
    const video = document.createElement("video");
    Object.assign(video, { playsInline: true, loop: true, poster: urls.poster });
    video.tabIndex = -1;
    video.setAttribute("aria-hidden", "true");
    const mine = current = { frame, video, stream: null, watched: false };
    // تعذّرت المعاينة: تبقى الصورة وزر التشغيل، دون رسالة خطأ لشيء لم يطلبه المستخدم
    const fail = () => {
      if (current !== mine) return;
      cards.get(frame).ratio = 0;
      stop();
    };
    video.addEventListener("error", () => { if (video.getAttribute("src")) fail(); });
    video.addEventListener("playing", () => { if (current === mine) frame.classList.add("previewing"); });
    frame.prepend(video);
    mine.stream = attach(video, urls.src, fail);
    mine.stream.ready.then(() => { if (current === mine) play(); }, () => {});
  }

  async function play() {
    const mine = current;
    if (!mine || suspended) return;
    const result = await playWithSound(mine.video, sound.on);
    if (current !== mine) return;
    show();
    if (result === "failed") stop();
  }

  function show() {
    if (!current) return;
    const { toggle } = cards.get(current.frame);
    toggle.setAttribute("aria-pressed", String(!current.video.muted));
    toggle.hidden = false;
  }

  function stop() {
    if (!current) return;
    const { frame, video, stream } = current;
    current = null;
    stream?.stop();
    video.pause();
    video.removeAttribute("src");
    video.load();
    video.remove();
    frame.classList.remove("previewing");
    if (cards.has(frame)) cards.get(frame).toggle.hidden = true;
  }

  function countView() {
    if (current.watched) return;
    current.watched = true;
    watch(current.video, cards.get(current.frame).id);
  }

  async function toggleSound(frame) {
    if (current?.frame !== frame) return;
    const on = current.video.muted;
    sound.set(on);
    if (on) countView();
    if (on) await play();
    else current.video.muted = true;
    show();
  }

  return {
    add(frame, { urls, id }) {
      if (!observer) listen();
      const toggle = document.createElement("button");
      Object.assign(toggle, { type: "button", className: "clip-sound", innerHTML: SOUND_ICON, hidden: true });
      toggle.setAttribute("aria-label", "الصوت");
      toggle.addEventListener("click", () => toggleSound(frame));
      frame.append(toggle);
      cards.set(frame, { urls, id, toggle, ratio: 0 });
      observer.observe(frame);
    },
    /** بعد إعادة رسم الخلاصة: نقل العنصر يوقف الفيديو دون أن تتغير رؤيته. */
    sync() {
      if (current && !current.frame.isConnected) stop();
      if (current?.video.paused && !document.hidden) play();
    },
    /** عرض آخر فوق الصفحة: لا صوت أو تحميل خلفه. */
    suspend() {
      suspended = true;
      clearTimeout(timer);
      stop();
    },
    resume() {
      suspended = false;
      schedule();
    },
    /** حساب آخر: البطاقات كلها تُبنى من جديد. */
    reset() {
      clearTimeout(timer);
      stop();
      for (const frame of cards.keys()) observer.unobserve(frame);
      cards.clear();
    }
  };
}
