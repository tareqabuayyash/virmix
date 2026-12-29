// بطاقة "نشر مقطع": تُستخدم في الصفحة الرئيسية وصفحة MixCut. الرفع نفسه في upload.js.
import { checkFile, checkVideo, createPoller, LIMITS, pendingClips } from "./core.js";
import { createUpload, readVideo } from "./upload.js";

export const MESSAGES = {
  invalid_type: "الصيغ المقبولة: MP4 أو MOV أو WebM",
  invalid_size: "حجم الملف يجب ألا يتجاوز 100 ميغابايت",
  invalid_duration: `مدة المقطع يجب أن تكون بين ${LIMITS.minSec} و${LIMITS.maxSec} ثانية`,
  invalid_ratio: "المقطع يجب أن يكون عمودياً بنسبة 9:16",
  unreadable: "تعذّرت قراءة الفيديو. جرّب ملفاً آخر",
  not_authenticated: "سجّل الدخول أولاً",
  session_expired: "انتهت جلستك. سجّل الدخول من جديد",
  rate_limited: "وصلت إلى الحد المسموح. حاول لاحقاً",
  upload_already_finished: "اكتمل رفع هذا المقطع سابقاً",
  not_configured: "رفع الفيديو لم يكتمل إعداده على الخادم بعد. حاول لاحقاً",
  mixcut_not_found: "هذا المقطع لم يعد متاحاً",
  own_content: "لا يمكنك الإبلاغ عن مقطعك",
  invalid_user: "لا يمكنك حظر نفسك"
};
export const messageOf = (error) => MESSAGES[error.code ?? error]
  ?? (navigator.onLine ? "حدث خطأ. حاول مرة أخرى" : "لا يوجد اتصال بالإنترنت");

/** رسالة محددة لفشل الرفع، بدل "حدث خطأ" العامة. */
export function uploadMessage(error, online = navigator.onLine) {
  if (MESSAGES[error.code]) return MESSAGES[error.code];
  if (!online) return "لا يوجد اتصال بالإنترنت. عُد إلى الشبكة ثم اضغط إعادة المحاولة";
  if (error.code === "upload_failed") return "انقطع رفع الفيديو. اضغط إعادة المحاولة لإكماله";
  if (error.status === 404) return "خدمة رفع الفيديو غير متاحة بعد";
  if (error.status >= 500) return "خدمة رفع الفيديو متوقفة مؤقتاً. حاول بعد قليل";
  if (!error.status) return "تعذّر الوصول إلى خدمة رفع الفيديو. حاول بعد قليل";
  return "تعذّر رفع الفيديو. حاول مرة أخرى";
}

const FORM = `
  <form data-publish="form">
    <div class="publish-body">
      <h2 id="publishTitle">نشر مقطع</h2>
      <div class="publish-drop" data-publish="drop">
        <span class="publish-icon"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 16V5M7.5 9.5 12 5l4.5 4.5M4 16v2.5A1.5 1.5 0 0 0 5.5 20h13a1.5 1.5 0 0 0 1.5-1.5V16"/></svg></span>
        <div>
          <strong data-publish="fileName" dir="auto">اختر فيديو من جهازك</strong>
          <small data-publish="fileHint">اضغط هنا أو اسحب الملف وأفلته</small>
        </div>
        <input data-publish="file" type="file" aria-label="اختر فيديو" aria-describedby="publishRules" accept="video/mp4,video/quicktime,video/webm,.mov" />
      </div>
      <ul class="publish-rules" id="publishRules">
        <li>عمودي 9:16</li>
        <li>من 15 إلى 30 ثانية</li>
        <li>MP4 أو MOV أو WebM</li>
        <li>حتى 100 ميغابايت</li>
      </ul>
      <label>
        <span class="publish-label">الوصف <span data-publish="captionCount" dir="ltr">0 / 300</span></span>
        <textarea data-publish="captionInput" maxlength="300" rows="3" dir="auto" placeholder="اكتب وصفاً قصيراً لمقطعك (اختياري)"></textarea>
      </label>
      <label class="publish-progress">
        <span class="publish-label">تقدّم الرفع</span>
        <progress data-publish="progress" max="1" value="0" hidden></progress>
      </label>
      <p class="publish-status" data-publish="uploadStatus" role="status"></p>
    </div>
    <div class="publish-foot">
      <button class="publish-btn primary" data-publish="submit" type="submit" aria-describedby="publishRules" disabled>نشر</button>
      <button class="publish-btn" data-publish="close" type="button">إغلاق</button>
    </div>
  </form>`;

