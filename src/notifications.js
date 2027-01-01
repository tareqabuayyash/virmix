// جرس الهيدر: طلبات الصداقة الواردة، وقبول طلباتي، ومحادثات فيها جديد. داخل المنصة فقط: لا Push ولا Realtime.
// المصدر my_notifications (20270118) بسؤال دوري مضبوط (lib/poller.js). قبلها: الطلبات عند الفتح، وعلامات صندوق الرسائل.
import { safeAvatarUrl } from "./lib/avatar.js";
import { createPoller } from "./lib/poller.js";
import { createProfileApi } from "./lib/publicProfiles.js";
import { createSeenChats } from "./lib/seenChats.js";
import { esc } from "./lib/text.js";
import { paintLoadedAvatar } from "./onboarding.js";

const TIMEOUT_MS = 8000;
const MAX_REQUESTS = 20;
const MISSING = ["PGRST202", "42883"];
const NO_NAME = "مستخدم";
/** ما زاد عنها يُجمع في سطر واحد. */
const SHOWN_CHATS = 3;
const SHOWN_ACCEPTED = 2;

/** طلبات الصداقة المعلّقة إليّ قبل 20270118: [{ kind, ref: معرّف الحساب, name, avatarUrl }]. */
export async function incomingRequests(client, userId) {
  const { data, error } = await client.from("friendships").select("requester_id").eq("addressee_id", userId).eq("status", "pending")
    .order("created_at", { ascending: false }).limit(MAX_REQUESTS).abortSignal(AbortSignal.timeout(TIMEOUT_MS));
  if (error) throw new Error(error.message);
  const ids = data.map(row => row.requester_id);
  if (!ids.length) return [];
  // تعذّر الأسماء لا يخفي الطلب
  const profiles = await client.rpc("public_profiles", { p_ids: ids }).abortSignal(AbortSignal.timeout(TIMEOUT_MS)).then(reply => reply.data ?? [], () => []);
  const byId = new Map(profiles.map(profile => [profile.id, profile]));
  return ids.map(id => ({ kind: "request", ref: id, name: byId.get(id)?.display_name?.trim() || NO_NAME, avatarUrl: safeAvatarUrl(byId.get(id)?.avatar_url) }));
}

/** رد my_notifications دون تكرار: سطر واحد لكل نوع ومرجع. null: الدالة غير موجودة بعد. */
export async function liveEvents(client) {
  const { data, error } = await client.rpc("my_notifications").abortSignal(AbortSignal.timeout(TIMEOUT_MS));
  if (error && MISSING.includes(error.code)) return null;
  if (error) throw new Error(error.message);
  const unique = new Map(data.map(row => [`${row.kind}:${row.ref}`, row]));
  return [...unique.values()].map(row => ({
    kind: row.kind, ref: row.ref, at: row.happened_at, name: row.display_name?.trim() || NO_NAME, avatarUrl: safeAvatarUrl(row.avatar_url)
  }));
}

/** نص الشارة. صفر: فارغ، فتختفي. */
export const badgeText = (count) => (count > 9 ? "9+" : count > 0 ? String(count) : "");

const othersText = (count, one, two, few) => (count === 1 ? one : count === 2 ? two : `${count} ${few}`);
const face = ({ name }) => `<span class="mini-ava" aria-hidden="true">${esc([...name][0].toUpperCase())}</span>`;
const nameHtml = ({ name }, note) => `<span class="notify-name"><bdi>${esc(name)}</bdi><small>${note}</small></span>`;

/**
 * messages وrequests وaccepted: أحداث liveEvents. unread: عدد المحادثات قبل 20270118، دون أسماء.
 * linked: المرجع مفتاح ملف، فيُفتح منه.
 */
