import { prepareAvatar, prepareCover } from "./lib/avatar.js";
import { paintAvatar, paintCover, profileMessage } from "./onboarding.js";

const SAVE_TIMEOUT_MS = 30000;
const TEXT = {
  avatar: { title: "الصورة الشخصية", note: "تُقص مربعة من الوسط، وتظهر دائرية. يستطيع فتحها من يملك رابطها.", saved: "تغيّرت صورتك", removed: "أُزيلت صورتك" },
  cover: { title: "صورة الغلاف", note: "يُحفظ في حسابك ويظهر على كل أجهزتك. يستطيع فتحه من يملك رابطه.", guestNote: "أنت غير مسجّل، فيُحفظ الغلاف على هذا الجهاز فقط ولا يُنقل إلى حسابك.", saved: "تغيّر الغلاف", removed: "أُزيل الغلاف" }
};

/**
 * زرا الصورة والغلاف ونافذة المعاينة. لا يُحفظ شيء قبل ضغط "حفظ".
 * actions: { avatar, cover } ولكل منهما save(blob) وremove().
 */
export function initProfilePhotos({ actions, toast }) {
  const $ = (id) => document.getElementById(id);
  const dialog = $("photoDialog");
  const save = $("photoSave");
  const input = $("photoInput");
  let kind = "avatar";
  let blob = null;
  let preview = null;
  let busy = false;
  let signedIn = false;
  // قراءة ملف قديم انتهت بعد اختيار غيره أو إغلاق النافذة تُهمل
  let turn = 0;

  const showError = (error) => { $("photoError").textContent = error ? profileMessage(error) : ""; };

  function setPreview(next) {
    if (preview) URL.revokeObjectURL(preview);
    blob = next;
    preview = next && URL.createObjectURL(next);
    if (kind === "cover") paintCover($("photoPreview"), preview);
    else paintAvatar($("photoPreview"), preview, "");
    save.disabled = !next;
  }

  function setBusy(active, text) {
    busy = active;
    for (const button of [$("photoCancel"), $("photoAnother")]) button.disabled = active;
    save.disabled = active || !blob;
    save.toggleAttribute("aria-busy", active);
    if (active) save.setAttribute("aria-busy", "true");
    save.textContent = active ? text : "حفظ";
    $("photoPreview").classList.toggle("loading", active);
  }

  async function choose(file) {
    const mine = ++turn;
    showError(null);
    setPreview(null);
    $("photoTitle").textContent = TEXT[kind].title;
    $("photoNote").textContent = (!signedIn && TEXT[kind].guestNote) || TEXT[kind].note;
    $("photoPreview").className = kind === "cover" ? "cover photo-preview" : "avatar photo-preview";
    if (!dialog.open) dialog.showModal();
    setBusy(true, "جارٍ التجهيز…");
    let next = null;
    try {
      next = await (kind === "cover" ? prepareCover(file) : prepareAvatar(file));
    } catch (error) {
      if (mine === turn) showError(error);
    }
    if (mine !== turn) return;
    setPreview(next);
    setBusy(false);
    (next ? save : $("photoAnother")).focus();
  }

  for (const button of document.querySelectorAll("[data-photo-pick]")) {
    button.addEventListener("click", () => {
      kind = button.dataset.photoPick;
      input.click();
    });
  }
  $("photoAnother").addEventListener("click", () => input.click());
  input.addEventListener("change", () => {
    const [file] = input.files;
    input.value = ""; // يسمح باختيار الملف نفسه مرة أخرى
    if (file) choose(file);
  });

  save.addEventListener("click", async () => {
    if (busy || !blob) return;
    const mine = turn;
    const current = kind;
    showError(null);
    setBusy(true, "جارٍ الحفظ…");
    try {
      await withTimeout(actions[current].save(blob));
      if (mine !== turn) return;
      setBusy(false);
      dialog.close();
      toast(TEXT[current].saved);
    } catch (error) {
      console.error("photo:", error.code ?? error.message, error.cause?.status ?? "", error.cause?.code ?? error.cause?.message ?? "");
      if (mine !== turn) return;
      setBusy(false);
      showError(error);
    }
  });

  for (const button of document.querySelectorAll("[data-photo-remove]")) {
    button.addEventListener("click", async () => {
      if (button.disabled) return;
      button.disabled = true;
      try {
        await withTimeout(actions[button.dataset.photoRemove].remove());
        toast(TEXT[button.dataset.photoRemove].removed);
      } catch (error) {
        toast(profileMessage(error));
      } finally {
        button.disabled = false;
      }
    });
  }

  $("photoCancel").addEventListener("click", () => dialog.close());
  dialog.addEventListener("cancel", (e) => { if (busy) e.preventDefault(); });
  dialog.addEventListener("close", () => {
    turn++;
    setPreview(null);
    setBusy(false);
  });

  return {
    /** عند تبديل الحساب أو الخروج. */
    close: () => dialog.close(),
    /** يضبط تسمية الزرين وأيقونتيهما: إضافة أو تعديل. */
    render({ avatar, cover, canEditAvatar }) {
      signedIn = canEditAvatar;
      for (const [name, exists, label] of [["avatar", avatar, "الصورة الشخصية"], ["cover", cover, "صورة الغلاف"]]) {
        const button = document.querySelector(`.photo-btn[data-photo-pick="${name}"]`);
        button.classList.toggle("editing", Boolean(exists));
        button.setAttribute("aria-label", `${exists ? "تعديل" : "إضافة"} ${label}`);
        button.title = button.getAttribute("aria-label");
        document.querySelector(`[data-photo-remove="${name}"]`).hidden = !exists || (name === "avatar" && !canEditAvatar);
      }
      document.querySelector('.photo-btn[data-photo-pick="avatar"]').hidden = !canEditAvatar;
    }
  };
}

function withTimeout(promise) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(Object.assign(new Error("photo_timeout"), { code: "photo_timeout" })), SAVE_TIMEOUT_MS);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}
