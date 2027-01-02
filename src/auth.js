import { isUsername, normalizeUsername, usernameStatus } from "./lib/account.js";
import { dynamicText, HTML_EN, LANGUAGES } from "./lib/authText.js";
import { authMessage, checkNewPassword, createEmailAuth, isDeletePhrase, linkError, normalizeCode, readIdentifier } from "./lib/emailAuth.js";
import { cleanProfile } from "./lib/profileStore.js";

const LANGUAGE_KEY = "virmix_auth_language_v1";
const GUEST_KEY = "virmix_guest_v1";
const USERNAME_DELAY_MS = 400;
/** الخطوات داخل نافذة الدخول، ومعرّف عنصر كل منها. */
const STEPS = { welcome: "authWelcome", signIn: "credentialsForm", signUp: "signupForm", code: "codeForm" };
const SECRET_FIELDS = [
  "authPassword", "signupPassword", "signupConfirm", "currentPassword", "newPassword", "confirmPassword", "authCode", "deletePassword"
];

const codeError = (code) => Object.assign(new Error(code), { code });

/**
 * يربط شاشات الدخول والخروج. تغيّر الجلسة نفسه يعالجه onAuthStateChange في inbox.js.
 * phoneEnabled: هل فُعّل مزوّد الهاتف في Supabase؟ قبل الإجابة يُعرض البريد وحده.
 */
