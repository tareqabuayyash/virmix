import { initAccountMenu } from "./accountMenu.js";
import { createAnalytics } from "./analytics.js";
import { createClips, matchClips } from "./clips.js";
import { createCommunityFeed, extrasHtml, linkHtml, stateHtml } from "./communityFeed.js";
import { createSoundPref } from "./lib/soundPref.js";
import { sharedId, shareUrl } from "./mixcut/core.js";
import { createMixcutView } from "./mixcutView.js";
import { initComposer } from "./composer.js";
import { initOnboarding, paintAvatar, paintCover, paintLoadedAvatar, paintPhoto } from "./onboarding.js";
import { initProfileLater } from "./profileLater.js";
import { createAccountRemote } from "./lib/account.js";
import { initProfilePhotos } from "./profilePhotos.js";
import { createCoverStore } from "./lib/coverStore.js";
import { removeAvatar, removeCover, uploadAvatar, uploadCover } from "./lib/avatar.js";
import { readConfig, readMixcutConfig } from "./lib/config.js";
import { esc, hasText } from "./lib/text.js";
import { clipTotals } from "./lib/analytics.js";
import { clipSignals, postSignals, rankItems } from "./lib/rank.js";
import { createPostStore, visibilityOf } from "./lib/posts.js";
import { createPostImages } from "./lib/postImages.js";
import { createPostSync, isUploadable } from "./lib/postSync.js";
import { badges, initBadgeTips } from "./lib/badges.js";
import { authorView } from "./lib/clipAuthors.js";
import { commentMessage, createClipCommentsApi } from "./lib/clipComments.js";
import { viewsText } from "./lib/viewsText.js";
import { createInteractions, INTERACTION_ERRORS } from "./lib/interactions.js";
import { createPostSafety, SAFETY_ERRORS, serverRef } from "./lib/postSafety.js";
import { createPublicPosts } from "./lib/publicPosts.js";
import { createRemotePosts } from "./lib/remotePosts.js";
import { clipLabel, createRepost, postLabel, repostOf, sharedClipIds, sourceOf } from "./lib/reposts.js";
import { openRepostSheet } from "./repostSheet.js";
import { checkBackup } from "./lib/backup.js";
import { clearDeviceData, createModeration, isSameName, REASONS } from "./lib/moderation.js";
import { profileBadge, statsHtml } from "./lib/profile.js";
import { EMPTY_TEXT, profileItems } from "./lib/profileContent.js";
import { cleanProfile, createProfileRemote, createProfileStore, savedSessionUserId } from "./lib/profileStore.js";
import { createNotifications } from "./notifications.js";
import { plansHtml } from "./plans.js";
import { copyLinkHtml, initCopyLinks } from "./copyLink.js";
import { linkedPostId, postUrl } from "./lib/postLink.js";
import { createProfileEdit, createTypeStore } from "./profileEdit.js";
import { createSuggestions } from "./suggestions.js";
import { createPostInteractions } from "./postInteractions.js";
import { createPostMenu, MENU_BUTTON, postGroups } from "./postMenu.js";
import { createSavedClips, SAVED_POSTS_KEY } from "./lib/savedClips.js";
import { createShowcase } from "./profileShowcase.js";
import { createPublicProfile } from "./publicProfile.js";
import { createSearch, peopleHtml } from "./search.js";
import { profileHref, profileSource, sameSource } from "./lib/profileRoute.js";
import { createProfileApi } from "./lib/publicProfiles.js";
import { createVisibilityMenu, visibilityHtml } from "./visibilityMenu.js";
import { createPostPrefs } from "./lib/postPrefs.js";
import { parseMedia, sharePreview } from "./lib/media.js";
import { seedPosts, defaultProfile } from "./mocks/seed.js";

let activeTab = "الكل";
/** ملف ناشر آخر، وله رابط. لا زر له في التنقل. */
const PUBLIC_TAB = "ملف عام";
const OTHER_PAGES = ["رسائل", "حسابي", "إعدادات", PUBLIC_TAB];
/** لوحة داخل الصفحة الرئيسية تحل محل الخلاصة، لا صفحة مستقلة. */
const ANALYTICS_TAB = "تحليلات";
/** منشورات الآخرين العامة، في مكان الخلاصة. */
const COMMUNITY_TAB = "مجتمع";
// "ريلز" قيمة محفوظة في منشورات المستخدمين، فتتغير تسميتها عند العرض فقط
/** منشور الترحيب من التطبيق نفسه: لا رؤية له. */
const isWelcome = ({ id }) => id.startsWith("seed-");
const typeLabel = (type) => type === "ريلز" ? "MixCut" : type;
let queryText = "";
/** تبويب محتوى الصفحة الشخصية، من PROFILE_TABS. */
let profileTab = "الكل";
const moderation = createModeration(localStorage);
const postPrefs = createPostPrefs(localStorage);
const profileStore = createProfileStore(localStorage);
const covers = createCoverStore(localStorage);
/** local أو signedOut أو syncing أو synced أو pending. */
let accountStatus = "local";
/** { userId, email, client, remote, extra, hasPassword, fullName, wantedUsername, username, followCounts } للمسجّل، أو null. */
let account = null;
/** بوابة إكمال الحساب مغلقة ما دامت true: لا تظهر الخلاصة ولا أي صفحة أخرى. */
let gated = false;

const mixcutConfig = readMixcutConfig(import.meta.env);
const mixcutReady = Boolean(mixcutConfig);
/** تفضيل صوت واحد لمعاينة الخلاصة وعرض MixCut. */
const sound = createSoundPref(localStorage);
const clips = createClips({
  cdnHost: mixcutConfig?.cdnHost, storage: localStorage, onChange: () => renderFeed(),
  toast: (message) => toast(message), getName: () => loadProfile().name,
  repost: publishRepost, getSharedIds: () => sharedClipIds(loadPosts()), reportComment: reportClipComment, sound
});

const analytics = createAnalytics({
  root: document.getElementById("analyticsPanel"),
  async getTotals() {
    const current = account;
    const [totals, follows] = await Promise.all([clipTotals(current.client), current.followCounts().catch(() => null)]);
    return { ...totals, followers: follows?.followers ?? null };
  }
});

/** ملء الشاشة فوق الصفحة: التبويب السابق ومسودته وموضع التمرير تبقى خلفه. */
const mixcutView = createMixcutView({
  cdnHost: mixcutConfig?.cdnHost, watch: clips.watch, comments: clips.comments, saves: clips.saves, likes: clips.likes, sound, authorOf: (item) => authorOfClip(item),
  onAuthor: (item) => openPublic({ clip: item.id }),
  repost(source, comment, item) {
    clips.remember(item);
    publishRepost(source, comment);
  },
  onClose(changed) {
    clips.preview.resume();
    if (changed) clips.refresh();
  },
  onProfile() {
    leavePublic();
    activeTab = "حسابي";
    renderFeed();
    scrollTo({ top: 0 });
  }
});
// ---------- الملف العام ----------

const PAGE_TITLE = document.title;
/** مفتاح الملف ← معرّف حساب وصل مع منشور عام. في الذاكرة ولهذه الجلسة، وتحتاجه الصداقة والرسالة. */
const authorIds = new Map();
const publicProfile = createPublicProfile({
  root: document.getElementById("publicProfile"), cdnHost: mixcutConfig?.cdnHost,
  toast: (message) => toast(message),
  onOpenClip: (id) => openMixcut(id),
  onMessage: (detail) => openMessages(detail),
  renderPosts(list, all) {
    const posts = postPrefs.filter(moderation.filter(all));
    community.setFound(all);
    list.innerHTML = posts.map(postHtml).join("");
    interactions.mount(list);
    paintPublicAvatars(list, posts);
    return posts.length;
  },
  onName: (name) => { document.title = name ? `${name} | VirMix` : PAGE_TITLE; },
  // الرابط الثابت مكان رابط المقطع أو المنشور، دون خطوة جديدة في السجل
  onKey(key, userId) {
    publicProfile.rename(key);
    if (userId) authorIds.set(key, userId);
    // مقطع فُتح من الملف نفسه: لا صفحة مكررة قبل الرجوع
    if (history.state?.from === key) return history.back();
    history.replaceState(history.state, "", profileHref({ key }));
  },
  onBack() {
    if (history.state?.inApp) return history.back();
    // فُتح الرابط مباشرة: لا صفحة سابقة في التطبيق
    leavePublic();
    activeTab = "الكل";
    renderFeed();
    scrollTo({ top: 0 });
  }
});

/** detail: { peerId } أو { start }، كما في inbox.js. */
function openMessages(detail) {
  leavePublic();
  activeTab = "رسائل";
  renderFeed();
  scrollTo({ top: 0 });
  document.dispatchEvent(new CustomEvent("virmix:message", { detail }));
}