export function panelHtml({ messages = [], requests = [], accepted = [], unread = 0, linked = true }) {
  const person = (item, note) => (linked ? `<a class="notify-person" href="?u=${esc(item.ref)}" data-profile-key="${esc(item.ref)}">${face(item)}${nameHtml(item, note)}</a>`
    : `<span class="notify-person">${face(item)}${nameHtml(item, note)}</span>`);
  const row = (item, html) => `<li data-item="${esc(`${item.kind}:${item.ref}`)}">${html}</li>`;
  const rest = messages.length - SHOWN_CHATS;
  const chats = messages.slice(0, SHOWN_CHATS).map(item => row(item, `<button class="notify-person" data-notify="chat" type="button">${face(item)}${nameHtml(item, "رسالة جديدة")}</button>`)).join("")
    + (rest > 0 ? `<li><button class="notify-more" data-tab="رسائل" data-notify="inbox" type="button">${othersText(rest, "محادثة أخرى فيها جديد", "محادثتان أخريان فيهما جديد", "محادثات أخرى فيها جديد")}</button></li>` : "")
    + (unread ? `<li><button class="notify-more" data-tab="رسائل" data-notify="inbox" type="button">محادثات فيها جديد: ${unread}</button></li>` : "");
  const asks = requests.map(item => row(item, `${person(item, "طلب صداقة")}
      <button class="btn sm" data-notify="accept" type="button" aria-label="قبول طلب ${esc(item.name)}">قبول</button>
      <button class="btn sm ghost" data-notify="reject" type="button" aria-label="رفض طلب ${esc(item.name)}">رفض</button>`)).join("");
  const more = accepted.length - SHOWN_ACCEPTED;
  const news = accepted.slice(0, SHOWN_ACCEPTED).map(item => row(item, person(item, "قُبل طلب صداقتك"))).join("")
    + (more > 0 ? `<li><p class="muted">و${othersText(more, "شخص آخر قبل", "شخصان آخران قبلا", "آخرون قبلوا")} طلب صداقتك</p></li>` : "");
  return chats + asks + news ? `<ul>${chats}${asks}${news}</ul>` : '<p class="muted">لا إشعارات جديدة.</p>';
}

