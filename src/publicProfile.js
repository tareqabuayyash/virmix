// صفحة الملف العام: داخل تخطيط التطبيق، ولها رابط (profileRoute.js). لا تعديل ولا نشر ولا رؤية هنا. الشكل في profileCard.css.
import { esc } from "./lib/text.js";
import { viewsText } from "./lib/viewsText.js";
import { createLike } from "./mixcut/core.js";
import { playback } from "./mixcut/stream.js";
import { paintCover, paintLoadedAvatar } from "./onboarding.js";
import { relationOf } from "./lib/publicProfiles.js";
import { badges } from "./lib/badges.js";
import { relationActions } from "./lib/relations.js";
import { planAction } from "./profileCard.js";

const NO_NAME = "مستخدم";

export const PROFILE_MESSAGES = {
  loading: "جارٍ التحميل…",
  gone: "هذا الملف غير متاح",
  unavailable: "الملفات العامة غير متاحة بعد",
  failed: "تعذّر التحميل. تحقق من الاتصال."
};
const FRIEND_ERRORS = {
  rate_limited: "وصلت إلى الحد اليومي لطلبات الصداقة. حاول لاحقاً",
  not_allowed: "لا يمكن تنفيذ هذا مع هذا الحساب",
  request_gone: "لم يعد الطلب موجوداً",
  unavailable: "الصداقة غير متاحة بعد"
};
const FOLLOW_ERRORS = {
  rate_limited: "وصلت إلى الحد اليومي للمتابعة. حاول لاحقاً",
  profile_not_found: "هذا الملف لم يعد متاحاً",
  not_authenticated: "سجّل الدخول أولاً",
  unavailable: "المتابعة غير متاحة بعد"
};

/** الصداقة كما في بطاقة الشخص (profileCard.js)، بتسميات هذه الصفحة. */
function friendView(relation) {
  if (relation?.friendshipStatus === "accepted") return { icon: "pill-following", label: "أصدقاء", title: "إزالة من الأصدقاء", on: true };
  if (relation?.friendshipStatus === "pending") {
    return relation.isRequester ? { icon: "pill-wait", label: "تم الإرسال", title: "إلغاء طلب الصداقة", on: true }
      : { icon: "pill-following", label: "قبول", title: "قبول طلب الصداقة", on: false };
  }
  return { icon: "pill-up", label: "إضافة صديق", title: "إضافة صديق", on: false };
}

/**
 * أزرار رأس الملف: { id, icon, label, title, on, auth, off }. auth: يفتح الدخول للزائر. off: معطّل مع سبب.
 * فارغة: ملف المستخدم نفسه، أو خادم قبل 20270115. المحظور لا يصل إلى هنا: الخادم لا يعيد ملفه.
 * المتابعة أو الصداقة حسب نوع الحساب (relations.js). الطلب الوارد: قبول ورفض.
 * relation: حالة الصداقة من socialGraph. reachable: الخادم يقبل الصداقة والرسالة بمفتاح الملف (20270116)، أو معرّف الحساب معروف.
 */
export function profileActions(person, { signedIn, following, relation = null, reachable = false, confirming = false }) {
  if (!person.profile_key || person.is_me) return [];
  const auth = !signedIn;
  const friend = friendView(relation);
  const shown = relationActions(person.account_type, { ...relation, isFollowing: following });
  const incoming = signedIn && relation?.friendshipStatus === "pending" && !relation.isRequester;
  return [
    { id: "follow", icon: following ? "pill-following" : "pill-up", label: following ? "متابَع" : "متابعة", title: following ? "إلغاء المتابعة" : "متابعة", on: following, auth },
    { id: "friend", ...friend, ...(confirming && { label: "تأكيد الإزالة" }), auth, off: signedIn && !(reachable && relation) },
    { id: "decline", icon: "pill-close", label: "رفض", title: "رفض طلب الصداقة", on: null, auth },
    { id: "message", icon: "pill-message", label: "رسالة", title: "إرسال رسالة", on: null, auth, off: signedIn && !reachable }
  ].filter(({ id }) => id === "message" || (id === "decline" ? incoming : shown.includes(id)));
}

