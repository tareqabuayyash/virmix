// نسختا الجولة الأولى كطبقة فوق MixCut، دون تعديل src/mixcut. ما يُرشَّح يُكتب من جديد داخل المشغّل في PR مستقل.
const RETRY_MS = 1200;
const IDLE_MS = 3000;
const DOUBLE_MS = 260;
/** مهلة تُهمل فيها الضغطات بعد إغلاق العرض: ضغطة الرجوع الثانية تصيب ما كان تحته. */
const GUARD_MS = 400;

const HINT = "المس الشاشة لتشغيل الصوت";
const calmMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
const cardOf = (node) => node.closest(".mixcut-card");
const videoOf = (card) => card?.querySelector("video") ?? null;

/** name: "now" (الموقع كما هو) أو "calm" (محافظة) أو "bold" (جريئة). */
export function applyVariant(name, { sound }) {
  document.body.dataset.variant = name;
  if (name === "now") return;
  const bold = name === "bold";

  /** البطاقة المعروضة الآن: الوحيدة التي يعمل فيديوها أو أوقفه المستخدم. */
  function activeCard() {
    const feed = document.querySelector(".mixcut-view[open] .mixcut-feed");
    if (!feed) return null;
    const top = feed.getBoundingClientRect().top;
    return [...feed.children].find(card => Math.abs(card.getBoundingClientRect().top - top) < 5) ?? null;
  }
  const soundBlocked = (video) => Boolean(video && sound.on && video.muted && !video.paused);

  // ---------- الصوت ----------

  /** اللمسة التي تعيد الصوت لا توقف الفيديو معها. */
  function restoreSound(video) {
    video.muted = false;
    document.querySelector('[data-mixcut="sound"]').setAttribute("aria-pressed", "true");
    if (bold && !calmMotion()) fadeIn(video);
    showHint();
  }
  function fadeIn(video) {
    const began = performance.now();
    const step = (now) => {
      video.volume = Math.min(1, Math.max(0, (now - began) / 600));
      if (video.volume < 1 && !video.muted) requestAnimationFrame(step);
      else video.volume = 1;
    };
    video.volume = 0;
    requestAnimationFrame(step);
  }
  function showHint() {
    const root = document.querySelector(".mixcut-view[open] .mixcut");
    if (!root) return;
    let hint = root.querySelector(".vx-hint");
    if (!hint) {
      hint = Object.assign(document.createElement("p"), { className: "vx-hint" });
      hint.setAttribute("role", "status");
      root.append(hint);
    }
    const text = soundBlocked(videoOf(activeCard())) ? HINT : "";
    if (hint.textContent !== text) hint.textContent = text;
  }

  // ---------- الرجوع ----------

  let closedAt = -Infinity;
  document.addEventListener("close", (event) => { if (event.target.matches(".mixcut-view")) closedAt = performance.now(); }, true);
  document.addEventListener("click", (event) => {
    // detail = 0: لوحة المفاتيح أو قارئ الشاشة، ولا تأتي منها ضغطة مكررة بالخطأ
    if (event.detail === 0 || performance.now() - closedAt > GUARD_MS) return;
    event.preventDefault();
    event.stopImmediatePropagation();
  }, true);

  // ---------- اللمس ----------

  let pendingTap = null;
  document.addEventListener("click", (event) => {
    const tap = event.target.closest?.(".mixcut-tap");
    if (!tap) return;
    const card = cardOf(tap);
    const video = videoOf(card);
    if (soundBlocked(video)) {
      event.stopImmediatePropagation();
      return restoreSound(video);
    }
    if (!bold || event.detail === 0 || tap.dataset.vxPass) return;
    // لمستان: إعجاب فقط، ولا تلغيه أبداً. لمسة واحدة: تشغيل أو إيقاف بعد مهلة قصيرة
    event.stopImmediatePropagation();
    if (pendingTap?.tap === tap) {
      clearTimeout(pendingTap.timer);
      pendingTap = null;
      const like = card.querySelector('[data-part="like"]');
      if (like.getAttribute("aria-pressed") !== "true") like.click();
      return burst(card, event);
    }
    pendingTap = {
      tap,
      timer: setTimeout(() => {
        pendingTap = null;
        tap.dataset.vxPass = "1";
        tap.click();
        delete tap.dataset.vxPass;
      }, DOUBLE_MS)
    };
  }, true);

  function burst(card, { clientX, clientY }) {
    if (calmMotion()) return;
    const area = card.getBoundingClientRect();
    const heart = Object.assign(document.createElement("span"), { className: "vx-heart", textContent: "♥" });
    heart.setAttribute("aria-hidden", "true");
    heart.style.left = `${clientX - area.left}px`;
    heart.style.top = `${clientY - area.top}px`;
    card.append(heart);
    heart.addEventListener("animationend", () => heart.remove());
  }

  // ---------- فشل المقطع ----------

  const tried = new WeakSet();
  function onError(card) {
    const panel = card.querySelector('[data-part="error"]');
    if (panel.hidden) return;
    if (!panel.querySelector(".vx-next")) {
      const next = Object.assign(document.createElement("button"), { type: "button", className: "mixcut-btn vx-next", textContent: "المقطع التالي" });
      next.addEventListener("click", () => cardOf(next).nextElementSibling?.scrollIntoView({ behavior: calmMotion() ? "auto" : "smooth" }));
      panel.append(next);
    }
    panel.querySelector(".vx-next").hidden = !card.nextElementSibling;
    if (tried.has(card)) return card.classList.remove("vx-retrying");
    // عطل عابر: محاولة واحدة صامتة قبل إظهار الخطأ
    tried.add(card);
    card.classList.add("vx-retrying");
    setTimeout(() => {
      if (!panel.hidden && card.isConnected && activeCard() === card) panel.querySelector('[data-part="retry"]').click();
      else card.classList.remove("vx-retrying");
    }, RETRY_MS);
  }
  addEventListener("online", () => {
    const card = activeCard();
    if (card && !card.querySelector('[data-part="error"]').hidden) card.querySelector('[data-part="retry"]').click();
  });

  // ---------- خلفية من صورة المقطع، وهدوء الأزرار (الجريئة) ----------

  function paintBackdrop(card) {
    const poster = videoOf(card)?.poster;
    if (bold && poster && !card.style.getPropertyValue("--vx-poster")) card.style.setProperty("--vx-poster", `url("${poster}")`);
  }
  let idle = null;
  function wake() {
    if (!bold) return;
    const view = document.querySelector(".mixcut-view");
    view?.classList.remove("vx-idle");
    clearTimeout(idle);
    idle = setTimeout(() => {
      const video = videoOf(activeCard());
      // المتوقف، ومن يتنقل بلوحة المفاتيح، ومن فتح لوحة: الأزرار تبقى واضحة
      if (video && !video.paused && !view.querySelector("dialog[open]") && !view.querySelector(":focus-visible")) view.classList.add("vx-idle");
    }, IDLE_MS);
  }
  for (const type of ["pointerdown", "pointermove", "keydown", "scroll"]) document.addEventListener(type, wake, true);

  // المشغّل لا يعلن أحداثه، فتُراقب بطاقاته
  new MutationObserver((records) => {
    for (const { type, target } of records) {
      if (type === "attributes" && target.dataset.part === "error") onError(cardOf(target));
      const card = target.closest?.(".mixcut-card");
      if (card) paintBackdrop(card);
    }
  }).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["hidden"] });
  for (const type of ["playing", "pause", "volumechange"]) document.addEventListener(type, () => { showHint(); if (type === "playing") wake(); }, true);
  document.addEventListener("playing", (event) => cardOf(event.target)?.classList.remove("vx-retrying"), true);
}
