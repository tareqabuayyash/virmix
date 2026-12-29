// نشر مقطع دون واجهة: الفحص والرفع ومتابعة المعالجة. تستخدمه بطاقة MixCut وصندوق المنشور في الصفحة الرئيسية.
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
  uploader_missing: "تعذّر تحميل أداة الرفع. تحقق من الاتصال، أو انسخ نصك وحدّث الصفحة",
  mixcut_not_found: "هذا المقطع لم يعد متاحاً",
  own_content: "لا يمكنك الإبلاغ عن مقطعك",
  invalid_user: "لا يمكنك حظر نفسك"
};
export const messageOf = (error) => MESSAGES[error.code ?? error]
  ?? (navigator.onLine ? "حدث خطأ. حاول مرة أخرى" : "لا يوجد اتصال بالإنترنت");

/** أعطال الخادم قبل بدء رفع الملف. الرموز من supabase/functions/mixcut. */
const SERVER_ERRORS = {
  provider_auth: "حساب الفيديو على الخادم مرفوض. الخلل في إعداد VirMix لا في ملفك",
  provider_quota: "امتلأت سعة الفيديو في VirMix. حاول لاحقاً",
  provider_busy: "خدمة الفيديو مزدحمة الآن. أعد المحاولة بعد دقائق",
  provider_error: "رفضت خدمة الفيديو طلب الرفع. أعد المحاولة بعد قليل",
  provider_unreachable: "لم تستجب خدمة الفيديو في الوقت المحدد. أعد المحاولة",
  database_error: "تعذّر تسجيل المقطع في قاعدة البيانات. أعد المحاولة بعد قليل",
  auth_unavailable: "تعذّر التحقق من جلستك الآن. أعد المحاولة بعد قليل"
};

/** رسالة محددة لفشل الرفع. رمز عطل الخادم يظهر معها كي يُعرف سببه دون فتح أدوات المطوّر. */
export function uploadMessage(error, online = navigator.onLine) {
  if (MESSAGES[error.code]) return MESSAGES[error.code];
  if (!online) return "لا يوجد اتصال بالإنترنت. عُد إلى الشبكة ثم اضغط إعادة المحاولة";
  if (error.code === "upload_failed") return "انقطع رفع الفيديو. اضغط إعادة المحاولة لإكماله";
  if (error.status === 404) return "خدمة رفع الفيديو غير متاحة بعد";
  if (error.status >= 500) {
    const known = SERVER_ERRORS[error.code];
    return `${known ?? "خدمة رفع الفيديو متوقفة مؤقتاً. حاول بعد قليل"} (الرمز: ${known ? error.code : error.status})`;
  }
  if (!error.status) return "تعذّر الوصول إلى خدمة رفع الفيديو. حاول بعد قليل";
  return "تعذّر رفع الفيديو. حاول مرة أخرى";
}

export const UPLOADED = "اكتمل الرفع. يُجهَّز مقطعك الآن ويُنشر تلقائياً";
/** نص نتيجة المعالجة ولونه. */
export const RESULTS = {
  ready: ["نُشر مقطعك في MixCut", "ok"],
  failed: ["تعذّرت معالجة مقطعك فلم يُنشر. جرّب فيديو آخر", "error"]
};

/** يعيد { file, durationSec } لفيديو صالح، وإلا يرمي سبب الرفض. */
export async function readClip(file) {
  const problem = checkFile(file);
  if (problem) throw problem;
  const video = await readVideo(file);
  const invalid = checkVideo(video);
  if (invalid) throw invalid;
  return { file, durationSec: Math.round(video.duration) };
}

/** onResult("ready" | "failed"): انتهت معالجة مقطع للمستخدم. */
export function createPublisher({ api, onResult }) {
  let upload = null;
  let uploadKey = null;
  /** حالة كل مقطع في آخر تحديث، لمعرفة ما صار جاهزاً. */
  let mine = new Map();
  let pending = [];
  let checkedOld = false;

  /** يعيد true ما دام بينها مقطع قيد المعالجة. */
  async function readMine() {
    const items = await api.mine().catch(() => null);
    // انقطاع عابر: يستمر الانتظار
    if (!items) return pending.length > 0;
    pending = pendingClips(items);
    const became = (next) => items.some(({ id, status }) => status === next && mine.get(id) === "processing");
    const results = ["failed", "ready"].filter(became);
    mine = new Map(items.map(({ id, status }) => [id, status]));
    results.forEach(onResult);
    return pending.length > 0;
  }

  const poller = createPoller(async () => {
    // يكمل ما فات الـ Webhook. فشله لا يهم: القائمة تُقرأ بعده على أي حال
    await Promise.allSettled(pending.map(({ id }) => api.checkStatus(id)));
    return readMine();
  });
  async function refresh() {
    // المقطع الذي أُغلقت صفحته أثناء المعالجة ولم يصل إشعاره يُفحص مرة عند العودة، مهما كان قديماً
    if (!checkedOld) {
      checkedOld = true;
      const items = await api.mine().catch(() => []);
      for (const { id, status } of items) if (!mine.has(id)) mine.set(id, status);
      await Promise.allSettled(items.filter(({ status }) => status === "processing").map(({ id }) => api.checkStatus(id)));
    }
    if (await readMine() && !document.hidden) poller.start();
    else poller.stop();
  }
  // الصفحة المخفية لا تسأل الخادم، وتُحدَّث فور العودة إليها
  const onVisibility = () => {
    if (document.hidden) poller.stop();
    else if (pending.length) refresh();
  };
  const warnBeforeLeaving = (event) => event.preventDefault();
  document.addEventListener("visibilitychange", onVisibility);
  addEventListener("pagehide", poller.stop);

  return {
    refresh,
    /** إعادة المحاولة بالملف والوصف نفسيهما تكمل الرفع. تغيير أحدهما يبدأ رفعاً جديداً. */
    async publish({ clip, caption, onProgress }) {
      if (!upload || uploadKey.clip !== clip || uploadKey.caption !== caption) {
        upload = createUpload({ ...clip, caption, api, onProgress });
        uploadKey = { clip, caption };
      }
      addEventListener("beforeunload", warnBeforeLeaving);
      try {
        mine.set(await upload.start(), "processing");
        upload = null;
        refresh();
      } catch (error) {
        console.error("mixcut upload:", error.code ?? error.message, error.status ?? "");
        throw error;
      } finally {
        removeEventListener("beforeunload", warnBeforeLeaving);
      }
    },
    stop() {
      poller.stop();
      document.removeEventListener("visibilitychange", onVisibility);
      removeEventListener("pagehide", poller.stop);
    }
  };
}
