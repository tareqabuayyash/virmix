import { initAuth } from "./auth.js";
import { prepareMessageImage, removeAvatar, removeCover } from "./lib/avatar.js";
import { removeCommentImages } from "./lib/clipComments.js";
import { removeMessageImages } from "./lib/messageImages.js";
import { removePostImages } from "./lib/remotePosts.js";
import { hasPassword } from "./lib/emailAuth.js";
import { cleanArabicText } from "./generated/InboxRepository.js";
import { readConfig } from "./lib/config.js";
import { createLocalInbox, MAX_MESSAGE } from "./lib/localInbox.js";
import { createRemoteInbox } from "./lib/remoteInbox.js";
import { esc } from "./lib/text.js";
import { paintLoadedAvatar } from "./onboarding.js";
import { badges } from "./lib/badges.js";
import { renderProfileCard } from "./profileCard.js";

const ERRORS = {
  empty_message: "اكتب رسالة أولاً",
  not_allowed: "لا يمكن الإرسال في هذه المحادثة",
  not_a_member: "لا يمكن الإرسال في هذه المحادثة",
  daily_limit: "وصلت إلى حد 500 رسالة في اليوم. حاول غداً",
  image_limit: "وصلت إلى حد 20 صورة في اليوم. يمكنك إرسال النص، أو الصورة غداً",
  too_fast: "رسائل كثيرة بسرعة. انتظر دقيقة ثم أعد المحاولة",
  image_unavailable: "إرسال الصور غير متاح بعد. يمكنك إرسال النص",
  image_upload: "تعذّر رفع الصورة. تحقق من الاتصال وأعد الإرسال",
  image_missing: "لم تكتمل الصورة. أعد الإرسال",
  image_open: "تعذّر فتح الصورة. أعد المحاولة",
  offline: "تعذّر الاتصال. لم تُرسل الرسالة، أعد المحاولة",
  avatar_type: "اختر صورة JPEG أو PNG أو WebP",
  avatar_size: "الصورة كبيرة جداً. اختر صورة أصغر",
  avatar_unreadable: "تعذّرت قراءة الصورة. اختر صورة أخرى",
  profile_not_found: "هذا الحساب لم يعد متاحاً",
  rate_limited: "وصلت إلى الحد اليومي. حاول لاحقاً",
  message_too_long: `الرسالة أطول من ${MAX_MESSAGE} حرف`,
  not_saved: "تعذّر حفظ الرسالة، قد تكون مساحة التخزين ممتلئة"
};

const REPORT_NOTES = {
  local: "تجربة على هذا الجهاز فقط: تختفي الرسالة ولا يصل البلاغ إلى أحد.",
  remote: "يصل البلاغ مع نص الرسالة وصورتها إلى فريق VirMix للمراجعة، وتختفي الرسالة عندك. لا نُعلم الطرف الآخر."
};

const ACCOUNT_REPORT_NOTES = {
  local: "تجربة على هذا الجهاز فقط: لا يصل البلاغ إلى أحد.",
  remote: "بلاغات الحسابات لا تصل إلى فريق VirMix بعد، وتُحفظ على هذا الجهاز فقط. ليصل بلاغك الآن، أبلغ عن رسالة محددة من المحادثة."
};

const formatTime = (iso) => new Date(iso).toLocaleString("ar", { dateStyle: "short", timeStyle: "short" });

const NOTES = {
  local: "رسائل نصية تجريبية، محفوظة على هذا الجهاز فقط ولا تصل إلى أحد.",
  remote: "نصوص وصور خاصة بينك وبين الطرف الآخر. اضغط تحديث لرؤية الجديد.",
  signedOut: "سجّل الدخول أو أنشئ حساباً لعرض رسائلك."
};