/** onChange(): تغيّرت صداقة. onOpenChat({ start }): يفتح محادثة في صندوق الرسائل. */
export function createNotifications({ toast, onChange, onOpenChat }) {
  const $ = (id) => document.getElementById(id);
  const [button, badge, panel, body, reload, status, inboxList] =
    ["notifyBtn", "notifyBadge", "notifyPanel", "notifyBody", "notifyReload", "notifyStatus", "inboxChats"].map($);
  /** { userId, client, graph } للمسجّل، أو null. */
  let account = null;
  let seen = null;
  /** true: my_notifications موجودة. null: لم يُعرف بعد. */
  let live = null;
  let events = [];
  /** قبل 20270118: علامات "جديد" في صندوق الرسائل. */
  let unread = 0;
  /** قبول رآه المستخدم في هذه الفتحة: يبقى ظاهراً حتى تُغلق اللوحة. */
  let pinned = [];
  // رد بدأ قبل قبول أو رفض أو تبديل حساب يُهمل
  let version = 0;
  let shownCount = 0;

  const acceptedKey = () => `virmix_notify_accepted_v1:${account.userId}`;
  const acceptedSeen = () => { try { return Date.parse(localStorage.getItem(acceptedKey())) || 0; } catch { return 0; } };

  function current() {
    const of = (kind) => events.filter(item => item.kind === kind);
    const seenAt = account ? acceptedSeen() : 0;
    return {
      messages: of("message").filter(item => seen.isNew(item.ref, item.at)), requests: of("request"),
      accepted: of("accepted").filter(item => Date.parse(item.at) > seenAt), unread: live ? 0 : unread, linked: Boolean(live)
    };
  }

  function paint({ fresh = false } = {}) {
    const groups = current();
    const count = groups.messages.length + groups.requests.length + groups.accepted.length + groups.unread;
    badge.textContent = badgeText(count);
    badge.hidden = !count;
    button.setAttribute("aria-label", count ? `الإشعارات، ${count} جديدة` : "الإشعارات");
    if (fresh && count > shownCount) {
      // حركة قصيرة واحدة، وإعلان لقارئ الشاشة. لا صوت
      button.classList.remove("ring");
      void button.offsetWidth;
      button.classList.add("ring");
      status.textContent = `وصل إشعار جديد. المجموع ${count}`;
    }
    shownCount = count;
    if (!panel.hidden) paintPanel(groups);
  }

  function paintPanel(groups) {
    const known = new Set(groups.accepted.map(({ ref }) => ref));
    const html = panelHtml({ ...groups, accepted: [...groups.accepted, ...pinned.filter(({ ref }) => !known.has(ref))] });
    // سؤال دوري بلا جديد لا يلمس اللوحة: لا يضيع تركيز ولا ضغطة جارية
    if (body.dataset.html === html) return;
    body.dataset.html = html;
    const held = body.contains(document.activeElement);
    body.innerHTML = html;
    for (const item of [...events, ...pinned]) {
      const avatar = item.avatarUrl && body.querySelector(`[data-item="${CSS.escape(`${item.kind}:${item.ref}`)}"] .mini-ava`);
      if (avatar) paintLoadedAvatar(avatar, item.avatarUrl, [...item.name][0].toUpperCase());
    }
    if (held) (body.querySelector("button,a") ?? panel).focus({ preventScroll: true });
  }

  async function read() {
    if (!account) return;
    const from = account;
    const started = version;
    let next = live === false ? null : await liveEvents(from.client);
    // تغيّر الحساب أو قُبل طلب أثناء السؤال: الرد قديم، فيُقرأ من جديد
    if (version !== started) return read();
    const first = live === null;
    live = Boolean(next);
    if (!next) {
      // قبل الهجرة: لا سؤال دوري
      poller.stop();
      next = await incomingRequests(from.client, from.userId);
      if (version !== started) return read();
    }
    const before = new Map(events.map(item => [`${item.kind}:${item.ref}`, item.at]));
    events = next;
    const arrived = next.filter(item => item.kind === "message" && before.get(`message:${item.ref}`) !== item.at);
    // الصندوق قرأ رسائله عند الدخول، فالقراءة الأولى لا تعيدها
    if (!first && arrived.length) document.dispatchEvent(new CustomEvent("virmix:activity", { detail: { ids: arrived.map(({ ref }) => ref) } }));
    paint({ fresh: !first });
  }
  const poller = createPoller({ run: read });

  function close({ focus = false } = {}) {
    if (panel.hidden) return;
    panel.hidden = true;
    pinned = [];
    delete body.dataset.html;
    button.setAttribute("aria-expanded", "false");
    if (focus) button.focus();
  }

  new MutationObserver(() => {
    if (!account || live) return;
    unread = inboxList.querySelectorAll(".inbox-chat.unread").length;
    paint();
  }).observe(inboxList, { childList: true });

  button.addEventListener("click", () => {
    if (!panel.hidden) return close();
    panel.hidden = false;
    button.setAttribute("aria-expanded", "true");
    button.classList.remove("ring");
    panel.style.top = `${document.querySelector(".topbar").getBoundingClientRect().bottom + 6}px`;
    panel.style.left = `${Math.max(8, Math.min(button.getBoundingClientRect().left, document.documentElement.clientWidth - panel.offsetWidth - 8))}px`;
    pinned = current().accepted;
    if (pinned.length) {
      const last = pinned.reduce((latest, { at }) => (Date.parse(at) > Date.parse(latest) ? at : latest), pinned[0].at);
      try { localStorage.setItem(acceptedKey(), last); } catch { /* يظهر من جديد */ }
    }
    paint();
    panel.focus({ preventScroll: true });
    poller.now();
  });

  reload.addEventListener("click", async () => {
    if (reload.getAttribute("aria-busy") === "true") return;
    reload.setAttribute("aria-busy", "true");
    const done = await poller.now();
    reload.removeAttribute("aria-busy");
    if (!done) toast("تعذّر التحديث. تحقق من الاتصال");
  });

  panel.addEventListener("click", async ({ target }) => {
    // الانتقال إلى الملف أو التبويب ينفّذه معالجه في app.js
    if (target.closest("[data-profile-key], [data-notify='inbox']")) return close();
    const act = target.closest("[data-notify]")?.dataset.notify;
    const row = target.closest("[data-item]");
    if (!act || !row || row.getAttribute("aria-busy") === "true") return;
    const ref = row.dataset.item.slice(row.dataset.item.indexOf(":") + 1);
    if (act === "chat") {
      close();
      return onOpenChat({ start: async () => ref });
    }
    row.setAttribute("aria-busy", "true");
    const from = account;
    const graph = live ? createProfileApi(from.client).graph : from.graph;
    try {
      await (act === "accept" ? graph.acceptFriendRequest(ref) : graph.cancelOrRemoveFriend(ref));
      if (account !== from) return;
      version++;
      events = events.filter(item => item.kind !== "request" || item.ref !== ref);
      toast(act === "accept" ? "أصبحتما صديقين" : "رُفض الطلب");
      paint();
      onChange();
    } catch (error) {
      row.removeAttribute("aria-busy");
      const gone = ["request_gone", "profile_not_found"].includes(error.code);
      toast(gone ? "لم يعد الطلب موجوداً" : "تعذّر الاتصال، ولم يتغير شيء");
      if (gone) poller.now();
    }
  });
  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || panel.hidden) return;
    event.preventDefault();
    close({ focus: true });
  });
  document.addEventListener("pointerdown", ({ target }) => { if (!panel.contains(target) && !button.contains(target)) close(); }, true);
  document.addEventListener("focusin", ({ target }) => { if (!panel.contains(target) && !button.contains(target)) close(); });
  addEventListener("resize", () => close());
  // فُتحت محادثة: العلامة تختفي دون طلب
  document.addEventListener("virmix:seen", () => { if (account) paint(); });
  document.addEventListener("virmix:blocked", () => { if (account) poller.now(); });

  return {
    /** null: زائر، فلا جرس ولا سؤال ولا أثر لحساب سابق. */
    setAccount(next) {
      version++;
      poller.stop();
      account = next;
      seen = next && createSeenChats(localStorage, next.userId);
      live = null;
      events = [];
      unread = shownCount = 0;
      status.textContent = "";
      close();
      button.hidden = !next;
      paint();
      return next ? poller.start() : undefined;
    }
  };
}
