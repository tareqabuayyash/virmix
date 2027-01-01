// سؤال دوري مضبوط التكلفة: والصفحة ظاهرة، والشبكة متصلة، والمستخدم نشط فقط. لا طلب من تبويب في الخلفية.
export const POLL_MS = 45000;
/** أقصى تباعد بعد فشل متكرر. */
export const MAX_POLL_MS = 600000;
/** دون لمس أو كتابة هذه المدة يتوقف، ويعود مع أول حركة. */
export const IDLE_MS = 600000;
/** عودة سريعة إلى التبويب لا تكرر الطلب. */
const FRESH_MS = 15000;

/** run(): يرمي عند الفشل، فيتضاعف الانتظار. */
export function createPoller({ run, doc = document, win = window, random = Math.random }) {
  let on = false;
  let timer = null;
  let failures = 0;
  let ranAt = -Infinity;
  let usedAt = Date.now();
  let running = null;

  const idle = () => Date.now() - usedAt >= IDLE_MS;
  const allowed = () => on && !doc.hidden && win.navigator?.onLine !== false && !idle();

  /** حول الموعد بعُشره، فلا تسأل كل الأجهزة في اللحظة نفسها. */
  const wait = () => Math.min(MAX_POLL_MS, POLL_MS * 2 ** failures) * (0.9 + random() * 0.2);

  function schedule(delay) {
    clearTimeout(timer);
    if (allowed()) timer = setTimeout(tick, delay);
  }

  /** طلب واحد في كل وقت: نداء ثانٍ يستلم الجاري نفسه. */
  function ask() {
    running ??= (async () => {
      ranAt = Date.now();
      try {
        await run();
        failures = 0;
        return true;
      } catch {
        failures++;
        return false;
      } finally { running = null; }
    })();
    return running;
  }

  async function tick() {
    if (!allowed()) return;
    await ask();
    schedule(wait());
  }

  function resume() {
    if (!allowed()) return clearTimeout(timer);
    const age = Date.now() - ranAt;
    if (age >= FRESH_MS) tick();
    else schedule(Math.max(FRESH_MS, wait() - age));
  }

  doc.addEventListener("visibilitychange", () => {
    if (!doc.hidden) usedAt = Date.now();
    resume();
  });
  win.addEventListener("online", () => {
    failures = 0;
    resume();
  });
  win.addEventListener("offline", () => clearTimeout(timer));
  for (const type of ["pointerdown", "keydown"]) {
    doc.addEventListener(type, () => {
      const slept = idle();
      usedAt = Date.now();
      if (slept) resume();
    }, { passive: true, capture: true });
  }

  return {
    start() {
      on = true;
      failures = 0;
      usedAt = Date.now();
      return tick();
    },
    stop() {
      on = false;
      clearTimeout(timer);
    },
    /** زر التحديث، أو حدث يستدعي قراءة فورية. يعيد true إن نجح. */
    async now() {
      const done = await ask();
      schedule(wait());
      return done;
    }
  };
}
