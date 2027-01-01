// صفحة الملف العام: داخل تخطيط التطبيق، ولها رابط (profileRoute.js). قراءة ومتابعة فقط: لا تعديل ولا نشر ولا رؤية هنا.
// الشكل من بطاقة الملف نفسها (profileCard.css).
import { esc } from "./lib/text.js";
import { viewsText } from "./lib/viewsText.js";
import { createLike } from "./mixcut/core.js";
import { playback } from "./mixcut/stream.js";
import { paintLoadedAvatar } from "./onboarding.js";

const NO_NAME = "مستخدم";

export const PROFILE_MESSAGES = {
  loading: "جارٍ التحميل…",
  gone: "هذا الملف غير متاح",
  unavailable: "الملفات العامة غير متاحة بعد",
  failed: "تعذّر التحميل. تحقق من الاتصال."
};
const FOLLOW_ERRORS = {
  rate_limited: "وصلت إلى الحد اليومي للمتابعة. حاول لاحقاً",
  profile_not_found: "هذا الملف لم يعد متاحاً",
  not_authenticated: "سجّل الدخول أولاً",
  unavailable: "المتابعة غير متاحة بعد"
};

/**
 * أزرار رأس الملف. كل زر { id, icon, label, title, on, auth }، وicon صنف من styles.css، فإضافة "إضافة صديق" لاحقاً عنصر ثانٍ هنا ومعالجه في handlers.
 * فارغة: ملف المستخدم نفسه، أو خادم قبل 20270115.
 */
export function profileActions(person, { signedIn, following }) {
  if (!person.profile_key || person.is_me) return [];
  return [
    { id: "follow", icon: following ? "pill-following" : "pill-up", label: following ? "متابَع" : "متابعة", title: following ? "إلغاء المتابعة" : "متابعة", on: following, auth: !signedIn }
  ];
}

const actionHtml = ({ id, icon, label, title, on, auth }, name) =>
  `<button class="btn ${icon}${on ? " ghost" : ""}" data-profile-act="${id}"${auth ? ' data-auth-open="signIn"' : ` aria-pressed="${on}"`} type="button" title="${title}" aria-label="${title}: ${esc(name)}">${label}</button>`;

export function clipTileHtml(clip, cdnHost) {
  const caption = clip.caption || "مقطع بلا وصف";
  const views = viewsText(clip.views_count);
  return `<li><button class="showcase-clip" data-profile-clip="${esc(clip.id)}" type="button" aria-label="تشغيل: ${esc(caption)}${views && `، ${views}`}">
      <img src="${esc(playback(clip, cdnHost).poster)}" alt="" loading="lazy" onerror="this.remove()" />
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.5v13l11-6.5z"/></svg>
      ${clip.views_count > 0 ? `<span class="showcase-views">${views}</span>` : ""}
    </button></li>`;
}

const MARKUP = `
  <div class="public-bar"><button class="public-back" data-public="back" type="button"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"/></svg>رجوع</button></div>
  <div class="card feed-state" data-public="state"><p class="muted" data-public="message" role="status"></p><button class="btn sm ghost" data-public="retry" type="button" hidden>إعادة المحاولة</button></div>
  <article class="card identity" data-public="card" hidden>
    <div class="cover"></div>
    <div class="identity-body">
      <div class="avatar-wrap"><div class="avatar" data-public="avatar" aria-hidden="true"></div></div>
      <h1><bdi data-public="name"></bdi></h1>
      <p class="muted public-username" data-public="username" dir="ltr"></p>
      <p class="public-bio" data-public="bio" dir="auto"></p>
      <p class="public-followers" data-public="followers" aria-live="polite"></p>
      <div class="identity-actions" data-public="actions"></div>
      <p class="muted public-note" data-public="note"></p>
    </div>
  </article>
  <section class="card showcase" data-public="clips" aria-labelledby="publicClipsTitle" hidden>
    <div class="showcase-head"><h2 id="publicClipsTitle">مقاطع MixCut</h2></div>
    <ul class="showcase-grid" data-public="grid"></ul>
    <p class="muted showcase-note" data-public="empty" role="status"></p>
    <button class="btn sm ghost showcase-more" data-public="more" type="button" hidden>عرض مقاطع أقدم</button>
  </section>`;

const FOLLOWERS = { one: "متابِع واحد", two: "متابِعان", few: "متابِعين", many: "متابِعاً", other: "متابِع" };
/** "3 متابِعين". عدد غائب (قبل 20270115): نص فارغ، لا صفر مختلق. */
export function followersText(count) {
  if (!Number.isInteger(count) || count < 0) return "";
  if (!count) return "لا متابِعين بعد";
  const form = new Intl.PluralRules("ar").select(count);
  return count < 3 ? FOLLOWERS[form] : `${count.toLocaleString("ar", { notation: "compact" })} ${FOLLOWERS[form]}`;
}

/** onKey(key): عُرف الرابط الثابت. onName(name): لعنوان الصفحة، أو null. */
export function createPublicProfile({ root, cdnHost, toast, onBack, onOpenClip, onKey, onName }) {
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

  function say(code) {
    $("message").textContent = code ? PROFILE_MESSAGES[code] : "";
    $("state").hidden = !code;
    $("retry").hidden = code !== "failed";
    $("card").hidden = $("clips").hidden = Boolean(code);
  }

  const nameOf = () => person.display_name?.trim() || NO_NAME;

  function paintFollow() {
    $("followers").textContent = followersText(shown.count);
    const focused = $("actions").contains(document.activeElement) ? document.activeElement.dataset.profileAct : null;
    $("actions").innerHTML = profileActions(person, { signedIn, following: shown.liked }).map(action => actionHtml(action, nameOf())).join("");
    if (focused) $("actions").querySelector(`[data-profile-act="${focused}"]`)?.focus({ preventScroll: true });
  }

  function paint() {
    $("name").textContent = nameOf();
    $("username").textContent = person.username ? `@${person.username}` : "";
    $("bio").textContent = person.bio?.trim() ?? "";
    $("note").textContent = person.is_me ? "هذا ملفك كما يراه الآخرون." : "";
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
    person = null;
    next = null;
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
      person = found;
      paint();
      if (person.profile_key && !source.key) onKey(person.profile_key);
      await loadClips();
    } catch (error) {
      if (current === turn) say(error.code === "unavailable" ? "unavailable" : "failed");
    }
  }

  const handlers = { follow: () => follow.toggle() };
  root.addEventListener("click", ({ target }) => {
    const button = target.closest("button");
    if (!button) return;
    const clip = button.dataset.profileClip;
    if (clip) return onOpenClip(clip);
    const act = button.dataset.profileAct;
    // الزائر: auth.js يفتح الدخول
    if (act) return void (signedIn && handlers[act]());
    if (button.dataset.public === "back") onBack();
    else if (button.dataset.public === "retry") load();
    else if (button.dataset.public === "more" && button.getAttribute("aria-busy") !== "true") loadClips();
  });

  return {
    /** جلسة جديدة أو خروج: تُقرأ الحالة من جديد. null دون إعدادات الخادم. */
    setApi(nextApi, nextSignedIn) {
      api = nextApi;
      signedIn = nextSignedIn;
      if (source) load();
    },
    get source() { return source; },
    /** المفتاح نفسه للملف المعروض: تغيّر الرابط لا يعيد التحميل. */
    rename(key) { source = { key }; },
    open(nextSource) {
      source = nextSource;
      return load();
    },
    reload() { if (source) return load(); },
    close() {
      turn++;
      source = person = null;
      onName(null);
    }
  };
}