const actionHtml = ({ id, icon, label, title, on, auth, off }, name) =>
  `<button class="btn ${icon}${id === "follow" && !on ? "" : " ghost"}${on ? " on" : ""}" data-profile-act="${id}"${auth ? ' data-auth-open="signIn"' : on === null ? "" : ` aria-pressed="${on}"`}${off ? ' aria-disabled="true"' : ""} type="button" title="${title}" aria-label="${title}: ${esc(name)}"><span>${label}</span></button>`;

/** أسماء تبويبات الصفحة الشخصية نفسها. المحفوظات خاصة بصاحبها دائماً، فلا يُطلب منها شيء. */
export const PUBLIC_TABS = { الكل: "الكل", ريلز: "MixCut", نقاش: "النقاشات", محفوظ: "المحفوظات" };

export function clipTileHtml(clip, cdnHost) {
  const caption = clip.caption || "مقطع بلا وصف";
  const views = viewsText(clip.views_count);
  return `<li><button class="showcase-clip" data-profile-clip="${esc(clip.id)}" type="button" aria-label="تشغيل: ${esc(caption)}${views && `، ${views}`}">
      <img src="${esc(playback(clip, cdnHost).poster)}" alt="" loading="lazy" data-broken="remove" />
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.5v13l11-6.5z"/></svg>
      ${clip.views_count > 0 ? `<span class="showcase-views">${views}</span>` : ""}
    </button></li>`;
}

const MARKUP = `
  <div class="public-bar"><button class="public-back" data-public="back" type="button"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"/></svg>رجوع</button></div>
  <div class="card feed-state" data-public="state"><p class="muted" data-public="message" role="status"></p><button class="btn sm ghost" data-public="retry" type="button" hidden>إعادة المحاولة</button></div>
  <article class="card public-card" data-public="card" hidden>
    <div class="cover" data-public="cover"></div>
    <div class="public-head">
      <div class="avatar" data-public="avatar" aria-hidden="true"></div>
      <div class="public-names">
        <h1><bdi data-public="name"></bdi><span class="badge-slot" data-public="badge"></span></h1>
        <p class="muted public-username" data-public="username" dir="ltr"></p>
        <p class="public-bio" data-public="bio" dir="auto"></p>
        <p class="public-followers" data-public="followers" aria-live="polite"></p>
      </div>
    </div>
    <div class="public-actions" data-public="actions"></div>
    <p class="muted public-note" data-public="note"></p>
    <div class="public-tabs" data-public="tabs" role="group" aria-label="محتوى الملف">
      ${Object.entries(PUBLIC_TABS).map(([tab, label]) => `<button data-public-tab="${tab}" type="button" aria-pressed="${tab === "الكل"}">${label}</button>`).join("")}
    </div>
  </article>
  <section class="card showcase" data-public="clips" aria-labelledby="publicClipsTitle" hidden>
    <div class="showcase-head"><h2 id="publicClipsTitle">مقاطع MixCut</h2></div>
    <ul class="showcase-grid" data-public="grid"></ul>
    <p class="muted showcase-note" data-public="empty" role="status"></p>
    <button class="btn sm ghost showcase-more" data-public="more" type="button" hidden>عرض مقاطع أقدم</button>
  </section>
  <section data-public="posts" aria-labelledby="publicPostsTitle" hidden>
    <h2 id="publicPostsTitle"></h2>
    <div id="publicPosts"></div>
    <p class="card muted public-empty" data-public="postsNote" role="status"></p>
    <button class="btn sm ghost showcase-more" data-public="morePosts" type="button" hidden>عرض منشورات أقدم</button>
  </section>
  <p class="card muted public-empty" data-public="private" hidden>المحفوظات خاصة بصاحب الحساب، ولا يراها أحد غيره.</p>`;

const FRIENDS = { one: "صديق واحد", two: "صديقان", few: "أصدقاء", many: "صديقاً", other: "صديق" };
const FOLLOWERS = { one: "متابِع واحد", two: "متابِعان", few: "متابِعين", many: "متابِعاً", other: "متابِع" };
function countText(count, words) {
  const form = new Intl.PluralRules("ar").select(count);
  return count < 3 ? words[form] : `${count.toLocaleString("ar", { notation: "compact" })} ${words[form]}`;
}
/** "3 متابِعين". عدد غائب (قبل 20270115): نص فارغ، لا صفر مختلق. */
export function followersText(count) {
  if (!Number.isInteger(count) || count < 0) return "";
  if (!count) return "لا متابِعين بعد";
  return countText(count, FOLLOWERS);
}
/** "45 صديقاً". الغائب والصفر: نص فارغ. */
export const friendsText = (count) => (Number.isInteger(count) && count > 0 ? countText(count, FRIENDS) : "");

