// جرس الهيدر. من بيانات موجودة وحدها: محادثات عليها علامة "جديد" في صندوق الرسائل، وطلبات صداقة واردة. لا رقم ثابت ولا Realtime.
import { safeAvatarUrl } from "./lib/avatar.js";
import { esc } from "./lib/text.js";
import { paintLoadedAvatar } from "./onboarding.js";

const TIMEOUT_MS = 8000;
const MAX_REQUESTS = 20;
/** العودة إلى الصفحة لا تعيد السؤال قبل هذه المدة. */
const REFRESH_MS = 60000;
const NO_NAME = "مستخدم";

/** طلبات الصداقة المعلّقة إليّ، الأحدث أولاً: [{ id, name, avatarUrl }]. */
export async function incomingRequests(client, userId) {
  const { data, error } = await client.from("friendships").select("requester_id").eq("addressee_id", userId).eq("status", "pending")
    .order("created_at", { ascending: false }).limit(MAX_REQUESTS).abortSignal(AbortSignal.timeout(TIMEOUT_MS));
  if (error) throw new Error(error.message);
  const ids = data.map(row => row.requester_id);
  if (!ids.length) return [];
  // تعذّر الأسماء لا يخفي الطلب
  const profiles = await client.rpc("public_profiles", { p_ids: ids }).abortSignal(AbortSignal.timeout(TIMEOUT_MS)).then(reply => reply.data ?? [], () => []);
  const byId = new Map(profiles.map(profile => [profile.id, profile]));
  return ids.map(id => ({ id, name: byId.get(id)?.display_name?.trim() || NO_NAME, avatarUrl: safeAvatarUrl(byId.get(id)?.avatar_url) }));
}

/** نص الشارة. صفر: فارغ، فتختفي. */
export const badgeText = (count) => (count > 9 ? "9+" : count > 0 ? String(count) : "");

export function panelHtml({ chats, requests }) {
  const messages = chats ? `<button class="post-menu-item" data-tab="رسائل" data-notify="messages" type="button"><span>محادثات فيها جديد</span><strong class="num">${chats}</strong></button>` : "";
  const list = requests.map(({ id, name }) => `
    <li data-request="${esc(id)}"><span class="mini-ava" aria-hidden="true">${esc([...name][0].toUpperCase())}</span>
      <span class="notify-name"><bdi>${esc(name)}</bdi><small>طلب صداقة</small></span>
      <button class="btn sm" data-notify="accept" type="button" aria-label="قبول طلب ${esc(name)}">قبول</button>
      <button class="btn sm ghost" data-notify="reject" type="button" aria-label="رفض طلب ${esc(name)}">رفض</button></li>`).join("");
  return messages + (list && `<ul>${list}</ul>`) || '<p class="muted">لا إشعارات جديدة.</p>';
}

/** onChange(): تغيّرت صداقة، فتُحدَّث أعداد الصفحة الشخصية. */
export function createNotifications({ toast, onChange }) {
  const button = document.getElementById("notifyBtn");
  const badge = document.getElementById("notifyBadge");
  const panel = document.getElementById("notifyPanel");
  const inboxList = document.getElementById("inboxChats");
  /** { userId, client, graph } للمسجّل، أو null. */
  let account = null;
  let requests = [];
  let chats = 0;
  let readAt = 0;

  function paint() {
    const count = chats + requests.length;
    badge.textContent = badgeText(count);
    badge.hidden = !count;
    button.setAttribute("aria-label", count ? `الإشعارات، ${count} جديدة` : "الإشعارات");
    if (panel.hidden) return;
    const focused = panel.contains(document.activeElement);
    panel.innerHTML = panelHtml({ chats, requests });
    for (const { id, name, avatarUrl } of requests) {
      if (avatarUrl) paintLoadedAvatar(panel.querySelector(`[data-request="${CSS.escape(id)}"] .mini-ava`), avatarUrl, [...name][0].toUpperCase());
    }
    if (focused) (panel.querySelector("button") ?? panel).focus({ preventScroll: true });
  }

  async function refresh() {
    if (!account) return;
    const current = account;
    readAt = Date.now();
    // الفشل يُبقي ما عُرف
    const found = await incomingRequests(current.client, current.userId).catch(() => null);
    if (account !== current || !found) return;
    requests = found;
    paint();
  }

  function close({ focus = false } = {}) {
    if (panel.hidden) return;
    panel.hidden = true;
    button.setAttribute("aria-expanded", "false");
    if (focus) button.focus();
  }

  // صندوق الرسائل يضع العلامة ويزيلها، وهنا تُعدّ فقط
  new MutationObserver(() => {
    chats = account ? inboxList.querySelectorAll(".inbox-chat.unread").length : 0;
    paint();
  }).observe(inboxList, { childList: true });

  button.addEventListener("click", () => {
    if (!panel.hidden) return close();
    panel.hidden = false;
    button.setAttribute("aria-expanded", "true");
    panel.style.top = `${document.querySelector(".topbar").getBoundingClientRect().bottom + 6}px`;
    panel.style.left = `${Math.max(8, Math.min(button.getBoundingClientRect().left, document.documentElement.clientWidth - panel.offsetWidth - 8))}px`;
    paint();
    panel.focus({ preventScroll: true });
    refresh();
  });

  panel.addEventListener("click", async ({ target }) => {
    const act = target.closest("[data-notify]")?.dataset.notify;
    // الانتقال نفسه ينفّذه معالج [data-tab] في app.js
    if (act === "messages") return close();
    const row = target.closest("[data-request]");
    if (!act || !row || row.getAttribute("aria-busy") === "true") return;
    row.setAttribute("aria-busy", "true");
    const { request: id } = row.dataset;
    const { graph } = account;
    try {
      await (act === "accept" ? graph.acceptFriendRequest(id) : graph.cancelOrRemoveFriend(id));
      requests = requests.filter(each => each.id !== id);
      toast(act === "accept" ? "أصبحتما صديقين" : "رُفض الطلب");
      paint();
      onChange();
    } catch (error) {
      row.removeAttribute("aria-busy");
      toast(error.code === "request_gone" ? "لم يعد الطلب موجوداً" : "تعذّر الاتصال، ولم يتغير شيء");
      if (error.code === "request_gone") refresh();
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
  document.addEventListener("visibilitychange", () => { if (!document.hidden && Date.now() - readAt > REFRESH_MS) refresh(); });
  document.addEventListener("virmix:blocked", refresh);

  return {
    /** null: زائر، فلا جرس ولا أثر لحساب سابق. */
    setAccount(next) {
      account = next;
      requests = [];
      chats = 0;
      close();
      button.hidden = !next;
      paint();
      return refresh();
    }
  };
}
