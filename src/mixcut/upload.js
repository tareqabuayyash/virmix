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

/**
 * رفع واحد يمكن إعادة محاولته. المفتاح ثابت طوال حياته، فإعادة المحاولة تكمل الفيديو نفسه
 * من حيث توقف ولا تنشئ سجلاً ثانياً.
 */
export function createUpload({ file, durationSec, caption, api, onProgress }) {
  const idempotencyKey = crypto.randomUUID();
  let resumeUrl = null;

  async function attempt() {
    const intent = await api.uploadIntent({
      idempotencyKey, caption, durationSec, sizeBytes: file.size, type: fileType(file)
    });
    const { Upload } = await import("tus-js-client");
    await new Promise((resolve, reject) => {
      const upload = new Upload(file, {
        ...intent.upload,
        uploadUrl: resumeUrl,
        storeFingerprintForResuming: false,
        retryDelays: [0, 1000, 3000, 8000, 15000],
        onUploadUrlAvailable: () => { resumeUrl = upload.url; },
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
        // 400 أو 401 من نقطة الرفع: انتهى التوقيع. توقيع جديد للفيديو نفسه، مرة واحدة
        if (error.code !== "upload_failed" || ![400, 401].includes(error.status)) throw error;
        return attempt();
      }
    }
  };
}