/**
 * onKey(key, userId): عُرف الرابط الثابت. onName(name): لعنوان الصفحة، أو null. onMessage({ peerId } أو { start }): فتح المحادثة. start تعيد معرّفها.
 * renderPosts(list, posts): يرسم منشورات المجتمع بأزرارها، ويعيد عدد ما ظهر بعد إخفاءات القارئ.
 */
export function createPublicProfile({ root, cdnHost, toast, onBack, onOpenClip, onKey, onName, onMessage, renderPosts }) {
  root.innerHTML = MARKUP;
  const $ = (name) => root.querySelector(`[data-public="${name}"]`);
  /** createProfileApi، أو null قبل الاتصال. */
  let api = null;
  let signedIn = false;
  let source = null;
  let person = null;
  let next = null;
  let follow = null;
  let shown = { liked: false, count: null };
  /** معرّف الحساب إن وصل القارئ من منشور عام. لا يُستخدم إلا قبل 20270116. */
  let userId = null;
  /** socialGraph للمسجّل. */
  let ownGraph = null;
  /** رد profile_social، أو null قبل 20270116. */
  let social = null;
  let relation = null;
  let friendBusy = false;
  let confirming = false;
  /** { page(after, authorId) } من createPublicPosts للمسجّل. */
  let postSource = null;
  let posts = [];
  let nextPosts = null;
  /** idle أو loading أو ready أو error. */
  let postStatus = "idle";
  let tab = "الكل";

  function say(code) {
    $("message").textContent = code ? PROFILE_MESSAGES[code] : "";
    $("state").hidden = !code;
    $("retry").hidden = code !== "failed";
    $("card").hidden = Boolean(code);
    for (const name of ["clips", "posts", "private"]) $(name).hidden = true;
    if (!code) paintTab();
  }

  const nameOf = () => person.display_name?.trim() || NO_NAME;

  /** طريق الصداقة والرسالة والمنشورات: بمفتاح الملف، أو بمعرّف الحساب قبل 20270116، أو null. */
  function link() {
    if (!signedIn || !person || person.is_me) return null;
    const key = person.profile_key;
    if (social) return { graph: api.graph, id: key, page: (after) => api.posts(key, after), message: { start: () => api.chat(key) } };
    return userId && { graph: ownGraph, id: userId, page: (after) => postSource.page(after, userId), message: { peerId: userId } };
  }

  function paintTab() {
    for (const button of root.querySelectorAll("[data-public-tab]")) button.setAttribute("aria-pressed", String(button.dataset.publicTab === tab));
    const clipsEmpty = !$("grid").children.length;
    // "الكل" يعرض الموجود وحده، فلا بطاقات فارغة متتالية
    const showPosts = tab === "نقاش" || (tab === "الكل" && (posts.length > 0 || postStatus === "error"));
    $("clips").hidden = !(tab === "ريلز" || (tab === "الكل" && !(clipsEmpty && showPosts)));
    $("private").hidden = tab !== "محفوظ";
    $("posts").hidden = !showPosts;
    if (showPosts) paintPosts();
  }

  function paintPosts() {
    root.querySelector("#publicPostsTitle").textContent = `${tab === "نقاش" ? "نقاشات" : "منشورات"} ${nameOf()}`;
    const visible = renderPosts(root.querySelector("#publicPosts"), posts.filter(({ type }) => tab !== "نقاش" || type === "نقاش"));
    $("postsNote").textContent = !signedIn ? "سجّل الدخول لقراءة النقاشات العامة."
      : person.is_me ? "منشوراتك ونقاشاتك في صفحة حسابي."
        : !link() ? "النقاشات لا تُعرض من هذا الرابط بعد. تجدها في تبويب المجتمع."
          : postStatus === "loading" ? "جارٍ التحميل…" : postStatus === "error" ? "تعذّر تحميل المنشورات."
            : visible ? "" : nextPosts ? "لا نقاشات في أحدث المنشورات." : "لا نقاشات عامة بعد.";
    $("morePosts").textContent = postStatus === "error" ? "إعادة المحاولة" : "عرض منشورات أقدم";
    $("morePosts").hidden = !(postStatus === "error" || (postStatus === "ready" && nextPosts));
  }

  async function loadPosts() {
    const route = link();
    if (!route || postStatus === "loading") return;
    const mine = person;
    postStatus = "loading";
    paintTab();
    try {
      const page = await route.page(nextPosts);
      if (person !== mine) return;
      const known = new Set(posts.map(({ id }) => id));
      posts = [...posts, ...page.posts.filter(({ id }) => !known.has(id))];
      nextPosts = page.next;
      postStatus = "ready";
    } catch {
      if (person !== mine) return;
      postStatus = "error";
    }
    paintTab();
  }

  async function loadRelation() {
    const route = link();
    if (!route) return;
    const mine = person;
    const found = social ? relationOf(social.friendship) : await route.graph.getRelationshipState(route.id).catch(() => null);
    if (person !== mine) return;
    relation = found;
    paintFollow();
  }

  /** المنطق نفسه في بطاقة الشخص: تظهر النتيجة فوراً، وتعود الحالة السابقة عند الفشل. */
  async function toggleFriend(action = "friend") {
    if (friendBusy) return;
    // الإزالة بضغطتين، دون نافذة من المتصفح
    if (relation.friendshipStatus === "accepted" && !confirming) {
      confirming = true;
      return paintFollow();
    }
    const mine = person;
    const before = relation;
    const { graph, id } = link();
    const { next: wanted, run } = planAction(action, relation, graph, id);
    confirming = false;
    friendBusy = true;
    relation = wanted;
    paintFollow();
    let failure = null;
    try { await run(); } catch (error) { failure = error; }
    // طلبان متقابلان أو تغيير من جهاز آخر: الخادم هو المرجع
    const actual = await graph.getRelationshipState(id).catch(() => (failure ? before : wanted));
    friendBusy = false;
    if (person !== mine) return;
    relation = actual;
    paintFollow();
    // العدد يتغير مع القبول والإزالة وحدهما
    if (social && !failure) {
      const change = Number(actual.friendshipStatus === "accepted") - Number(before.friendshipStatus === "accepted");
      social = { ...social, friends_count: Math.max(0, social.friends_count + change) };
      paintFollow();
    }
    if (failure?.code === "profile_not_found") return load();
    if (failure) toast(FRIEND_ERRORS[failure.code] ?? "تعذّر الاتصال، ولم يتغير شيء");
  }

  function paintFollow() {
    $("followers").textContent = [followersText(shown.count), friendsText(social?.friends_count)].filter(Boolean).join(" · ");
    const focused = $("actions").contains(document.activeElement) ? document.activeElement.dataset.profileAct : null;
    $("actions").innerHTML = profileActions(person, { signedIn, following: shown.liked, relation, reachable: Boolean(link()), confirming }).map(action => actionHtml(action, nameOf())).join("");
    if (focused) ($("actions").querySelector(`[data-profile-act="${focused}"]`) ?? $("actions").querySelector("button"))?.focus({ preventScroll: true });
  }

  function paint() {
    $("name").textContent = nameOf();
    badges.mark($("badge"), person.profile_key);
    $("username").textContent = person.username ? `@${person.username}` : "";
    $("bio").textContent = person.bio?.trim() ?? "";
    $("note").textContent = person.is_me ? "هذا ملفك كما يراه الآخرون." : "";
    paintCover($("cover"), social?.cover_url);
    paintLoadedAvatar($("avatar"), person.avatar_url, [...nameOf()][0].toUpperCase());
    const mine = person;
    shown = { liked: Boolean(person.is_following), count: person.followers_count ?? null };
    // تحديث فوري، ويعود إلى آخر حالة أكدها الخادم عند الفشل
    follow = createLike(shown, (on) => api.follow(mine.profile_key, on), (state, error) => {
      if (person !== mine) return;
      shown = state;
      paintFollow();
      if (!error) return;
      toast(FOLLOW_ERRORS[error.code] ?? "تعذّر الاتصال، ولم يتغير شيء");
      if (error.code === "profile_not_found") load();
    });
    paintFollow();
    say(null);
    onName(nameOf());
  }

  async function loadClips() {
    const current = source;
    const mine = person;
    const from = next;
    $("more").setAttribute("aria-busy", "true");
    $("empty").textContent = from ? "" : "جارٍ تحميل المقاطع…";
    try {
      const page = await api.clips(mine.profile_key ? { key: mine.profile_key } : current, from);
      if (person !== mine) return;
      $("grid").insertAdjacentHTML("beforeend", page.clips.filter(clip => playback(clip, cdnHost)).map(clip => clipTileHtml(clip, cdnHost)).join(""));
      next = page.next;
      paintTab();
      $("more").textContent = "عرض مقاطع أقدم";
      $("more").hidden = !next;
      $("empty").textContent = $("grid").children.length || next ? "" : "لا مقاطع منشورة بعد.";
    } catch {
      if (person !== mine) return;
      $("empty").textContent = "تعذّر تحميل المقاطع.";
      $("more").textContent = "إعادة المحاولة";
      $("more").hidden = false;
    } finally {
      if (person === mine) $("more").removeAttribute("aria-busy");
    }
  }

  let turn = 0;
  async function load() {
    turn++;
    const current = turn;
    person = relation = social = null;
    next = nextPosts = null;
    posts = [];
    postStatus = "idle";
    confirming = friendBusy = false;
    $("grid").replaceChildren();
    $("more").hidden = true;
    onName(null);
    say("loading");
    // الجلسة لم تكتمل بعد: setApi يعيد التحميل
    if (!api || !source) return;
    try {
      const found = await api.open(source);
      if (current !== turn) return;
      if (!found) return say("gone");
      const extra = found.profile_key ? await api.social(found.profile_key).catch(() => null) : null;
      if (current !== turn) return;
      person = found;
      social = extra;
      paint();
      if (person.profile_key && !source.key) onKey(person.profile_key, userId);
      await Promise.all([loadClips(), loadPosts(), loadRelation()]);
    } catch (error) {
      if (current === turn) say(error.code === "unavailable" ? "unavailable" : "failed");
    }
  }

  const handlers = { follow: () => follow.toggle(), friend: () => toggleFriend(), decline: () => toggleFriend("decline"), message: () => onMessage(link().message) };
  root.addEventListener("click", ({ target }) => {
    const button = target.closest("button");
    if (!button) return;
    const clip = button.dataset.profileClip;
    if (clip) return onOpenClip(clip);
    const act = button.dataset.profileAct;
    // الزائر: auth.js يفتح الدخول
    if (act && button.getAttribute("aria-disabled") === "true") return toast("غير متاح من هذا الرابط بعد. افتح الملف من منشور له في المجتمع");
    if (act) return void (signedIn && handlers[act]());
    if (button.dataset.publicTab) {
      tab = button.dataset.publicTab;
      return paintTab();
    }
    if (button.dataset.public === "back") onBack();
    else if (button.dataset.public === "retry") load();
    else if (button.dataset.public === "more" && button.getAttribute("aria-busy") !== "true") loadClips();
    else if (button.dataset.public === "morePosts") loadPosts();
  });

  return {
    /** جلسة جديدة أو خروج: تُقرأ الحالة من جديد. null دون إعدادات الخادم. */
    setApi(nextApi, { graph: nextGraph = null, posts: nextSource = null } = {}) {
      api = nextApi;
      ownGraph = nextGraph;
      postSource = nextSource;
      signedIn = Boolean(nextGraph);
      if (source) load();
    },
    get source() { return source; },
    /** المفتاح نفسه للملف المعروض: تغيّر الرابط لا يعيد التحميل. */
    rename(key) { source = { key }; },
    /** nextUserId: معرّف الحساب إن عُرف من منشور عام. */
    open(nextSource, nextUserId = null) {
      source = nextSource;
      userId = nextUserId;
      tab = "الكل";
      return load();
    },
    reload() { if (source) return load(); },
    /** تغيّرت صورة منشور أو إخفاء. */
    repaint() { if (person) paintTab(); },
    /** بعد إبلاغ أو حظر. */
    dropPosts(matches) {
      posts = posts.filter(post => !matches(post.server));
      if (person) paintTab();
    },
    close() {
      turn++;
      source = person = userId = null;
      onName(null);
    }
  };
}