/**
 * بطاقة "نشر مقطع" داخل root، كقسم عادي من الصفحة لا نافذة فوقها.
 * onPublished: مقطع للمستخدم صار جاهزاً. onToggle(open): فُتحت البطاقة أو أُغلقت.
 */
export function createPublishCard({ root, api, toast, onPublished = () => {}, onToggle = () => {} }) {
  root.innerHTML = FORM;
  const $ = (name) => root.querySelector(`[data-publish="${name}"]`);
  const input = $("file");
  const submit = $("submit");
  let selected = null;
  let upload = null;
  let busy = false;

  const say = (text, tone = "") => {
    $("uploadStatus").textContent = text;
    $("uploadStatus").dataset.tone = tone;
  };
  const emptyName = $("fileName").textContent;
  const emptyHint = $("fileHint").textContent;
  /** الملف المختار داخل منطقة الرفع، ولو كان مرفوضاً. */
  function showFile(file) {
    $("drop").classList.toggle("chosen", Boolean(file));
    $("fileName").textContent = file?.name ?? emptyName;
    $("fileHint").textContent = file ? `${(file.size / 1024 / 1024).toFixed(1)} ميغابايت. اضغط لتغييره` : emptyHint;
  }
  const showCount = () => { $("captionCount").textContent = `${$("captionInput").value.length} / ${LIMITS.caption}`; };
  const warnBeforeLeaving = (event) => event.preventDefault();

  function reset() {
    selected = upload = null;
    $("form").reset();
    submit.disabled = true;
    submit.textContent = "نشر";
    $("progress").hidden = true;
    showFile(null);
    showCount();
  }

  /** حالة كل مقطع في آخر تحديث، لمعرفة ما صار جاهزاً. */
  let mine = new Map();
  let pending = [];
  let checkedOld = false;
  let feedIsOld = false;

  // قد تكون مفتوحة داخل تبويب مخفي من الصفحة الرئيسية
  const isVisible = () => root.offsetParent !== null;
  /** داخل البطاقة إن كانت ظاهرة، دون أن يغطي رسالة رفع جارٍ. */
  function announce(text, tone) {
    if (isVisible() && !busy) say(text, tone);
    else toast(text);
  }

  /** يعيد true ما دام بينها مقطع قيد المعالجة. */
  async function showMine() {
    const items = await api.mine().catch(() => null);
    // انقطاع عابر: تبقى القائمة كما هي ويستمر الانتظار
    if (!items) return pending.length > 0;
    pending = pendingClips(items);
    const became = (next) => items.some(({ id, status }) => status === next && mine.get(id) === "processing");
    const published = became("ready");
    const failed = became("failed");
    mine = new Map(items.map(({ id, status }) => [id, status]));
    if (failed) announce("تعذّرت معالجة مقطعك فلم يُنشر. جرّب فيديو آخر", "error");
    if (published) {
      announce("نُشر مقطعك في MixCut", "ok");
      // المقاطع لا تتغير والبطاقة مفتوحة
      if (!root.hidden) feedIsOld = true;
      else onPublished();
    }
    return pending.length > 0;
  }

  const poller = createPoller(async () => {
    // يكمل ما فات الـ Webhook. فشله لا يهم: القائمة تُقرأ بعده على أي حال
    await Promise.allSettled(pending.map(({ id }) => api.checkStatus(id)));
    return showMine();
  });
  async function refreshMine() {
    // المقطع الذي أُغلقت صفحته أثناء المعالجة ولم يصل إشعاره يُفحص مرة عند العودة، مهما كان قديماً
    if (!checkedOld) {
      checkedOld = true;
      const items = await api.mine().catch(() => []);
      for (const { id, status } of items) if (!mine.has(id)) mine.set(id, status);
      await Promise.allSettled(items.filter(({ status }) => status === "processing").map(({ id }) => api.checkStatus(id)));
    }
    if (await showMine() && !document.hidden) poller.start();
    else poller.stop();
  }
  // الصفحة المخفية لا تسأل الخادم، وتُحدَّث فور العودة إليها
  const onVisibility = () => {
    if (document.hidden) poller.stop();
    else if (pending.length) refreshMine();
  };
  document.addEventListener("visibilitychange", onVisibility);
  addEventListener("pagehide", poller.stop);

  async function open() {
    if (!await api.isSignedIn()) return toast(MESSAGES.not_authenticated);
    if (root.hidden) {
      root.hidden = false;
      onToggle(true);
      refreshMine();
    }
    root.scrollIntoView({ block: "start" });
    input.focus({ preventScroll: true });
  }

  /** يفرّغ البطاقة ويخفيها. الزر معطّل أثناء الرفع. */
  function close() {
    reset();
    say("");
    root.hidden = true;
    onToggle(false);
    if (feedIsOld) onPublished();
    feedIsOld = false;
  }
  $("close").addEventListener("click", close);

  input.addEventListener("change", async () => {
    selected = upload = null;
    submit.disabled = true;
    const file = input.files[0];
    showFile(file);
    say("");
    if (!file) return;
    say("جارٍ فحص الملف…");
    try {
      const problem = checkFile(file);
      if (problem) throw problem;
      const video = await readVideo(file);
      if (input.files[0] !== file) return;
      const invalid = checkVideo(video);
      if (invalid) throw invalid;
      selected = { file, durationSec: Math.round(video.duration) };
      submit.disabled = false;
      say("الملف جاهز للنشر");
    } catch (error) {
      say(messageOf(error), "error");
    }
  });

  // تغيير الوصف بعد محاولة فاشلة يبدأ رفعاً جديداً، لأن السجل السابق حُفظ بالوصف القديم
  $("captionInput").addEventListener("input", () => {
    upload = null;
    showCount();
  });

  $("form").addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!selected || busy) return;
    busy = true;
    submit.disabled = input.disabled = $("captionInput").disabled = $("close").disabled = true;
    $("progress").hidden = false;
    addEventListener("beforeunload", warnBeforeLeaving);
    say("جارٍ الرفع… أبقِ الصفحة مفتوحة");
    try {
      upload ??= createUpload({
        ...selected, caption: $("captionInput").value.trim(), api,
        onProgress: (ratio) => { $("progress").value = ratio; }
      });
      mine.set(await upload.start(), "processing");
      reset();
      say("اكتمل الرفع. يُجهَّز مقطعك الآن ويُنشر تلقائياً، ويمكنك إغلاق البطاقة", "ok");
      refreshMine();
    } catch (error) {
      console.error("mixcut upload:", error.code ?? error.message, error.status ?? "");
      say(uploadMessage(error), "error");
      submit.disabled = false;
      submit.textContent = "إعادة المحاولة";
    } finally {
      busy = false;
      input.disabled = $("captionInput").disabled = $("close").disabled = false;
      removeEventListener("beforeunload", warnBeforeLeaving);
    }
  });

  return {
    open,
    stop() {
      poller.stop();
      document.removeEventListener("visibilitychange", onVisibility);
      removeEventListener("pagehide", poller.stop);
      root.hidden = true;
      root.replaceChildren();
    }
  };
}
