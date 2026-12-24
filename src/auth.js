import { authMessage, createEmailAuth } from "./lib/emailAuth.js";

/** يربط نماذج الدخول والخروج. تغيّر الجلسة نفسه يعالجه onAuthStateChange في inbox.js. */
export function initAuth({ auth, toast, getInbox }) {
  const $ = (id) => document.getElementById(id);
  const emailAuth = createEmailAuth(auth);
  let email = "";

  function showStep(step) {
    $("emailForm").hidden = step !== "email";
    $("codeForm").hidden = step !== "code";
    $("signOut").hidden = step !== "signedIn";
    $("authCode").value = "";
  }

  async function submit(button, action) {
    if (button.disabled) return;
    button.disabled = true;
    try {
      await action();
    } catch (error) {
      toast(authMessage(error));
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

  return { showSignedIn: () => showStep("signedIn"), showSignedOut: () => showStep("email") };
}