function showPublic(source, userId = history.state?.userId ?? null) {
  for (const video of document.querySelectorAll("#feed video, #profileClips video")) video.pause();
  activeTab = PUBLIC_TAB;
  publicProfile.open(source, userId);
  renderFeed();
  scrollTo({ top: 0, behavior: "instant" });
}
/** صفحة جديدة في السجل. التبويب والموضع يُحفظان في الخطوة السابقة، فيعود إليهما زر الرجوع. */
function openPublic(source, userId = authorIds.get(source.key) ?? null) {
  const from = activeTab === PUBLIC_TAB ? publicProfile.source?.key : null;
  if (activeTab !== PUBLIC_TAB) history.replaceState({ ...history.state, tab: activeTab, y: scrollY }, "");
  history.pushState({ inApp: true, from, userId }, "", profileHref(source));
  showPublic(source, userId);
}
/** الانتقال من الملف إلى تبويب آخر: الرابط يعود إلى الصفحة الرئيسية، وزر الرجوع يعيد الملف. */
function leavePublic() {
  if (linkedPostId(location.search)) {
    history.pushState({}, "", location.pathname);
    community.link(null);
  }
  if (!profileSource(location.search)) return;
  history.pushState({}, "", location.pathname);
  publicProfile.close();
}
addEventListener("popstate", () => {
  const source = profileSource(location.search);
  if (source) {
    // إغلاق عرض MixCut فوق الملف يصل هنا أيضاً
    if (activeTab !== PUBLIC_TAB || !sameSource(source, publicProfile.source)) showPublic(source);
    return;
  }
  const postId = linkedPostId(location.search);
  // إغلاق عرض MixCut فوق المنشور المفتوح يصل هنا أيضاً: لا شيء يتغير
  if (postId && activeTab === COMMUNITY_TAB && community.linked?.id === postId) return;
  const left = community.linked && !postId;
  community.link(postId);
  if (activeTab !== PUBLIC_TAB) {
    if (postId) activeTab = COMMUNITY_TAB;
    if (postId || left) renderFeed();
    return;
  }
  publicProfile.close();
  activeTab = postId ? COMMUNITY_TAB : history.state?.tab ?? "الكل";
  renderFeed();
  scrollTo({ top: history.state?.y ?? 0, behavior: "instant" });
});
document.addEventListener("click", (event) => {
  const link = event.target.closest(".author-link[data-author-clip], .author-link[data-author-post], [data-profile-key]");
  // رابط نتيجة البحث يُفتح في تبويب متصفح جديد كأي رابط
  if (!link || event.ctrlKey || event.metaKey || event.shiftKey) return;
  event.preventDefault();
  const { profileKey, authorPost, authorId, authorClip } = link.dataset;
  if (authorPost) openPublic({ post: authorPost }, authorId);
  else openPublic(profileKey ? { key: profileKey } : { clip: authorClip });
});
document.addEventListener("click", ({ target }) => { if (target.closest("[data-search-again]")) search.again(); });
document.addEventListener("virmix:blocked", () => {
  suggestions.reload();
  search.again();
  publicProfile.reload();
  clips.refreshComments();
});
function openMixcut(id) {
  for (const video of document.querySelectorAll("#feed video, #profileClips video")) video.pause();
  clips.preview.suspend();
  sound.requestByOpening();
  mixcutView.open(id);
}

const postStore = createPostStore(localStorage, seedPosts);
const { load: loadPosts, save: savePosts } = postStore;

/** منشورات الحساب على الخادم وعلى بقية أجهزته. للزائر، أو قبل تطبيق الهجرة، تبقى المنشورات على هذا الجهاز. */
const postSync = createPostSync({
  store: postStore, storage: localStorage, getName: () => loadProfile().name, onChange: () => renderFeed()
});
/** تبويب المحفوظات، أو مثيله في الصفحة الشخصية. */
const showsSaved = () => activeTab === "محفوظ" || (activeTab === "حسابي" && profileTab === "محفوظ");
const community = createCommunityFeed({ saves: createSavedClips(localStorage, SAVED_POSTS_KEY), onChange() {
  if (activeTab === PUBLIC_TAB) publicProfile.repaint();
  else if (activeTab === COMMUNITY_TAB || searching() || showsSaved()) renderFeed();
} });
const search = createSearch({ onChange: () => { if (activeTab === "الكل") renderFeed(); } });
const suggestions = createSuggestions({ root: document.getElementById("suggestions"), toast: (message) => toast(message), paintAvatar: paintLoadedAvatar });
/** نتائج الخادم مع "الكل" وحده. المحفوظات تُرشَّح محلياً كما كانت. */
const searching = () => search.active && activeTab === "الكل";
/** الإعجاب والتعليق على المنشورات العامة. قبل 20270112 يبقى منشورك العام بتفاعله المحلي. */
const interactions = createPostInteractions({
  toast: (message) => toast(message), getName: () => loadProfile().name,
  onReport: (comment) => reportComment(comment), onReady: () => renderFeed()
});
/** صور منشورات نُشرت من جهاز آخر. */
const postImages = createPostImages({ onLoad: () => postLists.forEach(postImages.paint) });
/** صاحب المنشور الجديد: الحساب، أو صاحب الجلسة قبل اكتمال تحميلها. undefined للزائر. */
const postOwner = () => coverOwner() ?? undefined;

const loadProfile = () => {
  const saved = profileStore.get();
  return { name: saved?.name || defaultProfile.name, bio: saved?.bio ?? defaultProfile.bio };
};

const toast = (msg) => {
  const el = document.getElementById("toast");
  el.textContent = msg;
  el.classList.add("show");
  clearTimeout(toast._t);
  toast._t = setTimeout(() => el.classList.remove("show"), 2200);
};

function syncNav() {
  const targets = [
    ...document.querySelectorAll("#sideNav .nav-btn"),
    ...document.querySelectorAll("#bottomNav button")
  ];
  for (const button of targets) {
    const on = button.dataset.tab === activeTab;
    button.classList.toggle("active", on);
    if (on) button.setAttribute("aria-current", "page");
    else button.removeAttribute("aria-current");
  }
  document.getElementById("profileBtn").classList.toggle("active", activeTab === "حسابي");
}

function renderHeader() {
  const badge = profileBadge(profileStore.get());
  const hasPhoto = paintPhoto(document.getElementById("chipPhoto"), profileStore.get()?.avatarUrl);
  document.getElementById("chipInitial").textContent = hasPhoto ? "" : badge.initial ?? "";
  document.getElementById("chipIcon").toggleAttribute("hidden", hasPhoto || Boolean(badge.initial));
  const { name } = loadProfile();
  composer.setProfile({ name, avatarUrl: profileStore.get()?.avatarUrl, letter: badge.initial ?? name[0] });
  document.getElementById("profileBtn").setAttribute("aria-label", badge.name ? `الصفحة الشخصية: ${badge.name}` : "الصفحة الشخصية، حسابي");
}

/**
 * ما يراه المستخدم من منشورات الجهاز: دون المخفي والمُبلّغ عنه ومن حُظر صاحبه، ودون منشورات حساب آخر استخدم الجهاز نفسه.
 * منشورات الحساب تعرض اسمه الحالي، ولو تغيّر بعد النشر.
 */
let visiblePosts = [];
function readVisible() {
  const owner = postOwner();
  const { name } = loadProfile();
  const own = loadPosts().filter(post => !post.owner || post.owner === owner).map(post => (post.owner ? { ...post, author: name } : post));
  visiblePosts = postPrefs.filter(moderation.filter(own));
}

// صورة تعذّر تحميلها أو اكتمل. معالج واحد بدل onerror وonload داخل النص: سياسة الأمان تمنع أي سكربت داخل الصفحة
document.addEventListener("error", ({ target }) => {
  const broken = target.dataset?.broken;
  if (broken === "remove") target.remove();
  else if (broken === "hide") target.parentElement.style.display = "none";
}, true);
document.addEventListener("load", ({ target }) => target.closest?.(".media-box.remote")?.classList.add("loaded"), true);

const robots = document.querySelector('meta[name="robots"]');
const PUBLIC_ROBOTS = robots.content;
/** صفحات تخص صاحبها. الملف العام والرئيسية يبقيان للفهرسة والمشاركة. */
const PRIVATE_TABS = ["رسائل", "حسابي", "إعدادات", "محفوظ", ANALYTICS_TAB];

function renderFeed() {
  robots.content = PRIVATE_TABS.includes(activeTab) ? "noindex" : PUBLIC_ROBOTS;
  document.body.classList.toggle("gated", gated);
  document.getElementById("onboardingPage").hidden = !gated;
  if (gated) {
    for (const id of ["feedView", "inboxView", "profilePage", "publicProfile", "settingsPage"]) document.getElementById(id).hidden = true;
    return;
  }
  renderHeader();
  syncNav();
  document.getElementById("feedView").hidden = OTHER_PAGES.includes(activeTab);
  document.getElementById("inboxView").hidden = activeTab !== "رسائل";
  document.getElementById("profilePage").hidden = activeTab !== "حسابي";
  document.getElementById("settingsPage").hidden = activeTab !== "إعدادات";
  document.getElementById("publicProfile").hidden = activeTab !== PUBLIC_TAB;
  composer.moveTo(document.getElementById(activeTab === "حسابي" ? "profileComposer" : "homeComposer"));
  if (activeTab === "حسابي") renderProfilePage();
  if (activeTab === "إعدادات") renderModeration();
  const feed = document.getElementById("feed");
  feed.hidden = activeTab === ANALYTICS_TAB;
  // إخفاء فقط: المسودة والمرفق والرفع الجاري تبقى كما هي
  document.getElementById("homeComposer").hidden = feed.hidden || searching();
  analytics.show(feed.hidden);
  suggestions.show(activeTab === COMMUNITY_TAB);
  if (activeTab === COMMUNITY_TAB) return renderCommunity(feed);
  const q = queryText.trim().toLowerCase();
  readVisible();

  const list = visiblePosts.filter(p => {
    const tabOk =
      activeTab === "الكل" ? true :
      activeTab === "محفوظ" ? !!p.saved :
      p.type === activeTab;
    const qOk = !q || (p.text + " " + p.author + " " + p.type + " " + typeLabel(p.type)).toLowerCase().includes(q);
    return tabOk && qOk;
  });

  const kept = activeTab === "محفوظ" ? savedServerPosts().filter(p => !q || `${p.text} ${p.author}`.toLowerCase().includes(q)) : [];
  list.push(...kept);

  const shown = activeTab === "محفوظ"
    ? matchClips(postPrefs.filter(clips.saved()), { tab: "ريلز", query: queryText })
    : matchClips(postPrefs.filter(clips.items()), { tab: activeTab, query: queryText });
  if (searching()) return renderSearch(feed, list, shown);
  const isClipTab = mixcutReady && ["الكل", "ريلز"].includes(activeTab);
  let state = "";
  if (isClipTab && clips.status === "loading") state = `<div class="card muted feed-state" role="status">جارٍ تحميل المقاطع…</div>`;
  else if (isClipTab && clips.status === "error") state = `<div class="card muted feed-state">تعذّر تحميل المقاطع. <button class="btn sm ghost" data-more-clips type="button">إعادة المحاولة</button></div>`;
  else if (isClipTab && clips.hasMore) state = `<div class="feed-state"><button class="btn sm ghost" data-more-clips type="button">عرض مقاطع أقدم</button></div>`;
  else if (!list.length && !shown.length) state = `<div class="card muted feed-state">لا توجد عناصر مطابقة حالياً.</div>`;

  clips.mount(feed, () => {
    feed.innerHTML = order(list, shown)
      .map(({ post, clip }) => clip ? `<div data-clip="${esc(clip.id)}"></div>` : postHtml(post)).join("") + state;
  }, authorOfClip);
  paintPublicAvatars(feed, kept);
  paintSharers(feed);
  interactions.mount(feed);
  postImages.paint(feed);
  clips.pauseHidden();
}

