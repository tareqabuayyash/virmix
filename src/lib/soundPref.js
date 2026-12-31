// تفضيل الصوت المشترك بين معاينة المقاطع في الرئيسية وعرض MixCut. على هذا الجهاز فقط.
export const SOUND_KEY = "virmix_sound_pref";

/** storage قد يرمي في وضع التصفح الخاص: يبقى الاختيار لهذه الزيارة. */
export function createSoundPref(storage) {
  let value = null;
  try {
    const saved = storage.getItem(SOUND_KEY);
    if (saved === "on" || saved === "off") value = saved;
  } catch { /* لا تخزين */ }
  const pref = {
    get on() { return value === "on"; },
    set(on) {
      value = on ? "on" : "off";
      try { storage.setItem(SOUND_KEY, value); } catch { /* يبقى لهذه الزيارة */ }
    },
    /** فتح المقطع في MixCut طلب للصوت، إلا لمن كتمه بنفسه سابقاً. */
    requestByOpening() { if (value === null) pref.set(true); }
  };
  return pref;
}

/**
 * يشغّل بالصوت المطلوب. إن منعه المتصفح قبل تفاعل المستخدم يعمل مكتوماً، دون تغيير التفضيل المحفوظ.
 * يعيد: "sound" أو "muted" أو "blocked" (طُلب الصوت ومُنع) أو "interrupted" (أُوقف قبل أن يبدأ) أو "failed".
 */
export async function playWithSound(video, wanted) {
  video.muted = !wanted;
  try {
    await video.play();
    return wanted ? "sound" : "muted";
  } catch (error) {
    if (error.name === "AbortError") return "interrupted";
    if (error.name !== "NotAllowedError" || !wanted) return "failed";
  }
  video.muted = true;
  try {
    await video.play();
    return "blocked";
  } catch { return "failed"; }
}
