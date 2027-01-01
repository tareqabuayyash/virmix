// مقاطع MixCut المنشورة داخل الخلاصة والملف الشخصي. يقرأ فقط، عبر واجهة MixCut وعرض mixcut_cards الحاليين.
import { badges } from "./lib/badges.js";
import { createClipActions } from "./clipActions.js";
import { createCommentPreview } from "./commentPreview.js";
import { createCommentsSheet } from "./commentsSheet.js";
import { createClipCommentsApi, createCommentCounts } from "./lib/clipComments.js";
import { createClipPlayer } from "./clipPlayer.js";
import { copyLinkHtml } from "./copyLink.js";
import { createFeedPreview, previewAllowed } from "./feedPreview.js";
import { createSavedClips } from "./lib/savedClips.js";
import { esc } from "./lib/text.js";
import { createViewTracker } from "./lib/viewTracker.js";
import { viewsText } from "./lib/viewsText.js";
import { createWatchEvents } from "./lib/watchEvents.js";
import { createApi } from "./mixcut/api.js";
import { clipLabel } from "./lib/reposts.js";
import { createFeed, sharedId, shareUrl } from "./mixcut/core.js";
import { playback } from "./mixcut/stream.js";
import { paintLoadedAvatar } from "./onboarding.js";
import { MENU_BUTTON } from "./postMenu.js";
import { openRepostSheet } from "./repostSheet.js";
import { createClipAuthors } from "./lib/clipAuthors.js";
import { visibilityHtml } from "./visibilityMenu.js";

/** التبويبات التي تعرض المقاطع. "ريلز" هو اسم تبويب MixCut الداخلي. */
const CLIP_TABS = ["الكل", "ريلز"];
const COLUMNS = "id,provider,video_ref,caption,duration_sec,created_at,likes_count,liked_by_me,views_count";
const TIMEOUT_MS = 10000;
const MISSING = ["PGRST202", "42883"];

const formatTime = (iso) => new Date(iso).toLocaleString("ar", { dateStyle: "short", timeStyle: "short" });

/** قاعدة البيانات تعيد الجاهز وحده، فالفلترة هنا بالتبويب والبحث في الوصف. */
export function matchClips(clips, { tab, query = "" }) {
  if (!CLIP_TABS.includes(tab)) return [];
  const q = query.trim().toLowerCase();
  return clips.filter(({ caption }) => !q || `${caption} mixcut`.toLowerCase().includes(q));
}

/**
 * onChange: وصلت مقاطع أو تغيّرت حالة التحميل، فتُرسم الصفحة من جديد.
 * repost(source, comment): ينشر مشاركة في الملف. reportComment: نافذة الإبلاغ كما في createCommentsSheet. getSharedIds: معرّفات المقاطع التي شاركها المستخدم.
 */
