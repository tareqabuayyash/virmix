import { PHOTO_TYPES, preparePostImage } from "./lib/avatar.js";
import { profileMessage } from "./onboarding.js";

const MAX_TEXT = 600;
/** مطابق لحد الوصف في MixCut. */
const MAX_CAPTION = 300;
const VIDEO_TYPES = "video/mp4,video/quicktime,video/webm,.mov";

const isVideo = (file) => file.type.startsWith("video/") || /\.(mp4|mov|webm)$/i.test(file.name);

/**
 * صندوق "إنشاء منشور جديد": نص، أو صورة، أو فيديو، كلها في مكانها.
 * النص والصورة يُحفظان عبر publishPost. الفيديو يُرفع إلى MixCut ويحتاج حساباً، ونصه وصف المقطع.
 */
export function initComposer({ toast, publishPost, videoReady }) {
  const $ = (id) => document.getElementById(id);
  const root = $("composer");
  const text = $("postText");
  const input = $("postFile");
  const type = $("postType");
  const button = $("publishBtn");
  const defaultNote = $("composerNote").textContent;
  /** { kind: "image", media } أو { kind: "video", clip }، ولا يوجد قبل اكتمال الفحص. */
  let attachment = null;
  let kind = null;
  let turn = 0;
  let busy = false;
  let account = null;
  /** وحدات MixCut تُحمَّل عند أول فيديو فقط. */
  let modules = null;
  let publisher = null;
  let typeBefore = null;

  input.accept = videoReady ? `${PHOTO_TYPES},${VIDEO_TYPES}` : PHOTO_TYPES;

  const say = (message, tone = "") => {
    $("composerStatus").textContent = message;
    $("composerStatus").dataset.tone = tone;
  };
  const note = (message, tone = "") => {
    $("attachNote").textContent = message;
    $("attachNote").dataset.tone = tone;
  };

  function refresh() {
    const max = kind === "video" ? MAX_CAPTION : MAX_TEXT;
    $("charCount").textContent = `${text.value.length} / ${max}`;
    $("charCount").classList.toggle("over", text.value.length > max);
    $("composerNote").textContent = kind === "video" ? "يُنشر الفيديو في MixCut ويراه الجميع، والنص وصف له" : defaultNote;
    button.disabled = busy || Boolean(kind && !attachment);
    text.disabled = input.disabled = $("attachRemove").disabled = busy;
    type.disabled = busy || kind === "video";
  }

  function setKind(next) {
    // نوع الفيديو معروف، فيُثبَّت اختيار النوع ثم يعود كما كان
    if (next === "video" && kind !== "video") {
      typeBefore = type.value;
      type.value = "ريلز";
    } else if (next !== "video" && kind === "video") type.value = typeBefore;
    kind = next;
  }

  function resetAttachment() {
    turn++;
    attachment = null;
    setKind(null);
    $("attachment").hidden = $("attachProgress").hidden = true;
    $("attachThumb").style.backgroundImage = "";
    button.textContent = "نشر الآن";
    refresh();
  }

  /** تفريغ الحقل قد يفقد الملف في بعض المتصفحات، فلا يحدث إلا بعد النشر أو الإزالة. */
  function clearAttachment() {
    input.value = "";
    resetAttachment();
  }

  const loadVideoModules = () => modules ??= Promise.all([import("./mixcut/publisher.js"), import("./mixcut/api.js")])
    .then(([publisherModule, { createApi }]) => ({ ...publisherModule, createApi }))
    .catch((error) => {
      modules = null;
      throw error;
    });

  async function attach(file) {
    resetAttachment();
    say("");
    const mine = turn;
    setKind(isVideo(file) ? "video" : "image");
    $("attachName").textContent = file.name;
    $("attachThumb").dataset.kind = kind;
    $("attachment").hidden = false;
    note(kind === "video" ? "جارٍ فحص الفيديو…" : "جارٍ تجهيز الصورة…");
    refresh();
    const size = `${(file.size / 1024 / 1024).toFixed(1)} ميغابايت`;
    try {
      if (kind === "video") {
        if (!videoReady) throw "رفع الفيديو غير مفعّل حالياً";
        const { readClip, messageOf } = await loadVideoModules();
        const clip = await readClip(file).catch((error) => { throw messageOf(error); });
        if (mine !== turn) return;
        attachment = { kind, clip };
        note(account ? size : "سجّل الدخول لنشر الفيديو");
      } else {
        const media = await preparePostImage(file).catch((error) => { throw profileMessage(error); });
        if (mine !== turn) return;
        attachment = { kind, media };
        $("attachThumb").style.backgroundImage = `url("${media}")`;
        note(size);
      }
    } catch (error) {
      if (mine !== turn) return;
      note(typeof error === "string" ? error : "تعذّرت قراءة الملف. حاول مرة أخرى", "error");
    }
    refresh();
  }

  async function publishVideo(caption) {
    if (!account) return say("سجّل الدخول أولاً لنشر الفيديو", "error");
    if (caption.length > MAX_CAPTION) return say(`وصف الفيديو حتى ${MAX_CAPTION} حرف. اختصر النص ثم انشر`, "error");
    const owner = account;
    busy = true;
    refresh();
    $("attachProgress").value = 0;
    $("attachProgress").hidden = false;
    say("جارٍ الرفع… أبقِ الصفحة مفتوحة");
    let messages;
    try {
      messages = await loadVideoModules();
      publisher ??= messages.createPublisher({ api: messages.createApi(account.client), onResult: showResult });
      await publisher.publish({
        clip: attachment.clip, caption, onProgress: (ratio) => { $("attachProgress").value = ratio; }
      });
      busy = false;
      if (owner.userId !== account?.userId) return refresh();
      text.value = "";
      clearAttachment();
      say(messages.UPLOADED, "ok");
    } catch (error) {
      busy = false;
      button.textContent = "إعادة المحاولة";
      say(messages ? messages.uploadMessage(error) : "تعذّر تحميل أداة الرفع. تحقق من الاتصال وأعد المحاولة", "error");
      refresh();
    }
  }

  async function showResult(status) {
    const [message, tone] = (await loadVideoModules()).RESULTS[status];
    // تبويب آخر مفتوح، أو رفع جارٍ لا تُغطى رسالته
    if (busy || text.offsetParent === null) toast(message);
    else say(message, tone);
  }

  text.addEventListener("input", () => {
    say("");
    refresh();
  });
  input.addEventListener("change", () => { if (input.files[0]) attach(input.files[0]); });
  $("attachRemove").addEventListener("click", () => {
    clearAttachment();
    say("");
    input.focus();
  });

  button.addEventListener("click", () => {
    if (busy) return;
    const value = text.value.trim();
    if (attachment?.kind === "video") return void publishVideo(value);
    if (!value && !attachment) return toast("اكتب نصاً أو أرفق صورة أو فيديو أولاً");
    try {
      publishPost({ text: value, media: attachment?.media ?? "", type: type.value });
    } catch {
      return say("لم يُحفظ المنشور: مساحة المتصفح ممتلئة. احذف منشورات قديمة أو أزل الصورة", "error");
    }
    text.value = "";
    clearAttachment();
    say("");
  });

  refresh();
  return {
    /** النقل يبقي المسودة والمرفق والرفع الجاري كما هي. */
    moveTo(slot) {
      if (root.parentElement !== slot) slot.append(root);
    },
    setAccount(next) {
      if (next?.userId !== account?.userId) {
        publisher?.stop();
        publisher = null;
      }
      account = next;
      if (attachment?.kind === "video") note(account ? "الفيديو جاهز للنشر" : "سجّل الدخول لنشر الفيديو");
    }
  };
}
