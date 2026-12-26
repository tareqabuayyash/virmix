// الدخول بالبريد وكلمة السر، مع رمز بريدي لتأكيد الحساب ولمن نسي كلمة السر.
// كلمة السر تُمرَّر إلى Supabase Auth مباشرة، ولا تُحفظ أو تُسجَّل هنا.
const TIMEOUT_MS = 15000;
// المدة الافتراضية في Supabase (Email OTP Expiration)
const CODE_LIFETIME_MS = 60 * 60 * 1000;
// أقل فاصل بين رسالتين للبريد نفسه في Supabase
const RESEND_AFTER_MS = 60 * 1000;
export const MIN_PASSWORD = 8;
// حد خوارزمية bcrypt التي يستخدمها Supabase. الحرف العربي بايتان
const MAX_PASSWORD_BYTES = 72;

const ERRORS = {
  invalid_email: "اكتب بريداً إلكترونياً صحيحاً",
  missing_password: "اكتب كلمة السر",
  short_password: `كلمة السر يجب ألا تقل عن ${MIN_PASSWORD} أحرف`,
  password_mismatch: "كلمتا السر غير متطابقتين",
  long_password: "كلمة السر طويلة جداً",
  invalid_credentials: "البريد أو كلمة السر غير صحيحة",
  email_not_confirmed: "أكّد بريدك أولاً. أدخل الرمز الذي وصلك أو اطلب رسالة جديدة",
  user_already_exists: "لهذا البريد حساب. سجّل الدخول بدلاً من ذلك",
  email_exists: "لهذا البريد حساب. سجّل الدخول بدلاً من ذلك",
  weak_password: "كلمة السر ضعيفة أو مسرّبة سابقاً. اختر كلمة أقوى",
  same_password: "كلمة السر الجديدة مطابقة للحالية",
  reauthentication_needed: "سجّل الخروج ثم ادخل من جديد لتغيير كلمة السر",
  invalid_code: "اكتب الرمز المكوّن من أرقام كما وصلك",
  code_mismatch: "الرمز غير مطابق. تأكد من أنه آخر رمز وصلك إلى هذا البريد",
  code_expired: "انتهت صلاحية الرمز. اطلب رمزاً جديداً",
  link_expired: "انتهت صلاحية الرابط أو سبق استخدامه. سجّل الدخول لطلب رسالة جديدة",
  link_invalid: "تعذّر الدخول من هذا الرابط. سجّل الدخول لطلب رسالة جديدة",
  over_email_send_rate_limit: "أُرسلت رسالة قبل قليل. انتظر حتى ينتهي العدّاد ثم أعد الإرسال",
  send_failed: "تعذّر إرسال البريد من الخادم الآن. لم تصلك رسالة، فحاول بعد دقائق",
  offline: "لا يوجد اتصال بالإنترنت",
  timeout: "تأخر الرد. تحقق من اتصالك ثم حاول مرة أخرى",
  over_request_rate_limit: "محاولات كثيرة، انتظر قليلاً ثم حاول مجدداً",
  signup_disabled: "إنشاء الحسابات مغلق حالياً",
  otp_disabled: "لا يوجد حساب بهذا البريد",
  email_address_invalid: "هذا البريد غير مقبول. استخدم بريداً آخر",
  email_address_not_authorized: "لا يمكن الإرسال إلى هذا البريد حالياً",
  delete_confirmation: "اكتب عبارة التأكيد كما هي",
  reauthentication_required: "انتهت مهلة التأكيد. أعد كتابة كلمة السر",
  delete_failed: "تعذّر تأكيد حذف الحساب. حاول لاحقاً أو راسلنا من صفحة حذف الحساب",
  user_banned: "هذا الحساب موقوف"
};

export const authMessage = (error) => ERRORS[error?.code] ?? "تعذّر الاتصال، حاول مرة أخرى";

/** يقبل الأرقام العربية والمسافات، مثل "١٢٣ ٤٥٦". يعيد null إذا لم يكن رمزاً. */
export function normalizeCode(input) {
  const code = input
    .replace(/[٠-٩]/g, d => d.charCodeAt(0) - 0x0660)
    .replace(/[۰-۹]/g, d => d.charCodeAt(0) - 0x06f0)
    .replace(/[\s\u200e\u200f-]/g, "");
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
  if (session.user.user_metadata?.password_set === true) return true;
  try {
    const payload = session.access_token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    return JSON.parse(atob(payload)).amr?.some(({ method }) => method === "password") ?? false;
  } catch { return false; }
}

export const isDeletePhrase = (text) => text.trim().replace(/\s+/g, " ") === "حذف حسابي";