/** منشورات الآخرين المحفوظة، دون ما أُخفي أو حُظر صاحبه على هذا الجهاز. */
const savedServerPosts = () => postPrefs.filter(moderation.filter(community.saved()));

function paintPublicAvatars(feed, posts) {
  for (const post of posts) {
    const avatar = post.avatarUrl && feed.querySelector(`.post[data-id="${CSS.escape(post.id)}"] .mini-ava`);
    if (avatar) paintLoadedAvatar(avatar, post.avatarUrl, avatar.textContent);
  }
}

/** نتائج الجهاز والخادم معاً. ما أخفاه القارئ أو أبلغ عنه يبقى مخفياً. */
function renderSearch(feed, local, localClips) {
  const posts = postPrefs.filter(moderation.filter(search.results.posts));
  community.setFound(search.results.posts);
  const known = new Set(localClips.map(({ id }) => id));
  const more = postPrefs.filter(clips.setFound(search.results.clips)).filter(({ id }) => !known.has(id));
  const nothing = search.status === "ready" && !posts.length && !local.length && !localClips.length && !more.length;
  clips.mount(feed, () => {
    feed.innerHTML = peopleHtml(search) + [...posts, ...local].map(postHtml).join("")
      + [...localClips, ...more].map(clip => `<div data-clip="${esc(clip.id)}"></div>`).join("")
      + (nothing ? '<div class="card muted feed-state">لا منشورات أو مقاطع مطابقة.</div>' : "");
  }, authorOfClip);
  for (const person of search.results.people) {
    const avatar = person.avatar_url && feed.querySelector(`[data-profile-key="${CSS.escape(person.profile_key)}"] .mini-ava`);
    if (avatar) paintLoadedAvatar(avatar, person.avatar_url, avatar.textContent);
  }
  paintPublicAvatars(feed, posts);
  paintSharers(feed);
  interactions.mount(feed);
  postImages.paint(feed);
  clips.pauseHidden();
}

/** البلاغات والحظر والإخفاء على هذا الجهاز تُحترم أيضاً، فوق ما يحجبه الخادم. */
function renderCommunity(feed) {
  document.getElementById("homeComposer").hidden = true;
  const posts = postPrefs.filter(moderation.filter(community.posts()));
  const { status } = community;
  const state = status === "ready" ? (posts.length || community.hasMore ? "" : stateHtml("empty")) : posts.length && status !== "error" ? "" : stateHtml(status);
  const more = status === "ready" && community.hasMore
    ? `<div class="feed-state"><button class="btn sm ghost" data-community="more" type="button">عرض منشورات أقدم</button></div>` : "";
  const [shared] = community.linked?.post ? postPrefs.filter(moderation.filter([community.linked.post])) : [];
  // الزائر: دعوة الدخول أدناه تكفي، ويُفتح المنشور بعده
  const top = !community.linked || status === "signedOut" ? "" : `<h2 class="community-title">المنشور المشارَك</h2>${shared ? postHtml(shared)
    : `<p class="card muted feed-state" role="status">${{ loading: "جارٍ فتح المنشور…", error: "تعذّر فتح المنشور. تحقق من الاتصال ثم حدّث الصفحة" }[community.linked.status] ?? "لم يعد هذا المنشور متاحاً"}</p>`}`;
  clips.mount(feed, () => {
    // تحت منشور فُتح من رابطه لا يُقال "لا منشورات بعد"
    const rest = top && status === "ready" && !posts.length && !community.hasMore ? "" : `<h2 class="community-title">منشورات المجتمع</h2>${posts.map(postHtml).join("")}${state}${more}`;
    feed.innerHTML = top + rest;
  }, authorOfClip);
  interactions.mount(feed);
  paintPublicAvatars(feed, shared ? [shared, ...posts] : posts);
  clips.pauseHidden();
}

/** وقت فتح الصفحة، والدرجات التي حُسبت عنده: الترتيب ثابت أثناء التصفح ويتجدد مع تحديث الصفحة. */
const openedAt = Date.now();
const scores = new Map();

/** "الكل" وMixCut بالدرجة. بقية التبويبات بترتيبها الزمني كما هي. */
function order(posts, shownClips) {
  if (!["الكل", "ريلز"].includes(activeTab)) return [...shownClips.map(clip => ({ clip })), ...posts.map(post => ({ post }))];
  return rankItems([
    ...posts.map(post => ({ post, signals: postSignals(post, isOwn(post) ? "me" : post.author) })),
    // صاحب مقطع الآخرين غير معروف، فلا يُخصم منه تكرار
    ...shownClips.map(clip => ({ clip, signals: clipSignals(clip, clips.isMine(clip.id) ? "me" : null) }))
  ], { now: openedAt, scores });
}

/** ناشر مقطع غيري: اسمه من الخادم وملفه العام، أو "مقطع من مجتمع VirMix" إن حُجب أو تعذّر الجلب. */
function authorOfClip({ id }) {
  if (!clips.isMine(id)) return { ...authorView(clips.author(id)), linked: false, open: Boolean(clips.author(id)) };
  // المصدر نفسه الذي يقرأ منه renderHeader
  const saved = profileStore.get();
  const { name } = loadProfile();
  return { name, avatarUrl: saved?.avatarUrl, letter: profileBadge(saved).initial ?? name[0], linked: true };
}

/** صاحب الحساب إلى صفحته، وناشر منشور عام إلى ملفه العام. */
const authorLink = (name) => `<button class="author-link" data-tab="حسابي" type="button" aria-label="الصفحة الشخصية: ${esc(name)}"></button>`;
const publicAuthorLink = (post) => `<button class="author-link" data-author-post="${esc(serverRef(post).id)}" data-author-id="${esc(serverRef(post).authorId)}" type="button" aria-label="الصفحة الشخصية: ${esc(post.author)}"></button>`;

const SHARE_ICON = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20.5 3.5 10 14M20.5 3.5 14 20.5 10 14 3.5 10z"/></svg>`;
/** صورة نُشرت من جهاز آخر لا نسخة منها هنا، فيملأ postImages مكانها. */
const mediaHtml = (post) => (post.image && !post.media
  ? `<div class="media-box remote" data-post-image="${esc(post.id)}" role="img" aria-label="صورة مرفقة"></div>` : parseMedia(post.media));
const goneHtml = (text) => `<div class="repost"><p class="muted">${text}</p></div>`;

/** الأصل يُقرأ عند كل رسم، فلا يبقى في المشاركة ما حُذف أو أُخفي. */
function repostHtml(post) {
  const ref = repostOf(post);
  if (!ref) return "";
  if (ref.kind === "clip") {
    const clip = clips.find(ref.id);
    if (!clip) return goneHtml(clips.sharedReady ? "المقطع الأصلي لم يعد متاحاً" : "المقطع الأصلي غير ظاهر الآن");
    const caption = clip.caption || "مقطع بلا وصف";
    return `<div class="repost"><div class="repost-from">${SHARE_ICON}${esc(clipLabel(clips.isMine(clip.id) ? loadProfile().name : null))}</div>
      <button class="repost-clip" data-act="source" data-source="${esc(clip.id)}" type="button" aria-label="فتح المقطع في MixCut: ${esc(caption)}">
        <span class="repost-thumb clip"><img src="${esc(clips.poster(clip))}" alt="" loading="lazy" data-broken="remove" /><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.5v13l11-6.5z"/></svg></span>
        <span dir="auto">${esc(caption)}</span>
      </button></div>`;
  }
  const source = visiblePosts.find(({ id }) => id === ref.id);
  if (!source) return goneHtml("المنشور الأصلي لم يعد متاحاً");
  return `<div class="repost"><div class="repost-from">${SHARE_ICON}${esc(postLabel(source.author))}</div>
    ${source.text ? `<p dir="auto">${esc(source.text)}</p>` : ""}${sharePreview(source.media).host ? linkHtml(source.media) : mediaHtml(source)}</div>`;
}

