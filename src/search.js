// البحث على الخادم: الحسابات والمنشورات العامة والمقاطع. ما على الجهاز يرشّحه app.js كما كان.
import { esc } from "./lib/text.js";

export const MIN_QUERY = 2;
const WAIT_MS = 350;
const EMPTY = { people: [], posts: [], clips: [] };
const NO_NAME = "مستخدم";

/** بريد كامل أو جزء منه: لا يُبحث به، فيُشرح السبب. @name اسم مستخدم. */
export const isEmailLike = (query) => /^[^\s@]+@[^\s@]*$/.test(query.trim());

/** onChange: وصلت نتائج أو تغيّرت الحالة. */
export function createSearch({ onChange }) {
  /** createProfileApi، أو null قبل الاتصال. */
  let api = null;
  let signedIn = false;
  let query = "";
  let results = EMPTY;
  /** idle أو loading أو ready أو error أو unavailable أو limited. */
  let status = "idle";
  let timer = null;
  let turn = 0;

  async function run() {
    turn++;
    const current = turn;
    const asked = query;
    const jobs = signedIn ? [api.people(asked), api.searchPosts(asked), api.searchClips(asked)] : [[], [], api.searchClips(asked)];
    const settled = await Promise.allSettled(jobs);
    // رد بحث سابق يُهمل
    if (current !== turn) return;
    const [people, posts, clips] = settled.map(({ value }) => value ?? []);
    results = { people, posts, clips };
    const codes = settled.filter(({ status: state }) => state === "rejected").map(({ reason }) => reason.code);
    status = !codes.length ? "ready" : codes.includes("unavailable") ? "unavailable" : codes.includes("rate_limited") ? "limited" : "error";
    onChange();
  }

  function start(wait) {
    clearTimeout(timer);
    turn++;
    if (query.length < MIN_QUERY) {
      results = EMPTY;
      status = "idle";
      return;
    }
    status = "loading";
    if (api) timer = setTimeout(run, wait);
  }

  return {
    get active() { return query.length >= MIN_QUERY; },
    get status() { return status; },
    get results() { return results; },
    get signedIn() { return signedIn; },
    get query() { return query; },
    /** نتائج حساب سابق لا تبقى. */
    setApi(next, nextSignedIn) {
      api = next;
      signedIn = nextSignedIn;
      results = EMPTY;
      start(0);
    },
    set(text) {
      const next = text.trim();
      if (next === query) return;
      query = next;
      // نتائج الكلمة السابقة لا تُعرض كأنها للجديدة
      results = EMPTY;
      start(WAIT_MS);
    },
    /** بعد حظر أو فشل. */
    again() {
      start(0);
      onChange();
    },
    dropPosts(matches) { results = { ...results, posts: results.posts.filter(post => !matches(post.server)) }; }
  };
}

const personHtml = ({ profile_key: key, display_name: name, username }) => {
  const shown = name?.trim() || NO_NAME;
  return `<li><a class="person-row" href="?u=${esc(key)}" data-profile-key="${esc(key)}">
      <span class="mini-ava" aria-hidden="true">${esc([...shown][0].toUpperCase())}</span>
      <span class="person-names"><strong><bdi>${esc(shown)}</bdi></strong>${username ? `<span class="muted" dir="ltr">@${esc(username)}</span>` : ""}</span>
    </a></li>`;
};

/** الحسابات فوق بقية النتائج. */
export function peopleHtml({ results, status, signedIn, query }) {
  const { people } = results;
  const note = !signedIn ? '<p class="muted">سجّل الدخول للبحث عن الحسابات ومنشورات الآخرين.</p><button class="btn sm" data-auth-open="signIn" type="button">تسجيل الدخول</button>'
    : isEmailLike(query) ? '<p class="muted">البريد خاص ولا يُبحث به. ابحث بالاسم الظاهر أو اسم المستخدم.</p>'
      : status === "loading" ? '<p class="muted">جارٍ البحث…</p>'
        : status === "unavailable" ? '<p class="muted">البحث عن الحسابات غير متاح بعد.</p>'
          : status === "limited" ? '<p class="muted">عمليات بحث كثيرة. انتظر دقيقة ثم أعد المحاولة.</p><button class="btn sm ghost" data-search-again type="button">إعادة المحاولة</button>'
            : status === "error" ? '<p class="muted">تعذّر البحث. تحقق من الاتصال.</p><button class="btn sm ghost" data-search-again type="button">إعادة المحاولة</button>'
              : people.length ? "" : '<p class="muted">لا حساب بهذا الاسم.</p>';
  return `<section class="card search-people" aria-labelledby="peopleTitle">
      <h2 id="peopleTitle">الحسابات</h2>
      ${people.length ? `<ul>${people.map(personHtml).join("")}</ul>` : ""}
      <div role="status">${note}</div>
    </section>`;
}
