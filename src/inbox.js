import { initAuth } from "./auth.js";
import { removeAvatar, removeCover } from "./lib/avatar.js";
import { removePostImages } from "./lib/remotePosts.js";
import { hasPassword } from "./lib/emailAuth.js";
import { cleanArabicText } from "./generated/InboxRepository.js";
import { readConfig } from "./lib/config.js";
import { createLocalInbox, MAX_MESSAGE } from "./lib/localInbox.js";
import { createRemoteInbox } from "./lib/remoteInbox.js";
import { esc } from "./lib/text.js";
import { renderProfileCard } from "./profileCard.js";

const ERRORS = {
  empty_message: "اكتب رسالة أولاً",
  not_allowed: "لا يمكن الإرسال في هذه المحادثة",
  profile_not_found: "هذا الحساب لم يعد متاحاً",
  rate_limited: "وصلت إلى الحد اليومي. حاول لاحقاً",
  message_too_long: `الرسالة أطول من ${MAX_MESSAGE} حرف`,
  not_saved: "تعذّر حفظ الرسالة، قد تكون مساحة التخزين ممتلئة"
};

const REPORT_NOTES = {
  local: "تجربة على هذا الجهاز فقط: تختفي الرسالة ولا يصل البلاغ إلى أحد.",
  remote: "يصل البلاغ مع نص الرسالة إلى فريق VirMix للمراجعة، وتختفي الرسالة عندك. لا نُعلم الطرف الآخر."
};

const ACCOUNT_REPORT_NOTES = {
  local: "تجربة على هذا الجهاز فقط: لا يصل البلاغ إلى أحد.",
  remote: "بلاغات الحسابات لا تصل إلى فريق VirMix بعد، وتُحفظ على هذا الجهاز فقط. ليصل بلاغك الآن، أبلغ عن رسالة محددة من المحادثة."
};

const formatTime = (iso) => new Date(iso).toLocaleString("ar", { dateStyle: "short", timeStyle: "short" });

const NOTES = {
  local: "رسائل نصية تجريبية، محفوظة على هذا الجهاز فقط ولا تصل إلى أحد.",
  remote: "رسائل نصية خاصة بينك وبين المشاركين في المحادثة.",
  signedOut: "سجّل الدخول أو أنشئ حساباً لعرض رسائلك."
};

const STATUS = { pending: " • بانتظار الإرسال", failed: " • لم تُرسل" };