/** عنصر الصورة نفسه يبقى بين مرات الرسم، فلا يعود الحرف لحظة عند كل إعجاب. */
const sharerAvatars = new Map();

/** رأس المشاركة: صورة من شارك، من المصدر نفسه الذي يقرأ منه الهيدر. الحرف يبقى إن لم توجد صورة أو تعذّر تحميلها. */
function paintSharers(root) {
  for (const slot of root.querySelectorAll("[data-sharer]")) {
    const { id } = slot.closest(".post").dataset;
    const letter = slot.textContent;
    if (!sharerAvatars.has(id)) sharerAvatars.set(id, slot);
    const avatar = sharerAvatars.get(id);
    if (avatar !== slot) slot.replaceWith(avatar);
    paintLoadedAvatar(avatar, profileStore.get()?.avatarUrl, letter);
  }
}

function postHtml(p) {
  const commentsHtml = (p.comments || []).map(c =>
    `<div class="c-item"><strong>${esc(c.author)}:</strong> ${esc(c.text)}</div>`
  ).join("");

  return `
    <article class="post" data-id="${esc(p.id)}">
      <div class="post-head">
        <div class="post-author">
          <div class="mini-ava"${repostOf(p) && isOwn(p) ? " data-sharer" : ""}>${esc((p.author[0] || "V").toUpperCase())}</div>
          <div>
            <div class="author-name" style="font-weight:700;font-size:14px"><bdi>${esc(p.author)}</bdi>${badges.slot(isOwn(p) ? account?.userId : serverRef(p)?.authorId)}</div>
            <div class="muted">${repostOf(p) ? "مشاركة" : esc(typeLabel(p.type))} • ${esc(p.time)} ${isWelcome(p) ? "" : visibilityHtml(visibilityOf(p), { editable: postSync.canChange(p), busy: postSync.isChanging(p.id) })}${p.owner && !p.synced && postSync.status === "error" ? " • لم يُحفظ في حسابك بعد" : ""}</div>
          </div>
          ${isOwn(p) ? authorLink(p.author) : ""}${serverRef(p) && !isOwn(p) ? publicAuthorLink(p) : ""}
        </div>
        <div class="post-corner">${MENU_BUTTON}${copyLinkHtml("post", p.id)}</div>
      </div>
      ${!p.text ? "" : `<div class="post-body">${esc(p.text)}</div>`}
      ${serverRef(p) ? extrasHtml(p, { imageState: community.image(p.id)?.state, imageUrl: community.image(p.id)?.url }) + `<div data-interactions="${esc(serverRef(p).id)}"></div>` : actionsHtml(p, commentsHtml)}
    </article>
  `;
}

/** الوسائط والمشاركة والتفاعل، لمنشورات هذا الجهاز. */
function actionsHtml(p, commentsHtml) {
  const shareAndSave = `<button class="act-btn" data-act="share" type="button" aria-haspopup="dialog">مشاركة</button>
        <button class="act-btn ${p.saved ? "on" : ""}" data-act="save">${p.saved ? "محفوظ" : "حفظ"}</button>`;
  // منشورك العام: ما كتبه الآخرون عليه، لا الإعجاب والتعليق المحليان
  if (p.owner && visibilityOf(p) === "public" && interactions.serves(p.remoteId)) {
    return `${mediaHtml(p)}${repostHtml(p)}<div data-interactions="${esc(p.remoteId)}">${shareAndSave}</div>`;
  }
  return `${mediaHtml(p)}${repostHtml(p)}
      <div class="post-actions">
        <button class="act-btn ${p.liked ? "on" : ""}" data-act="like">إعجاب (${p.likes || 0})</button>
        <button class="act-btn" data-act="commentToggle">تعليقات (${(p.comments || []).length})</button>
        ${shareAndSave}
      </div>
      <div class="comments" data-comments>
        ${commentsHtml}
        <form class="c-form" data-cform>
          <input type="text" placeholder="اكتب تعليقاً..." required />
          <button class="btn sm" type="submit">إرسال</button>
        </form>
      </div>`;
}

/** نص أو صورة: يُحفظ على هذا الجهاز. يرمي إن امتلأت مساحة المتصفح. */
function publishPost({ text, media }) {
  const pf = loadProfile();
  const posts = loadPosts();
  posts.unshift({
    id: "p-" + Date.now(),
    author: pf.name,
    type: "منشور",
    text: text || "مشاركة وسائط",
    media,
    time: new Date().toLocaleTimeString("ar", { hour: "2-digit", minute: "2-digit" }),
    likes: 0,
    liked: false,
    saved: false,
    comments: [],
    owner: postOwner()
  });
  savePosts(posts);
  postSync.sync();
  const onProfile = activeTab === "حسابي";
  if (onProfile) profileTab = "الكل";
  else activeTab = "الكل";
  renderFeed();
  toast("تم النشر بنجاح");
}
const accountMenu = initAccountMenu();
const notifications = createNotifications({
  toast: (message) => toast(message), onChange: () => { if (activeTab === "حسابي") renderFeed(); },
  onOpenChat: (detail) => openMessages(detail),
  onOpenMention: (clipId) => clips.openComments(clipId),
  isMuted: (clipId) => Boolean(postPrefs.mutedUntil(clipId))
});
const composer = initComposer({ toast, publishPost, videoReady: mixcutReady, onClipReady: clips.refresh });

/** قائمتا المنشورات: الرئيسية والصفحة الشخصية. تُملأ واحدة منهما في كل وقت، فلا يتكرر منشور في الصفحة. */
const postLists = ["feed", "profileClips", "publicPosts"].map(id => document.getElementById(id));

for (const list of postLists) list.addEventListener("click", (e) => {
  const step = e.target.closest("[data-community]")?.dataset.community;
  if (step === "image") {
    const { id } = e.target.closest(".post").dataset;
    community.toggleImage(id);
    // القائمة رُسمت من جديد
    return list.querySelector(`.post[data-id="${CSS.escape(id)}"] [data-community="image"]`)?.focus({ preventScroll: true });
  }
  if (step) return void (step === "more" ? community.more() : community.refresh());
  if (e.target.closest("[data-more-clips]")) {
    clips.loadMore();
    renderFeed();
    return;
  }
  const card = e.target.closest(".post");
  const button = e.target.closest("[data-act]");
  if (!card || !button) return;
  const { act } = button.dataset;
  if (act === "menu") postMenu.open(button, card.dataset.id);
  else if (act === "visibility") openVisibility(button, card.dataset.id);
  else if (act === "source") openMixcut(button.dataset.source);
  else if (act === "share") sharePost(card.dataset.id, list);
  else if (act === "commentToggle") card.querySelector("[data-comments]").classList.toggle("open");
  else postAction({ act, postId: card.dataset.id });
});

const visibilityMenu = createVisibilityMenu({
  async onSelect(postId, value) {
    const saving = postSync.setVisibility(postId, value);
    // رسم حالة الانتظار استبدل الزر
    document.querySelector(`.post[data-id="${CSS.escape(postId)}"] [data-act="visibility"]`)?.focus({ preventScroll: true });
    if (!(await saving)) toast("تعذّر حفظ الخصوصية، أعد المحاولة");
  }
});
function openVisibility(button, postId) {
  const post = visiblePosts.find(({ id }) => id === postId);
  if (post && postSync.canChange(post) && !postSync.isChanging(postId)) visibilityMenu.open(button, postId, visibilityOf(post));
}

/** ينشر المشاركة في الملف. ما يقرؤه المستخدم يبقى مكانه، مع أن المنشور الجديد يأتي فوقه. يرمي إن امتلأت المساحة. */
function publishRepost(source, comment) {
  savePosts([createRepost({ source, comment, author: loadProfile().name, owner: postOwner() }), ...loadPosts()]);
  postSync.sync();
  const reading = scrollY > 0 && [...document.querySelectorAll("#feed .post, #profileClips .post")]
    .find(el => el.offsetParent && el.getBoundingClientRect().bottom > document.querySelector(".topbar").offsetHeight);
  const top = reading && reading.getBoundingClientRect().top;
  renderFeed();
  const same = reading && (reading.isConnected ? reading : document.querySelector(`.post[data-id="${CSS.escape(reading.dataset.id)}"]`));
  if (same) scrollBy({ top: same.getBoundingClientRect().top - top, behavior: "instant" });
}

/** رابط يفتح البطاقة نفسها. منشور خاص أو على هذا الجهاز وحده: لا رابط يفتحه غيرك، فيُقال ذلك بدل نسخ رابط لا يعمل. */
function linkOf(kind, id) {
  if (kind === "clip") return { url: shareUrl(id, location.href) };
  const post = community.find(id) ?? loadPosts().find(each => each.id === id);
  const remote = serverRef(post ?? {})?.id ?? (post && visibilityOf(post) === "public" ? post.remoteId : null);
  if (remote) return { url: postUrl(remote, location.href) };
  return { reason: post?.remoteId ? 'المنشور لك وحدك. غيّر رؤيته إلى "الجميع" لنسخ رابطه' : "هذا المنشور محفوظ على جهازك فقط، فلا رابط له" };
}

