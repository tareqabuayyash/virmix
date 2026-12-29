// بطاقة "نشر مقطع" في صفحة MixCut. المنطق في publisher.js.
import { LIMITS } from "./core.js";
import { createPublisher, MESSAGES, messageOf, readClip, RESULTS, UPLOADED, uploadMessage } from "./publisher.js";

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

  function reset() {
    selected = null;
    $("form").reset();
    submit.disabled = true;
    submit.textContent = "نشر";
    $("progress").hidden = true;
    showFile(null);
    showCount();
  }

  let feedIsOld = false;
  const publisher = createPublisher({
    api,
    onResult(status) {
      const [text, tone] = RESULTS[status];
      // دون أن يغطي رسالة رفع جارٍ
      if (!root.hidden && !busy) say(text, tone);
      else toast(text);
      if (status !== "ready") return;
      // المقاطع لا تتغير والبطاقة مفتوحة
      if (root.hidden) onPublished();
      else feedIsOld = true;
    }
  });

  async function open() {
    if (!await api.isSignedIn()) return toast(MESSAGES.not_authenticated);
    if (root.hidden) {
      root.hidden = false;
      onToggle(true);
      publisher.refresh();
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
    selected = null;
    submit.disabled = true;
    const file = input.files[0];
    showFile(file);
    say("");
    if (!file) return;
    say("جارٍ فحص الملف…");
    try {
      const clip = await readClip(file);
      if (input.files[0] !== file) return;
      selected = clip;
      submit.disabled = false;
      say("الملف جاهز للنشر");
    } catch (error) {
      if (input.files[0] === file) say(messageOf(error), "error");
    }
  });

  $("captionInput").addEventListener("input", showCount);

  $("form").addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!selected || busy) return;
    busy = true;
    submit.disabled = input.disabled = $("captionInput").disabled = $("close").disabled = true;
    $("progress").hidden = false;
    say("جارٍ الرفع… أبقِ الصفحة مفتوحة");
    try {
      await publisher.publish({
        clip: selected, caption: $("captionInput").value.trim(),
        onProgress: (ratio) => { $("progress").value = ratio; }
      });
      reset();
      say(UPLOADED, "ok");
    } catch (error) {
      say(uploadMessage(error), "error");
      submit.disabled = false;
      submit.textContent = "إعادة المحاولة";
    } finally {
      busy = false;
      input.disabled = $("captionInput").disabled = $("close").disabled = false;
    }
  });

  return { open, stop: publisher.stop };
}
