import { initAuth } from "./auth.js";
import { cleanArabicText } from "./generated/InboxRepository.js";
import { readConfig } from "./lib/config.js";
import { createLocalInbox, MAX_MESSAGE } from "./lib/localInbox.js";
import { createRemoteInbox } from "./lib/remoteInbox.js";
import { esc } from "./lib/text.js";

const ERRORS = {
  empty_message: "اكتب رسالة أولاً",
  message_too_long: `الرسالة أطول من ${MAX_MESSAGE} حرف`,
  not_saved: "تعذّر حفظ الرسالة، قد تكون مساحة التخزين ممتلئة"
};

const formatTime = (iso) => new Date(iso).toLocaleString("ar", { dateStyle: "short", timeStyle: "short" });

const NOTES = {
  local: "رسائل نصية تجريبية، محفوظة على هذا الجهاز فقط ولا تصل إلى أحد.",
  remote: "رسائل نصية خاصة بينك وبين المشاركين في المحادثة.",
  signedOut: "سجّل الدخول أو أنشئ حساباً لعرض رسائلك."
};

const STATUS = { pending: " • بانتظار الإرسال", failed: " • لم تُرسل" };

export function initInbox({ toast, onSession }) {
  const $ = (id) => document.getElementById(id);
  let inbox = null;
  let mode = null;
  const text = $("inboxText");
  let openId = null;
  let nextCursor = null;
  // مفتاح المسودة ثابت حتى تُرسل أو يتغير نصها، فالضغط المكرر لا يكرر الرسالة
  let draftKey = null;

  const messageHtml = (m) => `
    <div class="inbox-msg ${m.mine ? "mine" : ""}">
      <div class="inbox-body" dir="auto">${esc(m.body)}</div>
      <div class="muted">${esc(formatTime(m.createdAt))}${mode === "local" ? (m.mine ? " • محفوظة محلياً" : "") : STATUS[m.status] ?? ""}</div>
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
    if (!chats.length) {
      $("inboxChats").innerHTML = `<p class="muted">لا توجد محادثات بعد.</p>`;
      return;
    }
    $("inboxChats").innerHTML = chats.map(c => `
      <button class="inbox-chat" data-chat="${esc(c.id)}" data-name="${esc(c.name)}" type="button">
        <strong>${esc(c.name)}</strong>
        <span class="muted" dir="auto">${esc(c.last?.body ?? "لا رسائل بعد")}</span>
      </button>`).join("");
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

  function showThread(id, name = "") {
    openId = id;
    $("inboxList").hidden = id !== null;
    $("inboxThread").hidden = id === null;
    $("inboxTitle").textContent = name;
    text.value = "";
    updateDraft();
  }

  const guard = (run) => run().catch((error) => toast(ERRORS[error.code] ?? "حدث خطأ في الرسائل"));

  $("inboxChats").addEventListener("click", (e) => {
    if (e.target.closest("[data-retry]")) return void guard(renderList);
    const chat = e.target.closest("[data-chat]");
    if (!chat) return;
    showThread(chat.dataset.chat, chat.dataset.name);
    guard(() => renderPage());
  });

  $("inboxBack").addEventListener("click", () => {
    showThread(null);
    guard(renderList);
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
  const screens = initAuth({ auth: client.auth, toast, getInbox: () => inbox });
  client.auth.onAuthStateChange((_event, session) => {
    const nextId = session?.user.id ?? null;
    if (nextId === userId) return;
    const initial = userId === undefined;
    userId = nextId;
    inbox = nextId && createRemoteInbox({ client, userId: nextId, storage: localStorage });
    // للتشغيل اليدوي فقط: لا شيء في التطبيق يستدعي flushPending
    window.virmixInbox = inbox ? { listPending: inbox.listPending, flushPending: inbox.flushPending } : undefined;
    // خارج رد النداء، لأن supabase-js يقفل الجلسة أثناءه
    const next = inbox;
    setTimeout(() => {
      if (next) screens.showSignedIn();
      else screens.showSignedOut();
      use(next ? "remote" : "signedOut", next);
      onSession({ signedIn: Boolean(next), initial });
    });
  });
}

/** randomUUID غير متاحة عند فتح الموقع عبر http من جهاز آخر على الشبكة المحلية. */
function newKey() {
  if (crypto.randomUUID) return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  return [...b].map(x => x.toString(16).padStart(2, "0")).join("").replace(/^(.{8})(.{4})(.{4})(.{4})/, "$1-$2-$3-$4-");
}
