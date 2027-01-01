/*
 * From Uiverse.io by RashadGhzi - https://uiverse.io/RashadGhzi/fat-husky-58
 * MIT License, Copyright (c) RashadGhzi (Md.Rashad)
 */
import { PHOTO_TYPES, preparePostImage } from "./lib/avatar.js";
// استيراد ثابت: تحميلهما عند اختيار الفيديو يفشل في صفحة فُتحت قبل آخر نشر، لأن أسماء الملفات تتغير معه
import { createApi } from "./mixcut/api.js";
import { createPublisher, messageOf, readClip, RESULTS, UPLOADED, uploadMessage } from "./mixcut/publisher.js";
import { fileSize } from "./lib/text.js";
import { paintLoadedAvatar, profileMessage } from "./onboarding.js";

const MAX_TEXT = 600;
/** مطابق لحد الوصف في MixCut. */
const MAX_CAPTION = 300;
const VIDEO_TYPES = "video/mp4,video/quicktime,video/webm,.mov";

/** الصورة تُضغط قبل النشر، فالحجم المعروض حجم ما سيُحفظ لا الملف الأصلي. */
const mediaBytes = (media) => Math.floor((media.length - media.indexOf(",") - 1) * 3 / 4);

const isVideo = (file) => file.type.startsWith("video/") || /\.(mp4|mov|webm)$/i.test(file.name);

/**
 * صندوق "إنشاء منشور جديد": نص، أو صورة، أو فيديو، كلها في مكانها.
 * مطوي في شريط واحد حتى يبدأ النشر. الطي والتنقل بين الصفحات يبقيان المسودة.
 * النص والصورة يُحفظان عبر publishPost. الفيديو يُرفع إلى MixCut ويحتاج حساباً، ونصه وصف المقطع.
 */