function sharePost(postId, list) {
  const post = visiblePosts.find(({ id }) => id === postId);
  const source = sourceOf(post);
  if (source.kind === "clip") {
    const clip = clips.find(source.id);
    return clip ? clips.share(clip) : toast("المحتوى الأصلي لم يعد متاحاً");
  }
  const original = visiblePosts.find(({ id }) => id === source.id);
  if (!original) return toast("المحتوى الأصلي لم يعد متاحاً");
  const preview = sharePreview(original.media);
  openRepostSheet({
    label: postLabel(original.author), text: original.text, toast,
    kind: original.image ? "image" : preview.kind, image: postImages.url(original.id) ?? preview.image, host: preview.host,
    onPublish: (comment) => publishRepost(source, comment),
    // الزر رُسم من جديد مع الخلاصة
    onDone: () => list.querySelector(`.post[data-id="${CSS.escape(postId)}"] [data-act="share"]`)?.focus({ preventScroll: true })
  });
}

/**
 * البطاقة وما يُسمح به عليها: { kind, id, post أو clip, own, saved }.
 * clip: مقطع MixCut. server: منشور من الخادم لا نسخة منه هنا. local: منشور هذا الجهاز، ومنه نسختي حين يظهر منشوري العام بين منشورات المجتمع.
 */
function menuTarget(cardId) {
  const clip = clips.find(cardId);
  if (clip) return { kind: "clip", id: cardId, clip, own: clips.isMine(cardId), saved: clips.saves.has(cardId) };
  const shown = community.find(cardId);
  const copy = shown && isOwn(shown) && loadPosts().find(({ remoteId }) => remoteId === serverRef(shown).id);
  if (shown && !copy) return { kind: "server", id: cardId, post: shown, own: isOwn(shown), saved: community.isSaved(shown) };
  const post = copy || loadPosts().find(({ id }) => id === cardId);
  return post ? { kind: "local", id: post.id, post, own: isOwn(post), saved: Boolean(post.saved) } : null;
}

function toggleSaved({ kind, id, post, clip }) {
  if (kind === "clip") return clips.saves.toggle(clip);
  if (kind === "server") return community.toggleSaved(post);
  const posts = loadPosts();
  const found = posts.find(each => each.id === id);
  found.saved = !found.saved;
  savePosts(posts);
  return found.saved;
}

/** إجراءات المنشور من أزرار البطاقة ومن قائمة ⋯، لكل الأنواع. */
function postAction({ act, option, postId }) {
  const target = menuTarget(postId);
  if (!target) return;
  const { kind, id, post, clip, own } = target;
  if (act === "like" && kind === "local") {
    const posts = loadPosts();
    const found = posts.find(each => each.id === id);
    found.liked = !found.liked;
    found.likes = Math.max(0, (found.likes || 0) + (found.liked ? 1 : -1));
    savePosts(posts);
    renderFeed();
  } else if (act === "save") {
    let saved;
    try { saved = toggleSaved(target); } catch { return toast("تعذّر الحفظ، قد تكون مساحة التخزين ممتلئة"); }
    // حفظ المقطع يعيد الرسم بنفسه
    if (kind !== "clip") renderFeed();
    toast(saved ? "تم الحفظ" : "تمت الإزالة من المحفوظات");
  } else if (act === "hide") {
    // منشوري بين منشورات المجتمع له معرّفان: البطاقة والنسخة المحلية
    for (const each of new Set([postId, id])) postPrefs.hide(each);
    renderFeed();
    toast('أُخفي المنشور. التراجع من "الإعدادات"');
  } else if (act === "mute") {
    if (option === "off") postPrefs.unmute(id);
    else postPrefs.mute(id, option);
    notifications.repaint();
    toast(option === "off" ? "أُلغي الكتم" : "حُفظ اختيارك");
  } else if (act === "del" && own) {
    if (kind === "clip") return void deleteClip(clip);
    if (kind !== "local") return;
    savePosts(loadPosts().filter(each => each.id !== id));
    postSync.remove(post);
    if (post.remoteId) community.drop(ref => ref.id === post.remoteId);
    renderFeed();
    toast("تم حذف المنشور");
  } else if (act === "report") {
    if (kind === "clip") reportClip(clip);
    else reportPost(post);
  } else if (act === "block") {
    if (kind === "clip") blockClipOwner(clip);
    else blockAuthor(post);
  }
}

/** منشورات الحساب لها معرّف صاحبها. القديمة ومنشورات الزائر بلا معرّف، فيُعرف صاحبها باسمه: الحالي، أو اسمه زائراً، أو الاسم الافتراضي قبل اختيار اسم. */
const isOwn = (post) => serverRef(post) ? serverRef(post).authorId === postOwner()
  : post.owner ? post.owner === postOwner() : [loadProfile().name, profileStore.guest().name, defaultProfile.name]
  .some(name => name && isSameName(post.author, name));

const postMenu = createPostMenu({
  onSelect: postAction,
  getGroups(cardId) {
    const target = menuTarget(cardId);
    if (!target) return [];
    const { kind, id, post, own, saved } = target;
    return postGroups({
      saved, mutedUntil: postPrefs.mutedUntil(id),
      // الإشارة في تعليقات المقاطع وحدها لها إشعار الآن، فلا نوهم المستخدم بأن شيئاً آخر كُتم
      muteNote: kind === "clip" ? "يكتم الإشارة إليك في تعليقات هذا المقطع، على هذا الجهاز." : "لا إشعارات للمنشورات بعد. يُحفظ اختيارك هنا لحين إطلاقها.",
      // الخادم يرفض بلاغك عن نفسك
      canReport: kind === "local" || !own, canBlock: kind === "local" ? canBlock(post) : !own, canDelete: own && kind !== "server"
    });
  }
});

// error لا يصعد في الصفحة، فيُلتقط نزولاً
for (const list of postLists) list.addEventListener("error", (e) => {
  if (e.target.closest(".community-image")) community.imageFailed(e.target.closest(".post").dataset.id);
}, true);

for (const list of postLists) list.addEventListener("submit", (e) => {
  const form = e.target.closest("[data-cform]");
  if (!form) return;
  e.preventDefault();
  const card = form.closest(".post");
  const input = form.querySelector("input");
  const text = input.value.trim();
  if (!text) return;

  const posts = loadPosts();
  const p = posts.find(item => item.id === card.dataset.id);
  if (!p) return;
  p.comments = p.comments || [];
  p.comments.push({ author: loadProfile().name, text });
  savePosts(posts);
  renderFeed();
  const updated = list.querySelector(`.post[data-id="${CSS.escape(p.id)}"] [data-comments]`);
  if (updated) updated.classList.add("open");
});

document.addEventListener("click", (e) => {
  const nav = e.target.closest("[data-tab]");
  if (!nav) return;
  // MixCut غير مفعّل: يبقى التبويب قائمة عادية بمنشورات النوع القديمة
  if (nav.dataset.tab === "ريلز" && mixcutReady) return openMixcut();
  leavePublic();
  activeTab = nav.dataset.tab;
  // الشعار يعود إلى الرئيسية كاملة، لا إلى نتائج بحث سابق
  if (nav.id === "homeBtn") document.getElementById("q").value = queryText = "";
  search.set(queryText);
  renderFeed();
  if (activeTab === COMMUNITY_TAB) {
    community.refresh();
    interactions.refresh();
  }
  if (nav.matches("#homeBtn,#profileBtn,.author-link")) scrollTo({ top: 0 });
  if (activeTab === ANALYTICS_TAB) {
    const behavior = matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth";
    document.getElementById("analyticsPanel").scrollIntoView({ behavior, block: "start" });
  }
});

// بطاقة مقطع في الخلاصة تفتح العرض من المقطع نفسه. قبل معالج البطاقة، فلا يبدأ تشغيلان. وفتح الرابط في تبويب متصفح جديد يبقى كما هو
document.getElementById("feed").addEventListener("click", (e) => {
  const target = e.target.closest(".clip-play, .clip-open");
  if (!target || !mixcutReady || e.ctrlKey || e.metaKey || e.shiftKey) return;
  e.preventDefault();
  e.stopPropagation();
  openMixcut(sharedId(new URL(target.closest(".clip").querySelector(".clip-open").href).search));
}, true);

document.getElementById("q").addEventListener("input", (e) => {
  queryText = e.target.value;
  search.set(queryText);
  // البحث يشمل كل شيء، عدا البحث داخل المحفوظات
  if (activeTab !== "محفوظ") {
    leavePublic();
    activeTab = "الكل";
  }
  renderFeed();
});

// ---------- الصفحة الشخصية ----------

const NO_FOLLOWS = { followers: 0, friends: 0 };
/** آخر أعداد معروفة لصاحب الحساب. صفر للزائر، أو إن تعذّرت القراءة. */
let followCounts = NO_FOLLOWS;

const showcase = createShowcase(document.getElementById("showcase"), {
  open: (id) => openMixcut(id), retry: clips.retryMine, poster: (clip) => clips.poster(clip), viewsText
});

/** لا جلسة في نسخة فيها حسابات. دون إعدادات الخادم يبقى الملف المحلي كما هو. */
const isGuest = () => Boolean(readConfig(import.meta.env)) && !postOwner();

/** الزائر يرى الدخول وإنشاء الحساب مكان التعديل والنشر. ما كتبه على جهازه يبقى ظاهراً. */
function renderGuest(guest) {
  for (const id of ["profileLoginBtn", "profileSignUpBtn"]) document.getElementById(id).hidden = !guest;
  for (const id of ["openEditBtn", "profileComposer"]) document.getElementById(id).hidden = guest;
  document.querySelector('[data-photo-pick="cover"]').hidden = guest;
  if (guest) document.getElementById("profileEdit").hidden = true;
}

