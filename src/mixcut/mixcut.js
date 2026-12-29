import { createApi } from "./api.js";
import {
  checkFile, checkVideo, createFeed, createLike, createPoller, LIMITS, pendingClips, sharedId, shareUrl, windowState
} from "./core.js";
import { setupModeration } from "./moderation.js";
import { attach, playback } from "./stream.js";
import { createUpload, readVideo } from "./upload.js";

const MESSAGES = {
  invalid_type: "الصيغ المقبولة: MP4 أو MOV أو WebM",
  invalid_size: "حجم الملف يجب ألا يتجاوز 100 ميغابايت",
  invalid_duration: `مدة المقطع يجب أن تكون بين ${LIMITS.minSec} و${LIMITS.maxSec} ثانية`,
  invalid_ratio: "المقطع يجب أن يكون عمودياً بنسبة 9:16",
  unreadable: "تعذّرت قراءة الفيديو. جرّب ملفاً آخر",
  not_authenticated: "سجّل الدخول أولاً",
  session_expired: "انتهت جلستك. سجّل الدخول من جديد",
  rate_limited: "وصلت إلى الحد المسموح. حاول لاحقاً",
  upload_already_finished: "اكتمل رفع هذا المقطع سابقاً",
  not_configured: "رفع الفيديو لم يكتمل إعداده على الخادم بعد. حاول لاحقاً",
  mixcut_not_found: "هذا المقطع لم يعد متاحاً",
  own_content: "لا يمكنك الإبلاغ عن مقطعك",
  invalid_user: "لا يمكنك حظر نفسك"
};
const messageOf = (error) => MESSAGES[error.code ?? error]
  ?? (navigator.onLine ? "حدث خطأ. حاول مرة أخرى" : "لا يوجد اتصال بالإنترنت");

/** رسالة محددة لفشل الرفع، بدل "حدث خطأ" العامة. */
export function uploadMessage(error, online = navigator.onLine) {
  if (MESSAGES[error.code]) return MESSAGES[error.code];
  if (!online) return "لا يوجد اتصال بالإنترنت. عُد إلى الشبكة ثم اضغط إعادة المحاولة";
  if (error.code === "upload_failed") return "انقطع رفع الفيديو. اضغط إعادة المحاولة لإكماله";
  if (error.status === 404) return "خدمة رفع الفيديو غير متاحة بعد";
  if (error.status >= 500) return "خدمة رفع الفيديو متوقفة مؤقتاً. حاول بعد قليل";
  if (!error.status) return "تعذّر الوصول إلى خدمة رفع الفيديو. حاول بعد قليل";
  return "تعذّر رفع الفيديو. حاول مرة أخرى";
}

const UNAVAILABLE = "مقاطع MixCut غير مفعّلة على الموقع حالياً، فلا يمكن مشاهدة الفيديو أو رفعه الآن";

/** دون MIXCUT_CDN_HOST: يبقى زر النشر ظاهراً ويشرح السبب، بدل اختفائه أو عدم استجابته. */
export function showUnavailable(root) {
  const $ = (name) => root.querySelector(`[data-mixcut="${name}"]`);
  console.warn("MixCut is off: MIXCUT_CDN_HOST or the Supabase settings were empty when the site was built.");
  $("sound").hidden = true;
  $("notice").hidden = false;
  $("noticeText").textContent = UNAVAILABLE;
  let timer;
  $("open").addEventListener("click", () => {
    $("toast").textContent = "رفع الفيديو غير مفعّل حالياً";
    clearTimeout(timer);
    timer = setTimeout(() => { $("toast").textContent = ""; }, 3500);
  });
}

const STATUS = { processing: "قيد المعالجة", ready: "منشور", failed: "تعذّر نشره", removed: "أزاله فريق VirMix" };