export function initInbox({ toast, onSession, openReport, reportAccount }) {
  const $ = (id) => document.getElementById(id);
  let inbox = null;
  let mode = null;
  const text = $("inboxText");
  let openId = null;
  let nextCursor = null;
  /** @type {Map<string, { id: string, name: string, peerId: string | null }>} */
  let chatsById = new Map();
  // مفتاح المسودة ثابت حتى تُرسل أو يتغير نصها، فالضغط المكرر لا يكرر الرسالة
  let draftKey = null;

  const messageHtml = (m) => `
    <div class="inbox-msg ${m.mine ? "mine" : ""}">
      <div class="inbox-body" dir="auto">${esc(m.body)}</div>
      <div class="muted">${esc(formatTime(m.createdAt))}${mode === "local" ? (m.mine ? " • محفوظة محلياً" : "") : STATUS[m.status] ?? ""}${m.mine ? "" : ` <button class="link-btn" data-report="${esc(m.id)}" type="button">إبلاغ</button>`}</div>
    </div>`;

  async function renderList() {
    if (!inbox) return;
    const current = inbox;
    let chats;
    try {
      chats = await current.conversations();
    } catch {
      if (current === inbox) {
        $("inboxChats").innerHTML = `<p class="muted">تعذّر تحميل المحادثات.</p>
          <button class="btn sm ghost" data-retry type="button">إعادة المحاولة</button>`;
      }
      return;
    }
    if (current !== inbox) return;
    chatsById = new Map(chats.map(c => [c.id, c]));
    renderBlocked(current);
    if (!chats.length) {
      $("inboxChats").innerHTML = `<p class="muted">لا توجد محادثات بعد.</p>`;
      return;
    }
    $("inboxChats").innerHTML = chats.map(c => `
      <button class="inbox-chat" data-chat="${esc(c.id)}" type="button">
        <strong>${esc(c.name)}</strong>
        <span class="muted" dir="auto">${esc(c.last?.body ?? "لا رسائل بعد")}</span>
      </button>`).join("");
  }

  async function renderBlocked(current) {
    const list = await current.blocked().catch(() => []);
    if (current !== inbox) return;
    $("inboxBlocked").hidden = !list.length;
    $("inboxBlockedCount").textContent = list.length;
    $("inboxBlockedList").innerHTML = list.map(({ id, name }) =>
      `<li><bdi>${esc(name)}</bdi> <button class="btn sm ghost" data-unblock-peer="${esc(id)}" type="button">إلغاء الحظر</button></li>`
    ).join("");
  }

  async function block({ name, peerId }) {
    await inbox.block(peerId);
    showThread(null);
    await renderList();
    toast(`حُظر ${name} واختفت المحادثة`);
  }

  async function renderPage(cursor = null) {
    const id = openId;
    const current = inbox;
    const page = await current.messages(id, { cursor });
    if (id !== openId || current !== inbox) return;
    if (mode === "remote" && page.source === "local") toast("تعذّر الاتصال، تظهر النسخة المحفوظة");
    const html = page.items.map(messageHtml).reverse().join("");
    const log = $("inboxLog");
    const fromBottom = log.scrollHeight - log.scrollTop;
    if (cursor) $("inboxMessages").insertAdjacentHTML("afterbegin", html);
    else $("inboxMessages").innerHTML = html;
    nextCursor = page.nextCursor;
    $("inboxOlder").hidden = !nextCursor;
    log.scrollTop = cursor ? log.scrollHeight - fromBottom : log.scrollHeight;
  }

  function updateDraft() {
    draftKey = null;
    text.dir = text.value ? "auto" : "rtl"; // الحقل الفارغ مع auto يعرض التلميح من اليسار
    const length = [...cleanArabicText(text.value)].length;
    $("inboxCount").textContent = `${length} / ${MAX_MESSAGE}`;
    $("inboxCount").classList.toggle("over", length > MAX_MESSAGE);
    $("inboxSend").disabled = length === 0 || length > MAX_MESSAGE;
  }

  function showThread(id) {
    const chat = chatsById.get(id);
    openId = id;
    $("inboxList").hidden = id !== null;
    $("inboxThread").hidden = id === null;
    $("inboxTitle").textContent = chat?.name ?? "";
    $("inboxPerson").disabled = !chat?.peerId;
    $("inboxBlock").hidden = !chat?.peerId;
    text.value = "";
    updateDraft();
  }

  const guard = (run) => run().catch((error) => toast(ERRORS[error.code] ?? "حدث خطأ في الرسائل"));

  $("inboxChats").addEventListener("click", (e) => {
    if (e.target.closest("[data-retry]")) return void guard(renderList);
    const chat = e.target.closest("[data-chat]");
    if (!chat) return;
    showThread(chat.dataset.chat);
    guard(() => renderPage());
  });

  $("inboxBack").addEventListener("click", () => {
    showThread(null);
    guard(renderList);
  });

  // بطاقة الطرف الآخر
  $("inboxPerson").addEventListener("click", () => {
    const chat = chatsById.get(openId);
    if (!chat?.peerId) return;
    const dialog = $("personDialog");
    renderProfileCard(dialog, {
      person: { id: chat.peerId, name: chat.name, bio: chat.bio, avatarUrl: chat.avatarUrl },
      viewerId: inbox.userId,
      graph: inbox.graph,
      lang: document.documentElement.lang,
      onClose: () => dialog.close(),
      onMessage() {
        dialog.close();
        text.focus();
      },
      onReport: () => openReport({
        title: "الإبلاغ عن حساب",
        note: ACCOUNT_REPORT_NOTES[mode],
        name: chat.name,
        canBlock: true,
        send: "حفظ البلاغ",
        onSend: ({ reason, block: alsoBlock }) => guard(async () => {
          reportAccount(chat.peerId, reason);
          dialog.close();
          if (alsoBlock) return block(chat);
          toast("حُفظ البلاغ على هذا الجهاز");
        })
      })
    });
    dialog.showModal();
  });

  $("inboxBlock").addEventListener("click", () => {
    const chat = chatsById.get(openId);
    if (chat) guard(() => block(chat));
  });

  // حظر من خارج الرسائل: قائمة المحظورين والمحادثات تتحدث دون إعادة فتح الصفحة
  document.addEventListener("virmix:blocked", () => renderList());

  // زر "رسالة" في الملف العام. app.js ينتقل إلى الصفحة، وهنا تُفتح المحادثة
  document.addEventListener("virmix:message", ({ detail }) => guard(async () => {
    const current = inbox;
    if (!current?.start) return;
    showThread(null);
    const id = await (detail.start ? detail.start() : current.start(detail.peerId));
    await renderList();
    if (current !== inbox || !chatsById.has(id)) return;
    showThread(id);
    await renderPage();
    text.focus({ preventScroll: true });
  }));

  $("inboxBlockedList").addEventListener("click", (e) => {
    const button = e.target.closest("[data-unblock-peer]");
    if (button) guard(async () => {
      await inbox.unblock(button.dataset.unblockPeer);
      await renderList();
    });
  });

  $("inboxMessages").addEventListener("click", (e) => {
    const button = e.target.closest("[data-report]");
    const chat = chatsById.get(openId);
    if (!button || !chat) return;
    openReport({
      title: "الإبلاغ عن رسالة",
      note: REPORT_NOTES[mode],
      name: chat.name,
      canBlock: Boolean(chat.peerId),
      onSend: ({ reason, block: alsoBlock }) => guard(async () => {
        await inbox.report(button.dataset.report, reason);
        if (alsoBlock) return block(chat);
        await renderPage();
        toast("أُخفيت الرسالة وسُجّل البلاغ");
      })
    });
  });

  $("inboxOlder").addEventListener("click", () => {
    const cursor = nextCursor;
    nextCursor = null;
    if (cursor) guard(() => renderPage(cursor));
  });

  text.addEventListener("input", updateDraft);

  $("inboxForm").addEventListener("submit", (e) => {
    e.preventDefault();
    if (openId === null || !inbox) return;
    const id = openId;
    const body = text.value;
    draftKey ??= newKey();
    guard(async () => {
      await inbox.send(id, body, draftKey);
      if (id !== openId) return;
      if (text.value === body) {
        text.value = "";
        updateDraft();
      }
      await renderPage();
    });
  });

  function use(nextMode, nextInbox) {
    mode = nextMode;
    inbox = nextInbox;
    $("inboxNote").textContent = NOTES[mode];
    $("inboxChats").innerHTML = "";
    $("inboxBlocked").hidden = true;
    $("personDialog").close();
    showThread(null);
    return guard(renderList);
  }

  // import.meta.env يضيفه Vite عند البناء، ولا وجود له عند فتح الملفات مباشرة
  const config = readConfig(import.meta.env);
  return config ? connect(config, use, toast, onSession) : use("local", createLocalInbox(localStorage));
}