function renderProfilePage() {
  const saved = profileStore.get();
  const { initial } = profileBadge(saved);
  readVisible();
  const posts = visiblePosts.filter(isOwn);
  const set = (id, value) => { document.getElementById(id).textContent = value; };
  paintAvatar(document.getElementById("idAvatar"), saved?.avatarUrl, initial ?? defaultProfile.name[0]);
  const owner = coverOwner();
  const cover = covers.get(owner, profileStore.coverUrl(owner));
  paintCover(document.getElementById("idCover"), cover);
  photos.render({ avatar: saved?.avatarUrl, cover, canEditAvatar: Boolean(account) });
  set("idName", loadProfile().name);
  badges.mark(document.getElementById("idBadge"), account?.userId);
  set("idBio", saved ? saved.bio : isGuest() ? "سجّل الدخول أو أنشئ حساباً لتنشر، ويبقى ملفك معك على كل أجهزتك." : "أضف اسمك ونبذة عنك");
  // هذه الصفحة لصاحب الحساب دائماً. ملفات الآخرين تُعرض في profileCard.js
  const showStats = () => {
    document.getElementById("idStats").innerHTML = statsHtml({ ...followCounts, posts: posts.length + clips.mine().length });
  };
  showStats();
  for (const button of document.querySelectorAll("[data-profile-tab]")) {
    button.setAttribute("aria-pressed", String(button.dataset.profileTab === profileTab));
  }
  const savedPosts = profileTab === "محفوظ" ? savedServerPosts() : [];
  const items = profileItems(profileTab, {
    posts, clips: postPrefs.filter(clips.mine()), savedPosts: [...visiblePosts.filter(({ saved: kept }) => kept), ...savedPosts], savedClips: postPrefs.filter(clips.saved())
  });
  // مع "الكل" وحده: تبويب MixCut يعرض المقاطع كلها أصلاً
  showcase.render(clips.mine(), profileTab === "الكل" ? clips.mineStatus : null);
  // المقاطع وحدها شبكة، والمنشورات بعرض البطاقة
  const grid = profileTab === "ريلز" && items.every(({ clip }) => clip);
  const list = document.getElementById("profileClips");
  clips.mount(list, () => {
    const html = items.map(({ post, clip }) => clip ? `<div data-clip="${esc(clip.id)}"></div>` : postHtml(post)).join("");
    list.innerHTML = !items.length ? `<div class="card muted feed-state">${isGuest() && profileTab === "الكل" ? "لا منشورات على هذا الجهاز." : EMPTY_TEXT[profileTab]}</div>`
      : grid ? `<div class="clip-grid">${html}</div>` : html;
  }, authorOfClip);
  paintPublicAvatars(list, savedPosts);
  paintSharers(list);
  interactions.mount(list);
  postImages.paint(list);
  renderAdopt();
  renderGuest(isGuest());
  const current = account;
  current?.followCounts().then((counts) => {
    if (current !== account) return;
    followCounts = counts;
    showStats();
  }, () => {});
}

document.getElementById("profileTabs").addEventListener("click", (e) => {
  const button = e.target.closest("[data-profile-tab]");
  if (!button) return;
  profileTab = button.dataset.profileTab;
  renderProfilePage();
  // فيديو كان يعمل في التبويب السابق خرج من الصفحة
  clips.pauseHidden();
});

/** منشورات سبقت الحساب أو هذه الميزة: لا تُرفع دون موافقة. الرفض يستمر حتى إغلاق المتصفح. */
const ADOPT_LATER = "virmix_adopt_later";
const adoptable = () => loadPosts().filter(post => !post.owner && isUploadable(post) && isOwn(post)).map(({ id }) => id);
function renderAdopt() {
  const count = postSync.status === "synced" && !sessionStorage.getItem(ADOPT_LATER) ? adoptable().length : 0;
  document.getElementById("adoptCard").hidden = !count;
  document.getElementById("adoptCount").textContent = count;
}
document.getElementById("adoptNow").addEventListener("click", async () => {
  await postSync.adopt(adoptable());
  toast(postSync.status === "synced" ? "حُفظت منشوراتك في حسابك" : "سيكتمل الحفظ عند عودة الاتصال");
});
document.getElementById("adoptLater").addEventListener("click", () => {
  sessionStorage.setItem(ADOPT_LATER, "1");
  renderAdopt();
});
// ما نُشر من جهاز آخر يظهر عند العودة إلى الصفحة، وما تعذّر رفعه يُعاد
addEventListener("online", () => {
  interactions.refresh();
  postImages.retry();
  postSync.sync();
});
document.addEventListener("visibilitychange", () => { if (!document.hidden) postSync.sync(); });

async function syncProfile() {
  const current = account;
  accountStatus = "syncing";
  if (activeTab === "حسابي") renderProfilePage();
  let result = "pending";
  try { result = await profileStore.sync(); } catch { /* تبقى محلياً، وتُعاد عند عودة الاتصال أو الحفظ التالي */ }
  // خرج المستخدم أو بدّل الحساب أثناء المزامنة
  if (current !== account) return null;
  accountStatus = result === "pending" ? "pending" : "synced";
  if (result !== "pending") await finishSignup(current);
  if (current !== account) return null;
  updateGate(result === "pending");
  renderFeed();
  if (!gated) loadUsername(current);
  return result;
}

/** حساب جديد كتب اسمه وكلمة سره عند التسجيل: يُكمَل دون شاشة إضافية. الفشل يعرض نموذج الإكمال. */
async function finishSignup(current) {
  const { name } = cleanProfile({ name: current.fullName });
  if (profileStore.isOnboarded(current.userId) || !current.hasPassword || !name) return;
  try {
    const row = await current.remote.completeOnboarding({ name, bio: profileStore.get()?.bio });
    if (current !== account) return;
    profileStore.accept(current.userId, row);
    activeTab = "الكل";
    toast("أهلاً بك في VirMix");
  } catch (error) {
    console.error("finish signup:", error.code ?? error.message);
  }
}

/** يقرأ اسم المستخدم، أو يثبّت الذي اختاره عند التسجيل. مرة واحدة لكل جلسة، ولا يعطّل شيئاً إن فشل. */
async function loadUsername(current) {
  if (current.usernameLoaded) return;
  current.usernameLoaded = true;
  try {
    current.username = await current.extra.username();
    if (!current.username && current.wantedUsername) {
      current.username = await current.extra.claimUsername(current.wantedUsername);
    }
  } catch (error) {
    if (error.code === "username_taken") current.usernameTaken = true;
    else if (error.code !== "not_ready") current.usernameLoaded = false;
  }
  if (current === account) later.render();
}

/** تفتح البوابة فقط لحساب onboarding_completed = true، من الخادم أو من آخر نسخة معروفة. */
function updateGate(unknown) {
  gated = !profileStore.isOnboarded(account.userId);
  if (!gated) return onboarding.close();
  // تعذّر السؤال: لا نفتح الخلاصة ولا نعرض النموذج، فقد يكون الحساب مكتملاً
  if (unknown) return onboarding.failed();
  const saved = profileStore.get();
  const draft = saved?.name || saved?.bio ? saved : profileStore.guest();
  onboarding.open(account, { ...draft, name: account.fullName || draft.name });
}

const later = initProfileLater({
  toast,
  getProfile: () => ({ ...loadProfile(), avatarUrl: profileStore.get()?.avatarUrl }),
  async saveBio(bio) {
    if (bio.trim() !== loadProfile().bio) profileStore.save({ name: profileStore.get()?.name, bio });
    if (await syncProfile() === "pending") throw new Error("not_synced");
  },
  onSaved: () => renderFeed()
});

const onboarding = initOnboarding({
  onRetry() {
    onboarding.checking();
    syncProfile();
  },
  onDone(row) {
    profileStore.accept(account.userId, row);
    account.hasPassword = true;
    updateGate(false);
    activeTab = "الكل";
    renderFeed();
    loadUsername(account);
    scrollTo({ top: 0 });
    toast("أهلاً بك في VirMix");
  }
});

/**
 * يعدّل صورة على الخادم. work يعيد الصف المحفوظ من profiles.
 * المزامنة أولاً ترفع أي تعديل معلّق للاسم أو النبذة، وإلا غيّر حفظ الصورة updated_at فضاع التعديل كأنه تعارض.
 */
async function changePhoto(work) {
  const current = account;
  if (!current) throw Object.assign(new Error("session_loading"), { code: "session_loading" });
  if (await syncProfile() === "pending") throw new Error("not_synced");
  if (current !== account) throw new Error("account_changed");
  const row = await work(current);
  profileStore.accept(current.userId, row);
  if (current === account) renderFeed();
}

/** صاحب الغلاف المعروض: الحساب، أو صاحب الجلسة المحفوظة قبل اكتمال تحميلها، أو null للزائر. */
const coverOwner = () => account?.userId ?? (readConfig(import.meta.env) ? savedSessionUserId(localStorage) : null);

const photos = initProfilePhotos({
  toast,
  actions: {
    avatar: {
      save: (blob) => changePhoto(async ({ client, userId, remote }) =>
        remote.setAvatar(await uploadAvatar(client, userId, blob))),
      remove: () => changePhoto(async ({ client, userId, remote }) => {
        const row = await remote.setAvatar(null);
        // الرابط أُزيل من الملف. بقاء ملف بلا رابط يُستبدل عند الرفع التالي
        await removeAvatar(client, userId).catch(() => {});
        return row;
      })
    },
    cover: {
      async save(blob) {
        if (coverOwner() === null) {
          await covers.saveGuest(blob);
          return renderProfilePage();
        }
        await changePhoto(async ({ client, userId, remote }) => {
          const row = await remote.setCover(await uploadCover(client, userId, blob));
          await covers.cache(userId, row.cover_url, blob);
          return row;
        });
      },
      async remove() {
        const owner = coverOwner();
        // غلاف زائر، أو غلاف قديم محفوظ على الجهاز ولم يُرفع
        if (owner === null || (account && !profileStore.coverUrl(owner))) {
          covers.remove(owner);
          return renderProfilePage();
        }
        await changePhoto(async ({ client, userId, remote }) => {
          const row = await remote.setCover(null);
          covers.remove(userId);
          await removeCover(client, userId).catch(() => {});
          return row;
        });
      }
    }
  }
});

