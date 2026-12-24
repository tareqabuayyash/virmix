// تسجيل الدخول برمز يُرسل إلى البريد. لا كلمات مرور.
const TIMEOUT_MS = 15000;

const ERRORS = {
  invalid_email: "اكتب بريداً إلكترونياً صحيحاً",
  invalid_code: "اكتب الرمز المكوّن من أرقام كما وصلك",
  otp_expired: "الرمز غير صحيح أو انتهت صلاحيته",
  over_email_send_rate_limit: "طلبت رموزاً كثيرة، انتظر قليلاً ثم حاول مجدداً",
  over_request_rate_limit: "محاولات كثيرة، انتظر قليلاً ثم حاول مجدداً",
  signup_disabled: "التسجيل مغلق حالياً",
  otp_disabled: "لا يوجد حساب بهذا البريد، والتسجيل مغلق حالياً",
  email_address_not_authorized: "لا يمكن الإرسال إلى هذا البريد حالياً",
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

export function createEmailAuth(auth) {
  async function sendCode(input) {
    const email = input.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw codeError("invalid_email");
    await run(auth.signInWithOtp({ email }));
    return email;
  }

  async function verifyCode(email, input) {
    const token = normalizeCode(input);
    if (!token) throw codeError("invalid_code");
    await run(auth.verifyOtp({ email, token, type: "email" }));
  }

  /** من هذا الجهاز فقط. */
  const signOut = () => run(auth.signOut({ scope: "local" }));

  return { sendCode, verifyCode, signOut };
}

async function run(request) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(codeError("timeout")), TIMEOUT_MS);
  });
  try {
    const { error } = await Promise.race([request, timeout]);
    if (error) throw error;
  } finally {
    clearTimeout(timer);
  }
}

const codeError = (code) => Object.assign(new Error(code), { code });
