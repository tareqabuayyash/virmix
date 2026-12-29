import { prepareAvatar, safeAvatarUrl, safeCoverUrl, uploadAvatar } from "./lib/avatar.js";
import { authMessage, createEmailAuth } from "./lib/emailAuth.js";
import { cleanProfile } from "./lib/profileStore.js";

const ERRORS = {
  avatar_type: "اختر صورة بصيغة JPG أو PNG أو WebP",
  avatar_size: "حجم الصورة يجب ألا يتجاوز 15 ميغابايت",
  avatar_unreadable: "تعذّرت قراءة الصورة. جرّب صورة أخرى",
  avatar_upload: "تعذّر رفع الصورة. حاول مرة أخرى، أو أزلها وتابع دونها",
  cover_upload: "تعذّر رفع الغلاف. حاول مرة أخرى",
  session_loading: "حسابك ما زال قيد التحميل. انتظر لحظة ثم حاول مرة أخرى",
  cover_storage: "مساحة التخزين على هذا الجهاز ممتلئة، فلم يُحفظ الغلاف",
  photo_timeout: "تأخر الحفظ. تحقق من اتصالك ثم حاول مرة أخرى"
};
export const profileMessage = (error) => ERRORS[error.code] ?? "تعذّر حفظ الملف. تحقق من اتصالك ثم حاول مرة أخرى";

/** يضع الصورة خلفيةً للعنصر دون المساس بمحتواه. يعيد false إذا لم يكن الرابط مقبولاً. */
export function paintPhoto(element, url) {
  const safe = safeAvatarUrl(url) ?? (url?.startsWith("blob:") ? url : null);
  element.style.backgroundImage = safe ? `url("${safe}")` : "";
  element.classList.toggle("has-photo", Boolean(safe));
  return Boolean(safe);
}

/** الغلاف من الحساب أو نسخة الجهاز أو المعاينة. دونه، أو إن تعذّر تحميله، يظهر التدرّج العنابي. */
export function paintCover(element, url) {
  const safe = /^(blob:|data:image\/jpeg;base64,)/.test(url ?? "") ? url : safeCoverUrl(url);
  element.style.backgroundImage = safe ? `url("${safe}"), var(--brand-fade)` : "";
  element.classList.toggle("has-photo", Boolean(safe));
}

/** الصورة إن وُجدت، وإلا الحرف الأول. */
export function paintAvatar(element, url, letter) {
  element.textContent = paintPhoto(element, url) ? "" : letter;
}

/** كالسابقة، لكن الحرف يبقى حتى تُحمَّل الصورة فعلاً، فلا تظهر دائرة فارغة إن فشلت. آمنة للنداء مع كل رسم. */
export function paintLoadedAvatar(element, url, letter, createImage = () => new Image()) {
  const wanted = safeAvatarUrl(url) ?? "";
  if (element.dataset.photo !== wanted) {
    element.dataset.photo = wanted;
    paintPhoto(element, null);
    if (wanted) {
      const image = createImage();
      // تغيّرت الصورة أثناء التحميل: نتيجة السابقة تُهمل
      image.onload = () => { if (element.dataset.photo === wanted) paintAvatar(element, wanted, letter); };
      image.src = wanted;
    }
  }
  if (!element.classList.contains("has-photo")) element.textContent = letter;
}

/**
 * شاشة إكمال الحساب. onDone يستلم صف profiles المحفوظ.
 * كل خطوة تُنجز مرة واحدة، فإعادة المحاولة بعد فشل جزئي تكمل من حيث توقفت.
 */
export function initOnboarding({ onDone, onRetry }) {
  const $ = (id) => document.getElementById(id);
  const save = $("onboardingSave");
  const photo = $("onboardingPhoto");
  let account = null;
  let passwordDone = false;
  let avatarBlob = null;
  let avatarUrl = null;
  let preview = null;

  const showError = (text) => { $("onboardingError").textContent = text; };
  const paint = () => paintAvatar($("onboardingAvatar"), preview, ([...$("onboardingName").value.trim()][0] ?? "م").toUpperCase());

  function setPhoto(blob) {
    if (preview) URL.revokeObjectURL(preview);
    avatarBlob = blob;
    avatarUrl = null;
    preview = blob && URL.createObjectURL(blob);
    $("onboardingPhotoRemove").hidden = !blob;
    paint();
  }

  $("onboardingName").addEventListener("input", paint);
  $("onboardingRetry").addEventListener("click", onRetry);

  $("onboardingPhotoRemove").addEventListener("click", () => {
    photo.value = "";
    showError("");
    setPhoto(null);
    photo.focus();
  });

  photo.addEventListener("change", async () => {
    showError("");
    try {
      setPhoto(photo.files[0] ? await prepareAvatar(photo.files[0]) : null);
    } catch (error) {
      photo.value = "";
      setPhoto(null);
      showError(profileMessage(error));
    }
  });

  $("onboardingForm").addEventListener("submit", async (event) => {
    event.preventDefault();
    if (save.disabled || !account) return;
    const current = account;
    save.disabled = true;
    save.setAttribute("aria-busy", "true");
    save.textContent = "جارٍ الحفظ…";
    showError("");
    try {
      if (!passwordDone) {
        await createEmailAuth(current.client.auth).changePassword($("onboardingPassword").value).catch((error) => {
          // محاولة سابقة عيّنتها ثم فشلت خطوة لاحقة
          if (error.code !== "same_password") throw Object.assign(error, { isPassword: true });
        });
        passwordDone = true;
        showPassword();
      }
      if (avatarBlob && !avatarUrl) avatarUrl = await uploadAvatar(current.client, current.userId, avatarBlob);
      const row = await current.remote.completeOnboarding({
        ...cleanProfile({ name: $("onboardingName").value, bio: $("onboardingBio").value }), avatarUrl
      });
      if (current === account) onDone(row);
    } catch (error) {
      if (!error.isPassword) console.error("onboarding:", error.code ?? error.message);
      showError(error.isPassword ? authMessage(error) : profileMessage(error));
    } finally {
      save.disabled = false;
      save.removeAttribute("aria-busy");
      save.textContent = "حفظ ومتابعة";
    }
  });

  function showPassword() {
    $("onboardingPasswordRow").hidden = passwordDone;
    $("onboardingPassword").value = "";
  }

  function show(view, text = "") {
    $("onboardingForm").hidden = view !== "form";
    $("onboardingWait").hidden = view === "form";
    $("onboardingRetry").hidden = view !== "error";
    $("onboardingWaitText").textContent = text;
  }

  return {
    checking: () => show("wait", "جارٍ تجهيز حسابك…"),
    failed: () => show("error", "تعذّر التحقق من حسابك. تحقق من اتصالك ثم حاول مرة أخرى."),
    /** account: { userId, client, remote, hasPassword }. draft: ما كتبه المستخدم سابقاً. */
    open(nextAccount, draft) {
      show("form");
      if (account?.userId === nextAccount.userId) return;
      account = nextAccount;
      passwordDone = account.hasPassword;
      showPassword();
      $("onboardingName").value = draft.name;
      $("onboardingBio").value = draft.bio;
      photo.value = "";
      showError("");
      setPhoto(null);
    },
    close() {
      account = null;
      setPhoto(null);
      $("onboardingPassword").value = "";
    }
  };
}