const accountTypes = createTypeStore();
const profileEdit = createProfileEdit({ getName: () => loadProfile().name });

document.getElementById("openEditBtn").addEventListener("click", () => {
  const saved = profileStore.get();
  const current = account;
  profileEdit.open({ name: saved?.name ?? "", bio: saved?.bio ?? "" });
  accountTypes.load(current).then((loaded) => { if (current === account) profileEdit.setType(loaded); });
});
document.getElementById("cancelEditBtn").addEventListener("click", profileEdit.close);
document.getElementById("profileEdit").addEventListener("submit", async (e) => {
  e.preventDefault();
  const name = document.getElementById("inName").value.trim();
  if (!name) { toast("اكتب اسمك أولاً"); return; }
  profileStore.save({ name, bio: document.getElementById("inBio").value });
  const picked = account && profileEdit.pickedType;
  const typeSaved = picked ? accountTypes.save(account, picked).then(() => null, (error) => error) : null;
  renderFeed();
  profileEdit.close();
  if (!account) { toast("تم تحديث الملف الشخصي"); return; }
  const result = await syncProfile();
  const typeError = await typeSaved;
  if (typeError) return toast(typeError.message === "account_type_locked" ? "نوع الحساب مثبّت من جهاز آخر ولم يتغير" : "تعذّر حفظ نوع الحساب. تحقق من الاتصال ثم أعد المحاولة");
  if (result) toast({
    synced: "حُفظ ملفك في حسابك",
    conflict: "عُدّل ملفك من جهاز آخر، فاعتُمدت النسخة الأحدث",
    pending: "حُفظ على هذا الجهاز، وسيُزامَن عند عودة الاتصال"
  }[result]);
});