/** @param {{ client: import("@supabase/supabase-js").SupabaseClient, root: HTMLElement, cdnHost: string }} options */
export function initMixCut({ client, root, cdnHost }) {
  if (!cdnHost) {
    showUnavailable(root);
    return () => {};
  }
  const $ = (name) => root.querySelector(`[data-mixcut="${name}"]`);
  const api = createApi(client);
  const player = setupFeed({ $, api, cdnHost, toast });
  const stopPolling = setupUpload({ $, api, toast, onPublished: player.showNew });

  let toastTimer;
  function toast(text) {
    $("toast").textContent = text;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { $("toast").textContent = ""; }, 3500);
  }
  return () => {
    player.stop();
    stopPolling();
  };
}

// ---------- التصفح والتشغيل ----------

function setupFeed({ $, api, cdnHost, toast }) {
  const list = $("feed");
  let feed = createFeed(api.feed);
  const cards = [];
  let active = -1;
  let muted = true;
  // من يطلب تقليل الحركة يشغّل بنفسه
  let paused = matchMedia("(prefers-reduced-motion: reduce)").matches;

  const moderation = setupModeration({ $, api, toast, messageOf, onHidden: hide, onBlocked: restart });
  // الصوت لا يستمر خلف نافذة الإبلاغ أو الحظر
  for (const name of ["reportDialog", "blockDialog"]) $(name).addEventListener("close", resume);

  const observer = new IntersectionObserver((entries) => {
    for (const entry of entries) if (entry.isIntersecting) activate(Number(entry.target.dataset.index));
  }, { root: list, threshold: 0.6 });

  function activate(index) {
    if (index === active) return;
    const previous = active;
    active = index;
    // لا يتأثر إلا جوار الموضعين القديم والجديد، مهما طالت القائمة
    const affected = new Set([previous, index].flatMap(i => [i - 1, i, i + 1]));
    for (const i of affected) cards[i]?.setState(windowState(i, active));
    if (index >= cards.length - 3) loadMore();
  }

  async function play(video) {
    video.muted = muted;
    try {
      await video.play();
    } catch (error) {
      // المتصفح يمنع الصوت قبل تفاعل المستخدم: نعود إلى الكتم بدل التوقف
      if (error.name !== "NotAllowedError" || muted) return;
      setMuted(true);
      video.play().catch(() => {});
    }
  }

  function setMuted(value) {
    muted = value;
    $("sound").setAttribute("aria-pressed", String(!muted));
    $("sound").textContent = muted ? "🔇" : "🔊";
    const video = cards[active]?.video;
    if (video) video.muted = muted;
  }

  function createCard(item, index) {
    const urls = playback(item, cdnHost);
    const el = $("card").content.firstElementChild.cloneNode(true);
    const part = (name) => el.querySelector(`[data-part="${name}"]`);
    const card = { id: item.id, el, video: null, stream: null, setState };
    el.dataset.index = index;
    part("caption").textContent = item.caption;

    function setState(state) {
      if (state === "far") return unload();
      if (!card.video) mount();
      if (state === "near") return card.video.pause();
      part("error").hidden = true;
      const { video } = card;
      card.stream ??= attach(video, urls.src, () => { part("error").hidden = false; });
      // قد يتجاوزه المستخدم قبل أن يجهز البث
      card.stream.ready.then(() => {
        if (cards[active] === card && card.video === video && !paused && !document.hidden) play(video);
      }, () => {});
    }

    function mount() {
      const video = document.createElement("video");
      Object.assign(video, { loop: true, playsInline: true, muted: true, preload: "none", poster: urls.poster });
      video.onplaying = () => { part("tap").dataset.playing = "true"; };
      video.onpause = () => { part("tap").dataset.playing = "false"; };
      video.onerror = () => { if (video.getAttribute("src")) part("error").hidden = false; };
      part("frame").append(video);
      card.video = video;
    }

    // إزالة العنصر وحدها لا تحرّر الذاكرة والاتصال، فيُفرَّغ المصدر أولاً
    function unload() {
      if (!card.video) return;
      card.stream?.stop();
      card.stream = null;
      card.video.pause();
      card.video.removeAttribute("src");
      card.video.load();
      card.video.remove();
      card.video = null;
    }

    part("tap").addEventListener("click", () => {
      if (!card.video) return;
      paused = !card.video.paused;
      if (paused) card.video.pause();
      else play(card.video);
    });
    part("retry").addEventListener("click", () => {
      unload();
      paused = false;
      setState("active");
    });

    const showLike = ({ liked, count }, error) => {
      part("like").setAttribute("aria-pressed", String(liked));
      part("count").textContent = count.toLocaleString("ar", { notation: "compact" });
      if (error) toast(messageOf(error));
    };
    const like = createLike({ liked: item.liked_by_me, count: item.likes_count }, (liked) => api.setLike(item.id, liked), showLike);
    showLike({ liked: item.liked_by_me, count: item.likes_count });
    part("like").addEventListener("click", async () => {
      if (await api.isSignedIn()) like.toggle();
      else toast(MESSAGES.not_authenticated);
    });

    part("share").addEventListener("click", async () => {
      const url = shareUrl(item.id, location.href);
      try {
        if (navigator.share) return await navigator.share({ title: "MixCut", text: item.caption, url });
        await navigator.clipboard.writeText(url);
        toast("نُسخ رابط المقطع");
      } catch (error) {
        if (error.name !== "AbortError") prompt("انسخ رابط المقطع:", url);
      }
    });
    for (const action of ["report", "block"]) {
      part(action).addEventListener("click", async () => {
        card.video?.pause();
        await moderation[action](item);
        if (!$(`${action}Dialog`).open) resume();
      });
    }
    return card;
  }

  function append(items) {
    // مقطع من مصدر سابق لا رابط تشغيل له، فلا تظهر بطاقة معطّلة
    for (const item of items.filter(each => playback(each, cdnHost))) {
      const card = createCard(item, cards.length);
      cards.push(card);
      list.append(card.el);
      observer.observe(card.el);
    }
  }

  function drop(card) {
    card.setState("far");
    observer.unobserve(card.el);
    card.el.remove();
  }

  /** يزيل مقطعاً واحداً. المراقب يفعّل المقطع الذي يحل محله. */
  function hide(id) {
    const index = cards.findIndex(card => card.id === id);
    if (index < 0) return;
    drop(cards[index]);
    cards.splice(index, 1);
    cards.forEach((card, i) => { card.el.dataset.index = i; });
    active = -1;
    loadMore();
  }

  /** بعد الحظر: التغذية لا تكشف صاحب المقطع، فتُجلب من جديد دون مقاطعه. */
  function restart() {
    cards.forEach(drop);
    cards.length = 0;
    active = -1;
    feed = createFeed(api.feed);
    loadMore();
  }

  /** مقطع المستخدم صار جاهزاً. لا يُقاطَع من تجاوز أول القائمة. */
  function showNew() {
    if (active > 0) return toast("مقطعك جاهز. تجده أول القائمة عند تحديث الصفحة");
    restart();
    toast("نُشر مقطعك");
  }

  function resume() {
    const video = cards[active]?.video;
    if (video && !paused && !document.hidden) play(video);
  }

  function showNotice(text, canRetry = false) {
    $("notice").hidden = !text;
    $("noticeText").textContent = text ?? "";
    $("reload").hidden = !canRetry;
  }

  async function loadMore() {
    const current = feed;
    try {
      const items = await current.next();
      // أُعيد التحميل بعد حظر أثناء الانتظار: صفحة التغذية القديمة تُهمل
      if (current !== feed) return;
      append(items);
      // صفحة كلها مقاطع قديمة لا تُعرض: ننتقل إلى التالية
      if (!cards.length && !feed.done) return loadMore();
      showNotice(cards.length || !feed.done ? null : "لا توجد مقاطع بعد. كن أول من ينشر");
    } catch (error) {
      if (current !== feed) return;
      if (cards.length) toast(messageOf(error));
      else showNotice(messageOf(error), true);
    }
  }

  async function start() {
    const id = sharedId(location.search);
    if (id) {
      const shared = await api.get(id).catch(() => null);
      if (shared) append(feed.unique([shared]));
      else toast(MESSAGES.mixcut_not_found);
    }
    await loadMore();
  }

  const onVisibility = () => {
    if (document.hidden) cards[active]?.video?.pause();
    else if (!$("reportDialog").open && !$("blockDialog").open) resume();
  };
  const onOnline = () => { if (!feed.done && active >= cards.length - 3) loadMore(); };

  $("sound").addEventListener("click", () => setMuted(!muted));
  $("reload").addEventListener("click", loadMore);
  document.addEventListener("visibilitychange", onVisibility);
  addEventListener("online", onOnline);
  setMuted(true);
  start();

  return {
    showNew,
    stop() {
      observer.disconnect();
      document.removeEventListener("visibilitychange", onVisibility);
      removeEventListener("online", onOnline);
      cards.forEach(card => card.setState("far"));
    }
  };
}

