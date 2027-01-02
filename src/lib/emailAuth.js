// الدخول بالبريد (أو الهاتف إن فُعّل في Supabase) وكلمة السر، مع رمز لتأكيد الحساب ولمن نسي كلمة السر.
// كلمة السر تُمرَّر إلى Supabase Auth مباشرة، ولا تُحفظ أو تُسجَّل هنا.
const TIMEOUT_MS = 15000;
// المدة الافتراضية في Supabase (Email OTP Expiration)
const CODE_LIFETIME_MS = 60 * 60 * 1000;
// أقل فاصل بين رسالتين للبريد نفسه في Supabase
const RESEND_AFTER_MS = 60 * 1000;
/** المهلة بعد الدخول برمز لتعيين كلمة جديدة دون الحالية. */
const CODE_ENTRY_MS = 60 * 60 * 1000;
export const MIN_PASSWORD = 8;
// حد خوارزمية bcrypt التي يستخدمها Supabase. الحرف العربي بايتان
const MAX_PASSWORD_BYTES = 72;

const ERRORS = {
  invalid_email: "اكتب بريداً إلكترونياً صحيحاً",
  invalid_phone: "اكتب رقم الهاتف مع رمز الدولة، مثل ‎+970591234567",
  phone_provider_disabled: "رقم الهاتف غير متاح حالياً. استخدم بريدك الإلكتروني",
  missing_name: "اكتب اسمك الكامل",
  invalid_username: "اسم المستخدم من 3 إلى 20 حرفاً إنجليزياً أو رقماً أو _، ويبدأ بحرف",
  username_taken: "اسم المستخدم غير متاح. جرّب غيره",
  missing_consent: "وافق على الشروط وسياسة الخصوصية للمتابعة",
  missing_password: "اكتب كلمة السر",
  short_password: `كلمة السر يجب ألا تقل عن ${MIN_PASSWORD} أحرف`,
  password_mismatch: "كلمتا السر غير متطابقتين",
  long_password: "كلمة السر طويلة جداً",
  invalid_credentials: "بيانات الدخول أو كلمة السر غير صحيحة",
  email_not_confirmed: "أكّد بريدك أولاً. أدخل الرمز الذي وصلك أو اطلب رسالة جديدة",
  phone_not_confirmed: "أكّد رقمك أولاً. أدخل الرمز الذي وصلك أو اطلب رمزاً جديداً",
  phone_exists: "لهذا الرقم حساب. سجّل الدخول بدلاً من ذلك",
  sms_send_failed: "تعذّر إرسال الرسالة النصية الآن. حاول بعد دقائق أو استخدم بريدك",
  over_sms_send_rate_limit: "أُرسلت رسالة قبل قليل. انتظر حتى ينتهي العدّاد ثم أعد الإرسال",
  user_already_exists: "لهذا البريد حساب. سجّل الدخول بدلاً من ذلك",
  email_exists: "لهذا البريد حساب. سجّل الدخول بدلاً من ذلك",
  weak_password: "كلمة السر ضعيفة أو مسرّبة سابقاً. اختر كلمة أقوى",
  same_password: "كلمة السر الجديدة مطابقة للحالية",
  current_password_required: "اكتب كلمة السر الحالية",
  current_password_invalid: "كلمة السر الحالية غير صحيحة",
  reauthentication_needed: "سجّل الخروج ثم ادخل من جديد لتغيير كلمة السر",
  invalid_code: "اكتب الرمز المكوّن من أرقام كما وصلك",
  code_mismatch: "الرمز غير مطابق. تأكد من أنه آخر رمز وصلك",
  code_expired: "انتهت صلاحية الرمز. اطلب رمزاً جديداً",
  link_expired: "انتهت صلاحية الرابط أو سبق استخدامه. سجّل الدخول لطلب رسالة جديدة",
  link_invalid: "تعذّر الدخول من هذا الرابط. سجّل الدخول لطلب رسالة جديدة",
  over_email_send_rate_limit: "أُرسلت رسالة قبل قليل. انتظر حتى ينتهي العدّاد ثم أعد الإرسال",
  send_failed: "تعذّر إرسال الرسالة من الخادم، فلن يصلك رمز. أعد المحاولة، وإن تكرر الخطأ فحاول لاحقاً",
  send_limit: "بلغ الخادم حد الرسائل المسموح حالياً، فلن يصلك رمز. أعد المحاولة بعد قليل",
  server_failed: "حدث خطأ في الخادم ولم يكتمل الطلب. أعد المحاولة",
  offline: "لا يوجد اتصال بالإنترنت",
  timeout: "تأخر الرد. تحقق من اتصالك ثم حاول مرة أخرى",
  over_request_rate_limit: "محاولات كثيرة، انتظر قليلاً ثم حاول مجدداً",
  signup_disabled: "إنشاء الحسابات مغلق حالياً",
  otp_disabled: "لا يوجد حساب بهذا البريد",
  email_address_invalid: "هذا البريد غير مقبول. استخدم بريداً آخر",
  email_address_not_authorized: "لا يمكن الإرسال إلى هذا البريد حالياً",
  delete_confirmation: "اكتب عبارة التأكيد كما هي",
  reauthentication_required: "انتهت مهلة التأكيد. أعد كتابة كلمة السر",
  images_failed: "تعذّر حذف صورك، فلم نحذف حسابك. قد يكون بعضها حُذف. تحقق من الاتصال ثم أعد المحاولة",
  account_kept: "حُذفت صورك، لكن حسابك لم يُحذف بعد. أعد المحاولة لإكمال الحذف، أو راسلنا من صفحة حذف الحساب",
  account_unknown: "انقطع الاتصال قبل تأكيد الحذف. أعد المحاولة: إن رُفضت كلمة السر فقد اكتمل الحذف",
  delete_failed: "تعذّر تأكيد حذف الحساب. حاول لاحقاً أو راسلنا من صفحة حذف الحساب",
  user_banned: "هذا الحساب موقوف"
};