async function connect({ url, key }, use, toast, onSession) {
  const { createClient } = await import("@supabase/supabase-js");
  // دون إعادة محاولة تلقائية: عند الانقطاع تظهر النسخة المحلية فوراً
  const client = createClient(url, key, { db: { retry: false } });
  let userId;
  let inbox = null;
  const screens = initAuth({
    client,
    toast,
    phoneEnabled: () => phoneEnabled(url, key),
    getInbox: () => inbox,
    async deleteAccount() {
      // حذف الحساب لا يحذف ملفات Storage. الفشل هنا لا يمنع المستخدم من حذف حسابه
      await Promise.all([removeAvatar, removeCover].map(remove => remove(client, userId).catch(() => {})));
      // صور المنشورات خاصة، ولا يستطيع أحد حذفها بعد زوال الحساب: إن تعذّر حذفها يعيد المستخدم المحاولة
      try { await removePostImages(client, userId); } catch (error) { return { error }; }
      return client.rpc("delete_my_account").abortSignal(AbortSignal.timeout(15000));
    }
  });
  client.auth.onAuthStateChange((_event, session) => {
    const nextId = session?.user.id ?? null;
    if (nextId === userId) return;
    userId = nextId;
    inbox = nextId && createRemoteInbox({ client, userId: nextId, storage: localStorage });
    // للتشغيل اليدوي فقط: لا شيء في التطبيق يستدعي flushPending
    window.virmixInbox = inbox ? { listPending: inbox.listPending, flushPending: inbox.flushPending } : undefined;
    // خارج رد النداء، لأن supabase-js يقفل الجلسة أثناءه
    const next = inbox;
    setTimeout(() => {
      const signup = next ? screens.showSignedIn(session.user) : screens.showSignedOut();
      // بيانات النموذج أحدث من الجلسة، وuser_metadata لمن أكّد حسابه من رابط البريد
      const profile = signup ?? session?.user.user_metadata;
      use(next ? "remote" : "signedOut", next);
      onSession({
        client,
        account: next && {
          userId: nextId,
          email: session.user.email || session.user.phone,
          hasPassword: Boolean(signup) || hasPassword(session),
          fullName: String(profile?.full_name ?? ""),
          wantedUsername: String(profile?.username ?? ""),
          client,
          followCounts: next.graph.getFollowCounts,
          graph: next.graph
        }
      });
    });
  });
}

/** إعداد عام في Supabase، يُقرأ كي لا يُعرض رقم الهاتف قبل تفعيل مزوّد الرسائل النصية. */
async function phoneEnabled(url, key) {
  const response = await fetch(new URL("/auth/v1/settings", url), {
    headers: { apikey: key }, signal: AbortSignal.timeout(8000)
  });
  return response.ok && (await response.json()).external?.phone === true;
}

/** randomUUID غير متاحة عند فتح الموقع عبر http من جهاز آخر على الشبكة المحلية. */
function newKey() {
  if (crypto.randomUUID) return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  return [...b].map(x => x.toString(16).padStart(2, "0")).join("").replace(/^(.{8})(.{4})(.{4})(.{4})/, "$1-$2-$3-$4-");
}
