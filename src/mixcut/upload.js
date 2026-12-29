import { fileType, mixcutError } from "./core.js";

/** يقرأ المدة والأبعاد من الملف نفسه دون رفعه. */
export function readVideo(file) {
  return new Promise((resolve, reject) => {
    const video = document.createElement("video");
    const url = URL.createObjectURL(file);
    const finish = (settle, value) => {
      clearTimeout(timer);
      video.onloadedmetadata = video.ondurationchange = video.onerror = null;
      video.removeAttribute("src");
      video.load();
      URL.revokeObjectURL(url);
      settle(value);
    };
    const timer = setTimeout(() => finish(reject, mixcutError("unreadable")), 15000);
    const check = () => {
      if (!video.videoWidth || !Number.isFinite(video.duration)) return;
      finish(resolve, { duration: video.duration, width: video.videoWidth, height: video.videoHeight });
    };
    video.preload = "metadata";
    video.muted = true;
    video.onerror = () => finish(reject, mixcutError("unreadable"));
    video.ondurationchange = check;
    video.onloadedmetadata = () => {
      // تسجيلات webm من المتصفح بلا مدة: القفز إلى النهاية يجبره على حسابها
      if (video.duration === Infinity) video.currentTime = 1e7;
      else check();
    };
    video.src = url;
  });
}

/** crypto.randomUUID غير متاحة عند فتح الموقع عبر http://، وgetRandomValues متاحة دائماً. */
export function newKey(source = crypto) {
  if (typeof source.randomUUID === "function") return source.randomUUID();
  const bytes = source.getRandomValues(new Uint8Array(16));
  // بتّات الإصدار 4 كما يتحقق منها الخادم والقاعدة
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = [...bytes].map(byte => byte.toString(16).padStart(2, "0")).join("");
  return hex.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5");
}

/**
 * رفع واحد يمكن إعادة محاولته. المفتاح ثابت طوال حياته، فإعادة المحاولة تكمل الفيديو نفسه
 * من حيث توقف ولا تنشئ سجلاً ثانياً.
 */
export function createUpload({ file, durationSec, caption, api, onProgress }) {
  let idempotencyKey = null;
  let intent = null;

  /** يعيد معرّف المقطع. بعد انقطاع يكمل الرابط نفسه، ولا يطلب رابطاً جديداً إلا إن لم يبق صالحاً. */
  async function attempt() {
    // داخل الوعد لا عند الإنشاء: أي فشل في التهيئة يصل إلى catch لدى المستدعي، فلا تتجمّد النافذة
    idempotencyKey ??= newKey();
    // قبل حجز المقطع: صفحة فُتحت قبل آخر نشر لا تجد هذا الملف، فلا يُحجز رفع لن يبدأ
    const { Upload } = await import("tus-js-client").catch(() => { throw mixcutError("uploader_missing"); });
    intent ??= await api.uploadIntent({
      idempotencyKey, caption, durationSec, sizeBytes: file.size, type: fileType(file)
    });
    await new Promise((resolve, reject) => {
      const upload = new Upload(file, {
        ...intent.upload,
        storeFingerprintForResuming: false,
        retryDelays: [0, 1000, 3000, 8000, 15000],
        onProgress: (sent, total) => onProgress(total ? sent / total : 0),
        onSuccess: resolve,
        onError: (error) => reject(mixcutError("upload_failed", error.originalResponse?.getStatus() ?? 0))
      });
      upload.start();
    });
    return intent.mixcutId;
  }

  return {
    async start() {
      try {
        return await attempt();
      } catch (error) {
        // 4xx من نقطة الرفع: انتهى الرابط أو لم يعد مقبولاً. رابط جديد للمقطع نفسه، مرة واحدة
        if (error.code !== "upload_failed" || error.status < 400 || error.status >= 500) throw error;
        intent = null;
        return attempt();
      }
    }
  };
}