const ERRORS_EN = {
  invalid_email: "Enter a valid email address",
  invalid_phone: "Enter the phone number with its country code, like +970591234567",
  phone_provider_disabled: "Phone numbers aren't available yet. Use your email",
  missing_name: "Enter your full name",
  invalid_username: "Usernames are 3 to 20 English letters, numbers or _, starting with a letter",
  username_taken: "Username is not available. Try another",
  missing_consent: "Accept the Terms and Privacy Policy to continue",
  missing_password: "Enter your password",
  short_password: `Password must be at least ${MIN_PASSWORD} characters`,
  password_mismatch: "Passwords don't match",
  long_password: "Password is too long",
  invalid_credentials: "Incorrect sign-in details or password",
  email_not_confirmed: "Confirm your email first. Enter the code you received or request a new one",
  phone_not_confirmed: "Confirm your number first. Enter the code you received or request a new one",
  phone_exists: "This number already has an account. Sign in instead",
  sms_send_failed: "Couldn't send the text message. Try again in a few minutes or use your email",
  over_sms_send_rate_limit: "A message was just sent. Wait for the timer, then resend",
  user_already_exists: "This email already has an account. Sign in instead",
  email_exists: "This email already has an account. Sign in instead",
  weak_password: "This password is weak or has been leaked. Choose a stronger one",
  invalid_code: "Enter the numeric code exactly as you received it",
  code_mismatch: "That code doesn't match. Use the latest one you received",
  code_expired: "The code has expired. Request a new one",
  link_expired: "The link has expired or was already used. Sign in to get a new message",
  link_invalid: "Couldn't sign in with this link. Sign in to get a new message",
  over_email_send_rate_limit: "A message was just sent. Wait for the timer, then resend",
  send_failed: "The server couldn't send the message, so no code is coming. Try again, or later if this keeps happening",
  send_limit: "The server reached its message limit, so no code is coming. Try again shortly",
  server_failed: "Something went wrong on the server. Try again",
  offline: "You're offline",
  timeout: "This is taking too long. Check your connection and try again",
  over_request_rate_limit: "Too many attempts. Wait a moment and try again",
  signup_disabled: "New accounts are closed right now",
  otp_disabled: "No account found",
  email_address_invalid: "This email isn't accepted. Use another one",
  email_address_not_authorized: "We can't send to this email right now",
  user_banned: "This account is suspended"
};