// ---------- الرفع ----------

function setupUpload({ $, api, toast, onPublished }) {
  const dialog = $("dialog");
  const input = $("file");
  const submit = $("submit");
  let selected = null;
  let upload = null;
  let busy = false;

  const say = (text, tone = "") => {
    $("uploadStatus").textContent = text;
    $("uploadStatus").dataset.tone = tone;
  };
  const emptyName = $("fileName").textContent;
  const emptyHint = $("fileHint").textContent;
  /** الملف المختار داخل منطقة الرفع، ولو كان مرفوضاً. */
  function showFile(file) {
    $("drop").classList.toggle("chosen", Boolean(file));
    $("fileName").textContent = file?.name ?? emptyName;
    $("fileHint").textContent = file ? `${(file.size / 1024 / 1024).toFixed(1)} ميغابايت. اضغط لتغييره` : emptyHint;
  }
  const showCount = () => { $("captionCount").textContent = `${$("captionInput").value.length} / ${LIMITS.caption}`; };
  const warnBeforeLeaving = (event) => event.preventDefault();

  function reset() {
    selected = upload = null;
    $("form").reset();
    submit.disabled = true;
    submit.textContent = "نشر";
    $("progress").hidden = true;
    showFile(null);
    showCount();
  }

  /** حالة كل مقطع في آخر تحديث، لمعرفة ما صار جاهزاً. */
  let mine = new Map();
  let pending = [];
  let checkedOld = false;

  /** يعيد true ما دام بينها مقطع قيد المعالجة. */
  async function showMine() {
    const items = await api.mine().catch(() => null);
    // انقطاع عابر: تبقى القائمة كما هي ويستمر الانتظار
    if (!items) return pending.length > 0;
    pending = pendingClips(items);
    const published = items.some(({ id, status }) => status === "ready" && mine.get(id) === "processing");
    const unchanged = items.length === mine.size && items.every(({ id, status }) => mine.get(id) === status);
    mine = new Map(items.map(({ id, status }) => [id, status]));
    if (published) onPublished();
    if (!unchanged) renderMine(items);
    return pending.length > 0;
  }

  const poller = createPoller(async () => {
    // يكمل ما فات الـ Webhook. فشله لا يهم: القائمة تُقرأ بعده على أي حال
    await Promise.allSettled(pending.map(({ id }) => api.checkStatus(id)));
    return showMine();
  });
  async function refreshMine() {
    // المقطع الذي أُغلقت صفحته أثناء المعالجة ولم يصل إشعاره يُفحص مرة عند العودة، مهما كان قديماً
    if (!checkedOld) {
      checkedOld = true;
      const items = await api.mine().catch(() => []);
      await Promise.allSettled(items.filter(({ status }) => status === "processing").map(({ id }) => api.checkStatus(id)));
    }
    if (await showMine() && !document.hidden) poller.start();
    else poller.stop();
  }
  // الصفحة المخفية لا تسأل الخادم، وتُحدَّث فور العودة إليها
  const onVisibility = () => {
    if (document.hidden) poller.stop();
    else if (pending.length) refreshMine();
  };
  document.addEventListener("visibilitychange", onVisibility);
  addEventListener("pagehide", poller.stop);

  function renderMine(items) {
    $("mine").replaceChildren(...items.map(({ caption, status }) => {
      const row = document.createElement("li");
      const icon = document.createElement("span");
      icon.className = "publish-icon";
      icon.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="3" width="12" height="18" rx="3"/><path d="m10.5 9 4 3-4 3z"/></svg>';
      const name = document.createElement("bdi");
      name.textContent = name.title = caption || "بلا وصف";
      const badge = document.createElement("span");
      badge.className = "publish-badge";
      badge.dataset.status = status;
      badge.textContent = STATUS[status];
      row.append(icon, name, badge);
      return row;
    }));
    $("mineTitle").hidden = !items.length;
  }

  $("open").addEventListener("click", async () => {
    if (!await api.isSignedIn()) return toast(MESSAGES.not_authenticated);
    say("");
    dialog.showModal();
    refreshMine();
  });
  $("close").addEventListener("click", () => dialog.close());
  // Esc أثناء الرفع لا يخفي التقدّم
  dialog.addEventListener("cancel", (event) => { if (busy) event.preventDefault(); });

  input.addEventListener("change", async () => {
    selected = upload = null;
    submit.disabled = true;
    const file = input.files[0];
    showFile(file);
    say("");
    if (!file) return;
    say("جارٍ فحص الملف…");
    try {
      const problem = checkFile(file);
      if (problem) throw problem;
      const video = await readVideo(file);
      if (input.files[0] !== file) return;
      const invalid = checkVideo(video);
      if (invalid) throw invalid;
      selected = { file, durationSec: Math.round(video.duration) };
      submit.disabled = false;
      say("الملف جاهز للنشر");
    } catch (error) {
      say(messageOf(error), "error");
    }
  });

  // تغيير الوصف بعد محاولة فاشلة يبدأ رفعاً جديداً، لأن السجل السابق حُفظ بالوصف القديم
  $("captionInput").addEventListener("input", () => {
    upload = null;
    showCount();
  });

  $("form").addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!selected || busy) return;
    busy = true;
    submit.disabled = input.disabled = $("captionInput").disabled = $("close").disabled = true;
    $("progress").hidden = false;
    addEventListener("beforeunload", warnBeforeLeaving);
    say("جارٍ الرفع… أبقِ الصفحة مفتوحة");
    try {
      upload ??= createUpload({
        ...selected, caption: $("captionInput").value.trim(), api,
        onProgress: (ratio) => { $("progress").value = ratio; }
      });
      await upload.start();
      reset();
      say("اكتمل الرفع. تتحدث الحالة أدناه تلقائياً حتى يُنشر المقطع، ويمكنك إغلاق الصفحة");
      refreshMine();
    } catch (error) {
      console.error("mixcut upload:", error.code ?? error.message, error.status ?? "");
      say(uploadMessage(error), "error");
      submit.disabled = false;
      submit.textContent = "إعادة المحاولة";
    } finally {
      busy = false;
      input.disabled = $("captionInput").disabled = $("close").disabled = false;
      removeEventListener("beforeunload", warnBeforeLeaving);
    }
  });

  // من "رفع فيديو من الهاتف" في الشاشة الرئيسية: تفتح النافذة مباشرة، مرة واحدة
  if (location.hash === "#upload") {
    history.replaceState(null, "", location.pathname + location.search);
    $("open").click();
  }

  return () => {
    poller.stop();
    document.removeEventListener("visibilitychange", onVisibility);
    removeEventListener("pagehide", poller.stop);
  };
}