export function createClips({ cdnHost, onChange, storage, toast, getName, sound, repost, getSharedIds = () => [], reportComment }) {
  let client = null;
  let userId = null;
  let api = null;
  /** للمسجّل فقط: الخادم لا يحتسب مشاهدة الزائر. */
  let views = null;
  /** للمسجّل فقط: ما يقرأ منه الخادم ترتيب المقاطع. المعاينة الصامتة في الخلاصة ليست اختياراً من القارئ، فلا تدخل. */
  let events = null;
  let createBar = null;
  let feed = null;
  let items = [];
  let mine = [];
  /** loading حتى أول رد، ثم ready. error: لم يصل أي رد بعد. */
  let mineStatus = "loading";
  const savedIds = createSavedClips(storage);
  let saved = [];
  /** أصول المشاركات في الملف. sharedReady: وصل الرد، فالغائب منها أُزيل فعلاً. */
  let shared = [];
  let sharedReady = false;
  /** نتائج البحث من الخادم، خارج ما حمّلته الخلاصة. */
  let found = [];
  let status = "idle";
  // نتيجة طلب سبق تبديل الحساب أو التحديث تُهمل
  let turn = 0;
  /** البطاقة نفسها تبقى بين مرات الرسم، فلا يبدأ الفيديو من جديد عند الإعجاب بمنشور. */
  const cards = new Map();
  let hurried = false;

  const authors = createClipAuthors({ onChange });
  const preview = createFeedPreview({ sound, watch: (video, id) => views?.watch(video, id) });

  const counts = createCommentCounts({
    onChange() {
      createBar?.refresh();
      // عرض MixCut المفتوح
      globalThis.document?.dispatchEvent(new Event("virmix:comments"));
    }
  });
  const sheet = createCommentsSheet({
    toast, getName, onReport: reportComment,
    onCount(id, change) {
      counts.add(id, change);
      if (change > 0) events?.mark(id, "commented");
    }
  });
  /** createClipCommentsApi للمسجّل، أو null. */
  let comments = null;
  const commentPreview = (clip) => createCommentPreview({
    clipId: clip.id, api: comments, counts, toast, getName, onReport: reportComment, onSent: () => events?.mark(clip.id, "commented")
  });
  const server = { get ready() { return counts.ready; }, count: counts.of, open: sheet.open };

  function watch(video, id) {
    views?.watch(video, id);
    events?.watch(video, id);
  }
  // النشر في الملف ونسخ الرابط من اللوحة نفسها، أينما فُتحت
  globalThis.document?.addEventListener?.("virmix:shared", ({ detail: { url } }) => {
    const id = url && sharedId(new URL(url, location.href).search);
    if (id) events?.mark(id, "shared");
  });

  const playable = (list) => list.filter(clip => playback(clip, cdnHost));

  async function loadMore() {
    const current = turn;
    status = "loading";
    try {
      let page = [];
      // صفحة كلها مقاطع من مصدر سابق لا تُعرض: ننتقل إلى التالية
      while (!page.length && !feed.done) page = playable(await feed.next());
      if (current !== turn) return;
      items = [...items, ...page];
      status = "ready";
    } catch {
      if (current !== turn) return;
      status = "error";
    }
    onChange();
  }

  async function loadMine() {
    const current = turn;
    try {
      // mixcut_mine تحدد المالك والحالة، وmixcut_cards فيه رابط الفيديو
      const ids = (await api.mine()).filter(clip => clip.status === "ready").map(({ id }) => id);
      if (current !== turn) return;
      if (ids.length) {
        const { data, error } = await client.from("mixcut_cards").select(COLUMNS).in("id", ids)
          .order("created_at", { ascending: false }).abortSignal(AbortSignal.timeout(TIMEOUT_MS));
        if (current !== turn) return;
        if (error) throw error;
        mine = playable(data);
      } else mine = [];
      mineStatus = "ready";
      onChange();
    } catch {
      // ما وصل سابقاً يبقى، ويُعاد الطلب مع التحديث التالي
      if (current !== turn || mineStatus === "ready") return;
      mineStatus = "error";
      onChange();
    }
  }

  async function loadSaved() {
    const current = turn;
    const ids = savedIds.ids();
    if (!ids.length) return;
    try {
      const { data, error } = await client.from("mixcut_cards").select(COLUMNS).in("id", ids).abortSignal(AbortSignal.timeout(TIMEOUT_MS));
      if (error || current !== turn) return;
      saved = playable(data);
      onChange();
    } catch { /* تبقى المعرّفات محفوظة، ويُعاد الطلب مع التحديث التالي */ }
  }

  async function loadShared() {
    const current = turn;
    const ids = getSharedIds();
    if (!ids.length) return void (sharedReady = true);
    try {
      const { data, error } = await client.from("mixcut_cards").select(COLUMNS).in("id", ids).abortSignal(AbortSignal.timeout(TIMEOUT_MS));
      if (error || current !== turn) return;
      shared = playable(data);
      sharedReady = true;
      onChange();
    } catch { /* المشاركة تقول إن الأصل غير ظاهر الآن، ويُعاد الطلب مع التحديث التالي */ }
  }

  const find = (id) => [...items, ...mine, ...saved, ...shared, ...found].find(clip => clip.id === id);

  function share(clip) {
    openRepostSheet({
      label: clipLabel(mine.some(({ id }) => id === clip.id) ? getName() : null), text: clip.caption, clip: true,
      image: playback(clip, cdnHost).poster, url: shareUrl(clip.id, location.href), toast,
      onPublish: (comment) => repost({ kind: "clip", id: clip.id }, comment)
    });
  }

  /** يعيد التحميل من البداية. القائمة الظاهرة تبقى حتى تصل الجديدة، أو إن فشل الطلب. */
  async function refresh() {
    if (!client || !cdnHost) return;
    turn++;
    const current = turn;
    if (userId) loadMine();
    authors.refresh();
    loadSaved();
    loadShared();
    const fresh = createFeed(api.feed);
    if (!items.length) {
      feed = fresh;
      return void loadMore();
    }
    status = "ready";
    const page = await fresh.next().catch(() => null);
    if (!page || current !== turn) return;
    feed = fresh;
    items = playable(page);
    onChange();
  }

  function pauseOthers(video) {
    for (const { player } of cards.values()) if (player?.video && player.video !== video) player.video.pause();
  }

  /** أول مقطع في الخلاصة: صورته تُطلب فوراً، والاتصال الذي يحتاجه البث (بنمط CORS) يُفتح معها. */
  function hurry(image) {
    if (hurried) return;
    hurried = true;
    image.loading = "eager";
    image.fetchPriority = "high";
    if (!previewAllowed()) return;
    const link = document.createElement("link");
    Object.assign(link, { rel: "preconnect", href: `https://${cdnHost}`, crossOrigin: "anonymous" });
    document.head.append(link);
  }

  function createCard(clip, home) {
    const urls = playback(clip, cdnHost);
    const el = document.createElement("article");
    el.className = "post clip";
    el.dataset.id = clip.id;
    el.innerHTML = `
      <div class="post-head">
        <div class="post-author">
          <div class="mini-ava" aria-hidden="true"></div>
          <div>
            <div class="clip-name"><span class="clip-author"></span><span class="badge-slot"></span></div>
            <div class="muted clip-meta"><span><bdi>MixCut</bdi> • <bdi>${esc(formatTime(clip.created_at))}</bdi> ${visibilityHtml("public", { label: "مقطع عام: يراه الجميع" })}</span><span class="clip-views"></span></div>
          </div>
          <button class="author-link" type="button" hidden></button>
        </div>
        <div class="post-corner">${MENU_BUTTON}${copyLinkHtml("clip", clip.id)}</div>
      </div>
      ${clip.caption ? `<div class="post-body" dir="auto">${esc(clip.caption)}</div>` : ""}
      <div class="clip-frame">
        <button class="clip-play" type="button" aria-label="تشغيل المقطع${clip.caption ? `: ${esc(clip.caption)}` : ""}">
          <img src="${esc(urls.poster)}" alt="" loading="lazy" />
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.5v13l11-6.5z"/></svg>
        </button>
      </div>
      <p class="clip-error" role="alert"></p>
      <div data-bar></div>
      <a class="clip-open" href="${esc(shareUrl(clip.id, new URL("./mixcut.html", location.href).href))}">فتح في صفحة MixCut</a>`;
    el.querySelector("[data-bar]").replaceWith(createBar(clip, { home }));
    const frame = el.querySelector(".clip-frame");
    const button = el.querySelector(".clip-play");
    // صورة لم تُجهَّز بعد: تبقى الخلفية وزر التشغيل
    button.querySelector("img").addEventListener("error", (e) => e.target.remove());
    return { el, frame, urls, button, player: null };
  }

  /** place يفصل بطاقة الخلاصة عن بطاقة الملف للمقطع نفسه. */
  function card(place, clip, { name: author, avatarUrl, letter, linked, open }) {
    const key = `${place}:${clip.id}`;
    if (!cards.has(key)) {
      const created = createCard(clip, place === "feed");
      cards.set(key, created);
      const { frame, urls, button } = created;
      if (place === "feed") {
        hurry(button.querySelector("img"));
        preview.add(frame, { urls, id: clip.id });
      } else created.player = createClipPlayer({
        frame, button, urls, sound, onPlay: pauseOthers,
        onStart: (video) => watch(video, clip.id),
        onError: (text) => { created.el.querySelector(".clip-error").textContent = text; }
      });
    }
    const { el } = cards.get(key);
    paintLoadedAvatar(el.querySelector(".mini-ava"), avatarUrl, letter);
    el.querySelector(".clip-author").textContent = author;
    badges.mark(el.querySelector(".badge-slot"), author ? clip.id : null);
    // مقطعي يفتح صفحتي، ولا حاجة إليه داخلها. مقطع غيري يفتح ملفه العام إن كشفه الخادم
    const link = el.querySelector(".author-link");
    link.hidden = linked ? place !== "feed" : !open;
    link.toggleAttribute("data-tab", Boolean(linked));
    if (linked) link.dataset.tab = "حسابي";
    link.toggleAttribute("data-author-clip", !linked);
    if (!linked) link.dataset.authorClip = clip.id;
    link.setAttribute("aria-label", `الصفحة الشخصية: ${author}`);
    // البطاقة محفوظة بين مرات الرسم، والعدد قد يصل أحدث مع إعادة التحميل
    el.querySelector(".clip-views").textContent = viewsText(clip.views_count);
    return el;
  }

  return {
    refresh,
    loadMore,
    /** يحتسب مشاهدة المقطع أينما عُرض. الزائر لا يُحتسب. */
    watch,
    likes: { bind: (item, render) => createBar.likes.bind(item, render) },
    comments: {
      list: (id) => createBar.comments.list(id), add: (id, text) => createBar.comments.add(id, text),
      count: (id) => createBar.comments.count(id), open: (id) => createBar.comments.open(id)
    },
    /** تعليقات مقطع من إشعار إشارة. */
    openComments: (id) => sheet.open(id),
    /** بعد حظر من أي مكان. */
    refreshComments: () => counts.refresh(),
    items: () => items,
    /** يعيد القابل للتشغيل منها. */
    setFound(list) {
      found = playable(list);
      return found;
    },
    mine: () => mine,
    /** null: زائر، أو لا فيديو في هذه النسخة. */
    get mineStatus() { return userId && cdnHost ? mineStatus : null; },
    retryMine() {
      mineStatus = "loading";
      onChange();
      loadMine();
    },
    /** المحفوظ على هذا الجهاز بترتيب الحفظ. */
    saved: () => savedIds.ids().map(id => saved.find(clip => clip.id === id)).filter(Boolean),
    saves: {
      has: savedIds.has,
      toggle(item) {
        const on = savedIds.toggle(item.id);
        if (on) events?.mark(item.id, "saved");
        if (on && !saved.some(({ id }) => id === item.id)) saved = [...saved, item];
        onChange();
        return on;
      }
    },
    /** ناشر مقطع لغير صاحب الحساب، كما في createClipAuthors.of. */
    author: authors.of,
    /** المقطع إن كان معروفاً للصفحة، وإلا undefined. */
    find,
    share,
    report: (id, reason) => api.report(id, reason),
    /** يحظر صاحب المقطع. الخادم يعرفه، والواجهة لا. */
    block: (id) => api.block(id),
    /** حذف نهائي لمقطع صاحب الحساب. code: unavailable قبل 20270127. */
    async remove(id) {
      const { error } = await client.rpc("delete_my_mixcut", { p_mixcut_id: id }).abortSignal(AbortSignal.timeout(TIMEOUT_MS));
      if (error) throw Object.assign(new Error(error.message), { code: MISSING.includes(error.code) ? "unavailable" : error.message });
    },
    /** بعد رد الخادم: يختفي من كل القوائم المحمّلة. */
    drop(id) {
      const rest = (list) => list.filter(clip => clip.id !== id);
      [items, mine, saved, shared, found] = [items, mine, saved, shared, found].map(rest);
      for (const [key, { player }] of cards) {
        if (!key.endsWith(`:${id}`)) continue;
        player?.stop();
        cards.delete(key);
      }
      onChange();
    },
    poster: (clip) => playback(clip, cdnHost).poster,
    get sharedReady() { return sharedReady; },
    /** مقطع شوركَ من عرض MixCut قد لا يكون في ما حمّلته الصفحة. */
    remember(clip) { if (!find(clip.id)) shared = [...shared, clip]; },
    isMine: (id) => mine.some(clip => clip.id === id),
    get status() { return status; },
    get hasMore() { return Boolean(feed) && !feed.done; },
    /** null: لا اتصال بالخادم بعد. الزائر دون حساب يرى المقاطع العامة. */
    setClient(nextClient, nextUserId) {
      if (nextClient === client && nextUserId === userId) return;
      for (const { player } of cards.values()) player?.stop();
      preview.reset();
      cards.clear();
      client = nextClient;
      userId = nextUserId;
      authors.setClient(client);
      api = client && createApi(client);
      createBar = api && createClipActions({ setLike: api.setLike, signedIn: () => Boolean(userId), storage, toast, getName, share, onComment: (id) => events?.mark(id, "commented"), server, preview: commentPreview });
      views = client && userId && createViewTracker({
        storage, storageKey: `virmix_views_v1:${userId}`,
        async send(id) {
          const { error } = await client.rpc("mixcut_record_view", { p_mixcut_id: id }).abortSignal(AbortSignal.timeout(TIMEOUT_MS));
          if (error) throw new Error(error.message);
        }
      });
      comments = client && userId ? createClipCommentsApi({ client, userId }) : null;
      counts.setApi(comments);
      sheet.setApi(comments);
      events?.stop();
      events = client && userId ? createWatchEvents({
        async send(list) {
          const { error } = await client.rpc("record_video_events", { p_events: list }).abortSignal(AbortSignal.timeout(TIMEOUT_MS));
          if (error) throw Object.assign(new Error(error.message), { missing: MISSING.includes(error.code) });
        }
      }) : null;
      items = [];
      mine = [];
      mineStatus = "loading";
      saved = [];
      shared = [];
      found = [];
      sharedReady = false;
      refresh();
    },
    /** يستبدل كل عنصر data-clip ببطاقته. إعادة الرسم لا توقف فيديو يعمل. */
    mount(root, render, authorOf) {
      const playing = [...cards.values()].map(({ player }) => player).filter(player => player?.video && !player.video.paused);
      render();
      const byId = new Map([...found, ...saved, ...items, ...mine].map(clip => [clip.id, clip]));
      for (const slot of root.querySelectorAll("[data-clip]")) {
        const clip = byId.get(slot.dataset.clip);
        slot.replaceWith(card(root.id, clip, authorOf(clip)));
      }
      for (const { video, play } of playing) if (video.offsetParent && video.paused) play();
      preview.sync();
    },
    preview: { suspend: preview.suspend, resume: preview.resume },
    /** تبويب آخر مفتوح: الصوت لا يستمر من بطاقة مخفية. */
    pauseHidden() {
      for (const { player } of cards.values()) if (player?.video && !player.video.offsetParent) player.video.pause();
    }
  };
}