export const authMessage = (error, language = "ar") => language === "en"
  ? ERRORS_EN[error?.code] ?? "Couldn't connect. Try again"
  : ERRORS[error?.code] ?? "تعذّر الاتصال، حاول مرة أخرى";

const toLatinDigits = (text) => text
  .replace(/[٠-٩]/g, d => d.charCodeAt(0) - 0x0660)
  .replace(/[۰-۹]/g, d => d.charCodeAt(0) - 0x06f0);

/** يعيد { email } أو { phone } بصيغة E.164، كما يستلمها Supabase. */
export function readIdentifier(input) {
  const text = toLatinDigits(input.trim());
  if (/^[+\d][\d\s()\u200e\u200f-]*$/.test(text)) {
    const phone = text.replace(/[^\d+]/g, "").replace(/^00/, "+");
    if (!/^\+[1-9]\d{7,14}$/.test(phone)) throw codeError("invalid_phone");
    return { phone };
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text)) throw codeError("invalid_email");
  return { email: text };
}

/** يقبل الأرقام العربية والمسافات، مثل "١٢٣ ٤٥٦". يعيد null إذا لم يكن رمزاً. */
export function normalizeCode(input) {
  const code = toLatinDigits(input).replace(/[\s\u200e\u200f-]/g, "");
  return /^\d{6,10}$/.test(code) ? code : null;
}

