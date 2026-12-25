import { authMessage, createEmailAuth, isDeletePhrase, linkError } from "./lib/emailAuth.js";

const CODE_NOTES = {
  signup: "إن وصلك رابط بدل الرمز، فافتحه من هذا المتصفح. وإن كان للبريد حساب سابق فلن تصلك رسالة، فارجع وسجّل الدخول.",
  recover: "إن وصلك رابط بدل الرمز، فافتحه من هذا المتصفح. بعد الدخول غيّر كلمة السر من \"حسابي\"."
};

/** يربط نماذج الدخول والخروج. تغيّر الجلسة نفسه يعالجه onAuthStateChange في inbox.js. */
export function initAuth({ auth, toast, getInbox, deleteAccount }) {
  const $ = (id) => document.getElementById(id);
  const emailAuth = createEmailAuth(auth);
  const revealButtons = document.querySelectorAll("[data-reveal]");
  const signOutButtons = document.querySelectorAll("[data-sign-out]");
  let mode = "signIn";
  /** سبب انتظار الرمز: signup أو recover. */
  let codeFor = null;
  let email = "";

  // رابط البريد الفاشل يعيد المستخدم إلى الموقع والخطأ في عنوان الصفحة
  const failedLink = linkError(location.hash);
  if (failedLink) history.replaceState(null, "", location.pathname + location.search);

  function reveal(button, show) {
    $(button.dataset.reveal).type = show ? "text" : "password";
    button.textContent = show ? "إخفاء" : "إظهار";
    button.setAttribute("aria-pressed", String(show));
  }

  const showError = (error) => { $("authError").textContent = error ? authMessage(error) : ""; };

  function showStep(step) {
    $("credentialsForm").hidden = step !== "credentials";
    $("codeForm").hidden = step !== "code";
    $("accountCard").hidden = step !== "signedIn";
    $("deleteAccountBtn").hidden = step !== "signedIn";
    $("deleteAccountSignedOut").hidden = step === "signedIn";
    $("deleteAccountDialog").close();
    for (const button of signOutButtons) button.hidden = step !== "signedIn";
    // لا تبقى كلمة السر أو الرمز في الصفحة بعد انتهاء الحاجة إليهما
    for (const id of ["authPassword", "newPassword", "authCode", "deletePassword"]) $(id).value = "";
    for (const button of revealButtons) reveal(button, false);
    showError(null);
  }

  function setMode(next) {
    mode = next;
    const signUp = mode === "signUp";
    for (const [id, active] of [["modeSignIn", !signUp], ["modeSignUp", signUp]]) {
      $(id).classList.toggle("active", active);
      $(id).setAttribute("aria-pressed", String(active));
    }
    $("submitCredentials").textContent = signUp ? "إنشاء الحساب" : "دخول";
    $("authPassword").autocomplete = signUp ? "new-password" : "current-password";
    $("passwordHint").hidden = !signUp;
    $("forgotPassword").hidden = signUp;
    showError(null);
  }

  function askForCode(reason) {
    codeFor = reason;
    email = $("authEmail").value.trim();
    $("codeTarget").textContent = email;
    $("codeNote").textContent = CODE_NOTES[reason];
    showStep("code");
    $("authCode").focus();
  }

  async function submit(button, action, onError = showError) {
    if (button.disabled) return;
    button.disabled = true;
    onError(null);
    try {
      await action();
    } catch (error) {
      onError(error);
    } finally {
      button.disabled = false;
    }
  }

  $("modeSignIn").addEventListener("click", () => setMode("signIn"));
  $("modeSignUp").addEventListener("click", () => setMode("signUp"));

  $("credentialsForm").addEventListener("submit", (e) => {
    e.preventDefault();
    submit($("submitCredentials"), async () => {
      const password = $("authPassword").value;
      if (mode === "signUp") {
        if (!await emailAuth.signUp($("authEmail").value, password)) askForCode("signup");
        return;
      }
      try {
        await emailAuth.signIn($("authEmail").value, password);
      } catch (error) {
        if (error.code === "email_not_confirmed") askForCode("signup");
        throw error;
      }
    });
  });

  $("forgotPassword").addEventListener("click", () => {
    submit($("forgotPassword"), async () => {
      await emailAuth.sendCode($("authEmail").value);
      askForCode("recover");
    });
  });

  $("codeForm").addEventListener("submit", (e) => {
    e.preventDefault();
    submit($("verifyCode"), () => emailAuth.verifyCode(email, $("authCode").value));
  });

  $("resendCode").addEventListener("click", () => {
    submit($("resendCode"), async () => {
      if (codeFor === "signup") await emailAuth.resendConfirmation(email);
      else await emailAuth.sendCode(email);
      $("authCode").value = "";
      $("authCode").focus();
      toast("أرسلنا رسالة جديدة. الرمز السابق لم يعد صالحاً");
    });
  });

  $("changeEmail").addEventListener("click", () => showStep("credentials"));

  $("passwordForm").addEventListener("submit", (e) => {
    e.preventDefault();
    submit($("savePassword"), async () => {
      await emailAuth.changePassword($("newPassword").value);
      $("newPassword").value = "";
      toast("تغيّرت كلمة السر");
    }, (error) => { $("newPasswordError").textContent = error ? authMessage(error) : ""; });
  });

  for (const button of revealButtons) {
    button.addEventListener("click", () => reveal(button, $(button.dataset.reveal).type === "password"));
  }

  for (const button of signOutButtons) {
    button.addEventListener("click", () => {
      const inbox = getInbox();
      const pending = inbox?.listPending().length ?? 0;
      if (pending && !confirm(`لديك ${pending} من الرسائل لم تُرسل وستُحذف عند الخروج. منشوراتك لن تتأثر. هل تريد المتابعة؟`)) return;
      submit(button, async () => {
        await emailAuth.signOut();
        // نسخة الرسائل فقط، كي لا تبقى على جهاز مشترك. المنشورات والملف لا يُمسّان
        inbox?.clearLocal();
        toast("تم تسجيل الخروج");
      }, (error) => { if (error) toast(authMessage(error)); });
    });
  }

  const deleteDialog = $("deleteAccountDialog");
  const showDeleteError = (error) => { $("deleteError").textContent = error ? authMessage(error) : ""; };
  const updateDelete = () => {
    $("deleteNow").disabled = !$("deletePassword").value || !isDeletePhrase($("deletePhrase").value);
  };
  $("deleteAccountBtn").addEventListener("click", () => {
    $("deleteAccountForm").reset();
    showDeleteError(null);
    updateDelete();
    deleteDialog.showModal();
  });
  $("deleteAccountForm").addEventListener("input", updateDelete);
  $("deleteCancel").addEventListener("click", () => deleteDialog.close());
  deleteDialog.addEventListener("close", () => { $("deletePassword").value = ""; });
  $("deleteAccountForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const inbox = getInbox();
    submit($("deleteNow"), async () => {
      await emailAuth.deleteAccount(
        { password: $("deletePassword").value, phrase: $("deletePhrase").value }, deleteAccount
      );
      inbox?.clearLocal();
      deleteDialog.close();
      toast("حُذف حسابك نهائياً");
    }, showDeleteError);
  });

  let first = true;
  return {
    showSignedIn() {
      showStep("signedIn");
      if (codeFor === "recover") toast("تم الدخول. غيّر كلمة السر من \"حسابي\"");
      codeFor = null;
    },
    showSignedOut() {
      setMode("signIn");
      showStep("credentials");
      if (first) showError(failedLink);
      first = false;
    }
  };
}
