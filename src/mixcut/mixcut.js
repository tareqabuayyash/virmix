import { clipLabel } from "../lib/reposts.js";
import { createSoundPref, playWithSound } from "../lib/soundPref.js";
import { paintLoadedAvatar } from "../onboarding.js";
import { openRepostSheet } from "../repostSheet.js";
import { createApi } from "./api.js";
import { createFeed, createLike, sharedId, shareUrl, windowState } from "./core.js";
import { setupModeration } from "./moderation.js";
import { createPublishCard } from "./publish.js";
import { MESSAGES, messageOf } from "./publisher.js";
import { setupSheets } from "./sheets.js";
import { attach, playback } from "./stream.js";

/** ما يُعرض ما لم يعرّفه authorOf. */
const COMMUNITY = { name: "مقطع من مجتمع VirMix", avatarUrl: null, letter: "M", linked: false };
/**
 * زر صاحب المقطع: "profile" لمقطع صاحب الحساب، و"follow" لمقطع غيره.
 * null: صفحة لا تعرف مقاطع صاحب الحساب، فقد يكون المقطع له.
 */
export const authorAction = (author) => (author?.linked === undefined ? null : author.linked ? "profile" : "follow");
const compact = (count) => count.toLocaleString("ar", { notation: "compact" });

/** نص الوصف مع تمييز الكلمات المفتاحية (#وسم). عناصر نصية فقط، فلا يُفسَّر الوصف كـ HTML. */
export const captionParts = (caption) =>
  (caption ?? "").split(/(#[\p{L}\p{N}_]+)/u).filter(Boolean).map(text => ({ text, tag: /^#[\p{L}\p{N}_]+$/u.test(text) }));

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

/**
 * startId: يبدأ منه العرض، ودونه من ?v= في الرابط أو من أول مقطع. watch(video, id): لاحتساب المشاهدة.
 * authorOf(item): { name, avatarUrl, letter, linked, open }. onAuthor(item): يفتح صفحة الملف العام حين تكون open. حدث virmix:authors: تغيّرت الأسماء.
 * onProfile: فتح ملف صاحب الحساب. comments: { list, add }، ودونها يختفي زرها. count(id) وopen(id): تعليقات الخادم، وحدث virmix:comments: تغيّرت أعدادها.
 * sound: من createSoundPref، مشترك مع الصفحة.
 * likes: { bind(item, render) } حالة إعجاب مشتركة مع الصفحة. دونها حالة مستقلة لهذا العرض.
 * saves: { has(id), toggle(item) }، ودونها يختفي زر الحفظ.
 * repost(source, comment, item): ينشر مشاركة المقطع في ملف المستخدم.
 * onChange: نُشر مقطع أو أُخفي، فما يعرضه غير هذا العرض صار قديماً.
 * @param {{ client: import("@supabase/supabase-js").SupabaseClient, root: HTMLElement, cdnHost: string, startId?: string | null, watch?: (video: HTMLVideoElement, id: string) => void, authorOf?: Function, onAuthor?: (item: object) => void, onProfile?: () => void, comments?: { list: Function, add: Function }, saves?: { has: Function, toggle: Function }, likes?: { bind: Function }, sound?: { on: boolean, set: Function }, repost: Function, onChange?: () => void }} options
 */
export function initMixCut({ client, root, cdnHost, startId = null, watch, authorOf = null, onAuthor, onProfile, comments = null, saves = null, likes = null, sound = createSoundPref(localStorage), repost, onChange = () => {} }) {
  if (!cdnHost) {
    showUnavailable(root);
    return () => {};
  }
  const $ = (name) => root.querySelector(`[data-mixcut="${name}"]`);
  const api = createApi(client);
  const player = setupFeed({ $, root, api, cdnHost, toast, startId, watch, authorOf, onAuthor, onProfile, comments, saves, likes, sound, repost, onChange });
  // البطاقة جزء من الصفحة: تحل محل المقاطع ما دامت مفتوحة، ثم تعود المقاطع إلى موضعها
  const publish = createPublishCard({
    root: $("publish"), api, toast, onPublished: player.showNew,
    onToggle(open) {
      root.classList.toggle("publishing", open);
      $("open").hidden = $("sound").hidden = open;
      if (open) player.pause();
      else player.resume();
    }
  });
  $("open").addEventListener("click", publish.open);

  let toastTimer;
  function toast(text) {
    $("toast").textContent = text;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { $("toast").textContent = ""; }, 3500);
  }
  return () => {
    player.stop();
    publish.stop();
  };
}

// ---------- التصفح والتشغيل ----------

function setupFeed({ $, root, api, cdnHost, toast, startId, watch, authorOf, onAuthor, onProfile, comments, saves, likes, sound, repost, onChange }) {
  const list = $("feed");
  let feed = createFeed(api.feed);
  const cards = [];
  let active = -1;
  /** التغذية التي يجري جلب صفحة منها الآن. */
  let loading = null;
  // من يطلب تقليل الحركة يشغّل بنفسه
  let paused = matchMedia("(prefers-reduced-motion: reduce)").matches;

  const moderation = setupModeration({ $, api, toast, messageOf, onHidden: hide, onBlocked: restart });
  const sheets = setupSheets({
    $, comments, onReport: (item) => moderate("report", item), onBlock: (item) => moderate("block", item)
  });
  function share(item) {
    const author = authorOf?.(item);
    openRepostSheet({
      label: clipLabel(author?.linked ? author.name : null), text: item.caption, clip: true,
      image: playback(item, cdnHost).poster, url: shareUrl(item.id, location.href), toast,
      onPublish: (comment) => repost({ kind: "clip", id: item.id }, comment, item)
    });
  }
  async function moderate(action, item) {
    cards[active]?.video?.pause();
    await moderation[action](item);
    if (!$(`${action}Dialog`).open) resume();
  }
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
    await playWithSound(video, sound.on);
    showSound();
  }

  /** الزر يعرض ما يُسمع فعلاً: التفضيل قد يكون "صوت" والمتصفح منعه. */
  function showSound() {
    const video = cards[active]?.video;
    $("sound").setAttribute("aria-pressed", String(video && !video.paused ? !video.muted : sound.on));
  }

  function toggleSound() {
    const video = cards[active]?.video;
    sound.set($("sound").getAttribute("aria-pressed") !== "true");
    if (video) {
      // التشغيل من جديد داخل النقرة نفسها يسمح به المتصفح
      if (sound.on && !video.paused) return void play(video);
      video.muted = !sound.on;
    }
    showSound();
  }

  /** طلب المستخدم الصوت ومنعه المتصفح، فالمقطع يعمل مكتوماً. */
  const soundBlocked = (video) => sound.on && video.muted && !video.paused;

  /** منع المتصفح الصوت قبل تفاعل المستخدم: أول نقرة في العرض تعيده، وزر الصوت له معالجه. */
  function restoreSound(event) {
    const video = cards[active]?.video;
    if (!video || !sound.on || !video.muted || event.target.closest('[data-mixcut="sound"]')) return;
    video.muted = false;
    showSound();
  }

  function createCard(item, index) {
    const urls = playback(item, cdnHost);
    const el = $("card").content.firstElementChild.cloneNode(true);
    const part = (name) => el.querySelector(`[data-part="${name}"]`);
    const card = { id: item.id, el, video: null, stream: null, setState, showAuthor, showComments };
    el.dataset.index = index;
    part("caption").append(...captionParts(item.caption).map(({ text, tag }) => {
      if (!tag) return text;
      const mark = document.createElement("b");
      mark.textContent = text;
      return mark;
    }));

    /** مقاطعي قد تُعرف بعد رسم البطاقة، فيُعاد مع كل ظهور. */
    function showAuthor() {
      const author = authorOf?.(item);
      const { name, avatarUrl, letter } = author ?? COMMUNITY;
      part("author").textContent = name;
      paintLoadedAvatar(part("avatar"), avatarUrl, letter);
      for (const action of ["profile", "follow"]) part(action).hidden = authorAction(author) !== action;
      part("openAuthor").hidden = !author?.linked && !author?.open;
      part("openAuthor").setAttribute("aria-label", `الصفحة الشخصية: ${name}`);
    }
    function showExpand() {
      const caption = part("caption");
      if (!caption.classList.contains("open")) part("expand").hidden = caption.scrollHeight <= caption.clientHeight + 1;
    }
    function showComments() {
      if (!comments) return;
      const count = compact(comments.count?.(item.id) ?? comments.list(item.id).length);
      part("commentCount").textContent = count;
      part("comment").setAttribute("aria-label", `تعليقات ${count}`);
    }
    showAuthor();
    part("comment").hidden = !comments;
    showComments();
    part("profile").addEventListener("click", () => onProfile());
    part("openAuthor").addEventListener("click", () => {
      if (authorOf(item).linked) return onProfile();
      onAuthor(item);
    });
    // الخادم لا يرسل معرّف صاحب المقطع، فلا حساب تُرسل إليه المتابعة. الزر يشرح ولا يدّعي نجاحاً
    part("follow").addEventListener("click", () => toast("المتابعة من المقاطع غير متاحة بعد"));
    const showSaved = (on) => {
      part("save").setAttribute("aria-pressed", String(on));
      part("saveLabel").textContent = on ? "محفوظ" : "حفظ";
    };
    part("save").hidden = !saves;
    if (saves) showSaved(saves.has(item.id));
    part("save").addEventListener("click", () => {
      try {
        const on = saves.toggle(item);
        showSaved(on);
        toast(on ? "حُفظ المقطع في المحفوظات" : "أُزيل من المحفوظات");
      } catch {
        toast("لم يُحفظ المقطع: مساحة المتصفح ممتلئة");
      }
    });
    part("expand").addEventListener("click", () => {
      const open = part("caption").classList.toggle("open");
      part("expand").setAttribute("aria-expanded", String(open));
      part("expand").textContent = open ? "إخفاء الوصف" : "المزيد من الوصف";
    });

    function setState(state) {
      if (state === "far") return unload();
      if (!card.video) mount();
      if (state === "near") return card.video.pause();
      part("error").hidden = true;
      showAuthor();
      showExpand();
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
      watch?.(video, item.id);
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
      // اللمسة التي تعيد الصوت (restoreSound) لا توقف الفيديو معها
      if (soundBlocked(card.video)) return;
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
      const shown = compact(count);
      part("count").textContent = shown;
      part("like").setAttribute("aria-label", `إعجاب ${shown}`);
      if (error) toast(messageOf(error));
    };
    const own = { liked: item.liked_by_me, count: item.likes_count };
    const like = likes?.bind(item, showLike) ?? createLike(own, (liked) => api.setLike(item.id, liked), showLike);
    if (!likes) showLike(own);
    card.release = () => like.release?.();
    part("like").addEventListener("click", async () => {
      if (await api.isSignedIn()) like.toggle();
      else toast(MESSAGES.not_authenticated);
    });

    part("share").addEventListener("click", () => share(item));
    part("comment").addEventListener("click", () => { if (!comments.open?.(item.id)) sheets.comments(item, showComments); });
    part("more").addEventListener("click", () => sheets.more(item));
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
    card.release();
    observer.unobserve(card.el);
    card.el.remove();
  }

  /** يزيل مقطعاً واحداً. المراقب يفعّل المقطع الذي يحل محله. */
  function hide(id) {
    const index = cards.findIndex(card => card.id === id);
    if (index < 0) return;
    onChange();
    drop(cards[index]);
    cards.splice(index, 1);
    cards.forEach((card, i) => { card.el.dataset.index = i; });
    active = -1;
    loadMore();
  }

  /** بعد الحظر: التغذية لا تكشف صاحب المقطع، فتُجلب من جديد دون مقاطعه. */
  function restart() {
    onChange();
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
    // نداء ثانٍ قبل وصول الصفحة يستلم قائمة فارغة، فيظنها صفحة بلا مقاطع ويعيد الطلب بلا توقف
    if (loading === current) return;
    loading = current;
    if (!cards.length) showNotice("جارٍ تحميل المقاطع…");
    try {
      const items = await current.next().finally(() => { if (loading === current) loading = null; });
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
    const id = startId ?? sharedId(location.search);
    if (id) {
      showNotice("جارٍ تحميل المقطع…");
      const shared = await api.get(id).catch(() => null);
      showNotice(null);
      if (shared) append(feed.unique([shared]));
      else toast(MESSAGES.mixcut_not_found);
    }
    await loadMore();
  }

  const onVisibility = () => {
    if (document.hidden) cards[active]?.video?.pause();
    else if (!$("reportDialog").open && !$("blockDialog").open && $("publish").hidden) resume();
  };
  const onAuthors = () => cards.forEach(card => card.showAuthor());
  const onComments = () => cards.forEach(card => card.showComments());
  const onOnline = () => { if (!feed.done && active >= cards.length - 3) loadMore(); };

  $("sound").addEventListener("click", toggleSound);
  root.addEventListener("click", restoreSound);
  $("reload").addEventListener("click", loadMore);
  document.addEventListener("visibilitychange", onVisibility);
  addEventListener("online", onOnline);
  document.addEventListener("virmix:authors", onAuthors);
  document.addEventListener("virmix:comments", onComments);
  showSound();
  start();

  return {
    showNew,
    resume,
    pause: () => cards[active]?.video?.pause(),
    stop() {
      observer.disconnect();
      document.removeEventListener("visibilitychange", onVisibility);
      removeEventListener("online", onOnline);
      document.removeEventListener("virmix:authors", onAuthors);
      document.removeEventListener("virmix:comments", onComments);
      root.removeEventListener("click", restoreSound);
      cards.forEach((card) => {
        card.setState("far");
        card.release();
      });
    }
  };
}