const STATUS = { pending: " • لم تُرسل بعد", failed: " • لم تُرسل" };
/** وقت رسائل اليوم، وتاريخ ما قبله. */
const shortTime = (iso) => {
  const at = new Date(iso);
  return at.toDateString() === new Date().toDateString() ? at.toLocaleTimeString("ar", { timeStyle: "short" }) : at.toLocaleDateString("ar", { dateStyle: "short" });
};
const letterOf = (name) => ([...name.trim()][0] ?? "م").toUpperCase();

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

  /** مرفق لم يُرسل: { blob, url }. */
  let attachment = null;
  let sending = false;
  /** صور فُتحت في هذه المحادثة: معرّف الرسالة ← رابط مؤقت في الذاكرة. */
  const opened = new Map();
  /** رسائل الصفحات الظاهرة، لفتح صورة أو الإبلاغ عنها. */
  let shownMessages = [];

  // الصورة بضغطة: لا تحميل تلقائي من شخص قد لا تعرفه، ولا استهلاك بلا طلب
  const imageHtml = (m) => (!m.image ? "" : `<div class="inbox-image">${opened.has(m.id)
    ? `<img src="${esc(opened.get(m.id))}" alt="صورة في المحادثة" />`
    : `<button data-open-image="${esc(m.id)}" type="button"><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.9" aria-hidden="true"><path d="M5 4h14a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1M4 16l5-5 5 5 2-2 4 4"/></svg>عرض الصورة</button>`}</div>`);
  const unsent = (m) => mode === "remote" && m.mine && m.status !== "sent";
  const messageHtml = (m) => `
    <div class="inbox-msg ${m.mine ? "mine" : ""}${unsent(m) ? " inbox-unsent" : ""}" data-message="${esc(m.id)}">
      ${imageHtml(m)}<div class="inbox-body" dir="auto">${esc(m.body)}</div>
      <div class="muted">${esc(formatTime(m.createdAt))}${mode === "local" ? (m.mine ? " • محفوظة محلياً" : "") : STATUS[m.status] ?? ""}${m.mine ? "" : ` <button class="link-btn" data-report="${esc(m.id)}" type="button">إبلاغ</button>`}</div>
      ${unsent(m) ? `<div><button class="link-btn" data-resend="${esc(m.idempotencyKey)}" type="button">إعادة الإرسال</button> <button class="link-btn" data-discard="${esc(m.idempotencyKey)}" type="button">حذف</button></div>` : ""}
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
      $("inboxChats").innerHTML = `<p class="muted">لا توجد محادثات بعد. افتح ملف شخص واضغط "رسالة".</p>`;
      return;
    }
    $("inboxChats").innerHTML = chats.map(c => `
      <button class="inbox-chat${c.unread ? " unread" : ""}" data-chat="${esc(c.id)}" type="button">
        <span class="mini-ava" aria-hidden="true">${esc(letterOf(c.name))}</span>
        <span class="inbox-chat-text"><strong><bdi>${esc(c.name)}</bdi>${badges.slot(c.peerId)}</strong><span class="muted inbox-last" dir="auto">${esc(c.last?.body ?? "لا رسائل بعد")}</span></span>
        ${c.unread ? '<span class="inbox-new">جديد</span>' : ""}${c.at ? `<time datetime="${esc(c.at)}">${esc(shortTime(c.at))}</time>` : ""}
      </button>`).join("");
    for (const c of chats) if (c.avatarUrl) paintLoadedAvatar($("inboxChats").querySelector(`[data-chat="${CSS.escape(c.id)}"] .mini-ava`), c.avatarUrl, letterOf(c.name));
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
    shownMessages = cursor ? [...shownMessages, ...page.items] : page.items;
    $("inboxReportChat").hidden = !shownMessages.some(m => !m.mine);
    const html = page.items.map(messageHtml).reverse().join("");
    const log = $("inboxLog");
    const fromBottom = log.scrollHeight - log.scrollTop;
    if (cursor) $("inboxMessages").insertAdjacentHTML("afterbegin", html);
    else $("inboxMessages").innerHTML = html;
    nextCursor = page.nextCursor;
    $("inboxOlder").hidden = !nextCursor;
    log.scrollTop = cursor ? log.scrollHeight - fromBottom : log.scrollHeight;
    // ارتفاع الصورة يُعرف بعد رسمها، فيُعاد النزول إلى آخر رسالة
    if (!cursor) for (const img of log.querySelectorAll(".inbox-image img")) img.addEventListener("load", () => { log.scrollTop = log.scrollHeight; }, { once: true });
  }

  function setBusy(busy) {
    sending = busy;
    $("inboxSend").setAttribute("aria-busy", String(busy));
    $("inboxSend").textContent = busy ? "جارٍ الإرسال…" : "إرسال";
    $("inboxFile").disabled = $("inboxDetach").disabled = text.readOnly = busy;
  }

  function dropAttachment() {
    if (attachment) URL.revokeObjectURL(attachment.url);
    attachment = null;
    $("inboxFile").value = "";
    $("inboxPreview").removeAttribute("src");
    $("inboxAttachmentNote").textContent = "";
    $("inboxAttachment").hidden = true;
  }

  function forgetImages() {
    for (const url of opened.values()) URL.revokeObjectURL(url);
    opened.clear();
  }

  function updateDraft() {
    draftKey = null;
    text.dir = text.value ? "auto" : "rtl"; // الحقل الفارغ مع auto يعرض التلميح من اليسار
    const length = [...cleanArabicText(text.value)].length;
    setBusy(sending);
    $("inboxCount").textContent = `${length} / ${MAX_MESSAGE}`;
    $("inboxCount").classList.toggle("over", length > MAX_MESSAGE);
    $("inboxSend").disabled = sending || (length === 0 && !attachment) || length > MAX_MESSAGE;
  }

  function showThread(id) {
    const chat = chatsById.get(id);
    openId = id;
    $("inboxList").hidden = id !== null;
    $("inboxThread").hidden = id === null;
    $("inboxTitle").textContent = chat?.name ?? "";
    badges.mark($("inboxBadge"), chat?.peerId);
    paintLoadedAvatar($("inboxAvatar"), chat?.avatarUrl, letterOf(chat?.name ?? ""));
    $("inboxAttach").hidden = !inbox?.sendImage;
    $("inboxReportChat").hidden = true;
    shownMessages = [];
    forgetImages();
    dropAttachment();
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
      person: { id: chat.peerId, name: chat.name, bio: chat.bio, avatarUrl: chat.avatarUrl, accountType: chat.accountType },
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

  /** لا Realtime: الجديد يصل عند فتح التبويب أو المحادثة، أو بهذا الزر. */
  async function refresh(button) {
    if (!inbox || button?.getAttribute("aria-busy") === "true") return;
    button?.setAttribute("aria-busy", "true");
    try { await (openId === null ? renderList() : renderPage()); } finally { button?.removeAttribute("aria-busy"); }
  }
  // وصل جديد والصندوق ظاهر: القائمة تتحدث، والمحادثة المفتوحة إن كان القارئ عند آخرها. لا تُسحب من مكانه وهو يقرأ الأقدم
  document.addEventListener("virmix:activity", ({ detail: { ids } }) => {
    if (!inbox || sending || $("inboxView").hidden) return;
    const log = $("inboxLog");
    if (openId === null) renderList();
    else if (ids.includes(openId) && log.scrollHeight - log.scrollTop - log.clientHeight < 80) guard(() => renderPage());
  });
  for (const id of ["inboxRefresh", "inboxReload"]) $(id).addEventListener("click", () => guard(() => refresh($(id))));
  document.addEventListener("click", ({ target }) => { if (target.closest('[data-tab="رسائل"]')) guard(() => refresh()); });

  $("inboxFile").addEventListener("change", async () => {
    const [file] = $("inboxFile").files;
    if (!file) return;
    const id = openId;
    dropAttachment();
    $("inboxAttachment").hidden = false;
    $("inboxAttachmentNote").textContent = "جارٍ تجهيز الصورة…";
    try {
      const blob = await prepareMessageImage(file);
      if (id !== openId) return;
      attachment = { blob, url: URL.createObjectURL(blob) };
      $("inboxPreview").src = attachment.url;
      $("inboxAttachmentNote").textContent = `جاهزة للإرسال (${Math.max(1, Math.round(blob.size / 1024))} كيلوبايت)`;
    } catch (error) {
      dropAttachment();
      toast(ERRORS[error.code] ?? ERRORS.avatar_unreadable);
    }
    updateDraft();
  });
  $("inboxDetach").addEventListener("click", () => {
    // قد يكون رُفع في محاولة فشل إرسالها
    if (draftKey && openId) inbox?.cancelImage?.(openId, draftKey);
    dropAttachment();
    updateDraft();
    text.focus();
  });

  $("inboxBlockedList").addEventListener("click", (e) => {
    const button = e.target.closest("[data-unblock-peer]");
    if (button) guard(async () => {
      await inbox.unblock(button.dataset.unblockPeer);
      await renderList();
    });
  });

  function reportMessage(message, title, note) {
    const chat = chatsById.get(openId);
    if (!message || !chat) return;
    openReport({
      title,
      note,
      name: chat.name,
      canBlock: Boolean(chat.peerId),
      onSend: ({ reason, block: alsoBlock }) => guard(async () => {
        await inbox.report(message.id, reason, { image: message.image });
        if (alsoBlock) return block(chat);
        await renderPage();
        toast("أُخفيت الرسالة وسُجّل البلاغ");
      })
    });
  }
  const byId = (id) => shownMessages.find(m => m.id === id);

  // بلاغ المحادثة يحمل آخر ما وصلك منها، فالمراجعة تحتاج محتوى محدداً
  $("inboxReportChat").addEventListener("click", () =>
    reportMessage(shownMessages.find(m => !m.mine), "الإبلاغ عن المحادثة", `يشمل آخر رسالة وصلتك من هذا الشخص. للإبلاغ عن رسالة أخرى اضغط "إبلاغ" تحتها. ${REPORT_NOTES[mode]}`));

  $("inboxMessages").addEventListener("click", (e) => {
    const button = e.target.closest("button");
    if (!button) return;
    const { report, openImage, resend, discard } = button.dataset;
    if (report) reportMessage(byId(report), "الإبلاغ عن رسالة", REPORT_NOTES[mode]);
    else if (openImage) guard(async () => {
      if (button.disabled) return;
      button.disabled = true;
      const id = openId;
      try {
        const blob = await inbox.openImage(byId(openImage));
        if (id !== openId) return;
        opened.set(openImage, URL.createObjectURL(blob));
        button.parentElement.outerHTML = imageHtml(byId(openImage));
      } finally { button.disabled = false; }
    });
    else if (resend) guard(async () => {
      if (button.disabled) return;
      button.disabled = true;
      const message = shownMessages.find(m => m.idempotencyKey === resend);
      try {
        const sent = await inbox.send(message.conversationId, message.body, resend);
        if (sent.status === "pending") toast(ERRORS.offline);
      } finally {
        button.disabled = false;
        if (message.conversationId === openId) await renderPage();
      }
    });
    else if (discard) {
      inbox.discard(discard);
      guard(() => renderPage());
    }
  });

  $("inboxOlder").addEventListener("click", () => {
    const cursor = nextCursor;
    nextCursor = null;
    if (cursor) guard(() => renderPage(cursor));
  });

  text.addEventListener("input", updateDraft);

  $("inboxForm").addEventListener("submit", (e) => {
    e.preventDefault();
    // ضغطة ثانية أو Enter أثناء الإرسال
    if (openId === null || !inbox || sending || $("inboxSend").disabled) return;
    const id = openId;
    const current = inbox;
    const body = text.value;
    const image = attachment;
    // المفتاح يبقى حتى ينجح الإرسال أو يتغير المحتوى، فإعادة المحاولة لا تكرر الرسالة
    draftKey ??= newKey();
    const key = draftKey;
    guard(async () => {
      setBusy(true);
      $("inboxSend").disabled = true;
      let sent = false;
      let refused = false;
      try {
        if (image) {
          const messageId = await current.sendImage(id, body, image.blob, key);
          // تظهر فوراً من النسخة المحلية، دون تنزيلها
          if (id === openId) opened.set(messageId, URL.createObjectURL(image.blob));
        } else if ((await current.send(id, body, key)).status === "pending") toast(ERRORS.offline);
        sent = true;
      } catch (error) {
        // لم تُحفظ على الجهاز: يبقى النص في الحقل
        refused = !image && !["not_saved", "message_too_long", "empty_message"].includes(error.code);
        throw error;
      } finally {
        setBusy(false);
        if (id === openId && current === inbox) {
          if (sent) {
            text.value = "";
            dropAttachment();
            updateDraft();
          } else if (!refused) $("inboxSend").disabled = false;
          else {
            // الخادم رفضها: تظهر في المحادثة مع "إعادة الإرسال" و"حذف"
            text.value = "";
            updateDraft();
            await renderPage();
          }
        }
      }
      if (id === openId) await renderPage();
    });
  });

  function use(nextMode, nextInbox) {
    mode = nextMode;
    inbox = nextInbox;
    $("inboxNote").textContent = NOTES[mode];
    $("inboxChats").innerHTML = "";
    $("inboxRefresh").hidden = mode !== "remote";
    $("inboxReload").hidden = mode !== "remote";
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
      try { await Promise.all([removePostImages(client, userId), removeMessageImages(client, userId), removeCommentImages(client, userId)]); } catch (error) { return { error }; }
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