export function initComposer({ toast, publishPost, videoReady, onClipReady }) {
  const $ = (id) => document.getElementById(id);
  const root = $("composer");
  const text = $("postText");
  const inputs = [$("postImage"), $("postVideo")];
  const emojis = [...root.querySelectorAll("[data-emoji]")];
  const button = $("publishBtn");
  const opener = $("composerOpen");
  /** ما يظهر في الحالة المفتوحة وحدها. المرفق والفيديو لهما شرط إضافي في refresh. */
  const openOnly = [$("composerNameRow"), $("composerClose"), $("composerBox"), button];
  /** { kind: "image", media } أو { kind: "video", clip }، ولا يوجد قبل اكتمال الفحص. */
  let attachment = null;
  let kind = null;
  let turn = 0;
  let open = false;
  let busy = false;
  let account = null;
  let publisher = null;

  inputs[0].accept = PHOTO_TYPES;
  inputs[1].accept = VIDEO_TYPES;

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
    $("charCount").classList.toggle("near", max - text.value.length < 40);
    // مرفق قيد الفحص أو مرفوض لا يُنشر، ولا يُنشر النص وحده دونه بالخطأ
    button.disabled = busy || (kind ? !attachment : !text.value.trim());
    for (const control of [text, $("attachRemove"), $("composerClose"), ...inputs, ...emojis]) control.disabled = busy;

    root.dataset.state = open ? "open" : "collapsed";
    opener.hidden = open;
    opener.setAttribute("aria-expanded", String(open));
    for (const part of openOnly) part.hidden = !open;
    $("attachVideo").hidden = !open || !videoReady;
    $("attachment").hidden = !open || !kind;
    const draft = text.value.trim() || (kind ? $("attachName").textContent : "");
    opener.textContent = draft ? `مسودة: ${draft}` : "بم تفكر؟";
  }

  function expand() {
    open = true;
    refresh();
    text.focus();
  }

  function collapse() {
    open = false;
    refresh();
    // الزر المضغوط اختفى، فلا يضيع مكان من يستخدم لوحة المفاتيح
    opener.focus({ preventScroll: true });
  }

  const setFailed = (failed) => {
    $("attachRetry").hidden = !failed;
    $("attachment").classList.toggle("failed", failed);
  };

  function resetAttachment() {
    turn++;
    attachment = null;
    kind = null;
    $("attachProgress").hidden = true;
    setFailed(false);
    $("attachThumb").style.backgroundImage = "";
    refresh();
  }

  /** تفريغ الحقل قد يفقد الملف في بعض المتصفحات، فلا يحدث إلا بعد النشر أو الإزالة. */
  function clearAttachment() {
    for (const input of inputs) input.value = "";
    resetAttachment();
  }

  async function attach(file) {
    resetAttachment();
    say("");
    const mine = turn;
    kind = isVideo(file) ? "video" : "image";
    open = true;
    $("attachName").textContent = file.name;
    $("attachThumb").dataset.kind = kind;
    note(kind === "video" ? "جارٍ فحص الفيديو…" : "جارٍ تجهيز الصورة…");
    refresh();
    try {
      if (kind === "video") {
        if (!videoReady) throw "رفع الفيديو غير مفعّل حالياً";
        const clip = await readClip(file).catch((error) => { throw messageOf(error); });
        if (mine !== turn) return;
        attachment = { kind, clip };
        note(account ? fileSize(file.size) : "سجّل الدخول لنشر الفيديو");
      } else {
        const media = await preparePostImage(file).catch((error) => { throw profileMessage(error); });
        if (mine !== turn) return;
        attachment = { kind, media };
        $("attachThumb").style.backgroundImage = `url("${media}")`;
        note(fileSize(mediaBytes(media)));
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
    setFailed(false);
    refresh();
    $("attachProgress").value = 0;
    $("attachProgress").hidden = false;
    say("جارٍ الرفع… أبقِ الصفحة مفتوحة");
    try {
      publisher ??= createPublisher({ api: createApi(account.client), onResult: showResult });
      await publisher.publish({
        clip: attachment.clip, caption, onProgress: (ratio) => { $("attachProgress").value = ratio; }
      });
      busy = false;
      if (owner.userId !== account?.userId) return refresh();
      text.value = "";
      clearAttachment();
      collapse();
      say(UPLOADED, "ok");
    } catch (error) {
      busy = false;
      $("attachProgress").hidden = true;
      setFailed(true);
      say(uploadMessage(error), "error");
      refresh();
    }
  }

  function showResult(status) {
    const [message, tone] = RESULTS[status];
    // تبويب آخر مفتوح، أو رفع جارٍ لا تُغطى رسالته
    if (busy || root.offsetParent === null) toast(message);
    else say(message, tone);
    if (status === "ready") onClipReady();
  }

  opener.addEventListener("click", expand);
  // بدء الكتابة فوق الشريط يفتحه، والحرف نفسه يصل إلى الحقل. المسافة تنقر الزر أصلاً
  opener.addEventListener("keydown", ({ key, ctrlKey, metaKey, altKey }) => {
    if ([...key].length === 1 && key !== " " && !ctrlKey && !metaKey && !altKey) expand();
  });
  $("composerClose").addEventListener("click", collapse);
  text.addEventListener("input", () => {
    say("");
    refresh();
  });
  for (const input of inputs) {
    input.addEventListener("change", () => {
      const [file] = input.files;
      if (!file) return;
      // مرفق واحد: اختيار نوع يلغي الآخر
      for (const other of inputs) if (other !== input) other.value = "";
      attach(file);
    });
  }
  for (const emoji of emojis) {
    emoji.addEventListener("click", () => {
      const added = emoji.dataset.emoji;
      const { selectionStart: start, selectionEnd: end, value } = text;
      if (value.length - (end - start) + added.length > MAX_TEXT) return;
      text.setRangeText(added, start, end, "end");
      text.focus();
      say("");
      refresh();
    });
  }
  $("attachRetry").addEventListener("click", () => { if (!busy) publishVideo(text.value.trim()); });
  $("attachRemove").addEventListener("click", () => {
    clearAttachment();
    say("");
    text.focus();
  });

  button.addEventListener("click", () => {
    if (busy) return;
    const value = text.value.trim();
    if (attachment?.kind === "video") return void publishVideo(value);
    try {
      publishPost({ text: value, media: attachment?.media ?? "" });
    } catch {
      return say("لم يُحفظ المنشور: مساحة المتصفح ممتلئة. احذف منشورات قديمة أو أزل الصورة", "error");
    }
    text.value = "";
    clearAttachment();
    collapse();
    say("");
  });

  refresh();
  return {
    /** النقل يبقي المسودة والمرفق والرفع الجاري كما هي. */
    moveTo(slot) {
      if (root.parentElement !== slot) slot.append(root);
    },
    setProfile({ name, avatarUrl, letter }) {
      $("composerName").textContent = name;
      paintLoadedAvatar($("composerAvatar"), avatarUrl, letter);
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