/** يعيد خطأ رابط البريد من عنوان الصفحة (#error_code=...)، أو null. */
export function linkError(hash) {
  const params = new URLSearchParams(hash.replace(/^#/, ""));
  if (!params.has("error") && !params.has("error_code")) return null;
  return codeError(params.get("error_code") === "otp_expired" ? "link_expired" : "link_invalid");
}

export function checkNewPassword(password) {
  if ([...password].length < MIN_PASSWORD) return "short_password";
  if (new TextEncoder().encode(password).length > MAX_PASSWORD_BYTES) return "long_password";
  return null;
}

// Supabase لا يخبر المتصفح هل للحساب كلمة سر، فنسجّل ذلك في user_metadata. علامة للواجهة فقط، لا للصلاحيات.
const PASSWORD_SET = { password_set: true };

/** الدخول الحالي بكلمة سر، أو سبق تعيينها. حسابات الرمز وحده تعيد false. */
export function hasPassword(session) {
  return session.user.user_metadata?.password_set === true || signInMethods(session).some(({ method }) => method === "password");
}

/** كيف بدأت الجلسة ومتى: [{ method, timestamp }] من رمز الدخول. */
function signInMethods(session) {
  try {
    const payload = session.access_token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    return JSON.parse(atob(payload)).amr ?? [];
  } catch { return []; }
}

/**
 * هل يُطلب من صاحب الجلسة كلمته الحالية قبل تغييرها؟ لا، لمن لا كلمة له، ولا لمن دخل برمز قبل قليل لأنه نسيها.
 * Supabase يعفي جلسة الرمز ما دامت مفتوحة، ولو بقيت شهوراً، لذلك تُحسب المدة هنا.
 */
export function needsCurrentPassword(session, now = Date.now()) {
  const byCode = signInMethods(session).some(({ method, timestamp }) =>
    ["otp", "magiclink", "recovery"].includes(method) && now - timestamp * 1000 < CODE_ENTRY_MS);
  return hasPassword(session) && !byCode;
}

export const isDeletePhrase = (text) => text.trim().replace(/\s+/g, " ") === "حذف حسابي";

export function createEmailAuth(auth, now = Date.now) {
  /** آخر رسالة لكل بريد أو رقم: { sentAt, nextAt }. الرجوع أو تبديل النموذج لا يصفّر الانتظار. */
  const sends = new Map();
  const lastSend = (email) => sends.get(email.trim().toLowerCase());
  const holdFor = (email, ms, sentAt = now()) => sends.set(email.trim().toLowerCase(), { sentAt, nextAt: now() + ms });

  /** الثواني الباقية قبل السماح بإرسال جديد إلى البريد نفسه. */
  function secondsUntilResend(emailInput) {
    let key = emailInput;
    try { key = read(emailInput).key; } catch { /* نص غير مكتمل: لا انتظار عليه */ }
    return Math.max(0, Math.ceil(((lastSend(key)?.nextAt ?? 0) - now()) / 1000));
  }

  /** إرسال واحد في كل فترة انتظار. يعيد false إذا كانت الرسالة السابقة ما زالت حديثة. */
  async function sendOnce(email, request) {
    if (secondsUntilResend(email) > 0) return false;
    try {
      await run(request());
    } catch (error) {
      if (error.code === "over_email_send_rate_limit" || error.code === "over_sms_send_rate_limit") {
        // "…you can only request this after 43 seconds."
        const seconds = Number(/after (\d+) second/.exec(error.message)?.[1]);
        // دون مدة: حد المشروع كله لا حد هذا البريد. لم تُرسل رسالة، فلا عدّاد يوهم بها
        if (!seconds) throw codeError("send_limit");
        holdFor(email, seconds * 1000, lastSend(email)?.sentAt);
      }
      // supabase-js يحذف رمز الخطأ من 5xx، فلا يميّز فشل الإرسال من غيره إلا النص: "Error sending confirmation email"
      if (error.status >= 500 && !ERRORS[error.code]) throw codeError(/^error sending /i.test(error.message) ? "send_failed" : "server_failed");
      throw error;
    }
    holdFor(email, RESEND_AFTER_MS);
    return true;
  }

  function requireNew(password) {
    const problem = checkNewPassword(password);
    if (problem) throw codeError(problem);
  }

  /** المفتاح الذي يُحسب عليه الانتظار، ثم الوجهة نفسها. */
  const read = (input) => {
    const target = readIdentifier(input);
    return { target, key: target.email ?? target.phone };
  };

  async function signIn(identifier, password) {
    const { target } = read(identifier);
    // لا يُفحص الطول هنا: قد تكون كلمة السر أقدم من الحد الحالي
    if (!password) throw codeError("missing_password");
    await run(auth.signInWithPassword({ ...target, password }));
  }

  /**
   * profile: { full_name, username, ... } تُحفظ في user_metadata إلى أن يؤكَّد الحساب.
   * يعيد true إذا بدأت الجلسة فوراً، وfalse إذا كان التأكيد مطلوباً.
   */
  async function signUp(identifier, password, confirmation, profile = {}) {
    const { target, key } = read(identifier);
    requireNew(password);
    if (password !== confirmation) throw codeError("password_mismatch");
    let data;
    const sent = await sendOnce(key, async () => {
      const result = await auth.signUp({ ...target, password, options: { data: { ...profile, ...PASSWORD_SET } } });
      data = result.data;
      return result;
    });
    if (!sent) return false;
    return Boolean(data?.session);
  }

  /**
   * بعد تأكيد الرمز. Supabase يتجاهل بيانات التسجيل المتكرر لحساب غير مؤكد، فتبقى كلمة سر أول من سجّل البريد
   * ولو كان غير صاحبه. من أثبت ملكية البريد الآن هو من تُعتمد كلمته وبياناته.
   */
  async function confirmSignup({ password, profile }) {
    const data = { ...profile, ...PASSWORD_SET };
    try {
      await run(auth.updateUser({ password, data }));
    } catch (error) {
      if (error.code !== "same_password") throw error;
      await run(auth.updateUser({ data }));
    }
  }

  async function resendConfirmation(identifier) {
    const { target, key } = read(identifier);
    return sendOnce(key, () => auth.resend({ type: target.phone ? "sms" : "signup", ...target }));
  }

  /** لمن نسي كلمة السر. لا ينشئ حساباً جديداً. */
  async function sendCode(identifier) {
    const { target, key } = read(identifier);
    return sendOnce(key, () => auth.signInWithOtp({ ...target, options: { shouldCreateUser: false } }));
  }

  /** reason: signup لتأكيد حساب جديد، أو recover لمن نسي كلمة السر. */
  async function verifyCode(identifier, input, reason) {
    const { target, key } = read(identifier);
    const token = normalizeCode(input);
    if (!token) throw codeError("invalid_code");
    // النوع email يشمل الحالتين في Supabase الحالي، وsignup احتياط لتأكيد الحساب الجديد فقط
    const types = target.phone ? ["sms"] : reason === "signup" ? ["email", "signup"] : ["email"];
    for (const type of types) {
      try {
        return await run(auth.verifyOtp({ ...target, token, type }));
      } catch (error) {
        if (error.code !== "otp_expired") throw error;
      }
    }
    // Supabase يعيد otp_expired للرمز الخاطئ والمنتهي معاً، فنميّز بينهما بوقت الإرسال
    const sentAt = lastSend(key)?.sentAt;
    throw codeError(sentAt !== undefined && now() - sentAt >= CODE_LIFETIME_MS ? "code_expired" : "code_mismatch");
  }

  async function changePassword(password) {
    requireNew(password);
    await run(auth.updateUser({ password, data: PASSWORD_SET }));
  }

  /** هوية صاحب الجلسة كما يقبلها signIn. Supabase يحفظ الرقم دون + */
  const ownIdentifier = (user) => user?.email || (user?.phone ? `+${user.phone}` : "");

  /** من الجلسة المحفوظة، دون طلب. */
  async function asksCurrentPassword() {
    const { data } = await auth.getSession();
    return Boolean(data.session) && needsCurrentPassword(data.session, now());
  }

  /**
   * تغيير كلمة السر من الإعدادات. الخادم يتحقق من الحالية بدخول جديد بها، فيصير الدخول حديثاً أيضاً كما يشترط
   * "Secure password change"، ثم تُرسل مع الجديدة لإعداد "Require current password when updating".
   */
  async function replacePassword(current, password) {
    requireNew(password);
    if (!current) {
      if (await asksCurrentPassword()) throw codeError("current_password_required");
      return changePassword(password);
    }
    if (current === password) throw codeError("same_password");
    const { data } = await auth.getSession();
    try {
      await signIn(ownIdentifier(data.session?.user), current);
    } catch (error) {
      throw error.code === "invalid_credentials" ? codeError("current_password_invalid") : error;
    }
    await run(auth.updateUser({ password, current_password: current, data: PASSWORD_SET }));
  }

  /**
   * تأكيد مزدوج: العبارة، ثم كلمة السر. قاعدة البيانات تشترط دخولاً حديثاً أيضاً،
   * فإعادة الدخول هنا شرط فعلي وليست شكلية.
   */
  async function deleteAccount({ password, phrase }, requestDeletion) {
    if (!isDeletePhrase(phrase)) throw codeError("delete_confirmation");
    const { data } = await auth.getSession();
    await signIn(ownIdentifier(data.session?.user), password);
    const { error } = await requestDeletion();
    if (error) throw codeError(["reauthentication_required", "images_failed", "account_kept", "account_unknown"].includes(error.message) ? error.message : "delete_failed");
    // الحساب لم يعد موجوداً، فرفض الخادم لتسجيل الخروج متوقع
    await run(auth.signOut({ scope: "local" })).catch(() => {});
  }

  /** من هذا الجهاز فقط. */
  const signOut = () => run(auth.signOut({ scope: "local" }));

  return { signIn, signUp, confirmSignup, resendConfirmation, sendCode, secondsUntilResend, verifyCode, changePassword, asksCurrentPassword, replacePassword, deleteAccount, signOut };
}

async function run(request) {
  if (globalThis.navigator?.onLine === false) throw codeError("offline");
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(codeError("timeout")), TIMEOUT_MS);
  });
  try {
    const { data, error } = await Promise.race([request, timeout]);
    if (error) throw error;
    return data;
  } finally {
    clearTimeout(timer);
  }
}

const codeError = (code) => Object.assign(new Error(code), { code });
