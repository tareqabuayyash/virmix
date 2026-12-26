// نصوص شاشات الدخول بالإنجليزية. العربية هي الأصل: مكتوبة في index.html، والمتغيّر منها هنا.
// المبدّل يخص شاشات الدخول فقط، وبقية المنصة عربية.

/** مفاتيح data-i18n في index.html. */
export const HTML_EN = {
  tagline: "Your Arabic space for posts, discussions and short clips.",
  create: "Create account",
  signIn: "Sign in",
  guest: "Continue as guest",
  back: "Back",
  signInTitle: "Welcome back",
  password: "Password",
  forgot: "Forgot password?",
  signUpTitle: "Create your account",
  signUpNote: "The basics only. Everything else can wait.",
  fullName: "Full name",
  username: "Username",
  usernameHint: "3 to 20 characters: English letters, numbers and _",
  passwordHint: "At least 8 characters. Don't reuse a password from another site.",
  confirm: "Confirm password",
  consentStart: "I'm 13 or older and I agree to the",
  terms: "Terms",
  consentAnd: "and ",
  privacy: "Privacy Policy",
  submitSignUp: "Continue",
  codeTitle: "Enter the code",
  codeSent: "We sent a code to",
  codeLabel: "Verification code",
  verify: "Verify and continue",
  resend: "Resend code"
};

/** النصوص المتغيّرة: [العربية، الإنجليزية]. */
const DYNAMIC = {
  show: ["إظهار", "Show"],
  hide: ["إخفاء", "Hide"],
  step2: ["الخطوة 2 من 3", "Step 2 of 3"],
  step3: ["الخطوة 3 من 3", "Step 3 of 3"],
  busySignIn: ["جارٍ الدخول…", "Signing in…"],
  busySignUp: ["جارٍ إنشاء الحساب…", "Creating account…"],
  busySend: ["جارٍ الإرسال…", "Sending…"],
  busyVerify: ["جارٍ التحقق…", "Verifying…"],
  resendIn: ["إعادة الإرسال ({n})", "Resend ({n})"],
  resent: ["أرسلنا رمزاً جديداً. الرمز السابق لم يعد صالحاً", "New code sent. The previous one no longer works"],
  identifierBoth: ["البريد الإلكتروني أو رقم الهاتف", "Email or phone number"],
  identifierEmail: ["البريد الإلكتروني", "Email"],
  noteSignup: [
    "إن وصلك رابط بدل الرمز، فافتحه من هذا المتصفح. وإن كان لك حساب سابق فلن تصلك رسالة، فارجع وسجّل الدخول.",
    "If you got a link instead of a code, open it in this browser. If you already have an account no message is sent, so go back and sign in."
  ],
  noteRecover: [
    "إن وصلك رابط بدل الرمز، فافتحه من هذا المتصفح. بعد الدخول غيّر كلمة السر من \"الإعدادات\".",
    "If you got a link instead of a code, open it in this browser. After signing in, change your password in Settings (الإعدادات)."
  ],
  nameChecking: ["جارٍ التحقق من التوفر…", "Checking availability…"],
  nameAvailable: ["اسم المستخدم متاح", "Username is available"],
  nameTaken: ["اسم المستخدم غير متاح. جرّب غيره", "Username is not available. Try another"],
  nameFormat: [
    "من 3 إلى 20 حرفاً إنجليزياً أو رقماً أو _، ويبدأ بحرف",
    "3 to 20 English letters, numbers or _, starting with a letter"
  ],
  nameUnknown: ["تعذّر التحقق الآن. سنحجزه لك بعد الدخول إن كان متاحاً", "Can't check right now. We'll reserve it after sign-in if it's free"]
};

export const LANGUAGES = ["ar", "en"];

export function dynamicText(language, key, values = {}) {
  const text = DYNAMIC[key][language === "en" ? 1 : 0];
  return text.replace(/\{(\w+)\}/g, (_match, name) => values[name]);
}