export function initAuth({ client, toast, getInbox, deleteAccount, phoneEnabled }) {
  const $ = (id) => document.getElementById(id);
  const emailAuth = createEmailAuth(client.auth);
  const screen = $("authScreen");
  const revealButtons = document.querySelectorAll("[data-reveal]");
  const signOutButtons = document.querySelectorAll("[data-sign-out]");
  /** النص العربي الأصلي لكل عنصر مترجم. */
  const arabic = new Map([...screen.querySelectorAll("[data-i18n]")].map(element => [element, element.textContent]));
  let language = LANGUAGES.includes(localStorage.getItem(LANGUAGE_KEY)) ? localStorage.getItem(LANGUAGE_KEY) : "ar";
  let step = "welcome";
  let signedIn = false;
  let phoneAllowed = false;
  /** سبب انتظار الرمز: signup أو recover. */
  let codeFor = null;
  let target = "";
  /** بيانات التسجيل حتى يؤكَّد الحساب، في الذاكرة فقط: { identifier, password, profile }. */
  let pending = null;
  let currentError = null;
  let resendTimer;
  /** { name, status } لآخر اسم مستخدم فُحص. status: checking، available، taken، format، unknown. */
  let username = { name: "", status: null };
  let usernameTimer;

  const ownLabel = (element) => language === "en" && arabic.has(element) ? HTML_EN[element.dataset.i18n] : arabic.get(element);
  const t = (key, values) => dynamicText(language, key, values);

  // رابط البريد الفاشل يعيد المستخدم إلى الموقع والخطأ في عنوان الصفحة
  const failedLink = linkError(location.hash);
  if (failedLink) history.replaceState(null, "", location.pathname + location.search);

  // ---------- اللغة ----------

  function applyLanguage() {
    screen.lang = language;
    screen.dir = language === "en" ? "ltr" : "rtl";
    for (const element of arabic.keys()) {
      if (element.getAttribute("aria-busy") !== "true") element.textContent = ownLabel(element);
    }
    for (const button of document.querySelectorAll("[data-language]")) {
      button.setAttribute("aria-pressed", String(button.dataset.language === language));
    }
    for (const label of document.querySelectorAll("[data-identifier-label]")) {
      label.textContent = t(phoneAllowed ? "identifierBoth" : "identifierEmail");
    }
    for (const button of revealButtons) reveal(button, $(button.dataset.reveal).type === "text");
    $("authStep").textContent = step === "signUp" ? t("step2") : step === "code" && codeFor === "signup" ? t("step3") : "";
    if (codeFor) $("codeNote").textContent = t(codeFor === "signup" ? "noteSignup" : "noteRecover");
    showError(currentError);
    showUsername();
    updateResend();
  }

  for (const button of document.querySelectorAll("[data-language]")) {
    button.addEventListener("click", () => {
      language = button.dataset.language;
      localStorage.setItem(LANGUAGE_KEY, language);
      applyLanguage();
    });
  }

  // ---------- الشاشات ----------

  function reveal(button, show) {
    $(button.dataset.reveal).type = show ? "text" : "password";
    // أزرار الإعدادات خارج نافذة الدخول تبقى عربية
    const label = screen.contains(button) ? language : "ar";
    const text = dynamicText(label, show ? "hide" : "show");
    // أيقونة داخل الحقل: الاسم لقارئ الشاشة، والشكل في settings.css
    if (button.dataset.revealName) button.setAttribute("aria-label", `${text} ${button.dataset.revealName}`);
    else button.textContent = text;
    button.setAttribute("aria-pressed", String(show));
  }

  function showError(error, field) {
    currentError = error;
    $("authError").textContent = error ? authMessage(error, language) : "";
    if (!error) $("authStatus").textContent = "";
    for (const input of screen.querySelectorAll("[aria-invalid]")) input.removeAttribute("aria-invalid");
    if (error && field) {
      $(field).setAttribute("aria-invalid", "true");
      $(field).focus();
    } else if (error) {
      // الرسالة تحت الزر، فقد تكون خارج الشاشة على الهاتف
      $("authError").scrollIntoView({ block: "nearest" });
    }
  }

  function clearSecrets() {
    // لا تبقى كلمة السر أو الرمز في الصفحة بعد انتهاء الحاجة إليهما
    for (const id of SECRET_FIELDS) $(id).value = "";
    for (const button of revealButtons) reveal(button, false);
  }

  function showStep(next) {
    step = next;
    for (const [name, id] of Object.entries(STEPS)) $(id).hidden = name !== step;
    $("authBack").hidden = step === "welcome";
    clearSecrets();
    currentError = null;
    applyLanguage();
    screen.scrollTop = 0;
    (step === "code" ? $("authCode") : screen.querySelector(`#${STEPS[step]} h2`)).focus();
  }

  function open(next = "welcome", error = null) {
    if (signedIn) return;
    if (!screen.open) screen.showModal();
    document.body.classList.add("auth-open");
    showStep(next);
    if (error) showError(error);
  }

  function goBack() {
    showStep(step === "code" ? (codeFor === "signup" && pending ? "signUp" : "signIn") : "welcome");
  }

  function continueAsGuest() {
    localStorage.setItem(GUEST_KEY, "1");
    screen.close();
  }

  screen.addEventListener("cancel", (e) => {
    e.preventDefault();
    if (step === "welcome") continueAsGuest();
    else goBack();
  });
  screen.addEventListener("close", () => {
    document.body.classList.remove("auth-open");
    clearTimeout(resendTimer);
    clearSecrets();
  });
  $("authBack").addEventListener("click", goBack);
  $("guestBtn").addEventListener("click", continueAsGuest);
  document.addEventListener("click", (e) => {
    const button = e.target.closest("[data-auth-open]");
    if (!button) return;
    e.preventDefault();
    open(button.dataset.authOpen);
  });

  /** يعطّل الزر ويعرض حالة العمل حتى ينتهي الطلب، فلا يتكرر بضغطات متتالية. */
  async function submit(button, action, onError = showError, busyText = "لحظة…") {
    if (button.disabled) return;
    const label = button.textContent;
    button.disabled = true;
    button.setAttribute("aria-busy", "true");
    button.textContent = busyText;
    onError(null);
    try {
      await action();
    } catch (error) {
      onError(error, error.field);
    } finally {
      button.disabled = false;
      button.removeAttribute("aria-busy");
      // نص الزر يعود بلغة الشاشة الحالية، ولو تغيّرت أثناء الانتظار
      button.textContent = ownLabel(button) ?? label;
      updateResend();
    }
  }

  // ---------- تسجيل الدخول ----------

  $("credentialsForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const identifier = $("authIdentifier").value;
    submit($("submitCredentials"), async () => {
      requireAllowed(identifier, "authIdentifier");
      try {
        await emailAuth.signIn(identifier, $("authPassword").value);
      } catch (error) {
        if (error.code === "email_not_confirmed" || error.code === "phone_not_confirmed") {
          pending = null;
          askForCode("signup", identifier);
        }
        throw error;
      }
    }, showError, t("busySignIn"));
  });

  $("forgotPassword").addEventListener("click", () => {
    const identifier = $("authIdentifier").value;
    submit($("forgotPassword"), async () => {
      requireAllowed(identifier, "authIdentifier");
      await emailAuth.sendCode(identifier);
      askForCode("recover", identifier);
    }, showError, t("busySend"));
  });

  /** يفحص صيغة البريد أو الرقم، ويرفض الرقم مبكراً إن لم يكن مزوّده مفعّلاً. */
  function requireAllowed(identifier, field) {
    try {
      if (readIdentifier(identifier).phone && !phoneAllowed) throw codeError("phone_provider_disabled");
    } catch (error) {
      throw Object.assign(error, { field });
    }
  }

  // ---------- إنشاء الحساب ----------

  function showUsername() {
    const text = { checking: "nameChecking", available: "nameAvailable", taken: "nameTaken", format: "nameFormat", unknown: "nameUnknown" };
    $("usernameStatus").textContent = username.status ? t(text[username.status]) : "";
    $("usernameStatus").dataset.status = username.status ?? "";
    $("usernameHint").hidden = Boolean(username.status);
  }

  /** إجابة وصلت بعد تغيير الاسم تُهمل. */
  async function checkUsername(name) {
    username = { name, status: "checking" };
    showUsername();
    const status = await usernameStatus(client, name);
    if (username.name === name) {
      username = { name, status };
      showUsername();
    }
    return status;
  }

  $("signupUsername").addEventListener("input", () => {
    clearTimeout(usernameTimer);
    const name = normalizeUsername($("signupUsername").value);
    username = { name, status: null };
    if (name && !isUsername(name)) username.status = "format";
    else if (name) {
      username.status = "checking";
      usernameTimer = setTimeout(checkUsername, USERNAME_DELAY_MS, name);
    }
    showUsername();
  });

  $("signupForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const identifier = $("signupIdentifier").value;
    const password = $("signupPassword").value;
    const confirmation = $("signupConfirm").value;
    submit($("submitSignup"), async () => {
      const invalid = (code, field) => { throw Object.assign(codeError(code), { field }); };
      const fullName = cleanProfile({ name: $("signupName").value }).name;
      const name = normalizeUsername($("signupUsername").value);
      // بترتيب الحقول، فيذهب التركيز إلى أول خطأ
      if (!fullName) invalid("missing_name", "signupName");
      if (!isUsername(name)) invalid("invalid_username", "signupUsername");
      requireAllowed(identifier, "signupIdentifier");
      const weak = checkNewPassword(password);
      if (weak) invalid(weak, "signupPassword");
      if (password !== confirmation) invalid("password_mismatch", "signupConfirm");
      if (!$("signupConsent").checked) invalid("missing_consent", "signupConsent");

      clearTimeout(usernameTimer);
      if (await checkUsername(name) === "taken") invalid("username_taken", "signupUsername");

      pending = {
        identifier: readIdentifier(identifier),
        password,
        profile: { full_name: fullName, username: name, terms_accepted_at: new Date().toISOString() }
      };
      if (!await emailAuth.signUp(identifier, password, confirmation, pending.profile)) askForCode("signup", identifier);
    }, showError, t("busySignUp"));
  });

  // ---------- الرمز ----------

  function askForCode(reason, identifier) {
    codeFor = reason;
    target = identifier.trim();
    $("codeTarget").textContent = target;
    showStep("code");
  }

  /** عدّاد زر إعادة الإرسال. يتوقف وحده عند الصفر أو مغادرة الخطوة. */
  function updateResend() {
    clearTimeout(resendTimer);
    const button = $("resendCode");
    if (button.getAttribute("aria-busy") === "true") return;
    const seconds = emailAuth.secondsUntilResend(target);
    button.disabled = seconds > 0;
    button.textContent = seconds > 0 ? t("resendIn", { n: seconds }) : ownLabel(button);
    if (seconds > 0 && screen.open && step === "code") resendTimer = setTimeout(updateResend, 1000);
  }

  $("codeForm").addEventListener("submit", (e) => {
    e.preventDefault();
    submit($("verifyCode"), async () => {
      const details = codeFor === "signup" ? pending : null;
      await emailAuth.verifyCode(target, $("authCode").value, codeFor);
      if (!details) return;
      await emailAuth.confirmSignup(details)
        .catch(() => toast("لم نتأكد من حفظ كلمة السر. إن لم تعمل لاحقاً فاستخدم \"نسيت كلمة السر؟\""));
    }, (error) => {
      showError(error, error && "authCode");
      if (error) $("authCode").select();
    }, t("busyVerify"));
  });

  // اللصق والتعبئة التلقائية من الرسالة يؤكدان مباشرة. الكتابة اليدوية تنتظر الزر
  let codeLength = 0;
  $("authCode").addEventListener("input", (e) => {
    const { value } = $("authCode");
    const filled = e.inputType === "insertFromPaste" || value.length - codeLength >= 6;
    codeLength = value.length;
    if (filled && normalizeCode(value)) $("codeForm").requestSubmit();
  });

  $("resendCode").addEventListener("click", () => {
    submit($("resendCode"), async () => {
      const sent = codeFor === "signup" ? await emailAuth.resendConfirmation(target) : await emailAuth.sendCode(target);
      if (!sent) return;
      $("authCode").value = "";
      $("authCode").focus();
      $("authStatus").textContent = t("resent");
    }, showError, t("busySend"));
  });

  // ---------- الإعدادات: كلمة السر والخروج والحذف ----------

  const PASSWORD_FIELDS = ["currentPassword", "newPassword", "confirmPassword"];

  function showCurrentPassword(asked) {
    $("currentPasswordRow").hidden = !asked;
    if (!asked) $("currentPassword").value = "";
  }
  const updateCurrentPassword = () => emailAuth.asksCurrentPassword().then(showCurrentPassword, () => {});

  $("passwordForm").addEventListener("submit", (e) => {
    e.preventDefault();
    submit($("savePassword"), async () => {
      if ($("newPassword").value !== $("confirmPassword").value) throw Object.assign(codeError("password_mismatch"), { field: "confirmPassword" });
      await emailAuth.replacePassword($("currentPassword").value, $("newPassword").value);
      for (const id of PASSWORD_FIELDS) $(id).value = "";
      await updateCurrentPassword();
      toast("تغيّرت كلمة السر");
    }, (error, field = "newPassword") => {
      $("newPasswordError").textContent = error ? authMessage(error) : "";
      for (const id of PASSWORD_FIELDS) $(id).removeAttribute("aria-invalid");
      if (!error) return;
      if (String(error.code).startsWith("current_password")) {
        // الجلسة تجاوزت مهلة الرمز والصفحة مفتوحة، أو الخادم طلبها
        showCurrentPassword(true);
        field = "currentPassword";
      }
      $(field).setAttribute("aria-invalid", "true");
      $(field).focus();
    }, "جارٍ الحفظ…");
  });

  for (const button of revealButtons) {
    button.addEventListener("click", () => reveal(button, $(button.dataset.reveal).type === "password"));
  }

  for (const button of signOutButtons) {
    button.addEventListener("click", () => {
      const inbox = getInbox();
      const unsent = inbox?.listPending().length ?? 0;
      if (unsent && !confirm(`لديك ${unsent} من الرسائل لم تُرسل وستُحذف عند الخروج. منشوراتك لن تتأثر. هل تريد المتابعة؟`)) return;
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

  // ---------- الجلسة ----------

  function showAccount(active) {
    signedIn = active;
    $("accountCard").hidden = !active;
    $("accountSignedOut").hidden = active;
    $("inboxSignedOut").hidden = active;
    $("deleteAccountBtn").hidden = !active;
    $("deleteAccountSignedOut").hidden = active;
    deleteDialog.close();
    for (const button of signOutButtons) button.hidden = !active;
    clearSecrets();
    updateCurrentPassword();
  }

  phoneEnabled().then((enabled) => {
    phoneAllowed = enabled;
    applyLanguage();
  }, () => {});
  applyLanguage();

  let first = true;
  return {
    /** يعيد بيانات التسجيل الذي اكتمل للتو في هذه الصفحة، أو null إذا كان الداخل حساباً آخر. */
    showSignedIn(user) {
      const { email, phone } = pending?.identifier ?? {};
      const same = email ? email.toLowerCase() === user.email?.toLowerCase() : Boolean(phone) && phone === `+${user.phone}`;
      const signup = same && codeFor !== "recover" ? pending.profile : null;
      if (codeFor === "recover") toast("تم الدخول. غيّر كلمة السر من \"الإعدادات\"");
      pending = null;
      codeFor = null;
      first = false;
      for (const id of ["credentialsForm", "signupForm"]) $(id).reset();
      username = { name: "", status: null };
      showAccount(true);
      screen.close();
      return signup;
    },
    showSignedOut() {
      showAccount(false);
      if (failedLink && first) open("signIn", failedLink);
      // أول زيارة فقط، إلا إذا بدأ الزائر الكتابة قبل التحميل
      else if (first && !localStorage.getItem(GUEST_KEY) && document.activeElement === document.body) open();
      first = false;
    }
  };
}
