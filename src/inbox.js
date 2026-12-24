import { cleanArabicText } from "./generated/InboxRepository.js";
import { createLocalInbox, MAX_MESSAGE } from "./lib/localInbox.js";
import { esc } from "./lib/text.js";

const ERRORS = {
  empty_message: "اكتب رسالة أولاً",
  message_too_long: `الرسالة أطول من ${MAX_MESSAGE} حرف`,
  not_saved: "تعذّر حفظ الرسالة، قد تكون مساحة التخزين ممتلئة"
};

const formatTime = (iso) => new Date(iso).toLocaleString("ar", { dateStyle: "short", timeStyle: "short" });

export function initInbox({ toast }) {
  const $ = (id) => document.getElementById(id);
  const inbox = createLocalInbox(localStorage);
  const text = $("inboxText");
  let openId = null;
  let nextCursor = null;
  // مفتاح المسودة ثابت حتى تُرسل أو يتغير نصها، فالضغط المكرر لا يكرر الرسالة
  let draftKey = null;

  const messageHtml = (m) => `
    <div class="inbox-msg ${m.mine ? "mine" : ""}">
      <div class="inbox-body" dir="auto">${esc(m.body)}</div>
      <div class="muted">${esc(formatTime(m.createdAt))}${m.mine ? " • محفوظة محلياً" : ""}</div>
    </div>`;

  async function renderList() {
    const chats = await inbox.conversations();
    $("inboxChats").innerHTML = chats.map(c => `
      <button class="inbox-chat" data-chat="${esc(c.id)}" data-name="${esc(c.name)}" type="button">
        <strong>${esc(c.name)}</strong>
        <span class="muted" dir="auto">${esc(c.last.body)}</span>
      </button>`).join("");
  }

  async function renderPage(cursor = null) {
    const id = openId;
    const page = await inbox.messages(id, { cursor });
    if (id !== openId) return;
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
    if (openId === null) return;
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

  return guard(renderList);
}

/** randomUUID غير متاحة عند فتح الموقع عبر http من جهاز آخر على الشبكة المحلية. */
function newKey() {
  if (crypto.randomUUID) return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  return [...b].map(x => x.toString(16).padStart(2, "0")).join("").replace(/^(.{8})(.{4})(.{4})(.{4})/, "$1-$2-$3-$4-");
}
