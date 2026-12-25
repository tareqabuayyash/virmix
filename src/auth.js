import { authMessage, createEmailAuth, linkError } from "./lib/emailAuth.js";

/** يربط نماذج الدخول والخروج. تغيّر الجلسة نفسه يعالجه onAuthStateChange في inbox.js. */
export function initAuth({ auth, toast, getInbox }) {
  const $ = (id) => document.getElementById(id);
  const emailAuth = createEmailAuth(auth);
  let email = "";

  // رابط البريد الفاشل يعيد المستخدم إلى الموقع والخطأ في عنوان الصفحة
  const failedLink = linkError(location.hash);
  if (failedLink) history.replaceState(null, "", location.pathname + location.search);

  const showError = (error) => { $("authError").textContent = error ? authMessage(error) : ""; };

  function showStep(step) {
    $("emailForm").hidden = step !== "email";
    $("codeForm").hidden = step !== "code";
    $("signOut").hidden = step !== "signedIn";
    $("authCode").value = "";
    showError(null);
  }

  async function submit(button, action) {
    if (button.disabled) return;
    button.disabled = true;
    showError(null);
    try {
      await action();
    } catch (error) {
      showError(error);
      // نماذج الدخول مخفية عند تسجيل الخروج، فيظهر خطؤه في التنبيه
      if (button === $("signOut")) toast(authMessage(error));
    } finally {
      button.disabled = false;
    }
  }

  $("emailForm").addEventListener("submit", (e) => {
    e.preventDefault();
    submit($("sendCode"), async () => {
      email = await emailAuth.sendCode($("authEmail").value);
      $("codeTarget").textContent = email;
      showStep("code");
      $("authCode").focus();
    });
  });

  $("codeForm").addEventListener("submit", (e) => {
    e.preventDefault();
    submit($("verifyCode"), () => emailAuth.verifyCode(email, $("authCode").value));
  });

  $("resendCode").addEventListener("click", () => {
    submit($("resendCode"), async () => {
      await emailAuth.sendCode(email);
      $("authCode").value = "";
      $("authCode").focus();
      toast("أرسلنا رمزاً جديداً. الرمز السابق لم يعد صالحاً");
    });
  });

  $("changeEmail").addEventListener("click", () => showStep("email"));

  $("signOut").addEventListener("click", () => {
    const inbox = getInbox();
    const pending = inbox?.listPending().length ?? 0;
    if (pending && !confirm(`لديك ${pending} من الرسائل لم تُرسل وستُحذف عند الخروج. هل تريد المتابعة؟`)) return;
    submit($("signOut"), async () => {
      await emailAuth.signOut();
      // كي لا تبقى الرسائل على جهاز مشترك
      inbox?.clearLocal();
    });
  });

  let first = true;
  return {
    showSignedIn: () => showStep("signedIn"),
    showSignedOut() {
      showStep("email");
      if (first) showError(failedLink);
      first = false;
    }
  };
}