document.getElementById("exportBtn").addEventListener("click", () => {
  const blob = new Blob([JSON.stringify({ profile: loadProfile(), posts: loadPosts().filter(({ owner }) => !owner || owner === postOwner()) }, null, 2)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = "virmix-backup.json";
  a.click();
  URL.revokeObjectURL(a.href);
  toast("تم تصدير النسخة الاحتياطية");
});

const importFile = document.getElementById("importFile");
document.getElementById("importBtn").addEventListener("click", () => importFile.click());
importFile.addEventListener("change", async () => {
  const file = importFile.files?.[0];
  if (!file) return;
  try {
    const data = JSON.parse(await file.text());
    // تحقّق من الملف كاملاً قبل حفظ أي شيء
    const { hasPosts, hasProfile, error } = checkBackup(data);
    if (error === "no-data") throw new Error("no data");
    if (error === "no-name") {
      toast("لم يتم الاستيراد: اسم الملف الشخصي مفقود");
      importFile.value = "";
      return;
    }
    if (hasPosts) {
      const owner = postOwner();
      // الملف يحل محل منشورات هذا المستخدم على الجهاز، لا منشورات حساب آخر عليه. وما ليس له لا يُرفع باسمه
      const others = loadPosts().filter(post => post.owner && post.owner !== owner);
      savePosts([...data.posts.map(({ owner: from, synced: _synced, image, ...post }) => (from && from === owner ? { ...post, image, owner } : post)), ...others]);
      postSync.sync();
    }
    if (hasProfile) {
      profileStore.save(data.profile);
      if (account) syncProfile();
    }
    renderFeed();
    document.getElementById("profileEdit").hidden = true; // حقوله تعرض الاسم السابق للاستيراد
    toast("تم استيراد البيانات");
  } catch { toast("ملف غير صالح"); }
  importFile.value = "";
});

// ---------- الإبلاغ والحظر ----------

const reportDialog = document.getElementById("reportDialog");
let sendReport = null;
document.getElementById("reportReasons").innerHTML = Object.entries(REASONS).map(([value, label]) =>
  `<label class="check"><input type="radio" name="reason" value="${value}" required /> <span>${label}</span></label>`
).join("");

/** نافذة واحدة للمنشورات والرسائل والحسابات. onSend يستلم { reason, block }. */
function openReport({ title, note, name, canBlock, send = "إبلاغ وإخفاء", onSend }) {
  sendReport = onSend;
  document.getElementById("reportForm").reset();
  document.getElementById("reportTitle").textContent = title;
  document.getElementById("reportNote").textContent = note;
  document.getElementById("reportSend").textContent = send;
  document.getElementById("blockName").textContent = name;
  document.getElementById("blockRow").hidden = !canBlock;
  reportDialog.returnValue = "";
  reportDialog.showModal();
}

reportDialog.addEventListener("close", () => {
  if (reportDialog.returnValue !== "send") return;
  sendReport({
    reason: new FormData(document.getElementById("reportForm")).get("reason"),
    block: document.getElementById("blockAuthor").checked
  });
});

// لا يحظر المستخدم اسمه، وإلا اختفت منشوراته
const canBlock = (post) => !isOwn(post) && (serverRef(post) !== null || !isSameName(post.author, loadProfile().name));

/** إجراء على الخادم أولاً: لا يُخفى شيء ولا يُقال إنه نجح قبل رده. يعيد true إن نجح. */
async function onServer(action) {
  try {
    if (!account) throw Object.assign(new Error(), { code: "not_authenticated" });
    await action(createPostSafety(account.client));
    return true;
  } catch (error) {
    toast(SAFETY_ERRORS[error.code] ?? SAFETY_ERRORS.failed);
    return false;
  }
}
/** الخادم يحجبها من الآن، فتُزال النسخة المعروضة. */
function dropServerPosts(matches) {
  community.drop(matches);
  search.dropPosts(matches);
  publicProfile.dropPosts(matches);
  savePosts(loadPosts().filter(post => !(serverRef(post) && matches(serverRef(post)))));
  renderFeed();
}
async function blockServerAuthor(post) {
  const { authorId } = serverRef(post);
  if (!(await onServer(safety => safety.block(authorId)))) return;
  dropServerPosts(ref => ref.authorId === authorId);
  interactions.drop(comment => comment.author_id === authorId);
  document.dispatchEvent(new Event("virmix:blocked"));
  toast(`حُظر ${post.author}. التراجع من "الرسائل"`);
}
/** تعليق شخص آخر. الحظر من هنا هو نفسه حظر صاحب منشور. */
function reportComment(comment) {
  const name = comment.author_name?.trim() || defaultProfile.name;
  openReport({
    title: "الإبلاغ عن تعليق",
    note: "يصل البلاغ ونص التعليق إلى فريق VirMix، ويختفي التعليق عندك. لا نُعلم صاحبه. الحظر يشمل المنشورات والرسائل بينكما أيضاً.",
    name,
    canBlock: true,
    async onSend({ reason, block }) {
      try {
        await createInteractions(account.client).reportComment(comment.id, reason);
      } catch (error) {
        return toast(INTERACTION_ERRORS[error.code] ?? INTERACTION_ERRORS.failed);
      }
      interactions.drop(({ id }) => id === comment.id);
      if (block) return blockServerAuthor({ author: name, server: { id: comment.id, authorId: comment.author_id } });
      toast("وصل بلاغك، وأُخفي التعليق");
    }
  });
}
/** تعليق على مقطع. done({ blocked }) يخفيه من اللوحة بعد رد الخادم. */
function reportClipComment(comment, done) {
  const name = comment.author_name?.trim() || defaultProfile.name;
  openReport({
    title: "الإبلاغ عن تعليق",
    note: "يصل البلاغ ونص التعليق وصورته إلى فريق VirMix، ويختفي التعليق عندك. لا نُعلم صاحبه. الحظر يشمل المقاطع والمنشورات والرسائل بينكما أيضاً.",
    name,
    canBlock: true,
    async onSend({ reason, block }) {
      const api = createClipCommentsApi({ client: account.client, userId: account.userId });
      try {
        // البلاغ أولاً: بعد الحظر لا يعود التعليق معروفاً للقارئ
        await api.report(comment.id, reason);
        if (block) await api.block(comment.id);
      } catch (error) {
        return toast(commentMessage(error));
      }
      done({ blocked: block });
      if (block) document.dispatchEvent(new Event("virmix:blocked"));
      toast(block ? `حُظر ${name}. التراجع من "الرسائل"` : "وصل بلاغك، وأُخفي التعليق");
    }
  });
}
const CLIP_ERRORS = { mixcut_not_found: "لم يعد هذا المقطع متاحاً", unavailable: "حذف المقاطع غير متاح بعد", own_content: "هذا مقطعك. يمكنك حذفه", failed: "تعذّر التنفيذ، ولم يتغير شيء. تحقق من الاتصال" };
/** كما في onServer، لمقاطع MixCut. */
async function onClip(action) {
  if (!account) return void toast(SAFETY_ERRORS.not_authenticated);
  try {
    await action();
    return true;
  } catch (error) {
    toast(CLIP_ERRORS[error.code] ?? (error.code === "rate_limited" ? SAFETY_ERRORS.rate_limited : CLIP_ERRORS.failed));
    return false;
  }
}
async function blockClipOwner(clip) {
  const { name } = authorOfClip(clip);
  if (!(await onClip(() => clips.block(clip.id)))) return;
  clips.drop(clip.id);
  // بقية مقاطعه: الخادم يحجبها من الآن
  clips.refresh();
  document.dispatchEvent(new Event("virmix:blocked"));
  toast(`حُظر ${name || "صاحب المقطع"}. التراجع من "الرسائل"`);
}
function reportClip(clip) {
  if (!account) return toast(SAFETY_ERRORS.not_authenticated);
  openReport({
    title: "الإبلاغ عن منشور",
    note: "يصل البلاغ ونسخة من وصف المقطع ورابطه إلى فريق VirMix، ويختفي المقطع عندك. لا نُعلم صاحبه. الحظر يشمل الرسائل بينكما أيضاً.",
    name: authorOfClip(clip).name || defaultProfile.name,
    canBlock: true,
    async onSend({ reason, block }) {
      if (!(await onClip(() => clips.report(clip.id, reason)))) return;
      if (block) return blockClipOwner(clip);
      clips.drop(clip.id);
      toast("وصل بلاغك، وأُخفي المنشور");
    }
  });
}
/** لا نسخة على الجهاز ولا تراجع بعده، فيُسأل أولاً. */
async function deleteClip(clip) {
  if (!confirm("حذف المقطع نهائياً؟ تُحذف معه مشاهداته وإعجاباته وتعليقاته.")) return;
  if (!(await onClip(() => clips.remove(clip.id)))) return;
  clips.drop(clip.id);
  toast("تم حذف المنشور");
}
function reportServerPost(post) {
  const { id } = serverRef(post);
  openReport({
    title: "الإبلاغ عن منشور",
    note: "يصل البلاغ ونسخة من المنشور إلى فريق VirMix، ويختفي المنشور عندك. لا نُعلم صاحبه. الحظر يشمل الرسائل بينكما أيضاً.",
    name: post.author,
    canBlock: true,
    async onSend({ reason, block }) {
      if (!(await onServer(safety => safety.report(id, reason)))) return;
      dropServerPosts(ref => ref.id === id);
      if (block) return blockServerAuthor(post);
      toast("وصل بلاغك، وأُخفي المنشور");
    }
  });
}

function blockAuthor(post) {
  if (serverRef(post)) return blockServerAuthor(post);
  moderation.block(post.author);
  renderFeed();
  toast(`حُظر ${post.author}. التراجع من "الإعدادات"`);
}

function reportPost(post) {
  if (serverRef(post)) return reportServerPost(post);
  openReport({
    title: "الإبلاغ عن منشور",
    note: "المنشورات محفوظة على هذا الجهاز، فيُخفى المنشور ويُحفظ البلاغ هنا فقط ولا يصل إلى فريق VirMix.",
    name: post.author,
    canBlock: canBlock(post),
    onSend({ reason, block }) {
      moderation.report(post.id, reason);
      if (block) return blockAuthor(post);
      renderFeed();
      toast("أُخفي المنشور");
    }
  });
}

function renderModeration() {
  const blocked = moderation.blocked();
  const reports = moderation.reportedPosts();
  const hidden = postPrefs.hiddenCount();
  document.getElementById("moderationBlock").hidden = !blocked.length && !reports && !hidden;
  document.getElementById("showHiddenBtn").hidden = !hidden;
  document.getElementById("showReportedBtn").hidden = !reports;
  document.getElementById("blockedList").innerHTML = blocked.map(name =>
    `<li><bdi>${esc(name)}</bdi> <button class="btn sm ghost" data-unblock="${esc(name)}" type="button">إلغاء الحظر</button></li>`
  ).join("");
}

document.getElementById("blockedList").addEventListener("click", (e) => {
  const button = e.target.closest("[data-unblock]");
  if (!button) return;
  moderation.unblock(button.dataset.unblock);
  renderFeed();
});

document.getElementById("showReportedBtn").addEventListener("click", () => {
  moderation.clearReports();
  renderFeed();
});

document.getElementById("showHiddenBtn").addEventListener("click", () => {
  postPrefs.showHidden();
  renderFeed();
});

const wipeDialog = document.getElementById("wipeDialog");
document.getElementById("clearDeviceBtn").addEventListener("click", () => {
  document.getElementById("wipeCount").textContent = `${visiblePosts.length} منشور`;
  document.getElementById("wipeConfirm").checked = false;
  document.getElementById("wipeNow").disabled = true;
  wipeDialog.returnValue = "";
  wipeDialog.showModal();
});
document.getElementById("wipeConfirm").addEventListener("change", (e) => {
  document.getElementById("wipeNow").disabled = !e.target.checked;
});
document.getElementById("wipeExport").addEventListener("click", () => document.getElementById("exportBtn").click());
wipeDialog.addEventListener("close", () => {
  if (wipeDialog.returnValue !== "wipe") return;
  clearDeviceData(localStorage);
  location.replace("./");
});

// ---------- الاتصال والعمل دون إنترنت ----------

const showConnection = () => { document.getElementById("netBanner").hidden = navigator.onLine; };
addEventListener("online", showConnection);
addEventListener("online", () => { if (accountStatus === "pending") syncProfile(); });
addEventListener("offline", showConnection);
showConnection();

// في النسخة المبنية فقط، كي لا يحفظ ملفات التطوير
if (import.meta.env?.PROD && "serviceWorker" in navigator) {
  navigator.serviceWorker.register("./sw.js").catch(() => {});
}

// الزر يظهر بإضافة ?admin إلى العنوان. إخفاء بصري لا حماية، فلا يوضع في البطاقة ما هو سرّي
const adminPreviewBtn = document.getElementById("adminPreviewBtn");
adminPreviewBtn.hidden = !new URLSearchParams(location.search).has("admin");
adminPreviewBtn.addEventListener("click", () => {
  const card = document.getElementById("launchCard");
  card.hidden = !card.hidden;
  adminPreviewBtn.setAttribute("aria-expanded", String(!card.hidden));
});

document.getElementById("plansCard").innerHTML = plansHtml();
initCopyLinks({ getLink: linkOf, toast: (message) => toast(message) });
initBadgeTips();

document.getElementById("resetDemoBtn").addEventListener("click", () => {
  savePosts(seedPosts());
  activeTab = "الكل";
  renderFeed();
  toast("تمت إعادة التعيين");
});

// جلسة محفوظة لحساب غير معروف الاكتمال: لا تظهر الخلاصة لحظة قبل التحقق
if (readConfig(import.meta.env)) {
  const userId = savedSessionUserId(localStorage);
  gated = Boolean(userId) && !profileStore.isOnboarded(userId);
  if (gated) onboarding.checking();
}
community.setSource(null, { waiting: Boolean(postOwner()) });
// فتح الرابط مباشرة أو تحديث الصفحة. الملف يُحمَّل مع الاتصال
if (profileSource(location.search)) showPublic(profileSource(location.search));
else if (linkedPostId(location.search)) {
  activeTab = COMMUNITY_TAB;
  community.link(linkedPostId(location.search));
}
renderFeed();

// تُستدعى فقط عند ضبط إعدادات Supabase. دونها يبقى الوضع المحلي كما هو.
/** next: بيانات الحساب المسجّل، أو null. */
function onSession({ client, account: next }) {
  account = next && { ...next, remote: createProfileRemote(next.client, next.userId), extra: createAccountRemote(next.client, next.userId) };
  document.getElementById("loginBtn").hidden = Boolean(account);
  document.getElementById("headerMenuBtn").hidden = !account;
  notifications.setAccount(account);
  badges.setClient(client);
  document.getElementById("accountEmail").textContent = account?.email ?? "";
  profileStore.setAccount(account?.userId, account?.remote);
  later.setAccount(account);
  photos.close();
  composer.setAccount(account);
  const remotePosts = account && createRemotePosts(client, account.userId);
  postImages.setRemote(remotePosts);
  interactions.setAccount(account && createInteractions(client), account?.userId);
  community.setSource(account && createPublicPosts(client, account.userId));
  if (activeTab === COMMUNITY_TAB) community.refresh();
  postSync.setAccount(account && { userId: account.userId, remote: remotePosts });
  const profiles = client && createProfileApi(client);
  authorIds.clear();
  publicProfile.setApi(profiles, account ? { graph: account.graph, posts: createPublicPosts(client, account.userId) } : {});
  search.setApi(profiles, Boolean(account));
  suggestions.setApi(account ? profiles : null);
  clips.setClient(client, account?.userId ?? null);
  mixcutView.setClient(client, account?.userId ?? null);
  analytics.setAccount(account, true);
  followCounts = NO_FOLLOWS;
  accountMenu.close();
  if (account) {
    // حساب مكتمل معروف على هذا الجهاز يدخل فوراً. غيره ينتظر إجابة الخادم
    gated = !profileStore.isOnboarded(account.userId);
    if (gated) onboarding.checking();
    renderFeed();
    syncProfile();
    return;
  }
  gated = false;
  onboarding.close();
  accountStatus = "signedOut";
  renderFeed();
}

// استيراد مستقل: تعطّل الرسائل لا يوقف باقي التطبيق
import("./inbox.js")
  .then(({ initInbox }) => initInbox({ toast, onSession, openReport, reportAccount: moderation.reportAccount }))
  .catch(() => {
    gated = false;
    community.setSource(null);
    renderFeed();
    document.getElementById("inboxView").textContent = "تعذّر تحميل الرسائل.";
  });