export function createEmailAuth(auth, now = Date.now) {
  /** آخر رسالة لكل بريد: { sentAt, nextAt }. الرجوع أو تبديل النموذج لا يصفّر الانتظار. */
  const sends = new Map();
  const lastSend = (email) => sends.get(email.trim().toLowerCase());
  const holdFor = (email, ms, sentAt = now()) => sends.set(email.trim().toLowerCase(), { sentAt, nextAt: now() + ms });

  /** الثواني الباقية قبل السماح بإرسال جديد إلى البريد نفسه. */
  function secondsUntilResend(emailInput) {
    return Math.max(0, Math.ceil(((lastSend(emailInput)?.nextAt ?? 0) - now()) / 1000));
  }

  /** إرسال واحد في كل فترة انتظار. يعيد false إذا كانت الرسالة السابقة ما زالت حديثة. */
  async function sendOnce(email, request) {
    if (secondsUntilResend(email) > 0) return false;
    try {
      await run(request());
    } catch (error) {
      if (error.code === "over_email_send_rate_limit") {
        // "…you can only request this after 43 seconds."
        const seconds = Number(/after (\d+) second/.exec(error.message)?.[1] ?? 60);
        holdFor(email, seconds * 1000, lastSend(email)?.sentAt);
      }
      // خطأ 500 دون رمز محدد في نداءات الإرسال: Supabase لم يستطع تسليم الرسالة إلى خادم البريد
      if (error.status >= 500) throw codeError("send_failed");
      throw error;
    }
    holdFor(email, RESEND_AFTER_MS);
    return true;
  }

  function readEmail(input) {
    const email = input.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw codeError("invalid_email");
    return email;
  }

  function requireNew(password) {
    const problem = checkNewPassword(password);
    if (problem) throw codeError(problem);
  }

  async function signIn(emailInput, password) {
    const email = readEmail(emailInput);
    // لا يُفحص الطول هنا: قد تكون كلمة السر أقدم من الحد الحالي
    if (!password) throw codeError("missing_password");
    await run(auth.signInWithPassword({ email, password }));
  }

  /** يعيد true إذا بدأت الجلسة فوراً، وfalse إذا كان تأكيد البريد مطلوباً. */
  async function signUp(emailInput, password, confirmation) {
    const email = readEmail(emailInput);
    requireNew(password);
    if (password !== confirmation) throw codeError("password_mismatch");
    let data;
    const sent = await sendOnce(email, async () => {
      const result = await auth.signUp({ email, password, options: { data: PASSWORD_SET } });
      data = result.data;
      return result;
    });
    if (!sent) return false;
    return Boolean(data?.session);
  }

  async function resendConfirmation(emailInput) {
    const email = readEmail(emailInput);
    return sendOnce(email, () => auth.resend({ type: "signup", email }));
  }

  /** لمن نسي كلمة السر. لا ينشئ حساباً جديداً. */
  async function sendCode(emailInput) {
    const email = readEmail(emailInput);
    return sendOnce(email, () => auth.signInWithOtp({ email, options: { shouldCreateUser: false } }));
  }

  /** reason: signup لتأكيد حساب جديد، أو recover لمن نسي كلمة السر. */
  async function verifyCode(emailInput, input, reason) {
    const email = readEmail(emailInput);
    const token = normalizeCode(input);
    if (!token) throw codeError("invalid_code");
    // النوع email يشمل الحالتين في Supabase الحالي، وsignup احتياط لتأكيد الحساب الجديد فقط
    const types = reason === "signup" ? ["email", "signup"] : ["email"];
    for (const type of types) {
      try {
        return await run(auth.verifyOtp({ email, token, type }));
      } catch (error) {
        if (error.code !== "otp_expired") throw error;
      }
    }
    // Supabase يعيد otp_expired للرمز الخاطئ والمنتهي معاً، فنميّز بينهما بوقت الإرسال
    const sentAt = lastSend(email)?.sentAt;
    throw codeError(sentAt !== undefined && now() - sentAt >= CODE_LIFETIME_MS ? "code_expired" : "code_mismatch");
  }

  async function changePassword(password) {
    requireNew(password);
    await run(auth.updateUser({ password, data: PASSWORD_SET }));
  }

  /**
   * تأكيد مزدوج: العبارة، ثم كلمة السر. قاعدة البيانات تشترط دخولاً حديثاً أيضاً،
   * فإعادة الدخول هنا شرط فعلي وليست شكلية.
   */
  async function deleteAccount({ password, phrase }, requestDeletion) {
    if (!isDeletePhrase(phrase)) throw codeError("delete_confirmation");
    const { data } = await auth.getSession();
    await signIn(data.session?.user.email ?? "", password);
    const { error } = await requestDeletion();
    if (error) throw codeError(error.message === "reauthentication_required" ? error.message : "delete_failed");
    // الحساب لم يعد موجوداً، فرفض الخادم لتسجيل الخروج متوقع
    await run(auth.signOut({ scope: "local" })).catch(() => {});
  }

  /** من هذا الجهاز فقط. */
  const signOut = () => run(auth.signOut({ scope: "local" }));

  return { signIn, signUp, resendConfirmation, sendCode, secondsUntilResend, verifyCode, changePassword, deleteAccount, signOut };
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
